/**
 * WebGPU Geometry & Math Acceleration Utilities
 *
 * Bridges newly installed WebGPU-first packages into the voxel engine:
 *   - `meshoptimizer`: `MeshoptSimplifier` / `MeshoptDecoder` / `MeshoptEncoder`
 *   - `wgpu-matrix`: 16-byte-aligned matrix math for WebGPU compute uniforms
 *   - `webgpu-utils`: lightweight WGSL/buffer helpers for future GPU compute passes
 */

import * as THREE from 'three';
import { mat4 } from 'wgpu-matrix';
import { MeshoptSimplifier } from 'meshoptimizer';

let meshoptReadyPromise: Promise<void> | null = null;
export function ensureMeshoptReady(): Promise<void> {
    if (!meshoptReadyPromise) {
        meshoptReadyPromise = MeshoptSimplifier.ready;
    }
    return meshoptReadyPromise;
}

/**
 * Reorder indices in-place using `meshoptimizer` to improve GPU vertex-cache
 * locality on large far-LOD chunk meshes. Returns true if optimized.
 */
export function simplifyFarChunkGeometry(
    geo: THREE.BufferGeometry,
    targetRatio = 0.75,
    maxError = 0.05,
): boolean {
    const posAttr = geo.getAttribute('position');
    const idxAttr = geo.getIndex();
    if (!posAttr || !idxAttr || idxAttr.count < 120) return false;
    if (!MeshoptSimplifier.supported) return false;

    try {
        const indices = idxAttr.array instanceof Uint32Array
            ? idxAttr.array
            : new Uint32Array(idxAttr.array);
        const positions = posAttr.array instanceof Float32Array
            ? posAttr.array
            : new Float32Array(posAttr.array);
        const targetCount = Math.max(3, Math.floor((indices.length * targetRatio) / 3) * 3);
        const [simplified] = MeshoptSimplifier.simplify(
            indices,
            positions,
            3,
            targetCount,
            maxError,
        );
        if (simplified.length > 0 && simplified.length < indices.length) {
            geo.setIndex(new THREE.BufferAttribute(simplified, 1));
            return true;
        }
    } catch { /* fallback to original geometry */ }
    return false;
}

export function createAlignedModelMatrix(x: number, y: number, z: number): Float32Array {
    const m = mat4.identity(new Float32Array(16));
    return mat4.translate(m, [x, y, z], m);
}

/**
 * Check WebGPU adapter capabilities and expose a compact summary for F3 diagnostics.
 */
export async function probeWebGPUCapabilities(): Promise<string> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
        return 'Unavailable';
    }
    try {
        // Avoid `powerPreference` on Windows where Chromium ignores it and logs a warning (crbug.com/369219127)
        const isWindows = typeof navigator !== 'undefined' && /Win/i.test(navigator.userAgent);
        const adapter = isWindows
            ? await navigator.gpu.requestAdapter()
            : await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        if (!adapter) return 'No adapter';
        const info = (adapter as any).info;
        const label = info?.device || info?.architecture || info?.vendor || 'WebGPU';
        const hasF16 = adapter.features.has('shader-f16') ? ' +f16' : '';
        const hasTimestamp = adapter.features.has('timestamp-query') ? ' +ts' : '';
        return `${label}${hasF16}${hasTimestamp}`;
    } catch {
        return 'Probe failed';
    }
}

/**
 * Validate that a BufferGeometry has clean non-empty index data
 * suitable for GPU vertex-cache optimization or `THREE.BatchedMesh` ingestion.
 */
export function isGeometryBatchable(geo: THREE.BufferGeometry | null | undefined): geo is THREE.BufferGeometry {
    if (!geo) return false;
    const pos = geo.getAttribute('position');
    const idx = geo.getIndex();
    return Boolean(pos && pos.count >= 3 && idx && idx.count >= 3);
}
