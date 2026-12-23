import React, { useCallback, useEffect, useRef, useState } from 'react';
import useGameStore from '../store/gameStore';
import { useTranslation } from '../i18n/localization';

const VIRTUAL_INPUTS = [
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ControlLeft',
    'MouseButton0', 'MouseButton2',
];

const MobileControls: React.FC = () => {
    const isMobile = useGameStore((s) => s.isMobile);
    const setVirtualKey = useGameStore((s) => s.setVirtualKey);
    const setHotbarSlot = useGameStore((s) => s.setHotbarSlot);
    const setPaused = useGameStore((s) => s.setPaused);
    const hotbarSlot = useGameStore((s) => s.hotbarSlot);
    const activeOverlay = useGameStore((s) => s.activeOverlay);
    const showTouchControlsOnDesktop = useGameStore((s) => s.settings.showTouchControlsOnDesktop);
    const t = useTranslation();

    const joystickRef = useRef<HTMLDivElement>(null);
    const joystickPointer = useRef<number | null>(null);
    const lookPointer = useRef<number | null>(null);
    const lastLookPosition = useRef({ x: 0, y: 0 });
    const [activeMove, setActiveMove] = useState<{ x: number; y: number } | null>(null);

    const updateJoystick = useCallback((clientX: number, clientY: number) => {
        const element = joystickRef.current;
        if (!element) return;
        const rect = element.getBoundingClientRect();
        const maxDist = rect.width * 0.42;
        const nx = Math.max(-1, Math.min(1, (clientX - (rect.left + rect.width / 2)) / maxDist));
        const ny = Math.max(-1, Math.min(1, (clientY - (rect.top + rect.height / 2)) / maxDist));
        setVirtualKey('KeyW', ny < -0.24);
        setVirtualKey('KeyS', ny > 0.24);
        setVirtualKey('KeyA', nx < -0.24);
        setVirtualKey('KeyD', nx > 0.24);
        setActiveMove({ x: nx * maxDist * 0.6, y: ny * maxDist * 0.6 });
    }, [setVirtualKey]);

    const stopJoystick = useCallback(() => {
        if (joystickPointer.current === null) return;
        joystickPointer.current = null;
        setVirtualKey('KeyW', false);
        setVirtualKey('KeyS', false);
        setVirtualKey('KeyA', false);
        setVirtualKey('KeyD', false);
        setActiveMove(null);
    }, [setVirtualKey]);

    const holdButton = (key: string) => ({
        onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            setVirtualKey(key, true);
        },
        onPointerUp: () => setVirtualKey(key, false),
        onPointerCancel: () => setVirtualKey(key, false),
        onLostPointerCapture: () => setVirtualKey(key, false),
    });

    const onLookStart = (event: React.PointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        lookPointer.current = event.pointerId;
        lastLookPosition.current = { x: event.clientX, y: event.clientY };
    };

    const onLookMove = (event: React.PointerEvent<HTMLDivElement>) => {
        if (lookPointer.current !== event.pointerId) return;
        event.preventDefault();
        const deltaX = event.clientX - lastLookPosition.current.x;
        const deltaY = event.clientY - lastLookPosition.current.y;
        lastLookPosition.current = { x: event.clientX, y: event.clientY };
        window.dispatchEvent(new CustomEvent('touch-look', { detail: { x: deltaX, y: deltaY } }));
    };

    const stopLook = (event: React.PointerEvent<HTMLDivElement>) => {
        if (lookPointer.current === event.pointerId) lookPointer.current = null;
    };

    useEffect(() => () => {
        for (const key of VIRTUAL_INPUTS) setVirtualKey(key, false);
    }, [setVirtualKey]);

    useEffect(() => {
        if (activeOverlay === 'none') return;
        joystickPointer.current = null;
        lookPointer.current = null;
        setActiveMove(null);
        for (const key of VIRTUAL_INPUTS) setVirtualKey(key, false);
    }, [activeOverlay, setVirtualKey]);

    if ((!isMobile && !showTouchControlsOnDesktop) || activeOverlay !== 'none') return null;

    return (
        <div className="mobile-controls-overlay">
            <div
                className="mobile-look-area"
                aria-label={t('mobile.look')}
                onPointerDown={onLookStart}
                onPointerMove={onLookMove}
                onPointerUp={stopLook}
                onPointerCancel={stopLook}
                onLostPointerCapture={stopLook}
            />
            <div
                ref={joystickRef}
                className="mobile-joystick-base"
                aria-label={t('mobile.move')}
                onPointerDown={(event) => {
                    event.preventDefault();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    joystickPointer.current = event.pointerId;
                    updateJoystick(event.clientX, event.clientY);
                }}
                onPointerMove={(event) => {
                    if (joystickPointer.current === event.pointerId) {
                        event.preventDefault();
                        updateJoystick(event.clientX, event.clientY);
                    }
                }}
                onPointerUp={stopJoystick}
                onPointerCancel={stopJoystick}
                onLostPointerCapture={stopJoystick}
            >
                <div
                    className="mobile-joystick-knob"
                    style={{
                        transform: activeMove
                            ? `translate(${activeMove.x}px, ${activeMove.y}px)`
                            : 'translate(0, 0)',
                    }}
                />
            </div>

            <div className="mobile-actions-right">
                <div className="mobile-actions-secondary">
                    <div className="mobile-btn crouch-btn" aria-label={t('mobile.sneak')} {...holdButton('ControlLeft')}>
                        {t('mobile.sneak')}
                    </div>
                    <div className="mobile-btn sprint-btn" aria-label={t('mobile.sprint')} {...holdButton('ShiftLeft')}>
                        {t('mobile.sprint')}
                    </div>
                </div>
                <div className="mobile-btn jump-btn" aria-label={t('mobile.jump')} {...holdButton('Space')}>
                    {t('mobile.jump')}
                </div>
            </div>

            <div className="mobile-interaction-btns">
                <div className="mobile-btn break-btn" aria-label={t('mobile.break')} {...holdButton('MouseButton0')}>
                    {t('mobile.break')}
                </div>
                <div className="mobile-btn place-btn" aria-label={t('mobile.place')} {...holdButton('MouseButton2')}>
                    {t('mobile.place')}
                </div>
            </div>

            <div className="mobile-hotbar-nav">
                <button aria-label={t('mobile.previous')} onClick={() => setHotbarSlot((hotbarSlot + 8) % 9)}>&lt;</button>
                <button aria-label={t('mobile.next')} onClick={() => setHotbarSlot((hotbarSlot + 1) % 9)}>&gt;</button>
            </div>
            <button
                className="mobile-pause-btn"
                aria-label={t('mobile.pause')}
                onClick={() => {
                    setVirtualKey('MouseButton0', false);
                    setVirtualKey('MouseButton2', false);
                    setPaused(true);
                }}
            >
                II
            </button>
        </div>
    );
};

export default MobileControls;
