import { get, setMany, clear, createStore, entries, keys, promisifyRequest } from 'idb-keyval';

// In-memory queue for worker to flush periodically
const saveQueue = new Map<string, Uint16Array>();
const chunkStore = createStore('keyval-store', 'keyval');
let saveTimeout: ReturnType<typeof setTimeout> | null = null;
let flushPromise: Promise<void> | null = null;

function scheduleSaveFlush(delay: number) {
    if (saveTimeout !== null) return;
    saveTimeout = setTimeout(() => {
        saveTimeout = null;
        void flushSaveQueue().catch((error) => {
            console.error('[StorageWorker] Failed to batch save chunks to IndexedDB', error);
        });
    }, delay);
}

function flushSaveQueue(): Promise<void> {
    if (flushPromise) return flushPromise;
    if (saveTimeout !== null) {
        clearTimeout(saveTimeout);
        saveTimeout = null;
    }
    if (saveQueue.size === 0) return Promise.resolve();

    const elements: [string, Uint16Array][] = Array.from(saveQueue.entries());
    saveQueue.clear();

    const currentFlush = setMany(elements).catch((error) => {
        for (const [key, data] of elements) {
            if (!saveQueue.has(key)) saveQueue.set(key, data);
        }
        scheduleSaveFlush(5000);
        throw error;
    }).finally(() => {
        if (flushPromise === currentFlush) flushPromise = null;
    });

    flushPromise = currentFlush;
    return currentFlush;
}

self.onmessage = async (e: MessageEvent) => {
    const { id, type, payload } = e.data;

    try {
        switch (type) {
            case 'SAVE_CHUNK': {
                const { key, data } = payload;
                saveQueue.set(key, data);
                scheduleSaveFlush(1000);
                // No need to reply for save
                break;
            }
            case 'LOAD_CHUNK': {
                const { key } = payload;
                const data = await get<Uint16Array>(key);
                self.postMessage({ id, type: 'LOAD_CHUNK_RES', payload: data || null });
                break;
            }
            case 'GET_KEYS': {
                const allKeys = await keys<string>();
                const chunkKeys = allKeys.filter(k => typeof k === 'string' && k.includes(':'));
                self.postMessage({ id, type: 'GET_KEYS_RES', payload: chunkKeys });
                break;
            }
            case 'CLEAR_ALL': {
                if (saveTimeout !== null) clearTimeout(saveTimeout);
                saveTimeout = null;
                saveQueue.clear();
                if (flushPromise) await flushPromise.catch(() => {});
                saveQueue.clear();
                await clear();
                self.postMessage({ id, type: 'CLEAR_ALL_RES', payload: true });
                break;
            }
            case 'EXPORT_ALL': {
                while (saveQueue.size > 0) await flushSaveQueue();
                if (flushPromise) await flushPromise;
                const allEntries = await entries<string, Uint16Array>();
                const allData: Record<string, number[]> = {};
                for (const [key, chunkData] of allEntries) {
                    if (typeof key === 'string' && key.includes(':')) {
                        allData[key] = Array.from(chunkData);
                    }
                }
                self.postMessage({ id, type: 'EXPORT_ALL_RES', payload: allData });
                break;
            }
            case 'IMPORT_ALL': {
                if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
                    throw new Error('Invalid chunk data');
                }

                const elements: [string, Uint16Array][] = Object.entries(payload).map(([key, value]) => {
                    if (!/^(overworld|nether|end):-?\d+,-?\d+$/.test(key) ||
                        !Array.isArray(value) ||
                        value.length !== 16 * 256 * 16 ||
                        !value.every((block) => Number.isInteger(block) && block >= 0 && block <= 0xFFFF)) {
                        throw new Error(`Invalid chunk data for "${key}"`);
                    }
                    return [key, Uint16Array.from(value as number[])];
                });

                if (saveTimeout !== null) clearTimeout(saveTimeout);
                saveTimeout = null;
                saveQueue.clear();
                if (flushPromise) await flushPromise;
                saveQueue.clear();
                await chunkStore('readwrite', (store) => {
                    store.clear();
                    for (const [key, data] of elements) store.put(data, key);
                    return promisifyRequest(store.transaction);
                });
                self.postMessage({ id, type: 'IMPORT_ALL_RES', payload: true });
                break;
            }
        }
    } catch (error) {
        console.error('[StorageWorker] Error handling message', type, error);
        self.postMessage({ id, type: `${type}_ERR`, error: String(error) });
    }
};
