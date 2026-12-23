/**
 * Terrain Generator (Performance-Optimized)
 *
 * Multi-octave simplex noise with biomes, caves, ores, trees, flowers.
 * MAX_HEIGHT = 256 (optimized from 320 - less blocks = better perf)
 * No negative Y range (saves ~40% block data per chunk)
 */

import { createNoise2D, createNoise3D } from 'simplex-noise';
import seedrandom from 'seedrandom';
import { BlockType } from './blockTypes';
import { BASE_BIOMES } from '../mods/types';
import type { ModBiomeDefinition } from '../mods/types';

// ─── Constants ───────────────────────────────────────────
export const CHUNK_SIZE = 16;
export const MAX_HEIGHT = 256;
export const SEA_LEVEL = 62;

// ─── Deterministic RNG ───────────────────────────────────
let currentSeed = Math.floor(Math.random() * 2147483647);
let n2 = createNoise2D(seedrandom(currentSeed.toString()));
let n3 = createNoise3D(seedrandom(currentSeed.toString()));

/** Initialize terrain with a specific seed. Must be called before any chunks are generated. */
export function initSeed(seed: number): void {
    currentSeed = seed;
    n2 = createNoise2D(seedrandom(seed.toString()));
    n3 = createNoise3D(seedrandom(seed.toString()));
}

/** Get the current world seed */
export function getCurrentSeed(): number {
    return currentSeed;
}

// ─── Noise Helpers ───────────────────────────────────────
function octave2D(x: number, z: number, octaves: number, persistence: number, scale: number): number {
    let val = 0, amp = 1, freq = scale, max = 0;
    for (let i = 0; i < octaves; i++) {
        val += n2(x * freq, z * freq) * amp;
        max += amp;
        amp *= persistence;
        freq *= 2;
    }
    return val / max;
}

// ─── Biomes ──────────────────────────────────────────────
export type Biome =
    | 'plains' | 'forest' | 'desert' | 'mountains' | 'snowy' | 'swamp' | 'jungle' | 'taiga'
    | 'ocean' | 'beach' | 'mangrove_swamp' | 'cherry_grove';

let modBiomeDefinitions: ModBiomeDefinition[] = [];
let modBiomeNoiseKernel: ((x: number, z: number, seed: number) => number) | null = null;
let terrainHeightKernel: ((biome: number, cont: number, detail: number, mountain: number, offset: number) => number) | null = null;
let selectBiomeKernel: ((temp: number, moist: number, cont: number) => number) | null = null;
let selectBiomeBatchKernel: ((climate: Float64Array) => Uint8Array) | null = null;
let computeHeightBatchKernel: ((params: Float64Array) => Int16Array) | null = null;
let fillChunkSubsurfaceKernel: ((wx0: number, wz0: number, seed: number, caveBias: number) => Uint16Array<ArrayBuffer>) | null = null;
let fillChunkFullKernel: ((wx0: number, wz0: number, seed: number, caveBias: number) => Uint16Array<ArrayBuffer>) | null = null;
let isCaveKernelFn: ((x: number, y: number, z: number, seed: number, densityBias: number) => boolean) | null = null;
let isBedrockKernelFn: ((x: number, y: number, z: number, seed: number) => boolean) | null = null;
let getOreKernelFn: ((x: number, y: number, z: number, seed: number) => number) | null = null;
let shouldPlaceTreeKernelFn: ((wx: number, wz: number, biome: number, seed: number, densityOffset: number) => boolean) | null = null;

export function setModBiomeNoiseKernel(kernel: ((x: number, z: number, seed: number) => number) | null): void {
    modBiomeNoiseKernel = kernel;
}

export function setTerrainHeightKernel(kernel: typeof terrainHeightKernel): void {
    terrainHeightKernel = kernel;
}

export function setSelectBiomeKernel(kernel: typeof selectBiomeKernel): void {
    selectBiomeKernel = kernel;
}

export function setSelectBiomeBatchKernel(kernel: typeof selectBiomeBatchKernel): void {
    selectBiomeBatchKernel = kernel;
}

export function setHeightBatchKernel(kernel: typeof computeHeightBatchKernel): void {
    computeHeightBatchKernel = kernel;
}

export function setSubsurfaceKernel(kernel: typeof fillChunkSubsurfaceKernel): void {
    fillChunkSubsurfaceKernel = kernel;
}

export function setFullChunkKernel(kernel: typeof fillChunkFullKernel): void {
    fillChunkFullKernel = kernel;
}

export function setCaveKernel(kernel: typeof isCaveKernelFn): void {
    isCaveKernelFn = kernel;
}

export function setBedrockKernel(kernel: typeof isBedrockKernelFn): void {
    isBedrockKernelFn = kernel;
}

export function setOreKernel(kernel: typeof getOreKernelFn): void {
    getOreKernelFn = kernel;
}

export function setTreePlacementKernel(kernel: typeof shouldPlaceTreeKernelFn): void {
    shouldPlaceTreeKernelFn = kernel;
}

const WASM_ORE_TO_BLOCK: readonly (number | null)[] = [
    null,
    BlockType.DIAMOND,
    BlockType.EMERALD_ORE,
    BlockType.REDSTONE_ORE,
    BlockType.GOLD_ORE,
    BlockType.LAPIS_ORE,
    BlockType.COPPER_ORE,
    BlockType.DEEPSLATE_COPPER_ORE,
    BlockType.IRON_ORE,
    BlockType.COAL_ORE,
];

export type SurfaceBlockOverride = (x: number, z: number, biomeId: number, blockId: number) => number;
export type OreBlockOverride = (x: number, y: number, z: number, blockId: number) => number;
export type TreeDensityOffset = (x: number, z: number, biomeId: number) => number;
export type CaveDensityOffset = (x: number, y: number, z: number) => number;
export type FloraDensityOffset = (x: number, z: number, biomeId: number) => number;

export function setModBiomeDefinitions(definitions: ModBiomeDefinition[]): void {
    modBiomeDefinitions = [...definitions].sort((a, b) => a.id.localeCompare(b.id));
}

function getModBiomeDefinition(id: string): ModBiomeDefinition | undefined {
    return modBiomeDefinitions.find((definition) => definition.id === id);
}

function hashString(value: string): number {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) {
        hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
    }
    return hash >>> 0;
}

export function getBiome(x: number, z: number): Biome | `mod:${string}` {
    const temp = octave2D(x + 5000, z + 5000, 2, 0.5, 0.003);
    const moist = octave2D(x + 10000, z + 10000, 2, 0.5, 0.004);
    const cont = octave2D(x + 20000, z + 20000, 2, 0.5, 0.002);
    let biome: Biome;
    if (selectBiomeKernel) biome = BASE_BIOMES[selectBiomeKernel(temp, moist, cont)] ?? 'plains';
    else {
    if (cont < -0.52) biome = 'ocean';
    else if (cont < -0.34 && temp > -0.3) biome = 'beach';
    else if (temp > 0.1 && moist > 0.28 && cont < 0.18) biome = 'mangrove_swamp';
    else if (temp < 0.3 && temp > -0.1 && moist > 0.12 && moist < 0.3 && cont > 0.25) biome = 'cherry_grove';
    else if (temp > 0.35) biome = moist > 0.1 ? 'jungle' : 'desert';
    else if (temp < -0.35) biome = moist > 0 ? 'taiga' : 'snowy';
    else if (cont > 0.2) biome = 'mountains';
    else if (moist > 0.2 && temp < 0.1) biome = 'swamp';
    else if (moist > 0.05) biome = 'forest';
    else biome = 'plains';

    }
    return applyModBiome(x, z, biome);
}

function applyModBiome(x: number, z: number, biome: Biome): Biome | `mod:${string}` {
    for (const definition of modBiomeDefinitions) {
        if (definition.baseBiome !== biome) continue;
        const salt = hashString(definition.id) % 100_000;
        const patchNoise = definition.noiseMode === 'wasm-value' && modBiomeNoiseKernel
            ? modBiomeNoiseKernel(x + salt, z - salt, currentSeed)
            : octave2D(x + salt, z - salt, 2, 0.5, 0.006);
        if (patchNoise > 1 - definition.rarity * 2) return `mod:${definition.id}`;
    }
    return biome;
}

// ─── Terrain Height ──────────────────────────────────────
function getHeight(x: number, z: number, biome: Biome | `mod:${string}` = getBiome(x, z), heightOffset = 0): number {
    const modBiome = biome.startsWith('mod:') ? getModBiomeDefinition(biome.slice(4)) : undefined;
    const baseBiome = modBiome?.baseBiome ?? biome as Biome;
    const cont = octave2D(x, z, 5, 0.5, 0.005);   // Reduced from 6 octaves
    const detail = octave2D(x + 1000, z + 1000, 3, 0.5, 0.02); // Reduced from 4
    const mountain = baseBiome === 'mountains' ? Math.abs(octave2D(x, z, 2, 0.6, 0.01)) : 0;
    if (terrainHeightKernel) {
        return terrainHeightKernel(BASE_BIOMES.indexOf(baseBiome), cont, detail, mountain,
            (modBiome?.heightOffset ?? 0) + heightOffset);
    }

    let h: number;
    switch (baseBiome) {
        case 'mountains': h = 70 + cont * 45 + detail * 12 + mountain * 25; break;
        case 'desert': h = 63 + cont * 8 + detail * 3; break;
        case 'snowy': h = 66 + cont * 20 + detail * 8; break;
        case 'forest': h = 64 + cont * 15 + detail * 6; break;
        case 'swamp': h = 61 + cont * 4 + detail * 2; break;
        case 'mangrove_swamp': h = 61 + cont * 3 + detail * 2; break;
        case 'cherry_grove': h = 68 + cont * 18 + detail * 8; break;
        case 'beach': h = 61 + cont * 4 + detail * 2; break;
        case 'ocean': h = 50 + cont * 12 + detail * 3; break;
        case 'jungle': h = 66 + cont * 16 + detail * 7; break;
        case 'taiga': h = 65 + cont * 18 + detail * 7; break;
        default: h = 64 + cont * 10 + detail * 4; break;
    }
    return Math.max(1, Math.min(200, h + (modBiome?.heightOffset ?? 0) + heightOffset)) | 0;
}

// ─── Caves ───────────────────────────────────────────────
function isCave(x: number, y: number, z: number, densityOffset?: CaveDensityOffset): boolean {
    if (y < 5 || y > 100) return false;
    const bias = densityOffset ? densityOffset(x, y, z) / 1000 : 0;
    if (isCaveKernelFn) {
        return isCaveKernelFn(x, y, z, currentSeed, bias);
    }
    const c1 = n3(x * 0.04, y * 0.04, z * 0.04);
    const c2 = n3(x * 0.08 + 500, y * 0.08, z * 0.08 + 500);
    if (c1 > 0.42 - bias && c2 > 0.28 - bias) return true;
    // Cheese caves (larger caverns at depth)
    if (y < 40 && y > 8) {
        const cheese = n3(x * 0.015 + 2000, y * 0.02, z * 0.015 + 2000);
        if (cheese > 0.55 - bias) return true;
    }
    return false;
}

// ─── Ores ────────────────────────────────────────────────
function getOre(x: number, y: number, z: number): number | null {
    // No ore can spawn at or above Y=128. Skip all 3D noise for upper terrain.
    if (y >= 128) return null;
    if (getOreKernelFn) {
        const code = getOreKernelFn(x, y, z, currentSeed);
        return WASM_ORE_TO_BLOCK[code] ?? null;
    }

    const o = n3(x * 0.1, y * 0.1, z * 0.1);
    const deepslate = y < 16; // Below Y 16 = deepslate zone

    // Diamond: Y < 16
    if (y < 16 && o > 0.74) return BlockType.DIAMOND;
    // Emerald: Y < 32
    const o2 = y < 64 ? n3(x * 0.15 + 300, y * 0.15, z * 0.15 + 300) : 0;
    if (y < 32 && o2 > 0.78) return BlockType.EMERALD_ORE;
    // Redstone: Y < 16, peak Y 0
    if (y < 16 && o2 > 0.65) return BlockType.REDSTONE_ORE;
    // Gold: Y < 32
    if (y < 32 && o > 0.7) return BlockType.GOLD_ORE;
    // Lapis: Y < 64, peak Y 0
    if (y < 64 && o > 0.73 && o2 > 0.5) return BlockType.LAPIS_ORE;
    // Copper: Y 0-96, peak Y 48
    const copperThreshold = 0.67 + Math.abs(y - 48) / 250;
    if (y < 96 && n3(x * 0.12 + 600, y * 0.12, z * 0.12 + 600) > copperThreshold) {
        return deepslate ? BlockType.DEEPSLATE_COPPER_ORE : BlockType.COPPER_ORE;
    }
    // Iron: Y < 64 (also deep variant)
    if (y < 64 && o > 0.65) return BlockType.IRON_ORE;
    // Coal: Y < 128
    if (y < 128 && o > 0.6) return BlockType.COAL_ORE;
    return null;
}

// ─── Chunk Data Type ─────────────────────────────
// Flat Uint16Array: index = y * 256 + lz * 16 + lx
// Size = MAX_HEIGHT * CHUNK_SIZE * CHUNK_SIZE = 256 * 16 * 16 = 65536
export const CHUNK_VOLUME = MAX_HEIGHT * CHUNK_SIZE * CHUNK_SIZE;
export type ChunkData = Uint16Array;

/** Fast block index: y * 256 + lz * 16 + lx */
export function blockIndex(lx: number, y: number, lz: number): number {
    return (y << 8) | (lz << 4) | lx; // equivalent to y*256 + lz*16 + lx
}

/** Legacy string key (kept for backwards compat) */
export function bkey(lx: number, y: number, lz: number): string {
    return `${lx},${y},${lz}`;
}

export function generateChunk(
    cx: number,
    cz: number,
    heightOffset = 0,
    surfaceBlockOverride?: SurfaceBlockOverride,
    oreBlockOverride?: OreBlockOverride,
    treeDensityOffset?: TreeDensityOffset,
    caveDensityOffset?: CaveDensityOffset,
    floraDensityOffset?: FloraDensityOffset,
): ChunkData {
    let blocks: ChunkData = new Uint16Array(CHUNK_VOLUME);
    const wx0 = cx * CHUNK_SIZE;
    const wz0 = cz * CHUNK_SIZE;
    const trees: { x: number; y: number; z: number; biome: Biome; treeStyle?: ModBiomeDefinition['treeStyle'] }[] = [];
    let batchedBiomes: Uint8Array | null = null;
    let batchedHeights: Int16Array | null = null;
    let filledByWasm = false;
    let filledSurfaceByWasm = false;
    if (selectBiomeBatchKernel) {
        const climate = new Float64Array(CHUNK_SIZE * CHUNK_SIZE * 3);
        for (let lx = 0; lx < CHUNK_SIZE; lx++) for (let lz = 0; lz < CHUNK_SIZE; lz++) {
            const wx = wx0 + lx, wz = wz0 + lz, index = (lx * CHUNK_SIZE + lz) * 3;
            climate[index] = octave2D(wx + 5000, wz + 5000, 2, 0.5, 0.003);
            climate[index + 1] = octave2D(wx + 10000, wz + 10000, 2, 0.5, 0.004);
            climate[index + 2] = octave2D(wx + 20000, wz + 20000, 2, 0.5, 0.002);
        }
        batchedBiomes = selectBiomeBatchKernel(climate);

        // Compute all 256 chunk column heights in a single WASM batch crossing
        // when no per-column mod biome override changes the base height offset.
        if (computeHeightBatchKernel && modBiomeDefinitions.length === 0) {
            const params = new Float64Array(CHUNK_SIZE * CHUNK_SIZE * 4);
            for (let lx = 0; lx < CHUNK_SIZE; lx++) for (let lz = 0; lz < CHUNK_SIZE; lz++) {
                const wx = wx0 + lx, wz = wz0 + lz;
                const colIdx = lx * CHUNK_SIZE + lz;
                const baseIdx = colIdx * 4;
                const baseBiome = BASE_BIOMES[batchedBiomes[colIdx]] ?? 'plains';
                params[baseIdx] = octave2D(wx, wz, 5, 0.5, 0.005);
                params[baseIdx + 1] = octave2D(wx + 1000, wz + 1000, 3, 0.5, 0.02);
                params[baseIdx + 2] = baseBiome === 'mountains' ? Math.abs(octave2D(wx, wz, 2, 0.6, 0.01)) : 0;
                params[baseIdx + 3] = heightOffset;
            }
            batchedHeights = computeHeightBatchKernel(params);

            // Whole-chunk fill inside WASM: bedrock, caves, lava, ores, surface cap,
            // desert sandstone & sea-level water in 1 native call (vs 40,000+ JS↔WASM crossings).
            if (fillChunkFullKernel && !surfaceBlockOverride && !oreBlockOverride && !caveDensityOffset) {
                blocks = fillChunkFullKernel(wx0, wz0, currentSeed, 0);
                filledByWasm = true;
                filledSurfaceByWasm = true;
            } else if (fillChunkSubsurfaceKernel && !oreBlockOverride && !caveDensityOffset) {
                blocks = fillChunkSubsurfaceKernel(wx0, wz0, currentSeed, 0);
                filledByWasm = true;
            }
        }
    }

    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        for (let lz = 0; lz < CHUNK_SIZE; lz++) {
            const wx = wx0 + lx;
            const wz = wz0 + lz;
            const colIdx = lx * CHUNK_SIZE + lz;
            const biome = batchedBiomes
                ? applyModBiome(wx, wz, BASE_BIOMES[batchedBiomes[colIdx]] ?? 'plains')
                : getBiome(wx, wz);
            const modBiome = biome.startsWith('mod:') ? getModBiomeDefinition(biome.slice(4)) : undefined;
            const baseBiome = modBiome?.baseBiome ?? biome as Biome;
            const h = batchedHeights ? batchedHeights[colIdx] : getHeight(wx, wz, biome, heightOffset);

            if (filledSurfaceByWasm) {
                // Entire column (bedrock, caves, lava, ores, surface, sandstone, water)
                // already filled inside WASM linear memory.
            } else if (filledByWasm) {
                // Only apply top surface & dirt/sand cap over the WASM-generated subsurface
                const startY = Math.max(1, h - 3);
                for (let y = startY; y <= h; y++) {
                    const idx = blockIndex(lx, y, lz);
                    if (blocks[idx] === 0) continue;
                    if (y === h) {
                        let bt: number;
                        if (modBiome) {
                            bt = modBiome.surfaceBlock;
                        } else {
                            switch (baseBiome) {
                                case 'desert':
                                case 'beach':
                                case 'ocean': bt = BlockType.SAND; break;
                                case 'swamp': bt = BlockType.DIRT; break;
                                default: bt = BlockType.GRASS; break;
                            }
                        }
                        if (surfaceBlockOverride) {
                            const overriddenBlock = surfaceBlockOverride(wx, wz, BASE_BIOMES.indexOf(baseBiome), bt);
                            if (overriddenBlock !== 0) bt = overriddenBlock;
                        }
                        blocks[idx] = bt;
                    } else {
                        blocks[idx] = biome === 'desert' ? BlockType.SAND : BlockType.DIRT;
                    }
                }
            } else {
                for (let y = 0; y <= h; y++) {
                    if (isCave(wx, y, wz, caveDensityOffset) && y > 1) continue;

                    let bt: number;
                    if (y === 0) {
                        bt = BlockType.BEDROCK;
                    } else if (y <= 3 && (isBedrockKernelFn
                        ? isBedrockKernelFn(wx, y, wz, currentSeed)
                        : n3(wx * 0.5, y * 0.5, wz * 0.5) > 0.3)) {
                        bt = BlockType.BEDROCK;
                    } else if (y === h) {
                        if (modBiome) {
                            bt = modBiome.surfaceBlock;
                        } else {
                            switch (baseBiome) {
                                case 'desert':
                                case 'beach':
                                case 'ocean': bt = BlockType.SAND; break;
                                case 'swamp': bt = BlockType.DIRT; break;
                                default: bt = BlockType.GRASS; break;
                            }
                        }
                        if (surfaceBlockOverride) {
                            const overriddenBlock = surfaceBlockOverride(wx, wz, BASE_BIOMES.indexOf(baseBiome), bt);
                            if (overriddenBlock !== 0) bt = overriddenBlock;
                        }
                    } else if (y > h - 4) {
                        bt = biome === 'desert' ? BlockType.SAND : BlockType.DIRT;
                    } else {
                        const ore = getOre(wx, y, wz);
                        if (ore !== null && oreBlockOverride) {
                            const overriddenOre = oreBlockOverride(wx, y, wz, ore);
                            bt = overriddenOre === 0 ? ore : overriddenOre;
                        } else {
                            bt = ore ?? (y < 16 ? BlockType.DEEPSLATE : BlockType.STONE);
                        }
                    }
                    blocks[blockIndex(lx, y, lz)] = bt;
                }
            }

            // Water — already filled by WASM when filledSurfaceByWasm is true
            if (!filledSurfaceByWasm) {
                for (let y = h + 1; y <= SEA_LEVEL; y++) {
                    const idx = blockIndex(lx, y, lz);
                    if (!blocks[idx]) blocks[idx] = BlockType.WATER;
                }
            }

            // Underground lava pools (Y 1-10, in caves) — already carved & filled by WASM fast path
            if (!filledByWasm) {
                for (let y = 1; y <= 10; y++) {
                    const idx = blockIndex(lx, y, lz);
                    if (blocks[idx] === 0 && isCave(wx, y, wz, caveDensityOffset)) {
                        blocks[idx] = BlockType.LAVA;
                    }
                }
            }

            // Sandstone under desert — already filled by WASM when filledSurfaceByWasm is true
            if (!filledSurfaceByWasm && biome === 'desert') {
                for (let y = h - 4; y > h - 8 && y > 0; y--) {
                    const idx = blockIndex(lx, y, lz);
                    if (blocks[idx] === BlockType.STONE) {
                        blocks[idx] = BlockType.SANDSTONE;
                    }
                }
            }

            // Flora
            if (h > SEA_LEVEL) {
                if (baseBiome === 'snowy') {
                    blocks[blockIndex(lx, h + 1, lz)] = BlockType.SNOW;
                }
                const floraBias = floraDensityOffset
                    ? floraDensityOffset(wx, wz, BASE_BIOMES.indexOf(baseBiome)) / 100
                    : 0;
                const fn = n2(wx * 0.8, wz * 0.8);
                if ((baseBiome === 'plains' || baseBiome === 'forest') && fn > 0.3 - floraBias && (wx + wz) % 3 === 0) {
                    blocks[blockIndex(lx, h + 1, lz)] = BlockType.TALL_GRASS;
                }
                if (baseBiome === 'plains' && fn > 0.5 - floraBias && (wx * wz) % 7 === 0) {
                    blocks[blockIndex(lx, h + 1, lz)] = (wx + wz) % 2 === 0 ? BlockType.FLOWER_RED : BlockType.FLOWER_YELLOW;
                }
                if (baseBiome === 'desert' && fn > 0.6 && lx > 2 && lx < 13 && lz > 2 && lz < 13) {
                    const ch = 1 + ((wx * 7 + wz * 13) % 3);
                    for (let dy = 0; dy < ch; dy++) blocks[blockIndex(lx, h + 1 + dy, lz)] = BlockType.CACTUS;
                }
                if (baseBiome === 'plains' && fn > 0.72 && (wx * wz) % 31 === 0) {
                    blocks[blockIndex(lx, h + 1, lz)] = BlockType.PUMPKIN;
                }
            }

            // Trees
            if (
                (baseBiome === 'forest' || baseBiome === 'plains' || baseBiome === 'swamp' || baseBiome === 'jungle' ||
                    baseBiome === 'taiga' || baseBiome === 'mangrove_swamp' || baseBiome === 'cherry_grove') &&
                h > SEA_LEVEL && lx > 2 && lx < 13 && lz > 2 && lz < 13
            ) {
                const densityOffset = treeDensityOffset
                    ? treeDensityOffset(wx, wz, BASE_BIOMES.indexOf(baseBiome)) / 1000
                    : 0;
                const spawnTree = shouldPlaceTreeKernelFn
                    ? shouldPlaceTreeKernelFn(wx, wz, BASE_BIOMES.indexOf(baseBiome), currentSeed, densityOffset)
                    : (() => {
                        const tn = n2(wx * 0.5, wz * 0.5);
                        let threshold: number;
                        switch (baseBiome) {
                            case 'jungle': threshold = 0.15; break;
                            case 'forest': threshold = 0.25; break;
                            case 'taiga': threshold = 0.3; break;
                            case 'swamp':
                            case 'mangrove_swamp': threshold = 0.5; break;
                            case 'cherry_grove': threshold = 0.22; break;
                            default: threshold = 0.6;
                        }
                        threshold = Math.max(-1, Math.min(1, threshold + densityOffset));
                        return tn > threshold;
                    })();
                if (spawnTree) trees.push({ x: lx, y: h + 1, z: lz, biome: baseBiome, treeStyle: modBiome?.treeStyle });
            }
        }
    }

    // Generate trees
    for (const t of trees) {
        placeTree(t.x, t.y, t.z, t.biome, (x, y, z, bt) => {
            const idx = blockIndex(x, y, z);
            // Safety check for chunk bounds
            if (!blocks[idx]) blocks[idx] = bt;
        }, t.treeStyle);
    }

    // Dungeons
    // ~5% chance per chunk
    const dn = n2(cx * 1.5, cz * 1.5);
    if (dn > 0.8) {
        // pseudo-random position inside chunk
        const px = Math.floor(Math.abs(n2(cx, cz)) * 8) + 4; // 4 to 11
        const pz = Math.floor(Math.abs(n2(cz, cx)) * 8) + 4; // 4 to 11
        const py = Math.floor(Math.abs(n3(cx, cz, 0)) * 30) + 10; // Y 10 to 40

        // Build 7x7x5 room
        for (let dy = 0; dy < 5; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
                for (let dz = -3; dz <= 3; dz++) {
                    const nx = px + dx;
                    const nz = pz + dz;
                    // Keep entirely within this chunk to avoid tricky cross-chunk gen
                    if (nx < 0 || nx > 15 || nz < 0 || nz > 15) continue;

                    const ny = py + dy;
                    const idx = blockIndex(nx, ny, nz);

                    if (dy === 0 || dy === 4 || dx === -3 || dx === 3 || dz === -3 || dz === 3) {
                        // Shell
                        if (blocks[idx] !== BlockType.BEDROCK) {
                            // Deterministicish choice between mossy and normal cobble
                            const isMossy = n3(cx * 10 + nx, ny, cz * 10 + nz) > 0;
                            blocks[idx] = isMossy ? BlockType.MOSSY_COBBLE : BlockType.COBBLE;
                        }
                    } else {
                        // Interior empty
                        blocks[idx] = BlockType.AIR;
                    }
                }
            }
        }

        // Place chest
        blocks[blockIndex(px, py + 1, pz)] = BlockType.CHEST;
    }

    // Minecraft Villages (Plains / Desert cottages with hay bales, gravel paths, glass, chests & lanterns)
    const vn = n2(cx * 0.41 + 91.3, cz * 0.41 - 47.7);
    if (vn > 0.78) {
        const centerBiome = batchedBiomes
            ? BASE_BIOMES[batchedBiomes[8 * CHUNK_SIZE + 8]] ?? 'plains'
            : getBiome(wx0 + 8, wz0 + 8);
        if (centerBiome === 'plains' || centerBiome === 'desert') {
            const groundY = batchedHeights ? batchedHeights[8 * CHUNK_SIZE + 8] : getHeight(wx0 + 8, wz0 + 8);
            if (groundY > SEA_LEVEL + 1 && groundY < 105) {
                const isDesert = centerBiome === 'desert';
                const floorMat = isDesert ? BlockType.SANDSTONE : BlockType.COBBLE;
                const pillarMat = isDesert ? BlockType.SANDSTONE : BlockType.OAK_LOG;
                const wallMat = isDesert ? BlockType.SANDSTONE : BlockType.PLANKS;
                const roofMat = isDesert ? BlockType.SANDSTONE : BlockType.SPRUCE_PLANKS;

                // Level foundation pad (9x9) so cottage sits naturally on terrain
                for (let dx = -4; dx <= 4; dx++) {
                    for (let dz = -4; dz <= 4; dz++) {
                        const lx = 8 + dx;
                        const lz = 8 + dz;
                        // Fill underneath
                        for (let y = Math.max(SEA_LEVEL - 2, groundY - 4); y <= groundY; y++) {
                            const idx = blockIndex(lx, y, lz);
                            if (blocks[idx] === 0 || blocks[idx] === BlockType.WATER) blocks[idx] = BlockType.DIRT;
                        }
                        // Clear interior air above floor
                        for (let y = groundY + 1; y <= groundY + 6; y++) {
                            blocks[blockIndex(lx, y, lz)] = BlockType.AIR;
                        }
                        // Gravel path around doorway
                        if (dz === 4 && Math.abs(dx) <= 1) {
                            blocks[blockIndex(lx, groundY, lz)] = BlockType.GRAVEL;
                        } else if (Math.abs(dx) <= 3 && Math.abs(dz) <= 3) {
                            blocks[blockIndex(lx, groundY, lz)] = floorMat;
                        }
                    }
                }

                // Cottage walls (7x7, height 4)
                for (let dy = 1; dy <= 3; dy++) {
                    const y = groundY + dy;
                    for (let dx = -3; dx <= 3; dx++) {
                        for (let dz = -3; dz <= 3; dz++) {
                            const onX = Math.abs(dx) === 3;
                            const onZ = Math.abs(dz) === 3;
                            if (!onX && !onZ) continue;
                            const isCorner = onX && onZ;
                            const isDoor = dz === 3 && dx === 0 && dy <= 2;
                            const isWindow = dy === 2 && ((onX && dz === 0) || (onZ && dx === 0 && dz === -3));
                            if (isDoor) continue;
                            blocks[blockIndex(8 + dx, y, 8 + dz)] = isCorner ? pillarMat : isWindow ? BlockType.GLASS : wallMat;
                        }
                    }
                }

                // Sloped roof
                for (let layer = 0; layer <= 2; layer++) {
                    const r = 3 - layer;
                    const y = groundY + 4 + layer;
                    for (let dx = -r; dx <= r; dx++) {
                        for (let dz = -r; dz <= r; dz++) {
                            blocks[blockIndex(8 + dx, y, 8 + dz)] = roofMat;
                        }
                    }
                }

                // Interior furnishings: chest, crafting table, bookshelf & lantern
                blocks[blockIndex(6, groundY + 1, 6)] = BlockType.CHEST;
                blocks[blockIndex(10, groundY + 1, 6)] = BlockType.CRAFTING;
                blocks[blockIndex(9, groundY + 1, 6)] = BlockType.BOOKSHELF;
                blocks[blockIndex(8, groundY + 3, 8)] = BlockType.LANTERN;
                // Exterior doorway torch & hay bale
                blocks[blockIndex(6, groundY + 2, 12)] = BlockType.TORCH;
                if (!isDesert) {
                    blocks[blockIndex(12, groundY + 1, 10)] = BlockType.HAY_BALE;
                    blocks[blockIndex(12, groundY + 1, 11)] = BlockType.HAY_BALE;
                }
            }
        }
    }

    // Desert Pyramid (hollow sandstone pyramid with treasure chest & gold accent)
    const pn = n2(cx * 0.37 - 123.4, cz * 0.37 + 88.2);
    if (pn > 0.86) {
        const centerBiome = batchedBiomes
            ? BASE_BIOMES[batchedBiomes[8 * CHUNK_SIZE + 8]] ?? 'plains'
            : getBiome(wx0 + 8, wz0 + 8);
        if (centerBiome === 'desert') {
            const baseY = batchedHeights ? batchedHeights[8 * CHUNK_SIZE + 8] : getHeight(wx0 + 8, wz0 + 8);
            if (baseY > SEA_LEVEL + 1 && baseY < 100) {
                for (let layer = 0; layer <= 5; layer++) {
                    const r = 6 - layer;
                    const y = baseY + layer;
                    for (let dx = -r; dx <= r; dx++) {
                        for (let dz = -r; dz <= r; dz++) {
                            const onWall = Math.abs(dx) === r || Math.abs(dz) === r || layer === 0 || layer === 5;
                            const isDoor = layer >= 1 && layer <= 2 && dz === r && dx === 0;
                            blocks[blockIndex(8 + dx, y, 8 + dz)] = isDoor
                                ? BlockType.AIR
                                : onWall
                                    ? BlockType.SANDSTONE
                                    : BlockType.AIR;
                        }
                    }
                }
                // Central treasure chamber accents
                blocks[blockIndex(8, baseY, 8)] = BlockType.GOLD_BLOCK;
                blocks[blockIndex(8, baseY + 1, 6)] = BlockType.CHEST;
                blocks[blockIndex(6, baseY + 2, 6)] = BlockType.TORCH;
                blocks[blockIndex(10, baseY + 2, 6)] = BlockType.TORCH;
            }
        }
    }

    // Ruined Nether Portal (obsidian frame, gold block, netherrack floor)
    const rn = n2(cx * 0.53 + 211.7, cz * 0.53 - 157.3);
    if (rn > 0.88 && vn <= 0.78) {
        const baseY = batchedHeights ? batchedHeights[8 * CHUNK_SIZE + 8] : getHeight(wx0 + 8, wz0 + 8);
        if (baseY > SEA_LEVEL + 1 && baseY < 110) {
            for (let dx = -2; dx <= 2; dx++) {
                for (let dz = -2; dz <= 2; dz++) {
                    if (Math.abs(dx) + Math.abs(dz) <= 3) {
                        blocks[blockIndex(8 + dx, baseY, 8 + dz)] = (dx + dz) % 2 === 0
                            ? BlockType.NETHERRACK
                            : BlockType.MAGMA_BLOCK;
                    }
                }
            }
            // Broken obsidian arch
            for (let dy = 1; dy <= 5; dy++) {
                blocks[blockIndex(6, baseY + dy, 8)] = BlockType.OBSIDIAN;
                if (dy <= 4) blocks[blockIndex(10, baseY + dy, 8)] = BlockType.OBSIDIAN;
            }
            for (let dx = 6; dx <= 9; dx++) {
                blocks[blockIndex(dx, baseY + 5, 8)] = dx === 8 ? BlockType.GOLD_BLOCK : BlockType.OBSIDIAN;
            }
            blocks[blockIndex(8, baseY + 1, 6)] = BlockType.CHEST;
        }
    }

    // Snow Igloo (snow dome with doorway, lantern & chest)
    const ig = n2(cx * 0.44 - 55.1, cz * 0.44 + 131.9);
    if (ig > 0.84) {
        const centerBiome = batchedBiomes
            ? BASE_BIOMES[batchedBiomes[8 * CHUNK_SIZE + 8]] ?? 'plains'
            : getBiome(wx0 + 8, wz0 + 8);
        if (centerBiome === 'snowy') {
            const baseY = batchedHeights ? batchedHeights[8 * CHUNK_SIZE + 8] : getHeight(wx0 + 8, wz0 + 8);
            if (baseY > SEA_LEVEL + 1 && baseY < 105) {
                for (let dy = 0; dy <= 3; dy++) {
                    const r = dy >= 3 ? 1 : dy === 2 ? 2 : 3;
                    for (let dx = -r; dx <= r; dx++) {
                        for (let dz = -r; dz <= r; dz++) {
                            const onShell = dy === 0 || dy === 3 || Math.abs(dx) === r || Math.abs(dz) === r;
                            const isDoor = dy >= 1 && dy <= 2 && dz === r && dx === 0;
                            blocks[blockIndex(8 + dx, baseY + dy, 8 + dz)] = isDoor
                                ? BlockType.AIR
                                : onShell
                                    ? BlockType.SNOW
                                    : BlockType.AIR;
                        }
                    }
                }
                blocks[blockIndex(8, baseY + 1, 7)] = BlockType.CHEST;
                blocks[blockIndex(8, baseY + 2, 8)] = BlockType.LANTERN;
            }
        }
    }

    // Swamp Witch Hut (wooden cabin on oak-log stilts above swamp water)
    const wh = n2(cx * 0.47 + 77.3, cz * 0.47 + 44.6);
    if (wh > 0.83) {
        const centerBiome = batchedBiomes
            ? BASE_BIOMES[batchedBiomes[8 * CHUNK_SIZE + 8]] ?? 'plains'
            : getBiome(wx0 + 8, wz0 + 8);
        if (centerBiome === 'swamp' || centerBiome === 'mangrove_swamp') {
            const floorY = Math.max(SEA_LEVEL + 2, (batchedHeights ? batchedHeights[8 * CHUNK_SIZE + 8] : getHeight(wx0 + 8, wz0 + 8)) + 2);
            if (floorY < 96) {
                // Stilts down to ground/waterbed
                for (const dx of [-2, 2]) {
                    for (const dz of [-2, 2]) {
                        for (let y = SEA_LEVEL - 4; y < floorY; y++) {
                            blocks[blockIndex(8 + dx, y, 8 + dz)] = BlockType.OAK_LOG;
                        }
                    }
                }
                // Platform & cabin
                for (let dx = -2; dx <= 2; dx++) {
                    for (let dz = -2; dz <= 2; dz++) {
                        blocks[blockIndex(8 + dx, floorY, 8 + dz)] = BlockType.SPRUCE_PLANKS;
                        blocks[blockIndex(8 + dx, floorY + 3, 8 + dz)] = BlockType.SPRUCE_PLANKS;
                        const onWall = Math.abs(dx) === 2 || Math.abs(dz) === 2;
                        if (onWall) {
                            const isDoor = dz === 2 && dx === 0;
                            if (!isDoor) {
                                blocks[blockIndex(8 + dx, floorY + 1, 8 + dz)] = BlockType.PLANKS;
                                blocks[blockIndex(8 + dx, floorY + 2, 8 + dz)] = (dx === 0 || dz === 0) ? BlockType.GLASS : BlockType.PLANKS;
                            }
                        } else {
                            blocks[blockIndex(8 + dx, floorY + 1, 8 + dz)] = BlockType.AIR;
                            blocks[blockIndex(8 + dx, floorY + 2, 8 + dz)] = BlockType.AIR;
                        }
                    }
                }
                blocks[blockIndex(7, floorY + 1, 7)] = BlockType.CRAFTING;
                blocks[blockIndex(9, floorY + 1, 7)] = BlockType.CHEST;
                blocks[blockIndex(8, floorY + 2, 8)] = BlockType.TORCH;
            }
        }
    }

    // Jungle Temple (mossy cobblestone shrine with gold/emerald treasure & chest)
    const jt = n2(cx * 0.42 + 161.2, cz * 0.42 - 93.8);
    if (jt > 0.85) {
        const centerBiome = batchedBiomes
            ? BASE_BIOMES[batchedBiomes[8 * CHUNK_SIZE + 8]] ?? 'plains'
            : getBiome(wx0 + 8, wz0 + 8);
        if (centerBiome === 'jungle') {
            const baseY = batchedHeights ? batchedHeights[8 * CHUNK_SIZE + 8] : getHeight(wx0 + 8, wz0 + 8);
            if (baseY > SEA_LEVEL + 1 && baseY < 100) {
                for (let dy = 0; dy <= 5; dy++) {
                    const r = dy >= 4 ? 2 : 3;
                    for (let dx = -r; dx <= r; dx++) {
                        for (let dz = -r; dz <= r; dz++) {
                            const onShell = dy === 0 || dy === 5 || Math.abs(dx) === r || Math.abs(dz) === r;
                            const isDoor = dy >= 1 && dy <= 2 && dz === r && dx === 0;
                            blocks[blockIndex(8 + dx, baseY + dy, 8 + dz)] = isDoor
                                ? BlockType.AIR
                                : onShell
                                    ? ((dx + dy + dz) % 2 === 0 ? BlockType.MOSSY_COBBLE : BlockType.COBBLE)
                                    : BlockType.AIR;
                        }
                    }
                }
                blocks[blockIndex(8, baseY + 1, 7)] = BlockType.CHEST;
                blocks[blockIndex(7, baseY + 1, 7)] = BlockType.EMERALD_BLOCK;
                blocks[blockIndex(9, baseY + 1, 7)] = BlockType.GOLD_BLOCK;
                blocks[blockIndex(8, baseY + 3, 8)] = BlockType.LANTERN;
            }
        }
    }

    // Lookout Watchtower (tall cobblestone + oak log outpost on plains/taiga/mountains)
    const wt = n2(cx * 0.39 - 199.4, cz * 0.39 - 112.1);
    if (wt > 0.89 && vn <= 0.78) {
        const centerBiome = batchedBiomes
            ? BASE_BIOMES[batchedBiomes[8 * CHUNK_SIZE + 8]] ?? 'plains'
            : getBiome(wx0 + 8, wz0 + 8);
        if (centerBiome === 'plains' || centerBiome === 'taiga' || centerBiome === 'mountains') {
            const baseY = batchedHeights ? batchedHeights[8 * CHUNK_SIZE + 8] : getHeight(wx0 + 8, wz0 + 8);
            if (baseY > SEA_LEVEL + 2 && baseY < 110) {
                for (let dy = 0; dy <= 10; dy++) {
                    const y = baseY + dy;
                    for (let dx = -2; dx <= 2; dx++) {
                        for (let dz = -2; dz <= 2; dz++) {
                            const onWall = Math.abs(dx) === 2 || Math.abs(dz) === 2;
                            const isCorner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
                            const isDoor = dy >= 1 && dy <= 2 && dz === 2 && dx === 0;
                            const isBattlement = dy === 10;
                            if (dy === 0 || dy === 5 || dy === 9) {
                                blocks[blockIndex(8 + dx, y, 8 + dz)] = dy === 0 ? BlockType.COBBLE : BlockType.SPRUCE_PLANKS;
                            } else if (isBattlement) {
                                if (onWall && (dx + dz) % 2 === 0) blocks[blockIndex(8 + dx, y, 8 + dz)] = BlockType.COBBLE;
                            } else if (onWall && !isDoor) {
                                blocks[blockIndex(8 + dx, y, 8 + dz)] = isCorner ? BlockType.OAK_LOG : BlockType.PLANKS;
                            } else if (!onWall) {
                                blocks[blockIndex(8 + dx, y, 8 + dz)] = BlockType.AIR;
                            }
                        }
                    }
                }
                blocks[blockIndex(8, baseY + 10, 8)] = BlockType.CHEST;
                blocks[blockIndex(6, baseY + 11, 6)] = BlockType.TORCH;
                blocks[blockIndex(10, baseY + 11, 6)] = BlockType.TORCH;
                blocks[blockIndex(6, baseY + 11, 10)] = BlockType.TORCH;
                blocks[blockIndex(10, baseY + 11, 10)] = BlockType.TORCH;
            }
        }
    }

    // Desert Well (classic Minecraft sandstone well with water basin)
    const dw = n2(cx * 0.59 + 42.1, cz * 0.59 - 71.8);
    if (dw > 0.87 && pn <= 0.86) {
        const centerBiome = batchedBiomes
            ? BASE_BIOMES[batchedBiomes[8 * CHUNK_SIZE + 8]] ?? 'plains'
            : getBiome(wx0 + 8, wz0 + 8);
        if (centerBiome === 'desert') {
            const baseY = batchedHeights ? batchedHeights[8 * CHUNK_SIZE + 8] : getHeight(wx0 + 8, wz0 + 8);
            if (baseY > SEA_LEVEL && baseY < 105) {
                for (let dx = -2; dx <= 2; dx++) {
                    for (let dz = -2; dz <= 2; dz++) {
                        const isEdge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
                        blocks[blockIndex(8 + dx, baseY, 8 + dz)] = BlockType.SANDSTONE;
                        blocks[blockIndex(8 + dx, baseY + 1, 8 + dz)] = isEdge ? BlockType.SANDSTONE : BlockType.WATER;
                    }
                }
                // Corner pillars & canopy roof
                for (const dx of [-1, 1]) {
                    for (const dz of [-1, 1]) {
                        blocks[blockIndex(8 + dx, baseY + 2, 8 + dz)] = BlockType.SANDSTONE;
                        blocks[blockIndex(8 + dx, baseY + 3, 8 + dz)] = BlockType.SANDSTONE;
                    }
                }
                for (let dx = -1; dx <= 1; dx++) {
                    for (let dz = -1; dz <= 1; dz++) {
                        blocks[blockIndex(8 + dx, baseY + 4, 8 + dz)] = BlockType.SANDSTONE;
                    }
                }
            }
        }
    }

    // Ocean Monument Shrine (underwater sea-lantern sanctuary with gold core)
    const om = n2(cx * 0.35 - 301.2, cz * 0.35 + 188.4);
    if (om > 0.84) {
        const centerBiome = batchedBiomes
            ? BASE_BIOMES[batchedBiomes[8 * CHUNK_SIZE + 8]] ?? 'plains'
            : getBiome(wx0 + 8, wz0 + 8);
        if (centerBiome === 'ocean') {
            const floorY = batchedHeights ? batchedHeights[8 * CHUNK_SIZE + 8] : getHeight(wx0 + 8, wz0 + 8);
            if (floorY > 12 && floorY < SEA_LEVEL - 8) {
                for (let dy = 0; dy <= 5; dy++) {
                    const r = dy >= 4 ? 3 : 4;
                    for (let dx = -r; dx <= r; dx++) {
                        for (let dz = -r; dz <= r; dz++) {
                            const onShell = dy === 0 || dy === 5 || Math.abs(dx) === r || Math.abs(dz) === r;
                            const isDoor = dy >= 1 && dy <= 2 && dz === r && Math.abs(dx) <= 1;
                            if (isDoor) {
                                blocks[blockIndex(8 + dx, floorY + dy, 8 + dz)] = BlockType.WATER;
                            } else if (onShell) {
                                const isLantern = Math.abs(dx) === r && Math.abs(dz) === r && (dy === 1 || dy === 4);
                                blocks[blockIndex(8 + dx, floorY + dy, 8 + dz)] = isLantern
                                    ? BlockType.SEA_LANTERN
                                    : BlockType.STONE_BRICKS;
                            } else {
                                blocks[blockIndex(8 + dx, floorY + dy, 8 + dz)] = BlockType.WATER;
                            }
                        }
                    }
                }
                blocks[blockIndex(8, floorY + 1, 8)] = BlockType.GOLD_BLOCK;
                blocks[blockIndex(8, floorY + 2, 8)] = BlockType.SEA_LANTERN;
            }
        }
    }

    return blocks;
}

/**
 * Places a tree at the given LOCAL coordinates (0-15).
 * callback(x, y, z, blockType) is called for each block.
 * Coordinates passed to callback are LOCAL to the chunk if using local input, 
 * or WORLD if using world input. It's up to the caller.
 * 
 * NOTE: For cross-chunk trees, this simple implementation clips at 0-15 if caller enforces it.
 */
export function placeTree(
    x: number, y: number, z: number,
    biome: Biome,
    setBlock: (x: number, y: number, z: number, bt: number) => void,
    treeStyle: ModBiomeDefinition['treeStyle'] = 'default'
) {
    const wx0 = x; // Just for noise seed if needed, but we use consistent random here?
    // Actually, we use a deterministic RNG based on position usually.
    // For now, let's use a simple pseudo-random based on coords to decide height/shape.

    // Simple hash for consistency
    const seed = (x * 374761393) ^ (y * 668265263) ^ (z * 915061699);
    const rnd = () => {
        let t = Math.sin(seed) * 10000;
        return t - Math.floor(t);
    };

    const style = treeStyle === 'default'
        ? biome === 'mangrove_swamp' ? 'mangrove' : biome === 'cherry_grove' ? 'cherry' : 'default'
        : treeStyle;
    const logType = style === 'mangrove' ? BlockType.MANGROVE_LOG :
        style === 'cherry' ? BlockType.CHERRY_LOG :
            biome === 'taiga' ? BlockType.SPRUCE : biome === 'jungle' ? BlockType.BIRCH_LOG : BlockType.OAK_LOG;
    const leafType = style === 'mangrove' ? BlockType.MANGROVE_LEAVES :
        style === 'cherry' ? BlockType.CHERRY_LEAVES : BlockType.LEAVES;

    // Height
    const isJungle = biome === 'jungle';
    const isTaiga = biome === 'taiga';
    const baseH = isJungle ? 6 : 4;
    const varH = isJungle ? 5 : 3;
    const trunkH = baseH + Math.floor(rnd() * varH); // Use deterministic height

    // Trunk
    for (let dy = 0; dy < trunkH; dy++) {
        setBlock(x, y + dy, z, logType);
    }

    // Leaves
    const leafStart = trunkH - 2;
    for (let dy = leafStart; dy < trunkH + 2; dy++) {
        const r = isTaiga ? Math.max(0, 3 - (dy - leafStart)) : (dy >= trunkH ? 1 : 2);
        for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
                if (dx === 0 && dz === 0 && dy < trunkH) continue; // Don't replace trunk
                if (Math.abs(dx) === r && Math.abs(dz) === r && r > 1 && !isTaiga) {
                    if ((rnd() + dx * dz * 0.1) % 1 > 0.5) continue; // Random corners
                }

                // We pass relative coords to the callback. Caller handles bounds.
                setBlock(x + dx, y + dy, z + dz, leafType);
            }
        }
    }
}

/** Get safe spawn height */
export function getSpawnHeight(x: number, z: number): number {
    return getHeight(x, z) + 2;
}

// ─── End Dimension Generator ─────────────────────────────
// (Moved to dimensionGen.ts for cleanliness)
