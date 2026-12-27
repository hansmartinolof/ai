// Snow-laden spruces: placement below the treeline, instanced drawing in 256 m cells with two levels of detail,
// a spatial grid for collisions and a coarse density map so distant forest still reads on the terrain.
import * as THREE from './three.module.min.js';
import { WX, WZ, floorY, forestAt, vnoise, COURSE, courseX, JUMPS } from './heightfn.js';
import { heightAt, slopeAt, surfaceAt } from './terrain.js';
import { U, LIT_UNIFORMS, GLSL_COMMON, GLSL_SHADOW } from './gfx.js';
import { mergeGeoms, hash, clamp, lerp, sm, mat4 } from './util.js';

const TREE_VERT = /* glsl */`
varying vec3 vW, vN, vC;
void main(){
  mat4 m = modelMatrix * instanceMatrix;
  vec4 w = m * vec4(position, 1.);
  vW = w.xyz; vN = normalize(mat3(m) * normal); vC = color;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const TREE_FRAG = /* glsl */`
${GLSL_COMMON}
${GLSL_SHADOW}
uniform sampler2D uDetail;
varying vec3 vW, vN, vC;
void main(){
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW), L = uSunDir;
  float fol = vC.g * step(vC.r, 0.9), nz = texture(uDetail, vW.xz * 0.13 + vW.y * 0.09).b;
  // heavy snow pillows on the boughs, dark needles showing between them
  float sn = smoothstep(0.52, 0.6, N.y * 0.75 + (nz - 0.5) * 1.5 + 0.1 + vC.b * 0.1) * fol * step(0., float(gl_FrontFacing) - 0.5);
  float clump = step(0.3, vC.r) * step(vC.r, 0.7); sn = max(sn, clump);
  if (clump > 0.5) N = normalize(N + (texture(uDetail, vW.xz * 0.9 + vW.y * 0.7).rgb - 0.5) * 0.5);
  vec3 alb = mix(mix(vec3(0.05, 0.035, 0.025), mix(vec3(0.010, 0.026, 0.017), vec3(0.028, 0.06, 0.03), vC.b * nz * 1.6), fol * (1. - clump) + clump), vec3(0.93, 0.95, 0.98), sn);
  float ndl = dot(N, L), wrap = clamp((ndl + 0.3) / 1.3, 0., 1.);
  float mtn = mtnShadow(vW), sh = mtn; if (sh > 0.003) sh *= sunShadow(vW, N);
  float ao = screenAO() * mix(0.45, 1., vC.b);
  vec3 col = alb * (uSunCol * wrap * sh + ambientLight(N) * mix(vec3(1.), vec3(0.93, 0.98, 1.05), sn) * ao);
  col += uSunCol * vec3(1., 0.75, 0.5) * pow(max(dot(V, -L), 0.), 3.) * (0.22 * sn + 0.01 * fol) * mtn * (0.3 + 0.7 * sh);
  col += alb * headlight(vW, N, 0.3);
  gl_FragColor = vec4(applyFog(col, vW), 0.);
}`;
export const DEPTH_VERT = /* glsl */`
void main(){
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
  m = m * instanceMatrix;
  #endif
  gl_Position = projectionMatrix * viewMatrix * m * vec4(position, 1.);
}`;

// A snow-laden northern spruce, one unit tall: narrow, with drooping boughs in whorls and a heavy clump of snow
// lying on each bough. Vertex colour: r = trunk, r 0.5 = snow clump, g = foliage, b = height (lighter, less occluded).
function spruce(hi, detail = 2) {
  const parts = [], Yax = new THREE.Vector3(0, 1, 0), Zax = new THREE.Vector3(0, 0, 1);
  const M = (y, yaw, tilt = 0, sx = 1, sy = 1, sz = 1, d = 0, dy = 0) => new THREE.Matrix4().makeRotationAxis(Yax, yaw).multiply(new THREE.Matrix4().makeTranslation(d, y + dy, 0)).multiply(new THREE.Matrix4().makeRotationAxis(Zax, tilt)).multiply(new THREE.Matrix4().makeScale(sx, sy, sz));
  if (!hi) {
    for (let i = 0; i < 3; i++) {
      const f = i / 3, th = 0.5 * (1 - 0.3 * f), r = 0.17 * Math.pow(1 - f, 0.8) + 0.03, g = new THREE.ConeGeometry(r, th, 6, 1, true), P = g.attributes.position;
      for (let k = 0; k < P.count; k++) if (P.getY(k) < 0) { const j = 0.75 + 0.5 * hash(k * 17 + i * 31); P.setX(k, P.getX(k) * j); P.setZ(k, P.getZ(k) * j); }
      g.computeVertexNormals();
      parts.push({ g, m: 0, mat: M(0.03 + 0.3 * f + th / 2, i * 2.1), color: new THREE.Color(0, 1, 0.3 + 0.7 * f) });
    }
    return mergeGeoms(parts, true);
  }
  parts.push({ g: new THREE.CylinderGeometry(0.004, 0.016, 1, 5, 1, true), m: 0, mat: M(0.5, 0), color: new THREE.Color(1, 0, 0.3) });
  // dark core so the tree is not see-through between the boughs
  parts.push({ g: new THREE.ConeGeometry(0.075, 0.93, 7, 1, true), m: 0, mat: M(0.53, 0), color: new THREE.Color(0, 1, 0.12) });
  const W = detail > 1 ? 11 : 7, SW = detail > 1 ? 8 : 5, SH = detail > 1 ? 4 : 3;
  for (let i = 0; i < W; i++) {
    const f = i / (W - 1), y = 0.07 + 0.86 * Math.pow(f, 0.92), nb = (f > 0.75 ? 4 : 5) - (detail > 1 ? 0 : 1), R = 0.19 * Math.pow(1 - f, 0.75) + 0.022;
    for (let b = 0; b < nb; b++) {
      const h1 = hash(i * 53 + b * 17 + 3), h2 = hash(i * 29 + b * 71 + 11), yaw = (b + 0.5 * (i % 2) + 0.35 * (h1 - 0.5)) / nb * 6.283, L = R * (0.72 + 0.5 * h2), droop = 0.55 + 0.45 * (1 - f) + 0.25 * (h1 - 0.5);
      // bough: a drooping fan, widest two thirds out
      const g = new THREE.BufferGeometry(), yy = (d) => -droop * d + 0.35 * droop * d * d / L, w = L * 0.36;
      const pts = [[0, 0.01, 0], [0.4 * L, yy(0.4 * L), -w * 0.8], [0.4 * L, yy(0.4 * L) + 0.012, 0], [0.4 * L, yy(0.4 * L), w * 0.8], [0.8 * L, yy(0.8 * L), -w], [0.8 * L, yy(0.8 * L) + 0.012, 0], [0.8 * L, yy(0.8 * L), w], [L, yy(L) - 0.004, 0]];
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3)); g.setIndex([0, 2, 1, 0, 3, 2, 1, 2, 5, 1, 5, 4, 2, 3, 6, 2, 6, 5, 4, 5, 7, 5, 6, 7]); g.computeVertexNormals();
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(16), 2));
      parts.push({ g, m: 0, mat: M(y, yaw), color: new THREE.Color(0, 1, 0.2 + 0.8 * f) });
      // the snow lying on it: a lumpy pillow, thickest in the middle
      const sg = new THREE.SphereGeometry(1, SW, SH), P = sg.attributes.position;
      for (let k = 0; k < P.count; k++) { const j = 0.8 + 0.4 * hash(Math.round(P.getX(k) * 7) * 13 + Math.round(P.getY(k) * 5) * 7 + Math.round(P.getZ(k) * 7) * 3 + i * 5 + b); P.setXYZ(k, P.getX(k) * j, Math.max(P.getY(k), -0.35) * j, P.getZ(k) * j); }
      sg.computeVertexNormals();
      const big = (0.85 + 0.5 * h2) * (detail > 1 ? 1 : 1.25), dm = 0.58 * L;
      parts.push({ g: sg, m: 0, mat: M(y, yaw, -Math.atan(droop * 0.55), L * 0.46 * big, (L * 0.2 + 0.012) * big, w * 1.05 * big, dm, yy(dm) + L * 0.1), color: new THREE.Color(0.5, 1, 0.5 + 0.5 * f) });
    }
  }
  // snow cap on the leader
  const cap = new THREE.SphereGeometry(1, 6, 4);
  parts.push({ g: cap, m: 0, mat: M(0.965, 0, 0, 0.03, 0.05, 0.03), color: new THREE.Color(0.5, 1, 1) });
  return mergeGeoms(parts, true);
}

const MARK_VERT = /* glsl */`
varying vec3 vW, vN; varying float vY;
void main(){ vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(instanceMatrix) * normal); vY = position.y; gl_Position = projectionMatrix * viewMatrix * w; }`;
const MARK_FRAG = /* glsl */`
${GLSL_COMMON}
varying vec3 vW, vN; varying float vY;
void main(){ vec3 N = normalize(vN); vec3 alb = vY > 1.75 ? vec3(0.85, 0.05, 0.03) : vec3(0.75, 0.42, 0.2);
  vec3 col = alb * (uSunCol * max(dot(N, uSunDir), 0.) * 0.8 + ambientLight(N));
  gl_FragColor = vec4(applyFog(col, vW), 0.); }`;
export class Trees {
  // a pole with a red cross on top at every marker position
  markGeom(marks, detailTex) {
    const bx = (w, h, d, x, y, z, rz) => ({ g: new THREE.BoxGeometry(w, h, d), m: 0, mat: mat4(x, y, z, 0, 0, rz), color: new THREE.Color(1, 1, 1) });
    const g = mergeGeoms([bx(0.07, 2.3, 0.07, 0, 1.15, 0, 0), bx(0.09, 0.75, 0.03, 0, 2.15, 0, 0.785), bx(0.09, 0.75, 0.03, 0, 2.15, 0, -0.785)], true);
    const m = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({ vertexShader: MARK_VERT, fragmentShader: MARK_FRAG, uniforms: { ...LIT_UNIFORMS() } }), marks.length / 3);
    const M = new THREE.Matrix4(); for (let i = 0; i < marks.length / 3; i++) { M.makeTranslation(marks[i * 3], marks[i * 3 + 1] - 0.5, marks[i * 3 + 2]); m.setMatrixAt(i, M); }
    m.frustumCulled = false; this.group.add(m); this.marks = m;
  }
  constructor(Q, detailTex, spawn) {
    this.group = new THREE.Group();
    const CS = 256, cx = WX / CS, cz = WZ / CS, SP = Q.treeSpacing;
    const list = []; // x, y, z, height
    const fw = 256, fh = 768, fd = new Float32Array(fw * fh);
    for (let j = 0; j < WZ / SP; j++) for (let i = 0; i < WX / SP; i++) {
      const hsh = i * 7919 + j * 104729, x = (i + hash(hsh)) * SP, z = (j + hash(hsh + 1)) * SP;
      if (x < 40 || z < 40 || x > WX - 40 || z > WZ - 40) continue;
      const f = forestAt(x, z), r = hash(hsh + 2);
      if (r > f * 0.72 + 0.012 || f < 0.004 || surfaceAt(x, z)) continue;
      const y = heightAt(x, z), rel = y - floorY(z), tl = 170 + 110 * vnoise(x / 400 + 5, z / 400 + 9);
      if (rel > tl) continue;
      const k = sm(tl, tl - 80, rel); if (r > (f * 0.72 + 0.012) * k) continue;
      if (slopeAt(x, z) > 0.62) continue;
      if (Math.hypot(x - spawn.x, z - spawn.z) < 14) continue;
      const hgt = lerp(4.2, 11.5, k * (0.45 + 0.55 * hash(hsh + 3)));
      list.push(x, y - 0.25, z, hgt);
      fd[Math.min(fh - 1, Math.floor(z / WZ * fh)) * fw + Math.min(fw - 1, Math.floor(x / WX * fw))] += 0.34;
    }
    // obstacle trees standing in the route: singles to ride around and pairs to thread, closer together further down
    const marks = [];
    for (let z = COURSE.z0 - 110, k = 0; z > COURSE.z1; k++) {
      const prog = (COURSE.z0 - z) / (COURSE.z0 - COURSE.z1), cxz = courseX(z), nearJump = JUMPS.some(([zj]) => z - zj > -40 && z - zj < 22);
      if (!nearJump && !surfaceAt(cxz, z)) {
        const gate = k % 3 === 2, o = (hash(k * 37 + 5) * 2 - 1) * (COURSE.half - 3);
        for (const off of gate ? [o * 0.4 - 4.3, o * 0.4 + 4.3] : [o]) { const x = cxz + off; list.push(x, heightAt(x, z) - 0.25, z, 5 + 3.5 * hash(k * 91 + off)); }
      }
      z -= lerp(30, 15, prog) * (0.75 + 0.5 * hash(k * 13 + 1));
    }
    // the forest edge: trees stand close along both sides so the route reads as a cut through the woods
    for (let z = COURSE.z0 + 40, k = 0; z > COURSE.z1 - 40; z -= 4.5, k++) for (const sd of [-1, 1]) for (let r = 0; r < 2; r++) {
      const hh = k * 3 + (sd + 1) + r * 7919, x = courseX(z + (hash(hh) - 0.5) * 4) + sd * (COURSE.half + 2.5 + (r ? 5 + 16 * hash(hh + 1) : 3.5 * hash(hh + 1)));
      if (x < 40 || x > WX - 40 || surfaceAt(x, z)) continue;
      list.push(x, heightAt(x, z) - 0.25, z, r ? 6 + 5.5 * hash(hh + 2) : 4.5 + 4.5 * hash(hh + 2));
    }
    // trail markers along both edges, like a marked sled trail
    for (let z = COURSE.z0; z > COURSE.z1; z -= 45) for (const sd of [-1, 1]) { const x = courseX(z) + sd * (COURSE.half + 0.6); marks.push(x, heightAt(x, z), z); }
    this.markGeom(marks, detailTex);
    const n = this.count = list.length / 4;
    this.x = new Float32Array(n); this.z = new Float32Array(n); this.h = new Float32Array(n); this.y = new Float32Array(n);
    this.grid = new Map(); this.GS = 16;
    const cells = new Map(), M = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < n; i++) {
      const x = this.x[i] = list[i * 4], z = this.z[i] = list[i * 4 + 2], h = this.h[i] = list[i * 4 + 3]; this.y[i] = list[i * 4 + 1];
      const gk = Math.floor(x / this.GS) * 4096 + Math.floor(z / this.GS); let g = this.grid.get(gk); if (!g) this.grid.set(gk, g = []); g.push(i);
      const ck = Math.floor(x / CS) + Math.floor(z / CS) * cx; let c = cells.get(ck); if (!c) cells.set(ck, c = []); c.push(i);
    }
    const blur = new Uint8Array(fw * fh);
    for (let j = 1; j < fh - 1; j++) for (let i = 1; i < fw - 1; i++) { const o = j * fw + i; blur[o] = Math.min(255, 255 * (fd[o] * 0.4 + (fd[o - 1] + fd[o + 1] + fd[o - fw] + fd[o + fw]) * 0.15)); }
    this.forestTex = new THREE.DataTexture(blur, fw, fh, THREE.RedFormat); this.forestTex.minFilter = this.forestTex.magFilter = THREE.LinearFilter; this.forestTex.needsUpdate = true;
    const gHi = spruce(true, Q.treeDetail), gMid = Q.treeDetail > 1 ? spruce(true, 1) : gHi, gLo = spruce(false);
    const mat = this.material = new THREE.ShaderMaterial({ vertexShader: TREE_VERT, fragmentShader: TREE_FRAG, uniforms: { ...LIT_UNIFORMS(), uDetail: { value: detailTex } }, vertexColors: true, side: THREE.DoubleSide, defines: { SH_TAPS: Q.shTaps } });
    this.cells = [];
    for (const [ck, ids] of cells) {
      const hi = new THREE.InstancedMesh(gHi, mat, ids.length), lo = new THREE.InstancedMesh(gLo, mat, ids.length), mid = new THREE.InstancedMesh(gMid, mat, ids.length);
      ids.forEach((id, k) => {
        const h = this.h[id], w = h * (0.55 + 0.3 * hash(id * 13 + 5));
        q.setFromAxisAngle(Y, hash(id * 7 + 1) * 6.283); p.set(this.x[id], this.y[id], this.z[id]); s.set(w, h, w);
        hi.setMatrixAt(k, M.compose(p, q, s));
      });
      lo.instanceMatrix = mid.instanceMatrix = hi.instanceMatrix; hi.instanceMatrix.needsUpdate = true;
      hi.computeBoundingSphere(); lo.boundingSphere = mid.boundingSphere = hi.boundingSphere; lo.boundingBox = mid.boundingBox = hi.boundingBox;
      hi.layers.enable(1); lo.layers.enable(1); mid.layers.enable(1); hi.visible = lo.visible = mid.visible = false;
      hi.matrixAutoUpdate = lo.matrixAutoUpdate = mid.matrixAutoUpdate = false;
      this.group.add(hi, lo, mid);
      this.cells.push({ hi, lo, mid, x: ((ck % cx) + 0.5) * CS, z: (Math.floor(ck / cx) + 0.5) * CS });
    }
    this.hiDist = Q.treeHi; this.midDist = Q.treeMid; this.far = Q.treeFar;
  }
  updateLOD(camX, camZ) {
    for (const c of this.cells) {
      const d = Math.hypot(c.x - camX, c.z - camZ) - 180;
      c.hi.visible = d < this.hiDist; c.mid.visible = !c.hi.visible && d < this.midDist; c.lo.visible = !c.hi.visible && !c.mid.visible && d < this.far;
    }
  }
  // Calls fn(index, dx, dz, dist) for trees within r of (x, z).
  near(x, z, r, fn) {
    const G = this.GS, x0 = Math.floor((x - r) / G), x1 = Math.floor((x + r) / G), z0 = Math.floor((z - r) / G), z1 = Math.floor((z + r) / G);
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
      const g = this.grid.get(i * 4096 + j); if (!g) continue;
      for (const id of g) { const dx = x - this.x[id], dz = z - this.z[id], d = Math.hypot(dx, dz); if (d < r) fn(id, dx, dz, d); }
    }
  }
}
