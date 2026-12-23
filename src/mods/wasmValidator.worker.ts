import { validateModWasmInstance, validateModWasmModule } from './wasmApi';
import type { ModWasmApiVersion } from './types';

interface ValidationRequest {
    bytes: ArrayBuffer;
    apiVersion: ModWasmApiVersion;
}

self.onmessage = async (event: MessageEvent<ValidationRequest>) => {
    try {
        const module = await WebAssembly.compile(event.data.bytes);
        validateModWasmModule(module, event.data.apiVersion);
        const instance = await WebAssembly.instantiate(module, {});
        validateModWasmInstance(instance, event.data.apiVersion);
        self.postMessage({ valid: true });
    } catch (error) {
        self.postMessage({ valid: false, error: error instanceof Error ? error.message : String(error) });
    }
};
