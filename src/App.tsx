/**
 * Main App — Full game with main menu, modes, crafting, inventory.
 */

import React, { Suspense, lazy, useCallback, useEffect, useState, useRef } from 'react';
import HUD from './ui/HUD';
import DebugScreen from './ui/DebugScreen';
import PauseMenu from './ui/PauseMenu';
import Inventory from './ui/Inventory';
import CraftingScreen from './ui/CraftingScreen';
import FurnaceScreen from './ui/FurnaceScreen';
import ChestScreen from './ui/ChestScreen';
import ChatBox from './ui/ChatBox';
import DeathScreen from './ui/DeathScreen';
import ErrorBoundary from './ui/ErrorBoundary';
import MainMenu from './ui/MainMenu';
import CreditsScreen from './ui/CreditsScreen';
import KeybindScreen from './ui/KeybindScreen';
import NetworkHUD from './ui/NetworkHUD';
import useGameStore from './store/gameStore';
import { setMusicVolume, setSoundVolume, startAmbience, stopAmbience, startAmbientMusic, stopAmbientMusic } from './audio/sounds';
import { getRendererCaps, type RendererCapabilities } from './core/renderer';
import MobileControls from './ui/MobileControls';
import PreJoinShield from './ui/PreJoinShield';
import TabList from './ui/TabList';
import ModuleCrashOverlay from './ui/ModuleCrashOverlay';
import { refreshModRuntime } from './mods/registry';
import { initializeTerrainKernel } from './core/terrainKernel';
import {
    setModBiomeNoiseKernel, setTerrainHeightKernel, setSelectBiomeKernel, setSelectBiomeBatchKernel,
    setHeightBatchKernel, setSubsurfaceKernel, setFullChunkKernel, setCaveKernel, setBedrockKernel, setOreKernel, setTreePlacementKernel,
} from './core/terrainGen';
import { useTranslation } from './i18n/localization';

const GameCanvas = lazy(() => import('./GameCanvas'));
const MultiplayerScreen = lazy(() => import('./ui/MultiplayerScreen'));

const UnderwaterOverlay = () => {
    const isUnderwater = useGameStore((s) => s.isUnderwater);
    if (!isUnderwater) return null;
    return <div className="water-overlay" />;
};

const App: React.FC = () => {
    const fov = useGameStore((s) => s.fov);
    const screen = useGameStore((s) => s.screen);
    const preparationProgress = useGameStore((s) => s.preparationProgress);
    const preparationStatus = useGameStore((s) => s.preparationStatus);
    const setPreparation = useGameStore((s) => s.setPreparation);
    const setScreen = useGameStore((s) => s.setScreen);
    const gameMode = useGameStore((s) => s.gameMode);
    const showHUD = useGameStore((s) => s.showHUD);
    const activeOverlay = useGameStore((s) => s.activeOverlay);
    const graphics = useGameStore((s) => s.settings.graphics);
    const soundVolume = useGameStore((s) => s.settings.soundVolume);
    const musicVolume = useGameStore((s) => s.settings.musicVolume);
    const t = useTranslation();
    const [caps, setCaps] = useState<RendererCapabilities | null>(null);
    const [ready, setReady] = useState(false);
    const [startupError, setStartupError] = useState<string | null>(null);
    const prevScreenRef = useRef(screen);

    useEffect(() => {
        setSoundVolume(soundVolume);
        setMusicVolume(musicVolume);
    }, [soundVolume, musicVolume]);

    useEffect(() => {
        if (screen === 'playing') {
            startAmbience();
            startAmbientMusic();
        } else {
            stopAmbience();
            stopAmbientMusic();
        }
        return () => {
            stopAmbience();
            stopAmbientMusic();
        };
    }, [screen]);

    useEffect(() => {
        let active = true;
        const init = async () => {
            try {
                const detected = await getRendererCaps();
                const [, kernel] = await Promise.all([refreshModRuntime(), initializeTerrainKernel()]);
                setModBiomeNoiseKernel(kernel.modBiomeNoise);
                setTerrainHeightKernel(kernel.terrainHeight);
                setSelectBiomeKernel(kernel.selectBiome);
                setSelectBiomeBatchKernel(kernel.selectBiomeBatch);
                setHeightBatchKernel(kernel.computeHeightBatch);
                setSubsurfaceKernel(kernel.fillChunkSubsurface);
                setFullChunkKernel(kernel.fillChunkFull);
                setCaveKernel(kernel.isCave);
                setBedrockKernel(kernel.isBedrock);
                setOreKernel(kernel.getOre);
                setTreePlacementKernel(kernel.shouldPlaceTree);
                if (!active) return;
                setCaps(detected);
                console.log(`[MC R3F] Renderer: ${detected.label} | GPU: ${detected.gpuName}`);
            } catch (error) {
                console.error('[MC] Startup initialization failed:', error);
                if (active) setStartupError('Nie udało się wczytać wszystkich ustawień lub modów. Możesz kontynuować bez nich.');
            } finally {
                if (active) {
                    setTimeout(() => {
                        if (!active) return;
                        setReady(true);
                        requestAnimationFrame(() => {
                            const overlay = document.getElementById('loading-overlay');
                            if (overlay) {
                                overlay.style.pointerEvents = 'none';
                                overlay.classList.add('fade-out');
                                setTimeout(() => overlay.remove(), 1000);
                            }
                        });
                    }, 500);
                }
            }
        };
        void init();
        return () => { active = false; };
    }, []);

    // ─── 100% Game Focus & Shortcut Blocking ────────────────
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            // Block critical browser shortcuts
            const blockedKeys = ['F1', 'F3', 'F5', 'F6', 'F11', 'F12'];
            const isCtrl = e.ctrlKey || e.metaKey;
            const isAlt = e.altKey;

            if (blockedKeys.includes(e.code) || (isCtrl && (e.code === 'KeyR' || e.code === 'KeyS' || e.code === 'KeyP' || e.code === 'KeyF'))) {
                if (screen === 'playing') {
                    e.preventDefault();
                    console.log(`[MC] Blocked shortcut: ${e.code}`);
                }
            }

            if (e.code === 'F1') {
                useGameStore.getState().toggleHUD();
            }
        };

        const onFocus = () => {
        };

        const onBlur = () => {
            if (screen !== 'playing') return;
            const state = useGameStore.getState();
            if (!state.isPaused) state.setPaused(true);
            state.setLocked(false);
            document.exitPointerLock?.();
        };

        const onClick = () => {
            // Interaction logic handled by PointerLockControls via Canvas
        };

        window.addEventListener('keydown', onKey);
        window.addEventListener('click', onClick);
        window.addEventListener('focus', onFocus);
        window.addEventListener('blur', onBlur);

        return () => {
            window.removeEventListener('keydown', onKey);
            window.removeEventListener('click', onClick);
            window.removeEventListener('focus', onFocus);
            window.removeEventListener('blur', onBlur);
        };
    }, [screen, activeOverlay]);

    const onShaderPrepared = useCallback(() => {
        setPreparation(100, t('loading.prepare.ready'));
        setScreen('playing');
    }, [setPreparation, setScreen, t]);
    const onShaderProgress = useCallback((progress: number, stage: 'shaders' | 'terrain' = 'shaders') => {
        const currentProgress = useGameStore.getState().preparationProgress;
        const statusKey = stage === 'terrain' ? 'loading.prepare.terrain' : 'loading.prepare.shaders';
        setPreparation(Math.max(currentProgress, progress), t(statusKey));
    }, [setPreparation, t]);

    if (!ready) return null; // Keep HTML overlay visible

    const isPlaying = screen === 'playing';
    const mountPreparingCanvas = screen === 'preparing' && preparationProgress >= 65;

    return (
        <ErrorBoundary>
            <MainMenu />
            {startupError && (
                <div role="alert" style={{ position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 10001, padding: '10px 16px', background: '#5b3214', color: '#fff', borderRadius: 6 }}>
                    {startupError}
                </div>
            )}
            <KeybindScreen />
            {screen === 'multiplayer' && (
                <Suspense fallback={(
                    <div className="loading-screen" role="status" aria-live="polite">
                        <div className="loading-icon">🌐</div>
                        <div className="loading-text">Ładowanie trybu wieloosobowego…</div>
                        <div className="loading-bar"><div className="loading-fill" /></div>
                    </div>
                )}>
                    <MultiplayerScreen />
                </Suspense>
            )}
            <PreJoinShield />

            {(isPlaying || mountPreparingCanvas) && (
                <Suspense fallback={(
                    <div className="loading-screen" role="status" aria-live="polite">
                        <div className="loading-icon">⛏</div>
                        <div className="loading-text">Ładowanie świata…</div>
                        <div className="loading-bar"><div className="loading-fill" /></div>
                    </div>
                )}>
                    <GameCanvas fov={fov} graphics={graphics} onPrepared={onShaderPrepared} onPreparationProgress={onShaderProgress} />
                </Suspense>
            )}

            {screen === 'preparing' && (
                <div className="loading-screen" role="status" aria-live="polite" aria-label={preparationStatus}>
                    <div className="loading-icon">⚙️</div>
                    <div className="loading-text">{preparationStatus || t('loading.prepare.textures')}</div>
                    <div className="loading-bar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={preparationProgress} role="progressbar">
                        <div className="loading-fill" style={{ width: `${preparationProgress}%` }} />
                    </div>
                    <div className="loading-text">{preparationProgress}%</div>
                </div>
            )}

            {isPlaying && showHUD && (
                <>
                    <HUD />
                    <NetworkHUD />
                    <DebugScreen />
                </>
            )}

            {/* Overlays — always available when playing */}
            {isPlaying && <PauseMenu />}
            {isPlaying && <Inventory />}
            {isPlaying && <CraftingScreen />}
            {isPlaying && <FurnaceScreen />}
            {isPlaying && <ChestScreen />}
            {isPlaying && <DeathScreen />}
            {isPlaying && <ModuleCrashOverlay />}

            {/* Chat */}
            {isPlaying && <ChatBox />}

            {/* Tab List */}
            {isPlaying && <TabList />}

            {/* Mobile Controls */}
            {isPlaying && <MobileControls />}

            {/* Credits */}
            {screen === 'credits' && <CreditsScreen />}

            {/* Underwater overlay */}
            {isPlaying && <UnderwaterOverlay />}

            {/* Game mode indicator */}
            {isPlaying && activeOverlay === 'none' && (
                <div className="mode-indicator">
                    {gameMode === 'creative' && '✨ Creative'}
                    {gameMode === 'survival' && '⚔ Survival'}
                    {gameMode === 'spectator' && '👁 Spectator'}
                </div>
            )}

            {/* Vignette overlay for cinematic effect */}
            {isPlaying && <div className="vignette" />}
        </ErrorBoundary>
    );
};

export default App;
