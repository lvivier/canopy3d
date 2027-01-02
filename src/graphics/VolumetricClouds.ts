import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { SiteId, WeatherId } from '../types';
import { atmosphere } from './Atmosphere';

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CLOUD_NOISE_GLSL = /* glsl */ `
  float cHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float cNoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(cHash(i), cHash(i + vec3(1,0,0)), f.x), mix(cHash(i + vec3(0,1,0)), cHash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(cHash(i + vec3(0,0,1)), cHash(i + vec3(1,0,1)), f.x), mix(cHash(i + vec3(0,1,1)), cHash(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }
  float cFbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * cNoise(p);
      p = p * 2.03 + vec3(1.7, 9.2, 3.1);
      a *= 0.5;
    }
    return v;
  }
  float cloudDensityAt(vec3 p, float time, float cover, float cloudType, float densityScale) {
    float h = clamp((p.y - 78.0) / 52.0, 0.0, 1.0);
    float heightGrad = smoothstep(0.0, 0.16, h) * (1.0 - smoothstep(0.58, 1.0, h));
    vec3 q = vec3(p.x, p.y * 0.62, p.z) * 0.026 + vec3(time * 0.045, 0.0, time * 0.028);
    float base = cFbm(q);
    float detail = cFbm(q * 3.1 + vec3(4.2, 1.1, 8.4));
    float n = base * 0.72 + detail * 0.28;
    float threshold = mix(0.68, 0.34, cover);
    float d = smoothstep(threshold, threshold + mix(0.16, 0.07, cloudType), n);
    d *= heightGrad * densityScale;
    d *= mix(0.55, 1.0, smoothstep(0.0, 0.35, h));
    return d;
  }
`;

/**
 * Reduced-res volumetric cloud layer for High. Marches a weather-driven slab,
 * reuses last frame, and writes a cheap cloud-shadow mask for the terrain.
 */
export class VolumetricCloudPass extends Pass {
  sceneDepth: THREE.Texture | null = null;
  private readonly camera: THREE.PerspectiveCamera;
  private halfTarget: THREE.WebGLRenderTarget;
  private historyTarget: THREE.WebGLRenderTarget;
  private shadowTarget: THREE.WebGLRenderTarget;
  private readonly marchMaterial: THREE.ShaderMaterial;
  private readonly resolveMaterial: THREE.ShaderMaterial;
  private readonly shadowMaterial: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  private readonly prevViewProj = new THREE.Matrix4();
  private readonly viewProj = new THREE.Matrix4();
  private historyValid = false;
  private time = 0;
  private wind = 0.18;

  constructor(camera: THREE.Camera) {
    super();
    this.camera = camera as THREE.PerspectiveCamera;
    this.needsSwap = true;
    const rtOpts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    };
    this.halfTarget = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.historyTarget = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.shadowTarget = new THREE.WebGLRenderTarget(256, 256, {
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.shadowTarget.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.shadowTarget.texture.wrapT = THREE.ClampToEdgeWrapping;

    this.marchMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: null },
        uInvViewProj: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(0.5, 0.5, -0.5) },
        uSunColor: { value: new THREE.Color('#fff4cf') },
        uTime: { value: 0 },
        uCover: { value: 0.38 },
        uCloudType: { value: 0.72 },
        uDensity: { value: 0.92 },
        uNear: { value: 0.25 },
        uFar: { value: 400 },
        uTransmittanceLut: { value: atmosphere.transmittanceMap },
        uMieScale: { value: 1 },
        uRayleighScale: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDepth;
        uniform mat4 uInvViewProj;
        uniform vec3 uCamPos;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uTime;
        uniform float uCover;
        uniform float uCloudType;
        uniform float uDensity;
        uniform float uNear;
        uniform float uFar;
        uniform sampler2D uTransmittanceLut;
        varying vec2 vUv;
        ${CLOUD_NOISE_GLSL}

        const float ATM_BOTTOM = 6360000.0;

        vec3 worldFromDepth(vec2 uv, float depth) {
          vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
          vec4 world = uInvViewProj * clip;
          return world.xyz / max(world.w, 1e-5);
        }

        float hg(float c, float g) {
          float g2 = g * g;
          return (1.0 - g2) / (12.56637 * pow(max(0.08, 1.0 + g2 - 2.0 * g * c), 1.5));
        }

        void main() {
          float depth = texture2D(tDepth, vUv).x;
          vec3 world = worldFromDepth(vUv, depth);
          vec3 viewDir = normalize(world - uCamPos);
          bool sky = depth > 0.9992;
          if (!sky && length(world - uCamPos) < 390.0 && world.y < 50.0) {
            gl_FragColor = vec4(0.0);
            return;
          }

          float t0 = 0.0;
          float t1 = 0.0;
          if (abs(viewDir.y) < 1e-4) {
            gl_FragColor = vec4(0.0);
            return;
          }
          float ta = (78.0 - uCamPos.y) / viewDir.y;
          float tb = (130.0 - uCamPos.y) / viewDir.y;
          t0 = max(min(ta, tb), 0.0);
          t1 = max(ta, tb);
          if (!sky) t1 = min(t1, length(world - uCamPos));
          if (t1 <= t0 + 0.5) {
            gl_FragColor = vec4(0.0);
            return;
          }

          vec3 sunDir = normalize(uSunDir);
          float mu = clamp(sunDir.y, -1.0, 1.0);
          vec3 planet = vec3(uCamPos.x, uCamPos.y + ATM_BOTTOM, uCamPos.z);
          float r = length(planet);
          float sunMu = dot(planet, sunDir) / max(r, 1.0);
          vec3 sunT = texture2D(uTransmittanceLut, vec2(clamp(sunMu * 0.5 + 0.5, 0.0, 1.0), 0.02)).rgb;

          const int STEPS = 18;
          float dt = (t1 - t0) / float(STEPS);
          float jitter = fract(sin(dot(vUv, vec2(12.9898, 78.233))) * 43758.5453);
          float t = t0 + dt * jitter;
          float transmittance = 1.0;
          vec3 scattered = vec3(0.0);
          float phase = hg(dot(viewDir, sunDir), 0.62) * 0.85 + 0.18;

          for (int i = 0; i < STEPS; i++) {
            vec3 p = uCamPos + viewDir * t;
            float d = cloudDensityAt(p, uTime, uCover, uCloudType, uDensity);
            if (d > 0.01) {
              float light = 1.0;
              vec3 lp = p;
              for (int s = 0; s < 4; s++) {
                lp += sunDir * 7.5;
                light *= exp(-cloudDensityAt(lp, uTime, uCover, uCloudType, uDensity) * 1.35);
              }
              float powder = 1.0 - exp(-d * 2.4);
              vec3 sunLit = uSunColor * sunT * light * phase * powder * 2.4;
              vec3 ambient = vec3(0.38, 0.48, 0.62) * (0.42 + 0.58 * light);
              vec3 lum = (sunLit + ambient) * d;
              float absorb = exp(-d * dt * mix(0.12, 0.22, smoothstep(0.55, 0.9, uCover)));
              scattered += transmittance * lum * (1.0 - absorb) * 2.6;
              transmittance *= absorb;
              if (transmittance < 0.02) break;
            }
            t += dt;
          }

          float alpha = clamp(1.0 - transmittance, 0.0, 1.0);
          float distFade = sky ? 1.0 : smoothstep(40.0, 90.0, length(world - uCamPos));
          // Broken sunny cover stays off the horizon so landmark plates and far
          // ridges can separate. Mist and rain still close the deck.
          float coverClose = smoothstep(0.55, 0.82, uCover);
          float horizonFade = mix(smoothstep(0.16, 0.42, viewDir.y), 1.0, coverClose);
          // Composite under aerial perspective: distant cloud decks pick up the same
          // sun-tinted haze that far ridges already receive in the scene pass.
          float cloudDist = mix(t0, t1, 0.4);
          float aerialW = smoothstep(90.0, 260.0, cloudDist);
          vec3 haze = mix(vec3(0.62, 0.72, 0.86), uSunColor * sunT, 0.35 + 0.4 * max(sunDir.y, 0.0));
          scattered = mix(scattered, haze * alpha, aerialW * 0.55);
          float fade = distFade * horizonFade;
          gl_FragColor = vec4(scattered * horizonFade, alpha * fade);
        }
      `,
    });

    this.resolveMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tClouds: { value: null },
        tHistory: { value: null },
        tDepth: { value: null },
        uHistoryValid: { value: 0 },
        uPrevViewProj: { value: new THREE.Matrix4() },
        uInvViewProj: { value: new THREE.Matrix4() },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tClouds;
        uniform sampler2D tHistory;
        uniform sampler2D tDepth;
        uniform float uHistoryValid;
        uniform mat4 uPrevViewProj;
        uniform mat4 uInvViewProj;
        varying vec2 vUv;

        vec3 worldFromDepth(vec2 uv, float depth) {
          vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
          vec4 world = uInvViewProj * clip;
          return world.xyz / max(world.w, 1e-5);
        }

        void main() {
          vec4 scene = texture2D(tDiffuse, vUv);
          vec4 clouds = texture2D(tClouds, vUv);
          if (uHistoryValid > 0.5) {
            float depth = texture2D(tDepth, vUv).x;
            vec3 world = worldFromDepth(vUv, min(depth, 0.999));
            vec4 prev = uPrevViewProj * vec4(world, 1.0);
            vec2 prevUv = prev.xy / max(prev.w, 1e-4) * 0.5 + 0.5;
            if (prevUv.x > 0.0 && prevUv.x < 1.0 && prevUv.y > 0.0 && prevUv.y < 1.0) {
              vec4 hist = texture2D(tHistory, prevUv);
              clouds = mix(clouds, hist, 0.82);
            }
          }
          vec3 col = scene.rgb * (1.0 - clouds.a) + clouds.rgb;
          gl_FragColor = vec4(col, scene.a);
        }
      `,
    });

    this.shadowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCover: { value: 0.38 },
        uCloudType: { value: 0.72 },
        uDensity: { value: 0.92 },
        uSunDir: { value: new THREE.Vector3(0.5, 0.5, -0.5) },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uCover;
        uniform float uCloudType;
        uniform float uDensity;
        uniform vec3 uSunDir;
        varying vec2 vUv;
        ${CLOUD_NOISE_GLSL}
        void main() {
          vec2 xz = (vUv - 0.5) * 240.0;
          vec3 sunDir = normalize(uSunDir);
          float lift = 96.0 / max(sunDir.y, 0.12);
          vec3 p = vec3(xz.x + sunDir.x * lift, 104.0, xz.y + sunDir.z * lift);
          float d = 0.0;
          for (int i = 0; i < 5; i++) {
            d += cloudDensityAt(p, uTime, uCover, uCloudType, uDensity);
            p.y += 6.0;
          }
          d /= 5.0;
          float shade = mix(1.0, 0.28, smoothstep(0.06, 0.42, d));
          gl_FragColor = vec4(vec3(shade), 1.0);
        }
      `,
    });

    this.fsQuad = new FullScreenQuad(this.marchMaterial);
  }

  public configure(weather: WeatherId, site: SiteId, sunDir: THREE.Vector3, sunColor: THREE.Color): void {
    const params = atmosphere.params;
    this.marchMaterial.uniforms.uCover.value = params.cloudCover;
    this.marchMaterial.uniforms.uCloudType.value = params.cloudType;
    this.marchMaterial.uniforms.uDensity.value = params.cloudDensity;
    (this.marchMaterial.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir).normalize();
    (this.marchMaterial.uniforms.uSunColor.value as THREE.Color).copy(sunColor);
    this.marchMaterial.uniforms.uMieScale.value = params.mieScale;
    this.marchMaterial.uniforms.uRayleighScale.value = params.rayleighScale;
    this.shadowMaterial.uniforms.uCover.value = params.cloudCover;
    this.shadowMaterial.uniforms.uCloudType.value = params.cloudType;
    this.shadowMaterial.uniforms.uDensity.value = params.cloudDensity;
    (this.shadowMaterial.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir).normalize();
    this.historyValid = false;
    void weather;
    void site;
  }

  public setTime(elapsed: number, windSpeed: number): void {
    this.time = elapsed * (0.65 + windSpeed * 1.4);
    this.wind = windSpeed;
    this.marchMaterial.uniforms.uTime.value = this.time;
    this.shadowMaterial.uniforms.uTime.value = this.time;
    void this.wind;
  }

  public override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width / 2));
    const h = Math.max(1, Math.floor(height / 2));
    this.halfTarget.setSize(w, h);
    this.historyTarget.setSize(w, h);
    this.historyValid = false;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const depth = this.sceneDepth ?? readBuffer.depthTexture;
    if (!depth || !atmosphere.enabled) {
      this.resolveMaterial.uniforms.tDiffuse.value = readBuffer.texture;
      this.resolveMaterial.uniforms.tClouds.value = this.halfTarget.texture;
      this.resolveMaterial.uniforms.uHistoryValid.value = 0;
      this.blit(renderer, this.resolveMaterial, this.renderToScreen ? null : writeBuffer);
      return;
    }

    this.viewProj.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const inv = this.marchMaterial.uniforms.uInvViewProj.value as THREE.Matrix4;
    inv.copy(this.viewProj).invert();
    (this.marchMaterial.uniforms.uCamPos.value as THREE.Vector3).copy(this.camera.position);
    this.marchMaterial.uniforms.tDepth.value = depth;
    this.marchMaterial.uniforms.uNear.value = this.camera.near;
    this.marchMaterial.uniforms.uFar.value = this.camera.far;
    this.marchMaterial.uniforms.uTransmittanceLut.value = atmosphere.transmittanceMap;
    this.fsQuad.material = this.marchMaterial;
    renderer.setRenderTarget(this.halfTarget);
    this.fsQuad.render(renderer);

    this.fsQuad.material = this.shadowMaterial;
    renderer.setRenderTarget(this.shadowTarget);
    this.fsQuad.render(renderer);
    atmosphere.setCloudShadowMap(this.shadowTarget.texture, true);

    this.resolveMaterial.uniforms.tDiffuse.value = readBuffer.texture;
    this.resolveMaterial.uniforms.tClouds.value = this.halfTarget.texture;
    this.resolveMaterial.uniforms.tHistory.value = this.historyTarget.texture;
    this.resolveMaterial.uniforms.tDepth.value = depth;
    this.resolveMaterial.uniforms.uHistoryValid.value = this.historyValid ? 1 : 0;
    (this.resolveMaterial.uniforms.uPrevViewProj.value as THREE.Matrix4).copy(this.prevViewProj);
    (this.resolveMaterial.uniforms.uInvViewProj.value as THREE.Matrix4).copy(inv);
    this.blit(renderer, this.resolveMaterial, this.renderToScreen ? null : writeBuffer);

    // Keep the resolved cloud plate for next frame's temporal reuse.
    this.resolveMaterial.uniforms.tDiffuse.value = this.halfTarget.texture;
    this.blit(renderer, this.copyCloudMaterial(), this.historyTarget);

    this.prevViewProj.copy(this.viewProj);
    this.historyValid = true;
  }

  private copyMat: THREE.ShaderMaterial | null = null;
  private copyCloudMaterial(): THREE.ShaderMaterial {
    if (!this.copyMat) {
      this.copyMat = new THREE.ShaderMaterial({
        uniforms: { tDiffuse: { value: null } },
        depthTest: false,
        depthWrite: false,
        vertexShader: FULLSCREEN_VERT,
        fragmentShader: /* glsl */ `
          uniform sampler2D tDiffuse;
          varying vec2 vUv;
          void main() { gl_FragColor = texture2D(tDiffuse, vUv); }
        `,
      });
    }
    this.copyMat.uniforms.tDiffuse.value = this.halfTarget.texture;
    return this.copyMat;
  }

  private blit(
    renderer: THREE.WebGLRenderer,
    material: THREE.ShaderMaterial,
    target: THREE.WebGLRenderTarget | null
  ): void {
    this.fsQuad.material = material;
    renderer.setRenderTarget(target);
    this.fsQuad.render(renderer);
  }

  public override dispose(): void {
    this.marchMaterial.dispose();
    this.resolveMaterial.dispose();
    this.shadowMaterial.dispose();
    this.copyMat?.dispose();
    this.halfTarget.dispose();
    this.historyTarget.dispose();
    this.shadowTarget.dispose();
    this.fsQuad.dispose();
    atmosphere.setCloudShadowMap(null, false);
  }
}
