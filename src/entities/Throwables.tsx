/**
 * Throwables Entity Manager
 * 
 * Handles Eyes of Ender (flying towards stronghold) and Ender Pearls (teleportation).
 */

import React, { useRef } from 'react';
import { RigidBody, RapierRigidBody } from '@react-three/rapier';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import useGameStore from '../store/gameStore';
import { playSound } from '../audio/sounds';
import { BlockType } from '../core/blockTypes';

const EYE_GEO = new THREE.SphereGeometry(0.2, 8, 8);
const EYE_MAT = new THREE.MeshStandardMaterial({ color: '#00cc77', emissive: '#004422' });
const PEARL_GEO = new THREE.SphereGeometry(0.15, 8, 8);
const PEARL_MAT = new THREE.MeshStandardMaterial({ color: '#1a7a5e' });

const EyeOfEnder: React.FC<{ id: string; initialPos: [number, number, number]; target: [number, number] }> = ({ id, initialPos, target }) => {
    const meshRef = useRef<THREE.Mesh>(null);
    const posRef = useRef(new THREE.Vector3(...initialPos));
    const targetVecRef = useRef(new THREE.Vector3(target[0], initialPos[1] + 20, target[1]));
    const dirRef = useRef(new THREE.Vector3());
    const age = useRef(0);
    const droppedRef = useRef(false);

    useFrame((_, delta) => {
        age.current += delta;
        if (age.current > 15) {
            useGameStore.getState().removeEyeOfEnder(id);
            return;
        }

        const pos = posRef.current;
        dirRef.current.subVectors(targetVecRef.current, pos).normalize();
        const speed = 10;
        pos.addScaledVector(dirRef.current, speed * delta);

        if (meshRef.current) {
            meshRef.current.position.copy(pos);
            meshRef.current.rotation.y += delta * 5;
        }

        // Authentic Minecraft Eye of Ender behavior: after 3s, 20% chance to shatter,
        // 80% chance to drop back as a collectible item.
        if (age.current > 3 && !droppedRef.current) {
            droppedRef.current = true;
            const store = useGameStore.getState();
            if (Math.random() > 0.2) {
                store.addDroppedItem(BlockType.EYE_OF_ENDER, [pos.x, pos.y, pos.z]);
            } else {
                playSound('break');
            }
            store.removeEyeOfEnder(id);
        }
    });

    return (
        <mesh ref={meshRef} position={initialPos} geometry={EYE_GEO} material={EYE_MAT} />
    );
};

const EnderPearl: React.FC<{ id: string; initialPos: [number, number, number]; initialVel: [number, number, number] }> = ({ id, initialPos, initialVel }) => {
    const rbRef = useRef<RapierRigidBody>(null);
    const age = useRef(0);

    useFrame((_, delta) => {
        age.current += delta;
        if (age.current > 30) {
            useGameStore.getState().removePearl(id);
        }
    });

    const handleCollision = () => {
        if (rbRef.current) {
            const hitPos = rbRef.current.translation();
            const s = useGameStore.getState();
            // Teleport player
            s.setPlayerPos([hitPos.x, hitPos.y + 1.8, hitPos.z]);
            s.takeDamage(5, { ignoreArmor: true, source: 'Uderzyłeś zbyt mocno przy teleportacji!' }); // Pearl damage
            playSound('portal', [hitPos.x, hitPos.y, hitPos.z]);
            s.removePearl(id);
        }
    };

    return (
        <RigidBody
            ref={rbRef}
            type="dynamic"
            position={initialPos}
            linearVelocity={initialVel}
            colliders="ball"
            onCollisionEnter={handleCollision}
            gravityScale={1.2}
        >
            <mesh geometry={PEARL_GEO} material={PEARL_MAT} castShadow />
        </RigidBody>
    );
};

export const ThrowablesManager: React.FC = () => {
    const eyes = useGameStore((s) => s.eyesOfEnder);
    const pearls = useGameStore((s) => s.pearls);

    return (
        <>
            {Object.values(eyes).map((e) => (
                <EyeOfEnder key={e.id} id={e.id} initialPos={e.pos} target={e.target} />
            ))}
            {Object.values(pearls).map((p) => (
                <EnderPearl key={p.id} id={p.id} initialPos={p.pos} initialVel={p.velocity} />
            ))}
        </>
    );
};
