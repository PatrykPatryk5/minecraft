/**
 * Active Renderer Backend State
 *
 * Coordinates material selection across both rendering backends:
 *   - `webgpu`: Three.js WebGPURenderer + TSL node materials + RenderPipeline
 *   - `webgl2`: Classic Three.js WebGLRenderer + standard PBR + @react-three/postprocessing + N8AO
 */

import { emitEngineEvent } from './engineEvents';

export type RendererBackendPreference = 'auto' | 'webgpu' | 'webgl2';
export type ActiveRendererBackend = 'webgpu' | 'webgl2';

let activeBackend: ActiveRendererBackend = 'webgpu';

export function setActiveRendererBackend(backend: ActiveRendererBackend): void {
    activeBackend = backend;
    (globalThis as any).__minecraftRendererBackend =
        backend === 'webgpu' ? 'WebGPU (TSL)' : 'WebGL2 (Native)';
    emitEngineEvent('renderer:switched', { backend });
}

export function getActiveRendererBackend(): ActiveRendererBackend {
    return activeBackend;
}

export function isWebGL2NativeBackend(): boolean {
    return activeBackend === 'webgl2';
}

export function resolvePreferredBackend(preference: RendererBackendPreference): ActiveRendererBackend {
    if (preference === 'webgl2') return 'webgl2';
    if (preference === 'webgpu') {
        return typeof navigator !== 'undefined' && 'gpu' in navigator ? 'webgpu' : 'webgl2';
    }
    // 'auto': use WebGPU ONLY when the browser actually exposes navigator.gpu;
    // otherwise pick native WebGLRenderer (avoids WebGPURenderer's buggy WebGL2 fallback).
    return typeof navigator !== 'undefined' && 'gpu' in navigator ? 'webgpu' : 'webgl2';
}
