import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { RigidBody, RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import useGameStore from '../store/gameStore';
import { getAtlasTexture, getAtlasUV } from '../core/textures';
import { checkGravityAbove } from '../core/gravityBlocks';
import { BlockType } from '../core/blockTypes';

// Shared geometry cache (keyed by blockType + debris flag) & shared materials
const fallingGeoCache = new Map<string, THREE.BoxGeometry>();
let sharedFallingMat: THREE.MeshStandardMaterial | null = null;
let sharedAnvilMat: THREE.MeshStandardMaterial | null = null;

function getFallingGeo(type: number, isDebris?: boolean): THREE.BoxGeometry {
    const key = `${type}_${isDebris ? 1 : 0}`;
    let geo = fallingGeoCache.get(key);
    if (geo) return geo;
    geo = new THREE.BoxGeometry(1, 1, 1);
    const uvs = geo.attributes.uv;
    const array = uvs.array as Float32Array;
    const faces: ('right' | 'left' | 'top' | 'bottom' | 'front' | 'back')[] = ['right', 'left', 'top', 'bottom', 'front', 'back'];

    for (let i = 0; i < 6; i++) {
        const uvData = getAtlasUV(type, faces[i]);
        const v0 = i * 4 * 2;
        array[v0 + 0] = uvData.u; array[v0 + 1] = uvData.v + uvData.sv;
        array[v0 + 2] = uvData.u + uvData.su; array[v0 + 3] = uvData.v + uvData.sv;
        array[v0 + 4] = uvData.u; array[v0 + 5] = uvData.v;
        array[v0 + 6] = uvData.u + uvData.su; array[v0 + 7] = uvData.v;
    }
    uvs.needsUpdate = true;
    if (isDebris) geo.scale(0.3, 0.3, 0.3);
    fallingGeoCache.set(key, geo);
    return geo;
}

function getFallingMat(isAnvil: boolean): THREE.MeshStandardMaterial {
    if (isAnvil) {
        if (!sharedAnvilMat) {
            sharedAnvilMat = new THREE.MeshStandardMaterial({
                map: getAtlasTexture(),
                transparent: true,
                alphaTest: 0.1,
                metalness: 0.42,
                roughness: 0.46,
            });
        }
        return sharedAnvilMat;
    }
    if (!sharedFallingMat) {
        sharedFallingMat = new THREE.MeshStandardMaterial({
            map: getAtlasTexture(),
            transparent: true,
            alphaTest: 0.1,
            metalness: 0,
            roughness: 0.88,
        });
    }
    return sharedFallingMat;
}

const FallingBlockNode: React.FC<{ id: string; type: number; initialPos: [number, number, number]; velocity?: [number, number, number]; isDebris?: boolean }> = ({ id, type, initialPos, velocity, isDebris }) => {
    const rbRef = useRef<RapierRigidBody>(null);
    const meshRef = useRef<THREE.Mesh>(null);
    const landed = useRef(false);
    const lifeTimer = useRef(0);
    const restTimer = useRef(0); // Tracks how long the block has been resting
    const geometry = getFallingGeo(type, isDebris);
    const material = getFallingMat(type === BlockType.ANVIL);

    // Set initial velocity and random rotation for debris
    React.useEffect(() => {
        if (rbRef.current && velocity) {
            rbRef.current.setLinvel({ x: velocity[0], y: velocity[1], z: velocity[2] }, true);
            if (isDebris) {
                // Random spin for debris
                rbRef.current.setAngvel({
                    x: (Math.random() - 0.5) * 10,
                    y: (Math.random() - 0.5) * 10,
                    z: (Math.random() - 0.5) * 10
                }, true);
            }
        }
    }, [velocity, isDebris]);

    useFrame((state, delta) => {
        if (!rbRef.current || landed.current) return;

        // Debris disappear after a max of 4 seconds or when completely stopped
        if (isDebris) {
            lifeTimer.current += delta;
            if (lifeTimer.current > 4) {
                landed.current = true;
                useGameStore.getState().removeFallingBlock(id);
                return;
            }
        }

        const pos = rbRef.current.translation();
        const vel = rbRef.current.linvel();

        // If it stopped falling (or nearly stopped) and is at least below its start Y slightly
        // We use Math.abs(vel.y) < 0.2 because sometimes blocks bounce forever with 0.1 velocity
        if (Math.abs(vel.y) < 0.2 && Math.abs(vel.x) < 0.2 && Math.abs(vel.z) < 0.2) {
            restTimer.current += delta;

            // Only solidify if it's been resting for 0.5 seconds, avoiding bouncing freezes
            if (restTimer.current > 0.5 && pos.y < initialPos[1] + 0.1) {
                landed.current = true;

                if (isDebris) {
                    // Debris just vanishes instead of placing a block
                    useGameStore.getState().removeFallingBlock(id);
                    return;
                }

                // Normal falling block places itself
                // Position centers are perfectly at X.5, Y.5, Z.5 aligned inside grid blocks
                // Math.floor directly maps a continuous coordinate back to the block origin
                const gridX = Math.floor(pos.x);
                const gridY = Math.floor(pos.y);
                const gridZ = Math.floor(pos.z);

                const state = useGameStore.getState();
                const dimension = state.dimension;
                const worldSeed = state.worldSeed;
                const landedAt = state.landFallingBlock(id, [gridX, gridY, gridZ], type);
                if (landedAt) {
                    setTimeout(() => {
                        const current = useGameStore.getState();
                        if (current.dimension === dimension && current.worldSeed === worldSeed) {
                            checkGravityAbove(landedAt[0], landedAt[1], landedAt[2]);
                        }
                    }, 100);
                }
            }
        } else {
            // Reset rest timer if it started moving again (bounced)
            restTimer.current = 0;
        }
    });

    return (
        <RigidBody
            ref={rbRef}
            type="dynamic"
            colliders="cuboid"
            position={initialPos}
            restitution={isDebris ? 0.3 : 0}
            friction={isDebris ? 1.0 : 0.0} // 0 friction for falling blocks so they don't stick to walls
            linearDamping={0.1}
            lockRotations={!isDebris} // sand falls straight down, debris rotates
            ccd={true} // continuous collision detection to prevent falling through floor
        >
            <mesh ref={meshRef} geometry={geometry} material={material} castShadow receiveShadow scale={isDebris ? 1 : 0.98} />
        </RigidBody>
    );
};

const FallingBlocksManager: React.FC = () => {
    const blocks = useGameStore((s) => s.fallingBlocks);
    const dimension = useGameStore((s) => s.dimension);
    return (
        <>
            {blocks.filter((b) => (b.dimension ?? 'overworld') === dimension).map((b) => (
                <FallingBlockNode key={b.id} id={b.id} type={b.type} initialPos={b.pos} velocity={b.velocity} isDebris={b.isDebris} />
            ))}
        </>
    );
};

export default FallingBlocksManager;
