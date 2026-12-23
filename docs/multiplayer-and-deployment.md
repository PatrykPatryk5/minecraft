# Multiplayer, hosting i wydanie produkcyjne — Minecraft R3F v4.0.0

---

## Tryby multiplayer

Projekt wspiera trzy tryby sieciowe (kod: [`src/multiplayer/DirectP2P.ts`](../src/multiplayer/DirectP2P.ts), [`src/multiplayer/ConnectionManager.ts`](../src/multiplayer/ConnectionManager.ts), [`src/multiplayer/protocol.ts`](../src/multiplayer/protocol.ts), [`src/multiplayer/MultiplayerRenderer.tsx`](../src/multiplayer/MultiplayerRenderer.tsx)):

### 1. Direct P2P — WebRTC bez serwera sygnalizacji (`DirectP2P.ts`)
- **0 serwerów sygnalizacji** i **brak zależności od PeerJS** — wymiana SDP (base64 Offer/Answer) z kandydatami ICE spakowanymi wewnątrz kodu.
- **Automatyczny `BroadcastChannel`**: łączy 2 karty/okna na tym samym urządzeniu bez kopiowania kodów.
- **Automatyczne dołączanie do świata hosta**: po otwarciu tunelu host wchodzi do świata (jeśli jeszcze nie gra) i wysyła `worldSeed`, `dimension`, `dayTime` i `hostPos`; klient automatycznie synchronizuje seed, teleportuje się obok hosta (`hostPos + [2, 0, 2]`) i przechodzi do gry.
- **Dostępne także w środku gry** (`PauseMenu.tsx` → `⚡ Direct P2P`).
- Synchronizuje bloki (z ochroną `fromNetwork = true` przed pętlą echo), pozycje, wymiary oraz czat i weryfikuje zgodność modów (`hasCompatibleModSet`).

### 2. PeerJS (WebRTC P2P — domyślne lobby)
- Bezpośrednie połączenie między hostem a graczami po kodzie pokoju.
- Niski ping, brak konieczności uruchamiania własnego serwera relay do podstawowej gry.
- Obsługuje **weryfikację modów**: wszyscy gracze muszą mieć identyczny zestaw aktywnych modów (`id`, `version`, `SHA-256` manifestu, WASM, tekstur i plików audio), a każdy mod musi mieć `multiplayerCompatible: true`.
- Host musi jawnie włączyć zgodę na mody multiplayer.

### 3. Serwer dedykowany / Relay (Fastify + WebSocket)
- Kod serwera: [`server/server.js`](../server/server.js), protokół binarny: [`server/protocol.js`](../server/protocol.js).
- Uruchomienie:
  ```bash
  cd server
  npm install
  npm start
  ```
- Obecnie serwer dedykowany/WebSocket obsługuje wyłącznie tryb **vanilla** i odrzuca klientów zgłaszających aktywne mody.

---

## Wymagania przeglądarkowe i produkcyjne

- **HTTPS lub `localhost`** — wymagane dla:
  - `crypto.subtle.digest('SHA-256', ...)` (hashowanie modów i weryfikacja multiplayer),
  - `WebGPU` (wyższa wydajność i adaptacyjny path tracing w profilu `extreme`),
  - `Pointer Lock API` (kamera FPS) oraz `Web Audio API`.
- **Fallback bez WebGPU**: jeśli przeglądarka nie udostępnia backendu WebGPU, silnik automatycznie korzysta z renderera zgodnościowego i trybu `Enhanced PBR`.
- **Przeglądarki rekomendowane**: aktualne Chromium (Chrome, Edge, Brave) dla pełnego WebGPU i najlepszej wydajności WASM.

---

## Budowanie i wdrożenie (Deployment)

```bash
# 1. Instalacja zależności
npm install --legacy-peer-deps

# 2. Pełny build produkcyjny (kompiluje WASM + sprawdza TypeScript + Vite)
npm run build

# 3. Lokalny podgląd paczki produkcyjnej
npm run preview
```

Wynik buildu trafia do katalogu `dist/`, który można wdrożyć na dowolnym hostingu statycznym HTTPS (Cloudflare Pages, Vercel, Netlify, GitHub Pages, Nginx, Caddy).

### Ważne uwagi przed publikacją
- Upewnij się, że serwer HTTP serwuje pliki `.wasm` z nagłówkiem `Content-Type: application/wasm`.
- Nie usuwaj `terrainKernel.wasm` generowanego w kroku `prebuild` (`npm run build:wasm`).
- Przy zależnościach React 19 + `three-gpu-pathtracer` instalację wykonuj z flagą `--legacy-peer-deps` (patrz `README.md`).
- Sprawdź poprawność działania w obu trybach: **Survival** i **Creative**, na profilu `fancy` oraz `extreme`.

---

## Checklist wydania publicznego (v4.0.0)

- [x] `npm run build` (`build:wasm` + `tsc -b` + `vite build`) kończy się kodem `0`
- [x] `terrainKernel.wasm` v5 zsynchronizowany z `src/core/blockTypes.ts`
- [x] Direct P2P (0 sygnalizacji) podpięty do bloków, czatu, wymiarów i automatycznego dołączania do świata hosta
- [x] Wyśrodkowane, responsywne UI `MultiplayerScreen.tsx` + panel in-game w `PauseMenu.tsx`
- [x] Walidacja modów WASM API v1–v6 (włącznie z naprawionym `v5`)
- [x] Ochrona pamięci i bezpiecznik `0 spp` w `ExtremePathTracer.tsx`
- [x] Czyszczenie poprzedniego świata przy tworzeniu Nowego Świata + losowanie seeda (`crypto.getRandomValues`)
- [x] Metadane SEO / Open Graph i `aria-live` w `index.html`
- [x] 6 utworów ambientowych C418 + 12 dźwięków niszczenia/stawiania bloków
- [x] Pełna dokumentacja w `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md` oraz `docs/*.md`
