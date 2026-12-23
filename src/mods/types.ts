import type { Biome } from '../core/terrainGen';

export const MOD_MANIFEST_VERSION = 1;
export const MOD_WASM_API_VERSION = 4;
export type ModWasmApiVersion = 1 | 2 | 3 | 4;
export const MAX_MOD_WASM_BYTES = 256 * 1024;
export const MAX_MOD_BIOMES = 8;
export const MAX_MOD_BLOCK_DROPS = 128;
export const MAX_MOD_RECIPES = 64;
export const MAX_MOD_SMELTING_RECIPES = 64;
export const MAX_ENABLED_MODS = 16;
export const MAX_MOD_TEXTURES = 32;
export const MAX_MOD_TEXTURE_BYTES = 1024 * 1024;
export const MAX_MOD_TEXTURE_TOTAL_BYTES = 4 * 1024 * 1024;
export const MAX_MOD_TEXTURE_PIXELS = 16 * 1024 * 1024;

export type ModTextureFace = 'all' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right';

export interface ModTextureDefinition {
    blockId: number;
    face: ModTextureFace;
    file: string;
}

export interface ModTextureAsset extends ModTextureDefinition {
    modId: string;
    bytes: Uint8Array;
}

export interface ModBiomeDefinition {
    id: string;
    baseBiome: Biome;
    rarity: number;
    heightOffset: number;
    surfaceBlock: number;
    treeStyle: 'default' | 'cherry' | 'mangrove';
    noiseMode?: 'simplex' | 'wasm-value';
}

export interface ModRecipeDefinition {
    id: string;
    type: 'shaped' | 'shapeless';
    ingredients: number[][] | number[];
    result: number;
    count: number;
}

export interface ModSmeltingRecipeDefinition {
    id: string;
    input: number;
    output: number;
    count: number;
    duration: number;
}

export interface ModBlockDropDefinition {
    blockId: number;
    itemId: number;
}

export interface ModManifest {
    formatVersion: typeof MOD_MANIFEST_VERSION;
    id: string;
    version: string;
    name: string;
    description?: string;
    multiplayerCompatible: boolean;
    wasmApiVersion?: ModWasmApiVersion;
    translations?: Record<string, Record<string, string>>;
    biomes: ModBiomeDefinition[];
    blockDrops: ModBlockDropDefinition[];
    recipes: ModRecipeDefinition[];
    smeltingRecipes: ModSmeltingRecipeDefinition[];
    textures: ModTextureDefinition[];
}

export interface InstalledMod {
    manifest: ModManifest;
    hash: string;
    enabled: boolean;
    wasmBytes?: Uint8Array;
    textureFiles?: Record<string, Uint8Array>;
}

export interface MultiplayerModInfo {
    id: string;
    version: string;
    hash: string;
    multiplayerCompatible: boolean;
}

export const BASE_BIOMES: readonly Biome[] = [
    'plains',
    'forest',
    'desert',
    'mountains',
    'snowy',
    'swamp',
    'jungle',
    'taiga',
    'ocean',
    'beach',
    'mangrove_swamp',
    'cherry_grove',
];
