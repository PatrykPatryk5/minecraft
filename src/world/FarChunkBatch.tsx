import * as THREE from 'three';
import { extendBatchedMeshPrototype, createRadixSort } from '@three.ez/batched-mesh-extensions';

let prototypeExtended = false;
function ensureBatchedMeshExtensions(): void {
    if (prototypeExtended) return;
    try {
        extendBatchedMeshPrototype();
        prototypeExtended = true;
    } catch {
        // Safe fallback if prototype was already patched
        prototypeExtended = true;
    }
}

/**
 * Single-Draw-Call Far Chunk Batcher powered by `THREE.BatchedMesh` +
 * `@three.ez/batched-mesh-extensions` (BVH culling + radix sort).
 *
 * Groups distant LOD chunk geometries into one GPU draw call with per-instance
 * frustum culling — cutting thousands of individual <mesh> draw calls down to 1
 * when streaming up to 64-chunk render distances.
 */
export class FarChunkBatcher {
    public readonly mesh: THREE.BatchedMesh;
    private readonly chunkEntries = new Map<string, { geometryId: number; instanceId: number }>();
    private readonly tempMatrix = new THREE.Matrix4();
    private bvhDirty = false;
    private lastBvhRebuildAt = 0;

    constructor(
        material: THREE.Material,
        maxChunks = 2048,
        maxVertices = 2_500_000,
        maxIndices = 3_750_000,
    ) {
        ensureBatchedMeshExtensions();
        this.mesh = new THREE.BatchedMesh(maxChunks, maxVertices, maxIndices, material);
        this.mesh.frustumCulled = false;
        this.mesh.perObjectFrustumCulled = true;
        this.mesh.sortObjects = false;
        this.mesh.castShadow = false;
        this.mesh.receiveShadow = false;
        this.mesh.visible = false; // Stay hidden until first valid chunk geometry with attributes is added
        this.mesh.name = 'FarChunkBatchedMesh';

        // Enable fast radix sort from @three.ez/batched-mesh-extensions when available
        try {
            const extMesh = this.mesh as any;
            if (typeof extMesh.setCustomSort === 'function') {
                extMesh.setCustomSort(createRadixSort(this.mesh));
            }
        } catch { /* optional acceleration */ }
    }

    setChunkGeometry(key: string, cx: number, cz: number, chunkSize: number, geometry: THREE.BufferGeometry): boolean {
        this.removeChunk(key);
        const pos = geometry.getAttribute('position');
        const idx = geometry.getIndex();
        if (!pos || pos.count < 3 || !idx || idx.count < 3) {
            return false;
        }
        try {
            const geometryId = this.mesh.addGeometry(geometry);
            const instanceId = this.mesh.addInstance(geometryId);
            this.tempMatrix.makeTranslation(cx * chunkSize, 0, cz * chunkSize);
            this.mesh.setMatrixAt(instanceId, this.tempMatrix);
            this.chunkEntries.set(key, { geometryId, instanceId });
            this.mesh.visible = true;
            this.bvhDirty = true;
            this.maybeRefreshBVH();
            return true;
        } catch {
            // Buffer pool exhausted — caller falls back to standalone chunk mesh
            return false;
        }
    }

    removeChunk(key: string): void {
        const entry = this.chunkEntries.get(key);
        if (!entry) return;
        try {
            this.mesh.deleteInstance(entry.instanceId);
            this.mesh.deleteGeometry(entry.geometryId);
            this.bvhDirty = true;
        } catch { /* already deleted */ }
        this.chunkEntries.delete(key);
        if (this.chunkEntries.size === 0) {
            this.mesh.visible = false;
        }
    }

    /**
     * Periodically rebuild the `@three.ez/batched-mesh-extensions` BVH for
     * ultra-fast frustum culling across hundreds/thousands of batched chunks.
     */
    maybeRefreshBVH(force = false): void {
        if (!this.bvhDirty && !force) return;
        const now = performance.now();
        if (!force && now - this.lastBvhRebuildAt < 800) return;
        const extMesh = this.mesh as any;
        if (typeof extMesh.computeBVH === 'function' && this.chunkEntries.size >= 16) {
            try {
                extMesh.computeBVH(THREE.WebGLCoordinateSystem);
                this.bvhDirty = false;
                this.lastBvhRebuildAt = now;
            } catch { /* ignore if BVH not applicable on active backend */ }
        }
    }

    get count(): number {
        return this.chunkEntries.size;
    }

    dispose(): void {
        this.chunkEntries.clear();
        this.mesh.dispose();
    }
}
