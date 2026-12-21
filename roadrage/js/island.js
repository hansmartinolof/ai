// The island as data: coastline, height grid, road graph, places, static colliders. No rendering here.
import { clamp, lerp, sm, fbm, rng, hash } from './util.js';

export const SEA_Y = 0, CELL = 6, N = 540, HALF = CELL * N / 2, G1 = N + 1;
const D2R = Math.PI / 180;

export const coastR = (th) => 1330 * (1 + 0.075 * Math.sin(2 * th + 0.4) + 0.05 * Math.sin(3 * th + 2.2) + 0.03 * Math.sin(5 * th + 1) + 0.012 * Math.sin(11 * th));
export const polar = (deg, k) => { const t = deg * D2R, r = coastR(t) * k; return [Math.cos(t) * r, Math.sin(t) * r]; };

export const CITY = { x: -430, z: 480, step: 120, n: 5, h: 9 };
export const PEAK = { x: 380, z: -480 };
export const LAKE = { x: 235, z: 395, r: 125 };
export const AIR = { x: 800, z: 300, half: 290, hw: 13, h: 9 };
export const HARBOR = (() => { const [x, z] = polar(103, 0.925); return { x, z, h: 3.6 }; })();
const LIGHT = polar(198, 0.945);

// ---------- natural terrain ----------
const FLATS = [
  { x: CITY.x, z: CITY.z, hx: 275, hz: 275, h: CITY.h, f: 90 },
  { x: AIR.x + 20, z: AIR.z, hx: 75, hz: 320, h: AIR.h, f: 80 },
  { x: HARBOR.x, z: HARBOR.z, hx: 110, hz: 52, h: HARBOR.h, f: 45 },
  { x: 555, z: 130, hx: 50, hz: 50, h: 15, f: 70 },
  { x: PEAK.x, z: PEAK.z, hx: 17, hz: 17, h: 226, f: 50 },
  { x: LIGHT[0], z: LIGHT[1], hx: 22, hz: 22, h: 10, f: 40 },
];
function natural(x, z) {
  const r = Math.hypot(x, z), m = coastR(Math.atan2(z, x)) - r;           // metres inland
  if (m < -260) return -22;
  let h = m < 0 ? Math.max(-22, m * 0.13 - 0.4) : 0.4 + 2.6 * sm(0, 45, m) + 7 * sm(35, 190, m);
  if (m > 0) {
    const n = fbm(x * 0.0026 + 5, z * 0.0026 + 9, 4), n2 = fbm(x * 0.013 + 40, z * 0.013, 3), inl = sm(60, 420, m);
    h += inl * (Math.max(0, n - 0.36) * 95) + (n2 - 0.5) * 9 * sm(30, 160, m);
    h += sm(20, 240, m) * 26 * sm(200, -700, z) * n;                       // the north is higher
    const pd = Math.hypot(x - PEAK.x, z - PEAK.z), q = pd / 235;
    h += 192 * Math.exp(-q * q) * (0.86 + 0.28 * n2) ;
    const ld = Math.hypot(x - LAKE.x, (z - LAKE.z) * 0.8) + (n2 - 0.5) * 45;
    h = lerp(h, lerp(-5, 5, sm(LAKE.r * 0.7, LAKE.r * 1.12, ld)), 1 - sm(LAKE.r, LAKE.r + 130, ld));
  }
  for (const f of FLATS) {
    const dx = Math.max(0, Math.abs(x - f.x) - f.hx), dz = Math.max(0, Math.abs(z - f.z) - f.hz), d = Math.hypot(dx, dz);
    if (d < f.f) h = lerp(f.h, h, sm(0, f.f, d));
  }
  return h;
}

// ---------- road graph ----------
// type: 0 main road, 1 city street, 2 gravel
export const HW = [5.2, 6.4, 3.7], LANE = [2.5, 3.1, 1.7], LIMIT = [23, 13, 14];
export const nodes = [], edges = [];
const node = (x, z) => { nodes.push({ id: nodes.length, x, z, y: 0, e: [], rad: 6 }); return nodes.length - 1; };
const link = (a, b, type, mid = [], opt = {}) => { edges.push(Object.assign({ id: edges.length, a, b, type, mid, hw: HW[type], lane: LANE[type], limit: LIMIT[type], dead: false }, opt)); };

const RING = [2, 30, 70, 120, 146, 181, 217, 268, 300, 332], ringN = RING.map((a) => node(...polar(a, 0.84)));
RING.forEach((a, i) => {
  const b = i === RING.length - 1 ? RING[0] + 360 : RING[i + 1], n = Math.max(2, Math.round((b - a) / 11)), mid = [];
  for (let k = 1; k < n; k++) { const t = a + (b - a) * k / n; mid.push(polar(t, 0.84 + 0.028 * Math.sin(t * 0.21) + 0.012 * Math.sin(t * 0.47))); }
  link(ringN[i], ringN[(i + 1) % RING.length], 0, mid);
});
export const cityN = [];
for (let j = 0; j < CITY.n; j++) for (let i = 0; i < CITY.n; i++) cityN.push(node(CITY.x + (i - 2) * CITY.step, CITY.z + (j - 2) * CITY.step));
const cn = (i, j) => cityN[j * CITY.n + i];
for (let j = 0; j < CITY.n; j++) for (let i = 0; i < CITY.n; i++) { if (i < 4) link(cn(i, j), cn(i + 1, j), 1); if (j < 4) link(cn(i, j), cn(i, j + 1), 1); }
const nC = node(60, 60), nF = node(-520, -260), nG = node(430, 120), nA = node(715, 330), nL = node(210, 640), nM = node(385, -150), nT = node(PEAK.x + Math.cos(4.36) * 16, PEAK.z + Math.sin(4.36) * 16);
link(nC, cn(4, 2), 0, [[-10, 190], [-60, 350], [-120, 455]]);
link(cn(2, 0), nF, 0, [[-440, 120], [-520, -60]]);
link(cn(0, 2), ringN[4], 0, [[-780, 505]]);
link(cn(2, 4), ringN[3], 0, [[-455, 800]]);
link(nF, ringN[6], 0, [[-640, -390]]);
link(nF, nC, 0, [[-330, -250], [-130, -110]]);
link(ringN[5], nF, 2, [[-900, -90], [-720, -170]]);
link(nC, nG, 0, [[180, 30], [310, 70]]);
link(nG, nA, 0, [[520, 230], [620, 300]]);
link(nA, ringN[1], 0, [[724, 520], [770, 632], [870, 640]]);
link(nG, nL, 0, [[455, 330], [420, 520], [310, 625]]);
link(nC, nL, 2, [[30, 240], [40, 430], [110, 580]]);
link(nL, ringN[2], 0, [[250, 800]]);
link(nM, nG, 0, [[395, -20]]);
link(nM, nC, 0, [[240, -90], [130, 0]]);
link(nC, ringN[7], 2, [[0, -140], [-60, -330], [-70, -600], [-50, -860]]);
{ // spiral up the mountain
  const mid = [], turns = 1.42, n = 26;
  for (let k = 1; k < n; k++) { const t = k / n, a = Math.PI / 2 + t * turns * Math.PI * 2, r = lerp(330, 26, Math.pow(t, 0.92)); mid.push([PEAK.x + Math.cos(a) * r, PEAK.z + Math.sin(a) * r]); }
  link(nM, nT, 0, mid, { dead: true, limit: 14 });
}
const nLight = node(LIGHT[0] + 18, LIGHT[1] + 4), nHarb = node(HARBOR.x + 20, HARBOR.z - 40);
link(ringN[5], nLight, 2, [], { dead: true });
link(ringN[3], nHarb, 0, [[lerp(nodes[ringN[3]].x, HARBOR.x, 0.45), lerp(nodes[ringN[3]].z, HARBOR.z, 0.35)]], { dead: true });

const STEP = 5;
function catmull(p0, p1, p2, p3, t) {          // centripetal-ish: uniform with damped tangents
  const t2 = t * t, t3 = t2 * t, f = (a, b, c, d) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
  return [f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])];
}
for (const e of edges) {
  const A = nodes[e.a], B = nodes[e.b]; A.e.push(e.id); B.e.push(e.id);
  const P = [[A.x, A.z], ...e.mid, [B.x, B.z]], fine = [];
  P.unshift([2 * P[0][0] - P[1][0], 2 * P[0][1] - P[1][1]]); P.push([2 * P[P.length - 1][0] - P[P.length - 2][0], 2 * P[P.length - 1][1] - P[P.length - 2][1]]);
  for (let i = 1; i < P.length - 2; i++) for (let k = 0; k < 24; k++) fine.push(catmull(P[i - 1], P[i], P[i + 1], P[i + 2], k / 24));
  fine.push([B.x, B.z]);
  let L = 0; const cum = [0]; for (let i = 1; i < fine.length; i++) { L += Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]); cum.push(L); }
  const n = Math.max(2, Math.round(L / STEP)); e.len = L; e.n = n; e.ds = L / n;
  e.x = new Float32Array(n + 1); e.z = new Float32Array(n + 1); e.y = new Float32Array(n + 1); e.tx = new Float32Array(n + 1); e.tz = new Float32Array(n + 1);
  for (let i = 0, k = 0; i <= n; i++) { const s = L * i / n; while (k < fine.length - 2 && cum[k + 1] < s) k++; const f = clamp((s - cum[k]) / Math.max(1e-6, cum[k + 1] - cum[k]), 0, 1); e.x[i] = lerp(fine[k][0], fine[k + 1][0], f); e.z[i] = lerp(fine[k][1], fine[k + 1][1], f); }
  for (let i = 0; i <= n; i++) { const a = Math.max(0, i - 1), b = Math.min(n, i + 1), dx = e.x[b] - e.x[a], dz = e.z[b] - e.z[a], l = Math.hypot(dx, dz) || 1; e.tx[i] = dx / l; e.tz[i] = dz / l; }
  delete e.mid;
}
for (const n of nodes) { n.rad = Math.max(...n.e.map((i) => edges[i].hw)) * (n.e.length > 1 ? 1.38 : 1.9); let s = 0; for (const [dx, dz] of [[0, 0], [25, 0], [-25, 0], [0, 25], [0, -25]]) s += natural(n.x + dx, n.z + dz); n.y = Math.max(3.2, s / 5); }
for (let it = 0; it < 200; it++) for (const e of edges) {      // ease node heights until every road can be climbed
  const A = nodes[e.a], B = nodes[e.b], mx = (e.dead && e.len > 600 ? 0.115 : 0.075) * e.len, d = B.y - A.y, o = Math.abs(d) - mx;
  if (o > 0) { const q = Math.sign(d) * o * 0.5; A.y += q; B.y -= q; }
}
for (const e of edges) {
  const n = e.n, y = new Float64Array(n + 1), A = nodes[e.a].y, B = nodes[e.b].y;
  for (let i = 0; i <= n; i++) y[i] = Math.max(3.2, natural(e.x[i], e.z[i]));
  y[0] = A; y[n] = B;
  const gmax = (e.dead && e.len > 600 ? 0.13 : 0.095) * e.ds;
  for (let it = 0; it < 260; it++) for (let i = 1; i < n; i++) y[i] = lerp(y[i], (y[i - 1] + y[i + 1]) / 2, it < 160 ? 0.9 : 0.5);
  for (let i = 1; i <= n; i++) y[i] = clamp(y[i], y[i - 1] - gmax, y[i - 1] + gmax);
  y[n] = B; for (let i = n - 1; i >= 0; i--) y[i] = clamp(y[i], y[i + 1] - gmax, y[i + 1] + gmax);
  for (let it = 0; it < 12; it++) for (let i = 1; i < n; i++) y[i] = (y[i - 1] + y[i + 1] + 2 * y[i]) / 4;
  e.y.set(y);
}

// ---------- height grid ----------
export const H = new Float32Array(G1 * G1), roadD = new Float32Array(G1 * G1).fill(999);   // roadD: metres outside the nearest road edge
{
  const wS = new Float64Array(G1 * G1), hS = new Float64Array(G1 * G1);
  const splat = (x, z, y, hw, w = 1) => {
    const R = 46, i0 = Math.max(0, Math.ceil((x - R + HALF) / CELL)), i1 = Math.min(N, Math.floor((x + R + HALF) / CELL)), j0 = Math.max(0, Math.ceil((z - R + HALF) / CELL)), j1 = Math.min(N, Math.floor((z + R + HALF) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = i * CELL - HALF - x, dz = j * CELL - HALF - z, d2 = dx * dx + dz * dz; if (d2 > R * R) continue;
      const k = j * G1 + i, g = w * Math.exp(-d2 / 64); wS[k] += g; hS[k] += g * y;
      const d = Math.sqrt(d2) - hw; if (d < roadD[k]) roadD[k] = d;
    }
  };
  for (const e of edges) for (let i = 0; i <= e.n; i++) splat(e.x[i], e.z[i], e.y[i], e.hw);
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
    const k = j * G1 + i, h = natural(i * CELL - HALF, j * CELL - HALF);
    H[k] = wS[k] > 0 && roadD[k] < 36 ? lerp(hS[k] / wS[k], h, sm(5, 36, roadD[k])) : h;
  }
}
// Height of the terrain mesh itself (same triangle split as the rendered grid).
export function terrainH(x, z) {
  const gx = clamp((x + HALF) / CELL, 0, N - 0.001), gz = clamp((z + HALF) / CELL, 0, N - 0.001), i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j, k = j * G1 + i;
  const a = H[k], b = H[k + 1], c = H[k + G1], d = H[k + G1 + 1];
  return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}
export const inland = (x, z) => coastR(Math.atan2(z, x)) - Math.hypot(x, z);

// ---------- road lookups ----------
const RC = 40, rHash = new Map(), rKey = (x, z) => (Math.floor(x / RC) + 200) * 1000 + Math.floor(z / RC) + 200;
for (const e of edges) for (let i = 0; i <= e.n; i++) { const k = rKey(e.x[i], e.z[i]); let a = rHash.get(k); if (!a) rHash.set(k, a = []); a.push(e.id, i); }
const nr = { e: null, i: 0, d: 1e9, s: 0 };
// Nearest road sample within `rings` hash cells. Returns a shared object.
export function nearestRoad(x, z, rings = 1, ok = null) {
  nr.e = null; nr.d = 1e9;
  for (let r = 0; r <= rings; r++) {
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
      if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue;
      const L = rHash.get(rKey(x + a * RC, z + b * RC)); if (!L) continue;
      for (let q = 0; q < L.length; q += 2) { const e = edges[L[q]], i = L[q + 1]; if (ok && !ok(e)) continue; const d = Math.hypot(e.x[i] - x, e.z[i] - z); if (d < nr.d) { nr.d = d; nr.e = e; nr.i = i; } }
    }
    if (nr.e && nr.d < r * RC) break;
  }
  if (nr.e) {   // refine: perpendicular distance to the local tangent
    const e = nr.e, i = nr.i, dx = x - e.x[i], dz = z - e.z[i], al = dx * e.tx[i] + dz * e.tz[i];
    if (Math.abs(al) <= e.ds) nr.d = Math.abs(dx * -e.tz[i] + dz * e.tx[i]);
    nr.s = clamp(i * e.ds + al, 0, e.len);
  }
  return nr;
}
// Point on an edge in the lane for travel direction dir (+1 = a to b). Right-hand traffic.
export function lanePoint(e, dir, s, out, off = e.lane) {
  const q = clamp((dir > 0 ? s : e.len - s) / e.ds, 0, e.n), i = Math.min(e.n - 1, Math.floor(q)), f = q - i;
  const tx = lerp(e.tx[i], e.tx[i + 1], f) * dir, tz = lerp(e.tz[i], e.tz[i + 1], f) * dir;
  out.x = lerp(e.x[i], e.x[i + 1], f) - tz * off; out.z = lerp(e.z[i], e.z[i + 1], f) + tx * off; out.tx = tx; out.tz = tz;
  return out;
}
// 0 asphalt, 1 gravel, 2 grass, 3 sand, 4 shallow water, 5 rock
export function surfaceAt(x, z, h) {
  const r = nearestRoad(x, z, 1);
  if (r.e && r.d < r.e.hw + 0.6) return r.e.type === 2 ? 1 : 0;
  if (h < -0.15) return 4;
  for (const n of nodes) if (Math.abs(n.x - x) < n.rad && Math.abs(n.z - z) < n.rad && Math.hypot(n.x - x, n.z - z) < n.rad) return 0;
  if (Math.abs(x - AIR.x) < AIR.hw && Math.abs(z - AIR.z) < AIR.half) return 0;
  if (inCity(x, z, 6) || inHarbor(x, z)) return 0;
  return h < 3.2 && inland(x, z) < 60 ? 3 : h > 120 ? 5 : 2;
}
export const inCity = (x, z, pad = 0) => Math.abs(x - CITY.x) < 240 + pad && Math.abs(z - CITY.z) < 240 + pad;
export const inHarbor = (x, z) => Math.abs(x - HARBOR.x) < 100 && Math.abs(z - HARBOR.z) < 44;
export const inAir = (x, z, pad = 0) => Math.abs(x - AIR.x - 20) < 72 + pad && Math.abs(z - AIR.z) < 315 + pad;

// Shortest way through the graph, for the map line. Returns [[x,z],...].
export function route(x0, z0, x1, z1) {
  const a = nearestRoad(x0, z0, 6); if (!a.e) return [];
  const A = { e: a.e, s: a.s }; const b = nearestRoad(x1, z1, 6); if (!b.e) return []; const B = { e: b.e, s: b.s };
  const pts = (e, s0, s1) => { const o = [], d = Math.sign(s1 - s0) || 1; for (let i = d > 0 ? Math.ceil(s0 / e.ds) : Math.floor(s0 / e.ds); d > 0 ? i * e.ds <= s1 : i * e.ds >= s1; i += d) if (i >= 0 && i <= e.n) o.push([e.x[i], e.z[i]]); return o; };
  if (A.e === B.e) return pts(A.e, A.s, B.s);
  const dist = new Float64Array(nodes.length).fill(1e9), prev = new Int32Array(nodes.length).fill(-1), done = new Uint8Array(nodes.length);
  dist[A.e.a] = A.s; dist[A.e.b] = A.e.len - A.s;
  for (;;) {
    let u = -1; for (let i = 0; i < nodes.length; i++) if (!done[i] && dist[i] < 1e9 && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0) break; done[u] = 1;
    for (const id of nodes[u].e) { const e = edges[id], v = e.a === u ? e.b : e.a, d = dist[u] + e.len; if (d < dist[v]) { dist[v] = d; prev[v] = id; } }
  }
  const viaA = dist[B.e.a] + B.s, viaB = dist[B.e.b] + B.e.len - B.s; let u = viaA < viaB ? B.e.a : B.e.b;
  let out = pts(B.e, viaA < viaB ? 0 : B.e.len, B.s);
  while (prev[u] >= 0) { const e = edges[prev[u]]; out = (e.b === u ? pts(e, 0, e.len) : pts(e, e.len, 0)).concat(out); u = e.b === u ? e.a : e.b; }
  return pts(A.e, A.s, u === A.e.a ? 0 : A.e.len).concat(out);
}

// ---------- static colliders ----------
// boxes: { x, z, hx, hz, c, s, y1 }  circles: { x, z, r, y1 }
const SC = 40, sHash = new Map(), sKey = (i, j) => (i + 200) * 1000 + j + 200;
export const boxes = [];
export function addBox(x, z, hx, hz, yaw, y1) {
  const b = { x, z, hx, hz, c: Math.cos(yaw), s: Math.sin(yaw), y1, m: 0 }, R = Math.hypot(hx, hz); boxes.push(b);
  for (let i = Math.floor((x - R) / SC); i <= Math.floor((x + R) / SC); i++) for (let j = Math.floor((z - R) / SC); j <= Math.floor((z + R) / SC); j++) put(i, j).b.push(b);
  return b;
}
export function addCircle(x, z, r, y1, kind = 0) { const c = { x, z, r, y1, kind, m: 0 }; put(Math.floor(x / SC), Math.floor(z / SC)).c.push(c); return c; }
const put = (i, j) => { const k = sKey(i, j); let v = sHash.get(k); if (!v) sHash.set(k, v = { b: [], c: [], p: [] }); return v; };
let mark = 1;
export function nearStatics(x, z, R, fb, fc) {
  mark++;
  for (let i = Math.floor((x - R) / SC); i <= Math.floor((x + R) / SC); i++) for (let j = Math.floor((z - R) / SC); j <= Math.floor((z + R) / SC); j++) {
    const v = sHash.get(sKey(i, j)); if (!v) continue;
    if (fb) for (const b of v.b) if (b.m !== mark) { b.m = mark; fb(b); }
    if (fc) for (const c of v.c) if (c.m !== mark) { c.m = mark; fc(c); }
  }
}
// First hit of a segment against the boxes: returns 0..1 or 2 when clear. y: height of the segment.
export function segHit(x0, z0, x1, z1, y0, y1 = y0) {
  let best = 2; const L = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(L / 30) || 1;
  for (let k = 0; k <= n; k++) nearStatics(lerp(x0, x1, k / n), lerp(z0, z1, k / n), 1, (b) => {
    const rx = x0 - b.x, rz = z0 - b.z, dx = x1 - x0, dz = z1 - z0;
    const px = rx * b.c - rz * b.s, pz = rx * b.s + rz * b.c, qx = dx * b.c - dz * b.s, qz = dx * b.s + dz * b.c;
    let t0 = 0, t1 = 1;
    for (const [p, q, h] of [[px, qx, b.hx], [pz, qz, b.hz]]) { if (Math.abs(q) < 1e-6) { if (Math.abs(p) > h) return; continue; } let a = (-h - p) / q, c = (h - p) / q; if (a > c) [a, c] = [c, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, c); if (t0 > t1) return; }
    if (lerp(y0, y1, t0) < b.y1 && t0 < best) best = t0;
  });
  return best;
}

// ---------- ramps ----------
// Wedge: low end at -hz (local), high end at +hz. fwd = direction of travel.
export const ramps = [];
export function addRamp(x, z, dirDeg, len = 11, w = 6.4, h = 2.6) { const a = dirDeg * D2R; ramps.push({ big: len > 15, x, z, fx: Math.cos(a), fz: Math.sin(a), hl: len / 2, hw: w / 2, h, y: Math.max(terrainH(x - Math.cos(a) * len / 2, z - Math.sin(a) * len / 2), terrainH(x, z) - 0.4) }); }
export function rampH(x, z, y) {
  for (const r of ramps) {
    const dx = x - r.x, dz = z - r.z; if (Math.abs(dx) > 17 || Math.abs(dz) > 17) continue;
    const l = dx * r.fx + dz * r.fz, w = dx * -r.fz + dz * r.fx; if (Math.abs(l) > r.hl || Math.abs(w) > r.hw) continue;
    const h = r.y + (l + r.hl) / (2 * r.hl) * r.h; if (y > h - 1.1) return h;
  }
  return -999;
}
// Raised pavements inside the city blocks.
export const curb = (x, z) => {
  if (!inCity(x, z)) return 0;
  const a = ((x - CITY.x + 240) % CITY.step) - 60, b = ((z - CITY.z + 240) % CITY.step) - 60;
  return Math.abs(a) < 53.6 && Math.abs(b) < 53.6 ? 0.14 : 0;
};
export const groundH = (x, z, y) => Math.max(terrainH(x, z) + curb(x, z), rampH(x, z, y));

// ---------- places ----------
const P = (id, name, x, z, r = 45) => ({ id, name, x, z, r });
export const WIND = [[-900, -470], [-830, -560], [-760, -650], [-960, -370]];
export const PLACES = [
  P('torg', 'Stortorget', CITY.x + 60, CITY.z - 60, 55), P('hamn', 'Hamnen', HARBOR.x, HARBOR.z, 85), P('fyr', 'Fyren', LIGHT[0], LIGHT[1], 45),
  P('flyg', 'Flygfältet', AIR.x + 30, AIR.z, 110), P('topp', 'Bucklatoppen', PEAK.x, PEAK.z, 48), P('vind', 'Vindkraftverken', -850, -540, 110),
  P('gard', 'Lindgrens gård', 555, 130, 55), P('kyrka', 'Kyrkan', -250, -300, 45), P('sjo', 'Mörtsjön', LAKE.x - 10, LAKE.z - 172, 50),
  P('sten', 'Stencirkeln', 900, -300, 45), P('ruin', 'Borgruinen', 170, -900, 50), P('strand', 'Solstranden', ...polar(52, 0.955), 60),
];
export const place = (id) => PLACES.find((p) => p.id === id);
// Workshops: an open bay you drive into.
export const SHOPS = [
  { name: 'Buckla & Söner', x: CITY.x + 240 + 26, z: CITY.z - 60, yaw: Math.PI / 2 }, { name: 'Lindgrens Smedja', x: 476, z: 148, yaw: Math.PI / 2 },
  { name: 'Hangar 3', x: AIR.x - 48, z: AIR.z - 120, yaw: Math.PI / 2 }, { name: 'Norrplåt', x: -480, z: -226, yaw: 0 }, { name: 'Kustbilar', x: 0, z: 0, yaw: 0 },
];
{ const [x, z] = polar(303, 0.817), [nx, nz] = polar(303, 0.84); SHOPS[4].x = x; SHOPS[4].z = z; SHOPS[4].yaw = Math.atan2(-(nx - x), -(nz - z)); }
for (const s of SHOPS) s.y = terrainH(s.x, s.z);

// Level the ground under small sites so that buildings and markers sit flat.
function level(x, z, r, f = 14) {
  const h = terrainH(x, z), R = r + f;
  for (let j = Math.max(0, Math.floor((z - R + HALF) / CELL)); j <= Math.min(N, Math.ceil((z + R + HALF) / CELL)); j++) for (let i = Math.max(0, Math.floor((x - R + HALF) / CELL)); i <= Math.min(N, Math.ceil((x + R + HALF) / CELL)); i++) {
    const k = j * G1 + i, d = Math.hypot(i * CELL - HALF - x, j * CELL - HALF - z); if (d > R) continue;
    H[k] = lerp(h, H[k], Math.max(sm(r, R, d), 1 - sm(3, 9, roadD[k])));
  }
}
for (const s of SHOPS) level(s.x, s.z, 13);
for (const id of ['kyrka', 'sten', 'ruin']) { const p = place(id); level(p.x, p.z, 24, 26); }
for (const s of SHOPS) s.y = terrainH(s.x, s.z);

// Hidden golden wheel nuts.
export const NUTS = [];
{
  const r = rng(77), far = (x, z) => NUTS.every((n) => Math.hypot(n.x - x, n.z - z) > 150);
  for (const p of PLACES) { const a = hash(p.id.charCodeAt(1) * 7 + p.id.charCodeAt(0)) * 6.28, d = p.id === 'topp' ? 14 : 24; NUTS.push({ x: p.x + Math.cos(a) * d, z: p.z + Math.sin(a) * d }); }
  while (NUTS.length < 30) { const a = r() * 6.283, q = Math.sqrt(r()) * 1230, x = Math.cos(a) * q, z = Math.sin(a) * q, h = terrainH(x, z), rd = nearestRoad(x, z, 1).d; if (h < 1.5 || h > 150 || rd < 16 || rd > 95 || inCity(x, z, 12) || !far(x, z)) continue; NUTS.push({ x, z }); }
}
// Stunt ramps, on verges and open ground.
addRamp(AIR.x, AIR.z + 60, 90, 13, 7, 3.2);
addRamp(HARBOR.x - 30, HARBOR.z + 16, 0, 10, 6, 2.4);
addRamp(CITY.x - 180, CITY.z + 60, 90, 9, 6, 2.2);
addRamp(LAKE.x - 128, LAKE.z - 30, 12, 13, 7, 3.4);
addRamp(620, -40, 200, 12, 6.5, 2.9);
addRamp(-250, 20, 35, 12, 6.5, 2.8);
addRamp(...polar(58, 0.93), 150, 12, 7, 2.8);
addRamp(-720, -20, 280, 12, 6.5, 2.8);
addRamp(PEAK.x - 5, PEAK.z + 10, 115, 13, 7, 3);                 // off the top of the mountain
addRamp(AIR.x + 26, AIR.z - 210, 270, 22, 9, 6.5); addRamp(AIR.x - 24, AIR.z + 190, 90, 22, 9, 6.5);
{ // more jumps beside the country roads, wherever there is a flat run-up and room to land
  const p = { x: 0, z: 0, tx: 0, tz: 0 }; let n = 0;
  for (const e of edges) {
    if (e.type === 1 || e.dead || n >= 16) continue; let last = -400;
    for (let s = 90; s < e.len - 90 && n < 16; s += 20) for (const side of [1, -1]) {
      if (s - last < 420) continue; lanePoint(e, 1, s, p, side * (e.hw + 7.5)); const { x, z } = p, tx = p.tx * side, tz = p.tz * side, h = terrainH(x, z); if (h < 4 || inCity(x, z, 40) || inAir(x, z, 20) || inHarbor(x, z)) continue;
      let ok = ramps.every((q) => Math.hypot(q.x - x, q.z - z) > 170) && SHOPS.every((q) => Math.hypot(q.x - x, q.z - z) > 60) && PLACES.every((q) => Math.hypot(q.x - x, q.z - z) > q.r + 25); for (let d = -45; ok && d <= 70; d += 7) { const a = terrainH(x + tx * d, z + tz * d), b = terrainH(x + tx * (d + 7), z + tz * (d + 7)); if (Math.abs(b - a) > 1.15 || a < 2.5 || Math.abs(terrainH(x + tx * d - tz * 3, z + tz * d + tx * 3) - terrainH(x + tx * d + tz * 3, z + tz * d - tx * 3)) > 1.7) ok = false; }
      if (ok) { const big = n % 3 === 1; addRamp(x, z, Math.atan2(tz, tx) / D2R, big ? 20 : 12, big ? 8 : 6.5, big ? 5.4 : 3.1); n++; last = s; }
    }
  }
}
