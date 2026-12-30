import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { float, mix, positionLocal, smoothstep as tslSmoothstep, uniform } from 'three/tsl';
import useGameStore from '../store/gameStore';
import { globalTerrainUniforms } from '../core/constants';
import { getGraphicsProfile } from '../core/graphicsProfiles';
import { isWebGL2NativeBackend } from '../core/rendererMode';

const CYCLE_SECONDS = 20 * 60;
const SKY_RADIUS = 500;

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
}

function Starfield({ count, radius, depth, saturation, size, speed }: {
    count: number;
    radius: number;
    depth: number;
    saturation: number;
    size: number;
    speed: number;
}) {
    const pointsRef = useRef<THREE.Points>(null);
    const { geometry, material } = useMemo(() => {
        const positions = new Float32Array(count * 3);
        const colors = new Float32Array(count * 3);
        const geometry = new THREE.BufferGeometry();
        const color = new THREE.Color();
        let seed = count * 31 + Math.round(radius);
        const random = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 0x100000000;
        };

        for (let i = 0; i < count; i++) {
            const y = random() * 2 - 1;
            const ring = Math.sqrt(1 - y * y);
            const angle = random() * Math.PI * 2;
            const distance = radius + random() * depth;
            const offset = i * 3;
            positions[offset] = Math.cos(angle) * ring * distance;
            positions[offset + 1] = y * distance;
            positions[offset + 2] = Math.sin(angle) * ring * distance;
            color.setHSL(i / count, saturation, 0.9);
            color.toArray(colors, offset);
        }

        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const material = new THREE.PointsMaterial({
            size,
            vertexColors: true,
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            toneMapped: false,
        });
        return { geometry, material };
    }, [count, depth, radius, saturation, size]);

    useFrame(({ camera }, delta) => {
        if (!pointsRef.current) return;
        pointsRef.current.position.copy(camera.position);
        pointsRef.current.rotation.y += delta * speed * 0.01;
    });

    return <points ref={pointsRef} geometry={geometry} material={material} frustumCulled={false} />;
}

const DayNightCycle: React.FC = () => {
    const graphics = useGameStore((s) => s.settings.graphics);
    const renderDist = useGameStore((s) => s.settings.renderDistance);
    const brightness = useGameStore((s) => s.settings.brightness || 0.5);
    const currentDim = useGameStore((s) => s.dimension);
    const brightnessMultiplier = 0.95 + brightness * 1.6;
    const profile = getGraphicsProfile(graphics);
    const useShadows = profile.shadows;
    const shadowMapSize = profile.shadowMapSize || 2048;

    const dirLightRef = useRef<THREE.DirectionalLight>(null);
    const ambLightRef = useRef<THREE.AmbientLight>(null);
    const hemiRef = useRef<THREE.HemisphereLight>(null);
    const shadowFrustumRef = useRef(0);
    const { scene, camera, gl } = useThree();
    const skyRef = useRef<THREE.Mesh>(null);
    const sunRef = useRef<THREE.Mesh>(null);
    const sunHaloRef = useRef<THREE.Mesh>(null);
    const sunCoronaRef = useRef<THREE.Mesh>(null);
    const moonRef = useRef<THREE.Mesh>(null);
    const moonHaloRef = useRef<THREE.Mesh>(null);
    const celestialGeometry = useMemo(() => new THREE.SphereGeometry(8, 24, 16), []);
    const sunHaloGeometry = useMemo(() => new THREE.SphereGeometry(22, 16, 12), []);
    const sunCoronaGeometry = useMemo(() => new THREE.SphereGeometry(52, 16, 12), []);
    const moonHaloGeometry = useMemo(() => new THREE.SphereGeometry(18, 16, 12), []);
    const sunMaterial = useMemo(() => new THREE.MeshBasicMaterial({
        color: '#fff6db',
        toneMapped: false,
        fog: false,
    }), []);
    const sunHaloMaterial = useMemo(() => new THREE.MeshBasicMaterial({
        color: '#ffdf9e',
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
    }), []);
    const sunCoronaMaterial = useMemo(() => new THREE.MeshBasicMaterial({
        color: '#ffd080',
        transparent: true,
        opacity: 0.09,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
    }), []);
    const moonMaterial = useMemo(() => new THREE.MeshBasicMaterial({
        color: '#c6d9ff',
        toneMapped: false,
        fog: false,
    }), []);
    const moonHaloMaterial = useMemo(() => new THREE.MeshBasicMaterial({
        color: '#9dbcf0',
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
    }), []);
    const skyGeometry = useMemo(() => new THREE.SphereGeometry(SKY_RADIUS, 24, 16), []);
    const skyUniforms = useMemo(() => ({
        zenith: uniform(new THREE.Color('#4a86d4')),
        horizon: uniform(new THREE.Color('#a4cbef')),
    }), []);
    const skyMaterial = useMemo(() => {
        if (isWebGL2NativeBackend()) {
            return new THREE.MeshBasicMaterial({
                color: '#7db4ec',
                side: THREE.BackSide,
                depthWrite: false,
                fog: false,
                toneMapped: false,
            });
        }
        const mat = new MeshBasicNodeMaterial({
            side: THREE.BackSide,
            depthWrite: false,
            fog: false,
            toneMapped: false,
        });
        // Per-pixel GPU atmospheric Rayleigh gradient (zero CPU vertex-color loops).
        const h = positionLocal.y.div(float(SKY_RADIUS));
        const gradient = tslSmoothstep(float(-0.12), float(0.68), h);
        mat.colorNode = mix(skyUniforms.horizon, skyUniforms.zenith, gradient);
        return mat;
    }, [skyUniforms]);

    useEffect(() => () => {
        celestialGeometry.dispose();
        sunHaloGeometry.dispose();
        sunCoronaGeometry.dispose();
        sunMaterial.dispose();
        sunHaloMaterial.dispose();
        sunCoronaMaterial.dispose();
        moonHaloGeometry.dispose();
        moonMaterial.dispose();
        moonHaloMaterial.dispose();
        skyGeometry.dispose();
        skyMaterial.dispose();
    }, [celestialGeometry, sunHaloGeometry, sunCoronaGeometry, moonHaloGeometry, sunMaterial, sunHaloMaterial, sunCoronaMaterial, moonMaterial, moonHaloMaterial, skyGeometry, skyMaterial]);

    const timeRef = useRef(useGameStore.getState().dayTime);
    const lastStoreUpdate = useRef(0);
    const nightStarsRef = useRef<THREE.Group>(null);
    const lastSkySignatureRef = useRef('');

    const sunColors = useMemo(() => ({
        day: new THREE.Color('#ffe5b8'),
        dawn: new THREE.Color('#ff8e3c'),
        moonlight: new THREE.Color('#8ba3cc'),
    }), []);

    const skyColors = useMemo(() => ({
        day: new THREE.Color('#4a86d4'),
        dawn: new THREE.Color('#d97a46'),
        night: new THREE.Color('#0c1424'),
        storm: new THREE.Color('#4a515d'),
    }), []);
    const colorScratch = useMemo(() => ({
        base: new THREE.Color(),
        warm: new THREE.Color(),
        fog: new THREE.Color(),
        zenith: new THREE.Color(),
        horizon: new THREE.Color(),
        vertex: new THREE.Color(),
    }), []);

    const weather = useGameStore((s) => s.weather);
    const weatherIntensity = useGameStore((s) => s.weatherIntensity);

    useFrame((_, delta) => {
        if (skyRef.current) skyRef.current.position.copy(camera.position);
        const safeDelta = Math.min(delta, 0.1);
        timeRef.current = (timeRef.current + safeDelta / CYCLE_SECONDS) % 1;
        const t = timeRef.current;

        lastStoreUpdate.current += safeDelta;
        if (lastStoreUpdate.current > 0.1) {
            lastStoreUpdate.current = 0;
            const state = useGameStore.getState();
            const isClient = state.isMultiplayer && (window as any).isMPClient;

            if (isClient) {
                // Clients just follow the store
                timeRef.current = state.dayTime;
            } else {
                // Host or Single Player advances time and updates store
                const storeTime = state.dayTime;
                // Use a small epsilon to detect manual jumps (like /time set)
                if (Math.abs(t - storeTime) > 0.02) {
                    timeRef.current = storeTime;
                } else {
                    state.setDayTime(t);
                }
            }
        }

        const angle = t * Math.PI * 2;
        const sunX = Math.cos(angle) * 150;
        const sunY = Math.sin(angle) * 150;
        const sunZ = Math.sin(angle + Math.PI * 0.5) * 150;

        const isOverworld = currentDim === 'overworld';
        const skyDistance = SKY_RADIUS * 0.82;
        const playerPos = useGameStore.getState().playerPos;
        if (sunRef.current) {
            sunRef.current.position.set(
                playerPos[0] + Math.cos(angle) * skyDistance,
                playerPos[1] + Math.sin(angle) * skyDistance,
                playerPos[2] + Math.sin(angle + Math.PI * 0.5) * skyDistance,
            );
            sunRef.current.visible = isOverworld && sunY > -15;
            if (sunHaloRef.current) {
                sunHaloRef.current.position.copy(sunRef.current.position);
                sunHaloRef.current.visible = sunRef.current.visible;
            }
            if (sunCoronaRef.current) {
                sunCoronaRef.current.position.copy(sunRef.current.position);
                sunCoronaRef.current.visible = sunRef.current.visible;
            }
        }
        if (moonRef.current) {
            moonRef.current.position.set(
                playerPos[0] - Math.cos(angle) * skyDistance,
                playerPos[1] - Math.sin(angle) * skyDistance,
                playerPos[2] - Math.sin(angle + Math.PI * 0.5) * skyDistance,
            );
            moonRef.current.visible = isOverworld && sunY < 15;
            if (moonHaloRef.current) {
                moonHaloRef.current.position.copy(moonRef.current.position);
                moonHaloRef.current.visible = moonRef.current.visible;
            }
        }

        const sunHeight = Math.sin(angle);
        const daylight = smoothstep(-0.1, 0.12, sunHeight);
        const baseExposure = profile.exposure;
        const lowLightBoost = currentDim === 'overworld' ? (1 - daylight) * 0.32 : 0.18;
        gl.toneMappingExposure = baseExposure + lowLightBoost;
        const ambientFill = currentDim === 'overworld'
            ? lerp(0.11, 0.015, daylight)
            : currentDim === 'nether' ? 0.07 : 0.09;
        globalTerrainUniforms.uAmbientFill.value = ambientFill * (0.7 + brightness * 0.6);
        const isNight = daylight < 0.08;
        if (nightStarsRef.current) {
            nightStarsRef.current.visible = isNight && isOverworld;
        }
        const dawnFactor = Math.max(0, 1 - Math.abs(t - 0.25) / 0.12);
        const duskFactor = Math.max(0, 1 - Math.abs(t - 0.75) / 0.12);
        const twilight = Math.max(dawnFactor, duskFactor);

        if (dirLightRef.current) {
            const playerPos = useGameStore.getState().playerPos;
            const px = playerPos[0];
            const py = playerPos[1];
            const pz = playerPos[2];

            const shadowFrustum = Math.min(220, Math.max(96, renderDist * 14));
            const shadowTexel = (shadowFrustum * 2) / shadowMapSize;
            const snappedX = Math.round((px + sunX) / shadowTexel) * shadowTexel;
            const snappedZ = Math.round((pz + sunZ) / shadowTexel) * shadowTexel;

            dirLightRef.current.position.set(snappedX, Math.max(py + 12, py + sunY), snappedZ);
            dirLightRef.current.target.position.set(px, py - 10, pz);
            dirLightRef.current.target.updateMatrixWorld();
            dirLightRef.current.castShadow = useShadows && daylight > 0.08 && isOverworld;
            dirLightRef.current.visible = isOverworld;

            if (useShadows) {
                const shadow = dirLightRef.current.shadow;
                if (shadow.mapSize.x !== shadowMapSize || shadow.mapSize.y !== shadowMapSize) {
                    shadow.mapSize.set(shadowMapSize, shadowMapSize);
                    shadow.needsUpdate = true;
                }
                if (shadowFrustumRef.current !== shadowFrustum) {
                    const cam = shadow.camera as THREE.OrthographicCamera;
                    cam.left = -shadowFrustum;
                    cam.right = shadowFrustum;
                    cam.top = shadowFrustum;
                    cam.bottom = -shadowFrustum;
                    cam.near = 1;
                    cam.far = 520;
                    cam.updateProjectionMatrix();
                    shadowFrustumRef.current = shadowFrustum;
                    shadow.needsUpdate = true;
                }
            }

            colorScratch.base.copy(sunColors.moonlight).lerp(sunColors.day, daylight);
            colorScratch.warm.copy(colorScratch.base).lerp(sunColors.dawn, twilight * 0.6);
            dirLightRef.current.color.copy(colorScratch.warm);
            const weatherFactor = 1.0 - (weatherIntensity * 0.45);
            const sunIntensity = lerp(0.18, 2.2, daylight) + twilight * 0.35;
            dirLightRef.current.intensity = sunIntensity * weatherFactor * (0.8 + brightness * 0.4);
        }

        if (ambLightRef.current) {
            if (currentDim === 'nether') {
                ambLightRef.current.intensity = 0.8 * brightnessMultiplier;
                ambLightRef.current.color.set('#a45b40');
            } else if (currentDim === 'end') {
                ambLightRef.current.intensity = 0.65 * brightnessMultiplier;
                ambLightRef.current.color.set('#82739d');
            } else {
                // Cool, restrained shadow ambient so sunlit warm faces pop dramatically
                ambLightRef.current.intensity = lerp(0.16, 0.14, daylight) * (0.7 + brightness * 0.6);
                ambLightRef.current.color.set('#8db8ff');
            }
        }

        if (hemiRef.current) {
            if (currentDim === 'nether') {
                hemiRef.current.color.set('#b36e48');
                hemiRef.current.groundColor.set('#4d2019');
                hemiRef.current.intensity = 0.12 * brightnessMultiplier;
            } else if (currentDim === 'end') {
                hemiRef.current.color.set('#9a82b4');
                hemiRef.current.groundColor.set('#34253e');
                hemiRef.current.intensity = 0.1 * brightnessMultiplier;
            } else {
                hemiRef.current.color.set('#8db8ff');
                hemiRef.current.groundColor.set('#3c4a38');
                hemiRef.current.intensity = lerp(0.28, 0.46, daylight) * (0.7 + brightness * 0.6);
            }
        }

        const isUnderwater = useGameStore.getState().isUnderwater;
        if (scene.fog && scene.fog instanceof THREE.Fog && currentDim === 'overworld') {
            if (isUnderwater) {
                scene.fog.color.set('#0e3c6b');
                scene.fog.near = 1;
                scene.fog.far = 36;
            } else {
                // Match horizon fog exactly to the rendered sky horizon gradient
                colorScratch.horizon.copy(skyColors.night)
                    .lerp(skyColors.day, daylight)
                    .lerp(colorScratch.vertex.set('#a8d0f5'), daylight * 0.55)
                    .lerp(skyColors.dawn, twilight * 0.5);

                if (weather !== 'clear') {
                    colorScratch.horizon.lerp(skyColors.storm, weatherIntensity);
                }
                scene.fog.color.copy(colorScratch.horizon);

                const maxFog = renderDist * 16;
                scene.fog.near = lerp(maxFog * 0.55, maxFog * 0.68, daylight);
                scene.fog.far = maxFog * 1.05;
            }
        }

        if (lastStoreUpdate.current === 0 && currentDim === 'overworld') {
            const skySig = `${daylight.toFixed(2)}:${twilight.toFixed(2)}:${weather}:${weatherIntensity.toFixed(2)}`;
            if (skySig !== lastSkySignatureRef.current) {
                lastSkySignatureRef.current = skySig;
                colorScratch.zenith.copy(skyColors.night).lerp(skyColors.day, daylight);
                colorScratch.horizon.copy(colorScratch.zenith)
                    .lerp(colorScratch.vertex.set('#a8d0f5'), daylight * 0.55)
                    .lerp(skyColors.dawn, twilight * 0.6);
                if (weather !== 'clear') colorScratch.horizon.lerp(skyColors.storm, weatherIntensity);
                skyUniforms.zenith.value.copy(colorScratch.zenith);
                skyUniforms.horizon.value.copy(colorScratch.horizon);
            }
        }

    });

    const angle = timeRef.current * Math.PI * 2;
    const sunX = Math.cos(angle) * 150;
    const sunY = Math.sin(angle) * 150;
    const sunZ = Math.sin(angle + Math.PI * 0.5) * 150;
    const initialShadowFrustum = Math.min(220, Math.max(96, renderDist * 14));

    return (
        <>
            {currentDim === 'overworld' && (
                <mesh ref={skyRef} geometry={skyGeometry} material={skyMaterial} frustumCulled={false} renderOrder={-1000} />
            )}
            {currentDim === 'overworld' && (
                <>
                    <mesh ref={sunRef} geometry={celestialGeometry} material={sunMaterial} frustumCulled={false} />
                    <mesh ref={sunHaloRef} geometry={sunHaloGeometry} material={sunHaloMaterial} frustumCulled={false} />
                    <mesh ref={sunCoronaRef} geometry={sunCoronaGeometry} material={sunCoronaMaterial} frustumCulled={false} />
                    <mesh ref={moonRef} geometry={celestialGeometry} material={moonMaterial} frustumCulled={false} />
                    <mesh ref={moonHaloRef} geometry={moonHaloGeometry} material={moonHaloMaterial} frustumCulled={false} />
                </>
            )}
            <group ref={nightStarsRef} visible={false}>
                <Starfield radius={300} depth={50} count={7000} size={2.2} saturation={0} speed={1} />
            </group>
            {currentDim === 'end' && <Starfield radius={300} depth={50} count={1000} size={1.6} saturation={1} speed={0.2} />}
            <ambientLight ref={ambLightRef} intensity={0.5} />
            <directionalLight
                ref={dirLightRef}
                position={[sunX, sunY, sunZ]}
                intensity={0.8}
                castShadow={useShadows}
                shadow-bias={-0.00035}
                shadow-normalBias={0.045}
                shadow-radius={profile.shadowRadius || 2}
                shadow-mapSize={[shadowMapSize, shadowMapSize]}
            >
                <orthographicCamera attach="shadow-camera" args={[-initialShadowFrustum, initialShadowFrustum, initialShadowFrustum, -initialShadowFrustum, 1, 520]} />
            </directionalLight>
            <hemisphereLight ref={hemiRef} args={['#aaccff', '#443322', 0.2]} />
        </>
    );
};

export default DayNightCycle;
