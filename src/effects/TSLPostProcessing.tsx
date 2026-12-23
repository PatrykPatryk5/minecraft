import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import useGameStore from '../store/gameStore';
import { getGraphicsProfile } from '../core/graphicsProfiles';

/**
 * TSL Post-Processing Pipeline (Three.js 0.188 WebGPU/TSL)
 *
 * - `potato` / `fast`: bypassed (0 overhead, direct render).
 * - `fancy`: ACES Filmic tone mapping + subtle Bloom.
 * - `fabulous`: AgX tone mapping + subtle Bloom + half-res GTAO (in motion).
 * - `extreme`: AgX tone mapping + subtle Bloom + GTAO (high FPS motion mode).
 *
 * Automatically falls back to standard rendering if the backend does not
 * support MRT / PostProcessing nodes.
 */
export default function TSLPostProcessing() {
    const { gl, scene, camera } = useThree();
    const graphics = useGameStore((s) => s.settings.graphics);
    const pipelineRef = useRef<{ render: () => void; dispose?: () => void } | null>(null);
    const activeRef = useRef(false);

    useEffect(() => {
        const profile = getGraphicsProfile(graphics);
        const enableBloom = graphics === 'fancy' || graphics === 'fabulous' || graphics === 'extreme';
        const enableGTAO = graphics === 'fabulous' || graphics === 'extreme';
        const useAgX = graphics === 'fabulous' || graphics === 'extreme';

        if (!enableBloom && !enableGTAO) {
            activeRef.current = false;
            pipelineRef.current = null;
            (globalThis as any).__minecraftPostProcessStatus = 'Off';
            return;
        }

        let cancelled = false;
        let localPipeline: { render: () => void; dispose?: () => void } | null = null;

        void (async () => {
            try {
                const [{ RenderPipeline }, tsl, bloomMod, gtaoMod] = await Promise.all([
                    import('three/webgpu'),
                    import('three/tsl'),
                    import('three/addons/tsl/display/BloomNode.js'),
                    import('three/addons/tsl/display/GTAONode.js'),
                ]);

                if (cancelled) return;

                // Configure tone mapping on the renderer (AgX on fabulous/extreme, ACES on fancy)
                gl.toneMapping = useAgX ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
                gl.toneMappingExposure = profile.exposure;

                const postProcessing = new (RenderPipeline as any)(gl);
                const scenePass = (tsl as any).pass(scene, camera);

                let colorNode = scenePass.getTextureNode('output');

                if (enableGTAO) {
                    scenePass.setMRT(
                        (tsl as any).mrt({
                            output: (tsl as any).output,
                            normal: (tsl as any).normalView,
                        }),
                    );
                    const scenePassDepth = scenePass.getTextureNode('depth');
                    const scenePassNormal = scenePass.getTextureNode('normal');
                    const aoPass = (gtaoMod as any).ao(scenePassDepth, scenePassNormal, camera);
                    if (aoPass) {
                        aoPass.resolutionScale = graphics === 'extreme' ? 0.75 : 0.5;
                        aoPass.radius.value = graphics === 'extreme' ? 0.50 : 0.45;
                        aoPass.scale.value = 1.0;
                        aoPass.distanceExponent.value = 1.5;
                        aoPass.samples.value = graphics === 'extreme' ? 12 : 6;
                        const aoMap = aoPass.getTextureNode();
                        // Blend GTAO softly so pixel-art terrain retains crisp readability
                        const aoWeight = graphics === 'extreme' ? 0.55 : 0.45;
                        colorNode = colorNode.mul((tsl as any).mix(1.0, aoMap.r, aoWeight));
                    }
                }

                if (enableBloom) {
                    // High threshold so only sun halo, torches, lava, and glowstone bloom — never daylight grass or sky
                    const strength = graphics === 'extreme' ? 0.12 : graphics === 'fabulous' ? 0.10 : 0.08;
                    const threshold = graphics === 'extreme' ? 1.45 : graphics === 'fabulous' ? 1.30 : 1.25;
                    const bloomPass = (bloomMod as any).bloom(colorNode, strength, 0.3, threshold);
                    colorNode = colorNode.add(bloomPass);
                }

                postProcessing.outputNode = colorNode;
                localPipeline = postProcessing;
                pipelineRef.current = postProcessing;
                activeRef.current = true;

                const tmLabel = useAgX ? 'AgX' : 'ACES';
                const parts = [
                    tmLabel,
                    enableBloom ? 'Bloom' : null,
                    enableGTAO ? (graphics === 'extreme' ? 'GTAO (0.75×)' : 'GTAO (0.5×)') : null,
                ].filter(Boolean);
                (globalThis as any).__minecraftPostProcessStatus = parts.join(' + ');
            } catch (error) {
                console.warn('[MC TSL PostProcess] Disabled; falling back to direct render:', error);
                activeRef.current = false;
                pipelineRef.current = null;
                (globalThis as any).__minecraftPostProcessStatus = 'Fallback (Direct)';
            }
        })();

        return () => {
            cancelled = true;
            activeRef.current = false;
            try {
                localPipeline?.dispose?.();
            } catch { /* ignore */ }
            pipelineRef.current = null;
            (globalThis as any).__minecraftPostProcessStatus = 'Off';
        };
    }, [gl, scene, camera, graphics]);

    useFrame(() => {
        if (activeRef.current && pipelineRef.current) {
            try {
                pipelineRef.current.render();
                return;
            } catch (error) {
                console.warn('[MC TSL PostProcess] Runtime error; disabling pipeline:', error);
                activeRef.current = false;
                try {
                    pipelineRef.current.dispose?.();
                } catch { /* ignore */ }
                pipelineRef.current = null;
                (globalThis as any).__minecraftPostProcessStatus = 'Fallback (Error)';
            }
        }
        // Fallback / loading pass: keep rendering directly while async pipeline initializes
        gl.render(scene, camera);
    }, 1);

    return null;
}
