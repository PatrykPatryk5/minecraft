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

const CLOUD_LOWER_Y = 148;
const CLOUD_UPPER_Y = 172;
const CLOUD_CIRRUS_Y = 206;
const CLOUD_SPAN = 1200;

function createVolumetricCloudMaterial(density: number, scale: number, speed: number, tintWarm: number): MeshBasicNodeMaterial {
    const mat = new MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
    });

    const t = globalTerrainUniforms.uTime.mul(speed);
    const px = positionWorld.x.mul(scale).add(t);
    const pz = positionWorld.z.mul(scale).add(t.mul(0.35));

    // Multi-octave organic fBM-like field (pure GPU math, no texture fetch needed)
    const n1 = sin(px).mul(cos(pz));
    const n2 = sin(px.mul(2.13).add(1.7)).mul(cos(pz.mul(1.87).sub(2.3))).mul(0.5);
    const n3 = sin(px.mul(4.37).sub(0.9)).mul(cos(pz.mul(3.91).add(1.1))).mul(0.25);
    const field = n1.add(n2).add(n3).mul(0.57).add(0.5);

    const alpha = smoothstep(float(density), float(density + 0.24), field).mul(0.78);

    // Distance fade in local plane space so clouds always melt smoothly into the horizon
    // around the camera, no matter how far from (0, 0) the player travels.
    const dist = positionLocal.xz.length();
    const horizonFade = smoothstep(float(CLOUD_SPAN * 0.48), float(CLOUD_SPAN * 0.14), dist);
    const lit = smoothstep(float(density + 0.04), float(density + 0.42), field);
    const baseShade = vec3(0.72, 0.80, 0.92);
    const sunRim = vec3(1.0, 0.97 - tintWarm * 0.08, 0.92 - tintWarm * 0.18);
    mat.colorNode = mix(baseShade, sunRim, lit);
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
