import * as THREE from 'three';
import {
  IMPOSTOR_ATLAS,
  IMPOSTOR_FRAME,
  IMPOSTOR_GRID,
  buildBackdropBakeTree,
  hemiOctDecode,
  impostorBounds,
  type ImpostorSpecies,
} from '../graphics/OctahedralImpostor';

type AtlasPixels = { albedo: string; normal: string; depth: string };

function canvasFromPixels(pixels: Uint8Array, size: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d context missing');
  const image = ctx.createImageData(size, size);
  image.data.set(pixels);
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

function readTarget(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget): Uint8Array {
  // MSAA targets resolve into the sampled texture only when unbound.
  renderer.setRenderTarget(null);
  const pixels = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, pixels);
  return pixels;
}

function dilateAtlasRgb(atlas: Uint8Array): void {
  const src = new Uint8Array(atlas);
  for (let cellY = 0; cellY < IMPOSTOR_GRID; cellY++) {
    for (let cellX = 0; cellX < IMPOSTOR_GRID; cellX++) {
      const x0 = cellX * IMPOSTOR_FRAME;
      const y0 = cellY * IMPOSTOR_FRAME;
      for (let y = 0; y < IMPOSTOR_FRAME; y++) {
        for (let x = 0; x < IMPOSTOR_FRAME; x++) {
          const dst = ((y0 + y) * IMPOSTOR_ATLAS + (x0 + x)) * 4;
          if (src[dst + 3] >= 20) continue;
          let found = false;
          for (let radius = 1; radius <= 5 && !found; radius++) {
            for (let oy = -radius; oy <= radius && !found; oy++) {
              for (let ox = -radius; ox <= radius; ox++) {
                const sx = x + ox;
                const sy = y + oy;
                if (sx < 0 || sy < 0 || sx >= IMPOSTOR_FRAME || sy >= IMPOSTOR_FRAME) continue;
                const sample = ((y0 + sy) * IMPOSTOR_ATLAS + (x0 + sx)) * 4;
                if (src[sample + 3] < 20) continue;
                atlas[dst] = src[sample];
                atlas[dst + 1] = src[sample + 1];
                atlas[dst + 2] = src[sample + 2];
                found = true;
                break;
              }
            }
          }
        }
      }
    }
  }
}

function blitFrame(
  atlas: Uint8Array,
  frame: Uint8Array,
  cellX: number,
  cellY: number
): void {
  for (let y = 0; y < IMPOSTOR_FRAME; y++) {
    const srcY = IMPOSTOR_FRAME - 1 - y;
    for (let x = 0; x < IMPOSTOR_FRAME; x++) {
      const src = (srcY * IMPOSTOR_FRAME + x) * 4;
      const dstX = cellX * IMPOSTOR_FRAME + x;
      const dstY = cellY * IMPOSTOR_FRAME + y;
      const dst = (dstY * IMPOSTOR_ATLAS + dstX) * 4;
      atlas[dst] = frame[src];
      atlas[dst + 1] = frame[src + 1];
      atlas[dst + 2] = frame[src + 2];
      atlas[dst + 3] = frame[src + 3];
    }
  }
}

async function waitForTextures(root: THREE.Object3D): Promise<void> {
  const pending: Promise<void>[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const material = mesh.material as THREE.MeshStandardMaterial | undefined;
    const map = material?.map;
    if (!map) return;
    if (map.image) return;
    pending.push(
      new Promise((resolve) => {
        const start = performance.now();
        const tick = () => {
          if (map.image || performance.now() - start > 4000) resolve();
          else setTimeout(tick, 50);
        };
        tick();
      })
    );
  });
  await Promise.all(pending);
}

async function bakeSpecies(species: ImpostorSpecies): Promise<AtlasPixels> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(IMPOSTOR_FRAME, IMPOSTOR_FRAME, false);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  const tree = buildBackdropBakeTree(species);
  scene.add(tree);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x889977, 1.15));
  const key = new THREE.DirectionalLight(0xffffff, 1.35);
  key.position.set(4, 8, 3);
  scene.add(key);
  await waitForTextures(tree);

  const bounds = impostorBounds(species);
  const quadW = bounds.radius * 2.15;
  const quadH = bounds.height * 1.04;
  const camera = new THREE.OrthographicCamera(-quadW / 2, quadW / 2, quadH / 2, -quadH / 2, 0.2, 80);
  const albedoTarget = new THREE.WebGLRenderTarget(IMPOSTOR_FRAME, IMPOSTOR_FRAME, {
    type: THREE.UnsignedByteType,
    samples: 4,
  });
  albedoTarget.texture.colorSpace = THREE.SRGBColorSpace;
  // Normal and depth stay on a non-MSAA target so the resolve does not average
  // covered samples against the clear color and darken silhouette edges.
  const dataTarget = new THREE.WebGLRenderTarget(IMPOSTOR_FRAME, IMPOSTOR_FRAME, {
    type: THREE.UnsignedByteType,
  });
  dataTarget.texture.colorSpace = THREE.NoColorSpace;

  const albedoAtlas = new Uint8Array(IMPOSTOR_ATLAS * IMPOSTOR_ATLAS * 4);
  const normalAtlas = new Uint8Array(IMPOSTOR_ATLAS * IMPOSTOR_ATLAS * 4);
  const depthAtlas = new Uint8Array(IMPOSTOR_ATLAS * IMPOSTOR_ATLAS * 4);

  const cutoutPars = `
    uniform sampler2D map;
    uniform float alphaTest;
    uniform float useMap;
    varying vec2 vUv;
  `;
  const cutoutDiscard = `
    float cutoutAlpha = useMap > 0.5 ? texture2D(map, vUv).a : 1.0;
    if (cutoutAlpha < alphaTest) discard;
  `;
  const normalMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      map: { value: null },
      alphaTest: { value: 0 },
      useMap: { value: 0 },
    },
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      ${cutoutPars}
      varying vec3 vWorldNormal;
      void main() {
        ${cutoutDiscard}
        vec3 n = normalize(vWorldNormal);
        gl_FragColor = vec4(n * 0.5 + 0.5, cutoutAlpha);
      }
    `,
  });
  const depthMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      map: { value: null },
      alphaTest: { value: 0 },
      useMap: { value: 0 },
      uNearDepth: { value: 0 },
      uFarDepth: { value: 1 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying float vViewDepth;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      ${cutoutPars}
      uniform float uNearDepth;
      uniform float uFarDepth;
      varying float vViewDepth;
      void main() {
        ${cutoutDiscard}
        float d = clamp((vViewDepth - uNearDepth) / max(1e-4, uFarDepth - uNearDepth), 0.0, 1.0);
        gl_FragColor = vec4(vec3(d), cutoutAlpha);
      }
    `,
  });

  const dummyMap = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  dummyMap.needsUpdate = true;
  normalMat.uniforms.map.value = dummyMap;
  depthMat.uniforms.map.value = dummyMap;

  const original: Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }> = [];
  const albedoMats: THREE.MeshBasicMaterial[] = [];
  tree.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    original.push({ mesh, material: mesh.material });
    const src = mesh.material as THREE.MeshStandardMaterial;
    const basic = new THREE.MeshBasicMaterial({
      map: src.map ?? null,
      color: src.color?.clone() ?? new THREE.Color('#ffffff'),
      vertexColors: src.vertexColors === true,
      side: src.side,
      alphaTest: src.alphaTest ?? 0,
      alphaToCoverage: true,
      transparent: false,
    });
    albedoMats.push(basic);
    mesh.material = basic;
    original[original.length - 1].material = basic;
  });

  const center = new THREE.Vector3(0, bounds.centerY, 0);
  const distance = Math.max(bounds.height, bounds.radius * 2) * 1.35;

  for (let gy = 0; gy < IMPOSTOR_GRID; gy++) {
    for (let gx = 0; gx < IMPOSTOR_GRID; gx++) {
      const u = ((gx + 0.5) / IMPOSTOR_GRID) * 2 - 1;
      const v = ((gy + 0.5) / IMPOSTOR_GRID) * 2 - 1;
      const dir = hemiOctDecode(u, v);
      camera.position.copy(center).addScaledVector(dir, distance);
      camera.up.set(0, 1, 0);
      camera.lookAt(center);
      camera.updateMatrixWorld();
      const depthPad = Math.max(bounds.radius, bounds.height * 0.35);
      depthMat.uniforms.uNearDepth.value = distance - depthPad;
      depthMat.uniforms.uFarDepth.value = distance + depthPad;

      for (const entry of original) entry.mesh.material = entry.material;
      renderer.setRenderTarget(albedoTarget);
      renderer.clear();
      renderer.render(scene, camera);
      blitFrame(albedoAtlas, readTarget(renderer, albedoTarget), gx, gy);

      for (const entry of original) {
        const src = entry.material as THREE.MeshBasicMaterial;
        normalMat.uniforms.map.value = src.map ?? dummyMap;
        normalMat.uniforms.alphaTest.value = src.alphaTest ?? 0;
        normalMat.uniforms.useMap.value = src.map ? 1 : 0;
        entry.mesh.material = normalMat;
      }
      renderer.setRenderTarget(dataTarget);
      renderer.clear();
      renderer.render(scene, camera);
      blitFrame(normalAtlas, readTarget(renderer, dataTarget), gx, gy);

      for (const entry of original) {
        const src = entry.material as THREE.MeshBasicMaterial;
        depthMat.uniforms.map.value = src.map ?? dummyMap;
        depthMat.uniforms.alphaTest.value = src.alphaTest ?? 0;
        depthMat.uniforms.useMap.value = src.map ? 1 : 0;
        entry.mesh.material = depthMat;
      }
      renderer.setRenderTarget(dataTarget);
      renderer.clear();
      renderer.render(scene, camera);
      blitFrame(depthAtlas, readTarget(renderer, dataTarget), gx, gy);
    }
  }

  dummyMap.dispose();
  for (const mat of albedoMats) mat.dispose();
  renderer.dispose();
  albedoTarget.dispose();
  dataTarget.dispose();
  dilateAtlasRgb(albedoAtlas);
  dilateAtlasRgb(normalAtlas);
  dilateAtlasRgb(depthAtlas);
  return {
    albedo: canvasFromPixels(albedoAtlas, IMPOSTOR_ATLAS),
    normal: canvasFromPixels(normalAtlas, IMPOSTOR_ATLAS),
    depth: canvasFromPixels(depthAtlas, IMPOSTOR_ATLAS),
  };
}

const api = {
  bakeAll: async () => ({
    conifer: await bakeSpecies('conifer'),
    dragon_tree: await bakeSpecies('dragon_tree'),
  }),
};

(window as unknown as { __impostorBake?: typeof api }).__impostorBake = api;
