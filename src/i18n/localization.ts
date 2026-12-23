import { useCallback, useSyncExternalStore } from 'react';
import useGameStore from '../store/gameStore';

type MessageCatalog = Record<string, string>;
export type ModTranslationCatalog = { id: string; translations: Record<string, MessageCatalog> };

const builtInCatalogs: Record<string, MessageCatalog> = {
    pl: {
        'menu.continue': 'Kontynuuj grę',
        'menu.new_world': 'Nowy świat',
        'menu.network': 'W sieci',
        'menu.load': 'Wczytaj',
        'menu.mods': 'Mody i dodatki',
        'menu.options': 'Opcje',
        'menu.languages': 'Języki',
        'menu.back': 'Wstecz',
        'settings.title': 'Ustawienia',
        'settings.language': 'Język',
        'settings.render_distance': 'Zasięg renderowania',
        'settings.fov': 'Pole widzenia (FOV)',
        'settings.mouse_sensitivity': 'Czułość myszy',
        'settings.sound_volume': 'Głośność dźwięków',
        'settings.music_volume': 'Głośność muzyki',
        'settings.brightness': 'Jasność',
        'settings.graphics': 'Grafika',
        'settings.quality.potato': 'Ziemniak',
        'settings.quality.fast': 'Szybka',
        'settings.quality.fancy': 'Ładna',
        'settings.quality.fabulous': 'Bajna',
        'settings.quality.extreme': 'Ekstremalna (RT)',
        'settings.gui_scale': 'Skala GUI',
        'settings.particles': 'Cząsteczki',
        'settings.particles.all': 'Wszystkie',
        'settings.particles.decreased': 'Mniej',
        'settings.particles.minimal': 'Minimalne',
        'settings.smooth_lighting': 'Gładkie oświetlenie (AO)',
        'settings.view_bobbing': 'Kołysanie widoku',
        'settings.show_fps': 'Pokaż FPS',
        'settings.touch_controls_desktop': 'Pokaż sterowanie dotykowe na komputerze',
        'settings.modded_multiplayer': 'Zezwalaj na mody w multiplayerze (host)',
        'settings.controls': 'Sterowanie',
        'settings.recommended': 'Zalecane do 12',
        'world.title': 'Utwórz nowy świat',
        'world.name': 'Nazwa świata',
        'world.seed': 'Ziarno świata (opcjonalne)',
        'world.random_seed': 'Losowe…',
        'world.mode': 'Tryb gry',
        'world.difficulty': 'Trudność',
        'world.create': 'Utwórz świat',
        'world.mode.survival': 'Survival',
        'world.mode.creative': 'Creative',
        'world.mode.spectator': 'Spectator',
        'world.mode.survival.description': 'Zbieraj zasoby, twórz narzędzia i przetrwaj.',
        'world.mode.creative.description': 'Nieskończone bloki, latanie i swobodne budowanie.',
        'world.mode.spectator.description': 'Lataj przez bloki i obserwuj świat.',
        'world.difficulty.peaceful': 'Brak wrogich mobów, regeneracja zdrowia',
        'world.difficulty.easy': 'Mniej obrażeń, łatwiejsze przetrwanie',
        'world.difficulty.normal': 'Standardowe obrażenia i moby',
        'world.difficulty.hard': 'Więcej obrażeń, trudniejsze moby',
        'controls.title': 'Sterowanie',
        'controls.forward': 'Do przodu',
        'controls.backward': 'Do tyłu',
        'controls.left': 'W lewo',
        'controls.right': 'W prawo',
        'controls.jump': 'Skok',
        'controls.sprint': 'Sprint',
        'controls.sneak': 'Kucanie',
        'controls.inventory': 'Ekwipunek',
        'controls.drop': 'Wyrzuć',
        'controls.chat': 'Czat',
        'controls.command': 'Polecenie',
        'controls.reset': 'Przywróć domyślne',
        'controls.listen': 'Naciśnij klawisz…',
        'mobile.jump': 'Skok',
        'mobile.sneak': 'Kucaj',
        'mobile.sprint': 'Sprint',
        'mobile.break': 'Kop',
        'mobile.place': 'Postaw',
        'mobile.look': 'Rozglądaj się',
        'mobile.move': 'Joystick ruchu',
        'mobile.previous': 'Poprzedni slot paska',
        'mobile.next': 'Następny slot paska',
        'mobile.pause': 'Wstrzymaj grę',
        'pause.title': 'Gra wstrzymana',
        'pause.resume': 'Wznów grę',
        'mods.title': 'Mody i dodatki',
        'mods.help': 'Mody mogą dodawać biomy, tekstury, tłumaczenia i hooki generowania świata. Kod WASM działa w ograniczonym workerze. Instaluj tylko zaufane pliki.',
        'mods.install': 'Zainstaluj mod (.json + opcjonalne .wasm)',
        'mods.processing': 'Przetwarzanie…',
        'mods.empty': 'Brak zainstalowanych modów.',
        'mods.enable': 'Włącz',
        'mods.disable': 'Wyłącz',
        'mods.remove': 'Usuń',
        'mods.multiplayer': 'Singleplayer + multiplayer (wymaga zgodnych hashy)',
        'mods.singleplayer': 'Tylko singleplayer',
        'mods.biomes': 'biomów',
        'mods.blocks': 'bloków',
        'loading.prepare.world': 'Wczytywanie zapisanego świata…',
        'loading.prepare.mods': 'Kompilowanie i sprawdzanie modów WASM…',
        'loading.prepare.textures': 'Generowanie tekstur bloków…',
        'loading.prepare.mod_textures': 'Wczytywanie tekstur modów…',
        'loading.prepare.block_icons': 'Przygotowywanie ikon bloków i przedmiotów…',
        'loading.prepare.shaders': 'Kompilowanie shaderów i przygotowywanie sceny…',
        'loading.prepare.terrain': 'Przygotowywanie chunków wokół gracza…',
        'loading.prepare.ready': 'Gotowe — uruchamianie świata…',
        'loading.prepare.fallback': 'Nie udało się przygotować części tekstur; uruchamiam z dostępnymi zasobami',
        'mods.textures': 'tekstur',
        'mods.languages': 'języków',
        'mods.back': 'Wstecz',
    },
    en: {
        'menu.continue': 'Continue game',
        'menu.new_world': 'New world',
        'menu.network': 'Multiplayer',
        'menu.load': 'Load',
        'menu.mods': 'Mods and add-ons',
        'menu.options': 'Options',
        'menu.languages': 'Languages',
        'menu.back': 'Back',
        'settings.title': 'Settings',
        'settings.language': 'Language',
        'settings.render_distance': 'Render distance',
        'settings.mouse_sensitivity': 'Mouse sensitivity',
        'settings.sound_volume': 'Sound volume',
        'settings.music_volume': 'Music volume',
        'settings.brightness': 'Brightness',
        'settings.graphics': 'Graphics',
        'settings.quality.potato': 'Potato',
        'settings.quality.fast': 'Fast',
        'settings.quality.fancy': 'Fancy',
        'settings.quality.fabulous': 'Fabulous',
        'settings.quality.extreme': 'Extreme (RT)',
        'settings.gui_scale': 'GUI scale',
        'settings.particles': 'Particles',
        'settings.particles.all': 'All',
        'settings.particles.decreased': 'Decreased',
        'settings.particles.minimal': 'Minimal',
        'settings.smooth_lighting': 'Smooth lighting (AO)',
        'settings.view_bobbing': 'View bobbing',
        'settings.show_fps': 'Show FPS',
        'settings.touch_controls_desktop': 'Show touch controls on desktop',
        'settings.modded_multiplayer': 'Allow mods in multiplayer (host)',
        'settings.controls': 'Controls',
        'settings.recommended': 'Recommended: 12 or less',
        'world.title': 'Create new world',
        'world.name': 'World name',
        'world.seed': 'World seed (optional)',
        'world.random_seed': 'Random…',
        'world.mode': 'Game mode',
        'world.difficulty': 'Difficulty',
        'world.create': 'Create world',
        'world.mode.survival': 'Survival',
        'world.mode.creative': 'Creative',
        'world.mode.spectator': 'Spectator',
        'world.mode.survival.description': 'Gather resources, craft tools, and survive.',
        'world.mode.creative.description': 'Unlimited blocks, flight, and free building.',
        'world.mode.spectator.description': 'Fly through blocks and explore the world.',
        'world.difficulty.peaceful': 'No hostile mobs; health regenerates',
        'world.difficulty.easy': 'Less damage; easier survival',
        'world.difficulty.normal': 'Standard damage and mobs',
        'world.difficulty.hard': 'More damage; tougher mobs',
        'controls.title': 'Controls',
        'controls.forward': 'Forward',
        'controls.backward': 'Backward',
        'controls.left': 'Left',
        'controls.right': 'Right',
        'controls.jump': 'Jump',
        'controls.sprint': 'Sprint',
        'controls.sneak': 'Sneak',
        'controls.inventory': 'Inventory',
        'controls.drop': 'Drop item',
        'controls.chat': 'Chat',
        'controls.command': 'Command',
        'controls.reset': 'Restore defaults',
        'controls.listen': 'Press a key…',
        'mobile.jump': 'Jump',
        'mobile.sneak': 'Sneak',
        'mobile.sprint': 'Sprint',
        'mobile.break': 'Break',
        'mobile.place': 'Place',
        'mobile.look': 'Look around',
        'mobile.move': 'Movement joystick',
        'mobile.previous': 'Previous hotbar slot',
        'mobile.next': 'Next hotbar slot',
        'mobile.pause': 'Pause game',
        'pause.title': 'Game paused',
        'pause.resume': 'Resume game',
        'mods.title': 'Mods and add-ons',
        'mods.help': 'Mods can add biomes, textures, translations, and world-generation hooks. WASM runs in a restricted worker. Only install trusted files.',
        'mods.install': 'Install mod (.json + optional .wasm)',
        'mods.processing': 'Processing…',
        'mods.empty': 'No mods installed.',
        'mods.enable': 'Enable',
        'mods.disable': 'Disable',
        'mods.remove': 'Remove',
        'mods.multiplayer': 'Singleplayer + multiplayer (matching hashes required)',
        'mods.singleplayer': 'Singleplayer only',
        'mods.biomes': 'biomes',
        'mods.blocks': 'blocks',
        'loading.prepare.world': 'Loading saved world…',
        'loading.prepare.mods': 'Compiling and checking WASM mods…',
        'loading.prepare.textures': 'Generating block textures…',
        'loading.prepare.mod_textures': 'Loading mod textures…',
        'loading.prepare.block_icons': 'Preparing block and item icons…',
        'loading.prepare.shaders': 'Compiling shaders and preparing the scene…',
        'loading.prepare.terrain': 'Preparing the chunks around the player…',
        'loading.prepare.ready': 'Ready — entering world…',
        'loading.prepare.fallback': 'Some textures could not be prepared; continuing with available assets',
        'mods.textures': 'textures',
        'mods.languages': 'languages',
        'mods.back': 'Back',
    },
};

let modCatalogs: ModTranslationCatalog[] = [];
let revision = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function getRevision(): number {
    return revision;
}

export function setModTranslations(catalogs: ModTranslationCatalog[]): void {
    modCatalogs = catalogs
        .filter((catalog) => Object.keys(catalog.translations).length > 0)
        .sort((a, b) => a.id.localeCompare(b.id));
    revision++;
    listeners.forEach((listener) => listener());
}

export function getAvailableLanguages(): { code: string; label: string }[] {
    const locales = new Set(Object.keys(builtInCatalogs));
    for (const mod of modCatalogs) {
        for (const locale of Object.keys(mod.translations)) locales.add(locale);
    }
    return [...locales].sort().map((code) => ({
        code,
        label: code === 'pl' ? 'Polski' : code === 'en' ? 'English' : code,
    }));
}

export function translate(key: string, requestedLocale: string): string {
    const locales = [...new Set([requestedLocale, requestedLocale.split('-')[0], 'en', 'pl'])];
    for (const locale of locales) {
        let modValue: string | undefined;
        for (const mod of modCatalogs) {
            const catalog = mod.translations[locale];
            modValue = catalog?.[key] ?? catalog?.[`game.${key}`] ?? modValue;
        }
        if (modValue !== undefined) return modValue;
        const builtInValue = builtInCatalogs[locale]?.[key];
        if (builtInValue !== undefined) return builtInValue;
    }
    return key;
}

export function useTranslation(): (key: string) => string {
    const locale = useGameStore((state) => state.settings.language);
    useSyncExternalStore(subscribe, getRevision, getRevision);
    return useCallback((key: string) => translate(key, locale), [locale]);
}
