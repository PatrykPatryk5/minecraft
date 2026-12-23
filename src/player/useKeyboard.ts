/**
 * Collects keyboard, touch and gamepad input without causing render updates.
 */

import { useEffect, useRef } from 'react';
import useGameStore from '../store/gameStore';

export type KeyMap = Record<string, boolean>;

const ACTION_KEYS: Record<string, string> = {
    forward: 'KeyW',
    backward: 'KeyS',
    left: 'KeyA',
    right: 'KeyD',
    jump: 'Space',
    sprint: 'ShiftLeft',
    sneak: 'ControlLeft',
    drop: 'KeyQ',
};

function applyDeadzone(value: number, deadzone = 0.18): number {
    const magnitude = Math.abs(value);
    if (magnitude <= deadzone) return 0;
    return Math.sign(value) * Math.min(1, (magnitude - deadzone) / (1 - deadzone));
}

export default function useKeyboard(): React.RefObject<KeyMap> {
    const keys = useRef<KeyMap>({});

    useEffect(() => {
        const physicalKeys = new Set<string>();
        const gamepadKeys = new Set<string>();
        let virtualKeys = useGameStore.getState().virtualKeys;
        let gamepadConnected = false;
        let lastMouseBreak = false;
        let lastMousePlace = false;
        let lastStartPressed = false;
        let lastPollTime = 0;
        let animationFrame = 0;

        const dispatchMouse = (button: number, pressed: boolean) => {
            window.dispatchEvent(new MouseEvent(pressed ? 'mousedown' : 'mouseup', {
                button,
                bubbles: true,
                cancelable: true,
                detail: 1,
            }));
        };

        const rebuild = () => {
            const state = useGameStore.getState();
            const next: KeyMap = gamepadConnected ? { __gamepadActive: true } : {};
            const chatOpen = state.isChatOpen;

            if (!chatOpen) {
                for (const code of physicalKeys) next[code] = true;
                for (const code of gamepadKeys) next[code] = true;
                for (const [code, pressed] of Object.entries(virtualKeys)) {
                    if (pressed) next[code] = true;
                }

                for (const [action, canonicalCode] of Object.entries(ACTION_KEYS)) {
                    const binding = state.settings.keybinds[action];
                    if (binding && physicalKeys.has(binding)) next[canonicalCode] = true;
                }
            }

            keys.current = next;
            const breakPressed = !chatOpen && (gamepadKeys.has('MouseButton0') || virtualKeys.MouseButton0 === true);
            const placePressed = !chatOpen && (gamepadKeys.has('MouseButton2') || virtualKeys.MouseButton2 === true);
            if (breakPressed !== lastMouseBreak) dispatchMouse(0, breakPressed);
            if (placePressed !== lastMousePlace) dispatchMouse(2, placePressed);
            lastMouseBreak = breakPressed;
            lastMousePlace = placePressed;
        };

        const onKeyDown = (event: KeyboardEvent) => {
            const state = useGameStore.getState();
            const target = event.target;
            const editingText = target instanceof HTMLElement &&
                (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
            if (state.isChatOpen || editingText || physicalKeys.has(event.code)) return;
            physicalKeys.add(event.code);
            if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
            rebuild();
        };

        const onKeyUp = (event: KeyboardEvent) => {
            if (physicalKeys.delete(event.code)) rebuild();
        };

        const onBlur = () => {
            physicalKeys.clear();
            gamepadKeys.clear();
            for (const [code, pressed] of Object.entries(useGameStore.getState().virtualKeys)) {
                if (pressed) useGameStore.getState().setVirtualKey(code, false);
            }
            rebuild();
        };

        const setGamepadKey = (code: string, pressed: boolean): boolean => {
            const wasPressed = gamepadKeys.has(code);
            if (wasPressed === pressed) return false;
            if (pressed) gamepadKeys.add(code);
            else gamepadKeys.delete(code);
            return true;
        };

        const pollGamepads = (now: number) => {
            if (now - lastPollTime >= 32) {
                const deltaSeconds = Math.min(0.1, (now - lastPollTime) / 1000 || 0.032);
                lastPollTime = now;
                const pad = navigator.getGamepads?.().find((candidate) => candidate?.connected) ?? null;
                let changed = gamepadConnected !== Boolean(pad);
                gamepadConnected = Boolean(pad);

                const axis = (index: number) => applyDeadzone(pad?.axes[index] ?? 0);
                const button = (index: number) => Boolean(pad?.buttons[index]?.pressed);
                const trigger = (index: number) => (pad?.buttons[index]?.value ?? 0) > 0.55 || button(index);
                const mappings: [string, boolean][] = [
                    ['KeyW', axis(1) < -0.25 || button(12)],
                    ['KeyS', axis(1) > 0.25 || button(13)],
                    ['KeyA', axis(0) < -0.25 || button(14)],
                    ['KeyD', axis(0) > 0.25 || button(15)],
                    ['Space', button(0)],
                    ['ControlLeft', button(1)],
                    ['KeyQ', button(2)],
                    ['ShiftLeft', button(10)],
                    ['MouseButton2', trigger(6)],
                    ['MouseButton0', trigger(7)],
                ];
                for (const [code, pressed] of mappings) {
                    changed = setGamepadKey(code, Boolean(pad && pressed)) || changed;
                }

                const startPressed = Boolean(pad && button(9));
                if (startPressed !== lastStartPressed) {
                    window.dispatchEvent(new KeyboardEvent(startPressed ? 'keydown' : 'keyup', {
                        code: 'Escape',
                        key: 'Escape',
                        bubbles: true,
                        cancelable: true,
                    }));
                    lastStartPressed = startPressed;
                }

                if (pad) {
                    const lookX = axis(2);
                    const lookY = axis(3);
                    if (lookX !== 0 || lookY !== 0) {
                        window.dispatchEvent(new CustomEvent('game-look', {
                            detail: { x: lookX, y: lookY, deltaSeconds },
                        }));
                    }
                }
                if (changed) rebuild();
            }
            animationFrame = requestAnimationFrame(pollGamepads);
        };

        const unsubscribe = useGameStore.subscribe((state, previous) => {
            let changed = false;
            if (state.virtualKeys !== previous.virtualKeys) {
                virtualKeys = state.virtualKeys;
                changed = true;
            }
            if (state.settings.keybinds !== previous.settings.keybinds) changed = true;
            if (state.isChatOpen !== previous.isChatOpen) {
                if (state.isChatOpen) {
                    physicalKeys.clear();
                    gamepadKeys.clear();
                }
                changed = true;
            }
            if (changed) rebuild();
        });

        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('keyup', onKeyUp);
        window.addEventListener('blur', onBlur);
        rebuild();
        animationFrame = requestAnimationFrame(pollGamepads);

        return () => {
            cancelAnimationFrame(animationFrame);
            unsubscribe();
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('keyup', onKeyUp);
            window.removeEventListener('blur', onBlur);
            physicalKeys.clear();
            gamepadKeys.clear();
            virtualKeys = {};
            rebuild();
        };
    }, []);

    return keys;
}
