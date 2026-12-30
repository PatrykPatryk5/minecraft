# Architektura techniczna — Minecraft R3F v4.0.0

Ten dokument opisuje główne podsystemy silnika, wielowątkowe generowanie terenu, kernel WASM v9, priorytetyzację FOV, system LOD oraz warstwę zapisu.

---

## Przepływ danych (wysoki poziom)

```
Main Thread (React 19 + R3F + Zustand + Rapier)
  ├─ assetPreparation.ts ── równoległy warmup WASM + atlas tekstur + prekompilacja TSL
  ├─ engineScheduler.ts  ── kolejki high/normal/low z budżetem klatki (1.5 ms) i requestIdleCallback
  ├─ World.tsx           ── sektor widzenia FOV (78°), priorytetyzacja chunków, limit 2–64
  ├─ Chunk.tsx           ── mesh tylko gdy inView lub hasPhysics, shadow culling, retry
  └─ workerPool.ts       ── dynamiczna pula workerów (do 12 wątków)
        └─ generation.worker.ts
              ├─ terrainKernel.wasm (AssemblyScript v9)
              ├─ mody WASM (API v1–v7)
              ├─ MeshBuilder (typed-array + zero-copy subarray())
              └─ storage.worker.ts (IndexedDB)
```

---

## Dane voxeli i pamięć

- Każdy chunk ma wymiary **`16×256×16`** (`65 536` bloków) i jest przechowywany jako płaska tablica `Uint16Array`.
- Indeksowanie bitowe: `index = x | (z << 4) | (y << 8)` (O(1), bez alokacji obiektów).
- W `gameStore.ts`:
  - `MAX_RENDER_DISTANCE = 64`.
  - `generatedChunks` jest mutowane in-place dla ograniczenia presji na Garbage Collector.
  - `setChunkData` zapisuje chunk do IndexedDB tylko gdy `persist === true` lub chunk zawiera zmiany gracza (`chunkOverrides`).

---

## Kernel WASM v9 (`terrainKernel.wasm`)

Źródło: [`wasm/terrainKernel.ts`](../wasm/terrainKernel.ts) · Wrapper TS: [`src/core/terrainKernel.ts`](../src/core/terrainKernel.ts)  
Kompilacja: `npm run build:wasm` (`asc wasm/terrainKernel.ts --outFile terrainKernel.wasm --optimize --noAssert --runtime stub`) oraz automatycznie w CI ([`.github/workflows/ci-build-wasm.yml`](../.github/workflows/ci-build-wasm.yml)).

### Najważniejsze eksporty kernela v9
- `kernelVersion() -> 9`
- `hash2D`, `valueNoise3D`
- `isCaveKernel`, `isBedrockKernel`, `getOreKernel`, `shouldPlaceTree`
- `computeHeightBatch` — batchowe obliczanie wysokości kolumn chunka
- `fillChunkSubsurface` — jaskinie, bedrock, lawa oraz 9 rodzajów rud w jednym wywołaniu natywnym
- `fillChunkSurfaceAndWater` — powierzchnia, piaskowiec pustynny i woda do poziomu morza
- `computeMaxChunkHeight` — szybkie skanowanie najwyższego bloku od góry
- `computeVertexAO(s1, s2, c)` — natywne obliczanie poziomu Ambient Occlusion (`0–3`)
- `computeChunkSolidCount()` / `isChunkEmpty()` — szybkie zliczanie/wykrywanie pustych chunków
- `computeColumnHeightmap()` — heightmapa najwyższych stałych bloków dla dalekiego LOD w jednym przejściu WASM
- `computeChunkChecksum()` — 32-bitowy hash FNV-1a po wszystkich `65 536` wokselach chunka
- `countExposedColumns()` — zliczanie kolumn eksponowanych bezpośrednio na powietrze
- `packBlockIndex(x, y, z)`, `computeLightingLevel(sun, block)`, `computeFallDamage(dist)` (podpięty w `Player.tsx`), `computeArmorReduction(dmg, armor)` (podpięty w `gameStore.ts`), `isFlammableBlock(id)` (podpięty w `worldTick.ts`)
- `computeMiningTime(hardness, toolTier, efficiencyLevel, isCorrectTool)` oraz `computeExplosionFalloff(distance, power)`
- `scanLightSourcesInChunk` + `lightIndexBufPtr` — wykrywanie pochodni, latarni, lawy, glowstone itp.

Wszystkie 24 stałe ID bloków w `wasm/terrainKernel.ts` są zsynchronizowane z [`src/core/blockTypes.ts`](../src/core/blockTypes.ts). Status kernela jest dostępny w oknie debugowania F3 (`Kernel: WASM v9 active`).

---

## Single-Draw-Call `FarChunkBatcher` (`THREE.BatchedMesh` + BVH)

Pliki: [`src/world/FarChunkBatch.tsx`](../src/world/FarChunkBatch.tsx), [`src/world/World.tsx`](../src/world/World.tsx), [`src/world/Chunk.tsx`](../src/world/Chunk.tsx), [`src/core/gpuBufferOptimizer.ts`](../src/core/gpuBufferOptimizer.ts)

- Wszystkie dalekie chunki stałe (`lod >= 2`) są automatycznie grupowane w pojedynczy **`THREE.BatchedMesh` (1 draw call)** rozszerzony przez `@three.ez/batched-mesh-extensions` (`createRadixSort`, okresowe `computeBVH()`).
- Chunki horyzontu (`lod >= 3`) są dodatkowo upraszczane przez `meshoptimizer` (`MeshoptSimplifier.simplify`), pre-inicjalizowany w `assetPreparation.ts`.
- Przy powrocie chunka do bliskiego LOD (`0`/`1`) lub odmontowaniu jego geometria jest automatycznie usuwana z batcha.
- Statystyki są dostępne na żywo w oknie F3 (`Batch: N chunks / 1 draw call`).

---

## Wielowątkowy pool workerów (`workerPool.ts`)

Plik: [`src/core/workerPool.ts`](../src/core/workerPool.ts) · Worker: [`src/core/generation.worker.ts`](../src/core/generation.worker.ts)

- **Dynamiczny budżet wątków**: `getWorkerBudget()` dopasowuje liczbę workerów do rdzeni CPU (maksymalnie `12`).
- **Kolejkowanie z priorytetem (`QueuedTask`)**: zadania są sortowane według odległości od gracza i kierunku patrzenia (`updatePriorities()`).
- **Preferencja meshowania**: `MAX_CONSECUTIVE_MESHES = 3`, aby nowe chunki przed graczem szybko pojawiały się na ekranie zamiast blokować kolejkę samą generacją danych.
- **Anulowanie nieaktualnych zadań (`cancelStale()`)**: działa zarówno dla zadań `gen`, jak i `mesh`, gdy gracz obróci kamerę lub oddali się od chunka.
- **Zero-copy transfer**: `MeshBuilder` w workerze buduje bufory na prealokowanych tablicach typowanych i transferuje `subarray()` bez kopiowania przy zajętości ≥ 50%.

---

## Streaming FOV i system LOD (`World.tsx` / `Chunk.tsx`)

Pliki: [`src/world/World.tsx`](../src/world/World.tsx), [`src/world/Chunk.tsx`](../src/world/Chunk.tsx)

- **Pozytywna priorytetyzacja FOV**: chunki w sektorze patrzenia kamery (`78°`) mają najwyższy priorytet.
- **Bezpieczne zwalnianie pamięci**: synchroniczne usuwanie chunków tylko poza `renderDistance + UNLOAD_BUFFER`.
- **Commit wyników co `50 ms`**, dzięki czemu worker pool nie wywołuje lawiny re-renderów Reacta.
- **Warstwowe LOD (`lod >= 2`)**: heightmapa dominującej powierzchni z warstwą wierzchnią (1 blok), podpowierzchniową (ziemia/piaskowiec) i kamieniem — bez rozmytych czy pustych klifów.
- **Culling podziemi i spodu świata**:
  - dla `lod === 1`: `minMeshY = 48` (nie meshujemy głębokich, niewidocznych warstw pod graczem),
  - pomijanie dolnej ściany bedrocka (`dy < 0 && y === 0`),
  - `getNeighborH()` ignoruje liście (`LEAVES`),
  - `lod >= 2` nie subskrybuje aktualizacji sąsiadów.
- **Cienie i obiekty dynamiczne**: `castsShadow` oraz `AnimatedChest` aktywne tylko gdy `inView && (hasPhysics || castsShadow)` (`distanceSq <= 9`).

---

## Asynchroniczny harmonogram (`engineScheduler.ts`)

Plik: [`src/core/engineScheduler.ts`](../src/core/engineScheduler.ts)

- Kolejki priorytetów: `high`, `normal`, `low`.
- Deduplikacja zadań po identyfikatorze (`id`).
- Wykonywanie przez `requestIdleCallback` (adaptacyjny budżet `adaptiveBudgetMs` `1.0–8.0 ms`, sterowany na żywo przez plugin `core.fpsGovernor`, z fallbackiem `setTimeout`) oraz opcjonalny `flushEngineTasks(budgetMs = 2.0)` ms.
- Współbieżne dzielenie dużych zadań: `scheduleChunkedTask()`, telemetria `getSchedulerMetrics()`.
- Wykorzystywany m.in. przez `reprioritizeForView` w `World.tsx` oraz skanowanie stołów zaklęć w `EnchantingTables.tsx`.
- Status diagnostyczny widoczny w F3 (`Async: ...`), komendą `/engine` oraz w `globalThis.__minecraftSchedulerStatus`.

---

## System zdarzeń i pluginów (`engineEvents.ts`, `pluginRegistry.ts`, `builtinPlugins.ts`)

- **`engineEvents.ts`**: typowany pub/sub (`world:ready`, `chunk:loaded`, `block:broken`, `block:placed`, `mob:spawned`, `dimension:changed`, `renderer:switched`, `player:damaged`, `player:died`) z zerowym narzutem przy braku subskrybentów.
- **`pluginRegistry.ts`**: pełny cykl życia pluginów (`init()` → `tick(dt)` → `dispose()`), uruchamiany w `GameCanvas.tsx` przez `EnginePluginTicker`.
- **`builtinPlugins.ts`**: wbudowane pluginy `core.telemetry` (wyświetlany w F3 oraz pod `/telemetry`) i `core.fpsGovernor` (dynamicznie skalujący budżet `engineScheduler`).

---

## Zapis świata i seedowanie

Pliki: [`src/core/storage.ts`](../src/core/storage.ts), [`src/core/storage.worker.ts`](../src/core/storage.worker.ts), [`src/ui/MainMenu.tsx`](../src/ui/MainMenu.tsx)

- IndexedDB przechowuje chunki ze zmianami gracza oraz stan świata.
- `PlayerSaveState` zawiera także `worldName`.
- Przy tworzeniu **Nowego Świata** (`startGame()`):
  - czyszczone są poprzednie dane IndexedDB (`clearAllChunks()`) i `localStorage` (`clearPlayerState()`),
  - resetowane są cache w `World.tsx` (`lastSeedRef`, `savedKeysCacheRef`),
  - losowanie seeda używa `crypto.getRandomValues` oraz 32-bitowego hasha FNV-1a (`hashSeed`).

---

## Przygotowanie zasobów i prekompilacja (`assetPreparation.ts`)

Plik: [`src/core/assetPreparation.ts`](../src/core/assetPreparation.ts)

Przed wejściem do świata uruchamiane są równolegle:
1. Kompilacja i walidacja aktywnych modów WASM w izolowanych workerach.
2. Inicjalizacja kernela `terrainKernel.wasm` v5.
3. Budowa proceduralnego atlasu tekstur i nałożenie tekstur z modów.
4. Prekompilacja wariantów shaderów TSL (bloki stałe, flora, ciecze, encje, światła punktowe) w `GameCanvas.tsx`.

---

## Diagnostyka w oknie F3 i w konsoli

- `globalThis.__minecraftWasmStatus` — stan kernela WASM (`WASM v5 active`).
- `globalThis.__minecraftRayTracingStatus` — stan path tracera (`WebGPU RT (N spp)`, `Standby`, `Enhanced PBR`).
- `globalThis.__minecraftSchedulerStatus` — kolejka i czas wykonywania `engineScheduler`.

Zobacz także: [`docs/graphics-and-audio.md`](./graphics-and-audio.md), [`docs/multiplayer-and-deployment.md`](./multiplayer-and-deployment.md).
