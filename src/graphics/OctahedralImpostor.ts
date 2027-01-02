import * as THREE from 'three';
import { buildBackdropConiferCrownAssets } from './FoliageCardBuilder';
import { pbrAssets } from './PbrAssetManager';

/** Cheap backdrop proxies cast in every cascade and stay off the beauty camera. */
export const SHADOW_PROXY_LAYER = 4;

export const IMPOSTOR_GRID = 8;
export const IMPOSTOR_FRAME = 512;
export const IMPOSTOR_ATLAS = IMPOSTOR_GRID * IMPOSTOR_FRAME;

export type ImpostorSpecies = 'conifer' | 'dragon_tree';

export interface ImpostorAtlasSet {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  depth: THREE.Texture;
}

const atlasCache = new Map<ImpostorSpecies, ImpostorAtlasSet>();
const textureLoader = new THREE.TextureLoader();

export function hemiOctDecode(u: number, v: number): THREE.Vector3 {
  let x = u;
  let z = v;
  let y = 1 - Math.abs(x) - Math.abs(z);
  if (y < 0) {
    const ax = x;
    const az = z;
    x = (1 - Math.abs(az)) * Math.sign(ax || 1);
    z = (1 - Math.abs(ax)) * Math.sign(az || 1);
    y = 0;
  }
  return new THREE.Vector3(x, y, z).normalize();
}

export function hemiOctEncode(dir: THREE.Vector3): THREE.Vector2 {
  const n = dir.clone().normalize();
  const inv = 1 / Math.max(1e-5, Math.abs(n.x) + Math.abs(n.y) + Math.abs(n.z));
  let x = n.x * inv;
  let z = n.z * inv;
  if (n.y < 0) {
    const ax = x;
    x = (1 - Math.abs(z)) * Math.sign(ax || 1);
    z = (1 - Math.abs(ax)) * Math.sign(z || 1);
  }
  return new THREE.Vector2(x, z);
}

function configureAtlas(tex: THREE.Texture, srgb: boolean): THREE.Texture {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  // Atlas cells are stored crown-up. PlaneGeometry has v=1 at the top.
  tex.flipY = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 1;
  return tex;
}

export function loadImpostorAtlases(species: ImpostorSpecies): ImpostorAtlasSet {
  const cached = atlasCache.get(species);
  if (cached) return cached;
  const base = `./assets/impostors/${species}`;
  const set: ImpostorAtlasSet = {
    albedo: configureAtlas(textureLoader.load(`${base}_albedo.webp`), true),
    normal: configureAtlas(textureLoader.load(`${base}_normal.webp`), false),
    depth: configureAtlas(textureLoader.load(`${base}_depth.webp`), false),
  };
  atlasCache.set(species, set);
  return set;
}

export function buildBackdropBakeTree(species: ImpostorSpecies): THREE.Group {
  const group = new THREE.Group();
  if (species === 'dragon_tree') {
    const trunk = new THREE.Mesh(
      buildDragonTrunkGeometry(),
      new THREE.MeshStandardMaterial({ color: '#d4ccc0', roughness: 0.92 })
    );
    const crown = new THREE.Mesh(
      buildDragonCrownGeometry(),
      new THREE.MeshStandardMaterial({
        color: '#c5d4a8',
        vertexColors: true,
        side: THREE.DoubleSide,
        roughness: 0.9,
      })
    );
    const sprig = textureLoader.load('./assets/foliage/dragon_tree/sprig_512.webp');
    sprig.colorSpace = THREE.SRGBColorSpace;
    (crown.material as THREE.MeshStandardMaterial).map = sprig;
    (crown.material as THREE.MeshStandardMaterial).alphaTest = 0.36;
    group.add(trunk, crown);
    return group;
  }

  const bark = pbrAssets.getPbrSet('pine_bark', 'standard', { repeatX: 1, repeatY: 6 });
  const trunkGeo = new THREE.CylinderGeometry(0.08, 0.46, 18.5, 6);
  trunkGeo.translate(0, 9.25, 0);
  const trunk = new THREE.Mesh(
    trunkGeo,
    new THREE.MeshStandardMaterial({ map: bark.map, color: '#8f725d', roughness: 0.95 })
  );
  const crownAssets = buildBackdropConiferCrownAssets('high');
  const crown = new THREE.Mesh(
    crownAssets.geometry,
    new THREE.MeshStandardMaterial({
      map: crownAssets.map,
      color: '#ffffff',
      vertexColors: true,
      side: THREE.DoubleSide,
      alphaTest: 0.38,
      roughness: 0.88,
    })
  );
  group.add(trunk, crown);
  return group;
}

export function impostorBounds(species: ImpostorSpecies): { radius: number; height: number; centerY: number } {
  if (species === 'dragon_tree') return { radius: 4.4, height: 9.4, centerY: 4.5 };
  return { radius: 4.6, height: 23.4, centerY: 11.2 };
}

function buildDragonTrunkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const stem = new THREE.CylinderGeometry(0.28, 0.42, 4.4, 7);
  stem.translate(0, 2.2, 0);
  parts.push(stem);
  for (let b = 0; b < 6; b++) {
    const a = (b / 6) * Math.PI * 2;
    const rib = new THREE.CylinderGeometry(0.11, 0.19, 3.6, 5);
    rib.translate(0, 1.8, 0);
    rib.rotateZ(-0.68);
    rib.rotateY(a);
    rib.translate(0, 3.9, 0);
    parts.push(rib);
  }
  const totalVerts = parts.reduce((sum, g) => sum + (g.index ? g.index.count : g.attributes.position.count), 0);
  const mergedPos = new Float32Array(totalVerts * 3);
  const mergedNorm = new Float32Array(totalVerts * 3);
  const mergedUv = new Float32Array(totalVerts * 2);
  let vCursor = 0;
  for (const part of parts) {
    const nonIdx = part.index ? part.toNonIndexed() : part;
    const p = nonIdx.attributes.position;
    const n = nonIdx.attributes.normal;
    const u = nonIdx.attributes.uv;
    for (let vi = 0; vi < p.count; vi++) {
      mergedPos[vCursor * 3] = p.getX(vi);
      mergedPos[vCursor * 3 + 1] = p.getY(vi);
      mergedPos[vCursor * 3 + 2] = p.getZ(vi);
      mergedNorm[vCursor * 3] = n.getX(vi);
      mergedNorm[vCursor * 3 + 1] = n.getY(vi);
      mergedNorm[vCursor * 3 + 2] = n.getZ(vi);
      mergedUv[vCursor * 2] = u ? u.getX(vi) : 0;
      mergedUv[vCursor * 2 + 1] = u ? u.getY(vi) : 0;
      vCursor++;
    }
    if (nonIdx !== part) nonIdx.dispose();
    part.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(mergedUv, 2));
  return geo;
}

function buildDragonCrownGeometry(): THREE.BufferGeometry {
  const cardPos: number[] = [];
  const cardNorm: number[] = [];
  const cardUv: number[] = [];
  const cardCol: number[] = [];
  const cardIdx: number[] = [];
  const pushQuad = (
    cx: number,
    cy: number,
    cz: number,
    yaw: number,
    tilt: number,
    w: number,
    h: number,
    shade: number
  ) => {
    const baseV = cardPos.length / 3;
    const hw = w * 0.5;
    const cyw = Math.cos(yaw);
    const syw = Math.sin(yaw);
    const ct = Math.cos(tilt);
    const st = Math.sin(tilt);
    const corners: Array<[number, number, number, number]> = [
      [-hw, 0, 0, 0],
      [hw, 0, 1, 0],
      [hw, h, 1, 1],
      [-hw, h, 0, 1],
    ];
    for (const [lx, ly, u, v] of corners) {
      const ty = ly * ct;
      const tz = ly * st;
      cardPos.push(lx * cyw + tz * syw + cx, ty + cy, -lx * syw + tz * cyw + cz);
      cardNorm.push(0, 1, 0);
      cardUv.push(u, v);
      const vertShade = shade * (0.68 + v * 0.38);
      cardCol.push(0.62 * vertShade, 0.72 * vertShade, 0.6 * vertShade);
    }
    cardIdx.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
  };
  for (let r = 0; r < 10; r++) {
    const a = (r / 10) * Math.PI * 2;
    pushQuad(Math.cos(a) * 2.55, 6.25, Math.sin(a) * 2.55, a, 0.32, 2.35, 2.05, 0.92);
    pushQuad(Math.cos(a) * 2.55, 6.25, Math.sin(a) * 2.55, a + Math.PI * 0.5, 0.12, 2.25, 1.95, 0.86);
  }
  for (let r = 0; r < 6; r++) {
    const a = (r / 6) * Math.PI * 2 + 0.35;
    pushQuad(Math.cos(a) * 1.25, 6.75, Math.sin(a) * 1.25, a, 0.18, 2.45, 2.15, 1.0);
    pushQuad(Math.cos(a) * 1.25, 6.75, Math.sin(a) * 1.25, a + Math.PI * 0.5, 0.08, 2.35, 2.05, 0.96);
  }
  pushQuad(0, 7.05, 0, 0.2, 0.05, 2.5, 2.2, 1.04);
  pushQuad(0, 7.05, 0, 1.77, 0.05, 2.5, 2.2, 1.02);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(cardPos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(cardNorm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(cardUv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cardCol, 3));
  geo.setIndex(cardIdx);
  return geo;
}

export function createImpostorGeometry(species: ImpostorSpecies): THREE.PlaneGeometry {
  const { radius, height } = impostorBounds(species);
  const geo = new THREE.PlaneGeometry(radius * 2.15, height * 1.04);
  geo.translate(0, height * 0.5, 0);
  return geo;
}

export function createImpostorMaterial(species: ImpostorSpecies): THREE.MeshStandardMaterial {
  const atlases = loadImpostorAtlases(species);
  const mat = new THREE.MeshStandardMaterial({
    map: atlases.albedo,
    normalMap: atlases.normal,
    color: '#ffffff',
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
    alphaTest: 0.28,
    alphaToCoverage: true,
    envMapIntensity: 0.34,
  });
  mat.customProgramCacheKey = () => `octahedral-impostor-ign-lod-${species}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uImpostorAlbedo = { value: atlases.albedo };
    shader.uniforms.uImpostorNormal = { value: atlases.normal };
    shader.uniforms.uImpostorDepth = { value: atlases.depth };
    shader.uniforms.uImpostorGrid = { value: IMPOSTOR_GRID };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aFade;
        attribute float aLod;
        varying float vBgFade;
        varying float vBgLod;
        varying vec3 vImpostorWorld;
        varying vec3 vImpostorCenter;
        varying vec2 vImpostorUv;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vBgFade = aFade;
        vBgLod = aLod;
        float sx = length(instanceMatrix[0].xyz);
        float sy = length(instanceMatrix[1].xyz);
        vec3 instCenter = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
        vec3 toCam = cameraPosition - instCenter;
        vec3 flatCam = normalize(vec3(toCam.x, 0.0, toCam.z) + vec3(1e-4, 0.0, 0.0));
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), flatCam));
        vImpostorWorld = instCenter + right * transformed.x * sx + vec3(0.0, 1.0, 0.0) * transformed.y * sy;
        vImpostorCenter = instCenter;
        vImpostorUv = uv;`
      )
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = viewMatrix * vec4(vImpostorWorld, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vViewPosition = -mvPosition.xyz;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
          vec4 worldPosition = vec4(vImpostorWorld, 1.0);
        #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uImpostorAlbedo;
        uniform sampler2D uImpostorNormal;
        uniform sampler2D uImpostorDepth;
        uniform float uImpostorGrid;
        varying float vBgFade;
        varying float vBgLod;
        varying vec3 vImpostorWorld;
        varying vec3 vImpostorCenter;
        varying vec2 vImpostorUv;
        vec2 hemiOctEncode(vec3 dir) {
          vec3 n = normalize(dir);
          float inv = 1.0 / max(1e-5, abs(n.x) + abs(n.y) + abs(n.z));
          vec2 e = n.xz * inv;
          if (n.y < 0.0) {
            e = (1.0 - abs(e.yx)) * sign(e + 1e-5);
          }
          return e;
        }
        vec2 impostorAtlasUv(vec2 frameUv, vec3 viewDir) {
          vec2 oct = hemiOctEncode(viewDir) * 0.5 + 0.5;
          vec2 cell = clamp(oct * uImpostorGrid, vec2(0.0), vec2(uImpostorGrid - 0.001));
          vec2 cellId = floor(cell);
          return (cellId + clamp(frameUv, 0.02, 0.98)) / uImpostorGrid;
        }
        vec2 impostorParallaxUv(vec2 frameUv, vec3 viewDir) {
          vec3 up = vec3(0.0, 1.0, 0.0);
          vec3 flatView = normalize(vec3(viewDir.x, 0.0, viewDir.z) + vec3(1e-4, 0.0, 0.0));
          vec3 right = normalize(cross(up, flatView));
          float depth = texture2D(uImpostorDepth, impostorAtlasUv(frameUv, viewDir)).r;
          vec2 shift = vec2(dot(viewDir, right), viewDir.y) * (depth - 0.5) * 0.07;
          return clamp(frameUv + shift, 0.02, 0.98);
        }
        float bgBayer4x4(vec2 p) {
          int x = int(mod(p.x, 4.0));
          int y = int(mod(p.y, 4.0));
          int idx = y * 4 + x;
          if (idx == 0) return 0.0 / 16.0;
          if (idx == 1) return 8.0 / 16.0;
          if (idx == 2) return 2.0 / 16.0;
          if (idx == 3) return 10.0 / 16.0;
          if (idx == 4) return 12.0 / 16.0;
          if (idx == 5) return 4.0 / 16.0;
          if (idx == 6) return 14.0 / 16.0;
          if (idx == 7) return 6.0 / 16.0;
          if (idx == 8) return 3.0 / 16.0;
          if (idx == 9) return 11.0 / 16.0;
          if (idx == 10) return 1.0 / 16.0;
          if (idx == 11) return 9.0 / 16.0;
          if (idx == 12) return 15.0 / 16.0;
          if (idx == 13) return 7.0 / 16.0;
          if (idx == 14) return 13.0 / 16.0;
          return 5.0 / 16.0;
        }
        float bgIgn(vec2 p) {
          return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
        }`
      )
      .replace(
        '#include <map_fragment>',
        `        vec3 impostorView = normalize(cameraPosition - vImpostorCenter);
        vec2 frameUv = impostorParallaxUv(vImpostorUv, impostorView);
        vec2 atlasUv = impostorAtlasUv(frameUv, impostorView);
        vec4 albedoSample = texture2D(uImpostorAlbedo, atlasUv);
        diffuseColor *= albedoSample;
        diffuseColor.rgb *= mix(0.70, 1.06, clamp(vImpostorUv.y, 0.0, 1.0));`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `        vec3 impostorN = texture2D(uImpostorNormal, atlasUv).xyz * 2.0 - 1.0;
        vec3 viewN = normalize((viewMatrix * vec4(impostorN, 0.0)).xyz);
        vec3 faceN = normalize((viewMatrix * vec4(normalize(cameraPosition - vImpostorWorld), 0.0)).xyz);
        normal = normalize(mix(faceN, viewN, 0.82));`
      )
      .replace(
        '#include <dithering_fragment>',
        `if (vBgFade < 0.995) {
          if (vBgFade < 0.03) discard;
          #ifdef USE_FOG
            gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, (1.0 - vBgFade) * 0.55);
          #endif
          float bayer = bgBayer4x4(floor(gl_FragCoord.xy));
          if (vBgFade <= bayer) discard;
        }
        if (vBgLod < 0.995) {
          if (vBgLod < 0.03) discard;
          float lodNoise = bgIgn(floor(gl_FragCoord.xy));
          // vBgLod is impostor amount. Cards keep pixels where noise < cardLod,
          // so impostors fill the complementary pixels.
          if (vBgLod < 1.0 - lodNoise) discard;
        }
        #include <dithering_fragment>`
      );
  };
  return mat;
}

function appendProxyPart(
  targetPos: number[],
  targetNor: number[],
  geometry: THREE.BufferGeometry
): void {
  const src = geometry.index ? geometry.toNonIndexed() : geometry;
  const p = src.attributes.position;
  const n = src.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    targetPos.push(p.getX(i), p.getY(i), p.getZ(i));
    targetNor.push(n.getX(i), n.getY(i), n.getZ(i));
  }
  if (src !== geometry) src.dispose();
  geometry.dispose();
}

export function createImpostorShadowProxy(species: ImpostorSpecies): THREE.BufferGeometry {
  const { radius, height } = impostorBounds(species);
  const pos: number[] = [];
  const nor: number[] = [];

  const trunk = new THREE.CylinderGeometry(0.12, 0.38, height * 0.72, 12);
  trunk.translate(0, height * 0.36, 0);
  appendProxyPart(pos, nor, trunk);

  // Round crown volumes so the ground shadow reads as a canopy, not a 6-sided cone.
  if (species === 'dragon_tree') {
    const crown = new THREE.SphereGeometry(radius * 0.78, 16, 10);
    crown.scale(1.05, 0.42, 1.05);
    crown.translate(0, height * 0.72, 0);
    appendProxyPart(pos, nor, crown);
  } else {
    const lower = new THREE.SphereGeometry(radius * 0.7, 16, 10);
    lower.scale(1.0, 0.78, 1.0);
    lower.translate(0, height * 0.4, 0);
    appendProxyPart(pos, nor, lower);
    const mid = new THREE.SphereGeometry(radius * 0.5, 14, 9);
    mid.scale(1.0, 0.92, 1.0);
    mid.translate(0, height * 0.62, 0);
    appendProxyPart(pos, nor, mid);
    const tip = new THREE.SphereGeometry(radius * 0.28, 12, 8);
    tip.scale(0.9, 1.35, 0.9);
    tip.translate(0, height * 0.82, 0);
    appendProxyPart(pos, nor, tip);
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return merged;
}
