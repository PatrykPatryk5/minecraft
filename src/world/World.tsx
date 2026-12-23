/**
 * World Manager (Worker Pool + LOD + Batch Loading)
 * 
 * v2 — Fixed chunk border stutter by minimizing React state updates.
 * The chunk list is stored in refs and rendered via useSyncExternalStore-like pattern.
 *
 * Key fixes:
 *   - No more setRenderTick spam — chunk arrivals don't cause full tree re-render
 *   - Recalculate only updates refs, not state
 *   - Chunks are rendered from a stable key list
 */

import React, { useRef, useCallback, useEffect, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import useGameStore, { chunkKey } from '../store/gameStore';
import { generateChunk, CHUNK_SIZE, initSeed } from '../core/terrainGen';
import { generateEndChunk, generateNetherChunk } from '../core/dimensionGen';
import { EnderDragon } from '../entities/EnderDragon';
import { WorkerPool, getWorkerPool } from '../core/workerPool';
import TerrainWorker from '../core/generation.worker?worker';
import { applyModTextureOverrides, getAtlasTexture, getAllAtlasUVs } from '../core/textures';
import { getModTextureAssets, getWorldgenMods } from '../mods/registry';
import Chunk from './Chunk';
import { globalTerrainUniforms } from '../core/constants';
import { checkChunkBorders } from '../core/waterSystem';
import { tickWorld } from '../core/worldTick';

const UNLOAD_BUFFER = 3;
const BATCH_PER_FRAME = 4;
const MAX_PENDING = 8;
const RETRY_CHECKS_PER_FRAME = 32;
const RECALCULATE_COOLDOWN = 300;
const WORLD_TICK_INTERVAL_MS = 50;
const FURNACE_TICK_INTERVAL_MS = 50;

// LOD thresholds in chunk distance². Past 12 chunks, use half-resolution terrain;
// fog hides most of the transition while the extra distance stays inexpensive.
const LOD_FULL = 8 * 8;
const LOD_MEDIUM = 10 * 10;
const LOD_COARSE = 12 * 12;

interface ChunkEntry {
    cx: number;
    cz: number;
    key: string;
    dist: number; // Camera-weighted priority used only for streaming order.
    distanceSq: number; // True horizontal distance, used for physics and LOD.
    lod: 0 | 1 | 2 | 3;
}


const World: React.FC = () => {
    const { camera } = useThree();
    const renderDistance = useGameStore((s) => s.renderDistance);

    const activeChunksRef = useRef<ChunkEntry[]>([]);
    const loadQueueRef = useRef<ChunkEntry[]>([]);
    const loadedKeysRef = useRef(new Set<string>());
    const pendingKeysRef = useRef(new Set<string>());
    const failedKeysRef = useRef(new Map<string, number>()); // Tracks retry counts for broken chunks
    const retryCursorRef = useRef(0);
    const lastPlayerChunkRef = useRef<string>('');
    const lastRecalcTime = useRef(0);
    const needsRerenderRef = useRef(false);
    const chunkArrivedCountRef = useRef(0);
    const lastRerenderCount = useRef(0);
    const lastRerenderTimeRef = useRef(0);
    const lastWorldTickRef = useRef(0);
    const worldTickQueuedRef = useRef(false);
    const lastFurnaceTickRef = useRef(0);
    const savedKeysCacheRef = useRef<Set<string> | null>(null);

    // Minimal state — only updated when the chunk LIST changes (not every arrival)
    const [visibleChunks, setVisibleChunks] = useState<ChunkEntry[]>([]);

    // Track dimension to trigger resets
    const dimension = useGameStore(s => s.dimension);
    const lastDimensionRef = useRef(dimension);
    const isUnderwater = useGameStore(s => s.isUnderwater);

    // ── Initialize Worker Pool ──────────────────────────
    const worldSeed = useGameStore(s => s.worldSeed);

    const scheduleWorldTick = useCallback(() => {
        if (worldTickQueuedRef.current) return;
        worldTickQueuedRef.current = true;

        const run = () => {
            worldTickQueuedRef.current = false;
            const state = useGameStore.getState();
            if (state.isPaused && !state.isMultiplayer) return;
            tickWorld();
        };

        if ('requestIdleCallback' in window) {
            (window as any).requestIdleCallback(run, { timeout: 25 });
        } else {
            setTimeout(run, 0);
        }
    }, []);

    useEffect(() => {
        initSeed(worldSeed);

        // Leave one logical core available for the browser, input, and rendering.
        const logicalCores = navigator.hardwareConcurrency || 4;
        const poolSize = Math.max(1, Math.min(4, logicalCores - 2));
        const pool = new WorkerPool(
            TerrainWorker,
            poolSize,
            poolSize,
            (error) => useGameStore.getState().setServerWarning({
                message: `Generowanie świata zostało zatrzymane przez błąd moda WASM: ${error.message}. Wyłącz wadliwy mod i uruchom świat ponownie.`,
                severity: 'critical',
            }),
        );

        getAtlasTexture();
        const worldgenMods = getWorldgenMods();
        void (async () => {
            try {
                await applyModTextureOverrides(getModTextureAssets());
            } catch (error) {
                console.error('[World] Failed to apply mod textures:', error);
                useGameStore.getState().setServerWarning({
                    message: `Nie udało się załadować tekstur moda: ${error instanceof Error ? error.message : String(error)}. Użyto tekstur generowanych kodem.`,
                    severity: 'high',
                });
            }

            const ok = await pool.init(
                worldSeed,
                getAllAtlasUVs(),
                worldgenMods.flatMap((mod) => mod.biomes),
                worldgenMods.flatMap((mod) =>
                    mod.wasmBytes && mod.wasmApiVersion
                        ? [{ id: mod.id, bytes: mod.wasmBytes, apiVersion: mod.wasmApiVersion }]
                        : []),
            );
            if (!ok) {
                console.warn('[World] WorkerPool failed, using sync fallback');
                if (worldgenMods.some((mod) => mod.wasmBytes)) {
                    useGameStore.getState().setServerWarning({
                        message: 'Nie udało się uruchomić workerów wymaganych przez mody WASM. Wyłącz mody WASM i uruchom świat ponownie.',
                        severity: 'critical',
                    });
                }
            }
        })().catch((error: unknown) => {
            console.error('[World] Initialization failed:', error);
            useGameStore.getState().setServerWarning({
                message: `Nie udało się zainicjalizować świata: ${error instanceof Error ? error.message : String(error)}.`,
                severity: 'critical',
            });
        });

        return () => {
            pool.terminate();
            // globalPool = null;
        };
    }, [worldSeed]);

    // Reset refs if dimension changes
    if (lastDimensionRef.current !== dimension) {
        lastDimensionRef.current = dimension;
        loadedKeysRef.current.clear();
        pendingKeysRef.current.clear();
        failedKeysRef.current.clear();
        activeChunksRef.current = [];
        loadQueueRef.current = [];
        lastPlayerChunkRef.current = '';
        savedKeysCacheRef.current = null; // Re-fetch on dimension change
        getWorkerPool()?.clearQueue(); // Cancel pending generation for old dimension
    }

    // Lazy load saved keys from IDB once per dimension
    useEffect(() => {
        let active = true;
        if (!savedKeysCacheRef.current) {
            import('../core/storage').then(({ getSavedChunkKeys }) => {
                return getSavedChunkKeys();
            }).then((keys) => {
                if (!active) return;
                savedKeysCacheRef.current = keys;
                // Trigger a recalculation now that we know what chunks exist
                recalculate();
            }).catch((error) => {
                if (!active) return;
                console.error('Failed to read saved chunk keys; generating chunks as needed:', error);
                savedKeysCacheRef.current = new Set();
                recalculate();
            });
        }
        return () => { active = false; };
    }, [dimension]);

    // ── Handle worker results — NO setState ─────────────
    const onChunkReady = useCallback((result: any) => {
        if (!result) return;
        const { cx, cz, dimension: chunkDim } = result;
        const key = chunkKey(cx, cz);

        // Discard stale chunks from previous dimension
        if (chunkDim !== useGameStore.getState().dimension) return;

        // Pending keys are scoped to the active dimension, so an old worker
        // result must not clear a newer request at the same coordinates.
        pendingKeysRef.current.delete(key);

        const s = useGameStore.getState();

        s.setChunkData(cx, cz, chunkDim, result.data);

        checkChunkBorders(cx, cz);
        loadedKeysRef.current.add(key);
        chunkArrivedCountRef.current++;
    }, []);

    // ── Request chunk generation ─────────────────────────
    const requestChunk = useCallback((cx: number, cz: number) => {
        const key = chunkKey(cx, cz);

        // If it's already loaded or currently pending, skip
        if (loadedKeysRef.current.has(key) || pendingKeysRef.current.has(key)) return;

        // If it failed too many times, perma-ban it to prevent locking the queue
        const failCount = failedKeysRef.current.get(key) || 0;
        if (failCount >= 3) return;

        pendingKeysRef.current.add(key);

        const dim = useGameStore.getState().dimension;
        const storageKey = `${dim}:${key}`;

        // Check cache first if it exists
        if (savedKeysCacheRef.current && !savedKeysCacheRef.current.has(storageKey)) {
            // Chunk definitely doesn't exist in IndexedDB, generate immediately without async hit
            generateFreshChunk(cx, cz, dim, key);
            return;
        }

        // Try to load from IndexedDB first
        import('../core/storage').then(({ loadChunk }) => {
            loadChunk(storageKey).then((savedData) => {
                if (dim !== useGameStore.getState().dimension) return;
                // If chunk was already loaded/generated while we were reading from DB, skip
                if (!pendingKeysRef.current.has(key)) return;

                if (savedData) {
                    // We have saved data, use it directly!
                    useGameStore.getState().setChunkData(cx, cz, dim, savedData);
                    loadedKeysRef.current.add(key);
                    pendingKeysRef.current.delete(key);
                    checkChunkBorders(cx, cz);
                    chunkArrivedCountRef.current++;
                } else {
                    // Cache misses or it wasn't there
                    if (savedKeysCacheRef.current) savedKeysCacheRef.current.delete(storageKey);
                    // No saved data, we must generate a fresh chunk
                    generateFreshChunk(cx, cz, dim, key);
                }
            }).catch(e => {
                if (dim !== useGameStore.getState().dimension) return;
                console.error(`IDB load error for ${storageKey}:`, e);
                // Fallback to generation on IDB crash
                generateFreshChunk(cx, cz, dim, key);
            });
        }).catch(e => {
            if (dim !== useGameStore.getState().dimension) return;
            console.error("Storage import error:", e);
            generateFreshChunk(cx, cz, dim, key);
        });
    }, [onChunkReady]);

    const generateFreshChunk = useCallback((cx: number, cz: number, dim: string, key: string) => {
        const pool = getWorkerPool();
        if (pool) {
            pool.submit(cx, cz, dim, (result) => {
                if (result?.cancelled) {
                    if (dim === useGameStore.getState().dimension) pendingKeysRef.current.delete(key);
                    return;
                }
                if (!result) {
                    if (dim !== useGameStore.getState().dimension) return;
                    pendingKeysRef.current.delete(key);

                    const failCount = (failedKeysRef.current.get(key) || 0) + 1;
                    failedKeysRef.current.set(key, failCount);

                    if (failCount < 3) {
                        // Put it back in the queue, we'll try again later
                        const active = activeChunksRef.current.find((e) => e.key === key);
                        if (active) loadQueueRef.current.unshift(active);
                    } else {
                        console.warn(`Chunk ${key} generation failed 3 times. Banning from queue.`);
                    }
                    return;
                }
                onChunkReady(result);
            });
        } else {
            if (getWorldgenMods().some((mod) => mod.wasmBytes)) {
                pendingKeysRef.current.delete(key);
                useGameStore.getState().setServerWarning({
                    message: 'Nie można bezpiecznie wygenerować tego świata bez workerów, ponieważ aktywny jest mod WASM.',
                    severity: 'critical',
                });
                return;
            }
            // Sync fallback
            let data;
            if (dim === 'end') data = generateEndChunk(cx, cz);
            else if (dim === 'nether') data = generateNetherChunk(cx, cz);
            else data = generateChunk(cx, cz);

            useGameStore.getState().setChunkData(cx, cz, dim, data);
            loadedKeysRef.current.add(key);
            pendingKeysRef.current.delete(key);
            checkChunkBorders(cx, cz);
            chunkArrivedCountRef.current++;
        }
    }, [onChunkReady]);

    // ── Recalculate visible chunks — ref-only ────────────
    const recalculate = useCallback(() => {
        const pos = useGameStore.getState().playerPos;
        const pcx = Math.floor(pos[0] / CHUNK_SIZE);
        const pcz = Math.floor(pos[2] / CHUNK_SIZE);
        const rd = useGameStore.getState().renderDistance;

        // FOV Prioritization: get camera forward vector
        const cameraDir = new THREE.Vector3();
        camera.getWorldDirection(cameraDir);
        const dirX = cameraDir.x;
        const dirZ = cameraDir.z;

        const active: ChunkEntry[] = [];
        const toLoad: ChunkEntry[] = [];

        for (let dx = -rd; dx <= rd; dx++) {
            for (let dz = -rd; dz <= rd; dz++) {
                const distSq = dx * dx + dz * dz;
                if (distSq > rd * rd) continue;

                // Dot product for FOV prioritization
                const chunkDist = Math.sqrt(distSq) || 0.1;
                // Vector to chunk (dx, dz) - normalize it
                const dot = (-dx * dirX + -dz * dirZ) / chunkDist;

                // Prioritize chunks in front, except for immediate vicinity (3x3 area)
                const fovWeight = distSq < 9 ? 1 : (dot > 0 ? (0.5 + (1 - dot) * 0.5) : (1.5 - dot * 0.5));
                const priorityDist = chunkDist * fovWeight;

                const cx = pcx + dx;
                const cz = pcz + dz;
                const key = chunkKey(cx, cz);
                const lod: ChunkEntry['lod'] = distSq <= LOD_FULL ? 0
                    : distSq <= LOD_MEDIUM ? 1
                    : distSq <= LOD_COARSE ? 2
                    : 3;

                const entry: ChunkEntry = { cx, cz, key, dist: priorityDist, distanceSq: distSq, lod };
                active.push(entry);

                if (!loadedKeysRef.current.has(key) && !pendingKeysRef.current.has(key)) {
                    toLoad.push(entry);
                }
            }
        }

        toLoad.sort((a, b) => a.dist - b.dist);
        active.sort((a, b) => a.dist - b.dist);

        loadQueueRef.current = toLoad;
        activeChunksRef.current = active;
        retryCursorRef.current = 0;

        // Drop stale generation tasks from the worker queue
        const pool = getWorkerPool();
        if (pool) {
            const activeKeySet = new Set(active.map(a => a.key));
            pool.cancelStale(activeKeySet);
        }

        // Unload distant chunks
        const unloadDist = rd + UNLOAD_BUFFER;
        const activeDimension = useGameStore.getState().dimension;
        const toRemove: string[] = [];
        for (const loadedKey of loadedKeysRef.current) {
            const parts = loadedKey.split(',');
            const lcx = parseInt(parts[0]), lcz = parseInt(parts[1]);
            const dx = lcx - pcx, dz = lcz - pcz;
            if (dx * dx + dz * dz > unloadDist * unloadDist) {
                toRemove.push(loadedKey);
            }
        }
        for (const k of toRemove) {
            loadedKeysRef.current.delete(k);
        }
        if (toRemove.length > 0) {
            const s = useGameStore.getState();
            import('../core/storage').then(({ saveChunk }) => {
                for (const key of toRemove) {
                    const chunkData = s.chunks[key];
                    if (chunkData) {
                        saveChunk(`${activeDimension}:${key}`, chunkData);
                    }
                }
                s.unloadChunkData(toRemove);
            });
        }

        // Only update state when chunk list actually changed
        needsRerenderRef.current = true;
    }, []);

    // Initial load
    useEffect(() => {
        recalculate();
    }, [recalculate, renderDistance]);

    useEffect(() => {
        const now = performance.now();
        lastWorldTickRef.current = now;
        lastFurnaceTickRef.current = now;
    }, []);

    // Per-frame: batch send requests + throttled re-render
    useFrame(({ clock }) => {
        globalTerrainUniforms.uTime.value = clock.elapsedTime;

        const frameNow = performance.now();
        const simulationState = useGameStore.getState();
        const isSinglePlayerPaused = simulationState.isPaused && !simulationState.isMultiplayer;

        // Keep world random ticks at a fixed cadence (avoid scheduling every frame).
        if (isSinglePlayerPaused) {
            lastWorldTickRef.current = frameNow;
            lastFurnaceTickRef.current = frameNow;
        } else if (frameNow - lastWorldTickRef.current >= WORLD_TICK_INTERVAL_MS) {
            lastWorldTickRef.current = frameNow;
            scheduleWorldTick();
        }

        // Furnace logic should follow game ticks, not render FPS.
        const furnaceDelta = frameNow - lastFurnaceTickRef.current;
        if (!isSinglePlayerPaused && furnaceDelta >= FURNACE_TICK_INTERVAL_MS) {
            const steps = Math.min(4, Math.floor(furnaceDelta / FURNACE_TICK_INTERVAL_MS));
            lastFurnaceTickRef.current += steps * FURNACE_TICK_INTERVAL_MS;
            for (let i = 0; i < steps; i++) {
                simulationState.tickFurnace();
            }
        }

        // Send pending requests to worker
        let sent = 0;
        while (
            loadQueueRef.current.length > 0 &&
            pendingKeysRef.current.size < MAX_PENDING &&
            sent < BATCH_PER_FRAME
        ) {
            const entry = loadQueueRef.current.shift()!;
            requestChunk(entry.cx, entry.cz);
            sent++;
        }

        // Scan a bounded slice; a full scan every frame gets expensive at long render distances.
        const activeChunks = activeChunksRef.current;
        const retryChecks = Math.min(RETRY_CHECKS_PER_FRAME, activeChunks.length);
        for (let checked = 0; checked < retryChecks && sent < BATCH_PER_FRAME; checked++) {
            const index = retryCursorRef.current % activeChunks.length;
            const c = activeChunks[index];
            retryCursorRef.current = (index + 1) % activeChunks.length;
            const failCount = failedKeysRef.current.get(c.key) || 0;
            if (!loadedKeysRef.current.has(c.key) && !pendingKeysRef.current.has(c.key) && failCount < 3) {
                requestChunk(c.cx, c.cz);
                sent++;
            }
        }

        // Check if player moved to new chunk
        const pos = useGameStore.getState().playerPos;
        const pcx = Math.floor(pos[0] / CHUNK_SIZE);
        const pcz = Math.floor(pos[2] / CHUNK_SIZE);
        const currentKey = chunkKey(pcx, pcz);
        if (currentKey !== lastPlayerChunkRef.current) {
            const now = performance.now();
            if (now - lastRecalcTime.current > RECALCULATE_COOLDOWN) {
                lastPlayerChunkRef.current = currentKey;
                lastRecalcTime.current = now;
                recalculate();
            }
        }

        // Periodic queue re-sort (every ~60 frames) to keep priorities fresh even within same chunk
        if (loadQueueRef.current.length > 1 && Math.floor(clock.elapsedTime * 60) % 60 === 0) {
            const pcx = Math.floor(pos[0] / CHUNK_SIZE);
            const pcz = Math.floor(pos[2] / CHUNK_SIZE);

            // Re-calculate dist for current orientation
            const cameraDir = new THREE.Vector3();
            camera.getWorldDirection(cameraDir);
            const dirX = cameraDir.x;
            const dirZ = cameraDir.z;

            loadQueueRef.current.sort((a, b) => {
                const adx = a.cx - pcx, adz = a.cz - pcz;
                const bdx = b.cx - pcx, bdz = b.cz - pcz;
                const adistSq = adx * adx + adz * adz;
                const bdistSq = bdx * bdx + bdz * bdz;

                const adot = (-adx * dirX + -adz * dirZ) / (Math.sqrt(adistSq) || 0.1);
                const bdot = (-bdx * dirX + -bdz * dirZ) / (Math.sqrt(bdistSq) || 0.1);

                const aw = adistSq < 9 ? 1 : (adot > 0 ? (0.5 + (1 - adot) * 0.5) : (1.5 - adot * 0.5));
                const bw = bdistSq < 9 ? 1 : (bdot > 0 ? (0.5 + (1 - bdot) * 0.5) : (1.5 - bdot * 0.5));

                return (Math.sqrt(adistSq) * aw) - (Math.sqrt(bdistSq) * bw);
            });
        }

        // Throttled re-render: only when chunks arrived or list changed
        // Max 1 re-render per 200ms to prevent physics stutter and React overhead
        const arrivedCount = chunkArrivedCountRef.current;
        const now = performance.now();

        const shouldUpdate =
            needsRerenderRef.current ||
            (arrivedCount !== lastRerenderCount.current && now - lastRerenderTimeRef.current > 150);

        if (shouldUpdate) {
            needsRerenderRef.current = false;
            lastRerenderCount.current = arrivedCount;
            lastRerenderTimeRef.current = now;
            setVisibleChunks([...activeChunksRef.current]);
        }
    });

    return (
        <>
            {visibleChunks.map((c: ChunkEntry) => (
                <Chunk
                    key={c.key}
                    cx={c.cx}
                    cz={c.cz}
                    lod={c.lod}
                    hasPhysics={c.distanceSq <= 2}
                    castsShadow={c.distanceSq <= 16}
                />
            ))}
            {dimension === 'end' && !useGameStore.getState().dragonDefeated && <EnderDragon />}
            <fog attach="fog" args={[
                dimension === 'nether' ? '#200' : dimension === 'end' ? '#080510' : isUnderwater ? '#0a2860' : '#87CEEB',
                isUnderwater ? 1 : dimension === 'end' ? 20 : dimension === 'nether' ? 5 : Math.max(10, renderDistance * CHUNK_SIZE - 64),
                isUnderwater ? 25 : dimension === 'end' ? 140 : dimension === 'nether' ? 45 : renderDistance * CHUNK_SIZE - 16
            ]} />
        </>
    );
};

export default World;
