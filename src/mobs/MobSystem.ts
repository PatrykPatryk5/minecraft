/**
 * Mob System — Entity management for AI mobs
 *
 * Handles spawning, updating, despawning, and combat for all mobs.
 * Mob types: Zombie, Skeleton, Creeper (hostile) | Pig, Cow, Sheep (passive)
 *
 * Spawning rules (simplified Minecraft):
 *   - Hostiles: spawn at night or in dark areas, 24-128 blocks from player
 *   - Passives: spawn on grass in daylight, 24-80 blocks from player
 *   - Max 30 mobs total, despawn beyond 128 blocks
 */

import useGameStore, { type Dimension } from '../store/gameStore';
import { BLOCK_DATA, BlockType } from '../core/blockTypes';
import { emitEngineEvent } from '../core/engineEvents';
import { playSound } from '../audio/sounds';
import { getNextStep, isSolid } from './pathfinding';
import { MAX_HEIGHT } from '../core/terrainGen';

// ─── Types ──────────────────────────────────────────────
export type MobType = 'zombie' | 'skeleton' | 'creeper' | 'pig' | 'cow' | 'sheep'
    | 'enderman' | 'spider' | 'blaze' | 'chicken' | 'wolf' | 'villager' | 'iron_golem'
    | 'witch' | 'pillager' | 'polar_bear' | 'fox' | 'bee' | 'slime' | 'rabbit'
    | 'axolotl' | 'panda' | 'llama' | 'turtle' | 'goat' | 'horse' | 'camel' | 'frog' | 'dolphin' | 'mooshroom' | 'parrot'
    | 'cat' | 'squid' | 'bat' | 'ocelot' | 'husk' | 'stray' | 'phantom' | 'allay' | 'warden';

export interface Mob {
    id: number;
    type: MobType;
    dimension: Dimension;
    eggLayTimer: number;
    pos: [number, number, number];
    vel: [number, number, number];
    knockback: [number, number, number];
    health: number;
    maxHealth: number;
    rotation: number; // Y rotation in radians
    target: [number, number, number] | null;
    state: 'idle' | 'wander' | 'chase' | 'attack' | 'flee' | 'fuse';
    lastAttackTime: number;
    fuseTimer: number; // For creeper
    hurtTimer: number; // Red flash
    despawnTimer: number;
}

export const MOB_STATS: Record<MobType, { health: number; speed: number; damage: number; hostile: boolean; color: string; dimension?: string }> = {
    zombie: { health: 20, speed: 1.8, damage: 3, hostile: true, color: '#4a7a3d' },
    skeleton: { health: 20, speed: 2.0, damage: 3, hostile: true, color: '#c8c8c8' },
    creeper: { health: 20, speed: 1.5, damage: 0, hostile: true, color: '#3eb049' },
    spider: { health: 16, speed: 2.5, damage: 2, hostile: true, color: '#3d3020' },
    enderman: { health: 40, speed: 3.0, damage: 7, hostile: false, color: '#1a1a2e', dimension: 'end' },
    blaze: { health: 20, speed: 1.5, damage: 5, hostile: true, color: '#ff8800', dimension: 'nether' },
    pig: { health: 10, speed: 1.2, damage: 0, hostile: false, color: '#f0a0a0' },
    cow: { health: 10, speed: 1.0, damage: 0, hostile: false, color: '#6b3d1f' },
    sheep: { health: 8, speed: 1.3, damage: 0, hostile: false, color: '#e8e8e8' },
    chicken: { health: 4, speed: 1.5, damage: 0, hostile: false, color: '#f5f5f0' },
    wolf: { health: 8, speed: 2.2, damage: 4, hostile: false, color: '#d0d0d0' },
    villager: { health: 20, speed: 1.1, damage: 0, hostile: false, color: '#9c6c46' },
    iron_golem: { health: 100, speed: 0.9, damage: 12, hostile: false, color: '#d8d4cc' },
    witch: { health: 26, speed: 1.4, damage: 4, hostile: true, color: '#4d2b66' },
    pillager: { health: 24, speed: 1.9, damage: 4, hostile: true, color: '#5c5f63' },
    polar_bear: { health: 30, speed: 1.6, damage: 6, hostile: false, color: '#f2f2f2' },
    fox: { health: 10, speed: 2.6, damage: 2, hostile: false, color: '#d86a24' },
    bee: { health: 10, speed: 2.0, damage: 2, hostile: false, color: '#f2c12e' },
    slime: { health: 16, speed: 1.5, damage: 3, hostile: true, color: '#58c94b' },
    rabbit: { health: 3, speed: 2.8, damage: 0, hostile: false, color: '#c4a882' },
    axolotl: { health: 14, speed: 1.4, damage: 2, hostile: false, color: '#f5a3c7' },
    panda: { health: 20, speed: 1.1, damage: 4, hostile: false, color: '#f2f2f2' },
    llama: { health: 22, speed: 1.5, damage: 1, hostile: false, color: '#d8c39e' },
    turtle: { health: 30, speed: 0.7, damage: 0, hostile: false, color: '#3b8c4e' },
    goat: { health: 10, speed: 2.1, damage: 2, hostile: false, color: '#e8e4da' },
    horse: { health: 24, speed: 3.1, damage: 0, hostile: false, color: '#8f5f3a' },
    camel: { health: 32, speed: 2.2, damage: 0, hostile: false, color: '#cca466' },
    frog: { health: 10, speed: 1.6, damage: 0, hostile: false, color: '#c4833e' },
    dolphin: { health: 10, speed: 2.8, damage: 3, hostile: false, color: '#7c9cb8' },
    mooshroom: { health: 10, speed: 1.0, damage: 0, hostile: false, color: '#a32c2c' },
    parrot: { health: 6, speed: 2.2, damage: 0, hostile: false, color: '#d93829' },
    cat: { health: 10, speed: 2.3, damage: 0, hostile: false, color: '#d9a45b' },
    squid: { health: 10, speed: 1.4, damage: 0, hostile: false, color: '#2b4a6f' },
    bat: { health: 6, speed: 2.5, damage: 0, hostile: false, color: '#4c3e32' },
    ocelot: { health: 10, speed: 2.8, damage: 0, hostile: false, color: '#d8a64e' },
    husk: { health: 20, speed: 1.9, damage: 4, hostile: true, color: '#9c8a66' },
    stray: { health: 20, speed: 2.0, damage: 4, hostile: true, color: '#7c96a3' },
    phantom: { health: 20, speed: 2.9, damage: 6, hostile: true, color: '#394661' },
    allay: { health: 20, speed: 2.3, damage: 0, hostile: false, color: '#5ec9f0' },
    warden: { health: 500, speed: 1.7, damage: 15, hostile: true, color: '#14333d' },
};

// ─── Constants ──────────────────────────────────────────
const MAX_MOBS = 30;
const SPAWN_RADIUS_MIN = 24;
const SPAWN_RADIUS_MAX = 80;
const DESPAWN_DISTANCE = 128;
const HOSTILE_DETECT_RANGE = 16;
const ATTACK_RANGE = 2.0;
const ATTACK_COOLDOWN = 1000; // ms
const MOB_MELEE_RANGE = 3;
const CREEPER_FUSE_TIME = 2000; // ms
const CREEPER_EXPLODE_RADIUS = 3;
const GRAVITY = -28;
const MOB_HITBOXES: Record<MobType, { height: number; radius: number }> = {
    zombie: { height: 1.8, radius: 0.36 },
    skeleton: { height: 1.8, radius: 0.3 },
    creeper: { height: 1.7, radius: 0.36 },
    spider: { height: 0.65, radius: 0.48 },
    enderman: { height: 2.6, radius: 0.36 },
    blaze: { height: 1.7, radius: 0.42 },
    pig: { height: 0.95, radius: 0.42 },
    cow: { height: 1.25, radius: 0.46 },
    sheep: { height: 1.15, radius: 0.42 },
    chicken: { height: 0.75, radius: 0.25 },
    wolf: { height: 0.75, radius: 0.35 },
    villager: { height: 1.95, radius: 0.34 },
    iron_golem: { height: 2.7, radius: 0.65 },
    witch: { height: 1.95, radius: 0.34 },
    pillager: { height: 1.95, radius: 0.34 },
    polar_bear: { height: 1.4, radius: 0.65 },
    fox: { height: 0.65, radius: 0.32 },
    bee: { height: 0.55, radius: 0.28 },
    slime: { height: 1.0, radius: 0.52 },
    rabbit: { height: 0.5, radius: 0.24 },
    axolotl: { height: 0.42, radius: 0.34 },
    panda: { height: 1.25, radius: 0.62 },
    llama: { height: 1.85, radius: 0.48 },
    turtle: { height: 0.45, radius: 0.55 },
    goat: { height: 1.25, radius: 0.40 },
    horse: { height: 1.75, radius: 0.56 },
    camel: { height: 2.25, radius: 0.72 },
    frog: { height: 0.42, radius: 0.30 },
    dolphin: { height: 0.65, radius: 0.45 },
    mooshroom: { height: 1.25, radius: 0.46 },
    parrot: { height: 0.72, radius: 0.25 },
    cat: { height: 0.60, radius: 0.30 },
    squid: { height: 0.90, radius: 0.42 },
    bat: { height: 0.45, radius: 0.25 },
    ocelot: { height: 0.62, radius: 0.30 },
    husk: { height: 1.8, radius: 0.36 },
    stray: { height: 1.8, radius: 0.32 },
    phantom: { height: 0.55, radius: 0.52 },
    allay: { height: 0.65, radius: 0.25 },
    warden: { height: 2.9, radius: 0.55 },
};

let nextMobId = 1;
let lastSpawnCheck = 0;
const SPAWN_INTERVAL = 1000;

// ─── Core Functions ─────────────────────────────────────

/** Create a new mob at position */
export function spawnMob(type: MobType, x: number, y: number, z: number): Mob {
    const stats = MOB_STATS[type];
    const dimension = useGameStore.getState().dimension;
    const mob: Mob = {
        id: nextMobId++,
        type,
        dimension,
        eggLayTimer: type === 'chicken' ? 45 + Math.random() * 45 : 0,
        pos: [x, y, z],
        vel: [0, 0, 0],
        knockback: [0, 0, 0],
        health: stats.health,
        maxHealth: stats.health,
        rotation: Math.random() * Math.PI * 2,
        target: null,
        state: 'idle',
        lastAttackTime: 0,
        fuseTimer: 0,
        hurtTimer: 0,
        despawnTimer: 0,
    };
    emitEngineEvent('mob:spawned', { id: mob.id, type: mob.type });
    return mob;
}

/** Main update loop — call from useFrame or game tick */
export function updateMobs(delta: number): void {
    const s = useGameStore.getState();
    const mobs = [...s.mobs];
    const playerPos = s.playerPos;
    const now = Date.now();
    let changed = false;

    let activeMobCount = mobs.reduce(
        (count, mob) => count + ((mob.dimension ?? 'overworld') === s.dimension ? 1 : 0),
        0,
    );

    // Spawn check
    if (now - lastSpawnCheck > SPAWN_INTERVAL && activeMobCount < MAX_MOBS) {
        lastSpawnCheck = now;

        // Multiple pack attempts per check
        for (let attempt = 0; attempt < 2; attempt++) {
            // Pack spawning: try to spawn 2-6 mobs in a flock
            const packSize = 2 + Math.floor(Math.random() * 5);
            for (let p = 0; p < packSize; p++) {
                if (activeMobCount >= MAX_MOBS) break;
                const newMob = trySpawnMob(playerPos, s.dayTime);
                if (newMob) {
                    mobs.push(newMob);
                    activeMobCount++;
                    changed = true;
                }
            }
        }
    }

    // Update each mob
    for (let i = mobs.length - 1; i >= 0; i--) {
        const mob = mobs[i]; // No need to spread yet
        if ((mob.dimension ?? 'overworld') !== s.dimension) continue;
        const stats = MOB_STATS[mob.type as MobType];

        // Distance to player
        const dx = playerPos[0] - mob.pos[0];
        const dy = playerPos[1] - mob.pos[1];
        const dz = playerPos[2] - mob.pos[2];
        const distSq = dx * dx + dy * dy + dz * dz;
        const dist = Math.sqrt(distSq);

        // Despawn if too far
        if (dist > DESPAWN_DISTANCE) {
            mobs.splice(i, 1);
            changed = true;
            continue;
        }

        // AI Throttling: Skip expensive logic for distant mobs
        // Update at 20Hz if near, progressively slower if far
        const updateInterval = dist < 24 ? 1 : dist < 64 ? 3 : 6;
        if ((mob.id + Math.floor(now / 50)) % updateInterval !== 0) {
            // Still process basic physics/movement for smoothness? 
            // Actually, better to just skip if not processing AI
            // But we need to update hurtTimer etc.
            if (mob.hurtTimer > 0) mob.hurtTimer -= delta * 1000;
            continue;
        }

        const mobCopy = {
            ...mob,
            pos: [...mob.pos] as [number, number, number],
            vel: [...mob.vel] as [number, number, number],
            knockback: [...(mob.knockback || [0, 0, 0])] as [number, number, number],
        }; // Copy mutable vectors only on AI update ticks.
        // Horizontal movement is integrated directly below. Keep velocity in
        // sync with that movement so the renderer can animate legs and face mobs
        // toward their real travel direction instead of seeing a permanent zero.
        mobCopy.vel[0] = 0;
        mobCopy.vel[2] = 0;

        // Update hurt timer
        if (mobCopy.hurtTimer > 0) {
            mobCopy.hurtTimer -= delta * 1000;
            // Enderman teleport when hit
            if (mobCopy.type === 'enderman' && Math.random() < 0.1) {
                teleportMob(mobCopy);
            }
        }

        // Sunlight burning (Zombie, Skeleton)
        if ((mobCopy.type === 'zombie' || mobCopy.type === 'skeleton') && s.dayTime > 0.25 && s.dayTime < 0.75) {
            const bx = Math.floor(mobCopy.pos[0]);
            const bz = Math.floor(mobCopy.pos[2]);
            const by = Math.floor(mobCopy.pos[1]);
            const groundY = getGroundLevel(bx, bz, s);
            if (by >= groundY) {
                mobCopy.health -= (delta * updateInterval) * 2;
                if (mobCopy.hurtTimer <= 0) {
                    mobCopy.hurtTimer = 500;
                    playSound('hurt', mobCopy.pos);
                }
            }
        }

        // Soft crowd separation so mobs spread naturally instead of stacking inside one block
        if (mobCopy.state === 'chase' || mobCopy.state === 'wander') {
            let sepX = 0;
            let sepZ = 0;
            for (let j = 0; j < mobs.length; j++) {
                if (j === i) continue;
                const other = mobs[j];
                const ox = mobCopy.pos[0] - other.pos[0];
                const oz = mobCopy.pos[2] - other.pos[2];
                const dSq = ox * ox + oz * oz;
                if (dSq > 0.0001 && dSq < 0.85) {
                    const inv = 1 / Math.sqrt(dSq);
                    sepX += ox * inv * (1 - dSq);
                    sepZ += oz * inv * (1 - dSq);
                }
            }
            if (sepX !== 0 || sepZ !== 0) {
                mobCopy.pos[0] += sepX * delta * 1.4;
                mobCopy.pos[2] += sepZ * delta * 1.4;
            }
        }

        // Environmental Damage (Fire, Lava, Magma, Campfire)
        const mx = Math.floor(mobCopy.pos[0]);
        const my = Math.floor(mobCopy.pos[1]);
        const mz = Math.floor(mobCopy.pos[2]);
        const curBlock = s.getBlock(mx, Math.floor(mobCopy.pos[1] + 0.1), mz);
        const legBlock = s.getBlock(mx, my, mz);
        const blockBelow = s.getBlock(mx, Math.floor(mobCopy.pos[1] - 0.1), mz);

        const inLava = curBlock === BlockType.LAVA || legBlock === BlockType.LAVA;
        const inFire = curBlock === BlockType.FIRE || legBlock === BlockType.FIRE;
        const onMagma = blockBelow === BlockType.MAGMA_BLOCK;
        const onCampfire = blockBelow === BlockType.CAMPFIRE;
        const onHotBlock = onMagma || onCampfire;

        if (mobCopy.type === 'chicken') {
            mobCopy.eggLayTimer = (mobCopy.eggLayTimer ?? 45 + Math.random() * 45) - delta * updateInterval;
            if (mobCopy.eggLayTimer <= 0) {
                s.addDroppedItem(
                    BlockType.EGG,
                    [mobCopy.pos[0], mobCopy.pos[1] + 0.2, mobCopy.pos[2]],
                    [(Math.random() - 0.5) * 0.2, 0.25, (Math.random() - 0.5) * 0.2],
                );
                mobCopy.eggLayTimer = 45 + Math.random() * 45;
            }
        }

        if (mobCopy.type !== 'blaze') { // Blazes are immune to fire/lava
            if (inLava || inFire || onHotBlock) {
                const dmgRate = inLava ? 4 : 2;
                mobCopy.health -= (delta * updateInterval) * dmgRate;
                if (mobCopy.hurtTimer <= 0) {
                    mobCopy.hurtTimer = 500;
                    playSound('hurt', mobCopy.pos);
                }
                // Slow down in lava
                if (inLava) {
                    mobCopy.vel[0] *= 0.8;
                    mobCopy.vel[2] *= 0.8;
                }
            }
        }

        // AI State Machine
        if (stats.hostile) {
            // Hostile AI
            if (dist < HOSTILE_DETECT_RANGE) {
                mobCopy.target = [...playerPos];
                mobCopy.state = 'chase';

                // Skeleton & Pillager ranged behavior
                if (mobCopy.type === 'skeleton' || mobCopy.type === 'pillager') {
                    const cooldown = mobCopy.type === 'pillager' ? 1800 : 2000;
                    const range = mobCopy.type === 'pillager' ? 14 : 12;
                    if (dist < range && dist > 2 && now - mobCopy.lastAttackTime > cooldown) {
                        const msg = mobCopy.type === 'pillager'
                            ? `Zostałeś trafiony bełtem z kuszy Pillagera!`
                            : `Zostałeś zastrzelony przez szkieleta!`;
                        s.takeDamage(stats.damage, { source: msg });
                        mobCopy.lastAttackTime = now;
                        playSound(mobCopy.type === 'pillager' ? 'crossbow' : 'bow', mobCopy.pos);
                    }
                    if (dist < 8) {
                        mobCopy.state = 'flee';
                        mobCopy.target = [mobCopy.pos[0] - dx, mobCopy.pos[1], mobCopy.pos[2] - dz];
                    }
                }
                // Witch potion-throwing & self-heal behavior
                if (mobCopy.type === 'witch') {
                    if (mobCopy.health < mobCopy.maxHealth * 0.5 && Math.random() < 0.02) {
                        mobCopy.health = Math.min(mobCopy.maxHealth, mobCopy.health + 4);
                        changed = true;
                    } else if (dist < 10 && now - mobCopy.lastAttackTime > 2600) {
                        s.takeDamage(stats.damage, { source: `Wiedźma rzuciła w Ciebie miksturą!` });
                        mobCopy.lastAttackTime = now;
                        playSound('witch_laugh', mobCopy.pos);
                    }
                }
            } else {
                mobCopy.target = null;
                if (mobCopy.state === 'fuse') {
                    mobCopy.state = 'idle';
                    mobCopy.fuseTimer = 0;
                } else if (mobCopy.state === 'chase') {
                    mobCopy.state = 'wander';
                }
            }

            // Creeper special behavior
            if (mobCopy.type === 'creeper' && dist < ATTACK_RANGE + 1) {
                mobCopy.state = 'fuse';
                mobCopy.fuseTimer += delta * updateInterval * 1000;
                if (mobCopy.fuseTimer >= CREEPER_FUSE_TIME) {
                    creeperExplode(mobCopy, mobs);
                    mobs.splice(i, 1);
                    changed = true;
                    continue;
                }
            } else if (mobCopy.type === 'creeper') {
                mobCopy.fuseTimer = Math.max(0, mobCopy.fuseTimer - delta * updateInterval * 500); // Defuse
            }

            // Blaze special behavior
            if (mobCopy.type === 'blaze' && dist < 15 && now - mobCopy.lastAttackTime > 2000) {
                s.takeDamage(stats.damage, { source: `Spłonąłeś od kuli ognia blaza!` });
                mobCopy.lastAttackTime = now;
                playSound('fireball');
            }

            // Attack (melee)
            if (mobCopy.type !== 'creeper' && mobCopy.type !== 'blaze' && dist < ATTACK_RANGE && now - mobCopy.lastAttackTime > ATTACK_COOLDOWN) {
                mobCopy.state = 'attack';
                mobCopy.lastAttackTime = now;
                s.takeDamage(stats.damage, { source: mobCopy.type });
                playSound('hurt');
            }
        } else {
            // Iron Golem protector AI: actively seeks & attacks nearby hostile mobs
            if (mobCopy.type === 'iron_golem') {
                let nearestHostile: Mob | null = null;
                let nearestDistSq = 14 * 14;
                for (let j = 0; j < mobs.length; j++) {
                    if (j === i) continue;
                    const other: Mob = mobs[j];
                    if (!MOB_STATS[other.type]?.hostile) continue;
                    const hdx = other.pos[0] - mobCopy.pos[0];
                    const hdz = other.pos[2] - mobCopy.pos[2];
                    const dSq = hdx * hdx + hdz * hdz;
                    if (dSq < nearestDistSq) {
                        nearestDistSq = dSq;
                        nearestHostile = other;
                    }
                }
                if (nearestHostile) {
                    mobCopy.target = [...nearestHostile.pos];
                    mobCopy.state = 'chase';
                    if (nearestDistSq < 2.6 * 2.6 && now - mobCopy.lastAttackTime > 1100) {
                        mobCopy.lastAttackTime = now;
                        mobCopy.state = 'attack';
                        nearestHostile.health -= stats.damage;
                        nearestHostile.hurtTimer = 250;
                        nearestHostile.knockback = [
                            (nearestHostile.pos[0] - mobCopy.pos[0]) * 3,
                            7.5,
                            (nearestHostile.pos[2] - mobCopy.pos[2]) * 3,
                        ];
                        playSound('golem_hit', mobCopy.pos);
                        changed = true;
                    }
                }
            }
            // Villager AI: flee from nearby hostile mobs + occasional authentic murmur
            if (mobCopy.type === 'villager') {
                if (dist < 10 && Math.random() < 0.004 * updateInterval) {
                    playSound('villager_hmm', mobCopy.pos);
                }
                for (let j = 0; j < mobs.length; j++) {
                    if (j === i) continue;
                    const other: Mob = mobs[j];
                    if (!MOB_STATS[other.type]?.hostile) continue;
                    const hdx = mobCopy.pos[0] - other.pos[0];
                    const hdz = mobCopy.pos[2] - other.pos[2];
                    if (hdx * hdx + hdz * hdz < 10 * 10) {
                        mobCopy.state = 'flee';
                        mobCopy.target = [mobCopy.pos[0] + hdx, mobCopy.pos[1], mobCopy.pos[2] + hdz];
                        break;
                    }
                }
            }

            // Passive/Neutral AI
            if ((mobCopy.type === 'wolf' || mobCopy.type === 'polar_bear') && mobCopy.hurtTimer > 0) {
                mobCopy.target = [...playerPos];
                mobCopy.state = 'chase';
                if (dist < ATTACK_RANGE && now - mobCopy.lastAttackTime > ATTACK_COOLDOWN) {
                    s.takeDamage(stats.damage, { source: mobCopy.type });
                    mobCopy.lastAttackTime = now;
                    playSound('hurt');
                }
            } else if (mobCopy.state === 'idle' && Math.random() < 0.01 * updateInterval) {
                mobCopy.state = 'wander';
                mobCopy.target = [
                    mobCopy.pos[0] + (Math.random() - 0.5) * 10,
                    mobCopy.pos[1],
                    mobCopy.pos[2] + (Math.random() - 0.5) * 10,
                ];
            }

            // Flee when hurt
            if (mobCopy.hurtTimer > 0 && mobCopy.type !== 'wolf' && mobCopy.state !== 'flee') {
                mobCopy.state = 'flee';
                mobCopy.target = [mobCopy.pos[0] - dx * 2, mobCopy.pos[1], mobCopy.pos[2] - dz * 2];
            }
        }

        // Movement & Pathfinding
        if (mobCopy.target && (mobCopy.state === 'chase' || mobCopy.state === 'wander' || mobCopy.state === 'flee')) {
            const tdx = mobCopy.target[0] - mobCopy.pos[0];
            const tdz = mobCopy.target[2] - mobCopy.pos[2];
            const tDist = Math.sqrt(tdx * tdx + tdz * tdz);

            if (tDist > 0.5) {
                const movementSpeed = stats.speed * (inLava ? 0.35 : 1);
                const stepDistance = movementSpeed * delta * updateInterval;
                const next = getNextStep(mobCopy.pos[0], mobCopy.pos[1], mobCopy.pos[2], mobCopy.target[0], mobCopy.target[1], mobCopy.target[2]);

                // A null path means the route is blocked (unless the target is
                // in this same voxel). Never fall back to moving in a straight
                // line through the obstacle.
                let nx = mobCopy.target[0], nz = mobCopy.target[2], shouldJump = false;
                if (next) {
                    nx = next.x;
                    nz = next.z;
                    shouldJump = next.jump;
                } else if (Math.floor(mobCopy.target[0]) !== Math.floor(mobCopy.pos[0]) ||
                    Math.floor(mobCopy.target[2]) !== Math.floor(mobCopy.pos[2])) {
                    nx = mobCopy.pos[0];
                    nz = mobCopy.pos[2];
                }

                const ndx = nx - mobCopy.pos[0], ndz = nz - mobCopy.pos[2];
                const nDist = Math.sqrt(ndx * ndx + ndz * ndz);

                if (next && nDist > 0.1 || !next &&
                    Math.floor(mobCopy.target[0]) === Math.floor(mobCopy.pos[0]) &&
                    Math.floor(mobCopy.target[2]) === Math.floor(mobCopy.pos[2]) && nDist > 0.1) {
                    const moveX = ndx / nDist;
                    const moveZ = ndz / nDist;
                    mobCopy.pos[0] += moveX * stepDistance;
                    mobCopy.pos[2] += moveZ * stepDistance;
                    mobCopy.vel[0] = moveX * movementSpeed;
                    mobCopy.vel[2] = moveZ * movementSpeed;
                    mobCopy.rotation = Math.atan2(ndx, ndz);
                }

                if (shouldJump && mobCopy.vel[1] === 0) {
                    mobCopy.vel[1] = 6.5;
                } else if (!next && (Math.floor(mobCopy.target[0]) !== Math.floor(mobCopy.pos[0]) ||
                    Math.floor(mobCopy.target[2]) !== Math.floor(mobCopy.pos[2]))) {
                    const forwardBlock = getGroundLevel(mobCopy.pos[0] + (tdx / tDist) * 0.5, mobCopy.pos[2] + (tdz / tDist) * 0.5, s);
                    if (forwardBlock > mobCopy.pos[1] && forwardBlock < mobCopy.pos[1] + 1.2 && mobCopy.vel[1] === 0) {
                        mobCopy.vel[1] = 5.5;
                    }
                }
            } else if (mobCopy.state === 'wander') {
                mobCopy.state = 'idle';
                mobCopy.target = null;
            }
        }

        // Integrate attack impulses separately from path steering, then damp them
        // over time. This keeps AI movement from overwriting combat knockback.
        const impulseTime = delta * updateInterval;
        if (Math.abs(mobCopy.knockback[0]) > 0.001 || Math.abs(mobCopy.knockback[2]) > 0.001) {
            const nextX = mobCopy.pos[0] + mobCopy.knockback[0] * impulseTime;
            const nextZ = mobCopy.pos[2] + mobCopy.knockback[2] * impulseTime;
            const feetY = Math.floor(mobCopy.pos[1]);
            const blockedX = isSolid(Math.floor(nextX), feetY, Math.floor(mobCopy.pos[2])) ||
                isSolid(Math.floor(nextX), feetY + 1, Math.floor(mobCopy.pos[2]));
            const blockedZ = isSolid(Math.floor(mobCopy.pos[0]), feetY, Math.floor(nextZ)) ||
                isSolid(Math.floor(mobCopy.pos[0]), feetY + 1, Math.floor(nextZ));
            if (!blockedX) mobCopy.pos[0] = nextX;
            else mobCopy.knockback[0] = 0;
            if (!blockedZ) mobCopy.pos[2] = nextZ;
            else mobCopy.knockback[2] = 0;

            const damping = Math.exp(-9 * impulseTime);
            mobCopy.knockback[0] *= damping;
            mobCopy.knockback[2] *= damping;
            if (Math.abs(mobCopy.knockback[0]) < 0.05) mobCopy.knockback[0] = 0;
            if (Math.abs(mobCopy.knockback[2]) < 0.05) mobCopy.knockback[2] = 0;
        }

        // Spider wall climbing
        if (mobCopy.type === 'spider' && mobCopy.state === 'chase') {
            const wallCheck = s.getBlock(Math.floor(mobCopy.pos[0] + Math.sin(mobCopy.rotation) * 0.6), Math.floor(mobCopy.pos[1] + 0.5), Math.floor(mobCopy.pos[2] + Math.cos(mobCopy.rotation) * 0.6));
            if (wallCheck) {
                mobCopy.vel[1] = 4 * delta * updateInterval;
                mobCopy.pos[1] += mobCopy.vel[1];
            }
        }

        // Gravity
        const bx = Math.floor(mobCopy.pos[0]);
        const bz = Math.floor(mobCopy.pos[2]);
        const hasGround = isSolid(bx, Math.floor(mobCopy.pos[1] - 0.1), bz);

        if (!hasGround) {
            mobCopy.vel[1] += GRAVITY * delta * updateInterval;
            mobCopy.pos[1] += mobCopy.vel[1] * delta * updateInterval;
            if (mobCopy.vel[1] > 0 && isSolid(bx, Math.floor(mobCopy.pos[1] + 1.8), bz)) mobCopy.vel[1] = 0;
            if (mobCopy.vel[1] < 0 && isSolid(bx, Math.floor(mobCopy.pos[1]), bz)) {
                mobCopy.pos[1] = Math.floor(mobCopy.pos[1]) + 1;
                mobCopy.vel[1] = 0;
            }
        } else {
            if (mobCopy.vel[1] < 0) {
                mobCopy.vel[1] = 0;
                mobCopy.pos[1] = Math.floor(mobCopy.pos[1] - 0.1) + 1;
            } else if (mobCopy.vel[1] > 0) {
                mobCopy.pos[1] += mobCopy.vel[1] * delta * updateInterval;
                mobCopy.vel[1] += GRAVITY * delta * updateInterval;
            }
        }

        // Remove dead mobs
        if (mobCopy.health <= 0) {
            mobs.splice(i, 1);
            changed = true;
            const [mx, my, mz] = mobCopy.pos;

            // Drop items as world entities with random velocity (like real Minecraft)
            const dropVel = (): [number, number, number] => [
                (Math.random() - 0.5) * 0.3,
                0.3 + Math.random() * 0.2,
                (Math.random() - 0.5) * 0.3,
            ];

            if (mobCopy.type === 'cow') {
                const count = 1 + Math.floor(Math.random() * 3);
                for (let i = 0; i < count; i++) {
                    s.addDroppedItem(BlockType.BEEF_RAW, [mx + i * 0.1, my + 0.5, mz], dropVel());
                }
                const leatherCount = Math.floor(Math.random() * 3);
                for (let i = 0; i < leatherCount; i++) {
                    s.addDroppedItem(BlockType.LEATHER, [mx + i * 0.1, my + 0.5, mz], dropVel());
                }
            }
            if (mobCopy.type === 'pig') {
                const count = 1 + Math.floor(Math.random() * 3);
                for (let i = 0; i < count; i++) {
                    s.addDroppedItem(BlockType.PORKCHOP_RAW, [mx + i * 0.1, my + 0.5, mz], dropVel());
                }
            }
            if (mobCopy.type === 'sheep') {
                const muttonCount = 1 + Math.floor(Math.random() * 2);
                s.addDroppedItem(BlockType.WOOL_WHITE, [mx, my + 0.5, mz], dropVel());
                for (let i = 0; i < muttonCount; i++) {
                    s.addDroppedItem(BlockType.MUTTON_RAW, [mx + i * 0.1, my + 0.5, mz], dropVel());
                }
            }
            if (mobCopy.type === 'chicken') {
                s.addDroppedItem(BlockType.CHICKEN_RAW, [mx, my + 0.5, mz], dropVel());
                if (Math.random() < 0.3) s.addDroppedItem(BlockType.FEATHER, [mx, my + 0.5, mz], dropVel());
            }
            if (mobCopy.type === 'zombie') {
                if (Math.random() < 0.25) s.addDroppedItem(BlockType.LEATHER, [mx, my + 0.5, mz], dropVel());
                if (Math.random() < 0.05) s.addDroppedItem(BlockType.IRON_INGOT, [mx, my + 0.5, mz], dropVel());
            }
            if (mobCopy.type === 'skeleton') {
                const bones = 1 + Math.floor(Math.random() * 2);
                const arrows = 1 + Math.floor(Math.random() * 3);
                for (let b = 0; b < bones; b++) s.addDroppedItem(BlockType.BONE, [mx + b * 0.1, my + 0.5, mz], dropVel());
                for (let a = 0; a < arrows; a++) s.addDroppedItem(BlockType.ARROW, [mx + a * 0.1, my + 0.5, mz], dropVel());
            }
            if (mobCopy.type === 'spider') {
                const stringCount = Math.floor(Math.random() * 3);
                for (let i = 0; i < stringCount; i++) {
                    s.addDroppedItem(BlockType.STRING, [mx + i * 0.1, my + 0.5, mz], dropVel());
                }
                if (Math.random() < 1 / 3) {
                    s.addDroppedItem(BlockType.SPIDER_EYE, [mx + 0.2, my + 0.5, mz], dropVel());
                }
            }
            if (mobCopy.type === 'enderman') {
                if (Math.random() < 0.5) s.addDroppedItem(BlockType.ENDER_PEARL, [mx, my + 0.5, mz], dropVel());
            }
            if (mobCopy.type === 'blaze') {
                const count = 1 + Math.floor(Math.random() * 2);
                for (let b = 0; b < count; b++) s.addDroppedItem(BlockType.BLAZE_ROD, [mx + b * 0.1, my + 0.5, mz], dropVel());
            }

            // XP drop (Minecraft-accurate ranges)
            const xpTable: Record<string, [number, number]> = {
                zombie: [5, 5], skeleton: [5, 5], creeper: [5, 5],
                spider: [5, 5], enderman: [5, 5], blaze: [10, 10],
                pig: [1, 3], cow: [1, 3], sheep: [1, 3],
                chicken: [1, 3], wolf: [1, 3],
            };
            const [xpMin, xpMax] = xpTable[mobCopy.type] ?? [1, 3];
            s.addXp(xpMin + Math.floor(Math.random() * (xpMax - xpMin + 1)));
            playSound('pop');
            continue;
        }

        mobs[i] = mobCopy;
        changed = true;
    }

    if (changed) {
        s.setMobs(mobs);
    }
}

/** Damage a mob at the given position (returns true if hit) */
export function attackMob(
    px: number,
    py: number,
    pz: number,
    direction: [number, number, number],
    damage: number,
    maxDistance = MOB_MELEE_RANGE,
): boolean {
    const s = useGameStore.getState();
    const mobs = [...s.mobs];
    const directionLength = Math.hypot(direction[0], direction[1], direction[2]);
    if (directionLength < 1e-6) return false;

    const rayDirection = direction.map((component) => component / directionLength);
    let hitIndex = -1;
    let hitDistance = maxDistance;

    for (let i = 0; i < mobs.length; i++) {
        const mob = mobs[i];
        const hitbox = MOB_HITBOXES[mob.type as MobType];
        const bounds = [
            [mob.pos[0] - hitbox.radius, mob.pos[0] + hitbox.radius],
            [mob.pos[1], mob.pos[1] + hitbox.height],
            [mob.pos[2] - hitbox.radius, mob.pos[2] + hitbox.radius],
        ];
        let near = 0;
        let far = hitDistance;
        let intersects = true;

        for (let axis = 0; axis < 3; axis++) {
            const origin = axis === 0 ? px : axis === 1 ? py : pz;
            const component = rayDirection[axis];
            const [min, max] = bounds[axis];
            if (Math.abs(component) < 1e-8) {
                if (origin < min || origin > max) {
                    intersects = false;
                    break;
                }
                continue;
            }

            const first = (min - origin) / component;
            const second = (max - origin) / component;
            near = Math.max(near, Math.min(first, second));
            far = Math.min(far, Math.max(first, second));
            if (near > far) {
                intersects = false;
                break;
            }
        }

        if (intersects && near <= hitDistance) {
            hitDistance = near;
            hitIndex = i;
        }
    }

    if (hitIndex < 0) return false;

    const mob = mobs[hitIndex];
    const dx = mob.pos[0] - px;
    const dz = mob.pos[2] - pz;
    const horizontalDistance = Math.hypot(dx, dz);
    const updated = { ...mob };
    updated.health -= damage;
    updated.hurtTimer = 500;
    updated.state = 'flee';
    updated.vel = [0, 3, 0];
    const knockbackDirection = horizontalDistance > 1e-6
        ? [dx / horizontalDistance, dz / horizontalDistance] as const
        : [Math.sin(mob.rotation), Math.cos(mob.rotation)] as const;
    updated.knockback = [knockbackDirection[0] * 5, 0, knockbackDirection[1] * 5];
    mobs[hitIndex] = updated;
    s.setMobs(mobs);
    playSound('hurt');
    return true;
}

// ─── Helper Functions ───────────────────────────────────

function trySpawnMob(playerPos: [number, number, number], dayTime: number): Mob | null {
    const isNight = dayTime > 0.75 || dayTime < 0.25;
    const angle = Math.random() * Math.PI * 2;
    const dist = SPAWN_RADIUS_MIN + Math.random() * (SPAWN_RADIUS_MAX - SPAWN_RADIUS_MIN);
    const x = playerPos[0] + Math.cos(angle) * dist;
    const z = playerPos[2] + Math.sin(angle) * dist;

    const s = useGameStore.getState();
    const isNether = s.dimension === 'nether';
    const isEnd = s.dimension === 'end';

    const y = getGroundLevel(x, z, s);
    if (y < 1) return null;

    const cx = Math.floor(x / 16);
    const cz = Math.floor(z / 16);
    if (!s.chunks[`${cx},${cz}`]) return null; // Avoid spawning in unloaded chunks

    const groundBlock = s.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
    const spawnX = Math.floor(x);
    const spawnZ = Math.floor(z);
    const feetBlock = s.getBlock(spawnX, y + 1, spawnZ);
    const headBlock = s.getBlock(spawnX, y + 2, spawnZ);
    const blocksSpawn = (block: number) => block !== BlockType.AIR && !!BLOCK_DATA[block]?.solid;
    const isHazard = (block: number) =>
        block === BlockType.WATER || block === BlockType.LAVA || block === BlockType.FIRE;
    if (!groundBlock || !BLOCK_DATA[groundBlock]?.solid ||
        blocksSpawn(feetBlock) || blocksSpawn(headBlock) ||
        isHazard(feetBlock) || isHazard(headBlock) ||
        groundBlock === BlockType.MAGMA_BLOCK || groundBlock === BlockType.CAMPFIRE) {
        return null;
    }

    // Choose mob type based on time/luck
    let type: MobType = 'pig'; // Default

    if (isEnd) {
        type = 'enderman';
    } else if (isNether) {
        type = 'blaze';
    } else if (isNight) {
        if (groundBlock === BlockType.SAND && Math.random() < 0.45) {
            type = 'husk';
        } else if (groundBlock === BlockType.SNOW && Math.random() < 0.45) {
            type = 'stray';
        } else {
            const rNight = Math.random();
            if (rNight < 0.24) type = 'zombie';
            else if (rNight < 0.42) type = 'skeleton';
            else if (rNight < 0.56) type = 'creeper';
            else if (rNight < 0.70) type = 'spider';
            else if (rNight < 0.80) type = 'pillager';
            else if (rNight < 0.88) type = 'witch';
            else if (rNight < 0.94) type = 'slime';
            else if (rNight < 0.965) type = 'bat';
            else if (rNight < 0.985) type = 'wolf';
            else type = 'enderman';
        }
    } else {
        // Day spawning: Polar Bear on snow, passive mobs + village NPCs on grass
        if (groundBlock === BlockType.SNOW) {
            type = 'polar_bear';
        } else if (groundBlock === BlockType.SAND) {
            const rs = Math.random();
            if (rs < 0.55) type = 'turtle';
            else if (rs < 0.80) type = 'camel';
            else type = 'rabbit';
        } else if (groundBlock !== BlockType.GRASS) {
            return null;
        } else {
            const rDay = Math.random();
            if (rDay < 0.14) type = 'pig';
            else if (rDay < 0.28) type = 'cow';
            else if (rDay < 0.40) type = 'sheep';
            else if (rDay < 0.52) type = 'chicken';
            else if (rDay < 0.62) type = 'horse';
            else if (rDay < 0.70) type = 'wolf';
            else if (rDay < 0.77) type = 'fox';
            else if (rDay < 0.82) type = 'bee';
            else if (rDay < 0.86) type = 'rabbit';
            else if (rDay < 0.88) type = 'goat';
            else if (rDay < 0.91) type = 'axolotl';
            else if (rDay < 0.93) type = 'panda';
            else if (rDay < 0.94) type = 'llama';
            else if (rDay < 0.96) type = 'frog';
            else if (rDay < 0.975) type = 'mooshroom';
            else if (rDay < 0.985) type = 'parrot';
            else if (rDay < 0.990) type = 'cat';
            else if (rDay < 0.994) type = 'ocelot';
            else if (rDay < 0.998) type = 'villager';
            else type = 'iron_golem';
        }
    }

    return spawnMob(type, x, y + 1, z);
}

function teleportMob(mob: Mob) {
    const angle = Math.random() * Math.PI * 2;
    const dist = 8 + Math.random() * 8;
    mob.pos[0] += Math.cos(angle) * dist;
    mob.pos[2] += Math.sin(angle) * dist;
    // Recalculate Y
    const s = useGameStore.getState();
    mob.pos[1] = getGroundLevel(mob.pos[0], mob.pos[2], s) + 1;
    playSound('portal'); // Use portal sound for teleport
}

// ─── Heightmap Cache ────────────
const heightmapCache = new Map<string, { y: number, time: number }>();
const CACHE_TTL = 2000; // 2s

function getGroundLevel(x: number, z: number, s: ReturnType<typeof useGameStore.getState>): number {
    const bx = Math.floor(x);
    const bz = Math.floor(z);
    const key = `${s.worldSeed}:${s.dimension}:${bx},${bz}`;
    const now = Date.now();

    const cached = heightmapCache.get(key);
    if (cached && (now - cached.time < CACHE_TTL)) {
        return cached.y;
    }

    let foundY = 0;
    for (let y = MAX_HEIGHT - 1; y > 0; y--) {
        const block = s.getBlock(bx, y, bz);
        if (block && block !== BlockType.AIR && block !== BlockType.WATER &&
            block !== BlockType.TALL_GRASS && block !== BlockType.FLOWER_RED &&
            block !== BlockType.FLOWER_YELLOW && block !== BlockType.LEAVES &&
            block !== BlockType.OAK_LOG && block !== BlockType.SPRUCE &&
            block !== BlockType.BIRCH_LOG && block !== BlockType.GLASS) {
            foundY = y;
            break;
        }
    }

    heightmapCache.set(key, { y: foundY, time: now });
    // Keep cache size in check
    if (heightmapCache.size > 2000) {
        const firstKey = heightmapCache.keys().next().value;
        if (firstKey) heightmapCache.delete(firstKey);
    }

    return foundY;
}

function creeperExplode(mob: Mob, mobs: Mob[]): void {
    const s = useGameStore.getState();
    const [x, y, z] = mob.pos;
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);

    // Destroy blocks in radius
    for (let dx = -CREEPER_EXPLODE_RADIUS; dx <= CREEPER_EXPLODE_RADIUS; dx++) {
        for (let dy = -CREEPER_EXPLODE_RADIUS; dy <= CREEPER_EXPLODE_RADIUS; dy++) {
            for (let dz = -CREEPER_EXPLODE_RADIUS; dz <= CREEPER_EXPLODE_RADIUS; dz++) {
                const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
                if (dist > CREEPER_EXPLODE_RADIUS) continue;
                if (dist > CREEPER_EXPLODE_RADIUS * 0.5 && Math.random() > 0.5) continue;

                const bx = ix + dx, by = iy + dy, bz = iz + dz;
                if (by < 1) continue;
                const type = s.getBlock(bx, by, bz);
                if (type && type !== BlockType.BEDROCK && type !== BlockType.WATER) {
                    s.removeBlock(bx, by, bz);

                    // Debris Physics: Spawn flying physical blocks (about 30% of broken blocks)
                    if (Math.random() < 0.3) {
                        const vx = (bx - x) * 2 + (Math.random() - 0.5) * 4;
                        const vy = 6 + Math.random() * 5;
                        const vz = (bz - z) * 2 + (Math.random() - 0.5) * 4;
                        s.spawnFallingBlock(type, [bx + 0.5, by + 0.5, bz + 0.5], [vx, vy, vz], true);
                    }
                }
            }
        }
    }

    // Bump affected chunks
    const cx1 = Math.floor((ix - CREEPER_EXPLODE_RADIUS) / 16);
    const cx2 = Math.floor((ix + CREEPER_EXPLODE_RADIUS) / 16);
    const cz1 = Math.floor((iz - CREEPER_EXPLODE_RADIUS) / 16);
    const cz2 = Math.floor((iz + CREEPER_EXPLODE_RADIUS) / 16);
    for (let cx = cx1; cx <= cx2; cx++) {
        for (let cz = cz1; cz <= cz2; cz++) {
            s.bumpVersion(cx, cz);
        }
    }

    // Damage player
    const pdx = s.playerPos[0] - x;
    const pdy = s.playerPos[1] - y;
    const pdz = s.playerPos[2] - z;
    const pDist = Math.sqrt(pdx * pdx + pdy * pdy + pdz * pdz);
    if (pDist < CREEPER_EXPLODE_RADIUS * 2.5) {
        const dmg = Math.round(15 * (1 - pDist / (CREEPER_EXPLODE_RADIUS * 2.5)));
        s.takeDamage(dmg, { source: `Zostałeś wysadzony przez creepera!` });
        playSound('hurt');

        // Knockback player
        const force = Math.max(0, 20 * (1 - pDist / (CREEPER_EXPLODE_RADIUS * 2.5)));
        if (force > 0 && pDist > 0) {
            window.dispatchEvent(new CustomEvent('player-impulse', {
                detail: {
                    x: (pdx / pDist) * force,
                    y: (pdy / pDist) * force + force * 0.4,
                    z: (pdz / pDist) * force
                }
            }));
        }
    }

    // Apply mob damage and impulses to the active simulation list. Committing
    // a separate store snapshot here could be overwritten by updateMobs later
    // in the same tick.
    for (let i = 0; i < mobs.length; i++) {
        const m = mobs[i];
        if (m.id === mob.id || m.health <= 0) continue;
        const mdx = m.pos[0] - x;
        const mdy = m.pos[1] - y;
        const mdz = m.pos[2] - z;
        const mDist = Math.sqrt(mdx * mdx + mdy * mdy + mdz * mdz);
        const blastRadius = CREEPER_EXPLODE_RADIUS * 2.5;
        if (mDist >= blastRadius) continue;

        const falloff = 1 - mDist / blastRadius;
        const force = 20 * falloff;
        const directionX = mDist > 1e-6 ? mdx / mDist : Math.sin(m.rotation);
        const directionY = mDist > 1e-6 ? mdy / mDist : 0;
        const directionZ = mDist > 1e-6 ? mdz / mDist : Math.cos(m.rotation);
        const damage = Math.round(15 * falloff);

        mobs[i] = {
            ...m,
            health: m.health - damage,
            hurtTimer: 500,
            knockback: [
                m.knockback[0] + directionX * force,
                m.knockback[1],
                m.knockback[2] + directionZ * force,
            ],
            vel: [
                m.vel[0],
                m.vel[1] + directionY * force + force * 0.4,
                m.vel[2],
            ],
        };
    }

    // Global event for other physical entities (e.g. dropped items)
    window.dispatchEvent(new CustomEvent('explosion-knockback', {
        detail: { x, y, z, radius: CREEPER_EXPLODE_RADIUS * 2.5, maxForce: 25 }
    }));

    playSound('explode');
}
