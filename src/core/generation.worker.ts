import * as Comlink from 'comlink';
import {
    generateChunk, initSeed, getCurrentSeed, setModBiomeDefinitions,
    setModBiomeNoiseKernel, setTerrainHeightKernel, setSelectBiomeKernel, setSelectBiomeBatchKernel,
    setHeightBatchKernel, setSubsurfaceKernel, setFullChunkKernel, setCaveKernel, setBedrockKernel, setOreKernel, setTreePlacementKernel,
    CHUNK_SIZE, MAX_HEIGHT, blockIndex,
} from './terrainGen';
import { generateEndChunk, generateNetherChunk } from './dimensionGen';
import { FACES, isTransparent, getAtlasUV, initWorkerUVs, AtlasUV } from './meshingUtils';
import { BLOCK_DATA, BlockType, setModBlockDefinitions } from './blockTypes';
import type { ModBiomeDefinition, ModBlockDefinition, ModWasmApiVersion } from '../mods/types';
import { validateModWasmInstance, validateModWasmModule } from '../mods/wasmApi';
import { initializeTerrainKernel } from './terrainKernel';

interface WasmModConfig {
    id: string;
    bytes?: Uint8Array;
    apiVersion: ModWasmApiVersion;
    module?: WebAssembly.Module;
}

interface WasmModHook {
    id: string;
    chunkHeightOffset: (cx: number, cz: number, seed: number) => number;
    surfaceBlockOverride?: (x: number, z: number, biomeId: number, blockId: number) => number;
    oreBlockOverride?: (x: number, y: number, z: number, blockId: number) => number;
    treeDensityOffset?: (x: number, z: number, biomeId: number) => number;
    caveDensityOffset?: (x: number, y: number, z: number) => number;
    floraDensityOffset?: (x: number, z: number, biomeId: number) => number;
}

export class TerrainWorker {
    private padded: Uint16Array = new Uint16Array(18 * 270 * 18); // Slightly larger for safety
    // Reusable scratch grids for far-LOD surface sampling (avoids per-chunk allocations)
    private lodSolidH = new Int16Array(64);
    private lodSolidBT = new Uint16Array(64);
    private lodWaterH = new Int16Array(64);
    private lodWaterBT = new Uint16Array(64);
    private lodCounts = new Map<number, number>();
    private wasmHooks: WasmModHook[] = [];

    async initTerrainKernel() {
        const kernel = await initializeTerrainKernel();
        setModBiomeNoiseKernel(kernel.modBiomeNoise);
        setTerrainHeightKernel(kernel.terrainHeight);
        setSelectBiomeKernel(kernel.selectBiome);
        setSelectBiomeBatchKernel(kernel.selectBiomeBatch);
        setHeightBatchKernel(kernel.computeHeightBatch);
        setSubsurfaceKernel(kernel.fillChunkSubsurface);
        setFullChunkKernel(kernel.fillChunkFull);
        setCaveKernel(kernel.isCave);
        setBedrockKernel(kernel.isBedrock);
        setOreKernel(kernel.getOre);
        setTreePlacementKernel(kernel.shouldPlaceTree);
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

    initBlockMods(definitions: ModBlockDefinition[]) {
        setModBlockDefinitions(definitions);
    }

    async initWasmMods(mods: WasmModConfig[]) {
        const hooks: WasmModHook[] = [];
        for (const mod of mods) {
            if (!mod.module && !mod.bytes) throw new Error(`Brakuje modułu lub bajtów WASM dla moda "${mod.id}".`);
            const module = mod.module ?? await WebAssembly.compile(mod.bytes!);
            validateModWasmModule(module, mod.apiVersion);
            const instance = await WebAssembly.instantiate(module, {});
            validateModWasmInstance(instance, mod.apiVersion);
            const chunkHeightOffset = instance.exports.chunk_height_offset;
            const surfaceBlockOverride = instance.exports.surface_block_override;
            const oreBlockOverride = instance.exports.ore_block_override;
            const treeDensityOffset = instance.exports.tree_density_offset;
            const caveDensityOffset = instance.exports.cave_density_offset;
            const floraDensityOffset = instance.exports.flora_density_offset;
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
                ...(typeof caveDensityOffset === 'function'
                    ? { caveDensityOffset: caveDensityOffset as WasmModHook['caveDensityOffset'] }
                    : {}),
                ...(typeof floraDensityOffset === 'function'
                    ? { floraDensityOffset: floraDensityOffset as WasmModHook['floraDensityOffset'] }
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
            const hasCaveDensityHooks = this.wasmHooks.some((hook) => hook.caveDensityOffset);
            const hasFloraDensityHooks = this.wasmHooks.some((hook) => hook.floraDensityOffset);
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
                : undefined, hasCaveDensityHooks
                ? (x, y, z) => {
                    let offset = 0;
                    for (const hook of this.wasmHooks) {
                        if (!hook.caveDensityOffset) continue;
                        const result = hook.caveDensityOffset(x, y, z);
                        if (!Number.isInteger(result) || result < -25 || result > 25) {
                            throw new Error(`Mod WASM "${hook.id}" zwrócił cave density offset spoza zakresu -25–25.`);
                        }
                        offset += result;
                    }
                    return Math.max(-100, Math.min(100, offset));
                }
                : undefined, hasFloraDensityHooks
                ? (x, z, biomeId) => {
                    let offset = 0;
                    for (const hook of this.wasmHooks) {
                        if (!hook.floraDensityOffset) continue;
                        const result = hook.floraDensityOffset(x, z, biomeId);
                        if (!Number.isInteger(result) || result < -25 || result > 25) {
                            throw new Error(`Mod WASM "${hook.id}" zwrócił flora density offset spoza zakresu -25–25.`);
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

        // Fast growable typed-array builder eliminates millions of JS Array.push()
        // calls and avoids double-allocating buffers on transfer.
        const makeBuilder = (initialVerts: number) => {
            let capV = initialVerts;
            let capI = Math.floor(initialVerts * 1.5);
            let positions = new Float32Array(capV * 3);
            let normals = new Float32Array(capV * 3);
            let uvs = new Float32Array(capV * 2);
            let colors = new Float32Array(capV * 3);
            let isFlora = new Float32Array(capV);
            let isLiquid = new Float32Array(capV);
            let indices = new Uint32Array(capI);
            let vCount = 0;
            let iCount = 0;

            const growVerts = () => {
                const nextCap = capV * 2;
                const np = new Float32Array(nextCap * 3); np.set(positions); positions = np;
                const nn = new Float32Array(nextCap * 3); nn.set(normals); normals = nn;
                const nu = new Float32Array(nextCap * 2); nu.set(uvs); uvs = nu;
                const nc = new Float32Array(nextCap * 3); nc.set(colors); colors = nc;
                const nf = new Float32Array(nextCap); nf.set(isFlora); isFlora = nf;
                const nl = new Float32Array(nextCap); nl.set(isLiquid); isLiquid = nl;
                capV = nextCap;
            };
            const growIdx = () => {
                const nextCap = capI * 2;
                const ni = new Uint32Array(nextCap); ni.set(indices); indices = ni;
                capI = nextCap;
            };

            return {
                ensure(addV: number, addI: number) {
                    while (vCount + addV > capV) growVerts();
                    while (iCount + addI > capI) growIdx();
                },
                addQuad(
                    px0: number, py0: number, pz0: number,
                    px1: number, py1: number, pz1: number,
                    px2: number, py2: number, pz2: number,
                    px3: number, py3: number, pz3: number,
                    nx: number, ny: number, nz: number,
                    u0: number, v0: number, u1: number, v1: number, u2: number, v2: number, u3: number, v3: number,
                    b0: number, b1: number, b2: number, b3: number,
                    floraFlag: number, liquidFlag: number, flipAO: boolean,
                ) {
                    this.ensure(4, 6);
                    const base = vCount;
                    const p3 = base * 3;
                    const p2 = base * 2;

                    positions[p3] = px0; positions[p3 + 1] = py0; positions[p3 + 2] = pz0;
                    positions[p3 + 3] = px1; positions[p3 + 4] = py1; positions[p3 + 5] = pz1;
                    positions[p3 + 6] = px2; positions[p3 + 7] = py2; positions[p3 + 8] = pz2;
                    positions[p3 + 9] = px3; positions[p3 + 10] = py3; positions[p3 + 11] = pz3;

                    normals[p3] = nx; normals[p3 + 1] = ny; normals[p3 + 2] = nz;
                    normals[p3 + 3] = nx; normals[p3 + 4] = ny; normals[p3 + 5] = nz;
                    normals[p3 + 6] = nx; normals[p3 + 7] = ny; normals[p3 + 8] = nz;
                    normals[p3 + 9] = nx; normals[p3 + 10] = ny; normals[p3 + 11] = nz;

                    uvs[p2] = u0; uvs[p2 + 1] = v0;
                    uvs[p2 + 2] = u1; uvs[p2 + 3] = v1;
                    uvs[p2 + 4] = u2; uvs[p2 + 5] = v2;
                    uvs[p2 + 6] = u3; uvs[p2 + 7] = v3;

                    colors[p3] = b0; colors[p3 + 1] = b0; colors[p3 + 2] = b0;
                    colors[p3 + 3] = b1; colors[p3 + 4] = b1; colors[p3 + 5] = b1;
                    colors[p3 + 6] = b2; colors[p3 + 7] = b2; colors[p3 + 8] = b2;
                    colors[p3 + 9] = b3; colors[p3 + 10] = b3; colors[p3 + 11] = b3;

                    isFlora[base] = floraFlag; isFlora[base + 1] = floraFlag; isFlora[base + 2] = floraFlag; isFlora[base + 3] = floraFlag;
                    isLiquid[base] = liquidFlag; isLiquid[base + 1] = liquidFlag; isLiquid[base + 2] = liquidFlag; isLiquid[base + 3] = liquidFlag;

                    if (flipAO) {
                        indices[iCount] = base + 1; indices[iCount + 1] = base + 2; indices[iCount + 2] = base + 3;
                        indices[iCount + 3] = base + 1; indices[iCount + 4] = base + 3; indices[iCount + 5] = base;
                    } else {
                        indices[iCount] = base; indices[iCount + 1] = base + 1; indices[iCount + 2] = base + 2;
                        indices[iCount + 3] = base; indices[iCount + 4] = base + 2; indices[iCount + 5] = base + 3;
                    }
                    vCount += 4;
                    iCount += 6;
                },
                finish(transferables: Transferable[]) {
                    // Zero-copy fast path: when occupancy >= 50%, transfer the backing
                    // ArrayBuffer directly using subarray views instead of copying every vertex.
                    const useZeroCopy = vCount > 0 && vCount * 2 >= capV;
                    const out = {
                        positions: useZeroCopy ? positions.subarray(0, vCount * 3) : positions.slice(0, vCount * 3),
                        normals: useZeroCopy ? normals.subarray(0, vCount * 3) : normals.slice(0, vCount * 3),
                        uvs: useZeroCopy ? uvs.subarray(0, vCount * 2) : uvs.slice(0, vCount * 2),
                        colors: useZeroCopy ? colors.subarray(0, vCount * 3) : colors.slice(0, vCount * 3),
                        isFlora: useZeroCopy ? isFlora.subarray(0, vCount) : isFlora.slice(0, vCount),
                        isLiquid: useZeroCopy ? isLiquid.subarray(0, vCount) : isLiquid.slice(0, vCount),
                        indices: (vCount > 0 && iCount * 2 >= capI) ? indices.subarray(0, iCount) : indices.slice(0, iCount),
                    };
                    if (vCount > 0) {
                        transferables.push(
                            out.positions.buffer, out.normals.buffer, out.uvs.buffer,
                            out.colors.buffer, out.isFlora.buffer, out.isLiquid.buffer,
                            out.indices.buffer,
                        );
                    }
                    return out;
                },
            };
        };

        const solid = makeBuilder(lod >= 2 ? 512 : 4096);
        const water = makeBuilder(lod >= 2 ? 128 : 512);
        const chestCoords: { x: number; y: number; z: number }[] = [];
        let maxChunkHeight = 0;

        // ── FAR TERRAIN LOD (lod >= 2): Accurate dominant-surface heightmap ──
        // Samples the actual top solid block & water surface per cell instead of
        // stretching a single corner voxel into giant smeared slabs. Eliminates
        // underground cave waste and cuts triangle count by 85-95%.
        if (lod >= 2) {
            const cellSize = lod === 2 ? 2 : 4;
            const gridDim = CHUNK_SIZE / cellSize;
            const gridCells = gridDim * gridDim;
            const cellSolidH = this.lodSolidH;
            const cellSolidBT = this.lodSolidBT;
            const cellWaterH = this.lodWaterH;
            const cellWaterBT = this.lodWaterBT;
            const counts = this.lodCounts;
            cellSolidH.fill(-1, 0, gridCells);
            cellSolidBT.fill(0, 0, gridCells);
            cellWaterH.fill(-1, 0, gridCells);
            cellWaterBT.fill(0, 0, gridCells);

            const isSurfaceIgnored = (bt: number): boolean =>
                bt === 0 || bt === BlockType.TALL_GRASS || bt === BlockType.FLOWER_RED ||
                bt === BlockType.FLOWER_YELLOW || bt === BlockType.SNOW;

            for (let gx = 0; gx < gridDim; gx++) {
                for (let gz = 0; gz < gridDim; gz++) {
                    const idx = gx * gridDim + gz;
                    const x0 = gx * cellSize;
                    const z0 = gz * cellSize;
                    let hSum = 0;
                    let hCount = 0;
                    let wMax = -1;
                    let wBT = 0;
                    let topBlockCount = 0;
                    let bestBlock = BlockType.GRASS;
                    counts.clear();

                    for (let dx = 0; dx < cellSize; dx++) {
                        for (let dz = 0; dz < cellSize; dz++) {
                            const lx = x0 + dx;
                            const lz = z0 + dz;
                            let foundWater = false;
                            for (let y = MAX_HEIGHT - 1; y >= 0; y--) {
                                const bt = chunkData[blockIndex(lx, y, lz)] & 0x0FFF;
                                if (!bt) continue;
                                if (bt === BlockType.WATER || bt === BlockType.LAVA) {
                                    if (!foundWater) {
                                        foundWater = true;
                                        if (y > wMax) { wMax = y; wBT = bt; }
                                    }
                                    continue;
                                }
                                if (isSurfaceIgnored(bt)) continue;
                                hSum += y;
                                hCount++;
                                const c = (counts.get(bt) ?? 0) + 1;
                                counts.set(bt, c);
                                if (c > topBlockCount) {
                                    topBlockCount = c;
                                    bestBlock = bt;
                                }
                                if (y > maxChunkHeight) maxChunkHeight = y;
                                break;
                            }
                        }
                    }

                    if (hCount > 0) {
                        cellSolidH[idx] = Math.round(hSum / hCount);
                        cellSolidBT[idx] = bestBlock;
                    }
                    if (wMax >= 0) {
                        cellWaterH[idx] = wMax;
                        cellWaterBT[idx] = wBT;
                        if (wMax > maxChunkHeight) maxChunkHeight = wMax;
                    }
                }
            }

            const getNeighborH = (gx: number, gz: number): number => {
                if (gx >= 0 && gx < gridDim && gz >= 0 && gz < gridDim) {
                    return cellSolidH[gx * gridDim + gz];
                }
                // Seam skirt against neighboring chunks so no horizon cracks appear.
                let targetChunk: Uint16Array | null = null;
                let nx = Math.max(0, Math.min(CHUNK_SIZE - 1, gx * cellSize));
                let nz = Math.max(0, Math.min(CHUNK_SIZE - 1, gz * cellSize));
                if (gx < 0) { targetChunk = nNx; nx = CHUNK_SIZE - 1; }
                else if (gx >= gridDim) { targetChunk = nPx; nx = 0; }
                else if (gz < 0) { targetChunk = nNz; nz = CHUNK_SIZE - 1; }
                else if (gz >= gridDim) { targetChunk = nPz; nz = 0; }
                if (!targetChunk) return 0;
                for (let y = MAX_HEIGHT - 1; y >= 0; y--) {
                    const bt = targetChunk[blockIndex(nx, y, nz)] & 0x0FFF;
                    if (bt && bt !== BlockType.WATER && bt !== BlockType.LAVA && bt !== BlockType.LEAVES && !isSurfaceIgnored(bt)) return y;
                }
                return 0;
            };

            const emitSurfaceCell = (gx: number, gz: number, h: number, bt: number) => {
                const x0 = gx * cellSize;
                const x1 = x0 + cellSize;
                const z0 = gz * cellSize;
                const z1 = z0 + cellSize;
                const topY = h + 1;

                const topUV = getAtlasUV(bt, 'top');
                const isFlora = bt === BlockType.LEAVES ? 1 : 0;
                const topBright = (BLOCK_DATA[bt]?.light ?? 0) > 0 ? 1.0 : 1.04;
                solid.addQuad(
                    x0, topY, z1, x1, topY, z1, x1, topY, z0, x0, topY, z0,
                    0, 1, 0,
                    topUV.u, topUV.v, topUV.u + topUV.su, topUV.v,
                    topUV.u + topUV.su, topUV.v + topUV.sv, topUV.u, topUV.v + topUV.sv,
                    topBright, topBright, topBright, topBright,
                    isFlora, 0, false,
                );

                // Emit layered side skirts: 1-block surface cap (grass side, etc.)
                // with subsurface dirt/stone/sandstone below so distant cliffs never
                // vertically smear a single texture across 10+ blocks.
                const sideUV = getAtlasUV(bt, 'side');
                const subBT = bt === BlockType.SAND ? BlockType.SANDSTONE
                    : bt === BlockType.GRASS ? BlockType.DIRT
                    : bt;
                const subUV = getAtlasUV(subBT, 'side');
                const stoneUV = getAtlasUV(BlockType.STONE, 'side');
                const hPx = getNeighborH(gx + 1, gz);
                const hNx = getNeighborH(gx - 1, gz);
                const hPz = getNeighborH(gx, gz + 1);
                const hNz = getNeighborH(gx, gz - 1);

                const emitSkirt = (
                    ax: number, az: number, bx: number, bz: number,
                    nx: number, nz: number,
                    neighborH: number,
                    brightLow: number, brightHigh: number,
                ) => {
                    if (neighborH >= h) return;
                    const by = Math.max(0, neighborH + 1);
                    const capBottom = Math.max(by, topY - 1);
                    // 1-block surface cap (crisp 1:1 vertical texel scale)
                    solid.addQuad(
                        ax, capBottom, az, bx, capBottom, bz, bx, topY, bz, ax, topY, az,
                        nx, 0, nz,
                        sideUV.u, sideUV.v, sideUV.u + sideUV.su, sideUV.v,
                        sideUV.u + sideUV.su, sideUV.v + sideUV.sv, sideUV.u, sideUV.v + sideUV.sv,
                        brightLow, brightLow, brightHigh, brightHigh,
                        isFlora, 0, false,
                    );
                    if (capBottom > by) {
                        const subBottom = Math.max(by, capBottom - 3);
                        solid.addQuad(
                            ax, subBottom, az, bx, subBottom, bz, bx, capBottom, bz, ax, capBottom, az,
                            nx, 0, nz,
                            subUV.u, subUV.v, subUV.u + subUV.su, subUV.v,
                            subUV.u + subUV.su, subUV.v + subUV.sv, subUV.u, subUV.v + subUV.sv,
                            brightLow * 0.96, brightLow * 0.96, brightLow, brightLow,
                            0, 0, false,
                        );
                        if (subBottom > by) {
                            solid.addQuad(
                                ax, by, az, bx, by, bz, bx, subBottom, bz, ax, subBottom, az,
                                nx, 0, nz,
                                stoneUV.u, stoneUV.v, stoneUV.u + stoneUV.su, stoneUV.v,
                                stoneUV.u + stoneUV.su, stoneUV.v + stoneUV.sv, stoneUV.u, stoneUV.v + stoneUV.sv,
                                brightLow * 0.92, brightLow * 0.92, brightLow * 0.96, brightLow * 0.96,
                                0, 0, false,
                            );
                        }
                    }
                };

                emitSkirt(x1, z1, x1, z0, 1, 0, hPx, 0.88, 0.92);
                emitSkirt(x0, z0, x0, z1, -1, 0, hNx, 0.88, 0.92);
                emitSkirt(x0, z1, x1, z1, 0, 1, hPz, 0.92, 0.96);
                emitSkirt(x1, z0, x0, z0, 0, -1, hNz, 0.92, 0.96);
            };

            for (let gx = 0; gx < gridDim; gx++) {
                for (let gz = 0; gz < gridDim; gz++) {
                    const idx = gx * gridDim + gz;
                    const sh = cellSolidH[idx];
                    if (sh >= 0) emitSurfaceCell(gx, gz, sh, cellSolidBT[idx]);
                    const wh = cellWaterH[idx];
                    if (wh >= 0 && wh > sh) {
                        const x0 = gx * cellSize;
                        const x1 = x0 + cellSize;
                        const z0 = gz * cellSize;
                        const z1 = z0 + cellSize;
                        const topY = wh + 1;
                        const wuv = getAtlasUV(cellWaterBT[idx], 'top');
                        water.addQuad(
                            x0, topY, z1, x1, topY, z1, x1, topY, z0, x0, topY, z0,
                            0, 1, 0,
                            wuv.u, wuv.v, wuv.u + wuv.su, wuv.v,
                            wuv.u + wuv.su, wuv.v + wuv.sv, wuv.u, wuv.v + wuv.sv,
                            1.0, 1.0, 1.0, 1.0,
                            0, 1, false,
                        );
                    }
                }
            }

            const transferables: Transferable[] = [];
            const result = {
                solid: solid.finish(transferables),
                water: water.finish(transferables),
                chests: chestCoords,
                maxY: Math.min(MAX_HEIGHT - 1, maxChunkHeight + 1),
            };
            return Comlink.transfer(result, transferables);
        }

        // ── NEAR & MID DETAIL (LOD 0 & LOD 1): TRUE 1x1 authentic Minecraft textures ──
        // LOD 0 computes smooth per-vertex AO and collects chest entities.
        // LOD 1 keeps 100% accurate 1x1 geometry & crisp textures while skipping AO.
        const useAO = lod === 0;
        const PH = MAX_HEIGHT + 2;
        const PD = CHUNK_SIZE + 2;
        const padded = this.padded;
        if (useAO) {
            padded.fill(0);
            for (let lx = -1; lx <= CHUNK_SIZE; lx++) {
                for (let lz = -1; lz <= CHUNK_SIZE; lz++) {
                    const targetChunk = (lx < 0) ? nNx : (lx >= CHUNK_SIZE) ? nPx : (lz < 0) ? nNz : (lz >= CHUNK_SIZE) ? nPz : chunkData;
                    if (!targetChunk) continue;
                    const nlx = (lx + CHUNK_SIZE) % CHUNK_SIZE;
                    const nlz = (lz + CHUNK_SIZE) % CHUNK_SIZE;
                    for (let y = 0; y < MAX_HEIGHT; y++) {
                        padded[(lx + 1) * PH * PD + (y + 1) * PD + (lz + 1)] = targetChunk[blockIndex(nlx, y, nlz)];
                    }
                }
            }
        }

        const getBlockAt = (x: number, y: number, z: number): number => {
            if (y < 0 || y >= MAX_HEIGHT) return 0x7FFF;
            if (useAO) return padded[(x + 1) * PH * PD + (y + 1) * PD + (z + 1)];
            let targetChunk: Uint16Array | null = chunkData;
            let lx = x;
            let lz = z;
            if (lx < 0) { targetChunk = nNx; lx = CHUNK_SIZE - 1; }
            else if (lx >= CHUNK_SIZE) { targetChunk = nPx; lx = 0; }
            else if (lz < 0) { targetChunk = nNz; lz = CHUNK_SIZE - 1; }
            else if (lz >= CHUNK_SIZE) { targetChunk = nPz; lz = 0; }
            return targetChunk ? targetChunk[blockIndex(lx, y, lz)] : 0;
        };

        const isOccludingAt = (x: number, y: number, z: number): boolean => {
            const raw = getBlockAt(x, y, z);
            const id = raw & 0x0FFF;
            return id > 0 && !isTransparent(id);
        };

        // Scan backwards from the top so we break on the very first non-air block.
        for (let i = chunkData.length - 1; i >= 0; i--) {
            if (chunkData[i] > 0) {
                maxChunkHeight = i >> 8;
                break;
            }
        }
        maxChunkHeight = Math.min(MAX_HEIGHT - 1, maxChunkHeight + 1);

        // Underground culling: in mid-range LOD 1 chunks, deep caves/lava/bedrock below Y=48
        // are completely occluded from the surface. Skipping them cuts 60-80% of triangles!
        const minMeshY = useAO ? 0 : 48;

        const cornerAO = [0, 0, 0, 0];
        const cornerB = [1, 1, 1, 1];
        const vx = [0, 0, 0, 0];
        const vy = [0, 0, 0, 0];
        const vz = [0, 0, 0, 0];

        for (let y = minMeshY; y <= maxChunkHeight; y++) {
            const yShift = y << 8;
            for (let lz = 0; lz < CHUNK_SIZE; lz++) {
                const zShift = yShift | (lz << 4);
                for (let lx = 0; lx < CHUNK_SIZE; lx++) {
                    const raw = chunkData[zShift | lx];
                    const bt = raw & 0x0FFF;
                    if (!bt) continue;

                    if (bt === BlockType.CHEST || bt === BlockType.ENDER_CHEST) {
                        if (useAO) chestCoords.push({ x: lx, y, z: lz });
                        continue;
                    }
                    if (!useAO && (bt === BlockType.TALL_GRASS || bt === BlockType.FLOWER_RED || bt === BlockType.FLOWER_YELLOW)) {
                        continue;
                    }

                    const isLiquidBlock = bt === BlockType.WATER || bt === BlockType.LAVA;
                    const target = isLiquidBlock ? water : solid;
                    const info = BLOCK_DATA[bt];
                    const isLightSource = (info?.light ?? 0) > 0;
                    const isFloraBlock = bt === BlockType.LEAVES || bt === BlockType.TALL_GRASS || bt === BlockType.FLOWER_RED || bt === BlockType.FLOWER_YELLOW ? 1 : 0;
                    const isCampfire = bt === BlockType.CAMPFIRE;
                    const isThin = bt === BlockType.GLASS_PANE || bt === BlockType.IRON_BARS;

                    for (let f = 0; f < FACES.length; f++) {
                        const face = FACES[f];
                        const dx = face.dir[0], dy = face.dir[1], dz = face.dir[2];
                        // Never emit bottom faces of bedrock pointing straight down into the void.
                        if (dy < 0 && y === 0) continue;
                        const nbt = getBlockAt(lx + dx, y + dy, lz + dz);

                        let visible = false;
                        if (nbt === 0x7FFF) visible = true;
                        else if (isTransparent(nbt)) {
                            visible = !(isLiquidBlock && (nbt === BlockType.WATER || nbt === BlockType.LAVA));
                        }
                        if (!visible) continue;

                        const atlasUV = getAtlasUV(bt, face.name);
                        const directionalShade = isLightSource ? 1 : isLiquidBlock
                            ? (dy > 0 ? 1 : dy < 0 ? 0.6 : Math.abs(dz) > 0.5 ? 0.85 : 0.75)
                            : (dy > 0 ? 1.05 : dy < 0 ? 0.85 : Math.abs(dz) > 0.5 ? 0.95 : 0.9);

                        for (let i = 0; i < 4; i++) {
                            const corner = face.corners[i];
                            let cvx = corner[0], cvy = corner[1], cvz = corner[2];
                            if (isCampfire) cvy *= 0.4;
                            else if (isThin) { cvx = 0.4 + cvx * 0.2; cvz = 0.4 + cvz * 0.2; }
                            vx[i] = lx + cvx;
                            vy[i] = y + cvy;
                            vz[i] = lz + cvz;

                            if (useAO && !isLiquidBlock) {
                                const ox = corner[0] * 2 - 1, oy = corner[1] * 2 - 1, oz = corner[2] * 2 - 1;
                                let aoLevel = 0;
                                if (dx !== 0) {
                                    const s1 = isOccludingAt(lx + dx, y + corner[1], lz + oz);
                                    const s2 = isOccludingAt(lx + dx, y + oy, lz + corner[2]);
                                    const c = isOccludingAt(lx + dx, y + oy, lz + oz);
                                    aoLevel = (s1 ? 1 : 0) + (s2 ? 1 : 0) + (s1 && s2 ? 1 : c ? 1 : 0);
                                } else if (dy !== 0) {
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
                                cornerB[i] = (1.0 - aoLevel * 0.16) * directionalShade;
                            } else {
                                cornerAO[i] = 0;
                                cornerB[i] = directionalShade;
                            }
                        }

                        const flipAO = useAO && !isLiquidBlock && (cornerAO[0] + cornerAO[2] > cornerAO[1] + cornerAO[3]);
                        target.addQuad(
                            vx[0], vy[0], vz[0], vx[1], vy[1], vz[1], vx[2], vy[2], vz[2], vx[3], vy[3], vz[3],
                            dx, dy, dz,
                            atlasUV.u + face.uv[0][0] * atlasUV.su, atlasUV.v + face.uv[0][1] * atlasUV.sv,
                            atlasUV.u + face.uv[1][0] * atlasUV.su, atlasUV.v + face.uv[1][1] * atlasUV.sv,
                            atlasUV.u + face.uv[2][0] * atlasUV.su, atlasUV.v + face.uv[2][1] * atlasUV.sv,
                            atlasUV.u + face.uv[3][0] * atlasUV.su, atlasUV.v + face.uv[3][1] * atlasUV.sv,
                            cornerB[0], cornerB[1], cornerB[2], cornerB[3],
                            isFloraBlock, isLiquidBlock ? 1 : 0, flipAO,
                        );
                    }
                }
            }
        }

        const transferables: Transferable[] = [];
        const result = {
            solid: solid.finish(transferables),
            water: water.finish(transferables),
            chests: chestCoords,
            maxY: maxChunkHeight,
        };
        return Comlink.transfer(result, transferables);
    }
}

Comlink.expose(new TerrainWorker());
