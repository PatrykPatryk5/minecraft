/**
 * Extensible Engine Plugin Registry
 *
 * Allows modular subsystems (gameplay mechanics, telemetry, audio extensions,
 * mod hooks, procedural worldgen add-ons) to attach cleanly to the engine
 * lifecycle without editing core React components.
 */

export interface EnginePlugin {
    id: string;
    init?: () => void | Promise<void>;
    tick?: (dt: number) => void;
    dispose?: () => void;
}

const plugins = new Map<string, EnginePlugin>();
const initialized = new Set<string>();

export function registerEnginePlugin(plugin: EnginePlugin): () => void {
    plugins.set(plugin.id, plugin);
    return () => {
        unregisterEnginePlugin(plugin.id);
    };
}

export function unregisterEnginePlugin(id: string): void {
    const plugin = plugins.get(id);
    if (!plugin) return;
    if (initialized.has(id)) {
        try {
            plugin.dispose?.();
        } catch (err) {
            console.error(`[PluginRegistry] Error disposing "${id}":`, err);
        }
        initialized.delete(id);
    }
    plugins.delete(id);
}

export async function initEnginePlugins(): Promise<void> {
    const entries = Array.from(plugins.entries());
    await Promise.all(
        entries.map(async ([id, plugin]) => {
            if (initialized.has(id)) return;
            try {
                await plugin.init?.();
                initialized.add(id);
            } catch (err) {
                console.error(`[PluginRegistry] Error initializing "${id}":`, err);
            }
        }),
    );
}

export function tickEnginePlugins(dt: number): void {
    for (const [id, plugin] of plugins) {
        if (!plugin.tick || !initialized.has(id)) continue;
        try {
            plugin.tick(dt);
        } catch (err) {
            console.error(`[PluginRegistry] Error ticking "${id}":`, err);
        }
    }
}

export function getRegisteredPluginIds(): string[] {
    return Array.from(plugins.keys());
}
