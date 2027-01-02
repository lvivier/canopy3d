import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { N8AOPass } from 'n8ao';
import { hideSkipScreenFx, restoreSkipScreenFx } from './ScreenFxSkip';

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * High screen-space AO. n8ao writes a visibility buffer, then Jimenez
 * multi-bounce keeps pale bark and cabin walls from going muddy.
 * Skip-tagged meshes stay out of the AO depth so water, fog, and overlays
 * neither occlude nor pick up a crease.
 */
export class HighAmbientOcclusionPass extends Pass {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly n8ao: N8AOPass;
  private readonly aoBeauty: THREE.WebGLRenderTarget;
  private readonly aoTarget: THREE.WebGLRenderTarget;
  private readonly copyMaterial: THREE.ShaderMaterial;
  private readonly compositeMaterial: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  sceneDepth: THREE.Texture | null = null;

  public getSkipHiddenDepth(): THREE.Texture | null {
    return this.aoBeauty.depthTexture;
  }

  constructor(scene: THREE.Scene, camera: THREE.Camera, width: number, height: number) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = true;

    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    this.aoBeauty = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.aoBeauty.depthTexture = new THREE.DepthTexture(w, h);
    this.aoTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.n8ao = new N8AOPass(scene, camera, w, h);
    this.n8ao.setQualityMode('Medium');
    this.n8ao.configuration.halfRes = true;
    this.n8ao.configuration.gammaCorrection = false;
    this.n8ao.configuration.autoRenderBeauty = false;
    this.n8ao.configuration.transparencyAware = false;
    // World-space radius in metres. Contact-scale so trunk feet crease without
    // flooding the yard. Intensity stays at 1 so Jimenez sees raw visibility.
    this.n8ao.configuration.aoRadius = 1.35;
    this.n8ao.configuration.distanceFalloff = 1.0;
    this.n8ao.configuration.intensity = 1;
    this.n8ao.configuration.colorMultiply = false;
    this.n8ao.setDisplayMode('AO');
    const stockBeauty = this.n8ao.beautyRenderTarget;
    this.n8ao.beautyRenderTarget = this.aoBeauty;
    stockBeauty.dispose();

    this.copyMaterial = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      depthTest: false,
      depthWrite: false,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        varying vec2 vUv;
        void main() {
          gl_FragColor = texture2D(tDiffuse, vUv);
        }
      `,
    });

    this.compositeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tBeauty: { value: null },
        tAo: { value: null },
        tSceneDepth: { value: null },
        tAoDepth: { value: null },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D tBeauty;
        uniform sampler2D tAo;
        uniform highp sampler2D tSceneDepth;
        uniform highp sampler2D tAoDepth;
        varying vec2 vUv;

        vec3 gtaoMultiBounce(float visibility, const vec3 albedo) {
          vec3 a = 2.0404 * albedo - 0.3324;
          vec3 b = -4.7951 * albedo + 0.6417;
          vec3 c = 2.7552 * albedo + 0.6903;
          return max(vec3(visibility), ((visibility * a + b) * visibility + c) * visibility);
        }

        void main() {
          vec4 beauty = texture2D(tBeauty, vUv);
          float sceneDepth = texture2D(tSceneDepth, vUv).x;
          float aoDepth = texture2D(tAoDepth, vUv).x;
          float visibility = clamp(texture2D(tAo, vUv).r, 0.0, 1.0);
          bool skipPixel = abs(sceneDepth - aoDepth) > 0.0008 || sceneDepth >= 0.9995;
          if (skipPixel) {
            gl_FragColor = beauty;
            return;
          }
          vec3 albedo = clamp(beauty.rgb, 0.0, 1.0);
          vec3 bounce = gtaoMultiBounce(visibility, albedo);
          gl_FragColor = vec4(beauty.rgb * bounce, beauty.a);
        }
      `,
    });

    this.fsQuad = new FullScreenQuad(this.copyMaterial);
  }

  public override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    this.aoBeauty.setSize(w, h);
    this.aoTarget.setSize(w, h);
    this.n8ao.setSize(w, h);
    this.n8ao.beautyRenderTarget = this.aoBeauty;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const sceneDepth = this.sceneDepth ?? readBuffer.depthTexture;
    if (!sceneDepth) {
      this.copyMaterial.uniforms.tDiffuse.value = readBuffer.texture;
      this.blit(renderer, this.copyMaterial, this.renderToScreen ? null : writeBuffer);
      return;
    }

    // Depth for n8ao comes from a skip-hidden scene render. Beauty stays the
    // original composer color so water, fog, and overlays remain in the frame.
    const hidden = hideSkipScreenFx(this.scene);
    const prevAutoClear = renderer.autoClear;
    const prevShadows = renderer.shadowMap.autoUpdate;
    renderer.autoClear = true;
    renderer.shadowMap.autoUpdate = false;
    try {
      renderer.setRenderTarget(this.aoBeauty);
      renderer.clear();
      renderer.render(this.scene, this.camera);
    } finally {
      restoreSkipScreenFx(hidden);
      renderer.autoClear = prevAutoClear;
      renderer.shadowMap.autoUpdate = prevShadows;
    }

    this.n8ao.beautyRenderTarget = this.aoBeauty;
    this.n8ao.renderToScreen = false;
    this.n8ao.render(renderer, this.aoTarget, readBuffer);

    this.compositeMaterial.uniforms.tBeauty.value = readBuffer.texture;
    this.compositeMaterial.uniforms.tAo.value = this.aoTarget.texture;
    this.compositeMaterial.uniforms.tSceneDepth.value = sceneDepth;
    this.compositeMaterial.uniforms.tAoDepth.value = this.aoBeauty.depthTexture;
    this.blit(renderer, this.compositeMaterial, this.renderToScreen ? null : writeBuffer);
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
    this.n8ao.dispose();
    this.aoBeauty.depthTexture?.dispose();
    this.aoBeauty.dispose();
    this.aoTarget.dispose();
    this.copyMaterial.dispose();
    this.compositeMaterial.dispose();
    this.fsQuad.dispose();
  }
}
