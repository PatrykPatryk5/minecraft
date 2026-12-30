import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import { Physics } from '@react-three/rapier';
import World from './world/World';
import Player from './player/Player';
import DayNightCycle from './environment/DayNightCycle';
import Clouds from './environment/Clouds';
import TorchLights from './environment/TorchLights';
import HandheldLight from './environment/HandheldLight';
import EnchantingTables from './environment/EnchantingTables';
import BlockParticles from './effects/BlockParticles';
import MobRenderer from './mobs/MobRenderer';
import { MultiplayerRenderer } from './multiplayer/MultiplayerRenderer';
import Weather from './environment/Weather';
import useGameStore from './store/gameStore';
import DroppedItemsManager from './entities/DroppedItems';
import FallingBlocksManager from './entities/FallingBlocks';
import ArrowsManager from './entities/Arrows';
import TNTManager from './entities/TNTPrimed';
import { ThrowablesManager } from './entities/Throwables';
import SafeModule from './ui/SafeModule';
import { getAtlasTexture } from './core/textures';
import { createTerrainMaterial } from './world/terrainMaterial';
import ExtremePathTracer from './effects/ExtremePathTracer';
import TSLPostProcessing from './effects/TSLPostProcessing';
import WebGL2PostProcessing from './effects/WebGL2PostProcessing';
import StatsGlMonitor from './effects/StatsGlMonitor';
import { getGraphicsProfile } from './core/graphicsProfiles';
import { isWebGL2NativeBackend, resolvePreferredBackend, setActiveRendererBackend } from './core/rendererMode';
import { probeWebGPUCapabilities } from './core/gpuBufferOptimizer';
import { initEnginePlugins, tickEnginePlugins } from './core/pluginRegistry';
import { registerBuiltinEnginePlugins } from './core/builtinPlugins';

function TerrainShaderWarmup({ onProgress, onPrepared }: { onProgress: (progress: number) => void; onPrepared: () => void }) {
    const { gl, scene, camera } = useThree();
    const reported = useRef(false);
    const [finished, setFinished] = React.useState(false);
    const graphics = useGameStore((s) => s.settings.graphics);
    const profile = getGraphicsProfile(graphics);
    const material = useMemo(() => createTerrainMaterial(getAtlasTexture()), []);
    const waterMaterial = useMemo(() => createTerrainMaterial(getAtlasTexture(), true), []);

    // Warm up every attribute variant used by real chunks (static solid, swaying flora,
    // animated liquid water) plus a basic lit material for mobs/entities/items.
    const { solidGeo, floraGeo, liquidGeo, entityMat } = useMemo(() => {
        const makeBox = (floraVal: number, liquidVal: number) => {
            const g = new THREE.BoxGeometry(1, 1, 1);
            const count = g.getAttribute('position').count;
            g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3));
            g.setAttribute('isFlora', new THREE.BufferAttribute(new Float32Array(count).fill(floraVal), 1));
            g.setAttribute('isLiquid', new THREE.BufferAttribute(new Float32Array(count).fill(liquidVal), 1));
            return g;
        };
        return {
            solidGeo: makeBox(0, 0),
            floraGeo: makeBox(1, 0),
            liquidGeo: makeBox(0, 1),
            entityMat: new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 }),
        };
    }, []);

    useEffect(() => () => {
        solidGeo.dispose();
        floraGeo.dispose();
        liquidGeo.dispose();
        entityMat.dispose();
    }, [solidGeo, floraGeo, liquidGeo, entityMat]);

    useEffect(() => {
        let active = true;
        (globalThis as any).__minecraftShaderStatus = 'Compiling…';
        const timeout = window.setTimeout(() => {
            console.warn('[MC] Shader preparation timed out; continuing and compiling remaining pipelines on demand.');
            (globalThis as any).__minecraftShaderStatus = 'Partial (timeout)';
            finish();
        }, 30_000);
        const finish = () => {
            if (!active || reported.current) return;
            window.clearTimeout(timeout);
            reported.current = true;
            setFinished(true);
            (globalThis as any).__minecraftShaderStatus = 'Precompiled (solid+flora+water+entities)';
            onProgress(94);
            onPrepared();
        };

        const renderer = gl as THREE.WebGLRenderer & {
            compileAsync?: (targetScene: THREE.Scene, targetCamera: THREE.Camera, targetSceneOverride?: THREE.Scene | null,
                progress?: ((event: ProgressEvent) => void) | null) => Promise<void>;
        };
        if (typeof renderer.compileAsync === 'function') {
            void renderer.compileAsync(scene, camera, null, (event) => {
                if (active && event.lengthComputable && event.total > 0) {
                    onProgress(Math.min(92, 68 + Math.round((event.loaded / event.total) * 24)));
                }
            }).then(finish).catch((error: unknown) => {
                console.warn('[MC] Shader precompile failed; renderer will compile remaining pipelines on demand:', error);
                (globalThis as any).__minecraftShaderStatus = 'On-demand fallback';
                finish();
            });
        } else {
            try {
                renderer.compile?.(scene, camera);
            } catch (error) {
                console.warn('[MC] Synchronous shader warmup failed:', error);
            }
            finish();
        }

        return () => {
            active = false;
            window.clearTimeout(timeout);
        };
    }, [camera, gl, onPrepared, onProgress, scene]);

    if (finished) return null;
    return (
        <group>
            <mesh position={[0, 0, -2]} geometry={solidGeo} material={material} frustumCulled={false} castShadow={profile.shadows} receiveShadow={profile.shadows} />
            <mesh position={[1.5, 0, -2]} geometry={floraGeo} material={material} frustumCulled={false} castShadow={profile.shadows} receiveShadow={profile.shadows} />
            <mesh position={[-1.5, 0, -2]} geometry={liquidGeo} material={waterMaterial} frustumCulled={false} receiveShadow={profile.shadows} />
            <mesh position={[3, 0, -2]} geometry={solidGeo} material={entityMat} frustumCulled={false} castShadow={profile.shadows} receiveShadow={profile.shadows} />
            {profile.shadows && (
                <pointLight position={[0, 2, -2]} intensity={0.01} distance={6} decay={2} />
            )}
        </group>
    );
}

type GraphicsQuality = ReturnType<typeof useGameStore.getState>['settings']['graphics'];

function AdaptiveResolution({ baseDpr }: { baseDpr: number }) {
    const setDpr = useThree((state) => state.setDpr);

    return (
        <PerformanceMonitor
            flipflops={3}
            onChange={({ factor }) => setDpr(baseDpr * (0.65 + factor * 0.35))}
            onFallback={() => setDpr(baseDpr * 0.65)}
        />
    );
}

function RendererSettings({ graphics }: { graphics: GraphicsQuality }) {
    const { gl } = useThree();
    const profile = getGraphicsProfile(graphics);

    useEffect(() => {
        gl.outputColorSpace = THREE.SRGBColorSpace;
        gl.toneMapping = profile.toneMapping === 'aces' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
        gl.toneMappingExposure = profile.exposure;
        gl.shadowMap.enabled = profile.shadows;
        gl.shadowMap.type = THREE.PCFShadowMap;
        gl.shadowMap.needsUpdate = true;

        // Apply anisotropic filtering scaled to the active graphics profile
        // so distant block textures stay razor-sharp on higher presets.
        const atlas = getAtlasTexture();
        const maxAniso = typeof (gl as any).capabilities?.getMaxAnisotropy === 'function'
            ? (gl as any).capabilities.getMaxAnisotropy()
            : 16;
        const targetAniso = Math.min(profile.anisotropy, maxAniso);
        if (atlas.anisotropy !== targetAniso) {
            atlas.anisotropy = targetAniso;
            atlas.needsUpdate = true;
        }
    }, [gl, profile]);

    return null;
}

function EnginePluginTicker() {
    useFrame((_, delta) => {
        if (!useGameStore.getState().isPaused) {
            tickEnginePlugins(Math.min(delta, 0.1));
        }
    });
    return null;
}

function SceneContent({ onInitialTerrainReady }: { onInitialTerrainReady: () => void }) {
    const dimension = useGameStore((s) => s.dimension);
    const graphics = useGameStore((s) => s.settings.graphics);
    const forcePathTracer = useGameStore((s) => s.settings.forcePathTracer);
    const isPaused = useGameStore((s) => s.isPaused);

    return (
        <>
            <DayNightCycle />
            <EnginePluginTicker />
            {/* Fixed-step simulation keeps collisions and rigid-body motion stable
                when the render frame rate changes; interpolation hides the steps. */}
            <Physics paused={isPaused} timeStep={1 / 60} interpolate numSolverIterations={6}>
                <World onInitialTerrainReady={onInitialTerrainReady} />
                <Player />
                <SafeModule name="MobRenderer"><MobRenderer /></SafeModule>
                <SafeModule name="MultiplayerRenderer"><MultiplayerRenderer /></SafeModule>
                <SafeModule name="DroppedItems"><DroppedItemsManager /></SafeModule>
                <SafeModule name="FallingBlocks"><FallingBlocksManager /></SafeModule>
                <SafeModule name="Arrows"><ArrowsManager /></SafeModule>
                <SafeModule name="TNT"><TNTManager /></SafeModule>
                <SafeModule name="Throwables"><ThrowablesManager /></SafeModule>
            </Physics>
            {dimension === 'overworld' && <SafeModule name="Clouds"><Clouds /></SafeModule>}
            {dimension === 'overworld' && <SafeModule name="Weather"><Weather /></SafeModule>}
            <SafeModule name="TorchLights"><TorchLights /></SafeModule>
            <SafeModule name="HandheldLight"><HandheldLight /></SafeModule>
            <SafeModule name="EnchantingTables"><EnchantingTables /></SafeModule>
            <SafeModule name="BlockParticles"><BlockParticles /></SafeModule>
            <SafeModule name="StatsGlMonitor"><StatsGlMonitor /></SafeModule>
            {isWebGL2NativeBackend() ? (
                <SafeModule name="WebGL2PostProcessing"><WebGL2PostProcessing /></SafeModule>
            ) : (
                <>
                    <SafeModule name="TSLPostProcessing"><TSLPostProcessing /></SafeModule>
                    {(graphics === 'extreme' || forcePathTracer) && <SafeModule name="ExtremePathTracer"><ExtremePathTracer /></SafeModule>}
                </>
            )}
        </>
    );
}

export default function GameCanvas({ fov, graphics, onPrepared, onPreparationProgress }: {
    fov: number;
    graphics: GraphicsQuality;
    onPrepared: () => void;
    onPreparationProgress: (progress: number, stage?: 'shaders' | 'terrain') => void;
}) {
    const [shaderPrepared, setShaderPrepared] = React.useState(false);
    const [terrainPrepared, setTerrainPrepared] = React.useState(false);
    const profile = getGraphicsProfile(graphics);
    const useShadows = profile.shadows;
    const dpr = Math.min(window.devicePixelRatio || 1, profile.maxDpr);

    const onInitialTerrainReady = React.useCallback(() => {
        setTerrainPrepared(true);
        onPreparationProgress(97, 'terrain');
    }, [onPreparationProgress]);
    const onShaderProgress = React.useCallback((progress: number) => {
        onPreparationProgress(progress, 'shaders');
    }, [onPreparationProgress]);
    const onShaderReady = React.useCallback(() => setShaderPrepared(true), []);

    useEffect(() => {
        if (shaderPrepared && terrainPrepared) onPrepared();
    }, [onPrepared, shaderPrepared, terrainPrepared]);

    useEffect(() => {
        void probeWebGPUCapabilities().then((caps) => {
            (globalThis as any).__minecraftWebGPUCaps = caps;
        });
        registerBuiltinEnginePlugins();
        void initEnginePlugins();
    }, []);

    useEffect(() => {
        if (terrainPrepared) return;
        const timeout = window.setTimeout(() => {
            console.warn('[MC] Initial terrain preparation timed out; continuing while remaining chunks load.');
            setTerrainPrepared(true);
        }, 45_000);
        return () => window.clearTimeout(timeout);
    }, [terrainPrepared]);

    return (
        <Canvas
            camera={{ fov, near: 0.1, far: 1400, position: [0, 80, 0] }}
            gl={async (props) => {
                const pref = useGameStore.getState().settings.rendererBackend ?? 'auto';
                const chosen = resolvePreferredBackend(pref);
                setActiveRendererBackend(chosen);

                if (chosen === 'webgl2') {
                    const renderer = new THREE.WebGLRenderer({
                        canvas: props.canvas as HTMLCanvasElement,
                        antialias: profile.antialias,
                        powerPreference: 'high-performance',
                        stencil: false,
                        depth: true,
                        alpha: false,
                    });
                    console.info('[MC R3F] Active graphics backend: WebGL2 (Native THREE.WebGLRenderer)');
                    return renderer;
                }

                const { WebGPURenderer } = await import('three/webgpu');
                const rendererOptions = { ...props } as Record<string, unknown>;
                delete rendererOptions.powerPreference;
                const renderer = new WebGPURenderer({
                    ...rendererOptions,
                    antialias: profile.antialias,
                    // powerPreference is ignored on Windows WebGPU (crbug.com/369219127)
                    stencil: false,
                    depth: true,
                    alpha: false,
                    forceWebGL: false,
                } as any);
                await renderer.init();
                const isGpu = Boolean((renderer as any).backend?.isWebGPUBackend);
                setActiveRendererBackend(isGpu ? 'webgpu' : 'webgl2');
                console.info(`[MC R3F] Active graphics backend: ${isGpu ? 'WebGPU' : 'WebGL2 fallback'}`);
                return renderer as unknown as THREE.WebGLRenderer;
            }}
            shadows={useShadows ? { type: THREE.PCFShadowMap } : false}
            dpr={dpr}
            style={{ width: '100%', height: '100%' }}
            onContextMenu={(e) => e.preventDefault()}
            frameloop="always"
            performance={{ min: 0.5 }}
        >
            <Suspense fallback={null}>
                <RendererSettings graphics={graphics} />
                <AdaptiveResolution baseDpr={dpr} />
                <SceneContent onInitialTerrainReady={onInitialTerrainReady} />
                <TerrainShaderWarmup onProgress={onShaderProgress} onPrepared={onShaderReady} />
            </Suspense>
        </Canvas>
    );
}
