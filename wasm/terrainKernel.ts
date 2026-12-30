/**
 * Terrain Generation WASM Kernel (AssemblyScript)
 *
 * Moves climate/biome classification, 2D/3D value noise, terrain height shaping,
 * cave carving, ore vein classification, bedrock, surface, and tree placement
 * into compiled WebAssembly with zero-copy batch buffers.
 */

export function kernelVersion(): i32 {
    return 9;
}

export function hash2D(x: i32, z: i32, seed: i32): u32 {
    let h: u32 = <u32>x * 374761393 + <u32>z * 668265263 + <u32>seed * 1442695041;
    h = (h ^ (h >> 13)) * 1274126177;
    return h ^ (h >> 16);
}

function hash3D(x: i32, y: i32, z: i32, seed: i32): u32 {
    let h: u32 = <u32>x * 374761393 + <u32>y * 2246822519 + <u32>z * 668265263 + <u32>seed * 1442695041;
    h = (h ^ (h >> 13)) * 1274126177;
    return h ^ (h >> 16);
}

function latticeValue(x: i32, z: i32, seed: i32): f64 {
    return <f64>(hash2D(x, z, seed) & 0x00ffffff) / 8388607.5 - 1.0;
}

function latticeValue3D(x: i32, y: i32, z: i32, seed: i32): f64 {
    return <f64>(hash3D(x, y, z, seed) & 0x00ffffff) / 8388607.5 - 1.0;
}

function smooth(value: f64): f64 {
    return value * value * (3.0 - 2.0 * value);
}

function lerp(a: f64, b: f64, t: f64): f64 {
    return a + (b - a) * t;
}

function valueNoise(x: f64, z: f64, seed: i32): f64 {
    const x0 = <i32>Math.floor(x);
    const z0 = <i32>Math.floor(z);
    const tx = smooth(x - <f64>x0);
    const tz = smooth(z - <f64>z0);
    const top = lerp(latticeValue(x0, z0, seed), latticeValue(x0 + 1, z0, seed), tx);
    const bottom = lerp(latticeValue(x0, z0 + 1, seed), latticeValue(x0 + 1, z0 + 1, seed), tx);
    return lerp(top, bottom, tz);
}

export function valueNoise3D(x: f64, y: f64, z: f64, seed: i32): f64 {
    const x0 = <i32>Math.floor(x);
    const y0 = <i32>Math.floor(y);
    const z0 = <i32>Math.floor(z);
    const tx = smooth(x - <f64>x0);
    const ty = smooth(y - <f64>y0);
    const tz = smooth(z - <f64>z0);

    const n000 = latticeValue3D(x0, y0, z0, seed);
    const n100 = latticeValue3D(x0 + 1, y0, z0, seed);
    const n010 = latticeValue3D(x0, y0 + 1, z0, seed);
    const n110 = latticeValue3D(x0 + 1, y0 + 1, z0, seed);
    const n001 = latticeValue3D(x0, y0, z0 + 1, seed);
    const n101 = latticeValue3D(x0 + 1, y0, z0 + 1, seed);
    const n011 = latticeValue3D(x0, y0 + 1, z0 + 1, seed);
    const n111 = latticeValue3D(x0 + 1, y0 + 1, z0 + 1, seed);

    const nx00 = lerp(n000, n100, tx);
    const nx10 = lerp(n010, n110, tx);
    const nx01 = lerp(n001, n101, tx);
    const nx11 = lerp(n011, n111, tx);

    const nxy0 = lerp(nx00, nx10, ty);
    const nxy1 = lerp(nx01, nx11, ty);
    return lerp(nxy0, nxy1, tz);
}

export function modBiomeNoise(x: i32, z: i32, seed: i32): f64 {
    const px = <f64>x * 0.006;
    const pz = <f64>z * 0.006;
    return (valueNoise(px, pz, seed) + valueNoise(px * 2.0, pz * 2.0, seed) * 0.5) / 1.5;
}

/** Preserve the JavaScript terrain profile while moving its biome blend and
 * clamping arithmetic into the compiled kernel. */
export function terrainHeight(biome: i32, cont: f64, detail: f64, mountain: f64, offset: i32): i32 {
    let height: f64;
    switch (biome) {
        case 1: height = 64.0 + cont * 15.0 + detail * 6.0; break;
        case 2: height = 63.0 + cont * 8.0 + detail * 3.0; break;
        case 3: height = 70.0 + cont * 45.0 + detail * 12.0 + mountain * 25.0; break;
        case 4: height = 66.0 + cont * 20.0 + detail * 8.0; break;
        case 5: height = 61.0 + cont * 4.0 + detail * 2.0; break;
        case 6: height = 66.0 + cont * 16.0 + detail * 7.0; break;
        case 7: height = 65.0 + cont * 18.0 + detail * 7.0; break;
        case 8: height = 50.0 + cont * 12.0 + detail * 3.0; break;
        case 9: height = 61.0 + cont * 4.0 + detail * 2.0; break;
        case 10: height = 61.0 + cont * 3.0 + detail * 2.0; break;
        case 11: height = 68.0 + cont * 18.0 + detail * 8.0; break;
        default: height = 64.0 + cont * 10.0 + detail * 4.0; break;
    }
    height += <f64>offset;
    if (height < 1.0) return 1;
    if (height > 200.0) return 200;
    return <i32>height;
}

/** Base biome selection used by the vanilla world generator. */
export function selectBiome(temp: f64, moist: f64, cont: f64): i32 {
    if (cont < -0.52) return 8; // ocean
    if (cont < -0.34 && temp > -0.3) return 9; // beach
    if (temp > 0.1 && moist > 0.28 && cont < 0.18) return 10; // mangrove_swamp
    if (temp < 0.3 && temp > -0.1 && moist > 0.12 && moist < 0.3 && cont > 0.25) return 11; // cherry_grove
    if (temp > 0.35) return moist > 0.1 ? 6 : 2; // jungle / desert
    if (temp < -0.35) return moist > 0.0 ? 7 : 4; // taiga / snowy
    if (cont > 0.2) return 3; // mountains
    if (moist > 0.2 && temp < 0.1) return 5; // swamp
    if (moist > 0.05) return 1; // forest
    return 0; // plains
}

/**
 * Determine whether a voxel at (x, y, z) belongs to a carved cave or cheese cavern.
 * Returns 1 if carved cave air, 0 if solid.
 */
export function isCaveKernel(x: i32, y: i32, z: i32, seed: i32, densityBias: f64): i32 {
    if (y < 5 || y > 100) return 0;
    const fx = <f64>x;
    const fy = <f64>y;
    const fz = <f64>z;
    const c1 = valueNoise3D(fx * 0.045, fy * 0.045, fz * 0.045, seed ^ 0x1a2b3c);
    const c2 = valueNoise3D(fx * 0.085 + 50.0, fy * 0.085, fz * 0.085 + 50.0, seed ^ 0x4d5e6f);
    if (c1 > 0.36 - densityBias && c2 > 0.22 - densityBias) return 1;
    if (y < 40 && y > 8) {
        const cheese = valueNoise3D(fx * 0.018 + 200.0, fy * 0.024, fz * 0.018 + 200.0, seed ^ 0x778899);
        if (cheese > 0.48 - densityBias) return 1;
    }
    return 0;
}

/**
 * Bedrock jitter test for Y = 0..3.
 * Returns 1 if bedrock should be placed.
 */
export function isBedrockKernel(x: i32, y: i32, z: i32, seed: i32): i32 {
    if (y === 0) return 1;
    if (y > 3) return 0;
    return valueNoise3D(<f64>x * 0.5, <f64>y * 0.5, <f64>z * 0.5, seed ^ 0x55aa55) > 0.25 ? 1 : 0;
}

/**
 * Classify ore vein at (x, y, z).
 * Return codes:
 *   0 = none
 *   1 = diamond
 *   2 = emerald
 *   3 = redstone
 *   4 = gold
 *   5 = lapis
 *   6 = copper
 *   7 = deepslate_copper
 *   8 = iron
 *   9 = coal
 */
export function getOreKernel(x: i32, y: i32, z: i32, seed: i32): i32 {
    if (y >= 128 || y < 1) return 0;
    const fx = <f64>x;
    const fy = <f64>y;
    const fz = <f64>z;
    const o = valueNoise3D(fx * 0.11, fy * 0.11, fz * 0.11, seed ^ 0x13579b);
    const deepslate = y < 16;

    if (y < 16 && o > 0.64) return 1; // diamond
    const o2 = y < 64 ? valueNoise3D(fx * 0.16 + 30.0, fy * 0.16, fz * 0.16 + 30.0, seed ^ 0x2468ac) : -1.0;
    if (y < 32 && o2 > 0.68) return 2; // emerald
    if (y < 16 && o2 > 0.54) return 3; // redstone
    if (y < 32 && o > 0.58) return 4; // gold
    if (y < 64 && o > 0.62 && o2 > 0.42) return 5; // lapis

    const copperThreshold = 0.56 + Math.abs(<f64>(y - 48)) / 250.0;
    if (y < 96 && valueNoise3D(fx * 0.13 + 60.0, fy * 0.13, fz * 0.13 + 60.0, seed ^ 0x369cf0) > copperThreshold) {
        return deepslate ? 7 : 6; // deepslate_copper / copper
    }
    if (y < 64 && o > 0.52) return 8; // iron
    if (y < 128 && o > 0.48) return 9; // coal
    return 0;
}

/**
 * Compute deterministic tree placement decision in WASM.
 * Returns 1 if a tree should spawn at (wx, wz).
 */
export function shouldPlaceTree(wx: i32, wz: i32, biome: i32, seed: i32, densityOffset: f64): i32 {
    // Limit tree candidates to one deterministic position per 8x8 area. The
    // previous per-column noise check allowed many overlapping 5x5 canopies.
    const chunkX = <i32>Math.floor(<f64>wx / 16.0);
    const chunkZ = <i32>Math.floor(<f64>wz / 16.0);
    const localX = wx - chunkX * 16;
    const localZ = wz - chunkZ * 16;
    const slotX = localX >> 3;
    const slotZ = localZ >> 3;
    const slotHash = hash2D(chunkX * 2 + slotX, chunkZ * 2 + slotZ, seed);
    if (localX !== slotX * 8 + 3 + <i32>(slotHash & 1) ||
        localZ !== slotZ * 8 + 3 + <i32>((slotHash >> 1) & 1)) return 0;

    let threshold: f64;
    switch (biome) {
        case 6: threshold = 0.15; break; // jungle
        case 1: threshold = 0.25; break; // forest
        case 7: threshold = 0.30; break; // taiga
        case 5:
        case 10: threshold = 0.50; break; // swamp / mangrove_swamp
        case 11: threshold = 0.22; break; // cherry_grove
        case 0: threshold = 0.60; break; // plains
        default: return 0;
    }
    threshold += densityOffset;
    if (threshold < -1.0) threshold = -1.0;
    if (threshold > 1.0) threshold = 1.0;
    const tn = valueNoise(<f64>wx * 0.5, <f64>wz * 0.5, seed ^ 0x9e3779b9);
    return tn > threshold ? 1 : 0;
}

const BIOME_BATCH_CAPACITY: i32 = 256;
const climateBatch = new StaticArray<f64>(BIOME_BATCH_CAPACITY * 3);
const biomeBatch = new StaticArray<u8>(BIOME_BATCH_CAPACITY);
const heightBatchInput = new StaticArray<f64>(BIOME_BATCH_CAPACITY * 4);
const heightBatchOutput = new StaticArray<i16>(BIOME_BATCH_CAPACITY);

export function biomeBatchInputPtr(): usize { return changetype<usize>(climateBatch); }
export function biomeBatchOutputPtr(): usize { return changetype<usize>(biomeBatch); }
export function heightBatchInputPtr(): usize { return changetype<usize>(heightBatchInput); }
export function heightBatchOutputPtr(): usize { return changetype<usize>(heightBatchOutput); }

/** Classify a whole 16x16 chunk in one JS/WASM boundary crossing. */
export function selectBiomeBatch(count: i32): void {
    const length = count < BIOME_BATCH_CAPACITY ? count : BIOME_BATCH_CAPACITY;
    for (let i: i32 = 0; i < length; i++) {
        biomeBatch[i] = <u8>selectBiome(climateBatch[i * 3], climateBatch[i * 3 + 1], climateBatch[i * 3 + 2]);
    }
}

/** Compute heights for a whole 16x16 chunk in one JS/WASM boundary crossing.
 * Input stride is 4 f64 values per column: [cont, detail, mountain, offset]. */
export function computeHeightBatch(count: i32): void {
    const length = count < BIOME_BATCH_CAPACITY ? count : BIOME_BATCH_CAPACITY;
    for (let i: i32 = 0; i < length; i++) {
        const base = i * 4;
        heightBatchOutput[i] = <i16>terrainHeight(
            <i32>biomeBatch[i],
            heightBatchInput[base],
            heightBatchInput[base + 1],
            heightBatchInput[base + 2],
            <i32>heightBatchInput[base + 3],
        );
    }
}

// ── Whole-chunk subsurface generator (1 JS↔WASM crossing instead of 40,000+) ──
const CHUNK_VOLUME: i32 = 65536;
const chunkBlocksBuf = new StaticArray<u16>(CHUNK_VOLUME);

// Exact Block IDs matching src/core/blockTypes.ts
const BT_GRASS: u16 = 1;
const BT_DIRT: u16 = 2;
const BT_STONE: u16 = 3;
const BT_SAND: u16 = 5;
const BT_WATER: u16 = 8;
const BT_BEDROCK: u16 = 9;
const BT_DIAMOND: u16 = 10;
const BT_COAL_ORE: u16 = 11;
const BT_IRON_ORE: u16 = 12;
const BT_GOLD_ORE: u16 = 19;
const BT_SANDSTONE: u16 = 25;
const BT_TORCH: u16 = 42;
const BT_EMERALD_ORE: u16 = 47;
const BT_LAPIS_ORE: u16 = 49;
const BT_REDSTONE_ORE: u16 = 51;
const BT_GLOWSTONE: u16 = 57;
const BT_LAVA: u16 = 62;
const BT_DEEPSLATE: u16 = 156;
const BT_COPPER_ORE: u16 = 176;
const BT_DEEPSLATE_COPPER_ORE: u16 = 177;
const BT_SOUL_TORCH: u16 = 524;
const BT_LANTERN: u16 = 525;
const BT_SOUL_LANTERN: u16 = 526;
const BT_SEA_LANTERN: u16 = 743;

const SEA_LEVEL: i32 = 62;

/**
 * Complete full chunk surface cap, sandstone under desert, and sea-level water fill
 * directly inside WASM linear memory using `biomeBatch` and `heightBatchOutput`.
 * Zero extra JS↔WASM crossings required.
 */
export function fillChunkSurfaceAndWater(): void {
    for (let lx: i32 = 0; lx < 16; lx++) {
        for (let lz: i32 = 0; lz < 16; lz++) {
            const colIdx = (lx << 4) | lz;
            const biome = <i32>biomeBatch[colIdx];
            const h = <i32>heightBatchOutput[colIdx];
            const maxY = h < 255 ? h : 255;
            const startY = maxY - 3 > 1 ? maxY - 3 : 1;

            for (let y: i32 = startY; y <= maxY; y++) {
                const idx = (y << 8) | (lz << 4) | lx;
                if (chunkBlocksBuf[idx] === 0) continue;
                if (y === maxY) {
                    if (biome === 2 || biome === 8 || biome === 9) {
                        chunkBlocksBuf[idx] = BT_SAND;
                    } else if (biome === 5) {
                        chunkBlocksBuf[idx] = BT_DIRT;
                    } else {
                        chunkBlocksBuf[idx] = BT_GRASS;
                    }
                } else {
                    chunkBlocksBuf[idx] = biome === 2 ? BT_SAND : BT_DIRT;
                }
            }

            // Sea-level water fill
            for (let y: i32 = maxY + 1; y <= SEA_LEVEL; y++) {
                const idx = (y << 8) | (lz << 4) | lx;
                if (chunkBlocksBuf[idx] === 0) chunkBlocksBuf[idx] = BT_WATER;
            }

            // Sandstone under desert
            if (biome === 2) {
                const low = maxY - 8 > 0 ? maxY - 8 : 0;
                for (let y: i32 = maxY - 4; y > low; y--) {
                    const idx = (y << 8) | (lz << 4) | lx;
                    if (chunkBlocksBuf[idx] === BT_STONE) chunkBlocksBuf[idx] = BT_SANDSTONE;
                }
            }
        }
    }
}

/**
 * Compute max occupied Y level across the entire 65,536-voxel chunk inside WASM.
 */
export function computeMaxChunkHeight(): i32 {
    for (let y: i32 = 255; y >= 0; y--) {
        const yOff = y << 8;
        for (let i: i32 = 0; i < 256; i++) {
            if (chunkBlocksBuf[yOff | i] !== 0) return y;
        }
    }
    return 0;
}

const LIGHT_SCAN_CAPACITY: i32 = 1024;
const lightIndexBuf = new StaticArray<i32>(LIGHT_SCAN_CAPACITY);
export function lightIndexBufPtr(): usize { return changetype<usize>(lightIndexBuf); }

/**
 * Scan the entire 65,536-voxel chunk buffer inside WASM and collect voxel
 * indices of emissive blocks (lava, glowstone, torch, lantern, sea lantern).
 */
export function scanLightSourcesInChunk(): i32 {
    let found: i32 = 0;
    for (let i: i32 = 0; i < CHUNK_VOLUME; i++) {
        const id = chunkBlocksBuf[i] & 0x0FFF;
        if (id === BT_LAVA || id === BT_TORCH || id === BT_GLOWSTONE || id === BT_SOUL_TORCH ||
            id === BT_LANTERN || id === BT_SOUL_LANTERN || id === BT_SEA_LANTERN) {
            lightIndexBuf[found++] = i;
            if (found >= LIGHT_SCAN_CAPACITY) break;
        }
    }
    return found;
}

export function chunkBlocksPtr(): usize { return changetype<usize>(chunkBlocksBuf); }

/**
 * Compute Minecraft-style corner Ambient Occlusion level (0 = open, 3 = fully occluded).
 */
export function computeVertexAO(s1: i32, s2: i32, c: i32): i32 {
    if (s1 !== 0 && s2 !== 0) return 3;
    return (s1 !== 0 ? 1 : 0) + (s2 !== 0 ? 1 : 0) + (c !== 0 ? 1 : 0);
}

/**
 * Count total non-air voxels in the 65,536-voxel chunk buffer inside WASM.
 */
export function computeChunkSolidCount(): i32 {
    let count: i32 = 0;
    for (let i: i32 = 0; i < CHUNK_VOLUME; i++) {
        if (chunkBlocksBuf[i] !== 0) count++;
    }
    return count;
}

/**
 * Fast empty-chunk check (returns 1 if completely air, 0 otherwise).
 */
export function isChunkEmpty(): i32 {
    for (let i: i32 = 0; i < CHUNK_VOLUME; i++) {
        if (chunkBlocksBuf[i] !== 0) return 0;
    }
    return 1;
}

/**
 * Compute the top solid block Y for every (lx, lz) column directly into `heightBatchOutput`
 * inside linear memory. Accelerates far LOD heightmap meshing in one WASM call.
 */
export function computeColumnHeightmap(): void {
    for (let lx: i32 = 0; lx < 16; lx++) {
        for (let lz: i32 = 0; lz < 16; lz++) {
            const colOff = (lz << 4) | lx;
            let topY: i16 = 0;
            for (let y: i32 = 255; y >= 0; y--) {
                const raw = chunkBlocksBuf[(y << 8) | colOff];
                if (raw !== 0 && (raw & 0x0FFF) !== BT_WATER) {
                    topY = <i16>y;
                    break;
                }
            }
            heightBatchOutput[(lx << 4) | lz] = topY;
        }
    }
}

/**
 * Fast 32-bit FNV-1a checksum over the entire 65,536-voxel chunk buffer inside WASM.
 * Useful for instant dirty/diff detection without iterating 65k entries in JS.
 */
export function computeChunkChecksum(): u32 {
    let hash: u32 = 2166136261;
    for (let i: i32 = 0; i < CHUNK_VOLUME; i++) {
        hash ^= <u32>chunkBlocksBuf[i];
        hash *= 16777619;
    }
    return hash;
}

/**
 * Count how many columns in the 16x16 chunk contain at least one solid surface block
 * exposed directly to air above it.
 */
export function countExposedColumns(): i32 {
    let exposed: i32 = 0;
    for (let col: i32 = 0; col < 256; col++) {
        for (let y: i32 = 254; y >= 0; y--) {
            const here = chunkBlocksBuf[(y << 8) | col];
            if (here !== 0) {
                const above = chunkBlocksBuf[((y + 1) << 8) | col];
                if (above === 0) exposed++;
                break;
            }
        }
    }
    return exposed;
}

/**
 * Pack local chunk coordinates (0..15, 0..255, 0..15) into the flat Uint16Array voxel index.
 */
export function packBlockIndex(x: i32, y: i32, z: i32): i32 {
    return (y << 8) | (z << 4) | x;
}

/**
 * Combined Minecraft light level from sky light and block light (0..15).
 */
export function computeLightingLevel(sunlight: i32, blockLight: i32): i32 {
    const m = sunlight > blockLight ? sunlight : blockLight;
    if (m < 0) return 0;
    return m > 15 ? 15 : m;
}

/**
 * Authentic Minecraft Java fall damage: max(0, ceil(fallDistance - 3)).
 */
export function computeFallDamage(fallDistance: f64): i32 {
    const excess = fallDistance - 3.0;
    if (excess <= 0.0) return 0;
    return <i32>Math.ceil(excess);
}

/**
 * Authentic Minecraft armor damage reduction (simplified classic curve capped at 80%).
 */
export function computeArmorReduction(damage: f64, armorPoints: i32): f64 {
    if (damage <= 0.0) return 0.0;
    const clampedArmor = armorPoints < 0 ? 0 : armorPoints > 20 ? 20 : armorPoints;
    const reduction = (<f64>clampedArmor) * 0.04;
    return damage * (1.0 - reduction);
}

/**
 * Authentic Minecraft mining time calculation (seconds) in WASM.
 * Tool tier: 0=hand, 1=wood, 2=stone, 3=iron, 4=diamond, 5=netherite, 6=gold.
 */
export function computeMiningTime(hardness: f64, toolTier: i32, efficiencyLevel: i32, isCorrectTool: i32): f64 {
    if (hardness < 0.0) return 1e9; // unbreakable (bedrock)
    if (hardness === 0.0) return 0.0;
    let speed = 1.0;
    if (isCorrectTool === 1) {
        switch (toolTier) {
            case 1: speed = 2.0; break;
            case 2: speed = 4.0; break;
            case 3: speed = 6.0; break;
            case 4: speed = 8.0; break;
            case 5: speed = 9.0; break;
            case 6: speed = 12.0; break;
            default: speed = 1.0; break;
        }
        if (efficiencyLevel > 0) {
            const eff = efficiencyLevel > 5 ? 5 : efficiencyLevel;
            speed += <f64>(eff * eff + 1);
        }
    }
    const divisor = isCorrectTool === 1 ? 30.0 : 100.0;
    return (hardness * divisor) / speed / 20.0;
}

/**
 * Authentic Minecraft-style explosion damage falloff based on distance and blast power.
 */
export function computeExplosionFalloff(distance: f64, power: f64): f64 {
    if (power <= 0.0) return 0.0;
    const radius = power * 2.0;
    if (distance >= radius) return 0.0;
    const impact = 1.0 - distance / radius;
    return (impact * impact + impact) * 3.5 * power + 1.0;
}

/**
 * Fast WASM flammability check matching common wooden/leaf/wool/hay blocks.
 */
export function isFlammableBlock(id: i32): i32 {
    const b = id & 0x0FFF;
    // Planks(4), OakLog(17), Leaves(18), Wool(35..41), Bookshelf(47), HayBale, Spruce, Birch, Cherry, Mangrove
    if (b === 4 || b === 17 || b === 18 || b === 47 || b === 64 || b === 85) return 1;
    if (b >= 35 && b <= 41) return 1;
    return 0;
}

/**
 * Fill bedrock, stone, deepslate, caves, cheese caves, underground lava pools,
 * and all ore veins for an entire 16x256x16 chunk inside compiled WebAssembly.
 * Uses the heights already stored in `heightBatchOutput` from `computeHeightBatch`.
 */
export function fillChunkSubsurface(wx0: i32, wz0: i32, seed: i32, caveBias: f64): void {
    chunkBlocksBuf.fill(0);

    for (let lx: i32 = 0; lx < 16; lx++) {
        const wx = wx0 + lx;
        for (let lz: i32 = 0; lz < 16; lz++) {
            const wz = wz0 + lz;
            const colIdx = (lx << 4) | lz;
            const h = <i32>heightBatchOutput[colIdx];
            const maxY = h < 255 ? h : 255;

            for (let y: i32 = 0; y <= maxY; y++) {
                const idx = (y << 8) | (lz << 4) | lx;
                if (y === 0) {
                    chunkBlocksBuf[idx] = BT_BEDROCK;
                    continue;
                }
                if (y > 1 && isCaveKernel(wx, y, wz, seed, caveBias) === 1) {
                    if (y <= 10) chunkBlocksBuf[idx] = BT_LAVA;
                    continue;
                }
                if (y <= 3 && isBedrockKernel(wx, y, wz, seed) === 1) {
                    chunkBlocksBuf[idx] = BT_BEDROCK;
                    continue;
                }
                if (y < maxY - 3) {
                    const oreCode = getOreKernel(wx, y, wz, seed);
                    let bt: u16;
                    switch (oreCode) {
                        case 1: bt = BT_DIAMOND; break;
                        case 2: bt = BT_EMERALD_ORE; break;
                        case 3: bt = BT_REDSTONE_ORE; break;
                        case 4: bt = BT_GOLD_ORE; break;
                        case 5: bt = BT_LAPIS_ORE; break;
                        case 6: bt = BT_COPPER_ORE; break;
                        case 7: bt = BT_DEEPSLATE_COPPER_ORE; break;
                        case 8: bt = BT_IRON_ORE; break;
                        case 9: bt = BT_COAL_ORE; break;
                        default: bt = y < 16 ? BT_DEEPSLATE : BT_STONE; break;
                    }
                    chunkBlocksBuf[idx] = bt;
                } else {
                    chunkBlocksBuf[idx] = y < 16 ? BT_DEEPSLATE : BT_STONE;
                }
            }
        }
    }
}
