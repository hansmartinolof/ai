// Snow-laden spruces: placement below the treeline, instanced drawing in 256 m cells with two levels of detail,
// a spatial grid for collisions and a coarse density map so distant forest still reads on the terrain.
import * as THREE from './three.module.min.js';
import { WX, WZ, floorY, forestAt, vnoise } from './heightfn.js';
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
  float fol = vC.g, nz = texture(uDetail, vW.xz * 0.13 + vW.y * 0.09).b;
  // heavy snow pillows on the boughs, dark needles showing between them
  float sn = smoothstep(0.52, 0.6, N.y * 0.75 + (nz - 0.5) * 1.5 + 0.1 + vC.b * 0.1) * fol * step(0., float(gl_FrontFacing) - 0.5);
  vec3 alb = mix(mix(vec3(0.05, 0.035, 0.025), mix(vec3(0.010, 0.026, 0.017), vec3(0.028, 0.06, 0.03), vC.b * nz * 1.6), fol), vec3(0.93, 0.95, 0.98), sn);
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

function spruce(hi) {
  const parts = [], tiers = hi ? 7 : 2, seg = hi ? 9 : 5;
  if (hi) parts.push({ g: new THREE.CylinderGeometry(0.008, 0.02, 0.5, 5, 1, true), m: 0, mat: mat4(0, 0.25, 0), color: new THREE.Color(1, 0, 0.3) });
  for (let i = 0; i < tiers; i++) {
    const f = i / tiers, th = (hi ? 0.3 : 0.62) * (1 - 0.45 * f), r = 0.2 * Math.pow(1 - f, 0.85) + 0.025, yb = 0.035 + 0.9 * f * (hi ? 1 : 0.62);
    const g = new THREE.ConeGeometry(r, th, seg, 2, true), P = g.attributes.position;
    for (let k = 0; k < P.count; k++) {
      const y = P.getY(k); if (y > th * 0.49) continue;
      const a = Math.atan2(P.getZ(k), P.getX(k)), j = 0.8 + 0.4 * hash(Math.round(a * 20) + i * 131 + (y < 0 ? 0 : 57));
      P.setX(k, P.getX(k) * j); P.setZ(k, P.getZ(k) * j); P.setY(k, y - (y < 0 ? 0.25 * th * (j - 0.8) : 0));
    }
    g.computeVertexNormals();
    parts.push({ g, m: 0, mat: mat4(0, yb + th / 2, 0, 0, i * 2.4, 0), color: new THREE.Color(0, 1, 0.25 + 0.75 * f) });
  }
  return mergeGeoms(parts, true);
}

export class Trees {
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
      if (Math.hypot(x - spawn.x, z - spawn.z) < 22) continue;
      const hgt = lerp(4.2, 11.5, k * (0.45 + 0.55 * hash(hsh + 3)));
      list.push(x, y - 0.25, z, hgt);
      fd[Math.min(fh - 1, Math.floor(z / WZ * fh)) * fw + Math.min(fw - 1, Math.floor(x / WX * fw))] += 0.34;
    }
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
    const gHi = spruce(true), gLo = spruce(false);
    const mat = this.material = new THREE.ShaderMaterial({ vertexShader: TREE_VERT, fragmentShader: TREE_FRAG, uniforms: { ...LIT_UNIFORMS(), uDetail: { value: detailTex } }, vertexColors: true, side: THREE.DoubleSide, defines: { SH_TAPS: Q.shTaps } });
    this.cells = [];
    for (const [ck, ids] of cells) {
      const hi = new THREE.InstancedMesh(gHi, mat, ids.length), lo = new THREE.InstancedMesh(gLo, mat, ids.length);
      ids.forEach((id, k) => {
        const h = this.h[id], w = h * (0.55 + 0.3 * hash(id * 13 + 5));
        q.setFromAxisAngle(Y, hash(id * 7 + 1) * 6.283); p.set(this.x[id], this.y[id], this.z[id]); s.set(w, h, w);
        hi.setMatrixAt(k, M.compose(p, q, s));
      });
      lo.instanceMatrix = hi.instanceMatrix; hi.instanceMatrix.needsUpdate = true;
      hi.computeBoundingSphere(); lo.boundingSphere = hi.boundingSphere; lo.boundingBox = hi.boundingBox;
      hi.layers.enable(1); lo.layers.enable(1); hi.visible = lo.visible = false;
      hi.matrixAutoUpdate = lo.matrixAutoUpdate = false;
      this.group.add(hi, lo);
      this.cells.push({ hi, lo, x: ((ck % cx) + 0.5) * CS, z: (Math.floor(ck / cx) + 0.5) * CS });
    }
    this.hiDist = Q.treeHi; this.far = Q.treeFar;
  }
  updateLOD(camX, camZ) {
    for (const c of this.cells) {
      const d = Math.hypot(c.x - camX, c.z - camZ) - 180;
      c.hi.visible = d < this.hiDist; c.lo.visible = !c.hi.visible && d < this.far;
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
