import * as Comlink from 'comlink';
import type { TerrainWorker } from './generation.worker';
import type { ModBiomeDefinition, ModBlockDefinition, ModWasmApiVersion } from '../mods/types';

type WorkerCallback = (data: any) => void;
interface WasmModConfig {
    id: string;
    bytes?: Uint8Array;
    apiVersion: ModWasmApiVersion;
    module?: WebAssembly.Module;
}
const TASK_CANCELLED = { cancelled: true } as const;
const MAX_CONSECUTIVE_MESHES = 3;

export let globalPool: WorkerPool | null = null;
export const getWorkerPool = () => globalPool;

interface QueuedTask {
    id: string;
    key: string;
    cx: number;
    cz: number;
    priority: number;
    type: 'gen' | 'mesh';
    args: any[];
    resolve: WorkerCallback;
}

export class WorkerPool {
    private rawWorkers: Worker[] = [];
    private workers: Comlink.Remote<TerrainWorker>[] = [];
    private pending: Set<string> = new Set();
    private nextWorkerIdx = 0;
    private busyWorkers = new Set<number>();
    private ready = false;
    private taskQueue: QueuedTask[] = [];
    private meshWaiters: Map<string, WorkerCallback[]> = new Map();
    private activeTasks = 0;
    private maxConcurrent: number;
    private poolSize: number;
    private nextMeshTaskId = 0;
    private consecutiveMeshes = 0;
    private seed = 0;
    private uvs: Record<string, any> | null = null;
    private biomeMods: ModBiomeDefinition[] = [];
    private blockMods: ModBlockDefinition[] = [];
    private wasmMods: WasmModConfig[] = [];
    private fatalError: Error | null = null;

    constructor(
        private workerConstructor: new () => Worker,
        poolSize: number = 4,
        maxConcurrent?: number,
        private onFatalError?: (error: Error) => void,
    ) {
        // Scale up to 12 workers on high-core CPUs so terrain generation and meshing saturate available threads.
        this.poolSize = Math.max(1, Math.min(poolSize, 12));
        this.maxConcurrent = Math.max(1, Math.min(this.poolSize, maxConcurrent ?? this.poolSize));
    }

    /** Initialize pool and seed all workers */
    async init(seed: number, uvs: Record<string, any>, biomeMods: ModBiomeDefinition[], wasmMods: WasmModConfig[], blockMods: ModBlockDefinition[] = []): Promise<boolean> {
        try {
            this.seed = seed;
            this.uvs = uvs;
            this.biomeMods = biomeMods;
            this.blockMods = blockMods;
            this.wasmMods = wasmMods;
            for (let i = 0; i < this.poolSize; i++) {
                const worker = new this.workerConstructor();
                const proxy = Comlink.wrap<TerrainWorker>(worker);

                this.rawWorkers.push(worker);
                this.workers.push(proxy);
            }

            globalPool = this;
            let initializationTimeout: ReturnType<typeof setTimeout> | undefined;
            try {
                await Promise.race([
                    Promise.all(this.workers.map(async (worker) => {
                        await worker.initSeed(seed);
                        await worker.initTerrainKernel();
                        await worker.initBiomeMods(biomeMods);
                        await worker.initBlockMods(blockMods);
                        await worker.initWasmMods(wasmMods);
                        await worker.initUVs(uvs);
                    })),
                    new Promise<never>((_, reject) => {
                        initializationTimeout = setTimeout(
                            () => reject(new Error('Inicjalizacja workerów przekroczyła limit 15 sekund.')),
                            15000,
                        );
                    }),
                ]);
            } finally {
                if (initializationTimeout !== undefined) clearTimeout(initializationTimeout);
            }

            this.ready = true;
            console.log(`[WorkerPool] ${this.poolSize} workers initialized (maxConcurrent: ${this.maxConcurrent})`);
            this.processQueue();
            return true;
        } catch (err) {
            console.warn('[WorkerPool] Failed to create workers:', err);
            this.terminate();
            return false;
        }
    }

    /** Initialize UVs for all workers */
    async initUVs(uvs: Record<string, any>) {
        if (!this.ready) return;
        this.uvs = uvs;
        await Promise.all(this.workers.map(w => w.initUVs(uvs)));
        console.log('[WorkerPool] UVs synchronized');
    }

    isReady(): boolean {
        return this.ready;
    }

    /** Submit a chunk generation task */
    submit(cx: number, cz: number, dimension: string, callback: WorkerCallback, priority: number = 0): void {
        const id = `gen:${cx},${cz}:${dimension}`;
        if (this.fatalError) {
            callback(null);
            return;
        }
        if (this.pending.has(id) || this.taskQueue.some((t) => t.id === id)) return;

        this.taskQueue.push({ id, key: id, cx, cz, priority, type: 'gen', args: [cx, cz, dimension], resolve: callback });
        this.processQueue();
    }

    /** Submit a meshing task */
    async submitMesh(cx: number, cz: number, chunkData: Uint16Array, neighbors: (Uint16Array | null)[], lod: number, priority: number = 0): Promise<any> {
        if (!this.ready) return null;
        const key = `mesh:${cx},${cz}:${lod}`;
        const id = `${key}:${this.nextMeshTaskId++}`;

        return new Promise((resolve) => {
            this.meshWaiters.set(id, [(data: any) => resolve(data)]);

            // Replace stale queued meshes; an already-running mesh is allowed to finish.
            const staleIndex = this.taskQueue.findIndex((task) => task.type === 'mesh' && task.key === key);
            if (staleIndex >= 0) {
                const [staleTask] = this.taskQueue.splice(staleIndex, 1);
                staleTask.resolve(null);
            }

            this.taskQueue.push({
                id,
                key,
                cx,
                cz,
                priority,
                type: 'mesh',
                args: [cx, cz, chunkData, neighbors, lod],
                resolve: (data: any) => this.resolveMeshWaiters(id, data),
            });

            this.processQueue();
        });
    }

    private resolveMeshWaiters(id: string, data: any) {
        const waiters = this.meshWaiters.get(id);
        if (!waiters || waiters.length === 0) return;
        for (const waiter of waiters) waiter(data);
        this.meshWaiters.delete(id);
    }

    private takeBestIndex(type: 'gen' | 'mesh'): number {
        let bestIdx = -1;
        let bestPriority = Infinity;
        for (let i = 0; i < this.taskQueue.length; i++) {
            const task = this.taskQueue[i];
            if (task.type !== type) continue;
            if (task.priority < bestPriority) {
                bestPriority = task.priority;
                bestIdx = i;
            }
        }
        return bestIdx;
    }

    private takeNextTask(): QueuedTask | null {
        if (this.taskQueue.length === 0) return null;
        const meshIndex = this.takeBestIndex('mesh');
        const genIndex = this.takeBestIndex('gen');

        // Favor meshing already-generated chunks so visible terrain pops in immediately,
        // while guaranteeing generation still makes steady progress.
        if (meshIndex >= 0 && (genIndex < 0 || this.consecutiveMeshes < MAX_CONSECUTIVE_MESHES)) {
            this.consecutiveMeshes++;
            return this.taskQueue.splice(meshIndex, 1)[0];
        }
        if (genIndex >= 0) {
            this.consecutiveMeshes = 0;
            return this.taskQueue.splice(genIndex, 1)[0];
        }

        this.consecutiveMeshes = 0;
        return this.taskQueue.shift()!;
    }

    /** Re-score queued gen and mesh tasks toward the player's current position and view direction. */
    updatePriorities(scorer: (cx: number, cz: number) => number): void {
        for (let i = 0; i < this.taskQueue.length; i++) {
            const task = this.taskQueue[i];
            task.priority = scorer(task.cx, task.cz);
        }
    }

    private async processQueue() {
        if (!this.ready || this.activeTasks >= this.maxConcurrent || this.taskQueue.length === 0) return;

        // Start as many tasks as possible up to maxConcurrent
        while (this.activeTasks < this.maxConcurrent && this.taskQueue.length > 0) {
            const task = this.takeNextTask();
            if (!task) break;

            if (task.type === 'gen' && this.pending.has(task.id)) {
                // Redundant generation task
                continue;
            }

            const workerIdx = this.acquireWorker();
            if (workerIdx === -1) {
                this.taskQueue.unshift(task);
                break;
            }

            this.activeTasks++;
            this.pending.add(task.id);
            this.dispatch(task, workerIdx);
        }
    }

    private acquireWorker(): number {
        for (let offset = 0; offset < this.workers.length; offset++) {
            const index = (this.nextWorkerIdx + offset) % this.workers.length;
            if (!this.busyWorkers.has(index)) {
                this.busyWorkers.add(index);
                this.nextWorkerIdx = (index + 1) % this.workers.length;
                return index;
            }
        }
        return -1;
    }

    private async restartWorker(index: number): Promise<void> {
        this.rawWorkers[index]?.terminate();
        const worker = new this.workerConstructor();
        const proxy = Comlink.wrap<TerrainWorker>(worker);
        this.rawWorkers[index] = worker;
        this.workers[index] = proxy;
        await proxy.initSeed(this.seed);
        await proxy.initTerrainKernel();
        await proxy.initBiomeMods(this.biomeMods);
        await proxy.initBlockMods(this.blockMods);
        await proxy.initWasmMods(this.wasmMods);
        if (this.uvs) await proxy.initUVs(this.uvs);
    }

    private async dispatch(task: { id: string; type: 'gen' | 'mesh'; args: any[]; resolve: WorkerCallback }, workerIdx: number) {
        const worker = this.workers[workerIdx];
        let timedOut = false;

        try {
            const workerPromise = task.type === 'gen'
                ? worker.generate(task.args[0], task.args[1], task.args[2])
                : worker.mesh(task.args[0], task.args[1], task.args[2], task.args[3], task.args[4]);

            // timeout to prevent zombie tasks
            let timeoutId: ReturnType<typeof setTimeout> | undefined;
            try {
                const timeoutPromise = new Promise<never>((_, reject) => {
                    timeoutId = setTimeout(() => {
                        timedOut = true;
                        reject(new Error(`Worker timeout [${task.id}]`));
                    }, this.wasmMods.length > 0 ? 5000 : 60000);
                });
                const result = await Promise.race([workerPromise, timeoutPromise]);
                if (this.fatalError) {
                    task.resolve(null);
                    return;
                }

                if (task.type === 'gen') {
                    task.resolve({ cx: task.args[0], cz: task.args[1], id: task.id, data: result, dimension: task.args[2] });
                } else {
                    task.resolve(result);
                }
            } finally {
                if (timeoutId !== undefined) clearTimeout(timeoutId);
            }
        } catch (e) {
            console.error(`[WorkerPool] Task ${task.id} failed:`, e);
            task.resolve(null);
            if (timedOut) {
                if (this.wasmMods.length > 0) {
                    const error = e instanceof Error ? e : new Error(String(e));
                    for (const rawWorker of this.rawWorkers) rawWorker.terminate();
                    this.fatalError = error;
                    this.ready = false;
                    this.clearQueue();
                    this.onFatalError?.(error);
                } else {
                    try {
                        await this.restartWorker(workerIdx);
                    } catch (restartError) {
                        this.ready = false;
                        console.error(`[WorkerPool] Could not restart worker ${workerIdx}:`, restartError);
                    }
                }
            }
        } finally {
            this.busyWorkers.delete(workerIdx);
            this.activeTasks--;
            this.pending.delete(task.id);
            this.processQueue();
        }
    }

    getActiveCount(): number {
        return this.activeTasks;
    }

    getQueueLength(): number {
        return this.taskQueue.length;
    }

    clearQueue(): void {
        const queuedTasks = this.taskQueue.splice(0);
        // Tell generation callers their work was cancelled so they can clear
        // their pending chunk keys instead of waiting forever.
        for (const task of queuedTasks) {
            if (task.type === 'gen') task.resolve(TASK_CANCELLED);
        }
        // Do not clear `pending`/`activeTasks`: running tasks cannot be cancelled safely.
        // Resolve queued waiters now so callers can recover quickly.
        for (const [id, waiters] of this.meshWaiters) {
            if (!this.pending.has(id)) {
                for (const waiter of waiters) waiter(null);
                this.meshWaiters.delete(id);
            }
        }
    }

    /**
     * Remove queued generation and meshing tasks that are no longer in the active chunk keys.
     * Prevents worker lock-ups and memory leaks when the player is moving fast.
     */
    cancelStale(activeKeys: Set<string>): void {
        this.taskQueue = this.taskQueue.filter(task => {
            const key = `${task.cx},${task.cz}`;
            if (!activeKeys.has(key)) {
                if (task.type === 'gen') {
                    // Notify World so it removes its pending flag. Otherwise
                    // this chunk can never be queued again after becoming visible.
                    task.resolve(TASK_CANCELLED);
                } else {
                    task.resolve(null);
                }
                return false;
            }
            return true;
        });
    }

    terminate(): void {
        for (const w of this.rawWorkers) w.terminate();
        this.rawWorkers = [];
        this.workers = [];
        for (const task of this.taskQueue) {
            if (task.type === 'gen') task.resolve(TASK_CANCELLED);
            else task.resolve(null);
        }
        for (const waiters of this.meshWaiters.values()) {
            for (const waiter of waiters) waiter(null);
        }
        this.meshWaiters.clear();
        this.pending.clear();
        this.busyWorkers.clear();
        this.taskQueue = [];
        this.activeTasks = 0;
        this.ready = false;
        if (globalPool === this) globalPool = null;
    }
}
