// Snow effects: the persistent track height field, lit particles (roost, spray, powder clouds, spindrift) and falling flakes.
import * as THREE from './three.module.min.js';
import { U, pick, fsPass, fsMaterial } from './gfx.js';
import { heightAt, normalAt } from './terrain.js';
import { WIND } from './heightfn.js';
import { clamp } from './util.js';

// ---------------------------------------------------------------- tracks
const STAMP_VERT = 'attribute vec4 aSeg; attribute vec4 aPar; varying vec2 vP; varying vec4 vSeg, vPar; void main(){ vP = uv; vSeg = aSeg; vPar = aPar; gl_Position = vec4(position.xy, 0., 1.); }';
const STAMP_FRAG = /* glsl */`
varying vec2 vP; varying vec4 vSeg, vPar; // par: half width, depth, rim height, softness
void main(){
  vec2 a = vSeg.xy, ab = vSeg.zw - a, ap = vP - a;
  float t = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-6), 0., 1.), d = length(ap - ab * t), w = vPar.x;
  float dep = vPar.y * (1. - smoothstep(w * vPar.w, w, d));
  float rim = vPar.z * smoothstep(w * 0.85, w * 1.2, d) * (1. - smoothstep(w * 1.3, w * 2.1, d));
  // negative depth marks broken ice: a hole of open water
  gl_FragColor = vPar.y < 0. ? vec4(0., 0., 1. - smoothstep(w * 0.6, w, d), 0.) : vec4(dep, rim, 0., 0.);
}`;
const SHIFT_FRAG = /* glsl */`
uniform sampler2D uSrc; uniform ivec2 uOff; uniform int uSize;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy) + uOff; gl_FragColor = (p.x < 0 || p.y < 0 || p.x >= uSize || p.y >= uSize) ? vec4(0.) : texelFetch(uSrc, p, 0); }`;

export class Tracks {
  constructor(renderer, Q, terrain) {
    this.r = renderer; this.terrain = terrain;
    const n = this.n = Q.trackRes; this.texel = 0.125; this.world = n * this.texel;
    const mk = () => new THREE.WebGLRenderTarget(n, n, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.a = mk(); this.b = mk();
    this.ox = 0; this.oz = 0; this.inited = false;
    this.shift = fsMaterial(SHIFT_FRAG, { uSrc: { value: null }, uOff: { value: new THREE.Vector2() }, uSize: { value: n } });
    const MAX = this.MAX = 96, g = this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX * 4 * 3); this.uv = new Float32Array(MAX * 4 * 2); this.seg = new Float32Array(MAX * 4 * 4); this.par = new Float32Array(MAX * 4 * 4);
    const idx = new Uint16Array(MAX * 6); for (let i = 0; i < MAX; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
    for (const [name, arr, sz] of [['position', this.pos, 3], ['uv', this.uv, 2], ['aSeg', this.seg, 4], ['aPar', this.par, 4]]) { const at = new THREE.BufferAttribute(arr, sz); at.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, at); }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: STAMP_VERT, fragmentShader: STAMP_FRAG, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }));
    this.mesh.frustumCulled = false; this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.count = 0;
    this.sync();
  }
  sync() { const t = this.terrain.track; t.uTrack.value = this.a.texture; t.uTrackRect.value.set(this.ox, this.oz, this.world, 0); t.uTrackTexel.value = this.texel; }
  // Keep the window centred on the sled; shift by whole texels so nothing is resampled.
  center(x, z) {
    const cx = this.ox + this.world / 2, cz = this.oz + this.world / 2, lim = this.world * 0.09;
    if (this.inited && Math.abs(x - cx) < lim && Math.abs(z - cz) < lim) return;
    const nox = Math.round((x - this.world / 2) / this.texel) * this.texel, noz = Math.round((z - this.world / 2) / this.texel) * this.texel;
    const r = this.r;
    if (!this.inited) { r.setRenderTarget(this.a); r.setClearColor(0, 0); r.clear(); this.inited = true; }
    else {
      this.shift.uniforms.uSrc.value = this.a.texture; this.shift.uniforms.uOff.value.set(Math.round((nox - this.ox) / this.texel), Math.round((noz - this.oz) / this.texel));
      fsPass(r, this.shift, this.b); const t = this.a; this.a = this.b; this.b = t;
    }
    this.ox = nox; this.oz = noz; this.sync();
  }
  // Press a groove from (ax,az) to (bx,bz): w half width, depth, rim height; soft = where the wall starts (0..1 of w).
  stamp(ax, az, bx, bz, w, depth, rim, soft = 0.55) {
    if (this.count >= this.MAX) return;
    const i = this.count++, pad = w * 2.2, x0 = Math.min(ax, bx) - pad, x1 = Math.max(ax, bx) + pad, z0 = Math.min(az, bz) - pad, z1 = Math.max(az, bz) + pad;
    const c = [[x0, z0], [x1, z0], [x0, z1], [x1, z1]];
    for (let k = 0; k < 4; k++) {
      const o = i * 4 + k;
      this.pos[o * 3] = (c[k][0] - this.ox) / this.world * 2 - 1; this.pos[o * 3 + 1] = (c[k][1] - this.oz) / this.world * 2 - 1; this.pos[o * 3 + 2] = 0;
      this.uv[o * 2] = c[k][0]; this.uv[o * 2 + 1] = c[k][1];
      this.seg.set([ax, az, bx, bz], o * 4); this.par.set([w, depth, rim, soft], o * 4);
    }
  }
  flush() {
    if (!this.count) return;
    const g = this.geo; for (const n of ['position', 'uv', 'aSeg', 'aPar']) g.attributes[n].needsUpdate = true;
    g.setDrawRange(0, this.count * 6);
    const r = this.r, ac = r.autoClear; r.autoClear = false; r.setRenderTarget(this.a); r.render(this.mesh, this.cam); r.autoClear = ac;
    this.count = 0;
  }
}

// ---------------------------------------------------------------- particles
const LIGHT_VS = /* glsl */`
uniform vec3 uSunDir, uSunCol; uniform float uGlowLine; uniform sampler2D uEnv, uMtn, uSh1, uSh2; uniform vec2 uWorldInv; uniform mat4 uShMat1, uShMat2; uniform float uShRange;
uniform vec3 uHeadPos, uHeadDir, uHeadCol;
vec2 eqUV(vec3 d){ return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1., 1.)) * 0.31830989 + 0.5); }
float shadowAt(vec3 wp){
  float sh = texture(uMtn, wp.xz * uWorldInv).r * smoothstep(uGlowLine, uGlowLine + 140., wp.y);
  vec3 s1 = (uShMat1 * vec4(wp, 1.)).xyz; vec2 e = abs(s1.xy - 0.5);
  if (max(e.x, e.y) < 0.48) { float o = 0.004, a = 0.; for (int i = 0; i < 4; i++) { vec2 d = vec2(float(i & 1) - 0.5, float(i >> 1) - 0.5) * o; a += step(s1.z - 1.5 / uShRange, texture(uSh1, s1.xy + d).r); } sh *= 0.25 * a; }
  else { vec3 s2 = (uShMat2 * vec4(wp, 1.)).xyz; e = abs(s2.xy - 0.5); if (max(e.x, e.y) < 0.48) sh *= step(s2.z - 3. / uShRange, texture(uSh2, s2.xy).r) * 0.7 + 0.3; }
  return sh;
}
vec3 headAt(vec3 wp){
  vec3 d = wp - uHeadPos; float dist = length(d); float cone = smoothstep(0.5, 0.93, dot(d / max(dist, 1e-3), uHeadDir));
  return uHeadCol * cone * cone / (1. + dist * dist * 0.006) * smoothstep(110., 60., dist);
}`;
const PART_VERT = /* glsl */`
${LIGHT_VS}
attribute vec4 aP, aC;
varying vec2 vUv; varying vec3 vLit, vAmb, vSunV; varying vec3 vK;
void main(){
  vec3 wp = aP.xyz; vec4 mv = viewMatrix * vec4(wp, 1.);
  float c = cos(aC.y), s = sin(aC.y); vec2 q = mat2(c, -s, s, c) * position.xy;
  mv.xy += q * aP.w; gl_Position = projectionMatrix * mv;
  vUv = position.xy; vK = vec3(aC.x * smoothstep(0.9, 4.5, -mv.z - aP.w * 0.5), aC.z, aC.w);
  vec3 toCam = normalize(cameraPosition - wp); float mu = max(dot(-toCam, uSunDir), 0.);
  float sh = shadowAt(wp);
  // snow dust scatters forward: it lights up when the sun is behind it
  vLit = uSunCol * sh * (0.38 + 1.6 * pow(mu, 4.) + 5. * pow(mu, 28.)) + headAt(wp) * 0.9;
  vAmb = textureLod(uEnv, eqUV(vec3(0., 1., 0.)), 5.3).rgb * 1.25 + textureLod(uEnv, eqUV(vec3(0., -1., 0.)), 5.3).rgb * 0.7;
  vSunV = (viewMatrix * vec4(uSunDir, 0.)).xyz;
}`;
const PART_FRAG = /* glsl */`
uniform sampler2D uDetail;
varying vec2 vUv; varying vec3 vLit, vAmb, vSunV; varying vec3 vK;
void main(){
  float d = length(vUv); if (d > 1.) discard;
  float n = texture(uDetail, vUv * (0.16 + 0.1 * vK.z) + vK.y * vec2(7.3, 3.1)).b;
  float a = smoothstep(1., 0.15, d) * clamp(0.25 + 1.5 * n - d * 0.5, 0., 1.4) * vK.x;
  a = clamp(a, 0., 0.96);
  vec3 nrm = normalize(vec3(vUv, sqrt(max(1. - d * d, 0.)) + 0.3));
  float ndl = dot(nrm, vSunV) * 0.5 + 0.5;
  vec3 col = 0.95 * (vLit * (0.35 + 0.85 * ndl) + vAmb * (0.85 + 0.3 * nrm.y));
  gl_FragColor = vec4(col * a, a);
}`;

export class Particles {
  constructor(Q, detailTex) {
    const N = this.N = Q.particles; this.n = 0; this.tick = 0;
    this.p = new Float32Array(N * 3); this.v = new Float32Array(N * 3); this.life = new Float32Array(N); this.max = new Float32Array(N);
    this.size = new Float32Array(N); this.grow = new Float32Array(N); this.alpha = new Float32Array(N); this.kind = new Uint8Array(N); this.seed = new Float32Array(N);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 2, 1, 3]);
    this.aP = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); this.aC = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4);
    this.aP.setUsage(THREE.DynamicDrawUsage); this.aC.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aP', this.aP); g.setAttribute('aC', this.aC);
    g.instanceCount = 0; this.geo = g;
    const premult = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor, transparent: true, depthWrite: false };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: PART_VERT, fragmentShader: PART_FRAG, ...premult,
      uniforms: { ...pick('uSunDir', 'uSunCol', 'uGlowLine', 'uEnv', 'uMtn', 'uSh1', 'uSh2', 'uWorldInv', 'uShMat1', 'uShMat2', 'uShRange', 'uHeadPos', 'uHeadDir', 'uHeadCol'), uDetail: { value: detailTex } } }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 100;
    this.premult = premult;
  }
  // kind 0: floating dust, 1: thrown chunks, 2: ground-hugging drift
  spawn(kind, x, y, z, vx, vy, vz, size, life, alpha, grow) {
    let i = this.n;
    if (i >= this.N) { i = (Math.random() * this.N) | 0; if (this.life[i] / this.max[i] < 0.5 && kind !== 1) return; } else this.n++;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z; this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.life[i] = 0; this.max[i] = life; this.size[i] = size; this.grow[i] = grow; this.alpha[i] = alpha; this.kind[i] = kind; this.seed[i] = Math.random();
  }
  update(dt, wind) {
    const { p, v, life, max, size, grow, alpha, kind, seed } = this, P = this.aP.array, C = this.aC.array;
    let n = this.n, o = 0;
    for (let i = 0; i < n; i++) {
      life[i] += dt;
      if (life[i] >= max[i]) { // remove: move last into this slot
        n--; if (i < n) { p.copyWithin(i * 3, n * 3, n * 3 + 3); v.copyWithin(i * 3, n * 3, n * 3 + 3); life[i] = life[n]; max[i] = max[n]; size[i] = size[n]; grow[i] = grow[n]; alpha[i] = alpha[n]; kind[i] = kind[n]; seed[i] = seed[n]; i--; }
        continue;
      }
      const k = kind[i], i3 = i * 3, t = life[i] / max[i];
      const drag = k === 1 ? 0.7 : 2.0, gr = k === 1 ? -7.5 : k === 2 ? -0.4 : -0.9, wf = k === 1 ? 0.2 : 1;
      const f = Math.exp(-drag * dt);
      v[i3] = (v[i3] - wind.x * wf) * f + wind.x * wf; v[i3 + 1] = v[i3 + 1] * f + gr * dt; v[i3 + 2] = (v[i3 + 2] - wind.z * wf) * f + wind.z * wf;
      p[i3] += v[i3] * dt; p[i3 + 1] += v[i3 + 1] * dt; p[i3 + 2] += v[i3 + 2] * dt;
      if (k && ((i + this.tick) & 3) === 0) {
        const h = heightAt(p[i3], p[i3 + 2]);
        if (k === 2) { if (p[i3 + 1] < h + 0.15) { p[i3 + 1] = h + 0.15; v[i3 + 1] = Math.max(v[i3 + 1], 0.2); } else if (p[i3 + 1] > h + 1.6) v[i3 + 1] -= 2 * dt * 4; }
        else if (p[i3 + 1] < h - 0.05 && life[i] > 0.12) { kind[i] = 0; v[i3] *= 0.25; v[i3 + 2] *= 0.25; v[i3 + 1] = 0.4; max[i] = Math.min(max[i], life[i] + 0.5); grow[i] = 2.5; }
      }
      const fadeIn = Math.min(1, life[i] / 0.07), a = alpha[i] * fadeIn * Math.pow(1 - t, k === 1 ? 0.6 : 1.4);
      const o4 = o * 4; P[o4] = p[i3]; P[o4 + 1] = p[i3 + 1]; P[o4 + 2] = p[i3 + 2]; P[o4 + 3] = size[i] * (1 + grow[i] * (k === 1 ? t : Math.sqrt(t)));
      C[o4] = a; C[o4 + 1] = seed[i] * 6.28 + life[i] * (seed[i] - 0.5) * 1.5; C[o4 + 2] = seed[i]; C[o4 + 3] = k === 1 ? 1 : 0; o++;
    }
    this.n = n; this.tick = (this.tick | 0) + 1;
    this.geo.instanceCount = o; this.aP.needsUpdate = true; this.aC.needsUpdate = true;
  }
  // ------- emitters -------
  burst(x, y, z, n, speed, up, size, life, alpha, inherit) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, r = Math.sqrt(Math.random()), sp = speed * (0.4 + 0.8 * Math.random());
      this.spawn(Math.random() < 0.25 ? 1 : 0, x + Math.cos(a) * r * 0.7, y + Math.random() * 0.3, z + Math.sin(a) * r * 0.7,
        Math.cos(a) * sp + (inherit ? inherit.x : 0), up * (0.3 + Math.random()) + (inherit ? inherit.y * 0.2 : 0), Math.sin(a) * sp + (inherit ? inherit.z : 0),
        size * (0.5 + Math.random()), life * (0.6 + 0.8 * Math.random()), alpha * (0.5 + 0.5 * Math.random()), 2.2 + 2 * Math.random());
    }
  }
}

const rnd = (a = 1) => (Math.random() - 0.5) * 2 * a;
const _n = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Vector3();
// Everything the sled throws up, driven by the physics state.
export function emitSled(ps, s, dt, Q) {
  const X = s.X, Y = s.Y, Z = s.Z, v = s.vel, k = Q.partScale;
  const sp = s.speed, slip = Math.abs(s.slip), onT = s.loadT > 150;
  // roost off the back of the track
  if (onT) {
    const power = Math.min(slip, 26) * 0.9 + sp * 0.25, n = power * (0.55 + s.powder) * 60 * dt * k * 0.62 * (s.surf ? 0.25 : 1);
    _p.copy(s.pos).addScaledVector(Z, -1.55).addScaledVector(Y, -0.42);
    const back = clamp(s.vt * 0.3 + slip * 0.32, 0, 13), up = 1.2 + slip * 0.24 + sp * 0.05;
    for (let i = 0, m = Math.floor(n + Math.random()); i < m; i++) {
      const chunk = Math.random() < 0.3, sd = rnd(0.2);
      ps.spawn(chunk ? 1 : 0, _p.x + X.x * sd + rnd(0.1), _p.y + rnd(0.08), _p.z + X.z * sd + rnd(0.1),
        v.x * 0.55 - Z.x * back * (0.4 + Math.random()) + X.x * rnd(1.4), v.y * 0.4 + up * (0.4 + Math.random() * 1.1), v.z * 0.55 - Z.z * back * (0.4 + Math.random()) + X.z * rnd(1.4),
        chunk ? 0.05 + Math.random() * 0.07 : 0.22 + Math.random() * 0.25, chunk ? 0.6 + Math.random() * 0.6 : 0.9 + Math.random() * 1.3, chunk ? 0.9 : 0.16 + Math.random() * 0.12, chunk ? 0.5 : 2.2 + Math.random() * 2.2);
    }
  }
  // the sled floats through deep powder like a boat: a bow wave off each ski and a plume of fine dust that hangs behind
  if (sp > 4 && !s.surf && s.loadS + s.loadT > 300) {
    const amt = Math.min(sp, 26) * (0.35 + s.powder) * 60 * dt * k;
    for (let side = -1; side <= 1; side += 2) for (let j = 0, m = Math.floor(amt * 0.11 + Math.random()); j < m; j++) {
      _p.copy(s.pos).addScaledVector(Z, 1.0 + Math.random() * 0.6).addScaledVector(X, side * (0.45 + Math.random() * 0.2)).addScaledVector(Y, -0.4);
      const out = (1.5 + Math.random() * 2.5 + sp * 0.07) * side;
      ps.spawn(Math.random() < 0.25 ? 1 : 0, _p.x, _p.y, _p.z, v.x * 0.7 + X.x * out, 1.4 + Math.random() * 2.2 + sp * 0.05, v.z * 0.7 + X.z * out, 0.24 + Math.random() * 0.28, 0.7 + Math.random() * 0.8, 0.2 + Math.random() * 0.14, 2.6 + Math.random() * 2);
    }
    for (let j = 0, m = Math.floor(amt * 0.035 + Math.random()); j < m; j++) {
      _p.copy(s.pos).addScaledVector(Z, -1.8 - Math.random()).addScaledVector(Y, 0.1 + Math.random() * 0.5);
      ps.spawn(0, _p.x + rnd(0.5), _p.y, _p.z + rnd(0.5), v.x * 0.25 + rnd(0.8), 0.5 + Math.random() * 1.2, v.z * 0.25 + rnd(0.8), 0.7 + Math.random() * 0.6, 3 + Math.random() * 2.5, 0.05 + Math.random() * 0.035, 3.5 + Math.random() * 2.5);
    }
  }
  // skimming open water throws a rooster tail of spray
  if (s.surf === 3 && sp > 5 && !s.sinking) for (let j = 0, m = Math.floor(sp * 0.5 * 60 * dt * k + Math.random()); j < m; j++) {
    _p.copy(s.pos).addScaledVector(Z, -1.2 + Math.random() * 2.2).addScaledVector(X, rnd(0.5)).addScaledVector(Y, -0.45);
    ps.spawn(Math.random() < 0.5 ? 1 : 0, _p.x, _p.y, _p.z, v.x * 0.45 + X.x * rnd(3), 2 + Math.random() * 3.5, v.z * 0.45 + X.z * rnd(3), 0.12 + Math.random() * 0.16, 0.5 + Math.random() * 0.6, 0.3, 2.2);
  }
  // skis and track ploughing: bow spray, and a wall of snow off the outside edge in a carve
  for (let i = 0; i < 6; i++) {
    const c = s.c[i]; if (!c.on || sp < 2.5 || s.surf) continue;
    const lat = c.vlat, side = Math.abs(lat), isSki = i < 2;
    let n = (isSki ? sp * c.sink * 3.2 : 0) + clamp(side - 1.2, 0, 9) * (isSki ? 5 : 8) * (0.4 + c.sink * 2);
    n *= 60 * dt * k * 0.22;
    const dir = lat > 0 ? 1 : -1;
    for (let j = 0, m = Math.floor(n + Math.random()); j < m; j++) {
      const out = isSki && side < 1.5 ? (i === 0 ? 1 : -1) : dir, th = side > 1.5 ? side * 0.75 : sp * 0.12;
      ps.spawn(Math.random() < 0.2 ? 1 : 0, c.p.x + rnd(0.15), c.p.y + 0.05 + Math.random() * 0.15, c.p.z + rnd(0.15),
        v.x * 0.6 + X.x * out * th * (0.5 + Math.random()), 0.7 + Math.random() * (1.2 + side * 0.35), v.z * 0.6 + X.z * out * th * (0.5 + Math.random()),
        0.18 + Math.random() * 0.22, 0.7 + Math.random() * 0.9, 0.14 + Math.random() * 0.1, 2.5 + Math.random() * 2);
    }
  }
  // nose under: powder rolls over the hood and into the rider's face
  if (s.nose > -0.12 && sp > 3.5 && !s.surf) {
    const n = clamp((s.nose + 0.12) * 3.2, 0, 1.6) * sp * 0.5 * 60 * dt * k * 0.4;
    _p.copy(s.pos).addScaledVector(Z, 1.25).addScaledVector(Y, 0.0);
    for (let j = 0, m = Math.floor(n + Math.random()); j < m; j++)
      ps.spawn(0, _p.x + X.x * rnd(0.4), _p.y + Math.random() * 0.25, _p.z + X.z * rnd(0.4), v.x * 0.8 + X.x * rnd(1.6), v.y * 0.5 + 1.2 + Math.random() * 2.4, v.z * 0.8 + X.z * rnd(1.6),
        0.3 + Math.random() * 0.3, 0.7 + Math.random() * 0.8, 0.3 + Math.random() * 0.25, 3 + Math.random() * 2);
  }
  // steep slope: small sluffs run downhill from the sled
  if (onT && sp > 2 && Math.random() < 14 * dt * k) {
    normalAt(s.pos.x, s.pos.z, _n, 1.5);
    if (_n.y < 0.84) {
      const sx = s.pos.x + rnd(2.5), sz = s.pos.z + rnd(2.5), sy = heightAt(sx, sz) + 0.2;
      for (let j = 0; j < 4; j++) ps.spawn(2, sx + rnd(0.8), sy, sz + rnd(0.8), _n.x * (5 + Math.random() * 5), 0.3, _n.z * (5 + Math.random() * 5), 0.35 + Math.random() * 0.4, 1.6 + Math.random() * 1.6, 0.28, 3);
    }
  }
}
// Wind-blown snow skimming exposed ground near the camera.
export function emitAmbient(ps, cam, fwd, dt, Q, strength) {
  const tries = Math.floor(10 * strength * Q.partScale + Math.random());
  for (let t = 0; t < tries; t++) {
    const d = 6 + Math.random() * 70, a = rnd(1.0), x = cam.x + (fwd.x * Math.cos(a) - fwd.z * Math.sin(a)) * d, z = cam.z + (fwd.z * Math.cos(a) + fwd.x * Math.sin(a)) * d;
    const h = heightAt(x, z), up = heightAt(x - WIND[0] * 5, z - WIND[1] * 5), dn = heightAt(x + WIND[0] * 5, z + WIND[1] * 5);
    const crest = h - (up + dn) / 2; if (crest < 0.12) continue; // only where the wind accelerates over a rise
    const sp = 5 + Math.random() * 5;
    for (let j = 0; j < 3; j++) ps.spawn(2, x + rnd(1.5), h + 0.15 + Math.random() * 0.4, z + rnd(1.5), WIND[0] * sp + rnd(0.8), 0.3 + Math.random() * 0.8, WIND[1] * sp + rnd(0.8), 0.4 + Math.random() * 0.5, 1.5 + Math.random() * 2, 0.16 + Math.random() * 0.12, 3.5);
  }
}
export function emitTree(ps, trees, id, strength) {
  const x = trees.x[id], z = trees.z[id], y = trees.y[id], h = trees.h[id], n = Math.floor(14 + 30 * strength);
  for (let i = 0; i < n; i++) {
    const f = 0.25 + Math.random() * 0.7, r = (1 - f) * h * 0.14 + 0.2, a = Math.random() * 6.283;
    ps.spawn(Math.random() < 0.35 ? 1 : 0, x + Math.cos(a) * r, y + f * h, z + Math.sin(a) * r, rnd(0.7), -0.5 - Math.random() * 2, rnd(0.7), 0.3 + Math.random() * 0.45, 1.2 + Math.random() * 1.6, 0.4, 2.5);
  }
}

// ---------------------------------------------------------------- falling snow
const FLAKE_VERT = /* glsl */`
${LIGHT_VS}
attribute vec3 aSeed; uniform float uTime, uBox, uPx, uAmount; uniform vec3 uWindVec;
varying vec2 vUv; varying vec3 vCol; varying float vA;
void main(){
  float fall = 0.9 + aSeed.x * 0.7;
  vec3 w0 = aSeed * uBox + vec3(uWindVec.x * 1.6, -fall, uWindVec.z * 1.6) * uTime + vec3(sin(uTime * 0.8 + aSeed.y * 40.), 0., cos(uTime * 0.7 + aSeed.z * 40.)) * 0.25;
  vec3 rel = mod(w0 - cameraPosition + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 wp = cameraPosition + rel; vec4 mv = viewMatrix * vec4(wp, 1.);
  float dist = -mv.z, sz = 0.011 + 0.012 * aSeed.y, px = clamp(sz * uPx / max(dist, 0.3), 1.25, 5.);
  mv.xy += position.xy * px * max(dist, 0.3) / uPx;
  gl_Position = projectionMatrix * mv; vUv = position.xy;
  if (aSeed.z > uAmount) gl_Position = vec4(2., 2., 2., 1.);
  vec3 toCam = normalize(cameraPosition - wp); float mu = max(dot(-toCam, uSunDir), 0.);
  // crystals tumble: each one flashes now and then
  float tw = pow(0.5 + 0.5 * sin(uTime * (3. + aSeed.x * 9.) + aSeed.y * 90.), 6.);
  vec3 lit = uSunCol * shadowAt(wp) * (0.3 + 0.8 * pow(mu, 3.) + 1.4 * tw * (0.2 + mu)) + headAt(wp) * 2.2 + textureLod(uEnv, eqUV(vec3(0., 1., 0.)), 5.3).rgb;
  vCol = lit; vA = min(1., sz * uPx / max(dist, 0.3) / 1.25) * smoothstep(uBox * 0.5, uBox * 0.3, length(rel)) * smoothstep(0.8, 3., dist);
}`;
const FLAKE_FRAG = 'varying vec2 vUv; varying vec3 vCol; varying float vA; void main(){ float a = smoothstep(1., 0.2, length(vUv)) * 0.8 * vA; gl_FragColor = vec4(vCol * a, a * 0.5); }';
export class Flakes {
  constructor(Q, premult) {
    const N = Q.flakes, g = new THREE.InstancedBufferGeometry(), seed = new Float32Array(N * 3);
    for (let i = 0; i < N * 3; i++) seed[i] = Math.random();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 2, 1, 3]);
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 3)); g.instanceCount = N;
    this.u = { ...pick('uSunDir', 'uSunCol', 'uGlowLine', 'uEnv', 'uMtn', 'uSh1', 'uSh2', 'uWorldInv', 'uShMat1', 'uShMat2', 'uShRange', 'uHeadPos', 'uHeadDir', 'uHeadCol', 'uTime', 'uWindVec'),
      uBox: { value: 36 }, uPx: { value: 1000 }, uAmount: { value: 0.6 } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: FLAKE_VERT, fragmentShader: FLAKE_FRAG, uniforms: this.u, ...premult }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 101;
  }
}
