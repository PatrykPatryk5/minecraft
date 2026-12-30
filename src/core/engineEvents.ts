/**
 * Typed Engine Event Bus (Extensibility & Async Plugin Hooks)
 *
 * Provides a lightweight, zero-overhead pub/sub layer so gameplay systems,
 * telemetry, audio, and future plugins/mods can subscribe to core lifecycle
 * events without tightly coupling to React or Zustand.
 */

export interface EngineEventMap {
    'world:ready': { seed: number; dimension: string };
    'chunk:loaded': { cx: number; cz: number; lod: number };
    'block:broken': { x: number; y: number; z: number; blockId: number };
    'block:placed': { x: number; y: number; z: number; blockId: number };
    'mob:spawned': { id: number; type: string };
    'dimension:changed': { from: string; to: string };
    'renderer:switched': { backend: 'webgpu' | 'webgl2' };
    'player:damaged': { amount: number; finalDamage: number; source?: string; remainingHealth: number };
    'player:died': { source?: string };
}

type Listener<T> = (payload: T) => void;

const listeners = new Map<keyof EngineEventMap, Set<Listener<any>>>();

export function onEngineEvent<K extends keyof EngineEventMap>(
    event: K,
    listener: Listener<EngineEventMap[K]>,
): () => void {
    let set = listeners.get(event);
    if (!set) {
        set = new Set();
        listeners.set(event, set);
    }
    set.add(listener);
    return () => {
        set?.delete(listener);
    };
}

export function emitEngineEvent<K extends keyof EngineEventMap>(
    event: K,
    payload: EngineEventMap[K],
): void {
    const set = listeners.get(event);
    if (!set || set.size === 0) return;
    for (const listener of set) {
        try {
            listener(payload);
        } catch (err) {
            console.error(`[EngineEvents] Listener for "${event}" failed:`, err);
        }
    }
}

export function clearEngineEventListeners(): void {
    listeners.clear();
}
