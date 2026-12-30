/**
 * Game Store — Zustand (Expanded with Inventory System)
 *
 * Includes:
 *   - Survival inventory with item collection
 *   - Game modes (survival/creative/spectator)
 *   - Main menu state
 *   - Settings
 *   - Crafting grid
 *   - Multiplayer-ready
 *   - GUI lock management (prevents ESC overlap)
 */

import { create } from 'zustand';
import { emitEngineEvent } from '../core/engineEvents';
import { initializeTerrainKernel } from '../core/terrainKernel';

let wasmComputeArmorReduction: ((damage: number, armorPoints: number) => number) | null = null;
void initializeTerrainKernel()
    .then((k) => { wasmComputeArmorReduction = k.computeArmorReduction; })
    .catch(() => {});
import { BlockType, DEFAULT_HOTBAR, EMPTY_HOTBAR, BLOCK_DATA } from '../core/blockTypes';
import { saveChunk, savePlayerState, loadPlayerState, clearAllChunks, clearPlayerState, PlayerSaveState } from '../core/storage';
import { blockIndex, CHUNK_VOLUME, MAX_HEIGHT } from '../core/terrainGen';
import { findSmeltingRecipe, FUEL_VALUES } from '../core/crafting';
import { playSound } from '../audio/sounds';

// ─── Helpers ─────────────────────────────────────────────
export const chunkKey = (cx: number, cz: number): string => `${cx},${cz}`;
export const blockKey = (lx: number, y: number, lz: number): string => `${lx},${y},${lz}`;

export const LIGHT_SOURCE_IDS = new Set([
    BlockType.TORCH, BlockType.REDSTONE_TORCH, BlockType.GLOWSTONE,
    BlockType.LANTERN, BlockType.SOUL_LANTERN, BlockType.SOUL_TORCH,
    BlockType.SEA_LANTERN, BlockType.OCHRE_FROGLIGHT, BlockType.VERDANT_FROGLIGHT,
    BlockType.PEARLESCENT_FROGLIGHT, BlockType.BEACON, BlockType.REDSTONE_LAMP,
    BlockType.LAVA, BlockType.FURNACE_ON, BlockType.CRYING_OBSIDIAN,
    BlockType.NETHER_PORTAL_BLOCK, BlockType.END_PORTAL_BLOCK,
    BlockType.SCULK_CATALYST, BlockType.SCULK_SENSOR
]);

// ─── Types ───────────────────────────────────────────────
export type GameMode = 'survival' | 'creative' | 'spectator';
export type GameScreen = 'mainMenu' | 'worldCreate' | 'settings' | 'mods' | 'keybinds' | 'multiplayer' | 'preparing' | 'playing' | 'paused' | 'credits';
export type Dimension = 'overworld' | 'nether' | 'end';
export const MAX_RENDER_DISTANCE = 64;

// ── GameState Interface ───────────────────────────────────
/** Which overlay is open (only one at a time) */
export type ActiveOverlay = 'none' | 'pause' | 'inventory' | 'crafting' | 'furnace' | 'chest' | 'moduleCrash';

export interface InventorySlot {
    id: number;   // block/item type
    count: number;
    durability?: number; // current durability left
    featherFalling?: number; // enchantment level 1-4 (only for boots)
}

export type Difficulty = 'peaceful' | 'easy' | 'normal' | 'hard';

export interface Keybinds {
    forward: string;
    backward: string;
    left: string;
    right: string;
    jump: string;
    sprint: string;
    sneak: string;
    inventory: string;
    drop: string;
    chat: string;
    command: string;
    [key: string]: string;
}

export interface GameSettings {
    renderDistance: number;
    fov: number;
    sensitivity: number;
    soundVolume: number;
    musicVolume: number;
    graphics: 'fast' | 'fancy' | 'fabulous' | 'extreme' | 'potato';
    showFps: boolean;
    forcePathTracer: boolean;
    showStatsGl: boolean;
    rendererBackend: 'auto' | 'webgpu' | 'webgl2';
    viewBobbing: boolean;
    difficulty: Difficulty;
    guiScale: number;
    particles: 'all' | 'decreased' | 'minimal';
    smoothLighting: boolean;
    fullscreen: boolean;
    brightness: number; // 0.01 to 1.0
    allowModdedMultiplayer: boolean;
    showTouchControlsOnDesktop: boolean;
    language: string;
    keybinds: Keybinds;
}

export interface ArmorSlots {
    helmet: InventorySlot;
    chestplate: InventorySlot;
    leggings: InventorySlot;
    boots: InventorySlot;
}

export interface ChestData {
    slots: InventorySlot[];
    isOpen?: boolean;
}

export interface DroppedItem {
    id: string;
    type: number;
    pos: [number, number, number];
    dimension?: string;
    velocity?: [number, number, number];
}

export interface FallingBlock {
    id: string;
    type: number;
    pos: [number, number, number];
    dimension?: Dimension;
    velocity?: [number, number, number];
    isDebris?: boolean;
}

export interface ArrowEntity {
    id: string;
    pos: [number, number, number];
    velocity: [number, number, number];
    ownerId?: string;
}

export interface TNTPrimedEntity {
    id: string;
    pos: [number, number, number];
    fuse: number; // in ticks (default 80 = 4s)
}

export interface EyeOfEnderEntity {
    id: string;
    pos: [number, number, number];
    target: [number, number];
}

export interface EnderPearlEntity {
    id: string;
    pos: [number, number, number];
    velocity: [number, number, number];
}

export interface FurnaceState {
    inputSlot: InventorySlot;
    fuelSlot: InventorySlot;
    outputSlot: InventorySlot;
    burnTimeRemaining: number;   // ticks remaining of current fuel
    burnTimeTotal: number;       // total burn time of current fuel
    cookProgress: number;        // ticks cooked so far
    cookTimeTotal: number;       // ticks needed (200 = 10s at 20tps)
}

export interface PistonData {
    x: number;
    y: number;
    z: number;
    direction: number; // 0-5
    extended: boolean;
    type: 'normal' | 'sticky';
}

export interface GameState {
    // ── Screen / Menu ─────────────────────────────────────
    screen: GameScreen;
    setScreen: (s: GameScreen) => void;
    preparationProgress: number;
    preparationStatus: string;
    setPreparation: (progress: number, status: string) => void;

    // ── Overlay Management (prevents ESC conflicts) ───────
    activeOverlay: ActiveOverlay;
    setOverlay: (o: ActiveOverlay) => void;

    // ── Game Mode ─────────────────────────────────────────
    gameMode: GameMode;
    setGameMode: (m: GameMode) => void;

    // ── World ─────────────────────────────────────────────
    chunks: Record<string, Uint16Array>;
    /** Network edits kept until their base terrain chunk has loaded. */
    networkBlockOverrides: Record<string, Record<number, number>>;
    lightSources: Record<string, number[]>; // indices of light-emitting blocks
    chunkVersions: Record<string, number>;

    generatedChunks: Set<string>;
    worldSeed: number;
    worldName: string;
    setWorldName: (name: string) => void;

    arrows: Record<string, ArrowEntity>;
    addArrow: (pos: [number, number, number], velocity: [number, number, number]) => void;
    removeArrow: (id: string, fromNetwork?: boolean) => void;

    primedTNT: TNTPrimedEntity[];
    spawnTNT: (pos: [number, number, number], fuse?: number, fromNetwork?: boolean) => void;
    removeTNT: (id: string, fromNetwork?: boolean) => void;
    updateTNT: (id: string, fuse: number) => void;

    eyesOfEnder: Record<string, EyeOfEnderEntity>;
    addEyeOfEnder: (pos: [number, number, number], target: [number, number]) => void;
    removeEyeOfEnder: (id: string) => void;

    pearls: Record<string, EnderPearlEntity>;
    addPearl: (pos: [number, number, number], velocity: [number, number, number]) => void;
    removePearl: (id: string) => void;

    setChunkData: (cx: number, cz: number, dimension: string, data: Uint16Array, persist?: boolean) => void;
    getBlock: (x: number, y: number, z: number) => number;
    addBlock: (x: number, y: number, z: number, typeId: number, fromNetwork?: boolean) => void;
    addBlocks: (blocks: { x: number, y: number, z: number, typeId: number }[], fromNetwork?: boolean, skipRedstone?: boolean) => void;
    removeBlock: (x: number, y: number, z: number, fromNetwork?: boolean) => void;
    removeBlocks: (blocks: [number, number, number][], fromNetwork?: boolean, skipRedstone?: boolean) => void;
    bumpVersion: (cx: number, cz: number) => void;
    resetWorld: () => void;
    setWorldSeed: (seed: number) => void;
    unloadChunkData: (keys: string[]) => void;
    getBlockPower: (x: number, y: number, z: number) => number;
    setBlockPower: (x: number, y: number, z: number, power: number) => void;

    // ── Weather ───────────────────────────────────────────
    weather: 'clear' | 'rain' | 'thunder';
    weatherIntensity: number; // 0..1 for transitions
    setWeather: (w: 'clear' | 'rain' | 'thunder', intensity?: number) => void;

    // ── Player ────────────────────────────────────────────
    playerPos: [number, number, number];
    setPlayerPos: (p: [number, number, number]) => void;
    playerVel: [number, number, number];
    setPlayerVel: (v: [number, number, number]) => void;
    playerRot: [number, number];
    setPlayerRot: (r: [number, number]) => void;

    health: number;
    maxHealth: number;
    hunger: number;
    maxHunger: number;
    saturation: number;
    setSaturation: (value: number) => void;
    consumeFood: (amount: number) => void;
    absorption: number;
    setAbsorption: (a: number) => void;
    setHealth: (h: number, source?: string) => void;
    takeDamage: (amount: number, options?: { ignoreArmor?: boolean, source?: string }) => void;
    setHunger: (h: number) => void;

    // ── Settings ──────────────────────────────────────────

    // ── XP System ──────────────────────────────────────────
    xp: number;
    xpLevel: number;
    xpProgress: number;
    addXp: (amount: number) => void;

    // ── Oxygen (underwater) ────────────────────────────────
    oxygen: number;
    maxOxygen: number;
    setOxygen: (o: number) => void;
    isUnderwater: boolean;
    setUnderwater: (v: boolean) => void;

    // ── Death ──────────────────────────────────────────────
    isDead: boolean;
    deathReason: string | null;
    setDead: (v: boolean, reason?: string | null) => void;

    // ── Additional block states ────────────────────────────
    doors: Record<string, number>;
    setDoorState: (key: string, originalType: number | null) => void;

    // ── Hotbar / Inventory / Item Collection ──────────────
    hotbarSlot: number;
    setHotbarSlot: (s: number) => void;
    hotbar: InventorySlot[];
    setHotbar: (h: InventorySlot[]) => void;
    inventory: InventorySlot[];
    setInventory: (inv: InventorySlot[]) => void;
    selectedSlot: number;
    addItem: (id: number, count?: number, initialDurability?: number) => boolean;
    consumeHotbarItem: (slot: number) => void;
    damageTool: (slotIndex: number) => void;
    getSelectedBlock: () => number;

    // ── Global Cursor ─────────────────────────────────────
    cursorItem: InventorySlot | null;

    setCursorItem: (item: InventorySlot | null) => void;

    // ── Crafting ──────────────────────────────────────────
    craftingGrid: InventorySlot[];           // 3x3 for table
    setCraftingGrid: (g: InventorySlot[]) => void;
    inventoryCraftingGrid: InventorySlot[];  // 2x2 for inventory
    setInventoryCraftingGrid: (g: InventorySlot[]) => void;

    // ── Furnace ───────────────────────────────────────────
    furnace: FurnaceState;
    setFurnace: (f: FurnaceState, fromNetwork?: boolean) => void;
    tickFurnace: () => void;

    // ── Food / Eat ────────────────────────────────────────
    eatFood: () => void;

    // ── Mining Progress ────────────────────────────────────
    miningProgressValue: number;
    setMiningProgress: (p: number) => void;
    lookingAt: [number, number, number] | null;
    setLookingAt: (pos: [number, number, number] | null) => void;

    // ── Mobile / Virtual Input ────────────────────────────
    isMobile: boolean;
    setIsMobile: (v: boolean) => void;
    virtualKeys: Record<string, boolean>;
    setVirtualKey: (key: string, pressed: boolean) => void;

    // ── Day/Night ─────────────────────────────────────────
    dayTime: number;
    setDayTime: (t: number) => void;
    skipNight: (fromNetwork?: boolean) => void;

    // ── Mobs ──────────────────────────────────────────────
    mobs: any[];
    setMobs: (m: any[]) => void;

    // ── UI State ──────────────────────────────────────────
    isPaused: boolean;
    setPaused: (v: boolean) => void;
    showDebug: boolean;
    toggleDebug: () => void;
    isLocked: boolean;
    setLocked: (v: boolean) => void;
    showHUD: boolean;
    toggleHUD: () => void;
    isChatOpen: boolean;
    setChatOpen: (v: boolean) => void;

    // ── Settings ──────────────────────────────────────────
    settings: GameSettings;
    updateSettings: (partial: Partial<GameSettings>) => void;
    renderDistance: number;
    setRenderDistance: (d: number) => void;
    fov: number;
    setFov: (f: number) => void;

    // ── Perf ──────────────────────────────────────────────
    fps: number;
    setFps: (f: number) => void;

    // ── Mining Progress ────────────────────────────────────
    // (implementation below)

    // ── Multiplayer Prep ──────────────────────────────────
    playerId: string;
    playerName: string;
    setPlayerName: (n: string) => void;
    isMultiplayer: boolean;
    setIsMultiplayer: (v: boolean) => void;
    ping: number;
    setPing: (v: number) => void;
    connectedPlayers: Record<string, {
        name: string;
        pos: [number, number, number];
        rot?: [number, number];
        dimension?: Dimension;
        isUnderwater?: boolean;
        health?: number;
        latency?: number;
        ts?: number;
        receivedAt?: number;
        lastAction?: { type: string; time: number };
        nid?: number;
    }>;
    addConnectedPlayer: (id: string, name?: string, pos?: [number, number, number], rot?: [number, number], dimension?: Dimension, isUnderwater?: boolean, health?: number, latency?: number, ts?: number, nid?: number, receivedAt?: number) => void;
    removeConnectedPlayer: (id: string) => void;
    clearConnectedPlayers: () => void;
    chatMessages: { sender: string; text: string; time: number; type?: 'info' | 'error' | 'success' | 'system' | 'player' }[];
    addChatMessage: (sender: string, text: string, type?: 'info' | 'error' | 'success' | 'system' | 'player') => void;
    serverWarning: { message: string; severity: 'low' | 'medium' | 'high' | 'critical' } | null;
    setServerWarning: (warning: { message: string; severity: 'low' | 'medium' | 'high' | 'critical' } | null) => void;

    // ── Modules / Error Boundaries ────────────────────────
    crashedModules: Record<string, { error: Error; disabled: boolean; timestamp: number }>;
    reportModuleCrash: (name: string, error: Error) => void;
    setModuleState: (name: string, disabled: boolean, resetCrash?: boolean) => void;

    // ── Armor ──────────────────────────────────────────────
    armor: ArmorSlots;
    setArmor: (a: ArmorSlots) => void;
    getArmorPoints: () => number;

    // ── Dropped Items ──────────────────────────────────────
    droppedItems: DroppedItem[];
    addDroppedItem: (type: number, pos: [number, number, number], velocity?: [number, number, number], networkId?: string) => void;
    removeDroppedItem: (id: string, fromNetwork?: boolean) => void;

    // ── Falling/Gravity Blocks ─────────────────────────────
    fallingBlocks: FallingBlock[];
    spawnFallingBlock: (type: number, pos: [number, number, number], velocity?: [number, number, number], isDebris?: boolean) => void;
    landFallingBlock: (id: string, pos: [number, number, number], type: number) => [number, number, number] | null;
    removeFallingBlock: (id: string) => void;

    // ── Chests ─────────────────────────────────────────────
    chests: Record<string, ChestData>;
    getChest: (key: string) => ChestData | null;
    setChest: (key: string, data: ChestData, fromNetwork?: boolean) => void;
    toggleChestOpen: (key: string, open: boolean) => void;

    // ── Pistons ────────────────────────────────────────────
    pistons: Record<string, PistonData>;
    getPiston: (key: string) => PistonData | null;
    setPiston: (key: string, data: PistonData) => void;

    // ── Fall Damage ────────────────────────────────────────
    fallDistance: number;
    setFallDistance: (d: number) => void;

    // ── Dimensions ────────────────────────────────────────
    dimension: Dimension;
    setDimension: (d: Dimension) => void;
    dimensionChunks: Record<string, {
        chunks: Record<string, Uint16Array>;
        lightSources: Record<string, number[]>;
        chunkVersions: Record<string, number>;
        generatedChunks: Set<string>;
    }>;
    dragonDefeated: boolean;
    setDragonDefeated: (v: boolean) => void;

    // ── Storage / Persistence ─────────────────────────────
    loadWorldFromStorage: () => Promise<boolean>;
    saveGame: () => void;
    deleteWorld: () => Promise<void>;
}

const defaultKeybinds: Keybinds = {
    forward: 'KeyW',
    backward: 'KeyS',
    left: 'KeyA',
    right: 'KeyD',
    jump: 'Space',
    sprint: 'ShiftLeft',
    sneak: 'ControlLeft',
    inventory: 'KeyE',
    drop: 'KeyQ',
    chat: 'KeyT',
    command: 'Slash',
};

function loadSavedLanguage(): string {
    try {
        const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem('mcraft_language');
        return saved && /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/.test(saved)
            ? saved
            : 'pl';
    } catch (error) {
        console.warn('[Settings] Could not read the saved language:', error);
        return 'pl';
    }
}

function saveLanguage(language: string): void {
    try {
        localStorage.setItem('mcraft_language', language);
    } catch (error) {
        console.warn('[Settings] Could not save the selected language:', error);
    }
}

function loadSavedTouchControlsOnDesktop(): boolean {
    try {
        return typeof localStorage !== 'undefined' &&
            localStorage.getItem('mcraft_touch_controls_desktop') === 'true';
    } catch (error) {
        console.warn('[Settings] Could not read the desktop touch-controls setting:', error);
        return false;
    }
}

function saveTouchControlsOnDesktop(enabled: boolean): void {
    try {
        localStorage.setItem('mcraft_touch_controls_desktop', String(enabled));
    } catch (error) {
        console.warn('[Settings] Could not save the desktop touch-controls setting:', error);
    }
}

const defaultSettings: GameSettings = {
    renderDistance: 6,
    fov: 75,
    sensitivity: 0.5,
    soundVolume: 0.8,
    musicVolume: 0.3,
    graphics: 'fancy',
    showFps: false,
    forcePathTracer: false,
    showStatsGl: false,
    rendererBackend: 'auto',
    viewBobbing: true,
    difficulty: 'normal',
    guiScale: 2,
    particles: 'all',
    smoothLighting: true,
    fullscreen: false,
    brightness: 0.5,
    allowModdedMultiplayer: false,
    showTouchControlsOnDesktop: loadSavedTouchControlsOnDesktop(),
    language: loadSavedLanguage(),
    keybinds: { ...defaultKeybinds },
};

export const emptyArmor = (): ArmorSlots => ({
    helmet: { id: 0, count: 0 },
    chestplate: { id: 0, count: 0 },
    leggings: { id: 0, count: 0 },
    boots: { id: 0, count: 0 },
});

const emptySlot = (): InventorySlot => ({ id: 0, count: 0 });
const makeSlots = (n: number): InventorySlot[] => Array.from({ length: n }, emptySlot);
const emptyFurnace = (): FurnaceState => ({
    inputSlot: emptySlot(),
    fuelSlot: emptySlot(),
    outputSlot: emptySlot(),
    burnTimeRemaining: 0,
    burnTimeTotal: 0,
    cookProgress: 0,
    cookTimeTotal: 200,
});
const emptyDimensionChunks = () => ({
    overworld: { chunks: {}, lightSources: {}, chunkVersions: {}, generatedChunks: new Set<string>() },
    nether: { chunks: {}, lightSources: {}, chunkVersions: {}, generatedChunks: new Set<string>() },
    end: { chunks: {}, lightSources: {}, chunkVersions: {}, generatedChunks: new Set<string>() },
});
const hotbarFromIds = (ids: number[]): InventorySlot[] =>
    ids.map(id => id ? { id, count: 64, durability: BLOCK_DATA[id]?.maxDurability } : emptySlot());

const useGameStore = create<GameState>((set, get) => ({
    // ── Screen ────────────────────────────────────────────
    screen: 'mainMenu' as GameScreen,
    setScreen: (s) => set({ screen: s }),
    preparationProgress: 0,
    preparationStatus: '',
    setPreparation: (progress, status) => set({ preparationProgress: Math.max(0, Math.min(100, progress)), preparationStatus: status }),

    // ── Overlay ───────────────────────────────────────────
    activeOverlay: 'none' as ActiveOverlay,
    setOverlay: (o) => set({ activeOverlay: o }),

    // ── Game Mode ─────────────────────────────────────────
    gameMode: 'survival' as GameMode,
    setGameMode: (m) => {
        const hotbar = m === 'creative'
            ? hotbarFromIds(DEFAULT_HOTBAR)
            : get().hotbar; // Keep current in survival
        set({ gameMode: m, hotbar });
    },

    // ── World ─────────────────────────────────────────────
    chunks: {},
    networkBlockOverrides: {},
    lightSources: {},
    chunkVersions: {},
    generatedChunks: new Set(),
    worldSeed: Math.floor(Math.random() * 999999),
    worldName: 'Nowy Świat',
    setWorldName: (name) => set({ worldName: name.trim() || 'Nowy Świat' }),

    setChunkData: (cx, cz, dimension, data, persist = false) => {
        if (dimension !== get().dimension) return;
        const key = chunkKey(cx, cz);

        const state = get();
        const existing = state.chunks[key];
        let finalData = data;

        if (existing) {
            // MERGE: Keep existing non-air blocks (portals, structures, player-placed)
            // But fill in the REST with the worker's new terrain data.
            finalData = new Uint16Array(data);
            for (let i = 0; i < CHUNK_VOLUME; i++) {
                const existingBlock = existing[i] & 0x0FFF;
                if (existingBlock !== 0) {
                    finalData[i] = existing[i]; // Keep existing (ID + potential power)
                }
            }
            // Optimization: if it's the same, skip
            if (existing.every((val, i) => val === finalData[i])) return;
        }

        const overrideKey = `${dimension}|${key}`;
        const chunkOverrides = state.networkBlockOverrides[overrideKey];
        if (chunkOverrides) {
            finalData = new Uint16Array(finalData);
            for (const [index, blockType] of Object.entries(chunkOverrides)) {
                finalData[Number(index)] = blockType;
            }
        }

        const lightIndices: number[] = [];
        for (let i = 0; i < CHUNK_VOLUME; i++) {
            if (LIGHT_SOURCE_IDS.has(finalData[i] & 0x0FFF)) {
                lightIndices.push(i);
            }
        }

        // Only persist chunks that were actually modified (avoid re-writing freshly
        // generated deterministic terrain or chunks just loaded from IndexedDB).
        if (persist || chunkOverrides) {
            saveChunk(`${dimension}:${cx},${cz}`, finalData);
        }

        set((s) => {
            const versions = { ...s.chunkVersions };
            const bump = (k: string) => { versions[k] = (versions[k] ?? 0) + 1; };

            const faceChanged = (isXFace: boolean, edge: number) => {
                for (let y = 0; y < 256; y++) {
                    for (let offset = 0; offset < 16; offset++) {
                        const index = isXFace
                            ? blockIndex(edge, y, offset)
                            : blockIndex(offset, y, edge);
                        if ((existing?.[index] ?? 0) !== finalData[index]) return true;
                    }
                }
                return false;
            };

            bump(key);
            const nPx = chunkKey(cx + 1, cz);
            const nNx = chunkKey(cx - 1, cz);
            const nPz = chunkKey(cx, cz + 1);
            const nNz = chunkKey(cx, cz - 1);

            if (s.chunks[nPx] && faceChanged(true, 15)) bump(nPx);
            if (s.chunks[nNx] && faceChanged(true, 0)) bump(nNx);
            if (s.chunks[nPz] && faceChanged(false, 15)) bump(nPz);
            if (s.chunks[nNz] && faceChanged(false, 0)) bump(nNz);

            // Mutate generatedChunks in-place (no React component subscribes to its
            // reference) to avoid copying a multi-thousand-entry Set per chunk arrival.
            s.generatedChunks.add(key);

            let networkBlockOverrides = s.networkBlockOverrides;
            if (chunkOverrides) {
                networkBlockOverrides = { ...networkBlockOverrides };
                delete networkBlockOverrides[overrideKey];
            }

            return {
                chunks: { ...s.chunks, [key]: finalData },
                lightSources: { ...s.lightSources, [key]: lightIndices },
                networkBlockOverrides,
                chunkVersions: versions,
            };
        });
    },

    unloadChunkData: (keys) => set((s) => {
        const newChunks = { ...s.chunks };
        const newVersions = { ...s.chunkVersions };
        const newLightSources = { ...s.lightSources };
        for (const key of keys) {
            delete newChunks[key];
            delete newVersions[key];
            delete newLightSources[key];
        }
        return { chunks: newChunks, chunkVersions: newVersions, lightSources: newLightSources };
    }),

    getBlock: (x: number, y: number, z: number) => {
        if (y < 0 || y > 255) return 0;
        const cx = Math.floor(x / 16);
        const cz = Math.floor(z / 16);
        const chunk = get().chunks[chunkKey(cx, cz)];
        if (!chunk) return 0;
        const lx = ((x % 16) + 16) % 16;
        const lz = ((z % 16) + 16) % 16;
        const raw = chunk[blockIndex(lx, y, lz)];
        return raw & 0x0FFF; // 12-bit ID
    },

    getBlockPower: (x: number, y: number, z: number) => {
        if (y < 0 || y > 255) return 0;
        const cx = Math.floor(x / 16);
        const cz = Math.floor(z / 16);
        const chunk = get().chunks[chunkKey(cx, cz)];
        if (!chunk) return 0;
        const lx = ((x % 16) + 16) % 16;
        const lz = ((z % 16) + 16) % 16;
        const raw = chunk[blockIndex(lx, y, lz)];
        return (raw & 0xF000) >> 12; // 4-bit power
    },

    addBlock: (x, y, z, typeId, fromNetwork = false) => {
        get().addBlocks([{ x, y, z, typeId }], fromNetwork);
    },

    addBlocks: (blocks: { x: number; y: number; z: number; typeId: number }[], fromNetwork = false, skipRedstone = false) => {
        const s = get();
        const affectedChunks = new Map<string, Uint16Array>();
        let networkBlockOverrides = s.networkBlockOverrides;
        let overridesChanged = false;
        const clonedOverrideChunks = new Set<string>();
        const newLightSources = { ...s.lightSources };
        const versions = { ...s.chunkVersions };
        let newChests = { ...s.chests };
        let chestsChanged = false;

        for (const b of blocks) {
            if (b.y < 0 || b.y > 255) continue;
            const cx = Math.floor(b.x / 16);
            const cz = Math.floor(b.z / 16);
            const key = chunkKey(cx, cz);
            const lx = ((b.x % 16) + 16) % 16;
            const lz = ((b.z % 16) + 16) % 16;

            let chunk = affectedChunks.get(key) || s.chunks[key];
            if (!chunk && fromNetwork) {
                if (!overridesChanged) {
                    networkBlockOverrides = { ...networkBlockOverrides };
                    overridesChanged = true;
                }
                const overrideKey = `${s.dimension}|${key}`;
                if (!clonedOverrideChunks.has(overrideKey)) {
                    networkBlockOverrides[overrideKey] = { ...(networkBlockOverrides[overrideKey] || {}) };
                    clonedOverrideChunks.add(overrideKey);
                }
                networkBlockOverrides[overrideKey][blockIndex(lx, b.y, lz)] = b.typeId & 0x0FFF;
                continue;
            }
            if (!chunk) {
                chunk = new Uint16Array(CHUNK_VOLUME);
            }

            const idx = blockIndex(lx, b.y, lz);
            const oldType = chunk[idx] & 0x0FFF;
            const newType = b.typeId & 0x0FFF;
            if (oldType === newType) continue; // OPTIMIZATION: skip if same type

            // If it's the original from state, copy it
            if (chunk === s.chunks[key]) {
                chunk = new Uint16Array(chunk);
            }

            if (oldType === BlockType.CHEST || oldType === BlockType.ENDER_CHEST) {
                if (newType !== BlockType.CHEST && newType !== BlockType.ENDER_CHEST) {
                    const ckey = `${b.x},${b.y},${b.z}`;
                    if (newChests[ckey]) {
                        delete newChests[ckey];
                        chestsChanged = true;
                    }
                }
            }
            if (newType === BlockType.CHEST || newType === BlockType.ENDER_CHEST) {
                const ckey = `${b.x},${b.y},${b.z}`;
                if (!newChests[ckey]) {
                    newChests[ckey] = { slots: makeSlots(27), isOpen: false };
                    chestsChanged = true;
                }
            }

            chunk[idx] = newType;
            affectedChunks.set(key, chunk);

            // Update light sources
            let chunkLights = newLightSources[key] || s.lightSources[key] || [];
            let lightChanged = false;

            if (LIGHT_SOURCE_IDS.has(oldType)) {
                chunkLights = chunkLights.filter(i => i !== idx);
                lightChanged = true;
            }
            if (LIGHT_SOURCE_IDS.has(newType)) {
                if (!chunkLights.includes(idx)) {
                    chunkLights = [...chunkLights, idx];
                    lightChanged = true;
                }
            }
            if (lightChanged) {
                newLightSources[key] = chunkLights;
            }

            // Bump versions
            const bump = (ccx: number, ccz: number) => {
                const k = chunkKey(ccx, ccz);
                versions[k] = (versions[k] ?? 0) + 1;
            };
            bump(cx, cz);
            if (lx === 0) bump(cx - 1, cz);
            if (lx === 15) bump(cx + 1, cz);
            if (lz === 0) bump(cx, cz - 1);
            if (lz === 15) bump(cx, cz + 1);
        }

        if (overridesChanged) set({ networkBlockOverrides });
        if (affectedChunks.size === 0) return;

        const newChunks = { ...s.chunks };
        let newGen = s.generatedChunks;
        let genChanged = false;

        for (const [key, chunk] of affectedChunks) {
            newChunks[key] = chunk;
            if (!newGen.has(key)) {
                if (!genChanged) {
                    newGen = new Set(newGen);
                    genChanged = true;
                }
                newGen.add(key);
            }
            const parts = key.split(',');
            saveChunk(`${s.dimension}:${parts[0]},${parts[1]}`, chunk);
        }

        set((state) => ({
            chunks: newChunks,
            lightSources: newLightSources,
            chunkVersions: versions,
            generatedChunks: newGen,
            ...(chestsChanged ? { chests: newChests } : {})
        }));

        // Simplified: just trigger one redstone update for each affected position
        if (!skipRedstone) {
            import('../core/redstoneSystem').then(({ updateRedstone }) => {
                for (const b of blocks) updateRedstone(b.x, b.y, b.z);
            });
        }

        if (!fromNetwork && s.isMultiplayer) {
            import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                for (const b of blocks) getConnection().sendBlockUpdate(b.x, b.y, b.z, b.typeId);
            });
            import('../multiplayer/DirectP2P').then(({ getDirectP2P }) => {
                const direct = getDirectP2P();
                if (!direct.isActive()) return;
                for (const b of blocks) direct.sendBlockUpdate(b.x, b.y, b.z, b.typeId);
            });
        }
        if (blocks.length <= 16) {
            for (const b of blocks) {
                emitEngineEvent('block:placed', { x: b.x, y: b.y, z: b.z, blockId: b.typeId });
            }
        }
    },

    weather: 'clear' as 'clear' | 'rain' | 'thunder',
    weatherIntensity: 0,
    setWeather: (type, intensity) => {
        const defaultIntensity = type === 'clear' ? 0 : 1;
        const resolvedIntensity = Number.isFinite(intensity)
            ? Math.max(0, Math.min(1, intensity!))
            : defaultIntensity;
        set({ weather: type, weatherIntensity: resolvedIntensity });
    },

    arrows: {},
    addArrow: (pos, velocity) => {
        const id = Math.random().toString(36).substr(2, 9);
        set((s) => ({
            arrows: { ...s.arrows, [id]: { id, pos, velocity } }
        }));
    },
    removeArrow: (id, fromNetwork = false) => {
        set((s) => {
            const next = { ...s.arrows };
            delete next[id];
            return { arrows: next };
        });
        if (!fromNetwork && get().isMultiplayer) {
            import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                getConnection().sendEntityRemove('arrow', id);
            });
        }
    },

    setBlockPower: (x, y, z, power) => {
        if (y < 0 || y > 255) return;
        const cx = Math.floor(x / 16);
        const cz = Math.floor(z / 16);
        const key = chunkKey(cx, cz);
        const lx = ((x % 16) + 16) % 16;
        const lz = ((z % 16) + 16) % 16;
        const chunk = get().chunks[key];
        if (!chunk) return;

        const idx = blockIndex(lx, y, lz);
        const raw = chunk[idx];
        const id = raw & 0x0FFF;
        const currentPower = (raw >> 12) & 0x0F;

        // Apply 4-bit power (capped 0-15)
        const p = Math.max(0, Math.min(15, power));
        if (p === currentPower) return; // Skip if no change

        chunk[idx] = id | (p << 12);

        set((s) => ({
            chunkVersions: { ...s.chunkVersions, [key]: (s.chunkVersions[key] ?? 0) + 1 },
        }));

        // No need to save to DB for every power change if it's frequent?
        // Actually, redstone state SHOULD persist.
        saveChunk(`${get().dimension}:${cx},${cz}`, chunk);
    },

    removeBlock: (x, y, z, fromNetwork = false) => {
        if (y < 0 || y > 255) return;
        const cx = Math.floor(x / 16);
        const cz = Math.floor(z / 16);
        const key = chunkKey(cx, cz);
        const lx = ((x % 16) + 16) % 16;
        const lz = ((z % 16) + 16) % 16;
        const chunk = get().chunks[key];
        const idx = blockIndex(lx, y, lz);
        if (!chunk) {
            // Remote single-block updates can beat chunk generation. Preserve
            // the air value as a tombstone so the terrain generator cannot
            // resurrect this block when the chunk eventually loads.
            if (fromNetwork) {
                const state = get();
                const overrideKey = `${state.dimension}|${key}`;
                set((current) => ({
                    networkBlockOverrides: {
                        ...current.networkBlockOverrides,
                        [overrideKey]: {
                            ...(current.networkBlockOverrides[overrideKey] || {}),
                            [idx]: 0,
                        },
                    },
                }));
            }
            return;
        }
        if (chunk[idx] === 0) return; // Already air

        const oldRaw = chunk[idx];
        const oldType = oldRaw & 0x0FFF;
        chunk[idx] = 0; // Reset ID and power to 0

        // Update light sources
        if (LIGHT_SOURCE_IDS.has(oldType)) {
            const s = get();
            const lights = s.lightSources[key] || [];
            const newLights = lights.filter(i => i !== idx);
            set((state) => ({
                lightSources: { ...state.lightSources, [key]: newLights }
            }));
        }

        if (oldType === BlockType.CHEST || oldType === BlockType.ENDER_CHEST) {
            set((state) => {
                const newChests = { ...state.chests };
                delete newChests[`${x},${y},${z}`];
                return { chests: newChests };
            });
        }

        // Trigger Linked breaking & actions
        import('../core/blockActions').then(({ onBlockBroken }) => {
            onBlockBroken(x, y, z, oldRaw);
        });

        // Trigger Redstone update
        import('../core/redstoneSystem').then(({ updateRedstone }) => {
            updateRedstone(x, y, z);
        });

        // Bump version for self and neighbors - Batching to avoid React Error #185
        set((s) => {
            const versions = { ...s.chunkVersions };
            const bump = (ccx: number, ccz: number) => {
                const k = chunkKey(ccx, ccz);
                versions[k] = (versions[k] ?? 0) + 1;
            };
            bump(cx, cz);
            if (lx === 0) bump(cx - 1, cz);
            if (lx === 15) bump(cx + 1, cz);
            if (lz === 0) bump(cx, cz - 1);
            if (lz === 15) bump(cx, cz + 1);
            return { chunkVersions: versions };
        });

        const state = get();
        // Save to IndexedDB
        saveChunk(`${state.dimension}:${cx},${cz}`, chunk);

        // Broadcast if local multiplayer
        if (!fromNetwork && state.isMultiplayer) {
            import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                getConnection().sendBlockBreak(x, y, z);
            });
        }
    },

    removeBlocks: (blocks: [number, number, number][], fromNetwork = false, skipRedstone = false) => {
        const s = get();
        const affectedChunks = new Set<string>();
        const changedFaces = new Map<string, { west: boolean; east: boolean; north: boolean; south: boolean }>();
        let networkBlockOverrides = s.networkBlockOverrides;
        let overridesChanged = false;
        const clonedOverrideChunks = new Set<string>();
        const redstoneTargets: [number, number, number][] = [];
        const chunksToBump = new Set<string>();
        const newLightSources = { ...s.lightSources };
        let newChests = { ...s.chests };
        let chestsChanged = false;

        const queueBump = (cx: number, cz: number) => {
            chunksToBump.add(chunkKey(cx, cz));
        };

        for (const [x, y, z] of blocks) {
            if (y < 0 || y > 255) continue;
            const cx = Math.floor(x / 16);
            const cz = Math.floor(z / 16);
            const key = chunkKey(cx, cz);
            const lx = ((x % 16) + 16) % 16;
            const lz = ((z % 16) + 16) % 16;
            const chunk = s.chunks[key];
            if (!chunk && fromNetwork) {
                if (!overridesChanged) {
                    networkBlockOverrides = { ...networkBlockOverrides };
                    overridesChanged = true;
                }
                const overrideKey = `${s.dimension}|${key}`;
                if (!clonedOverrideChunks.has(overrideKey)) {
                    networkBlockOverrides[overrideKey] = { ...(networkBlockOverrides[overrideKey] || {}) };
                    clonedOverrideChunks.add(overrideKey);
                }
                networkBlockOverrides[overrideKey][blockIndex(lx, y, lz)] = 0;
                continue;
            }
            if (!chunk) continue;
            const idx = blockIndex(lx, y, lz);
            if (chunk[idx] === 0) continue;

            const oldType = chunk[idx] & 0x0FFF;
            chunk[idx] = 0;
            affectedChunks.add(key);
            const faces = changedFaces.get(key) ?? { west: false, east: false, north: false, south: false };
            if (lx === 0) faces.west = true;
            if (lx === 15) faces.east = true;
            if (lz === 0) faces.north = true;
            if (lz === 15) faces.south = true;
            changedFaces.set(key, faces);

            if (LIGHT_SOURCE_IDS.has(oldType)) {
                let lights = newLightSources[key] || s.lightSources[key] || [];
                newLightSources[key] = lights.filter(i => i !== idx);
            }

            if (oldType === BlockType.CHEST || oldType === BlockType.ENDER_CHEST) {
                const ckey = `${x},${y},${z}`;
                if (newChests[ckey]) {
                    delete newChests[ckey];
                    chestsChanged = true;
                }
            }

            if (!skipRedstone && redstoneTargets.length < 256) redstoneTargets.push([x, y, z]);
        }

        if (overridesChanged) set({ networkBlockOverrides });

        // Save and bump versions once per chunk
        for (const key of affectedChunks) {
            const chunk = s.chunks[key];
            const parts = key.split(',');
            const cx = parseInt(parts[0]), cz = parseInt(parts[1]);
            saveChunk(`${s.dimension}:${cx},${cz}`, chunk);
            const faces = changedFaces.get(key)!;
            queueBump(cx, cz);
            if (faces.west && s.chunks[chunkKey(cx - 1, cz)]) queueBump(cx - 1, cz);
            if (faces.east && s.chunks[chunkKey(cx + 1, cz)]) queueBump(cx + 1, cz);
            if (faces.north && s.chunks[chunkKey(cx, cz - 1)]) queueBump(cx, cz - 1);
            if (faces.south && s.chunks[chunkKey(cx, cz + 1)]) queueBump(cx, cz + 1);
        }

        if (chunksToBump.size > 0 || Object.keys(newLightSources).length !== Object.keys(s.lightSources).length || chestsChanged) {
            set((state) => {
                const chunkVersions = { ...state.chunkVersions };
                for (const key of chunksToBump) {
                    chunkVersions[key] = (chunkVersions[key] ?? 0) + 1;
                }
                return {
                    chunkVersions,
                    lightSources: newLightSources,
                    ...(chestsChanged ? { chests: newChests } : {})
                };
            });
        }

        // Redstone can be very expensive during massive TNT chains.
        if (redstoneTargets.length > 0) {
            import('../core/redstoneSystem').then(({ updateRedstone }) => {
                for (const [x, y, z] of redstoneTargets) {
                    updateRedstone(x, y, z);
                }
            });
        }

        // Broadcast if local multiplayer
        if (!fromNetwork && s.isMultiplayer && blocks.length > 0) {
            const netBatch = blocks.length > 512 ? blocks.slice(0, 512) : blocks;
            void import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                const connection = getConnection();
                for (const [x, y, z] of netBatch) {
                    connection.sendBlockUpdate(x, y, z, BlockType.AIR);
                    connection.sendWorldEvent('block_break', x, y, z);
                }
            });
            void import('../multiplayer/DirectP2P').then(({ getDirectP2P }) => {
                const direct = getDirectP2P();
                if (!direct.isActive()) return;
                for (const [x, y, z] of netBatch) {
                    direct.sendBlockUpdate(x, y, z, BlockType.AIR);
                }
            });
        }
        if (blocks.length <= 16) {
            for (const [x, y, z] of blocks) {
                emitEngineEvent('block:broken', { x, y, z, blockId: 0 });
            }
        }
    },

    bumpVersion: (cx, cz) => {
        const key = chunkKey(cx, cz);
        set((s) => ({
            chunkVersions: { ...s.chunkVersions, [key]: (s.chunkVersions[key] ?? 0) + 1 },
        }));
    },

    resetWorld: () => set((s) => ({
        chunks: {},
        networkBlockOverrides: {},
        lightSources: {},
        chunkVersions: {},
        generatedChunks: new Set(),
        dimension: 'overworld' as Dimension,
        dimensionChunks: emptyDimensionChunks(),
        playerPos: [0, 80, 0] as [number, number, number],
        playerVel: [0, 0, 0],
        playerRot: [0, 0],
        health: s.maxHealth,
        absorption: 0,
        hunger: s.maxHunger,
        saturation: Math.min(5, s.maxHunger),
        oxygen: s.maxOxygen,
        isUnderwater: false,
        isDead: false,
        deathReason: null,
        xp: 0,
        xpLevel: 0,
        xpProgress: 0,
        inventory: makeSlots(27),
        hotbar: makeSlots(9),
        hotbarSlot: 0,
        armor: emptyArmor(),
        cursorItem: null,
        craftingGrid: makeSlots(9),
        inventoryCraftingGrid: makeSlots(4),
        furnace: emptyFurnace(),
        miningProgressValue: 0,
        lookingAt: null,
        mobs: [],
        arrows: {},
        primedTNT: [],
        eyesOfEnder: {},
        pearls: {},
        droppedItems: [],
        fallingBlocks: [],
        doors: {},
        chests: {},
        pistons: {},
        fallDistance: 0,
        dragonDefeated: false,
        weather: 'clear',
        weatherIntensity: 0,
        dayTime: 0.3,
        isPaused: false,
        activeOverlay: 'none' as ActiveOverlay,
        isLocked: false,
        isChatOpen: false,
        connectedPlayers: {},
        serverWarning: null,
    })),

    setWorldSeed: (seed) => set((s) => ({
        worldSeed: seed,
        ...(s.worldSeed !== seed ? { networkBlockOverrides: {} } : {}),
    })),

    // ── Player ────────────────────────────────────────────
    playerPos: [8, 80, 8] as [number, number, number],
    setPlayerPos: (p) => set((s) => (
        s.playerPos.every((value, index) => value === p[index]) ? s : { playerPos: p }
    )),
    playerVel: [0, 0, 0] as [number, number, number],
    setPlayerVel: (v) => set((s) => (
        s.playerVel.every((value, index) => value === v[index]) ? s : { playerVel: v }
    )),
    playerRot: [0, 0] as [number, number],
    setPlayerRot: (r) => set((s) => (
        s.playerRot.every((value, index) => value === r[index]) ? s : { playerRot: r }
    )),

    health: 20,
    maxHealth: 20,
    hunger: 20,
    maxHunger: 20,
    saturation: 5,
    absorption: 0,
    setAbsorption: (a) => set({ absorption: Math.max(0, a) }),
    setHealth: (h, source) => {
        const clamped = Math.max(0, Math.min(get().maxHealth, h));
        set({ health: clamped });
        if (clamped <= 0 && !get().isDead) {
            set({ isDead: true, deathReason: source || 'Zginąłeś!' });
        }
    },
    takeDamage: (amount, options = {}) => {
        if (get().gameMode === 'creative' || get().isDead) return;

        const armor = get().armor;
        let armorPoints = 0;

        if (!options.ignoreArmor) {
            if (armor.helmet.id) armorPoints += BLOCK_DATA[armor.helmet.id]?.armorPoints || 0;
            if (armor.chestplate.id) armorPoints += BLOCK_DATA[armor.chestplate.id]?.armorPoints || 0;
            if (armor.leggings.id) armorPoints += BLOCK_DATA[armor.leggings.id]?.armorPoints || 0;
            if (armor.boots.id) armorPoints += BLOCK_DATA[armor.boots.id]?.armorPoints || 0;
        }

        const reducedAmount = options.ignoreArmor
            ? amount
            : (wasmComputeArmorReduction
                ? wasmComputeArmorReduction(amount, armorPoints)
                : amount * (1 - armorPoints * 0.04));
        const finalDamage = Math.max(options.ignoreArmor ? 0.5 : 1, reducedAmount);

        const currentHealth = get().health;
        const currentAbsorb = get().absorption;
        let remainingHealth = currentHealth;

        if (currentAbsorb > 0) {
            if (finalDamage <= currentAbsorb) {
                get().setAbsorption(currentAbsorb - finalDamage);
            } else {
                remainingHealth = Math.max(0, currentHealth - (finalDamage - currentAbsorb));
                get().setAbsorption(0);
                get().setHealth(currentHealth - (finalDamage - currentAbsorb), options.source);
            }
        } else {
            remainingHealth = Math.max(0, currentHealth - finalDamage);
            get().setHealth(currentHealth - finalDamage, options.source);
        }

        emitEngineEvent('player:damaged', {
            amount,
            finalDamage,
            source: options.source,
            remainingHealth,
        });
        if (remainingHealth <= 0) {
            emitEngineEvent('player:died', { source: options.source });
        }

        // Damage armor durability
        if (armorPoints > 0 && !options.ignoreArmor) {
            const nextArmor = { ...armor };
            let changed = false;
            ['helmet', 'chestplate', 'leggings', 'boots'].forEach((slot) => {
                const s = (nextArmor as any)[slot];
                if (s.id && s.durability !== undefined) {
                    s.durability -= 1;
                    changed = true;
                    if (s.durability <= 0) {
                        s.id = 0;
                        s.count = 0;
                    }
                }
            });
            if (changed) set({ armor: nextArmor });
        }

        playSound('hurt');
    },
    setHunger: (h) => set((s) => {
        const hunger = Math.max(0, Math.min(s.maxHunger, h));
        const saturation = Math.min(s.saturation, hunger);
        return hunger === s.hunger && saturation === s.saturation ? s : { hunger, saturation };
    }),
    setSaturation: (value) => set((s) => {
        const saturation = Math.max(0, Math.min(s.hunger, value));
        return saturation === s.saturation ? s : { saturation };
    }),
    consumeFood: (amount) => {
        if (!Number.isFinite(amount) || amount <= 0) return;
        set((s) => {
            const saturationLoss = Math.min(s.saturation, amount);
            const hungerLoss = amount - saturationLoss;
            const saturation = s.saturation - saturationLoss;
            const hunger = Math.max(0, s.hunger - hungerLoss);
            return saturation === s.saturation && hunger === s.hunger ? s : { saturation, hunger };
        });
    },

    // ── XP ────────────────────────────────────────────────
    xp: 0,
    xpLevel: 0,
    xpProgress: 0,
    addXp: (amount) => {
        const s = get();
        let totalXp = s.xp + amount;
        let level = s.xpLevel;
        const xpForLevel = (lvl: number) => 7 + (lvl * 3); // simplified MC formula
        let needed = xpForLevel(level);
        while (totalXp >= needed) {
            totalXp -= needed;
            level++;
            needed = xpForLevel(level);
        }
        set({ xp: totalXp, xpLevel: level, xpProgress: totalXp / needed });
    },

    // ── Oxygen ─────────────────────────────────────────────
    oxygen: 300,
    maxOxygen: 300,
    setOxygen: (o) => set({ oxygen: Math.max(0, Math.min(get().maxOxygen, o)) }),
    isUnderwater: false,
    setUnderwater: (v) => set({ isUnderwater: v }),

    // ── Death ──────────────────────────────────────────────
    isDead: false,
    deathReason: null,
    setDead: (v, reason = null) => set({ isDead: v, deathReason: reason }),

    // ── Hotbar / Inventory ────────────────────────────────
    hotbarSlot: 0,
    setHotbarSlot: (s) => set({ hotbarSlot: s }),
    hotbar: makeSlots(9), // Starts empty in survival
    setHotbar: (h) => set({ hotbar: h }),
    inventory: makeSlots(27),
    setInventory: (inv) => set({ inventory: inv }),
    selectedSlot: 0,
    addItem: (id, count = 1, initialDurability?: number) => {
        const s = get();
        const info = BLOCK_DATA[id];
        const defaultDurability = initialDurability ?? info?.maxDurability;

        const maxStack = info?.stackSize ?? 64;

        if (maxStack === 1) {
            // Find empty slot because unstackable (like tools)
            let newHotbar = [...s.hotbar];
            for (let i = 0; i < 9; i++) {
                if (newHotbar[i].id === 0) {
                    newHotbar[i] = { id, count: 1, durability: defaultDurability };
                    set({ hotbar: newHotbar });
                    return true;
                }
            }
            let newInv = [...s.inventory];
            for (let i = 0; i < 27; i++) {
                if (newInv[i].id === 0) {
                    newInv[i] = { id, count: 1, durability: defaultDurability };
                    set({ inventory: newInv });
                    return true;
                }
            }
            return false;
        }

        // Try existing stacks (for stackable items)
        let newHotbar = [...s.hotbar];
        for (let i = 0; i < 9; i++) {
            if (newHotbar[i].id === id && newHotbar[i].count < maxStack) {
                const add = Math.min(count, maxStack - newHotbar[i].count);
                newHotbar[i].count += add;
                count -= add;
                if (count <= 0) {
                    set({ hotbar: newHotbar });
                    return true;
                }
            }
        }

        let newInv = [...s.inventory];
        for (let i = 0; i < 27; i++) {
            if (newInv[i].id === id && newInv[i].count < maxStack) {
                const add = Math.min(count, maxStack - newInv[i].count);
                newInv[i].count += add;
                count -= add;
                if (count <= 0) {
                    set({ inventory: newInv });
                    return true;
                }
            }
        }

        // Now try empty slots
        for (let i = 0; i < 9; i++) {
            if (newHotbar[i].id === 0) {
                const add = Math.min(count, maxStack);
                newHotbar[i] = { id, count: add, durability: undefined };
                count -= add;
                if (count <= 0) {
                    set({ hotbar: newHotbar });
                    return true;
                }
            }
        }

        for (let i = 0; i < 27; i++) {
            if (newInv[i].id === 0) {
                const add = Math.min(count, maxStack);
                newInv[i] = { id, count: add, durability: undefined };
                count -= add;
                if (count <= 0) {
                    set({ hotbar: newHotbar, inventory: newInv });
                    return true;
                }
            }
        }

        if (count > 0) {
            set({ hotbar: newHotbar, inventory: newInv });
        }
        return count <= 0;
    },
    consumeHotbarItem: (slot) => {
        const s = get();
        if (s.gameMode === 'creative') return;
        const newHotbar = [...s.hotbar];
        if (newHotbar[slot].count > 0) {
            newHotbar[slot].count--;
            if (newHotbar[slot].count <= 0) {
                newHotbar[slot] = emptySlot();
            }
            set({ hotbar: newHotbar });
        }
    },
    damageTool: (slotIndex) => {
        const s = get();
        if (s.gameMode === 'creative') return;
        const newHotbar = [...s.hotbar];
        const item = newHotbar[slotIndex];
        if (item.id !== 0 && item.durability !== undefined) {
            item.durability -= 1;
            if (item.durability <= 0) {
                newHotbar[slotIndex] = emptySlot(); // Break tool
            }
            set({ hotbar: newHotbar });
        }
    },
    getSelectedBlock: () => {
        const s = get();
        return s.hotbar[s.hotbarSlot]?.id ?? 0;
    },

    // ── Global Cursor ─────────────────────────────────────
    cursorItem: null,
    setCursorItem: (item) => set({ cursorItem: item }),

    // ── Crafting ──────────────────────────────────────────
    craftingGrid: makeSlots(9),
    setCraftingGrid: (g) => set({ craftingGrid: g }),
    inventoryCraftingGrid: makeSlots(4),
    setInventoryCraftingGrid: (g) => set({ inventoryCraftingGrid: g }),

    // ── Furnace ───────────────────────────────────────────
    furnace: emptyFurnace(),
    setFurnace: (f: FurnaceState, fromNetwork: boolean = false) => {
        set({ furnace: f });
        if (!fromNetwork && get().isMultiplayer) {
            import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                getConnection().sendInventoryUpdate({ type: 'furnace', data: f });
            });
        }
    },
    tickFurnace: () => {
        const s = get();
        const f = s.furnace;

        let newBurnRemaining = f.burnTimeRemaining;
        const recipe = findSmeltingRecipe(f.inputSlot.id) ?? undefined;
        const outputMaxStack = recipe ? BLOCK_DATA[recipe.output]?.stackSize ?? 64 : 0;
        const canCook = recipe !== undefined &&
            f.inputSlot.count >= 1 &&
            (f.outputSlot.id === 0 ||
                (f.outputSlot.id === recipe.output && f.outputSlot.count + recipe.count <= outputMaxStack));

        let newCookProgress = f.cookProgress;
        let consumedFuel = false;
        let fuelRemaining = f.fuelSlot.count;
        let fuelId = f.fuelSlot.id;
        let burnTotal = f.burnTimeTotal;

        if (newBurnRemaining > 0) {
            newBurnRemaining--;
        } else if (canCook && FUEL_VALUES[fuelId]) {
            // Consume fuel
            burnTotal = FUEL_VALUES[fuelId] * 200;
            newBurnRemaining = burnTotal;
            fuelRemaining--;
            consumedFuel = true;
            if (fuelRemaining <= 0) fuelId = 0;
        }

        if (newBurnRemaining > 0 && canCook) {
            newCookProgress++;
        } else {
            newCookProgress = 0;
        }

        let newOutputSlot = { ...f.outputSlot };
        let newInputSlot = { ...f.inputSlot };

        if (newCookProgress >= f.cookTimeTotal && canCook) {
            newCookProgress = 0;
            newInputSlot.count--;
            if (newInputSlot.count <= 0) newInputSlot.id = 0;

            if (newOutputSlot.id === 0) {
                newOutputSlot = { id: recipe!.output, count: recipe!.count };
            } else {
                newOutputSlot.count += recipe!.count;
            }
        }

        if (
            newBurnRemaining !== f.burnTimeRemaining ||
            newCookProgress !== f.cookProgress ||
            consumedFuel ||
            newInputSlot.count !== f.inputSlot.count
        ) {
            set({
                furnace: {
                    inputSlot: newInputSlot,
                    outputSlot: newOutputSlot,
                    fuelSlot: { id: fuelId, count: fuelRemaining },
                    burnTimeRemaining: newBurnRemaining,
                    burnTimeTotal: burnTotal,
                    cookProgress: newCookProgress,
                    cookTimeTotal: recipe ? recipe.duration : 200
                }
            });
        }
    },

    // ── Food / Eat ────────────────────────────────────────
    eatFood: () => {
        const s = get();
        const slot = s.hotbar[s.hotbarSlot];
        if (!slot || !slot.id) return;
        const info = BLOCK_DATA[slot.id];
        if (!info?.foodRestore) return;

        // Golden apple always allowed; others need hungry belly
        const isGoldenApple = slot.id === BlockType.GOLDEN_APPLE;
        const canEat = isGoldenApple || s.hunger < s.maxHunger;
        if (!canEat) return;

        const hunger = Math.min(s.maxHunger, s.hunger + info.foodRestore);
        const saturationGain = info.foodRestore * (info.saturationModifier ?? 0.6) * 2;
        const saturation = Math.min(hunger, s.saturation + saturationGain);
        set({ hunger, saturation });

        // Golden Apple: +4 HP + absorption effect
        if (isGoldenApple) {
            const newHp = Math.min(s.maxHealth, s.health + 4);
            s.setHealth(newHp);
            s.setAbsorption(4); // Grants 2 golden hearts (4 points)
        }

        s.consumeHotbarItem(s.hotbarSlot);
        // playSound('eat') would go here — add if sound is available
    },

    // ── Day/Night ─────────────────────────────────────────
    dayTime: 0.3,
    setDayTime: (t) => set({ dayTime: t }),
    skipNight: (fromNetwork: boolean = false) => {
        set({ dayTime: 0.3 });
        if (!fromNetwork && get().isMultiplayer) {
            import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                const conn = getConnection();
                if (conn.getRole() === 'host') {
                    conn.sendWorldSync({ time: 0.3 });
                } else {
                    conn.sendChat('/skipnight'); // Use command or new packet? 
                    // Let's use a specialized world_event for better sync
                    conn.sendWorldEvent('skip_night', 0, 0, 0);
                }
            });
        }
    },

    // ── Mobs ──────────────────────────────────────────────
    mobs: [],
    setMobs: (m) => set({ mobs: m }),

    // ── UI ────────────────────────────────────────────────
    isPaused: false,
    setPaused: (v) => set({ isPaused: v, activeOverlay: v ? 'pause' as ActiveOverlay : 'none' as ActiveOverlay }),
    showDebug: false,
    toggleDebug: () => set((s) => ({ showDebug: !s.showDebug })),
    isLocked: false,
    setLocked: (v) => set({ isLocked: v }),
    showHUD: true,
    toggleHUD: () => set((s) => ({ showHUD: !s.showHUD })),
    isChatOpen: false,
    setChatOpen: (v) => set({ isChatOpen: v }),

    // ── Settings ──────────────────────────────────────────
    settings: { ...defaultSettings },
    updateSettings: (partial) => {
        if (typeof partial.language === 'string') saveLanguage(partial.language);
        if (typeof partial.showTouchControlsOnDesktop === 'boolean') {
            saveTouchControlsOnDesktop(partial.showTouchControlsOnDesktop);
        }
        return set((s) => {
            let newSettings = { ...s.settings, ...partial };
            if (partial.renderDistance !== undefined) {
                newSettings.renderDistance = Math.max(2, Math.min(MAX_RENDER_DISTANCE, Math.round(partial.renderDistance)));
            }

            // ZIEMNIAK (Potato) Mode presets
            if (partial.graphics === 'potato') {
                newSettings = {
                    ...newSettings,
                    renderDistance: 2,
                    smoothLighting: false,
                    particles: 'minimal',
                    viewBobbing: false,
                    brightness: 1.0, // Brighter because no shadows
                };
            }

            return { settings: newSettings, renderDistance: newSettings.renderDistance, fov: newSettings.fov };
        });
    },
    renderDistance: defaultSettings.renderDistance,
    setRenderDistance: (d) => set((s) => {
        const renderDistance = Math.max(2, Math.min(MAX_RENDER_DISTANCE, Math.round(d)));
        return { renderDistance, settings: { ...s.settings, renderDistance } };
    }),
    fov: defaultSettings.fov,
    setFov: (f) => set((s) => ({
        fov: f, settings: { ...s.settings, fov: f },
    })),

    // ── Perf ──────────────────────────────────────────────
    fps: 0,
    setFps: (f) => set({ fps: f }),

    // ── Mining Progress ──────────────────────────────────
    miningProgressValue: 0,
    setMiningProgress: (p: number) => set({ miningProgressValue: p }),
    lookingAt: null,
    setLookingAt: (pos) => set((state) => {
        const current = state.lookingAt;
        if (current === pos || (current === null && pos === null) || (
            current !== null && pos !== null &&
            current[0] === pos[0] && current[1] === pos[1] && current[2] === pos[2]
        )) return state;
        return { lookingAt: pos };
    }),

    // ── Mobile / Virtual Input ────────────────────────────
    isMobile: typeof navigator !== 'undefined' &&
        (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
            (navigator.maxTouchPoints > 0 &&
                typeof window !== 'undefined' &&
                window.matchMedia?.('(pointer: coarse)').matches === true)),
    setIsMobile: (v) => set({ isMobile: v }),
    virtualKeys: {},
    setVirtualKey: (key, pressed) => set((s) => (
        s.virtualKeys[key] === pressed
            ? s
            : { virtualKeys: { ...s.virtualKeys, [key]: pressed } }
    )),

    // ── Multiplayer ───────────────────────────────────────
    // Provide a Math.random fallback since crypto.randomUUID() is unavailable on non-HTTPS LAN connections
    playerId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() :
        `muzo-${Math.random().toString(36).substring(2, 10)}-${Date.now()}`,
    playerName: 'Player',
    setPlayerName: (n) => set({ playerName: n }),
    isMultiplayer: false,
    ping: 0,
    setIsMultiplayer: (v) => set({ isMultiplayer: v }),
    setPing: (v) => set({ ping: v }),
    connectedPlayers: {},
    addConnectedPlayer: (id, name, pos, rot, dimension, isUnderwater, health, latency, ts, nid, receivedAt) => {
        set((s) => {
            const next = { ...s.connectedPlayers };
            const existing = next[id] || {};
            next[id] = {
                name: name !== undefined ? name : (existing.name || 'Player'),
                pos: pos !== undefined ? pos : (existing.pos || [0, 80, 0]),
                rot: rot !== undefined ? rot : (existing.rot || [0, 0]),
                dimension: dimension !== undefined ? dimension : (existing.dimension || 'overworld'),
                isUnderwater: isUnderwater !== undefined ? isUnderwater : (existing.isUnderwater || false),
                health: health !== undefined ? health : (existing.health || 20),
                latency: latency !== undefined ? latency : existing.latency,
                ts: ts !== undefined ? ts : existing.ts,
                receivedAt: pos !== undefined ? (receivedAt ?? performance.now()) : existing.receivedAt,
                lastAction: existing.lastAction,
                nid: nid !== undefined ? nid : existing.nid
            };
            return { connectedPlayers: next };
        });
    },
    removeConnectedPlayer: (id) => set((s) => {
        const { [id]: _, ...rest } = s.connectedPlayers;
        return { connectedPlayers: rest };
    }),
    clearConnectedPlayers: () => set({ connectedPlayers: {} }),
    chatMessages: [{ sender: 'System', text: '§ Witaj w Minecraft R3F! Wpisz /help po listę komend.', time: Date.now(), type: 'system' }],
    addChatMessage: (sender, text, type = 'info') => set((s) => ({
        chatMessages: [...s.chatMessages.slice(-99), { sender, text, time: Date.now(), type }],
    })),
    serverWarning: null,
    setServerWarning: (w) => set({ serverWarning: w }),

    // ── Armor ──────────────────────────────────────────────
    armor: emptyArmor(),
    setArmor: (a) => set({ armor: a }),
    getArmorPoints: () => {
        const a = get().armor;
        let pts = 0;
        // Simple: each non-empty slot = +2 armor points
        if (a.helmet.id) pts += 2;
        if (a.chestplate.id) pts += 6;
        if (a.leggings.id) pts += 5;
        if (a.boots.id) pts += 2;
        return pts;
    },

    // ── Modules / Error Boundaries ────────────────────────
    crashedModules: {},
    reportModuleCrash: (name, error) => set((s) => {
        console.warn(`[SafeModule] Module crashed: ${name}`, error);
        return {
            crashedModules: {
                ...s.crashedModules,
                [name]: { error, disabled: false, timestamp: Date.now() }
            },
            activeOverlay: 'moduleCrash' // Force open crash overlay
        };
    }),
    setModuleState: (name, disabled, resetCrash = false) => set((s) => {
        const next = { ...s.crashedModules };
        if (resetCrash) {
            delete next[name];
        } else if (next[name]) {
            next[name] = { ...next[name], disabled };
        } else {
            next[name] = { error: new Error('Disabled manually'), disabled, timestamp: Date.now() };
        }

        // If no non-disabled active crashes remain, and overlay was crash, close it
        const hasActiveCrash = Object.values(next).some(m => !m.disabled && m.timestamp > 0);
        return {
            crashedModules: next,
            activeOverlay: s.activeOverlay === 'moduleCrash' && !hasActiveCrash ? 'none' : s.activeOverlay
        };
    }),

    chests: {},
    getChest: (key) => get().chests[key] || null,
    setChest: (key: string, data: ChestData, fromNetwork: boolean = false) => {
        set((s) => ({
            chests: { ...s.chests, [key]: data },
        }));
        if (!fromNetwork && get().isMultiplayer) {
            import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                getConnection().sendInventoryUpdate({ type: 'chest', key, data });
            });
        }
    },
    toggleChestOpen: (key: string, open: boolean) => {
        const chest = get().chests[key];
        if (!chest && open) {
            // Initialize chest if it doesn't exist yet but user tries to open
            get().setChest(key, { slots: Array.from({ length: 27 }, () => ({ id: 0, count: 0 })), isOpen: true });
        } else if (chest) {
            get().setChest(key, { ...chest, isOpen: open });
        }
    },

    // ── Doors ─────────────────────────────────────────────
    doors: {},
    setDoorState: (key, originalType) => {
        set((s) => {
            const next = { ...s.doors };
            if (originalType === null) delete next[key];
            else next[key] = originalType;
            return { doors: next };
        });
    },

    // ── Dropped Items ──────────────────────────────────────
    droppedItems: [],
    addDroppedItem: (type: number, pos: [number, number, number], velocity: [number, number, number] = [0, 0, 0], networkId?: string, dimension?: string) => {
        const id = networkId || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `item-${Math.random().toString(36).substring(2, 10)}`);
        const itemDim = dimension || get().dimension;
        set((s) => ({
            droppedItems: [...s.droppedItems, { id, type, pos, velocity, dimension: itemDim }]
        }));
        if (!networkId && get().isMultiplayer) {
            import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                getConnection().sendEntitySync('item', id, pos, velocity, type);
            });
        }
    },
    removeDroppedItem: (id: string, fromNetwork: boolean = false) => {
        set((s) => ({
            droppedItems: s.droppedItems.filter(i => i.id !== id)
        }));
        if (!fromNetwork && get().isMultiplayer) {
            import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                getConnection().sendEntityRemove('item', id);
            });
        }
    },

    // ── Falling/Gravity Blocks ─────────────────────────────
    fallingBlocks: [],
    spawnFallingBlock: (type, pos, velocity, isDebris) => set((s) => ({
        fallingBlocks: [...s.fallingBlocks, {
            id: Math.random().toString(36).substr(2, 9),
            type,
            pos,
            dimension: s.dimension,
            velocity,
            isDebris
        }]
    })),
    landFallingBlock: (id, pos, type) => {
        const s = get();
        const fallingBlock = s.fallingBlocks.find((block) => block.id === id);
        if (!fallingBlock || (fallingBlock.dimension ?? 'overworld') !== s.dimension) return null;

        let [x, y, z] = pos;

        // Prevent multiple falling blocks from merging into a single voxel
        // by scanning upwards for the first empty/replaceable space.
        while (y < MAX_HEIGHT) {
            const currentObj = s.getBlock(x, y, z);
            const isReplaceable =
                currentObj === 0 ||
                currentObj === 0x7FFF ||
                BLOCK_DATA[currentObj]?.solid === false;

            if (isReplaceable) {
                break;
            }
            y++;
        }

        if (y <= 0 || y >= MAX_HEIGHT) {
            s.removeFallingBlock(id);
            return null;
        }

        s.addBlock(x, y, z, type);
        set((s) => ({ fallingBlocks: s.fallingBlocks.filter(b => b.id !== id) }));
        return [x, y, z];
    },
    removeFallingBlock: (id: string) => set((s) => ({
        fallingBlocks: s.fallingBlocks.filter(b => b.id !== id)
    })),

    primedTNT: [],
    spawnTNT: (pos: [number, number, number], fuse: number = 80, fromNetwork: boolean = false) => {
        const id = Math.random().toString(36).substr(2, 9);
        set((s) => ({
            primedTNT: [...s.primedTNT, { id, pos, fuse }]
        }));
        if (!fromNetwork && get().isMultiplayer) {
            import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                getConnection().sendEntitySync('tnt', id, pos, undefined, fuse);
            });
        }
    },
    removeTNT: (id: string, fromNetwork: boolean = false) => {
        set((s) => ({
            primedTNT: s.primedTNT.filter(t => t.id !== id)
        }));
        if (!fromNetwork && get().isMultiplayer) {
            import('../multiplayer/ConnectionManager').then(({ getConnection }) => {
                getConnection().sendEntityRemove('tnt', id);
            });
        }
    },
    updateTNT: (id, fuse) => set((s) => ({
        primedTNT: s.primedTNT.map(t => t.id === id ? { ...t, fuse } : t)
    })),

    // ── Throwables ────────────────────────────────────────
    eyesOfEnder: {},
    addEyeOfEnder: (pos, target) => {
        const id = Math.random().toString(36).substr(2, 9);
        set((s) => ({
            eyesOfEnder: { ...s.eyesOfEnder, [id]: { id, pos, target } }
        }));
    },
    removeEyeOfEnder: (id) => set((s) => {
        const { [id]: _, ...rest } = s.eyesOfEnder;
        return { eyesOfEnder: rest };
    }),

    pearls: {},
    addPearl: (pos, velocity) => {
        const id = Math.random().toString(36).substr(2, 9);
        set((s) => ({
            pearls: { ...s.pearls, [id]: { id, pos, velocity } }
        }));
    },
    removePearl: (id) => set((s) => {
        const { [id]: _, ...rest } = s.pearls;
        return { pearls: rest };
    }),

    // ── Pistons ────────────────────────────────────────────
    pistons: {},
    getPiston: (key) => get().pistons[key] || null,
    setPiston: (key, data) => set((s) => ({
        pistons: { ...s.pistons, [key]: data },
    })),

    // ── Fall Damage ────────────────────────────────────────
    fallDistance: 0,
    setFallDistance: (d) => set({ fallDistance: d }),

    // ── Dimensions ────────────────────────────────────────
    dimension: 'overworld' as Dimension,
    setDimension: (d) => set((s) => {
        if (s.dimension === d) return {};

        const oldDim = s.dimension;
        emitEngineEvent('dimension:changed', { from: oldDim, to: d });
        // Save current state
        const savedChunks = { ...s.chunks };
        const savedLights = { ...s.lightSources };
        const savedVersions = { ...s.chunkVersions };
        const savedGenerated = new Set(s.generatedChunks);

        const newDimStore = s.dimensionChunks[d] || { chunks: {}, lightSources: {}, chunkVersions: {}, generatedChunks: new Set() };

        return {
            dimension: d,
            chunks: newDimStore.chunks || {},
            lightSources: newDimStore.lightSources || {},
            chunkVersions: newDimStore.chunkVersions || {},
            generatedChunks: newDimStore.generatedChunks || new Set(),
            // Save old to storage
            dimensionChunks: {
                ...s.dimensionChunks,
                [oldDim]: {
                    chunks: savedChunks,
                    lightSources: savedLights,
                    chunkVersions: savedVersions,
                    generatedChunks: savedGenerated
                }
            }
        };
    }),
    dimensionChunks: emptyDimensionChunks(),
    dragonDefeated: false,
    setDragonDefeated: (v) => set({ dragonDefeated: v }),

    // ── Storage / Persistence ─────────────────────────────
    saveGame: () => {
        const s = get();
        // Keep inventory as (number | null | SavedSlot)[] for backward compat
        const inventorySave = s.inventory.map(slot => slot.id === 0 ? null : slot);

        const state: PlayerSaveState = {
            pos: s.playerPos,
            rot: s.playerRot,
            inventory: inventorySave as any,
            hotbar: s.hotbar as any,
            armor: s.armor as any,
            chests: s.chests as any,
            health: s.health,
            hunger: s.hunger,
            saturation: s.saturation,
            dayTime: s.dayTime,
            dimension: s.dimension,
            seed: s.worldSeed,
            worldName: s.worldName,
            doors: s.doors,
            gameMode: s.gameMode
        };
        savePlayerState(state);
    },

    loadWorldFromStorage: async () => {
        const state = loadPlayerState();
        if (state) {
            const current = get();
            const loadedHunger = typeof state.hunger === 'number' && Number.isFinite(state.hunger)
                ? Math.max(0, Math.min(current.maxHunger, state.hunger))
                : current.maxHunger;
            const loadedSaturation = typeof state.saturation === 'number' && Number.isFinite(state.saturation)
                ? Math.max(0, Math.min(loadedHunger, state.saturation))
                : Math.min(5, loadedHunger);
            const loadedRotation: [number, number] =
                Array.isArray(state.rot) &&
                    state.rot.length === 2 &&
                    typeof state.rot[0] === 'number' &&
                    Number.isFinite(state.rot[0]) &&
                    typeof state.rot[1] === 'number' &&
                    Number.isFinite(state.rot[1])
                    ? [state.rot[0], state.rot[1]]
                    : [0, 0];

            // Inventory translation (null index format to InventorySlot format)
            const loadedInventory = state.inventory.map(item => {
                if (item === null) return emptySlot();
                if (typeof item === 'number') return { id: item, count: 64 };
                return item as InventorySlot; // Using the new SavedSlot format
            });

            // Hotbar translation
            let loadedHotbar = get().hotbar;
            if (state.hotbar && state.hotbar.length === 9) {
                loadedHotbar = state.hotbar as unknown as InventorySlot[];
            }

            // Armor translation
            const defaultArmor = { helmet: emptySlot(), chestplate: emptySlot(), leggings: emptySlot(), boots: emptySlot() };
            const loadedArmor = state.armor ? (state.armor as unknown as ArmorSlots) : defaultArmor;

            // Chests translation
            const loadedChests = state.chests ? (state.chests as unknown as Record<string, ChestData>) : {};

            set({
                playerPos: state.pos,
                playerRot: loadedRotation,
                inventory: loadedInventory,
                hotbar: loadedHotbar,
                armor: loadedArmor,
                chests: loadedChests,
                health: state.health,
                hunger: loadedHunger,
                saturation: loadedSaturation,
                dayTime: Math.min(Math.max(state.dayTime, 0), 1) || 0,
                dimension: state.dimension,
                worldSeed: state.seed,
                worldName: typeof state.worldName === 'string' && state.worldName.trim() ? state.worldName.trim() : 'Zapisany Świat',
                doors: state.doors || {},
                gameMode: state.gameMode || 'survival'
            });
            return true;
        }
        return false;
    },

    deleteWorld: async () => {
        await clearAllChunks();
        clearPlayerState();
        get().resetWorld();
        window.location.reload(); // Hard reset
    }
}));

export default useGameStore;
