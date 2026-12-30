# Rozgrywka, struktury, moby i komendy — Minecraft R3F v4.0.0

---

## Struktury świata (`src/core/terrainGen.ts`)

Generator proceduralny tworzy struktury w **deterministycznej siatce regionów** (`isStructureRegionChunk`), dzięki czemu budowle są równomiernie rozłożone i nie tworzą klastrów:

| Struktura | Biom / region |
|---|---|
| **Wioski (Villages)** | Równiny i pustynie (`11×11`, `78%`) — dom `7×7`, skrzyżowanie dróg, latarnia uliczna, studnia wiejska + wariant farmerski z nawadnianym polem pszenicy i snopkiem siana |
| **Piramida pustynna (Desert Pyramid)** | Pustynia (`14×14`, `65%`) |
| **Zrujnowany portal Netheru (Ruined Nether Portal)** | Overworld (`14×14`, `45%`) |
| **Śnieżne igloo (Snow Igloo)** | Biomy śnieżne (`13×13`, `60%`) |
| **Chatka wiedźmy (Swamp Witch Hut)** | Bagna (`18×18`, `55%` — rzadka, nigdy nie tworzy klastrów) |
| **Świątynia w dżungli (Jungle Temple)** | Dżungla (`15×15`, `60%`) |
| **Wieża obserwacyjna (Lookout Watchtower)** | Różne biomy lądowe (`16×16`, `40%`) |
| **Studnia pustynna (Desert Well)** | Pustynia (`10×10`, `50%`) |
| **Kapliczka oceaniczna (Ocean Monument Shrine)** | Oceany (`18×18`, `55%`) |
| **Opuszczone obozowisko (Abandoned Campsite)** | Równiny / las / tajga (`15×15`, `45%`) — ognisko, ławki z pni, skrzynia, latarnia |
| **Kapliczka kryształowa (Crystal Shrine)** | Overworld (`19×19`, `40%`) — krąg z obsydianu, rdzeń z lazurytu i glowstone |
| **Oaza pustynna (Desert Oasis)** | Pustynia (`12×12`, `50%`) — źródło wody, pas trawy i palma |
| **Starożytne ruiny (Ancient Ruins)** | Overworld (`17×17`, `42%`) — kamienne łuki, skrzynia i latarnia |
| **Chata myśliwego (Taiga Hunter Cabin)** | Tajga / śnieżny (`16×16`, `48%`) — świerkowa chata z oknami, skrzynią, stołem rzemieślniczym i latarnią |
| **Latająca wyspa (Floating Sky Island)** | Overworld (`22×22`, `30%`) — wyspa na wysokości `108–180` z drzewem, latarnią i skrzynią |
| **Zrujnowany portal Netheru (Ruined Nether Portal)** | Overworld (`18×18`, `36%`) — obsydianowa rama bez jednego rogu, podłoga z netherracku i magmy, blok złota, skrzynia i latarnia |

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
| **`fox`** | Szybki lis (`speed = 2.6`), pomarańczowo-białe futro |
| **`bee`** | Pszczoła w żółto-czarne pasy z jasnoniebieskimi oczami |
| **`slime`** | Zielony, skaczący slime pojawiający się w nocy |
| **`rabbit`** | Szybki królik z miękką teksturą futra |
| **`axolotl`** | Różowy aksolotl z charakterystycznymi skrzelami |
| **`panda`** | Czarno-biała panda z teksturą pasa na grzbiecie |
| **`llama`** | Pustynno-górska lama z wełnianą fakturą |
| **`turtle`** | Zielony żółw plażowy (`sand` spawn) z teksturą skorupy |
| **`goat`** | Jasna koza górska |
| **`horse`** | Szybki koń (`speed = 3.1`) z jasną strzałką na pysku |
| **`camel`** | Wysoki wielbłąd pustynny (`sand` spawn) |
| **`frog`** | Żaba z wyłupiastymi oczami i cętkowaną skórą |
| **`dolphin`** | Srebrnoniebieski delfin |
| **`mooshroom`** | Czerwona grzybowa krowa z jasnymi plamkami |
| **`parrot`** | Tropikalna papuga z niebiesko-czerwonym upierzeniem |
| **`cat`** | Pręgowany kot z zielonymi oczami i wąsami |
| **`squid`** | Głębinowa kałamarnica |
| **`bat`** | Nocny nietoperz z kłami i skrzydłami |
| **`ocelot`** | Złoty cętkowany ocelot |
| **`husk`** | Pustynny zombie (spawn nocny na piasku) |
| **`stray`** | Lodowy szkielet ze świecącymi oczami (spawn nocny na śniegu) |
| **`phantom`** | Wrogi nocny mob latający z zielonymi oczami |
| **`allay`** | Przyjazny lewitujący duch |
| **`warden`** | Boss głębin (`500 HP`, `15 DMG`) z żyłami sculk |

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
| `/telemetry` | Pokazuje statystyki zdarzeń silnika (`blocksPlaced`, `blocksBroken`, `mobsSpawned`, `dimensionSwitches`) |
| `/engine` | Diagnostyka silnika (renderer, kernel WASM, scheduler, batch stats, pluginy) |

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
