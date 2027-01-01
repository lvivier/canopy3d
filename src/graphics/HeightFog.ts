import * as THREE from 'three';
import { SiteId, WeatherId } from '../types';
import {
  ATMOSPHERE_GLSL,
  atmosphere,
  ensureAtmosphereUniforms,
  syncAtmosphereUniforms,
} from './Atmosphere';

export interface HeightFogParams {
  density: number;
  falloff: number;
  baseY: number;
  sunAmount: number;
  fogColor: THREE.Color;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
}

const DEFAULT_PARAMS: HeightFogParams = {
  density: 0.008,
  falloff: 0.11,
  baseY: -1.35,
  sunAmount: 0.26,
  fogColor: new THREE.Color('#cde0d8'),
  sunDir: new THREE.Vector3(0.55, 0.5, -0.55).normalize(),
  sunColor: new THREE.Color('#fff4cf'),
};

const state: HeightFogParams = {
  density: DEFAULT_PARAMS.density,
  falloff: DEFAULT_PARAMS.falloff,
  baseY: DEFAULT_PARAMS.baseY,
  sunAmount: DEFAULT_PARAMS.sunAmount,
  fogColor: DEFAULT_PARAMS.fogColor.clone(),
  sunDir: DEFAULT_PARAMS.sunDir.clone(),
  sunColor: DEFAULT_PARAMS.sunColor.clone(),
};

let chunksInstalled = false;

/** Shared analytic height-fog integral. Custom sky, water, and particle shaders include this. */
export const HEIGHT_FOG_GLSL = /* glsl */ `
vec3 heightFogTint(vec3 fogColor, vec3 sunColor, vec3 viewDir, vec3 sunDir, float sunAmount) {
  float sunAlign = clamp(dot(normalize(viewDir), normalize(sunDir)), 0.0, 1.0);
  float glow = pow(sunAlign, 3.4) * sunAmount;
  return mix(fogColor, mix(fogColor, sunColor, 0.58), glow);
}

float heightFogLayer(vec3 camPos, vec3 worldPos, float falloff, float baseY) {
  float camH = camPos.y - baseY;
  float posH = worldPos.y - baseY;
  float b = max(falloff, 1e-4);
  float avg;
  if (abs(posH - camH) < 1e-3) {
    avg = exp(-b * camH);
  } else {
    avg = (exp(-b * camH) - exp(-b * posH)) / (b * (posH - camH));
  }
  // Compare against a yard-height reference so an elevated establishing camera
  // does not thicken the whole plate. Creek beds still pool; ridges thin.
  float ref = exp(-b * (1.7 - baseY));
  float frag = exp(-b * posH);
  float layer = mix(avg, frag, 0.62) / max(ref, 1e-3);
  return clamp(layer, 0.52, 1.55);
}

float heightFogOpticalDepth(vec3 camPos, vec3 worldPos, float density, float falloff, float baseY) {
  float dist = length(worldPos - camPos);
  float layer = heightFogLayer(camPos, worldPos, falloff, baseY);
  // Match Three.js FogExp2 at camera height, then thicken valleys and thin ridges.
  return density * density * dist * dist * layer;
}

float heightFogFactor(vec3 camPos, vec3 worldPos, float density, float falloff, float baseY) {
  return clamp(1.0 - exp(-heightFogOpticalDepth(camPos, worldPos, density, falloff, baseY)), 0.0, 1.0);
}

float heightFogSkyFactor(vec3 viewDir, float density, float falloff, float baseY, float camY) {
  float horizon = 1.0 - smoothstep(0.03, 0.34, viewDir.y);
  float dist = mix(48.0, 96.0, clamp(1.0 - viewDir.y, 0.0, 1.0));
  float od = density * density * dist * dist * horizon * 0.22;
  return clamp(1.0 - exp(-od), 0.0, 1.0) * horizon;
}
`;

function siteFalloff(site: SiteId): number {
  if (site === 'misty_creek') return 0.175;
  if (site === 'timber_ridge') return 0.142;
  if (site === 'kootenay_rockies') return 0.205;
  if (site === 'socotra_island') return 0.188;
  if (site === 'storm_bluff' || site === 'pacific_headland') return 0.118;
  return 0.108;
}

function weatherSunAmount(weather: WeatherId): number {
  if (weather === 'golden_hour') return 0.4;
  if (weather === 'sunny_morning') return 0.28;
  if (weather === 'misty_fog') return 0.16;
  if (weather === 'coastal_gale') return 0.14;
  return 0.12;
}

function weatherDensityBoost(weather: WeatherId): number {
  // Weather palettes already raise FogExp2 density. Keep that identity.
  void weather;
  return 1.0;
}

export function getHeightFogParams(): HeightFogParams {
  return state;
}

export function configureHeightFog(opts: {
  site: SiteId;
  weather: WeatherId;
  density: number;
  fogColor: THREE.Color | number;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
}): HeightFogParams {
  state.density = opts.density * weatherDensityBoost(opts.weather);
  state.falloff = siteFalloff(opts.site);
  state.baseY = opts.site === 'misty_creek' ? -1.55 : -1.35;
  state.sunAmount = weatherSunAmount(opts.weather);
  if (typeof opts.fogColor === 'number') state.fogColor.setHex(opts.fogColor);
  else state.fogColor.copy(opts.fogColor);
  state.sunDir.copy(opts.sunDir).normalize();
  state.sunColor.copy(opts.sunColor);
  installHeightFogChunks();
  return state;
}

/** Density Three.js FogExp2 should carry after weather lift. */
export function heightFogSceneDensity(density: number, weather: WeatherId): number {
  return density * weatherDensityBoost(weather);
}

function fogParsVertex(): string {
  return /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogWorldPos;
#endif
`;
}

function fogVertex(): string {
  return /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vec4 fogWorldPos4 = vec4(transformed, 1.0);
	#ifdef USE_BATCHING
		fogWorldPos4 = batchingMatrix * fogWorldPos4;
	#endif
	#ifdef USE_INSTANCING
		fogWorldPos4 = instanceMatrix * fogWorldPos4;
	#endif
	vFogWorldPos = (modelMatrix * fogWorldPos4).xyz;
#endif
`;
}

function fogParsFragment(): string {
  return /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogWorldPos;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
	uniform float fogHeightFalloff;
	uniform float fogHeightBase;
	uniform vec3 fogSunDir;
	uniform vec3 fogSunColor;
	uniform float fogSunAmount;
	${HEIGHT_FOG_GLSL}
	${ATMOSPHERE_GLSL}
#endif
`;
}

function fogFragment(): string {
  return /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = heightFogFactor(cameraPosition, vFogWorldPos, fogDensity, fogHeightFalloff, fogHeightBase);
		vec3 fogTint = heightFogTint(fogColor, fogSunColor, vFogWorldPos - cameraPosition, fogSunDir, fogSunAmount);
		float distFog = length(vFogWorldPos - cameraPosition);
		float farW = smoothstep(62.0, 128.0, distFog);
		float nearFog = fogFactor * (uAerialEnable > 0.5 ? (1.0 - farW * 0.82) : 1.0);
		gl_FragColor.rgb = mix(gl_FragColor.rgb, fogTint, nearFog);
		gl_FragColor.rgb = applyAerialPerspective(gl_FragColor.rgb, cameraPosition, vFogWorldPos);
		gl_FragColor.rgb *= cloudShadowAt(vFogWorldPos);
	#else
		float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
		gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
	#endif
#endif
`;
}

function heightFogUniformDefs(): Record<string, THREE.IUniform> {
  return {
    fogHeightFalloff: { value: state.falloff },
    fogHeightBase: { value: state.baseY },
    fogSunDir: { value: state.sunDir.clone() },
    fogSunColor: { value: state.sunColor.clone() },
    fogSunAmount: { value: state.sunAmount },
  };
}

function ensureFogUniformDefs(target: Record<string, THREE.IUniform> | undefined): void {
  if (!target) return;
  const defs = heightFogUniformDefs();
  for (const [key, uniform] of Object.entries(defs)) {
    if (!target[key]) target[key] = { value: uniform.value instanceof THREE.Vector3 || uniform.value instanceof THREE.Color ? uniform.value.clone() : uniform.value };
  }
}

export function installHeightFogChunks(): void {
  THREE.ShaderChunk.fog_pars_vertex = fogParsVertex();
  THREE.ShaderChunk.fog_vertex = fogVertex();
  THREE.ShaderChunk.fog_pars_fragment = fogParsFragment();
  THREE.ShaderChunk.fog_fragment = fogFragment();

  const fogLib = THREE.UniformsLib.fog as Record<string, THREE.IUniform>;
  ensureFogUniformDefs(fogLib);
  ensureAtmosphereUniforms(fogLib);
  fogLib.fogHeightFalloff.value = state.falloff;
  fogLib.fogHeightBase.value = state.baseY;
  fogLib.fogSunAmount.value = state.sunAmount;
  (fogLib.fogSunDir.value as THREE.Vector3).copy(state.sunDir);
  (fogLib.fogSunColor.value as THREE.Color).copy(state.sunColor);

  for (const lib of Object.values(THREE.ShaderLib)) {
    ensureFogUniformDefs(lib.uniforms as Record<string, THREE.IUniform>);
    ensureAtmosphereUniforms(lib.uniforms as Record<string, THREE.IUniform>);
  }
  chunksInstalled = true;
}

function applyFogUniforms(uniforms: Record<string, THREE.IUniform> | undefined): void {
  if (!uniforms || !chunksInstalled) return;
  if (uniforms.fogHeightFalloff) uniforms.fogHeightFalloff.value = state.falloff;
  if (uniforms.fogHeightBase) uniforms.fogHeightBase.value = state.baseY;
  if (uniforms.fogSunAmount) uniforms.fogSunAmount.value = state.sunAmount;
  if (uniforms.fogSunDir?.value instanceof THREE.Vector3) uniforms.fogSunDir.value.copy(state.sunDir);
  if (uniforms.fogSunColor?.value instanceof THREE.Color) uniforms.fogSunColor.value.copy(state.sunColor);
  syncAtmosphereUniforms(uniforms);
}

/** Three.js uploads FogExp2 density/color. Height-fog extras ride along on compiled programs. */
export function syncHeightFogMaterials(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
  if (!chunksInstalled) installHeightFogChunks();
  scene.traverse((obj) => {
    const drawable = obj as THREE.Mesh;
    if (!drawable.material) return;
    const mats = Array.isArray(drawable.material) ? drawable.material : [drawable.material];
    for (const mat of mats) {
      const props = renderer.properties.get(mat) as {
        uniforms?: Record<string, THREE.IUniform>;
        programs?: Map<string, { uniforms?: Record<string, THREE.IUniform> }>;
        currentProgram?: { uniforms?: Record<string, THREE.IUniform> };
      };
      applyFogUniforms(props.uniforms);
      applyFogUniforms(props.currentProgram?.uniforms);
      if (props.programs) {
        for (const program of props.programs.values()) applyFogUniforms(program.uniforms);
      }
    }
  });
}

export function heightFogCustomUniforms(): Record<string, THREE.IUniform> {
  const uniforms: Record<string, THREE.IUniform> = {
    uFogFalloff: { value: state.falloff },
    uFogBase: { value: state.baseY },
    uFogSunAmount: { value: state.sunAmount },
    uFogSunDir: { value: state.sunDir.clone() },
    uFogSunColor: { value: state.sunColor.clone() },
  };
  ensureAtmosphereUniforms(uniforms);
  return uniforms;
}

export function syncHeightFogCustomUniforms(uniforms: Record<string, THREE.IUniform>): void {
  if (uniforms.uFogFalloff) uniforms.uFogFalloff.value = state.falloff;
  if (uniforms.uFogBase) uniforms.uFogBase.value = state.baseY;
  if (uniforms.uFogSunAmount) uniforms.uFogSunAmount.value = state.sunAmount;
  if (uniforms.uFogSunDir?.value instanceof THREE.Vector3) {
    (uniforms.uFogSunDir.value as THREE.Vector3).copy(state.sunDir);
  }
  if (uniforms.uFogSunColor?.value instanceof THREE.Color) {
    (uniforms.uFogSunColor.value as THREE.Color).copy(state.sunColor);
  }
  syncAtmosphereUniforms(uniforms);
}

export function heightFogAerialEnabled(): boolean {
  return atmosphere.enabled;
}
