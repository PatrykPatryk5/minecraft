import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import useGameStore from '../store/gameStore';

/**
 * Lightweight GPU/CPU/FPS/Draw-call overlay powered by `stats-gl`.
 * Toggled via `settings.showStatsGl` in PauseMenu.
 */
export default function StatsGlMonitor() {
    const showStatsGl = useGameStore((s) => s.settings.showStatsGl);
    const { gl } = useThree();
    const statsRef = useRef<{ update: () => void; dom?: HTMLElement } | null>(null);

    useEffect(() => {
        if (!showStatsGl) return;

        let cancelled = false;
        let containerEl: HTMLDivElement | null = null;

        void (async () => {
            try {
                const mod = await import('stats-gl');
                if (cancelled) return;
                const StatsCtor = (mod as any).default ?? (mod as any).Stats;
                if (typeof StatsCtor !== 'function') return;
                const stats = new StatsCtor({
                    trackGPU: true,
                    trackHz: false,
                    logsPerSecond: 4,
                    graphsPerSecond: 30,
                    horizontal: true,
                });
                stats.init?.(gl);
                const domEl: HTMLElement | null = stats.dom ?? stats.domElement ?? null;
                if (domEl) {
                    containerEl = document.createElement('div');
                    containerEl.setAttribute('data-stats-gl-wrapper', 'true');
                    containerEl.style.position = 'fixed';
                    containerEl.style.top = '8px';
                    containerEl.style.left = '8px';
                    containerEl.style.right = 'auto';
                    containerEl.style.bottom = 'auto';
                    containerEl.style.zIndex = '9000';
                    containerEl.style.pointerEvents = 'none';
                    containerEl.style.display = 'flex';
                    containerEl.style.flexDirection = 'row';
                    containerEl.style.maxWidth = 'calc(100vw - 16px)';
                    containerEl.style.overflow = 'visible';

                    // Override stats-gl's internal fixed/right/transform positioning so it never drifts off-screen
                    domEl.style.setProperty('position', 'relative', 'important');
                    domEl.style.setProperty('top', '0', 'important');
                    domEl.style.setProperty('left', '0', 'important');
                    domEl.style.setProperty('right', 'auto', 'important');
                    domEl.style.setProperty('bottom', 'auto', 'important');
                    domEl.style.setProperty('transform', 'none', 'important');
                    domEl.style.setProperty('display', 'flex', 'important');
                    domEl.style.setProperty('flex-direction', 'row', 'important');
                    domEl.style.setProperty('z-index', '9000', 'important');
                    domEl.style.setProperty('pointer-events', 'none', 'important');

                    containerEl.appendChild(domEl);
                    document.body.appendChild(containerEl);
                }
                statsRef.current = stats;
            } catch (err) {
                console.warn('[StatsGL] Could not initialize stats-gl:', err);
            }
        })();

        return () => {
            cancelled = true;
            statsRef.current = null;
            if (containerEl && containerEl.parentNode) {
                containerEl.parentNode.removeChild(containerEl);
            }
        };
    }, [gl, showStatsGl]);

    useFrame(() => {
        statsRef.current?.update?.();
    });

    return null;
}
