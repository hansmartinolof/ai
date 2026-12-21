// Everything you see on the island: terrain chunks, roads, city, landmarks, trees, breakables, lamps.
import * as THREE from './three.module.min.js';
import { clamp, lerp, sm, rng, hash, fbm, noise2, mergeGeoms, mat4, col, canvasTex } from './util.js';
import * as I from './island.js';
import { CELL, N, HALF, G1, H, roadD, terrainH, edges, nodes, CITY, AIR, HARBOR, PEAK, LAKE, WIND, PLACES, SHOPS, place, addBox, addCircle } from './island.js';

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _c = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const TRS = (x, y, z, ry = 0, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0) => { _e.set(rx, ry, rz, 'YXZ'); return _m.compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz)); };

// ---------- additive light sprites ----------
export class Glow {
  constructor(scene, n) {
    const g = this.geo = new THREE.BufferGeometry(); this.n = n;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1));
    this.mat = new THREE.ShaderMaterial({ uniforms: { uScale: { value: 500 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float size; attribute vec3 color; varying vec3 vC; uniform float uScale;
        void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; float px=size*uScale/max(-mv.z,1.); vC=color*min(1.,px*px*.25); gl_PointSize=clamp(px,2.,220.); }`,
      fragmentShader: `varying vec3 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=pow(max(1.-d,0.),2.2); gl_FragColor=vec4(vC*a,1.); }` });
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 5; scene.add(this.pts);
  }
  set(i, x, y, z, r, g, b, size) { const P = this.geo.attributes.position.array, C = this.geo.attributes.color.array; P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; C[i * 3] = r; C[i * 3 + 1] = g; C[i * 3 + 2] = b; this.geo.attributes.size.array[i] = size; }
  commit() { const a = this.geo.attributes; a.position.needsUpdate = a.color.needsUpdate = a.size.needsUpdate = true; }
}

// ---------- textures ----------
const tileNoise = (x, y, f, w, h) => { const u = x / w, v = y / h; return lerp(lerp(noise2(x / f, y / f), noise2((x - w) / f, y / f), u), lerp(noise2(x / f, (y - h) / f), noise2((x - w) / f, (y - h) / f), u), v); };
const asphaltTex = () => canvasTex(512, 512, (g, w, h) => {
  const r = rng(7), id = g.createImageData(w, h), d = id.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = 78 + (tileNoise(x, y, 90, w, h) - 0.5) * 26 + (r() - 0.5) * 34 + (r() < 0.02 ? 26 : 0), i = (y * w + x) * 4; d[i] = v; d[i + 1] = v; d[i + 2] = v * 1.04; d[i + 3] = 255; }
  g.putImageData(id, 0, 0);
}, { aniso: 16 });
const gravelTex = () => canvasTex(512, 512, (g, w, h) => {
  const r = rng(9), id = g.createImageData(w, h), d = id.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = 140 + (tileNoise(x, y, 60, w, h) - 0.5) * 50 + (r() - 0.5) * 60, i = (y * w + x) * 4; d[i] = v; d[i + 1] = v * 0.88; d[i + 2] = v * 0.7; d[i + 3] = 255; }
  g.putImageData(id, 0, 0);
});
const groundTex = () => canvasTex(512, 512, (g, w, h) => {
  const id = g.createImageData(w, h), d = id.data, r = rng(3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const n = 0.45 * tileNoise(x, y, 60, w, h) + 0.3 * tileNoise(x, y, 17, w, h) + 0.15 * tileNoise(x, y, 5, w, h) + 0.1 * r(), veg = sm(0.5, 0.62, tileNoise(x + 99, y + 31, 40, w, h));
    const v = 135 + n * 130, i = (y * w + x) * 4; d[i] = v * lerp(1.03, 0.8, veg); d[i + 1] = v * lerp(1, 0.9, veg); d[i + 2] = v * lerp(0.95, 0.72, veg); d[i + 3] = 255;
  }
  g.putImageData(id, 0, 0);
});
// 8 x 8 window cells. style 0 flats, 1 office bands
function facade(style, emissive) {
  return canvasTex(512, 512, (g, w, h) => {
    const r = rng(21 + style), S = 64;
    g.fillStyle = emissive ? '#000' : style ? '#aeb4bb' : '#e4e0d8'; g.fillRect(0, 0, w, h);
    if (!emissive) for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(0,0,0,${r() * 0.05})`; g.fillRect(r() * w, r() * h, 20 + r() * 60, 1 + r() * 3); }
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const lit = r() < 0.34, warm = r(), X = x * S, Y = y * S, [a, b, c, d] = style ? [3, 12, 58, 38] : [17, 14, 30, 36];
      if (emissive) { if (!lit) continue; g.globalAlpha = 0.45 + r() * 0.55; g.fillStyle = warm < 0.65 ? '#ffbf74' : warm < 0.88 ? '#ffe9c4' : '#a9d4ff'; g.fillRect(X + a, Y + b, c, d); g.globalAlpha = 1; continue; }
      if (!style) { g.fillStyle = '#f4f1ea'; g.fillRect(X + a - 3, Y + b - 3, c + 6, d + 6); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(X + a - 4, Y + b + d + 3, c + 8, 3); }
      const gr = g.createLinearGradient(0, Y + b, 0, Y + b + d); gr.addColorStop(0, style ? '#5f7f99' : '#4d5f70'); gr.addColorStop(1, style ? '#22323f' : '#1b232b'); g.fillStyle = gr; g.fillRect(X + a, Y + b, c, d);
      if (!style) { g.fillStyle = '#f4f1ea'; g.fillRect(X + a + c / 2 - 1.5, Y + b, 3, d); if (r() < 0.3) { g.fillStyle = 'rgba(240,225,200,.55)'; g.fillRect(X + a, Y + b, c, d * (0.3 + r() * 0.5)); } }
      else { g.fillStyle = '#7d858d'; g.fillRect(X + 30, Y + b, 3, d); }
    }
  }, { aniso: 8 });
}
const SIGNS = ['KAFFE', 'BILDELAR', 'FIKA', 'JÄRN & LACK', 'PIZZERIA', 'DÄCK', 'BOKLÅDAN', 'SERVISEN', 'ISGLASS', 'CYKEL', 'BAGERI', 'RADIO'];
function shopTex(emissive) {
  return canvasTex(2048, 256, (g, w, h) => {
    const r = rng(5), n = 8, S = w / n, hues = [12, 200, 340, 45, 150, 25, 265, 95];
    g.fillStyle = emissive ? '#000' : '#4c4a48'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < n; i++) {
      const X = i * S, c = `hsl(${hues[i]},62%,${emissive ? 45 : 38}%)`;
      if (!emissive) { g.fillStyle = '#2a2928'; g.fillRect(X, 0, 8, h); g.fillStyle = c; g.fillRect(X + 8, 22, S - 16, 46); for (let k = 0; k < 10; k++) { g.fillStyle = k % 2 ? c : '#efe9dc'; g.fillRect(X + 8 + k * (S - 16) / 10, 72, (S - 16) / 10, 26); } }
      const gr = g.createLinearGradient(0, 98, 0, h - 20); gr.addColorStop(0, emissive ? '#caa36a' : '#69757d'); gr.addColorStop(1, emissive ? '#5d4322' : '#262b30'); g.fillStyle = gr; g.fillRect(X + 16, 98, S - 90, h - 122); g.fillRect(X + S - 62, 98, 46, h - 100);
      if (!emissive) { g.fillStyle = 'rgba(0,0,0,.35)'; for (let k = 0; k < 5; k++) g.fillRect(X + 26 + k * 30, h - 60 - r() * 40, 16, 36); }
      g.fillStyle = emissive ? '#fff3da' : '#fbf6ea'; g.font = '700 32px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(SIGNS[(i * 5) % SIGNS.length], X + S / 2, 46, S - 40);
    }
  }, { aniso: 8 });
}
const signTex = (lines, bg = '#0b4f9a', fg = '#fff', w = 512, h = 192) => canvasTex(w, h, (g) => {
  g.fillStyle = bg; g.fillRect(0, 0, w, h); g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(9, 9, w - 18, h - 18); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((t, i) => { const px = (h - 44) / lines.length * (i ? 0.62 : 0.84); g.font = `italic 800 ${px}px "Arial Narrow", Arial, sans-serif`; g.fillText(t, w / 2, h * (i + 0.5) / lines.length + (i ? 2 : 6), w - 44); });
}, { repeat: false });

// ---------- geometry helpers ----------
function colorize(g, fn) {
  const P = g.attributes.position, c = new Float32Array(P.count * 3), k = new THREE.Color();
  for (let i = 0; i < P.count; i++) { fn(k, P.getX(i), P.getY(i), P.getZ(i)); c[i * 3] = k.r; c[i * 3 + 1] = k.g; c[i * 3 + 2] = k.b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
}
function blob(detail, sx, sy, sz, rough, seed) {
  const g = new THREE.IcosahedronGeometry(1, detail), P = g.attributes.position;
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i), k = 1 + (fbm(x * 1.7 + seed, y * 1.7 + z * 1.3 + seed, 2) - 0.5) * rough; P.setXYZ(i, x * k * sx, y * k * sy, z * k * sz); }
  // smooth normals: point away from the centre
  const nn = new Float32Array(P.count * 3); for (let i = 0; i < P.count; i++) { _p.set(P.getX(i) / sx, P.getY(i) / sy, P.getZ(i) / sz).normalize(); nn[i * 3] = _p.x; nn[i * 3 + 1] = _p.y; nn[i * 3 + 2] = _p.z; }
  g.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); return g;
}
const TR = col(0x4a3423);
const treeConifer = () => {
  const g1 = col(0x1d3a1e), g2 = col(0x466a30), parts = [{ g: colorize(new THREE.CylinderGeometry(0.13, 0.2, 1.6, 5, 1, true).translate(0, 0.8, 0), (k) => k.copy(TR)), m: 0 }];
  for (let i = 0; i < 4; i++) { const r = 1.6 - i * 0.34, y = 1.1 + i * 1.3; parts.push({ g: colorize(new THREE.ConeGeometry(r, 2.4, 8, 1, true).translate(0, y + 1.2, 0), (k, x, yy) => k.copy(g1).lerp(g2, clamp((yy - y) / 2.4, 0, 1))), m: 0 }); }
  return mergeGeoms(parts, true);
};
const treeLeafy = () => {
  const g1 = col(0x2c4d20), g2 = col(0x7a9a3c), parts = [{ g: colorize(new THREE.CylinderGeometry(0.14, 0.24, 2.6, 5, 1, true).translate(0, 1.3, 0), (k) => k.copy(TR)), m: 0 }];
  for (const [x, y, z, s, sd] of [[0, 4.5, 0, 2.0, 14], [1.1, 3.6, 0.5, 1.35, 3], [-0.9, 3.7, -0.8, 1.4, 8]]) parts.push({ g: colorize(blob(1, s, s * 0.95, s, 0.5, sd).translate(x, y, z), (k, a, b) => k.copy(g1).lerp(g2, sm(2.4, 6.2, b))), m: 0 });
  return mergeGeoms(parts, true);
};
const treeBirch = () => {
  const g1 = col(0x4d6a26), g2 = col(0xa3b548), w = col(0xd9d6cc), b = col(0x33302c), parts = [{ g: colorize(new THREE.CylinderGeometry(0.08, 0.15, 5, 5, 6, true).translate(0, 2.5, 0), (k, x, y) => k.copy(hash(Math.round(y * 7)) < 0.25 ? b : w)), m: 0 }];
  for (const [x, y, z, s, sd] of [[0, 5.6, 0, 1.35, 5], [0.5, 4.3, 0.3, 1.1, 11]]) parts.push({ g: colorize(blob(1, s, s * 1.45, s, 0.5, sd).translate(x, y, z), (k, a, yy) => k.copy(g1).lerp(g2, sm(3.2, 7, yy))), m: 0 });
  return mergeGeoms(parts, true);
};
const farConifer = () => mergeGeoms([{ g: colorize(new THREE.ConeGeometry(1.55, 6.2, 5, 1, true).translate(0, 3.9, 0), (k, x, y) => k.copy(col(0x1f3d20)).lerp(col(0x41632e), sm(1, 7, y))), m: 0 }], true);
const farLeafy = () => mergeGeoms([{ g: colorize(blob(0, 2.1, 2.3, 2.1, 0.3, 4).translate(0, 3.9, 0), (k, x, y) => k.copy(col(0x31531f)).lerp(col(0x789839), sm(2, 6, y))), m: 0 }], true);

// Collects boxes and geometries per material and emits merged meshes.
class Builder {
  constructor(world) { this.w = world; this.p = {}; }
  geo(mat, g, m, c) { (this.p[mat] ||= []).push({ g, m: 0, mat: m ? m.clone() : undefined, color: c === undefined ? undefined : c.isColor ? c : col(c) }); return this; }
  box(mat, x, y, z, w, h, d, yaw = 0, c = 0xffffff, uv = null) {
    const g = new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), U = g.attributes.uv;
    if (uv) for (let i = 0; i < U.count; i++) { const f = i >> 2; if (f === 2 || f === 3) U.setXY(i, 0.003, 0.003); else U.setXY(i, uv.o + U.getX(i) * (f < 2 ? d : w) / uv.u, U.getY(i) * h / uv.v); }
    return this.geo(mat, g, mat4(x, y, z, 0, yaw, 0), c);
  }
  cyl(mat, x, y, z, r0, r1, h, c, seg = 14) { return this.geo(mat, new THREE.CylinderGeometry(r1, r0, h, seg).translate(0, h / 2, 0), mat4(x, y, z), c); }
  roof(x, y, z, w, d, h, yaw, c, over = 0.5) {        // gable roof, ridge along local z
    const W = w / 2 + over, D = d / 2 + over, g = new THREE.BufferGeometry(), v = [];
    const q = (a, b, e, f) => v.push(...a, ...b, ...e, ...a, ...e, ...f), A = [-W, 0, -D], B = [W, 0, -D], C = [W, 0, D], E = [-W, 0, D], R0 = [0, h, -D], R1 = [0, h, D];
    q(E, R1, R0, A); q(B, R0, R1, C); v.push(...A, ...R0, ...B, ...C, ...R1, ...E); q(A, B, C, E);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3)); g.computeVertexNormals(); return this.geo('prop', g, mat4(x, y, z, 0, yaw, 0), c);
  }
  done(cast = true) {
    const out = []; for (const k in this.p) { const m = new THREE.Mesh(mergeGeoms(this.p[k], true), this.w.mats[k]); m.castShadow = cast; m.receiveShadow = true; m.matrixAutoUpdate = false; this.w.root.add(m); out.push(m); } this.p = {}; return out;
  }
}

// ---------- breakable things ----------
const BT = {
  lamp: { r: 0.18, m: 0.12, pts: 100, dmg: 4, h: 7 }, cone: { r: 0.25, m: 0.01, pts: 25, dmg: 0, h: 0.8 }, hay: { r: 0.75, m: 0.1, pts: 75, dmg: 1, h: 1.4 }, crate: { r: 0.62, m: 0.06, pts: 50, dmg: 1, h: 1.2 },
  bin: { r: 0.32, m: 0.03, pts: 50, dmg: 0.5, h: 1.1 }, sign: { r: 0.12, m: 0.04, pts: 75, dmg: 1.5, h: 2.6 }, sol: { r: 0.2, m: 0.02, pts: 75, dmg: 0, h: 2.4 }, fence: { r: 0.9, m: 0.03, pts: 40, dmg: 0.5, h: 1.1 },
};
function breakGeo(t) {
  const P = [], b = (w, h, d, x, y, z, c, ry = 0) => P.push({ g: new THREE.BoxGeometry(w, h, d), m: 0, mat: mat4(x, y + h / 2, z, 0, ry, 0), color: col(c) }), cy = (r0, r1, h, x, y, z, c, s = 8) => P.push({ g: new THREE.CylinderGeometry(r1, r0, h, s).translate(0, h / 2, 0), m: 0, mat: mat4(x, y, z), color: col(c) });
  if (t === 'lamp') { cy(0.12, 0.07, 7, 0, 0, 0, 0x3a3f44); b(1.7, 0.09, 0.09, 0.8, 6.95, 0, 0x3a3f44); b(0.7, 0.12, 0.28, 1.6, 6.9, 0, 0xd8d4c8); }
  if (t === 'cone') { cy(0.24, 0.04, 0.72, 0, 0.04, 0, 0xff5a12); cy(0.17, 0.12, 0.16, 0, 0.3, 0, 0xf5f0e6); b(0.55, 0.05, 0.55, 0, 0, 0, 0x222222); }
  if (t === 'hay') { P.push({ g: new THREE.CylinderGeometry(0.72, 0.72, 1.3, 14).rotateZ(Math.PI / 2), m: 0, mat: mat4(0, 0.72, 0), color: col(0xc9a552) }); }
  if (t === 'crate') { b(1.15, 1.1, 1.15, 0, 0, 0, 0x9a7440); b(1.22, 0.14, 1.22, 0, 0, 0, 0x6f5029); b(1.22, 0.14, 1.22, 0, 1, 0, 0x6f5029); }
  if (t === 'bin') { b(0.55, 1, 0.55, 0, 0, 0, 0x2d6a3a); b(0.6, 0.12, 0.62, 0, 1, 0, 0x1d4526); }
  if (t === 'sign') { cy(0.05, 0.05, 2, 0, 0, 0, 0x9a9da0, 6); P.push({ g: new THREE.CylinderGeometry(0.38, 0.38, 0.05, 18).rotateX(Math.PI / 2), m: 0, mat: mat4(0, 2.2, 0), color: col(0xc9181e) }); P.push({ g: new THREE.CylinderGeometry(0.27, 0.27, 0.07, 18).rotateX(Math.PI / 2), m: 0, mat: mat4(0, 2.2, 0), color: col(0xf2cf2a) }); }
  if (t === 'sol') { cy(0.05, 0.05, 2.3, 0, 0, 0, 0xe8e2d4, 6); for (let i = 0; i < 8; i++) P.push({ g: new THREE.ConeGeometry(1.5, 0.6, 2, 1, true, i * 0.785, 0.785), m: 0, mat: mat4(0, 2.35, 0), color: col(i % 2 ? 0xf5efe4 : 0xe0342a) }); }
  if (t === 'fence') { for (const x of [-0.9, 0.9]) b(0.12, 1.15, 0.12, x, 0, 0, 0x7a6448); for (const y of [0.35, 0.75]) b(2.4, 0.12, 0.05, 0, y, 0.06, 0x8f7655); }
  return mergeGeoms(P, true);
}

export class World {
  constructor(scene, sky) {
    this.scene = scene; this.sky = sky; this.root = new THREE.Group(); scene.add(this.root);
    const std = (o) => new THREE.MeshStandardMaterial(o), mk = { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -10 };
    this.mats = {
      terrain: std({ vertexColors: true, roughness: 0.96, map: groundTex() }), road: std({ map: asphaltTex(), roughness: 0.86, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }), gravel: std({ map: gravelTex(), roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }),
      marks: std({ color: 0xd8d6cc, roughness: 0.86, ...mk }), prop: std({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide }), tree: std({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }),
      flats: std({ vertexColors: true, map: facade(0, false), emissiveMap: facade(0, true), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.8 }), office: std({ vertexColors: true, map: facade(1, false), emissiveMap: facade(1, true), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.35, metalness: 0.25 }),
      shop: std({ vertexColors: true, map: shopTex(false), emissiveMap: shopTex(true), emissive: 0xffffff, emissiveIntensity: 0.05, roughness: 0.6 }),
    };
    this.terrain(); this.roads(); this.brk = []; this.city(); this.landmarks(); this.cottages(); this.props(); this.trees(); this.pools();
    this.lampGlow = new Glow(scene, 72); this.cx = 1e9; this.cz = 1e9; this.lt = 0; this.night = 0;
  }

  // ---------- terrain ----------
  terrain() {
    const Q = 30, C = N / Q, V = Q + 1, NV = V * V + 4 * V, sand = col(0xc9b483), gr = col(0x86a548), gr2 = col(0xa3ae58), forest = col(0x5f7f3a), rock = col(0x7a6f64), rock2 = col(0x938a7e), snow = col(0xe9edf0), city = col(0x77756f), bed = col(0x5d6a5a), wheat = col(0xc2a64e), rape = col(0xd6c23a), crop = col(0x5f8f35), soil = col(0x7a5a3c);
    const idx = (st) => {
      const a = []; for (let j = 0; j < Q; j += st) for (let i = 0; i < Q; i += st) { const p = j * V + i, q = p + st, r = p + st * V, s = r + st; a.push(p, r, q, q, r, s); }
      const sk = (base, f, flip) => { for (let i = 0; i < Q; i += st) { const p = f(i), q = f(i + st), r = base + i, s = base + i + st; if (flip) a.push(p, q, r, q, s, r); else a.push(p, r, q, q, r, s); } };
      sk(V * V, (i) => i, true); sk(V * V + V, (i) => Q * V + i, false); sk(V * V + 2 * V, (i) => i * V, false); sk(V * V + 3 * V, (i) => i * V + Q, true);
      return new THREE.BufferAttribute(new Uint16Array(a), 1);
    };
    const I0 = idx(1), I1 = idx(3); this.chunks = [];
    const map = this.mapPix = new Uint8ClampedArray(G1 * G1 * 4), vc = new Float32Array(G1 * G1 * 3), vn = new Float32Array(G1 * G1 * 3), c = new THREE.Color(), t = new THREE.Color();
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const k = j * G1 + i, x = i * CELL - HALF, z = j * CELL - HALF, h = H[k], hx = (H[k + (i < N ? 1 : 0)] - H[k - (i > 0 ? 1 : 0)]) / (2 * CELL), hz = (H[k + (j < N ? G1 : 0)] - H[k - (j > 0 ? G1 : 0)]) / (2 * CELL), l = 1 / Math.hypot(hx, 1, hz);
      vn[k * 3] = -hx * l; vn[k * 3 + 1] = l; vn[k * 3 + 2] = -hz * l;
      if (h < -14) c.copy(bed); else {
        const n = noise2(x * 0.02, z * 0.02), f = this.forest(x, z);
        c.copy(gr).lerp(gr2, sm(0.3, 0.8, n)).lerp(forest, f * 0.75);
        const fx = Math.floor((x + 40 * noise2(z * 0.01, 3)) / 92), fz = Math.floor(z / 74), fh = hash(fx * 131 + fz * 717);
        if (x > 400 && x < 700 && z > 330 && z < 800 || (x > -20 && x < 180 && z > 640 && z < 900)) { const e = fh < 0.25 ? wheat : fh < 0.45 ? rape : fh < 0.75 ? crop : soil; c.lerp(e, 0.85 * sm(3, 9, roadD[k])); }
        c.lerp(t.copy(rock).lerp(rock2, n), sm(0.80, 0.66, l)); c.lerp(rock2, sm(110, 160, h + n * 20) * 0.8); c.lerp(snow, sm(172, 200, h + (n - 0.5) * 30) * sm(0.6, 0.8, l));
        c.lerp(sand, sm(3.4, 2.1, h)); c.lerp(bed, sm(-0.6, -4, h)); if (I.inCity(x, z, 8)) c.copy(city); if (I.inHarbor(x, z)) c.setHex(0x6f6d69);
        c.lerp(t.setHex(0x8d8458), sm(2.5, 0, roadD[k]) * 0.6 * (I.inCity(x, z, 8) ? 0 : 1));
      }
      vc[k * 3] = c.r; vc[k * 3 + 1] = c.g; vc[k * 3 + 2] = c.b;
      const sh = clamp(0.9 - hx * 0.6 - hz * 0.3, 0.5, 1.35); if (h < 0) t.setRGB(0.05, 0.16, 0.22).multiplyScalar(lerp(1.5, 0.8, sm(0, -12, h))); else t.copy(c).multiplyScalar(sh * 0.8); t.convertLinearToSRGB();
      map[k * 4] = t.r * 255; map[k * 4 + 1] = t.g * 255; map[k * 4 + 2] = t.b * 255; map[k * 4 + 3] = 255;
    }
    for (let cj = 0; cj < C; cj++) for (let ci = 0; ci < C; ci++) {
      let mx = -99, mn = 999; for (let j = 0; j <= Q; j++) for (let i = 0; i <= Q; i++) { const h = H[(cj * Q + j) * G1 + ci * Q + i]; mx = Math.max(mx, h); mn = Math.min(mn, h); }
      if (mx < -3) continue;
      const pos = new Float32Array(NV * 3), nor = new Float32Array(NV * 3), clr = new Float32Array(NV * 3), uv = new Float32Array(NV * 2); let o = 0;
      const put = (i, j, dy) => { const k = (cj * Q + j) * G1 + ci * Q + i, x = (ci * Q + i) * CELL - HALF, z = (cj * Q + j) * CELL - HALF; pos[o * 3] = x; pos[o * 3 + 1] = H[k] + dy; pos[o * 3 + 2] = z; for (let q = 0; q < 3; q++) { nor[o * 3 + q] = vn[k * 3 + q]; clr[o * 3 + q] = vc[k * 3 + q]; } uv[o * 2] = x / 13; uv[o * 2 + 1] = z / 13; o++; };
      for (let j = 0; j <= Q; j++) for (let i = 0; i <= Q; i++) put(i, j, 0);
      for (let i = 0; i <= Q; i++) put(i, 0, -9); for (let i = 0; i <= Q; i++) put(i, Q, -9); for (let i = 0; i <= Q; i++) put(0, i, -9); for (let i = 0; i <= Q; i++) put(Q, i, -9);
      const at = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 3), color: new THREE.BufferAttribute(clr, 3), uv: new THREE.BufferAttribute(uv, 2) };
      const mkg = (ix) => { const g = new THREE.BufferGeometry(); for (const n in at) g.setAttribute(n, at[n]); g.setIndex(ix); g.boundingSphere = new THREE.Sphere(new THREE.Vector3((ci + 0.5) * Q * CELL - HALF, (mx + mn) / 2, (cj + 0.5) * Q * CELL - HALF), Math.hypot(Q * CELL * 0.71, (mx - mn) / 2 + 9)); return g; };
      const m = new THREE.Mesh(mkg(I0), this.mats.terrain); m.receiveShadow = true; m.matrixAutoUpdate = false; m.userData = { g0: m.geometry, g1: mkg(I1), x: m.geometry.boundingSphere.center.x, z: m.geometry.boundingSphere.center.z }; this.root.add(m); this.chunks.push(m);
    }
  }
  forest(x, z) { const n = fbm(x * 0.005 + 31, z * 0.005 + 17, 3); return clamp(sm(0.46, 0.6, n) + (z < -150 && x < 60 ? 0.35 * sm(0.38, 0.55, n) : 0), 0, 1); }

  // ---------- roads ----------
  roads() {
    const strips = { road: [[], [], []], gravel: [[], [], []] }, marks = [];
    const flush = (k, s) => { if (!s[0].length) return; const g = new THREE.BufferGeometry(), n = s[0].length / 3; g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(s[0]), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(s[1]), 3)); const uv = new Float32Array(n * 2); for (let i = 0; i < n; i++) { uv[i * 2] = s[0][i * 3] / 7; uv[i * 2 + 1] = s[0][i * 3 + 2] / 7; } g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(s[2]); const m = new THREE.Mesh(g, this.mats[k]); m.receiveShadow = true; m.matrixAutoUpdate = false; this.root.add(m); };
    const V = (s, x, z, up) => { const e = 3, h = terrainH(x, z), nx = terrainH(x - e, z) - terrainH(x + e, z), nz = terrainH(x, z - e) - terrainH(x, z + e), l = 1 / Math.hypot(nx, 2 * e, nz); s[0].push(x, h + up, z); s[1].push(nx * l, 2 * e * l, nz * l); return s[0].length / 3 - 1; };
    const mflush = () => { if (!marks.length) return; const n = marks.length / 12, g = new THREE.BufferGeometry(), no = new Float32Array(n * 12), ix = []; for (let i = 0; i < n * 4; i++) no[i * 3 + 1] = 1; for (let i = 0; i < n; i++) ix.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(marks), 3)); g.setAttribute('normal', new THREE.BufferAttribute(no, 3)); g.setIndex(ix); const m = new THREE.Mesh(g, this.mats.marks); m.receiveShadow = true; m.matrixAutoUpdate = false; this.root.add(m); marks.length = 0; };
    // a painted quad around (x,z), direction t, draped on the ground
    const quad = (x, z, tx, tz, len, wid, up = 0.1) => { for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const px = x + tx * b * len / 2 - tz * a * wid / 2, pz = z + tz * b * len / 2 + tx * a * wid / 2; marks.push(px, terrainH(px, pz) + up, pz); } };
    this.quad = quad; const lp = { x: 0, z: 0, tx: 0, tz: 0 };
    for (const e of edges) {
      const s = e.type === 2 ? strips.gravel : strips.road, K = 4, sub = 2, n = e.n * sub;
      let prev = null;
      for (let i = 0; i <= n; i++) { I.lanePoint(e, 1, i * e.ds / sub, lp, 0); const row = []; for (let k = 0; k <= K; k++) { const o = (k / K * 2 - 1) * e.hw; row.push(V(s, lp.x - lp.tz * o, lp.z + lp.tx * o, 0.06)); } if (prev) for (let k = 0; k < K; k++) s[2].push(prev[k], prev[k + 1], row[k], prev[k + 1], row[k + 1], row[k]); prev = row; }
      if (e.type !== 2) {
        const r0 = nodes[e.a].rad + 1.2, r1 = e.len - nodes[e.b].rad - 1.2;
        for (let q = r0 + 3; q < r1 - 3; q += 7.5) { I.lanePoint(e, 1, q, lp, 0); quad(lp.x, lp.z, lp.tx, lp.tz, 3, 0.14); }
        if (e.type === 0) for (const o of [-1, 1]) for (let q = r0; q < r1; q += 2.5) { I.lanePoint(e, 1, q + 1.25, lp, o * (e.hw - 0.35)); quad(lp.x, lp.z, lp.tx, lp.tz, 2.56, 0.13); }
        else for (const q of [r0 + 1.4, r1 - 1.4]) for (let k = -5; k <= 5; k++) { I.lanePoint(e, 1, q, lp, k * 1.05); quad(lp.x, lp.z, lp.tx, lp.tz, 2.6, 0.5); }
      }
      if (e.type !== 1) { flush(e.type === 2 ? 'gravel' : 'road', s); s[0].length = s[1].length = s[2].length = 0; mflush(); }
    }
    for (const n of nodes) {
      const gr = n.e.every((i) => edges[i].type === 2), s = gr ? strips.gravel : strips.road, c = V(s, n.x, n.z, 0.075), R = [];
      for (const q of [0.5, 1]) for (let i = 0; i < 20; i++) R.push(V(s, n.x + Math.cos(i / 20 * 6.2832) * n.rad * q, n.z + Math.sin(i / 20 * 6.2832) * n.rad * q, 0.075));
      for (let i = 0; i < 20; i++) { const j = (i + 1) % 20; s[2].push(c, R[j], R[i], R[i], R[j], R[20 + i], R[j], R[20 + j], R[20 + i]); }
    }
    // runway and harbour apron
    const slab = (x0, z0, x1, z1, st) => { const s = strips.road, nx = Math.ceil((x1 - x0) / st), nz = Math.ceil((z1 - z0) / st), b = s[0].length / 3; for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) V(s, lerp(x0, x1, i / nx), lerp(z0, z1, j / nz), 0.06); for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = b + j * (nx + 1) + i; s[2].push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2); } };
    slab(AIR.x - AIR.hw, AIR.z - AIR.half, AIR.x + AIR.hw, AIR.z + AIR.half, 9); slab(AIR.x + AIR.hw - 1, AIR.z - 60, AIR.x + 75, AIR.z + 40, 9); slab(AIR.x - 47, AIR.z - 126, AIR.x - AIR.hw + 1, AIR.z - 113, 6); slab(AIR.x - 78, AIR.z + 26, AIR.x - AIR.hw + 1, AIR.z + 36, 6);
    for (let q = -AIR.half + 30; q < AIR.half - 30; q += 22) quad(AIR.x, AIR.z + q, 0, 1, 12, 0.6);
    for (const e of [-1, 1]) for (let k = -5; k <= 5; k++) if (k) quad(AIR.x + k * 2.1, AIR.z + e * (AIR.half - 14), 0, 1, 16, 1);
    flush('road', strips.road); flush('gravel', strips.gravel); mflush();
  }

  addBrk(type, x, z, yaw = 0, y = null) { this.brk.push({ type, T: BT[type], x, z, y: y === null ? terrainH(x, z) + I.curb(x, z) : y, yaw, x0: x, z0: z, yaw0: yaw, st: 0, vx: 0, vy: 0, vz: 0, rx: 0, rz: 0, wx: 0, wz: 0, wy: 0, t: 0, i: 0 }); }

  // ---------- city ----------
  city() {
    const r = rng(1234), h0 = CITY.h, B = new Builder(this), tints = [0xe9dcc3, 0xd9a67a, 0xc98a6a, 0xe8d49a, 0xb7c4bd, 0xd8d3c8, 0xa9b8c4, 0xe2b5a0, 0xcfc7a5].map(col), off = [0x8fa3b3, 0xb5bcc0, 0x6f8391, 0xa7b0a8].map(col);
    for (let bj = 0; bj < 4; bj++) for (let bi = 0; bi < 4; bi++) {
      const cx = CITY.x + (bi - 1.5) * 120, cz = CITY.z + (bj - 1.5) * 120, W = 53.6;
      B.box('prop', cx, h0 - 0.4, cz, W * 2, 0.54, W * 2, 0, 0x9d998f);
      for (const a of [-1, 1]) for (const q of [-36, 0, 36]) { this.addBrk('lamp', cx + q, cz + a * (W - 1), a > 0 ? -Math.PI / 2 : Math.PI / 2); if (r() < 0.5) this.addBrk('bin', cx + q + 7, cz + a * (W - 1.6)); if (r() < 0.4) this.addBrk('bin', cx + a * (W - 1.6), cz + q + 9); }
      if (bi === 2 && bj === 1) { this.torg(B, cx, h0 + 0.14, cz); continue; }
      if (bi === 0 && bj === 2) { this.parking(B, cx, h0 + 0.14, cz); continue; }
      const lots = r() < 0.45 ? [[-25, -25, 45, 45], [25, -25, 45, 45], [-25, 25, 45, 45], [25, 25, 45, 45]] : [[-33, -33, 30, 30], [0, -33, 30, 30], [33, -33, 30, 30], [-33, 0, 30, 30], [33, 0, 30, 30], [-33, 33, 30, 30], [0, 33, 30, 30], [33, 33, 30, 30]];
      const cent = 1 - Math.hypot(bi - 1.7, bj - 1.4) / 2.6;
      for (const [lx, lz, w0, d0] of lots) {
        const w = w0 - r() * 3, d = d0 - r() * 3, x = cx + lx, z = cz + lz, fl = Math.max(2, Math.round((2 + r() * 3) + Math.max(0, cent) * (4 + r() * 13))), H1 = fl * 3.4, office = fl > 8 || r() < 0.25, y = h0 + 0.1, k = office ? 'office' : 'flats', c = (office ? off : tints)[Math.floor(r() * (office ? off : tints).length)];
        B.box('shop', x, y, z, w + 0.5, 4.2, d + 0.5, 0, 0xffffff, { u: 48, v: 4.2, o: Math.floor(r() * 8) / 8 });
        B.box(k, x, y + 4.2, z, w, H1, d, 0, c, { u: 27, v: 27.2, o: Math.floor(r() * 8) / 8 });
        let top = y + 4.2 + H1; B.box('prop', x, top, z, w + 0.4, 0.5, d + 0.4, 0, 0x55534f);
        if (fl > 9) { const w2 = w * 0.62, d2 = d * 0.62, h2 = (3 + Math.floor(r() * 5)) * 3.4; B.box(k, x, top, z, w2, h2, d2, 0, c, { u: 27, v: 27.2, o: 0 }); top += h2; B.cyl('prop', x, top, z, 0.2, 0.05, 9, 0xc0392b, 6); }
        else if (!office && r() < 0.5) B.roof(x, top + 0.4, z, w * 0.96, d * 0.96, 4, r() < 0.5 ? 0 : 0, 0x8a4030, 0);
        else for (let q = 0; q < 3; q++) B.box('prop', x + (r() - 0.5) * w * 0.6, top + 0.4, z + (r() - 0.5) * d * 0.6, 2 + r() * 2, 1.4, 2 + r() * 2, 0, 0x8d8f90);
        addBox(x, z, w / 2 + 0.25, d / 2 + 0.25, 0, top);
      }
      if (bi % 2) B.done();
    }
    B.done();
  }
  torg(B, cx, y, cz) {
    B.box('prop', cx, y, cz, 92, 0.03, 92, 0, 0xb9a98e); B.cyl('prop', cx, y, cz, 7, 7, 0.8, 0x8d8a84, 24); B.cyl('prop', cx, y + 0.8, cz, 6.3, 6.3, 0.04, 0x2f7ea0, 24); B.cyl('prop', cx, y, cz, 1.3, 0.8, 6, 0x9a958c, 10); addCircle(cx, cz, 7, y + 3);
    // the town's pride: a golden dented bumper car on a column
    B.box('prop', cx, y + 6, cz, 2.2, 0.8, 4.2, 0.6, 0xe0a820); B.box('prop', cx, y + 6.8, cz, 1.7, 0.7, 2, 0.6, 0xe0a820);
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { for (const q of [26, 38]) this.cityTree(cx + a * q, cz + b * q, y); this.addBrk('crate', cx + a * 18, cz + b * 30, 0.4); }
    for (let i = 0; i < 6; i++) { const x = cx - 25 + i * 10; B.box('prop', x, y, cz - 40, 4, 1, 2.4, 0, 0x8a6a44); B.box('prop', x, y + 2.5, cz - 40, 4.6, 0.15, 3.2, 0, i % 2 ? 0xe0342a : 0xf0e6d0); for (const a of [-2, 2]) B.box('prop', x + a, y, cz - 40, 0.1, 2.6, 0.1, 0, 0xcccccc); addBox(x, cz - 40, 2.1, 1.3, 0, y + 2.6); }
  }
  parking(B, cx, y, cz) {
    B.box('prop', cx, y, cz, 100, 0.03, 100, 0, 0x5a5a5c); for (let i = -7; i <= 7; i++) for (const a of [-26, 26]) B.box('prop', cx + i * 5.6, y + 0.03, cz + a, 0.14, 0.02, 9, 0, 0xd8d6cc);
    for (let i = 0; i < 9; i++) this.addBrk('cone', cx - 8 + i * 2, cz + 14); B.box('prop', cx - 38, y, cz - 40, 9, 3.2, 5, 0, 0xd4622a); addBox(cx - 38, cz - 40, 4.5, 2.5, 0, y + 3.2);
  }
  cityTree(x, z, y) { this.extraTrees ||= []; this.extraTrees.push([x, z, y]); }

  // ---------- landmarks ----------
  landmarks() {
    const B = new Builder(this), r = rng(99), T = (x, z) => terrainH(x, z), box = (x, z, w, h, d, yaw, c, y = T(x, z), solid = true) => { B.box('prop', x, y - 0.3, z, w, h + 0.3, d, yaw, c); if (solid) addBox(x, z, w / 2, d / 2, yaw, y + h); };
    this.signs = []; const sign = (lines, x, y, z, yaw, w, bg, fg) => { const t = signTex(lines, bg, fg), m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.375), new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.06, roughness: 0.6, side: THREE.DoubleSide })); m.position.set(x, y, z); m.rotation.y = yaw; this.root.add(m); this.signs.push(m.material); };
    // workshops
    for (const s of SHOPS) {
      const f = [-Math.sin(s.yaw), -Math.cos(s.yaw)], q = [Math.cos(s.yaw), -Math.sin(s.yaw)], at = (a, b) => [s.x + q[0] * a + f[0] * b, s.z + q[1] * a + f[1] * b];
      for (const a of [-5.4, 5.4]) { const [x, z] = at(a, 0); box(x, z, 0.5, 5, 12, s.yaw, 0xd9d2c4, s.y); } { const [x, z] = at(0, -6); box(x, z, 11.3, 5, 0.5, s.yaw, 0xd9d2c4, s.y); }
      B.box('prop', s.x, s.y + 5, s.z, 12, 0.5, 12.8, s.yaw, 0xc8451c); B.box('prop', s.x, s.y + 0.03, s.z, 10.4, 0.06, 12, s.yaw, 0x55575a); { const [x, z] = at(0, 6.2); B.box('prop', x, s.y + 5, z, 12, 1.9, 0.4, s.yaw, 0x2a2b2d); const [x2, z2] = at(0, 6.45); sign(['VERKSTAD', s.name], x2, s.y + 6.0, z2, s.yaw + Math.PI, 5, '#ff5a12', '#0d0e10'); }
      { const [x, z] = at(4, -4.6); B.box('prop', x, s.y, z, 2, 1, 1.4, s.yaw, 0xb02a20); }
      for (const a of [-7.5, 7.5]) { const [x, z] = at(a, 5); this.addBrk('cone', x, z); }
    }
    { // harbour
      const { x, z, h } = HARBOR, cc = [0xb5402c, 0x2c6a9a, 0xd29a2a, 0x3b7a4a, 0x8a8f94];
      for (let i = 0; i < 9; i++) { const X = x + 32 + (i % 3) * 16, Z = z - 24 + Math.floor(i / 3) * 14, n = 1 + Math.floor(r() * 3); for (let k = 0; k < n; k++) B.box('prop', X, h + k * 2.6, Z, 12, 2.55, 2.5, 0, cc[Math.floor(r() * 5)]); addBox(X, Z, 6, 1.25, 0, h + n * 2.6); }
      for (const a of [-60, 10]) { const Z = z + 38; for (const [dx, dz] of [[-5, -5], [5, -5], [-5, 5], [5, 5]]) { B.box('prop', x + a + dx, h - 2, Z + dz, 0.8, 22, 0.8, 0, 0xe0a020); addBox(x + a + dx, Z + dz, 0.4, 0.4, 0, 24); } B.box('prop', x + a, h + 19, Z, 11, 1.4, 11, 0, 0xe0a020); B.box('prop', x + a, h + 21, Z + 10, 1.6, 1.6, 44, 0, 0xe0a020); B.box('prop', x + a, h + 9, Z + 24, 0.1, 12, 0.1, 0, 0x222222); }
      for (let i = 0; i < 14; i++) this.addBrk('crate', x - 70 + r() * 60, z - 34 + r() * 22, r() * 3);
      box(x - 84, z - 20, 20, 9, 30, 0, 0x9a5a3c); B.roof(x - 84, h + 9, z - 20, 20, 30, 4, 0, 0x3e4246);
      // cargo ship at the quay
      const sx = x - 20, sz = z + 86; B.box('prop', sx, -3, sz, 74, 7, 15, 0, 0x7a1f1f); B.box('prop', sx, 4, sz, 76, 1, 15.6, 0, 0x2a2c30); B.box('prop', sx - 28, 5, sz, 12, 12, 13, 0, 0xe8e6e0); for (let i = 0; i < 12; i++) B.box('prop', sx - 12 + (i % 6) * 8, 5 + Math.floor(i / 6) * 2.6, sz + (i % 2 ? 3 : -3), 7.6, 2.5, 5.4, 0, cc[i % 5]); addBox(sx, sz, 38, 7.8, 0, 9);
    }
    { // lighthouse
      const p = place('fyr'), y = T(p.x, p.z); for (let i = 0; i < 6; i++) B.cyl('prop', p.x, y + i * 4, p.z, 3.1 - i * 0.22, 2.88 - i * 0.22, 4, i % 2 ? 0xf2efe6 : 0xc8231f, 18); B.cyl('prop', p.x, y + 24, p.z, 2.6, 2.6, 0.4, 0x2a2b2d, 18); B.cyl('prop', p.x, y + 24.4, p.z, 1.3, 1.3, 2.4, 0xfff0c0, 12); B.cyl('prop', p.x, y + 26.8, p.z, 1.9, 0.1, 1.8, 0xc8231f, 14); addCircle(p.x, p.z, 3.1, y + 28); this.lh = [p.x, y + 25.6, p.z];
      box(p.x + 3, p.z + 15, 9, 3.4, 7, 0, 0xf2efe6); B.roof(p.x + 3, y + 3.4, p.z + 15, 9, 7, 2.6, 0, 0xa5402c);
    }
    { // airfield
      const x = AIR.x + 62, z = AIR.z; for (const a of [-45, -15]) { box(x + 14, z + a, 26, 9, 24, 0, 0x9aa4aa); B.geo('prop', new THREE.CylinderGeometry(12, 12, 26, 20, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, 0.42, 1), mat4(x + 14, AIR.h + 9, z + a), 0xc8451c); }
      box(x + 12, z + 24, 7, 14, 7, 0, 0xe6e2d8); B.box('prop', x + 12, AIR.h + 14, z + 24, 10, 3.6, 10, 0, 0x2f4654); B.box('prop', x + 12, AIR.h + 17.6, z + 24, 11, 0.6, 11, 0, 0xc8451c);
      const px = AIR.x + 38, pz = z + 12; B.geo('prop', new THREE.CylinderGeometry(0.75, 0.3, 8, 12).rotateX(-Math.PI / 2), mat4(px, AIR.h + 1.7, pz), 0xf2efe6); B.box('prop', px, AIR.h + 2.3, pz - 1.2, 11, 0.16, 1.6, 0, 0xc8231f); B.box('prop', px, AIR.h + 1.8, pz + 3.6, 3.6, 0.12, 0.9, 0, 0xc8231f); B.box('prop', px, AIR.h + 1.8, pz + 3.6, 0.12, 1.6, 1, 0, 0xc8231f); B.box('prop', px, AIR.h + 0.2, pz - 1, 0.2, 1.2, 0.2, 0, 0x333333); addBox(px, pz, 0.9, 4, 0, AIR.h + 2.4); addBox(px, pz - 1.2, 5.5, 0.8, 0, AIR.h + 2.4);
      sign(['ROAD RAGE', 'AIRPORT'], x + 1.2, AIR.h + 7, z - 30, -Math.PI / 2, 12, '#17191c', '#ff5a12');
    }
    { // summit
      const p = place('topp'), y = T(p.x, p.z); B.cyl('prop', p.x + 6, y, p.z - 8, 0.5, 0.12, 30, 0xd8d4cc, 6); for (let i = 0; i < 5; i++) B.cyl('prop', p.x + 6, y + i * 6, p.z - 8, 0.62 - i * 0.07, 0.56 - i * 0.07, 3, 0xc8231f, 6); addCircle(p.x + 6, p.z - 8, 0.5, y + 30); box(p.x + 11, p.z - 2, 5, 3, 5, 0.3, 0x7a5a3a); B.roof(p.x + 11, y + 3, p.z - 2, 5, 5, 2, 0.3, 0x33383d); this.mast = [p.x + 6, y + 30.3, p.z - 8];
      sign(['BUCKLATOPPEN', Math.round(y) + ' M Ö.H.'], p.x - 9, y + 2.2, p.z - 9, 0.7, 5);  box(p.x - 9, p.z - 9.1, 0.2, 2, 0.2, 0, 0x555555, y, false);
    }
    // wind turbines
    this.rotors = []; const blade = mergeGeoms([0, 1, 2].map((i) => ({ g: new THREE.BoxGeometry(1.5, 19, 0.25).translate(0, 10, 0), m: 0, mat: mat4(0, 0, 0, 0, 0, i * 2.0944), color: col(0xf0eee8) })).concat([{ g: new THREE.SphereGeometry(1.3, 10, 8), m: 0, color: col(0xf0eee8) }]), true);
    for (const [x, z] of WIND) { const y = T(x, z); B.cyl('prop', x, y - 1, z, 1.7, 0.9, 40, 0xf0eee8, 12); B.box('prop', x, y + 38.4, z + 0.6, 2, 2, 5, 0, 0xf0eee8); addCircle(x, z, 1.7, y + 40); const m = new THREE.Mesh(blade, this.mats.prop); m.position.set(x, y + 39.4, z - 2.4); m.castShadow = true; this.root.add(m); this.rotors.push(m); }
    { // farm
      const p = place('gard'), y = T(p.x, p.z); box(p.x + 16, p.z - 14, 14, 6.5, 26, 0, 0x8c2318); B.roof(p.x + 16, y + 6.5, p.z - 14, 14, 26, 5, 0, 0x3a3d40); B.box('prop', p.x + 8.9, y, p.z - 14, 0.2, 5, 5, 0, 0xf2efe6); box(p.x - 20, p.z - 22, 12, 5, 9, 0, 0xe8c96a); B.roof(p.x - 20, y + 5, p.z - 22, 12, 9, 3.6, 0, 0xa5402c); B.cyl('prop', p.x + 29, y, p.z - 4, 3, 3, 13, 0xb9c0c4, 16); B.geo('prop', new THREE.SphereGeometry(3, 14, 8, 0, 6.3, 0, 1.57), mat4(p.x + 29, y + 13, p.z - 4), 0x8d9498); addCircle(p.x + 29, p.z - 4, 3, y + 15);
      for (let i = 0; i < 11; i++) this.addBrk('hay', p.x - 14 + r() * 26, p.z + 10 + r() * 22, r() * 3); for (let i = 0; i < 18; i++) { this.addBrk('fence', p.x - 24 + i * 2.5, p.z + 38, 0); } for (let i = 0; i < 12; i++) this.addBrk('hay', 470 + r() * 190, 400 + r() * 180, r() * 3);
    }
    { // church
      const p = place('kyrka'), y = T(p.x, p.z); box(p.x, p.z, 10, 8, 20, 0, 0xf4f1ea); B.roof(p.x, y + 8, p.z, 10, 20, 6, 0, 0x3a3f44); box(p.x, p.z + 13, 7, 17, 7, 0, 0xf4f1ea); B.geo('prop', new THREE.ConeGeometry(5.2, 13, 4, 1).rotateY(Math.PI / 4), mat4(p.x, y + 23.5, p.z + 13), 0x3a3f44); B.box('prop', p.x, y + 30, p.z + 13, 0.18, 2, 0.18, 0, 0xe0b030); B.box('prop', p.x, y + 31, p.z + 13, 1, 0.18, 0.18, 0, 0xe0b030); for (const a of [-1, 1]) for (let i = 0; i < 4; i++) B.box('prop', p.x + a * 5.03, y + 2.5, p.z - 7 + i * 4.4, 0.1, 3.6, 1.2, 0, 0x33495a);
      for (let i = 0; i < 14; i++) box(p.x - 20 + (i % 7) * 1.9, p.z - 6 + Math.floor(i / 7) * 5, 0.8, 1, 0.25, 0, 0x85827c, undefined, false);
    }
    { // lake jetty
      const p = place('sjo'); for (let i = 0; i < 12; i++) B.box('prop', p.x, 0.75, p.z + 12 + i * 2.1, 2.6, 0.12, 2, 0, 0x8a7250); for (const a of [16, 26, 34]) for (const b of [-1.2, 1.2]) B.box('prop', p.x + b, -4, p.z + a, 0.2, 5.6, 0.2, 0, 0x5d4a34); box(p.x - 16, p.z - 4, 6, 3, 5, 0.2, 0x8c2318); B.roof(p.x - 16, T(p.x - 16, p.z - 4) + 3, p.z - 4, 6, 5, 2, 0.2, 0x2e3134); B.geo('prop', new THREE.SphereGeometry(1, 12, 6, 0, 6.3, 1.57, 1.57).scale(1, 0.8, 2.6), mat4(p.x + 5, 0.55, p.z + 26, 0, 0.4), 0xd8d2c4);
    }
    { const p = place('sten'); for (let i = 0; i < 11; i++) { const a = i / 11 * 6.283, x = p.x + Math.cos(a) * 13, z = p.z + Math.sin(a) * 13, h = 2.6 + r() * 2; B.geo('prop', blob(1, 0.8, h * 0.62, 0.6, 0.6, i * 3), mat4(x, T(x, z) + h * 0.42, z, (r() - 0.5) * 0.2, a, (r() - 0.5) * 0.2), 0x837f78); addCircle(x, z, 0.8, 99); } }
    { // ruin
      const p = place('ruin'), y = T(p.x, p.z), s = 0x8b8378; for (const [a, b, w, d, h] of [[-12, 0, 1.6, 26, 5], [12, 5, 1.6, 16, 3.6], [-5, -13, 14, 1.6, 6], [8, 13, 10, 1.6, 2.6], [-8, 13, 7, 1.6, 4.4]]) { box(p.x + a, p.z + b, w, h, d, 0, s); for (let i = 0; i < Math.max(w, d) / 3; i++) if (i % 2) B.box('prop', p.x + a + (w > d ? -w / 2 + i * 3 : 0), y + h, p.z + b + (d > w ? -d / 2 + i * 3 : 0), 1.6, 1.1, 1.6, 0, s); }
      B.cyl('prop', p.x - 12, y - 0.5, p.z - 13, 4.6, 4.2, 13, 0x7f776c, 14); addCircle(p.x - 12, p.z - 13, 4.5, y + 13); for (let i = 0; i < 8; i++) { const q = i / 8 * 6.283; B.box('prop', p.x - 12 + Math.cos(q) * 3.7, y + 12.5, p.z - 13 + Math.sin(q) * 3.7, 1.3, 1.3, 1.3, -q, 0x7f776c); }
    }
    { const p = place('strand'), a0 = Math.atan2(p.z, p.x); for (let i = 0; i < 16; i++) { const a = a0 + (i - 8) * 0.0085, k = I.coastR(a) - 18 - (i % 3) * 7; this.addBrk('sol', Math.cos(a) * k, Math.sin(a) * k); } box(p.x - 6, p.z - 14, 7, 3, 4, a0, 0x2c8a9a); B.roof(p.x - 6, T(p.x - 6, p.z - 14) + 3, p.z - 14, 7, 4, 1.6, a0, 0xf2efe6); }
    // stunt ramps
    for (const q of I.ramps) {
      const g = new THREE.BufferGeometry(), a = -q.hw, b = q.hw, l = q.hl, h = q.h, v = [], t = (...p) => v.push(...p.flat()), A = [a, -0.5, -l], C = [b, -0.5, -l], D = [a, h, l], E = [b, h, l], F = [a, -0.8, l], G = [b, -0.8, l], A1 = [a, 0.02, -l], C1 = [b, 0.02, -l];
      t(A1, D, C1, C1, D, E); t(D, F, E, E, F, G); t(A1, F, D, A1, A, F); t(C1, E, G, C1, G, C); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3)); g.computeVertexNormals();
      const yaw = Math.atan2(q.fx, q.fz); B.geo('prop', g, mat4(q.x, q.y, q.z, 0, yaw), 0xd98a1f);
      for (let i = 0; i < 3; i++) for (const s of [-1, 1]) B.geo('prop', new THREE.BoxGeometry(0.5, 0.05, 2.6).rotateY(s * 0.75), mat4(q.x + q.fx * (i * 3 - 3), q.y + (i * 3 - 3 + l) / (2 * l) * h + 0.05, q.z + q.fz * (i * 3 - 3), 0, yaw, 0).multiply(mat4(-s * 0.85, 0, 0, -Math.atan2(h, 2 * l))), 0x17191c);
    }
    // billboards along the main roads
    const ads = [['BUCKLA & SÖNER', 'Plåt är vårt liv'], ['FIKA NU', 'Skrik senare'], ['TUTA LAGOM', 'Hälsningar kommunen'], ['BOXHANDSKAR', 'Halva priset'], ['VÄNSTERFILEN', 'är inte din'], ['LUGN & FIN', 'Yoga för bilister']];
    ads.forEach((t, i) => { const e = edges.filter((q) => q.type === 0 && !q.dead && q.len > 350)[(i * 3 + 1) % 14] || edges[0], p = I.lanePoint(e, 1, e.len * 0.45, { x: 0, z: 0, tx: 0, tz: 0 }, 13), y = T(p.x, p.z), yaw = Math.atan2(-p.tx, -p.tz) + 0.35; if (y < 1) return; for (const a of [-3, 3]) B.box('prop', p.x + Math.cos(yaw) * a, y - 1, p.z - Math.sin(yaw) * a, 0.3, 4, 0.3, yaw, 0x4a4d50); addBox(p.x, p.z, 4.5, 0.2, yaw, y + 6); sign(t, p.x, y + 4.4, p.z, yaw, 9.6, ['#c8231f', '#17191c', '#0b4f9a', '#ff5a12', '#2f6a3a', '#5a2a80'][i], i === 1 ? '#f0b800' : '#fff'); });
    B.done();
  }
  cottages() {
    const B = new Builder(this), r = rng(505), red = [0x8c2318, 0x8c2318, 0x99301f, 0xe2c25e, 0xe9e4d8, 0x5c7a8a]; let n = 0; const lp = { x: 0, z: 0, tx: 0, tz: 0 };
    for (const e of edges) if (e.type !== 1 && !(e.dead && e.len > 600)) for (let s = 60; s < e.len - 60; s += 75) {
      if (r() > 0.45) continue; const side = r() < 0.5 ? -1 : 1, o = side * (e.hw + 13 + r() * 12); I.lanePoint(e, 1, s, lp, o); const { x, z } = lp, y = terrainH(x, z); if (y < 4 || Math.abs(terrainH(x + 7, z) - y) > 1.6 || Math.abs(terrainH(x, z + 7) - y) > 1.6 || I.inCity(x, z, 25) || I.inAir(x, z, 15) || I.inHarbor(x, z)) continue;
      if (I.nearestRoad(x, z, 1).d < 14 || PLACES.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + 12) || SHOPS.some((p) => Math.hypot(p.x - x, p.z - z) < 32) || I.ramps.some((p) => Math.hypot(p.x - x, p.z - z) < 45)) continue;
      const yaw = Math.atan2(-lp.tx, -lp.tz) + (r() < 0.5 ? 0 : Math.PI / 2), w = 7 + r() * 2, d = 9 + r() * 4, h = 3 + r() * 1.4, c = red[Math.floor(r() * 6)], q = [Math.cos(yaw), -Math.sin(yaw)], f = [Math.sin(yaw), Math.cos(yaw)];
      B.box('prop', x, y - 1.2, z, w + 0.3, 1.6, d + 0.3, yaw, 0x8a867f); B.box('prop', x, y + 0.4, z, w, h, d, yaw, c); B.roof(x, y + 0.4 + h, z, w, d, 2.8 + r(), yaw, r() < 0.6 ? 0x8a4030 : 0x34383c);
      for (const a of [-1, 1]) for (const b of [-1, 1]) B.box('prop', x + q[0] * a * w / 2 + f[0] * b * d / 2, y + 0.4, z + q[1] * a * w / 2 + f[1] * b * d / 2, 0.3, h, 0.3, yaw, 0xf4f1ea);
      for (const a of [-1, 1]) for (const b of [-0.28, 0.02, 0.3]) { const X = x + q[0] * a * w / 2 + f[0] * b * d, Z = z + q[1] * a * w / 2 + f[1] * b * d; B.box('prop', X, y + 1.4, Z, 0.14, 1.4, 1.2, yaw, 0xf4f1ea); B.box('prop', X, y + 1.55, Z, 0.2, 1.1, 0.9, yaw, 0x2b3a45); }
      B.box('prop', x + f[0] * d * 0.2, y + h + 2, z + f[1] * d * 0.2, 0.8, 2.6, 0.8, yaw, 0x7a4a3a); addBox(x, z, w / 2, d / 2, yaw, y + h + 3); (this.houses ||= []).push([x, z, 9]);
      for (let k = 0; k < 4; k++) this.addBrk('fence', x + lp.tx * (k * 2.5 - 4) + lp.tz * side * 8.5, z + lp.tz * (k * 2.5 - 4) - lp.tx * side * 8.5, Math.atan2(-lp.tz, lp.tx));
      if (++n % 14 === 0) B.done();
    }
    B.done();
  }
  props() {
    const r = rng(808), lp = { x: 0, z: 0, tx: 0, tz: 0 };
    for (const e of edges) if (e.type === 0) for (let s = 45; s < e.len - 30; s += 130) { const o = (r() < 0.5 ? -1 : 1) * (e.hw + 1.1); I.lanePoint(e, 1, s, lp, o); this.addBrk('sign', lp.x, lp.z, Math.atan2(-lp.tx, -lp.tz)); }
    for (let i = 0; i < 8; i++) this.addBrk('cone', AIR.x - 9 + (i % 2) * 18, AIR.z - 120 + i * 24);
    // instanced meshes, one per type
    this.bm = {}; for (const t in BT) { const L = this.brk.filter((b) => b.type === t), m = new THREE.InstancedMesh(breakGeo(t), this.mats.prop, L.length); m.frustumCulled = false; m.castShadow = t !== 'fence'; L.forEach((b, i) => { b.i = i; b.mesh = m; }); this.root.add(m); this.bm[t] = m; }
    this.bh = new Map(); for (const b of this.brk) { const k = Math.floor(b.x / 20) * 4096 + Math.floor(b.z / 20); b.k = k; let a = this.bh.get(k); if (!a) this.bh.set(k, a = []); a.push(b); }
    this.active = []; this.resetBreak();
  }
  resetBreak() { for (const b of this.brk) { b.x = b.x0; b.z = b.z0; b.yaw = b.yaw0; b.st = 0; b.rx = b.rz = 0; b.y = b.y0 ?? (b.y0 = b.y); b.mesh.setMatrixAt(b.i, TRS(b.x, b.y, b.z, b.yaw)); } for (const t in this.bm) this.bm[t].instanceMatrix.needsUpdate = true; this.active.length = 0; }
  nearBreak(x, z, fn) { const i = Math.floor(x / 20), j = Math.floor(z / 20); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const L = this.bh.get((i + a) * 4096 + j + b); if (L) for (const q of L) if (q.st === 0) fn(q); } }
  knock(b, vx, vz) { const v = Math.hypot(vx, vz); b.st = 1; b.t = 0; const k = b.type === 'lamp' ? 0.45 : 0.85 + Math.random() * 0.4; b.vx = vx * k + (Math.random() - 0.5) * 3; b.vz = vz * k + (Math.random() - 0.5) * 3; b.vy = 2.5 + v * 0.16 + Math.random() * 2; b.wx = (Math.random() - 0.5) * 9; b.wz = (Math.random() - 0.5) * 9; b.wy = (Math.random() - 0.5) * 6; this.active.push(b); }

  // ---------- trees ----------
  trees() {
    const r = rng(4242), cells = this.tcells = new Map(); let n = 0;
    const add = (x, z, y, k, s) => { const key = Math.floor(x / 60) * 4096 + Math.floor(z / 60); let a = cells.get(key); if (!a) cells.set(key, a = []); a.push(x, y, z, s, k, r() * 6.28); addCircle(x, z, 0.32 * s, y + 5 * s, 1); n++; };
    for (const [x, z, y] of this.extraTrees || []) add(x, z, y, 1, 0.95);
    for (let q = 0; q < 26000 && n < 6200; q++) {
      const a = r() * 6.2832, R = Math.sqrt(r()) * 1480, x = Math.cos(a) * R, z = Math.sin(a) * R, m = I.inland(x, z); if (m < 14) continue;
      const y = terrainH(x, z); if (y < 2.9 || y > 165) continue; const gi = Math.round((x + HALF) / CELL), gj = Math.round((z + HALF) / CELL), rd = roadD[gj * G1 + gi]; if (rd < 4.5) continue;
      const f = this.forest(x, z); if (r() > 0.05 + f * 0.95) continue;
      if (I.inCity(x, z, 14) || I.inAir(x, z, 12) || I.inHarbor(x, z) || Math.abs(terrainH(x + 4, z) - y) > 3.2 || Math.abs(terrainH(x, z + 4) - y) > 3.2) continue;
      if (x > 400 && x < 700 && z > 330 && z < 800) continue;
      if (PLACES.some((p) => Math.hypot(p.x - x, p.z - z) < Math.min(p.r, 42) * 0.9) || SHOPS.some((p) => Math.hypot(p.x - x, p.z - z) < 24) || I.ramps.some((p) => { const dx = x - p.x, dz = z - p.z, l = dx * p.fx + dz * p.fz, w = Math.abs(dx * -p.fz + dz * p.fx); return w < 9 && l > -50 && l < 75; }) || (this.houses || []).some((h) => Math.hypot(h[0] - x, h[1] - z) < h[2])) continue;
      const nn = noise2(x * 0.012 + 50, z * 0.012), k = y > 70 || z < -380 ? (nn < 0.85 ? 0 : 2) : nn < 0.42 ? 0 : nn < 0.68 ? 1 : 2; add(x, z, y - 0.15, k, (k === 0 ? 0.95 : 0.85) + r() * 0.75);
    }
    this.nTrees = n;
  }
  pools() {
    const P = (g, mat, n, cast, recv) => { const m = new THREE.InstancedMesh(g, mat, n); m.count = 0; m.frustumCulled = false; m.castShadow = cast; m.receiveShadow = !!recv; m.setColorAt(0, _c.setRGB(1, 1, 1)); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.root.add(m); return m; };
    this.near = [treeConifer(), treeLeafy(), treeBirch()].map((g) => P(g, this.mats.tree, 520, true)); this.far = [farConifer(), farLeafy()].map((g) => P(g, this.mats.tree, 3400, false));
    const g1 = col(0x6d8c38), g2 = col(0xbccb6a), tg = new THREE.BufferGeometry(), v = [], c = [], no = []; for (let i = 0; i < 7; i++) { const a = i * 0.9, x = Math.cos(a) * 0.12 * (i % 3), z = Math.sin(a) * 0.12 * (i % 3), dx = Math.cos(a * 2.3) * 0.05, dz = Math.sin(a * 2.3) * 0.05, h = 0.3 + 0.18 * hash(i * 91); v.push(x - dx, 0, z - dz, x + dx, 0, z + dz, x + Math.cos(a) * 0.17, h, z + Math.sin(a) * 0.17); for (const q of [g1, g1, g2]) c.push(q.r, q.g, q.b); for (let k = 0; k < 3; k++) no.push(0, 1, 0); }
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3)); tg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(no), 3)); tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(c), 3));
    this.tuft = P(tg, this.mats.tree, 1500, false, true); this.tx = 1e9; this.tz = 1e9;
  }
  fillTrees(x, z) {
    const n = [0, 0, 0], f = [0, 0], R = 1000, ci = Math.floor(x / 60), cj = Math.floor(z / 60), K = Math.ceil(R / 60);
    for (let r = 0; r <= K; r++) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
      if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue; const L = this.tcells.get((ci + a) * 4096 + cj + b); if (!L) continue;
      for (let i = 0; i < L.length; i += 6) {
        const d = Math.hypot(L[i] - x, L[i + 2] - z), k = L[i + 4], s = L[i + 3]; _c.setScalar(0.82 + 0.36 * ((L[i + 5] * 7.3) % 1)); let m, q;
        if (d < 230 && n[k] < 520) { m = this.near[k]; q = n[k]++; } else { const t = k === 0 ? 0 : 1; if (f[t] >= 3400) continue; m = this.far[t]; q = f[t]++; }
        m.setMatrixAt(q, TRS(L[i], L[i + 1], L[i + 2], L[i + 5], s, s * (0.9 + 0.25 * ((L[i + 5] * 3.1) % 1)), s)); m.setColorAt(q, _c);
      }
    }
    this.near.forEach((m, i) => { m.count = n[i]; m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true; }); this.far.forEach((m, i) => { m.count = f[i]; m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true; });
  }
  fillTufts(x, z) {
    let n = 0; const S = 2.6, ci = Math.round(x / S), cj = Math.round(z / S), K = 24;
    for (let a = -K; a <= K; a++) for (let b = -K; b <= K; b++) {
      if (a * a + b * b > K * K || n >= 1500) continue; const i = ci + a, j = cj + b, h = hash(i * 7919 + j * 104729); if (h < 0.25) continue;
      const X = i * S + (hash(i * 31 + j * 17) - 0.5) * S, Z = j * S + (hash(i * 13 + j * 41) - 0.5) * S, gi = Math.round((X + HALF) / CELL), gj = Math.round((Z + HALF) / CELL); if (gi < 1 || gj < 1 || gi >= N || gj >= N) continue;
      const y = terrainH(X, Z); if (y < 3.3 || y > 120 || roadD[gj * G1 + gi] < 4 || I.inCity(X, Z, 6) || I.inHarbor(X, Z) || (Math.abs(X - AIR.x) < 16 && Math.abs(Z - AIR.z) < 300) || I.nearestRoad(X, Z, 0).d < 5.6) continue;
      const s = 0.5 + h * 0.65; this.tuft.setMatrixAt(n, TRS(X, y - 0.03, Z, h * 40, s)); this.tuft.setColorAt(n++, _c.setRGB(0.8 + h * 0.4, 0.95, 0.75));
    }
    this.tuft.count = n; this.tuft.instanceMatrix.needsUpdate = this.tuft.instanceColor.needsUpdate = true;
  }

  // ---------- per frame ----------
  update(x, z, dt, night, gs, low) {
    if (Math.hypot(x - this.cx, z - this.cz) > 45) { this.cx = x; this.cz = z; this.fillTrees(x, z); for (const m of this.chunks) { const g = Math.hypot(m.userData.x - x, m.userData.z - z) < (low ? 260 : 400) ? m.userData.g0 : m.userData.g1; if (m.geometry !== g) m.geometry = g; } }
    if (Math.hypot(x - this.tx, z - this.tz) > 14) { this.tx = x; this.tz = z; this.fillTufts(x, z); }
    for (const m of this.rotors) m.rotation.z += dt * 0.9;
    // flying breakables
    const dirty = new Set();
    for (let i = this.active.length - 1; i >= 0; i--) {
      const b = this.active[i]; b.t += dt; b.vy -= 14 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; b.rx += b.wx * dt; b.rz += b.wz * dt; b.yaw += b.wy * dt;
      const g = terrainH(b.x, b.z) + 0.1; if (b.y < g) { b.y = g; b.vy = Math.abs(b.vy) * 0.35; const f = Math.exp(-7 * dt * 4); b.vx *= f; b.vz *= f; b.wx *= 0.7; b.wz *= 0.7; b.wy *= 0.7; }
      if (b.t > 4) { b.st = 2; this.active.splice(i, 1); }
      b.mesh.setMatrixAt(b.i, TRS(b.x, b.y + 0.2, b.z, b.yaw, 1, 1, 1, b.rx, b.rz)); dirty.add(b.mesh);
    }
    for (const m of dirty) m.instanceMatrix.needsUpdate = true;
    // night
    this.mats.flats.emissiveIntensity = night * 1.5; this.mats.office.emissiveIntensity = night * 1.2; this.mats.shop.emissiveIntensity = 0.06 + night * 1.6; for (const m of this.signs) m.emissiveIntensity = 0.06 + night * 0.7;
    this.lt -= dt; const G = this.lampGlow; G.mat.uniforms.uScale.value = gs;
    if (this.lt <= 0) {
      this.lt = 0.4; let n = 2; const L = [];
      if (night > 0.05) for (const b of this.brk) if (b.type === 'lamp' && b.st === 0) { const d = Math.hypot(b.x - x, b.z - z); if (d < 260) L.push([d, b]); } L.sort((a, b) => a[0] - b[0]);
      for (const [, b] of L) { if (n >= G.n) break; G.set(n++, b.x + Math.cos(b.yaw) * 1.6, b.y + 6.8, b.z - Math.sin(b.yaw) * 1.6, 1.5 * night, 1.05 * night, 0.55 * night, 2.6); }
      for (; n < G.n; n++) G.set(n, 0, -99, 0, 0, 0, 0, 0);
    }
    const t = performance.now() / 1000, fl = Math.pow(Math.max(0, Math.cos(t * 0.9)), 12) * night * 9 + night * 0.6; G.set(0, ...this.lh, fl, fl * 0.92, fl * 0.7, 7); const rd = (t % 2 < 1 ? 1 : 0.1) * (0.3 + night * 2.5); G.set(1, ...this.mast, rd, 0.05 * rd, 0.02 * rd, 3); G.commit();
  }
}
