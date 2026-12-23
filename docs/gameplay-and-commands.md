# Rozgrywka, struktury, moby i komendy — Minecraft R3F v4.0.0

---

## Struktury świata (`src/core/terrainGen.ts`)

Generator proceduralny tworzy następujące struktury na powierzchni i w biomach:

| Struktura | Biom / lokalizacja |
|---|---|
| **Wioski (Villages)** | Równiny i pustynie (chatki wieśniaków) |
| **Piramida pustynna (Desert Pyramid)** | Pustynia |
| **Zrujnowany portal Netheru (Ruined Nether Portal)** | Overworld |
| **Śnieżne igloo (Snow Igloo)** | Biomy śnieżne |
| **Chatka wiedźmy (Swamp Witch Hut)** | Bagna |
| **Świątynia w dżungli (Jungle Temple)** | Dżungla |
| **Wieża obserwacyjna (Lookout Watchtower)** | Różne biomy lądowe |
| **Studnia pustynna (Desert Well)** | Pustynia |
| **Kapliczka oceaniczna (Ocean Monument Shrine)** | Oceany |

---

## Moby i AI (`src/mobs/MobSystem.ts`, `MobRenderer.tsx`, `pathfinding.ts`)

Poza klasycznymi mobami pasywnymi i wrogimi oraz bossem **Ender Dragon** dodano m.in.:

| Mob | Zachowanie i cechy |
|---|---|
| **`villager`** | Ucieka przed zagrożeniami, wydaje dźwięk `villager_hmm`, własna tekstura twarzy |
| **`iron_golem`** | Automatycznie poluje na wrogie moby i odrzuca je (`golem_hit`) |
| **`witch`** | Samoleczenie miksturą, atak dystansowy, śmiech `witch_laugh` |
| **`pillager`** | Walka dystansowa z kuszą (`crossbow`) |
| **`polar_bear`** | Spawn w biomach śnieżnych, neutralna obrona przy ataku |

System AI korzysta z:
- Pathfindingu **A\*** (`src/mobs/pathfinding.ts`) z unikaniem niebezpieczeństw (w tym `CACTUS`).
- Miękkiej separacji tłumu (mobki nie zlewają się w jeden punkt).
- Przestrzennych dźwięków obrażeń 3D.

---

## Komendy czatu (`src/ui/ChatBox.tsx`)

Otwórz czat klawiszem `T` (lub `/`):

| Komenda | Działanie |
|---|---|
| `/help` | Wyświetla listę dostępnych komend |
| `/biome` | Pokazuje nazwę aktualnego biomu w pozycji gracza |
| `/graphics <profil>` (`/gfx`) | Przełącza profil grafiki: `potato`, `fast`, `fancy`, `fabulous`, `extreme` |
| `/rt [on\|off]` | Włącza lub wyłącza WebGPU Path Tracing (w profilu `extreme`) |
| `/rd <2-64>` | Zmienia zasięg renderowania chunków (do `64`) |
| `/summon <mob>` | Przywołuje moba (np. `villager`, `iron_golem`, `witch`, `pillager`, `polar_bear`) |
| `/day` | Ustawia porę dnia na dzień |
| `/night` | Ustawia porę dnia na noc |
| `/clearmobs` | Usuwa wszystkie aktywne moby ze świata |

---

## Ekran diagnostyczny F3 (`src/ui/DebugScreen.tsx`)

Poza standardowymi informacjami (XYZ, Chunk, Biom, Kierunek, FPS, Zasięg, Seed, Tryb gry) ekran F3 pokazuje:
- **`Graphics`** — aktywny profil grafiki (`potato` → `extreme`).
- **`RT`** — stan WebGPU Path Tracera (aktywny / wstrzymany w ruchu / wyłączony + `spp`).
- **`Kernel`** — wersja natywnego kernela WASM (`WASM v5 active`).
- **`Shaders`** — status prekompilacji wariantów shaderów TSL.
- **`Async`** — stan harmonogramu asynchronicznego (`engineScheduler`).

---

## Encje i fizyka

- **End Crystal** (`src/entities/EndCrystal.tsx`) — współdzielone geometrie/materiały.
- **Ender Dragon** (`src/entities/EnderDragon.tsx`) — walka w Endzie, zapis `dragonDefeated`, nagroda XP i SFX.
- **Throwables** (`src/entities/Throwables.tsx`) — autentyczne zachowanie **Eye of Ender** (80% drop / 20% rozpad) oraz dźwięk `portal` dla Ender Pearl.
- **Arrows, TNTPrimed, DroppedItems, FallingBlocks** — współdzielone geometrie i ograniczenie alokacji w pętli klatki.
- **Farming** (`src/core/farmingSystem.ts`) — nawadnianie ziemi uprawnej (`updateFarmland()`), 8 etapów wzrostu pszenicy, mączka kostna.
