// The road: a centre line X(s), Y(s) that runs towards -Z, plus the sequence of zones along it.
import { clamp, lerp, sm, rng } from './util.js';

export const LW = 3.7;             // lane width
export const SEA_Y = -26;
export const MEDIAN = 3;           // width of the central reservation
export const OPP_LANES = 3;
export const SHOULDER = 2.5;
export const U_LEFT = -(MEDIAN + OPP_LANES * LW + 2);   // outer edge of the oncoming carriageway
export const CHUNK = 100;

// Lateral coordinate u: 0 = left edge of our carriageway, grows to the right.
export const roadX = (s) => 42 * Math.sin(s / 520) + 14 * Math.sin(s / 197 + 1.3) + 150 * Math.sin(s / 1530 + 0.5) - 150 * Math.sin(0.5) - 14 * Math.sin(1.3);
export const roadDX = (s) => 42 / 520 * Math.cos(s / 520) + 14 / 197 * Math.cos(s / 197 + 1.3) + 150 / 1530 * Math.cos(s / 1530 + 0.5);
export const roadDDX = (s) => -42 / 270400 * Math.sin(s / 520) - 14 / 38809 * Math.sin(s / 197 + 1.3) - 150 / 2340900 * Math.sin(s / 1530 + 0.5);
export const roadY = (s) => 7 * Math.sin(s / 640 + 0.4) + 2.6 * Math.sin(s / 233 + 2.1) + 11 * Math.sin(s / 2700 + 1.0);
export const roadDY = (s) => 7 / 640 * Math.cos(s / 640 + 0.4) + 2.6 / 233 * Math.cos(s / 233 + 2.1) + 11 / 2700 * Math.cos(s / 2700 + 1.0);

// Terrain parameters per zone type. Blended across zone borders.
const Z = (o) => Object.assign({ rDrop: 0, lDrop: 0, edge: 0, rHill: 0, lHill: 0, rMt: 0, lMt: 0, trees: 0, city: 0 }, o);
export const TYPES = {
  coast: { lanes: 4, len: [1300, 2000], P: Z({ rDrop: 1, lMt: 0.9, lHill: 0.2, trees: 0.4 }) },
  forest: { lanes: 3, len: [1000, 1600], P: Z({ rHill: 1, lHill: 1, lMt: 0.25, rMt: 0.12, trees: 1 }) },
  tunnel: { lanes: 3, len: [600, 900], P: Z({ rMt: 1.1, lMt: 1.1, trees: 0.35 }) },
  bridge: { lanes: 4, len: [700, 1100], P: Z({ rDrop: 1, lDrop: 1, edge: 1 }) },
  city: { lanes: 5, len: [1300, 1900], P: Z({ city: 1, rHill: 0.04, lHill: 0.04 }) },
};
const KEYS = Object.keys(TYPES.coast.P);

const zones = [];
const zr = rng(90210);
function extend(s) {
  if (!zones.length) zones.push({ type: 'coast', start: 0, end: 1500, ...TYPES.coast });
  while (zones[zones.length - 1].end < s + 3000) {
    const prev = zones[zones.length - 1], prev2 = zones[zones.length - 2];
    let type;
    for (let k = 0; k < 20; k++) {
      type = ['coast', 'forest', 'tunnel', 'bridge', 'city', 'coast', 'forest'][Math.floor(zr() * 7)];
      if (type === prev.type) continue;
      if (prev2 && type === prev2.type) continue;
      if ((type === 'tunnel' && prev.type === 'bridge') || (type === 'bridge' && prev.type === 'tunnel')) continue;
      break;
    }
    const T = TYPES[type];
    const len = Math.round(lerp(T.len[0], T.len[1], zr()) / CHUNK) * CHUNK;
    zones.push({ type, start: prev.end, end: prev.end + len, ...T });
  }
}
let zc = 0;
export function zoneIndex(s) {
  if (s < 0) s = 0;
  extend(s);
  if (zc >= zones.length) zc = 0;
  while (zones[zc].start > s) zc--;
  while (zones[zc].end <= s) zc++;
  return zc;
}
export const zoneAt = (s) => zones[zoneIndex(s)];
export const inTunnel = (s) => zoneAt(s).type === 'tunnel';

const BL = 160;
// Blended terrain parameters at s, written into out.
export function zoneParams(s, out) {
  const i = zoneIndex(s), z = zones[i];
  let a = z.P, b = z.P, t = 0;
  if (i > 0 && s - z.start < BL) { a = zones[i - 1].P; b = z.P; t = sm(-BL, BL, s - z.start); }
  else if (z.end - s < BL) { extend(z.end + 10); a = z.P; b = zones[i + 1].P; t = sm(-BL, BL, s - z.end); }
  for (const k of KEYS) out[k] = lerp(a[k], b[k], t);
  out.T = z.type === 'tunnel' ? 1 : 0;
  out.type = z.type;
  return out;
}

// Lane count as a smooth number. Tapers always happen outside tunnels.
const TAPER = 220;
export function lanesAt(s) {
  const i = zoneIndex(s), z = zones[i];
  if (z.type === 'tunnel') return z.lanes;
  const nx = zones[i + 1];
  if (nx && nx.type === 'tunnel' && z.end - s < TAPER) return lerp(z.lanes, nx.lanes, sm(0, 1, (s - (z.end - TAPER)) / TAPER));
  if (i > 0 && s - z.start < TAPER) return lerp(zones[i - 1].lanes, z.lanes, sm(0, 1, (s - z.start) / TAPER));
  return z.lanes;
}
// Lanes that stay open over the next `ahead` metres.
export function openLanes(s, ahead = 400) {
  return Math.floor(Math.min(lanesAt(s), lanesAt(s + ahead * 0.5), lanesAt(s + ahead)) + 0.01);
}
export const roadW = (s) => lanesAt(s) * LW;
export const laneU = (k) => (k + 0.5) * LW;
export const uRight = (s) => roadW(s) + SHOULDER;           // right barrier
export { clamp };
