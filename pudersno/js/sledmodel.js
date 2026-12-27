// Procedural mountain sled and rider. Everything is built from code; the rider is posed every frame
// with two-bone IK from where the physics says hips, feet and hands should be.
import * as THREE from './three.module.min.js';
import { LIT_UNIFORMS, GLSL_COMMON, GLSL_SHADOW } from './gfx.js';
import { mergeGeoms, mat4, clamp, lerp, damp } from './util.js';
import { SUSP } from './physics.js';

const STD_VERT = /* glsl */`
varying vec3 vW, vN, vC;
void main(){
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
  m = m * instanceMatrix;
  #endif
  vec4 w = m * vec4(position, 1.);
  vW = w.xyz;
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
uniform float uRough, uMetal, uEmis; uniform vec3 uTint;
varying vec3 vW, vN, vC;
float ggx(float ndh, float a){ float a2 = a * a; float d = ndh * ndh * (a2 - 1.) + 1.; return a2 / (PI * d * d); }
void main(){
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW), L = uSunDir, alb = vC * uTint;
  float ndl = max(dot(N, L), 0.), ndv = max(dot(N, V), 0.02);
  float sh = mtnShadow(vW); if (sh > 0.003) sh *= sunShadow(vW, N);
  float ao = screenAO();
  vec3 F0 = mix(vec3(0.04), alb, uMetal), diff = alb * (1. - uMetal);
  vec3 amb = ambientLight(N);
  vec3 col = diff * (uSunCol * ndl * sh + amb * ao);
  vec3 Hv = normalize(L + V); float a = uRough * uRough;
  vec3 F = F0 + (1. - F0) * pow(1. - max(dot(V, Hv), 0.), 5.);
  col += uSunCol * sh * ndl * F * min(ggx(max(dot(N, Hv), 0.), a) * 0.25 / max(ndv * 0.6 + 0.2, 0.2), 30.);
  vec3 Fr = F0 + (max(vec3(1. - uRough), F0) - F0) * pow(1. - ndv, 5.);
  col += envLod(reflect(-V, N), uRough * 6.5) * Fr * mix(ao, 1., 0.3);
  col += alb * uEmis;
  gl_FragColor = vec4(applyFog(col, vW), 0.);
}`;

const lin = (hex) => new THREE.Color(hex); // three converts sRGB hex to linear working space
export const ACCENT = lin(0xff3d12), BLACK = lin(0x0b0b0d), DARK = lin(0x1c1d21), ALU = lin(0x8d9399), RUBBER = lin(0x070708);

function box(w, h, d, x, y, z, rx = 0, ry = 0, rz = 0, color = BLACK) { return { g: new THREE.BoxGeometry(w, h, d), m: 0, mat: mat4(x, y, z, rx, ry, rz), color }; }
function cyl(r, len, x, y, z, rx = 0, ry = 0, rz = 0, color = BLACK, seg = 8) { return { g: new THREE.CylinderGeometry(r, r, len, seg), m: 0, mat: mat4(x, y, z, rx, ry, rz), color }; }
// Hull through cross sections [z, halfWidth, yBottom, yTop, topTaper]; upper half painted, belly black.
function loft(secs, cTop, cBot, M = 12) {
  const pos = [], col = [], idx = [];
  for (const s of secs) for (let k = 0; k < M; k++) {
    const a = k / M * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.6), sy = Math.sign(sa) * Math.pow(Math.abs(sa), 0.6);
    const yc = (s[2] + s[3]) / 2, hh = (s[3] - s[2]) / 2, tw = sy > 0 ? lerp(1, s[4], sy) : lerp(1, 0.82, -sy);
    pos.push(sx * s[1] * tw, yc + sy * hh, s[0]);
    const c = sy > -0.25 ? cTop : cBot; col.push(c.r, c.g, c.b);
  }
  for (let i = 0; i < secs.length - 1; i++) for (let k = 0; k < M; k++) { const a = i * M + k, b = i * M + (k + 1) % M, c = a + M, d = b + M; idx.push(a, b, c, b, d, c); }
  const n0 = pos.length / 3; // caps
  for (const [i, s] of [[0, secs[0]], [secs.length - 1, secs[secs.length - 1]]]) {
    const ci = pos.length / 3; pos.push(0, (s[2] + s[3]) / 2, s[0]); col.push(cBot.r, cBot.g, cBot.b);
    for (let k = 0; k < M; k++) { const a = i * M + k, b = i * M + (k + 1) % M; if (i) idx.push(a, b, ci); else idx.push(b, a, ci); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals(); const flat = g;
  flat.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(flat.attributes.position.count * 2), 2));
  return flat;
}

// Track belt path in the track group's frame: z along the sled, y up. Returns sampler s -> [z, y, tangentZ, tangentY].
function beltPath() {
  const pts = [], add = (z, y) => pts.push([z, y]);
  const arc = (cz, cy, r, a0, a1, n) => { for (let i = 0; i <= n; i++) { const a = lerp(a0, a1, i / n); add(cz + Math.cos(a) * r, cy + Math.sin(a) * r); } };
  // bottom run rear->? we go: bottom front -> bottom rear -> rear idler -> top -> front sprocket -> back down
  add(-0.22, -0.5); add(-1.48, -0.5);
  arc(-1.5, -0.37, 0.13, -Math.PI / 2, -Math.PI * 1.5, 8);
  add(-0.12, -0.14);
  arc(-0.08, -0.26, 0.12, Math.PI / 2, -Math.PI * 0.25, 8);
  add(-0.22, -0.5);
  const len = [0]; for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = len[len.length - 1];
  return { L, pts, at(s) { s = ((s % L) + L) % L; let i = 1; while (len[i] < s) i++; const t = (s - len[i - 1]) / (len[i] - len[i - 1] || 1), a = pts[i - 1], b = pts[i], dl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), (b[0] - a[0]) / dl, (b[1] - a[1]) / dl]; } };
}

export class SledModel {
  constructor(Q) {
    const U = LIT_UNIFORMS();
    const mk = (rough, metal, emis = 0, tint = 0xffffff, extra = {}) => new THREE.ShaderMaterial({ vertexShader: STD_VERT, fragmentShader: STD_FRAG, vertexColors: true, defines: { SH_TAPS: Q.shTaps },
      uniforms: { ...U, uRough: { value: rough }, uMetal: { value: metal }, uEmis: { value: emis }, uTint: { value: new THREE.Color(tint) } }, ...extra });
    const paint = mk(0.32, 0), plastic = mk(0.62, 0), metal = mk(0.38, 1), rubber = mk(0.9, 0), fabric = mk(0.86, 0), visor = mk(0.12, 1), lampM = mk(0.3, 0, 30), tailM = mk(0.4, 0, 6);
    this.lampMat = lampM;
    this.root = new THREE.Group();
    const add = (parts, mat, parent = this.root) => { const m = new THREE.Mesh(mergeGeoms(parts, true), mat); m.layers.enable(1); parent.add(m); return m; };
    // ---- chassis ----
    const hood = loft([[0.12, 0.33, -0.3, 0.36, 0.55], [0.5, 0.36, -0.32, 0.36, 0.5], [0.85, 0.31, -0.3, 0.24, 0.5], [1.1, 0.21, -0.25, 0.1, 0.55], [1.3, 0.09, -0.18, -0.03, 0.7]], ACCENT, BLACK);
    const hm = new THREE.Mesh(hood, paint); hm.layers.enable(1); this.root.add(hm);
    add([box(0.3, 0.2, 0.62, 0, 0.13, -0.6, 0, 0, 0, DARK), box(0.26, 0.16, 0.2, 0, 0.11, -0.2, 0.25, 0, 0, DARK), box(0.24, 0.1, 0.25, 0, 0.1, -0.98, -0.2, 0, 0, DARK)], fabric);
    add([box(0.42, 0.03, 1.72, 0, 0.0, -0.74, 0, 0, 0, ALU), box(0.02, 0.24, 1.68, 0.21, -0.12, -0.74, 0, 0, 0, ALU), box(0.02, 0.24, 1.68, -0.21, -0.12, -0.74, 0, 0, 0, ALU),
      box(0.2, 0.025, 0.98, 0.31, -0.2, -0.42, 0, 0, 0, ALU), box(0.2, 0.025, 0.98, -0.31, -0.2, -0.42, 0, 0, 0, ALU),
      cyl(0.015, 0.5, 0, 0.06, -1.64, 0, 0, Math.PI / 2, ALU), cyl(0.015, 0.36, 0.24, 0.02, -1.47, Math.PI / 2 - 0.2, 0, 0, ALU), cyl(0.015, 0.36, -0.24, 0.02, -1.47, Math.PI / 2 - 0.2, 0, 0, ALU),
      cyl(0.018, 0.34, 0, -0.12, 1.33, 0, 0, Math.PI / 2, ALU), box(0.03, 0.035, 0.16, 0.16, -0.12, 1.26, 0, 0, 0, ALU), box(0.03, 0.035, 0.16, -0.16, -0.12, 1.26, 0, 0, 0, ALU)], metal);
    add([box(0.38, 0.17, 0.03, 0, 0.44, 0.27, -0.55, 0, 0, BLACK), box(0.4, 0.26, 0.02, 0, -0.22, -1.63, 0.25, 0, 0, BLACK),
      box(0.03, 0.26, 0.55, 0.345, 0.0, 0.3, 0, 0.06, 0, BLACK), box(0.03, 0.26, 0.55, -0.345, 0.0, 0.3, 0, -0.06, 0, BLACK),
      box(0.035, 0.07, 0.5, 0.36, 0.1, 0.32, 0, 0.06, 0, ACCENT), box(0.035, 0.07, 0.5, -0.36, 0.1, 0.32, 0, -0.06, 0, ACCENT)], plastic);
    add([box(0.24, 0.07, 0.03, 0, 0.115, 1.085, -0.5, 0, 0, new THREE.Color(1, 0.97, 0.9))], lampM);
    add([box(0.14, 0.04, 0.02, 0, 0.1, -1.6, 0, 0, 0, new THREE.Color(1, 0.05, 0.02))], tailM);
    // handlebar, turns with the skis
    this.bar = new THREE.Group(); this.bar.position.set(0, 0.36, 0.32); this.bar.rotation.x = -0.36; this.root.add(this.bar);
    this.barYaw = new THREE.Group(); this.bar.add(this.barYaw);
    add([cyl(0.022, 0.42, 0, 0.21, 0, 0, 0, 0, BLACK), cyl(0.016, 0.74, 0, 0.42, 0, 0, 0, Math.PI / 2, BLACK), cyl(0.022, 0.13, 0.33, 0.42, 0, 0, 0, Math.PI / 2, ACCENT), cyl(0.022, 0.13, -0.33, 0.42, 0, 0, 0, Math.PI / 2, ACCENT),
      box(0.12, 0.05, 0.05, 0, 0.44, 0.0, 0, 0, 0, BLACK)], plastic, this.barYaw);
    this.gripL = new THREE.Object3D(); this.gripL.position.set(0.33, 0.44, 0); this.gripR = new THREE.Object3D(); this.gripR.position.set(-0.33, 0.44, 0); this.barYaw.add(this.gripL, this.gripR);
    // ---- skis ----
    const skiParts = [box(0.17, 0.022, 0.95, 0, 0.011, 0.02, 0, 0, 0, BLACK), box(0.17, 0.022, 0.2, 0, 0.035, 0.585, -0.26, 0, 0, BLACK), box(0.16, 0.022, 0.16, 0, 0.1, 0.74, -0.62, 0, 0, BLACK),
      box(0.02, 0.03, 0.8, 0, -0.012, 0.02, 0, 0, 0, DARK), box(0.05, 0.16, 0.07, 0, 0.1, 0, 0, 0, 0, DARK),
      cyl(0.012, 0.26, 0, 0.2, 0.6, 0.9, 0, 0, ACCENT), cyl(0.012, 0.16, 0, 0.13, 0.76, 0.2, 0, 0, ACCENT)];
    this.skis = [0, 1].map(() => { const g = new THREE.Group(); add(skiParts, plastic, g); this.root.add(g); return g; });
    // suspension links (unit cylinders stretched between two points each frame)
    const linkG = new THREE.CylinderGeometry(1, 1, 1, 6); linkG.translate(0, 0.5, 0);
    linkG.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(linkG.attributes.position.count * 3).fill(1), 3));
    this.linkG = linkG;
    const link = (mat, tint) => { const m = new THREE.Mesh(linkG, tint ? mk(0.4, 0, 0, tint) : mat); m.layers.enable(1); this.root.add(m); return m; };
    this.arms = [0, 1].map(() => [link(metal), link(metal), link(null, 0xff3d12)]);
    // ---- track ----
    this.trackG = new THREE.Group(); this.root.add(this.trackG);
    const path = this.path = beltPath(), bp = [], bi = [], W = 0.19;
    for (let i = 0; i < path.pts.length; i++) { const p = path.pts[i]; bp.push(W, p[1], p[0], -W, p[1], p[0]); if (i) { const a = (i - 1) * 2; bi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); bg.setIndex(bi); bg.computeVertexNormals();
    bg.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(bp.length).fill(0.012), 3));
    const beltMat = mk(0.9, 0, 0, 0xffffff, { side: THREE.DoubleSide });
    const belt = new THREE.Mesh(bg, beltMat); belt.layers.enable(1); this.trackG.add(belt);
    this.nLug = 44;
    const lg = new THREE.BoxGeometry(0.38, 0.062, 0.02); lg.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(lg.attributes.position.count * 3).fill(0.01), 3));
    this.lugs = new THREE.InstancedMesh(lg, rubber, this.nLug); this.lugs.frustumCulled = false; this.lugs.layers.enable(1); this.trackG.add(this.lugs);
    add([box(0.03, 0.045, 1.22, 0.11, -0.455, -0.86, 0, 0, 0, ALU), box(0.03, 0.045, 1.22, -0.11, -0.455, -0.86, 0, 0, 0, ALU),
      cyl(0.1, 0.05, 0.13, -0.38, -1.5, 0, 0, Math.PI / 2, DARK, 12), cyl(0.1, 0.05, -0.13, -0.38, -1.5, 0, 0, Math.PI / 2, DARK, 12),
      cyl(0.02, 0.5, 0, -0.3, -0.65, 0.9, 0, 0, ACCENT), cyl(0.02, 0.5, 0, -0.28, -1.15, -0.8, 0, 0, ACCENT)], metal, this.trackG);
    // ---- rider ----
    this.rider = new THREE.Group(); this.root.add(this.rider);
    const cap = (r, color, mat, sx = 1, sz = 1) => { const g = new THREE.CapsuleGeometry(r, 1, 3, 8); g.translate(0, 0.5, 0); g.scale(sx, 1, sz); g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).map((_, i) => [color.r, color.g, color.b][i % 3]), 3)); const m = new THREE.Mesh(g, mat); m.layers.enable(1); this.rider.add(m); return m; };
    const PANTS = lin(0x15161a), JACK = ACCENT, GLOVE = lin(0x0a0a0b);
    this.limb = { thighL: cap(0.085, PANTS, fabric), thighR: cap(0.085, PANTS, fabric), shinL: cap(0.07, PANTS, fabric), shinR: cap(0.07, PANTS, fabric),
      uarmL: cap(0.062, JACK, fabric), uarmR: cap(0.062, JACK, fabric), farmL: cap(0.052, JACK, fabric), farmR: cap(0.052, JACK, fabric), torso: cap(0.15, JACK, fabric, 1.25, 0.85) };
    const part = (parts, mat) => { const m = new THREE.Mesh(mergeGeoms(parts, true), mat); m.layers.enable(1); this.rider.add(m); return m; };
    const sph = (r, x, y, z, color, sx = 1, sy = 1, sz = 1) => ({ g: new THREE.SphereGeometry(r, 14, 10), m: 0, mat: mat4(x, y, z, 0, 0, 0, sx, sy, sz), color });
    this.head = part([sph(0.135, 0, 0, 0, lin(0x101012), 1, 1.02, 1.12), box(0.2, 0.05, 0.1, 0, -0.07, 0.11, 0.3, 0, 0, lin(0x101012)), box(0.05, 0.02, 0.26, 0, 0.125, -0.01, 0, 0, 0, ACCENT)], plastic);
    this.goggle = new THREE.Mesh(mergeGeoms([box(0.19, 0.075, 0.03, 0, 0.02, 0.135, 0, 0, 0, new THREE.Color(1, 0.62, 0.22))], true), visor); this.head.add(this.goggle);
    this.pack = part([box(0.26, 0.36, 0.13, 0, 0, 0, 0, 0, 0, lin(0x0d0d10)), box(0.2, 0.05, 0.14, 0, 0.1, 0, 0, 0, 0, lin(0x1d6f78))], fabric);
    this.bootL = part([box(0.11, 0.1, 0.27, 0, 0.05, 0.03, 0, 0, 0, lin(0x08080a))], plastic); this.bootR = part([box(0.11, 0.1, 0.27, 0, 0.05, 0.03, 0, 0, 0, lin(0x08080a))], plastic);
    this.handL = part([sph(0.055, 0, 0, 0, GLOVE)], fabric); this.handR = part([sph(0.055, 0, 0, 0, GLOVE)], fabric);
    this.hipsM = part([sph(0.15, 0, 0, 0, PANTS, 1.2, 0.85, 0.95)], fabric);
    // rider state (springy)
    this.hip = new THREE.Vector3(0, 0.5, -0.5); this.crouch = 0; this.crouchV = 0; this.leanS = 0; this.pitchS = 0; this.look = 0;
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._c = new THREE.Vector3(); this._d = new THREE.Vector3(); this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._up = new THREE.Vector3(0, 1, 0);
    this.headlight = new THREE.Vector3(0, 0.12, 1.12);
  }
  // Stretch a unit +Y mesh from a to b with radius r (r = 0 keeps its own radius).
  span(m, a, b, r) {
    const d = this._d.subVectors(b, a), len = d.length() || 1e-4;
    m.position.copy(a); m.quaternion.setFromUnitVectors(this._up, d.multiplyScalar(1 / len)); m.scale.set(r || 1, len, r || 1);
  }
  // Two-bone IK: joint position for a chain root->end with lengths l1,l2, bending towards pole.
  bend(root, end, l1, l2, pole, out) {
    const d = this._c.subVectors(end, root); let L = d.length(); const max = (l1 + l2) * 0.999; if (L > max) { d.multiplyScalar(max / L); L = max; }
    const a = (l1 * l1 - l2 * l2 + L * L) / (2 * L), h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
    d.multiplyScalar(1 / L);
    const p = out.copy(pole).addScaledVector(d, -pole.dot(d)); if (p.lengthSq() < 1e-6) p.set(0, 0, 1); p.normalize();
    return out.multiplyScalar(h).addScaledVector(d, a).add(root);
  }
  update(sled, dt, inp) {
    const s = sled;
    // skis: position from suspension, pitch to the snow, yaw with steering
    for (let i = 0; i < 2; i++) {
      const S = SUSP[i], c = s.c[i], g = this.skis[i], y = S.a.y - (S.L - clamp(c.comp, 0, S.tr));
      g.position.set(S.a.x, y, S.a.z); g.rotation.set(clamp(-s.pitch * 0.6, -0.4, 0.4) * (c.on ? 1 : 0.2), -s.steerAngle, 0, 'YXZ');
      const sx = S.a.x, in1 = this._a.set(sx * 0.4, -0.2, 1.05), in2 = this._b.set(sx * 0.4, -0.05, 0.9), top = this._c.set(sx, y + 0.2, S.a.z), A = this.arms[i];
      this.span(A[0], in1, this._d.set(sx, y + 0.08, S.a.z).clone(), 0.014);
      this.span(A[1], in2, top.clone(), 0.014);
      this.span(A[2], this._a.set(sx * 0.42, 0.16, 0.92), this._b.set(sx * 0.95, y + 0.1, S.a.z + 0.02), 0.026);
    }
    this.barYaw.rotation.y = -s.steerAngle * 1.3;
    // track: rear suspension travel and the lugs running round the belt
    const tc = (s.c[2].comp + s.c[3].comp + s.c[4].comp + s.c[5].comp) / 4;
    this.trackG.position.y = clamp(tc, 0, 0.28) - 0.09;
    const P = this.path, M = this._m;
    for (let i = 0; i < this.nLug; i++) {
      const a = P.at(s.trackPhase + i * P.L / this.nLug), ang = Math.atan2(a[3], a[2]);
      // outward normal of the loop (belt runs backwards along the ground)
      M.makeRotationX(-ang); M.setPosition(0, a[1] + a[2] * 0.031, a[0] - a[3] * 0.031);
      this.lugs.setMatrixAt(i, M);
    }
    this.lugs.instanceMatrix.needsUpdate = true;
    // ---- rider pose ----
    const g = clamp(s.gload, 0, 4);
    const targetCrouch = clamp((g - 1) * 0.16, -0.06, 0.3) + (s.air > 0.15 ? -0.04 : 0);
    this.crouchV += ((targetCrouch - this.crouch) * 90 - this.crouchV * 13) * dt; this.crouch += this.crouchV * dt;
    this.leanS = damp(this.leanS, s.lean, 9, dt); this.pitchS = damp(this.pitchS, inp.pitch, 8, dt); this.look = damp(this.look, inp.steer, 5, dt);
    const ln = this.leanS, pb = this.pitchS, cr = clamp(this.crouch, -0.08, 0.3);
    // +X is the sled's left, so leaning right moves the hips to -X
    const hip = this.hip.set(-ln * 0.3, 0.55 - cr - Math.abs(ln) * 0.05 - Math.max(pb, 0) * 0.14, -0.5 - pb * 0.3 + Math.max(-pb, 0) * 0.08);
    const sh = this._a.set(-ln * 0.42, hip.y + 0.43 - cr * 0.35 - Math.abs(pb) * 0.03, hip.z + 0.36 - pb * 0.12 + cr * 0.25).clone();
    const headP = sh.clone().add(this._b.set(-ln * 0.06, 0.25, 0.1));
    this.span(this.limb.torso, hip, sh);
    this.hipsM.position.copy(hip);
    this.head.position.copy(headP); this.head.rotation.set(0.25 - pb * 0.2, -this.look * 0.5, ln * 0.25);
    this.pack.position.copy(hip).lerp(sh, 0.55); this.pack.position.z -= 0.19; this.pack.quaternion.copy(this.limb.torso.quaternion);
    // hands follow the grips
    this.root.updateMatrixWorld(true);
    const inv = M.copy(this.root.matrixWorld).invert();
    const hl = this.gripL.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv), hr = this.gripR.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
    const side = [1, -1], hands = [hl, hr], limbs = [['uarmL', 'farmL', 'handL', 'thighL', 'shinL', 'bootL'], ['uarmR', 'farmR', 'handR', 'thighR', 'shinR', 'bootR']];
    for (let i = 0; i < 2; i++) {
      const sd = side[i], L = limbs[i];
      const shoulder = sh.clone().add(this._b.set(sd * 0.2, -0.03, 0)), elbow = new THREE.Vector3();
      this.bend(shoulder, hands[i], 0.32, 0.31, this._b.set(sd * 0.8, -0.3, -0.6), elbow);
      this.span(this.limb[L[0]], shoulder, elbow); this.span(this.limb[L[1]], elbow, hands[i]); this[L[2]].position.copy(hands[i]);
      const hipJ = hip.clone().add(this._b.set(sd * 0.11, -0.04, 0)), foot = new THREE.Vector3(sd * 0.3, -0.185 + 0.1, -0.4 - pb * 0.12), knee = new THREE.Vector3();
      this.bend(hipJ, foot, 0.44, 0.46, this._b.set(sd * 0.35, 0.1, 1), knee);
      this.span(this.limb[L[3]], hipJ, knee); this.span(this.limb[L[4]], knee, foot);
      this[L[5]].position.set(foot.x, -0.185, foot.z);
    }
  }
}
