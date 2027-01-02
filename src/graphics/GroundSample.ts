/** Hex-tile and triplanar helpers for High ground and rock maps. */

export const HEX_TILE_GLSL = /* glsl */ `
vec2 hexHash2(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
}

void hexTriGrid(vec2 uv, out vec3 w, out vec2 id1, out vec2 id2, out vec2 id3) {
  mat2 toSkew = mat2(1.0, 0.0, -0.57735027, 1.15470054);
  vec2 skewed = toSkew * uv;
  vec2 baseId = floor(skewed);
  vec3 t = vec3(fract(skewed), 0.0);
  t.z = 1.0 - t.x - t.y;
  float s = step(0.0, -t.z);
  float s2 = 2.0 * s - 1.0;
  w = vec3(-t.z * s2, s - t.y * s2, s - t.x * s2);
  w = max(w, vec3(0.0));
  float wSum = max(w.x + w.y + w.z, 1e-4);
  w /= wSum;
  id1 = baseId + vec2(s, s);
  id2 = baseId + vec2(s, 1.0 - s);
  id3 = baseId + vec2(1.0 - s, s);
}

vec2 hexRotate(vec2 uv, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
}

vec4 hexSample(sampler2D tex, vec2 uv) {
  vec3 w;
  vec2 id1;
  vec2 id2;
  vec2 id3;
  hexTriGrid(uv, w, id1, id2, id3);
  vec2 h1 = hexHash2(id1);
  vec2 h2 = hexHash2(id2);
  vec2 h3 = hexHash2(id3);
  vec2 uv1 = hexRotate(uv, h1.x * 6.2831853) + h1;
  vec2 uv2 = hexRotate(uv, h2.x * 6.2831853) + h2;
  vec2 uv3 = hexRotate(uv, h3.x * 6.2831853) + h3;
  return texture2D(tex, uv1) * w.x + texture2D(tex, uv2) * w.y + texture2D(tex, uv3) * w.z;
}

vec3 hexSampleNormal(sampler2D tex, vec2 uv, vec2 scale) {
  vec3 w;
  vec2 id1;
  vec2 id2;
  vec2 id3;
  hexTriGrid(uv, w, id1, id2, id3);
  vec2 h1 = hexHash2(id1);
  vec2 h2 = hexHash2(id2);
  vec2 h3 = hexHash2(id3);
  float a1 = h1.x * 6.2831853;
  float a2 = h2.x * 6.2831853;
  float a3 = h3.x * 6.2831853;
  vec3 n1 = texture2D(tex, hexRotate(uv, a1) + h1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(tex, hexRotate(uv, a2) + h2).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(tex, hexRotate(uv, a3) + h3).xyz * 2.0 - 1.0;
  n1.xy = hexRotate(n1.xy, -a1) * scale;
  n2.xy = hexRotate(n2.xy, -a2) * scale;
  n3.xy = hexRotate(n3.xy, -a3) * scale;
  return normalize(n1 * w.x + n2 * w.y + n3 * w.z);
}
`;

export const TRIPLANAR_GLSL = /* glsl */ `
vec3 triplanarBlendWeights(vec3 worldNormal) {
  vec3 blend = pow(abs(worldNormal), vec3(4.0));
  return blend / max(blend.x + blend.y + blend.z, 1e-4);
}

vec4 triplanarSample(sampler2D tex, vec3 worldPos, vec3 worldNormal, float uvScale) {
  vec3 blend = triplanarBlendWeights(worldNormal);
  vec4 cx = texture2D(tex, worldPos.zy * uvScale);
  vec4 cy = texture2D(tex, worldPos.xz * uvScale);
  vec4 cz = texture2D(tex, worldPos.xy * uvScale);
  return cx * blend.x + cy * blend.y + cz * blend.z;
}

vec3 triplanarNormal(sampler2D tex, vec3 worldPos, vec3 worldNormal, float uvScale, vec2 nScale) {
  vec3 blend = triplanarBlendWeights(worldNormal);
  vec3 nx = texture2D(tex, worldPos.zy * uvScale).xyz * 2.0 - 1.0;
  vec3 ny = texture2D(tex, worldPos.xz * uvScale).xyz * 2.0 - 1.0;
  vec3 nz = texture2D(tex, worldPos.xy * uvScale).xyz * 2.0 - 1.0;
  nx.xy *= nScale;
  ny.xy *= nScale;
  nz.xy *= nScale;
  nx = vec3(nx.xy + worldNormal.zy, abs(nx.z) * worldNormal.x);
  ny = vec3(ny.xy + worldNormal.xz, abs(ny.z) * worldNormal.y);
  nz = vec3(nz.xy + worldNormal.xy, abs(nz.z) * worldNormal.z);
  return normalize(nx.zyx * blend.x + ny.xzy * blend.y + nz.xyz * blend.z);
}
`;
