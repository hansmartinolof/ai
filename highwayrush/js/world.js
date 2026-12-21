// The streamed world: pooled 100 m chunks of road, terrain, barriers, tunnels, bridges and instanced props.
import * as THREE from './three.module.min.js';
import { clamp, lerp, sm, rng, fbm, noise2, mergeGeoms, mat4, col, canvasTex } from './util.js';
import { LW, SEA_Y, MEDIAN, SHOULDER, U_LEFT, CHUNK, roadX, roadY, roadDX, zoneAt, zoneParams, lanesAt, roadW, uRight } from './track.js';

const NSLOT = 17, AHEAD = 13, BEHIND = 2;
const DCOL = [0, 2.5, 6, 12, 22, 38, 60, 95, 150, 240, 400, 720];
const NC = DCOL.length;
const TUN_UR = 3 * LW + SHOULDER + 0.5, TUN_UL = U_LEFT - 0.5, TUN_H = 6.8;

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const M = (x, y, z, ry = 0, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0) => { _e.set(rx, ry, rz); return _m.compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz)); };

const CL = {
  sand: col(0xb9a274), rock: col(0x6a5d53), rock2: col(0x8b7b69), dry: col(0x716a3a), grass: col(0x3b5127),
  forest: col(0x2c4422), city: col(0x34373a), white: col(0xd8d8d2), patch: col(0x3a3a3c), seam: col(0x1c1c1d),
  concrete: col(0x6a6863), rail: col(0x8d9196), post: col(0x5d6064), skirt: col(0x4b4946),
};

export function terrainH(side, d, s, P, T, ry, wx) {
  const D = ry - SEA_Y + 7;
  const n = fbm(wx * 0.011, s * 0.011, 4), n2 = fbm(wx * 0.06 + 9, s * 0.06, 2);
  const drop = side > 0 ? P.rDrop : P.lDrop, hill = side > 0 ? P.rHill : P.lHill, mt = side > 0 ? P.rMt : P.lMt;
  let h = mt * (58 * sm(1.5, 70, d) + 170 * sm(70, 560, d)) * (0.5 + 1.0 * n);
  h += hill * (9 * sm(3, 60, d) + 30 * sm(60, 420, d)) * (0.35 + 1.3 * n);
  h -= drop * D * lerp(sm(1.5, 36, d), 1, P.edge);
  h += drop * (1 - P.edge) * sm(3, 14, d) * (1 - sm(26, 50, d)) * (n2 - 0.45) * 7;
  h += T * 9.5 * (1 - sm(0, 26, d));
  h += (n2 - 0.5) * 1.6 * sm(0, 8, d) * (1 - P.city);
  return h;
}

class InstPool {
  constructor(scene, geo, mat, per, opts = {}) {
    this.per = per;
    const mesh = this.mesh = new THREE.InstancedMesh(geo, mat, per * NSLOT);
    mesh.frustumCulled = false; mesh.castShadow = !!opts.cast; mesh.receiveShadow = !!opts.receive;
    for (let i = 0; i < per * NSLOT; i++) { mesh.setMatrixAt(i, ZERO); if (opts.color) mesh.setColorAt(i, _c.setRGB(1, 1, 1)); }
    if (opts.order) mesh.renderOrder = opts.order;
    scene.add(mesh);
  }
  begin(slot) { this.base = slot * this.per; this.i = 0; }
  add(m, c) { if (this.i >= this.per) return; if (c) this.mesh.setColorAt(this.base + this.i, c); this.mesh.setMatrixAt(this.base + this.i++, m); }
  end() {
    for (; this.i < this.per; this.i++) this.mesh.setMatrixAt(this.base + this.i, ZERO);
    this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

// Additive point sprites for lamps and vehicle lights.
export class Glow {
  constructor(scene, n) {
    this.n = n;
    const g = this.geo = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float size; attribute vec3 color; varying vec3 vC; uniform float uScale;
        void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; float px=size*uScale/max(-mv.z,1.);
        vC=color*min(1.,px*px*.25); gl_PointSize=clamp(px,2.,220.); }`,
      fragmentShader: `varying vec3 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=pow(max(1.-d,0.),2.2); gl_FragColor=vec4(vC*a,1.); }`,
    });
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 5;
    scene.add(this.pts);
  }
  set(i, x, y, z, r, g, b, size) {
    const P = this.geo.attributes.position.array, C = this.geo.attributes.color.array;
    P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; C[i * 3] = r; C[i * 3 + 1] = g; C[i * 3 + 2] = b;
    this.geo.attributes.size.array[i] = size;
  }
  commit() { const a = this.geo.attributes; a.position.needsUpdate = a.color.needsUpdate = a.size.needsUpdate = true; }
}

function asphaltTex() {
  return canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = '#47474a'; g.fillRect(0, 0, w, h);
    const r = rng(7);
    for (let i = 0; i < 26; i++) {           // soft blotches
      const x = r() * w, y = r() * h, rad = 60 + r() * 160, gr = g.createRadialGradient(x, y, 0, x, y, rad);
      const d = r() < 0.5 ? '0,0,0' : '120,120,120';
      gr.addColorStop(0, `rgba(${d},0.10)`); gr.addColorStop(1, `rgba(${d},0)`);
      g.fillStyle = gr;
      for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) { g.setTransform(1, 0, 0, 1, ox, oy); g.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    for (const lane of [0.25, 0.75]) for (const off of [-0.115, 0.115]) {   // wheel tracks
      const x = (lane + off) * w, gr = g.createLinearGradient(x - 50, 0, x + 50, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, 'rgba(0,0,0,0.16)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x - 50, 0, 100, h);
    }
    const id = g.getImageData(0, 0, w, h), d = id.data;
    for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 34 + (r() < 0.02 ? 30 : 0); d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(id, 0, 0);
  }, { aniso: 16 });
}
function detailTex() {
  return canvasTex(512, 512, (g, w, h) => {
    const id = g.createImageData(w, h), d = id.data, r = rng(3);
    const tn = (x, y, f) => { const u = x / w, v = y / h, a = noise2(x / f, y / f), b = noise2((x - w) / f, y / f), c = noise2(x / f, (y - h) / f), e = noise2((x - w) / f, (y - h) / f); return lerp(lerp(a, b, u), lerp(c, e, u), v); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const n = 0.45 * tn(x, y, 60) + 0.3 * tn(x, y, 17) + 0.15 * tn(x, y, 5) + 0.1 * r();
      const veg = sm(0.5, 0.6, 0.6 * tn(x + 99, y + 31, 70) + 0.4 * tn(x + 5, y + 77, 13)), v = 105 + n * 170, i = (y * w + x) * 4;
      d[i] = v * lerp(1.04, 0.5, veg); d[i + 1] = v * lerp(1.0, 0.72, veg); d[i + 2] = v * lerp(0.92, 0.38, veg); d[i + 3] = 255;
    }
    g.putImageData(id, 0, 0);
  });
}
function windowTex(emissive) {
  return canvasTex(256, 256, (g, w, h) => {
    const r = rng(21);
    g.fillStyle = emissive ? '#000' : '#4a4f58'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const lit = r() < 0.3, warm = r();
      if (emissive) { if (!lit) continue; g.fillStyle = warm < 0.6 ? '#ffc27a' : warm < 0.85 ? '#fff0d0' : '#bfe0ff'; g.globalAlpha = 0.5 + r() * 0.5; }
      else g.fillStyle = lit ? '#6a7482' : '#1b222c';
      g.fillRect(x * 32 + 6, y * 32 + 8, 20, 15); g.globalAlpha = 1;
    }
  });
}
function tunnelTex() {
  return canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#15110c'; g.fillRect(0, 0, w, h);
    for (const [x0, flip] of [[0, false], [384, true]]) {
      const gr = g.createLinearGradient(flip ? x0 + 128 : x0, 0, flip ? x0 : x0 + 128, 0);
      gr.addColorStop(0, '#5a4630'); gr.addColorStop(0.08, '#d9b27a'); gr.addColorStop(0.5, '#c79a5e'); gr.addColorStop(0.56, '#3a2c1c'); gr.addColorStop(1, '#1c150e');
      g.fillStyle = gr; g.fillRect(x0, 0, 128, h);
    }
    g.fillStyle = 'rgba(0,0,0,0.28)';
    for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 3);
    g.fillStyle = 'rgba(255,170,60,0.9)'; g.fillRect(40, 100, 6, 40); g.fillRect(466, 100, 6, 40);
  });
}
function signTex(lines, arrows) {
  return canvasTex(512, 224, (g, w, h) => {
    g.fillStyle = '#0b6a3a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#f4f4f0'; g.lineWidth = 8; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = '#f4f4f0'; g.textBaseline = 'middle';
    g.font = '600 58px Arial, sans-serif';
    lines.forEach((t, i) => g.fillText(t, 34, 66 + i * 72));
    g.font = '700 70px Arial, sans-serif';
    for (let i = 0; i < arrows; i++) g.fillText('↓', w - 80 - i * 70, h - 62);
  }, { repeat: false });
}
function poolTex() {
  return canvasTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.22, 'rgba(255,255,255,0.5)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }, { repeat: false });
}

// ---- prop geometries (vertex-coloured) ----
function colorize(g, fn) {
  const P = g.attributes.position, c = new Float32Array(P.count * 3), k = new THREE.Color();
  for (let i = 0; i < P.count; i++) { fn(k, P.getX(i), P.getY(i), P.getZ(i)); c[i * 3] = k.r; c[i * 3 + 1] = k.g; c[i * 3 + 2] = k.b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
}
function blob(detail, sx, sy, sz, rough, seed) {
  const g = new THREE.IcosahedronGeometry(1, detail), P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const k = 1 + (fbm(x * 1.7 + seed, y * 1.7 + z * 1.3 + seed, 2) - 0.5) * rough;
    P.setXYZ(i, x * k * sx, y * k * sy, z * k * sz);
  }
  g.computeVertexNormals(); return g;
}
function treeConifer() {
  const tr = col(0x4a3423), g1 = col(0x1f3a1c), g2 = col(0x3b5a2a), parts = [];
  parts.push({ g: colorize(new THREE.CylinderGeometry(0.12, 0.2, 1.6, 6).translate(0, 0.8, 0), (k) => k.copy(tr)), m: 0 });
  for (let i = 0; i < 4; i++) {
    const r = 1.55 - i * 0.33, y = 1.2 + i * 1.25;
    parts.push({ g: colorize(new THREE.ConeGeometry(r, 2.3, 9, 1, true).translate(0, y + 1.1, 0), (k, x, yy) => k.copy(g1).lerp(g2, clamp((yy - y) / 2.3, 0, 1))), m: 0 });
  }
  return mergeGeoms(parts, true);
}
function treePine() {
  const tr = col(0x5a4330), g1 = col(0x2d4a22), g2 = col(0x6f8a3a), parts = [];
  parts.push({ g: colorize(new THREE.CylinderGeometry(0.13, 0.26, 4.4, 6).translate(0, 2.2, 0), (k) => k.copy(tr)), m: 0 });
  for (const [x, y, z, sx, sy, sd] of [[0, 5.4, 0, 2.2, 1.35, 4], [1.5, 4.9, 0.5, 1.5, 1.0, 9], [-1.3, 4.8, -0.6, 1.6, 1.05, 15], [0.2, 4.7, 1.4, 1.4, 0.9, 22], [-0.3, 4.9, -1.5, 1.3, 0.9, 27]])
    parts.push({ g: colorize(blob(1, sx, sy, sx, 0.5, sd).translate(x, y, z), (k, xx, yy) => k.copy(g1).lerp(g2, sm(y - sy * 0.6, y + sy, yy))), m: 0 });
  return mergeGeoms(parts, true);
}
function treeLeafy() {
  const tr = col(0x4b3a2a), g1 = col(0x25401f), g2 = col(0x5d7d34), parts = [];
  parts.push({ g: colorize(new THREE.CylinderGeometry(0.13, 0.22, 2.4, 6).translate(0, 1.2, 0), (k) => k.copy(tr)), m: 0 });
  parts.push({ g: colorize(blob(2, 1.9, 2.3, 1.9, 0.55, 14).translate(0, 4.0, 0), (k, x, y) => k.copy(g1).lerp(g2, sm(2.6, 6, y))), m: 0 });
  return mergeGeoms(parts, true);
}
function lampGeo() {
  const c = col(0x4f5357), parts = [{ g: new THREE.CylinderGeometry(0.09, 0.14, 10.4, 8).translate(0, 5.2, 0), m: 0, color: c }];
  for (const sx of [-1, 1]) {
    parts.push({ g: new THREE.BoxGeometry(2.7, 0.1, 0.1), m: 0, color: c, mat: mat4(sx * 1.3, 10.55, 0, 0, 0, sx * 0.12) });
    parts.push({ g: new THREE.BoxGeometry(0.9, 0.12, 0.34), m: 0, color: c, mat: mat4(sx * 2.75, 10.72, 0) });
  }
  return mergeGeoms(parts, true);
}
function buildingGeo(wx, floors, style) {
  const parts = [];
  const box = (w, h, d, x, y, z, ux, uy) => {
    const g = new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), U = g.attributes.uv;
    for (let i = 0; i < U.count; i++) { if (i >= 8 && i < 16) U.setXY(i, 0.01, 0.01); else U.setXY(i, U.getX(i) * ux, U.getY(i) * uy); }
    parts.push({ g, m: 0 });
  };
  box(1, 0.78, 1, 0, 0, 0, wx, floors * 0.78);
  if (style === 0) { box(0.72, 0.16, 0.72, 0, 0.78, 0, wx * 0.72, floors * 0.16); box(0.4, 0.06, 0.4, 0, 0.94, 0, wx * 0.4, floors * 0.06); }
  else if (style === 1) { box(0.86, 0.22, 0.6, 0.07, 0.78, -0.1, wx * 0.86, floors * 0.22); }
  else { box(1, 0.22, 0.55, 0, 0.78, 0.2, wx, floors * 0.22); }
  return mergeGeoms(parts);
}

export class World {
  constructor(scene, sky) {
    this.scene = scene; this.sky = sky;
    this.root = new THREE.Group(); scene.add(this.root);
    this.mats = {
      road: new THREE.MeshStandardMaterial({ map: asphaltTex(), roughness: 0.82, metalness: 0 }),
      marks: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }),
      terrain: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, map: detailTex() }),
      furn: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15, side: THREE.DoubleSide }),
      shell: new THREE.MeshBasicMaterial({ map: tunnelTex(), side: THREE.DoubleSide }),
      concrete: new THREE.MeshStandardMaterial({ color: 0x8a867f, roughness: 0.9 }),
      prop: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
      tlight: new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.3, 1.5) }),
      lampHead: new THREE.MeshBasicMaterial({ color: new THREE.Color(0, 0, 0) }),
      pool: new THREE.MeshBasicMaterial({ map: poolTex(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12, color: new THREE.Color(0, 0, 0) }),
      build: new THREE.MeshStandardMaterial({ map: windowTex(false), emissiveMap: windowTex(true), emissive: 0xffffff, emissiveIntensity: 0.1, roughness: 0.5, metalness: 0.2 }),
      cable: new THREE.LineBasicMaterial({ color: 0x4a4d52 }),
      box: new THREE.MeshStandardMaterial({ roughness: 0.85 }),
      sign: new THREE.MeshStandardMaterial({ color: 0x777c80, roughness: 0.6, metalness: 0.4 }),
    };
    this.mats.terrain.map.repeat.set(1, 1);
    const P = this.P = {
      conifer: new InstPool(scene, treeConifer(), this.mats.prop, 34, { cast: true }),
      pine: new InstPool(scene, treePine(), this.mats.prop, 22, { cast: true }),
      leafy: new InstPool(scene, treeLeafy(), this.mats.prop, 26, { cast: true }),
      bush: new InstPool(scene, colorize(blob(1, 1, 0.75, 1, 0.6, 31), (k, x, y) => k.copy(col(0x24381c)).lerp(col(0x55702f), sm(-0.4, 0.8, y))), this.mats.prop, 60, {}),
      rock: new InstPool(scene, colorize(blob(1, 1, 0.7, 1, 0.7, 2), (k, x, y) => k.copy(CL.rock).lerp(CL.rock2, sm(-0.3, 0.7, y))), this.mats.prop, 14, {}),
      lamp: new InstPool(scene, lampGeo(), this.mats.prop, 2, { cast: true }),
      lampHead: new InstPool(scene, mergeGeoms([-1, 1].map(sx => ({ g: new THREE.BoxGeometry(0.75, 0.05, 0.26).translate(sx * 2.75, 10.64, 0), m: 0 }))), this.mats.lampHead, 2, {}),
      pool: new InstPool(scene, new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.mats.pool, 2, { order: 2 }),
      tlight: new InstPool(scene, new THREE.BoxGeometry(0.45, 0.1, 3.2), this.mats.tlight, 32, {}),
      box: new InstPool(scene, new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), this.mats.box, 8, { color: true, cast: true }),
      b0: new InstPool(scene, buildingGeo(0.8, 5, 0), this.mats.build, 9, { color: true }),
      b1: new InstPool(scene, buildingGeo(1.2, 1.9, 1), this.mats.build, 9, { color: true }),
      b2: new InstPool(scene, buildingGeo(2.2, 1.0, 2), this.mats.build, 9, { color: true }),
    };
    this.lampGlow = new Glow(scene, NSLOT * 4);
    this.portalGeo = mergeGeoms([
      { g: new THREE.BoxGeometry(15, 15, 1.6).translate(TUN_UL - 7.5, 6.5, 0), m: 0 },
      { g: new THREE.BoxGeometry(15, 15, 1.6).translate(TUN_UR + 7.5, 6.5, 0), m: 0 },
      { g: new THREE.BoxGeometry(TUN_UR - TUN_UL, 7.2, 1.6).translate((TUN_UR + TUN_UL) / 2, TUN_H + 3.6, 0), m: 0 },
      { g: new THREE.BoxGeometry(0.9, TUN_H, 1.6).translate(-MEDIAN / 2, TUN_H / 2, 0), m: 0 },
    ]);
    this.signTexs = [signTex(['SOLVIK  12', 'HAMNEN'], 2), signTex(['KUSTVÄGEN', 'E99 NORR'], 3), signTex(['NORDHAVN  40', 'CENTRUM'], 2), signTex(['BERGSTUNNELN', 'FLYGPLATS'], 2)];
    this.gantries = [];
    for (let i = 0; i < 4; i++) this.gantries.push(this.makeGantry(i));
    this.slots = [];
    for (let i = 0; i < NSLOT; i++) this.slots.push(this.makeSlot(i));
    this.map = new Map();
  }

  makeGantry(i) {
    const g = new THREE.Group(), m = this.mats.sign;
    g.legL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 7.6, 0.35).translate(0, 3.8, 0), m);
    g.legR = new THREE.Mesh(g.legL.geometry, m);
    g.beam = new THREE.Mesh(new THREE.BoxGeometry(1, 0.5, 0.5).translate(0.5, 7.4, 0), m);
    g.signs = [0, 1].map(k => {
      const sm_ = new THREE.MeshStandardMaterial({ map: this.signTexs[(i + k) % 4], emissiveMap: this.signTexs[(i + k) % 4], emissive: 0xffffff, emissiveIntensity: 0.05, roughness: 0.6 });
      const s = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.8), sm_); s.position.y = 8.3; s.position.z = 0.3; g.add(s); return s;
    });
    g.add(g.legL, g.legR, g.beam); g.visible = false; g.traverse(o => { o.castShadow = true; });
    this.root.add(g); return g;
  }

  makeSlot(i) {
    const s = { i, ci: null };
    const geo = (nv, ni, colr, uv) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
      if (colr) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
      if (uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nv * 2), 2));
      g.setIndex(new THREE.BufferAttribute(new Uint16Array(ni), 1));
      return g;
    };
    const grid = (I, o, base, rows, cols, flip) => {
      for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
        const a = base + r * cols + c, b = a + 1, d = a + cols, e = d + 1;
        if (flip) { I[o++] = a; I[o++] = d; I[o++] = b; I[o++] = b; I[o++] = d; I[o++] = e; }
        else { I[o++] = a; I[o++] = b; I[o++] = d; I[o++] = b; I[o++] = e; I[o++] = d; }
      }
      return o;
    };
    const mesh = (g, m, shadowRecv, cast) => { const x = new THREE.Mesh(g, m); x.frustumCulled = false; x.receiveShadow = shadowRecv; x.castShadow = !!cast; x.visible = false; this.root.add(x); return x; };
    // road: 21 rows x 2
    let g = geo(42, 20 * 6, false, true); grid(g.index.array, 0, 0, 21, 2, false);
    for (let k = 0; k < 42; k++) g.attributes.normal.array[k * 3 + 1] = 1;
    s.road = mesh(g, this.mats.road, true);
    // marks: quads
    const NQ = 300; g = geo(NQ * 4, NQ * 6, true, false);
    for (let q = 0, I = g.index.array; q < NQ; q++) { const b = q * 4; I.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], q * 6); }
    for (let k = 0; k < NQ * 4; k++) g.attributes.normal.array[k * 3 + 1] = 1;
    s.marks = mesh(g, this.mats.marks, true);
    // terrain: 11 rows x (12 left + 12 right + 2 cap)
    const TC = NC * 2 + 2; g = geo(11 * TC, 10 * (NC - 1) * 12 + 10 * 6, true, true);
    {
      const I = g.index.array; let o = 0;
      for (let r = 0; r < 10; r++) {
        for (let side = 0; side < 2; side++) for (let c = 0; c < NC - 1; c++) {
          const a = r * TC + side * NC + c, b = a + 1, d = a + TC, e = d + 1;
          if (side === 0) { I[o++] = a; I[o++] = d; I[o++] = b; I[o++] = b; I[o++] = d; I[o++] = e; }
          else { I[o++] = a; I[o++] = b; I[o++] = d; I[o++] = b; I[o++] = e; I[o++] = d; }
        }
        const a = r * TC + NC * 2, b = a + 1, d = a + TC, e = d + 1;
        I[o++] = a; I[o++] = b; I[o++] = d; I[o++] = b; I[o++] = e; I[o++] = d;
      }
    }
    s.terrain = mesh(g, this.mats.terrain, true);
    // furniture strips + posts
    this.strips = [6, 5, 5, 2, 2];
    const sv = this.strips.reduce((a, b) => a + b, 0) * 21, sq = this.strips.reduce((a, b) => a + (b - 1), 0) * 20;
    g = geo(sv + 160, sq * 6 + 40 * 6, true, false);
    { let o = 0, base = 0; const I = g.index.array;
      for (const n of this.strips) { o = grid(I, o, base, 21, n, false); base += n * 21; }
      for (let q = 0; q < 40; q++) { const b = sv + q * 4; I.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], o); o += 6; } }
    s.furn = mesh(g, this.mats.furn, true, true);
    // tunnel shell: 11 rows x 4
    g = geo(44, 10 * 3 * 6, false, true); grid(g.index.array, 0, 0, 11, 4, false);
    s.shell = mesh(g, this.mats.shell, false);
    s.portals = [0, 1].map(() => { const p = mesh(this.portalGeo, this.mats.concrete, true, true); return p; });
    const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(48 * 6), 3));
    s.cables = new THREE.LineSegments(cg, this.mats.cable); s.cables.frustumCulled = false; s.cables.visible = false; this.root.add(s.cables);
    return s;
  }

  // Is the world point inside a building?
  hitsBuilding(x, y, z) {
    for (const s of this.slots) if (s.ci !== null && s.obst) for (const o of s.obst) if (y < o[4] && Math.abs(x - o[0]) < o[2] + 1 && Math.abs(z - o[1]) < o[3] + 1) return true;
    return false;
  }
  reset() { for (const s of this.slots) s.ci = null; this.map.clear(); for (const g of this.gantries) g.visible = false; }

  // Make sure every chunk around s exists. Returns true if something was built.
  update(s, budget = 1) {
    const c0 = Math.max(0, Math.floor(s / CHUNK) - BEHIND), c1 = Math.floor(s / CHUNK) + AHEAD;
    let built = 0;
    for (let ci = c0; ci <= c1 && built < budget; ci++) {
      if (this.map.has(ci)) continue;
      let slot = this.slots.find(x => x.ci === null) || this.slots.find(x => x.ci < c0 || x.ci > c1);
      if (!slot) break;
      if (slot.ci !== null) this.map.delete(slot.ci);
      this.build(slot, ci); this.map.set(ci, slot); built++;
    }
    return built > 0;
  }

  setNight(n, glowScale) {
    const m = this.mats;
    m.lampHead.color.setRGB(6 * n, 4.6 * n, 2.6 * n);
    m.pool.color.setRGB(0.34 * n, 0.23 * n, 0.12 * n);
    m.build.emissiveIntensity = 0.08 + 1.5 * n;
    for (const g of this.gantries) for (const s of g.signs) s.material.emissiveIntensity = 0.04 + 0.5 * n;
    this.lampGlow.pts.visible = n > 0.02; this.lampGlow.mat.uniforms.uScale.value = glowScale;
    this.night = n;
  }

  build(slot, ci) {
    slot.ci = ci; slot.obst = [];
    const s0 = ci * CHUNK, r = rng(ci * 7919 + 13), zone = zoneAt(s0 + 50), isTun = zone.type === 'tunnel', isBridge = zone.type === 'bridge';
    const Pz = {};
    for (const k of ['road', 'marks', 'terrain', 'furn']) { slot[k].position.z = -s0; slot[k].visible = true; }

    // ---- road ----
    { const P = slot.road.geometry.attributes.position.array, U = slot.road.geometry.attributes.uv.array;
      for (let i = 0; i <= 20; i++) {
        const s = s0 + i * 5, x = roadX(s), y = roadY(s), uL = U_LEFT - 0.6, uR = uRight(s) + 0.6;
        P.set([x + uL, y, -i * 5, x + uR, y, -i * 5], i * 6); U.set([uL / (LW * 2), s / (LW * 2), uR / (LW * 2), s / (LW * 2)], i * 4);
      }
      slot.road.geometry.attributes.position.needsUpdate = slot.road.geometry.attributes.uv.needsUpdate = true; }

    // ---- markings, patches ----
    { const g = slot.marks.geometry, P = g.attributes.position.array, C = g.attributes.color.array; let q = 0;
      const quad = (sA, sB, a0, a1, b0, b1, c, dy = 0.012) => {
        if (q >= 300) return;
        const xa = roadX(sA), ya = roadY(sA) + dy, xb = roadX(sB), yb = roadY(sB) + dy, o = q * 12;
        P.set([xa + a0, ya, -(sA - s0), xa + a1, ya, -(sA - s0), xb + b0, yb, -(sB - s0), xb + b1, yb, -(sB - s0)], o);
        for (let k = 0; k < 4; k++) { C[o + k * 3] = c.r; C[o + k * 3 + 1] = c.g; C[o + k * 3 + 2] = c.b; }
        q++;
      };
      for (let k = 0; k < 3; k++) {           // repaired patches and tar seams go under the paint
        const sa = s0 + r() * 80, len = 5 + r() * 16, lane = Math.floor(r() * 3), u = lane * LW + 0.3 + r() * 0.6, w = 1.2 + r() * 1.8;
        if (r() < 0.6) quad(sa, sa + len, u, u + w, u, u + w, CL.patch, 0.006);
        else quad(sa, sa + len * 2, u, u + 0.07, u + 0.1, u + 0.17, CL.seam, 0.006);
      }
      for (let i = 0; i < 20; i++) {
        const sa = s0 + i * 5, sb = sa + 5, wa = roadW(sa), wb = roadW(sb);
        quad(sa, sb, 0.1, 0.28, 0.1, 0.28, CL.white); quad(sa, sb, wa - 0.28, wa - 0.1, wb - 0.28, wb - 0.1, CL.white);
        quad(sa, sb, -MEDIAN - 0.28, -MEDIAN - 0.1, -MEDIAN - 0.28, -MEDIAN - 0.1, CL.white);
        quad(sa, sb, U_LEFT + 1.8, U_LEFT + 1.98, U_LEFT + 1.8, U_LEFT + 1.98, CL.white);
      }
      for (let sd = Math.ceil(s0 / 12) * 12; sd < s0 + CHUNK; sd += 12) {
        const nl = lanesAt(sd + 1.5);
        for (let k = 1; k < 5; k++) if (k < nl - 0.45) quad(sd, sd + 3, k * LW - 0.08, k * LW + 0.08, k * LW - 0.08, k * LW + 0.08, CL.white);
        for (let k = 1; k < 3; k++) { const u = -MEDIAN - k * LW; quad(sd, sd + 3, u - 0.08, u + 0.08, u - 0.08, u + 0.08, CL.white); }
      }
      g.setDrawRange(0, q * 6); g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true; }

    // ---- terrain ----
    { const g = slot.terrain.geometry, P = g.attributes.position.array, C = g.attributes.color.array, U = g.attributes.uv.array, TC = NC * 2 + 2, H = new Float32Array(NC);
      for (let i = 0; i <= 10; i++) {
        const s = s0 + i * 10, rx = roadX(s), ry = roadY(s), uL = U_LEFT - 0.6, uR = uRight(s) + 0.6, T = isTun ? 1 : 0;
        zoneParams(s, Pz);
        let capL = 0, capR = 0;
        for (let side = 0; side < 2; side++) {
          const sg = side ? 1 : -1;
          for (let c = 0; c < NC; c++) H[c] = terrainH(sg, DCOL[c], s, Pz, T, ry, rx + (side ? uR + DCOL[c] : uL - DCOL[c]));
          if (side) capR = H[0]; else capL = H[0];
          for (let c = 0; c < NC; c++) {
            const d = DCOL[c], wx = rx + (side ? uR + d : uL - d), y = ry + H[c], o = (i * TC + side * NC + c) * 3;
            P[o] = wx; P[o + 1] = y; P[o + 2] = -i * 10;
            U[o / 3 * 2] = wx / 52; U[o / 3 * 2 + 1] = s / 52;
            const c0 = Math.max(0, c - 1), c1 = Math.min(NC - 1, c + 1), slope = Math.abs(H[c1] - H[c0]) / (DCOL[c1] - DCOL[c0]);
            const n = fbm(wx * 0.03 + 40, s * 0.03, 2), tr = side ? Pz.rHill : Pz.lHill;
            _c.copy(CL.dry).lerp(CL.grass, clamp(Pz.trees * 0.7 + tr * 0.4 + (n - 0.5) * 0.9, 0, 1));
            _c.lerp(CL.forest, clamp(Pz.trees - 0.5, 0, 0.5) * n * 1.4);
            _c.lerp(n > 0.5 ? CL.rock2 : CL.rock, sm(0.45, 0.85, slope + (n - 0.5) * 0.3));
            _c.lerp(CL.rock2, sm(80, 170, H[c]) * 0.7);
            _c.lerp(CL.sand, sm(SEA_Y + 4.5, SEA_Y + 1.2, y) * (1 - Pz.edge));
            _c.lerp(CL.city, Pz.city * 0.9);
            if (T) _c.lerp(CL.rock, 0.6);
            const v = 0.8 + 0.4 * n;
            C[o] = _c.r * v; C[o + 1] = _c.g * v; C[o + 2] = _c.b * v;
          }
        }
        const o = (i * TC + NC * 2) * 3;
        if (isTun) { P.set([rx + uL, ry + capL, -i * 10, rx + uR, ry + capR, -i * 10], o); }
        else { P.set([rx, ry - 30, 0, rx, ry - 30, 0], o); }
        C.set([CL.rock.r, CL.rock.g, CL.rock.b, CL.rock.r, CL.rock.g, CL.rock.b], o);
      }
      g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = g.attributes.uv.needsUpdate = true;
      g.computeVertexNormals(); }

    // ---- barriers, rails, deck skirts ----
    { const g = slot.furn.geometry, P = g.attributes.position.array, C = g.attributes.color.array;
      const prof = [
        { u: () => -MEDIAN / 2, pts: [[-0.3, 0], [-0.13, 0.28], [-0.09, 0.86], [0.09, 0.86], [0.13, 0.28], [0.3, 0]], c: CL.concrete },
        { u: (s) => uRight(s), pts: [[0, 0.4], [-0.07, 0.5], [0, 0.58], [-0.07, 0.66], [0, 0.76]], c: CL.rail },
        { u: () => U_LEFT, pts: [[0, 0.4], [0.07, 0.5], [0, 0.58], [0.07, 0.66], [0, 0.76]], c: CL.rail },
        { u: (s) => uRight(s) + 0.6, pts: [[0, 0.02], [0, -4.5]], c: CL.skirt },
        { u: () => U_LEFT - 0.6, pts: [[0, 0.02], [0, -4.5]], c: CL.skirt },
      ];
      let base = 0;
      for (const pr of prof) {
        const n = pr.pts.length;
        for (let i = 0; i <= 20; i++) {
          const s = s0 + i * 5, x = roadX(s) + pr.u(s), y = roadY(s);
          for (let j = 0; j < n; j++) { const o = (base + i * n + j) * 3; P[o] = x + pr.pts[j][0]; P[o + 1] = y + pr.pts[j][1]; P[o + 2] = -i * 5; C[o] = pr.c.r; C[o + 1] = pr.c.g; C[o + 2] = pr.c.b; }
        }
        base += n * 21;
      }
      for (let k = 0; k < 40; k++) {
        const s = s0 + (k >> 1) * 5 + 2.5, right = k & 1, u = right ? uRight(s) + 0.04 : U_LEFT - 0.04, x = roadX(s) + u, y = roadY(s), o = (base + k * 4) * 3;
        P.set([x, y, -(s - s0) + 0.06, x, y, -(s - s0) - 0.06, x, y + 0.74, -(s - s0) + 0.06, x, y + 0.74, -(s - s0) - 0.06], o);
        for (let j = 0; j < 4; j++) { C[o + j * 3] = CL.post.r; C[o + j * 3 + 1] = CL.post.g; C[o + j * 3 + 2] = CL.post.b; }
      }
      g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true; g.computeVertexNormals(); }

    // ---- tunnel shell, portals, lights ----
    const P = this.P;
    slot.shell.visible = isTun; slot.portals[0].visible = slot.portals[1].visible = false;
    P.tlight.begin(slot.i);
    if (isTun) {
      const g = slot.shell.geometry, A = g.attributes.position.array, U = g.attributes.uv.array;
      slot.shell.position.z = -s0;
      for (let i = 0; i <= 10; i++) {
        const s = s0 + i * 10, x = roadX(s), y = roadY(s), o = i * 12;
        A.set([x + TUN_UL, y, -i * 10, x + TUN_UL, y + TUN_H, -i * 10, x + TUN_UR, y + TUN_H, -i * 10, x + TUN_UR, y, -i * 10], o);
        U.set([0.02, i, 0.25, i, 0.75, i, 0.98, i], i * 8);
      }
      g.attributes.position.needsUpdate = g.attributes.uv.needsUpdate = true;
      const place = (p, s) => { p.visible = true; p.position.set(roadX(s), roadY(s), -s); p.rotation.y = -Math.atan(roadDX(s)); };
      if (s0 === zone.start) place(slot.portals[0], s0 + 0.2);
      if (s0 + CHUNK === zone.end) place(slot.portals[1], s0 + CHUNK - 0.2);
      for (let k = 0; k < 8; k++) {
        const s = s0 + 6 + k * 12.5, x = roadX(s), y = roadY(s) + TUN_H - 0.12, ry = -Math.atan(roadDX(s));
        for (const u of [2.6, 8.5, -6.6, -12.4]) P.tlight.add(M(x + u, y, -s, ry));
      }
    }
    P.tlight.end();

    // ---- props ----
    const here = (s, side, d, out) => {
      zoneParams(s, Pz);
      const u = side > 0 ? uRight(s) + 0.6 + d : U_LEFT - 0.6 - d, rx = roadX(s), ry = roadY(s);
      out.x = rx + u; out.y = ry + terrainH(side, d, s, Pz, isTun ? 1 : 0, ry, rx + u); out.P = Pz; return out;
    };
    const o = {};
    P.conifer.begin(slot.i); P.pine.begin(slot.i); P.leafy.begin(slot.i); P.rock.begin(slot.i); P.bush.begin(slot.i);
    for (let k = 0; k < 60; k++) {
      const s = s0 + r() * CHUNK, side = r() < 0.5 ? -1 : 1, d = 2.5 + Math.pow(r(), 2) * 170, sc = 0.5 + r() * 1.5, rot = r() * 6.28;
      here(s, side, d, o);
      const drop = side > 0 ? o.P.rDrop : o.P.lDrop;
      if (o.y < SEA_Y + 2.5 || o.P.city > 0.5 || (drop > 0.5 && (o.P.edge > 0.3 || d > 22)) || (isTun && d < 28)) continue;
      P.bush.add(M(o.x, o.y - sc * 0.2, -s, rot, sc * (0.9 + r() * 0.8), sc * (0.6 + r() * 0.5), sc));
    }
    for (let k = 0; k < 90; k++) {
      const s = s0 + r() * CHUNK, side = r() < 0.5 ? -1 : 1, d = 7 + Math.pow(r(), 1.7) * 300, pick = r(), sc = 0.8 + r() * 0.9, rot = r() * 6.28;
      here(s, side, d, o);
      const drop = side > 0 ? o.P.rDrop : o.P.lDrop, hill = side > 0 ? o.P.rHill : o.P.lHill, mt = side > 0 ? o.P.rMt : o.P.lMt;
      if (o.y < SEA_Y + 3 || o.P.city > 0.5 || drop > 0.5) continue;
      if (pick > o.P.trees * (0.55 + 0.45 * noise2(o.x * 0.02, s * 0.02) * 2) * 0.9) continue;
      if (isTun && d < 30) continue;
      if (hill > 0.5) { if (r() < 0.62) P.conifer.add(M(o.x, o.y - 0.3, -s, rot, sc * 1.5, sc * (1.6 + r() * 0.7), sc * 1.5)); else P.leafy.add(M(o.x, o.y - 0.3, -s, rot, sc * 1.25)); }
      else if (mt > 0.4) { if (r() < 0.55) P.pine.add(M(o.x, o.y - 0.4, -s, rot, sc * 1.35)); else P.conifer.add(M(o.x, o.y - 0.3, -s, rot, sc * 1.3, sc * 1.9, sc * 1.3)); }
      else P.leafy.add(M(o.x, o.y - 0.3, -s, rot, sc));
    }
    for (let k = 0; k < 14; k++) {
      const s = s0 + r() * CHUNK, d = 2.5 + r() * 34, sc = 0.7 + r() * r() * 3.4, rot = r() * 6.28, side = r() < 0.75 ? 1 : -1;
      here(s, side, d, o);
      const drop = side > 0 ? o.P.rDrop : o.P.lDrop, mt = side > 0 ? o.P.rMt : o.P.lMt;
      if ((drop > 0.5 && o.P.edge < 0.4) || (mt > 0.6 && d < 20)) P.rock.add(M(o.x, o.y - sc * 0.15, -s, rot, sc * (0.8 + r() * 0.6), sc * (0.5 + r() * 0.5), sc));
    }
    P.conifer.end(); P.pine.end(); P.leafy.end(); P.rock.end(); P.bush.end();

    P.b0.begin(slot.i); P.b1.begin(slot.i); P.b2.begin(slot.i);
    for (let k = 0; k < 27; k++) {
      const s = s0 + r() * CHUNK, side = r() < 0.5 ? -1 : 1, d = 28 + Math.pow(r(), 1.4) * 520, kind = k % 3, rot = (r() - 0.5) * 0.3 - Math.atan(roadDX(s));
      here(s, side, d, o);
      if (o.P.city < 0.55 || o.y < SEA_Y + 2) continue;
      const near = sm(380, 40, d), tint = 0.4 + r() * 0.5;
      _c.setRGB(tint, tint * (0.95 + r() * 0.1), tint * (1.0 + r() * 0.15));
      if (kind === 0) { const w = 16 + r() * 12, h = (60 + r() * 120) * (0.45 + 0.55 * (1 - near)) + 20; P.b0.add(M(o.x, o.y - 2, -s, rot, w, h, w), _c); slot.obst.push([o.x, -s, w * 0.5, w * 0.5, o.y - 2 + h]); }
      else if (kind === 1) { const w = 22 + r() * 16, h = 26 + r() * 40; P.b1.add(M(o.x, o.y - 2, -s, rot, w, h, w * 0.8), _c); slot.obst.push([o.x, -s, w * 0.5, w * 0.4, o.y - 2 + h]); }
      else { const w = 34 + r() * 26, h = 14 + r() * 18, dp = 20 + r() * 12; P.b2.add(M(o.x, o.y - 2, -s, rot, w, h, dp), _c); slot.obst.push([o.x, -s, w * 0.5, dp * 0.5, o.y - 2 + h]); }
    }
    P.b0.end(); P.b1.end(); P.b2.end();

    // lamps along the central reservation
    P.lamp.begin(slot.i); P.lampHead.begin(slot.i); P.pool.begin(slot.i);
    for (let k = 0; k < 2; k++) {
      const s = s0 + 25 + k * 50, x = roadX(s) - MEDIAN / 2, y = roadY(s), ry = -Math.atan(roadDX(s)), gi = slot.i * 4 + k * 2;
      if (isTun) { this.lampGlow.set(gi, 0, -999, 0, 0, 0, 0, 0); this.lampGlow.set(gi + 1, 0, -999, 0, 0, 0, 0, 0); continue; }
      P.lamp.add(M(x, y + 0.6, -s, ry)); P.lampHead.add(M(x, y + 0.6, -s, ry)); P.pool.add(M(x + 0.6, y + 0.03, -s, ry, 40, 1, 34));
      this.lampGlow.set(gi, x - 2.75, y + 11.2, -s, 1.0, 0.72, 0.4, 2.6); this.lampGlow.set(gi + 1, x + 2.75, y + 11.2, -s, 1.0, 0.72, 0.4, 2.6);
    }
    P.lamp.end(); P.lampHead.end(); P.pool.end(); this.lampGlow.commit();

    // bridge piers, towers and stay cables
    P.box.begin(slot.i); slot.cables.visible = false;
    if (isBridge && s0 >= zone.start + 100 && s0 <= zone.end - 100) {
      const x = roadX(s0), y = roadY(s0), ry = -Math.atan(roadDX(s0)), wR = uRight(s0) + 0.6, wL = U_LEFT - 0.6, mid = (wR + wL) / 2;
      _c.setRGB(0.5, 0.49, 0.47);
      P.box.add(M(x + mid, SEA_Y - 8, -s0, ry, 9, y - SEA_Y + 8 - 4.4, 4), _c);
      if (ci % 3 === 0) {
        _c.setRGB(0.62, 0.61, 0.6);
        for (const u of [wL - 1.8, wR + 1.8]) P.box.add(M(x + u, SEA_Y - 8, -s0, ry, 2.6, y - SEA_Y + 8 + 52, 3.4), _c);
        P.box.add(M(x + mid, y + 46, -s0, ry, wR - wL + 3.6, 3, 2.6), _c);
        P.box.add(M(x + mid, y - 4.3, -s0, ry, wR - wL + 3.6, 2.4, 3.6), _c);
        const A = slot.cables.geometry.attributes.position.array; let q = 0;
        for (const u of [wL - 0.6, wR + 0.6]) for (const dir of [-1, 1]) for (let j = 1; j <= 12; j++) {
          const s = s0 + dir * j * 11.5, top = y + 50 - j * 1.2;
          A.set([x + u + (u < 0 ? -1.2 : 1.2), top, -s0, roadX(s) + (u < 0 ? U_LEFT - 0.6 : uRight(s) + 0.6), roadY(s) + 0.6, -s], q); q += 6;
        }
        slot.cables.geometry.attributes.position.needsUpdate = true; slot.cables.visible = true;
      }
    }
    P.box.end();

    // overhead sign gantry
    if (ci % 9 === 4 && !isTun && !isBridge && Math.abs(lanesAt(s0) - lanesAt(s0 + 5)) < 1e-4) {
      const g = this.gantries[Math.floor(ci / 9) % 4], w = uRight(s0) + 0.9;
      g.visible = true; g.position.set(roadX(s0), roadY(s0), -s0); g.rotation.y = -Math.atan(roadDX(s0));
      g.legL.position.x = -MEDIAN / 2; g.legR.position.x = w; g.beam.position.x = -MEDIAN / 2; g.beam.scale.x = w + MEDIAN / 2;
      g.signs[0].position.x = LW * 1.0; g.signs[1].position.x = roadW(s0) - LW * 1.0; g.ci = ci;
    }
  }
}
