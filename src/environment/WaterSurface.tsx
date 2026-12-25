/**
 * Shader-Grade Animated Water & Lava Surfaces (GPU TSL Node Materials)
 *
 * - Visuals: deep ocean blue with dual-octave animated caustics, crisp Fresnel
 *   sky reflection, and sunlit grazing glint; molten pulsing lava veins.
 * - Performance: 100% GPU vertex displacement via `globalTerrainUniforms.uTime`,
 *   ZERO per-frame CPU vertex loops, ZERO string Set allocations, proper
 *   geometry disposal, and bounded scan radius for huge render distances.
 */

import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { isWebGL2NativeBackend } from '../core/rendererMode';
import { cameraPosition, cos, normalWorld, positionGeometry, positionWorld, sin, vec3 } from 'three/tsl';
import useGameStore, { chunkKey } from '../store/gameStore';
import { BlockType } from '../core/blockTypes';
import { CHUNK_SIZE, blockIndex, MAX_HEIGHT } from '../core/terrainGen';
import { globalTerrainUniforms } from '../core/constants';

const MAX_SURFACE_SCAN_RADIUS = 12;

let cachedWaterMaterial: THREE.Material | null = null;
let cachedLavaMaterial: THREE.Material | null = null;

function getWaterMaterial(): THREE.Material {
    if (isWebGL2NativeBackend()) {
        return new THREE.MeshStandardMaterial({
            color: '#2378d8',
            transparent: true,
            opacity: 0.62,
            roughness: 0.08,
            metalness: 0.18,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
    }
    if (cachedWaterMaterial) return cachedWaterMaterial;

    const mat = new MeshStandardNodeMaterial({
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        roughness: 0.08,
        metalness: 0.12,
    });

    const t = globalTerrainUniforms.uTime;
    const viewDir = cameraPosition.sub(positionWorld).normalize();
    const fresnel = normalWorld.dot(viewDir).abs().oneMinus().clamp(0, 1);
    const fresnelSq = fresnel.mul(fresnel);

    const c1 = sin(positionWorld.x.mul(1.8).add(t.mul(1.7)))
        .mul(cos(positionWorld.z.mul(1.5).sub(t.mul(1.3))));
    const c2 = sin(positionWorld.x.mul(3.5).sub(t.mul(2.1)))
        .mul(cos(positionWorld.z.mul(2.9).add(t.mul(1.9))));
    const caustics = c1.add(c2).mul(0.25).add(0.5);
    const glint = caustics.mul(caustics).mul(fresnelSq).mul(0.26);

    mat.colorNode = vec3(0.08, 0.34, 0.74)
        .add(vec3(0.32, 0.62, 0.96).mul(fresnelSq.mul(0.5)))
        .add(vec3(glint));
    mat.emissiveNode = vec3(0.05, 0.15, 0.28).mul(caustics.mul(0.45).add(fresnelSq.mul(0.35)));

    const local = positionGeometry;
    const wave = sin(positionWorld.x.mul(1.9).add(positionWorld.z.mul(1.6)).add(t.mul(1.5)))
        .mul(0.045)
        .add(cos(positionWorld.x.mul(3.8).sub(positionWorld.z.mul(2.7)).add(t.mul(2.2))).mul(0.02));
    mat.positionNode = local.add(vec3(0, wave, 0));

    cachedWaterMaterial = mat;
    return mat;
}

function getLavaMaterial(): THREE.Material {
    if (isWebGL2NativeBackend()) {
        return new THREE.MeshStandardMaterial({
            color: '#ff6600',
            emissive: '#ff4400',
            emissiveIntensity: 1.4,
            roughness: 0.35,
            side: THREE.DoubleSide,
        });
    }
    if (cachedLavaMaterial) return cachedLavaMaterial;

    const mat = new MeshStandardNodeMaterial({
        transparent: true,
        opacity: 0.96,
        side: THREE.DoubleSide,
        depthWrite: false,
        roughness: 0.85,
        metalness: 0,
    });

    const t = globalTerrainUniforms.uTime;
    const flow = sin(positionWorld.x.mul(1.2).add(t.mul(0.6)))
        .mul(cos(positionWorld.z.mul(1.1).sub(t.mul(0.5))))
        .mul(0.5).add(0.5);
    const veins = flow.mul(flow);

    mat.colorNode = vec3(0.9, 0.26, 0.03).add(vec3(0.95, 0.62, 0.08).mul(veins.mul(0.65)));
    mat.emissiveNode = vec3(0.85, 0.25, 0.02).add(vec3(1.0, 0.6, 0.1).mul(veins.mul(0.55)));

    const local = positionGeometry;
    const swell = sin(positionWorld.x.mul(1.1).add(t.mul(0.45)))
        .mul(cos(positionWorld.z.mul(1.0).add(t.mul(0.4))))
        .mul(0.025);
    mat.positionNode = local.add(vec3(0, swell, 0));

    cachedLavaMaterial = mat;
    return mat;
}

function buildSurfaceGeometry(targetBlock: number, yOffset: number, maxScanY: number, scanRadius: number): THREE.BufferGeometry {
    const state = useGameStore.getState();
    const pp = state.playerPos;
    const pcx = Math.floor(pp[0] / CHUNK_SIZE);
    const pcz = Math.floor(pp[2] / CHUNK_SIZE);
    const rd = Math.min(scanRadius, MAX_SURFACE_SCAN_RADIUS);

    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let vo = 0;

    for (let dx = -rd; dx <= rd; dx++) {
        for (let dz = -rd; dz <= rd; dz++) {
            if (dx * dx + dz * dz > rd * rd) continue;
            const cx = pcx + dx;
            const cz = pcz + dz;
            const chunk = state.chunks[chunkKey(cx, cz)];
            if (!chunk) continue;

            const wx0 = cx * CHUNK_SIZE;
            const wz0 = cz * CHUNK_SIZE;
            for (let lx = 0; lx < CHUNK_SIZE; lx++) {
                const wx = wx0 + lx;
                for (let lz = 0; lz < CHUNK_SIZE; lz++) {
                    const wz = wz0 + lz;
                    for (let ly = maxScanY; ly >= 1; ly--) {
                        const bt = chunk[blockIndex(lx, ly, lz)] & 0x0FFF;
                        if (bt !== targetBlock) continue;
                        const above = ly < MAX_HEIGHT - 1 ? (chunk[blockIndex(lx, ly + 1, lz)] & 0x0FFF) : 0;
                        if (above !== 0) continue;

                        const wy = ly + yOffset;
                        pos.push(
                            wx, wy, wz,
                            wx + 1, wy, wz,
                            wx + 1, wy, wz + 1,
                            wx, wy, wz + 1,
                        );
                        uv.push(0, 0, 1, 0, 1, 1, 0, 1);
                        idx.push(vo, vo + 1, vo + 2, vo, vo + 2, vo + 3);
                        vo += 4;
                    }
                }
            }
        }
    }

    const geo = new THREE.BufferGeometry();
    if (pos.length > 0) {
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx);
        const normals = new Float32Array((pos.length / 3) * 3);
        for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
        geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    }
    return geo;
}

const WaterSurface: React.FC = () => {
    const renderDistance = useGameStore((s) => s.renderDistance);
    const chunkVersionSum = useGameStore((s) => {
        let sum = 0;
        for (const k in s.chunkVersions) sum += s.chunkVersions[k];
        return sum;
    });

    const waterMaterial = useMemo(() => getWaterMaterial(), []);
    const lavaMaterial = useMemo(() => getLavaMaterial(), []);

    const waterGeo = useMemo(
        () => buildSurfaceGeometry(BlockType.WATER, 0.9, MAX_HEIGHT - 1, renderDistance),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [renderDistance, chunkVersionSum],
    );

    const lavaGeo = useMemo(
        () => buildSurfaceGeometry(BlockType.LAVA, 0.85, Math.min(MAX_HEIGHT - 1, 64), renderDistance),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [renderDistance, chunkVersionSum],
    );

    useEffect(() => () => { waterGeo.dispose(); }, [waterGeo]);
    useEffect(() => () => { lavaGeo.dispose(); }, [lavaGeo]);

    return (
        <>
            <mesh geometry={waterGeo} material={waterMaterial} frustumCulled={false} renderOrder={2} />
            <mesh geometry={lavaGeo} material={lavaMaterial} frustumCulled={false} renderOrder={2} />
        </>
    );
};

export default WaterSurface;
