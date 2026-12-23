import React, { useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import useGameStore from '../store/gameStore';
import { playSound } from '../audio/sounds';

// Shared geometries & materials across every chest in the world
const CHEST_BASE_GEO = new THREE.BoxGeometry(0.875, 0.5, 0.875);
const CHEST_LID_GEO = new THREE.BoxGeometry(0.875, 0.3, 0.875);
const CHEST_LOCK_GEO = new THREE.BoxGeometry(0.125, 0.25, 0.0625);
const CHEST_BASE_MAT = new THREE.MeshStandardMaterial({ color: '#6a4a2a', roughness: 1 });
const CHEST_LID_MAT = new THREE.MeshStandardMaterial({ color: '#8a5a2a', roughness: 1 });
const CHEST_LOCK_MAT = new THREE.MeshStandardMaterial({ color: '#ccc', metalness: 0.85, roughness: 0.25 });

interface AnimatedChestProps {
    x: number;
    y: number;
    z: number;
    worldX: number;
    worldY: number;
    worldZ: number;
}

export const AnimatedChest: React.FC<AnimatedChestProps> = ({ x, y, z, worldX, worldY, worldZ }) => {
    const isOpen = useGameStore(s => s.chests[`${worldX},${worldY},${worldZ}`]?.isOpen || false);
    const lidRef = useRef<THREE.Group>(null);
    const targetAngle = isOpen ? -Math.PI / 2.5 : 0; // Lid opens ~70 degrees
    const currentAngle = useRef(0);
    const hasMountedRef = useRef(false);

    // Only play open/close sound when state actually changes (not on chunk mount!)
    useEffect(() => {
        if (!hasMountedRef.current) {
            hasMountedRef.current = true;
            return;
        }
        playSound(isOpen ? 'open' : 'close', [worldX + 0.5, y + 0.5, worldZ + 0.5]);
    }, [isOpen, worldX, y, worldZ]);

    useFrame((_, delta) => {
        if (!lidRef.current) return;
        if (Math.abs(currentAngle.current - targetAngle) < 0.001) return;

        currentAngle.current = THREE.MathUtils.damp(
            currentAngle.current,
            targetAngle,
            12,
            Math.min(delta, 0.1),
        );
        lidRef.current.rotation.x = currentAngle.current;
    });

    return (
        <group position={[x + 0.5, y, z + 0.5]}>
            <mesh position={[0, 0.25, 0]} geometry={CHEST_BASE_GEO} material={CHEST_BASE_MAT} />
            <group position={[0, 0.5, -0.4375]} ref={lidRef}>
                <mesh position={[0, 0.25, 0.4375]} geometry={CHEST_LID_GEO} material={CHEST_LID_MAT} />
                <mesh position={[0, 0.15, 0.875 - 0.05]} geometry={CHEST_LOCK_GEO} material={CHEST_LOCK_MAT} />
            </group>
        </group>
    );
};
