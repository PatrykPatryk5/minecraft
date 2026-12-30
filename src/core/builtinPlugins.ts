/**
 * Built-in Engine Plugins
 *
 * Registers lightweight, non-blocking subsystems on top of `pluginRegistry`
 * and `engineEvents` so core telemetry and future extensions share one API.
 */

import { onEngineEvent } from './engineEvents';
import { registerEnginePlugin } from './pluginRegistry';
import { setAdaptiveBudget } from './engineScheduler';
import { installGlobalModSDK } from '../mods/modSdk';

export interface EngineTelemetrySnapshot {
    blocksPlaced: number;
    blocksBroken: number;
    mobsSpawned: number;
    dimensionSwitches: number;
    playerDamaged: number;
    playerDeaths: number;
    lastWorldSeed: number | null;
}

const telemetry: EngineTelemetrySnapshot = {
    blocksPlaced: 0,
    blocksBroken: 0,
    mobsSpawned: 0,
    dimensionSwitches: 0,
    playerDamaged: 0,
    playerDeaths: 0,
    lastWorldSeed: null,
};

let registered = false;

export function registerBuiltinEnginePlugins(): void {
    if (registered) return;
    registered = true;

    // Expose safe namespaced Mod Engine SDK (PubSub + PluginRegistry + Scheduler)
    installGlobalModSDK();

    const unsubs: Array<() => void> = [];

    registerEnginePlugin({
        id: 'core.telemetry',
        init() {
            unsubs.push(
                onEngineEvent('world:ready', ({ seed }) => {
                    telemetry.lastWorldSeed = seed;
                }),
                onEngineEvent('block:placed', () => {
                    telemetry.blocksPlaced++;
                }),
                onEngineEvent('block:broken', () => {
                    telemetry.blocksBroken++;
                }),
                onEngineEvent('mob:spawned', () => {
                    telemetry.mobsSpawned++;
                }),
                onEngineEvent('dimension:changed', () => {
                    telemetry.dimensionSwitches++;
                }),
                onEngineEvent('player:damaged', () => {
                    telemetry.playerDamaged++;
                }),
                onEngineEvent('player:died', () => {
                    telemetry.playerDeaths++;
                }),
            );
            (globalThis as any).__minecraftEngineTelemetry = telemetry;
        },
        dispose() {
            for (const unsub of unsubs) unsub();
            unsubs.length = 0;
        },
    });

    // Adaptive FPS governor: scales cooperative engineScheduler time budget
    // so heavy background jobs yield automatically during frame spikes.
    let smoothedDt = 1 / 60;
    let lastBudgetApply = 0;
    registerEnginePlugin({
        id: 'core.fpsGovernor',
        tick(dt) {
            smoothedDt = smoothedDt * 0.9 + dt * 0.1;
            const now = performance.now();
            if (now - lastBudgetApply < 500) return;
            lastBudgetApply = now;
            const fps = 1 / Math.max(0.001, smoothedDt);
            const budgetMs = fps >= 55 ? 6.0 : fps >= 35 ? 3.5 : 1.5;
            setAdaptiveBudget(budgetMs);
        },
    });
}
