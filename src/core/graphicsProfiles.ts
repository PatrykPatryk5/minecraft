export type GraphicsQuality = 'potato' | 'fast' | 'fancy' | 'fabulous' | 'extreme';

export interface GraphicsProfileConfig {
    id: GraphicsQuality;
    icon: string;
    labelKey: string;
    maxDpr: number;
    antialias: boolean;
    shadows: boolean;
    shadowMapSize: 0 | 1024 | 2048 | 4096;
    shadowRadius: number;
    volumetricClouds: boolean;
    weatherParticles: number;
    toneMapping: 'none' | 'aces';
    exposure: number;
    anisotropy: number;
    rayTracing: boolean;
    rtBounces: number;
    rtRenderScale: number;
}

export const GRAPHICS_PROFILE_ORDER: readonly GraphicsQuality[] = [
    'potato',
    'fast',
    'fancy',
    'fabulous',
    'extreme',
] as const;

export const GRAPHICS_PROFILES: Record<GraphicsQuality, GraphicsProfileConfig> = {
    potato: {
        id: 'potato',
        icon: '🥔',
        labelKey: 'settings.quality.potato',
        maxDpr: 0.75,
        antialias: false,
        shadows: false,
        shadowMapSize: 0,
        shadowRadius: 0,
        volumetricClouds: false,
        weatherParticles: 900,
        toneMapping: 'none',
        exposure: 1.0,
        anisotropy: 1,
        rayTracing: false,
        rtBounces: 0,
        rtRenderScale: 1,
    },
    fast: {
        id: 'fast',
        icon: '⚡',
        labelKey: 'settings.quality.fast',
        maxDpr: 1.0,
        antialias: false,
        shadows: false,
        shadowMapSize: 0,
        shadowRadius: 0,
        volumetricClouds: false,
        weatherParticles: 1800,
        toneMapping: 'none',
        exposure: 1.0,
        anisotropy: 2,
        rayTracing: false,
        rtBounces: 0,
        rtRenderScale: 1,
    },
    fancy: {
        id: 'fancy',
        icon: '🎨',
        labelKey: 'settings.quality.fancy',
        maxDpr: 1.5,
        antialias: true,
        shadows: true,
        shadowMapSize: 2048,
        shadowRadius: 2,
        volumetricClouds: true,
        weatherParticles: 3800,
        toneMapping: 'aces',
        exposure: 1.08,
        anisotropy: 4,
        rayTracing: false,
        rtBounces: 0,
        rtRenderScale: 1,
    },
    fabulous: {
        id: 'fabulous',
        icon: '✨',
        labelKey: 'settings.quality.fabulous',
        maxDpr: 2.0,
        antialias: true,
        shadows: true,
        shadowMapSize: 2048,
        shadowRadius: 2.5,
        volumetricClouds: true,
        weatherParticles: 6500,
        toneMapping: 'aces',
        exposure: 1.15,
        anisotropy: 8,
        rayTracing: false,
        rtBounces: 0,
        rtRenderScale: 1,
    },
    extreme: {
        id: 'extreme',
        icon: '💎',
        labelKey: 'settings.quality.extreme',
        maxDpr: 2.5,
        antialias: true,
        shadows: true,
        shadowMapSize: 4096,
        shadowRadius: 3.5,
        volumetricClouds: true,
        weatherParticles: 9000,
        toneMapping: 'aces',
        exposure: 1.22,
        anisotropy: 16,
        rayTracing: true,
        rtBounces: 4,
        rtRenderScale: 0.85,
    },
};

export function getGraphicsProfile(quality: GraphicsQuality): GraphicsProfileConfig {
    return GRAPHICS_PROFILES[quality] ?? GRAPHICS_PROFILES.fancy;
}
