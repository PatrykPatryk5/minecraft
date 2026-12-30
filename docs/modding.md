# Tworzenie modów — Minecraft R3F v4.0.0

Mody importuje się w menu **Mody** jako jeden plik manifestu `.json`, opcjonalny moduł `.wasm` (o tej samej nazwie bazowej), pliki tekstur (`PNG`, `WebP`, `JPEG`) oraz opcjonalne eksperymentalne pliki dźwiękowe (`MP3`, `WAV`, `OGG`). Wszystkie pliki są walidowane przed instalacją i przechowywane lokalnie w IndexedDB (`minecraft-mods`).

Z menu **Mody** możesz też kliknąć **„📄 Szablon JSON (API v7)”**, aby pobrać gotowy, poprawny manifest startowy, oraz **„📤 Manifest”** przy dowolnym zainstalowanym modzie, aby go wyeksportować.

Gotowe pliki przykładowe:
- [`docs/examples/example-mod.json`](./examples/example-mod.json)
- [`docs/examples/example-mod.wat`](./examples/example-mod.wat)

---

## Limity systemu modów

| Zasób | Limit |
|---|---|
| Jednocześnie włączone mody | `32` |
| Rozmiar manifestu JSON | `64 KiB` |
| Biomy na mod | `16` |
| Własne bloki na mod | `32` (ID w zakresie `1000–1127`) |
| Nadpisania dropów (`blockDrops`) | `128` |
| Receptury craftingu (`recipes`) | `64` |
| Receptury pieca (`smeltingRecipes`) | `64` |
| Nadpisania tekstur (`textures`) | `64` pliki (kwadratowe, `1×1–1024×1024`, do `1 MiB` / plik, `4 MiB` i `16 Mpix` łącznie) |
| Nadpisania audio (`audioOverrides`, eksperymentalne) | `32` pliki (`.mp3`/`.wav`/`.ogg`, do `4 MiB` / plik, `12 MiB` łącznie) |
| Języki w `translations` | `12` języków, `512` wpisów / język, `24 KiB` tekstu łącznie |
| Tagi w `tags` | `8` tagów (1–24 znaki: litery, cyfry, `_`, `-`) |
| Moduł WASM | `256 KiB` (eksportowana pamięć ≤ `16 MiB`, nieshared; tabela ≤ `16 384` wpisów) |
| Timeout walidacji WASM | `3 s` |
| Timeout generowania chunka z WASM | `5 s` |

Wszystkie stałe limitów znajdują się w [`src/mods/types.ts`](../src/mods/types.ts).

---

## Pełny manifest JSON

```json
{
  "formatVersion": 1,
  "id": "example.highlands",
  "version": "1.0.0",
  "name": "Highlands",
  "description": "Dodaje chłodny biom wyżynny.",
  "author": "MUZYKANT TEAM",
  "homepage": "https://muzykant.xyz",
  "license": "MIT",
  "tags": ["worldgen", "biomes", "blocks"],
  "multiplayerCompatible": true,
  "wasmApiVersion": 7,
  "translations": {
    "pl": {
      "game.menu.mods": "Mody i dodatki",
      "example.highlands.biome.alpine": "Alpejskie wyżyny"
    },
    "en": {
      "game.menu.mods": "Mods and add-ons",
      "example.highlands.biome.alpine": "Alpine Highlands"
    }
  },
  "biomes": [
    {
      "id": "example.highlands:alpine",
      "baseBiome": "mountains",
      "rarity": 0.08,
      "heightOffset": 12,
      "surfaceBlock": 1000,
      "treeStyle": "default",
      "noiseMode": "wasm-value"
    }
  ],
  "blocks": [
    {
      "id": "example.highlands:alpine_stone",
      "blockId": 1000,
      "name": "Kamień alpejski",
      "color": "#76838a",
      "top": "#89969a",
      "bottom": "#637077",
      "transparent": false,
      "breakTime": 2.2,
      "tool": "pickaxe"
    }
  ],
  "recipes": [
    {
      "id": "example.highlands.stone_tiles",
      "type": "shaped",
      "ingredients": [[1000, 1000], [3, 4]],
      "result": 55,
      "count": 4
    }
  ],
  "smeltingRecipes": [
    {
      "id": "example.highlands.spruce_charcoal",
      "input": 18,
      "output": 200,
      "count": 1,
      "duration": 200
    }
  ],
  "blockDrops": [
    { "blockId": 12, "itemId": 510 }
  ],
  "textures": [
    { "blockId": 3, "face": "all", "file": "granite.png" },
    { "blockId": 3, "face": "top", "file": "granite_top.webp" }
  ],
  "audioOverrides": [
    { "soundKey": "break", "file": "custom_break.mp3" }
  ]
}
```

### Pola wymagane
- `formatVersion`: zawsze `1`.
- `id`: format `namespace.mod_id` (małe litery, cyfry, `_`, `-`).
- `version`: format semver, np. `1.0.0` lub `1.2.0-beta.1`.
- `name`: `1–64` znaków.
- `multiplayerCompatible`: `true` lub `false`.

### Opcjonalne metadane
- `description`: opis do `500` znaków.
- `author`: nazwa autora (`1–64` znaków), wyświetlana w menu **Mody**.
- `homepage`: adres URL (`http://` lub `https://`, do `200` znaków).
- `license`: identyfikator licencji (`1–48` znaków, np. `MIT`, `CC-BY-4.0`).
- `tags`: lista do `8` tagów (np. `["worldgen", "blocks", "audio"]`).

---

## Sekcje zawartości manifestu

### `biomes`
- `id`: musi mieć prefiks `<mod.id>:`.
- `baseBiome`: jeden z biomów z `BASE_BIOMES` (tabela niżej).
- `rarity`: `0.01–0.4`.
- `heightOffset`: liczba całkowita `-24–24`.
- `surfaceBlock`: numeryczne ID istniejącego bloku stałego lub bloku z `blocks` tego manifestu.
- `treeStyle`: `"default"`, `"cherry"` lub `"mangrove"`.
- `noiseMode` (opcjonalne): `"simplex"` (domyślny) lub `"wasm-value"` (używa natywnego kernela WASM gry).

#### Indeksy `BASE_BIOMES` (przekazywane jako `biome_id` do WASM)

| `biome_id` | Nazwa biomu |
|---|---|
| `0` | `plains` |
| `1` | `forest` |
| `2` | `desert` |
| `3` | `mountains` |
| `4` | `snowy` |
| `5` | `swamp` |
| `6` | `jungle` |
| `7` | `taiga` |
| `8` | `ocean` |
| `9` | `beach` |
| `10` | `mangrove_swamp` |
| `11` | `cherry_grove` |

### `blocks`
Definiuje do `32` pełnych bloków budowlanych na mod:
- `id`: musi mieć prefiks `<mod.id>:`.
- `blockId`: unikalny w skali wszystkich zainstalowanych modów, zakres **`1000–1127`**.
- `name`: `1–64` znaków.
- `color`, opcjonalnie `top` i `bottom`: format `#RRGGBB`.
- `transparent`: `boolean`.
- `breakTime`: `0.1–60` sekund.
- `tool`: `pickaxe`, `axe`, `shovel`, `hoe`, `sword` lub `hand`.

Własne bloki trafiają do ekwipunku Creative, można je używać w recepturach tego samego moda i nadpisywać ich tekstury przez `textures`. Zarezerwuj stałe `blockId` w manifeście, ponieważ zapis świata przechowuje numeryczne ID. Pełną listę ID bloków bazowych znajdziesz w [`src/core/blockTypes.ts`](../src/core/blockTypes.ts).

### `recipes`
Dodaje do `64` receptur craftingu (siatka `2×2` i stół `3×3`):
- `id`: prefiks `<mod.id>.`.
- `type`: `"shaped"` (prostokątna siatka `1×1–3×3`, `0` = puste pole) lub `"shapeless"` (tablica `1–9` ID).
- `result`: ID istniejącego bloku/przedmiotu lub bloku z `blocks`.
- `count`: `1–64` (nie większe niż `stackSize` przedmiotu).
- Receptury wbudowane mają pierwszeństwo — mod nie nadpisuje receptur vanilla.

### `smeltingRecipes`
Dodaje do `64` receptur pieca:
- `id`: prefiks `<mod.id>.`.
- `input` / `output`: istniejące ID lub bloki z `blocks`. `input` musi być unikalny w obrębie moda.
- `count`: `1–64`.
- `duration`: `20–1200` ticków (`1–60` sekund).
- Przy konflikcie między modami wygrywa mod o ID późniejszym alfabetycznie.

### `blockDrops`
Mapuje `blockId` (blok stały) na `itemId` (`0` wyłącza drop). Do `128` wpisów na mod; przy konflikcie między modami wygrywa mod o ID późniejszym alfabetycznie.

### `textures`
Nadpisuje ściany bloków stałych (`all`, `top`, `bottom`, `front`, `back`, `left`, `right`).
- Obsługiwane formaty: `PNG`, `WebP`, `JPEG`.
- Obrazy muszą być **kwadratowe**, od `1×1` do `1024×1024`.
- Przy konflikcie wygrywa mod o ID późniejszym alfabetycznie.

### `audioOverrides` (eksperymentalne)
Pozwala modowi podmienić efekty dźwiękowe gry na prawdziwe pliki `.mp3`, `.wav` lub `.ogg`:
- `soundKey`: klucz z [`SoundType` w `src/audio/sounds.ts`](../src/audio/sounds.ts) (np. `break`, `place`, `step`, `hurt`, `explode`, `villager_hmm`, `witch_laugh`, `golem_hit`, `crossbow`, `portal`, `levelup`, `pop`, `anvil`).
- `file`: prosta nazwa dołączonego pliku audio.
- Dekodowanie odbywa się asynchronicznie przez `Web Audio API` (`decodeAudioData`). Jeśli przeglądarka zablokuje `AudioContext` przed pierwszą interakcją użytkownika, gra nie wyrzuci błędu i użyje syntetycznego odpowiednika.

### `translations`
Katalogi tekstów dla maksymalnie `12` języków (np. `pl`, `en`, `pt-BR`):
- Klucze `game.*` mogą tłumaczyć/nadpisywać teksty gry.
- Klucze `<mod.id>.*` służą własnym tekstom moda.
- Kolejność fallbacku: wybrany język → `en` → `pl`.

---

## Opcjonalne WASM (API v1–v7)

Dołącz plik `.wasm` o **tej samej nazwie bazowej** co manifest `.json` i ustaw `"wasmApiVersion"` (`1`–`7`). Moduł **nie może importować** funkcji ani pamięci hosta. Każda kolejna wersja API wymaga wszystkich eksportów poprzednich wersji:

| Wersja API | Wymagany eksport | Sygnatura | Zakres / znaczenie |
|---|---|---|---|
| **v1** | `mod_api_version` | `() -> i32` | Musi zwrócić dokładną wartość `wasmApiVersion` |
| **v1** | `chunk_height_offset` | `(cx, cz, seed) -> i32` | `-8..8` (suma wszystkich modów również w `-8..8`) |
| **v2** | `surface_block_override` | `(x, z, biome_id, block_id) -> i32` | `0` (bez zmian) lub ID bloku `1..4095` |
| **v3** | `ore_block_override` | `(x, y, z, ore_block_id) -> i32` | `0` (bez zmian) lub ID bloku `1..4095` |
| **v4** | `tree_density_offset` | `(x, z, biome_id) -> i32` | `-25..25` (`+` zmniejsza, `-` zwiększa gęstość drzew) |
| **v5** | `cave_density_offset` | `(x, y, z) -> i32` | `-25..25` (`+` zwiększa, `-` zmniejsza gęstość jaskiń) |
| **v6** | `flora_density_offset` | `(x, z, biome_id) -> i32` | `-25..25` (wpływa na gęstość trawy i kwiatów) |
| **v7** | `structure_density_offset` | `(cx, cz, biome_id) -> i32` | `-25..25` (wpływa na gęstość struktur w regionach) |

Pełny szablon WAT znajdziesz w [`docs/examples/example-mod.wat`](./examples/example-mod.wat).

---

## Mod Engine SDK v2 (`globalThis.__minecraftModAPI`)

Plik źródłowy: [`src/mods/modSdk.ts`](../src/mods/modSdk.ts)

Po uruchomieniu gry silnik udostępnia bezpieczne, przestrzenne API (`mod:<namespace>:<name>`) pozwalające modom i narzędziom deweloperskim integrować się z rdzeniem gry bez blokowania pętli klatki:

```ts
const api = globalThis.__minecraftModAPI;

// 1. Pub/Sub (engineEvents.ts) — w tym jednorazowa subskrypcja once()
const unsubscribe = api.events.on('block:placed', ({ x, y, z, blockId }) => {
    console.log('Postawiono blok', blockId, x, y, z);
});
api.events.once('player:damaged', ({ finalDamage }) => {
    console.log('Pierwsze obrażenia:', finalDamage);
});

// 2. Plugin Registry (pluginRegistry.ts) — automatyczny prefiks "mod:<id>:"
api.plugins.register('example.highlands', {
    name: 'hud-hook',
    init() { console.log('Mod plugin ready!'); },
    tick(dt) { /* lekka logika co klatkę */ },
    dispose() { unsubscribe(); },
});

// 3. Cooperative Async Scheduler (engineScheduler.ts)
api.scheduler.schedule('example.task', () => { /* praca w tle */ }, 'low');
api.scheduler.scheduleChunked('example.batch', [1, 2, 3, 4], (item) => {}, 2);
api.scheduler.cancel('example.task');

// 4. Bezpośrednie API świata i WASM v9
console.log(api.world.getSeed(), api.world.getDimension(), api.world.getHealth());
const kernel = await api.wasm.getKernel();
console.log('WASM v' + kernel.version, kernel.computeMiningTime(3.0, 3, 2, true));
```

Walidacja odbywa się w izolowanym workerze [`wasmValidator.worker.ts`](../src/mods/wasmValidator.worker.ts), a skompilowany `WebAssembly.Module` jest przekazywany do workerów generowania terenu. Limit czasu generowania pojedynczego chunka z aktywnym WASM to `5` sekund.

---

## Kernel WASM silnika gry (`terrainKernel.wasm` v9)

Silnik gry kompiluje własny kernel z AssemblyScript ([`wasm/terrainKernel.ts`](../wasm/terrainKernel.ts)) poleceniem:

```bash
npm run build:wasm
```

Skrypty `npm run dev` i `npm run build` uruchamiają ten krok automatycznie. Kernel v9 obsługuje batchowe liczenie wysokości, jaskinie, bedrock, lawę, 9 rodzajów rud, powierzchnię, wodę do poziomu morza, skan źródeł światła, `computeVertexAO`, `computeColumnHeightmap`, `computeChunkChecksum`, `countExposedColumns`, `packBlockIndex`, `computeLightingLevel`, `computeFallDamage`, `computeArmorReduction`, `isFlammableBlock`, `computeMiningTime`, `computeExplosionFalloff` oraz szum biomów modów (`noiseMode: "wasm-value"`). Więcej w [`docs/architecture.md`](./architecture.md).

---

## Multiplayer i bezpieczeństwo

- `multiplayerCompatible: false` blokuje hostowanie i dołączanie do multiplayera z aktywnym modem.
- Host z modami musi jawnie zezwolić na mody multiplayer.
- Klienci P2P muszą posiadać **identyczny zestaw aktywnych modów**: `id`, `version` i `SHA-256` (obejmujący manifest, WASM, tekstury oraz pliki audio). Kolejność instalacji nie ma znaczenia.
- Serwer dedykowany WebSocket obecnie obsługuje wyłącznie vanilla.
- Moduły WASM działają w piaskownicy — bez dostępu do DOM, sieci ani API hosta. Instaluj wyłącznie mody z zaufanych źródeł.
