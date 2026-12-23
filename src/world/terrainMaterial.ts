import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { attribute, cameraPosition, cos, modelPosition, normalWorld, positionWorld, positionGeometry, sin, texture, vec3 } from 'three/tsl';
import { globalTerrainUniforms } from '../core/constants';

const terrainMaterialCache = new WeakMap<THREE.Texture, {
    solid?: MeshStandardNodeMaterial;
    water?: MeshStandardNodeMaterial;
}>();

export function createTerrainMaterial(atlas: THREE.Texture, water = false): MeshStandardNodeMaterial {
    let cached = terrainMaterialCache.get(atlas);
    const cachedMaterial = water ? cached?.water : cached?.solid;
    if (cachedMaterial) return cachedMaterial;

    const material = new MeshStandardNodeMaterial({
        map: atlas,
        vertexColors: true,
        alphaTest: water ? 0 : 0.5,
        transparent: water,
        opacity: water ? 0.8 : 1,
        side: water ? THREE.DoubleSide : THREE.FrontSide,
        depthWrite: !water,
        roughness: water ? 0.1 : 0.9,
        metalness: water ? 0.1 : 0.05,
    });

    if (!water) {
        // BSL-inspired albedo-true indirect lighting + subtle grazing rim + atmospheric perspective:
        // - Upward faces catch warm golden daylight proportional to real block albedo.
        // - Shaded/side faces retain cool sapphire sky bounce for crisp volumetric depth.
        // - Grazing sun edges add subtle painterly vibrancy without washing out pixel art.
        // - Distant terrain melts softly into the bright horizon haze.
        const viewDir = cameraPosition.sub(positionWorld);
        const dist = viewDir.length();
        const viewNorm = viewDir.normalize();
        const rim = normalWorld.dot(viewNorm).abs().oneMinus().clamp(0, 1);
        const rimGlow = rim.mul(rim).mul(0.08);
        const aerialFactor = dist.sub(68).div(320).clamp(0, 0.36);
        const texRgb = texture(atlas).rgb;
        const upFactor = normalWorld.y.mul(0.5).add(0.5).clamp(0, 1);
        const sunSide = normalWorld.x.mul(0.35).add(normalWorld.z.mul(0.25)).add(0.5).clamp(0, 1);
        const warmKey = vec3(1.22, 1.09, 0.90).mul(upFactor.mul(0.65).add(sunSide.mul(0.35)));
        const coolFill = vec3(0.60, 0.82, 1.15).mul(upFactor.oneMinus().mul(0.62));
        const albedoBounce = texRgb.mul(warmKey.add(coolFill).add(vec3(rimGlow))).mul(globalTerrainUniforms.uAmbientFill.mul(1.22));
        const hazeColor = vec3(0.62, 0.81, 1.00);
        material.emissiveNode = albedoBounce.add(hazeColor.mul(aerialFactor));
    } else {
        // Shader-grade ocean water: vibrant turquoise-to-sapphire albedo tint, animated
        // dual-octave caustic shimmer, crisp Fresnel sky reflection, and sunlit grazing glint.
        const viewDirection = cameraPosition.sub(positionWorld).normalize();
        const fresnel = normalWorld.dot(viewDirection).abs().oneMinus().clamp(0, 1);
        const fresnelSq = fresnel.mul(fresnel);
        const texColor = texture(atlas).rgb;
        const t = globalTerrainUniforms.uTime;
        const c1 = sin(positionWorld.x.mul(1.9).add(t.mul(1.7)))
            .mul(cos(positionWorld.z.mul(1.6).sub(t.mul(1.3))));
        const c2 = sin(positionWorld.x.mul(3.4).sub(t.mul(2.1)))
            .mul(cos(positionWorld.z.mul(2.9).add(t.mul(1.9))));
        const caustics = c1.add(c2).mul(0.25).add(0.5);
        const glint = caustics.mul(caustics).mul(fresnelSq).mul(0.28);
        const deepWater = texColor.mul(vec3(0.14, 0.56, 0.96));
        const skySheen = vec3(0.38, 0.68, 0.98).mul(fresnelSq.mul(0.54));
        material.colorNode = deepWater.add(skySheen).add(vec3(glint));
        material.emissiveNode = vec3(0.05, 0.18, 0.30).mul(caustics.mul(0.45).add(fresnelSq.mul(0.38)));
    }

    const local = positionGeometry;
    const worldX = local.x.add(modelPosition.x);
    const worldZ = local.z.add(modelPosition.z);
    const flora = attribute('isFlora', 'float');
    const liquid = attribute('isLiquid', 'float');

    const swayX = sin(worldX.mul(2).add(local.y.mul(3)).add(globalTerrainUniforms.uTime.mul(2)))
        .mul(0.08).mul(flora);
    const swayZ = cos(worldZ.mul(2).add(local.y.mul(3)).add(globalTerrainUniforms.uTime.mul(2.4)))
        .mul(0.08).mul(flora);

    // Multi-octave water wave for more realistic appearance
    const wave1 = sin(worldX.mul(2).add(worldZ.mul(2)).add(globalTerrainUniforms.uTime.mul(1.5)))
        .mul(water ? 0.05 : 0);
    const wave2 = sin(worldX.mul(4.7).add(worldZ.mul(3.1)).add(globalTerrainUniforms.uTime.mul(2.3)))
        .mul(water ? 0.02 : 0);
    const wave = wave1.add(wave2).mul(liquid);

    // TSL node displacement replaces the former GLSL onBeforeCompile hook.
    material.positionNode = local.add(vec3(swayX, wave, swayZ));

    if (!cached) {
        cached = {};
        terrainMaterialCache.set(atlas, cached);
    }
    if (water) cached.water = material;
    else cached.solid = material;

    return material;
}
