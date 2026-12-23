import React, { useEffect, useRef, useState } from 'react';
import useGameStore from '../store/gameStore';
import { useTranslation } from '../i18n/localization';
import { installMod, listInstalledMods, removeMod, setModEnabled } from '../mods/registry';
import {
    MAX_MOD_TEXTURES,
    MAX_MOD_TEXTURE_BYTES,
    MAX_MOD_TEXTURE_TOTAL_BYTES,
    MAX_MOD_WASM_BYTES,
} from '../mods/types';
import type { InstalledMod } from '../mods/types';

const ModsScreen: React.FC = () => {
    const t = useTranslation();
    const setScreen = useGameStore((state) => state.setScreen);
    const fileInput = useRef<HTMLInputElement>(null);
    const [mods, setMods] = useState<InstalledMod[]>([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const refresh = async () => {
        setMods(await listInstalledMods());
    };

    useEffect(() => {
        void refresh().catch((loadError: unknown) => {
            console.error('[Mods] Failed to load installed mods:', loadError);
            setError('Nie można odczytać lokalnego rejestru modów.');
        });
    }, []);

    const importFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = '';
        if (files.length === 0) return;

        const manifests = files.filter((file) => file.name.toLowerCase().endsWith('.json'));
        const wasmFiles = files.filter((file) => file.name.toLowerCase().endsWith('.wasm'));
        const textureFiles = files.filter((file) => /\.(?:png|webp|jpe?g)$/i.test(file.name));
        if (manifests.length !== 1 || wasmFiles.length > 1 || textureFiles.length > MAX_MOD_TEXTURES ||
            files.length !== manifests.length + wasmFiles.length + textureFiles.length) {
            setError(`Wybierz jeden manifest .json, opcjonalny .wasm oraz maksymalnie ${MAX_MOD_TEXTURES} plików PNG/WebP/JPEG.`);
            return;
        }
        if (new Set(textureFiles.map((file) => file.name)).size !== textureFiles.length) {
            setError('Pliki tekstur muszą mieć unikalne nazwy.');
            return;
        }
        if (manifests[0].size > 64 * 1024 || (wasmFiles[0] && wasmFiles[0].size > MAX_MOD_WASM_BYTES) ||
            textureFiles.some((file) => file.size > MAX_MOD_TEXTURE_BYTES)) {
            setError(`Limity rozmiaru: manifest 64 KiB, WASM ${MAX_MOD_WASM_BYTES / 1024} KiB, tekstura ${MAX_MOD_TEXTURE_BYTES / 1024} KiB.`);
            return;
        }
        if (textureFiles.reduce((total, file) => total + file.size, 0) > MAX_MOD_TEXTURE_TOTAL_BYTES) {
            setError(`Łączny rozmiar tekstur nie może przekraczać ${MAX_MOD_TEXTURE_TOTAL_BYTES / 1024 / 1024} MiB.`);
            return;
        }
        if (wasmFiles[0] && wasmFiles[0].name.replace(/\.wasm$/i, '') !== manifests[0].name.replace(/\.json$/i, '')) {
            setError('Manifest i moduł WASM muszą mieć tę samą nazwę pliku.');
            return;
        }

        setBusy(true);
        setError('');
        try {
            const manifestText = await manifests[0].text();
            const wasmBytes = wasmFiles[0] ? new Uint8Array(await wasmFiles[0].arrayBuffer()) : undefined;
            const textureFileMap = Object.fromEntries(await Promise.all(textureFiles.map(async (file) => [
                file.name,
                new Uint8Array(await file.arrayBuffer()),
            ] as const)));
            await installMod(manifestText, wasmBytes, textureFileMap);
            await refresh();
        } catch (importError) {
            console.error('[Mods] Mod import failed:', importError);
            setError(importError instanceof Error ? importError.message : 'Nie udało się zainstalować moda.');
        } finally {
            setBusy(false);
        }
    };

    const toggleMod = async (mod: InstalledMod) => {
        setBusy(true);
        setError('');
        try {
            await setModEnabled(mod.manifest.id, !mod.enabled);
            await refresh();
        } catch (toggleError) {
            console.error('[Mods] Could not update mod:', toggleError);
            setError(toggleError instanceof Error ? toggleError.message : 'Nie udało się zmienić stanu moda.');
        } finally {
            setBusy(false);
        }
    };

    const deleteMod = async (id: string) => {
        setBusy(true);
        setError('');
        try {
            await removeMod(id);
            await refresh();
        } catch (removeError) {
            console.error('[Mods] Could not remove mod:', removeError);
            setError(removeError instanceof Error ? removeError.message : 'Nie udało się usunąć moda.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="menu-content">
            <div className="screen-title">🧩 {t('mods.title')}</div>
            <p style={{ color: '#ccc', marginBottom: 12 }}>
                {t('mods.help')}
            </p>
            <div className="menu-buttons">
                <button className="mc-btn primary" disabled={busy} onClick={() => fileInput.current?.click()}>
                    {busy ? `⏳ ${t('mods.processing')}` : `📦 ${t('mods.install')}`}
                </button>
                <input
                    ref={fileInput}
                    type="file"
                    accept=".json,.wasm,.png,.webp,.jpg,.jpeg"
                    multiple
                    hidden
                    onChange={importFiles}
                />
            </div>

            {error && <div role="alert" style={{ color: '#ff9b9b', margin: '12px 0' }}>{error}</div>}

            <div style={{ maxHeight: '42vh', overflowY: 'auto', margin: '12px 0' }}>
                {mods.length === 0 && <p style={{ color: '#aaa' }}>{t('mods.empty')}</p>}
                {mods.map((mod) => (
                    <section key={mod.manifest.id} style={{ border: '1px solid #666', borderRadius: 6, padding: 12, marginBottom: 8 }}>
                        <strong>{mod.manifest.name}</strong> <span>v{mod.manifest.version}</span>
                        <div style={{ color: '#aaa', fontSize: '0.85em' }}>{mod.manifest.id}</div>
                        {mod.manifest.description && <p>{mod.manifest.description}</p>}
                        <p style={{ color: mod.manifest.multiplayerCompatible ? '#9d9' : '#fc9', fontSize: '0.85em' }}>
                            {mod.manifest.multiplayerCompatible ? t('mods.multiplayer') : t('mods.singleplayer')}
                            {' · '}{mod.manifest.biomes?.length ?? 0} {t('mods.biomes')} · {mod.manifest.textures?.length ?? 0} {t('mods.textures')} · {Object.keys(mod.manifest.translations ?? {}).length} {t('mods.languages')} · {mod.wasmBytes ? `WASM API v${mod.manifest.wasmApiVersion}` : 'JSON'}
                        </p>
                        <div className="menu-row">
                            <button className="mc-btn half" disabled={busy} onClick={() => void toggleMod(mod)}>
                                {mod.enabled ? t('mods.disable') : t('mods.enable')}
                            </button>
                            <button className="mc-btn half" disabled={busy} onClick={() => void deleteMod(mod.manifest.id)}>
                                {t('mods.remove')}
                            </button>
                        </div>
                    </section>
                ))}
            </div>
            <button className="mc-btn" onClick={() => setScreen('mainMenu')}>← {t('mods.back')}</button>
        </div>
    );
};

export default ModsScreen;
