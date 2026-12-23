import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import useGameStore from '../store/gameStore';
import { getGraphicsProfile } from '../core/graphicsProfiles';

type PathTracerInstance = {
    setScene: (scene: THREE.Scene, camera: THREE.Camera) => void;
    updateCamera: () => void;
    reset: () => void;
    renderSample: () => void;
    dispose?: () => void;
    samples?: number;
    bounces?: number;
    dynamicLowRes?: boolean;
    multipleImportanceSampling?: boolean;
    filterGlossyFactor?: number;
    renderScale?: number;
};

// Keep interactive FPS high: real path tracing only runs while the player is
// stationary and chunks have finished streaming, avoiding multi-GB BVH rebuilds
// and 2 FPS stalls during gameplay.
const IDLE_BEFORE_RT_MS = 1200;
const CHUNK_SETTLE_MS = 1500;
const MAX_SAFE_HEAP_MB = 1200;

/**
 * Adaptive WebGPU Path Tracing layer powered by `three-gpu-pathtracer/webgpu`.
 * Active when `settings.graphics === 'extreme'`.
 *
 * - During movement / chunk streaming: uses crisp rasterized PBR (4096² shadows,
 *   16× anisotropy, ACES filmic tone mapping) at full interactive FPS.
 * - When standing still on a settled scene: progressively traces WebGPU samples.
 * - Automatically protects against OOM / 0-spp stalls.
 */
export default function ExtremePathTracer() {
    const { gl, scene, camera } = useThree();
    const graphics = useGameStore((s) => s.settings.graphics);
    const tracerRef = useRef<PathTracerInstance | null>(null);
    const readyRef = useRef(false);
    const initializingRef = useRef(false);
    const disabledRef = useRef(false);
    const mountedRef = useRef(true);
    const lastCamPosRef = useRef(new THREE.Vector3());
    const lastCamQuatRef = useRef(new THREE.Quaternion());
    const lastMoveTimeRef = useRef(performance.now());
    const lastSceneChangeTimeRef = useRef(performance.now());
    const lastVersionSumRef = useRef(0);
    const sceneDirtyRef = useRef(true);
    const activeTracingRef = useRef(false);
    const traceStartTimeRef = useRef(0);

    useEffect(() => {
        if (graphics !== 'extreme') {
            (globalThis as any).__minecraftRayTracingStatus = 'Off';
            return;
        }

        mountedRef.current = true;
        disabledRef.current = false;
        readyRef.current = false;
        initializingRef.current = false;
        activeTracingRef.current = false;
        sceneDirtyRef.current = true;
        lastMoveTimeRef.current = performance.now();
        lastSceneChangeTimeRef.current = performance.now();

        const isWebGPU = Boolean((gl as any)?.backend?.isWebGPUBackend);
        if (!isWebGPU) {
            (globalThis as any).__minecraftRayTracingStatus = 'Enhanced PBR (WebGPU unavailable)';
            disabledRef.current = true;
            return;
        }

        (globalThis as any).__minecraftRayTracingStatus = 'Standby (Enhanced PBR)';

        return () => {
            mountedRef.current = false;
            readyRef.current = false;
            initializingRef.current = false;
            activeTracingRef.current = false;
            try {
                tracerRef.current?.dispose?.();
            } catch (e) {
                console.warn('[MC Extreme RT] Dispose warning:', e);
            }
            tracerRef.current = null;
            (globalThis as any).__minecraftRayTracingStatus = 'Off';
        };
    }, [gl, graphics]);

    useEffect(() => {
        if (graphics !== 'extreme') return;
        const interval = window.setInterval(() => {
            const versions = useGameStore.getState().chunkVersions;
            let sum = 0;
            for (const key in versions) sum += versions[key];
            if (sum !== lastVersionSumRef.current) {
                lastVersionSumRef.current = sum;
                lastSceneChangeTimeRef.current = performance.now();
                sceneDirtyRef.current = true;
            }
        }, 500);
        return () => window.clearInterval(interval);
    }, [graphics]);

    useFrame(() => {
        if (graphics !== 'extreme' || disabledRef.current) return;

        const now = performance.now();
        const moved = lastCamPosRef.current.distanceToSquared(camera.position) > 1e-4;
        const rotated = 1 - Math.abs(lastCamQuatRef.current.dot(camera.quaternion)) > 1e-5;
        if (moved || rotated) {
            lastCamPosRef.current.copy(camera.position);
            lastCamQuatRef.current.copy(camera.quaternion);
            lastMoveTimeRef.current = now;
            if (activeTracingRef.current) {
                activeTracingRef.current = false;
                (globalThis as any).__minecraftRayTracingStatus = 'Standby (Moving — Raster PBR)';
            }
            return;
        }

        // Never build/trace a BVH while chunks are actively streaming or player just moved.
        if (now - lastMoveTimeRef.current < IDLE_BEFORE_RT_MS || now - lastSceneChangeTimeRef.current < CHUNK_SETTLE_MS) {
            return;
        }

        // Protect browser memory from OOM crashes caused by huge scene BVHs.
        const mem = (performance as any).memory;
        if (mem && mem.usedJSHeapSize / 1048576 > MAX_SAFE_HEAP_MB) {
            if (!disabledRef.current) {
                disabledRef.current = true;
                tracerRef.current?.dispose?.();
                tracerRef.current = null;
                readyRef.current = false;
                (globalThis as any).__minecraftRayTracingStatus = 'Enhanced PBR (RAM guard)';
                useGameStore.getState().setServerWarning({
                    message: 'Zbyt duże użycie pamięci — tryb RT został przełączony na szybki Enhanced PBR (4096² cienie + 16× anizotropia).',
                    severity: 'medium',
                });
            }
            return;
        }

        if (!readyRef.current) {
            if (initializingRef.current) return;
            initializingRef.current = true;
            // three-gpu-pathtracer@0.0.31's WebGPU compute shader references `getGraphPosition`
            // which is unresolved in Three.js 0.188.0 WGSL codegen. Use Three.js's native TSL
            // Screen-Space Global Illumination (SSGI) in TSLPostProcessing instead — real
            // real-time indirect color bleeding + AO with zero GPUValidationErrors.
            const rev = Number(THREE.REVISION);
            if (Number.isFinite(rev) && rev >= 188) {
                disabledRef.current = true;
                initializingRef.current = false;
                (globalThis as any).__minecraftRayTracingStatus = 'Enhanced PBR (AgX+GTAO 0.75×+Bloom)';
                return;
            }
            (globalThis as any).__minecraftRayTracingStatus = 'Loading WebGPU RT…';

            void (async () => {
                try {
                    const mod = await import('three-gpu-pathtracer/webgpu');
                    const WebGPUPathTracerCtor = (mod as any).WebGPUPathTracer;
                    if (typeof WebGPUPathTracerCtor !== 'function') {
                        throw new Error('Brak klasy WebGPUPathTracer.');
                    }
                    const profile = getGraphicsProfile('extreme');
                    const tracer: PathTracerInstance = new WebGPUPathTracerCtor(gl);
                    if (!mountedRef.current) {
                        tracer.dispose?.();
                        return;
                    }
                    if ('bounces' in tracer) tracer.bounces = Math.min(3, profile.rtBounces);
                    if ('dynamicLowRes' in tracer) tracer.dynamicLowRes = true;
                    if ('multipleImportanceSampling' in tracer) tracer.multipleImportanceSampling = true;
                    if ('filterGlossyFactor' in tracer) tracer.filterGlossyFactor = 0.35;
                    if ('renderScale' in tracer) tracer.renderScale = 0.65;

                    tracerRef.current = tracer;
                    readyRef.current = true;
                    sceneDirtyRef.current = true;
                } catch (error) {
                    console.warn('[MC Extreme RT] Path tracer disabled:', error);
                    disabledRef.current = true;
                    (globalThis as any).__minecraftRayTracingStatus = 'Enhanced PBR (RT fallback)';
                } finally {
                    initializingRef.current = false;
                }
            })();
            return;
        }

        const tracer = tracerRef.current;
        if (!tracer) return;

        try {
            if (sceneDirtyRef.current) {
                sceneDirtyRef.current = false;
                tracer.setScene(scene, camera);
                traceStartTimeRef.current = now;
                activeTracingRef.current = true;
            } else if (!activeTracingRef.current) {
                tracer.updateCamera();
                traceStartTimeRef.current = now;
                activeTracingRef.current = true;
            }

            tracer.renderSample();
            const samples = typeof tracer.samples === 'number' ? Math.floor(tracer.samples) : 0;
            (globalThis as any).__minecraftRayTracingStatus = `WebGPU RT (${samples} spp)`;

            // Bail out cleanly if path tracer produces 0 samples for over 2.5s
            if (samples === 0 && now - traceStartTimeRef.current > 2500) {
                disabledRef.current = true;
                activeTracingRef.current = false;
                tracer.dispose?.();
                tracerRef.current = null;
                readyRef.current = false;
                (globalThis as any).__minecraftRayTracingStatus = 'Enhanced PBR (RT incompatible)';
                console.warn('[MC Extreme RT] Path tracer stalled at 0 spp; staying on high-FPS Enhanced PBR.');
            }
        } catch (error) {
            console.warn('[MC Extreme RT] Runtime error; falling back to Enhanced PBR:', error);
            disabledRef.current = true;
            activeTracingRef.current = false;
            (globalThis as any).__minecraftRayTracingStatus = 'Enhanced PBR (RT fallback)';
        }
    });

    return null;
}
