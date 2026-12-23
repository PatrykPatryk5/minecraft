import React, { useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { playSound } from '../audio/sounds';

const OUTER_GEO = new THREE.BoxGeometry(1.5, 1.5, 1.5);
const INNER_GEO = new THREE.BoxGeometry(1, 1, 1);
const OUTER_MAT = new THREE.MeshStandardMaterial({
    color: '#ffaaaa',
    transparent: true,
    opacity: 0.5,
    emissive: '#ff5555',
    wireframe: true,
});
const INNER_MAT = new THREE.MeshStandardMaterial({
    color: '#ff55ff',
    emissive: '#ff00ff',
    emissiveIntensity: 1.2,
});

interface EndCrystalProps {
    id: number;
    position: [number, number, number];
    onDestroy: (id: number) => void;
}

export const EndCrystal: React.FC<EndCrystalProps> = ({ id, position, onDestroy }) => {
    const groupRef = useRef<THREE.Group>(null);
    const outerRef = useRef<THREE.Mesh>(null);
    const innerRef = useRef<THREE.Mesh>(null);
    const [destroyed, setDestroyed] = useState(false);

    useFrame(({ clock }, delta) => {
        if (destroyed || !groupRef.current || !outerRef.current || !innerRef.current) return;

        // Bobbing up and down
        groupRef.current.position.y = position[1] + Math.sin(clock.elapsedTime * 2) * 0.5 + 0.5;

        // Spinning
        outerRef.current.rotation.y += delta;
        outerRef.current.rotation.x += delta * 0.5;

        innerRef.current.rotation.y -= delta * 1.5;
        innerRef.current.rotation.z -= delta * 0.8;
    });

    const onClick = (e: any) => {
        e.stopPropagation(); // prevent block breaking behind it
        if (!destroyed) {
            setDestroyed(true);
            playSound('explode', position);
            onDestroy(id);
        }
    };

    if (destroyed) return null;

    return (
        <group ref={groupRef} position={position} onClick={onClick}>
            <mesh ref={outerRef} geometry={OUTER_GEO} material={OUTER_MAT} />
            <mesh ref={innerRef} geometry={INNER_GEO} material={INNER_MAT} />
        </group>
    );
};
