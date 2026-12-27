// HDR pipeline: scene target with depth, GTAO (feeds next frame's ambient light), bloom on truly bright pixels,
// sun shafts, ACES tone mapping and the final grade.
import * as THREE from './three.module.min.js';
import { U, fsPass, fsMaterial } from './gfx.js';

const AO_FRAG = /* glsl */`
uniform sampler2D uDepth; uniform mat4 uProj, uProjInv; uniform vec2 uRes; uniform float uRadius;
varying vec2 vUv;
vec3 vpos(vec2 uv){ float d = texture(uDepth, uv).r; vec4 p = uProjInv * vec4(uv * 2. - 1., d * 2. - 1., 1.); return p.xyz / p.w; }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  float d0 = texture(uDepth, vUv).r;
  if (d0 >= 0.99999) { gl_FragColor = vec4(1.); return; }
  vec3 P = vpos(vUv); vec2 px = 1. / uRes;
  vec3 dx1 = vpos(vUv + vec2(px.x, 0.)) - P, dx2 = P - vpos(vUv - vec2(px.x, 0.)), dy1 = vpos(vUv + vec2(0., px.y)) - P, dy2 = P - vpos(vUv - vec2(0., px.y));
  vec3 dx = abs(dx1.z) < abs(dx2.z) ? dx1 : dx2, dy = abs(dy1.z) < abs(dy2.z) ? dy1 : dy2;
  vec3 N = normalize(cross(dx, dy)), V = normalize(-P);
  float rad = uRadius * (1. + -P.z * 0.02), rpx = rad * uProj[1][1] * 0.5 / -P.z; // in uv units
  rpx = min(rpx, 0.12);
  if (rpx * uRes.y < 1.5) { gl_FragColor = vec4(1.); return; }
  float n0 = ign(gl_FragCoord.xy), n1 = ign(gl_FragCoord.yx + 17.);
  float vis = 0.;
  for (int s = 0; s < SLICES; s++) {
    float phi = (float(s) + n0) * 3.14159265 / float(SLICES); vec2 dir = vec2(cos(phi), sin(phi));
    vec3 dv = vec3(dir, 0.), ax = normalize(cross(dv, V)), pn = N - ax * dot(N, ax); float pl = length(pn) + 1e-5;
    vec3 tg = cross(V, ax);
    float n = atan(dot(pn, tg), dot(pn, V)); // signed angle of projected normal in the slice
    float h1 = -1.5708, h2 = 1.5708; // horizons, measured from V
    float c1 = -1., c2 = -1.;
    for (int i = 1; i <= STEPS; i++) {
      float t = (float(i) - 0.5 + n1 * 0.5) / float(STEPS); t *= t;
      vec2 o = dir * rpx * t * vec2(uRes.y / uRes.x, 1.);
      vec3 s1 = vpos(vUv + o) - P, s2 = vpos(vUv - o) - P;
      float l1 = length(s1), l2 = length(s2);
      float f1 = clamp(1. - l1 / (rad * 1.6), 0., 1.), f2 = clamp(1. - l2 / (rad * 1.6), 0., 1.);
      // ignore what barely rises above the surface: gentle hollows and the facets of the snow mesh are not occluders
      f1 *= smoothstep(0.1, 0.24, dot(s1 / l1, N)); f2 *= smoothstep(0.1, 0.24, dot(s2 / l2, N));
      c1 = max(c1, mix(-1., dot(s1 / l1, V), f1)); c2 = max(c2, mix(-1., dot(s2 / l2, V), f2));
    }
    h1 = n + max(-acos(clamp(c2, -1., 1.)) - n, -1.5708); h2 = n + min(acos(clamp(c1, -1., 1.)) - n, 1.5708);
    vis += pl * 0.25 * (-cos(2. * h1 - n) + cos(n) + 2. * h1 * sin(n) - cos(2. * h2 - n) + cos(n) + 2. * h2 * sin(n));
  }
  gl_FragColor = vec4(clamp(vis / float(SLICES), 0., 1.));
}`;
const AO_BLUR = /* glsl */`
uniform sampler2D uAOraw, uDepth; uniform vec2 uRes; varying vec2 vUv;
void main(){
  float d0 = texture(uDepth, vUv).r, s = 0., w = 0.; float z0 = 1. / (1.0001 - d0);
  for (int j = -2; j < 2; j++) for (int i = -2; i < 2; i++) {
    vec2 uv = vUv + (vec2(float(i), float(j)) + 0.5) / uRes;
    float z = 1. / (1.0001 - texture(uDepth, uv).r), k = 1. / (1. + abs(z - z0) / z0 * 60.);
    s += texture(uAOraw, uv).r * k; w += k;
  }
  float ao = s / max(w, 1e-4);
  gl_FragColor = vec4(pow(ao, 1.5));
}`;
const DOWN = /* glsl */`
uniform sampler2D uTex; uniform vec2 uPx; uniform float uThresh; varying vec2 vUv;
vec3 pre(vec3 c){ if (uThresh <= 0.) return c; float l = max(max(c.r, c.g), c.b); return c * max(l - uThresh, 0.) / max(l, 1e-4) / (1. + l * 0.02); }
void main(){
  vec3 c = pre(texture(uTex, vUv).rgb) * 4.;
  c += pre(texture(uTex, vUv + uPx * vec2(-1, -1)).rgb) + pre(texture(uTex, vUv + uPx * vec2(1, -1)).rgb) + pre(texture(uTex, vUv + uPx * vec2(-1, 1)).rgb) + pre(texture(uTex, vUv + uPx * vec2(1, 1)).rgb);
  gl_FragColor = vec4(c / 8., 1.);
}`;
const UP = /* glsl */`
uniform sampler2D uTex; uniform vec2 uPx; varying vec2 vUv;
void main(){
  vec3 c = texture(uTex, vUv + uPx * vec2(-1, -1)).rgb + texture(uTex, vUv + uPx * vec2(1, -1)).rgb + texture(uTex, vUv + uPx * vec2(-1, 1)).rgb + texture(uTex, vUv + uPx * vec2(1, 1)).rgb;
  gl_FragColor = vec4(c * 0.25, 1.);
}`;
// Sun shafts: mask of visible sky near the sun (dimmed by snow dust in front of it), smeared away from the sun.
const RAY_MASK = /* glsl */`
uniform sampler2D uTex, uDepth; uniform vec2 uSun; uniform float uAspect; varying vec2 vUv;
void main(){
  float d = texture(uDepth, vUv).r; vec4 c = texture(uTex, vUv);
  vec2 q = (vUv - uSun) * vec2(uAspect, 1.);
  float glow = 1. / (1. + dot(q, q) * 14.);
  float sky = step(0.99999, d) * (1. - c.a * 0.75);
  gl_FragColor = vec4(min(c.rgb, vec3(6.)) * sky * glow, 1.);
}`;
const RAY_BLUR = /* glsl */`
uniform sampler2D uTex; uniform vec2 uSun; uniform float uLen; varying vec2 vUv;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  vec2 d = (uSun - vUv) * uLen / 10.; vec3 c = vec3(0.); float j = ign(gl_FragCoord.xy);
  for (int i = 0; i < 10; i++) c += texture(uTex, vUv + d * (float(i) + j)).rgb * (1. - float(i) / 12.);
  gl_FragColor = vec4(c / 7., 1.);
}`;
const COMPOSITE = /* glsl */`
uniform sampler2D uTex, uBloom, uRays; uniform float uExposure, uBloomK, uRayK, uTime, uNight, uVig, uOpaque; uniform vec2 uRes;
varying vec2 vUv;
vec3 aces(vec3 x){ // Stephen Hill's fit, with the input/output matrices
  x = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * x;
  vec3 a = x * (x + 0.0245786) - 0.000090537, b = x * (0.983729 * x + 0.4329510) + 0.238081; x = a / b;
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * x, 0., 1.);
}
void main(){
  vec3 c = texture(uTex, vUv).rgb;
  c += texture(uBloom, vUv).rgb * uBloomK + texture(uRays, vUv).rgb * uRayK;
  c *= uExposure;
  c = aces(c);
  // grade: warm highlights against cool shadows, lifted blacks, a little extra colour, soft vignette
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= mix(vec3(0.975, 1.0, 1.045), vec3(1.03, 1.0, 0.965), smoothstep(0.08, 0.75, l));
  // real winter light is nearly white: hold the colour back by day, keep it for dusk and night
  c = mix(vec3(l), c, 0.8 + 0.3 * uNight);
  c = c * 0.972 + vec3(0.012, 0.015, 0.022);
  vec2 q = vUv - 0.5; c *= 1. - uVig * smoothstep(0.25, 0.95, dot(q, q) * 2.);
  c = pow(max(c, 0.), vec3(1. / 2.2));
  c += (fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61., vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.;
  // alpha carries luma for FXAA; straight to the screen it must be opaque
  gl_FragColor = vec4(c, mix(dot(c, vec3(0.299, 0.587, 0.114)), 1., uOpaque));
}`;
const FXAA = /* glsl */`
uniform sampler2D uTex; uniform vec2 uPx; varying vec2 vUv;
void main(){
  vec4 m = texture(uTex, vUv); float lM = m.a;
  float lN = textureOffset(uTex, vUv, ivec2(0, 1)).a, lS = textureOffset(uTex, vUv, ivec2(0, -1)).a, lE = textureOffset(uTex, vUv, ivec2(1, 0)).a, lW = textureOffset(uTex, vUv, ivec2(-1, 0)).a;
  float mx = max(max(lN, lS), max(lE, max(lW, lM))), mn = min(min(lN, lS), min(lE, min(lW, lM))), range = mx - mn;
  if (range < max(0.04, mx * 0.12)) { gl_FragColor = vec4(m.rgb, 1.); return; }
  float lNW = textureOffset(uTex, vUv, ivec2(-1, 1)).a, lNE = textureOffset(uTex, vUv, ivec2(1, 1)).a, lSW = textureOffset(uTex, vUv, ivec2(-1, -1)).a, lSE = textureOffset(uTex, vUv, ivec2(1, -1)).a;
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float red = max((lNW + lNE + lSW + lSE) * 0.03125, 1. / 128.), rc = 1. / (min(abs(dir.x), abs(dir.y)) + red);
  dir = clamp(dir * rc, -8., 8.) * uPx;
  vec3 a = 0.5 * (texture(uTex, vUv + dir * (1. / 3. - 0.5)).rgb + texture(uTex, vUv + dir * (2. / 3. - 0.5)).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture(uTex, vUv - dir * 0.5).rgb + texture(uTex, vUv + dir * 0.5).rgb);
  float lb = dot(b, vec3(0.299, 0.587, 0.114));
  gl_FragColor = vec4((lb < mn || lb > mx) ? a : b, 1.);
}`;

export class Post {
  constructor(renderer, Q) {
    this.r = renderer; this.Q = Q;
    this.ao = fsMaterial(AO_FRAG, { uDepth: { value: null }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2() }, uRadius: { value: 1.3 } }, { defines: { SLICES: Q.tier > 1 ? 3 : 2, STEPS: Q.tier > 1 ? 5 : 4 } });
    this.aoBlur = fsMaterial(AO_BLUR, { uAOraw: { value: null }, uDepth: { value: null }, uRes: { value: new THREE.Vector2() } });
    this.down = fsMaterial(DOWN, { uTex: { value: null }, uPx: { value: new THREE.Vector2() }, uThresh: { value: 0 } });
    this.up = fsMaterial(UP, { uTex: { value: null }, uPx: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.rayMask = fsMaterial(RAY_MASK, { uTex: { value: null }, uDepth: { value: null }, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1 } });
    this.rayBlur = fsMaterial(RAY_BLUR, { uTex: { value: null }, uSun: this.rayMask.uniforms.uSun, uLen: { value: 0.5 } });
    this.comp = fsMaterial(COMPOSITE, { uTex: { value: null }, uBloom: { value: null }, uRays: { value: null }, uExposure: { value: 1 }, uBloomK: { value: 0.5 }, uRayK: { value: 0 }, uTime: U.uTime, uNight: { value: 0 }, uVig: { value: 0.3 }, uOpaque: { value: 0 }, uRes: { value: new THREE.Vector2() } });
    this.fxaa = fsMaterial(FXAA, { uTex: { value: null }, uPx: { value: new THREE.Vector2() } });
    this.white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); this.white.needsUpdate = true;
    U.uAO.value = this.white;
    this.sunScreen = new THREE.Vector3(); this.w = 0; this.h = 0;
  }
  setSize(w, h) {
    w = Math.max(64, Math.round(w)); h = Math.max(64, Math.round(h));
    if (w === this.w && h === this.h) return; this.w = w; this.h = h;
    const hdr = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    for (const t of this.targets || []) t.dispose();
    this.scene = new THREE.WebGLRenderTarget(w, h, { ...hdr, depthBuffer: true });
    this.scene.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType); this.scene.depthTexture.minFilter = this.scene.depthTexture.magFilter = THREE.NearestFilter;
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    this.aoRaw = new THREE.WebGLRenderTarget(hw, hh, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.aoRT = new THREE.WebGLRenderTarget(hw, hh, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.bl = []; let bw = hw, bh = hh;
    for (let i = 0; i < 6 && bw > 8 && bh > 8; i++) { this.bl.push(new THREE.WebGLRenderTarget(bw, bh, hdr)); bw = Math.ceil(bw / 2); bh = Math.ceil(bh / 2); }
    const qw = Math.ceil(w / 4), qh = Math.ceil(h / 4);
    this.rayA = new THREE.WebGLRenderTarget(qw, qh, hdr); this.rayB = new THREE.WebGLRenderTarget(qw, qh, hdr);
    this.ldr = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.targets = [this.scene, this.aoRaw, this.aoRT, ...this.bl, this.rayA, this.rayB, this.ldr];
    U.uInvRes.value.set(1 / w, 1 / h); U.uAO.value = this.white; this.aoValid = false;
  }
  // Call after the scene has been rendered into this.scene.
  finish(camera, sky, toScreen = null) {
    const r = this.r, Q = this.Q, depth = this.scene.depthTexture;
    // AO for the next frame's ambient term
    if (Q.ao) {
      const u = this.ao.uniforms; u.uDepth.value = depth; u.uProj.value.copy(camera.projectionMatrix); u.uProjInv.value.copy(camera.projectionMatrixInverse); u.uRes.value.set(this.aoRaw.width, this.aoRaw.height);
      fsPass(r, this.ao, this.aoRaw);
      const b = this.aoBlur.uniforms; b.uAOraw.value = this.aoRaw.texture; b.uDepth.value = depth; b.uRes.value.set(this.aoRaw.width, this.aoRaw.height);
      fsPass(r, this.aoBlur, this.aoRT); U.uAO.value = this.aoRT.texture;
    } else U.uAO.value = this.white;
    // bloom: only what is far brighter than sunlit snow
    const d = this.down.uniforms; let src = this.scene;
    for (let i = 0; i < this.bl.length; i++) { d.uTex.value = src.texture; d.uPx.value.set(1 / src.width, 1 / src.height); d.uThresh.value = i ? 0 : 1.6 / sky.exposure; fsPass(r, this.down, this.bl[i]); src = this.bl[i]; }
    const ac = r.autoClear; r.autoClear = false;
    for (let i = this.bl.length - 1; i > 0; i--) { this.up.uniforms.uTex.value = this.bl[i].texture; this.up.uniforms.uPx.value.set(0.5 / this.bl[i].width, 0.5 / this.bl[i].height); fsPass(r, this.up, this.bl[i - 1]); }
    r.autoClear = ac;
    // sun shafts
    const s = this.sunScreen.copy(sky.sunTrue).multiplyScalar(1000).add(camera.position).project(camera);
    const front = s.z < 1 && sky.sunTrue.dot(camera.getWorldDirection(new THREE.Vector3())) > 0;
    const edge = Math.max(Math.abs(s.x), Math.abs(s.y)), rayK = front ? Math.max(0, 1 - Math.max(0, edge - 0.9) * 1.6) * sky.sunAmt * (sky.elev > -1.5 ? 1 : 0) : 0;
    if (rayK > 0.01) {
      const m = this.rayMask.uniforms; m.uTex.value = this.scene.texture; m.uDepth.value = depth; m.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5); m.uAspect.value = this.w / this.h;
      fsPass(r, this.rayMask, this.rayA);
      const b = this.rayBlur.uniforms; b.uTex.value = this.rayA.texture; b.uLen.value = 0.32; fsPass(r, this.rayBlur, this.rayB);
      b.uTex.value = this.rayB.texture; b.uLen.value = 0.9; fsPass(r, this.rayBlur, this.rayA);
    }
    const c = this.comp.uniforms; c.uTex.value = this.scene.texture; c.uBloom.value = this.bl[0].texture; c.uRays.value = this.rayA.texture; c.uRayK.value = rayK > 0.01 ? rayK * 0.55 : 0;
    c.uExposure.value = sky.exposure; c.uNight.value = sky.night; c.uBloomK.value = 0.16;
    c.uOpaque.value = Q.fxaa ? 0 : 1;
    if (Q.fxaa) { fsPass(r, this.comp, this.ldr); this.fxaa.uniforms.uTex.value = this.ldr.texture; this.fxaa.uniforms.uPx.value.set(1 / this.w, 1 / this.h); fsPass(r, this.fxaa, toScreen); }
    else fsPass(r, this.comp, toScreen);
  }
}
