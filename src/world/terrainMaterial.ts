import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { attribute, cameraPosition, cos, mix, modelPosition, normalWorld, positionWorld, positionGeometry, sin, texture, vec3 } from 'three/tsl';
import { globalTerrainUniforms } from '../core/constants';
import { getAtlasNormalTexture, getAtlasRoughnessTexture } from '../core/textures';
import { isWebGL2NativeBackend } from '../core/rendererMode';

const terrainMaterialCache = new WeakMap<THREE.Texture, {
    solid?: THREE.Material;
    water?: THREE.Material;
    backend?: 'webgpu' | 'webgl2';
}>();

export function createTerrainMaterial(atlas: THREE.Texture, water = false): any {
    const backend = isWebGL2NativeBackend() ? 'webgl2' : 'webgpu';
    let cached = terrainMaterialCache.get(atlas);
    if (cached && cached.backend !== backend) {
        cached = undefined;
    }
    const cachedMaterial = water ? cached?.water : cached?.solid;
    if (cachedMaterial) return cachedMaterial;

    // Fast native WebGL2 backend (classic Three.js PBR + normal/roughness maps + Vertex AO)
    if (backend === 'webgl2') {
        const material = new THREE.MeshStandardMaterial({
            map: atlas,
            ...(water ? {} : {
                normalMap: getAtlasNormalTexture(),
                normalScale: new THREE.Vector2(0.55, 0.55),
                roughnessMap: getAtlasRoughnessTexture(),
            }),
            vertexColors: true,
            alphaTest: water ? 0 : 0.5,
            transparent: water,
            opacity: water ? 0.62 : 1,
            color: water ? new THREE.Color('#2888e0') : new THREE.Color('#ffffff'),
            side: water ? THREE.DoubleSide : THREE.FrontSide,
            depthWrite: !water,
            roughness: water ? 0.08 : 1.0,
            metalness: water ? 0.18 : 0.04,
        });
        if (!cached) {
            cached = { backend };
            terrainMaterialCache.set(atlas, cached);
        }
        if (water) cached.water = material;
        else cached.solid = material;
        return material;
    }

    const material = new MeshStandardNodeMaterial({
        map: atlas,
        ...(water ? {} : {
            normalMap: getAtlasNormalTexture(),
            normalScale: new THREE.Vector2(0.55, 0.55),
            roughnessMap: getAtlasRoughnessTexture(),
        }),
        vertexColors: true,
        alphaTest: water ? 0 : 0.5,
        transparent: water,
        opacity: water ? 0.62 : 1,
        side: water ? THREE.DoubleSide : THREE.FrontSide,
        depthWrite: !water,
        roughness: water ? 0.06 : 1.0,
        metalness: water ? 0.15 : 0.05,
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
        // Push atmospheric perspective much further back so midground mountains stay crisp & contrasty
        const aerialFactor = dist.sub(160).div(420).clamp(0, 0.22);
        const texRgb = texture(atlas).rgb;
        const upFactor = normalWorld.y.mul(0.5).add(0.5).clamp(0, 1);
        const sunSide = normalWorld.x.mul(0.35).add(normalWorld.z.mul(0.25)).add(0.5).clamp(0, 1);
        const warmKey = vec3(1.22, 1.08, 0.88).mul(upFactor.mul(0.65).add(sunSide.mul(0.35)));
        const coolFill = vec3(0.56, 0.78, 1.15).mul(upFactor.oneMinus().mul(0.58));
        const vertexAO = attribute('color', 'vec3');
        const albedoBounce = texRgb
            .mul(vertexAO)
            .mul(warmKey.add(coolFill).add(vec3(rimGlow)))
            .mul(globalTerrainUniforms.uAmbientFill.mul(1.05));
        const hazeColor = vec3(0.66, 0.82, 0.97);
        material.emissiveNode = albedoBounce.add(hazeColor.mul(aerialFactor));
    } else {
        // Shader-grade ocean water: translucent turquoise body when looking down,
        // rich sapphire-sky Fresnel reflection at grazing angles, and crisp animated caustics.
        const viewDirection = cameraPosition.sub(positionWorld).normalize();
        const ndotv = normalWorld.dot(viewDirection).abs().clamp(0, 1);
        const fresnel = ndotv.oneMinus().clamp(0, 1);
        const fresnelSq = fresnel.mul(fresnel);
        const fresnelCube = fresnelSq.mul(fresnel);
        const texColor = texture(atlas).rgb;
        const t = globalTerrainUniforms.uTime;
        const c1 = sin(positionWorld.x.mul(1.9).add(t.mul(1.7)))
            .mul(cos(positionWorld.z.mul(1.6).sub(t.mul(1.3))));
        const c2 = sin(positionWorld.x.mul(3.4).sub(t.mul(2.1)))
            .mul(cos(positionWorld.z.mul(2.9).add(t.mul(1.9))));
        const caustics = c1.add(c2).mul(0.25).add(0.5);
        const glint = caustics.mul(caustics).mul(fresnelSq).mul(0.38);
        const deepWater = texColor.mul(vec3(0.06, 0.42, 0.82));
        const skySheen = vec3(0.42, 0.72, 0.99).mul(fresnelCube.mul(0.78).add(fresnelSq.mul(0.18)));
        material.colorNode = deepWater.add(skySheen).add(vec3(glint));
        material.emissiveNode = vec3(0.03, 0.14, 0.28).mul(caustics.mul(0.42).add(fresnelSq.mul(0.48)));
        // Translucent shallow/top-down view, reflective opaque-ish grazing angle
        material.opacityNode = mix(0.46, 0.90, fresnelSq);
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
        cached = { backend };
        terrainMaterialCache.set(atlas, cached);
    }
    if (water) cached.water = material;
    else cached.solid = material;

    return material;
}
