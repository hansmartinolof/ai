// Procedural mountain sled and rider. Bodywork is lofted from hand-placed cross sections so it reads as moulded
// plastic with hard style lines; the rider is posed every frame with two-bone IK from the physics state.
import * as THREE from './three.module.min.js';
import { LIT_UNIFORMS, GLSL_COMMON, GLSL_SHADOW } from './gfx.js';
import { mergeGeoms, mat4, clamp, lerp, damp } from './util.js';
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
uniform float uRough, uMetal, uEmis, uCoat, uDust; uniform vec3 uTint; uniform sampler2D uDetail;
varying vec3 vW, vN, vC, vL;
float ggx(float ndh, float a){ float a2 = a * a; float d = ndh * ndh * (a2 - 1.) + 1.; return a2 / (PI * d * d); }
void main(){
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW), L = uSunDir, alb = vC * uTint;
  // powder that has settled on everything facing up
  float nz = texture(uDetail, vL.xz * 0.6 + vL.y * 0.37).b;
  float dust = smoothstep(0.45, 0.95, N.y + (nz - 0.5) * 0.9) * uDust;
  float rough = mix(uRough, 0.85, dust), metal = uMetal * (1. - dust);
  alb = mix(alb, vec3(0.9, 0.93, 0.97), dust);
  float ndl = max(dot(N, L), 0.), ndv = max(dot(N, V), 0.02);
  float sh = mtnShadow(vW); if (sh > 0.003) sh *= sunShadow(vW, N);
  float ao = screenAO();
  vec3 F0 = mix(vec3(0.04), alb, metal), diff = alb * (1. - metal);
  vec3 amb = ambientLight(N);
  vec3 col = diff * (uSunCol * ndl * sh + amb * ao);
  vec3 Hv = normalize(L + V); float a = rough * rough, ndh = max(dot(N, Hv), 0.), vdh = max(dot(V, Hv), 0.);
  vec3 F = F0 + (1. - F0) * pow(1. - vdh, 5.);
  col += uSunCol * sh * ndl * F * min(ggx(ndh, a) * 0.25 / max(ndv * 0.6 + 0.2, 0.2), 30.);
  vec3 R = reflect(-V, N);
  vec3 Fr = F0 + (max(vec3(1. - rough), F0) - F0) * pow(1. - ndv, 5.);
  col += envLod(R, rough * 6.5) * Fr * mix(ao, 1., 0.3);
  // clear coat on painted panels: a second, sharp reflection
  float coat = uCoat * (1. - dust), fc = 0.04 + 0.96 * pow(1. - ndv, 5.);
  col += coat * fc * (envLod(R, 0.8) * mix(ao, 1., 0.4) + uSunCol * sh * ndl * min(ggx(ndh, 0.006), 400.) * 0.25);
  col += vC * uTint * uEmis;
  gl_FragColor = vec4(applyFog(col, vW), 0.);
}`;

const C = (hex) => new THREE.Color(hex);
export const ACCENT = C(0xe01418), SILVER = C(0xd0d4d8), ACC2 = C(0xffd21f), BLACK = C(0x0a0a0c), DARK = C(0x1a1b1f), GREY = C(0x3a3d44), ALU = C(0x9aa0a6), WHITE = C(0xe9ecef);

const box = (w, h, d, x, y, z, rx = 0, ry = 0, rz = 0, color = BLACK) => ({ g: new THREE.BoxGeometry(w, h, d), m: 0, mat: mat4(x, y, z, rx, ry, rz), color });
const cyl = (r, len, x, y, z, rx = 0, ry = 0, rz = 0, color = BLACK, seg = 10, r2 = r) => ({ g: new THREE.CylinderGeometry(r2, r, len, seg), m: 0, mat: mat4(x, y, z, rx, ry, rz), color });
const sph = (r, x, y, z, color, sx = 1, sy = 1, sz = 1) => ({ g: new THREE.SphereGeometry(r, 16, 12), m: 0, mat: mat4(x, y, z, 0, 0, 0, sx, sy, sz), color });
const P3 = (x, y, z) => new THREE.Vector3(x, y, z);
// Tube between two points.
function tube(a, b, r, color, seg = 8) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  const m = new THREE.Matrix4().compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  return { g: new THREE.CylinderGeometry(r, r, len, seg), m: 0, mat: m, color };
}
// Loft a symmetric body. Each station: { z, p: [[x, y, colour], ...] } listing the right half from bottom centre to top centre.
// flat = true keeps hard facets between the style lines.
function loft(st, flat = true, capA = true, capB = true) {
  const n = st[0].p.length, ring = (n - 1) * 2, pos = [], col = [], idx = [];
  for (const s of st) {
    const pts = s.p.concat(s.p.slice(1, -1).reverse().map((q) => [-q[0], q[1], q[2]]));
    for (const q of pts) { pos.push(q[0], q[1], s.z); col.push(q[2].r, q[2].g, q[2].b); }
  }
  for (let i = 0; i < st.length - 1; i++) for (let k = 0; k < ring; k++) { const a = i * ring + k, b = i * ring + (k + 1) % ring, c = a + ring, d = b + ring; idx.push(a, b, c, b, d, c); }
  for (const [on, i, flip] of [[capA, 0, true], [capB, st.length - 1, false]]) {
    if (!on) continue; const s = st[i], ci = pos.length / 3; let cy = 0; for (const q of s.p) cy += q[1] / n;
    pos.push(0, cy, s.z); const cc = s.p[0][2]; col.push(cc.r, cc.g, cc.b);
    for (let k = 0; k < ring; k++) { const a = i * ring + k, b = i * ring + (k + 1) % ring; if (flip) idx.push(a, ci, b); else idx.push(a, b, ci); }
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  if (flat) g = g.toNonIndexed();
  g.computeVertexNormals();
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  return g;
}
const part = (g, mat = null) => ({ g, m: 0, mat });

// Track belt path in the track group's frame: z along the sled, y up.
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
      uniforms: { ...U, uDetail: { value: detailTex }, uRough: { value: rough }, uMetal: { value: metal }, uEmis: { value: o.emis || 0 }, uCoat: { value: o.coat || 0 }, uDust: { value: o.dust === undefined ? 0.55 : o.dust }, uTint: { value: new THREE.Color(o.tint || 0xffffff) } } });
    const paint = mk(0.38, 0, { coat: 1, dust: 0.5 }), plastic = mk(0.55, 0), metal = mk(0.35, 1, { dust: 0.4 }), rubber = mk(0.92, 0, { dust: 0.3 }), fabric = mk(0.88, 0, { dust: 0.42 }), seatM = mk(0.7, 0, { dust: 0.6 }),
      visor = mk(0.08, 1, { dust: 0 }), lampM = mk(0.3, 0, { emis: 30, dust: 0 }), tailM = mk(0.4, 0, { emis: 6, dust: 0 }), glass = mk(0.1, 0, { coat: 1, dust: 0.2 });
    this.lampMat = lampM; this.root = new THREE.Group();
    const add = (parts, mat, parent = this.root) => { const m = new THREE.Mesh(mergeGeoms(parts, true), mat); m.layers.enable(1); parent.add(m); return m; };
    const A = ACCENT, K = BLACK, D = DARK;

    // ---- bodywork ----
    // hood: a sharp centre ridge, a shoulder line and flat flanks, tapering to a low pointed nose
    const hoodSt = [[0.02, 0.33, -0.06, 0.44], [0.3, 0.34, -0.07, 0.43], [0.62, 0.32, -0.08, 0.34], [0.95, 0.26, -0.1, 0.2], [1.2, 0.17, -0.12, 0.07], [1.4, 0.06, -0.13, -0.06]].map(([z, w, yb, yt], i) => {
      const H = yt - yb; return { z, p: [[0, yb, K], [w * 0.92, yb, K], [w, yb + H * 0.22, i === 2 ? A : K], [w * 0.96, yb + H * 0.5, i === 1 || i === 3 ? A : i === 2 ? WHITE : K], [w * 0.62, yb + H * 0.82, i === 2 ? A : K], [w * 0.2, yt - H * 0.03, K], [0, yt, K]] };
    });
    add([part(loft(hoodSt))], paint);
    // belly pan and bulkhead
    const belly = [[-0.05, 0.3, -0.33, -0.05], [0.5, 0.31, -0.35, -0.06], [1.0, 0.24, -0.33, -0.09], [1.3, 0.13, -0.27, -0.11], [1.44, 0.05, -0.2, -0.12]].map(([z, w, yb, yt]) => ({ z, p: [[0, yb, K], [w * 0.7, yb, K], [w, yb + (yt - yb) * 0.45, K], [w * 1.02, yt, K], [0, yt, K]] }));
    add([part(loft(belly))], plastic);
    // side panels with intake, footwell and knee pads
    const side = [];
    for (const sx of [1, -1]) {
      side.push(box(0.035, 0.26, 0.62, sx * 0.345, 0.04, 0.24, 0, sx * 0.07, sx * -0.06, K), box(0.04, 0.3, 0.06, sx * 0.366, 0.05, 0.4, 0.7, sx * 0.07, sx * -0.06, A), box(0.04, 0.26, 0.035, sx * 0.367, 0.05, 0.3, 0.7, sx * 0.07, sx * -0.06, WHITE),
        box(0.04, 0.2, 0.05, sx * 0.366, 0.06, 0.14, 0.7, sx * 0.07, sx * -0.06, A), box(0.02, 0.09, 0.2, sx * 0.368, -0.05, 0.42, 0, sx * 0.07, sx * -0.06, GREY),
        box(0.05, 0.2, 0.16, sx * 0.3, 0.2, -0.04, 0.2, sx * 0.1, 0, D), box(0.02, 0.03, 0.09, sx * 0.2, -0.02, 1.2, 0, sx * 0.5, 0, ACC2));
    }
    // red front bumper loop, headlight pod under the windshield
    side.push(box(0.24, 0.08, 0.16, 0, 0.35, 0.68, -0.45, 0, 0, K));
    add([tube(P3(0.2, -0.13, 1.28), P3(0.15, -0.07, 1.52), 0.018, A), tube(P3(-0.2, -0.13, 1.28), P3(-0.15, -0.07, 1.52), 0.018, A), tube(P3(0.15, -0.07, 1.52), P3(-0.15, -0.07, 1.52), 0.018, A), tube(P3(0.2, -0.13, 1.28), P3(0.21, 0.0, 1.12), 0.018, A), tube(P3(-0.2, -0.13, 1.28), P3(-0.21, 0.0, 1.12), 0.018, A)], paint);
    side.push(box(0.22, 0.05, 0.1, 0, 0.42, 0.12, -0.4, 0, 0, D));
    add(side, plastic);
    // windshield and gauge
    add([box(0.3, 0.3, 0.012, 0, 0.56, 0.42, -0.55, 0, 0, C(0x050608)), box(0.16, 0.012, 0.1, 0, 0.455, 0.2, 0.5, 0, 0, C(0x050608))], glass);
    // LED headlights in the nose flanks, tail light
    add([box(0.1, 0.05, 0.02, 0.06, 0.33, 0.77, -0.45, 0.15, 0, C(0xfff4e0)), box(0.1, 0.05, 0.02, -0.06, 0.33, 0.77, -0.45, -0.15, 0, C(0xfff4e0))], lampM);
    add([box(0.16, 0.035, 0.02, 0, 0.12, -1.68, 0, 0, 0, C(0xff0a04))], tailM);
    // seat: tall and narrow, stepped up at the back
    const seat = [[-1.12, 0.1, 0.02, 0.2], [-0.95, 0.14, 0.02, 0.33], [-0.5, 0.15, 0.02, 0.3], [-0.1, 0.14, 0.02, 0.27], [0.06, 0.1, 0.02, 0.36]].map(([z, w, yb, yt]) => ({ z, p: [[0, yb, K], [w, yb, K], [w * 1.05, yb + (yt - yb) * 0.55, A], [w * 0.7, yt, C(0x8d9096)], [0, yt + 0.01, C(0x8d9096)]] }));
    add([part(loft(seat, false))], seatM);
    // tunnel, running boards with rails, bumpers, flap
    const tun = [box(0.4, 0.025, 1.82, 0, 0.005, -0.78, 0, 0, 0, D), box(0.02, 0.15, 1.78, 0.2, -0.07, -0.78, 0, 0, 0, GREY), box(0.02, 0.15, 1.78, -0.2, -0.07, -0.78, 0, 0, 0, GREY), cyl(0.03, 0.05, 0.1, 0.05, -0.2, 0, 0, 0, ACC2, 10)];
    for (const sx of [1, -1]) {
      tun.push(box(0.2, 0.02, 1.0, sx * 0.31, -0.2, -0.42, 0, 0, 0, GREY), tube(P3(sx * 0.41, -0.19, 0.08), P3(sx * 0.41, -0.19, -0.9), 0.014, D), tube(P3(sx * 0.41, -0.19, -0.9), P3(sx * 0.22, -0.1, -1.15), 0.014, D),
        tube(P3(sx * 0.41, -0.19, 0.08), P3(sx * 0.33, -0.05, 0.2), 0.014, D), box(0.2, 0.05, 0.03, sx * 0.31, -0.17, 0.07, -0.5, 0, 0, GREY),
        tube(P3(sx * 0.21, 0.02, -1.4), P3(sx * 0.25, 0.1, -1.72), 0.016, D));
      for (let k = 0; k < 6; k++) tun.push(box(0.16, 0.022, 0.03, sx * 0.31, -0.188, -0.05 - k * 0.16, 0, 0, 0, K));
    }
    tun.push(tube(P3(0.25, 0.1, -1.72), P3(-0.25, 0.1, -1.72), 0.016, D), tube(P3(0.17, -0.1, 1.46), P3(0.2, -0.02, 1.25), 0.016, D), tube(P3(-0.17, -0.1, 1.46), P3(-0.2, -0.02, 1.25), 0.016, D));
    add(tun, metal);
    add([box(0.4, 0.3, 0.015, 0, -0.26, -1.7, 0.3, 0, 0, K), box(0.3, 0.05, 0.016, 0, -0.2, -1.705, 0.3, 0, 0, A)], rubber);
    // handlebar: tall riser, bar with hooks, hand guards, mountain strap
    this.bar = new THREE.Group(); this.bar.position.set(0, 0.36, 0.34); this.bar.rotation.x = -0.36; this.root.add(this.bar);
    this.barYaw = new THREE.Group(); this.bar.add(this.barYaw);
    const hb = [cyl(0.024, 0.34, 0, 0.17, 0, 0, 0, 0, D), box(0.07, 0.12, 0.06, 0, 0.37, 0, 0, 0, 0, K), tube(P3(-0.36, 0.44, -0.02), P3(0.36, 0.44, -0.02), 0.014, D), box(0.14, 0.05, 0.07, 0, 0.45, 0, 0, 0, 0, K),
      tube(P3(-0.1, 0.44, -0.02), P3(0, 0.56, -0.03), 0.008, A), tube(P3(0.1, 0.44, -0.02), P3(0, 0.56, -0.03), 0.008, A)];
    for (const sx of [1, -1]) hb.push(cyl(0.02, 0.13, sx * 0.33, 0.44, -0.02, 0, 0, Math.PI / 2, K), tube(P3(sx * 0.4, 0.44, -0.02), P3(sx * 0.41, 0.5, 0.0), 0.012, D), box(0.13, 0.07, 0.012, sx * 0.35, 0.45, 0.075, 0, sx * -0.35, 0, K), box(0.15, 0.09, 0.03, sx * 0.36, 0.45, 0.06, 0, sx * -0.35, 0, K), box(0.04, 0.02, 0.07, sx * 0.25, 0.46, 0.03, 0, 0, 0, K));
    add(hb, plastic, this.barYaw);
    this.gripL = new THREE.Object3D(); this.gripL.position.set(0.33, 0.44, -0.02); this.gripR = new THREE.Object3D(); this.gripR.position.set(-0.33, 0.44, -0.02); this.barYaw.add(this.gripL, this.gripR);

    // ---- skis: lofted with a rocker, keel, raised tip and a loop handle ----
    const skiSt = [[-0.52, 0.06, 0.05], [-0.42, 0.085, 0.012], [0.2, 0.09, 0], [0.42, 0.09, 0.02], [0.56, 0.085, 0.075], [0.67, 0.07, 0.17], [0.73, 0.045, 0.25]].map(([z, w, y]) => ({ z, p: [[0, y - 0.022, K], [w * 0.25, y - 0.022, K], [w * 0.3, y, K], [w, y, K], [w, y + 0.022, D], [w * 0.5, y + 0.03, D], [0, y + 0.034, D]] }));
    const skiParts = [part(loft(skiSt)), box(0.06, 0.2, 0.09, 0, 0.13, 0, 0, 0, 0, SILVER), box(0.09, 0.05, 0.16, 0, 0.05, 0, 0, 0, 0, D)];
    for (let k = 0; k <= 5; k++) { const a0 = k / 6 * Math.PI, a1 = (k + 1) / 6 * Math.PI; skiParts.push(tube(P3(0, 0.05 + Math.sin(a0) * 0.13, 0.36 + (1 - Math.cos(a0)) * 0.16), P3(0, 0.05 + Math.sin(a1) * 0.13 + (k === 5 ? 0.12 : 0), 0.36 + (1 - Math.cos(a1)) * 0.16 + (k === 5 ? 0.02 : 0)), 0.011, K, 6)); }
    this.skis = [0, 1].map(() => { const g = new THREE.Group(); add(skiParts, plastic, g); this.root.add(g); return g; });
    // suspension links: unit cylinders stretched between two points each frame
    const linkG = new THREE.CylinderGeometry(1, 1, 1, 8); linkG.translate(0, 0.5, 0);
    linkG.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(linkG.attributes.position.count * 3).fill(1), 3));
    const tints = { d: mk(0.35, 1, { tint: 0xd0d4d8, dust: 0.2 }), a: mk(0.4, 0.3, { tint: 0x1c55c8, coat: 1, dust: 0.1 }), s: mk(0.3, 1, { tint: 0xc9ced3 }) };
    const link = (k) => { const m = new THREE.Mesh(linkG, tints[k]); m.layers.enable(1); this.root.add(m); return m; };
    // per side: lower arm x2, upper arm x2, shock body, spring
    this.arms = [0, 1].map(() => [link('d'), link('d'), link('d'), link('d'), link('s'), link('a')]);

    // ---- track ----
    this.trackG = new THREE.Group(); this.root.add(this.trackG);
    const path = this.path = beltPath(), bp = [], bi = [], W = 0.19;
    for (let i = 0; i < path.pts.length; i++) { const p = path.pts[i]; bp.push(W, p[1], p[0], -W, p[1], p[0]); if (i) { const a = (i - 1) * 2; bi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); bg.setIndex(bi); bg.computeVertexNormals();
    bg.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(bp.length).fill(0.012), 3));
    const belt = new THREE.Mesh(bg, mk(0.9, 0, { side: THREE.DoubleSide, dust: 0.2 })); belt.layers.enable(1); this.trackG.add(belt);
    this.nLug = 52;
    const lg = mergeGeoms([box(0.38, 0.07, 0.016, 0, 0, 0), box(0.1, 0.07, 0.03, 0.12, 0, 0), box(0.1, 0.07, 0.03, -0.12, 0, 0)], true); lg.attributes.color.array.fill(0.01);
    this.lugs = new THREE.InstancedMesh(lg, rubber, this.nLug); this.lugs.frustumCulled = false; this.lugs.layers.enable(1); this.trackG.add(this.lugs);
    const sk = [box(0.03, 0.05, 1.26, 0.11, -0.455, -0.86, 0, 0, 0, D), box(0.03, 0.05, 1.26, -0.11, -0.455, -0.86, 0, 0, 0, D), tube(P3(0, -0.3, -0.5), P3(0, -0.12, -0.78), 0.02, ALU), tube(P3(0, -0.42, -1.3), P3(0, -0.1, -1.0), 0.02, ALU)];
    for (const sx of [1, -1]) { sk.push(cyl(0.1, 0.045, sx * 0.13, -0.37, -1.52, 0, 0, Math.PI / 2, GREY, 14), cyl(0.07, 0.04, sx * 0.16, -0.4, -0.6, 0, 0, Math.PI / 2, GREY, 12), cyl(0.07, 0.04, sx * 0.16, -0.4, -1.05, 0, 0, Math.PI / 2, GREY, 12), cyl(0.11, 0.05, sx * 0.1, -0.25, -0.08, 0, 0, Math.PI / 2, A, 14)); }
    add(sk, metal, this.trackG);
    add([cyl(0.033, 0.3, 0, -0.22, -0.63, 1.0, 0, 0, A, 8), cyl(0.033, 0.3, 0, -0.25, -1.14, -0.75, 0, 0, A, 8)], plastic, this.trackG);

    // ---- rider ----
    this.rider = new THREE.Group(); this.root.add(this.rider);
    const J = ACCENT, PANTS = C(0x101116), GLOVE = C(0x08080a);
    const limb = (r0, r1, color) => { const g = mergeGeoms([{ g: new THREE.CylinderGeometry(r1, r0, 1, 10, 1, true), m: 0, mat: mat4(0, 0.5, 0), color }, sph(r0, 0, 0, 0, color), sph(r1, 0, 1, 0, color)], true); const m = new THREE.Mesh(g, fabric); m.layers.enable(1); this.rider.add(m); return m; };
    this.limb = { thighL: limb(0.095, 0.075, PANTS), thighR: limb(0.095, 0.075, PANTS), shinL: limb(0.075, 0.065, PANTS), shinR: limb(0.075, 0.065, PANTS),
      uarmL: limb(0.07, 0.058, J), uarmR: limb(0.07, 0.058, J), farmL: limb(0.058, 0.048, K), farmR: limb(0.058, 0.048, K) };
    const rp = (parts, mat) => { const m = new THREE.Mesh(mergeGeoms(parts, true), mat); m.layers.enable(1); this.rider.add(m); return m; };
    // torso: lofted jacket in its own frame (station axis from hips to shoulders), two-tone with a waist and broad shoulders
    const tor = [[0, 0.155, 0.11, K], [0.25, 0.15, 0.105, J], [0.6, 0.175, 0.115, J], [0.85, 0.2, 0.11, K], [1.0, 0.13, 0.08, K]].map(([y, w, dz, col]) => ({ z: y, p: [[0, -dz, col], [w * 0.75, -dz, col], [w, -dz * 0.2, col], [w * 0.8, dz * 0.9, col], [0, dz, y > 0.2 && y < 0.8 ? ACC2 : col]] }));
    const tg = loft(tor, false); tg.rotateX(-Math.PI / 2); // station axis becomes +Y, the profile's +y becomes the rider's back (-Z)
    this.torso = new THREE.Mesh(tg, fabric); this.torso.layers.enable(1); this.rider.add(this.torso);
    this.hipsM = rp([sph(0.15, 0, 0, 0, PANTS, 1.15, 0.85, 0.95)], fabric);
    // helmet: shell, chin bar, peak, goggles with strap
    const HEL = C(0x15161a);
    this.head = rp([sph(0.126, 0, 0, 0, HEL, 1, 1.03, 1.12), sph(0.085, 0, -0.07, 0.085, HEL, 1.05, 0.8, 1.15), box(0.085, 0.035, 0.03, 0, -0.085, 0.175, 0, 0, 0, K),
      box(0.17, 0.01, 0.12, 0, 0.095, 0.15, -0.2, 0, 0, HEL), box(0.045, 0.012, 0.115, 0, 0.102, 0.15, -0.2, 0, 0, A), box(0.262, 0.036, 0.16, 0, 0.022, 0.03, 0, 0, 0, K),
      box(0.03, 0.02, 0.22, 0, 0.128, -0.02, 0, 0, 0, A), box(0.03, 0.02, 0.2, 0.06, 0.118, -0.02, 0, 0, 0.5, A), box(0.03, 0.02, 0.2, -0.06, 0.118, -0.02, 0, 0, -0.5, A),
      cyl(0.05, 0.08, 0, -0.14, -0.01, 0, 0, 0, K, 10)], paint);
    this.goggle = new THREE.Mesh(mergeGeoms([box(0.185, 0.07, 0.03, 0, 0.022, 0.128, 0, 0, 0, C(0xffa033))], true), visor); this.head.add(this.goggle);
    this.pack = rp([box(0.25, 0.38, 0.13, 0, 0, 0, 0, 0, 0, C(0x0c0c0f)), box(0.2, 0.1, 0.14, 0, 0.1, 0, 0, 0, 0, C(0x16171c)), box(0.03, 0.3, 0.135, 0.07, -0.02, 0, 0, 0, 0, ACC2), cyl(0.012, 0.42, -0.1, 0.02, -0.07, 0, 0, 0.1, ALU, 6)], fabric);
    const boot = () => rp([box(0.11, 0.13, 0.26, 0, 0.065, 0.02, 0, 0, 0, C(0x09090b)), box(0.115, 0.03, 0.29, 0, 0.012, 0.03, 0, 0, 0, C(0x18181b)), box(0.1, 0.14, 0.1, 0, 0.19, -0.05, 0, 0, 0, C(0x09090b)), box(0.112, 0.02, 0.1, 0, 0.16, 0.04, 0, 0, 0, A)], plastic);
    this.bootL = boot(); this.bootR = boot();
    const hand = () => rp([sph(0.05, 0, 0, 0, GLOVE, 1.1, 0.9, 1.2), box(0.07, 0.03, 0.06, 0, 0.0, 0.03, 0, 0, 0, A)], fabric);
    this.handL = hand(); this.handR = hand();
    this.hip = new THREE.Vector3(0, 0.5, -0.5); this.crouch = 0; this.crouchV = 0; this.leanS = 0; this.pitchS = 0; this.look = 0;
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._c = new THREE.Vector3(); this._d = new THREE.Vector3(); this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._up = new THREE.Vector3(0, 1, 0);
    this.headlight = new THREE.Vector3(0, 0.1, 1.3);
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
  update(sled, dt, inp) {
    const s = sled;
    for (let i = 0; i < 2; i++) {
      const S = SUSP[i], c = s.c[i], g = this.skis[i], y = S.a.y - (S.L - clamp(c.comp, 0, S.tr)), sx = S.a.x, sg = Math.sign(sx);
      g.position.set(sx, y, S.a.z); g.rotation.set(clamp(-s.pitch * 0.6, -0.4, 0.4) * (c.on ? 1 : 0.2), -s.steerAngle, 0, 'YXZ');
      const A = this.arms[i], lo = P3(sx - sg * 0.03, y + 0.09, S.a.z), up = P3(sx - sg * 0.05, y + 0.24, S.a.z - 0.02);
      this.span(A[0], P3(sg * 0.2, -0.2, 1.13), lo, 0.015); this.span(A[1], P3(sg * 0.2, -0.2, 0.8), lo, 0.015);
      this.span(A[2], P3(sg * 0.22, -0.05, 1.06), up, 0.013); this.span(A[3], P3(sg * 0.22, -0.05, 0.84), up, 0.013);
      const st = P3(sg * 0.24, 0.16, 0.95), sb = P3(sx - sg * 0.1, y + 0.1, S.a.z);
      this.span(A[4], st, sb, 0.017); this.span(A[5], st.clone().lerp(sb, 0.08), st.clone().lerp(sb, 0.7), 0.034);
    }
    this.barYaw.rotation.y = -s.steerAngle * 1.3;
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
    const ln = this.leanS, pb = this.pitchS, cr = clamp(this.crouch, -0.08, 0.3);
    const hip = this.hip.set(-ln * 0.3, 0.6 - cr - Math.abs(ln) * 0.05 - Math.max(pb, 0) * 0.16, -0.36 - pb * 0.32 + Math.max(-pb, 0) * 0.08);
    const sh = P3(-ln * 0.42, hip.y + 0.49 - cr * 0.35 - Math.abs(pb) * 0.03, hip.z + 0.2 - pb * 0.1 + cr * 0.25);
    // torso spans hips to shoulders; its local -Z is the rider's back
    const td = this._d.subVectors(sh, hip).clone(), tl = td.length(); td.multiplyScalar(1 / tl);
    const fwd = P3(0, 0, 1).addScaledVector(td, -td.z).normalize(), rgt = P3(0, 0, 0).crossVectors(td, fwd);
    M.makeBasis(rgt, td, fwd); this.torso.quaternion.setFromRotationMatrix(M); this.torso.position.copy(hip); this.torso.scale.set(1, tl + 0.06, 1);
    this.hipsM.position.copy(hip);
    this.head.position.copy(sh).addScaledVector(td, 0.21).add(this._c.set(-ln * 0.03, 0.02, 0.06)); this.head.rotation.set(0.22 - pb * 0.2, -this.look * 0.5, ln * 0.25);
    this.pack.quaternion.copy(this.torso.quaternion); this.pack.position.copy(hip).lerp(sh, 0.58).addScaledVector(fwd, -0.19);
    this.root.updateMatrixWorld(true);
    const inv = this._m.copy(this.root.matrixWorld).invert();
    const hands = [this.gripL.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv), this.gripR.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv)];
    const limbs = [['uarmL', 'farmL', 'handL', 'thighL', 'shinL', 'bootL'], ['uarmR', 'farmR', 'handR', 'thighR', 'shinR', 'bootR']];
    for (let i = 0; i < 2; i++) {
      const sd = i ? -1 : 1, L = limbs[i];
      const shoulder = sh.clone().add(this._b.set(sd * 0.2, -0.04, 0)), elbow = new THREE.Vector3();
      this.bend(shoulder, hands[i], 0.32, 0.31, this._b.set(sd * 0.8, -0.3, -0.6), elbow);
      this.span(this.limb[L[0]], shoulder, elbow); this.span(this.limb[L[1]], elbow, hands[i]); this[L[2]].position.copy(hands[i]); this[L[2]].quaternion.copy(this.limb[L[1]].quaternion);
      const hipJ = hip.clone().add(this._b.set(sd * 0.11, -0.04, 0)), foot = P3(sd * 0.3, -0.185 + 0.2, -0.36 - pb * 0.12), knee = new THREE.Vector3();
      this.bend(hipJ, foot, 0.44, 0.44, this._b.set(sd * 0.35, 0.1, 1), knee);
      this.span(this.limb[L[3]], hipJ, knee); this.span(this.limb[L[4]], knee, foot);
      this[L[5]].position.set(foot.x, -0.19, foot.z - 0.02);
    }
  }
}
