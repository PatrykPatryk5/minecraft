/**
 * Procedural Sound System (Enhanced)
 *
 * Generates all Minecraft-style sound effects using Web Audio API.
 * No external files needed — everything is synthesized.
 *
 * Sound categories:
 *   - Block: break, place, dig (sustained), fall
 *   - Movement: step, swim, splash, land
 *   - UI: click, open, close, craft, levelup
 *   - Combat: hurt, eat, burp
 *   - Ambient: wind, cave, birds (looping)
 *   - Music: gentle procedural ambient pads
 *   - Weather: rain loop, thunder crashes
 */

import useGameStore from '../store/gameStore';
import { BLOCK_DATA } from '../core/blockTypes';

let audioCtx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let musicGain: GainNode | null = null;
let ambienceGain: GainNode | null = null;
let discGain: GainNode | null = null;
let outputCompressor: DynamicsCompressorNode | null = null;
const currentDiscSources = new Set<AudioBufferSourceNode>();
const currentDiscOscillators = new Set<OscillatorNode>();

// Environmental filters
let environmentalFilter: BiquadFilterNode | null = null;
let reverbNode: ConvolverNode | null = null;
let reverbGain: GainNode | null = null;
let dryGain: GainNode | null = null;

// Shared pre-generated white noise buffer (eliminates per-sound buffer allocations & GC)
let sharedNoiseBuffer: AudioBuffer | null = null;
const activeSoundCounts = new Map<string, number>();
const lastSoundPlayedAt = new Map<string, number>();
const MIN_SOUND_INTERVAL_MS = 28;
const MAX_CONCURRENT_PER_TYPE = 6;

// Experimental real MP3/audio file overrides (similar to experimental PNG mod textures)
const customSfxBuffers = new Map<string, AudioBuffer>();
const customMusicBuffers = new Map<string, AudioBuffer>();
const MAX_CUSTOM_AUDIO_BYTES = 16 * 1024 * 1024; // 16 MiB safety cap per file

export async function registerCustomAudioOverride(type: SoundType, bytes: Uint8Array): Promise<boolean> {
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_CUSTOM_AUDIO_BYTES) {
        console.warn(`[Audio] Rejected custom MP3 for "${type}" (size=${bytes.byteLength} bytes).`);
        return false;
    }
    try {
        const ctx = getCtx();
        // Copy into a fresh ArrayBuffer because decodeAudioData detaches its input buffer.
        const copy = bytes.slice().buffer;
        const decoded = await ctx.decodeAudioData(copy);
        customSfxBuffers.set(type, decoded);
        console.info(`[Audio] Loaded experimental MP3 override for "${type}" (${decoded.duration.toFixed(2)}s).`);
        return true;
    } catch (error) {
        console.warn(`[Audio] Failed to decode experimental MP3 for "${type}":`, error);
        return false;
    }
}

export async function loadCustomAudioUrl(type: SoundType, url: string): Promise<boolean> {
    try {
        const response = await fetch(url);
        if (!response.ok) return false;
        const bytes = new Uint8Array(await response.arrayBuffer());
        return registerCustomAudioOverride(type, bytes);
    } catch (error) {
        console.warn(`[Audio] Failed to fetch custom MP3 "${url}" for "${type}":`, error);
        return false;
    }
}

export async function registerCustomMusicTrack(id: string, bytes: Uint8Array): Promise<boolean> {
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_CUSTOM_AUDIO_BYTES) return false;
    try {
        const ctx = getCtx();
        const decoded = await ctx.decodeAudioData(bytes.slice().buffer);
        customMusicBuffers.set(id, decoded);
        console.info(`[Audio] Loaded experimental MP3 music track "${id}" (${decoded.duration.toFixed(2)}s).`);
        return true;
    } catch (error) {
        console.warn(`[Audio] Failed to decode custom MP3 music "${id}":`, error);
        return false;
    }
}

export function playCustomMusicTrack(id: string, loop = true): boolean {
    const buffer = customMusicBuffers.get(id);
    if (!buffer) return false;
    try {
        const ctx = getCtx();
        if (!musicGain) return false;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = loop;
        src.connect(musicGain);
        src.start();
        currentDiscSources.add(src);
        src.onended = () => currentDiscSources.delete(src);
        return true;
    } catch {
        return false;
    }
}

export function getCustomAudioOverrides(): string[] {
    return Array.from(customSfxBuffers.keys());
}

export function clearCustomAudioOverrides(): void {
    customSfxBuffers.clear();
    customMusicBuffers.clear();
}

function getCtx(): AudioContext {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const settings = useGameStore.getState().settings;

        // Filter chain: ... -> environmentalFilter -> masterGain -> destination
        environmentalFilter = audioCtx.createBiquadFilter();
        environmentalFilter.type = 'lowpass';
        environmentalFilter.frequency.value = 20000; // Open by default

        masterGain = audioCtx.createGain();
        masterGain.gain.value = settings.soundVolume * 0.625;

        outputCompressor = audioCtx.createDynamicsCompressor();
        outputCompressor.threshold.value = -8;
        outputCompressor.knee.value = 8;
        outputCompressor.ratio.value = 4;
        outputCompressor.attack.value = 0.003;
        outputCompressor.release.value = 0.16;

        // Reverb setup (wet/dry)
        dryGain = audioCtx.createGain();
        dryGain.gain.value = 1.0;

        reverbGain = audioCtx.createGain();
        reverbGain.gain.value = 0.0;

        reverbNode = audioCtx.createConvolver();
        // Create a simple procedural impulse response for "cave" reverb
        const pulseLen = audioCtx.sampleRate * 2.0;
        const pulseBuf = audioCtx.createBuffer(2, pulseLen, audioCtx.sampleRate);
        for (let c = 0; c < 2; c++) {
            const data = pulseBuf.getChannelData(c);
            for (let i = 0; i < pulseLen; i++) {
                data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / pulseLen, 2);
            }
        }
        reverbNode.buffer = pulseBuf;

        environmentalFilter.connect(dryGain).connect(masterGain);
        environmentalFilter.connect(reverbNode).connect(reverbGain).connect(masterGain);

        masterGain.connect(outputCompressor);

        musicGain = audioCtx.createGain();
        musicGain.gain.value = settings.musicVolume * 0.5;
        musicGain.connect(outputCompressor);

        ambienceGain = audioCtx.createGain();
        ambienceGain.gain.value = settings.musicVolume * (2 / 3);
        ambienceGain.connect(outputCompressor);

        discGain = audioCtx.createGain();
        discGain.gain.value = Math.min(1, settings.musicVolume * (4 / 3));
        discGain.connect(outputCompressor);
        outputCompressor.connect(audioCtx.destination);
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
}

/** Update environmental effects based on player location */
export function updateEnvironment(underwater: boolean, inCave: boolean): void {
    if (!audioCtx || !environmentalFilter || !reverbGain) return;
    const now = audioCtx.currentTime;

    // Low pass filter if underwater (muffled sounds)
    const targetFreq = underwater ? 800 : 20000;
    environmentalFilter.frequency.setTargetAtTime(targetFreq, now, 0.1);

    // Reverb if in cave
    const targetReverb = inCave ? 0.4 : 0.0;
    reverbGain.gain.setTargetAtTime(targetReverb, now, 0.2);

    // Dry gain adjustment to keep volume consistent
    if (dryGain) dryGain.gain.setTargetAtTime(inCave ? 0.7 : 1.0, now, 0.2);
}

// ─── Volume Control ──────────────────────────────────────
export function setSoundVolume(v: number): void {
    if (audioCtx && masterGain) {
        masterGain.gain.setTargetAtTime(Math.max(0, Math.min(1, v)) * 0.625, audioCtx.currentTime, 0.02);
    }
}
export function setMusicVolume(v: number): void {
    if (!audioCtx) return;
    const volume = Math.max(0, Math.min(1, v));
    const now = audioCtx.currentTime;
    musicGain?.gain.setTargetAtTime(volume * 0.5, now, 0.02);
    ambienceGain?.gain.setTargetAtTime(volume * (2 / 3), now, 0.02);
    discGain?.gain.setTargetAtTime(Math.min(1, volume * (4 / 3)), now, 0.02);
}

// ─── Noise Helpers ───────────────────────────────────────
function ensureNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (!sharedNoiseBuffer || sharedNoiseBuffer.sampleRate !== ctx.sampleRate) {
        const sr = ctx.sampleRate;
        const buf = ctx.createBuffer(1, sr * 4, sr);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        sharedNoiseBuffer = buf;
    }
    return sharedNoiseBuffer;
}

function createNoise(ctx: AudioContext, duration: number): AudioBufferSourceNode {
    const src = ctx.createBufferSource();
    src.buffer = ensureNoiseBuffer(ctx);
    src.loop = duration > 4;
    return src;
}

function createTone(ctx: AudioContext, freq: number, duration: number, type: OscillatorType = 'sine'): OscillatorNode {
    const osc = ctx.createOscillator();
    osc.frequency.value = freq;
    osc.type = type;
    return osc;
}

// ─── Sound Types ─────────────────────────────────────────
export type SoundType =
    | 'break' | 'place' | 'dig' | 'step' | 'click'
    | 'hurt' | 'eat' | 'burp' | 'craft'
    | 'fall' | 'swim' | 'splash' | 'land'
    | 'open' | 'close' | 'levelup'
    | 'explode' | 'bow' | 'pop' | 'fuse'
    | 'anvil' | 'xp' | 'fireball' | 'portal'
    | 'piston_out' | 'piston_in' | 'gravel' | 'roar'
    | 'grass_step' | 'stone_step' | 'wood_step' | 'sand_step' | 'slime_step'
    | 'stone_break' | 'wood_break' | 'grass_break' | 'sand_break' | 'glass_break'
    | 'metal_break' | 'leaves_break' | 'snow_break' | 'wool_break'
    | 'netherrack_break' | 'obsidian_break' | 'amethyst_break'
    | 'villager_hmm' | 'witch_laugh' | 'golem_hit' | 'crossbow';

export function getBlockSoundType(blockId: number, action: 'break' | 'place' = 'break'): SoundType {
    const id = blockId & 0x0FFF;
    const data = BLOCK_DATA[id];
    const name = (data?.name ?? '').toLowerCase();

    if (name.includes('amethyst') || name.includes('ametyst') || name.includes('crystal') || name.includes('kryształ')) {
        return 'amethyst_break';
    }
    if (name.includes('obsidian') || name.includes('obsydian') || name.includes('bedrock') || name.includes('cry')) {
        return 'obsidian_break';
    }
    if (name.includes('glass') || name.includes('szkł') || name.includes('glowstone') || name.includes('sea lantern') || name.includes('latarnia morska') || name.includes('lamp')) {
        return 'glass_break';
    }
    if (name.includes('wool') || name.includes('wełn') || name.includes('carpet') || name.includes('dywan') || name.includes('bed') || name.includes('łóżk')) {
        return 'wool_break';
    }
    if (name.includes('snow') || name.includes('śnieg') || name.includes('ice') || name.includes('lód') || name.includes('lod')) {
        return 'snow_break';
    }
    if (name.includes('leaves') || name.includes('liść') || name.includes('liści') || name.includes('vine') || name.includes('pnącz') || name.includes('moss') || name.includes('mech') || name.includes('flower') || name.includes('kwiat') || name.includes('azalea') || name.includes('fern') || name.includes('sapling') || name.includes('sadzonk')) {
        return 'leaves_break';
    }
    if (name.includes('sand') || name.includes('piasek') || name.includes('gravel') || name.includes('żwir') || name.includes('clay') || name.includes('glin') || name.includes('soul soil') || name.includes('soul sand')) {
        return 'sand_break';
    }
    if (name.includes('grass') || name.includes('traw') || name.includes('dirt') || name.includes('ziem') || name.includes('farmland') || name.includes('mycel') || name.includes('podzol') || name.includes('mud') || name.includes('błot')) {
        return 'grass_break';
    }
    if (name.includes('iron') || name.includes('żelaz') || name.includes('gold') || name.includes('złot') || name.includes('copper') || name.includes('miedź') || name.includes('miedz') || name.includes('anvil') || name.includes('kowadł') || name.includes('chain') || name.includes('lantern') || name.includes('netherite') || name.includes('diamond') || name.includes('diament') || name.includes('emerald') || name.includes('szmaragd')) {
        return 'metal_break';
    }
    if (name.includes('nether') || name.includes('basalt') || name.includes('blackstone') || name.includes('magma')) {
        return 'netherrack_break';
    }
    if (data?.tool === 'axe' || name.includes('wood') || name.includes('drewn') || name.includes('log') || name.includes('pień') || name.includes('plank') || name.includes('desk') || name.includes('chest') || name.includes('skrzyn') || name.includes('crafting') || name.includes('door') || name.includes('drzwi') || name.includes('fence') || name.includes('płot') || name.includes('bamboo') || name.includes('bambus') || name.includes('bookshelf')) {
        return 'wood_break';
    }
    if (data?.tool === 'shovel') {
        return 'grass_break';
    }
    return action === 'break' ? 'stone_break' : 'place';
}

export function playBlockBreakSound(blockId: number, pos?: [number, number, number]): void {
    playSound(getBlockSoundType(blockId, 'break'), pos);
}

export function playBlockPlaceSound(blockId: number, pos?: [number, number, number]): void {
    const t = getBlockSoundType(blockId, 'place');
    playSound(t === 'stone_break' ? 'place' : t, pos);
}

// ─── 3D Audio Listener ───────────────────────────────────
export function updateListener(x: number, y: number, z: number, fx: number, fy: number, fz: number): void {
    if (!audioCtx) return;
    const l = audioCtx.listener;
    if (l.positionX) {
        l.positionX.value = x; l.positionY.value = y; l.positionZ.value = z;
        l.forwardX.value = fx; l.forwardY.value = fy; l.forwardZ.value = fz;
        l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else {
        // Fallback for older browsers
        l.setPosition(x, y, z);
        l.setOrientation(fx, fy, fz, 0, 1, 0);
    }
}

export function playSound(type: SoundType, pos?: [number, number, number]): void {
    try {
        // Throttle rapid duplicate bursts & cap polyphony per type to prevent crackling/stutter
        const nowMs = performance.now();
        const prevMs = lastSoundPlayedAt.get(type) ?? 0;
        if (nowMs - prevMs < MIN_SOUND_INTERVAL_MS) return;
        const concurrent = activeSoundCounts.get(type) ?? 0;
        if (concurrent >= MAX_CONCURRENT_PER_TYPE) return;
        lastSoundPlayedAt.set(type, nowMs);
        activeSoundCounts.set(type, concurrent + 1);
        setTimeout(() => {
            const cur = activeSoundCounts.get(type) ?? 1;
            activeSoundCounts.set(type, Math.max(0, cur - 1));
        }, type === 'explode' || type === 'roar' || type === 'fuse' ? 900 : 220);

        const ctx = getCtx();
        if (!masterGain) return;
        // Route SFX through environmentalFilter so underwater lowpass & cave reverb ACTUALLY apply!
        const sfxBus: AudioNode = environmentalFilter ?? masterGain;
        const mg = sfxBus;
        const now = ctx.currentTime;

        let output: AudioNode = sfxBus;
        if (pos) {
            const panner = ctx.createPanner();
            panner.panningModel = 'HRTF';
            panner.distanceModel = 'exponential';
            panner.refDistance = 10;
            panner.maxDistance = 100;
            panner.rolloffFactor = 1;
            panner.positionX.value = pos[0];
            panner.positionY.value = pos[1];
            panner.positionZ.value = pos[2];
            panner.connect(sfxBus);
            output = panner;
            // Disconnect panner after sound tail finishes to avoid leaking audio graph nodes
            setTimeout(() => {
                try { panner.disconnect(); } catch { /* ignore */ }
            }, 4500);
        }

        // Fast path: play experimental real MP3 override if loaded for this SoundType
        const customBuffer = customSfxBuffers.get(type);
        if (customBuffer) {
            const src = ctx.createBufferSource();
            src.buffer = customBuffer;
            src.connect(output);
            src.start(now);
            return;
        }

        switch (type) {
            case 'break': {
                // Crunchy block break with pitch variation
                const noise = createNoise(ctx, 0.2);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass';
                filter.frequency.value = 800 + Math.random() * 600;
                filter.Q.value = 2;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.6, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.18);
                noise.connect(filter).connect(env).connect(output);
                // Add a brief tone for "crunch"
                const osc = createTone(ctx, 200 + Math.random() * 100, 0.1, 'square');
                const tEnv = ctx.createGain();
                tEnv.gain.setValueAtTime(0.15, now);
                tEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
                osc.connect(tEnv).connect(output);
                osc.start(now); osc.stop(now + 0.1);
                noise.start(now); noise.stop(now + 0.2);
                break;
            }
            case 'place': {
                // Solid "thunk" with low resonance
                const osc = createTone(ctx, 150 + Math.random() * 50, 0.15, 'triangle');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.5, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
                osc.connect(env).connect(output);
                // Impact noise
                const noise = createNoise(ctx, 0.08);
                const nEnv = ctx.createGain();
                nEnv.gain.setValueAtTime(0.2, now);
                nEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
                const lp = ctx.createBiquadFilter();
                lp.type = 'lowpass';
                lp.frequency.value = 600;
                noise.connect(lp).connect(nEnv).connect(output);
                osc.start(now); osc.stop(now + 0.15);
                noise.start(now); noise.stop(now + 0.08);
                break;
            }
            case 'dig': {
                // Sustained scraping sound
                const noise = createNoise(ctx, 0.12);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass';
                filter.frequency.value = 1200 + Math.random() * 400;
                filter.Q.value = 3;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.25, now);
                env.gain.exponentialRampToValueAtTime(0.05, now + 0.1);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.12);
                break;
            }
            case 'step':
            case 'grass_step': {
                // Soft grass footstep
                const noise = createNoise(ctx, 0.1);
                const filter = ctx.createBiquadFilter();
                filter.type = 'lowpass'; filter.frequency.value = 400 + Math.random() * 300;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.15 + Math.random() * 0.1, now);
                env.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.1);
                break;
            }
            case 'stone_step': {
                // Hard crisp tap
                const osc = createTone(ctx, 300 + Math.random() * 100, 0.05, 'triangle');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.2, now);
                env.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

                const noise = createNoise(ctx, 0.05);
                const lp = ctx.createBiquadFilter();
                lp.type = 'highpass'; lp.frequency.value = 800;
                noise.connect(lp).connect(env).connect(output);

                osc.connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.05);
                noise.start(now); noise.stop(now + 0.05);
                break;
            }
            case 'wood_step': {
                // Hollow thud
                const osc = createTone(ctx, 150 + Math.random() * 50, 0.1, 'square');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.15, now);
                env.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
                const filter = ctx.createBiquadFilter();
                filter.type = 'lowpass'; filter.frequency.value = 400;
                osc.connect(filter).connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.1);
                break;
            }
            case 'sand_step': {
                // Soft scratch
                const noise = createNoise(ctx, 0.12);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass'; filter.frequency.value = 600 + Math.random() * 200;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.2, now);
                env.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.12);
                break;
            }
            case 'slime_step': {
                // Squishy bounce
                const osc = createTone(ctx, 400 + Math.random() * 100, 0.15, 'sine');
                osc.frequency.exponentialRampToValueAtTime(800, now + 0.1);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.3, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
                osc.connect(env).connect(output);

                const noise = createNoise(ctx, 0.1);
                const lp = ctx.createBiquadFilter();
                lp.type = 'bandpass'; lp.frequency.value = 2000;
                const nEnv = ctx.createGain();
                nEnv.gain.setValueAtTime(0.1, now);
                nEnv.gain.exponentialRampToValueAtTime(0.01, now + 0.08);
                noise.connect(lp).connect(nEnv).connect(output);

                osc.start(now); osc.stop(now + 0.15);
                noise.start(now); noise.stop(now + 0.1);
                break;
            }
            case 'click': {
                // Short UI click
                const osc = createTone(ctx, 1000, 0.04, 'sine');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.25, now);
                env.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
                osc.connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.04);
                break;
            }
            case 'hurt': {
                // Pain sound — descending tone
                const osc = createTone(ctx, 400, 0.2, 'sawtooth');
                osc.frequency.exponentialRampToValueAtTime(150, now + 0.2);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.4, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
                const filter = ctx.createBiquadFilter();
                filter.type = 'lowpass'; filter.frequency.value = 800;
                osc.connect(filter).connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.22);
                break;
            }
            case 'eat': {
                // Munching sound (repeated noise bursts)
                for (let i = 0; i < 3; i++) {
                    const noise = createNoise(ctx, 0.06);
                    const filter = ctx.createBiquadFilter();
                    filter.type = 'bandpass'; filter.frequency.value = 600 + Math.random() * 400; filter.Q.value = 4;
                    const env = ctx.createGain();
                    const t = now + i * 0.1;
                    env.gain.setValueAtTime(0.2, t);
                    env.gain.exponentialRampToValueAtTime(0.01, t + 0.05);
                    noise.connect(filter).connect(env).connect(output);
                    noise.start(t); noise.stop(t + 0.06);
                }
                break;
            }
            case 'burp': {
                // Low rumble
                const osc = createTone(ctx, 80, 0.3, 'sawtooth');
                osc.frequency.exponentialRampToValueAtTime(60, now + 0.3);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.2, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
                osc.connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.3);
                break;
            }
            case 'craft': {
                // Metallic ding
                const osc = createTone(ctx, 800, 0.15, 'sine');
                const osc2 = createTone(ctx, 1200, 0.15, 'sine');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.3, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
                osc.connect(env).connect(output);
                osc2.connect(env);
                osc.start(now); osc.stop(now + 0.15);
                osc2.start(now); osc2.stop(now + 0.15);
                break;
            }
            case 'fall': {
                // Whooshing fall
                const noise = createNoise(ctx, 0.4);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass'; filter.frequency.value = 300;
                filter.frequency.exponentialRampToValueAtTime(1500, now + 0.4);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.02, now);
                env.gain.linearRampToValueAtTime(0.3, now + 0.3);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.4);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.4);
                break;
            }
            case 'land': {
                // Heavy thump
                const osc = createTone(ctx, 60, 0.15, 'sine');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.5, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
                osc.connect(env).connect(output);
                const noise = createNoise(ctx, 0.1);
                const lp = ctx.createBiquadFilter();
                lp.type = 'lowpass'; lp.frequency.value = 300;
                const nEnv = ctx.createGain();
                nEnv.gain.setValueAtTime(0.3, now);
                nEnv.gain.exponentialRampToValueAtTime(0.01, now + 0.08);
                noise.connect(lp).connect(nEnv).connect(output);
                osc.start(now); osc.stop(now + 0.15);
                noise.start(now); noise.stop(now + 0.1);
                break;
            }
            case 'swim': {
                // Bubbly water sound
                const noise = createNoise(ctx, 0.15);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass'; filter.frequency.value = 400 + Math.random() * 200; filter.Q.value = 2;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.15, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.15);
                break;
            }
            case 'splash': {
                // Big water splash
                const noise = createNoise(ctx, 0.5);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass'; filter.frequency.value = 800;
                filter.frequency.exponentialRampToValueAtTime(200, now + 0.4);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.5, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.45);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.5);
                break;
            }
            case 'open': {
                // Chest open (ascending)
                const osc = createTone(ctx, 200, 0.15, 'triangle');
                osc.frequency.exponentialRampToValueAtTime(400, now + 0.12);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.3, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
                osc.connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.15);
                break;
            }
            case 'close': {
                // Chest close (descending)
                const osc = createTone(ctx, 350, 0.12, 'triangle');
                osc.frequency.exponentialRampToValueAtTime(180, now + 0.1);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.3, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
                osc.connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.12);
                break;
            }
            case 'levelup': {
                // Ascending chime
                for (let i = 0; i < 4; i++) {
                    const osc = createTone(ctx, 400 + i * 200, 0.2, 'sine');
                    const env = ctx.createGain();
                    const t = now + i * 0.08;
                    env.gain.setValueAtTime(0.2, t);
                    env.gain.exponentialRampToValueAtTime(0.01, t + 0.18);
                    osc.connect(env).connect(output);
                    osc.start(t); osc.stop(t + 0.2);
                }
                break;
            }
            case 'xp': {
                // XP orb pickup
                const osc = createTone(ctx, 600 + Math.random() * 400, 0.1, 'sine');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.15, now);
                env.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
                osc.connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.1);
                break;
            }
            case 'explode': {
                // Explosion!
                const noise = createNoise(ctx, 0.8);
                const lp = ctx.createBiquadFilter();
                lp.type = 'lowpass'; lp.frequency.value = 600;
                lp.frequency.exponentialRampToValueAtTime(100, now + 0.7);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.7, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.7);
                noise.connect(lp).connect(env).connect(output);
                // Bass thump
                const bass = createTone(ctx, 40, 0.3, 'sine');
                const bEnv = ctx.createGain();
                bEnv.gain.setValueAtTime(0.5, now);
                bEnv.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
                bass.connect(bEnv).connect(output);
                noise.start(now); noise.stop(now + 0.8);
                bass.start(now); bass.stop(now + 0.3);
                break;
            }
            case 'bow': {
                // Bow release twang
                const osc = createTone(ctx, 300, 0.2, 'sawtooth');
                osc.frequency.exponentialRampToValueAtTime(100, now + 0.2);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.25, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.18);
                const hp = ctx.createBiquadFilter();
                hp.type = 'highpass'; hp.frequency.value = 200;
                osc.connect(hp).connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.2);
                break;
            }
            case 'villager_hmm': {
                // Classic nasal Minecraft villager murmur
                const osc = createTone(ctx, 185 + Math.random() * 45, 0.28, 'sawtooth');
                osc.frequency.linearRampToValueAtTime(160 + Math.random() * 25, now + 0.25);
                const bp = ctx.createBiquadFilter();
                bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = 4;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.01, now);
                env.gain.linearRampToValueAtTime(0.18, now + 0.04);
                env.gain.exponentialRampToValueAtTime(0.005, now + 0.26);
                osc.connect(bp).connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.28);
                break;
            }
            case 'witch_laugh': {
                // Cackling witch laugh when throwing potions
                for (let i = 0; i < 3; i++) {
                    const t = now + i * 0.09;
                    const osc = createTone(ctx, 480 + i * 55 + Math.random() * 40, 0.08, 'triangle');
                    osc.frequency.exponentialRampToValueAtTime(360, t + 0.07);
                    const env = ctx.createGain();
                    env.gain.setValueAtTime(0.16, t);
                    env.gain.exponentialRampToValueAtTime(0.005, t + 0.075);
                    osc.connect(env).connect(output);
                    osc.start(t); osc.stop(t + 0.08);
                }
                break;
            }
            case 'golem_hit': {
                // Heavy iron slam when launching a hostile mob
                const osc = createTone(ctx, 95, 0.22, 'triangle');
                osc.frequency.exponentialRampToValueAtTime(38, now + 0.2);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.55, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
                const noise = createNoise(ctx, 0.14);
                const bp = ctx.createBiquadFilter();
                bp.type = 'bandpass'; bp.frequency.value = 950; bp.Q.value = 2.5;
                const nEnv = ctx.createGain();
                nEnv.gain.setValueAtTime(0.32, now);
                nEnv.gain.exponentialRampToValueAtTime(0.005, now + 0.12);
                osc.connect(env).connect(output);
                noise.connect(bp).connect(nEnv).connect(output);
                osc.start(now); osc.stop(now + 0.22);
                noise.start(now); noise.stop(now + 0.14);
                break;
            }
            case 'crossbow': {
                // Crisp mechanical snap for Pillager crossbow
                const osc = createTone(ctx, 420, 0.1, 'square');
                osc.frequency.exponentialRampToValueAtTime(140, now + 0.09);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.22, now);
                env.gain.exponentialRampToValueAtTime(0.005, now + 0.09);
                const hp = ctx.createBiquadFilter();
                hp.type = 'highpass'; hp.frequency.value = 350;
                osc.connect(hp).connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.1);
                break;
            }
            case 'pop': {
                // Item pop (pickup)
                const osc = createTone(ctx, 500, 0.08, 'sine');
                osc.frequency.exponentialRampToValueAtTime(800, now + 0.06);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.2, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.06);
                osc.connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.08);
                break;
            }
            case 'anvil': {
                // Heavy metallic clang
                const freq = 200;
                const osc1 = createTone(ctx, freq, 0.4, 'square');
                const osc2 = createTone(ctx, freq * 2.76, 0.3, 'sine');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.4, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.35);
                osc1.connect(env).connect(output);
                osc2.connect(env);
                osc1.start(now); osc1.stop(now + 0.4);
                osc2.start(now); osc2.stop(now + 0.3);
                break;
            }
            case 'fireball': {
                // Whoosh + high pitch crackle
                const noise = createNoise(ctx, 0.5);
                const filter = ctx.createBiquadFilter();
                filter.type = 'highpass'; filter.frequency.value = 400;
                filter.frequency.linearRampToValueAtTime(100, now + 0.4);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.3, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.5);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.5);
                break;
            }
            case 'portal': {
                // Mystical shimmering
                const osc = createTone(ctx, 100 + Math.random() * 50, 1.5, 'sine');
                const osc2 = createTone(ctx, 150 + Math.random() * 50, 1.5, 'sine');
                const gain = ctx.createGain();
                gain.gain.setValueAtTime(0, now);
                gain.gain.linearRampToValueAtTime(0.1, now + 0.2);
                gain.gain.linearRampToValueAtTime(0, now + 1.5);
                // LFO for shimmer
                const lfo = ctx.createOscillator();
                lfo.frequency.value = 5;
                const lfoGain = ctx.createGain();
                lfoGain.gain.value = 50;
                lfo.connect(lfoGain).connect(osc.frequency);
                lfo.start(now); lfo.stop(now + 1.5);

                osc.connect(gain).connect(output);
                osc2.connect(gain);
                osc.start(now); osc.stop(now + 1.5);
                osc2.start(now); osc2.stop(now + 1.5);
                break;
            }
            case 'piston_out': {
                // Mechanical extend
                const osc = createTone(ctx, 150, 0.15, 'sawtooth');
                osc.frequency.linearRampToValueAtTime(250, now + 0.15);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.3, now);
                env.gain.linearRampToValueAtTime(0, now + 0.15);
                osc.connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.2);
                break;
            }
            case 'piston_in': {
                // Mechanical retract
                const osc = createTone(ctx, 250, 0.15, 'sawtooth');
                osc.frequency.linearRampToValueAtTime(150, now + 0.15);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.3, now);
                env.gain.linearRampToValueAtTime(0, now + 0.15);
                osc.connect(env).connect(output);
                osc.start(now); osc.stop(now + 0.2);
                break;
            }
            case 'gravel': {
                // Gritty noise for farming/digging
                const noise = createNoise(ctx, 0.15);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass';
                filter.frequency.value = 400 + Math.random() * 200;
                filter.Q.value = 1;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.4, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.15);
                break;
            }
            case 'roar': {
                // Dragon roar — deep saw + noise
                const osc = createTone(ctx, 100, 2.0, 'sawtooth');
                osc.frequency.exponentialRampToValueAtTime(50, now + 1.5);
                const noise = createNoise(ctx, 2.0);
                const filter = ctx.createBiquadFilter();
                filter.type = 'lowpass'; filter.frequency.value = 400;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.6, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 1.8);
                osc.connect(env).connect(output);
                noise.connect(filter).connect(env).connect(output);
                osc.start(now); osc.stop(now + 2.0);
                noise.start(now); noise.stop(now + 2.0);
                break;
            }
            case 'fuse': {
                // TNT Fuse — hissing noise
                const noise = createNoise(ctx, 4.0);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass'; filter.frequency.value = 1000; filter.Q.value = 1;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.2, now);
                env.gain.linearRampToValueAtTime(0.4, now + 3.5); // Rising intensity
                env.gain.linearRampToValueAtTime(0, now + 4.0);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 4.0);
                break;
            }
            case 'stone_break': {
                const noise = createNoise(ctx, 0.14);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass';
                filter.frequency.value = 520 + Math.random() * 180;
                filter.Q.value = 1.4;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.38, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
                const thud = createTone(ctx, 110 + Math.random() * 25, 0.1, 'triangle');
                const tEnv = ctx.createGain();
                tEnv.gain.setValueAtTime(0.24, now);
                tEnv.gain.exponentialRampToValueAtTime(0.005, now + 0.09);
                noise.connect(filter).connect(env).connect(output);
                thud.connect(tEnv).connect(output);
                noise.start(now); noise.stop(now + 0.14);
                thud.start(now); thud.stop(now + 0.1);
                break;
            }
            case 'wood_break': {
                const noise = createNoise(ctx, 0.12);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass';
                filter.frequency.value = 340 + Math.random() * 140;
                filter.Q.value = 2.6;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.36, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.11);
                const knock = createTone(ctx, 195 + Math.random() * 55, 0.09, 'sine');
                knock.frequency.exponentialRampToValueAtTime(95, now + 0.08);
                const kEnv = ctx.createGain();
                kEnv.gain.setValueAtTime(0.28, now);
                kEnv.gain.exponentialRampToValueAtTime(0.005, now + 0.09);
                noise.connect(filter).connect(env).connect(output);
                knock.connect(kEnv).connect(output);
                noise.start(now); noise.stop(now + 0.12);
                knock.start(now); knock.stop(now + 0.09);
                break;
            }
            case 'grass_break': {
                const noise = createNoise(ctx, 0.14);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass';
                filter.frequency.value = 1100 + Math.random() * 450;
                filter.Q.value = 0.8;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.28, now);
                env.gain.exponentialRampToValueAtTime(0.01, now + 0.13);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.14);
                break;
            }
            case 'sand_break': {
                const noise = createNoise(ctx, 0.16);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass';
                filter.frequency.value = 1550 + Math.random() * 550;
                filter.Q.value = 0.9;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.24, now);
                env.gain.exponentialRampToValueAtTime(0.008, now + 0.14);
                noise.connect(filter).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.16);
                break;
            }
            case 'glass_break': {
                const noise = createNoise(ctx, 0.24);
                const hp = ctx.createBiquadFilter();
                hp.type = 'highpass';
                hp.frequency.value = 2600;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.32, now);
                env.gain.exponentialRampToValueAtTime(0.005, now + 0.2);
                noise.connect(hp).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.24);
                for (let i = 0; i < 3; i++) {
                    const ping = createTone(ctx, 2200 + Math.random() * 2400, 0.14, 'sine');
                    const pEnv = ctx.createGain();
                    const t = now + i * 0.025;
                    pEnv.gain.setValueAtTime(0.14, t);
                    pEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
                    ping.connect(pEnv).connect(output);
                    ping.start(t); ping.stop(t + 0.14);
                }
                break;
            }
            case 'metal_break': {
                const osc1 = createTone(ctx, 640 + Math.random() * 140, 0.24, 'square');
                const osc2 = createTone(ctx, 1480 + Math.random() * 220, 0.18, 'sine');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.2, now);
                env.gain.exponentialRampToValueAtTime(0.005, now + 0.22);
                const bp = ctx.createBiquadFilter();
                bp.type = 'bandpass'; bp.frequency.value = 1200; bp.Q.value = 3;
                osc1.connect(bp).connect(env).connect(output);
                osc2.connect(env);
                osc1.start(now); osc1.stop(now + 0.24);
                osc2.start(now); osc2.stop(now + 0.18);
                break;
            }
            case 'leaves_break': {
                const noise = createNoise(ctx, 0.18);
                const bp = ctx.createBiquadFilter();
                bp.type = 'bandpass';
                bp.frequency.value = 1900 + Math.random() * 700;
                bp.Q.value = 1.2;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.18, now);
                env.gain.exponentialRampToValueAtTime(0.005, now + 0.16);
                noise.connect(bp).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.18);
                break;
            }
            case 'snow_break': {
                const noise = createNoise(ctx, 0.15);
                const lp = ctx.createBiquadFilter();
                lp.type = 'lowpass';
                lp.frequency.value = 1250 + Math.random() * 350;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.22, now);
                env.gain.exponentialRampToValueAtTime(0.005, now + 0.14);
                noise.connect(lp).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.15);
                break;
            }
            case 'wool_break': {
                const noise = createNoise(ctx, 0.1);
                const lp = ctx.createBiquadFilter();
                lp.type = 'lowpass';
                lp.frequency.value = 520;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.25, now);
                env.gain.exponentialRampToValueAtTime(0.005, now + 0.09);
                noise.connect(lp).connect(env).connect(output);
                noise.start(now); noise.stop(now + 0.1);
                break;
            }
            case 'netherrack_break': {
                const noise = createNoise(ctx, 0.15);
                const bp = ctx.createBiquadFilter();
                bp.type = 'bandpass';
                bp.frequency.value = 420 + Math.random() * 160;
                bp.Q.value = 2.0;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.35, now);
                env.gain.exponentialRampToValueAtTime(0.008, now + 0.13);
                const grit = createTone(ctx, 88 + Math.random() * 30, 0.12, 'sawtooth');
                const gEnv = ctx.createGain();
                gEnv.gain.setValueAtTime(0.14, now);
                gEnv.gain.exponentialRampToValueAtTime(0.004, now + 0.11);
                noise.connect(bp).connect(env).connect(output);
                grit.connect(gEnv).connect(output);
                noise.start(now); noise.stop(now + 0.15);
                grit.start(now); grit.stop(now + 0.12);
                break;
            }
            case 'obsidian_break': {
                const osc = createTone(ctx, 92, 0.28, 'triangle');
                osc.frequency.exponentialRampToValueAtTime(42, now + 0.26);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.45, now);
                env.gain.exponentialRampToValueAtTime(0.006, now + 0.26);
                const shimmer = createTone(ctx, 880 + Math.random() * 180, 0.22, 'sine');
                const sEnv = ctx.createGain();
                sEnv.gain.setValueAtTime(0.09, now);
                sEnv.gain.exponentialRampToValueAtTime(0.002, now + 0.2);
                osc.connect(env).connect(output);
                shimmer.connect(sEnv).connect(output);
                osc.start(now); osc.stop(now + 0.28);
                shimmer.start(now); shimmer.stop(now + 0.22);
                break;
            }
            case 'amethyst_break': {
                const freqs = [1046.5, 1318.5, 1568, 2093];
                const f = freqs[Math.floor(Math.random() * freqs.length)];
                const chime = createTone(ctx, f, 0.55, 'sine');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.18, now);
                env.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
                chime.connect(env).connect(output);
                chime.start(now); chime.stop(now + 0.55);
                break;
            }
        }
    } catch {
        // Audio not available
    }
}

// ─── Ambient Sound System ────────────────────────────────
let ambienceActive = false;
let ambienceTimer: ReturnType<typeof setInterval> | null = null;
let rainSource: AudioBufferSourceNode | null = null;
let rainGain: GainNode | null = null;

export function updateWeatherAudio(type: 'clear' | 'rain' | 'thunder', intensity: number): void {
    try {
        const ctx = getCtx();
        if (!ambienceGain) return;

        if (type === 'clear' || intensity <= 0) {
            if (rainGain) rainGain.gain.setTargetAtTime(0, ctx.currentTime, 0.5);
            return;
        }

        if (!rainSource) {
            rainSource = ctx.createBufferSource();
            rainSource.buffer = ensureNoiseBuffer(ctx);
            rainSource.loop = true;

            rainGain = ctx.createGain();
            rainGain.gain.value = 0;

            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = 800;

            rainSource.connect(filter).connect(rainGain).connect(ambienceGain);
            rainSource.start();
        }

        if (rainGain) {
            const targetVol = type === 'thunder' ? intensity * 0.35 : intensity * 0.2;
            rainGain.gain.setTargetAtTime(targetVol, ctx.currentTime, 0.5);
        }
    } catch { /* ignore */ }
}

let windSource: AudioBufferSourceNode | null = null;
let windGain: GainNode | null = null;

export function updateWindAudio(altitude: number, weatherIntensity: number): void {
    try {
        const ctx = getCtx();
        if (!ambienceGain) return;

        if (!windSource) {
            windSource = ctx.createBufferSource();
            windSource.buffer = ensureNoiseBuffer(ctx);
            windSource.loop = true;

            windGain = ctx.createGain();
            windGain.gain.value = 0;

            const filter = ctx.createBiquadFilter();
            filter.type = 'bandpass';
            filter.frequency.value = 400;
            filter.Q.value = 0.5;

            windSource.connect(filter).connect(windGain).connect(ambienceGain);
            windSource.start();
        }

        if (windGain) {
            // Wind is louder at high altitude and during storms
            const altFactor = Math.max(0, (altitude - 80) / 100);
            const targetVol = 0.02 + (altFactor * 0.08) + (weatherIntensity * 0.1);
            windGain.gain.setTargetAtTime(targetVol, ctx.currentTime, 1.0);
        }
    } catch { /* ignore */ }
}

export function startAmbience(): void {
    if (ambienceActive) return;
    ambienceActive = true;

    ambienceTimer = setInterval(() => {
        try {
            const ctx = getCtx();
            if (!ambienceGain) return;

            const s = useGameStore.getState();
            const weather = s.weather;
            const intensity = s.weatherIntensity;
            const playerPos = s.playerPos;
            const time = s.dayTime;

            updateWeatherAudio(weather, intensity);
            updateWindAudio(playerPos[1], intensity);

            const isNight = time > 0.75 || time < 0.25;
            const isUnderground = playerPos[1] < 40;

            const r = Math.random();
            if (weather === 'thunder' && Math.random() < 0.25) {
                // Thunder crash
                playSound('explode', [
                    (Math.random() - 0.5) * 400,
                    150,
                    (Math.random() - 0.5) * 400
                ]);
            } else if (isUnderground && r < 0.1) {
                // Cave eerie sound
                const freq = 100 + Math.random() * 100;
                const osc = createTone(ctx, freq, 2, 'sine');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0, ctx.currentTime);
                env.gain.linearRampToValueAtTime(0.04, ctx.currentTime + 1);
                env.gain.linearRampToValueAtTime(0, ctx.currentTime + 2);
                osc.connect(env).connect(ambienceGain);
                osc.start(); osc.stop(ctx.currentTime + 2);
            } else if (!isUnderground && !isNight && weather === 'clear' && r < 0.12) {
                // Bird chirp (Only day, clear sky, surface)
                const base = 1200 + Math.random() * 1000;
                const osc = createTone(ctx, base, 0.2, 'sine');
                osc.frequency.exponentialRampToValueAtTime(base + 500, ctx.currentTime + 0.1);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.03, ctx.currentTime);
                env.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
                osc.connect(env).connect(ambienceGain);
                osc.start(); osc.stop(ctx.currentTime + 0.2);
            } else if (isUnderground && r < 0.05) {
                // Drip
                const osc = createTone(ctx, 3000 + Math.random() * 1000, 0.05, 'sine');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.02, ctx.currentTime);
                env.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
                osc.connect(env).connect(ambienceGain);
                osc.start(); osc.stop(ctx.currentTime + 0.06);
            }
        } catch { /* ignore */ }
    }, 2000);
}

export function stopAmbience(): void {
    ambienceActive = false;
    if (ambienceTimer) { clearInterval(ambienceTimer); ambienceTimer = null; }
}

// ─── Procedural Music ────────────────────────────────────
let musicActive = false;
let musicTimer: ReturnType<typeof setInterval> | null = null;

export function startMusic(): void {
    if (musicActive) return;
    musicActive = true;

    const notes = [261, 293, 329, 349, 392, 440, 493, 523]; // C4 to C5
    const pentatonic = [261, 293, 329, 392, 440]; // C D E G A

    musicTimer = setInterval(() => {
        try {
            const ctx = getCtx();
            if (!musicGain) return;

            const freq = pentatonic[Math.floor(Math.random() * pentatonic.length)];
            const octave = Math.random() > 0.5 ? 0.5 : 1;

            const osc = createTone(ctx, freq * octave, 2, 'sine');
            const osc2 = createTone(ctx, freq * octave * 1.5, 2, 'sine'); // Fifth
            const env = ctx.createGain();
            env.gain.setValueAtTime(0, ctx.currentTime);
            env.gain.linearRampToValueAtTime(0.08, ctx.currentTime + 0.5);
            env.gain.linearRampToValueAtTime(0, ctx.currentTime + 1.8);

            const reverb = ctx.createBiquadFilter();
            reverb.type = 'lowpass'; reverb.frequency.value = 800;

            osc.connect(reverb).connect(env).connect(musicGain);
            osc2.connect(env);
            osc.start(); osc.stop(ctx.currentTime + 2);
            osc2.start(); osc2.stop(ctx.currentTime + 2);
        } catch { /* ignore */ }
    }, 2500 + Math.random() * 3000);
}

export function stopMusic(): void {
    musicActive = false;
    if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
}

// ─── Music Discs (Procedural Tracks) ─────────────────────
type MusicDiscTrack = 'muzo' | 'retro' | 'creepy' | 'chill' | 'disco' | 'ambient' | 'techno' | 'synth' | 'orbit' | 'ember' | 'rainroom' | 'glitch';

function trackDiscOscillator(osc: OscillatorNode): void {
    currentDiscOscillators.add(osc);
    osc.addEventListener('ended', () => currentDiscOscillators.delete(osc), { once: true });
}

function trackDiscSource(source: AudioBufferSourceNode): void {
    currentDiscSources.add(source);
    source.addEventListener('ended', () => currentDiscSources.delete(source), { once: true });
}

function scheduleDiscNote(
    ctx: AudioContext,
    output: AudioNode,
    frequency: number,
    time: number,
    duration: number,
    waveform: OscillatorType,
    volume: number,
): void {
    const osc = createTone(ctx, frequency, duration, waveform);
    const envelope = ctx.createGain();
    const attack = Math.min(0.08, duration * 0.25);
    envelope.gain.setValueAtTime(0, time);
    envelope.gain.linearRampToValueAtTime(volume, time + attack);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    osc.connect(envelope).connect(output);
    osc.start(time);
    osc.stop(time + duration);
    trackDiscOscillator(osc);
}

export function stopMusicDisc(): void {
    currentDiscSources.forEach((source) => {
        try { source.stop(); } catch { /* already ended */ }
    });
    currentDiscOscillators.forEach(osc => {
        try { osc.stop(); } catch { /* already ended */ }
    });
    currentDiscSources.clear();
    currentDiscOscillators.clear();
}

export function playMusicDisc(track: MusicDiscTrack): void {
    stopMusicDisc();
    const ctx = getCtx();
    if (!discGain) return;
    const gain = discGain; // Local variable for TS inference

    if (track === 'muzo') {
        // "Muzo" track: Happy bouncy pentatonic melody (Lengthened)
        const tempo = 0.4;
        const notes = [440, 493, 523, 587, 659, 739, 880]; // A4 B4 C5 D5 E5 F#5 A5
        for (let i = 0; i < 128; i++) {
            const time = ctx.currentTime + i * tempo;
            const freq = notes[Math.floor(Math.random() * notes.length)];
            const type = i % 8 === 0 ? 'triangle' : 'sine';
            const osc = createTone(ctx, freq, 0.4, type as OscillatorType);
            const env = ctx.createGain();
            env.gain.setValueAtTime(0, time);
            env.gain.linearRampToValueAtTime(0.08, time + 0.05);
            env.gain.exponentialRampToValueAtTime(0.001, time + 0.3);
            osc.connect(env).connect(gain);
            osc.start(time); osc.stop(time + 0.4);
            trackDiscOscillator(osc);

            // Bass support
            if (i % 4 === 0) {
                const bassOsc = createTone(ctx, freq / 2, 0.8, 'sine');
                const bassEnv = ctx.createGain();
                bassEnv.gain.setValueAtTime(0, time);
                bassEnv.gain.linearRampToValueAtTime(0.05, time + 0.1);
                bassEnv.gain.exponentialRampToValueAtTime(0.001, time + 0.7);
                bassOsc.connect(bassEnv).connect(gain);
                bassOsc.start(time); bassOsc.stop(time + 0.8);
                trackDiscOscillator(bassOsc);
            }
        }
    } else if (track === 'retro') {
        // "Retro" track: Deep bass + square wave lead (Lengthened)
        const tempo = 0.5;
        const bassNotes = [110, 130, 98, 87, 110, 146, 164, 123];
        for (let i = 0; i < 80; i++) {
            const time = ctx.currentTime + i * tempo;
            const freq = bassNotes[Math.floor(i / 2) % bassNotes.length];
            const osc = createTone(ctx, freq, 0.6, 'square');
            const env = ctx.createGain();
            env.gain.setValueAtTime(0, time);
            env.gain.linearRampToValueAtTime(0.07, time + 0.1);
            env.gain.exponentialRampToValueAtTime(0.001, time + 0.5);
            osc.connect(env).connect(gain);
            osc.start(time); osc.stop(time + 0.6);
            trackDiscOscillator(osc);

            // Arpeggio lead
            const arpNotes = [freq * 2, freq * 3, freq * 4, freq * 2.5];
            const tOffset = (i % 4) * (tempo / 4);
            const leadOsc = createTone(ctx, arpNotes[i % 4], 0.2, 'sawtooth');
            const leadEnv = ctx.createGain();
            leadEnv.gain.setValueAtTime(0, time + tOffset);
            leadEnv.gain.linearRampToValueAtTime(0.02, time + tOffset + 0.05);
            leadEnv.gain.exponentialRampToValueAtTime(0.001, time + tOffset + 0.15);
            leadOsc.connect(leadEnv).connect(gain);
            leadOsc.start(time + tOffset); leadOsc.stop(time + tOffset + 0.2);
            trackDiscOscillator(leadOsc);
        }
    } else if (track === 'creepy') {
        // "Creepy" track: Dark ambient / discordant (New)
        const steps = 40;
        for (let i = 0; i < steps; i++) {
            const time = ctx.currentTime + i * 1.5;
            const baseFreq = 50 + Math.random() * 100;
            // Dissonant clusters
            [1, 1.05, 1.414, 1.5].forEach(mult => {
                const osc = createTone(ctx, baseFreq * mult, 2.5, 'sine');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0, time);
                env.gain.linearRampToValueAtTime(0.03, time + 1.0);
                env.gain.exponentialRampToValueAtTime(0.001, time + 2.5);
                osc.connect(env).connect(gain);
                osc.start(time); osc.stop(time + 3.0);
                trackDiscOscillator(osc);
            });
            // High pitch whistles
            if (i % 3 === 0) {
                const highOsc = createTone(ctx, 2000 + Math.random() * 3000, 1.0, 'sine');
                const highEnv = ctx.createGain();
                highEnv.gain.setValueAtTime(0, time + 0.5);
                highEnv.gain.linearRampToValueAtTime(0.01, time + 0.8);
                highEnv.gain.exponentialRampToValueAtTime(0.001, time + 1.5);
                highOsc.connect(highEnv).connect(gain);
                highOsc.start(time + 0.5); highOsc.stop(time + 2.0);
                trackDiscOscillator(highOsc);
            }
        }
    } else if (track === 'disco') {
        // "Disco" track: Funky syncopated bass and rhythmic noise (New)
        const tempo = 0.25;
        for (let i = 0; i < 120; i++) {
            const time = ctx.currentTime + i * tempo;
            // Bass
            if (i % 2 === 0) {
                const freq = [110, 130, 146, 164][(i / 8) % 4];
                const osc = createTone(ctx, freq, 0.2, 'triangle');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.1, time);
                env.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
                osc.connect(env).connect(gain);
                osc.start(time); osc.stop(time + 0.2);
                trackDiscOscillator(osc);
            }
            // Percussive "snare" noise
            if (i % 4 === 2) {
                const noise = createNoise(ctx, 0.1);
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass'; filter.frequency.value = 1200;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.03, time);
                env.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
                noise.connect(filter).connect(env).connect(gain);
                noise.start(time); noise.stop(time + 0.1);
                trackDiscSource(noise);
            }
        }
    } else if (track === 'ambient') {
        // "Ambient" track: Evolving lush pads (New)
        const tempo = 4.0;
        const notes = [261.63, 329.63, 392.00, 493.88, 523.25]; // C major family
        for (let i = 0; i < 20; i++) {
            const time = ctx.currentTime + i * tempo;
            const freq = notes[Math.floor(Math.random() * notes.length)];
            const osc = createTone(ctx, freq, tempo * 1.5, 'sine');
            const env = ctx.createGain();
            env.gain.setValueAtTime(0, time);
            env.gain.linearRampToValueAtTime(0.05, time + tempo / 2);
            env.gain.linearRampToValueAtTime(0, time + tempo * 1.2);
            osc.connect(env).connect(gain);
            osc.start(time); osc.stop(time + tempo * 1.5);
            trackDiscOscillator(osc);

            // Random high twinkles
            if (i % 2 === 0) {
                const hFreq = freq * 4;
                const hOsc = createTone(ctx, hFreq, 1.0, 'sine');
                const hEnv = ctx.createGain();
                hEnv.gain.setValueAtTime(0, time + 1.0);
                hEnv.gain.linearRampToValueAtTime(0.02, time + 1.2);
                hEnv.gain.exponentialRampToValueAtTime(0.001, time + 2.0);
                hOsc.connect(hEnv).connect(gain);
                hOsc.start(time + 1.0); hOsc.stop(time + 2.5);
                trackDiscOscillator(hOsc);
            }
        }
    } else if (track === 'techno') {
        // "Techno" track: Driving square lead and fast sub (New)
        const tempo = 0.15;
        for (let i = 0; i < 200; i++) {
            const time = ctx.currentTime + i * tempo;
            // Kick-like pulse
            if (i % 4 === 0) {
                const kick = createTone(ctx, 60, 0.1, 'sine');
                kick.frequency.exponentialRampToValueAtTime(30, time + 0.1);
                const kEnv = ctx.createGain();
                kEnv.gain.setValueAtTime(0.15, time);
                kEnv.gain.exponentialRampToValueAtTime(0.001, time + 0.1);
                kick.connect(kEnv).connect(gain);
                kick.start(time); kick.stop(time + 0.15);
                trackDiscOscillator(kick);
            }
            // Driving lead
            const notes = [220, 261, 293, 220];
            const osc = createTone(ctx, notes[(i / 4) % 4], 0.1, 'sawtooth');
            const env = ctx.createGain();
            env.gain.setValueAtTime(0.04, time);
            env.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass'; filter.frequency.value = 800 + Math.sin(i * 0.1) * 400;
            osc.connect(filter).connect(env).connect(gain);
            osc.start(time); osc.stop(time + 0.12);
            trackDiscOscillator(osc);
        }
    } else if (track === 'synth') {
        // "Synth" track: 80s chords and resonant sweeps (New)
        const tempo = 1.0;
        const chords = [
            [440, 554, 659], // A
            [349, 440, 523], // F
            [392, 493, 587], // G
            [329, 415, 493]  // E
        ];
        for (let i = 0; i < 40; i++) {
            const time = ctx.currentTime + i * tempo;
            const chord = chords[i % chords.length];
            chord.forEach((f) => {
                const osc = createTone(ctx, f, 1.2, 'sawtooth');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0, time);
                env.gain.linearRampToValueAtTime(0.03, time + 0.1);
                env.gain.exponentialRampToValueAtTime(0.001, time + 0.9);
                const filter = ctx.createBiquadFilter();
                filter.type = 'lowpass'; filter.frequency.value = 1500;
                osc.connect(filter).connect(env).connect(gain);
                osc.start(time); osc.stop(time + 1.2);
                trackDiscOscillator(osc);
            });
            // Gliding lead on top
            if (i % 2 === 0) {
                const lOsc = createTone(ctx, chord[1] * 2, 0.8, 'square');
                const lEnv = ctx.createGain();
                lEnv.gain.setValueAtTime(0, time + 0.2);
                lEnv.gain.linearRampToValueAtTime(0.02, time + 0.3);
                lEnv.gain.exponentialRampToValueAtTime(0.001, time + 0.7);
                lOsc.connect(lEnv).connect(gain);
                lOsc.start(time + 0.2); lOsc.stop(time + 0.8);
                trackDiscOscillator(lOsc);
            }
        }
    } else if (track === 'chill') {
        // "Chill" track: Smooth synth pads (New)
        const tempo = 2.0;
        const chords = [
            [261, 329, 392, 493], // Cmaj7
            [349, 440, 523, 659], // Fmaj7
            [293, 349, 440, 587], // Dmin7
            [392, 493, 587, 783]  // G7
        ];
        for (let i = 0; i < 30; i++) {
            const time = ctx.currentTime + i * tempo;
            const chord = chords[i % chords.length];
            chord.forEach(freq => {
                const osc = createTone(ctx, freq, 2.5, 'triangle');
                const env = ctx.createGain();
                env.gain.setValueAtTime(0, time);
                env.gain.linearRampToValueAtTime(0.04, time + 0.5);
                env.gain.exponentialRampToValueAtTime(0.001, time + 2.0);
                osc.connect(env).connect(gain);
                osc.start(time); osc.stop(time + 3.0);
                trackDiscOscillator(osc);
            });
            // Soft melody on top
            if (i % 2 === 0) {
                const melFreq = chord[Math.floor(Math.random() * chord.length)] * 2;
                const melOsc = createTone(ctx, melFreq, 1.5, 'sine');
                const melEnv = ctx.createGain();
                melEnv.gain.setValueAtTime(0, time + 0.5);
                melEnv.gain.linearRampToValueAtTime(0.03, time + 1.0);
                melEnv.gain.exponentialRampToValueAtTime(0.001, time + 2.0);
                melOsc.connect(melEnv).connect(gain);
                melOsc.start(time + 0.5); melOsc.stop(time + 2.5);
                trackDiscOscillator(melOsc);
            }
        }
    } else if (track === 'orbit') {
        const scale = [392, 440, 523.25, 587.33, 659.25, 783.99, 880];
        const motif = [0, 2, 4, 5, 3, 6, 4, 2, 1, 3, 5, 4, 6, 3, 2, 4];
        const tempo = 0.3;
        for (let i = 0; i < 96; i++) {
            const time = ctx.currentTime + i * tempo;
            const note = scale[motif[i % motif.length]];
            scheduleDiscNote(ctx, gain, note, time, 0.26, 'triangle', 0.035);
            if (i % 8 === 0) {
                const bass = [98, 110, 130.81, 146.83][Math.floor(i / 8) % 4];
                scheduleDiscNote(ctx, gain, bass, time, 1.8, 'sine', 0.035);
            }
            if (i % 12 === 6) scheduleDiscNote(ctx, gain, note * 2, time + 0.08, 0.18, 'sine', 0.012);
        }
    } else if (track === 'ember') {
        const chords = [
            [110, 164.81, 220, 261.63],
            [98, 146.83, 196, 246.94],
            [130.81, 164.81, 196, 261.63],
            [87.31, 130.81, 174.61, 220],
        ];
        for (let bar = 0; bar < 10; bar++) {
            const time = ctx.currentTime + bar * 2.8;
            const chord = chords[bar % chords.length];
            chord.forEach((frequency, i) => {
                scheduleDiscNote(ctx, gain, frequency, time, 2.6, i === 0 ? 'sine' : 'triangle', 0.025);
            });
            const melody = chord[(bar * 3 + 1) % chord.length] * 2;
            scheduleDiscNote(ctx, gain, melody, time + 0.65, 0.55, 'sine', 0.026);
            scheduleDiscNote(ctx, gain, melody * 1.25, time + 1.65, 0.4, 'triangle', 0.018);
        }
    } else if (track === 'rainroom') {
        const scale = [174.61, 207.65, 261.63, 311.13, 349.23, 415.3];
        const pattern = [2, 5, 3, 1, 4, 2, 0, 3, 5, 4, 1, 2];
        for (let i = 0; i < 72; i++) {
            const time = ctx.currentTime + i * 0.4;
            const note = scale[pattern[i % pattern.length]];
            scheduleDiscNote(ctx, gain, note, time, 0.36, 'sine', 0.028);
            if (i % 6 === 0) scheduleDiscNote(ctx, gain, note * 2.01, time + 0.12, 0.7, 'sine', 0.012);
            if (i % 12 === 0) scheduleDiscNote(ctx, gain, scale[(i / 12) % scale.length] / 2, time, 1.4, 'triangle', 0.022);
        }
    } else if (track === 'glitch') {
        const scale = [130.81, 155.56, 196, 233.08, 261.63, 311.13, 392, 466.16];
        const pattern = [0, 4, 2, 6, 3, 7, 2, 5, 1, 6, 4, 3, 7, 2, 5, 0];
        const rhythm = [true, false, true, true, false, true, false, false];
        for (let i = 0; i < 128; i++) {
            const time = ctx.currentTime + i * 0.18;
            if (rhythm[i % rhythm.length]) {
                const note = scale[pattern[i % pattern.length]];
                scheduleDiscNote(ctx, gain, note, time, 0.14, i % 4 === 0 ? 'square' : 'sawtooth', 0.025);
            }
            if (i % 8 === 0) {
                const bass = scale[(i / 8 * 3) % scale.length] / 2;
                scheduleDiscNote(ctx, gain, bass, time, 0.3, 'square', 0.035);
            }
        }
    }
}

// ─── Procedural Ambient Piano Music (C418-inspired, 6 tracks) ──────
interface AmbientTrack {
    id: string;
    name: string;
    chords: number[][];
    wave: OscillatorType;
    stepDelay: number;
    duration: number;
    volume: number;
    octaveSpread: number;
}

const C418_AMBIENT_TRACKS: AmbientTrack[] = [
    {
        id: 'sweden',
        name: 'Sweden (C418 Style)',
        chords: [
            [261.63, 329.63, 392.00, 493.88], // Cmaj7
            [220.00, 261.63, 329.63, 392.00], // Am7
            [174.61, 220.00, 261.63, 349.23], // Fmaj7
            [196.00, 246.94, 293.66, 392.00], // G
        ],
        wave: 'sine',
        stepDelay: 0.45,
        duration: 3.8,
        volume: 0.052,
        octaveSpread: 1,
    },
    {
        id: 'subwoofer_lullaby',
        name: 'Subwoofer Lullaby',
        chords: [
            [130.81, 196.00, 246.94, 329.63], // Cmaj7 low
            [146.83, 220.00, 261.63, 329.63], // Dm9
            [110.00, 164.81, 196.00, 261.63], // Am7 low
            [174.61, 220.00, 261.63, 329.63], // Fmaj7
        ],
        wave: 'triangle',
        stepDelay: 0.65,
        duration: 4.5,
        volume: 0.042,
        octaveSpread: 1,
    },
    {
        id: 'wet_hands',
        name: 'Wet Hands',
        chords: [
            [293.66, 369.99, 440.00, 587.33], // D
            [246.94, 293.66, 369.99, 440.00], // Bm7
            [196.00, 246.94, 293.66, 369.99], // Gmaj7
            [220.00, 277.18, 329.63, 440.00], // A
        ],
        wave: 'sine',
        stepDelay: 0.32,
        duration: 3.0,
        volume: 0.048,
        octaveSpread: 2,
    },
    {
        id: 'mice_on_venus',
        name: 'Mice on Venus',
        chords: [
            [196.00, 293.66, 329.63, 392.00], // G6
            [164.81, 246.94, 293.66, 392.00], // Em7
            [130.81, 196.00, 246.94, 293.66], // Cmaj9
            [146.83, 220.00, 293.66, 329.63], // Dsus2
        ],
        wave: 'sine',
        stepDelay: 0.55,
        duration: 4.2,
        volume: 0.046,
        octaveSpread: 1,
    },
    {
        id: 'haggstrom',
        name: 'Haggstrom',
        chords: [
            [246.94, 293.66, 369.99, 493.88], // Bm
            [185.00, 220.00, 277.18, 369.99], // F#m
            [196.00, 246.94, 293.66, 392.00], // G
            [220.00, 277.18, 329.63, 440.00], // A
        ],
        wave: 'triangle',
        stepDelay: 0.48,
        duration: 4.0,
        volume: 0.038,
        octaveSpread: 1,
    },
    {
        id: 'clark',
        name: 'Clark',
        chords: [
            [174.61, 261.63, 329.63, 349.23], // Fmaj7
            [146.83, 220.00, 261.63, 349.23], // Dm7
            [130.81, 196.00, 261.63, 329.63], // C
            [196.00, 246.94, 293.66, 349.23], // G7
        ],
        wave: 'sine',
        stepDelay: 0.72,
        duration: 5.0,
        volume: 0.04,
        octaveSpread: 1,
    },
];

let ambientMusicTimer: ReturnType<typeof setInterval> | null = null;
let ambientChordIdx = 0;
let ambientTrackIdx = 0;

export function getCurrentAmbientTrack(): { id: string; name: string } {
    const track = C418_AMBIENT_TRACKS[ambientTrackIdx % C418_AMBIENT_TRACKS.length];
    return { id: track.id, name: track.name };
}

export function skipAmbientTrack(): { id: string; name: string } {
    ambientTrackIdx = (ambientTrackIdx + 1) % C418_AMBIENT_TRACKS.length;
    ambientChordIdx = 0;
    return getCurrentAmbientTrack();
}

export function startAmbientMusic(): void {
    if (ambientMusicTimer !== null) return;
    ambientMusicTimer = setInterval(() => {
        try {
            const s = useGameStore.getState();
            if (s.screen !== 'playing' || s.settings.musicVolume <= 0.01) return;
            const ctx = getCtx();
            if (!musicGain) return;
            const now = ctx.currentTime;
            const track = C418_AMBIENT_TRACKS[ambientTrackIdx % C418_AMBIENT_TRACKS.length];
            const chord = track.chords[ambientChordIdx % track.chords.length];
            ambientChordIdx++;

            // Rotate smoothly to the next C418-style track every 2 full chord cycles
            if (ambientChordIdx >= track.chords.length * 2) {
                ambientChordIdx = 0;
                ambientTrackIdx = (ambientTrackIdx + 1) % C418_AMBIENT_TRACKS.length;
            }

            const lp = ctx.createBiquadFilter();
            lp.type = 'lowpass';
            lp.frequency.value = 1450;
            lp.connect(musicGain);

            chord.forEach((freq, i) => {
                if (Math.random() < 0.22 && i > 0) return;
                const t = now + i * track.stepDelay + Math.random() * 0.22;
                const octaveBoost = track.octaveSpread > 1 && i === chord.length - 1 && Math.random() < 0.45 ? 2 : 1;
                const osc = createTone(ctx, freq * octaveBoost, track.duration, track.wave);
                const env = ctx.createGain();
                env.gain.setValueAtTime(0.0001, t);
                env.gain.linearRampToValueAtTime(track.volume, t + 0.09);
                env.gain.exponentialRampToValueAtTime(0.0006, t + track.duration - 0.15);
                osc.connect(env).connect(lp);
                osc.start(t);
                osc.stop(t + track.duration);
            });

            // Occasional high C418-style piano echo note
            if (Math.random() < 0.35) {
                const echoFreq = chord[Math.floor(Math.random() * chord.length)] * 2;
                const echoTime = now + 2.2 + Math.random() * 1.4;
                const echoOsc = createTone(ctx, echoFreq, 2.4, 'sine');
                const echoEnv = ctx.createGain();
                echoEnv.gain.setValueAtTime(0.0001, echoTime);
                echoEnv.gain.linearRampToValueAtTime(track.volume * 0.45, echoTime + 0.06);
                echoEnv.gain.exponentialRampToValueAtTime(0.0005, echoTime + 2.2);
                echoOsc.connect(echoEnv).connect(lp);
                echoOsc.start(echoTime);
                echoOsc.stop(echoTime + 2.4);
            }
        } catch { /* audio unavailable */ }
    }, 6400);
}

export function stopAmbientMusic(): void {
    if (ambientMusicTimer !== null) {
        clearInterval(ambientMusicTimer);
        ambientMusicTimer = null;
    }
}
