import * as THREE from 'three';

function materialList(material: THREE.Material | THREE.Material[]): THREE.Material[] {
  return Array.isArray(material) ? material : [material];
}

function isAlphaTestedCutout(mat: THREE.Material): boolean {
  return (mat.alphaTest ?? 0) > 0 && mat.transparent !== true;
}

function materialSkipsScreenFx(mat: THREE.Material): boolean {
  if (isAlphaTestedCutout(mat)) return false;
  if (mat.transparent) return true;
  if (mat.depthWrite === false && mat.opacity < 0.999) return true;
  return false;
}

/**
 * Later High screen-space passes (AO, contact shadows, SSR) skip these meshes.
 * Alpha-tested foliage stays in the depth pass so crowns still occlude.
 */
function ancestorSkipsScreenFx(obj: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = obj;
  while (current) {
    const data = current.userData ?? {};
    if (
      data.skipScreenFx === true ||
      data.part === 'water' ||
      data.isSky === true ||
      data.isParticle === true ||
      data.isOverlay === true
    ) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

export function tagSkipScreenFx(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const drawable = obj as THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite;
    const isDrawable =
      (drawable as THREE.Mesh).isMesh === true ||
      (drawable as THREE.Points).isPoints === true ||
      (drawable as THREE.Line).isLine === true ||
      (drawable as THREE.Sprite).isSprite === true;
    if (!isDrawable) return;

    if (ancestorSkipsScreenFx(obj)) {
      obj.userData.skipScreenFx = true;
      return;
    }

    const mats = materialList((drawable as THREE.Mesh).material).filter(Boolean);
    if (mats.some(materialSkipsScreenFx)) {
      obj.userData.skipScreenFx = true;
    }
  });
}

export function markSkipScreenFx(obj: THREE.Object3D, extra: Record<string, unknown> = {}): void {
  obj.userData = { ...obj.userData, ...extra, skipScreenFx: true };
}

/** Hide skip-tagged drawables and return the objects whose visibility changed. */
export function hideSkipScreenFx(root: THREE.Object3D): THREE.Object3D[] {
  const hidden: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj.userData?.skipScreenFx === true && obj.visible) {
      obj.visible = false;
      hidden.push(obj);
    }
  });
  return hidden;
}

export function restoreSkipScreenFx(hidden: THREE.Object3D[]): void {
  for (const obj of hidden) obj.visible = true;
}
