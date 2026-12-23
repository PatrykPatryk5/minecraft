/**
 * Cooperative Async Engine Scheduler
 *
 * Ensures background gameplay systems (world random ticks, border checks,
 * deferred saves, AI/maintenance work) run asynchronously inside a strict
 * per-frame time budget so the render loop stays responsive at high FPS.
 */

export type ScheduledPriority = 'high' | 'normal' | 'low';

interface ScheduledTask {
    id: string;
    priority: ScheduledPriority;
    run: () => void;
}

const PRIORITY_ORDER: Record<ScheduledPriority, number> = {
    high: 0,
    normal: 1,
    low: 2,
};

const queues: Record<ScheduledPriority, ScheduledTask[]> = {
    high: [],
    normal: [],
    low: [],
};

const queuedIds = new Set<string>();
let scheduled = false;
let lastDrainMs = 0;
let totalExecuted = 0;

const DEFAULT_FRAME_BUDGET_MS = 4.0;

function pickNext(): ScheduledTask | null {
    if (queues.high.length > 0) return queues.high.shift()!;
    if (queues.normal.length > 0) return queues.normal.shift()!;
    if (queues.low.length > 0) return queues.low.shift()!;
    return null;
}

function drainWithBudget(budgetMs: number): void {
    scheduled = false;
    const start = performance.now();
    let executed = 0;

    while (performance.now() - start < budgetMs) {
        const task = pickNext();
        if (!task) break;
        queuedIds.delete(task.id);
        try {
            task.run();
        } catch (error) {
            console.error(`[EngineScheduler] Task "${task.id}" failed:`, error);
        }
        executed++;
        totalExecuted++;
    }

    lastDrainMs = performance.now() - start;
    updateDiagnostics();

    if (getPendingTaskCount() > 0) {
        requestDrain();
    }
}

function requestDrain(): void {
    if (scheduled) return;
    scheduled = true;
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        (window as any).requestIdleCallback(
            (deadline: IdleDeadline) => {
                const budget = Math.max(2, Math.min(DEFAULT_FRAME_BUDGET_MS, deadline.timeRemaining()));
                drainWithBudget(budget);
            },
            { timeout: 16 },
        );
    } else {
        setTimeout(() => drainWithBudget(DEFAULT_FRAME_BUDGET_MS), 0);
    }
}

function updateDiagnostics(): void {
    (globalThis as any).__minecraftSchedulerStatus =
        `${getPendingTaskCount()} queued | ${lastDrainMs.toFixed(1)}ms | ${totalExecuted} done`;
}

export function getPendingTaskCount(): number {
    return queues.high.length + queues.normal.length + queues.low.length;
}

/**
 * Schedule an async cooperative task with automatic deduplication by `id`.
 */
export function scheduleEngineTask(
    id: string,
    run: () => void,
    priority: ScheduledPriority = 'normal',
): void {
    if (queuedIds.has(id)) return;
    queuedIds.add(id);
    queues[priority].push({ id, priority, run });
    requestDrain();
}

/**
 * Drain high/normal tasks synchronously within a strict millisecond budget
 * (optional hook for frame loops).
 */
export function flushEngineTasks(budgetMs: number = 2.0): void {
    if (getPendingTaskCount() === 0) return;
    drainWithBudget(budgetMs);
}

/** Cancel any pending task by ID. */
export function cancelEngineTask(id: string): void {
    if (!queuedIds.has(id)) return;
    queuedIds.delete(id);
    for (const p of Object.keys(PRIORITY_ORDER) as ScheduledPriority[]) {
        const idx = queues[p].findIndex((t) => t.id === id);
        if (idx >= 0) {
            queues[p].splice(idx, 1);
            return;
        }
    }
}

/** Clear all queued tasks (e.g., on dimension switch or world reset). */
export function clearEngineScheduler(): void {
    queues.high.length = 0;
    queues.normal.length = 0;
    queues.low.length = 0;
    queuedIds.clear();
    updateDiagnostics();
}
