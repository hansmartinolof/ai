// Procedural mountain sled and rider. Every part is sculpted as a smooth lofted surface from a handful of
// cross sections (no boxes), the bodywork carries a shard livery painted in the shader, and the rider is
// posed every frame with two-bone IK from the physics state.
import * as THREE from './three.module.min.js';
import { LIT_UNIFORMS, GLSL_COMMON, GLSL_SHADOW } from './gfx.js';
import { mergeGeoms, mat4, clamp, lerp, damp, sm } from './util.js';
import { SUSP } from './physics.js';

const STD_VERT = /* glsl */`
varying vec3 vW, vN, vC, vL;
void main(){
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
  m = m * instanceMatrix;
  #endif
  vec4 w = m * vec4(position, 1.);
  vW = w.xyz; vL = position;
  #ifdef USE_INSTANCING
  vN = normalize(mat3(m) * normal);
  #else
  vN = normalize((vec4(normalMatrix * normal, 0.) * viewMatrix).xyz);
  #endif
  #ifdef USE_COLOR
  vC = color;
  #else
  vC = vec3(1.);
  #endif
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const STD_FRAG = /* glsl */`
${GLSL_COMMON}
${GLSL_SHADOW}
uniform float uRough, uMetal, uEmis, uCoat, uDust, uLivery, uCloth; uniform vec3 uTint; uniform sampler2D uDetail;
varying vec3 vW, vN, vC, vL;
float ggx(float ndh, float a){ float a2 = a * a; float d = ndh * ndh * (a2 - 1.) + 1.; return a2 / (PI * d * d); }
// Racing livery: slanted shards in red, white and grey over gloss black, like vinyl wrap on a mountain sled.
vec3 livery(vec3 p){
  vec2 q = vec2(p.z, p.y + abs(p.x) * 0.35);
  vec2 uv = vec2(dot(q, vec2(1.15, 1.6)), dot(q, vec2(6.2, -3.6)));
  vec2 id = floor(uv), f = fract(uv);
  float h = hash21(id + (f.x + f.y > 1. ? 17.3 : 3.1));
  float h2 = hash21(id * 1.7 + 9.);
  vec3 c = vec3(0.012, 0.012, 0.014);
  float zone = smoothstep(1.3, 1.0, p.z) * smoothstep(-0.25, -0.1, p.y) * smoothstep(0.1, 0.2, abs(p.x));
  if (h < 0.24) c = vec3(0.72, 0.012, 0.016);
  else if (h < 0.36) c = vec3(0.82, 0.83, 0.85);
  else if (h < 0.44) c = vec3(0.1, 0.105, 0.115);
  // thin pinstripes along the shard edges
  float edge = min(min(f.x, f.y), abs(f.x + f.y - 1.) * 0.7);
  c = mix(c, vec3(0.75, 0.012, 0.016), (1. - smoothstep(0.012, 0.03, edge)) * step(0.7, h2) * 0.9);
  c = mix(vec3(0.012, 0.012, 0.014), c, zone);
  return mix(c, vec3(0.72, 0.012, 0.016), (1. - smoothstep(0.018, 0.024, abs(p.x))) * smoothstep(0.2, 0.5, p.z) * step(0.1, p.y));
}
void main(){
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW), L = uSunDir, alb = vC * uTint;
  if (uLivery > 0.5) alb = livery(vL);
  float nz = texture(uDetail, vL.xz * 0.6 + vL.y * 0.37).b;
  if (uCloth > 0.) {
    // woven shell fabric: fine weave plus soft folds
    vec3 w1 = texture(uDetail, vL.xy * 9. + vL.z * 5.).rgb, w2 = texture(uDetail, vL.zy * 1.3 + vL.x).rgb;
    N = normalize(N + ((w1 - 0.5) * 0.22 + (w2 - 0.5) * 0.35) * uCloth);
    alb *= 0.86 + 0.28 * w2.b;
  }
  // powder that has settled on everything facing up
  float dust = smoothstep(0.45, 0.95, N.y + (nz - 0.5) * 0.9) * uDust;
  float rough = mix(uRough, 0.85, dust), metal = uMetal * (1. - dust);
  alb = mix(alb, vec3(0.9, 0.93, 0.97), dust);
  float ndl = max(dot(N, L), 0.), ndv = max(dot(N, V), 0.02);
  float sh = mtnShadow(vW); if (sh > 0.003) sh *= sunShadow(vW, N);
  float ao = screenAO();
  vec3 F0 = mix(vec3(0.04), alb, metal), diff = alb * (1. - metal);
  vec3 amb = ambientLight(N);
  vec3 col = diff * (uSunCol * ndl * sh + amb * ao);
  // fabric and soft parts catch a little light around the edge
  col += diff * uCloth * pow(1. - ndv, 3.) * (amb * 0.6 + uSunCol * sh * 0.08);
  vec3 Hv = normalize(L + V); float a = rough * rough, ndh = max(dot(N, Hv), 0.), vdh = max(dot(V, Hv), 0.);
  vec3 F = F0 + (1. - F0) * pow(1. - vdh, 5.);
  col += uSunCol * sh * ndl * F * min(ggx(ndh, a) * 0.25 / max(ndv * 0.6 + 0.2, 0.2), 30.);
  vec3 R = reflect(-V, N);
  vec3 Fr = F0 + (max(vec3(1. - rough), F0) - F0) * pow(1. - ndv, 5.);
  col += envLod(R, rough * 6.5) * Fr * mix(ao, 1., 0.3);
  float coat = uCoat * (1. - dust), fc = 0.04 + 0.96 * pow(1. - ndv, 5.);
  col += coat * fc * (envLod(R, 0.8) * mix(ao, 1., 0.4) + uSunCol * sh * ndl * min(ggx(ndh, 0.006), 400.) * 0.25);
  col += vC * uTint * uEmis;
  gl_FragColor = vec4(applyFog(col, vW), 0.);
}`;

const C = (hex) => new THREE.Color(hex);
export const ACCENT = C(0xd9101a), ACC2 = C(0xffc81a), BLACK = C(0x09090b), DARK = C(0x17181c), GREY = C(0x3c3f46), ALU = C(0x9aa0a6), WHITE = C(0xe6e9ec), SILVER = C(0xd0d4d8), SEAT = C(0x7d8188);
const P3 = (x, y, z) => new THREE.Vector3(x, y, z);
const cyl = (r, len, x, y, z, rx = 0, ry = 0, rz = 0, color = BLACK, seg = 12, r2 = r) => ({ g: new THREE.CylinderGeometry(r2, r, len, seg), m: 0, mat: mat4(x, y, z, rx, ry, rz), color });
function tube(a, b, r, color, seg = 10) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return { g: new THREE.CylinderGeometry(r, r, len, seg), m: 0, mat: new THREE.Matrix4().compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)), color };
}
// Bent tube through several points, with rounded joints.
function pipe(pts, r, color) { const out = []; for (let i = 0; i < pts.length - 1; i++) out.push(tube(pts[i], pts[i + 1], r, color)); for (let i = 1; i < pts.length - 1; i++) out.push({ g: new THREE.SphereGeometry(r, 10, 8), m: 0, mat: mat4(pts[i].x, pts[i].y, pts[i].z), color }); return out; }

// Sculpted surface. Stations [z, halfWidth, halfHeight, centreY, centreX] run along z; between them the section is
// interpolated with a Catmull-Rom spline. The section is a superellipse (p: 2 round .. 8 boxy) that can be narrower
// at the top (tw) or bottom (bw). color may be a THREE.Color or a function (t along 0..1, angle, x, y, z) => Color.
function sculpt(st, o = {}) {
  const ring = o.ring || 22, sub = o.sub || 5, p = o.p || 2.6, tw = o.tw === undefined ? 1 : o.tw, bw = o.bw === undefined ? 1 : o.bw, color = o.color || BLACK;
  const S = [], n = st.length, cr = (a, b, c, d, t) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sub; k++) {
    const t = k / sub, a = st[Math.max(0, i - 1)], b = st[i], c = st[i + 1], d = st[Math.min(n - 1, i + 2)], r = [];
    for (let j = 0; j < 5; j++) r.push(j === 0 ? lerp(b[0], c[0], t) : cr(a[j] || 0, b[j] || 0, c[j] || 0, d[j] || 0, t));
    r[1] = Math.max(r[1], 0.001); r[2] = Math.max(r[2], 0.001); S.push(r);
  }
  const last = st[n - 1].map((v) => v || 0); while (last.length < 5) last.push(0); S.push(last);
  const pos = [], col = [], idx = [], m = S.length, e = 2 / p;
  for (let i = 0; i < m; i++) for (let k = 0; k < ring; k++) {
    const a = -Math.PI / 2 + k / ring * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), [z, w, h, cy, cx] = S[i];
    const x = cx + w * Math.sign(c) * Math.pow(Math.abs(c), e) * (s > 0 ? lerp(1, tw, s) : lerp(1, bw, -s)), y = cy + h * Math.sign(s) * Math.pow(Math.abs(s), e);
    pos.push(x, y, z); const cc = typeof color === 'function' ? color(i / (m - 1), a, x, y, z) : color; col.push(cc.r, cc.g, cc.b);
  }
  for (let i = 0; i < m - 1; i++) for (let k = 0; k < ring; k++) { const a = i * ring + k, b = i * ring + (k + 1) % ring, c = a + ring, d = b + ring; idx.push(a, b, c, b, d, c); }
  for (const [i, end] of [[0, false], [m - 1, true]]) {
    const ci = pos.length / 3; pos.push(S[i][4], S[i][3], S[i][0]); col.push(col[i * ring * 3], col[i * ring * 3 + 1], col[i * ring * 3 + 2]);
    for (let k = 0; k < ring; k++) { const a = i * ring + k, b = i * ring + (k + 1) % ring; if (end) idx.push(a, b, ci); else idx.push(b, a, ci); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  g.computeVertexNormals(); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
  return g;
}
const part = (g, mat = null) => ({ g, m: 0, mat });
const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
const both = (g) => [part(g), part(g.clone(), MIRROR)];
// A part sculpted along its length and stood upright (+Y), for limbs and the torso. The section's -y becomes the front (+Z).
function upright(st, o) { const g = sculpt(st, o); g.rotateX(-Math.PI / 2); return g; }

function beltPath() {
  const pts = [], add = (z, y) => pts.push([z, y]);
  const arc = (cz, cy, r, a0, a1, n) => { for (let i = 0; i <= n; i++) { const a = lerp(a0, a1, i / n); add(cz + Math.cos(a) * r, cy + Math.sin(a) * r); } };
  add(-0.2, -0.5); add(-1.5, -0.5);
  arc(-1.52, -0.37, 0.13, -Math.PI / 2, -Math.PI * 1.5, 10);
  add(-0.14, -0.12);
  arc(-0.08, -0.25, 0.13, Math.PI / 2, -Math.PI * 0.3, 10);
  add(-0.2, -0.5);
  const len = [0]; for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = len[len.length - 1];
  return { L, pts, at(s) { s = ((s % L) + L) % L; let i = 1; while (len[i] < s) i++; const t = (s - len[i - 1]) / (len[i] - len[i - 1] || 1), a = pts[i - 1], b = pts[i], dl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), (b[0] - a[0]) / dl, (b[1] - a[1]) / dl]; } };
}

export class SledModel {
  constructor(Q, detailTex) {
    const U = LIT_UNIFORMS();
    const mk = (rough, metal, o = {}) => new THREE.ShaderMaterial({ vertexShader: STD_VERT, fragmentShader: STD_FRAG, vertexColors: true, defines: { SH_TAPS: Q.shTaps }, side: o.side || THREE.FrontSide,
      uniforms: { ...U, uDetail: { value: detailTex }, uRough: { value: rough }, uMetal: { value: metal }, uEmis: { value: o.emis || 0 }, uCoat: { value: o.coat || 0 }, uLivery: { value: o.livery || 0 }, uCloth: { value: o.cloth || 0 },
        uDust: { value: o.dust === undefined ? 0.5 : o.dust }, uTint: { value: new THREE.Color(o.tint || 0xffffff) } } });
    const wrap = mk(0.36, 0, { coat: 1, dust: 0.42, livery: 1 }), paint = mk(0.36, 0, { coat: 1, dust: 0.35 }), plastic = mk(0.6, 0, { dust: 0.45 }), metal = mk(0.34, 1, { dust: 0.3 }), rubber = mk(0.92, 0, { dust: 0.3 }),
      fabric = mk(0.82, 0, { dust: 0.38, cloth: 1 }), seatM = mk(0.75, 0, { dust: 0.55, cloth: 0.5 }), helmetM = mk(0.4, 0, { coat: 0.7, dust: 0.2 }), visor = mk(0.06, 1, { dust: 0 }),
      lampM = mk(0.3, 0, { emis: 30, dust: 0 }), tailM = mk(0.4, 0, { emis: 6, dust: 0 }), glass = mk(0.08, 0, { coat: 1, dust: 0.15 });
    this.lampMat = lampM; this.root = new THREE.Group();
    const add = (parts, mat, parent = this.root) => { const m = new THREE.Mesh(mergeGeoms(parts.flat(), true), mat); m.layers.enable(1); parent.add(m); return m; };
    const A = ACCENT, K = BLACK, D = DARK;

    // ---- bodywork (wrapped panels) ----
    // hood: low pointed nose rising to the headlight brow, then the console
    const hood = sculpt([[1.44, 0.04, 0.035, -0.115], [1.32, 0.13, 0.07, -0.085], [1.12, 0.215, 0.115, -0.03], [0.92, 0.275, 0.165, 0.04], [0.74, 0.305, 0.215, 0.105], [0.5, 0.315, 0.24, 0.14], [0.26, 0.305, 0.245, 0.15], [0.04, 0.27, 0.225, 0.14]], { p: 3.4, tw: 0.5, ring: 28, color: K });
    // side panels bulge out over the footwells and sweep back to the running boards
    const panel = sculpt([[0.86, 0.015, 0.06, -0.04, 0.27], [0.7, 0.05, 0.15, -0.02, 0.3], [0.45, 0.075, 0.2, 0.0, 0.325], [0.2, 0.08, 0.2, 0.0, 0.335], [0.0, 0.06, 0.17, -0.02, 0.33], [-0.14, 0.02, 0.1, -0.06, 0.31]], { p: 3, ring: 18, color: K });
    add([part(hood), both(panel)], wrap);
    // belly pan, console, intake grilles, headlight surround
    add([part(sculpt([[1.43, 0.05, 0.05, -0.17], [1.25, 0.15, 0.1, -0.2], [0.9, 0.26, 0.12, -0.24], [0.4, 0.3, 0.13, -0.24], [-0.06, 0.28, 0.12, -0.22]], { p: 4, bw: 0.75, color: K })),
      part(sculpt([[0.1, 0.17, 0.13, 0.29], [-0.02, 0.19, 0.15, 0.26], [-0.16, 0.16, 0.12, 0.22]], { p: 2.6, tw: 0.7, color: D })),
      both(sculpt([[0.62, 0.012, 0.06, 0.02, 0.365], [0.5, 0.018, 0.075, 0.02, 0.385], [0.36, 0.012, 0.06, 0.02, 0.395]], { p: 4, ring: 10, color: GREY })),
      part(sculpt([[0.82, 0.16, 0.05, 0.285], [0.72, 0.17, 0.06, 0.3], [0.64, 0.15, 0.04, 0.33]], { p: 4, color: K }))], plastic);
    // LED headlight under the brow, tail light
    add([part(sculpt([[0.8, 0.13, 0.03, 0.285], [0.835, 0.12, 0.024, 0.28]], { p: 5, ring: 12, sub: 1, color: C(0xfff4e0) }))], lampM);
    add([part(sculpt([[-1.745, 0.085, 0.016, 0.1], [-1.72, 0.09, 0.02, 0.1]], { p: 4, ring: 10, sub: 1, color: C(0xff0a04) }))], tailM);
    // tinted windshield: a thin curved blade
    add([part(sculpt([[0.4, 0.07, 0.01, 0.5], [0.45, 0.13, 0.016, 0.47], [0.54, 0.165, 0.02, 0.41], [0.66, 0.17, 0.022, 0.335], [0.7, 0.15, 0.02, 0.315]], { p: 2.4, ring: 16, color: C(0x040506) }))], glass);
    // seat: grey top, red flanks, stepped up behind the rider
    add([part(sculpt([[-0.98, 0.05, 0.03, 0.09], [-0.9, 0.1, 0.07, 0.12], [-0.74, 0.135, 0.105, 0.15], [-0.45, 0.15, 0.125, 0.165], [-0.12, 0.14, 0.12, 0.16], [0.0, 0.1, 0.09, 0.14]], { p: 2.8, tw: 0.72, color: (t, a) => (Math.sin(a) > 0.35 ? SEAT : Math.sin(a) > -0.2 ? A : K) }))], seatM);
    // tunnel with rear cooler, running boards with rails and traction bars, bumpers
    const tun = [part(sculpt([[-1.76, 0.17, 0.06, -0.05], [-1.55, 0.2, 0.095, -0.085], [-0.6, 0.2, 0.1, -0.09], [0.12, 0.2, 0.1, -0.09]], { p: 9, sub: 2, color: D })), part(sculpt([[-1.7, 0.15, 0.03, 0.045], [-1.5, 0.18, 0.04, 0.05], [-1.28, 0.17, 0.035, 0.045]], { p: 5, color: K }))];
    for (const sx of [1, -1]) {
      tun.push(part(sculpt([[-1.2, 0.02, 0.01, -0.15, sx * 0.23], [-0.95, 0.07, 0.012, -0.19, sx * 0.28], [-0.5, 0.1, 0.012, -0.2, sx * 0.31], [0.1, 0.1, 0.012, -0.2, sx * 0.31]], { p: 6, sub: 2, ring: 12, color: GREY })),
        pipe([P3(sx * 0.34, -0.04, 0.24), P3(sx * 0.415, -0.185, 0.1), P3(sx * 0.415, -0.185, -0.9), P3(sx * 0.23, -0.1, -1.2)], 0.014, D), pipe([P3(sx * 0.2, 0.03, -1.42), P3(sx * 0.25, 0.11, -1.74)], 0.016, D));
      for (let k = 0; k < 7; k++) tun.push(tube(P3(sx * 0.22, -0.186, -0.02 - k * 0.14), P3(sx * 0.4, -0.186, -0.02 - k * 0.14), 0.009, K, 6));
    }
    tun.push(pipe([P3(0.25, 0.11, -1.74), P3(0, 0.12, -1.8), P3(-0.25, 0.11, -1.74)], 0.016, D), cyl(0.032, 0.03, 0.09, 0.3, -0.12, 0, 0, 0, ACC2, 12));
    add(tun, metal);
    add([pipe([P3(0.21, 0.0, 1.1), P3(0.2, -0.13, 1.3), P3(0.14, -0.08, 1.53), P3(-0.14, -0.08, 1.53), P3(-0.2, -0.13, 1.3), P3(-0.21, 0.0, 1.1)], 0.019, A)], paint);
    const flap = sculpt([[0, 0.2, 0.008, 0], [0.3, 0.19, 0.008, 0.03]], { p: 6, sub: 2, ring: 10, color: K }); flap.rotateX(Math.PI / 2 - 0.3); flap.translate(0, -0.1, -1.74); add([part(flap)], rubber);

    // ---- handlebar: tall riser, bar, grips, guards, pad, mountain strap ----
    this.bar = new THREE.Group(); this.bar.position.set(0, 0.36, 0.34); this.bar.rotation.x = -0.36; this.root.add(this.bar);
    this.barYaw = new THREE.Group(); this.bar.add(this.barYaw);
    const hb = [cyl(0.022, 0.36, 0, 0.18, 0, 0, 0, 0, D), part(sculpt([[-0.04, 0.045, 0.06, 0.39], [0.04, 0.045, 0.06, 0.39]], { p: 4, sub: 1, ring: 12, color: K })),
      pipe([P3(-0.39, 0.45, -0.03), P3(-0.2, 0.44, -0.01), P3(0.2, 0.44, -0.01), P3(0.39, 0.45, -0.03)], 0.0135, D), part(sculpt([[-0.035, 0.075, 0.03, 0.445], [0.035, 0.075, 0.03, 0.445]], { p: 3, sub: 1, ring: 12, color: A })),
      pipe([P3(-0.12, 0.44, -0.01), P3(0, 0.57, -0.03), P3(0.12, 0.44, -0.01)], 0.009, K)];
    for (const sx of [1, -1]) {
      hb.push(cyl(0.02, 0.14, sx * 0.33, 0.447, -0.025, 0, 0, Math.PI / 2, K, 12), pipe([P3(sx * 0.4, 0.45, -0.03), P3(sx * 0.415, 0.52, -0.01)], 0.011, D));
      const gd = sculpt([[0.0, 0.085, 0.05, 0], [0.03, 0.075, 0.045, 0], [0.055, 0.04, 0.025, 0]], { p: 3, ring: 14, color: K }); gd.rotateY(sx * -0.3); gd.translate(sx * 0.34, 0.452, 0.045); hb.push(part(gd));
      hb.push(tube(P3(sx * 0.26, 0.452, 0.0), P3(sx * 0.3, 0.452, 0.05), 0.006, GREY, 6));
    }
    add(hb, plastic, this.barYaw);
    this.gripL = new THREE.Object3D(); this.gripL.position.set(0.33, 0.447, -0.025); this.gripR = new THREE.Object3D(); this.gripR.position.set(-0.33, 0.447, -0.025); this.barYaw.add(this.gripL, this.gripR);

    // ---- skis: rocker, deep keel, upturned tip, loop handle; cast spindle ----
    const ski = sculpt([[-0.54, 0.05, 0.016, 0.06], [-0.42, 0.085, 0.02, 0.022], [-0.1, 0.092, 0.022, 0.012], [0.3, 0.092, 0.022, 0.012], [0.48, 0.09, 0.02, 0.035], [0.6, 0.08, 0.018, 0.1], [0.7, 0.06, 0.015, 0.2], [0.76, 0.03, 0.012, 0.29]], { p: 4, bw: 0.35, ring: 16, color: K });
    const skiParts = [part(ski), part(sculpt([[-0.35, 0.012, 0.02, -0.022], [0.35, 0.012, 0.02, -0.022]], { p: 2, sub: 1, ring: 8, color: D })),
      part(sculpt([[-0.09, 0.05, 0.03, 0.045], [0.09, 0.05, 0.03, 0.045]], { p: 3, sub: 1, ring: 10, color: D }))];
    const loop = []; for (let k = 0; k <= 7; k++) { const a = k / 7 * Math.PI; loop.push(P3(0, 0.05 + Math.sin(a) * 0.13, 0.38 + (1 - Math.cos(a)) * 0.16)); } loop.push(P3(0, 0.17, 0.72));
    skiParts.push(pipe(loop, 0.011, K));
    const spin = [part(upright([[0.03, 0.04, 0.055], [0.14, 0.03, 0.045], [0.28, 0.026, 0.036]], { p: 3, ring: 12, color: SILVER }))];
    this.skis = [0, 1].map(() => { const g = new THREE.Group(); add(skiParts, plastic, g); add(spin, metal, g); this.root.add(g); return g; });
    // suspension links stretched between two points each frame: arms, shock body, coil spring
    const colored = (g, c = 1) => { g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(c), 3)); return g; };
    const linkG = colored(new THREE.CylinderGeometry(1, 1, 1, 10)); linkG.translate(0, 0.5, 0);
    class Helix extends THREE.Curve { getPoint(t, o = new THREE.Vector3()) { const a = t * Math.PI * 2 * 6.5; return o.set(Math.cos(a), t, Math.sin(a)); } }
    const springG = colored(new THREE.TubeGeometry(new Helix(), 110, 0.16, 6, false));
    const tints = { d: mk(0.3, 1, { tint: 0xd0d4d8, dust: 0.2 }), a: mk(0.35, 0.4, { tint: 0x1a50c4, coat: 1, dust: 0.1 }), s: mk(0.25, 1, { tint: 0x8d9299, dust: 0.1 }) };
    const link = (k, g = linkG) => { const m = new THREE.Mesh(g, tints[k]); m.layers.enable(1); this.root.add(m); return m; };
    this.arms = [0, 1].map(() => [link('d'), link('d'), link('d'), link('d'), link('s'), link('a', springG)]);

    // ---- track ----
    this.trackG = new THREE.Group(); this.root.add(this.trackG);
    const path = this.path = beltPath(), bp = [], bi = [], W = 0.19;
    for (let i = 0; i < path.pts.length; i++) { const p = path.pts[i]; bp.push(W, p[1], p[0], -W, p[1], p[0]); if (i) { const a = (i - 1) * 2; bi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); bg.setIndex(bi); bg.computeVertexNormals(); colored(bg, 0.012);
    const belt = new THREE.Mesh(bg, mk(0.9, 0, { side: THREE.DoubleSide, dust: 0.2 })); belt.layers.enable(1); this.trackG.add(belt);
    this.nLug = 52;
    // paddle: tall, cupped at the outer ends like a deep-snow track
    const lg = mergeGeoms([part(sculpt([[-0.008, 0.19, 0.035, 0], [0.008, 0.185, 0.032, 0.003]], { p: 6, sub: 1, ring: 10, color: K })), part(sculpt([[-0.015, 0.035, 0.035, 0, 0.14], [0.015, 0.03, 0.03, 0.003, 0.14]], { p: 4, sub: 1, ring: 8, color: K })), part(sculpt([[-0.015, 0.035, 0.035, 0, -0.14], [0.015, 0.03, 0.03, 0.003, -0.14]], { p: 4, sub: 1, ring: 8, color: K }))], true); colored(lg, 0.01);
    this.lugs = new THREE.InstancedMesh(lg, rubber, this.nLug); this.lugs.frustumCulled = false; this.lugs.layers.enable(1); this.trackG.add(this.lugs);
    const sk = [];
    for (const sx of [1, -1]) sk.push(part(sculpt([[-1.5, 0.014, 0.022, -0.455, sx * 0.11], [-0.9, 0.014, 0.026, -0.455, sx * 0.11], [-0.3, 0.014, 0.022, -0.44, sx * 0.11], [-0.2, 0.012, 0.016, -0.4, sx * 0.11]], { p: 4, ring: 8, sub: 2, color: D })),
      cyl(0.1, 0.04, sx * 0.13, -0.37, -1.52, 0, 0, Math.PI / 2, GREY, 18), cyl(0.07, 0.035, sx * 0.16, -0.4, -0.6, 0, 0, Math.PI / 2, GREY, 14), cyl(0.07, 0.035, sx * 0.16, -0.4, -1.05, 0, 0, Math.PI / 2, GREY, 14), cyl(0.11, 0.045, sx * 0.1, -0.25, -0.08, 0, 0, Math.PI / 2, D, 18));
    sk.push(tube(P3(0, -0.3, -0.5), P3(0, -0.12, -0.78), 0.02, ALU), tube(P3(0, -0.42, -1.3), P3(0, -0.1, -1.0), 0.02, ALU), tube(P3(-0.2, -0.37, -1.52), P3(0.2, -0.37, -1.52), 0.012, ALU));
    add(sk, metal, this.trackG);

    // ---- rider ----
    this.rider = new THREE.Group(); this.root.add(this.rider);
    const PANTS = C(0x0d0e12), JK = ACCENT;
    const mesh = (g, mat) => { const m = new THREE.Mesh(g, mat); m.layers.enable(1); this.rider.add(m); return m; };
    const rp = (parts, mat) => mesh(mergeGeoms(parts.flat(), true), mat);
    // limbs are sculpted with muscle and padding, one unit long, then stretched between joints
    const limbG = (radii, color) => upright(radii.map((r, i) => [i / (radii.length - 1), r[0], r[1] === undefined ? r[0] : r[1]]), { p: 2.2, ring: 16, sub: 4, color });
    const thigh = limbG([[0.085, 0.095], [0.1, 0.11], [0.095, 0.1], [0.08, 0.085], [0.07, 0.075]], () => PANTS);
    const shin = limbG([[0.072, 0.078], [0.075, 0.09], [0.07, 0.085], [0.06, 0.065], [0.058, 0.06]], (t, a) => (t < 0.2 && Math.sin(a) < 0.2 ? GREY : PANTS));
    const uarm = limbG([[0.075, 0.08], [0.07, 0.078], [0.062, 0.066], [0.056, 0.06]], (t, a) => (t < 0.3 ? BLACK : Math.abs(Math.cos(a)) > 0.8 ? BLACK : JK));
    const farm = limbG([[0.056, 0.06], [0.06, 0.064], [0.052, 0.054], [0.046, 0.046]], (t) => (t > 0.78 ? BLACK : t > 0.7 ? WHITE : JK));
    this.limb = { thighL: mesh(thigh, fabric), thighR: mesh(thigh, fabric), shinL: mesh(shin, fabric), shinR: mesh(shin, fabric), uarmL: mesh(uarm, fabric), uarmR: mesh(uarm, fabric), farmL: mesh(farm, fabric), farmR: mesh(farm, fabric) };
    // jacket: red body, black side panels and yoke, white chest band
    const tor = upright([[0, 0.15, 0.105], [0.2, 0.15, 0.108], [0.45, 0.165, 0.118], [0.7, 0.19, 0.125], [0.88, 0.205, 0.105], [0.97, 0.15, 0.085], [1.04, 0.075, 0.07]], { p: 2.5, ring: 24, color: (t, a) => (t > 0.86 ? BLACK : Math.abs(Math.cos(a)) > 0.82 ? BLACK : t > 0.6 && t < 0.67 ? WHITE : t < 0.07 ? BLACK : JK) });
    this.torso = mesh(tor, fabric);
    this.hipsM = rp([part(sculpt([[-0.11, 0.13, 0.1, 0], [0, 0.165, 0.12, -0.01], [0.11, 0.14, 0.1, 0]], { p: 2.3, color: PANTS }))], fabric);
    // helmet: shell, chin bar, long peak; goggles with mirrored lens and strap
    const HS = [[-0.155, 0.02, 0.02, 0.0], [-0.135, 0.08, 0.085, 0.0], [-0.075, 0.122, 0.132, 0.005], [0.0, 0.132, 0.142, 0.01], [0.075, 0.125, 0.132, 0.01], [0.122, 0.1, 0.09, 0.03], [0.142, 0.05, 0.035, 0.05]];
    const shell = sculpt(HS, { p: 2.15, ring: 26, color: (t, a, x, y) => (Math.abs(x) < 0.02 && y > 0.02 ? A : Math.abs(x) > 0.05 && Math.abs(x) < 0.062 && y > 0.06 ? WHITE : DARK) });
    const chin = sculpt([[-0.04, 0.126, 0.07, -0.07], [0.06, 0.118, 0.07, -0.072], [0.13, 0.092, 0.066, -0.076], [0.175, 0.06, 0.055, -0.08], [0.195, 0.03, 0.035, -0.082]], { p: 2.3, tw: 0.95, bw: 0.8, ring: 20, color: (t, a, x, y) => (t > 0.6 && Math.abs(x) < 0.035 && y > -0.1 ? K : Math.abs(y + 0.085) < 0.012 && t > 0.2 ? A : DARK) });
    const peak = sculpt([[0.03, 0.11, 0.016, 0.128], [0.14, 0.105, 0.013, 0.138], [0.25, 0.09, 0.009, 0.152], [0.3, 0.05, 0.006, 0.158]], { p: 3, ring: 14, color: (t, a, x) => (Math.abs(x) < 0.03 ? A : DARK) });
    const neck = upright([[0, 0.08, 0.08], [0.08, 0.062, 0.066], [0.16, 0.056, 0.06]], { p: 2, ring: 16, sub: 2, color: K }); neck.translate(0, -0.26, -0.02);
    this.head = rp([part(shell), part(chin), part(peak), part(neck)], helmetM);
    // goggles: frame at the front, strap as a band hugging the shell
    const gog = [part(sculpt([[0.105, 0.11, 0.048, 0.025], [0.14, 0.105, 0.045, 0.022], [0.158, 0.09, 0.036, 0.02]], { p: 3.2, ring: 16, color: K })),
      part(sculpt(HS.slice(0, 6).map((r) => [r[0] * 1.01, r[1] + 0.004, Math.min(0.022, r[2]), 0.032]), { p: 2.15, ring: 26, color: A }))];
    this.head.add(new THREE.Mesh(mergeGeoms(gog.flat(), true), plastic));
    this.goggle = new THREE.Mesh(sculpt([[0.156, 0.09, 0.036, 0.02], [0.166, 0.082, 0.032, 0.02]], { p: 3.2, ring: 16, sub: 1, color: C(0xff9a2e) }), visor); this.head.add(this.goggle);
    // padded joints
    const ball = (r, color, sy = 1) => { const g = sculpt([[-r, r * 0.3, r * 0.3], [-r * 0.7, r * 0.75, r * 0.75], [0, r, r], [r * 0.7, r * 0.75, r * 0.75], [r, r * 0.3, r * 0.3]], { p: 2, ring: 14, sub: 3, color }); g.scale(1, sy, 1); return mesh(g, fabric); };
    this.joint = { kneeL: ball(0.082, GREY), kneeR: ball(0.082, GREY), elbowL: ball(0.064, BLACK), elbowR: ball(0.064, BLACK), shL: ball(0.088, BLACK), shR: ball(0.088, BLACK) };
    // avalanche pack
    const packG = upright([[-0.2, 0.09, 0.05], [-0.1, 0.125, 0.07], [0.1, 0.13, 0.075], [0.19, 0.1, 0.055]], { p: 3, color: (t, a, x) => (Math.abs(x - 0.06) < 0.012 ? A : C(0x0b0b0e)) });
    this.pack = mesh(packG, fabric);
    // boots: tall shaft, chunky foot and sole
    const bootG = () => rp([part(sculpt([[-0.11, 0.045, 0.045, 0.05], [0.0, 0.055, 0.055, 0.055], [0.12, 0.055, 0.045, 0.045], [0.19, 0.045, 0.03, 0.032]], { p: 2.8, bw: 0.9, color: C(0x08080a) })), part(sculpt([[-0.12, 0.055, 0.012, 0.008], [0.2, 0.052, 0.012, 0.008]], { p: 4, sub: 1, ring: 10, color: C(0x1a1a1d) })),
      part(upright([[0.05, 0.058, 0.062], [0.2, 0.06, 0.066], [0.33, 0.066, 0.07]], { p: 2.4, ring: 14, color: (t) => (t > 0.8 ? A : C(0x08080a)) }), mat4(0, 0, -0.05))], plastic);
    this.bootL = bootG(); this.bootR = bootG();
    const handG = () => { const g = sculpt([[-0.05, 0.026, 0.032, 0], [-0.03, 0.037, 0.043, 0], [0.03, 0.039, 0.045, 0], [0.05, 0.028, 0.034, 0]], { p: 2.5, ring: 14, color: (t, a) => (Math.sin(a) > 0.3 ? A : C(0x08080a)) }); g.rotateY(Math.PI / 2);
      const cuff = sculpt([[-0.1, 0.05, 0.045, 0.01], [-0.02, 0.04, 0.035, 0.005]], { p: 2.3, ring: 12, sub: 2, color: C(0x08080a) }); return rp([part(g), part(cuff)], fabric); };
    this.handL = handG(); this.handR = handG();
    this.povHide = [this.head, this.torso, this.pack, this.hipsM, this.limb.thighL, this.limb.thighR, this.limb.uarmL, this.limb.uarmR, this.joint.kneeL, this.joint.kneeR, this.joint.shL, this.joint.shR, this.joint.elbowL, this.joint.elbowR];
    this.hip = new THREE.Vector3(0, 0.5, -0.5); this.crouch = 0; this.crouchV = 0; this.stand = 0; this.leanS = 0; this.pitchS = 0; this.look = 0;
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._c = new THREE.Vector3(); this._d = new THREE.Vector3(); this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._up = new THREE.Vector3(0, 1, 0);
    this.headlight = new THREE.Vector3(0, 0.28, 0.9);
  }
  span(m, a, b, r) {
    const d = this._d.subVectors(b, a), len = d.length() || 1e-4;
    m.position.copy(a); m.quaternion.setFromUnitVectors(this._up, d.multiplyScalar(1 / len)); m.scale.set(r || 1, len, r || 1);
  }
  bend(root, end, l1, l2, pole, out) {
    const d = this._c.subVectors(end, root); let L = d.length(); const max = (l1 + l2) * 0.999; if (L > max) { d.multiplyScalar(max / L); L = max; }
    const a = (l1 * l1 - l2 * l2 + L * L) / (2 * L), h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
    d.multiplyScalar(1 / L);
    const p = out.copy(pole).addScaledVector(d, -pole.dot(d)); if (p.lengthSq() < 1e-6) p.set(0, 0, 1); p.normalize();
    return out.multiplyScalar(h).addScaledVector(d, a).add(root);
  }
  // Stretch a sculpted limb from a to b, keeping its front turned towards `front`.
  limbTo(m, a, b, front) {
    const d = this._d.subVectors(b, a), len = d.length() || 1e-4; d.multiplyScalar(1 / len);
    const f = this._a.copy(front).addScaledVector(d, -front.dot(d)); if (f.lengthSq() < 1e-6) f.set(1, 0, 0); f.normalize();
    const r = this._b.crossVectors(d, f);
    this._m.makeBasis(r, d, f); m.quaternion.setFromRotationMatrix(this._m); m.position.copy(a); m.scale.set(1, len, 1);
  }
  update(sled, dt, inp) {
    const s = sled, FWD = P3(0, 0, 1);
    for (let i = 0; i < 2; i++) {
      const S = SUSP[i], c = s.c[i], g = this.skis[i], y = S.a.y - (S.L - clamp(c.comp, 0, S.tr)), sx = S.a.x, sg = Math.sign(sx);
      g.position.set(sx, y, S.a.z); g.rotation.set(clamp(-s.pitch * 0.6, -0.4, 0.4) * (c.on ? 1 : 0.2), -(s.steerVis ?? s.steerAngle), 0, 'YXZ');
      const A = this.arms[i], lo = P3(sx - sg * 0.035, y + 0.09, S.a.z), up = P3(sx - sg * 0.05, y + 0.25, S.a.z - 0.02);
      this.span(A[0], P3(sg * 0.2, -0.2, 1.14), lo, 0.016); this.span(A[1], P3(sg * 0.2, -0.2, 0.8), lo, 0.016);
      this.span(A[2], P3(sg * 0.22, -0.04, 1.07), up, 0.014); this.span(A[3], P3(sg * 0.22, -0.04, 0.84), up, 0.014);
      const st = P3(sg * 0.24, 0.18, 0.95), sb = P3(sx - sg * 0.1, y + 0.1, S.a.z);
      this.span(A[4], st, sb, 0.014); this.span(A[5], st.clone().lerp(sb, 0.08), st.clone().lerp(sb, 0.7), 0.03);
    }
    this.barYaw.rotation.y = -(s.steerVis ?? s.steerAngle) * 1.3;
    const tc = (s.c[2].comp + s.c[3].comp + s.c[4].comp + s.c[5].comp) / 4;
    this.trackG.position.y = clamp(tc, 0, 0.28) - 0.09;
    const P = this.path, M = this._m;
    for (let i = 0; i < this.nLug; i++) {
      const a = P.at(s.trackPhase + i * P.L / this.nLug), ang = Math.atan2(a[3], a[2]);
      M.makeRotationX(-ang); M.setPosition(0, a[1] + a[2] * 0.035, a[0] - a[3] * 0.035);
      this.lugs.setMatrixAt(i, M);
    }
    this.lugs.instanceMatrix.needsUpdate = true;
    // ---- rider pose ----
    const g = clamp(s.gload, 0, 4);
    const targetCrouch = clamp((g - 1) * 0.16, -0.06, 0.3) + (s.air > 0.15 ? -0.04 : 0);
    this.crouchV += ((targetCrouch - this.crouch) * 90 - this.crouchV * 13) * dt; this.crouch += this.crouchV * dt;
    this.leanS = damp(this.leanS, s.lean, 9, dt); this.pitchS = damp(this.pitchS, inp.pitch, 8, dt); this.look = damp(this.look, inp.steer, 5, dt);
    // Standing is the riding position in powder: knees soft, hips back over the seat, chest over the bars.
    // The rider sits only when parked, and hangs off the inside of the turn with the hips well outside the sled.
    this.stand = damp(this.stand, sm(1.2, 4.5, s.speed) * (s.air > 0.3 ? 0.85 : 1), 3.5, dt);
    const ln = this.leanS, pb = this.pitchS, cr = clamp(this.crouch, -0.08, 0.3), st = this.stand, off = Math.abs(ln);
    const hip = this.hip.set(-ln * lerp(0.3, 0.42, st), lerp(0.6, 0.9, st) - cr * lerp(1, 1.5, st) - off * lerp(0.05, 0.13, st) - Math.max(pb, 0) * 0.16, lerp(-0.36, -0.33, st) - pb * 0.32 + Math.max(-pb, 0) * 0.08);
    const sh = P3(-ln * lerp(0.42, 0.5, st), hip.y + lerp(0.47, 0.4, st) - cr * 0.3 - Math.abs(pb) * 0.03, hip.z + lerp(0.22, 0.34, st) - pb * 0.1 + cr * 0.2);
    const td = P3(0, 0, 0).subVectors(sh, hip), tl = td.length(); td.multiplyScalar(1 / tl);
    const fwd = P3(0, 0, 1).addScaledVector(td, -td.z).normalize(), rgt = P3(0, 0, 0).crossVectors(td, fwd);
    M.makeBasis(rgt, td, fwd); this.torso.quaternion.setFromRotationMatrix(M); this.torso.position.copy(hip).addScaledVector(td, -0.02); this.torso.scale.set(1, tl + 0.02, 1);
    this.hipsM.position.copy(hip).addScaledVector(td, -0.03); this.hipsM.quaternion.copy(this.torso.quaternion);
    this.head.position.copy(sh).addScaledVector(td, 0.135).add(this._c.set(-ln * 0.03, 0.02, 0.05)); this.head.rotation.set(0.2 - pb * 0.2, -this.look * 0.5, ln * 0.25);
    this.pack.quaternion.copy(this.torso.quaternion); this.pack.position.copy(hip).lerp(sh, 0.6).addScaledVector(fwd, -0.17);
    this.root.updateMatrixWorld(true);
    const inv = M.copy(this.root.matrixWorld).invert();
    const hands = [this.gripL.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv), this.gripR.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv)];
    const limbs = [['uarmL', 'farmL', 'handL', 'thighL', 'shinL', 'bootL'], ['uarmR', 'farmR', 'handR', 'thighR', 'shinR', 'bootR']];
    for (let i = 0; i < 2; i++) {
      const sd = i ? -1 : 1, L = limbs[i], out = P3(sd, 0, 0);
      const shoulder = sh.clone().add(this._c.set(sd * 0.19, -0.05, 0)), elbow = new THREE.Vector3(), wrist = hands[i].clone().add(P3(0, 0.015, -0.085));
      this.bend(shoulder, wrist, 0.31, 0.29, P3(sd * 0.8, -0.3, -0.6), elbow);
      this.limbTo(this.limb[L[0]], shoulder, elbow, out); this.limbTo(this.limb[L[1]], elbow, wrist, out);
      // glove wraps the grip: its length runs along the forearm
      const hd = this[L[2]]; hd.position.copy(hands[i]); hd.quaternion.copy(this.bar.quaternion).multiply(this.barYaw.quaternion);
      const J = this.joint; J[i ? 'elbowR' : 'elbowL'].position.copy(elbow); J[i ? 'shR' : 'shL'].position.copy(shoulder);
      const hipJ = hip.clone().add(this._c.set(sd * 0.1, -0.05, 0)), ankle = P3(sd * 0.3, 0.13, -0.38 - pb * 0.12 + this.stand * (0.1 - 0.16 * clamp(-ln * sd, -1, 1))), knee = new THREE.Vector3();
      this.bend(hipJ, ankle, 0.45, 0.45, P3(sd * 0.35, 0.1, 1), knee);
      J[i ? 'kneeR' : 'kneeL'].position.copy(knee); this.limbTo(this.limb[L[3]], hipJ, knee, FWD); this.limbTo(this.limb[L[4]], knee, ankle, FWD);
      this[L[5]].position.set(ankle.x, -0.19, ankle.z + 0.03);
    }
  }
}
