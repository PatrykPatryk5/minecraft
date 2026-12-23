/**
 * Lava System — Spreading with Water Interaction
 *
 * - Lava spreads 3× slower than water (600ms ticks)
 * - MAX_SPREAD = 4 blocks horizontally
 * - Lava + Water = Cobblestone (flowing) or Obsidian (source)
 * - Lava damages players (handled in Player.tsx)
 */

import useGameStore, { chunkKey } from '../store/gameStore';
import { BlockType } from './blockTypes';
import { CHUNK_SIZE } from './terrainGen';

const SPREAD_DELAY = 600; // ms — 3× slower than water
const MAX_SPREAD = 4;
const MAX_SCHEDULED_LAVA = 8192;
const MAX_LAVA_BATCH = 32;

interface ScheduledLava {
    x: number; y: number; z: number;
    dimension: string;
    worldSeed: number;
    distance: number;
    isSource: boolean;
    dueAt: number;
}

const scheduled = new Map<string, ScheduledLava>();
let warnedQueueFull = false;

function isChunkLoaded(state: ReturnType<typeof useGameStore.getState>, x: number, z: number): boolean {
    return !!state.chunks[chunkKey(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE))];
}

/** Check if a block can be replaced by lava */
function canReplace(type: number): boolean {
    return type === BlockType.AIR || type === BlockType.TALL_GRASS ||
        type === BlockType.FLOWER_RED || type === BlockType.FLOWER_YELLOW;
}

/** Check for water interaction at position — returns true if interaction happened */
function checkWaterInteraction(
    x: number,
    y: number,
    z: number,
    s: ReturnType<typeof useGameStore.getState>,
    isSource: boolean
): boolean {
    // Check all 6 neighbors for water
    const neighbors = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const [dx, dy, dz] of neighbors) {
        const nx = x + dx, ny = y + dy, nz = z + dz;
        const nType = s.getBlock(nx, ny, nz);
        if (nType === BlockType.WATER) {
            s.addBlock(x, y, z, isSource ? BlockType.OBSIDIAN : BlockType.COBBLE);
            bumpChunk(x, z, s);
            bumpChunk(nx, nz, s);
            return true;
        }
    }
    return false;
}

function bumpChunk(x: number, z: number, s: ReturnType<typeof useGameStore.getState>) {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    s.bumpVersion(cx, cz);
    // Bump neighbors if at edge
    const lx = ((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    if (lx === 0) s.bumpVersion(cx - 1, cz);
    if (lx === CHUNK_SIZE - 1) s.bumpVersion(cx + 1, cz);
    if (lz === 0) s.bumpVersion(cx, cz - 1);
    if (lz === CHUNK_SIZE - 1) s.bumpVersion(cx, cz + 1);
}

function scheduleLava(
    x: number,
    y: number,
    z: number,
    s: ReturnType<typeof useGameStore.getState>,
    distance: number,
    isSource: boolean
): void {
    if (y < 0 || y >= 256 || !isChunkLoaded(s, x, z)) return;
    const key = `${s.dimension}|${s.worldSeed}|${x},${y},${z}`;
    const existing = scheduled.get(key);
    if (existing && existing.distance <= distance) return;
    if (!existing && scheduled.size >= MAX_SCHEDULED_LAVA) {
        if (!warnedQueueFull) {
            console.warn('[lavaSystem] Flow queue is full; additional lava placements are skipped.');
            warnedQueueFull = true;
        }
        return;
    }

    scheduled.set(key, {
        x, y, z,
        dimension: s.dimension,
        worldSeed: s.worldSeed,
        distance,
        isSource,
        dueAt: Date.now() + SPREAD_DELAY
    });
}

/** Spread lava from a source position */
export function spreadLava(x: number, y: number, z: number, distance = 0, isSource = true): void {
    const s = useGameStore.getState();
    if (!isChunkLoaded(s, x, z)) return;
    const type = s.getBlock(x, y, z);
    if (type !== BlockType.LAVA) return;

    // Check for water interaction first
    if (checkWaterInteraction(x, y, z, s, isSource)) return;

    // Flow down first (infinite)
    const below = s.getBlock(x, y - 1, z);
    if (below !== undefined && canReplace(below)) {
        scheduleLava(x, y - 1, z, s, 0, false);
    } else if (below === BlockType.WATER) {
        s.addBlock(x, y - 1, z, BlockType.COBBLE);
        bumpChunk(x, z, s);
    }

    // Horizontal spread up to MAX_SPREAD
    if (distance < MAX_SPREAD) {
        const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
        for (const [dx, dz] of dirs) {
            const nx = x + dx, nz = z + dz;
            const nType = s.getBlock(nx, y, nz);
            if (nType === BlockType.WATER) {
                s.addBlock(nx, y, nz, BlockType.COBBLE);
                bumpChunk(nx, nz, s);
                continue;
            }
            if (nType !== undefined && canReplace(nType)) {
                scheduleLava(nx, y, nz, s, distance + 1, false);
            }
        }
    }
}

/** Process scheduled lava placements — call from game tick */
export function tickLava(): void {
    if (scheduled.size === 0) return;

    const now = Date.now();
    const s = useGameStore.getState();
    let processed = 0;

    for (const [key, entry] of scheduled) {
        if (processed >= MAX_LAVA_BATCH) break;
        if (now < entry.dueAt) continue;
        scheduled.delete(key);
        processed++;

        if (entry.dimension !== s.dimension || entry.worldSeed !== s.worldSeed) continue;
        if (!isChunkLoaded(s, entry.x, entry.z)) continue;

        const current = s.getBlock(entry.x, entry.y, entry.z);
        if (current === BlockType.WATER) {
            s.addBlock(entry.x, entry.y, entry.z, BlockType.COBBLE);
            bumpChunk(entry.x, entry.z, s);
            continue;
        }
        if (current === undefined || !canReplace(current)) continue;

        s.addBlock(entry.x, entry.y, entry.z, BlockType.LAVA);
        bumpChunk(entry.x, entry.z, s);

        // Check for water interaction at new position
        if (checkWaterInteraction(entry.x, entry.y, entry.z, s, entry.isSource)) continue;

        // Continue spreading
        spreadLava(entry.x, entry.y, entry.z, entry.distance, entry.isSource);
    }

    if (scheduled.size < MAX_SCHEDULED_LAVA / 2) warnedQueueFull = false;
}

/** Called when a block is removed near lava to trigger flow */
export function checkLavaFill(x: number, y: number, z: number): void {
    const s = useGameStore.getState();
    const neighbors = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const [dx, dy, dz] of neighbors) {
        const nx = x + dx, ny = y + dy, nz = z + dz;
        if (s.getBlock(nx, ny, nz) === BlockType.LAVA) {
            spreadLava(nx, ny, nz, 0, false);
        }
    }
}
