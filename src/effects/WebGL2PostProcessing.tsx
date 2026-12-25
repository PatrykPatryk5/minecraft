import { useEffect, useState } from 'react';
import { EffectComposer, Bloom, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import { N8AO } from '@react-three/postprocessing';
import useGameStore from '../store/gameStore';
import { isWebGL2NativeBackend } from '../core/rendererMode';

/**
 * WebGL2 Post-Processing Pipeline powered by `@react-three/postprocessing` + `n8ao`.
 *
 * Active when running on the native `THREE.WebGLRenderer` (WebGL2) backend:
 * - `potato` / `fast`: bypassed (0 overhead).
 * - `fancy`: ACES Filmic tone mapping + subtle Bloom.
 * - `fabulous`: AgX tone mapping + subtle Bloom + half-res N8AO.
 * - `extreme`: AgX tone mapping + subtle Bloom + high-quality N8AO.
 */
export default function WebGL2PostProcessing() {
    const graphics = useGameStore((s) => s.settings.graphics);
    const [active] = useState(() => isWebGL2NativeBackend());

    const enableBloom = graphics === 'fancy' || graphics === 'fabulous' || graphics === 'extreme';
    const enableAO = graphics === 'fabulous' || graphics === 'extreme';
    const useAgX = graphics === 'fabulous' || graphics === 'extreme';

    useEffect(() => {
        if (!active) return;
        if (!enableBloom && !enableAO) {
            (globalThis as any).__minecraftPostProcessStatus = 'Off (WebGL2)';
            return;
        }
        const parts = [
            useAgX ? 'AgX' : 'ACES',
            enableBloom ? 'Bloom' : null,
            enableAO ? (graphics === 'extreme' ? 'N8AO (high)' : 'N8AO (half)') : null,
        ].filter(Boolean);
        (globalThis as any).__minecraftPostProcessStatus = `${parts.join(' + ')} (WebGL2)`;
    }, [active, enableAO, enableBloom, graphics, useAgX]);

    if (!active || (!enableBloom && !enableAO)) return null;

    return (
        <EffectComposer multisampling={0}>
            {enableAO ? (
                <N8AO
                    halfRes
                    aoRadius={graphics === 'extreme' ? 1.6 : 1.2}
                    intensity={graphics === 'extreme' ? 1.8 : 1.3}
                    distanceFalloff={0.8}
                    quality={graphics === 'extreme' ? 'medium' : 'performance'}
                />
            ) : <></>}
            {enableBloom ? (
                <Bloom
                    mipmapBlur
                    luminanceThreshold={graphics === 'extreme' ? 1.35 : 1.2}
                    intensity={graphics === 'extreme' ? 0.25 : 0.16}
                />
            ) : <></>}
            <ToneMapping mode={useAgX ? ToneMappingMode.AGX : ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
    );
}
