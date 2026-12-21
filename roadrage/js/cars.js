// Procedural vehicles: lofted bodies with cut wheel arches, greenhouses, wheels, lights.
import * as THREE from './three.module.min.js';
import { clamp, lerp, sm, curve, mergeGeoms, mat4 } from './util.js';

// Material slots shared by every vehicle.
export const G = { PAINT: 0, DARK: 1, GLASS: 2, METAL: 3, TAIL: 4, HEAD: 5, BLINK_L: 6, BLINK_R: 7 };

const D = { ex: 0.3, eyT: 0.36, eyB: 0.34, yc: 0.5, e0: 0.04, e1: 0.11, r0: 0.78, r1: 0.52, roof: [0.3, 0.62], wr: 0.345, ww: 0.28, bulge: 0 };

// Player cars. t runs from the tail (0) to the nose (1).
export const CARS = [
  { id: 'vega', name: 'VEGA S', tag: 'Mittmotor · V8 biturbo', unlock: 0, len: 4.5, hw: 0.96,
    top: [[0, 0.8], [0.08, 0.87], [0.22, 0.89], [0.45, 0.86], [0.63, 0.83], [0.8, 0.79], [0.92, 0.62], [1, 0.44]],
    bot: [[0, 0.32], [0.1, 0.17], [0.9, 0.15], [1, 0.22]], w: [[0, 0.88], [0.1, 0.97], [0.22, 1], [0.5, 0.95], [0.8, 1], [0.93, 0.94], [1, 0.8]],
    cab: [0.2, 0.69], cabH: 0.36, cabW: 0.8, ax: [0.2, 0.8], wing: 1, exh: 2, stats: { top: 318, acc: 9.8, grip: 1.0, nitro: 1.0 } },
  { id: 'kaster', name: 'KASTER GT', tag: 'Frontmotor · V12 gran turismo', unlock: 8000, len: 4.74, hw: 0.97,
    top: [[0, 0.82], [0.08, 0.89], [0.22, 0.91], [0.4, 0.89], [0.6, 0.87], [0.8, 0.82], [0.92, 0.66], [1, 0.48]],
    bot: [[0, 0.34], [0.1, 0.18], [0.9, 0.16], [1, 0.24]], w: [[0, 0.84], [0.1, 0.96], [0.22, 1], [0.5, 0.96], [0.8, 0.99], [0.93, 0.92], [1, 0.76]],
    cab: [0.13, 0.6], cabH: 0.4, cabW: 0.8, ax: [0.19, 0.79], wing: 0, exh: 4, roof: [0.26, 0.6], stats: { top: 327, acc: 10.2, grip: 0.95, nitro: 1.1 } },
  { id: 'skadi', name: 'SKADI RS', tag: 'Lättvikt · bansport', unlock: 25000, len: 4.36, hw: 0.95,
    top: [[0, 0.79], [0.08, 0.87], [0.22, 0.9], [0.45, 0.86], [0.63, 0.82], [0.8, 0.79], [0.92, 0.6], [1, 0.42]],
    bot: [[0, 0.3], [0.1, 0.15], [0.9, 0.13], [1, 0.2]], w: [[0, 0.9], [0.1, 0.98], [0.22, 1], [0.5, 0.93], [0.8, 1], [0.93, 0.95], [1, 0.82]],
    cab: [0.22, 0.7], cabH: 0.35, cabW: 0.78, ax: [0.21, 0.8], wing: 2, exh: 2, stats: { top: 322, acc: 11.6, grip: 1.16, nitro: 0.9 } },
  { id: 'bore', name: 'BORE V12', tag: 'Kilform · sugmotor', unlock: 60000, len: 4.72, hw: 1.0,
    top: [[0, 0.82], [0.07, 0.89], [0.22, 0.91], [0.42, 0.86], [0.6, 0.81], [0.8, 0.78], [0.92, 0.58], [1, 0.4]],
    bot: [[0, 0.33], [0.1, 0.15], [0.9, 0.13], [1, 0.19]], w: [[0, 0.9], [0.1, 0.98], [0.22, 1], [0.5, 0.96], [0.8, 0.99], [0.93, 0.93], [1, 0.78]],
    cab: [0.25, 0.74], cabH: 0.32, cabW: 0.78, ax: [0.2, 0.8], wing: 1, exh: 4, roof: [0.34, 0.6], stats: { top: 340, acc: 11.2, grip: 1.05, nitro: 1.1 } },
  { id: 'fenrir', name: 'FENRIR X', tag: 'Hyperbil · hybrid 1 600 hk', unlock: 120000, len: 4.86, hw: 1.01,
    top: [[0, 0.78], [0.07, 0.87], [0.22, 0.9], [0.42, 0.86], [0.6, 0.81], [0.8, 0.78], [0.92, 0.57], [1, 0.4]],
    bot: [[0, 0.36], [0.12, 0.14], [0.9, 0.12], [1, 0.18]], w: [[0, 0.92], [0.1, 0.99], [0.22, 1], [0.5, 0.92], [0.8, 1], [0.93, 0.95], [1, 0.8]],
    cab: [0.26, 0.73], cabH: 0.33, cabW: 0.74, ax: [0.21, 0.81], wing: 3, exh: 4, stats: { top: 352, acc: 12.8, grip: 1.12, nitro: 1.3 } },
];
export const PAINTS = [
  { name: 'Elektrisk orange', hex: 0xff4d0a }, { name: 'Grafit', hex: 0x24272b }, { name: 'Pärlvit', hex: 0xe8e5de }, { name: 'Racinggul', hex: 0xf0b800 },
  { name: 'Havsblå', hex: 0x0a3f9a }, { name: 'Karmin', hex: 0x9c0b18 }, { name: 'Skogsgrön', hex: 0x0d3a28 }, { name: 'Midnattslila', hex: 0x35186a }, { name: 'Silver', hex: 0xaeb2b7 },
];
export const RIMS = [{ name: 'Dubbeleker' }, { name: 'Tioeker' }, { name: 'Turbin' }];
export const RIM_COLORS = [{ name: 'Silver', hex: 0xc9ccd0 }, { name: 'Svart', hex: 0x18191b }, { name: 'Brons', hex: 0x9a6a38 }];

const TRAFFIC = {
  sedan: { len: 4.7, hw: 0.9, top: [[0, 0.9], [0.1, 1.0], [0.3, 1.02], [0.62, 1.0], [0.85, 0.9], [1, 0.62]], bot: [[0, 0.34], [0.1, 0.2], [0.9, 0.2], [1, 0.3]],
    w: [[0, 0.84], [0.1, 0.96], [0.5, 1], [0.9, 0.95], [1, 0.78]], cab: [0.13, 0.7], cabH: 0.5, cabW: 0.86, ax: [0.19, 0.81], wr: 0.32, ww: 0.22, roof: [0.22, 0.66] },
  hatch: { len: 4.1, hw: 0.88, top: [[0, 1.0], [0.1, 1.06], [0.4, 1.04], [0.66, 1.0], [0.86, 0.9], [1, 0.64]], bot: [[0, 0.36], [0.1, 0.2], [0.9, 0.2], [1, 0.3]],
    w: [[0, 0.88], [0.1, 0.97], [0.5, 1], [0.9, 0.95], [1, 0.8]], cab: [0.02, 0.7], cabH: 0.46, cabW: 0.87, ax: [0.18, 0.8], wr: 0.31, ww: 0.21, roof: [0.1, 0.68] },
  suv: { len: 4.8, hw: 0.96, top: [[0, 1.14], [0.1, 1.2], [0.4, 1.18], [0.66, 1.14], [0.86, 1.05], [1, 0.8]], bot: [[0, 0.44], [0.1, 0.3], [0.9, 0.3], [1, 0.4]],
    w: [[0, 0.9], [0.1, 0.98], [0.5, 1], [0.9, 0.96], [1, 0.84]], cab: [0.02, 0.69], cabH: 0.56, cabW: 0.88, ax: [0.18, 0.8], wr: 0.38, ww: 0.25, roof: [0.08, 0.68], ex: 0.34 },
  sport: { len: 4.45, hw: 0.94, top: [[0, 0.8], [0.08, 0.87], [0.22, 0.89], [0.45, 0.86], [0.63, 0.83], [0.8, 0.79], [0.92, 0.62], [1, 0.44]], bot: [[0, 0.32], [0.1, 0.17], [0.9, 0.15], [1, 0.22]],
    w: [[0, 0.88], [0.1, 0.97], [0.22, 1], [0.5, 0.95], [0.8, 1], [0.93, 0.94], [1, 0.8]], cab: [0.2, 0.69], cabH: 0.37, cabW: 0.8, ax: [0.2, 0.8], wr: 0.335, ww: 0.26 },
  van: { len: 5.6, hw: 1.0, top: [[0, 2.3], [0.5, 2.34], [0.72, 2.3], [0.8, 2.1], [0.9, 1.25], [1, 0.95]], bot: [[0, 0.42], [0.1, 0.32], [0.9, 0.32], [1, 0.42]],
    w: [[0, 0.97], [0.5, 1], [0.9, 0.97], [1, 0.86]], ax: [0.2, 0.8], wr: 0.36, ww: 0.24, ex: 0.2, eyT: 0.22, r0: 0.93, e0: 0.02, kind: 'van' },
  bus: { len: 12.6, hw: 1.27, top: [[0, 3.3], [0.9, 3.3], [1, 3.1]], bot: [[0, 0.5], [0.1, 0.36], [0.92, 0.36], [1, 0.46]],
    w: [[0, 0.98], [0.5, 1], [1, 0.96]], ax: [0.22, 0.83], wr: 0.5, ww: 0.3, ex: 0.16, eyT: 0.18, eyB: 0.2, r0: 0.93, r1: 0.9, e0: 0.02, e1: 0.03, kind: 'bus' },
  truck: { len: 16.4, hw: 1.27, kind: 'truck' },
};
const TRUCK_CAB = { len: 2.5, hw: 1.24, top: [[0, 3.5], [0.75, 3.5], [0.9, 3.2], [1, 2.3]], bot: [[0, 0.9], [1, 0.6]], w: [[0, 0.98], [0.6, 1], [1, 0.93]],
  ax: [0.5, 0.5], wr: 0, ex: 0.18, eyT: 0.2, eyB: 0.2, r0: 0.95, r1: 0.8, e0: 0.03, e1: 0.08, kind: 'cab' };
const TRAILER = { len: 13.2, hw: 1.27, top: [[0, 4.0], [1, 4.0]], bot: [[0, 1.15], [1, 1.15]], w: [[0, 1], [1, 1]], ax: [0.5, 0.5], wr: 0, ex: 0.07, eyT: 0.07, eyB: 0.07, r0: 0.97, r1: 0.97, e0: 0.01, e1: 0.01, kind: 'trailer' };

const sgn = Math.sign;
// Lofted body shell. classify(t, y, x, a) returns the material slot for a quad.
function bodyGeo(sp0, NS, M, classify, offZ = 0) {
  const sp = Object.assign({}, D, sp0), wF = curve(sp.w), tF = curve(sp.top), bF = curve(sp.bot), L = sp.len;
  const nv = NS * (M + 1) + 2, pos = new Float32Array(nv * 3), ts = new Float32Array(NS), rec = new Uint8Array(nv);
  for (let j = 0; j < NS; j++) {
    const tt = 0.5 - 0.5 * Math.cos(Math.PI * j / (NS - 1)); ts[j] = tt;
    const z = L / 2 - tt * L, w = wF(tt) * sp.hw, top = tF(tt), bot = bF(tt), yc = bot + (top - bot) * sp.yc;
    let sc = 1;
    if (tt < sp.e0) { const k = Math.min(1, 1 - tt / sp.e0); sc = 1 - (1 - sp.r0) * (1 - Math.sqrt(1 - k * k)); }
    else if (tt > 1 - sp.e1) { const k = Math.min(1, (tt - (1 - sp.e1)) / sp.e1); sc = 1 - (1 - sp.r1) * (1 - Math.sqrt(1 - k * k)); }
    let bz = 0;
    if (sp.bulge) for (const at of sp.ax) { const q = (z - (L / 2 - at * L)) / 0.52; bz += Math.exp(-q * q); }
    for (let i = 0; i <= M; i++) {
      const a = -Math.PI / 2 + 2 * Math.PI * i / M, c0 = Math.cos(a), ca = Math.abs(c0) < 1e-9 ? 0 : c0, sa = Math.sin(a), sd = ca === 0 ? 0 : Math.pow(Math.abs(ca), sp.ex);
      const x = w * sgn(ca) * sd * sc * (1 + 0.012 * bz);
      let yy = sa >= 0 ? yc + (top - yc) * Math.pow(sa, sp.eyT) : yc - (yc - bot) * Math.pow(-sa, sp.eyB);
      if (sa > 0) yy += sp.bulge * bz * sm(0.45, 0.9, sd) * sm(0.05, 0.5, sa);
      const o = (j * (M + 1) + i) * 3;
      pos[o] = Math.abs(x) < 1e-6 ? 0 : x; pos[o + 1] = yc + (yy - yc) * lerp(1, sc, 0.55); pos[o + 2] = z + offZ;
    }
  }
  // wheel arches: push the flank inwards inside a clean circle around each axle
  if (sp.wr > 0) {
    const Ra = sp.wr + 0.045, dl = 0.055;
    for (let k = 0; k < NS * (M + 1); k++) {
      const o = k * 3, x = pos[o], y = pos[o + 1], z = pos[o + 2] - offZ;
      if (Math.abs(x) < sp.hw * 0.52) continue;
      for (const at of sp.ax) {
        const zc = L / 2 - at * L, dz = z - zc, dy = y - sp.wr, d = Math.hypot(dz, dy);
        if (d < Ra + dl) {
          if (d < Ra) { pos[o] = sgn(x) * Math.max(Math.abs(x) - 0.36, sp.hw * 0.5); rec[k] = 1; }
          if (d > Ra - dl && d > 1e-4) { const f = Ra / d; pos[o + 1] = sp.wr + dy * f; pos[o + 2] = zc + dz * f + offZ; }
        }
      }
    }
  }
  const cR = NS * (M + 1), cF = cR + 1, mid = (j) => { let y = 0; for (let i = 0; i <= M; i++) y += pos[(j * (M + 1) + i) * 3 + 1]; return y / (M + 1); };
  pos.set([0, mid(0), L / 2 + offZ], cR * 3); pos.set([0, mid(NS - 1), -L / 2 + offZ], cF * 3);
  const idx = [[], [], [], [], [], [], [], []];
  for (let j = 0; j < NS - 1; j++) for (let i = 0; i < M; i++) {
    const a = j * (M + 1) + i, b = a + 1, c = a + M + 1, d = c + 1;
    const tm = (ts[j] + ts[j + 1]) / 2, y = (pos[a * 3 + 1] + pos[d * 3 + 1]) / 2, x = (pos[a * 3] + pos[d * 3]) / 2;
    const g = rec[a] + rec[b] + rec[c] + rec[d] >= 2 ? G.DARK : classify(tm, y, x, -Math.PI / 2 + 2 * Math.PI * (i + 0.5) / M);
    idx[g].push(a, c, b, b, c, d);
  }
  for (let i = 0; i < M; i++) { idx[G.DARK].push(cR, i, i + 1); const b = (NS - 1) * (M + 1) + i; idx[G.DARK].push(cF, b + 1, b); }
  return finish(pos, idx);
}
function finish(pos, idx) {
  const g = new THREE.BufferGeometry(), all = [];
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  idx.forEach((a, m) => { if (a.length) { g.addGroup(all.length, a.length, m); for (const v of a) all.push(v); } });
  g.setIndex(all); g.computeVertexNormals();
  return g;
}
// Greenhouse: half-ring loft that sits on the body.
function cabinGeo(sp0, NS, NR) {
  const sp = Object.assign({}, D, sp0), wF = curve(sp.w), tF = curve(sp.top), bF = curve(sp.bot), L = sp.len;
  const prof = curve([[0, 0], [0.16, 0.6], [0.36, 0.97], [0.56, 1], [0.76, 0.74], [1, 0]]);
  const pos = new Float32Array(NS * (NR + 1) * 3), qs = [];
  for (let j = 0; j < NS; j++) {
    const q = j / (NS - 1); qs.push(q);
    const tt = lerp(sp.cab[0], sp.cab[1], q), z = L / 2 - tt * L, top = tF(tt), bot = bF(tt), yc = bot + (top - bot) * sp.yc;
    const base = yc + (top - yc) * 0.7, topY = top - 0.03 + sp.cabH * prof(q), wc = wF(tt) * sp.hw * sp.cabW * (0.82 + 0.18 * Math.pow(Math.sin(Math.PI * q), 0.6));
    for (let i = 0; i <= NR; i++) {
      const a = Math.PI * i / NR, ca = Math.cos(a), o = (j * (NR + 1) + i) * 3;
      pos[o] = wc * sgn(ca) * Math.pow(Math.abs(ca), 0.5); pos[o + 1] = base + Math.max(0.02, topY - base) * Math.pow(Math.sin(a), 0.6); pos[o + 2] = z;
    }
  }
  const idx = [[], [], [], [], [], [], [], []], r0 = sp.roof[0], r1 = sp.roof[1];
  for (let j = 0; j < NS - 1; j++) for (let i = 0; i < NR; i++) {
    const a = j * (NR + 1) + i, b = a + 1, c = a + NR + 1, d = c + 1, q = (qs[j] + qs[j + 1]) / 2, sa = Math.sin(Math.PI * (i + 0.5) / NR);
    let g = G.GLASS;
    if (sa < 0.3) g = G.PAINT;
    else if (q > r0 && q < r1) { if (sa > 0.93) g = G.PAINT; else if (Math.abs(q - (r0 + r1) * 0.52) < 0.03 || q < r0 + 0.035 || q > r1 - 0.035) g = G.DARK; }
    idx[g].push(a, c, b, b, c, d);
  }
  return finish(pos, idx);
}

function tyreGeo(R, w, rimR, seg) {
  const p = [[rimR, -w / 2], [R - 0.04, -w / 2], [R - 0.01, -w / 2 + 0.03], [R, -w / 2 + 0.07], [R, w / 2 - 0.07], [R - 0.01, w / 2 - 0.03], [R - 0.04, w / 2], [rimR, w / 2]];
  return new THREE.LatheGeometry(p.map(a => new THREE.Vector2(a[0], a[1])), seg).rotateZ(-Math.PI / 2);
}
// Player wheel: tyre (0), rim (1), brake disc (2). Outside face is +x.
function wheelGeo(R, w, style) {
  const rimR = R - 0.1, parts = [{ g: tyreGeo(R, w, rimR, 32), m: 0 }];
  const barrel = [[rimR + 0.004, -w / 2], [rimR - 0.02, -w / 2 + 0.02], [rimR - 0.03, w / 2 - 0.06], [rimR - 0.012, w / 2 - 0.01], [rimR + 0.004, w / 2]];
  parts.push({ g: new THREE.LatheGeometry(barrel.map(a => new THREE.Vector2(a[0], a[1])), 32).rotateZ(-Math.PI / 2), m: 1 });
  const xo = w / 2 - 0.045, len = rimR - 0.07;
  const spoke = (ang, wd, twist, off) => {
    const g = new THREE.BoxGeometry(0.03, len, wd).translate(0, 0.05 + len / 2, 0);
    if (twist) g.rotateY(twist);
    parts.push({ g, m: 1, mat: mat4(xo - 0.02, 0, 0, ang + off, 0, 0.06) });
  };
  if (style === 0) for (let i = 0; i < 5; i++) { spoke(i * 1.2566, 0.034, 0, -0.14); spoke(i * 1.2566, 0.034, 0, 0.14); }
  else if (style === 1) for (let i = 0; i < 10; i++) spoke(i * 0.6283, 0.03, 0, 0);
  else for (let i = 0; i < 7; i++) spoke(i * 0.8976, 0.085, 0.5, 0);
  parts.push({ g: new THREE.CylinderGeometry(0.075, 0.085, 0.07, 16).rotateZ(Math.PI / 2).translate(xo, 0, 0), m: 1 });
  parts.push({ g: new THREE.CylinderGeometry(rimR * 0.8, rimR * 0.8, 0.028, 28).rotateZ(Math.PI / 2).translate(xo - 0.09, 0, 0), m: 2 });
  return mergeGeoms(parts);
}

const M_DARK = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.55, metalness: 0.2 });
const M_TYRE = new THREE.MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.88, side: THREE.DoubleSide });
const M_DISC = new THREE.MeshStandardMaterial({ color: 0x55575a, roughness: 0.35, metalness: 0.9 });
const M_PLATE = new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 0.5 });
export const envMats = [];   // materials that reflect the sky; main sets their envMap and intensity
const reg = (m, k = 1) => { m.userData.env = k; envMats.push(m); return m; };
const M_GLASS = reg(new THREE.MeshPhysicalMaterial({ color: 0x06080b, roughness: 0.06, metalness: 0.85, clearcoat: 1, clearcoatRoughness: 0.03 }), 1.0);
const M_CHROME = reg(new THREE.MeshStandardMaterial({ color: 0xbfc3c8, roughness: 0.22, metalness: 1 }), 1.0);
const M_HEAD_T = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff2d8, emissiveIntensity: 1.5 });

const sportClass = (sp) => (t, y, x) => {
  const bot = curve(sp.bot)(t);
  if (y < bot + 0.1) return G.DARK;
  return G.PAINT;
};

// ---- player car ----
export function buildPlayerCar(spec, paintHex, rimStyle, rimHex) {
  const sp = Object.assign({}, D, { bulge: 0.065 }, spec), L = sp.len, hw = sp.hw, tF = curve(sp.top), bF = curve(sp.bot), wF = curve(sp.w);
  const zAt = (t) => L / 2 - t * L;
  const mats = {
    paint: reg(new THREE.MeshPhysicalMaterial({ color: paintHex, roughness: 0.3, metalness: 0.78, clearcoat: 1, clearcoatRoughness: 0.03 }), 1.5),
    rim: reg(new THREE.MeshStandardMaterial({ color: rimHex, roughness: 0.34, metalness: 0.9, side: THREE.DoubleSide }), 0.6),
    tail: new THREE.MeshStandardMaterial({ color: 0x300000, emissive: 0xff1404, emissiveIntensity: 2.2 }),
    head: new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xfff4e0, emissiveIntensity: 2 }),
    cal: new THREE.MeshStandardMaterial({ color: 0xff5a12, roughness: 0.4, metalness: 0.3 }),
    flame: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 0.9, 3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }),
  };
  const group = new THREE.Group(), body = new THREE.Group(); group.add(body);
  const parts = [];
  parts.push({ g: bodyGeo(sp, 76, 44, sportClass(sp)), m: -1 });
  const shell = new THREE.Mesh(parts[0].g, [mats.paint, M_DARK]); body.add(shell);
  const cabin = new THREE.Mesh(cabinGeo(sp, 40, 22), [mats.paint, M_DARK, M_GLASS]); body.add(cabin);

  const add = (g, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(g, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); body.add(m); return m; };
  const topR = tF(0.02), botR = bF(0.02), ycR = botR + (topR - botR) * 0.5, wR = wF(0.03) * hw * sp.r0;
  // rear: light bar, plate, diffuser, exhausts
  add(new THREE.BoxGeometry(wR * 1.82, 0.045, 0.05), mats.tail, 0, ycR + (topR - ycR) * 0.34, L / 2 + 0.005);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(wR * 0.36, 0.085, 0.05), mats.tail, s * wR * 0.73, ycR + (topR - ycR) * 0.34 - 0.06, L / 2 + 0.004);
  add(new THREE.BoxGeometry(0.4, 0.105, 0.02), M_PLATE, 0, ycR - 0.03, L / 2 + 0.012);
  const dif = [{ g: new THREE.BoxGeometry(wR * 1.7, 0.17, 0.36), m: 0, mat: mat4(0, botR + 0.07, L / 2 - 0.15, 0.25) }];
  for (let i = -3; i <= 3; i++) dif.push({ g: new THREE.BoxGeometry(0.018, 0.16, 0.42), m: 0, mat: mat4(i * wR * 0.24, botR + 0.06, L / 2 - 0.13, 0.25) });
  body.add(new THREE.Mesh(mergeGeoms(dif), M_DARK));
  const flames = [], exX = sp.exh === 4 ? [-0.42, -0.27, 0.27, 0.42] : [-0.3, 0.3];
  for (const x of exX) {
    add(new THREE.CylinderGeometry(0.052, 0.058, 0.2, 14, 1, true).rotateX(Math.PI / 2), M_CHROME, x * wR / 0.73, botR + 0.2, L / 2 - 0.04).material.side = THREE.DoubleSide;
    const f = add(new THREE.ConeGeometry(0.06, 1, 10, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5), mats.flame, x * wR / 0.73, botR + 0.2, L / 2 + 0.06);
    flames.push(f);
  }
  // wing
  let wingMesh = null; const heads = [];
  if (sp.wing) {
    const wz = L / 2 - 0.3, wy = tF(0.07) + (sp.wing === 2 ? 0.34 : sp.wing === 3 ? 0.16 : 0.2), ww = hw * (sp.wing === 2 ? 1.02 : 0.9);
    const wp = [{ g: new THREE.BoxGeometry(ww * 2, 0.028, 0.3), m: 0, mat: mat4(0, wy, wz, -0.14) }];
    for (const s of [-1, 1]) {
      wp.push({ g: new THREE.BoxGeometry(0.03, wy - tF(0.07) + 0.1, 0.16), m: 0, mat: mat4(s * ww * 0.55, (wy + tF(0.07)) / 2 - 0.05, wz - 0.02) });
      if (sp.wing === 2) wp.push({ g: new THREE.BoxGeometry(0.025, 0.2, 0.36), m: 0, mat: mat4(s * ww, wy - 0.03, wz) });
    }
    if (sp.wing === 3) wp.push({ g: new THREE.BoxGeometry(0.03, 0.3, 1.1), m: 0, mat: mat4(0, tF(0.14) + 0.1, zAt(0.14)) });
    body.add(wingMesh = new THREE.Mesh(mergeGeoms(wp), sp.wing === 1 ? mats.paint : M_DARK));
  }
  // engine cover louvres, side intakes, mirrors, splitter, headlights
  const det = [];
  for (let i = 0; i < 4; i++) { const t = sp.cab[0] - 0.02 - i * 0.022; if (t > 0.08) det.push({ g: new THREE.BoxGeometry(hw * 0.9, 0.012, 0.05), m: 0, mat: mat4(0, tF(t) + 0.002, zAt(t), 0.1) }); }
  for (const s of [-1, 1]) {
    const t = sp.ax[0] + 0.155, top = tF(t), bot = bF(t);
    det.push({ g: new THREE.SphereGeometry(1, 14, 10), m: 0, mat: mat4(s * (wF(t) * hw - 0.012), bot + (top - bot) * 0.55, zAt(t), 0, 0, 0, 0.04, 0.1, 0.2) });
  }
  det.push({ g: new THREE.BoxGeometry(hw * 1.5, 0.025, 0.3), m: 0, mat: mat4(0, bF(0.97) + 0.0, zAt(0.955)) });
  body.add(new THREE.Mesh(mergeGeoms(det), M_DARK));
  const tm = lerp(sp.cab[0], sp.cab[1], 0.74), mp = [];
  for (const s of [-1, 1]) {
    mp.push({ g: new THREE.SphereGeometry(1, 12, 10), m: 0, mat: mat4(s * (wF(tm) * hw - 0.03), tF(tm) + 0.06, zAt(tm), 0, 0, 0, 0.085, 0.045, 0.06) });
    mp.push({ g: new THREE.BoxGeometry(0.16, 0.02, 0.04), m: 0, mat: mat4(s * (wF(tm) * hw - 0.12), tF(tm) + 0.035, zAt(tm), 0, 0, s * 0.25) });
  }
  body.add(new THREE.Mesh(mergeGeoms(mp), mats.paint));
  const surf = (t, xf) => {
    const w = wF(t) * hw, top = tF(t), bot = bF(t), yc = bot + (top - bot) * sp.yc; let sc = 1;
    if (t > 1 - sp.e1) { const k = Math.min(1, (t - (1 - sp.e1)) / sp.e1); sc = 1 - (1 - sp.r1) * (1 - Math.sqrt(1 - k * k)); }
    const ca = Math.pow(xf, 1 / sp.ex), y = yc + (top - yc) * Math.pow(Math.sqrt(1 - ca * ca), sp.eyT);
    return { x: w * xf * sc, y: yc + (y - yc) * lerp(1, sc, 0.55), z: zAt(t) };
  };
  const hl = surf(0.935, 0.66), hl2 = surf(0.955, 0.66), hrx = Math.atan2(hl2.y - hl.y, hl.z - hl2.z);
  for (const s of [-1, 1]) {
    heads[s < 0 ? 0 : 1] = add(new THREE.SphereGeometry(1, 16, 8).scale(0.2, 0.02, 0.05), mats.head, s * hl.x, hl.y + 0.01, hl.z, hrx, s * -0.42, s * -0.1);
    add(new THREE.SphereGeometry(1, 16, 8).scale(0.25, 0.016, 0.1), M_DARK, s * hl.x, hl.y + 0.006, hl.z + 0.02, hrx, s * -0.42, s * -0.1);
  }
  // minimal cockpit for the interior camera
  const interior = new THREE.Group(); interior.visible = false; body.add(interior);
  const eyeZ = zAt(lerp(sp.cab[0], sp.cab[1], 0.5)) + 0.05, eyeY = tF(lerp(sp.cab[0], sp.cab[1], 0.5)) + sp.cabH * 0.55, tc = lerp(sp.cab[0], sp.cab[1], 0.86);
  const im = new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 0.8 });
  const dash = new THREE.Mesh(new THREE.BoxGeometry(hw * 1.6, 0.1, 0.55), im); dash.position.set(0, tF(tc) - 0.03, eyeZ - 0.75); interior.add(dash);
  const sw = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.017, 8, 28), im); sw.position.set(-0.34, eyeY - 0.25, eyeZ - 0.42); sw.rotation.x = -0.35; interior.add(sw);
  const hub = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.035, 0.02), im); hub.position.copy(sw.position); hub.rotation.x = -0.35; interior.add(hub);
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.8, 0.045), im); p.position.set(s * hw * 0.76, eyeY + 0.03, eyeZ - 0.74); p.rotation.set(-0.95, 0, s * 0.24); interior.add(p); }

  // wheels
  const wheels = [];
  for (const [ai, at] of sp.ax.entries()) for (const s of [-1, 1]) {
    const front = ai === 1, R = front ? sp.wr - 0.008 : sp.wr, w = front ? 0.25 : 0.31;
    const hub = new THREE.Group(); hub.position.set(s * (wF(at) * hw - w / 2 - 0.005), R, zAt(at));
    const turn = new THREE.Group(); hub.add(turn); if (s < 0) turn.rotation.y = Math.PI;
    const spin = new THREE.Mesh(wheelGeo(R, w, rimStyle), [M_TYRE, mats.rim, M_DISC]); turn.add(spin);
    const cal = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.2, 0.1), mats.cal); cal.position.set(w / 2 - 0.13, (R - 0.1) * 0.5, s * (front ? -1 : 1) * (R - 0.1) * 0.45); cal.rotation.x = s * (front ? 1 : -1) * 0.75; turn.add(cal);
    group.add(hub); wheels.push({ hub, turn, spin, front, side: s, R, base: hub.position.clone() });
  }
  group.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
  flames.forEach(f => { f.castShadow = false; });
  return { group, body, wingMesh, heads, wheels, mats, flames, interior, cabin, shell, spec: sp, len: L, width: hw * 2, exX: exX.map(x => x * wR / 0.73), exY: botR + 0.2,
    headY: hl.y + 0.02, headX: hl.x, eyeY, tailY: ycR + (topR - ycR) * 0.34, tailX: wR * 0.73 };
}
export function disposeCar(car) {
  car.group.traverse(o => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
  for (const k in car.mats) { const m = car.mats[k], i = envMats.indexOf(m); if (i >= 0) envMats.splice(i, 1); m.dispose(); }
}

// ---- traffic ----
const geoCache = {};
function trafficWheels(parts, sp, axles, hw, offZ = 0, dual = false) {
  for (const z of axles) for (const s of [-1, 1]) {
    const w = dual ? sp.ww * 1.9 : sp.ww;
    parts.push({ g: tyreGeo(sp.wr, w, sp.wr * 0.62, 14), m: G.DARK, mat: mat4(s * (hw - w / 2 - 0.01), sp.wr, z + offZ) });
    parts.push({ g: new THREE.CylinderGeometry(sp.wr * 0.62, sp.wr * 0.62, 0.03, 12).rotateZ(Math.PI / 2), m: G.METAL, mat: mat4(s * (hw - 0.05), sp.wr, z + offZ) });
  }
}
function lights(parts, L, hw, yT, yH, wT = 0.26, hT = 0.11, offF = 0) {
  for (const s of [-1, 1]) {
    parts.push({ g: new THREE.BoxGeometry(wT, hT, 0.05), m: G.TAIL, mat: mat4(s * (hw * 0.7 - 0.05), yT, L / 2 + 0.0) });
    parts.push({ g: new THREE.BoxGeometry(wT * 0.9, hT, 0.06), m: G.HEAD, mat: mat4(s * (hw * 0.66 - 0.04), yH, -L / 2 + 0.05 + offF) });
    const b = s < 0 ? G.BLINK_L : G.BLINK_R;
    parts.push({ g: new THREE.BoxGeometry(0.1, hT, 0.06), m: b, mat: mat4(s * (hw * 0.7 + wT / 2 + 0.01), yT, L / 2 - 0.01) });
    parts.push({ g: new THREE.BoxGeometry(0.1, hT * 0.8, 0.06), m: b, mat: mat4(s * (hw * 0.66 + wT / 2), yH, -L / 2 + 0.07 + offF) });
  }
  parts.push({ g: new THREE.BoxGeometry(0.44, 0.11, 0.02), m: G.METAL, mat: mat4(0, yT - 0.22, L / 2 + 0.02) });
}
function trafficGeo(type) {
  if (geoCache[type]) return geoCache[type];
  const T = TRAFFIC[type], parts = [];
  let info;
  if (T.kind === 'truck') {
    const cabZ = -(T.len / 2) + TRUCK_CAB.len / 2, trZ = T.len / 2 - TRAILER.len / 2;
    parts.push({ g: bodyGeo(TRUCK_CAB, 20, 28, (t, y) => (y > 2.25 && y < 3.15 && t > 0.45 ? G.GLASS : y < 1.2 ? G.DARK : G.PAINT), cabZ), m: -1 });
    parts.push({ g: bodyGeo(TRAILER, 10, 24, () => G.METAL, trZ), m: -1 });
    parts.push({ g: new THREE.BoxGeometry(1.0, 0.5, T.len - 1.5), m: G.DARK, mat: mat4(0, 0.85, 0.4) });
    const sp = { wr: 0.52, ww: 0.3 };
    trafficWheels(parts, sp, [cabZ - 0.3], 1.25); trafficWheels(parts, sp, [cabZ + 2.6], 1.25, 0, true);
    trafficWheels(parts, sp, [T.len / 2 - 1.6, T.len / 2 - 2.9, T.len / 2 - 4.2], 1.25);
    lights(parts, T.len, 1.25, 1.05, 1.0, 0.3, 0.14, 0);
    info = { tailY: 1.05, headY: 1.0, lx: 0.82, h: 4.0 };
  } else {
    const sp = Object.assign({}, D, T), tF = curve(sp.top), bF = curve(sp.bot);
    let cls;
    if (T.kind === 'van') cls = (t, y, x) => { const bot = bF(t); if (y < bot + 0.14) return G.DARK; if (t > 0.74 && y > 1.32 && y < tF(t) - 0.08) return G.GLASS; if (t < 0.03 && y > 1.3 && y < 2.0) return G.GLASS; return G.PAINT; };
    else if (T.kind === 'bus') cls = (t, y, x) => { if (y < 0.55) return G.DARK; if (y > 1.55 && y < 2.75 && t > 0.015) return (Math.abs(x) > 0.9 && (t * 9 % 1) < 0.08 && t < 0.95) ? G.PAINT : G.GLASS; return G.PAINT; };
    else cls = sportClass(sp);
    parts.push({ g: bodyGeo(sp, T.kind ? 30 : 40, 32, cls), m: -1 });
    if (sp.cab) parts.push({ g: cabinGeo(sp, 22, 14), m: -1 });
    trafficWheels(parts, sp, sp.ax.map(a => sp.len / 2 - a * sp.len), curve(sp.w)(0.2) * sp.hw);
    const yT = tF(0.02) * (T.kind ? 0.42 : 0.84), yH = tF(0.96) * (T.kind === 'bus' ? 0.26 : T.kind === 'van' ? 0.78 : 0.9);
    lights(parts, sp.len, sp.hw * (sp.r0 > 0.9 ? 1.0 : 0.92), yT, yH, T.kind ? 0.3 : 0.26, T.kind ? 0.16 : 0.1, sp.len * 0.02);
    info = { tailY: yT, headY: yH, lx: sp.hw * 0.62, h: tF(0.4) + (sp.cabH || 0) };
  }
  // sub-geometries that already carry groups (m: -1) are split into single-slot parts
  const flat = [];
  for (const p of parts) {
    if (p.m !== -1) { flat.push(p); continue; }
    for (const gr of p.g.groups) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', p.g.attributes.position); g.setAttribute('normal', p.g.attributes.normal);
      g.setIndex(Array.from(p.g.index.array.slice(gr.start, gr.start + gr.count)));
      flat.push({ g, m: gr.materialIndex });
    }
  }
  const geo = mergeGeoms(flat);
  geo.computeBoundingSphere();
  return (geoCache[type] = { geo, len: T.len, width: T.hw * 2, ...info });
}

const T_COLORS = [0xbfbfbb, 0xc9c9c6, 0x9da2a8, 0x54585e, 0x17181a, 0x0d0d0f, 0x1b2f52, 0x6a0f14, 0x2f4a3a, 0x8a8f96, 0xb8b2a2, 0x25508a];
const B_COLORS = [0xb4b8bc, 0xa8321c, 0x1f5fae, 0xc9a81c, 0xc4c4c0];
export const TRAFFIC_TYPES = Object.keys(TRAFFIC);
export function buildTrafficVehicle() {
  const mats = [
    reg(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.5 }), 0.55), M_DARK, M_GLASS, M_CHROME,
    new THREE.MeshStandardMaterial({ color: 0x2a0000, emissive: 0xff1000, emissiveIntensity: 1 }), M_HEAD_T,
    new THREE.MeshStandardMaterial({ color: 0x3a2000, emissive: 0xff8a00, emissiveIntensity: 0 }),
    new THREE.MeshStandardMaterial({ color: 0x3a2000, emissive: 0xff8a00, emissiveIntensity: 0 }),
  ];
  const mesh = new THREE.Mesh(trafficGeo('sedan').geo, mats);
  mesh.castShadow = true; mesh.rotation.order = 'YXZ'; mesh.visible = false;
  return { mesh, mats, type: 'sedan', info: trafficGeo('sedan') };
}
export function setTrafficType(v, type, rnd) {
  v.type = type; v.info = trafficGeo(type); v.mesh.geometry = v.info.geo;
  const pal = type === 'bus' || type === 'truck' || type === 'van' ? B_COLORS : T_COLORS;
  v.mats[0].color.setHex(pal[Math.floor(rnd * pal.length)]);
}
export const headMat = M_HEAD_T;
