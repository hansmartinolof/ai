// Pure terrain function for the valley. No imports: used by both the page and the terrain workers.
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const CELL = 4, NX = 1024, NZ = 3072, WX = NX * CELL, WZ = NZ * CELL;

// Lattice value noise on a fixed random table (period 256).
const TAB = new Float32Array(65536);
{
  let a = 0x9e3779b9;
  for (let i = 0; i < 65536; i++) {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    TAB[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}
const GX = new Float32Array(65536), GY = new Float32Array(65536);
for (let i = 0; i < 65536; i++) { GX[i] = Math.cos(TAB[i] * 6.2832); GY[i] = Math.sin(TAB[i] * 6.2832); }
export function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const x0 = xi & 255, x1 = (xi + 1) & 255, y0 = (yi & 255) << 8, y1 = ((yi + 1) & 255) << 8;
  const a = TAB[y0 | x0], b = TAB[y0 | x1], c = TAB[y1 | x0], d = TAB[y1 | x1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// Gradient noise, 0..1. No lattice-aligned plateaus, so it is used for the mountain shapes.
export function gnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const x0 = xi & 255, x1 = (xi + 1) & 255, y0 = (yi & 255) << 8, y1 = ((yi + 1) & 255) << 8;
  const i0 = y0 | x0, i1 = y0 | x1, i2 = y1 | x0, i3 = y1 | x1;
  const a = GX[i0] * fx + GY[i0] * fy, b = GX[i1] * (fx - 1) + GY[i1] * fy;
  const c = GX[i2] * fx + GY[i2] * (fy - 1), d = GX[i3] * (fx - 1) + GY[i3] * (fy - 1);
  return 0.5 + 0.7 * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
}
function gfbm(x, y, oct) {
  let a = 0.5, s = 0, n = 0;
  for (let i = 0; i < oct; i++) { s += a * gnoise(x, y); n += a; const t = x * 1.62 + y * 1.21 + 17.1; y = y * 1.62 - x * 1.21 + 31.7; x = t; a *= 0.5; }
  return s / n;
}
export function fbm(x, y, oct) {
  let a = 0.5, s = 0, n = 0;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x, y); n += a; x = x * 2.03 + 17.1; y = y * 2.03 + 31.7; a *= 0.5; }
  return s / n;
}
function ridged(x, y, oct) {
  let a = 0.5, s = 0, n = 0, w = 1;
  for (let i = 0; i < oct; i++) {
    let r = 1 - Math.abs(2 * gnoise(x, y) - 1); r *= r;
    s += a * r * w; n += a; w = Math.min(1, r * 1.6 + 0.25);
    const t = x * 1.66 + y * 1.25 + 9.3; y = y * 1.66 - x * 1.25 + 4.1; x = t; a *= 0.5;
  }
  return s / n;
}
const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const axisX = (z) => 2048 + 430 * Math.sin(z * 0.00105 + 0.6) + 170 * Math.sin(z * 0.0031 + 2.1);
// Lakes along the creek: [centre z, radius]. The water level is flat across each lake and falls gently between them.
export const LAKES = [[3350, 170], [5700, 215], [8350, 150], [10350, 125]];
export function levelZ(z) { let zz = z; for (const [c, r] of LAKES) zz -= clamp(z - (c - r), 0, 2 * r); return 424 + 0.0135 * zz; }
export const floorY = (z) => levelZ(z) + 3;
export const creekX = (z) => axisX(z) + 55 * Math.sin(z * 0.0061 + 1.3) + 22 * Math.sin(z * 0.0173);
// Continuous water fields: out[0] > 0.5 is water surface (ice or open), out[1] > 0.5 is open water, 0.32..0.5 thin ice.
export function waterField(x, z, out) {
  const d = Math.abs(x - creekX(z));
  if (d > 330 || z < 1250 || z > WZ - 700) { out[0] = 0; out[1] = 0; return out; }
  const cw = 5 + 3 * vnoise(z / 37, 7.7), st = vnoise(z / 85 + 3.1, 1.9);
  let W = 0.5 + (cw - d) / 6, O = Math.min(0.5 + (st - 0.56) * 3.2, 0.5 + (cw - 1.5 - d) / 4);
  for (const [c, r] of LAKES) {
    if (Math.abs(z - c) > r * 1.4) continue;
    const dx = x - creekX(c), dz = z - c, rr = Math.hypot(dx, dz), a = Math.atan2(dz, dx);
    const R = r * (0.78 + 0.4 * vnoise(Math.cos(a) * 1.4 + c * 0.01, Math.sin(a) * 1.4 + 3));
    W = Math.max(W, 0.5 + (R - rr) / 10);
    O = Math.max(O, Math.min(0.5 + (vnoise(x / 60 + c, z / 60) - 0.7) * 3.5, 0.5 + (R - 14 - rr) / 8));
  }
  // the route always crosses on sound ice; open water and thin ice lie beside it
  out[0] = clamp(W, 0, 1); out[1] = clamp(O, 0, 1) * sm(COURSE.half + 3, COURSE.half + 12, Math.abs(x - courseX(z))); return out;
}
const _wf = [0, 0];
export const WIND = [0.26, 0.966];

// Height of the untouched snow surface in metres.
// ---- the course: a marked route down the valley, ridden from the upper end towards decreasing z ----
export const COURSE = { z0: 11300, z1: 900, half: 10.5 };
// The route swings from the creek far up the valley side and back, so it climbs, drops and traverses slopes.
export const courseX = (z) => creekX(z) + 150 + 112 * Math.sin(z * 0.0066 + 0.4) + 16 * Math.sin(z * 0.029);
// Built features, one roughly every 190 m: [z, kind, size]. Kinds: 0 kicker, 1 rollers, 2 mound, 3 step-down.
export const FEATURES = [];
for (let z = 11300 - 170, k = 0; z > 1050; k++) {
  const onLake = LAKES.some(([c, r]) => Math.abs(z - c) < r * 1.15), prog = (11300 - z) / 10400;
  if (!onLake) FEATURES.push([z, k % 4, 1 + 0.5 * prog]);
  z -= 150 + 80 * (0.5 + 0.5 * Math.sin(k * 2.4));
}
export const JUMPS = FEATURES.filter((f) => f[1] !== 1).map((f) => [f[0], f[2]]);
function courseShape(z) {
  let a = 0;
  for (const [zf, kind, sz] of FEATURES) {
    const u = z - zf; if (u < -60 || u > 70) continue; // u > 0 is before the feature (the route runs towards smaller z)
    if (kind === 0) { if (u > -6 && u < 20) a += 1.9 * sz * (u > 0 ? Math.pow(1 - u / 20, 1.5) : sm(-6, 0, u)); }
    else if (kind === 1) { const v = -u + 5; if (v > 0 && v < 60) a += 0.75 * sz * Math.sin(v / 10 * 6.2832) * sm(0, 8, v) * sm(60, 50, v); }
    else if (kind === 2) { if (Math.abs(u) < 20) a += 2.4 * sz * (0.5 + 0.5 * Math.cos(u / 20 * Math.PI)); }
    else if (u > -5 && u < 55) a += 2.6 * sz * (u > 0 ? sm(55, 0, u) : sm(-5, 0, u));
  }
  return a;
}
export function terrainHeight(x, z) {
  const h = rawHeight(x, z), dx = Math.abs(x - courseX(z));
  if (dx > 40 || z > COURSE.z0 + 120 || z < COURSE.z1 - 120) return h;
  // the route is benched level across the fall line and carries the jumps and rollers
  const w = 0.72 * sm(40, COURSE.half + 2, dx); // some of the side slope is left in, so traverses lean
  // the centre line is smoothed along the route so that only the built jumps throw the sled
  let c = 0; for (let k = -3; k <= 3; k++) { const zz = z + k * 8; c += rawHeight(courseX(zz), zz) * (4 - Math.abs(k)); }
  return h + (c / 16 - h) * w + courseShape(z) * sm(COURSE.half + 8, COURSE.half - 2, dx);
}
function rawHeight(x, z) {
  const d = x - axisX(z), ad = Math.abs(d), east = d > 0;
  const warp = gfbm(x / 800 + 3, z / 800 + 9, 2) - 0.5;
  const u = clamp(ad / 1900 + warp * 0.3, 0, 1.6);
  // the sides climb straight out of the creek bed: little flat ground, long steep faces
  const t = sm(0.0, 0.92, u);
  let h = floorY(z) + (east ? 730 : 690) * Math.pow(t, east ? 1.22 : 1.12) + Math.max(0, u - 1) * 200;
  const mAmp = sm(0.36, 0.9, u);
  h += mAmp * (ridged(x / 900 + 5, z / 900 + 2, 4) - 0.3) * 360;
  h += (gfbm(x / 380 + 11, z / 380 + 5, 3) - 0.5) * (70 + 190 * sm(0.06, 0.5, u));
  h += (gfbm(x / 170 + 51, z / 170 + 23, 2) - 0.5) * 34 * sm(0.03, 0.25, u);
  h += (gfbm(x / 85 + 31, z / 85 + 17, 2) - 0.5) * 11 * (1 - 0.5 * mAmp);
  // broad side bowls
  const gv = Math.abs(Math.sin(z * 0.0036 + 4 * (gfbm(x / 900 + 70, z / 900 + 20, 2) - 0.5)));
  h -= 45 * sm(0.55, 0, gv) * sm(0.3, 0.6, u) * sm(1.05, 0.8, u);
  // wind lips: gentle windward ramp, short lee drop. These are the natural jumps.
  const open = sm(1.0, 0.72, u);
  let a = (x * WIND[0] + z * WIND[1]) / 58 + 3 * (fbm(x / 330 + 40, z / 330 + 80, 2) - 0.5);
  let s = a - Math.floor(a);
  let prof = s < 0.89 ? sm(0, 0.89, s) : sm(1, 0.89, s);
  h += prof * 3.3 * sm(0.5, 0.68, vnoise(x / 380 + 7, z / 380 + 13)) * open;
  a = (x * WIND[0] + z * WIND[1]) / 150 + 2 * (vnoise(x / 500 + 90, z / 500 + 60) - 0.5);
  s = a - Math.floor(a);
  prof = s < 0.92 ? sm(0, 0.92, s) : sm(1, 0.92, s);
  h += prof * 7 * sm(0.55, 0.75, vnoise(x / 610 + 27, z / 610 + 43)) * open;
  h += (vnoise(x / 19 + 3, z / 27 + 8) - 0.5) * 0.5;
  // headwalls close the valley at both ends
  // a headwall closes the lower end; the upper end is a low pass, so the evening sun reaches down the valley
  h += 560 * Math.pow(sm(1100, 100, z), 1.3) + 120 * Math.pow(sm(WZ - 1000, WZ - 150, z), 1.3);
  // creek bed and lake basins: level water, low banks, the natural ground blended in over a short distance
  const dcr = Math.abs(x - creekX(z));
  if (dcr < 330 && z > 1150) {
    const L = levelZ(z), wf = waterField(x, z, _wf), W = wf[0], O = wf[1];
    let k = sm(75, 8, dcr), bank = sm(5, 22, dcr) * 2.4;
    for (const [c, r] of LAKES) { if (Math.abs(z - c) > r * 1.9) continue; const rr = Math.hypot(x - creekX(c), z - c); const kl = sm(r * 1.75, r * 1.05, rr); if (kl > k) { k = kl; bank = sm(r * 0.9, r * 1.5, rr) * 3; } }
    k *= sm(1150, 1400, z) * sm(WZ - 600, WZ - 800, z);
    h = h + (L + bank - h) * k;
    if (W > 0.5) h = h + (L - 0.3 * sm(0.45, 0.6, O) - h) * sm(0.5, 0.62, W) * sm(1250, 1400, z);
  }
  return h;
}

// How deep and soft the powder is here, 0.3 (wind packed) to 1 (bottomless).
export function powderAt(x, z) {
  return clamp(0.42 + 1.0 * fbm(x / 310 + 61, z / 310 + 7, 2), 0.62, 1);
}
// Tree cover 0..1 before altitude and slope limits.
export function forestAt(x, z) {
  const ad = Math.abs(x - axisX(z));
  const dc = Math.abs(x - creekX(z)); let k = sm(14, 40, dc);
  for (const [c, r] of LAKES) if (Math.abs(z - c) < r * 1.6) k *= sm(r * 1.2, r * 1.45, Math.hypot(x - creekX(c), z - c));
  const f = sm(0.33, 0.52, fbm(x / 250 + 13, z / 250 + 77, 3)) * k * (0.35 + 0.65 * sm(30, 260, ad));
  if (z > COURSE.z0 + 60 || z < COURSE.z1 - 60) return f;
  // the route itself is clear; forest stands thick along both sides of it (except out on the lakes)
  const dx = Math.abs(x - courseX(z));
  if (dx < COURSE.half + 1.5) return 0;
  return Math.max(f, 1.25 * k * sm(COURSE.half + 1.5, COURSE.half + 6, dx) * sm(85, 45, dx));
}
