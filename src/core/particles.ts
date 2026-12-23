/**
 * Particle System Logic (Core — Zero Allocation)
 *
 * Manages the state of particles independent of React rendering.
 * Respects `settings.particles` ('all' | 'decreased' | 'minimal')
 * and avoids per-particle Vector3 allocations to eliminate GC spikes.
 */

import * as THREE from 'three';
import { BLOCK_DATA } from './blockTypes';
import useGameStore from '../store/gameStore';

export interface Particle {
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    life: number;
    color: THREE.Color;
    size: number;
    rotation: number;
    rotationVelocity: number;
    drag: number;
    active: boolean;
    type: 'block' | 'smoke' | 'spark';
}

export const MAX_PARTICLES = 4000;
export const particles: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    life: 0,
    color: new THREE.Color(),
    size: 0.1,
    rotation: 0,
    rotationVelocity: 0,
    drag: 0.98,
    active: false,
    type: 'block',
}));

let currentParticleIndex = 0;

function getParticleScale(): number {
    const mode = useGameStore.getState().settings.particles;
    if (mode === 'minimal') return 0.2;
    if (mode === 'decreased') return 0.5;
    return 1.0;
}

function scaleCount(base: number): number {
    const s = getParticleScale();
    return Math.max(1, Math.round(base * s));
}

function spawnParticleRaw(
    px: number, py: number, pz: number,
    vx: number, vy: number, vz: number,
    life: number,
    color: string | THREE.Color,
    size: number,
    type: 'block' | 'smoke' | 'spark' = 'block',
    drag = 0.98,
): void {
    const part = particles[currentParticleIndex];
    part.position.set(px, py, pz);
    part.velocity.set(vx, vy, vz);
    part.life = life;
    part.color.set(color);
    part.size = size;
    part.type = type;
    part.drag = drag;
    part.active = true;

    if (type === 'block') {
        part.rotation = Math.random() * Math.PI * 2;
        part.rotationVelocity = (Math.random() - 0.5) * 10;
    } else {
        part.rotation = 0;
        part.rotationVelocity = 0;
    }

    currentParticleIndex = (currentParticleIndex + 1) % MAX_PARTICLES;
}

export function spawnParticle(
    p: THREE.Vector3,
    v: THREE.Vector3,
    life: number,
    color: string | THREE.Color,
    size: number,
    type: 'block' | 'smoke' | 'spark' = 'block',
    drag = 0.98,
): void {
    spawnParticleRaw(p.x, p.y, p.z, v.x, v.y, v.z, life, color, size, type, drag);
}

export function emitBlockBreak(x: number, y: number, z: number, blockType: number): void {
    const data = BLOCK_DATA[blockType];
    if (!data) return;
    const color = data.top ?? data.color;
    const count = scaleCount(12);

    for (let i = 0; i < count; i++) {
        spawnParticleRaw(
            x + 0.5 + (Math.random() - 0.5) * 0.6,
            y + 0.5 + (Math.random() - 0.5) * 0.6,
            z + 0.5 + (Math.random() - 0.5) * 0.6,
            (Math.random() - 0.5) * 3,
            Math.random() * 4 + 2,
            (Math.random() - 0.5) * 3,
            0.6 + Math.random() * 0.4,
            color,
            0.08 + Math.random() * 0.05,
            'block',
            0.96,
        );
    }
}

export function emitSmoke(x: number, y: number, z: number, count = 5): void {
    const n = scaleCount(count);
    for (let i = 0; i < n; i++) {
        spawnParticleRaw(
            x + (Math.random() - 0.5) * 0.4,
            y + (Math.random() - 0.5) * 0.4,
            z + (Math.random() - 0.5) * 0.4,
            (Math.random() - 0.5) * 0.5,
            Math.random() * 1.5 + 0.5,
            (Math.random() - 0.5) * 0.5,
            1.0 + Math.random() * 1.5,
            '#888888',
            0.2 + Math.random() * 0.2,
            'smoke',
            0.99,
        );
    }
}

export function emitSpark(x: number, y: number, z: number, count = 10): void {
    const n = scaleCount(count);
    for (let i = 0; i < n; i++) {
        spawnParticleRaw(
            x, y, z,
            (Math.random() - 0.5) * 5,
            (Math.random() - 0.5) * 5,
            (Math.random() - 0.5) * 5,
            0.3 + Math.random() * 0.4,
            '#ffff00',
            0.05 + Math.random() * 0.05,
            'spark',
            0.92,
        );
    }
}

export function emitExplosion(x: number, y: number, z: number): void {
    const colors = ['#ff4400', '#ff8800', '#cccccc', '#444444', '#ffffff'];
    const count = scaleCount(150);

    for (let i = 0; i < count; i++) {
        const color = colors[Math.floor(Math.random() * colors.length)];
        const speed = Math.random() * 12 + 4;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.random() * Math.PI;
        const sinPhi = Math.sin(phi);

        spawnParticleRaw(
            x, y, z,
            sinPhi * Math.cos(theta) * speed,
            sinPhi * Math.sin(theta) * speed,
            Math.cos(phi) * speed,
            1.0 + Math.random() * 2.5,
            color,
            0.2 + Math.random() * 0.5,
            Math.random() > 0.3 ? 'smoke' : 'block',
            0.94,
        );
    }

    emitSpark(x, y, z, 40);
}

/** Landing dust — spawned when player hits ground */
export function emitLandingDust(x: number, y: number, z: number, blockType: number): void {
    const data = BLOCK_DATA[blockType];
    if (!data) return;
    const color = data.top ?? data.color ?? '#888888';
    const count = scaleCount(8);
    for (let i = 0; i < count; i++) {
        spawnParticleRaw(
            x + (Math.random() - 0.5) * 0.6,
            y + 0.05,
            z + (Math.random() - 0.5) * 0.6,
            (Math.random() - 0.5) * 1.5,
            Math.random() * 0.8 + 0.2,
            (Math.random() - 0.5) * 1.5,
            0.4 + Math.random() * 0.3,
            color,
            0.06 + Math.random() * 0.04,
            'block',
            0.93,
        );
    }
}

/** XP orb glitter — green sparkles on XP collect */
export function emitXPOrb(x: number, y: number, z: number): void {
    const count = scaleCount(8);
    for (let i = 0; i < count; i++) {
        spawnParticleRaw(
            x + (Math.random() - 0.5) * 0.4,
            y + Math.random() * 0.5,
            z + (Math.random() - 0.5) * 0.4,
            (Math.random() - 0.5) * 1.5,
            Math.random() * 2 + 1,
            (Math.random() - 0.5) * 1.5,
            0.5 + Math.random() * 0.5,
            Math.random() > 0.5 ? '#55ff55' : '#00cc00',
            0.06 + Math.random() * 0.04,
            'spark',
            0.94,
        );
    }
}

/** Water splash — blue droplets when hitting water surface */
export function emitWaterSplash(x: number, y: number, z: number): void {
    const count = scaleCount(12);
    for (let i = 0; i < count; i++) {
        spawnParticleRaw(
            x + (Math.random() - 0.5) * 0.5,
            y,
            z + (Math.random() - 0.5) * 0.5,
            (Math.random() - 0.5) * 3,
            Math.random() * 4 + 1,
            (Math.random() - 0.5) * 3,
            0.4 + Math.random() * 0.3,
            '#3399ff',
            0.05 + Math.random() * 0.04,
            'block',
            0.92,
        );
    }
}
