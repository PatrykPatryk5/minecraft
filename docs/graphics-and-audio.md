# Grafika, shadery i system audio — Minecraft R3F v4.0.0

---

## Profile graficzne (`src/core/graphicsProfiles.ts`)

Wszystkie ustawienia renderera, cieni, tekstur, chmur, cząsteczek i ray tracingu są sterowane z jednego miejsca w [`src/core/graphicsProfiles.ts`](../src/core/graphicsProfiles.ts). Profil można przełączyć w Menu głównym, Menu pauzy lub komendą `/graphics <profil>` (`/gfx`).

| Profil | Charakterystyka | Cienie | Chmury TSL | Anizotropia | Cząsteczki pogody | Path Tracing (WebGPU RT) |
|---|---|---|---|---|---|---|
| **`potato`** | Maksymalna płynność na słabym sprzęcie | Wyłączone | Wyłączone | `1×` | `900` | Wyłączony |
| **`fast`** | Zbalansowana wydajność | Podstawowe | Włączone | `2×` | Szybkie | Wyłączony |
| **`fancy`** | Domyślna wysoka jakość | Dynamiczne (`2048²`) | Włączone | `4×` | `3800` | `ACES` + `Bloom` |
| **`fabulous`** | Ulepszone oświetlenie i detale | Wysoka rozdzielczość (`2048²`) | Włączone (3 warstwy) | `8×` | `6500` | `AgX` + `Bloom` + `GTAO (0.5×)` |
| **`extreme`** | Najwyższa jakość + High-Res GTAO | Ultra (`4096²`) | Włączone (3 warstwy) | `16×` | `9000` | **`AgX` + `Bloom` + `GTAO (0.75×)` / `N8AO`** |

---

## Dualny backend renderowania (`auto` / `webgpu` / `webgl2`)

Pliki: [`src/core/rendererMode.ts`](../src/core/rendererMode.ts), [`src/GameCanvas.tsx`](../src/GameCanvas.tsx), [`src/effects/WebGL2PostProcessing.tsx`](../src/effects/WebGL2PostProcessing.tsx), [`src/effects/StatsGlMonitor.tsx`](../src/effects/StatsGlMonitor.tsx)

- **`auto` (domyślny)**: używa `WebGPURenderer` (TSL + `RenderPipeline`) tylko wtedy, gdy przeglądarka udostępnia `navigator.gpu`; w przeciwnym razie automatycznie uruchamia **natywny `THREE.WebGLRenderer`** (zero błędów `getProgramParameter: attempt to use a deleted object`).
- **`webgpu`**: natywne `MeshStandardNodeMaterial`/`MeshBasicNodeMaterial`, `RenderPipeline` z `AgX`/`ACES`, `BloomNode` oraz `GTAONode` (`0.5×` w `fabulous`, `0.75×` w `extreme`).
- **`webgl2`**: natywny `THREE.WebGLRenderer` + `@react-three/postprocessing` (`EffectComposer`, `N8AO`, `Bloom`, `ToneMappingMode.AGX`/`ACES_FILMIC`).
- **Opcje w Menu pauzy**: przełącznik `Renderer: Auto / GPU / GL2`, checkbox `Stats-GL` (panel GPU/CPU/FPS/draw-call) oraz `Wymuś RT` (eksperymentalne wymuszenie `ExtremePathTracer.tsx`).

---

## TSL Post-Processing (`TSLPostProcessing.tsx`) i Path Tracing (`ExtremePathTracer.tsx`)

Pliki: [`src/effects/TSLPostProcessing.tsx`](../src/effects/TSLPostProcessing.tsx), [`src/effects/ExtremePathTracer.tsx`](../src/effects/ExtremePathTracer.tsx)

- Wykorzystuje natywne **`RenderPipeline`** z `three/webgpu` (Three.js `0.188.0`) zamiast przestarzałego `PostProcessing`.
- **`fancy`**: `ACESFilmicToneMapping` + subtelny `BloomNode` (`strength = 0.14`, `threshold = 0.92`).
- **`fabulous`**: `AgXToneMapping` (`exposure = 1.20`) + `BloomNode` (`0.18`) + półrozdzielczościowy `GTAONode` (`0.5×`, `samples = 6`).
- **`extreme`**: `AgXToneMapping` (`exposure = 1.26`) + `BloomNode` (`0.22`) + natywny **`SSGINode`** (Screen-Space Global Illumination — wielokrotne odbicie kolorów i cienie kontaktowe w czasie rzeczywistym).
- `ExtremePathTracer.tsx` wykrywa znaną niezgodność `three-gpu-pathtracer@0.0.31/webgpu` z Three.js `0.188.0` (`getGraphPosition` WGSL error) i bezbłędnie przełącza profil `extreme` na natywny **WebGPU SSGI** (zero `GPUValidationError` i pełna płynność).
- `potato` i `fast` całkowicie pomijają post-processing (`0` narzutu).

---

## Shadery TSL i środowisko

Wszystkie główne efekty nieba, chmur, wody i terenu są wykonywane na GPU przez **Three.js Shading Language (TSL)** dla WebGPU/WebGL:

- **Teren ([`src/world/terrainMaterial.ts`](../src/world/terrainMaterial.ts))**:
  - Inspirowane shaderami BSL odbicie światła pośredniego zgodne z albedo (`warmKey` + `coolFill`) i zintegrowanym **Vertex AO** (`attribute('color', 'vec3')`).
  - Proceduralne **`normalMap`** (`normalScale = 0.55`) i **`roughnessMap`** generowane z luminancji atlasu.
  - Subtelny **rim-light krawędziowy** zależny od kąta widzenia.
  - Perspektywa atmosferyczna dopiero od `160` bloków (`aerialFactor` max `0.22`) — czyste, kontrastowe góry w tle.
  - Półprzezroczysta woda (`opacityNode = mix(0.46, 0.90, fresnelSq)`) z dwuoktawową kaustyką i mocnym odbiciem nieba Fresnela.
- **Chmury wolumetryczne ([`src/environment/Clouds.tsx`](../src/environment/Clouds.tsx))**:
  - 3 warstwy shaderowe (`Y = 148, 172, 206`), 4-oktawowe fBM, ostre sylwetki (`smoothstep(density, density + 0.08)`), **Fake Sun Scattering** (`sunSlope`) i ciepłe krawędzie — tylko **6 trójkątów łącznie**.
- **Niebo i cykl dnia/nocy ([`src/environment/DayNightCycle.tsx`](../src/environment/DayNightCycle.tsx))**:
  - Ciepłe światło kluczowe słońca (`#ffe5b8`, intensywność do `2.95`), chłodne cienie (`#8db8ff`, `0.14–0.16`), `HemisphereLight` (`#8db8ff` / `#3c4a38`).
  - Mgła zrównana dokładnie z kolorem horyzontu nieba (`68%` → `105%` zasięgu).
  - Gradient Rayleigha liczony na GPU (`skyUniforms.zenith` / `skyUniforms.horizon`), addytywne halo słońca, cienie `2048`/`4096`.
- **Powierzchnia wody i lawy ([`src/environment/WaterSurface.tsx`](../src/environment/WaterSurface.tsx))**:
  - Przeniesiona w całości na GPU TSL (brak pętli po wierzchołkach na CPU), ograniczony promień skanowania (`MAX_SURFACE_SCAN_RADIUS = 12`).
- **Oświetlenie lokalne**:
  - [`TorchLights.tsx`](../src/environment/TorchLights.tsx): liczba aktywnych źródeł skalowana profilem (`0 / 2 / 4 / 8 / 12`), stabilne klucze slotów.
  - [`HandheldLight.tsx`](../src/environment/HandheldLight.tsx): obsługa pochodni, latarni i `SEA_LANTERN`, aktualizacja tylko przy zmianie stanu.

---

## Atlas tekstur (`src/core/textures.ts`)

- Proceduralny atlas generowany kodem z nakładaniem tekstur z aktywnych modów.
- **Proceduralne mapy PBR**: `getAtlasNormalTexture()` (gradient luminancji Sobela, `normalStrength = 2.2`) oraz `getAtlasRoughnessTexture()` (`0.42–0.98`) w `THREE.NoColorSpace`, automatycznie odświeżane po nałożeniu tekstur modów.
- `magFilter = THREE.NearestFilter`, `minFilter = THREE.NearestMipmapLinearFilter` — ostre piksele przy zachowaniu płynnego mipmappingu w oddali.
- Anizotropia skalowana dynamicznie od `1×` (`potato`) do `16×` (`extreme`).
- `THREE.Cache.enabled = true` w [`src/main.tsx`](../src/main.tsx).

---

## System audio (`src/audio/sounds.ts`)

### Syntetyczny silnik Web Audio API
- Wspólny bufor szumu (`ensureNoiseBuffer`) bez powtarzających się alokacji pamięci.
- Limit polifonii (`MAX_CONCURRENT_PER_TYPE = 6`) i throttling (`MIN_SOUND_INTERVAL_MS = 28 ms`).
- **Filtr środowiskowy**: dźwięki przechodzą przez `environmentalFilter` (stłumienie pod wodą) oraz pogłos jaskiniowy (`reverbNode`).
- **Dźwięk 3D (HRTF)** z automatycznym zwalnianiem `PannerNode.disconnect()`.
- **Efekty mobów**: m.in. `villager_hmm`, `witch_laugh`, `golem_hit`, `crossbow`.
- **12 dźwięków niszczenia i stawiania bloków** (z doborem przez `getBlockSoundType()` na bazie `BLOCK_DATA`):
  `stone_break`, `wood_break`, `grass_break`, `sand_break`, `glass_break`, `metal_break`, `leaves_break`, `snow_break`, `wool_break`, `netherrack_break`, `obsidian_break`, `amethyst_break`.
- **Muzyka ambientowa (6 utworów w stylu C418)** z płynną rotacją (`getCurrentAmbientTrack()`, `skipAmbientTrack()`):
  `sweden`, `subwoofer_lullaby`, `wet_hands`, `mice_on_venus`, `haggstrom`, `clark`.
- **12 płyt muzycznych** do szafki grającej (Jukebox): `muzo`, `retro`, `creepy`, `chill`, `disco`, `ambient`, `techno`, `synth`, `orbit`, `ember`, `rainroom`, `glitch`.

### Eksperymentalne wsparcie plików MP3 / WAV / OGG
Podobnie jak eksperymentalne tekstury PNG, system audio wspiera podmienianie efektów i muzyki na prawdziwe pliki audio:
- **Z poziomu UI**: w Menu głównym dostępny jest wybór własnego pliku muzycznego MP3.
- **Z poziomu modów**: sekcja `audioOverrides` w manifeście (szczegóły w [`docs/modding.md`](./modding.md)).
- **API programistyczne (`src/audio/sounds.ts`)**:
  - `registerCustomAudioOverride(type: SoundType, bytes: Uint8Array)`
  - `loadCustomAudioUrl(type: SoundType, url: string)`
  - `registerCustomMusicTrack(id: string, bytes: Uint8Array)`
  - `playCustomMusicTrack(id: string, loop = true)`
  - `getCustomAudioOverrides()`
  - `clearCustomAudioOverrides()`
