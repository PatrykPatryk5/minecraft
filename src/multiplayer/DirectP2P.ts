/**
 * DirectP2P — 100% Serverless WebRTC Multiplayer (Zero Signaling Server!)
 *
 * Allows two players to connect directly browser-to-browser without PeerJS,
 * without a WebSocket relay, and without any external signaling server:
 *
 *   1. Manual SDP Offer/Answer (copy-paste a compact base64 code via Discord,
 *      Telegram, email, etc.). ICE candidates are bundled right into the SDP.
 *   2. Automatic BroadcastChannel signaling for zero-config same-device/tab testing.
 *
 * Reuses the existing `protocol.ts` packet encoder/decoder and enforces the same
 * multiplayer mod-set compatibility check (`hasCompatibleModSet`).
 */

import {
    encodePacket,
    decodePacket,
    POSITION_SYNC_INTERVAL,
    type ClientPacket,
    type ServerPacket,
} from './protocol';
import useGameStore from '../store/gameStore';
import { getMultiplayerModInfo, hasCompatibleModSet } from '../mods/registry';

const RTC_CONFIG: RTCConfiguration = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
    ],
};

const ICE_GATHER_TIMEOUT_MS = 2500;
const BC_CHANNEL_NAME = 'minecraft-r3f-direct-p2p';

function encodeSignal(sdp: RTCSessionDescriptionInit): string {
    const json = JSON.stringify(sdp);
    return btoa(unescape(encodeURIComponent(json)));
}

function decodeSignal(code: string): RTCSessionDescriptionInit {
    const cleaned = code.trim();
    const json = decodeURIComponent(escape(atob(cleaned)));
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed.sdp !== 'string' || (parsed.type !== 'offer' && parsed.type !== 'answer')) {
        throw new Error('Nieprawidłowy kod połączenia SDP.');
    }
    return parsed as RTCSessionDescriptionInit;
}

function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            pc.removeEventListener('icegatheringstatechange', onState);
            resolve();
        }, ICE_GATHER_TIMEOUT_MS);
        const onState = () => {
            if (pc.iceGatheringState === 'complete') {
                clearTimeout(timer);
                pc.removeEventListener('icegatheringstatechange', onState);
                resolve();
            }
        };
        pc.addEventListener('icegatheringstatechange', onState);
    });
}

export class DirectP2PSession {
    private pc: RTCPeerConnection | null = null;
    private dc: RTCDataChannel | null = null;
    private role: 'host' | 'client' | 'none' = 'none';
    private syncTimer: ReturnType<typeof setInterval> | null = null;
    private bc: BroadcastChannel | null = null;
    private playerName = 'Steve';
    private remoteId = 'direct-peer';
    private onStatusChange?: (status: string) => void;

    setStatusListener(cb: (status: string) => void): void {
        this.onStatusChange = cb;
    }

    private emitStatus(msg: string): void {
        this.onStatusChange?.(msg);
    }

    private assertModRulesForHost(): void {
        const localMods = getMultiplayerModInfo();
        const allow = useGameStore.getState().settings.allowModdedMultiplayer;
        if (localMods.length > 0 && (!allow || localMods.some((m) => !m.multiplayerCompatible))) {
            throw new Error('Włącz obsługę modów multiplayer w ustawieniach i wyłącz mody singleplayer-only.');
        }
    }

    private assertModRulesForClient(): void {
        if (getMultiplayerModInfo().some((m) => !m.multiplayerCompatible)) {
            throw new Error('Nie możesz dołączyć z aktywnym modem singleplayer-only.');
        }
    }

    private bindDataChannel(channel: RTCDataChannel, isHost: boolean): void {
        this.dc = channel;
        channel.binaryType = 'arraybuffer';

        channel.onopen = () => {
            this.emitStatus('Połączono bezpośrednio (WebRTC P2P bez serwera sygnalizacji)!');
            useGameStore.getState().setIsMultiplayer(true);
            this.startSyncLoop();

            if (!isHost) {
                this.sendRaw({
                    type: 'join',
                    payload: {
                        name: this.playerName,
                        mods: getMultiplayerModInfo(),
                    },
                } as unknown as ClientPacket);
            } else {
                const s = useGameStore.getState();
                // Host automatically ensures the world is running and sends seed + spawn to client
                if (s.screen !== 'playing') {
                    s.setPaused(false);
                    s.setScreen('playing');
                }
                this.sendRaw({
                    type: 'welcome',
                    payload: {
                        playerId: 'direct-client',
                        worldSeed: s.worldSeed,
                        dimension: s.dimension,
                        dayTime: s.dayTime,
                        hostPos: s.playerPos,
                        mods: getMultiplayerModInfo(),
                    },
                } as unknown as ServerPacket);
            }
        };

        channel.onmessage = (event) => {
            const packet = decodePacket<ClientPacket | ServerPacket>(event.data);
            if (!packet) return;
            this.handlePacket(packet, isHost);
        };

        channel.onclose = () => {
            this.emitStatus('Połączenie bezpośrednie zostało zamknięte.');
            this.disconnect();
        };
    }

    private handlePacket(packet: any, isHost: boolean): void {
        const s = useGameStore.getState();
        if (packet.type === 'join' && isHost) {
            if (!hasCompatibleModSet(packet.payload?.mods ?? [])) {
                this.sendRaw({ type: 'error', payload: { message: 'Niezgodny zestaw modów.' } } as any);
                setTimeout(() => this.disconnect(), 200);
                return;
            }
            const name = String(packet.payload?.name ?? 'Gracz').slice(0, 16);
            s.addConnectedPlayer(this.remoteId, name, [0, 65, 0], [0, 0], s.dimension);
            s.addChatMessage('Direct P2P', `${name} dołączył bez serwera sygnalizacji!`, 'success');
        } else if (packet.type === 'welcome' && !isHost) {
            if (!hasCompatibleModSet(packet.payload?.mods ?? [])) {
                this.emitStatus('Błąd: niezgodny zestaw modów z hostem!');
                this.disconnect();
                return;
            }
            const nextSeed = typeof packet.payload?.worldSeed === 'number' ? packet.payload.worldSeed : s.worldSeed;
            const hostPos: [number, number, number] | undefined = Array.isArray(packet.payload?.hostPos) && packet.payload.hostPos.length === 3
                ? packet.payload.hostPos
                : undefined;
            s.setWorldSeed(nextSeed);
            s.resetWorld();
            if (typeof packet.payload?.dayTime === 'number') {
                s.setDayTime(packet.payload.dayTime);
            }
            if (hostPos) {
                s.setPlayerPos([hostPos[0] + 2, Math.max(hostPos[1], 64), hostPos[2] + 2]);
            }
            s.setIsMultiplayer(true);
            s.setPaused(false);
            s.setScreen('playing');
            s.addChatMessage('Direct P2P', 'Połączono i dołączono do świata hosta!', 'success');
        } else if (packet.type === 'move' && packet.payload?.pos) {
            const dim = packet.payload.dimension ?? s.dimension;
            s.addConnectedPlayer(
                this.remoteId,
                s.connectedPlayers[this.remoteId]?.name ?? 'Peer',
                packet.payload.pos,
                packet.payload.rot ?? [0, 0],
                dim,
            );
        } else if (packet.type === 'block_update' && packet.payload) {
            const { x, y, z, type } = packet.payload;
            if (typeof x === 'number' && typeof y === 'number' && typeof z === 'number' && typeof type === 'number') {
                // Pass fromNetwork=true to prevent re-broadcasting in an infinite echo loop
                s.addBlocks([{ x, y, z, typeId: type }], true);
            }
        } else if (packet.type === 'chat' && packet.payload?.message) {
            const sender = String(packet.payload.sender ?? 'Peer');
            s.addChatMessage(sender, String(packet.payload.message).slice(0, 256), 'player');
        }
    }

    private startSyncLoop(): void {
        if (this.syncTimer) clearInterval(this.syncTimer);
        this.syncTimer = setInterval(() => {
            if (!this.dc || this.dc.readyState !== 'open') return;
            const s = useGameStore.getState();
            this.sendRaw({
                type: 'move',
                payload: {
                    pos: s.playerPos,
                    rot: [0, 0],
                    dimension: s.dimension,
                },
            } as any);
        }, POSITION_SYNC_INTERVAL);
    }

    sendRaw(packet: ClientPacket | ServerPacket): void {
        if (!this.dc || this.dc.readyState !== 'open') return;
        const encoded = encodePacket(packet);
        this.dc.send(encoded as any);
    }

    sendBlockUpdate(x: number, y: number, z: number, type: number): void {
        this.sendRaw({ type: 'block_update', payload: { x, y, z, type } } as any);
    }

    sendChat(message: string): void {
        this.sendRaw({ type: 'chat', payload: { sender: this.playerName, message } } as any);
    }

    /** STEP 1 (Host): Generate a self-contained base64 WebRTC offer (no server needed). */
    async createHostOffer(playerName: string): Promise<string> {
        this.disconnect();
        this.assertModRulesForHost();
        this.role = 'host';
        this.playerName = playerName.trim() || 'Host';

        const pc = new RTCPeerConnection(RTC_CONFIG);
        this.pc = pc;
        const channel = pc.createDataChannel('mc-r3f-direct', { ordered: true });
        this.bindDataChannel(channel, true);

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIceGathering(pc);

        if (!pc.localDescription) throw new Error('Nie udało się wygenerować oferty SDP.');
        const code = encodeSignal(pc.localDescription);

        // Also announce on same-device BroadcastChannel for instant local tab pairing
        try {
            this.bc = new BroadcastChannel(BC_CHANNEL_NAME);
            this.bc.onmessage = (event) => {
                if (event.data?.type === 'direct-answer' && typeof event.data.code === 'string') {
                    void this.acceptHostAnswer(event.data.code);
                }
            };
            this.bc.postMessage({ type: 'direct-offer', hostName: this.playerName, code });
        } catch { /* BroadcastChannel optional */ }

        this.emitStatus('Oferta gotowa! Wyślij kod koledze (zero serwera sygnalizacji).');
        return code;
    }

    /** STEP 2 (Client): Paste Host offer code and get back a base64 Answer code. */
    async createClientAnswer(offerCode: string, playerName: string): Promise<string> {
        this.disconnect();
        this.assertModRulesForClient();
        this.role = 'client';
        this.playerName = playerName.trim() || 'Player';

        const offerSdp = decodeSignal(offerCode);
        const pc = new RTCPeerConnection(RTC_CONFIG);
        this.pc = pc;

        pc.ondatachannel = (event) => {
            this.bindDataChannel(event.channel, false);
        };

        await pc.setRemoteDescription(offerSdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await waitForIceGathering(pc);

        if (!pc.localDescription) throw new Error('Nie udało się wygenerować odpowiedzi SDP.');
        const answerCode = encodeSignal(pc.localDescription);

        // If on the same browser/device, send answer straight back over BroadcastChannel
        try {
            const bc = new BroadcastChannel(BC_CHANNEL_NAME);
            bc.postMessage({ type: 'direct-answer', code: answerCode });
            bc.close();
        } catch { /* optional */ }

        this.emitStatus('Odpowiedź gotowa! Wyślij ją hostowi (w tej samej przeglądarce połączy się automatycznie).');
        return answerCode;
    }

    /** STEP 3 (Host): Paste Client answer code to complete the P2P tunnel. */
    async acceptHostAnswer(answerCode: string): Promise<void> {
        if (!this.pc || this.role !== 'host') {
            throw new Error('Najpierw wygeneruj ofertę hosta.');
        }
        if (this.pc.signalingState === 'stable') return;
        const answerSdp = decodeSignal(answerCode);
        await this.pc.setRemoteDescription(answerSdp);
        this.emitStatus('Zakończono wymianę SDP — nawiązywanie tunelu WebRTC...');
    }

    isActive(): boolean {
        return this.dc?.readyState === 'open';
    }

    disconnect(): void {
        const wasActive = this.isActive();
        if (this.syncTimer) {
            clearInterval(this.syncTimer);
            this.syncTimer = null;
        }
        try { this.bc?.close(); } catch { /* ignore */ }
        this.bc = null;
        try { this.dc?.close(); } catch { /* ignore */ }
        this.dc = null;
        try { this.pc?.close(); } catch { /* ignore */ }
        this.pc = null;
        this.role = 'none';
        if (wasActive) {
            const s = useGameStore.getState();
            s.removeConnectedPlayer(this.remoteId);
            s.setIsMultiplayer(false);
        }
    }
}

let directInstance: DirectP2PSession | null = null;
export function getDirectP2P(): DirectP2PSession {
    if (!directInstance) directInstance = new DirectP2PSession();
    return directInstance;
}
