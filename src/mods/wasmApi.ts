import type { ModWasmApiVersion } from './types';

const MAX_EXPORTED_WASM_MEMORY_BYTES = 16 * 1024 * 1024;
const MAX_EXPORTED_WASM_TABLE_ELEMENTS = 16_384;

export function validateModWasmModule(module: WebAssembly.Module, apiVersion: ModWasmApiVersion): void {
    if (WebAssembly.Module.imports(module).length > 0) {
        throw new Error('Moduł WASM nie może importować funkcji ani pamięci hosta.');
    }

    const exports = WebAssembly.Module.exports(module);
    const requiredFunctions = apiVersion >= 7
        ? ['mod_api_version', 'chunk_height_offset', 'surface_block_override', 'ore_block_override', 'tree_density_offset', 'cave_density_offset', 'flora_density_offset', 'structure_density_offset']
        : apiVersion >= 6
        ? ['mod_api_version', 'chunk_height_offset', 'surface_block_override', 'ore_block_override', 'tree_density_offset', 'cave_density_offset', 'flora_density_offset']
        : apiVersion >= 5
        ? ['mod_api_version', 'chunk_height_offset', 'surface_block_override', 'ore_block_override', 'tree_density_offset', 'cave_density_offset']
        : apiVersion >= 4
        ? ['mod_api_version', 'chunk_height_offset', 'surface_block_override', 'ore_block_override', 'tree_density_offset']
        : apiVersion >= 3
        ? ['mod_api_version', 'chunk_height_offset', 'surface_block_override', 'ore_block_override']
        : apiVersion === 2
        ? ['mod_api_version', 'chunk_height_offset', 'surface_block_override']
        : ['mod_api_version', 'chunk_height_offset'];
    for (const name of requiredFunctions) {
        if (!exports.some((entry) => entry.name === name && entry.kind === 'function')) {
            throw new Error(`Moduł WASM nie eksportuje wymaganej funkcji "${name}".`);
        }
    }
}

export function validateModWasmInstance(instance: WebAssembly.Instance, apiVersion: ModWasmApiVersion): void {
    for (const exported of Object.values(instance.exports)) {
        if (exported instanceof WebAssembly.Memory) {
            const buffer = exported.buffer;
            if (!(buffer instanceof ArrayBuffer) || buffer.byteLength > MAX_EXPORTED_WASM_MEMORY_BYTES) {
                throw new Error('Pamięć eksportowana przez WASM musi być nieshared i nie może przekraczać 16 MiB.');
            }
        } else if (exported instanceof WebAssembly.Table && exported.length > MAX_EXPORTED_WASM_TABLE_ELEMENTS) {
            throw new Error('Tabela eksportowana przez WASM przekracza limit 16384 wpisów.');
        }
    }

    const apiVersionFunction = instance.exports.mod_api_version;
    const chunkHeightOffset = instance.exports.chunk_height_offset;
    if (typeof apiVersionFunction !== 'function' || typeof chunkHeightOffset !== 'function' ||
        apiVersionFunction() !== apiVersion) {
        throw new Error(`Moduł nie implementuje zgodnego API WASM v${apiVersion}.`);
    }

    const heightSample = chunkHeightOffset(0, 0, 1);
    if (!Number.isInteger(heightSample) || heightSample < -8 || heightSample > 8) {
        throw new Error('chunk_height_offset musi zwracać liczbę całkowitą z zakresu -8–8.');
    }

    if (apiVersion >= 2) {
        const surfaceBlockOverride = instance.exports.surface_block_override;
        if (typeof surfaceBlockOverride !== 'function') {
            throw new Error('Brakuje wymaganej funkcji surface_block_override.');
        }
        const surfaceSample = surfaceBlockOverride(0, 0, 0, 3);
        if (!Number.isInteger(surfaceSample) || surfaceSample < 0 || surfaceSample > 4095) {
            throw new Error('surface_block_override musi zwracać 0 albo ID bloku 0–4095.');
        }
    }

    if (apiVersion >= 3) {
        const oreBlockOverride = instance.exports.ore_block_override;
        if (typeof oreBlockOverride !== 'function') {
            throw new Error('Brakuje wymaganej funkcji ore_block_override.');
        }
        const oreSample = oreBlockOverride(0, 20, 0, 1);
        if (!Number.isInteger(oreSample) || oreSample < 0 || oreSample > 4095) {
            throw new Error('ore_block_override musi zwracać 0 albo ID bloku 0–4095.');
        }

        if (apiVersion >= 4) {
            const treeDensityOffset = instance.exports.tree_density_offset;
            if (typeof treeDensityOffset !== 'function') {
                throw new Error('Brakuje wymaganej funkcji tree_density_offset.');
            }
            const densitySample = treeDensityOffset(0, 0, 0);
            if (!Number.isInteger(densitySample) || densitySample < -25 || densitySample > 25) {
                throw new Error('tree_density_offset musi zwracać liczbę całkowitą z zakresu -25–25.');
            }
        }

        if (apiVersion >= 5) {
            const caveDensityOffset = instance.exports.cave_density_offset;
            if (typeof caveDensityOffset !== 'function') throw new Error('Brakuje wymaganej funkcji cave_density_offset.');
            const caveSample = caveDensityOffset(0, 24, 0);
            if (!Number.isInteger(caveSample) || caveSample < -25 || caveSample > 25) {
                throw new Error('cave_density_offset musi zwracać liczbę całkowitą z zakresu -25–25.');
            }
        }

        if (apiVersion >= 6) {
            const floraDensityOffset = instance.exports.flora_density_offset;
            if (typeof floraDensityOffset !== 'function') throw new Error('Brakuje wymaganej funkcji flora_density_offset.');
            const floraSample = floraDensityOffset(0, 0, 0);
            if (!Number.isInteger(floraSample) || floraSample < -25 || floraSample > 25) {
                throw new Error('flora_density_offset musi zwracać liczbę całkowitą z zakresu -25–25.');
            }
        }

        if (apiVersion >= 7) {
            const structureDensityOffset = instance.exports.structure_density_offset;
            if (typeof structureDensityOffset !== 'function') throw new Error('Brakuje wymaganej funkcji structure_density_offset.');
            const structSample = structureDensityOffset(0, 0, 0);
            if (!Number.isInteger(structSample) || structSample < -25 || structSample > 25) {
                throw new Error('structure_density_offset musi zwracać liczbę całkowitą z zakresu -25–25.');
            }
        }
    }
}
