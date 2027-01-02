import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SiteId, WeatherId } from '../types';

/** Earth-scale Hillaire atmosphere, in meters. The yard sits on the ground plane. */
export const ATMOSPHERE_BOTTOM_RADIUS = 6360000;
export const ATMOSPHERE_TOP_RADIUS = 6460000;

const TRANSMITTANCE_W = 256;
const TRANSMITTANCE_H = 64;
const MULTISCATTER_SIZE = 32;
const SKY_VIEW_W = 192;
const SKY_VIEW_H = 108;

export interface AtmosphereWeatherParams {
  mieScale: number;
  rayleighScale: number;
  skyExposure: number;
  aerialStrength: number;
  weatherTint: THREE.Color;
  weatherMix: number;
  cloudCover: number;
  cloudType: number;
  cloudDensity: number;
  cloudShadow: number;
}

const WEATHER_ATMOSPHERE: Record<WeatherId, AtmosphereWeatherParams> = {
  sunny_morning: {
    mieScale: 1.0,
    rayleighScale: 1.0,
    skyExposure: 7.2,
    aerialStrength: 1.0,
    weatherTint: new THREE.Color('#d8e9df'),
    weatherMix: 0.04,
    cloudCover: 0.34,
    cloudType: 0.78,
    cloudDensity: 0.72,
    cloudShadow: 0.62,
  },
  golden_hour: {
    mieScale: 1.22,
    rayleighScale: 1.04,
    skyExposure: 7.6,
    aerialStrength: 1.32,
    weatherTint: new THREE.Color('#ebc192'),
    weatherMix: 0.08,
    cloudCover: 0.4,
    cloudType: 0.7,
    cloudDensity: 0.7,
    cloudShadow: 0.38,
  },
  misty_fog: {
    mieScale: 3.4,
    rayleighScale: 0.92,
    skyExposure: 6.4,
    aerialStrength: 0.72,
    weatherTint: new THREE.Color('#c7d5d2'),
    weatherMix: 0.28,
    cloudCover: 0.88,
    cloudType: 0.28,
    cloudDensity: 1.42,
    cloudShadow: 0.22,
  },
  light_rain: {
    mieScale: 4.1,
    rayleighScale: 0.86,
    skyExposure: 5.6,
    aerialStrength: 0.64,
    weatherTint: new THREE.Color('#94a8a9'),
    weatherMix: 0.34,
    cloudCover: 0.94,
    cloudType: 0.18,
    cloudDensity: 1.58,
    cloudShadow: 0.18,
  },
  coastal_gale: {
    mieScale: 3.6,
    rayleighScale: 0.9,
    skyExposure: 5.9,
    aerialStrength: 0.7,
    weatherTint: new THREE.Color('#9eb1b5'),
    weatherMix: 0.3,
    cloudCover: 0.84,
    cloudType: 0.22,
    cloudDensity: 1.2,
    cloudShadow: 0.2,
  },
};

export function atmosphereWeatherParams(weather: WeatherId, site: SiteId): AtmosphereWeatherParams {
  const base = WEATHER_ATMOSPHERE[weather];
  const params: AtmosphereWeatherParams = {
    ...base,
    weatherTint: base.weatherTint.clone(),
  };
  if (site === 'kootenay_rockies') {
    params.mieScale *= 0.72;
    params.aerialStrength *= 0.82;
    params.cloudCover *= weather === 'sunny_morning' ? 0.7 : 0.9;
  } else if (site === 'socotra_island') {
    params.mieScale *= 0.62;
    params.rayleighScale *= 1.06;
    params.aerialStrength *= 0.7;
    params.cloudCover *= weather === 'sunny_morning' ? 0.42 : 0.85;
    params.weatherMix *= 0.55;
  }
  return params;
}

const ATMOSPHERE_COMMON_GLSL = /* glsl */ `
const float ATM_PI = 3.14159265;
const float ATM_BOTTOM = 6360000.0;
const float ATM_TOP = 6460000.0;
const vec3 ATM_RAYLEIGH = vec3(5.802e-6, 13.558e-6, 33.1e-6);
const float ATM_MIE = 3.996e-6;
const float ATM_MIE_EXT = 4.4e-6;
const vec3 ATM_OZONE = vec3(0.650e-6, 1.881e-6, 0.085e-6);
const float ATM_HR = 8000.0;
const float ATM_HM = 1200.0;

uniform float uMieScale;
uniform float uRayleighScale;

float atmRaySphere(vec3 origin, vec3 dir, float radius) {
  float b = dot(origin, dir);
  float c = dot(origin, origin) - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0) return -1.0;
  float s = sqrt(disc);
  float t0 = -b - s;
  float t1 = -b + s;
  if (t1 < 0.0) return -1.0;
  return t0 >= 0.0 ? t0 : t1;
}

vec3 atmPlanetPos(vec3 scenePos) {
  return vec3(scenePos.x, scenePos.y + ATM_BOTTOM, scenePos.z);
}

void atmMedium(float height, out vec3 rayleigh, out float mie, out vec3 extinction) {
  float h = max(height, 0.0);
  float densR = exp(-h / ATM_HR) * uRayleighScale;
  float densM = exp(-h / ATM_HM) * uMieScale;
  float ozone = max(0.0, 1.0 - abs(h - 25000.0) / 15000.0);
  rayleigh = ATM_RAYLEIGH * densR;
  mie = ATM_MIE * densM;
  vec3 mieExt = vec3(ATM_MIE_EXT * densM);
  extinction = rayleigh + mieExt + ATM_OZONE * ozone;
}

float atmRayleighPhase(float cosTheta) {
  return 0.0596831 * (1.0 + cosTheta * cosTheta);
}

float atmMiePhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(0.001, 1.0 + g2 - 2.0 * g * cosTheta);
  return 0.1193662 * (1.0 - g2) * (1.0 + cosTheta * cosTheta) / ((2.0 + g2) * denom * sqrt(denom));
}

vec2 atmTransmittanceUv(float radius, float mu) {
  float H = sqrt(max(0.0, ATM_TOP * ATM_TOP - ATM_BOTTOM * ATM_BOTTOM));
  float rho = sqrt(max(0.0, radius * radius - ATM_BOTTOM * ATM_BOTTOM));
  float d = 0.0;
  float disc = radius * radius * (mu * mu - 1.0) + ATM_TOP * ATM_TOP;
  d = max(0.0, -radius * mu + sqrt(max(0.0, disc)));
  float dMin = ATM_TOP - radius;
  float dMax = rho + H;
  float xMu = (d - dMin) / max(dMax - dMin, 1e-3);
  float xR = rho / max(H, 1e-3);
  return vec2(clamp(xMu, 0.0, 1.0), clamp(xR, 0.0, 1.0));
}

vec3 atmSampleTransmittance(sampler2D lut, float radius, float mu) {
  return texture2D(lut, atmTransmittanceUv(radius, mu)).rgb;
}

vec3 atmSunTransmittance(sampler2D lut, vec3 planetPos, vec3 sunDir) {
  float r = length(planetPos);
  float mu = dot(planetPos, sunDir) / max(r, 1.0);
  if (atmRaySphere(planetPos, sunDir, ATM_BOTTOM) > 0.0) return vec3(0.0);
  return atmSampleTransmittance(lut, r, mu);
}
`;

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

function makeLutTarget(width: number, height: number): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  });
  rt.texture.wrapS = THREE.ClampToEdgeWrapping;
  rt.texture.wrapT = THREE.ClampToEdgeWrapping;
  rt.texture.generateMipmaps = false;
  return rt;
}

function dummyTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([180, 200, 220, 255]), 1, 1);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Hillaire LUT atmosphere for High: transmittance, multi-scatter, and sky-view.
 * IBL stays on the weather HDRIs. Standard never constructs this.
 */
export class AtmosphereSystem {
  readonly transmittanceTarget = makeLutTarget(TRANSMITTANCE_W, TRANSMITTANCE_H);
  readonly multiScatterTarget = makeLutTarget(MULTISCATTER_SIZE, MULTISCATTER_SIZE);
  readonly skyViewTarget = makeLutTarget(SKY_VIEW_W, SKY_VIEW_H);
  readonly sunDir = new THREE.Vector3(0.55, 0.5, -0.55).normalize();
  weather: WeatherId = 'sunny_morning';
  site: SiteId = 'coastal_homestead';
  params = atmosphereWeatherParams('sunny_morning', 'coastal_homestead');
  enabled = false;

  private renderer: THREE.WebGLRenderer | null = null;
  private bakedKey = '';
  private readonly dummy = dummyTexture();
  private readonly transmittanceMat: THREE.ShaderMaterial;
  private readonly multiScatterMat: THREE.ShaderMaterial;
  private readonly skyViewMat: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private cloudShadowMap: THREE.Texture = this.dummy;
  private cloudShadowEnabled = 0;

  constructor() {
    const mediumUniforms = {
      uMieScale: { value: 1 },
      uRayleighScale: { value: 1 },
    };
    this.transmittanceMat = new THREE.ShaderMaterial({
      uniforms: { ...mediumUniforms },
      depthTest: false,
      depthWrite: false,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        ${ATMOSPHERE_COMMON_GLSL}
        void main() {
          float H = sqrt(max(0.0, ATM_TOP * ATM_TOP - ATM_BOTTOM * ATM_BOTTOM));
          float rho = H * vUv.y;
          float radius = sqrt(rho * rho + ATM_BOTTOM * ATM_BOTTOM);
          float dMin = ATM_TOP - radius;
          float dMax = rho + H;
          float d = dMin + vUv.x * (dMax - dMin);
          float mu = d == 0.0 ? 1.0 : (H * H - rho * rho - d * d) / max(2.0 * radius * d, 1e-3);
          mu = clamp(mu, -1.0, 1.0);
          vec3 origin = vec3(0.0, radius, 0.0);
          vec3 dir = vec3(sqrt(max(0.0, 1.0 - mu * mu)), mu, 0.0);
          float tMax = atmRaySphere(origin, dir, ATM_TOP);
          vec3 optical = vec3(0.0);
          const int STEPS = 40;
          float dt = tMax / float(STEPS);
          for (int i = 0; i < STEPS; i++) {
            vec3 p = origin + dir * ((float(i) + 0.5) * dt);
            vec3 rayleigh; float mie; vec3 extinction;
            atmMedium(length(p) - ATM_BOTTOM, rayleigh, mie, extinction);
            optical += extinction * dt;
          }
          gl_FragColor = vec4(exp(-optical), 1.0);
        }
      `,
    });

    this.multiScatterMat = new THREE.ShaderMaterial({
      uniforms: {
        ...mediumUniforms,
        uTransmittance: { value: this.transmittanceTarget.texture },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uTransmittance;
        ${ATMOSPHERE_COMMON_GLSL}
        void main() {
          float sunCos = vUv.x * 2.0 - 1.0;
          float radius = mix(ATM_BOTTOM + 50.0, ATM_TOP - 50.0, vUv.y);
          vec3 origin = vec3(0.0, radius, 0.0);
          vec3 sunDir = vec3(sqrt(max(0.0, 1.0 - sunCos * sunCos)), sunCos, 0.0);
          vec3 lum = vec3(0.0);
          vec3 fms = vec3(0.0);
          const int DIRS = 8;
          for (int i = 0; i < DIRS; i++) {
            for (int j = 0; j < DIRS; j++) {
              float a = (float(i) + 0.5) / float(DIRS);
              float b = (float(j) + 0.5) / float(DIRS);
              float phi = a * ATM_PI * 2.0;
              float cosT = b * 2.0 - 1.0;
              float sinT = sqrt(max(0.0, 1.0 - cosT * cosT));
              vec3 dir = vec3(sinT * cos(phi), cosT, sinT * sin(phi));
              float tGround = atmRaySphere(origin, dir, ATM_BOTTOM);
              float tTop = atmRaySphere(origin, dir, ATM_TOP);
              float tMax = tGround > 0.0 ? tGround : tTop;
              if (tMax <= 0.0) continue;
              vec3 throughput = vec3(1.0);
              vec3 L = vec3(0.0);
              vec3 F = vec3(0.0);
              const int STEPS = 12;
              float dt = tMax / float(STEPS);
              for (int s = 0; s < STEPS; s++) {
                vec3 p = origin + dir * ((float(s) + 0.5) * dt);
                vec3 rayleigh; float mie; vec3 extinction;
                atmMedium(length(p) - ATM_BOTTOM, rayleigh, mie, extinction);
                vec3 stepT = exp(-extinction * dt);
                vec3 sunT = atmSunTransmittance(uTransmittance, p, sunDir);
                vec3 scat = rayleigh + vec3(mie);
                vec3 Sint = (scat - scat * stepT) / max(extinction, vec3(1e-7));
                L += throughput * sunT * Sint * 0.079577;
                F += throughput * (vec3(1.0) - stepT) * 0.079577;
                throughput *= stepT;
              }
              lum += L;
              fms += F;
            }
          }
          float inv = 1.0 / float(DIRS * DIRS);
          lum *= inv;
          fms *= inv;
          vec3 psi = lum / max(vec3(1.0) - fms, vec3(0.001));
          gl_FragColor = vec4(psi, 1.0);
        }
      `,
    });

    this.skyViewMat = new THREE.ShaderMaterial({
      uniforms: {
        ...mediumUniforms,
        uTransmittance: { value: this.transmittanceTarget.texture },
        uMultiScatter: { value: this.multiScatterTarget.texture },
        uSunDir: { value: this.sunDir },
        uCamHeight: { value: 2.0 },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uTransmittance;
        uniform sampler2D uMultiScatter;
        uniform vec3 uSunDir;
        uniform float uCamHeight;
        ${ATMOSPHERE_COMMON_GLSL}
        void main() {
          float azimuth = (vUv.x - 0.5) * ATM_PI * 2.0;
          float zenithV = vUv.y;
          float l = zenithV * 2.0 - 1.0;
          float cosZenith = sign(l) * l * l;
          float sinZenith = sqrt(max(0.0, 1.0 - cosZenith * cosZenith));
          vec3 viewDir = vec3(sinZenith * cos(azimuth), cosZenith, sinZenith * sin(azimuth));
          vec3 origin = vec3(0.0, ATM_BOTTOM + max(uCamHeight, 0.5), 0.0);
          vec3 sunDir = normalize(uSunDir);
          float tGround = atmRaySphere(origin, viewDir, ATM_BOTTOM);
          float tTop = atmRaySphere(origin, viewDir, ATM_TOP);
          float tMax = tGround > 0.0 ? tGround : tTop;
          vec3 L = vec3(0.0);
          vec3 throughput = vec3(1.0);
          if (tMax > 0.0) {
            const int STEPS = 24;
            float dt = tMax / float(STEPS);
            float cosTheta = dot(viewDir, sunDir);
            float phaseR = atmRayleighPhase(cosTheta);
            float phaseM = atmMiePhase(cosTheta, 0.8);
            for (int i = 0; i < STEPS; i++) {
              vec3 p = origin + viewDir * ((float(i) + 0.5) * dt);
              float r = length(p);
              vec3 rayleigh; float mie; vec3 extinction;
              atmMedium(r - ATM_BOTTOM, rayleigh, mie, extinction);
              vec3 stepT = exp(-extinction * dt);
              vec3 sunT = atmSunTransmittance(uTransmittance, p, sunDir);
              vec2 msUv = vec2(clamp(dot(p, sunDir) / max(r, 1.0) * 0.5 + 0.5, 0.0, 1.0),
                               clamp((r - ATM_BOTTOM) / (ATM_TOP - ATM_BOTTOM), 0.0, 1.0));
              vec3 ms = texture2D(uMultiScatter, msUv).rgb;
              vec3 scatR = rayleigh * phaseR;
              vec3 scatM = vec3(mie * phaseM);
              vec3 Sint = sunT * (scatR + scatM) + ms * (rayleigh + vec3(mie));
              vec3 integ = (Sint - Sint * stepT) / max(extinction, vec3(1e-7));
              L += throughput * integ;
              throughput *= stepT;
            }
          }
          if (tGround > 0.0) {
            L += throughput * vec3(0.04, 0.045, 0.03);
          }
          gl_FragColor = vec4(L, 1.0);
        }
      `,
    });

    this.quad = new FullScreenQuad(this.transmittanceMat);
  }

  public get transmittanceMap(): THREE.Texture {
    return this.enabled ? this.transmittanceTarget.texture : this.dummy;
  }

  public get skyViewMap(): THREE.Texture {
    return this.enabled ? this.skyViewTarget.texture : this.dummy;
  }

  public getCloudShadowMap(): THREE.Texture {
    return this.cloudShadowMap;
  }

  public getCloudShadowEnabled(): number {
    return this.cloudShadowEnabled;
  }

  public setCloudShadowMap(map: THREE.Texture | null, enabled: boolean): void {
    this.cloudShadowMap = map ?? this.dummy;
    this.cloudShadowEnabled = enabled && map ? 1 : 0;
  }

  public configure(
    renderer: THREE.WebGLRenderer,
    weather: WeatherId,
    site: SiteId,
    sunDir: THREE.Vector3
  ): void {
    this.renderer = renderer;
    this.weather = weather;
    this.site = site;
    this.sunDir.copy(sunDir).normalize();
    this.params = atmosphereWeatherParams(weather, site);
    this.enabled = true;
    this.bakeIfNeeded();
  }

  public disable(): void {
    this.enabled = false;
    this.bakedKey = '';
    this.setCloudShadowMap(null, false);
  }

  public bakeIfNeeded(): void {
    if (!this.renderer || !this.enabled) return;
    const key = `${this.weather}:${this.site}:${this.sunDir.x.toFixed(4)}:${this.sunDir.y.toFixed(4)}:${this.sunDir.z.toFixed(4)}`;
    if (key === this.bakedKey) return;
    this.bake(this.renderer);
    this.bakedKey = key;
  }

  private bake(renderer: THREE.WebGLRenderer): void {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = true;

    this.transmittanceMat.uniforms.uMieScale.value = this.params.mieScale;
    this.transmittanceMat.uniforms.uRayleighScale.value = this.params.rayleighScale;
    this.quad.material = this.transmittanceMat;
    renderer.setRenderTarget(this.transmittanceTarget);
    this.quad.render(renderer);

    this.multiScatterMat.uniforms.uMieScale.value = this.params.mieScale;
    this.multiScatterMat.uniforms.uRayleighScale.value = this.params.rayleighScale;
    this.multiScatterMat.uniforms.uTransmittance.value = this.transmittanceTarget.texture;
    this.quad.material = this.multiScatterMat;
    renderer.setRenderTarget(this.multiScatterTarget);
    this.quad.render(renderer);

    this.skyViewMat.uniforms.uMieScale.value = this.params.mieScale;
    this.skyViewMat.uniforms.uRayleighScale.value = this.params.rayleighScale;
    this.skyViewMat.uniforms.uTransmittance.value = this.transmittanceTarget.texture;
    this.skyViewMat.uniforms.uMultiScatter.value = this.multiScatterTarget.texture;
    (this.skyViewMat.uniforms.uSunDir.value as THREE.Vector3).copy(this.sunDir);
    this.quad.material = this.skyViewMat;
    renderer.setRenderTarget(this.skyViewTarget);
    this.quad.render(renderer);

    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;
  }

  public dispose(): void {
    this.transmittanceTarget.dispose();
    this.multiScatterTarget.dispose();
    this.skyViewTarget.dispose();
    this.transmittanceMat.dispose();
    this.multiScatterMat.dispose();
    this.skyViewMat.dispose();
    this.quad.dispose();
    this.dummy.dispose();
  }
}

export const atmosphere = new AtmosphereSystem();

/** Shared GLSL for sky sampling, aerial perspective, and sun transmittance. */
export const ATMOSPHERE_GLSL = /* glsl */ `
${ATMOSPHERE_COMMON_GLSL}

uniform sampler2D uTransmittanceLut;
uniform sampler2D uSkyViewLut;
uniform float uSkyExposure;
uniform float uAerialStrength;
uniform float uAerialEnable;
uniform vec3 uWeatherTint;
uniform float uWeatherMix;
uniform sampler2D uCloudShadowMap;
uniform float uCloudShadowEnable;
uniform float uCloudShadowStrength;
uniform float uCloudCover;
uniform vec3 uAtmSunDir;

vec3 atmSampleSkyView(vec3 viewDir, vec3 sunDir) {
  vec3 v = normalize(viewDir);
  vec3 s = normalize(sunDir);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 sunHoriz = normalize(vec3(s.x, 0.0, s.z) + vec3(1e-4, 0.0, 0.0));
  vec3 viewHoriz = vec3(v.x, 0.0, v.z);
  float horizLen = length(viewHoriz);
  float azimuth = 0.0;
  if (horizLen > 1e-4) {
    viewHoriz /= horizLen;
    float cosA = clamp(dot(viewHoriz, sunHoriz), -1.0, 1.0);
    float sinA = sunHoriz.x * viewHoriz.z - sunHoriz.z * viewHoriz.x;
    azimuth = atan(sinA, cosA);
  }
  float cosZenith = clamp(v.y, -1.0, 1.0);
  float zenithV = 0.5 + 0.5 * sign(cosZenith) * sqrt(abs(cosZenith));
  vec2 uv = vec2(azimuth / (ATM_PI * 2.0) + 0.5, zenithV);
  vec3 sky = texture2D(uSkyViewLut, uv).rgb * uSkyExposure;
  sky = mix(sky, sky * uWeatherTint * 1.15, uWeatherMix);
  return sky;
}

vec3 atmSunDisk(vec3 viewDir, vec3 sunDir, vec3 sunColor) {
  float d = clamp(dot(normalize(viewDir), normalize(sunDir)), 0.0, 1.0);
  float disk = smoothstep(0.9993, 0.9997, d);
  float glow = pow(d, 180.0) * 0.55 + pow(d, 12.0) * 0.08;
  vec3 planet = atmPlanetPos(cameraPosition);
  vec3 sunT = atmSunTransmittance(uTransmittanceLut, planet, normalize(sunDir));
  // Closed mist/rain decks hide the hard disk. Broken sunny cover still shows it.
  float sunVis = 1.0 - smoothstep(0.62, 0.86, uCloudCover);
  return sunColor * sunT * (disk * 18.0 + glow) * uSkyExposure * sunVis;
}

void atmAerial(vec3 camPos, vec3 worldPos, out vec3 transmittance, out vec3 inscatter) {
  vec3 view = worldPos - camPos;
  float dist = length(view);
  vec3 dir = view / max(dist, 1e-4);
  // Homestead vistas put the far ridge near 90–130 m. Keep the optical path
  // near that gameplay scale so mid-field trees stay colored.
  float path = dist * 5.0 * uAerialStrength;
  vec3 origin = atmPlanetPos(camPos);
  vec3 throughput = vec3(1.0);
  vec3 L = vec3(0.0);
  const int STEPS = 8;
  float dt = path / float(STEPS);
  vec3 sunDir = normalize(uAtmSunDir);
  float cosTheta = dot(dir, sunDir);
  float phaseR = atmRayleighPhase(cosTheta);
  float phaseM = atmMiePhase(cosTheta, 0.8);
  for (int i = 0; i < STEPS; i++) {
    vec3 p = origin + dir * ((float(i) + 0.5) * dt);
    vec3 rayleigh; float mie; vec3 extinction;
    atmMedium(max(length(p) - ATM_BOTTOM, 0.0), rayleigh, mie, extinction);
    vec3 stepT = exp(-extinction * dt);
    vec3 sunT = atmSunTransmittance(uTransmittanceLut, p, sunDir);
    vec3 scat = sunT * (rayleigh * phaseR + vec3(mie * phaseM));
    vec3 integ = (scat - scat * stepT) / max(extinction, vec3(1e-7));
    L += throughput * integ;
    throughput *= stepT;
  }
  transmittance = throughput;
  // Match the visible sky exposure. The old 18x boost washed mid-field foliage.
  // Blend a little sky-view so the far veil shares the same sun color as the dome.
  vec3 sky = atmSampleSkyView(dir, sunDir);
  float veil = 1.0 - dot(throughput, vec3(0.333333));
  inscatter = mix(L * uSkyExposure, sky * veil, 0.18);
}

vec3 applyAerialPerspective(vec3 color, vec3 camPos, vec3 worldPos) {
  if (uAerialEnable < 0.5) return color;
  float dist = length(worldPos - camPos);
  // Hero and mid-yard trees sit inside ~70 m. Start the veil after that so they
  // keep albedo, then let the 90–130 m far ridge pick up haze.
  float farW = smoothstep(72.0, 136.0, dist);
  if (farW < 0.001) return color;
  vec3 T;
  vec3 insc;
  atmAerial(camPos, worldPos, T, insc);
  vec3 hazed = color * T + insc;
  // Far veil takes the weather horizon color. Golden hour warms the ridge;
  // sunny morning keeps a blue-grey haze. Mid-yard pixels never reach here.
  float luma = max(dot(hazed, vec3(0.333333)), 0.05);
  hazed = mix(hazed, uWeatherTint * luma * 1.35, 0.42 * farW);
  return mix(color, hazed, farW);
}

float cloudShadowAt(vec3 worldPos) {
  if (uCloudShadowEnable < 0.5) return 1.0;
  // Shadow texels are already sun-projected onto the ground plane.
  vec2 uv = worldPos.xz / 240.0 + 0.5;
  float shade = texture2D(uCloudShadowMap, clamp(uv, 0.0, 1.0)).r;
  return mix(1.0, shade, uCloudShadowStrength);
}
`;

export function atmosphereUniformDefs(): Record<string, THREE.IUniform> {
  return {
    uMieScale: { value: atmosphere.params.mieScale },
    uRayleighScale: { value: atmosphere.params.rayleighScale },
    uTransmittanceLut: { value: atmosphere.transmittanceMap },
    uSkyViewLut: { value: atmosphere.skyViewMap },
    uSkyExposure: { value: atmosphere.params.skyExposure },
    uAerialStrength: { value: atmosphere.params.aerialStrength },
    uAerialEnable: { value: atmosphere.enabled ? 1 : 0 },
    uWeatherTint: { value: atmosphere.params.weatherTint.clone() },
    uWeatherMix: { value: atmosphere.params.weatherMix },
    uCloudShadowMap: { value: atmosphere.getCloudShadowMap() },
    uCloudShadowEnable: { value: atmosphere.getCloudShadowEnabled() },
    uCloudShadowStrength: { value: atmosphere.params.cloudShadow },
    uCloudCover: { value: atmosphere.enabled ? atmosphere.params.cloudCover : 0 },
    uAtmSunDir: { value: atmosphere.sunDir.clone() },
  };
}

export function syncAtmosphereUniforms(uniforms: Record<string, THREE.IUniform> | undefined): void {
  if (!uniforms) return;
  const defs = atmosphereUniformDefs();
  for (const [key, uniform] of Object.entries(defs)) {
    if (!uniforms[key]) continue;
    const next = uniform.value;
    const current = uniforms[key].value;
    if (next instanceof THREE.Color && current instanceof THREE.Color) current.copy(next);
    else if (next instanceof THREE.Vector3 && current instanceof THREE.Vector3) current.copy(next);
    else uniforms[key].value = next;
  }
}

export function ensureAtmosphereUniforms(target: Record<string, THREE.IUniform> | undefined): void {
  if (!target) return;
  const defs = atmosphereUniformDefs();
  for (const [key, uniform] of Object.entries(defs)) {
    if (!target[key]) {
      const value = uniform.value;
      target[key] = {
        value:
          value instanceof THREE.Color || value instanceof THREE.Vector3 ? value.clone() : value,
      };
    }
  }
  syncAtmosphereUniforms(target);
}
