// Sky: single-scattering atmosphere baked to a small lat-long map (also the ambient light source),
// a dome that adds sun, moon, stars, cirrus and aurora, and the slow polar-winter day cycle that drives all light.
import * as THREE from './three.module.min.js';
import { U, fsPass, fsMaterial, GLSL_COMMON } from './gfx.js';
import { curve, clamp, lerp, sm } from './util.js';

const ATMO = /* glsl */`
const float RG = 6360e3, RT = 6420e3;
const vec3 BR = vec3(5.802e-6, 13.558e-6, 33.1e-6); const float BM = 3.996e-6, BME = 4.44e-6; const vec3 BO = vec3(0.65e-6, 1.881e-6, 0.085e-6);
vec2 rsi(vec3 o, vec3 d, float r){ float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c; if (h < 0.) return vec2(1e9, -1e9); h = sqrt(h); return vec2(-b - h, -b + h); }
vec3 dens(float h){ return vec3(exp(-h / 8000.), exp(-h / 1200.), max(0., 1. - abs(h - 25e3) / 15e3)); }
vec3 odepth(vec3 p, vec3 d, float len, int n){ vec3 s = vec3(0.); float dt = len / float(n); for (int i = 0; i < n; i++) s += dens(length(p + d * (float(i) + 0.5) * dt) - RG); return s * dt; }
vec3 trans(vec3 od){ return exp(-(BR * od.x + BME * od.y + BO * od.z)); }
vec3 skyRadiance(vec3 dir, vec3 sun, float sunI){
  vec3 o = vec3(0., RG + 900., 0.);
  vec2 ta = rsi(o, dir, RT); float len = ta.y;
  vec2 tg = rsi(o, dir, RG); if (tg.x > 0.) len = min(len, tg.x);
  const int NS = 14; vec3 od = vec3(0.), sumR = vec3(0.), sumM = vec3(0.), sumA = vec3(0.);
  float tprev = 0.;
  for (int i = 0; i < NS; i++) {
    float f = (float(i) + 0.5) / float(NS); float t = len * f * f, tn = len * pow((float(i) + 1.) / float(NS), 2.), dt = tn - tprev; tprev = tn;
    vec3 p = o + dir * t; float h = length(p) - RG; vec3 d = dens(h) * dt; od += d * 0.5;
    vec2 ts = rsi(p, sun, RT); vec2 gs = rsi(p, sun, RG);
    // soft planet shadow so twilight fades instead of snapping
    float sdw = 1.; if (gs.y > 0.) { float miss = length(p + sun * max(0.5 * (gs.x + gs.y), 0.)) - RG; sdw = smoothstep(-22e3, 6e3, miss); }
    vec3 tr = trans(od + odepth(p, sun, ts.y, 5)) * sdw;
    sumR += tr * d.x; sumM += tr * d.y;
    sumA += trans(od) * (d.x * BR + d.y * BM);
    od += d * 0.5;
  }
  float mu = dot(dir, sun), g = 0.78;
  float pr = 3. / (16. * PI) * (1. + mu * mu);
  float pm = 3. / (8. * PI) * ((1. - g * g) * (1. + mu * mu)) / ((2. + g * g) * pow(1. + g * g - 2. * g * mu, 1.5));
  // second-order light keeps the zenith blue when the sun is below the horizon
  float tw = smoothstep(-0.32, 0.12, sun.y);
  return sunI * (sumR * BR * pr + sumM * BM * pm) + sunI * sumA * 0.075 * tw * vec3(0.3, 0.72, 1.15);
}`;

const BAKE = /* glsl */`
const float PI = 3.14159265;
${ATMO}
uniform vec3 uSun, uGround, uNightCol, uAurora; uniform float uSunI;
varying vec2 vUv;
void main(){
  float lat = (vUv.y - 0.5) * PI, lon = (vUv.x - 0.5) * 2. * PI;
  vec3 dir = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  vec3 up = vec3(dir.x, max(dir.y, 0.012), dir.z); up = normalize(up);
  vec3 c = skyRadiance(up, uSun, uSunI) + uNightCol * (0.6 + 0.4 * up.y);
  c += uAurora * smoothstep(0.05, 0.5, dir.y) * smoothstep(-0.2, 0.7, dir.z);
  // lower hemisphere: light bounced off the snow
  c = mix(c, uGround, smoothstep(0.02, -0.12, dir.y));
  gl_FragColor = vec4(c, 1.);
}`;

const DOME_VERT = 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * viewMatrix * vec4(position * 30000. + cameraPosition, 1.); gl_Position = p.xyww; }';
const DOME_FRAG = /* glsl */`
${GLSL_COMMON}
uniform vec3 uSunTrue, uSunDisc, uMoonDir, uMoonCol; uniform float uNight, uAuroraAmt, uCirrus;
varying vec3 vDir;
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y); }
float fb(vec2 p){ float s = 0., a = 0.5; for (int i = 0; i < 4; i++) { s += a * n2(p); p = p * 2.1 + 7.3; a *= 0.5; } return s; }
void main(){
  vec3 d = normalize(vDir);
  vec3 c = textureLod(uEnv, eqUV(vec3(d.x, max(d.y, 0.), d.z)), 0.).rgb;
  float mu = dot(d, uSunTrue);
  // sun disc and tight aureole
  c += uSunDisc * (smoothstep(0.99985, 0.99996, mu) * 9. + pow(max(mu, 0.), 1400.) * 0.9 + pow(max(mu, 0.), 90.) * 0.05);
  // thin high cloud catching the low sun
  if (d.y > 0.02 && uCirrus > 0.) {
    vec2 p = d.xz / (d.y + 0.12) * 1.3 + uTime * 0.0012;
    float cl = smoothstep(0.5, 0.82, fb(p * vec2(0.55, 1.7) + fb(p * 0.6) * 1.4)) * smoothstep(0.02, 0.2, d.y) * uCirrus;
    vec3 lit = uSunDisc * (0.05 + 0.5 * pow(max(mu, 0.), 6.)) + envLod(vec3(0., 1., 0.), 5.) * 0.8;
    c = mix(c, lit, cl * 0.6);
  }
  if (uNight > 0.01) {
    // stars
    vec3 q = d * 260.; vec3 ip = floor(q); vec3 r = hash32(ip.xy + ip.z * 17.3);
    float st = step(0.985, r.x) * smoothstep(0.5, 0.1, length(fract(q) - 0.5 - (r.yzx - 0.5) * 0.5));
    st *= 0.5 + 0.5 * sin(uTime * (2. + r.y * 5.) + r.z * 40.);
    c += vec3(0.85, 0.92, 1.) * st * r.y * 0.09 * uNight * smoothstep(0., 0.15, d.y);
    // moon
    float mm = dot(d, uMoonDir);
    c += uMoonCol * (smoothstep(0.99975, 0.9999, mm) * 3. + pow(max(mm, 0.), 300.) * 0.03) * uNight;
    // aurora: a few folded curtains hanging from a shell high above; sampling several heights draws the vertical rays
    if (uAuroraAmt > 0.01 && d.y > 0.04) {
      vec3 acc = vec3(0.);
      for (int i = 0; i < AUR_STEPS; i++) {
        float ht = float(i) / float(AUR_STEPS - 1), hgt = 1.0 + ht * 0.55;
        vec2 p = d.xz / d.y * hgt;
        float ray = 0.35 + 0.65 * n2(vec2(p.x * 7. + uTime * 0.25, 3.7)) * n2(vec2(p.x * 19. - uTime * 0.4, 9.1));
        float a = 0.;
        for (int k = 0; k < 3; k++) {
          float fk = float(k), cz = 1.6 + fk * 1.5 + 0.7 * sin(p.x * 0.33 + fk * 2.1 + uTime * 0.02) + 0.45 * sin(p.x * 0.9 + fk * 4.0 - uTime * 0.035) + 0.5 * fb(vec2(p.x * 0.6 + fk * 5., uTime * 0.015));
          float w = 0.07 + 0.05 * fk;
          a += exp(-pow((p.y - cz) / w, 2.)) * (1. - 0.25 * fk);
        }
        // green lower border, fading up through to violet
        acc += mix(vec3(0.08, 1., 0.38), vec3(0.5, 0.12, 0.75), ht * ht) * a * ray * (1. - 0.75 * ht) * smoothstep(0., 0.12, ht + 0.06);
      }
      c += acc * (1.3 / float(AUR_STEPS)) * 0.085 * uAuroraAmt * smoothstep(0.04, 0.22, d.y) * smoothstep(7., 3., length(d.xz / d.y));
    }
  }
  gl_FragColor = vec4(c, 0.);
}`;

// Sun elevation over the cycle, degrees. Polar winter: the sun never climbs far above the ridges.
const ELEV = curve([[0, 7.4], [0.12, 6.4], [0.21, 4.4], [0.27, 2.2], [0.31, 0], [0.37, -3.5], [0.45, -8], [0.53, -15], [0.61, -19], [0.7, -15], [0.78, -8], [0.84, -2.5], [0.89, 2.2], [0.95, 5.6], [1, 7.4]]);
const PHASES = [[0.26, 'Gyllene timmen'], [0.315, 'Solnedgång'], [0.38, 'Alpglöd'], [0.48, 'Blå timmen'], [0.74, 'Natt'], [0.82, 'Gryning'], [0.9, 'Soluppgång'], [1.01, 'Gyllene timmen']];

export class Sky {
  constructor(renderer, Q) {
    this.renderer = renderer;
    this.t = 0; this.dayLength = 840; // seconds for a full cycle
    const w = Q.skyW;
    this.env = new THREE.WebGLRenderTarget(w, w / 2, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping });
    U.uEnv.value = this.env.texture;
    this.bakeU = { uSun: { value: new THREE.Vector3() }, uSunI: { value: 20 }, uGround: { value: new THREE.Vector3() }, uNightCol: { value: new THREE.Vector3() }, uAurora: { value: new THREE.Vector3() } };
    this.bakeMat = fsMaterial(BAKE, this.bakeU);
    this.domeU = { uEnv: U.uEnv, uTime: U.uTime, uSunDir: U.uSunDir, uSunCol: U.uSunCol, uGlowLine: U.uGlowLine, uEnvAmb: U.uEnvAmb, uFogA: U.uFogA, uFogTint: U.uFogTint,
      uSunTrue: { value: new THREE.Vector3() }, uSunDisc: { value: new THREE.Vector3() }, uMoonDir: { value: new THREE.Vector3(-0.35, 0.5, -0.79).normalize() }, uMoonCol: { value: new THREE.Vector3(1, 0.97, 0.9) },
      uNight: { value: 0 }, uAuroraAmt: { value: 0 }, uCirrus: { value: 1 } };
    this.dome = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), new THREE.ShaderMaterial({ vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, uniforms: this.domeU, defines: { AUR_STEPS: Q.tier > 1 ? 18 : 10 }, side: THREE.BackSide, depthWrite: false, depthTest: true }));
    this.dome.frustumCulled = false; this.dome.renderOrder = 50;
    this.sunTrue = new THREE.Vector3(); this.sunCol = new THREE.Vector3(); this.elev = 7; this.night = 0; this.exposure = 1; this.keyIsMoon = false;
    this.frame = 0; this.phase = '';
    this.setTime(0, true);
  }
  // Transmittance of sunlight through the atmosphere, same model as the shader.
  sunTransmittance(elevDeg, out) {
    const e = Math.max(elevDeg, 0.25) * Math.PI / 180, RG = 6360e3, RT = 6420e3, r0 = RG + 900;
    const dy = Math.sin(e), dx = Math.cos(e), b = r0 * dy, len = -b + Math.sqrt(b * b - (r0 * r0 - RT * RT));
    let oR = 0, oM = 0, oO = 0; const n = 24, dt = len / n;
    for (let i = 0; i < n; i++) { const t = (i + 0.5) * dt, h = Math.hypot(dx * t, r0 + dy * t) - RG; oR += Math.exp(-h / 8000) * dt; oM += Math.exp(-h / 1200) * dt; oO += Math.max(0, 1 - Math.abs(h - 25e3) / 15e3) * dt; }
    return out.set(Math.exp(-(5.802e-6 * oR + 4.44e-6 * oM + 0.65e-6 * oO)), Math.exp(-(13.558e-6 * oR + 4.44e-6 * oM + 1.881e-6 * oO)), Math.exp(-(33.1e-6 * oR + 4.44e-6 * oM + 0.085e-6 * oO)));
  }
  setTime(t, force) {
    this.t = t = ((t % 1) + 1) % 1;
    const elev = this.elev = ELEV(t), az = 0.05 + 0.2 * Math.cos(t * Math.PI * 2), er = elev * Math.PI / 180;
    this.sunTrue.set(Math.sin(az) * Math.cos(er), Math.sin(er), Math.cos(az) * Math.cos(er));
    for (const p of PHASES) if (t < p[0]) { this.phase = p[1]; break; }
    const night = this.night = sm(-5.5, -13, elev);
    const SUN_I = 20;
    this.sunTransmittance(elev, this.sunCol);
    // the three-wavelength model reddens too hard; pull part of the way back to what a camera sees
    { const c = this.sunCol, l = c.x * 0.3 + c.y * 0.5 + c.z * 0.2, k = l / 0.76; c.set(lerp(c.x, k, 0.45), lerp(c.y, k * 0.86, 0.55), lerp(c.z, k * 0.47, 0.45)); }
    const tr = this.sunCol.clone();
    // key light: sun while it is up or grazing the peaks, moon at night, with a dark gap between
    const sunAmt = sm(-6.5, -0.3, elev), moonAmt = sm(-8.5, -12.5, elev);
    this.keyIsMoon = elev < -7.5;
    if (!this.keyIsMoon) {
      const le = Math.max(elev, 1.1) * Math.PI / 180;
      U.uSunDir.value.set(Math.sin(az) * Math.cos(le), Math.sin(le), Math.cos(az) * Math.cos(le));
      // after sunset only the peaks are lit; redden what is left
      const pink = sm(0.8, -4, elev);
      U.uSunCol.value.set(tr.x * lerp(1, 1.25, pink), tr.y * lerp(1, 0.62, pink), tr.z * lerp(1, 0.7, pink)).multiplyScalar(SUN_I * 0.3 * sunAmt);
      U.uGlowLine.value = elev > 0.8 ? -1e5 : lerp(380, 1500, sm(0.8, -6.2, elev));
    } else {
      U.uSunDir.value.copy(this.domeU.uMoonDir.value);
      U.uSunCol.value.set(0.32, 0.46, 0.75).multiplyScalar(0.085 * moonAmt);
      U.uGlowLine.value = -1e5;
    }
    this.sunAmt = sunAmt;
    this.domeU.uSunTrue.value.copy(this.sunTrue);
    this.domeU.uSunDisc.value.copy(tr).multiplyScalar(SUN_I * sm(-1.2, 0.3, elev));
    this.domeU.uNight.value = night; this.domeU.uAuroraAmt.value = sm(-9, -14, elev);
    this.domeU.uCirrus.value = 1 - 0.5 * night;
    const b = this.bakeU;
    b.uSun.value.copy(this.sunTrue); b.uSunI.value = SUN_I;
    b.uNightCol.value.set(0.0035, 0.006, 0.0125).multiplyScalar(night * 1.0 + 0.15);
    b.uAurora.value.set(0.004, 0.02, 0.011).multiplyScalar(this.domeU.uAuroraAmt.value);
    // ground bounce: what the snow sends back up, from the key light plus the sky
    const sinE = Math.max(U.uSunDir.value.y, 0), k = U.uSunCol.value, sky = sm(-14, 4, elev);
    b.uGround.value.set(k.x * sinE * 0.5 + 0.05 * sky + 0.004, k.y * sinE * 0.5 + 0.075 * sky + 0.006, k.z * sinE * 0.5 + 0.12 * sky + 0.011);
    // exposure follows the light level, like a camera operator would
    this.exposure = EXPO(elev);
    // valley mist is thickest around dusk and dawn
    const mist = 0.35 + 0.65 * sm(6, -3, elev) * (1 - 0.6 * night);
    U.uFogA.value.x = 0.0007 * mist; U.uFogA.value.w = 0.000026 + 0.000014 * mist;
    U.uEnvAmb.value = 1;
    if (force) this.bake();
  }
  bake() { fsPass(this.renderer, this.bakeMat, this.env); }
  update(dt, speed) {
    this.setTime(this.t + dt * speed / this.dayLength);
    if (this.frame++ % 3 === 0 || speed > 4) this.bake();
  }
}
const EXPO = curve([[-19, 8], [-12, 6], [-8, 2.9], [-5, 1.7], [-2, 1.1], [0, 0.9], [3, 0.7], [8, 0.6]]);
