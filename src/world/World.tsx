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
import useGameStore, { chunkKey, MAX_RENDER_DISTANCE } from '../store/gameStore';
import { generateChunk, CHUNK_SIZE, initSeed } from '../core/terrainGen';
import { generateEndChunk, generateNetherChunk } from '../core/dimensionGen';
import { EnderDragon } from '../entities/EnderDragon';
import { WorkerPool, getWorkerPool } from '../core/workerPool';
import TerrainWorker from '../core/generation.worker?worker';
import { applyModTextureOverrides, getAtlasTexture, getAllAtlasUVs } from '../core/textures';
import { getModTextureAssets, getWorldgenMods } from '../mods/registry';
import Chunk from './Chunk';
import { FarChunkBatcher } from './FarChunkBatch';
import { createTerrainMaterial } from './terrainMaterial';
import { globalTerrainUniforms } from '../core/constants';
import { checkChunkBorders } from '../core/waterSystem';
import { tickWorld } from '../core/worldTick';
import { scheduleEngineTask, flushEngineTasks, clearEngineScheduler } from '../core/engineScheduler';
import { emitEngineEvent } from '../core/engineEvents';

const UNLOAD_BUFFER = 3;
const RETRY_CHECKS_PER_FRAME = 64;
const RECALCULATE_COOLDOWN = 220;
const WORLD_TICK_INTERVAL_MS = 50;
const FURNACE_TICK_INTERVAL_MS = 50;

// Dynamic multi-core scaling: utilize available CPU cores instead of artificially
// capping at 4 workers while leaving most of the processor idle.
function getWorkerBudget(): { poolSize: number; maxPending: number; batchPerFrame: number; savedPerFrame: number } {
    const logicalCores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    const poolSize = Math.max(2, Math.min(12, logicalCores - 1));
    return {
        poolSize,
        maxPending: Math.max(12, poolSize * 4),
        batchPerFrame: Math.max(8, poolSize * 2),
        savedPerFrame: Math.max(4, poolSize),
    };
}

// Wide view cone covering 16:9 and ultrawide FOV edges plus a margin so
// visible chunks on the sides of the screen are never culled from streaming.
const VIEW_SECTOR_COS = Math.cos(78 * Math.PI / 180);
const VIEW_RECALC_COS = Math.cos(20 * Math.PI / 180);

// Keep TRUE 1x1 block textures across the entire near and mid-range (LOD 0 & 1).
// Only far horizon terrain switches to dominant-surface heightmap LOD (2 / 3).
function getLodRadii(renderDistance: number): [number, number, number, number] {
    const full = Math.max(4, Math.floor(renderDistance * 0.35));
    const medium = Math.max(full + 3, Math.floor(renderDistance * 0.65));
    const coarse = Math.max(medium + 3, Math.floor(renderDistance * 0.85));
    const far = Math.max(coarse + 2, renderDistance);
    return [full, medium, coarse, far];
}

function getViewDot(dx: number, dz: number, forwardX: number, forwardZ: number): number {
    const distance = Math.hypot(dx, dz);
    return distance === 0 ? 1 : (dx * forwardX + dz * forwardZ) / distance;
}

function isInViewSector(dx: number, dz: number, forwardX: number, forwardZ: number): boolean {
    return dx * dx + dz * dz < 16 || getViewDot(dx, dz, forwardX, forwardZ) >= VIEW_SECTOR_COS;
}

function computeChunkPriority(dx: number, dz: number, forwardX: number, forwardZ: number): number {
    const distSq = dx * dx + dz * dz;
    if (distSq < 9) return Math.sqrt(distSq) * 0.1; // Immediate vicinity always loads first
    const dist = Math.sqrt(distSq);
    const dot = (dx * forwardX + dz * forwardZ) / dist;
    if (dot >= VIEW_SECTOR_COS) {
        return dist * (0.25 + (1 - dot) * 0.55);
    }
    return dist * (2.5 + (1 - dot) * 1.0);
}

interface ChunkEntry {
    cx: number;
    cz: number;
    key: string;
    dist: number; // Camera-weighted priority used only for streaming/meshing order.
    distanceSq: number; // True horizontal distance, used for physics and LOD.
    lod: 0 | 1 | 2 | 3 | 4;
    inView: boolean;
}


const World: React.FC<{ onInitialTerrainReady?: () => void }> = ({ onInitialTerrainReady }) => {
    const { camera } = useThree();
    const renderDistance = useGameStore((s) => s.renderDistance);

    const loadQueueRef = useRef<ChunkEntry[]>([]);
    const activeChunksRef = useRef<ChunkEntry[]>([]);
    const activeKeysRef = useRef(new Set<string>());
    const loadedKeysRef = useRef(new Set<string>());
    const pendingKeysRef = useRef(new Set<string>());
    const savedChunkQueueRef = useRef<Array<{ cx: number; cz: number; dimension: string; key: string; data: Uint16Array }>>([]);
    const failedKeysRef = useRef(new Map<string, number>()); // Tracks retry counts for broken chunks
    const retryCursorRef = useRef(0);
    const lastPlayerChunkRef = useRef<string>('');
    const lastRecalcTime = useRef(0);
    const lastViewCheckTimeRef = useRef(0);
    const lastViewDirectionRef = useRef(new THREE.Vector2(0, -1));
    const cameraDirScratchRef = useRef(new THREE.Vector3());
    const needsRerenderRef = useRef(false);
    const chunkArrivedCountRef = useRef(0);
    const lastRerenderCount = useRef(0);
    const lastRerenderTimeRef = useRef(0);
    const lastWorldTickRef = useRef(0);
    const worldTickQueuedRef = useRef(false);
    const lastFurnaceTickRef = useRef(0);
    const savedKeysCacheRef = useRef<Set<string> | null>(null);
    const initialCenterRef = useRef<{ cx: number; cz: number } | null>(null);
    const initialMeshedKeysRef = useRef(new Set<string>());
    const initialTerrainReadyRef = useRef(false);

    const onChunkMeshed = useCallback((cx: number, cz: number) => {
        const center = initialCenterRef.current;
        if (!center || initialTerrainReadyRef.current || Math.abs(cx - center.cx) > 1 || Math.abs(cz - center.cz) > 1) return;
        initialMeshedKeysRef.current.add(chunkKey(cx, cz));
        if (initialMeshedKeysRef.current.size >= 9) {
            initialTerrainReadyRef.current = true;
            onInitialTerrainReady?.();
            emitEngineEvent('world:ready', {
                seed: useGameStore.getState().worldSeed,
                dimension: useGameStore.getState().dimension,
            });
        }
    }, [onInitialTerrainReady]);

    // Minimal state — only updated when the chunk LIST changes (not every arrival)
    const [visibleChunks, setVisibleChunks] = useState<ChunkEntry[]>([]);

    // Track dimension & seed to trigger clean resets
    const dimension = useGameStore(s => s.dimension);
    const lastDimensionRef = useRef(dimension);
    const isUnderwater = useGameStore(s => s.isUnderwater);

    // ── Initialize Worker Pool ──────────────────────────
    const worldSeed = useGameStore(s => s.worldSeed);
    const lastSeedRef = useRef(worldSeed);

    const scheduleWorldTick = useCallback(() => {
        if (worldTickQueuedRef.current) return;
        worldTickQueuedRef.current = true;
        scheduleEngineTask('world-tick', () => {
            worldTickQueuedRef.current = false;
            const state = useGameStore.getState();
            if (state.isPaused && !state.isMultiplayer) return;
            tickWorld();
        }, 'normal');
    }, []);

    useEffect(() => {
        initSeed(worldSeed);

        // Scale worker pool to available logical cores (up to 12) so terrain
        // generation and meshing fully saturate multi-core CPUs.
        const { poolSize } = getWorkerBudget();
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
                        ? [{
                            id: mod.id,
                            apiVersion: mod.wasmApiVersion,
                            ...(mod.wasmModule
                                ? { module: mod.wasmModule }
                                : { bytes: mod.wasmBytes }),
                        }]
                        : []),
                worldgenMods.flatMap((mod) => mod.blocks),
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

    const readHorizontalForward = useCallback((): { x: number; z: number } | null => {
        const direction = cameraDirScratchRef.current;
        camera.getWorldDirection(direction);
        const length = Math.hypot(direction.x, direction.z);
        if (length < 0.1) return null;
        return { x: direction.x / length, z: direction.z / length };
    }, [camera]);

    // Reset refs if dimension OR world seed changes so stale chunks from a
    // previous world can never leak into a newly created seed.
    if (lastDimensionRef.current !== dimension || lastSeedRef.current !== worldSeed) {
        lastDimensionRef.current = dimension;
        lastSeedRef.current = worldSeed;
        loadedKeysRef.current.clear();
        pendingKeysRef.current.clear();
        savedChunkQueueRef.current = [];
        failedKeysRef.current.clear();
        loadQueueRef.current = [];
        activeChunksRef.current = [];
        activeKeysRef.current.clear();
        initialCenterRef.current = null;
        initialMeshedKeysRef.current.clear();
        initialTerrainReadyRef.current = false;
        lastPlayerChunkRef.current = '';
        savedKeysCacheRef.current = null;
        clearEngineScheduler();
        getWorkerPool()?.clearQueue();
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
        if (!activeKeysRef.current.has(key)) return;

        const s = useGameStore.getState();

        s.setChunkData(cx, cz, chunkDim, result.data);

        scheduleEngineTask(`border:${cx},${cz}`, () => checkChunkBorders(cx, cz), 'low');
        loadedKeysRef.current.add(key);
        chunkArrivedCountRef.current++;
    }, []);

    // ── Request chunk generation ─────────────────────────
    const requestChunk = useCallback((cx: number, cz: number, priority: number = 0) => {
        const key = chunkKey(cx, cz);

        // If it's already loaded or currently pending, skip
        if (!activeKeysRef.current.has(key) || loadedKeysRef.current.has(key) || pendingKeysRef.current.has(key)) return;

        // If it failed too many times, perma-ban it to prevent locking the queue
        const failCount = failedKeysRef.current.get(key) || 0;
        if (failCount >= 3) return;

        pendingKeysRef.current.add(key);

        const dim = useGameStore.getState().dimension;
        const storageKey = `${dim}:${key}`;

        // Check cache first if it exists
        if (savedKeysCacheRef.current && !savedKeysCacheRef.current.has(storageKey)) {
            // Chunk definitely doesn't exist in IndexedDB, generate immediately without async hit
            generateFreshChunk(cx, cz, dim, key, priority);
            return;
        }

        // Try to load from IndexedDB first
        import('../core/storage').then(({ loadChunk }) => {
            // Handle only IndexedDB rejection here. Errors from applying a
            // loaded chunk must not be mistaken for storage failures and cause
            // the same chunk to be generated repeatedly.
            void loadChunk(storageKey).then((savedData) => {
                if (dim !== useGameStore.getState().dimension) return;
                // If chunk was already loaded/generated while we were reading from DB, skip
                if (!pendingKeysRef.current.has(key)) return;
                if (!activeKeysRef.current.has(key)) {
                    pendingKeysRef.current.delete(key);
                    return;
                }

                if (savedData) {
                    // Bound store updates per frame when loading a large view.
                    savedChunkQueueRef.current.push({ cx, cz, dimension: dim, key, data: savedData });
                } else {
                    // Cache misses or it wasn't there
                    if (savedKeysCacheRef.current) savedKeysCacheRef.current.delete(storageKey);
                    // No saved data, we must generate a fresh chunk
                    generateFreshChunk(cx, cz, dim, key, priority);
                }
            }, (e) => {
                if (dim !== useGameStore.getState().dimension) return;
                if (!activeKeysRef.current.has(key)) {
                    pendingKeysRef.current.delete(key);
                    return;
                }
                console.error(`IDB load error for ${storageKey}:`, e);
                // Fallback to generation on IDB crash
                generateFreshChunk(cx, cz, dim, key, priority);
            });
        }, (e) => {
            if (dim !== useGameStore.getState().dimension) return;
            if (!activeKeysRef.current.has(key)) {
                pendingKeysRef.current.delete(key);
                return;
            }
            console.error("Storage import error:", e);
            generateFreshChunk(cx, cz, dim, key, priority);
        });
    }, [onChunkReady]);

    const generateFreshChunk = useCallback((cx: number, cz: number, dim: string, key: string, priority: number = 0) => {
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
            }, priority);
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

            if (!activeKeysRef.current.has(key) || dim !== useGameStore.getState().dimension) {
                pendingKeysRef.current.delete(key);
                return;
            }
            useGameStore.getState().setChunkData(cx, cz, dim, data);
            loadedKeysRef.current.add(key);
            pendingKeysRef.current.delete(key);
            checkChunkBorders(cx, cz);
            chunkArrivedCountRef.current++;
        }
    }, [onChunkReady]);

    // ── Recalculate visible chunks — ref-only ────────────
    const recalculate = useCallback(() => {
        const state = useGameStore.getState();
        const pos = state.playerPos;
        const pcx = Math.floor(pos[0] / CHUNK_SIZE);
        const pcz = Math.floor(pos[2] / CHUNK_SIZE);
        const rd = Math.max(2, Math.min(MAX_RENDER_DISTANCE, Math.round(state.renderDistance)));
        if (!initialCenterRef.current) initialCenterRef.current = { cx: pcx, cz: pcz };

        const forward = readHorizontalForward();
        if (forward) lastViewDirectionRef.current.set(forward.x, forward.z);
        const dirX = lastViewDirectionRef.current.x;
        const dirZ = lastViewDirectionRef.current.y;

        const [fullRadius, mediumRadius, coarseRadius, detailedFarRadius] = getLodRadii(Math.min(MAX_RENDER_DISTANCE, rd));
        const fullRadiusSq = fullRadius * fullRadius;
        const mediumRadiusSq = mediumRadius * mediumRadius;
        const coarseRadiusSq = coarseRadius * coarseRadius;
        const detailedFarRadiusSq = detailedFarRadius * detailedFarRadius;

        const active: ChunkEntry[] = [];
        const toLoad: ChunkEntry[] = [];
        const activeKeys = new Set<string>();

        for (let dx = -rd; dx <= rd; dx++) {
            for (let dz = -rd; dz <= rd; dz++) {
                const distSq = dx * dx + dz * dz;
                if (distSq > rd * rd) continue;

                const cx = pcx + dx;
                const cz = pcz + dz;
                const key = chunkKey(cx, cz);
                const priorityDist = computeChunkPriority(dx, dz, dirX, dirZ);
                const inView = isInViewSector(dx, dz, dirX, dirZ);
                const lod: ChunkEntry['lod'] = distSq <= fullRadiusSq ? 0
                    : distSq <= mediumRadiusSq ? 1
                    : distSq <= coarseRadiusSq ? 2
                    : distSq <= detailedFarRadiusSq ? 3
                    : 4;

                const entry: ChunkEntry = { cx, cz, key, dist: priorityDist, distanceSq: distSq, lod, inView };
                active.push(entry);
                activeKeys.add(key);

                // Verify store actually still holds the chunk data so we never get
                // stuck thinking a chunk is loaded when its data is missing.
                if (loadedKeysRef.current.has(key) && !state.chunks[key]) {
                    loadedKeysRef.current.delete(key);
                }

                if (!loadedKeysRef.current.has(key) && !pendingKeysRef.current.has(key)) {
                    toLoad.push(entry);
                }
            }
        }

        toLoad.sort((a, b) => a.dist - b.dist);
        active.sort((a, b) => a.dist - b.dist);
        activeChunksRef.current = active;
        activeKeysRef.current = activeKeys;
        loadQueueRef.current = toLoad;
        retryCursorRef.current = 0;

        // Re-prioritize already queued tasks toward the camera and drop only
        // tasks that actually left the active render distance.
        const pool = getWorkerPool();
        if (pool) {
            pool.cancelStale(activeKeys);
            pool.updatePriorities((cx, cz) => computeChunkPriority(cx - pcx, cz - pcz, dirX, dirZ));
        }

        // Unload ONLY truly distant chunks (never unload chunks behind the camera
        // when the player simply turns around — avoids lag spikes and race conditions).
        const unloadDistSq = (rd + UNLOAD_BUFFER) * (rd + UNLOAD_BUFFER);
        const toRemove: string[] = [];
        for (const loadedKey of loadedKeysRef.current) {
            const parts = loadedKey.split(',');
            const lcx = parseInt(parts[0], 10);
            const lcz = parseInt(parts[1], 10);
            const dx = lcx - pcx;
            const dz = lcz - pcz;
            if (dx * dx + dz * dz > unloadDistSq) {
                toRemove.push(loadedKey);
            }
        }
        if (toRemove.length > 0) {
            for (const k of toRemove) {
                loadedKeysRef.current.delete(k);
            }
            // Synchronous unload eliminates the async import race condition where a
            // newly reloaded chunk could be deleted by an older unload callback.
            // Player modifications are already persisted immediately in gameStore.
            useGameStore.getState().unloadChunkData(toRemove);
        }

        needsRerenderRef.current = true;
    }, [readHorizontalForward]);

    // Update streaming/meshing priorities when the player turns without unloading chunks
    const reprioritizeForView = useCallback(() => {
        const state = useGameStore.getState();
        const pos = state.playerPos;
        const pcx = Math.floor(pos[0] / CHUNK_SIZE);
        const pcz = Math.floor(pos[2] / CHUNK_SIZE);
        const dirX = lastViewDirectionRef.current.x;
        const dirZ = lastViewDirectionRef.current.y;

        for (const entry of activeChunksRef.current) {
            const dx = entry.cx - pcx;
            const dz = entry.cz - pcz;
            entry.dist = computeChunkPriority(dx, dz, dirX, dirZ);
            entry.inView = isInViewSector(dx, dz, dirX, dirZ);
        }
        activeChunksRef.current.sort((a, b) => a.dist - b.dist);
        loadQueueRef.current.sort((a, b) => a.dist - b.dist);

        const pool = getWorkerPool();
        if (pool) {
            pool.updatePriorities((cx, cz) => computeChunkPriority(cx - pcx, cz - pcz, dirX, dirZ));
        }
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

        const { maxPending, batchPerFrame, savedPerFrame } = getWorkerBudget();

        // Avoid flooding Zustand and React with simultaneous IndexedDB hits
        // when increasing render distance. Generation stays worker driven.
        for (let count = 0; count < savedPerFrame && savedChunkQueueRef.current.length > 0; count++) {
            const saved = savedChunkQueueRef.current.shift()!;
            if (saved.dimension !== useGameStore.getState().dimension || !pendingKeysRef.current.has(saved.key)) continue;
            if (!activeKeysRef.current.has(saved.key)) {
                pendingKeysRef.current.delete(saved.key);
                continue;
            }
            try {
                useGameStore.getState().setChunkData(saved.cx, saved.cz, saved.dimension, saved.data);
                loadedKeysRef.current.add(saved.key);
                pendingKeysRef.current.delete(saved.key);
                checkChunkBorders(saved.cx, saved.cz);
                chunkArrivedCountRef.current++;
            } catch (error) {
                pendingKeysRef.current.delete(saved.key);
                failedKeysRef.current.set(saved.key, 3);
                useGameStore.getState().setServerWarning({
                    message: `Nie udało się wczytać chunku ${saved.key}: ${error instanceof Error ? error.message : String(error)}.`,
                    severity: 'high',
                });
            }
        }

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
            scheduleEngineTask('furnace-tick', () => {
                const s = useGameStore.getState();
                for (let i = 0; i < steps; i++) s.tickFurnace();
            }, 'high');
        }

        // Cooperatively flush a tiny slice of high-priority async engine work each frame
        flushEngineTasks(1.5);

        // Send pending requests to worker — strictly prioritize chunks in view
        // or inside the player buffer before generating anything behind the camera.
        let sent = 0;
        while (
            loadQueueRef.current.length > 0 &&
            pendingKeysRef.current.size < maxPending &&
            sent < batchPerFrame
        ) {
            const next = loadQueueRef.current[0];
            if (!next.inView && next.distanceSq >= 16) {
                // Only trickle off-screen generation when the worker pool is mostly idle.
                if (pendingKeysRef.current.size >= Math.max(1, Math.floor(maxPending / 4))) break;
            }
            loadQueueRef.current.shift();
            requestChunk(next.cx, next.cz, next.dist);
            sent++;
        }

        // Scan a bounded slice of in-view chunks first; avoid filling the queue
        // with off-screen retries while visible chunks are still missing.
        const activeChunks = activeChunksRef.current;
        const retryChecks = Math.min(RETRY_CHECKS_PER_FRAME, activeChunks.length);
        for (let checked = 0; checked < retryChecks && sent < batchPerFrame; checked++) {
            const index = retryCursorRef.current % activeChunks.length;
            const c = activeChunks[index];
            retryCursorRef.current = (index + 1) % activeChunks.length;
            if (!c.inView && c.distanceSq >= 16) continue;
            const failCount = failedKeysRef.current.get(c.key) || 0;
            if (!loadedKeysRef.current.has(c.key) && !pendingKeysRef.current.has(c.key) && failCount < 3) {
                requestChunk(c.cx, c.cz, c.dist);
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

        if (frameNow - lastViewCheckTimeRef.current >= 150) {
            lastViewCheckTimeRef.current = frameNow;
            const forward = readHorizontalForward();
            if (forward) {
                const prev = lastViewDirectionRef.current;
                if (forward.x * prev.x + forward.z * prev.y < VIEW_RECALC_COS) {
                    prev.set(forward.x, forward.z);
                    scheduleEngineTask('reprioritize-view', reprioritizeForView, 'high');
                }
            }
        }

        // Throttled re-render: commit newly arrived chunks every ~50ms for crisp,
        // low-latency pop-in without triggering React updates every single frame.
        const arrivedCount = chunkArrivedCountRef.current;
        const now = performance.now();

        const shouldUpdate =
            needsRerenderRef.current ||
            (arrivedCount !== lastRerenderCount.current && now - lastRerenderTimeRef.current > 50);

        if (shouldUpdate) {
            needsRerenderRef.current = false;
            lastRerenderCount.current = arrivedCount;
            lastRerenderTimeRef.current = now;
            const storeChunks = useGameStore.getState().chunks;
            setVisibleChunks(activeChunksRef.current.filter((entry) => {
                const isLoaded = loadedKeysRef.current.has(entry.key);
                if (isLoaded && !storeChunks[entry.key]) {
                    loadedKeysRef.current.delete(entry.key);
                    return false;
                }
                return isLoaded;
            }));
            if (farBatcherRef.current) {
                (globalThis as any).__minecraftBatchStats = `${farBatcherRef.current.count} chunks / 1 draw call`;
            }
        }
    });

    const farBatcherRef = useRef<FarChunkBatcher | null>(null);
    if (!farBatcherRef.current) {
        farBatcherRef.current = new FarChunkBatcher(createTerrainMaterial(getAtlasTexture(), false));
    }
    useEffect(() => () => {
        farBatcherRef.current?.dispose();
        farBatcherRef.current = null;
    }, []);

    return (
        <>
            {farBatcherRef.current && <primitive object={farBatcherRef.current.mesh} />}
            {visibleChunks.map((c: ChunkEntry) => (
                <Chunk
                    key={c.key}
                    cx={c.cx}
                    cz={c.cz}
                    lod={c.lod}
                    priority={c.dist}
                    inView={c.inView}
                    hasPhysics={c.distanceSq <= 2}
                    castsShadow={c.inView && c.distanceSq <= 9}
                    farBatcher={farBatcherRef.current}
                    onMeshed={onChunkMeshed}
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
