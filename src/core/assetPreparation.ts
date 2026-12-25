import { BLOCK_DATA } from './blockTypes';
import { getBlockIcon, getAtlasTexture, applyModTextureOverrides } from './textures';
import { getModTextureAssets, precompileActiveModWasm } from '../mods/registry';
import { initializeTerrainKernel } from './terrainKernel';
import { ensureMeshoptReady } from './gpuBufferOptimizer';
import { createTerrainMaterial } from '../world/terrainMaterial';

type ProgressCallback = (progress: number, statusKey: string) => void;

function yieldToRender(): Promise<void> {
    // Let the browser paint the preparation overlay before starting synchronous
    // canvas work, then yield between icon batches so its progress stays live.
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

/**
 * Prepare CPU-generated assets, WASM kernels, block atlas, mod overrides,
 * item icons, and TSL terrain node materials before entering the world.
 */
export async function prepareGameAssets(onProgress: ProgressCallback): Promise<void> {
    onProgress(5, 'loading.prepare.mods');
    await Promise.all([
        precompileActiveModWasm((completed, total) => {
            if (total > 0) onProgress(5 + Math.round((completed / total) * 10), 'loading.prepare.mods');
        }),
        initializeTerrainKernel().catch((err) => {
            console.warn('[AssetPrep] WASM terrain kernel warmup failed, will use JS fallback:', err);
        }),
        ensureMeshoptReady().catch((err) => {
            console.warn('[AssetPrep] MeshoptSimplifier warmup skipped:', err);
        }),
    ]);

    onProgress(16, 'loading.prepare.textures');
    await yieldToRender();

    // Build the full block atlas and apply any mod texture overrides upfront
    // so the first world frame avoids synchronous canvas synthesis.
    const atlas = getAtlasTexture();
    onProgress(40, 'loading.prepare.mod_textures');
    await applyModTextureOverrides(getModTextureAssets());

    // Pre-build both solid and water TSL node materials so ShaderWarmup only
    // needs to compile the GPU pipelines.
    createTerrainMaterial(atlas, false);
    createTerrainMaterial(atlas, true);

    const itemIds = Object.keys(BLOCK_DATA).map(Number);
    const batchSize = 24;
    for (let start = 0; start < itemIds.length; start += batchSize) {
        const end = Math.min(itemIds.length, start + batchSize);
        for (let index = start; index < end; index++) getBlockIcon(itemIds[index]);
        onProgress(44 + Math.round((end / itemIds.length) * 19), 'loading.prepare.block_icons');
        await yieldToRender();
    }

    onProgress(65, 'loading.prepare.shaders');
}
