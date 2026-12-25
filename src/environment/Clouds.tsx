/**
 * Shader-Grade Volumetric Clouds (GPU TSL Node Material)
 *
 * Renders two stacked, drifting atmospheric cloud decks driven by multi-octave
 * trigonometric fBM noise in Three.js TSL (compatible with WebGPU + WebGL2).
 *
 * - Visuals: soft feathered silhouettes, warm golden sunlit rims, cool blue
 *   undersides, smooth parallax depth between lower & upper decks.
 * - Performance: 4 triangles total (down from ~25,000 instanced cube triangles),
 *   zero per-frame CPU animation cost, zero shadow-pass overhead.
 */

import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { cos, float, mix, positionLocal, positionWorld, sin, smoothstep, vec3 } from 'three/tsl';
import useGameStore from '../store/gameStore';
import { getGraphicsProfile } from '../core/graphicsProfiles';
import { globalTerrainUniforms } from '../core/constants';
import { isWebGL2NativeBackend } from '../core/rendererMode';

const CLOUD_LOWER_Y = 148;
const CLOUD_UPPER_Y = 172;
const CLOUD_CIRRUS_Y = 206;
const CLOUD_SPAN = 1200;

function createVolumetricCloudMaterial(density: number, scale: number, speed: number, tintWarm: number): THREE.Material {
    if (isWebGL2NativeBackend()) {
        return new THREE.MeshBasicMaterial({
            color: tintWarm > 0.2 ? '#f4f7fc' : '#e6eefb',
            transparent: true,
            opacity: Math.max(0.18, 0.42 - tintWarm * 0.2),
            depthWrite: false,
            side: THREE.DoubleSide,
            fog: false,
        });
    }
    const mat = new MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
    });

    const t = globalTerrainUniforms.uTime.mul(speed);
    const px = positionWorld.x.mul(scale).add(t);
    const pz = positionWorld.z.mul(scale).add(t.mul(0.35));

    // Crisp multi-octave volumetric fBM field (pure GPU math, no texture fetch needed)
    const n1 = sin(px).mul(cos(pz));
    const n2 = sin(px.mul(2.17).add(1.7)).mul(cos(pz.mul(1.91).sub(2.3))).mul(0.5);
    const n3 = sin(px.mul(4.61).sub(0.9)).mul(cos(pz.mul(4.13).add(1.1))).mul(0.28);
    const n4 = sin(px.mul(8.9).add(2.4)).mul(cos(pz.mul(7.7).sub(1.8))).mul(0.14);
    const field = n1.add(n2).add(n3).add(n4).mul(0.54).add(0.5);

    // Tighter smoothstep for crisp, modern cloud silhouettes instead of blurry fog blobs
    const alpha = smoothstep(float(density), float(density + 0.08), field).mul(0.92);

    // Fake Sun Scattering + normal-gradient self-shadowing:
    // sample slightly offset toward the sun direction to carve bright sunlit edges & cool bases
    const sPx = px.add(0.28);
    const sPz = pz.add(0.22);
    const sunSample = sin(sPx).mul(cos(sPz))
        .add(sin(sPx.mul(2.17).add(1.7)).mul(cos(sPz.mul(1.91).sub(2.3))).mul(0.5))
        .mul(0.54).add(0.5);
    const sunSlope = field.sub(sunSample).mul(2.8).add(0.5).clamp(0, 1);

    // Distance fade in local plane space so clouds melt smoothly into the horizon
    const dist = positionLocal.xz.length();
    const horizonFade = smoothstep(float(CLOUD_SPAN * 0.48), float(CLOUD_SPAN * 0.14), dist);
    const densityShade = smoothstep(float(density + 0.01), float(density + 0.24), field);
    const baseShade = vec3(0.58, 0.70, 0.88);
    const sunLit = vec3(1.0, 0.96 - tintWarm * 0.06, 0.88 - tintWarm * 0.14);
    const silverRim = vec3(1.05, 0.99, 0.90).mul(sunSlope.mul(0.35));
    mat.colorNode = mix(baseShade, sunLit, densityShade.mul(0.65).add(sunSlope.mul(0.35))).add(silverRim.mul(alpha));
    mat.opacityNode = alpha.mul(horizonFade);

    return mat;
}

const Clouds: React.FC = () => {
    const groupRef = useRef<THREE.Group>(null);
    const graphics = useGameStore((s) => s.settings.graphics);
    const profile = getGraphicsProfile(graphics);
    const isVolumetric = profile.volumetricClouds;
    const isHigh = graphics === 'fabulous' || graphics === 'extreme';

    const geometry = useMemo(() => {
        const g = new THREE.PlaneGeometry(CLOUD_SPAN, CLOUD_SPAN, 1, 1);
        g.rotateX(-Math.PI / 2);
        return g;
    }, []);

    const lowerMat = useMemo(
        () => createVolumetricCloudMaterial(isVolumetric ? 0.50 : 0.56, 0.014, 0.035, 0.0),
        [isVolumetric],
    );
    const upperMat = useMemo(
        () => createVolumetricCloudMaterial(0.58, 0.009, 0.022, 0.35),
        [],
    );
    const cirrusMat = useMemo(
        () => createVolumetricCloudMaterial(0.66, 0.0055, 0.012, 0.55),
        [],
    );

    React.useEffect(() => () => { geometry.dispose(); }, [geometry]);
    React.useEffect(() => () => { lowerMat.dispose(); }, [lowerMat]);
    React.useEffect(() => () => { upperMat.dispose(); }, [upperMat]);
    React.useEffect(() => () => { cirrusMat.dispose(); }, [cirrusMat]);

    useFrame(({ camera }) => {
        if (!groupRef.current) return;
        // Keep the cloud dome centered horizontally on the camera so clouds extend to the horizon everywhere.
        groupRef.current.position.set(camera.position.x, 0, camera.position.z);
    });

    if (graphics === 'potato') return null;

    return (
        <group ref={groupRef}>
            <mesh position={[0, CLOUD_LOWER_Y, 0]} geometry={geometry} material={lowerMat} frustumCulled={false} renderOrder={-5} />
            {(isVolumetric || isHigh) && (
                <mesh position={[0, CLOUD_UPPER_Y, 0]} geometry={geometry} material={upperMat} frustumCulled={false} renderOrder={-6} />
            )}
            {isHigh && (
                <mesh position={[0, CLOUD_CIRRUS_Y, 0]} geometry={geometry} material={cirrusMat} frustumCulled={false} renderOrder={-7} />
            )}
        </group>
    );
};

export default Clouds;
