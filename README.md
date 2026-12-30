# ⛏ Minecraft — React Three Fiber

> Pełna gra Minecraft zbudowana od zera w przeglądarce  
> React 19 · Three.js 0.188 (WebGPU/TSL) · Rapier Physics · AssemblyScript WASM · TypeScript · Zustand · PeerJS

**Wersja 4.0.0** — Made by **MUZYKANT TEAM** ([muzykant.xyz](https://muzykant.xyz))

---

## 📚 Dokumentacja

| Dokument | Zawartość |
|---|---|
| [`docs/architecture.md`](./docs/architecture.md) | Worker pool, `engineScheduler`, kernel WASM v9, FOV streaming, system LOD, zero-copy transfers, zapis świata |
| [`docs/graphics-and-audio.md`](./docs/graphics-and-audio.md) | 5 profili graficznych (`potato`–`extreme`), WebGPU Path Tracing, shadery TSL (chmury/woda/niebo/teren), system audio i eksperymentalne MP3 |
| [`docs/gameplay-and-commands.md`](./docs/gameplay-and-commands.md) | Struktury świata, nowe moby i AI, wszystkie komendy czatu (`/summon`, `/graphics`, `/rt`, `/rd 2–64`...), ekran F3 |
| [`docs/modding.md`](./docs/modding.md) | Manifest JSON, bloki, biomy, receptury, tłumaczenia, tekstury, eksperymentalne audio override, WASM API v1–v7, Mod SDK v2, multiplayer |
| [`docs/multiplayer-and-deployment.md`](./docs/multiplayer-and-deployment.md) | Tryby P2P WebRTC i relay, wymagania HTTPS/WebGPU, budowanie, wdrożenie i checklista wydania v4.0.0 |
| [`CHANGELOG.md`](./CHANGELOG.md) | Pełna lista zmian, optymalizacji i poprawek błędów w wersji `4.0.0` |
| [`docs/examples/`](./docs/examples/) | Gotowe szablony [`example-mod.json`](./docs/examples/example-mod.json) i [`example-mod.wat`](./docs/examples/example-mod.wat) |

---

## 📋 Spis treści

- [Funkcje gry](#-funkcje-gry)
- [Profile graficzne i WebGPU RT](#-profile-graficzne-i-webgpu-rt)
- [Architektura techniczna](#-architektura-techniczna)
- [Struktura projektu](#-struktura-projektu)
- [Uruchamianie](#-uruchamianie)
- [Sterowanie i komendy](#-sterowanie-i-komendy)
- [Tworzenie modów](#-tworzenie-modów)
- [Stack technologiczny](#-stack-technologiczny)
- [Licencja](#-licencja)

---

## 🎮 Funkcje gry

### Tryby gry
| Tryb | Opis |
|---|---|
| **Survival** | Kopanie, craftowanie, walka z mobami, system głodu, zdrowia i tlenu |
| **Creative** | Nieograniczone bloki, latanie, brak obrażeń |
| **Spectator** | Swobodne przemieszczanie się przez bloki, obserwacja świata |

### Świat, struktury i generowanie
- **Proceduralne generowanie terenu** z **kernelem AssemblyScript WASM v9** (`terrainKernel.wasm`, `7.40 kB`) oraz szumem Simplex
- **12 biomów bazowych**: `plains`, `forest`, `desert`, `mountains`, `snowy`, `swamp`, `jungle`, `taiga`, `ocean`, `beach`, `mangrove_swamp`, `cherry_grove` + biomy z modów
- **16 struktur w siatce regionów (`isStructureRegionChunk`)**: rozbudowane wioski (dom, skrzyżowanie dróg, latarnia uliczna, studnia, wariant farmerski), piramida pustynna, zrujnowany portal Netheru (`Ruined Nether Portal`), śnieżne igloo, rzadka chatka wiedźmy (`18×18`), świątynia w dżungli, wieża obserwacyjna, studnia pustynna, kapliczka oceaniczna, opuszczone obozowisko, kapliczka kryształowa, oaza pustynna, starożytne ruiny, chata myśliwego w tajdze, latająca wyspa
- **3 wymiary**: Overworld, Nether i End z systemem portali
- **Głębinowe rudy** (deepslate), jaskinie, lawa i 9 rodzajów rud generowanych bezpośrednio w WASM
- **Chunki `16×256×16`** (`Uint16Array`) i zasięg renderowania **`2–64` chunków** (`MAX_RENDER_DISTANCE = 64`)
- **Poprawione losowanie seedów** (`crypto.getRandomValues` + FNV-1a 32-bit) i czyste tworzenie Nowego Świata

### Bloki i przedmioty (300+)
- **Bloki budowlane**: kamień, drewno (dąb, świerk, brzoza, wiśnia, mangrowe, bambus), cegły, piaskowiec, kwarc, blackstone, deepslate, miedź, basalt, tuff, kalcyt, ametyst
- **Rudy**: węgiel, żelazo, złoto, diament, szmaragd, lapis lazuli, redstone, miedź (+ warianty deepslate)
- **Wełna, szkło barwione, tafle szklane, Nether, End, Deep Dark, Lush Caves**
- **Narzędzia i zbroje**: drewniane, kamienne, żelazne, złote, diamentowe, netheritowe
- **Broń i jedzenie**: łuk ze strzałami (Rapier), śnieżki, perły Endera, Eye of Ender (80% drop / 20% rozpad)
- **Przedmioty użytkowe**: wiadro (woda/lawa), krzesiwo, nożyce, kompas, zegar, smycz, wędka

### Fizyka, redstone, płyny i rolnictwo
- **Rapier WASM** z ustaloną częstotliwością 20 TPS, kinematyczna kolizja AABB, step-climbing i sneak-edge
- **Redstone BFS**, dźwignie, przyciski, pochodnie, lampy, tłoki i tłoki lepkie, szafka grająca (12 płyt)
- **Symulacja wody i lawy** (obsydian/kamień), gąbka, obrażenia od upadku, piasek/żwir grawitacyjny, lód, magma
- **Rolnictwo**: nawadniana ziemia uprawna (`updateFarmland`), 8 etapów wzrostu pszenicy, mączka kostna, kaktusy

### Moby i AI
- **Klasyczne moby** + boss **Ender Dragon** z kryształami Endu
- **Nowe moby (40 łącznie)**: `villager`, `iron_golem`, `witch`, `pillager`, `polar_bear`, `fox`, `bee`, `slime`, `rabbit`, `axolotl`, `panda`, `llama`, `turtle`, `goat`, `horse`, `camel`, `frog`, `dolphin`, `mooshroom`, `parrot`, `cat`, `squid`, `bat`, `ocelot`, `husk`, `stray`, `phantom`, `allay`, `warden`
- **Pathfinding A\*** (unikanie m.in. kaktusów), miękka separacja tłumu i dźwięki 3D HRTF

### System audio i eksperymentalne MP3
- **Web Audio API**: filtr podwodny, pogłos jaskiniowy, dźwięk przestrzenny 3D (HRTF), limit polifonii i throttling
- **12 dźwięków niszczenia/stawiania bloków** (`stone_break`, `wood_break`, `grass_break`, `sand_break`, `glass_break`, `metal_break`, `leaves_break`, `snow_break`, `wool_break`, `netherrack_break`, `obsidian_break`, `amethyst_break`)
- **6 utworów ambientowych** w stylu C418 (`sweden`, `subwoofer_lullaby`, `wet_hands`, `mice_on_venus`, `haggstrom`, `clark`) + **12 płyt muzycznych** do szafki grającej
- **Eksperymentalne wsparcie MP3 / WAV / OGG**: wybór własnej muzyki w Menu głównym, API w `src/audio/sounds.ts` oraz sekcja `audioOverrides` w modach

### Interfejs użytkownika
- **Menu główne i pauzy**: ujednolicony wybór 5 profili graficznych, przełącznik renderera (`Auto` / `GPU` / `GL2`), `Stats-GL`, `Wymuś RT`, szybkie presety seeda (`Alpy`, `Pustynia`, `Wyspy`, `Tajga`), przycisk losowania seeda (`🎲`) i usuwania zapisu (`🗑`)
- **HUD**: serduszka, głód, doświadczenie, tlen, hotbar, opcjonalny licznik FPS (zero re-renderów)
- **F3 Debug Screen**: dodatkowo `Graphics`, `RT`, `Kernel`, `Shaders`, `Async`
- **Multiplayer**: **Direct P2P WebRTC (0 sygnalizacji)** + PeerJS P2P + serwer relay Fastify/WebSocket; automatyczne dołączanie do świata hosta oraz panel hostowania/dołączania w środku gry (`PauseMenu.tsx`)
- **Mobilne i kontroler**: joystick dotykowy oraz eksperymentalne wsparcie Gamepad API
- **Języki**: polski i angielski + katalogi językowe z modów

---

## 🎨 Profile graficzne i WebGPU RT

| Profil | Cienie | Chmury TSL | Anizotropia | Cząsteczki | WebGPU Path Tracing |
|---|---|---|---|---|---|
| `potato` | Off | Off | `1×` | `900` | Off |
| `fast` | Podstawowe | On | `2×` | Niskie | Off |
| `fancy` | `2048²` | On | `4×` | `3800` | `ACES` + `Bloom` |
| `fabulous` | `2048²` | 3 warstwy | `8×` | `6500` | `AgX` + `Bloom` + `GTAO (0.5×)` / `N8AO` |
| **`extreme`** | **`4096²`** | **3 warstwy** | **`16×`** | **`9000`** | **`AgX` + `Bloom` + `GTAO (0.75×)` / `N8AO (high)`** |

Shadery TSL obejmują 4-oktawowe chmury wolumetryczne z **Fake Sun Scattering** (6 trójkątów łącznie), półprzezroczystą wodę Fresnela na GPU, kontrastowe światło BSL (`#ffe5b8` / `#8db8ff`), proceduralne mapy **normal + roughness**, naprawione **Vertex AO** oraz mgłę zrównaną z horyzontem. Szczegóły w [`docs/graphics-and-audio.md`](./docs/graphics-and-audio.md).

---

## 🏗️ Architektura techniczna

- **Multi-Thread Worker Pool** (`workerPool.ts`): do `12` workerów, priorytetyzacja FOV (`78°`), preferencja meshowania (`MAX_CONSECUTIVE_MESHES = 3`), `cancelStale()` dla `gen` i `mesh`.
- **Dualny renderer (`rendererMode.ts`)**: `Auto` / `WebGPU (TSL)` / `Natywny WebGL2` (`@react-three/postprocessing` + `N8AO`).
- **Single-Draw-Call `FarChunkBatcher`** (`src/world/FarChunkBatch.tsx`): dalekie chunki (`lod >= 2`) w jednym **`THREE.BatchedMesh`** z `@three.ez/batched-mesh-extensions` (BVH + radix sort) oraz uproszczeniem `meshoptimizer` dla `lod >= 3`.
- **Kernel WASM v8** (`wasm/terrainKernel.ts` → `terrainKernel.wasm`, CI w `.github/workflows/ci-build-wasm.yml`): batchowe wysokości, jaskinie, bedrock, lawa, 9 rud, powierzchnia, woda, skan świateł, `computeVertexAO`, `computeColumnHeightmap`, `computeChunkChecksum`, `countExposedColumns`, `packBlockIndex`, `computeLightingLevel`, `computeFallDamage`, `computeArmorReduction`, `isFlammableBlock`.
- **Mod Engine SDK (`src/mods/modSdk.ts`)** + **WASM API v1–v7** (`structure_density_offset`): bezpieczne API `globalThis.__minecraftModAPI` (Pub/Sub, `pluginRegistry` z prefiksem `mod:<id>:`, `engineScheduler`).
- **Zero-copy MeshBuilder**: prealokowane tablice typowane + transfer `subarray()` w `generation.worker.ts`.
- **Warstwowe LOD i culling podziemi**: heightmapa dominującej powierzchni dla `lod >= 2`, `minMeshY = 48` dla `lod === 1`, pomijanie dolnej ściany bedrocka.
- **Asynchroniczny harmonogram** (`engineScheduler.ts`): kolejki `high`/`normal`/`low`, budżet `4.0 ms` (`requestIdleCallback`) / `flushEngineTasks(2.0)`.
- **Prekompilacja i przygotowanie zasobów** (`assetPreparation.ts` + `GameCanvas.tsx`): równoległy warmup WASM, atlasu tekstur i wariantów shaderów TSL.

Pełny opis: [`docs/architecture.md`](./docs/architecture.md).

---

## 📁 Struktura projektu

```text
minecraft2/
├── docs/                       # Dokumentacja techniczna i przykłady modów
│   ├── architecture.md
│   ├── graphics-and-audio.md
│   ├── gameplay-and-commands.md
│   ├── modding.md
│   └── examples/
│       ├── example-mod.json
│       └── example-mod.wat
├── wasm/
│   └── terrainKernel.ts        # Kernel AssemblyScript v5 -> terrainKernel.wasm
├── server/                     # Serwer relay multiplayer (Fastify + WebSocket)
└── src/
    ├── main.tsx                # Punkt wejścia (THREE.Cache, guard #root)
    ├── App.tsx                 # Główny komponent aplikacji i muzyka ambient
    ├── GameCanvas.tsx          # Prekompilacja shaderów TSL, profil graficzny, RT
    ├── core/                   # Silnik gry (workerPool, engineScheduler, terrainGen,
    │                           # terrainKernel, graphicsProfiles, assetPreparation,
    │                           # textures, storage, crafting, systemy fizyki i bloków)
    ├── world/                  # World.tsx, Chunk.tsx, terrainMaterial.ts
    ├── environment/            # Clouds, DayNightCycle, WaterSurface, Weather,
    │                           # TorchLights, HandheldLight, AnimatedChest, EnchantingTables
    ├── effects/                # TSLPostProcessing.tsx, ExtremePathTracer.tsx, BlockParticles.tsx
    ├── entities/               # Arrows, DroppedItems, EndCrystal, EnderDragon,
    │                           # FallingBlocks, Throwables, TNTPrimed
    ├── mobs/                   # MobSystem.ts, MobRenderer.tsx, pathfinding.ts
    ├── mods/                   # types.ts, registry.ts, wasmApi.ts, wasmValidator.worker.ts
    ├── audio/                  # sounds.ts (Web Audio API + eksperymentalne MP3)
    ├── i18n/                   # localization.ts (PL/EN + tłumaczenia modów)
    ├── multiplayer/            # DirectP2P.ts (0 sygnalizacji), ConnectionManager.ts,
    │                           # protocol.ts, MultiplayerRenderer.tsx
    ├── player/                 # Player.tsx, PlayerModel.tsx, useKeyboard.ts
    ├── store/                  # gameStore.ts (Zustand)
    └── ui/                     # Menu, HUD, F3, ChatBox, ModsScreen, ekwipunek itp.
```

---

## ⚙️ Uruchamianie

### Wymagania
- **Node.js** 18+
- **npm** 9+

### Instalacja i uruchomienie
```bash
git clone https://github.com/PatrykPatryk5/minecraft.git
cd minecraft
npm install --legacy-peer-deps
npm run dev
```
Skrypty `dev` i `build` automatycznie kompilują `terrainKernel.wasm` (`npm run build:wasm`). Gra będzie dostępna pod `http://localhost:5173`.

### Budowanie produkcyjne
```bash
npm run build
npm run preview
```

### Serwer multiplayer (relay)
```bash
cd server
npm install
npm start
```

---

## 🎮 Sterowanie i komendy

| Klawisz | Akcja |
|---|---|
| `W` / `A` / `S` / `D` | Ruch |
| `Spacja` | Skok / pływanie / latanie w górę (Creative) |
| `Shift` | Sprint (lub w dół w lataniu Creative) |
| `Ctrl` | Skradanie się (Sneak) |
| `LPM` / `PPM` | Kopanie i atak / stawianie, użycie, łuk |
| `E` / `T` / `Q` | Ekwipunek / chat / upuszczenie przedmiotu |
| `1`–`9` | Wybór slotu hotbara |
| `F3` / `Tab` / `Esc` | Diagnostyka / lista graczy / pauza |

Wybrane komendy czatu: `/help`, `/biome`, `/graphics <profil>` (`/gfx`), `/rt [on|off]`, `/rd <2-64>`, `/summon <mob>`, `/day`, `/night`, `/clearmobs`, `/telemetry`, `/engine`. Pełna lista w [`docs/gameplay-and-commands.md`](./docs/gameplay-and-commands.md).

---

## 🧩 Tworzenie modów

System modów obsługuje manifesty JSON (`formatVersion: 1`), **do 32 włączonych modów**, własne bloki (`1000–1127`), biomy, receptury, receptury pieca, dropy, tekstury (`PNG`/`WebP`/`JPEG`), eksperymentalne nadpisania dźwięku (`audioOverrides`: `MP3`/`WAV`/`OGG`), tłumaczenia (`translations`), metadane (`author`, `homepage`, `license`, `tags`) oraz moduły **WASM API v1–v6** (w tym `flora_density_offset`).

W menu **Mody** możesz jednym kliknięciem pobrać gotowy **Szablon JSON (API v6)**. Pełna dokumentacja: [`docs/modding.md`](./docs/modding.md).

---

## 🛠️ Stack technologiczny

| Technologia | Wersja | Zastosowanie |
|---|---|---|
| React | 19.3.1 | UI i komponentowy rendering |
| Three.js | 0.188.0 | Silnik 3D (WebGPU / WebGL / TSL) |
| `@react-three/fiber` | 9.8.2 | Renderer React dla Three.js |
| `three-gpu-pathtracer` | 0.0.31 | Adaptacyjny path tracing w profilu `extreme` |
| `three-mesh-bvh` | 0.10.1 | Raycasting i akceleracja BVH |
| `@react-three/rapier` | 2.2.0 | Fizyka WASM |
| AssemblyScript | 0.28.21 | Kompilacja kernela `terrainKernel.wasm` v5 |
| Zustand | 5.1.1 | Stan gry |
| PeerJS / Fastify / ws | 1.5.5 / 5.12.10 / 8.23.4 | Multiplayer P2P WebRTC i relay |
| Vite / TypeScript | 8.4.5 / 7.1.2 | Build i typowanie |
| `simplex-noise` / `idb-keyval` | 4.0.3 / 6.3.0 | Szum terenu i zapis IndexedDB |

---

## 🤝 Współpraca i licencja
Zobacz [CONTRIBUTING.md](CONTRIBUTING.md) oraz [LICENSE](LICENSE) (**Custom Source-Available License**).

📧 Kontakt: **[r3f@muzykant.xyz](mailto:r3f@muzykant.xyz)** | [muzykant.xyz](https://muzykant.xyz)
