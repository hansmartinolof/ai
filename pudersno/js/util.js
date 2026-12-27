// Small shared helpers: math, seeded randomness, value noise, geometry merging.
import * as THREE from './three.module.min.js';

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

export function hash(n) {
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
  n ^= n >>> 15;
  return (n >>> 0) / 4294967296;
}
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const h2 = (ix, iy) => hash((ix * 374761393 + iy * 668265263) | 0);
export function noise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  return lerp(lerp(h2(ix, iy), h2(ix + 1, iy), fx), lerp(h2(ix, iy + 1), h2(ix + 1, iy + 1), fx), fy);
}
export function fbm(x, y, oct = 4) {
  let a = 0.5, s = 0, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise2(x, y); n += a; x = x * 2.03 + 7.1; y = y * 2.03 + 3.7; a *= 0.5; }
  return s / n;
}

// Smooth curve through [t, value] keys (Hermite with finite-difference tangents).
export function curve(keys) {
  const n = keys.length;
  const m = keys.map((k, i) => {
    const a = keys[Math.max(0, i - 1)], b = keys[Math.min(n - 1, i + 1)];
    return (b[1] - a[1]) / Math.max(1e-6, b[0] - a[0]);
  });
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 0;
    while (t > keys[i + 1][0]) i++;
    const h = keys[i + 1][0] - keys[i][0], x = (t - keys[i][0]) / h, x2 = x * x, x3 = x2 * x;
    return (2 * x3 - 3 * x2 + 1) * keys[i][1] + (x3 - 2 * x2 + x) * h * m[i] +
      (-2 * x3 + 3 * x2) * keys[i + 1][1] + (x3 - x2) * h * m[i + 1];
  };
}

// Merge geometries into one, with one draw group per material index.
// parts: [{ g: BufferGeometry, m: materialIndex, mat?: Matrix4, color?: THREE.Color }]
export function mergeGeoms(parts, withColor = false) {
  parts = parts.slice().sort((a, b) => a.m - b.m);
  let nv = 0, ni = 0;
  for (const p of parts) {
    if (!p.g.index) p.g = toIndexed(p.g);
    nv += p.g.attributes.position.count; ni += p.g.index.count;
  }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const col = withColor ? new Float32Array(nv * 3) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const out = new THREE.BufferGeometry();
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  let vo = 0, io = 0, curM = -1, gStart = 0;
  for (const p of parts) {
    const g = p.g, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, C = g.attributes.color;
    if (p.m !== curM) { if (curM >= 0) out.addGroup(gStart, io - gStart, curM); curM = p.m; gStart = io; }
    if (p.mat) nm.getNormalMatrix(p.mat);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i); if (p.mat) v.applyMatrix4(p.mat);
      pos[(vo + i) * 3] = v.x; pos[(vo + i) * 3 + 1] = v.y; pos[(vo + i) * 3 + 2] = v.z;
      if (N) { v.fromBufferAttribute(N, i); if (p.mat) v.applyMatrix3(nm).normalize(); nor[(vo + i) * 3] = v.x; nor[(vo + i) * 3 + 1] = v.y; nor[(vo + i) * 3 + 2] = v.z; }
      if (U) { uv[(vo + i) * 2] = U.getX(i); uv[(vo + i) * 2 + 1] = U.getY(i); }
      if (col) {
        if (C) { col[(vo + i) * 3] = C.getX(i); col[(vo + i) * 3 + 1] = C.getY(i); col[(vo + i) * 3 + 2] = C.getZ(i); }
        else { const c = p.color || WHITE; col[(vo + i) * 3] = c.r; col[(vo + i) * 3 + 1] = c.g; col[(vo + i) * 3 + 2] = c.b; }
      }
    }
    const I = g.index.array;
    const flip = p.mat && p.mat.determinant() < 0;
    for (let i = 0; i < I.length; i += 3) {
      idx[io + i] = I[i] + vo; idx[io + i + 1] = I[i + (flip ? 2 : 1)] + vo; idx[io + i + 2] = I[i + (flip ? 1 : 2)] + vo;
    }
    vo += P.count; io += I.length;
  }
  if (curM >= 0) out.addGroup(gStart, io - gStart, curM);
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
const WHITE = new THREE.Color(1, 1, 1);
function toIndexed(g) {
  const n = g.attributes.position.count, a = new Uint32Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  g.setIndex(new THREE.BufferAttribute(a, 1));
  return g;
}
export const mat4 = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
export const col = (hex) => new THREE.Color(hex);

// Canvas texture helper.
export function canvasTex(w, h, draw, opts = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = opts.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (opts.repeat !== false) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = opts.aniso || 8;
  return t;
}
