/**
 * Mod Engine SDK (Pub/Sub + Plugin Registry + Cooperative Async Scheduler)
 *
 * Exposes a clean, namespaced API on `globalThis.__minecraftModAPI` so mod
 * scripts and extensions can safely hook into the core engine without
 * overwriting built-in plugins or blocking the main render loop.
 */

import { onEngineEvent, emitEngineEvent, type EngineEventMap } from './engineEventsBridge';
import {
    registerEnginePlugin,
    unregisterEnginePlugin,
    getRegisteredPluginIds,
    type EnginePlugin,
} from '../core/pluginRegistry';
import {
    scheduleEngineTask,
    scheduleChunkedTask,
    cancelEngineTask,
    getSchedulerMetrics,
    type ScheduledPriority,
} from '../core/engineScheduler';
import useGameStore from '../store/gameStore';
import { getActiveMods } from './registry';
import { MOD_WASM_API_VERSION } from './types';
import { spawnMob, type MobType } from '../mobs/MobSystem';
import { initializeTerrainKernel, type TerrainKernel } from '../core/terrainKernel';

export interface ModEngineSDK {
    readonly sdkVersion: 2;
    readonly wasmApiVersion: number;
    events: {
        on: <K extends keyof EngineEventMap>(event: K, listener: (payload: EngineEventMap[K]) => void) => () => void;
        once: <K extends keyof EngineEventMap>(event: K, listener: (payload: EngineEventMap[K]) => void) => () => void;
        emit: <K extends keyof EngineEventMap>(event: K, payload: EngineEventMap[K]) => void;
    };
    plugins: {
        register: (modId: string, plugin: Omit<EnginePlugin, 'id'> & { name?: string }) => () => void;
        unregister: (modId: string, name?: string) => void;
        list: () => string[];
    };
    scheduler: {
        schedule: (id: string, run: () => void, priority?: ScheduledPriority) => void;
        scheduleChunked: <T>(id: string, items: readonly T[], worker: (item: T, index: number) => void, batchSize?: number, priority?: ScheduledPriority) => void;
        cancel: (id: string) => void;
        metrics: typeof getSchedulerMetrics;
    };
    world: {
        getSeed: () => number;
        getDimension: () => string;
        getPlayerPos: () => readonly [number, number, number];
        getHealth: () => number;
        getBlock: (x: number, y: number, z: number) => number;
        setBlock: (x: number, y: number, z: number, blockId: number) => void;
        spawnMob: (type: MobType, x: number, y: number, z: number) => number;
        sendChat: (sender: string, message: string) => void;
        damagePlayer: (amount: number, source?: string) => void;
        getActiveModIds: () => string[];
        getWasmStatus: () => string;
    };
    wasm: {
        getKernel: () => Promise<TerrainKernel>;
        getStatus: () => string;
    };
}

let installed = false;

function sanitizeModNamespace(modId: string): string {
    return modId.toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 48) || 'unknown';
}

export function createModEngineSDK(): ModEngineSDK {
    return {
        sdkVersion: 2,
        wasmApiVersion: MOD_WASM_API_VERSION,
        events: {
            on: (event, listener) => onEngineEvent(event, listener),
            once: (event, listener) => {
                let off: (() => void) | null = null;
                off = onEngineEvent(event, (payload) => {
                    if (off) {
                        off();
                        off = null;
                    }
                    listener(payload);
                });
                return () => {
                    if (off) {
                        off();
                        off = null;
                    }
                };
            },
            emit: (event, payload) => emitEngineEvent(event, payload),
        },
        plugins: {
            register: (modId, plugin) => {
                const ns = sanitizeModNamespace(modId);
                const suffix = plugin.name ? sanitizeModNamespace(plugin.name) : 'main';
                const fullId = `mod:${ns}:${suffix}`;
                return registerEnginePlugin({
                    id: fullId,
                    init: plugin.init,
                    tick: plugin.tick,
                    dispose: plugin.dispose,
                });
            },
            unregister: (modId, name) => {
                const ns = sanitizeModNamespace(modId);
                const suffix = name ? sanitizeModNamespace(name) : 'main';
                unregisterEnginePlugin(`mod:${ns}:${suffix}`);
            },
            list: () => getRegisteredPluginIds(),
        },
        scheduler: {
            schedule: (id, run, priority = 'low') => scheduleEngineTask(`mod:${id}`, run, priority),
            scheduleChunked: (id, items, worker, batchSize = 16, priority = 'low') =>
                scheduleChunkedTask(`mod:${id}`, items, worker, batchSize, priority),
            cancel: (id) => cancelEngineTask(`mod:${id}`),
            metrics: getSchedulerMetrics,
        },
        world: {
            getSeed: () => useGameStore.getState().worldSeed,
            getDimension: () => useGameStore.getState().dimension,
            getPlayerPos: () => useGameStore.getState().playerPos,
            getHealth: () => useGameStore.getState().health,
            getBlock: (x, y, z) => useGameStore.getState().getBlock(x, y, z),
            setBlock: (x, y, z, blockId) => useGameStore.getState().addBlock(x, y, z, blockId),
            spawnMob: (type, x, y, z) => spawnMob(type, x, y, z).id,
            sendChat: (sender, message) => useGameStore.getState().addChatMessage(sender, message, 'system'),
            damagePlayer: (amount, source) => useGameStore.getState().takeDamage(amount, { source }),
            getActiveModIds: () => getActiveMods().map((m) => m.manifest.id),
            getWasmStatus: () => (globalThis as any).__minecraftWasmStatus || 'JS fallback',
        },
        wasm: {
            getKernel: () => initializeTerrainKernel(),
            getStatus: () => (globalThis as any).__minecraftWasmStatus || 'JS fallback',
        },
    };
}

export function installGlobalModSDK(): ModEngineSDK {
    if (!installed || !(globalThis as any).__minecraftModAPI) {
        installed = true;
        (globalThis as any).__minecraftModAPI = createModEngineSDK();
    }
    return (globalThis as any).__minecraftModAPI as ModEngineSDK;
}
