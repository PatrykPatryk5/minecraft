import { createRoot } from 'react-dom/client';
import * as THREE from 'three';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import App from './App';
import './ui/styles.css';

// Enable Three.js internal asset cache for faster repeated texture/buffer lookups.
THREE.Cache.enabled = true;

// Apply BVH raycast acceleration to Three.js globally.
(THREE.BufferGeometry.prototype as any).computeBoundsTree = computeBoundsTree;
(THREE.BufferGeometry.prototype as any).disposeBoundsTree = disposeBoundsTree;
(THREE.Mesh.prototype as any).raycast = acceleratedRaycast;

// Surface unexpected async failures clearly in development/release diagnostics.
window.addEventListener('unhandledrejection', (event) => {
    console.error('[MC Runtime] Unhandled promise rejection:', event.reason);
});

const rootEl = document.getElementById('root');
if (!rootEl) {
    throw new Error('Brak elementu #root w index.html.');
}

createRoot(rootEl).render(<App />);
