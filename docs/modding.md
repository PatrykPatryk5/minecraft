# Tworzenie modów

Mody importuje się w menu **Mody** jako jeden plik JSON, opcjonalny plik WASM o tej samej nazwie oraz pliki tekstur wskazane w manifeście. Manifesty są walidowane przed instalacją; mody są domyślnie wyłączone. Można włączyć maksymalnie 16 modów jednocześnie, a każdy może dodać do 8 biomów, 128 nadpisań dropów, 64 receptury, 64 receptury pieca i 32 nadpisania tekstur.

## Manifest JSON

```json
{
  "formatVersion": 1,
  "id": "example.highlands",
  "version": "1.0.0",
  "name": "Highlands",
  "description": "Dodaje chłodny biom wyżynny.",
  "multiplayerCompatible": true,
  "wasmApiVersion": 4,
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
      "surfaceBlock": 3,
      "treeStyle": "default",
      "noiseMode": "wasm-value"
    }
  ],
  "recipes": [
    {
      "id": "example.highlands.stone_tiles",
      "type": "shaped",
      "ingredients": [[3, 3], [3, 4]],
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
  ]
}
```

Wymagane pola to `formatVersion`, `id`, `version`, `name` i `multiplayerCompatible`. Identyfikator moda ma format `namespace.mod_id`; identyfikatory biomów muszą zaczynać się od tego identyfikatora oraz dwukropka. Wersja moda używa formatu `major.minor.patch`. `baseBiome` musi wskazywać jeden z biomów bazowych, `rarity` mieści się w zakresie `0.01–0.4`, `heightOffset` w zakresie `-24–24`, a `surfaceBlock` jest numerycznym ID istniejącego, stałego bloku. Lista bazowych biomów i ich typ znajduje się w [types.ts](../src/mods/types.ts); ID bloków definiuje [blockTypes.ts](../src/core/blockTypes.ts).

`recipes` jest opcjonalną listą maksymalnie 64 receptur. Każde ID receptury musi mieć prefiks ID moda. `type: "shaped"` używa prostokątnej siatki 1×1–3×3 z `0` jako pustym polem; `type: "shapeless"` używa listy od 1 do 9 składników. Składniki i wynik muszą być ID istniejących bloków lub przedmiotów, a `count` wynosi od 1 do 64. Receptury modów działają w ekwipunku 2×2 i stole 3×3; receptury wbudowane mają pierwszeństwo, więc mod nie nadpisze istniejącej receptury.

`smeltingRecipes` opcjonalnie dodaje do 64 receptur do pieca. Każda zawiera unikalne w obrębie moda ID z jego prefiksem, istniejące `input` i `output`, `count` od 1 do 64 oraz `duration` od 20 do 1200 ticków (1–60 sekund). Receptury wbudowane mają pierwszeństwo; przy konflikcie między modami wygrywa ostatni mod w porządku alfabetycznym.

`blockDrops` opcjonalnie mapuje istniejący blok (`blockId`) na istniejący blok lub przedmiot (`itemId`). Wartość `itemId: 0` wyłącza drop. Każdy mod może zmienić drop maksymalnie 128 różnych bloków; powtórzenie `blockId` w manifeście jest błędem. Jeśli kilka aktywnych modów nadpisuje ten sam blok, wygrywa mod o ID sortowanym alfabetycznie jako ostatni. Zmiany dotyczą zwykłego niszczenia bloków i są częścią hasha moda używanego przy uzgadnianiu multiplayera.

## Tłumaczenia

Opcjonalne `translations` zawiera katalogi według tagów języka (np. `pl`, `en`, `pt-BR`). Klucze `game.*` mogą dostarczać tłumaczenia tekstów gry; klucze z prefiksem ID moda, np. `example.highlands.*`, służą jego nazwom i UI. Katalogi są walidowane, ograniczone do 12 języków, 512 wpisów na język i 24 KiB tekstu łącznie. W przypadku konfliktu tekstów `game.*` wygrywa mod o ID sortowanym alfabetycznie jako ostatni. Interfejs używa kolejno wybranego języka, angielskiego i polskiego. Nowe języki mogą być dodane przez dostarczenie katalogu w modzie.

Dozwolone style drzew: `default`, `cherry`, `mangrove`. Biomy modów wpływają na wybór bazowego biomu, wysokość i blok powierzchni. System nie dodaje nowych modeli ani bloków.
Opcjonalne `noiseMode` w definicji biomu przyjmuje `simplex` (domyślny algorytm) lub `wasm-value`. Druga opcja używa kompilowanego kernela WASM do określania plam biomu; jest eksperymentalna i może dać inny rozkład granic.

`textures` jest opcjonalną listą nadpisań istniejących bloków. `blockId` musi wskazywać istniejący blok stały, `face` przyjmuje `all`, `top`, `bottom`, `front`, `back`, `left` lub `right`, a `file` musi dokładnie odpowiadać nazwie dołączonego pliku. Obsługiwane formaty to PNG, WebP i JPEG: tekstury muszą być kwadratowe, maksymalnie 1024×1024, do 1 MiB każda, 4 MiB i 16 megapikseli łącznie. Pliki tekstur modów nakładane są na bazowy atlas generowany kodem; można używać samych tekstur, samych deklaracji proceduralnych albo obu naraz. Przy konflikcie nadpisanie moda o późniejszym ID sortowanym alfabetycznie ma pierwszeństwo.

## Opcjonalne WASM

Dołącz plik o nazwie odpowiadającej manifestowi i zadeklaruj `"wasmApiVersion"`. Plik może mieć maksymalnie 256 KiB. Moduł nie może importować funkcji ani pamięci z hosta. API v1 wymaga eksportów `mod_api_version` oraz `chunk_height_offset`; API v2 dodaje `surface_block_override`, API v3 — `ore_block_override`, a API v4 — `tree_density_offset`. Każda wersja zachowuje wymagane eksporty poprzednich wersji. Inne eksporty są ignorowane; wyeksportowana pamięć musi być nieshared i nie większa niż 16 MiB, a tabela nie może przekraczać 16384 wpisów:

```wat
(module
  (func (export "mod_api_version") (result i32)
    i32.const 4)
  (func (export "chunk_height_offset")
    (param i32 i32 i32) (result i32)
    i32.const 0)
  (func (export "surface_block_override")
    (param i32 i32 i32 i32) (result i32)
    i32.const 0)
  (func (export "ore_block_override")
    (param i32 i32 i32 i32) (result i32)
    i32.const 0)
  (func (export "tree_density_offset")
    (param i32 i32 i32) (result i32)
    i32.const 0))
```

`mod_api_version()` musi zwrócić wersję zadeklarowaną w manifeście. `chunk_height_offset(cx, cz, seed)` zwraca deterministyczny `i32`; każdy hook i ich suma muszą pozostać w zakresie `-8–8`. Hook `surface_block_override(x, z, biome_id, block_id)` może zwrócić `0`, aby zachować bieżący blok, albo ID istniejącego, stałego bloku. `biome_id` to indeks od zera w kolejności z `BASE_BIOMES` w [types.ts](../src/mods/types.ts). Hook powierzchni wykonywany jest raz na kolumnę chunka. API v3 `ore_block_override(x, y, z, ore_block_id)` może zachować rudę przez zwrot `0` albo wybrać istniejący blok stały; uruchamia się wyłącznie dla wygenerowanych kandydatów na rudę. API v4 `tree_density_offset(x, z, biome_id)` zwraca liczbę całkowitą z zakresu `-25–25`; wartość dodatnia zmniejsza, a ujemna zwiększa gęstość drzew. Offsety aktywnych modów są sumowane i ograniczane do `-100–100` tysięcznych progu. Hook wykonuje się maksymalnie raz na kwalifikującą się kolumnę chunka, wyłącznie w biomach z drzewami.

Moduł wykonuje się w workerze przeglądarki; limit generowania chunka z aktywnym WASM wynosi 5 sekund. Przekroczenie limitu zatrzymuje generowanie, pokazuje krytyczne ostrzeżenie i wymaga wyłączenia wadliwego moda oraz ponownego uruchomienia świata.

## Kernel WASM gry

Projekt kompiluje własny kernel z AssemblyScript poleceniem `npm run build:wasm`; skrypty `dev` i `build` wykonują ten krok automatycznie. Kernel przyspiesza wybór obszarów biomów dodanych przez mody, jeśli biom jawnie wybierze `noiseMode: "wasm-value"`. Generowanie vanilla, standardowe biomy i proceduralne tekstury pozostają domyślnie w dotychczasowym, wspieranym kodzie TypeScript.

## Multiplayer i bezpieczeństwo

- `multiplayerCompatible: false` oznacza mod tylko do singleplayera. Nie można hostować ani dołączać do multiplayera z takim aktywnym modem.
- Modyfikowany host musi jawnie włączyć zgodę na mody multiplayer w ustawieniach hosta.
- Klienci P2P muszą mieć identyczny zestaw aktywnych modów: ID, wersje i SHA-256 manifestu wraz z opcjonalnym plikiem WASM. Nie trzeba instalować ich w tej samej kolejności.
- Serwer dedykowany/WebSocket obecnie obsługuje wyłącznie vanilla i odrzuca klientów zgłaszających mody.
- WASM nie otrzymuje dostępu do DOM, sieci ani funkcji hosta. Mod jest wykonywany lokalnie; nie należy instalować plików od niezaufanych autorów.
