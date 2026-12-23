# Changelog — Minecraft R3F

Wszystkie istotne zmiany w projekcie **Minecraft R3F** (Made by **MUZYKANT TEAM**).

---

## [4.0.0] — Wydanie publiczne

### ✨ Nowe funkcje
- **5 ujednoliconych profili graficznych** (`src/core/graphicsProfiles.ts`): `potato`, `fast`, `fancy`, `fabulous` oraz `extreme`.
- **Adaptacyjny WebGPU Path Tracing** (`src/effects/ExtremePathTracer.tsx`, `three-gpu-pathtracer@0.0.31`) w profilu `extreme` — z aktywacją po bezruchu kamery, ochroną pamięci (`MAX_SAFE_HEAP_MB = 1200`), bezpiecznikiem `0 spp` i ochroną przed wyciekiem przy odmontowaniu.
- **Shadery TSL (WebGPU/WebGL)**:
  - 3-warstwowe chmury wolumetryczne na GPU (`src/environment/Clouds.tsx`, 6 trójkątów łącznie).
  - Niebo z gradientem Rayleigha i addytywnym halo słońca (`src/environment/DayNightCycle.tsx`).
  - Woda i lawa w całości na GPU z dwuoktawową kaustyką i odbiciem Fresnela (`src/environment/WaterSurface.tsx`).
  - Oświetlenie pośrednie terenu inspirowane shaderami BSL, rim-light krawędziowy i perspektywa atmosferyczna (`src/world/terrainMaterial.ts`).
- **Kernel AssemblyScript WASM v5** (`wasm/terrainKernel.ts` → `terrainKernel.wasm`, `5.90 kB`, gzip `2.79 kB`): batchowe wysokości, jaskinie, bedrock, lawa, 9 rodzajów rud, powierzchnia, woda do poziomu morza, skan źródeł światła oraz szum biomów modów (`noiseMode: "wasm-value"`).
- **Nowe struktury świata**: wioski (równiny/pustynie), piramida pustynna, zrujnowany portal Netheru, śnieżne igloo, chatka wiedźmy, świątynia w dżungli, wieża obserwacyjna, studnia pustynna, kapliczka oceaniczna.
- **Nowe moby i AI**: `villager`, `iron_golem`, `witch`, `pillager`, `polar_bear` z własnymi dźwiękami (`villager_hmm`, `witch_laugh`, `golem_hit`, `crossbow`), miękką separacją tłumu i ulepszonym pathfindingiem A\*.
- **System audio + eksperymentalne MP3/WAV/OGG**:
  - 6 utworów muzyki ambientowej w stylu C418 (`sweden`, `subwoofer_lullaby`, `wet_hands`, `mice_on_venus`, `haggstrom`, `clark`) z rotacją oraz `skipAmbientTrack()`.
  - 12 dźwięków materiałowych niszczenia i stawiania bloków (`stone_break`, `wood_break`, `grass_break`, `sand_break`, `glass_break`, `metal_break`, `leaves_break`, `snow_break`, `wool_break`, `netherrack_break`, `obsidian_break`, `amethyst_break`).
  - Wybór własnego pliku muzycznego MP3 w Menu głównym.
  - API programistyczne (`registerCustomAudioOverride`, `loadCustomAudioUrl`, `registerCustomMusicTrack`, `playCustomMusicTrack`, `getCustomAudioOverrides`, `clearCustomAudioOverrides`).
- **Multiplayer Direct P2P (0 sygnalizacji)**:
  - Nowy moduł `src/multiplayer/DirectP2P.ts` — 100% serverless WebRTC (base64 Offer/Answer + automatyczny `BroadcastChannel` dla kart w tej samej przeglądarce).
  - Po połączeniu host automatycznie uruchamia świat, a klient synchronizuje seed, czas dnia i teleportuje się obok hosta.
  - Synchronizacja bloków (z ochroną `fromNetwork = true`), pozycji, wymiarów oraz czatu podpięta w `gameStore.ts` i `ChatBox.tsx`.
  - Panel hostowania/dołączania **w środku gry** (`PauseMenu.tsx`) oraz przyciski kopiowania kodu.
- **Rozbudowany system modów (WASM API v6)**:
  - Do `32` włączonych modów, `16` biomów, `32` bloków (`1000–1127`), `128` dropów, `64` receptur, `64` receptur pieca, `64` tekstur, `32` eksperymentalnych plików `audioOverrides`.
  - Metadane manifestu: `author`, `homepage`, `license`, `tags`.
  - Nowy hook WASM v6: `flora_density_offset(x, z, biome_id)`.
  - Przycisk **„📄 Szablon JSON (API v6)”** i eksport manifestu w `ModsScreen.tsx`.
  - Gotowe przykłady w `docs/examples/`.
- **Nowe komendy czatu**: `/biome`, `/graphics` (`/gfx`), `/rt [on|off]`, `/summon <mob>`, `/day`, `/night`, `/clearmobs` oraz rozszerzony zasięg `/rd <2-64>`.
- **Rozszerzony ekran debugowania F3**: pola `Graphics`, `RT`, `Kernel`, `Shaders`, `Async`.
- **Pełna dokumentacja**: `docs/architecture.md`, `docs/graphics-and-audio.md`, `docs/gameplay-and-commands.md`, `docs/modding.md`, `docs/multiplayer-and-deployment.md`.

### ⚡ Wydajność i silnik
- **Dynamiczny Worker Pool** (`src/core/workerPool.ts`): do `12` wątków, pozytywna priorytetyzacja FOV (`78°`), preferencja meshowania (`MAX_CONSECUTIVE_MESHES = 3`), `cancelStale()` dla `gen` i `mesh`.
- **Asynchroniczny harmonogram** (`src/core/engineScheduler.ts`): kolejki `high`/`normal`/`low`, deduplikacja, `requestIdleCallback`, budżet `4 ms` / `flushEngineTasks(2.0)`.
- **Zero-copy `MeshBuilder`** w `generation.worker.ts` (tablice typowane + transfer `subarray()`).
- **Warstwowe LOD (`lod >= 2`)** i culling głębokich podziemi (`minMeshY = 48` dla `lod === 1`, pomijanie dolnej ściany bedrocka).
- **Współdzielone geometrie/materiały** dla encji (`EndCrystal`, `Throwables`, `TNTPrimed`, `Arrows`, `DroppedItems`, `FallingBlocks`, `AnimatedChest`).
- **Równoległa prekompilacja i warmup** (`src/core/assetPreparation.ts` + `src/GameCanvas.tsx`).
- **Anizotropia `1×–16×`** i `NearestFilter` / `NearestMipmapLinearFilter` dla ostrych pikseli bez migotania.

### 🐛 Poprawki błędów
- Naprawiono **formatowanie ekranu `MultiplayerScreen.tsx`** (usunięto inline `width: '500px'` wypychające panel do lewej krawędzi i wywołujące poziomy scroll).
- Naprawiono **brak forwardingu bloków i czatu** w trybie `DirectP2P` oraz potencjalną pętlę echo przy `block_update`.
- Naprawiono **błąd powtarzającego się świata** przy tworzeniu Nowego Świata (czyszczenie IndexedDB i `localStorage`, reset cache w `World.tsx`, `crypto.getRandomValues` + FNV-1a).
- Naprawiono **spadki do 2 FPS i wyciek RAM** w profilu `extreme` wywoływane ciągłym przebudowywaniem BVH podczas streamowania chunków.
- Naprawiono **wyciek asynchronicznej inicjalizacji** w `ExtremePathTracer.tsx` po odmontowaniu przed zakończeniem dynamicznego importu.
- Naprawiono **błąd walidacji `wasmApiVersion: 5`** w `src/mods/registry.ts` (wcześniej odrzucana wersja 5).
- Naprawiono **złe numeryczne ID bloków** w `wasm/terrainKernel.ts` (wszystkie 24 stałe zsynchronizowane z `src/core/blockTypes.ts`).
- Naprawiono **pomijanie `environmentalFilter`** przez `playSound` i pomijanie 3D pannera przez `piston_in` w `src/audio/sounds.ts`.
- Naprawiono **odwrócony wektor priorytetu FOV** oraz wyścig przy zwalnianiu chunków poza zasięgiem.
- Naprawiono **zachowanie Eye of Ender** (80% drop / 20% rozpad) oraz nawadnianie ziemi uprawnej (`updateFarmland()`).
- Dodano metadane Open Graph/SEO i `aria-live` do `index.html` oraz przycisk kopiowania błędu w `ErrorBoundary.tsx`.
