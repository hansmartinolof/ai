// Shared uniforms and GLSL used by every lit material: key light, sky ambient, cascaded shadows,
// mountain shadow, fog, headlight and screen-space AO.
import * as THREE from './three.module.min.js';
import { WX, WZ } from './heightfn.js';

const v3 = () => new THREE.Vector3(), m4 = () => new THREE.Matrix4();
export const U = {
  uSunDir: { value: new THREE.Vector3(0.3, 0.2, 0.9).normalize() },
  uSunCol: { value: v3() },          // key light radiance (sun or moon)
  uGlowLine: { value: -1e5 },        // below this altitude the key light is cut (alpenglow)
  uEnv: { value: null }, uEnvAmb: { value: 1 },
  uTime: { value: 0 },
  uFogA: { value: new THREE.Vector4(0.004, 450, 80, 0.00003) }, uFogTint: { value: new THREE.Vector3(1, 1, 1) },
  uSh0: { value: null }, uSh1: { value: null }, uSh2: { value: null },
  uShMat0: { value: m4() }, uShMat1: { value: m4() }, uShMat2: { value: m4() },
  uShW: { value: v3() }, uShRange: { value: 600 }, uShRes: { value: 2048 }, uShFade: { value: 300 },
  uMtn: { value: null }, uWorldInv: { value: new THREE.Vector2(1 / WX, 1 / WZ) },
  uAO: { value: null }, uInvRes: { value: new THREE.Vector2(1, 1) },
  uHeadPos: { value: v3() }, uHeadDir: { value: new THREE.Vector3(0, 0, 1) }, uHeadCol: { value: v3() },
  uHeadMat: { value: m4() }, uHeadSh: { value: null },
  uSledInv: { value: m4() },
  uWindVec: { value: new THREE.Vector3(0.94, 0, 0.34) },
};
export const pick = (...names) => { const o = {}; for (const n of names) o[n] = U[n]; return o; };
export const LIT_UNIFORMS = () => pick('uSunDir', 'uSunCol', 'uGlowLine', 'uEnv', 'uEnvAmb', 'uTime', 'uFogA', 'uFogTint', 'uSh0', 'uSh1', 'uSh2',
  'uShMat0', 'uShMat1', 'uShMat2', 'uShW', 'uShRange', 'uShRes', 'uShFade', 'uMtn', 'uWorldInv', 'uAO', 'uInvRes',
  'uHeadPos', 'uHeadDir', 'uHeadCol', 'uHeadMat', 'uHeadSh', 'uSledInv');

export const GLSL_COMMON = /* glsl */`
const float PI = 3.14159265;
uniform vec3 uSunDir, uSunCol; uniform float uGlowLine, uEnvAmb, uTime;
uniform sampler2D uEnv;
uniform vec4 uFogA; uniform vec3 uFogTint;
vec2 eqUV(vec3 d){ return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1., 1.)) * 0.31830989 + 0.5); }
vec3 envLod(vec3 d, float lod){ return textureLod(uEnv, eqUV(d), lod).rgb; }
vec3 ambientLight(vec3 n){ return envLod(n, 5.3) * uEnvAmb; }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec3 hash32(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
vec3 applyFog(vec3 col, vec3 wp){
  vec3 d = wp - cameraPosition; float dist = length(d); vec3 dir = d / max(dist, 1e-3);
  float hy = d.y / uFogA.z;
  float k = abs(hy) < 1e-3 ? 1. : (1. - exp(-hy)) / hy;
  float fogOD = uFogA.x * exp(min(-(cameraPosition.y - uFogA.y) / uFogA.z, 2.5)) * min(k, 30.) * dist;
  float hazeOD = uFogA.w * dist;
  vec3 T = exp(-min(fogOD, 9.) - hazeOD * vec3(0.7, 1.0, 1.5));
  vec3 sk = envLod(normalize(vec3(dir.x, max(dir.y, 0.) + 0.06, dir.z)), 3.2);
  float mu = max(dot(dir, uSunDir), 0.);
  vec3 ins = sk * uFogTint + uSunCol * (0.035 * pow(mu, 5.) + 0.008) * smoothstep(uGlowLine - 300., uGlowLine, cameraPosition.y + 200.);
  return col * T + ins * (1. - T);
}
`;

export const GLSL_SHADOW = /* glsl */`
uniform sampler2D uSh0, uSh1, uSh2; uniform mat4 uShMat0, uShMat1, uShMat2; uniform vec3 uShW; uniform float uShRange, uShRes, uShFade;
uniform sampler2D uMtn; uniform vec2 uWorldInv;
uniform sampler2D uAO; uniform vec2 uInvRes;
uniform vec3 uHeadPos, uHeadDir, uHeadCol; uniform mat4 uHeadMat; uniform sampler2D uHeadSh;
uniform mat4 uSledInv;
const vec2 POI[16] = vec2[](vec2(-.326,-.406), vec2(-.840,-.074), vec2(-.696,.457), vec2(-.203,.621), vec2(.962,-.195), vec2(.473,-.480),
  vec2(.519,.767), vec2(.185,-.893), vec2(.507,.064), vec2(.896,.412), vec2(-.322,-.933), vec2(-.792,-.598), vec2(-.05,-.1), vec2(.15,.35), vec2(-.45,.05), vec2(.75,-.75));
float cascadeSh(sampler2D tex, vec3 sc, float width, mat2 R){
  float sr = 0.55 / width, zb = 0., nb = 0.;
  for (int i = 0; i < 6; i++) { float z = texture(tex, sc.xy + R * POI[i * 2] * sr).r; if (z < sc.z) { zb += z; nb += 1.; } }
  if (nb < 0.5) return 1.;
  zb /= nb;
  float pen = min((sc.z - zb) * uShRange * 0.026 + 0.015, 0.9);
  float pr = max(pen / width, 1.1 / uShRes), s = 0.;
  for (int i = 0; i < SH_TAPS; i++) s += step(sc.z, texture(tex, sc.xy + R * POI[i] * pr).r);
  return s / float(SH_TAPS);
}
float inRect(vec2 uv){ vec2 e = abs(uv - 0.5) * 2.; return max(e.x, e.y); }
float sunShadow(vec3 wp, vec3 n){
  float dist = length(wp - cameraPosition);
  if (dist > uShFade) return 1.;
  // white-noise rotation: reads as fine film grain in the penumbra instead of a woven pattern
  float a = hash21(gl_FragCoord.xy + fract(uTime) * 37.) * 6.2832; float c = cos(a), s = sin(a); mat2 R = mat2(c, -s, s, c) * (0.75 + 0.5 * ign(gl_FragCoord.yx));
  vec3 tex = uShW / uShRes;
  float r = 1.;
  vec3 s0 = (uShMat0 * vec4(wp + n * tex.x * 1.6, 1.)).xyz; float e0 = inRect(s0.xy);
  if (e0 < 0.96) {
    s0.z -= 2.5 * tex.x / uShRange; r = cascadeSh(uSh0, s0, uShW.x, R);
    float f = smoothstep(0.82, 0.96, e0);
    if (f > 0.) { vec3 s1 = (uShMat1 * vec4(wp + n * tex.y * 1.6, 1.)).xyz; s1.z -= 2.5 * tex.y / uShRange; r = mix(r, cascadeSh(uSh1, s1, uShW.y, R), f); }
    return r;
  }
  vec3 s1 = (uShMat1 * vec4(wp + n * tex.y * 1.6, 1.)).xyz; float e1 = inRect(s1.xy);
  if (e1 < 0.96) {
    s1.z -= 2.5 * tex.y / uShRange; r = cascadeSh(uSh1, s1, uShW.y, R);
    float f = smoothstep(0.82, 0.96, e1);
    if (f > 0.) { vec3 s2 = (uShMat2 * vec4(wp + n * tex.z * 1.6, 1.)).xyz; s2.z -= 2.5 * tex.z / uShRange; r = mix(r, cascadeSh(uSh2, s2, uShW.z, R), f); }
    return r;
  }
  vec3 s2 = (uShMat2 * vec4(wp + n * tex.z * 1.6, 1.)).xyz; float e2 = inRect(s2.xy);
  if (e2 < 0.98) { s2.z -= 2.5 * tex.z / uShRange; r = cascadeSh(uSh2, s2, uShW.z, R); r = mix(r, 1., smoothstep(0.85, 0.98, e2)); }
  return mix(r, 1., smoothstep(0.85, 1., dist / uShFade));
}
// Large scale: mountains shading the valley, and the alpenglow line climbing the peaks after sunset.
float mtnShadow(vec3 wp){ return texture(uMtn, wp.xz * uWorldInv).r * smoothstep(uGlowLine, uGlowLine + 140., wp.y); }
float screenAO(){ return texture(uAO, gl_FragCoord.xy * uInvRes).r; }
vec3 aoMulti(float ao, vec3 albedo){ vec3 a = 2.04 * albedo - 0.33, b = -4.8 * albedo + 0.64, c = 2.75 * albedo + 0.69; return max(vec3(ao), ((ao * a + b) * ao + c) * ao); }
// Soft ambient shadow under the sled.
float sledAO(vec3 wp){ vec3 p = (uSledInv * vec4(wp, 1.)).xyz; p.y = max(-p.y - 0.15, 0.) * 1.2; p.z += 0.2; return 1. - 0.62 * (1. - smoothstep(0.5, 1.5, length(p / vec3(0.8, 1., 1.9)))); }
vec3 headlight(vec3 wp, vec3 n, float wrap){
  if (uHeadCol.r <= 0.) return vec3(0.);
  vec3 d = wp - uHeadPos; float dist = length(d); vec3 l = d / max(dist, 1e-3);
  float cone = smoothstep(0.5, 0.93, dot(l, uHeadDir));
  if (cone <= 0. || dist > 110.) return vec3(0.);
  float ndl = clamp((dot(n, -l) + wrap) / (1. + wrap), 0., 1.);
  vec4 sc = uHeadMat * vec4(wp + n * 0.06, 1.); sc.xyz /= sc.w;
  float sh = 1.;
  if (sc.x > 0.01 && sc.x < 0.99 && sc.y > 0.01 && sc.y < 0.99) {
    sh = 0.; float e = 1.3 / 1024.;
    for (int i = 0; i < 4; i++) sh += step(sc.z - 0.0004, texture(uHeadSh, sc.xy + POI[i * 3] * e).r);
    sh *= 0.25;
  }
  float att = 1. / (1. + dist * dist * 0.006) * smoothstep(110., 60., dist);
  return uHeadCol * cone * (0.35 + 0.65 * cone) * att * sh * ndl;
}
`;

// Fullscreen helper shared by all texture passes.
const fsGeo = new THREE.BufferGeometry();
fsGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), fsMesh = new THREE.Mesh(fsGeo, null);
fsMesh.frustumCulled = false;
export const FS_VERT = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0., 1.); }';
export function fsPass(renderer, material, target) {
  fsMesh.material = material;
  renderer.setRenderTarget(target || null);
  renderer.render(fsMesh, fsCam);
}
export function fsMaterial(frag, uniforms, extra = {}) {
  return new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, ...extra });
}
