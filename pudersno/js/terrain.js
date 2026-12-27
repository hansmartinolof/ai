// The valley: height field (CPU copy for physics, float texture for the GPU), baked normal/rock/sky-visibility map,
// mountain shadow map that follows the sun, and the camera-centred clipmap that draws the snow.
import * as THREE from './three.module.min.js';
import { CELL, NX, NZ, WX, WZ, terrainHeight, WIND, waterField, creekX } from './heightfn.js';
import { U, LIT_UNIFORMS, GLSL_COMMON, GLSL_SHADOW, fsPass, fsMaterial } from './gfx.js';

export let H = null; // Float32Array NX*NZ
export let WAT = null; // Uint8Array NX*NZ*2: water presence, open water (see waterField)
export const holes = []; // places where the ice has broken: [x, z, r]
function buildWater() {
  WAT = new Uint8Array(NX * NZ * 2); const o = [0, 0];
  for (let j = 0; j < NZ; j++) { const z = j * CELL, cx = creekX(z), i0 = Math.max(0, Math.floor((cx - 340) / CELL)), i1 = Math.min(NX - 1, Math.ceil((cx + 340) / CELL));
    for (let i = i0; i <= i1; i++) { waterField(i * CELL, z, o); const k = (j * NX + i) * 2; WAT[k] = o[0] * 255; WAT[k + 1] = o[1] * 255; } }
}
const _w = [0, 0];
// Surface under a point: 0 snow, 1 ice, 2 thin ice, 3 open water. Same bilinear lookup as the shader.
export function surfaceAt(x, z) {
  const gx = x / CELL, gz = z / CELL, ix = Math.floor(gx), iz = Math.floor(gz); if (ix < 0 || iz < 0 || ix >= NX - 1 || iz >= NZ - 1) return 0;
  const tx = gx - ix, tz = gz - iz, k = (iz * NX + ix) * 2, a = WAT[k], b = WAT[k + 2], c = WAT[k + NX * 2], d = WAT[k + NX * 2 + 2];
  const W = (a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz) / 255; if (W < 0.5) return 0;
  for (const h of holes) if ((x - h[0]) * (x - h[0]) + (z - h[1]) * (z - h[1]) < h[2] * h[2]) return 3;
  const a1 = WAT[k + 1], b1 = WAT[k + 3], c1 = WAT[k + NX * 2 + 1], d1 = WAT[k + NX * 2 + 3], O = (a1 + (b1 - a1) * tx + (c1 - a1) * tz + (a1 - b1 - c1 + d1) * tx * tz) / 255;
  return O > 0.5 ? 3 : O > 0.2 ? 2 : 1;
}

export async function generateHeights(onProgress) { await genH(onProgress); buildWater(); }
async function genH(onProgress) {
  H = new Float32Array(NX * NZ);
  const BAND = 48, jobs = [];
  for (let z = 0; z < NZ; z += BAND) jobs.push([z, Math.min(NZ, z + BAND)]);
  const total = jobs.length; let done = 0;
  const mainThread = async () => {
    while (jobs.length) {
      const [z0, z1] = jobs.shift(); let k = z0 * NX;
      for (let j = z0; j < z1; j++) for (let i = 0; i < NX; i++) H[k++] = terrainHeight(i * CELL, j * CELL);
      onProgress(++done / total); await new Promise((r) => setTimeout(r, 0));
    }
  };
  let workers = [];
  try {
    const n = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < n; i++) workers.push(new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' }));
  } catch (e) { workers = []; }
  if (!workers.length) return mainThread();
  await new Promise((resolve) => {
    let failed = false;
    const fail = () => { if (failed) return; failed = true; workers.forEach((w) => w.terminate()); done = 0; jobs.length = 0; for (let z = 0; z < NZ; z += BAND) jobs.push([z, Math.min(NZ, z + BAND)]); mainThread().then(resolve); };
    const next = (w) => { const j = jobs.shift(); if (j) w.postMessage({ z0: j[0], z1: j[1] }); };
    for (const w of workers) {
      w.onerror = fail;
      w.onmessage = (e) => {
        H.set(e.data.buf, e.data.z0 * NX); onProgress(++done / total);
        if (done === total) { workers.forEach((x) => x.terminate()); resolve(); } else next(w);
      };
      next(w);
    }
  });
}

// Catmull-Rom on the 4 m grid. The vertex shader does the same maths, so physics and picture agree.
export function heightAt(x, z) {
  let gx = x / CELL, gz = z / CELL;
  if (gx < 1) gx = 1; else if (gx > NX - 3.001) gx = NX - 3.001;
  if (gz < 1) gz = 1; else if (gz > NZ - 3.001) gz = NZ - 3.001;
  const ix = Math.floor(gx), iz = Math.floor(gz), tx = gx - ix, tz = gz - iz;
  const tx2 = tx * tx, tx3 = tx2 * tx, tz2 = tz * tz, tz3 = tz2 * tz;
  const wx0 = -0.5 * tx3 + tx2 - 0.5 * tx, wx1 = 1.5 * tx3 - 2.5 * tx2 + 1, wx2 = -1.5 * tx3 + 2 * tx2 + 0.5 * tx, wx3 = 0.5 * tx3 - 0.5 * tx2;
  const wz0 = -0.5 * tz3 + tz2 - 0.5 * tz, wz1 = 1.5 * tz3 - 2.5 * tz2 + 1, wz2 = -1.5 * tz3 + 2 * tz2 + 0.5 * tz, wz3 = 0.5 * tz3 - 0.5 * tz2;
  let o = (iz - 1) * NX + ix - 1;
  const r0 = wx0 * H[o] + wx1 * H[o + 1] + wx2 * H[o + 2] + wx3 * H[o + 3]; o += NX;
  const r1 = wx0 * H[o] + wx1 * H[o + 1] + wx2 * H[o + 2] + wx3 * H[o + 3]; o += NX;
  const r2 = wx0 * H[o] + wx1 * H[o + 1] + wx2 * H[o + 2] + wx3 * H[o + 3]; o += NX;
  const r3 = wx0 * H[o] + wx1 * H[o + 1] + wx2 * H[o + 2] + wx3 * H[o + 3];
  return wz0 * r0 + wz1 * r1 + wz2 * r2 + wz3 * r3;
}
export function normalAt(x, z, out, e = 0.6) {
  const dx = heightAt(x + e, z) - heightAt(x - e, z), dz = heightAt(x, z + e) - heightAt(x, z - e);
  const l = 1 / Math.hypot(dx, 2 * e, dz);
  out.x = -dx * l; out.y = 2 * e * l; out.z = -dz * l; return out;
}
export function slopeAt(x, z) { const dx = heightAt(x + 2, z) - heightAt(x - 2, z), dz = heightAt(x, z + 2) - heightAt(x, z - 2); return Math.hypot(dx, dz) / 4; }

const HEIGHT_GLSL = /* glsl */`
uniform sampler2D uHeight;
float hTex(ivec2 p){ return texelFetch(uHeight, clamp(p, ivec2(0), ivec2(${NX - 1}, ${NZ - 1})), 0).r; }
vec4 crw(float t){ float t2 = t * t, t3 = t2 * t; return vec4(-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1., -1.5 * t3 + 2. * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2); }
float hCubic(vec2 xz){
  vec2 g = clamp(xz / ${CELL}.0, vec2(1.), vec2(${NX - 3.001}, ${NZ - 3.001})); vec2 f = floor(g), t = g - f; ivec2 i = ivec2(f);
  vec4 wx = crw(t.x), wz = crw(t.y); float h = 0.;
  for (int j = 0; j < 4; j++) h += wz[j] * dot(wx, vec4(hTex(i + ivec2(-1, j - 1)), hTex(i + ivec2(0, j - 1)), hTex(i + ivec2(1, j - 1)), hTex(i + ivec2(2, j - 1))));
  return h;
}
float hBilin(vec2 xz){
  vec2 g = xz / ${CELL}.0; vec2 f = floor(g), t = g - f; ivec2 i = ivec2(f);
  return mix(mix(hTex(i), hTex(i + ivec2(1, 0)), t.x), mix(hTex(i + ivec2(0, 1)), hTex(i + ivec2(1, 1)), t.x), t.y);
}
`;

const SNOW_VERT = /* glsl */`
${HEIGHT_GLSL}
uniform vec4 uLevel;      // scale, origin x, origin z, half grid size
uniform sampler2D uTrack, uWater; uniform vec4 uTrackRect; uniform vec3 uTrackFade;
varying vec3 vW;
void main(){
  vec2 g = position.xz; float s = uLevel.x;
  vec2 xz = uLevel.yz + g * s;
  bool edge = max(abs(g.x), abs(g.y)) > uLevel.w - 0.5;
  if (edge) xz = floor(xz / (2. * s) + 0.5) * (2. * s);
  float h = (s > 3.9 || (edge && s > 1.9)) ? hTex(ivec2(floor(xz / ${CELL}.0 + 0.5))) : hCubic(xz);
  if (s < 1.5) {
    vec2 tuv = (xz - uTrackRect.xy) / uTrackRect.z;
    float f = 1. - smoothstep(0.62, 0.88, max(abs(xz.x - uTrackFade.x), abs(xz.y - uTrackFade.y)) / uTrackFade.z);
    f *= smoothstep(0., 0.03, min(min(tuv.x, tuv.y), 1. - max(tuv.x, tuv.y)));
    if (f > 0.) {
      vec4 t = textureLod(uTrack, tuv, 0.);
      float ice = smoothstep(0.47, 0.53, textureLod(uWater, (xz / 4.0 + 0.5) / vec2(1024.0, 3072.0), 0.).r);
      h += (t.g * (1. - smoothstep(0., 0.05, t.r)) - t.r) * f * (1. - ice) - 0.3 * smoothstep(0.4, 0.6, t.b) * ice;
    }
  }
  // past the edge of the map the ground falls away, so the rim reads as peaks instead of a cut plateau
  vec2 over = max(vec2(0.), max(-xz, xz - vec2(4096.0, 12288.0)));
  h -= (over.x + over.y) * 0.55;
  vW = vec3(xz.x, h, xz.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
}`;

const SNOW_FRAG = /* glsl */`
${GLSL_COMMON}
${GLSL_SHADOW}
uniform sampler2D uBake, uDetail, uTrack, uForest, uWater;
uniform vec4 uTrackRect, uInner;
uniform float uTrackTexel, uGlitter, uForestFar;
varying vec3 vW;
const vec2 WINDV = vec2(${WIND[0]}, ${WIND[1]});
float toff(vec4 t){ return t.g * (1. - smoothstep(0., 0.05, t.r)) - t.r; }
float ggx(float ndh, float a){ float a2 = a * a; float d = ndh * ndh * (a2 - 1.) + 1.; return a2 / (PI * d * d); }
// Ice crystals: random facets on a world grid that flash when they line up between sun and eye.
float glitterLayer(vec2 p, vec3 n, vec3 hv, float seed){
  vec2 c = floor(p), f = fract(p) - 0.5;
  vec3 r = hash32(c + seed);
  if (r.z < 0.55) return 0.;
  vec2 o = (r.xy - 0.5) * 0.6;
  vec3 m = normalize(n + (hash32(c * 1.7 + 3.1 + seed) - 0.5) * 1.5);
  float s = pow(max(dot(m, hv), 0.), 420.);
  return s * smoothstep(0.3, 0.05, length(f - o));
}
void main(){
  if (uInner.w > 0. && max(abs(vW.x - uInner.x), abs(vW.z - uInner.y)) < uInner.z) discard;
  vec3 V = cameraPosition - vW; float dist = length(V); V /= dist;
  vec4 bk = texture(uBake, (vW.xz / ${CELL}.0 + 0.5) / vec2(${NX}.0, ${NZ}.0));
  vec2 nxz = bk.rg * 2. - 1.;
  vec3 N = vec3(nxz.x, sqrt(max(1. - dot(nxz, nxz), 0.03)), nxz.y);
  vec3 Ng = N;
  // wind ripples, drifts and grain
  vec2 wuv = vec2(dot(vW.xz, WINDV), dot(vW.xz, vec2(-WINDV.y, WINDV.x)));
  vec4 d1 = texture(uDetail, wuv * vec2(1. / 41., 1. / 17.));
  vec4 d2 = texture(uDetail, vW.xz / 6.3 + 0.37);
  vec4 d3 = texture(uDetail, vW.zx / 0.83);
  float nearF = 1. - smoothstep(3., 26., dist);
  vec2 a1 = (d1.rg - 0.5) * 0.55;
  vec2 dn = WINDV * a1.x + vec2(-WINDV.y, WINDV.x) * a1.y * 2.2 + (d2.rg - 0.5) * 0.22 + (d3.rg - 0.5) * 0.16 * nearF;
  float rock = smoothstep(0.42, 0.6, bk.a + (d2.b - 0.5) * 0.35 + (d1.b - 0.5) * 0.25);
  // tracks
  float trk = 0., cav = 0., tsh = 1., hole = 0.;
  vec2 wt = texture(uWater, (vW.xz / 4.0 + 0.5) / vec2(1024.0, 3072.0)).rg;
  float ice = smoothstep(0.47, 0.53, wt.r);
  vec2 tuv = (vW.xz - uTrackRect.xy) / uTrackRect.z;
  float tedge = min(min(tuv.x, tuv.y), 1. - max(tuv.x, tuv.y));
  if (tedge > 0.) {
    float fade = smoothstep(0., 0.04, tedge), e = uTrackTexel / uTrackRect.z;
    vec4 t0 = texture(uTrack, tuv);
    float hc = toff(t0); hole = smoothstep(0.4, 0.6, t0.b) * fade;
    float hx = toff(texture(uTrack, tuv + vec2(e, 0.))) - toff(texture(uTrack, tuv - vec2(e, 0.)));
    float hz = toff(texture(uTrack, tuv + vec2(0., e))) - toff(texture(uTrack, tuv - vec2(0., e)));
    dn += vec2(hx, hz) / (2. * uTrackTexel) * fade * 1.3 * (1. - ice);
    trk = smoothstep(0.012, 0.07, t0.r) * fade * (1. - ice); cav = t0.r * fade * (1. - ice);
    if (abs(hx) + abs(hz) + t0.r + t0.g > 0.002) {
      float lh = max(length(uSunDir.xz), 1e-3); vec2 ld = uSunDir.xz / lh; float te = uSunDir.y / lh, occ = 0.;
      for (int i = 1; i <= 6; i++) {
        float t = uTrackTexel * 1.4 * float(i) * (1. + 0.4 * float(i));
        float hh = toff(texture(uTrack, tuv + ld * t / uTrackRect.z));
        occ = max(occ, (hh - hc - te * t) / (0.03 + 0.06 * t));
      }
      tsh = 1. - clamp(occ, 0., 1.) * fade;
    }
  }
  N = normalize(vec3(N.x - dn.x * (1. - 0.6 * rock), N.y, N.z - dn.y * (1. - 0.6 * rock)));
  vec3 L = uSunDir; float ndl = dot(N, L), ndv = max(dot(N, V), 0.001);
  float mtn = mtnShadow(vW);
  float sh = mtn * tsh; if (sh > 0.003) sh *= sunShadow(vW, Ng);
  vec3 amb = ambientLight(N);
  float ao = screenAO() * mix(0.55, 1., bk.b) * sledAO(vW) * (1. - 0.45 * smoothstep(0.02, 0.35, cav));
  // snow
  vec3 alb = mix(vec3(0.93, 0.95, 0.98) * (0.94 + 0.1 * d1.b), vec3(0.78, 0.83, 0.9), trk);
  float wrapD = clamp((ndl + 0.35) / 1.35, 0., 1.);
  vec3 col = alb * uSunCol * mix(max(ndl, 0.), wrapD, 0.8) * sh;
  // light bleeding through drift crests when looking towards the sun
  float back = pow(clamp(dot(V, -L) * 0.5 + 0.5, 0., 1.), 3.) * smoothstep(-0.55, 0.15, ndl) * (1. - smoothstep(0.1, 0.5, ndl));
  col += uSunCol * vec3(1., 0.72, 0.45) * back * 0.4 * mtn * mix(1., 0.4, trk) * (0.35 + 0.65 * sh);
  col += alb * amb * vec3(0.9, 1.0, 1.03) * aoMulti(ao, alb);
  vec3 Hv = normalize(L + V); float ndh = max(dot(N, Hv), 0.);
  float rough = mix(0.5, 0.3, trk), fres = 0.03 + 0.97 * pow(1. - max(dot(V, Hv), 0.), 5.);
  col += uSunCol * sh * ggx(ndh, rough * rough) * fres * max(ndl, 0.) * mix(0.55, 1., trk);
  col += envLod(reflect(-V, N), 3.5) * (0.02 + 0.3 * pow(1. - ndv, 5.)) * ao * mix(0.4, 1., trk);
  // glitter, in two octaves that hand over with distance so the sparks stay about a pixel wide
  if (uGlitter > 0. && dist < 140.) {
    float lv = log2(max(dist, 1.5) * 0.7), l0 = floor(lv), fr = lv - l0;
    float sc0 = 55. / exp2(l0);
    float g = glitterLayer(vW.xz * sc0, N, Hv, l0) * (1. - fr) + glitterLayer(vW.xz * sc0 * 0.5, N, Hv, l0 + 1.) * fr;
    col += uSunCol * g * sh * uGlitter * 26. * (1. - 0.7 * trk) * (1. - smoothstep(60., 140., dist)) * step(0.02, ndl);
  }
  col += alb * headlight(vW, N, 0.3);
  if (rock > 0.001) {
    float strata = texture(uDetail, vec2(vW.y * 0.021 + d2.b * 0.3, (vW.x + vW.z) * 0.004)).b;
    vec3 ralb = mix(vec3(0.045, 0.043, 0.05), vec3(0.12, 0.105, 0.095), strata) * (0.7 + 0.6 * d3.b * nearF + 0.3 * d2.b);
    vec3 rc = ralb * (uSunCol * max(ndl, 0.) * sh + amb * ao) + uSunCol * sh * ggx(ndh, 0.3) * 0.04 * max(ndl, 0.);
    rc += ralb * headlight(vW, N, 0.);
    col = mix(col, rc, rock);
  }
  // frozen creek and lakes: clear dark ice with cracks and drifted snow, and open water where the current keeps it clear
  if (ice > 0.001) {
    float open = max(smoothstep(0.47, 0.53, wt.g), hole), thin = smoothstep(0.18, 0.42, wt.g) * (1. - open);
    vec2 r1 = texture(uDetail, vW.xz / 7. + vec2(uTime * 0.035, uTime * 0.02)).rg - 0.5, r2 = texture(uDetail, vW.zx / 2.3 - vec2(uTime * 0.05, 0.)).rg - 0.5;
    vec3 Nw = normalize(vec3((r1.x + r2.x * 0.6) * 0.5 * open + (d2.r - 0.5) * 0.03, 1., (r1.y + r2.y * 0.6) * 0.5 * open + (d2.g - 0.5) * 0.03));
    vec3 Rw = reflect(-V, Nw); Rw.y = abs(Rw.y);
    float fr = 0.03 + 0.97 * pow(1. - max(dot(Nw, V), 0.), 5.);
    float shw = mtn; if (shw > 0.003) shw *= sunShadow(vW, vec3(0., 1., 0.));
    vec3 refl = envLod(Rw, mix(1.2, 0.3, open)) * fr;
    float sg = ggx(max(dot(Nw, normalize(L + V)), 0.), mix(0.012, 0.004, open));
    vec3 spec = uSunCol * shw * min(sg, 600.) * fr * max(dot(Nw, L), 0.);
    // cracks: thin white veins, dense near open water
    float c1 = texture(uDetail, vW.xz / 31.).b, c2 = texture(uDetail, vW.zx / 9.7 + 0.31).b;
    float crack = (1. - smoothstep(0.003, 0.012, abs(c1 - 0.5))) * 0.6 + (1. - smoothstep(0.004, 0.02, abs(c2 - 0.5))) * (0.25 + 1.5 * thin);
    vec3 lightW = uSunCol * max(L.y, 0.) * shw + amb;
    vec3 iceC = mix(vec3(0.07, 0.17, 0.21), vec3(0.015, 0.06, 0.085), thin) * lightW * (0.75 + 0.5 * d2.b) + vec3(0.6, 0.75, 0.8) * crack * lightW * 0.35 + refl + spec + vec3(0.2, 0.5, 0.6) * headlight(vW, Nw, 0.) * 0.2;
    vec3 watC = vec3(0.004, 0.016, 0.022) * lightW + refl + spec;
    vec3 wc = mix(iceC, watC, open);
    // wind-blown snow lying in patches on the ice, and a snow rim at the shore
    float drift = smoothstep(0.56, 0.72, d1.b * 0.6 + d2.b * 0.5 + (1. - ice) * 0.6) * (1. - open) * (1. - thin);
    wc = mix(wc, col, drift * 0.85);
    col = mix(col, wc, ice);
  }
  // distant forest, beyond where single trees are drawn
  float ff = texture(uForest, vW.xz * uWorldInv).r * smoothstep(uForestFar * 0.75, uForestFar, dist);
  col = mix(col, col * vec3(0.3, 0.38, 0.4), ff * (0.45 + 0.4 * d2.b));
  gl_FragColor = vec4(applyFog(col, vW), 0.);
}`;

const BAKE_FRAG = /* glsl */`
${HEIGHT_GLSL}
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  float hc = hTex(p);
  vec3 n = normalize(vec3(hTex(p - ivec2(1, 0)) - hTex(p + ivec2(1, 0)), ${2 * CELL}.0, hTex(p - ivec2(0, 1)) - hTex(p + ivec2(0, 1))));
  float vis = 0.;
  for (int d = 0; d < 8; d++) {
    float a = float(d) * 0.7854 + 0.3; vec2 dir = vec2(cos(a), sin(a)); float hor = 0.;
    for (int i = 0; i < 5; i++) { float r = 2. * exp2(float(i) * 1.25); hor = max(hor, (hTex(p + ivec2(dir * r)) - hc) / (r * ${CELL}.0)); }
    vis += 1. - hor / sqrt(1. + hor * hor);
  }
  // rock only where the mountain itself is steep, not on the lee side of a drift
  vec3 nw = normalize(vec3(hTex(p - ivec2(4, 0)) - hTex(p + ivec2(4, 0)), 32.0, hTex(p - ivec2(0, 4)) - hTex(p + ivec2(0, 4))));
  float slope = 1. - nw.y;
  gl_FragColor = vec4(n.xz * 0.5 + 0.5, clamp(vis / 8., 0., 1.), smoothstep(0.2, 0.36, slope));
}`;

const MTN_FRAG = /* glsl */`
${HEIGHT_GLSL}
uniform vec3 uSunDir;
void main(){
  vec2 w = gl_FragCoord.xy * 8.;
  float lh = max(length(uSunDir.xz), 1e-4); vec2 d = uSunDir.xz / lh; float te = uSunDir.y / lh;
  float h0 = HSAMPLE(w) + 2.5, t = 14., sh = 1.;
  for (int i = 0; i < 46; i++) {
    vec2 p = w + d * t;
    if (p.x < 0. || p.y < 0. || p.x > ${WX}.0 || p.y > ${WZ}.0) break;
    sh = min(sh, (h0 + t * te - HSAMPLE(p)) / (t * 0.022) + 0.3);
    if (sh <= 0.) break;
    t = t * 1.11 + 4.;
  }
  gl_FragColor = vec4(clamp(sh, 0., 1.));
}`;

export class Terrain {
  constructor(renderer, Q) {
    this.renderer = renderer; this.Q = Q;
    const ht = this.heightTex = new THREE.DataTexture(H, NX, NZ, THREE.RedFormat, THREE.FloatType);
    ht.internalFormat = 'R32F'; ht.minFilter = ht.magFilter = THREE.NearestFilter; ht.generateMipmaps = false; ht.needsUpdate = true;
    const uHeight = this.uHeight = { value: ht };
    // baked normals, sky visibility, rock mask
    this.bake = new THREE.WebGLRenderTarget(NX, NZ, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    this.bake.texture.anisotropy = 4;
    fsPass(renderer, fsMaterial(BAKE_FRAG, { uHeight }), this.bake);
    // mountain shadow
    this.mtn = new THREE.WebGLRenderTarget(NX / 2, NZ / 2, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.mtnMat = fsMaterial(MTN_FRAG, { uHeight, uSunDir: U.uSunDir }, { defines: { HSAMPLE: Q.tier > 1 ? 'hBilin' : 'hFetchW' } });
    this.mtnMat.fragmentShader = this.mtnMat.fragmentShader.replace('uniform vec3 uSunDir;', 'uniform vec3 uSunDir;\nfloat hFetchW(vec2 xz){ return hTex(ivec2(xz / 4.0)); }');
    this.mtnBand = 0; this.mtnBands = 12;
    U.uMtn.value = this.mtn.texture;
    // detail normal map: tileable noise, rg = slope, b = height
    this.detail = makeDetail(256);
    this.forestTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RedFormat); this.forestTex.needsUpdate = true;
    this.waterTex = new THREE.DataTexture(WAT, NX, NZ, THREE.RGFormat); this.waterTex.minFilter = this.waterTex.magFilter = THREE.LinearFilter; this.waterTex.needsUpdate = true;
    // clipmap
    const N = Q.clipN, half = N / 2, pos = new Float32Array((N + 1) * (N + 1) * 3), idx = new Uint32Array(N * N * 6);
    let k = 0;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { pos[k++] = i - half; pos[k++] = 0; pos[k++] = j - half; }
    k = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1; idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    this.track = { uTrack: { value: null }, uTrackRect: { value: new THREE.Vector4(0, 0, 1, 0) }, uTrackFade: { value: new THREE.Vector3(0, 0, 1) }, uTrackTexel: { value: 0.125 } };
    this.shared = { ...LIT_UNIFORMS(), uHeight, uBake: { value: this.bake.texture }, uDetail: { value: this.detail }, uForest: { value: this.forestTex }, uWater: { value: this.waterTex },
      uGlitter: { value: 1 }, uForestFar: { value: Q.treeFar }, ...this.track };
    this.levels = []; this.group = new THREE.Group();
    const L = this.L = 10;
    for (let l = 0; l < L; l++) {
      const mat = new THREE.ShaderMaterial({ vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, defines: { SH_TAPS: Q.shTaps },
        uniforms: { ...this.shared, uLevel: { value: new THREE.Vector4(0.25 * 2 ** l, 0, 0, half) }, uInner: { value: new THREE.Vector4(0, 0, 0, l ? 1 : 0) } } });
      const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = l; // near first: early z
      this.levels.push(mesh); this.group.add(mesh);
    }
    this.N = N;
  }
  setForest(tex) { this.forestTex = tex; this.shared.uForest.value = tex; for (const m of this.levels) m.material.uniforms.uForest.value = tex; }
  // Re-light one band of the mountain shadow map per frame; the sun moves slowly so this is seamless.
  updateShadow(full) {
    const r = this.renderer, hgt = NZ / 2, n = full ? 1 : this.mtnBands, bh = Math.ceil(hgt / n);
    r.setRenderTarget(this.mtn);
    const ac = r.autoClear; r.autoClear = false;
    this.mtn.scissorTest = !full; if (!full) this.mtn.scissor.set(0, this.mtnBand * bh, NX / 2, bh);
    fsPass(r, this.mtnMat, this.mtn);
    this.mtn.scissorTest = false; r.autoClear = ac;
    this.mtnBand = (this.mtnBand + 1) % this.mtnBands;
  }
  update(focusX, focusZ, dirX, dirZ) {
    const half = this.N / 2;
    for (let l = 0; l < this.L; l++) {
      const s = 0.25 * 2 ** l, u = this.levels[l].material.uniforms, lead = Math.min(half * s * 0.45, 600);
      const ox = Math.round((focusX + dirX * lead) / (2 * s)) * 2 * s, oz = Math.round((focusZ + dirZ * lead) / (2 * s)) * 2 * s;
      u.uLevel.value.y = ox; u.uLevel.value.z = oz;
      if (l + 1 < this.L) this.levels[l + 1].material.uniforms.uInner.value.set(ox, oz, half * s - 0.02 * s, 1);
      if (l === 2) this.track.uTrackFade.value.set(ox, oz, half * s);
    }
  }
}

function makeDetail(n) {
  const h = new Float32Array(n * n), data = new Uint8Array(n * n * 4);
  // periodic value noise octaves
  const rnd = (i, j, p, s) => { i = ((i % p) + p) % p; j = ((j % p) + p) % p; let a = Math.imul(i * 374761393 + j * 668265263 + s * 982451653, 0x2c1b3c6d); a ^= a >>> 15; a = Math.imul(a, 0x297a2d39); a ^= a >>> 13; return (a >>> 0) / 4294967296; };
  let amp = 1, tot = 0;
  for (let o = 0, p = 4; o < 6; o++, p *= 2, amp *= 0.55) {
    tot += amp;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const fx = x / n * p, fy = y / n * p, ix = Math.floor(fx), iy = Math.floor(fy); let tx = fx - ix, ty = fy - iy;
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const a = rnd(ix, iy, p, o), b = rnd(ix + 1, iy, p, o), c = rnd(ix, iy + 1, p, o), d = rnd(ix + 1, iy + 1, p, o);
      h[y * n + x] += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
    }
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, hx = h[y * n + (x + 1) % n] - h[y * n + (x + n - 1) % n], hy = h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x];
    data[i * 4] = Math.max(0, Math.min(255, 128 + hx / tot * 900)); data[i * 4 + 1] = Math.max(0, Math.min(255, 128 + hy / tot * 900));
    data[i * 4 + 2] = Math.max(0, Math.min(255, h[i] / tot * 255)); data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
