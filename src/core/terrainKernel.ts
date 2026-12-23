import terrainKernelUrl from '../../terrainKernel.wasm?url';

export interface TerrainKernel {
    modBiomeNoise: (x: number, z: number, seed: number) => number;
}

let terrainKernelPromise: Promise<TerrainKernel> | null = null;

export function initializeTerrainKernel(): Promise<TerrainKernel> {
    if (!terrainKernelPromise) {
        terrainKernelPromise = (async () => {
            const response = await fetch(terrainKernelUrl);
            if (!response.ok) throw new Error(`Nie można pobrać kernelu WASM (${response.status}).`);
            const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
            const noise = instance.exports.modBiomeNoise;
            if (typeof noise !== 'function') throw new Error('Kernel WASM nie eksportuje modBiomeNoise.');
            return {
                modBiomeNoise: (x, z, seed) => Number(noise(x, z, seed)),
            };
        })();
    }
    return terrainKernelPromise;
}
