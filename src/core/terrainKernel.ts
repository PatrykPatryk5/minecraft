import terrainKernelUrl from '../../terrainKernel.wasm?url';

export interface TerrainKernel {
    version: number;
    modBiomeNoise: (x: number, z: number, seed: number) => number;
    terrainHeight: (biome: number, cont: number, detail: number, mountain: number, offset: number) => number;
    selectBiome: (temp: number, moist: number, cont: number) => number;
    selectBiomeBatch: (climate: Float64Array) => Uint8Array;
    computeHeightBatch: (params: Float64Array) => Int16Array;
    fillChunkSubsurface: (wx0: number, wz0: number, seed: number, caveBias: number) => Uint16Array<ArrayBuffer>;
    fillChunkFull: (wx0: number, wz0: number, seed: number, caveBias: number) => Uint16Array<ArrayBuffer>;
    computeMaxChunkHeight: () => number;
    computeChunkSolidCount: () => number;
    computeChunkChecksum: () => number;
    countExposedColumns: () => number;
    packBlockIndex: (x: number, y: number, z: number) => number;
    computeLightingLevel: (sunlight: number, blockLight: number) => number;
    computeFallDamage: (fallDistance: number) => number;
    computeArmorReduction: (damage: number, armorPoints: number) => number;
    computeMiningTime: (hardness: number, toolTier: number, efficiencyLevel: number, isCorrectTool: boolean) => number;
    computeExplosionFalloff: (distance: number, power: number) => number;
    isFlammableBlock: (id: number) => boolean;
    isChunkEmpty: () => boolean;
    computeColumnHeightmap: () => Int16Array;
    computeVertexAO: (s1: number, s2: number, c: number) => number;
    scanLightSources: () => Int32Array;
    isCave: (x: number, y: number, z: number, seed: number, densityBias: number) => boolean;
    isBedrock: (x: number, y: number, z: number, seed: number) => boolean;
    getOre: (x: number, y: number, z: number, seed: number) => number;
    hash2D: (x: number, z: number, seed: number) => number;
    valueNoise3D: (x: number, y: number, z: number, seed: number) => number;
    shouldPlaceTree: (wx: number, wz: number, biome: number, seed: number, densityOffset: number) => boolean;
}

let terrainKernelPromise: Promise<TerrainKernel> | null = null;

export function initializeTerrainKernel(): Promise<TerrainKernel> {
    if (!terrainKernelPromise) {
        terrainKernelPromise = (async () => {
            const response = await fetch(terrainKernelUrl);
            if (!response.ok) throw new Error(`Nie można pobrać kernelu WASM (${response.status}).`);
            const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {
                env: {
                    abort: (message?: number, fileName?: number, line?: number, column?: number) => {
                        throw new Error(`Terrain WASM aborted (message=${message ?? 0}, file=${fileName ?? 0}, line=${line ?? 0}, column=${column ?? 0}).`);
                    },
                },
            });
            const ex = instance.exports;
            const noise = ex.modBiomeNoise;
            const height = ex.terrainHeight;
            const selectBiome = ex.selectBiome;
            const selectBiomeBatch = ex.selectBiomeBatch;
            const computeHeightBatch = ex.computeHeightBatch;
            const isCave = ex.isCaveKernel;
            const isBedrock = ex.isBedrockKernel;
            const getOre = ex.getOreKernel;
            const hash2D = ex.hash2D;
            const valueNoise3D = ex.valueNoise3D;
            const shouldPlaceTree = ex.shouldPlaceTree;
            const kernelVersion = ex.kernelVersion;
            const inputPtr = ex.biomeBatchInputPtr;
            const outputPtr = ex.biomeBatchOutputPtr;
            const hInputPtr = ex.heightBatchInputPtr;
            const hOutputPtr = ex.heightBatchOutputPtr;
            const fillChunkSubsurface = ex.fillChunkSubsurface;
            const fillChunkSurfaceAndWater = ex.fillChunkSurfaceAndWater;
            const computeMaxChunkHeight = ex.computeMaxChunkHeight;
            const computeChunkSolidCount = ex.computeChunkSolidCount;
            const computeChunkChecksum = ex.computeChunkChecksum;
            const countExposedColumns = ex.countExposedColumns;
            const packBlockIndex = ex.packBlockIndex;
            const computeLightingLevel = ex.computeLightingLevel;
            const computeFallDamage = ex.computeFallDamage;
            const computeArmorReduction = ex.computeArmorReduction;
            const computeMiningTime = ex.computeMiningTime;
            const computeExplosionFalloff = ex.computeExplosionFalloff;
            const isFlammableBlock = ex.isFlammableBlock;
            const isChunkEmpty = ex.isChunkEmpty;
            const computeColumnHeightmap = ex.computeColumnHeightmap;
            const computeVertexAO = ex.computeVertexAO;
            const scanLightSourcesInChunk = ex.scanLightSourcesInChunk;
            const lightIndexBufPtr = ex.lightIndexBufPtr;
            const chunkBlocksPtr = ex.chunkBlocksPtr;
            const memory = ex.memory;

            if (
                typeof noise !== 'function' ||
                typeof height !== 'function' ||
                typeof selectBiome !== 'function' ||
                typeof selectBiomeBatch !== 'function' ||
                typeof computeHeightBatch !== 'function' ||
                typeof fillChunkSubsurface !== 'function' ||
                typeof fillChunkSurfaceAndWater !== 'function' ||
                typeof computeMaxChunkHeight !== 'function' ||
                typeof computeChunkSolidCount !== 'function' ||
                typeof computeChunkChecksum !== 'function' ||
                typeof countExposedColumns !== 'function' ||
                typeof packBlockIndex !== 'function' ||
                typeof computeLightingLevel !== 'function' ||
                typeof computeFallDamage !== 'function' ||
                typeof computeArmorReduction !== 'function' ||
                typeof computeMiningTime !== 'function' ||
                typeof computeExplosionFalloff !== 'function' ||
                typeof isFlammableBlock !== 'function' ||
                typeof isChunkEmpty !== 'function' ||
                typeof computeColumnHeightmap !== 'function' ||
                typeof computeVertexAO !== 'function' ||
                typeof scanLightSourcesInChunk !== 'function' ||
                typeof lightIndexBufPtr !== 'function' ||
                typeof chunkBlocksPtr !== 'function' ||
                typeof isCave !== 'function' ||
                typeof isBedrock !== 'function' ||
                typeof getOre !== 'function' ||
                typeof hash2D !== 'function' ||
                typeof valueNoise3D !== 'function' ||
                typeof shouldPlaceTree !== 'function' ||
                typeof kernelVersion !== 'function' ||
                typeof inputPtr !== 'function' ||
                typeof outputPtr !== 'function' ||
                typeof hInputPtr !== 'function' ||
                typeof hOutputPtr !== 'function' ||
                !(memory instanceof WebAssembly.Memory)
            ) {
                throw new Error('Kernel WASM nie eksportuje wymaganych funkcji terenu v4.');
            }

            const inputOffset = Number(inputPtr());
            const outputOffset = Number(outputPtr());
            const hInputOffset = Number(hInputPtr());
            const hOutputOffset = Number(hOutputPtr());
            const blocksOffset = Number(chunkBlocksPtr());
            const lightIdxOffset = Number(lightIndexBufPtr());
            const version = Number(kernelVersion());
            (globalThis as any).__minecraftWasmStatus = `WASM v${version} active`;

            // Cache typed-array views over WASM linear memory (auto-rebuilt only if memory grows).
            let cachedBuffer: ArrayBufferLike | null = null;
            let climateView: Float64Array | null = null;
            let biomeOutView: Uint8Array | null = null;
            let hInView: Float64Array | null = null;
            let hOutView: Int16Array | null = null;
            let blocksView: Uint16Array | null = null;
            let lightIdxView: Int32Array | null = null;

            const ensureViews = () => {
                if (cachedBuffer === memory.buffer) return;
                cachedBuffer = memory.buffer;
                climateView = new Float64Array(cachedBuffer, inputOffset, 256 * 3);
                biomeOutView = new Uint8Array(cachedBuffer, outputOffset, 256);
                hInView = new Float64Array(cachedBuffer, hInputOffset, 256 * 4);
                hOutView = new Int16Array(cachedBuffer, hOutputOffset, 256);
                blocksView = new Uint16Array(cachedBuffer, blocksOffset, 65536);
                lightIdxView = new Int32Array(cachedBuffer, lightIdxOffset, 1024);
            };
            ensureViews();

            return {
                version,
                modBiomeNoise: (x, z, seed) => Number(noise(x, z, seed)),
                terrainHeight: (biome, cont, detail, mountain, offset) => Number(height(biome, cont, detail, mountain, offset)),
                selectBiome: (temp, moist, cont) => Number(selectBiome(temp, moist, cont)),
                selectBiomeBatch: (climate) => {
                    ensureViews();
                    const count = Math.min(256, Math.floor(climate.length / 3));
                    climateView!.set(climate.subarray(0, count * 3));
                    selectBiomeBatch(count);
                    return biomeOutView!.slice(0, count);
                },
                computeHeightBatch: (params) => {
                    ensureViews();
                    const count = Math.min(256, Math.floor(params.length / 4));
                    hInView!.set(params.subarray(0, count * 4));
                    computeHeightBatch(count);
                    return hOutView!.slice(0, count);
                },
                fillChunkSubsurface: (wx0, wz0, seed, caveBias) => {
                    ensureViews();
                    fillChunkSubsurface(wx0, wz0, seed, caveBias);
                    return blocksView!.slice();
                },
                fillChunkFull: (wx0, wz0, seed, caveBias) => {
                    ensureViews();
                    fillChunkSubsurface(wx0, wz0, seed, caveBias);
                    fillChunkSurfaceAndWater();
                    return blocksView!.slice();
                },
                computeMaxChunkHeight: () => Number(computeMaxChunkHeight()),
                computeChunkSolidCount: () => Number(computeChunkSolidCount()),
                computeChunkChecksum: () => Number(computeChunkChecksum()) >>> 0,
                countExposedColumns: () => Number(countExposedColumns()),
                packBlockIndex: (x, y, z) => Number(packBlockIndex(x, y, z)),
                computeLightingLevel: (sunlight, blockLight) => Number(computeLightingLevel(sunlight, blockLight)),
                computeFallDamage: (fallDistance) => Number(computeFallDamage(fallDistance)),
                computeArmorReduction: (damage, armorPoints) => Number(computeArmorReduction(damage, armorPoints)),
                computeMiningTime: (hardness, toolTier, efficiencyLevel, isCorrectTool) =>
                    Number(computeMiningTime(hardness, toolTier, efficiencyLevel, isCorrectTool ? 1 : 0)),
                computeExplosionFalloff: (distance, power) => Number(computeExplosionFalloff(distance, power)),
                isFlammableBlock: (id) => Number(isFlammableBlock(id)) === 1,
                isChunkEmpty: () => Number(isChunkEmpty()) === 1,
                computeColumnHeightmap: () => {
                    ensureViews();
                    computeColumnHeightmap();
                    return hOutView!.slice(0, 256);
                },
                computeVertexAO: (s1, s2, c) => Number(computeVertexAO(s1, s2, c)),
                scanLightSources: () => {
                    ensureViews();
                    const count = Number(scanLightSourcesInChunk());
                    return lightIdxView!.slice(0, count);
                },
                isCave: (x, y, z, seed, densityBias) => Number(isCave(x, y, z, seed, densityBias)) === 1,
                isBedrock: (x, y, z, seed) => Number(isBedrock(x, y, z, seed)) === 1,
                getOre: (x, y, z, seed) => Number(getOre(x, y, z, seed)),
                hash2D: (x, z, seed) => Number(hash2D(x, z, seed)) >>> 0,
                valueNoise3D: (x, y, z, seed) => Number(valueNoise3D(x, y, z, seed)),
                shouldPlaceTree: (wx, wz, biome, seed, densityOffset) =>
                    Number(shouldPlaceTree(wx, wz, biome, seed, densityOffset)) === 1,
            };
        })();
    }
    return terrainKernelPromise;
}
