import * as THREE from 'three';

interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function readTextureImage(tex: THREE.Texture): RgbaImage | null {
  const img = tex.image as CanvasImageSource & { width?: number; height?: number };
  const width = img?.width ?? 0;
  const height = img?.height ?? 0;
  if (!img || width < 1 || height < 1) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, width, height);
  return { data: pixels.data, width, height };
}

function decodeNormal(data: Uint8ClampedArray, i: number): [number, number, number] {
  const nx = data[i] / 127.5 - 1;
  const ny = data[i + 1] / 127.5 - 1;
  const nz = data[i + 2] / 127.5 - 1;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function encodeNormal(nx: number, ny: number, nz: number): [number, number, number] {
  const len = Math.hypot(nx, ny, nz) || 1;
  return [
    Math.round(clamp(nx / len * 0.5 + 0.5, 0, 1) * 255),
    Math.round(clamp(ny / len * 0.5 + 0.5, 0, 1) * 255),
    Math.round(clamp(nz / len * 0.5 + 0.5, 0, 1) * 255),
  ];
}

function downsampleBox(src: RgbaImage): RgbaImage {
  const width = Math.max(1, src.width >> 1);
  const height = Math.max(1, src.height >> 1);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.min(src.height - 1, y * 2);
    const y1 = Math.min(src.height - 1, y0 + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.min(src.width - 1, x * 2);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const dst = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) {
        const a = src.data[(y0 * src.width + x0) * 4 + c];
        const b = src.data[(y0 * src.width + x1) * 4 + c];
        const d = src.data[(y1 * src.width + x0) * 4 + c];
        const e = src.data[(y1 * src.width + x1) * 4 + c];
        data[dst + c] = (a + b + d + e + 2) >> 2;
      }
    }
  }
  return { data, width, height };
}

function downsampleNormal(src: RgbaImage): { image: RgbaImage; avgLen: Float32Array } {
  const width = Math.max(1, src.width >> 1);
  const height = Math.max(1, src.height >> 1);
  const data = new Uint8ClampedArray(width * height * 4);
  const avgLen = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.min(src.height - 1, y * 2);
    const y1 = Math.min(src.height - 1, y0 + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.min(src.width - 1, x * 2);
      const x1 = Math.min(src.width - 1, x0 + 1);
      let nx = 0;
      let ny = 0;
      let nz = 0;
      const samples = [
        (y0 * src.width + x0) * 4,
        (y0 * src.width + x1) * 4,
        (y1 * src.width + x0) * 4,
        (y1 * src.width + x1) * 4,
      ];
      for (const i of samples) {
        const n = decodeNormal(src.data, i);
        nx += n[0];
        ny += n[1];
        nz += n[2];
      }
      nx *= 0.25;
      ny *= 0.25;
      nz *= 0.25;
      const len = Math.hypot(nx, ny, nz);
      avgLen[y * width + x] = clamp(len, 0, 1);
      const enc = encodeNormal(nx, ny, nz);
      const dst = (y * width + x) * 4;
      data[dst] = enc[0];
      data[dst + 1] = enc[1];
      data[dst + 2] = enc[2];
      data[dst + 3] = 255;
    }
  }
  return { image: { data, width, height }, avgLen };
}

/** Convert roughness to a Blinn-style specular power used by Toksvig. */
function roughnessToPower(roughness: number): number {
  const gloss = clamp(1 - roughness, 0, 1);
  return Math.pow(2, 10 * gloss + 1);
}

function powerToRoughness(power: number): number {
  const gloss = (Math.log2(Math.max(2, power)) - 1) / 10;
  return clamp(1 - gloss, 0.04, 1);
}

/**
 * Toksvig 2005: shortened averaged normals lose specular energy, so roughness
 * rises on coarser mips and distant bark blurs highlights instead of sparkling.
 */
function toksvigRoughness(roughness: number, avgNormalLen: number): number {
  const ns = roughnessToPower(roughness);
  const r = clamp(avgNormalLen, 1e-3, 1);
  const filtered = (ns * r) / (r + ns * (1 - r));
  return Math.max(roughness, powerToRoughness(filtered));
}

function applyToksvigToArm(arm: RgbaImage, avgLen: Float32Array): RgbaImage {
  const data = new Uint8ClampedArray(arm.data);
  const count = Math.min(avgLen.length, arm.width * arm.height);
  for (let i = 0; i < count; i++) {
    const rough = data[i * 4 + 1] / 255;
    data[i * 4 + 1] = Math.round(toksvigRoughness(rough, avgLen[i]) * 255);
  }
  return { data, width: arm.width, height: arm.height };
}

function resampleAvgLen(
  src: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Float32Array {
  const out = new Float32Array(dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * srcH / dstH));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x + 0.5) * srcW / dstW));
      out[y * dstW + x] = src[sy * srcW + sx];
    }
  }
  return out;
}

function imageToCanvas(image: RgbaImage): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const pixels = ctx.createImageData(image.width, image.height);
  pixels.data.set(image.data);
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

function mipCount(width: number, height: number): number {
  return Math.floor(Math.log2(Math.max(width, height))) + 1;
}

function assignMipmaps(tex: THREE.Texture, levels: RgbaImage[]): void {
  tex.mipmaps = levels.map((level) => imageToCanvas(level));
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
}

/**
 * Author renormalized normal mips and Toksvig roughness mips for a High PBR pair.
 * Base level stays the source map; coarser levels pick up normal variance.
 */
export function authorToksvigMips(normalMap: THREE.Texture, armMap: THREE.Texture): boolean {
  const nor0 = readTextureImage(normalMap);
  const arm0 = readTextureImage(armMap);
  if (!nor0 || !arm0) return false;

  const norLevels: RgbaImage[] = [nor0];
  const armLevels: RgbaImage[] = [arm0];
  const levels = Math.min(mipCount(nor0.width, nor0.height), mipCount(arm0.width, arm0.height));

  let nor = nor0;
  let arm = arm0;
  for (let i = 1; i < levels; i++) {
    const downNor = downsampleNormal(nor);
    const downArm = downsampleBox(arm);
    const avgLen =
      downArm.width === downNor.image.width && downArm.height === downNor.image.height
        ? downNor.avgLen
        : resampleAvgLen(downNor.avgLen, downNor.image.width, downNor.image.height, downArm.width, downArm.height);
    const toksvigArm = applyToksvigToArm(downArm, avgLen);
    norLevels.push(downNor.image);
    armLevels.push(toksvigArm);
    nor = downNor.image;
    arm = toksvigArm;
  }

  assignMipmaps(normalMap, norLevels);
  assignMipmaps(armMap, armLevels);
  return true;
}

export function copyAuthoredMips(src: THREE.Texture, dst: THREE.Texture): void {
  if (!src.mipmaps?.length) return;
  dst.mipmaps = src.mipmaps;
  dst.generateMipmaps = false;
  dst.minFilter = THREE.LinearMipmapLinearFilter;
  dst.needsUpdate = true;
}
