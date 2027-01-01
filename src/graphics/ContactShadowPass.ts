import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Short screen-space march toward the sun. Multiplies a contact term into the
 * existing shade so trunks and props sit on the lawn. Skip-hidden depth keeps
 * water, fog, and overlays from writing contact. The march fades at screen
 * edges and only runs near the camera.
 */
export class ContactShadowPass extends Pass {
  private readonly camera: THREE.Camera;
  private readonly material: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  sceneDepth: THREE.Texture | null = null;
  skipHiddenDepth: THREE.Texture | null = null;
  readonly sunDir = new THREE.Vector3(0.5, 0.5, -0.5).normalize();

  constructor(camera: THREE.Camera) {
    super();
    this.camera = camera;
    this.needsSwap = true;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        tSkipDepth: { value: null },
        uSunDir: { value: this.sunDir },
        uNear: { value: 0.25 },
        uFar: { value: 400 },
        uProjection: { value: new THREE.Matrix4() },
        uInverseProjection: { value: new THREE.Matrix4() },
        uInverseView: { value: new THREE.Matrix4() },
        uView: { value: new THREE.Matrix4() },
        uMaxDistance: { value: 28 },
        uFadeDistance: { value: 38 },
        uMarchLength: { value: 0.72 },
        uThickness: { value: 0.38 },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform highp sampler2D tDepth;
        uniform highp sampler2D tSkipDepth;
        uniform vec3 uSunDir;
        uniform float uNear;
        uniform float uFar;
        uniform mat4 uProjection;
        uniform mat4 uInverseProjection;
        uniform mat4 uInverseView;
        uniform mat4 uView;
        uniform float uMaxDistance;
        uniform float uFadeDistance;
        uniform float uMarchLength;
        uniform float uThickness;
        varying vec2 vUv;

        float linearDepth(float depth) {
          float viewZ = (uNear * uFar) / ((uFar - uNear) * depth - uFar);
          return -viewZ;
        }

        vec3 viewPosFromDepth(vec2 uv, float depth) {
          vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
          vec4 view = uInverseProjection * clip;
          return view.xyz / view.w;
        }

        void main() {
          vec4 color = texture2D(tDiffuse, vUv);
          float sceneDepth = texture2D(tDepth, vUv).x;
          float skipDepth = texture2D(tSkipDepth, vUv).x;
          if (sceneDepth >= 0.9995 || abs(sceneDepth - skipDepth) > 0.0008) {
            gl_FragColor = color;
            return;
          }

          vec3 viewPos = viewPosFromDepth(vUv, skipDepth);
          float dist = length(viewPos);
          float nearFade = 1.0 - smoothstep(uMaxDistance, uFadeDistance, dist);
          vec2 edge = min(vUv, 1.0 - vUv);
          float edgeFade = smoothstep(0.0, 0.08, min(edge.x, edge.y));
          float fade = nearFade * edgeFade;
          if (fade <= 0.001) {
            gl_FragColor = color;
            return;
          }

          vec3 sunView = normalize((uView * vec4(uSunDir, 0.0)).xyz);
          float contact = 1.0;
          const int STEPS = 12;
          for (int i = 1; i <= STEPS; i++) {
            float t = float(i) / float(STEPS);
            vec3 ray = viewPos + sunView * (uMarchLength * t);
            vec4 clip = uProjection * vec4(ray, 1.0);
            vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
            if (uv.x <= 0.0 || uv.x >= 1.0 || uv.y <= 0.0 || uv.y >= 1.0) break;
            float sampleDepth = texture2D(tSkipDepth, uv).x;
            if (sampleDepth >= 0.9995) continue;
            vec3 samplePos = viewPosFromDepth(uv, sampleDepth);
            float delta = samplePos.z - ray.z;
            if (delta > 0.012 && delta < uThickness) {
              contact = min(contact, t);
              break;
            }
          }

          float occlusion = (1.0 - contact) * fade;
          gl_FragColor = vec4(color.rgb * (1.0 - occlusion * 0.62), color.a);
        }
      `,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const depth = this.skipHiddenDepth ?? this.sceneDepth ?? readBuffer.depthTexture;
    const sceneDepth = this.sceneDepth ?? readBuffer.depthTexture;
    const lens = this.camera as THREE.PerspectiveCamera;
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    this.material.uniforms.tDepth.value = sceneDepth;
    this.material.uniforms.tSkipDepth.value = depth;
    this.material.uniforms.uNear.value = lens.near;
    this.material.uniforms.uFar.value = lens.far;
    this.material.uniforms.uProjection.value.copy(lens.projectionMatrix);
    this.material.uniforms.uInverseProjection.value.copy(lens.projectionMatrixInverse);
    this.material.uniforms.uInverseView.value.copy(lens.matrixWorld);
    this.material.uniforms.uView.value.copy(lens.matrixWorldInverse);
    this.fsQuad.material = this.material;
    if (this.renderToScreen) renderer.setRenderTarget(null);
    else renderer.setRenderTarget(writeBuffer);
    this.fsQuad.render(renderer);
  }

  public override dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}
