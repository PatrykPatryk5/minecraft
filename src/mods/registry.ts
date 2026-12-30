import { createStore, del, entries, set } from 'idb-keyval';
import { BLOCK_DATA, setModBlockDefinitions, setModBlockDropOverrides } from '../core/blockTypes';
import { setModBiomeDefinitions } from '../core/terrainGen';
import { setModCraftingRecipes, setModSmeltingRecipes } from '../core/crafting';
import { setModTranslations } from '../i18n/localization';
import { clearCustomAudioOverrides, registerCustomAudioOverride, type SoundType } from '../audio/sounds';
import WasmValidatorWorker from './wasmValidator.worker?worker';
import {
    BASE_BIOMES,
    MAX_MOD_BIOMES,
    MAX_MOD_BLOCKS,
    MAX_MOD_BLOCK_DROPS,
    MAX_MOD_RECIPES,
    MAX_MOD_SMELTING_RECIPES,
    MAX_MOD_TEXTURES,
    MAX_MOD_TEXTURE_BYTES,
    MAX_MOD_TEXTURE_TOTAL_BYTES,
    MAX_MOD_TEXTURE_PIXELS,
    MAX_MOD_AUDIO_OVERRIDES,
    MAX_MOD_AUDIO_BYTES,
    MAX_MOD_AUDIO_TOTAL_BYTES,
    MAX_MOD_TAGS,
    MAX_MOD_WASM_BYTES,
    MOD_BLOCK_ID_MIN,
    MOD_BLOCK_ID_MAX,
    MAX_ENABLED_MODS,
    MOD_MANIFEST_VERSION,
    MOD_WASM_API_VERSION,
    type InstalledMod,
    type ModAudioOverrideDefinition,
    type ModBiomeDefinition,
    type ModBlockDefinition,
    type ModBlockDropDefinition,
    type ModManifest,
    type ModRecipeDefinition,
    type ModSmeltingRecipeDefinition,
    type ModTextureAsset,
    type ModTextureDefinition,
    type MultiplayerModInfo,
} from './types';

const modStore = createStore('minecraft-mods', 'installed');
const cachedMods = new Map<string, InstalledMod>();
const compiledWasmByHash = new Map<string, WebAssembly.Module>();
const encoder = new TextEncoder();

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateBiome(value: unknown, modId: string, customBlockIds: Set<number> = new Set()): ModBiomeDefinition {
    if (!isRecord(value)) throw new Error('Definicja biomu musi być obiektem.');
    const { id, baseBiome, rarity, heightOffset, surfaceBlock, treeStyle, noiseMode } = value;
    if (typeof id !== 'string' || !id.startsWith(`${modId}:`) || !/^[a-z0-9_-]+$/.test(id.slice(modId.length + 1))) {
        throw new Error(`Identyfikator biomu musi mieć prefiks "${modId}:".`);
    }
    if (typeof baseBiome !== 'string' || !BASE_BIOMES.includes(baseBiome as (typeof BASE_BIOMES)[number])) {
        throw new Error(`Nieobsługiwany biom bazowy dla "${id}".`);
    }
    if (typeof rarity !== 'number' || !Number.isFinite(rarity) || rarity < 0.01 || rarity > 0.4) {
        throw new Error(`Częstość biomu "${id}" musi należeć do zakresu 0.01–0.4.`);
    }
    if (!Number.isInteger(heightOffset) || (heightOffset as number) < -24 || (heightOffset as number) > 24) {
        throw new Error(`heightOffset biomu "${id}" musi być liczbą całkowitą z zakresu -24–24.`);
    }
    if (!Number.isInteger(surfaceBlock) || (!customBlockIds.has(surfaceBlock as number) &&
        (!BLOCK_DATA[surfaceBlock as number]?.solid || BLOCK_DATA[surfaceBlock as number]?.isItem))) {
        throw new Error(`surfaceBlock biomu "${id}" musi wskazywać istniejący blok stały.`);
    }
    if (treeStyle !== 'default' && treeStyle !== 'cherry' && treeStyle !== 'mangrove') {
        throw new Error(`Nieobsługiwany styl drzew dla "${id}".`);
    }
    if (noiseMode !== undefined && noiseMode !== 'simplex' && noiseMode !== 'wasm-value') {
        throw new Error(`Nieobsługiwany tryb szumu dla "${id}".`);
    }
    return {
        id,
        baseBiome: baseBiome as ModBiomeDefinition['baseBiome'],
        rarity,
        heightOffset: heightOffset as number,
        surfaceBlock: surfaceBlock as number,
        treeStyle,
        ...(noiseMode === undefined ? {} : { noiseMode }),
    };
}

function validateModBlock(value: unknown, modId: string): ModBlockDefinition {
    if (!isRecord(value)) throw new Error('Definicja bloku moda musi być obiektem.');
    const { id, blockId, name, color, top, bottom, transparent, breakTime, tool } = value;
    if (typeof id !== 'string' || !id.startsWith(`${modId}:`) ||
        !/^[a-z0-9_-]+$/.test(id.slice(modId.length + 1))) {
        throw new Error(`Identyfikator bloku musi mieć prefiks "${modId}:".`);
    }
    if (!Number.isInteger(blockId) || (blockId as number) < MOD_BLOCK_ID_MIN || (blockId as number) > MOD_BLOCK_ID_MAX) {
        throw new Error(`ID bloku moda musi należeć do zakresu ${MOD_BLOCK_ID_MIN}–${MOD_BLOCK_ID_MAX}.`);
    }
    if (typeof name !== 'string' || name.trim().length < 1 || name.length > 64) {
        throw new Error(`Nazwa bloku "${id}" musi zawierać od 1 do 64 znaków.`);
    }
    const validColor = (input: unknown) => input === undefined || (typeof input === 'string' && /^#[0-9a-f]{6}$/i.test(input));
    if (!validColor(color) || typeof color !== 'string' || !validColor(top) || !validColor(bottom)) {
        throw new Error(`Kolory bloku "${id}" muszą mieć format #RRGGBB.`);
    }
    if (typeof transparent !== 'boolean') throw new Error(`Blok "${id}" wymaga pola transparent typu boolean.`);
    if (typeof breakTime !== 'number' || !Number.isFinite(breakTime) || breakTime < 0.1 || breakTime > 60) {
        throw new Error(`Czas niszczenia bloku "${id}" musi należeć do zakresu 0.1–60 sekund.`);
    }
    if (!['pickaxe', 'axe', 'shovel', 'hoe', 'sword', 'hand'].includes(String(tool))) {
        throw new Error(`Nieobsługiwane narzędzie dla bloku "${id}".`);
    }
    return { id, blockId: blockId as number, name: name.trim(), color,
        ...(top === undefined ? {} : { top: top as string }),
        ...(bottom === undefined ? {} : { bottom: bottom as string }),
        transparent, breakTime, tool: tool as ModBlockDefinition['tool'] };
}

function validateAudioOverride(value: unknown): ModAudioOverrideDefinition {
    if (!isRecord(value)) throw new Error('Definicja nadpisania dźwięku musi być obiektem.');
    const { soundKey, file } = value;
    if (typeof soundKey !== 'string' || !/^[a-z0-9_]{1,48}$/.test(soundKey)) {
        throw new Error('soundKey musi składać się z małych liter, cyfr lub podkreśleń (1–48 znaków).');
    }
    if (typeof file !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\.(?:mp3|wav|ogg)$/i.test(file) || file.includes('..')) {
        throw new Error('Plik dźwięku musi być lokalnym plikiem MP3, WAV lub OGG o prostej nazwie.');
    }
    return { soundKey, file };
}

function validateTexture(value: unknown, customBlockIds: Set<number> = new Set()): ModTextureDefinition {
    if (!isRecord(value)) throw new Error('Definicja tekstury musi być obiektem.');
    const { blockId, face, file } = value;
    if (!Number.isInteger(blockId) || (!customBlockIds.has(blockId as number) &&
        (!BLOCK_DATA[blockId as number]?.solid || BLOCK_DATA[blockId as number]?.isItem))) {
        throw new Error('Tekstura musi wskazywać istniejący blok stały.');
    }
    if (face !== 'all' && face !== 'top' && face !== 'bottom' && face !== 'front' &&
        face !== 'back' && face !== 'left' && face !== 'right') {
        throw new Error('Nieobsługiwana ściana tekstury.');
    }
    if (typeof file !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\.(?:png|webp|jpe?g)$/i.test(file) || file.includes('..')) {
        throw new Error('Plik tekstury musi być lokalnym plikiem PNG, WebP lub JPEG o prostej nazwie.');
    }
    return { blockId: blockId as number, face, file };
}

function validateTranslations(value: unknown, modId: string): Record<string, Record<string, string>> | undefined {
    if (value === undefined) return undefined;
    if (!isRecord(value) || Object.keys(value).length > 12) {
        throw new Error('Mod może dostarczyć tłumaczenia maksymalnie 12 języków.');
    }

    const translations: Record<string, Record<string, string>> = {};
    let totalCharacters = 0;
    for (const [locale, catalog] of Object.entries(value)) {
        if (!/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/.test(locale) || !isRecord(catalog)) {
            throw new Error(`Nieprawidłowy język lub katalog tłumaczeń "${locale}".`);
        }
        if (Object.keys(catalog).length > 512) {
            throw new Error(`Katalog "${locale}" może zawierać maksymalnie 512 wpisów.`);
        }
        const messages: Record<string, string> = {};
        for (const [key, message] of Object.entries(catalog)) {
            if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,95}$/.test(key) ||
                (!key.startsWith('game.') && !key.startsWith(`${modId}.`))) {
                throw new Error(`Klucz tłumaczenia "${key}" musi mieć prefiks "game." lub "${modId}.".`);
            }
            if (typeof message !== 'string' || message.length > 500) {
                throw new Error(`Tekst tłumaczenia "${key}" może mieć maksymalnie 500 znaków.`);
            }
            totalCharacters += key.length + message.length;
            if (totalCharacters > 24 * 1024) {
                throw new Error('Tłumaczenia moda przekraczają 24 KiB tekstu.');
            }
            messages[key] = message;
        }
        translations[locale] = messages;
    }
    return translations;
}

function validateRecipe(value: unknown, modId: string, customBlockIds: Set<number> = new Set()): ModRecipeDefinition {
    if (!isRecord(value)) throw new Error('Definicja receptury musi być obiektem.');
    const { id, type, ingredients, result, count } = value;
    if (typeof id !== 'string' || !id.startsWith(`${modId}.`) ||
        !/^[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9][a-z0-9_-]*)*$/.test(id.slice(modId.length + 1))) {
        throw new Error(`Identyfikator receptury musi mieć prefiks "${modId}.".`);
    }
    if (type !== 'shaped' && type !== 'shapeless') {
        throw new Error(`Nieobsługiwany typ receptury "${id}".`);
    }
    if (!Number.isInteger(result) || (result as number) <= 0 || (!BLOCK_DATA[result as number] && !customBlockIds.has(result as number))) {
        throw new Error(`Wynik receptury "${id}" musi wskazywać istniejący przedmiot lub blok.`);
    }
    if (!Number.isInteger(count) || (count as number) < 1 || (count as number) > 64) {
        throw new Error(`Liczba wynikowa receptury "${id}" musi należeć do zakresu 1–64.`);
    }
    if ((count as number) > (BLOCK_DATA[result as number]?.stackSize ?? 64)) {
        throw new Error(`Liczba wynikowa receptury "${id}" przekracza maksymalny rozmiar stosu.`);
    }

    if (type === 'shapeless') {
        if (!Array.isArray(ingredients) || ingredients.length < 1 || ingredients.length > 9 ||
            ingredients.some((ingredient) =>
                !Number.isInteger(ingredient) || (ingredient as number) <= 0 || (!BLOCK_DATA[ingredient as number] && !customBlockIds.has(ingredient as number)))) {
            throw new Error(`Receptura bez układu "${id}" musi zawierać od 1 do 9 poprawnych ID przedmiotów.`);
        }
        return { id, type, ingredients: [...ingredients] as number[], result: result as number, count: count as number };
    }

    if (!Array.isArray(ingredients) || ingredients.length < 1 || ingredients.length > 3 ||
        ingredients.some((row) => !Array.isArray(row) || row.length < 1 || row.length > 3)) {
        throw new Error(`Receptura kształtowana "${id}" musi mieć siatkę od 1×1 do 3×3.`);
    }
    const width = (ingredients[0] as unknown[]).length;
    if (ingredients.some((row) => (row as unknown[]).length !== width)) {
        throw new Error(`Wiersze receptury "${id}" muszą mieć jednakową długość.`);
    }
    const rows = ingredients as unknown[][];
    if (!rows.some((row) => row.some((ingredient) => ingredient !== 0))) {
        throw new Error(`Receptura "${id}" musi zawierać co najmniej jeden składnik.`);
    }
    for (const row of rows) {
        for (const ingredient of row) {
            if (!Number.isInteger(ingredient) || (ingredient as number) < 0 ||
                (ingredient !== 0 && !BLOCK_DATA[ingredient as number] && !customBlockIds.has(ingredient as number))) {
                throw new Error(`Receptura "${id}" zawiera nieprawidłowe ID składnika.`);
            }
        }
    }
    return {
        id,
        type,
        ingredients: rows.map((row) => row as number[]),
        result: result as number,
        count: count as number,
    };
}

function validateSmeltingRecipe(value: unknown, modId: string, customBlockIds: Set<number> = new Set()): ModSmeltingRecipeDefinition {
    if (!isRecord(value)) throw new Error('Definicja receptury pieca musi być obiektem.');
    const { id, input, output, count, duration } = value;
    if (typeof id !== 'string' || !id.startsWith(`${modId}.`) ||
        !/^[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9][a-z0-9_-]*)*$/.test(id.slice(modId.length + 1))) {
        throw new Error(`Identyfikator receptury pieca musi mieć prefiks "${modId}.".`);
    }
    if (!Number.isInteger(input) || (input as number) <= 0 || (!BLOCK_DATA[input as number] && !customBlockIds.has(input as number)) ||
        !Number.isInteger(output) || (output as number) <= 0 || (!BLOCK_DATA[output as number] && !customBlockIds.has(output as number))) {
        throw new Error(`Receptura pieca "${id}" musi wskazywać istniejące ID przedmiotu lub bloku.`);
    }
    if (!Number.isInteger(count) || (count as number) < 1 || (count as number) > 64) {
        throw new Error(`Liczba wynikowa receptury pieca "${id}" musi należeć do zakresu 1–64.`);
    }
    if ((count as number) > (BLOCK_DATA[output as number]?.stackSize ?? 64)) {
        throw new Error(`Liczba wynikowa receptury pieca "${id}" przekracza maksymalny rozmiar stosu.`);
    }
    if (!Number.isInteger(duration) || (duration as number) < 20 || (duration as number) > 1200) {
        throw new Error(`Czas receptury pieca "${id}" musi należeć do zakresu 20–1200 ticków.`);
    }
    return {
        id,
        input: input as number,
        output: output as number,
        count: count as number,
        duration: duration as number,
    };
}

function validateBlockDrop(value: unknown, customBlockIds: Set<number> = new Set()): ModBlockDropDefinition {
    if (!isRecord(value)) throw new Error('Nadpisanie dropu musi być obiektem.');
    const { blockId, itemId } = value;
    if (!Number.isInteger(blockId) || (!customBlockIds.has(blockId as number) &&
        (!BLOCK_DATA[blockId as number]?.solid || BLOCK_DATA[blockId as number]?.isItem))) {
        throw new Error('Nadpisanie dropu musi wskazywać istniejący blok stały.');
    }
    if (!Number.isInteger(itemId) || (itemId as number) < 0 ||
        (itemId !== 0 && !BLOCK_DATA[itemId as number] && !customBlockIds.has(itemId as number))) {
        throw new Error('Drop musi wskazywać ID istniejącego przedmiotu lub bloku albo 0, aby go wyłączyć.');
    }
    return { blockId: blockId as number, itemId: itemId as number };
}

export function parseModManifest(value: unknown): ModManifest {
    if (!isRecord(value)) throw new Error('Manifest moda musi być obiektem JSON.');
    const {
        formatVersion, id, version, name, description,
        author, homepage, license, tags: rawTags,
        multiplayerCompatible, wasmApiVersion,
        biomes, blocks, blockDrops, recipes, smeltingRecipes,
        textures, audioOverrides: rawAudioOverrides, translations: rawTranslations,
    } = value;
    if (formatVersion !== MOD_MANIFEST_VERSION) throw new Error(`Nieobsługiwana wersja manifestu (wymagana ${MOD_MANIFEST_VERSION}).`);
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*\.[a-z0-9][a-z0-9_.-]*$/.test(id)) {
        throw new Error('Identyfikator musi mieć format namespace.mod_id z małych liter i cyfr.');
    }
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) {
        throw new Error('Wersja moda musi być w formacie semver, np. 1.0.0.');
    }
    if (typeof name !== 'string' || name.trim().length < 1 || name.length > 64) {
        throw new Error('Nazwa moda musi zawierać od 1 do 64 znaków.');
    }
    if (description !== undefined && (typeof description !== 'string' || description.length > 500)) {
        throw new Error('Opis moda może mieć maksymalnie 500 znaków.');
    }
    if (author !== undefined && (typeof author !== 'string' || author.trim().length < 1 || author.length > 64)) {
        throw new Error('Pole author musi mieć od 1 do 64 znaków.');
    }
    if (homepage !== undefined && (typeof homepage !== 'string' || !/^https?:\/\/\S{1,200}$/i.test(homepage))) {
        throw new Error('Pole homepage musi być poprawnym adresem URL http:// lub https://.');
    }
    if (license !== undefined && (typeof license !== 'string' || license.trim().length < 1 || license.length > 48)) {
        throw new Error('Pole license musi mieć od 1 do 48 znaków.');
    }
    let tags: string[] | undefined;
    if (rawTags !== undefined) {
        if (!Array.isArray(rawTags) || rawTags.length > MAX_MOD_TAGS ||
            rawTags.some((tag) => typeof tag !== 'string' || !/^[a-z0-9_-]{1,24}$/i.test(tag))) {
            throw new Error(`Pole tags może zawierać maksymalnie ${MAX_MOD_TAGS} tagów (1–24 znaki: litery, cyfry, _ lub -).`);
        }
        tags = Array.from(new Set(rawTags.map((tag) => tag.toLowerCase())));
    }
    if (typeof multiplayerCompatible !== 'boolean') {
        throw new Error('Ustaw multiplayerCompatible na true albo false.');
    }
    const translations = validateTranslations(rawTranslations, id);
    if (wasmApiVersion !== undefined && wasmApiVersion !== 1 && wasmApiVersion !== 2 &&
        wasmApiVersion !== 3 && wasmApiVersion !== 4 && wasmApiVersion !== 5 &&
        wasmApiVersion !== 6 && wasmApiVersion !== MOD_WASM_API_VERSION) {
        throw new Error(`Nieobsługiwana wersja API WASM (obsługiwane 1–${MOD_WASM_API_VERSION}).`);
    }
    if (biomes !== undefined && (!Array.isArray(biomes) || biomes.length > MAX_MOD_BIOMES)) {
        throw new Error(`Mod może definiować maksymalnie ${MAX_MOD_BIOMES} biomów.`);
    }

    if (blocks !== undefined && (!Array.isArray(blocks) || blocks.length > MAX_MOD_BLOCKS)) {
        throw new Error(`Mod może definiować maksymalnie ${MAX_MOD_BLOCKS} bloków.`);
    }
    const blockDefinitions = (blocks ?? []).map((block) => validateModBlock(block, id));
    if (new Set(blockDefinitions.map((block) => block.id)).size !== blockDefinitions.length ||
        new Set(blockDefinitions.map((block) => block.blockId)).size !== blockDefinitions.length) {
        throw new Error('Manifest zawiera powtórzone identyfikatory lub ID bloków.');
    }
    const customBlockIds = new Set(blockDefinitions.map((block) => block.blockId));
    const biomeDefinitions = (biomes ?? []).map((biome) => validateBiome(biome, id, customBlockIds));
    if (new Set(biomeDefinitions.map((biome) => biome.id)).size !== biomeDefinitions.length) {
        throw new Error('Manifest zawiera powtórzone identyfikatory biomów.');
    }
    if (blockDrops !== undefined && (!Array.isArray(blockDrops) || blockDrops.length > MAX_MOD_BLOCK_DROPS)) {
        throw new Error(`Mod może definiować maksymalnie ${MAX_MOD_BLOCK_DROPS} nadpisań dropów.`);
    }
    const blockDropDefinitions = (blockDrops ?? []).map((drop) => validateBlockDrop(drop, customBlockIds));
    if (new Set(blockDropDefinitions.map((drop) => drop.blockId)).size !== blockDropDefinitions.length) {
        throw new Error('Manifest zawiera więcej niż jedno nadpisanie dropu dla tego samego bloku.');
    }
    if (recipes !== undefined && (!Array.isArray(recipes) || recipes.length > MAX_MOD_RECIPES)) {
        throw new Error(`Mod może definiować maksymalnie ${MAX_MOD_RECIPES} receptur.`);
    }
    const recipeDefinitions = (recipes ?? []).map((recipe) => validateRecipe(recipe, id, customBlockIds));
    if (new Set(recipeDefinitions.map((recipe) => recipe.id)).size !== recipeDefinitions.length) {
        throw new Error('Manifest zawiera powtórzone identyfikatory receptur.');
    }
    if (smeltingRecipes !== undefined &&
        (!Array.isArray(smeltingRecipes) || smeltingRecipes.length > MAX_MOD_SMELTING_RECIPES)) {
        throw new Error(`Mod może definiować maksymalnie ${MAX_MOD_SMELTING_RECIPES} receptur pieca.`);
    }
    const smeltingRecipeDefinitions = (smeltingRecipes ?? []).map((recipe) => validateSmeltingRecipe(recipe, id, customBlockIds));
    if (new Set(smeltingRecipeDefinitions.map((recipe) => recipe.id)).size !== smeltingRecipeDefinitions.length ||
        new Set(smeltingRecipeDefinitions.map((recipe) => recipe.input)).size !== smeltingRecipeDefinitions.length) {
        throw new Error('Manifest zawiera powtórzone ID receptury pieca lub składnika.');
    }
    if (textures !== undefined && (!Array.isArray(textures) || textures.length > MAX_MOD_TEXTURES)) {
        throw new Error(`Mod może definiować maksymalnie ${MAX_MOD_TEXTURES} nadpisań tekstur.`);
    }
    const textureDefinitions = (textures ?? []).map((texture) => validateTexture(texture, customBlockIds));
    if (new Set(textureDefinitions.map(({ blockId, face }) => `${blockId}:${face}`)).size !== textureDefinitions.length) {
        throw new Error('Manifest zawiera powtórzone nadpisania ścian tekstur.');
    }
    if (rawAudioOverrides !== undefined && (!Array.isArray(rawAudioOverrides) || rawAudioOverrides.length > MAX_MOD_AUDIO_OVERRIDES)) {
        throw new Error(`Mod może definiować maksymalnie ${MAX_MOD_AUDIO_OVERRIDES} nadpisań dźwięku.`);
    }
    const audioOverrideDefinitions = (rawAudioOverrides ?? []).map((entry) => validateAudioOverride(entry));
    if (new Set(audioOverrideDefinitions.map((entry) => entry.soundKey)).size !== audioOverrideDefinitions.length) {
        throw new Error('Manifest zawiera powtórzone klucze soundKey w sekcji audioOverrides.');
    }

    return {
        formatVersion: MOD_MANIFEST_VERSION,
        id,
        version,
        name: name.trim(),
        ...(description === undefined ? {} : { description }),
        ...(author === undefined ? {} : { author: author.trim() }),
        ...(homepage === undefined ? {} : { homepage }),
        ...(license === undefined ? {} : { license: license.trim() }),
        ...(tags === undefined ? {} : { tags }),
        multiplayerCompatible,
        ...(wasmApiVersion === undefined ? {} : { wasmApiVersion: wasmApiVersion as ModManifest['wasmApiVersion'] }),
        ...(translations === undefined ? {} : { translations }),
        biomes: biomeDefinitions,
        blocks: blockDefinitions,
        blockDrops: blockDropDefinitions,
        recipes: recipeDefinitions,
        smeltingRecipes: smeltingRecipeDefinitions,
        textures: textureDefinitions,
        ...(audioOverrideDefinitions.length > 0 ? { audioOverrides: audioOverrideDefinitions } : {}),
    };
}

function stableJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    if (isRecord(value)) {
        return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

async function hashMod(
    manifest: ModManifest,
    wasmBytes?: Uint8Array,
    textureFiles: Record<string, Uint8Array> = {},
    audioFiles: Record<string, Uint8Array> = {},
): Promise<string> {
    if (!globalThis.crypto?.subtle) throw new Error('SHA-256 wymaga bezpiecznego kontekstu HTTPS lub localhost.');
    const textureEntries = Object.entries(textureFiles).sort(([a], [b]) => a.localeCompare(b));
    const audioEntries = Object.entries(audioFiles).sort(([a], [b]) => a.localeCompare(b));
    const metadata = encoder.encode(stableJson({
        manifest,
        wasmLength: wasmBytes?.length ?? 0,
        textures: textureEntries.map(([name, bytes]) => [name, bytes.length]),
        audio: audioEntries.map(([name, bytes]) => [name, bytes.length]),
    }));
    const payload = new Uint8Array(
        metadata.length + 1 +
        (wasmBytes?.length ?? 0) +
        textureEntries.reduce((total, [, bytes]) => total + bytes.length, 0) +
        audioEntries.reduce((total, [, bytes]) => total + bytes.length, 0),
    );
    payload.set(metadata);
    let offset = metadata.length + 1;
    if (wasmBytes) {
        payload.set(wasmBytes, offset);
        offset += wasmBytes.length;
    }
    for (const [, bytes] of textureEntries) {
        payload.set(bytes, offset);
        offset += bytes.length;
    }
    for (const [, bytes] of audioEntries) {
        payload.set(bytes, offset);
        offset += bytes.length;
    }
    const digest = await crypto.subtle.digest('SHA-256', payload);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function validateWasmApi(manifest: ModManifest, wasmBytes?: Uint8Array): Promise<WebAssembly.Module | undefined> {
    if (manifest.wasmApiVersion === undefined && wasmBytes === undefined) return undefined;
    if (manifest.wasmApiVersion === undefined || !wasmBytes) {
        throw new Error('Manifest i plik WASM muszą być dostarczone razem.');
    }
    if (wasmBytes.byteLength === 0 || wasmBytes.byteLength > MAX_MOD_WASM_BYTES) {
        throw new Error(`Moduł WASM musi mieć od 1 bajta do ${MAX_MOD_WASM_BYTES / 1024} KiB.`);
    }
    const apiVersion = manifest.wasmApiVersion;
    if (apiVersion === undefined) throw new Error('Manifest nie deklaruje wersji API WASM.');
    const worker = new WasmValidatorWorker();
    return await new Promise<WebAssembly.Module>((resolve, reject) => {
        const timeout = setTimeout(() => {
            worker.terminate();
            reject(new Error('Walidacja modułu WASM przekroczyła limit 3 sekund.'));
        }, 3000);
        worker.onmessage = (event: MessageEvent<{ valid: boolean; error?: string; module?: WebAssembly.Module }>) => {
            clearTimeout(timeout);
            worker.terminate();
            if (event.data.valid && event.data.module) resolve(event.data.module);
            else if (event.data.valid) reject(new Error('Walidator WASM nie zwrócił skompilowanego modułu.'));
            else reject(new Error(event.data.error || 'Nieprawidłowy moduł WASM.'));
        };
        worker.onerror = (event) => {
            clearTimeout(timeout);
            worker.terminate();
            reject(new Error(`Nie można uruchomić walidatora WASM: ${event.message}`));
        };
        worker.postMessage({ bytes: wasmBytes.slice().buffer, apiVersion });
    });
}

async function validateTextureFiles(
    manifest: ModManifest,
    textureFiles: Record<string, Uint8Array>,
): Promise<void> {
    const expectedFiles = new Set(manifest.textures.map((texture) => texture.file));
    const providedFiles = Object.keys(textureFiles);
    if (expectedFiles.size !== providedFiles.length || providedFiles.some((file) => !expectedFiles.has(file))) {
        throw new Error('Wybierz dokładnie te pliki tekstur, które są wymienione w manifeście.');
    }

    const totalBytes = providedFiles.reduce((total, file) => total + textureFiles[file].byteLength, 0);
    if (totalBytes > MAX_MOD_TEXTURE_TOTAL_BYTES) {
        throw new Error(`Łączny rozmiar tekstur nie może przekraczać ${MAX_MOD_TEXTURE_TOTAL_BYTES / 1024 / 1024} MiB.`);
    }

    let totalPixels = 0;
    for (const file of providedFiles) {
        const bytes = textureFiles[file];
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_MOD_TEXTURE_BYTES) {
            throw new Error(`Każda tekstura musi mieć od 1 bajta do ${MAX_MOD_TEXTURE_BYTES / 1024} KiB.`);
        }
        const extension = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
        const mime = extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg';
        const bitmap = await createImageBitmap(new Blob([bytes.slice().buffer], { type: mime }));
        try {
            if (bitmap.width < 1 || bitmap.width !== bitmap.height || bitmap.width > 1024) {
                throw new Error(`Tekstura "${file}" musi być kwadratowa i mieć wymiary od 1×1 do 1024×1024.`);
            }
            totalPixels += bitmap.width * bitmap.height;
            if (totalPixels > MAX_MOD_TEXTURE_PIXELS) {
                throw new Error(`Łączna rozdzielczość tekstur przekracza ${MAX_MOD_TEXTURE_PIXELS / 1024 / 1024} megapikseli.`);
            }
        } finally {
            bitmap.close();
        }
    }
}

function validateAudioFiles(
    manifest: ModManifest,
    audioFiles: Record<string, Uint8Array>,
): void {
    const expectedFiles = new Set((manifest.audioOverrides ?? []).map((entry) => entry.file));
    const providedFiles = Object.keys(audioFiles);
    if (expectedFiles.size !== providedFiles.length || providedFiles.some((file) => !expectedFiles.has(file))) {
        throw new Error('Wybierz dokładnie te pliki audio, które są wymienione w sekcji audioOverrides manifestu.');
    }
    const totalBytes = providedFiles.reduce((total, file) => total + audioFiles[file].byteLength, 0);
    if (totalBytes > MAX_MOD_AUDIO_TOTAL_BYTES) {
        throw new Error(`Łączny rozmiar plików audio nie może przekraczać ${MAX_MOD_AUDIO_TOTAL_BYTES / 1024 / 1024} MiB.`);
    }
    for (const file of providedFiles) {
        const bytes = audioFiles[file];
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_MOD_AUDIO_BYTES) {
            throw new Error(`Każdy plik audio musi mieć od 1 bajta do ${MAX_MOD_AUDIO_BYTES / 1024 / 1024} MiB.`);
        }
    }
}

export async function installMod(
    manifestJson: string,
    wasmBytes?: Uint8Array,
    textureFiles: Record<string, Uint8Array> = {},
    audioFiles: Record<string, Uint8Array> = {},
): Promise<void> {
    if (manifestJson.length > 64 * 1024) throw new Error('Manifest moda przekracza limit 64 KiB.');
    const manifest = parseModManifest(JSON.parse(manifestJson));
    const installedMods = await listInstalledMods();
    const reservedIds = new Map<number, string>();
    for (const installed of installedMods) {
        if (installed.manifest.id === manifest.id) continue;
        for (const block of installed.manifest.blocks ?? []) reservedIds.set(block.blockId, installed.manifest.id);
    }
    for (const block of manifest.blocks) {
        const owner = reservedIds.get(block.blockId);
        if (owner) throw new Error(`ID bloku ${block.blockId} jest już zarezerwowane przez mod "${owner}".`);
    }
    await validateWasmApi(manifest, wasmBytes);
    await validateTextureFiles(manifest, textureFiles);
    validateAudioFiles(manifest, audioFiles);
    const installed: InstalledMod = {
        manifest,
        hash: await hashMod(manifest, wasmBytes, textureFiles, audioFiles),
        enabled: false,
        ...(wasmBytes ? { wasmBytes: wasmBytes.slice() } : {}),
        ...(Object.keys(textureFiles).length > 0
            ? { textureFiles: Object.fromEntries(Object.entries(textureFiles).map(([name, bytes]) => [name, bytes.slice()])) }
            : {}),
        ...(Object.keys(audioFiles).length > 0
            ? { audioFiles: Object.fromEntries(Object.entries(audioFiles).map(([name, bytes]) => [name, bytes.slice()])) }
            : {}),
    };
    await set(manifest.id, installed, modStore);
    await refreshModRuntime();
}

export async function listInstalledMods(): Promise<InstalledMod[]> {
    const installed = await entries<string, InstalledMod>(modStore);
    return installed.map(([, mod]) => mod).sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
}

export async function setModEnabled(id: string, enabled: boolean): Promise<void> {
    const mods = await entries<string, InstalledMod>(modStore);
    const installed = mods.find(([key]) => key === id)?.[1];
    if (!installed) throw new Error(`Nie znaleziono moda "${id}".`);
    if (enabled && !installed.enabled && mods.filter(([, mod]) => mod.enabled).length >= MAX_ENABLED_MODS) {
        throw new Error(`Można włączyć maksymalnie ${MAX_ENABLED_MODS} modów jednocześnie.`);
    }
    await set(id, { ...installed, enabled }, modStore);
    await refreshModRuntime();
}

export async function removeMod(id: string): Promise<void> {
    await del(id, modStore);
    await refreshModRuntime();
}

export async function refreshModRuntime(): Promise<void> {
    cachedMods.clear();
    compiledWasmByHash.clear();
    for (const mod of await listInstalledMods()) {
        if (mod.enabled) cachedMods.set(mod.manifest.id, mod);
    }
    setModBiomeDefinitions(
        [...cachedMods.values()].flatMap((mod) => mod.manifest.biomes),
    );
    const modBlocks = [...cachedMods.values()].flatMap((mod) => mod.manifest.blocks ?? []);
    if (new Set(modBlocks.map((block) => block.blockId)).size !== modBlocks.length) {
        throw new Error('Aktywne mody używają tego samego ID bloku; zmień ID jednego z bloków.');
    }
    setModBlockDefinitions(modBlocks);
    setModBlockDropOverrides([...cachedMods.values()].flatMap((mod) => mod.manifest.blockDrops ?? []));
    setModCraftingRecipes([...cachedMods.values()].flatMap((mod) => mod.manifest.recipes ?? []));
    setModSmeltingRecipes([...cachedMods.values()].flatMap((mod) => mod.manifest.smeltingRecipes ?? []));
    setModTranslations([...cachedMods.values()].flatMap(({ manifest }) => (
        manifest.translations ? [{ id: manifest.id, translations: manifest.translations }] : []
    )));

    // Apply experimental mod audio overrides (non-blocking if AudioContext is not yet unlocked)
    clearCustomAudioOverrides();
    const activeSorted = [...cachedMods.values()].sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
    for (const mod of activeSorted) {
        for (const entry of mod.manifest.audioOverrides ?? []) {
            const bytes = mod.audioFiles?.[entry.file];
            if (bytes) {
                void registerCustomAudioOverride(entry.soundKey as SoundType, bytes);
            }
        }
    }
}

export function createModManifestTemplate(): ModManifest {
    return {
        formatVersion: MOD_MANIFEST_VERSION,
        id: 'example.starter_mod',
        version: '1.0.0',
        name: 'Starter Mod',
        description: 'Przykładowy szablon moda kompatybilny z WASM API v7.',
        author: 'Twoja nazwa',
        license: 'MIT',
        tags: ['worldgen', 'blocks', 'recipes'],
        multiplayerCompatible: true,
        wasmApiVersion: MOD_WASM_API_VERSION,
        translations: {
            pl: { 'example.starter_mod.biome.highlands': 'Wyżyny startowe' },
            en: { 'example.starter_mod.biome.highlands': 'Starter Highlands' },
        },
        biomes: [
            {
                id: 'example.starter_mod:highlands',
                baseBiome: 'mountains',
                rarity: 0.08,
                heightOffset: 8,
                surfaceBlock: 3,
                treeStyle: 'default',
                noiseMode: 'wasm-value',
            },
        ],
        blocks: [
            {
                id: 'example.starter_mod:alpine_stone',
                blockId: MOD_BLOCK_ID_MIN,
                name: 'Kamień alpejski',
                color: '#76838a',
                top: '#89969a',
                transparent: false,
                breakTime: 2.2,
                tool: 'pickaxe',
            },
        ],
        blockDrops: [],
        recipes: [
            {
                id: 'example.starter_mod.alpine_stone_craft',
                type: 'shapeless',
                ingredients: [3, 4],
                result: MOD_BLOCK_ID_MIN,
                count: 2,
            },
        ],
        smeltingRecipes: [],
        textures: [],
    };
}

export function getActiveMods() {
    return [...cachedMods.values()].sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
}

/** Compile and API-check enabled WASM mods in isolated validator workers before
 * the world workers start. This catches damaged binaries before world entry and
 * lets the preparation screen account for mod startup cost. */
export async function precompileActiveModWasm(onProgress?: (completed: number, total: number) => void): Promise<void> {
    const wasmMods = getActiveMods().filter((mod) => mod.wasmBytes && mod.manifest.wasmApiVersion !== undefined);
    for (let index = 0; index < wasmMods.length; index++) {
        const mod = wasmMods[index];
        const module = await validateWasmApi(mod.manifest, mod.wasmBytes);
        if (module) compiledWasmByHash.set(mod.hash, module);
        onProgress?.(index + 1, wasmMods.length);
    }
    if (wasmMods.length === 0) onProgress?.(0, 0);
}

export function getMultiplayerModInfo(): MultiplayerModInfo[] {
    return getActiveMods().map(({ manifest, hash }) => ({
        id: manifest.id,
        version: manifest.version,
        hash,
        multiplayerCompatible: manifest.multiplayerCompatible,
    }));
}

function isMultiplayerModInfo(value: unknown): value is MultiplayerModInfo {
    return isRecord(value) &&
        typeof value.id === 'string' &&
        typeof value.version === 'string' &&
        typeof value.hash === 'string' &&
        typeof value.multiplayerCompatible === 'boolean';
}

export function hasCompatibleModSet(remoteMods: unknown): boolean {
    const local = getMultiplayerModInfo();
    if (!Array.isArray(remoteMods) || local.length !== remoteMods.length) return false;
    if (!remoteMods.every(isMultiplayerModInfo)) return false;
    const sortedRemote = [...remoteMods].sort((a, b) => a.id.localeCompare(b.id));
    return local.every((mod, index) => {
        const remote = sortedRemote[index];
        return mod.id === remote.id &&
            mod.version === remote.version &&
            mod.hash === remote.hash &&
            mod.multiplayerCompatible &&
            remote.multiplayerCompatible;
    });
}

export function getWorldgenMods() {
    return getActiveMods().map(({ manifest, wasmBytes, hash }) => {
        const wasmModule = compiledWasmByHash.get(hash);
        return {
            id: manifest.id,
            biomes: manifest.biomes,
            blocks: manifest.blocks ?? [],
            ...(wasmBytes && manifest.wasmApiVersion
                ? {
                    wasmBytes,
                    wasmApiVersion: manifest.wasmApiVersion,
                    ...(wasmModule ? { wasmModule } : {}),
                }
                : {}),
        };
    });
}

export function getModTextureAssets(): ModTextureAsset[] {
    return getActiveMods().flatMap((mod) => (mod.manifest.textures ?? []).map((texture) => {
        const bytes = mod.textureFiles?.[texture.file];
        if (!bytes) throw new Error(`Brakuje pliku "${texture.file}" w aktywnym modzie "${mod.manifest.id}".`);
        return { ...texture, modId: mod.manifest.id, bytes };
    }));
}
