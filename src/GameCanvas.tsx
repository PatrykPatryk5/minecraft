import React, { Suspense, useEffect } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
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
    const useShadows = graphics === 'fancy' || graphics === 'fabulous';

    useEffect(() => {
        gl.outputColorSpace = THREE.SRGBColorSpace;
        gl.toneMapping = graphics === 'fast' ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = graphics === 'fabulous' ? 1.12 : graphics === 'fancy' ? 1.05 : 1;
        gl.shadowMap.enabled = useShadows;
        gl.shadowMap.type = THREE.PCFShadowMap;
        gl.shadowMap.needsUpdate = true;
    }, [gl, graphics, useShadows]);

    return null;
}

function SceneContent() {
    const dimension = useGameStore((s) => s.dimension);
    const graphics = useGameStore((s) => s.settings.graphics);
    const isPaused = useGameStore((s) => s.isPaused);

    return (
        <>
            <DayNightCycle />
            {/* Fixed-step simulation keeps collisions and rigid-body motion stable
                when the render frame rate changes; interpolation hides the steps. */}
            <Physics paused={isPaused} timeStep={1 / 60} interpolate numSolverIterations={6}>
                <World />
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
        </>
    );
}

export default function GameCanvas({ fov, graphics }: { fov: number; graphics: GraphicsQuality }) {
    const useShadows = graphics === 'fancy' || graphics === 'fabulous';
    const maxDpr = graphics === 'fabulous' ? 2 : graphics === 'fancy' ? 1.5 : graphics === 'potato' ? 0.75 : 1;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);

    return (
        <Canvas
            camera={{ fov, near: 0.1, far: 1000, position: [0, 80, 0] }}
            gl={async (props) => {
                const { WebGPURenderer } = await import('three/webgpu');
                const rendererOptions = { ...props } as Record<string, unknown>;
                delete rendererOptions.powerPreference;
                const renderer = new WebGPURenderer({
                    ...rendererOptions,
                    antialias: graphics === 'fancy' || graphics === 'fabulous',
                    // powerPreference is ignored on Windows WebGPU (crbug.com/369219127)
                    stencil: false,
                    depth: true,
                    alpha: false,
                    forceWebGL: false,
                } as any);
                await renderer.init();
                const backend = (renderer as any).backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL2 fallback';
                console.info(`[MC R3F] Active graphics backend: ${backend}`);
                (globalThis as any).__minecraftRendererBackend = backend;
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
                <SceneContent />
            </Suspense>
        </Canvas>
    );
}
