import React, { useMemo, useRef, useEffect } from 'react';
import * as THREE from 'three';
import { useShallow } from 'zustand/react/shallow';
import { getAtlasTexture } from '../core/textures';
import { RigidBody } from '@react-three/rapier';
import useGameStore, { chunkKey } from '../store/gameStore';
import { CHUNK_SIZE, blockIndex, type ChunkData, MAX_HEIGHT } from '../core/terrainGen';
import { getWorkerPool } from '../core/workerPool';
import { AnimatedChest } from '../environment/AnimatedChest';
import { createTerrainMaterial } from './terrainMaterial';
import { FarChunkBatcher } from './FarChunkBatch';
import { isGeometryBatchable, simplifyFarChunkGeometry } from '../core/gpuBufferOptimizer';

// ─── Geometry Pool ───────────────────────────────────────
const geoPool: THREE.BufferGeometry[] = [];
const MAX_POOL = 512;
let nextPhysicsKey = 0;

function getPooledGeo(): THREE.BufferGeometry {
    return geoPool.pop() || new THREE.BufferGeometry();
}

function returnToPool(geo: THREE.BufferGeometry): void {
    // Release renderer-side vertex/index buffers before reusing this JS object.
    // Clearing attributes alone leaves the previous GPU allocations attached
    // to Three.js's geometry cache until the object is disposed.
    geo.dispose();
    if (geoPool.length < MAX_POOL) {
        geo.deleteAttribute('position');
        geo.deleteAttribute('normal');
        geo.deleteAttribute('uv');
        geo.deleteAttribute('color');
        geo.deleteAttribute('isFlora');
        geo.deleteAttribute('isLiquid');
        geo.setIndex(null);
        geoPool.push(geo);
    }
}

interface MeshResultBuffer {
    positions: Float32Array;
    normals: Float32Array;
    uvs: Float32Array;
    colors: Float32Array;
    indices: Uint32Array;
    isFlora?: Float32Array;
    isLiquid?: Float32Array;
}

interface ChunkMeshData {
    solidGeo: THREE.BufferGeometry | null;
    waterGeo: THREE.BufferGeometry | null;
    physicsKey: string;
    colliderSourceKey: string;
    atlas: THREE.Texture;
    chests: { x: number; y: number; z: number }[];
}

// ─── Component ───────────────────────────────────────────

interface ChunkProps {
    cx: number;
    cz: number;
    lod?: 0 | 1 | 2 | 3 | 4; // 0=full, 1=no AO, 2=coarse, 3=far detail, 4=very far
    priority?: number;
    inView?: boolean;
    hasPhysics?: boolean;
    castsShadow?: boolean;
    farBatcher?: FarChunkBatcher | null;
    onMeshed?: (cx: number, cz: number) => void;
    key?: string;
}

const Chunk: React.FC<ChunkProps> = React.memo(({ cx, cz, lod = 0, priority = 0, inView = true, hasPhysics = false, castsShadow = false, farBatcher = null, onMeshed }) => {
    const key = chunkKey(cx, cz);
    const needsNeighborAO = lod <= 1;
    const [version, v_nPx, v_nNx, v_nPz, v_nNz, useShadows] = useGameStore(useShallow((s) => [
        s.chunkVersions[key] ?? 0,
        needsNeighborAO ? (s.chunkVersions[chunkKey(cx + 1, cz)] ?? -1) : -1,
        needsNeighborAO ? (s.chunkVersions[chunkKey(cx - 1, cz)] ?? -1) : -1,
        needsNeighborAO ? (s.chunkVersions[cx + ',' + (cz + 1)] ?? -1) : -1,
        needsNeighborAO ? (s.chunkVersions[cx + ',' + (cz - 1)] ?? -1) : -1,
        s.settings.graphics === 'fancy' || s.settings.graphics === 'fabulous' || s.settings.graphics === 'extreme',
    ] as const));

    const [meshData, setMeshData] = React.useState<ChunkMeshData | null>(null);
    const meshDataRef = useRef<ChunkMeshData | null>(null);
    const committedMeshDataRef = useRef<ChunkMeshData | null>(null);
    const priorityRef = useRef(priority);
    priorityRef.current = priority;

    const activeLod = lod;

    useEffect(() => {
        if (meshData) onMeshed?.(cx, cz);
    }, [cx, cz, meshData, onMeshed]);

    useEffect(() => {
        const previous = committedMeshDataRef.current;
        if (previous?.solidGeo && previous.solidGeo !== meshData?.solidGeo) returnToPool(previous.solidGeo);
        if (previous?.waterGeo && previous.waterGeo !== meshData?.waterGeo) returnToPool(previous.waterGeo);
        committedMeshDataRef.current = meshData;
    }, [meshData]);

    useEffect(() => () => {
        const current = meshDataRef.current;
        if (current?.solidGeo) returnToPool(current.solidGeo);
        if (current?.waterGeo) returnToPool(current.waterGeo);
    }, []);

    useEffect(() => {
        let active = true;
        let retryTimer: ReturnType<typeof setTimeout> | null = null;
        let retries = 0;

        // Only mesh chunks inside the wide view sector or immediate physics buffer.
        // Turning the camera flips `inView` to true and triggers meshing immediately.
        if (!inView && !hasPhysics) {
            return;
        }

        const buildMesh = async () => {
            try {
                const state = useGameStore.getState();
                const chunkData: ChunkData | undefined = state.chunks[key];
                if (!chunkData) {
                    if (active) {
                        meshDataRef.current = null;
                        setMeshData(null);
                    }
                    return;
                }

                const pool = getWorkerPool();
                if (!pool?.isReady()) {
                    if (active && retryTimer == null) {
                        retryTimer = setTimeout(() => {
                            retryTimer = null;
                            if (active) buildMesh();
                        }, 16);
                    }
                    return;
                }

                const nPx = state.chunks[chunkKey(cx + 1, cz)];
                const nNx = state.chunks[chunkKey(cx - 1, cz)];
                const nPz = state.chunks[chunkKey(cx, cz + 1)];
                const nNz = state.chunks[chunkKey(cx, cz - 1)];

                // Ensure atlas is ready
                const atlas = getAtlasTexture();

                // Request meshing from worker
                const result = await pool.submitMesh(cx, cz, chunkData, [nPx, nNx, nPz, nNz], activeLod, priorityRef.current);
                if (!active) return;
                if (!result) {
                    // Retry if a mesh was cancelled/timed out while this chunk still has no geometry.
                    if (!meshDataRef.current && retries < 3 && retryTimer == null) {
                        retries++;
                        retryTimer = setTimeout(() => {
                            retryTimer = null;
                            if (active) buildMesh();
                        }, 60);
                    }
                    return;
                }

                const createGeo = (data: MeshResultBuffer) => {
                    if (!data.positions || data.positions.length === 0) return null;
                    const g = getPooledGeo();
                    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
                    g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
                    g.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
                    g.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
                    if (data.isFlora && data.isFlora.length > 0) {
                        g.setAttribute('isFlora', new THREE.BufferAttribute(data.isFlora, 1));
                    }
                    if (data.isLiquid && data.isLiquid.length > 0) {
                        g.setAttribute('isLiquid', new THREE.BufferAttribute(data.isLiquid, 1));
                    }
                    g.setIndex(new THREE.BufferAttribute(data.indices, 1));
                    const halfWidth = CHUNK_SIZE / 2;
                    const halfHeight = (result.maxY + 1) / 2;
                    g.boundingSphere = new THREE.Sphere(
                        new THREE.Vector3(halfWidth, halfHeight, halfWidth),
                        Math.sqrt(halfWidth * halfWidth * 2 + halfHeight * halfHeight),
                    );
                    return g;
                };

                const previous = meshDataRef.current;
                const colliderSourceKey = `${version}:${v_nPx}:${v_nNx}:${v_nPz}:${v_nNz}`;
                // Vertex-by-vertex equality scans here blocked the main thread
                // during chunk edits and neighbor remeshes. Mesh generation is
                // already done in a worker, so consume its buffers directly.
                const solidGeo = createGeo(result.solid);
                const waterGeo = createGeo(result.water);
                // Include neighbor revisions too: they can expose or hide a
                // boundary face that contributes to this chunk's trimesh.
                const physicsKey = previous && previous.colliderSourceKey === colliderSourceKey
                    ? previous.physicsKey
                    : solidGeo ? `chunk-physics-${++nextPhysicsKey}` : '';
                const next = { solidGeo, waterGeo, physicsKey, colliderSourceKey, atlas, chests: result.chests || [] };
                meshDataRef.current = next;
                setMeshData(next);
            } catch (err) {
                console.error("Meshing error:", err);
            }
        };

        buildMesh();

        return () => {
            active = false;
            if (retryTimer) {
                clearTimeout(retryTimer);
                retryTimer = null;
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, version, v_nPx, v_nNx, v_nPz, v_nNz, lod, cx, cz, inView, hasPhysics]);

    const solidMaterial = useMemo(() => createTerrainMaterial(getAtlasTexture()), []);
    const waterMaterial = useMemo(() => createTerrainMaterial(getAtlasTexture(), true), []);

    // Collapse far LOD solid chunks (lod >= 2) into the single-draw-call FarChunkBatcher
    const [batchedOk, setBatchedOk] = React.useState(false);
    useEffect(() => {
        if (!farBatcher || lod < 2 || !meshData?.solidGeo || !isGeometryBatchable(meshData.solidGeo)) {
            farBatcher?.removeChunk(key);
            setBatchedOk(false);
            return;
        }
        if (lod >= 3) {
            simplifyFarChunkGeometry(meshData.solidGeo, 0.72, 0.08);
        }
        const ok = farBatcher.setChunkGeometry(key, cx, cz, CHUNK_SIZE, meshData.solidGeo);
        setBatchedOk(ok);
        return () => {
            farBatcher.removeChunk(key);
        };
    }, [farBatcher, lod, meshData?.solidGeo, key, cx, cz]);

    if (!meshData) return null;

    const renderSolidMesh = () => (
        <mesh geometry={meshData.solidGeo!} frustumCulled={true} castShadow={useShadows && castsShadow && inView && lod === 0} receiveShadow={useShadows && lod <= 1}>
            <primitive object={solidMaterial} attach="material" />
        </mesh>
    );

    const renderEntities = inView && (hasPhysics || castsShadow);

    return (
        <group position={[cx * CHUNK_SIZE, 0, cz * CHUNK_SIZE]}>
            {meshData.solidGeo && !batchedOk && (
                hasPhysics ? (
                    <RigidBody key={meshData.physicsKey} type="fixed" colliders="trimesh">
                        {renderSolidMesh()}
                    </RigidBody>
                ) : renderSolidMesh()
            )}
            {meshData.waterGeo && (
                <mesh geometry={meshData.waterGeo} frustumCulled={true} renderOrder={1} receiveShadow={useShadows}>
                    <primitive object={waterMaterial} attach="material" />
                </mesh>
            )}

            {/* Dynamic Entities (Chests) — only mounted when nearby and in view */}
            {renderEntities && meshData.chests && meshData.chests.map(chest => (
                <AnimatedChest
                    key={`chest-${chest.x}-${chest.y}-${chest.z}`}
                    x={chest.x}
                    y={chest.y}
                    z={chest.z}
                    worldX={cx * CHUNK_SIZE + chest.x}
                    worldY={chest.y}
                    worldZ={cz * CHUNK_SIZE + chest.z}
                />
            ))}
        </group>
    );
});

Chunk.displayName = 'Chunk';
export default Chunk;
