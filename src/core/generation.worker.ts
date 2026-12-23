import * as Comlink from 'comlink';
import { generateChunk, initSeed, getCurrentSeed, setModBiomeDefinitions, setModBiomeNoiseKernel, CHUNK_SIZE, MAX_HEIGHT, blockIndex } from './terrainGen';
import { generateEndChunk, generateNetherChunk } from './dimensionGen';
import { FACES, isTransparent, getAtlasUV, initWorkerUVs, AtlasUV } from './meshingUtils';
import { BLOCK_DATA, BlockType } from './blockTypes';
import type { ModBiomeDefinition, ModWasmApiVersion } from '../mods/types';
import { validateModWasmInstance, validateModWasmModule } from '../mods/wasmApi';
import { initializeTerrainKernel } from './terrainKernel';

interface WasmModConfig {
    id: string;
    bytes: Uint8Array;
    apiVersion: ModWasmApiVersion;
}

interface WasmModHook {
    id: string;
    chunkHeightOffset: (cx: number, cz: number, seed: number) => number;
    surfaceBlockOverride?: (x: number, z: number, biomeId: number, blockId: number) => number;
    oreBlockOverride?: (x: number, y: number, z: number, blockId: number) => number;
    treeDensityOffset?: (x: number, z: number, biomeId: number) => number;
}

export class TerrainWorker {
    private padded: Uint16Array = new Uint16Array(18 * 270 * 18); // Slightly larger for safety
    private wasmHooks: WasmModHook[] = [];

    async initTerrainKernel() {
        const kernel = await initializeTerrainKernel();
        setModBiomeNoiseKernel(kernel.modBiomeNoise);
    }

    initSeed(seed: number) {
        initSeed(seed);
    }

    initUVs(uvs: Record<string, AtlasUV>) {
        initWorkerUVs(uvs);
    }

    initBiomeMods(definitions: ModBiomeDefinition[]) {
        setModBiomeDefinitions(definitions);
    }

    async initWasmMods(mods: WasmModConfig[]) {
        const hooks: WasmModHook[] = [];
        for (const mod of mods) {
            const module = await WebAssembly.compile(mod.bytes);
            validateModWasmModule(module, mod.apiVersion);
            const instance = await WebAssembly.instantiate(module, {});
            validateModWasmInstance(instance, mod.apiVersion);
            const chunkHeightOffset = instance.exports.chunk_height_offset;
            const surfaceBlockOverride = instance.exports.surface_block_override;
            const oreBlockOverride = instance.exports.ore_block_override;
            const treeDensityOffset = instance.exports.tree_density_offset;
            hooks.push({
                id: mod.id,
                chunkHeightOffset: chunkHeightOffset as WasmModHook['chunkHeightOffset'],
                ...(typeof surfaceBlockOverride === 'function'
                    ? { surfaceBlockOverride: surfaceBlockOverride as WasmModHook['surfaceBlockOverride'] }
                    : {}),
                ...(typeof oreBlockOverride === 'function'
                    ? { oreBlockOverride: oreBlockOverride as WasmModHook['oreBlockOverride'] }
                    : {}),
                ...(typeof treeDensityOffset === 'function'
                    ? { treeDensityOffset: treeDensityOffset as WasmModHook['treeDensityOffset'] }
                    : {}),
            });
        }
        this.wasmHooks = hooks;
    }

    generate(cx: number, cz: number, dimension: string) {
        let data: Uint16Array;
        if (dimension === 'end') {
            data = generateEndChunk(cx, cz);
        } else if (dimension === 'nether') {
            data = generateNetherChunk(cx, cz);
        } else {
            let heightOffset = 0;
            for (const hook of this.wasmHooks) {
                const offset = hook.chunkHeightOffset(cx, cz, getCurrentSeed());
                if (!Number.isInteger(offset) || offset < -8 || offset > 8) {
                    throw new Error(`Mod WASM "${hook.id}" zwrócił height offset spoza zakresu -8–8.`);
                }
                heightOffset += offset;
                if (heightOffset < -8 || heightOffset > 8) {
                    throw new Error('Łączny height offset modów WASM musi należeć do zakresu -8–8.');
                }
            }
            const hasSurfaceHooks = this.wasmHooks.some((hook) => hook.surfaceBlockOverride);
            const hasOreHooks = this.wasmHooks.some((hook) => hook.oreBlockOverride);
            const hasTreeDensityHooks = this.wasmHooks.some((hook) => hook.treeDensityOffset);
            data = generateChunk(cx, cz, heightOffset, hasSurfaceHooks
                ? (x, z, biomeId, originalBlockId) => {
                    let blockId = originalBlockId;
                    for (const hook of this.wasmHooks) {
                        if (!hook.surfaceBlockOverride) continue;
                        const result = hook.surfaceBlockOverride(x, z, biomeId, blockId);
                        if (result === 0) continue;
                        if (!Number.isInteger(result) || !BLOCK_DATA[result]?.solid || BLOCK_DATA[result]?.isItem) {
                            throw new Error(`Mod WASM "${hook.id}" zwrócił nieprawidłowy blok powierzchni.`);
                        }
                        blockId = result;
                    }
                    return blockId;
                }
                : undefined, hasOreHooks
                ? (x, y, z, originalBlockId) => {
                    let blockId = originalBlockId;
                    for (const hook of this.wasmHooks) {
                        if (!hook.oreBlockOverride) continue;
                        const result = hook.oreBlockOverride(x, y, z, blockId);
                        if (result === 0) continue;
                        if (!Number.isInteger(result) || !BLOCK_DATA[result]?.solid || BLOCK_DATA[result]?.isItem) {
                            throw new Error(`Mod WASM "${hook.id}" zwrócił nieprawidłowy blok rudy.`);
                        }
                        blockId = result;
                    }
                    return blockId;
                }
                : undefined, hasTreeDensityHooks
                ? (x, z, biomeId) => {
                    let offset = 0;
                    for (const hook of this.wasmHooks) {
                        if (!hook.treeDensityOffset) continue;
                        const result = hook.treeDensityOffset(x, z, biomeId);
                        if (!Number.isInteger(result) || result < -25 || result > 25) {
                            throw new Error(`Mod WASM "${hook.id}" zwrócił tree density offset spoza zakresu -25–25.`);
                        }
                        offset += result;
                    }
                    return Math.max(-100, Math.min(100, offset));
                }
                : undefined);
        }

        return Comlink.transfer(data, [data.buffer]);
    }

    mesh(cx: number, cz: number, chunkData: Uint16Array, neighbors: (Uint16Array | null)[], lod: number) {
        const [nPx, nNx, nPz, nNz] = neighbors;
        const stepXZ = 1 << lod;
        const stepY = 1;

        // Padded buffer for AO (18x258x18)
        const PH = MAX_HEIGHT + 2;
        const PD = CHUNK_SIZE + 2;
        const padded = this.padded;
        if (lod === 0) {
            padded.fill(0);
            for (let lx = -1; lx <= CHUNK_SIZE; lx++) {
                for (let lz = -1; lz <= CHUNK_SIZE; lz++) {
                    const targetChunk = (lx < 0) ? nNx : (lx >= CHUNK_SIZE) ? nPx : (lz < 0) ? nNz : (lz >= CHUNK_SIZE) ? nPz : chunkData;
                    if (!targetChunk) continue;
                    const nlx = (lx + CHUNK_SIZE) % CHUNK_SIZE;
                    const nlz = (lz + CHUNK_SIZE) % CHUNK_SIZE;
                    for (let y = 0; y < MAX_HEIGHT; y++) {
                        const idx = blockIndex(nlx, y, nlz);
                        padded[(lx + 1) * PH * PD + (y + 1) * PD + (lz + 1)] = targetChunk[idx];
                    }
                }
            }
        }

        const getBlockAt = (x: number, y: number, z: number): number => {
            if (y < 0 || y >= MAX_HEIGHT) return 0x7FFF;
            let targetChunk: Uint16Array | null = chunkData;
            let lx = x;
            let lz = z;
            if (lx < 0) {
                targetChunk = nNx;
                lx = CHUNK_SIZE - 1;
            } else if (lx >= CHUNK_SIZE) {
                targetChunk = nPx;
                lx = 0;
            } else if (lz < 0) {
                targetChunk = nNz;
                lz = CHUNK_SIZE - 1;
            } else if (lz >= CHUNK_SIZE) {
                targetChunk = nPz;
                lz = 0;
            }
            return targetChunk ? targetChunk[blockIndex(lx, y, lz)] : 0;
        };

        const isOccludingAt = (x: number, y: number, z: number): boolean => {
            const raw = lod === 0
                ? padded[(x + 1) * PH * PD + (y + 1) * PD + (z + 1)]
                : getBlockAt(x, y, z);
            const id = raw & 0x0FFF;
            return id > 0 && !isTransparent(id);
        };

        const solid = { positions: [] as number[], normals: [] as number[], uvs: [] as number[], colors: [] as number[], indices: [] as number[], isFlora: [] as number[], isLiquid: [] as number[] };
        const water = { positions: [] as number[], normals: [] as number[], uvs: [] as number[], colors: [] as number[], indices: [] as number[], isFlora: [] as number[], isLiquid: [] as number[] };
        const chestCoords: { x: number, y: number, z: number }[] = [];
        let solidIdx = 0;
        let waterIdx = 0;

        let maxChunkHeight = 0;
        if (lod === 0) {
            for (let i = 0; i < chunkData.length; i++) {
                if (chunkData[i] > 0) {
                    const y = i >> 8;
                    if (y > maxChunkHeight) maxChunkHeight = y;
                }
            }
        } else {
            for (let lx = 0; lx < CHUNK_SIZE; lx += stepXZ) {
                for (let lz = 0; lz < CHUNK_SIZE; lz += stepXZ) {
                    for (let y = MAX_HEIGHT - 1; y > maxChunkHeight; y--) {
                        if (chunkData[blockIndex(lx, y, lz)] > 0) {
                            maxChunkHeight = y;
                            break;
                        }
                    }
                }
            }
        }
        maxChunkHeight = Math.min(MAX_HEIGHT - 1, maxChunkHeight + 1);

        for (let lx = 0; lx < CHUNK_SIZE; lx += stepXZ) {
            for (let lz = 0; lz < CHUNK_SIZE; lz += stepXZ) {
                for (let y = 0; y <= maxChunkHeight; y += stepY) {
                    const raw = chunkData[blockIndex(lx, y, lz)];
                    const bt = raw & 0x0FFF;
                    if (!bt) continue;

                    // Chests are rendered as distinct entities via React components (AnimatedChest)
                    if (bt === BlockType.CHEST || bt === BlockType.ENDER_CHEST) {
                        if (lod === 0) chestCoords.push({ x: lx, y, z: lz });
                        continue;
                    }

                    const isLiquidBlock = bt === BlockType.WATER || bt === BlockType.LAVA;
                    const target = isLiquidBlock ? water : solid;

                    for (let f = 0; f < FACES.length; f++) {
                        const face = FACES[f];

                        // Visibility check accounting for LOD step
                        const nx = lx + face.dir[0] * stepXZ;
                        const ny = y + face.dir[1] * stepY;
                        const nz = lz + face.dir[2] * stepXZ;
                        const nbt = lod === 0
                            ? padded[(nx + 1) * PH * PD + (ny + 1) * PD + (nz + 1)]
                            : getBlockAt(nx, ny, nz);

                        let visible = false;
                        if (nbt === 0x7FFF) visible = true;
                        else if (isTransparent(nbt)) {
                            // Fix: Hide faces between same liquid types
                            if (isLiquidBlock && (nbt === BlockType.WATER || nbt === BlockType.LAVA)) {
                                visible = false;
                            } else {
                                visible = true;
                            }
                        }

                        if (!visible) continue;

                        // Fast skip for foliage at distance
                        if (lod >= 2 && (bt === BlockType.TALL_GRASS || bt === BlockType.FLOWER_RED || bt === BlockType.FLOWER_YELLOW)) continue;

                        const atlasUV = getAtlasUV(bt, face.name);
                        const baseIdx = isLiquidBlock ? waterIdx : solidIdx;
                        const cornerAO: number[] = [0, 0, 0, 0];

                        if (lod <= 1 && !isLiquidBlock) {
                            const dx = face.dir[0], dy = face.dir[1], dz = face.dir[2];
                            for (let i = 0; i < 4; i++) {
                                const corner = face.corners[i];
                                const ox = corner[0] * 2 - 1, oy = corner[1] * 2 - 1, oz = corner[2] * 2 - 1;
                                let aoLevel = 0;
                                if (Math.abs(dx) === 1) {
                                    const s1 = isOccludingAt(lx + dx, y + corner[1], lz + oz);
                                    const s2 = isOccludingAt(lx + dx, y + oy, lz + corner[2]);
                                    const c = isOccludingAt(lx + dx, y + oy, lz + oz);
                                    aoLevel = (s1 ? 1 : 0) + (s2 ? 1 : 0) + (s1 && s2 ? 1 : c ? 1 : 0);
                                } else if (Math.abs(dy) === 1) {
                                    const s1 = isOccludingAt(lx + ox, y + dy, lz + corner[2]);
                                    const s2 = isOccludingAt(lx + corner[0], y + dy, lz + oz);
                                    const c = isOccludingAt(lx + ox, y + dy, lz + oz);
                                    aoLevel = (s1 ? 1 : 0) + (s2 ? 1 : 0) + (s1 && s2 ? 1 : c ? 1 : 0);
                                } else {
                                    const s1 = isOccludingAt(lx + ox, y + corner[1], lz + dz);
                                    const s2 = isOccludingAt(lx + corner[0], y + oy, lz + dz);
                                    const c = isOccludingAt(lx + ox, y + oy, lz + dz);
                                    aoLevel = (s1 ? 1 : 0) + (s2 ? 1 : 0) + (s1 && s2 ? 1 : c ? 1 : 0);
                                }
                                cornerAO[i] = aoLevel;
                            }
                        }

                        const info = BLOCK_DATA[bt];
                        const isLightSource = (info?.light ?? 0) > 0;
                        const isFloraBlock = bt === BlockType.LEAVES || bt === BlockType.TALL_GRASS || bt === BlockType.FLOWER_RED || bt === BlockType.FLOWER_YELLOW;

                        for (let i = 0; i < 4; i++) {
                            const corner = face.corners[i];

                            let cvx = corner[0];
                            let cvy = corner[1];
                            let cvz = corner[2];

                            // Thin blocks custom geometry
                            if (bt === BlockType.CAMPFIRE) {
                                cvy = cvy * 0.4; // Campfire is only 40% of block height
                            } else if (bt === BlockType.GLASS_PANE || bt === BlockType.IRON_BARS) {
                                // Thin post in the center (0.4 to 0.6)
                                cvx = 0.4 + cvx * 0.2;
                                cvz = 0.4 + cvz * 0.2;
                            }

                            target.positions.push((lx + cvx * stepXZ), (y + cvy * stepY), (lz + cvz * stepXZ));
                            target.normals.push(face.dir[0], face.dir[1], face.dir[2]);
                            target.uvs.push(atlasUV.u + face.uv[i][0] * atlasUV.su, atlasUV.v + face.uv[i][1] * atlasUV.sv);

                            const ao = (lod <= 1 && !isLiquidBlock) ? (1.0 - cornerAO[i] * 0.16) : 1.0;
                            const directionalShade = isLightSource ? 1 : isLiquidBlock
                                ? (face.dir[1] > 0 ? 1 : face.dir[1] < 0 ? 0.6 : Math.abs(face.dir[2]) > 0.5 ? 0.85 : 0.75)
                                : (face.dir[1] > 0 ? 1.05 : face.dir[1] < 0 ? 0.85 : Math.abs(face.dir[2]) > 0.5 ? 0.95 : 0.9);
                            const brightness = ao * directionalShade;
                            target.colors.push(brightness, brightness, brightness);
                            target.isFlora.push(isFloraBlock ? 1 : 0);
                            target.isLiquid.push(isLiquidBlock ? 1 : 0);
                        }

                        // Fix: Corrected AO flip condition (inverted previously)
                        if (lod <= 1 && !isLiquidBlock && (cornerAO[0] + cornerAO[2] > cornerAO[1] + cornerAO[3])) {
                            target.indices.push(baseIdx + 1, baseIdx + 2, baseIdx + 3, baseIdx + 1, baseIdx + 3, baseIdx + 0);
                        } else {
                            target.indices.push(baseIdx + 0, baseIdx + 1, baseIdx + 2, baseIdx + 0, baseIdx + 2, baseIdx + 3);
                        }
                        if (isLiquidBlock) waterIdx += 4; else solidIdx += 4;
                    }
                }
            }
        }

        // Pass a conservative local-space bound to Three.js so the main thread
        // does not scan every generated vertex to compute a bounding sphere.
        const result = { solid, water, chests: chestCoords, maxY: maxChunkHeight };
        const transferables: Transferable[] = [];
        const addTrans = (obj: any) => {
            for (const k in obj) {
                if (Array.isArray(obj[k])) {
                    const arr = new Float32Array(obj[k]);
                    if (k === 'indices') {
                        const iarr = new Uint32Array(obj[k]);
                        obj[k] = iarr;
                        transferables.push(iarr.buffer);
                    } else {
                        obj[k] = arr;
                        transferables.push(arr.buffer);
                    }
                }
            }
        };
        addTrans(result.solid);
        addTrans(result.water);

        return Comlink.transfer(result, transferables);
    }
}

Comlink.expose(new TerrainWorker());
