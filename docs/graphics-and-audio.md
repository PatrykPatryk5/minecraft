# Grafika, shadery i system audio — Minecraft R3F v4.0.0

---

## Profile graficzne (`src/core/graphicsProfiles.ts`)

Wszystkie ustawienia renderera, cieni, tekstur, chmur, cząsteczek i ray tracingu są sterowane z jednego miejsca w [`src/core/graphicsProfiles.ts`](../src/core/graphicsProfiles.ts). Profil można przełączyć w Menu głównym, Menu pauzy lub komendą `/graphics <profil>` (`/gfx`).

| Profil | Charakterystyka | Cienie | Chmury TSL | Anizotropia | Cząsteczki pogody | Path Tracing (WebGPU RT) |
|---|---|---|---|---|---|---|
| **`potato`** | Maksymalna płynność na słabym sprzęcie | Wyłączone | Wyłączone | `1×` | `900` | Wyłączony |
| **`fast`** | Zbalansowana wydajność | Podstawowe | Włączone | `2×` | Szybkie | Wyłączony |
| **`fancy`** | Domyślna wysoka jakość | Dynamiczne | Włączone | `4×` | Rozszerzone | Wyłączony |
| **`fabulous`** | Ulepszone oświetlenie i detale | Wysoka rozdzielczość (`2048²`) | Włączone (3 warstwy) | `8×` | Gęste | Wyłączony |
| **`extreme`** | Najwyższa jakość + adaptacyjny WebGPU RT | Ultra (`4096²`) | Włączone (3 warstwy) | `16×` | do `9000` | **Aktywny** (`three-gpu-pathtracer`) |

---

## Adaptacyjny Path Tracing (`ExtremePathTracer.tsx`)

Plik: [`src/effects/ExtremePathTracer.tsx`](../src/effects/ExtremePathTracer.tsx) · Biblioteka: `three-gpu-pathtracer@0.0.31`

Aby uniknąć spadków FPS i przeciążenia pamięci podczas ruchu oraz streamowania chunków (np. przy budowie BVH), path tracer działa adaptacyjnie:
- **Tryb ruchu / ładowania chunków**: szybki rasteryzowany shader Enhanced PBR.
- **Przełączenie na RT**: dopiero po `1200 ms` bezruchu kamery (`IDLE_BEFORE_RT_MS`) i `1500 ms` od ostatniej zmiany chunków (`CHUNK_SETTLE_MS`).
- **Ochrona pamięci**: bezpieczny próg `MAX_SAFE_HEAP_MB = 1200` MB.
- **Bezpiecznik `0 spp`**: jeśli path tracer nie wygeneruje żadnej próbki przez `> 2.5 s`, automatycznie wraca do rasteryzacji.
- `filterGlossyFactor = 0.35`, kontrolowane odbicia (`rtBounces`) i skala rozdzielczości (`rtRenderScale`).
- Szybkie przełączanie w grze: `/rt on` / `/rt off`.

---

## Shadery TSL i środowisko

Wszystkie główne efekty nieba, chmur, wody i terenu są wykonywane na GPU przez **Three.js Shading Language (TSL)** dla WebGPU/WebGL:

- **Teren ([`src/world/terrainMaterial.ts`](../src/world/terrainMaterial.ts))**:
  - Inspirowane shaderami BSL odbicie światła pośredniego zgodne z albedo (`warmKey` + `coolFill`).
  - Subtelny **rim-light krawędziowy** zależny od kąta widzenia.
  - Perspektywa atmosferyczna / mgła horyzontu (`vec3(0.62, 0.81, 1.00)`).
  - Woda z dwuoktawową kaustyką i odbiciem nieba Fresnela.
- **Chmury wolumetryczne ([`src/environment/Clouds.tsx`](../src/environment/Clouds.tsx))**:
  - 3 warstwy shaderowe (`Y = 148, 172, 206`), tylko **6 trójkątów łącznie** (zamiast ~25 tys. instancjonowanych sześcianów), zerowy koszt CPU.
- **Niebo i cykl dnia/nocy ([`src/environment/DayNightCycle.tsx`](../src/environment/DayNightCycle.tsx))**:
  - Gradient Rayleigha liczony na GPU (`skyUniforms.zenith` / `skyUniforms.horizon`), addytywne halo słońca, cienie `2048`/`4096`.
- **Powierzchnia wody i lawy ([`src/environment/WaterSurface.tsx`](../src/environment/WaterSurface.tsx))**:
  - Przeniesiona w całości na GPU TSL (brak pętli po wierzchołkach na CPU), ograniczony promień skanowania (`MAX_SURFACE_SCAN_RADIUS = 12`).
- **Oświetlenie lokalne**:
  - [`TorchLights.tsx`](../src/environment/TorchLights.tsx): liczba aktywnych źródeł skalowana profilem (`0 / 2 / 4 / 8 / 12`), stabilne klucze slotów.
  - [`HandheldLight.tsx`](../src/environment/HandheldLight.tsx): obsługa pochodni, latarni i `SEA_LANTERN`, aktualizacja tylko przy zmianie stanu.

---

## Atlas tekstur (`src/core/textures.ts`)

- Proceduralny atlas generowany kodem z nakładaniem tekstur z aktywnych modów.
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
