// Pure terrain function for the valley. No imports: used by both the page and the terrain workers.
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
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const axisX = (z) => 2048 + 430 * Math.sin(z * 0.00105 + 0.6) + 170 * Math.sin(z * 0.0031 + 2.1);
export const floorY = (z) => 430 + z * 0.012 + 22 * Math.sin(z * 0.002);
export const WIND = [0.26, 0.966];

// Height of the untouched snow surface in metres.
export function terrainHeight(x, z) {
  const d = x - axisX(z), ad = Math.abs(d), east = d > 0;
  const warp = gfbm(x / 800 + 3, z / 800 + 9, 2) - 0.5;
  const u = clamp(ad / 1900 + warp * 0.3, 0, 1.6);
  const t = sm(0.13, 1.0, u);
  let h = floorY(z) + (east ? 640 : 600) * Math.pow(t, east ? 1.4 : 1.25) + Math.max(0, u - 1) * 200;
  const mAmp = sm(0.36, 0.9, u);
  h += mAmp * (ridged(x / 900 + 5, z / 900 + 2, 4) - 0.3) * 360;
  h += (gfbm(x / 380 + 11, z / 380 + 5, 3) - 0.5) * (34 + 170 * sm(0.12, 0.6, u));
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
  return h;
}

// How deep and soft the powder is here, 0.3 (wind packed) to 1 (bottomless).
export function powderAt(x, z) {
  return clamp(0.08 + 1.15 * fbm(x / 310 + 61, z / 310 + 7, 2), 0.3, 1);
}
// Tree cover 0..1 before altitude and slope limits.
export function forestAt(x, z) {
  const ad = Math.abs(x - axisX(z));
  return sm(0.44, 0.6, fbm(x / 250 + 13, z / 250 + 77, 3)) * sm(60, 330, ad);
}
