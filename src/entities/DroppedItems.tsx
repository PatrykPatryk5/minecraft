import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { RigidBody, RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import useGameStore from '../store/gameStore';
import { getAtlasTexture, getAtlasUV } from '../core/textures';
import { playSound } from '../audio/sounds';

// Shared geometry cache (one per block type) & single shared material across all dropped items
const droppedGeoCache = new Map<number, THREE.BoxGeometry>();
let sharedDroppedMat: THREE.MeshStandardMaterial | null = null;

function getDroppedItemGeo(type: number): THREE.BoxGeometry {
    let geo = droppedGeoCache.get(type);
    if (geo) return geo;
    geo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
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
    geo.translate(0, 0.15, 0);
    droppedGeoCache.set(type, geo);
    return geo;
}

function getDroppedItemMat(): THREE.MeshStandardMaterial {
    if (!sharedDroppedMat) {
        sharedDroppedMat = new THREE.MeshStandardMaterial({
            map: getAtlasTexture(),
            transparent: true,
            alphaTest: 0.1,
        });
    }
    return sharedDroppedMat;
}

const DroppedItem: React.FC<{ id: string; type: number; initialPos: [number, number, number]; initialVel?: [number, number, number] }> = ({ id, type, initialPos, initialVel }) => {
    const rbRef = useRef<RapierRigidBody>(null);
    const meshRef = useRef<THREE.Mesh>(null);
    const pickedUp = useRef(false);
    const pickupCheckTimer = useRef(0);
    const bobPhase = useMemo(() => {
        let hash = 0;
        for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
        return (Math.abs(hash) % 628) / 100;
    }, [id]);
    const geometry = getDroppedItemGeo(type);
    const material = getDroppedItemMat();

    useFrame(({ clock }, delta) => {
        if (meshRef.current) {
            meshRef.current.rotation.y += delta * (0.9 + (type % 5) * 0.1);
            meshRef.current.position.y = Math.sin(clock.elapsedTime * 2.2 + bobPhase) * 0.035;
        }

        pickupCheckTimer.current += delta;
        if (pickupCheckTimer.current < 0.1) return;
        pickupCheckTimer.current %= 0.1;

        // Pickup checks do not need to run at render frequency.
        if (rbRef.current && !pickedUp.current) {
            const pos = rbRef.current.translation();
            const playerPos = useGameStore.getState().playerPos;
            const distSq = (pos.x - playerPos[0]) ** 2 + (pos.y - playerPos[1]) ** 2 + (pos.z - playerPos[2]) ** 2;

            // Pickup radius: ~2.0 blocks
            if (distSq < 4.0) {
                pickedUp.current = true;
                const s = useGameStore.getState();
                const added = s.addItem(type, 1);
                if (added) {
                    s.removeDroppedItem(id);
                    playSound('pop');
                } else {
                    pickedUp.current = false; // Inventory full
                }
            }
        }
    });

    // Listen to explosive physics shockwaves
    React.useEffect(() => {
        const onExplosion = (e: Event) => {
            const ev = e as CustomEvent;
            if (!rbRef.current || pickedUp.current) return;
            const pos = rbRef.current.translation();
            const dx = pos.x - ev.detail.x;
            const dy = pos.y - ev.detail.y;
            const dz = pos.z - ev.detail.z;
            const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

            if (dist < ev.detail.radius) {
                const force = Math.max(0, ev.detail.maxForce * (1 - dist / ev.detail.radius));
                if (force > 0 && dist > 0) {
                    rbRef.current.applyImpulse({
                        x: (dx / dist) * force * 0.2,
                        y: ((dy / dist) * force + force * 0.5) * 0.2, // Items are light, send them flying up
                        z: (dz / dist) * force * 0.2
                    }, true);
                    // Add random spin
                    rbRef.current.applyTorqueImpulse({
                        x: (Math.random() - 0.5) * 0.5,
                        y: (Math.random() - 0.5) * 0.5,
                        z: (Math.random() - 0.5) * 0.5
                    }, true);
                }
            }
        };

        window.addEventListener('explosion-knockback', onExplosion);
        return () => window.removeEventListener('explosion-knockback', onExplosion);
    }, []);

    return (
        <RigidBody
            ref={rbRef}
            type="dynamic"
            colliders="cuboid"
            position={initialPos}
            linearVelocity={initialVel || [0, 3, 0]}
            restitution={0.2}
            friction={0.8}
            ccd={true}
            lockRotations // keep it upright, only spinning visually via the inner mesh
        >
            <mesh ref={meshRef} geometry={geometry} material={material} castShadow />
        </RigidBody>
    );
};

const DroppedItemsManager: React.FC = () => {
    const currentDim = useGameStore((s) => s.dimension);
    const allItems = useGameStore((s) => s.droppedItems);
    const items = allItems.filter(i => (i.dimension || 'overworld') === currentDim);

    return (
        <>
            {items.map((item) => (
                <DroppedItem key={item.id} id={item.id} type={item.type} initialPos={item.pos} initialVel={item.velocity} />
            ))}
        </>
    );
};

export default DroppedItemsManager;
