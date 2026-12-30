import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { Fn, float, instancedArray, instanceIndex, mod, positionLocal, select, uniform } from 'three/tsl';
import useGameStore from '../store/gameStore';

const RADIUS = 96;
const HEIGHT = 64;

/** WebGPU path: integrate weather particles in a TSL compute shader. */
export default function WeatherGpuParticles({ count, isSnow }: { count: number; isSnow: boolean }) {
    const { gl, camera } = useThree();
    const meshRef = useRef<THREE.InstancedMesh>(null);
    const weather = useGameStore((s) => s.weather);
    const intensity = useGameStore((s) => s.weatherIntensity);
    const deltaUniform = useMemo(() => uniform(0), []);
    const particles = useMemo(() => {
        const data = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) {
            data[i * 4] = (Math.random() - 0.5) * RADIUS * 2;
            data[i * 4 + 1] = Math.random() * HEIGHT;
            data[i * 4 + 2] = (Math.random() - 0.5) * RADIUS * 2;
            data[i * 4 + 3] = isSnow ? 1.5 + Math.random() * 1.5 : 12 + Math.random() * 10;
        }
        return instancedArray(data, 'vec4');
    }, [count, isSnow]);
    const computeNode = useMemo(() => Fn(() => {
        const particle = particles.element(instanceIndex);
        const nextY = particle.y.sub(particle.w.mul(deltaUniform));
        particle.y.assign(select(nextY.lessThan(-10), float(HEIGHT), nextY));
        const nextX = particle.x.add(deltaUniform.mul(isSnow ? 0.16 : 0.42));
        const nextZ = particle.z.add(deltaUniform.mul(isSnow ? 0.09 : -0.18));
        particle.x.assign(mod(nextX.add(RADIUS), float(RADIUS * 2)).sub(RADIUS));
        particle.z.assign(mod(nextZ.add(RADIUS), float(RADIUS * 2)).sub(RADIUS));
    })().compute(count), [count, deltaUniform, isSnow, particles]);
    const material = useMemo(() => {
        const nodeMaterial = new MeshBasicNodeMaterial();
        nodeMaterial.positionNode = positionLocal.add(particles.element(instanceIndex).xyz);
        nodeMaterial.transparent = true;
        nodeMaterial.depthWrite = false;
        nodeMaterial.color.set(isSnow ? '#ffffff' : '#8aaee0');
        nodeMaterial.opacity = isSnow ? 0.85 : 0.55;
        return nodeMaterial;
    }, [isSnow, particles]);

    useEffect(() => () => material.dispose(), [material]);

    useFrame((_, delta) => {
        const mesh = meshRef.current;
        if (!mesh || weather === 'clear') return;
        const gpuRenderer = gl as any;
        if (typeof gpuRenderer.compute !== 'function') return;
        const safeIntensity = Number.isFinite(intensity) ? THREE.MathUtils.clamp(intensity, 0, 1) : 0;
        mesh.count = Math.floor(count * safeIntensity);
        mesh.position.copy(camera.position);
        deltaUniform.value = Math.min(delta, 0.1);
        gpuRenderer.compute(computeNode);
    });

    if (weather === 'clear') return null;
    return (
        <instancedMesh ref={meshRef} args={[undefined, material, count]} frustumCulled={false}>
            <boxGeometry args={isSnow ? [0.12, 0.12, 0.12] : [0.015, 0.55, 0.015]} />
        </instancedMesh>
    );
}
