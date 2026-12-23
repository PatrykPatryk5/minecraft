/**
 * Storage System
 * Handles saving and loading the game state using:
 * - LocalStorage: For player data (position, inventory, health, time, etc.)
 * - IndexedDB: For bulky world chunk data (Uint16Arrays)
 * - File API: For exporting/importing .mcraft save files.
 */

import StorageWorker from './storage.worker?worker';

// Instantiate the worker once
const worker = new StorageWorker();
let nextId = 0;
const REQUEST_TIMEOUT_MS = 30_000;
let workerFailure: Error | null = null;
const callbacks = new Map<number, {
    resolve: (val: any) => void;
    reject: (err: any) => void;
    timeout: ReturnType<typeof setTimeout>;
}>();

function failPendingRequests(error: Error): void {
    workerFailure = error;
    for (const [id, callback] of callbacks) {
        clearTimeout(callback.timeout);
        callback.reject(error);
        callbacks.delete(id);
    }
}

worker.onmessage = (e: MessageEvent) => {
    const { id, type, payload, error } = e.data;
    const cb = callbacks.get(id);
    if (!cb) return;
    clearTimeout(cb.timeout);

    if (error) {
        cb.reject(new Error(error));
    } else {
        cb.resolve(payload);
    }
    callbacks.delete(id);
};

worker.onerror = (event: ErrorEvent) => {
    failPendingRequests(event.error instanceof Error
        ? event.error
        : new Error(event.message || 'Storage worker failed.'));
};

worker.onmessageerror = () => {
    failPendingRequests(new Error('Storage worker returned an unreadable response.'));
};

function sendRequest<T>(type: string, payload?: any): Promise<T> {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
        if (workerFailure) {
            reject(workerFailure);
            return;
        }

        const timeout = setTimeout(() => {
            callbacks.delete(id);
            reject(new Error(`Storage worker request timed out: ${type}`));
        }, REQUEST_TIMEOUT_MS);
        callbacks.set(id, {
            resolve: (value) => resolve(value as T),
            reject,
            timeout
        });

        try {
            worker.postMessage({ id, type, payload });
        } catch (error) {
            clearTimeout(timeout);
            callbacks.delete(id);
            reject(error);
        }
    });
}

export async function saveChunk(key: string, data: Uint16Array): Promise<void> {
    worker.postMessage({ type: 'SAVE_CHUNK', payload: { key, data } }); // Fire & Forget
}

export async function loadChunk(key: string): Promise<Uint16Array | null> {
    return sendRequest<Uint16Array | null>('LOAD_CHUNK', { key });
}

export async function getSavedChunkKeys(): Promise<Set<string>> {
    const keysArray = await sendRequest<string[]>('GET_KEYS');
    return new Set(keysArray);
}

export async function clearAllChunks(): Promise<void> {
    await sendRequest<boolean>('CLEAR_ALL');
}

export async function getAllChunksData(): Promise<Record<string, number[]>> {
    return sendRequest<Record<string, number[]>>('EXPORT_ALL');
}

export async function importChunksData(chunksRecord: Record<string, number[]>): Promise<void> {
    await sendRequest<boolean>('IMPORT_ALL', chunksRecord);
}


// ─── LocalStorage for Player State ──────────────────────
const PLAYER_STATE_KEY = 'mcraft_player_state';

export type Dimension = 'overworld' | 'nether' | 'end';

export interface SavedSlot {
    id: number;
    count: number;
    durability?: number;
    featherFalling?: number;
}

export interface SavedArmor {
    helmet: SavedSlot;
    chestplate: SavedSlot;
    leggings: SavedSlot;
    boots: SavedSlot;
}

export interface SavedChest {
    slots: SavedSlot[];
    isOpen?: boolean;
}

export interface PlayerSaveState {
    pos: [number, number, number];
    rot: [number, number];
    inventory: (number | null | SavedSlot)[]; // union for legacy support
    hotbar?: SavedSlot[];
    armor?: SavedArmor;
    chests?: Record<string, SavedChest>;
    health: number;
    hunger?: number;
    saturation?: number;
    dayTime: number;
    dimension: Dimension;
    seed: number;
    worldName?: string;
    doors?: Record<string, number>;
    gameMode?: 'creative' | 'survival' | 'spectator';
}

export function savePlayerState(state: PlayerSaveState): void {
    try {
        localStorage.setItem(PLAYER_STATE_KEY, JSON.stringify(state));
    } catch (e) {
        console.error('Failed to save player state', e);
    }
}

export function loadPlayerState(): PlayerSaveState | null {
    try {
        const data = localStorage.getItem(PLAYER_STATE_KEY);
        if (data) {
            return JSON.parse(data) as PlayerSaveState;
        }
    } catch (e) {
        console.error('Failed to load player state', e);
    }
    return null;
}

export function clearPlayerState(): void {
    localStorage.removeItem(PLAYER_STATE_KEY);
}

// ─── Export & Import File ───────────────────────────────

export interface FullSaveFile {
    version: number;
    player: PlayerSaveState;
    chunks: Record<string, number[]>; // key -> Uint16Array converted to regular array
}

/**
 * Generates a full .mcraft save file containing player state and all chunks.
 * This can be quite large for explored worlds.
 */
export async function exportWorldToFile(): Promise<void> {
    const playerState = loadPlayerState();
    if (!playerState) {
        console.error("No player state to export!");
        return;
    }

    const chunks = await getAllChunksData();

    const saveFile: FullSaveFile = {
        version: 4,
        player: playerState,
        chunks: chunks
    };

    const jsonString = JSON.stringify(saveFile);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `muzykant_world_${new Date().toISOString().slice(0, 10)}.mcraft`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

/**
 * Parses a loaded JSON string as a save file and writes it to LocalStorage/IndexedDB.
 */
export async function importWorldFromFile(jsonString: string): Promise<boolean> {
    try {
        const saveFile: unknown = JSON.parse(jsonString);
        const candidate = saveFile as { version?: unknown; player?: unknown; chunks?: unknown } | null;
        const player = candidate?.player as Record<string, unknown> | null;

        if (
            !candidate ||
            typeof candidate.version !== 'number' ||
            !Number.isInteger(candidate.version) ||
            candidate.version < 1 ||
            candidate.version > 4 ||
            !candidate.player ||
            typeof candidate.player !== 'object' ||
            !player ||
            !Array.isArray(player.pos) ||
            player.pos.length !== 3 ||
            !player.pos.every((value) => typeof value === 'number' && Number.isFinite(value)) ||
            !Array.isArray(player.rot) ||
            player.rot.length !== 2 ||
            !player.rot.every((value) => typeof value === 'number' && Number.isFinite(value)) ||
            !Array.isArray(player.inventory) ||
            typeof player.health !== 'number' ||
            !Number.isFinite(player.health) ||
            (player.hunger !== undefined && (typeof player.hunger !== 'number' || !Number.isFinite(player.hunger))) ||
            (player.saturation !== undefined && (typeof player.saturation !== 'number' || !Number.isFinite(player.saturation))) ||
            typeof player.dayTime !== 'number' ||
            !Number.isFinite(player.dayTime) ||
            typeof player.seed !== 'number' ||
            !Number.isFinite(player.seed) ||
            !['overworld', 'nether', 'end'].includes(player.dimension as string) ||
            !candidate.chunks ||
            typeof candidate.chunks !== 'object' ||
            Array.isArray(candidate.chunks)
        ) {
            console.error("Invalid save file format.");
            return false;
        }

        const validatedSave = saveFile as FullSaveFile;
        await importChunksData(validatedSave.chunks);

        savePlayerState(validatedSave.player);

        return true;
    } catch (e) {
        console.error("Error importing world", e);
        return false;
    }
}
