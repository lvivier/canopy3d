import * as THREE from 'three';
import { hideSkipScreenFx, restoreSkipScreenFx } from './ScreenFxSkip';

const CLIP_BIAS = 0.003;

function isSkyObject(obj: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = obj;
  while (current) {
    if (current.userData?.isSky === true) return true;
    current = current.parent;
  }
  return false;
}

/**
 * Hide skip-tagged water, particles, and overlays for the planar pass.
 * The sky dome stays visible so creek and pond reflections keep a horizon.
 */
function hideForPlanarReflection(scene: THREE.Scene, waterMesh: THREE.Object3D): THREE.Object3D[] {
  const hidden = hideSkipScreenFx(scene);
  const kept: THREE.Object3D[] = [];
  for (const obj of hidden) {
    if (isSkyObject(obj)) {
      obj.visible = true;
    } else {
      kept.push(obj);
    }
  }
  if (waterMesh.visible) {
    waterMesh.visible = false;
    kept.push(waterMesh);
  }
  return kept;
}

/**
 * Half-res oblique-clipped planar reflection for High creek and pond water.
 * Ocean sites stay on the cheaper sky-gradient lookup.
 */
export class PlanarReflection {
  public readonly textureMatrix = new THREE.Matrix4();
  public readonly target: THREE.WebGLRenderTarget;

  private readonly camera = new THREE.PerspectiveCamera();
  private readonly plane = new THREE.Plane();
  private readonly normal = new THREE.Vector3(0, 1, 0);
  private readonly reflectorWorldPosition = new THREE.Vector3();
  private readonly cameraWorldPosition = new THREE.Vector3();
  private readonly rotationMatrix = new THREE.Matrix4();
  private readonly lookAtPosition = new THREE.Vector3();
  private readonly clipPlane = new THREE.Vector4();
  private readonly view = new THREE.Vector3();
  private readonly targetPos = new THREE.Vector3();
  private readonly q = new THREE.Vector4();
  private planeY = 0;

  constructor() {
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 0,
      depthBuffer: true,
    });
    this.target.texture.colorSpace = THREE.NoColorSpace;
    this.target.texture.generateMipmaps = false;
    this.target.texture.minFilter = THREE.LinearFilter;
    this.target.texture.magFilter = THREE.LinearFilter;
    this.camera.layers.enable(2);
  }

  public get texture(): THREE.Texture {
    return this.target.texture;
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    const w = Math.max(1, Math.floor(width * pixelRatio * 0.5));
    const h = Math.max(1, Math.floor(height * pixelRatio * 0.5));
    this.target.setSize(w, h);
  }

  public setPlaneY(planeY: number): void {
    this.planeY = planeY;
  }

  public render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    waterMesh: THREE.Object3D
  ): void {
    waterMesh.updateWorldMatrix(true, false);
    this.reflectorWorldPosition.set(0, this.planeY, 0);
    camera.getWorldPosition(this.cameraWorldPosition);

    this.rotationMatrix.identity();
    this.normal.set(0, 1, 0);

    this.view.subVectors(this.reflectorWorldPosition, this.cameraWorldPosition);
    if (this.view.dot(this.normal) > 0) return;

    this.view.reflect(this.normal).negate();
    this.view.add(this.reflectorWorldPosition);

    this.rotationMatrix.extractRotation(camera.matrixWorld);
    this.lookAtPosition.set(0, 0, -1);
    this.lookAtPosition.applyMatrix4(this.rotationMatrix);
    this.lookAtPosition.add(this.cameraWorldPosition);

    this.targetPos.subVectors(this.reflectorWorldPosition, this.lookAtPosition);
    this.targetPos.reflect(this.normal).negate();
    this.targetPos.add(this.reflectorWorldPosition);

    this.camera.position.copy(this.view);
    this.camera.up.set(0, 1, 0);
    this.camera.up.applyMatrix4(this.rotationMatrix);
    this.camera.up.reflect(this.normal);
    this.camera.lookAt(this.targetPos);
    this.camera.near = (camera as THREE.PerspectiveCamera).near ?? 0.25;
    this.camera.far = (camera as THREE.PerspectiveCamera).far ?? 400;
    this.camera.updateMatrixWorld();
    this.camera.projectionMatrix.copy(camera.projectionMatrix);
    this.camera.projectionMatrix.elements[8] *= -1;
    this.camera.projectionMatrix.elements[12] *= -1;

    this.textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    this.textureMatrix.multiply(this.camera.projectionMatrix);
    this.textureMatrix.multiply(this.camera.matrixWorldInverse);

    this.plane.setFromNormalAndCoplanarPoint(this.normal, this.reflectorWorldPosition);
    this.plane.applyMatrix4(this.camera.matrixWorldInverse);
    this.clipPlane.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);

    const projectionMatrix = this.camera.projectionMatrix;
    this.q.x = (Math.sign(this.clipPlane.x) + projectionMatrix.elements[8]) / projectionMatrix.elements[0];
    this.q.y = (Math.sign(this.clipPlane.y) + projectionMatrix.elements[9]) / projectionMatrix.elements[5];
    this.q.z = -1.0;
    this.q.w = (1.0 + projectionMatrix.elements[10]) / projectionMatrix.elements[14];
    this.clipPlane.multiplyScalar(2.0 / this.clipPlane.dot(this.q));
    projectionMatrix.elements[2] = this.clipPlane.x;
    projectionMatrix.elements[6] = this.clipPlane.y;
    projectionMatrix.elements[10] = this.clipPlane.z + 1.0 - CLIP_BIAS;
    projectionMatrix.elements[14] = this.clipPlane.w;

    const hidden = hideForPlanarReflection(scene, waterMesh);
    const currentTarget = renderer.getRenderTarget();
    const currentXr = renderer.xr.enabled;
    const currentShadowAuto = renderer.shadowMap.autoUpdate;
    const currentTone = renderer.toneMapping;
    const currentAutoClear = renderer.autoClear;

    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = true;
    try {
      renderer.setRenderTarget(this.target);
      renderer.clear();
      renderer.render(scene, this.camera);
    } finally {
      restoreSkipScreenFx(hidden);
      renderer.setRenderTarget(currentTarget);
      renderer.xr.enabled = currentXr;
      renderer.shadowMap.autoUpdate = currentShadowAuto;
      renderer.toneMapping = currentTone;
      renderer.autoClear = currentAutoClear;
    }
  }

  public dispose(): void {
    this.target.dispose();
  }
}

export function bindPlanarReflection(
  material: THREE.Material,
  reflection: PlanarReflection | null
): void {
  const mat = material as THREE.ShaderMaterial;
  if (!mat.uniforms?.uHasPlanarReflection) return;
  if (!reflection) {
    mat.uniforms.uHasPlanarReflection.value = 0;
    mat.uniforms.uPlanarReflection.value = null;
    return;
  }
  mat.uniforms.uHasPlanarReflection.value = 1;
  mat.uniforms.uPlanarReflection.value = reflection.texture;
  mat.uniforms.uTextureMatrix.value.copy(reflection.textureMatrix);
}

export function planarWaterPlaneY(site: string, waterMesh: THREE.Object3D): number | null {
  if (site === 'misty_creek') return -0.055;
  if (site === 'coastal_town') {
    const y = new THREE.Vector3();
    waterMesh.getWorldPosition(y);
    return y.y;
  }
  return null;
}
