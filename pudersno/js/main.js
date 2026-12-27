// Pudersnö: game loop, input, camera, HUD. Rendering and simulation live in the other modules.
import * as THREE from './three.module.min.js';
import { U } from './gfx.js';
import { generateHeights, Terrain, heightAt, normalAt, holes, surfaceAt } from './terrain.js';
import { axisX, floorY, WIND, powderAt, creekX, levelZ, COURSE, courseX } from './heightfn.js';
import { Sky } from './sky.js';
import { Trees } from './trees.js';
import { Shadows } from './shadows.js';
import { Sled, DT } from './physics.js';
import { SledModel } from './sledmodel.js';
import { Tracks, Particles, Flakes, emitSled, emitAmbient, emitTree } from './fx.js';
import { Post } from './post.js';
import { Audio } from './audio.js';
import { clamp, lerp, damp, sm } from './util.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search), TEST = params.has('test');
const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
document.body.classList.toggle('touch', touch);

// ---------------------------------------------------------------- settings
const store = { get(k, d) { try { const v = localStorage.getItem('pudersno.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('pudersno.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };
const TIERS = {
  low: { tier: 0, scale: 0.7, clipN: 96, shRes: 1024, shTaps: 6, shFar: 200, shEvery: [1, 2, 4], ao: false, fxaa: false, skyW: 256, particles: 1800, partScale: 0.5, flakes: 1200, trackRes: 1024, treeSpacing: 12, treeHi: -70, treeMid: -70, treeDetail: 1, treeFar: 1300 },
  med: { tier: 1, scale: 0.8, clipN: 96, shRes: 1024, shTaps: 8, shFar: 260, shEvery: [1, 2, 3], ao: true, fxaa: true, skyW: 256, particles: 3200, partScale: 0.75, flakes: 2200, trackRes: 1024, treeSpacing: 10.5, treeHi: 0, treeMid: 0, treeDetail: 1, treeFar: 1900 },
  high: { tier: 2, scale: 1, clipN: 128, shRes: 2048, shTaps: 16, shFar: 340, shEvery: [1, 1, 2], ao: true, fxaa: true, skyW: 512, particles: 6000, partScale: 1, flakes: 4000, trackRes: 2048, treeSpacing: 9.5, treeHi: -50, treeMid: 130, treeDetail: 2, treeFar: 2600 },
};
const qName = params.get('q') || store.get('q', 'auto'), qPick = TIERS[qName] ? qName : (touch ? 'med' : 'high');
const Q = { ...TIERS[qPick], name: qPick, dpr: Math.min(window.devicePixelRatio || 1, touch ? 2 : 1.5), dyn: 1 };
// Three runtime levels on top of what was built. With Grafik: Auto the level follows the measured frame rate.
// Light, colours and the snow shader are the same on all of them.
const AUTO = !TIERS[qName], BUILD = { ao: Q.ao, fxaa: Q.fxaa, part: Q.partScale, every: Q.shEvery };
let level = AUTO ? clamp(store.get('lvl', Q.tier), 0, 2) : Q.tier;
function applyLevel(l) {
  level = l; if (AUTO) store.set('lvl', l);
  Q.ao = BUILD.ao && l > 0; Q.fxaa = BUILD.fxaa && l > 1; Q.partScale = BUILD.part * [0.4, 0.7, 1][l]; Q.shEvery = l > 1 ? BUILD.every : [1, 2, 4];
  if (shadows) shadows.setCascades(l > 0 ? 3 : 2);
  if (flakes) flakes.u.uAmount.value = [0.4, 0.7, 0.95][l];
}

// ---------------------------------------------------------------- renderer
const canvas = $('gl');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false }); }
catch (e) { $('bootMsg').textContent = 'Webbläsaren saknar WebGL 2'; throw e; }
if (!renderer.capabilities.isWebGL2) { $('bootMsg').textContent = 'Webbläsaren saknar WebGL 2'; throw new Error('no webgl2'); }
renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; renderer.setPixelRatio(1);
renderer.getContext().getExtension('EXT_color_buffer_float'); renderer.getContext().getExtension('EXT_color_buffer_half_float');
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 1, 0.35, 42000);
const VIEW = { w: 1, h: 1, rot: false };

let terrain, sky, trees, shadows, tracks, parts, flakes, post, model;
const sled = new Sled(), audio = new Audio();
const spawn = { x: courseX(COURSE.z0), z: COURSE.z0 };
// How clear the path to the key light is from a point on the snow (same march as the mountain shadow map).
function sunClear(x, z) {
  const L = U.uSunDir.value, lh = Math.hypot(L.x, L.z) || 1e-4, dx = L.x / lh, dz = L.z / lh, te = L.y / lh, h0 = heightAt(x, z) + 2.5; let t = 14, sh = 1;
  for (let i = 0; i < 46 && sh > 0; i++) { sh = Math.min(sh, (h0 + t * te - heightAt(x + dx * t, z + dz * t)) / (t * 0.022) + 0.3); t = t * 1.11 + 4; }
  return sh;
}
function pickSpawn() {
  let best = -1;
  for (let z = 1700; z < 6500; z += 70) for (let o = -240; o <= 240; o += 60) {
    const x = creekX(z) + o; if (Math.abs(o) < 40 || surfaceAt(x, z) || sunClear(x, z) < 1) continue;
    let s = 0; for (let d = 30; d < 400; d += 40) s += sunClear(x + U.uSunDir.value.x * d, z + U.uSunDir.value.z * d) >= 1 ? 1 : 0;
    s -= Math.abs(heightAt(x + 6, z) - heightAt(x - 6, z)) + Math.abs(heightAt(x, z + 6) - heightAt(x, z - 6)) + (z - 1700) / 2500 + Math.max(0, powderAt(x, z) - 0.6) * 12;
    if (s > best) { best = s; spawn.x = x; spawn.z = z; }
  }
}
let state = 'boot', time = 0, acc = 0, frameNo = 0, timeSpeed = 1, camMode = Math.min(5, store.get('cam3', 3)), shake = 0, hi = 0, bestAir = 0;
const windV = new THREE.Vector3(WIND[0] * 2.2, 0, WIND[1] * 2.2);

async function boot() {
  const bar = $('bootBar');
  await generateHeights((p) => { bar.style.transform = `scaleX(${0.05 + p * 0.75})`; });
  $('bootMsg').textContent = 'Lägger snö'; await new Promise((r) => setTimeout(r, 30));
  terrain = new Terrain(renderer, Q);
  sky = new Sky(renderer, Q); sky.setTime(0, true);
  bar.style.transform = 'scaleX(0.86)'; $('bootMsg').textContent = 'Planterar gran'; await new Promise((r) => setTimeout(r, 30));
  trees = new Trees(Q, terrain.detail, spawn); terrain.setForest(trees.forestTex);
  shadows = new Shadows(renderer, Q);
  tracks = new Tracks(renderer, Q, terrain);
  parts = new Particles(Q, terrain.detail); flakes = new Flakes(Q, parts.premult);
  post = new Post(renderer, Q); applyLevel(level);
  model = new SledModel(Q, terrain.detail);
  scene.add(terrain.group, trees.group, sky.dome, model.root, parts.mesh, flakes.mesh);
  sled.place(spawn.x, spawn.z, Math.atan2(courseX(COURSE.z0 - 12) - spawn.x, -12));
  camPos.copy(sled.pos).add(new THREE.Vector3(0, 3, -8)); camDir.set(0, 0, 1);
  resize(); addEventListener('resize', resize); if (window.visualViewport) visualViewport.addEventListener('resize', resize);
  terrain.updateShadow(true);
  bar.style.transform = 'scaleX(1)';
  // one warm-up frame compiles the shaders behind the loading screen
  step(1 / 60); render();
  $('boot').classList.add('done'); setUI('menu'); state = 'menu';
  if (!TEST) requestAnimationFrame(loop);
}

// ---------------------------------------------------------------- input
const keys = {}, inp = { throttle: 0, brake: 0, steer: 0, lean: 0, pitch: 0 }, tz = { gas: null, brake: null }, gyro = { asked: false, live: false, last: 0, steer: 0, pitch: 0, p0: null, lean: 0, yaw: 0, up: [0, 1, 0], motion: 0, mt: 0, n: -Math.PI / 2, sgn: 0, sv: 0, sx: 0, shift: 0 };
let rideMode = store.get('ride2', touch ? 'counter' : 'auto'), barsOn = null, biteOn = false; // 'auto': the game leans for you; 'manual' / 'manualInv': lean the phone in, twist the bars out
let padPrev = {};
addEventListener('keydown', (e) => {
  if (e.repeat) return; keys[e.code] = true;
  if (state === 'boot') return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.code === 'Space' && state === 'play') hopReq = true;
  if (e.code === 'Enter' && state !== 'play') start();
  else if (e.code === 'Escape' || e.code === 'KeyP') { if (state === 'play') pause(); else if (state === 'pause') start(); }
  else if (state === 'play') {
    if (e.code === 'KeyC') nextCam(); else if (e.code === 'KeyR') reset(); else if (e.code === 'KeyM') toggleMute(); else if (e.code === 'KeyH') toggleHelp();
  }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
function onTilt(e) {
  if (e.beta === null || e.gamma === null) return;
  const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180, ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b);
  gyro.live = true; gyro.last = performance.now(); gyro.up = [ux, uy, Math.cos(b) * Math.cos(g)];
  const lean = Math.atan2(Math.cos(b) * Math.cos(g), Math.hypot(ux, uy)) * 180 / Math.PI; if (gyro.p0 === null) gyro.p0 = lean;
  const dp = gyro.p0 - lean; gyro.pitch = Math.abs(dp) < 7 ? 0 : Math.sign(dp) * Math.min(1, (Math.abs(dp) - 7) / 16);
  if (Math.hypot(ux, uy) < 0.3) return;
  const ang = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0);
  const neutral = VIEW.rot ? -90 : ang === 90 ? -90 : (ang === 270 || ang === -90) ? 90 : ang === 180 ? 180 : 0;
  let d = Math.atan2(-ux, uy) * 180 / Math.PI - neutral; d = ((d + 540) % 360) - 180; gyro.n = neutral * Math.PI / 180;
  const a = Math.abs(d) < 1.5 ? 0 : (Math.abs(d) - 1.5) / 24;
  gyro.steer = Math.sign(d) * Math.min(1.6, a) * (store.get('invS', false) ? -1 : 1);
  // The phone is the handlebar: tipping it over is the sled going over with the rider. 40 degrees is all the way,
  // close to the sled's own lean, so in the driver view the horizon stays level with the real one when the sled follows.
  gyro.lean = Math.abs(d) < 2 ? 0 : Math.sign(d) * Math.min(1, (Math.abs(d) - 2) / 38);
}
// Handlebar twist: turning the phone about the vertical axis, like bars about the steering post. The rotation rate
// about "up" is integrated; the centre is re-learned slowly whenever the sled is ridden upright, which removes drift.
function onMotion(e) {
  const r = e.rotationRate; if (!r || r.alpha === null) return;
  const now = performance.now(), dt = Math.min(0.05, (now - (gyro.mt || now)) / 1000); gyro.mt = now; gyro.motion = now;
  const u = gyro.up, w = (r.beta || 0) * u[0] + (r.gamma || 0) * u[1] + (r.alpha || 0) * u[2]; // deg/s, positive = bars to the left
  gyro.yaw += -w * dt;
  gyro.yaw *= Math.exp(-dt / (Math.abs(gyro.lean) < 0.15 ? 1.6 : 9));
  gyro.yaw = clamp(gyro.yaw, -30, 30);
  // Body shift: shoving the bars sideways. Phones disagree on the sign of the accelerometer, so it is read off gravity
  // first; then the sideways acceleration is integrated twice with leaks into a short-lived displacement.
  const ag = e.accelerationIncludingGravity, a = e.acceleration;
  if (ag && ag.x !== null) { const dg = ag.x * u[0] + ag.y * u[1] + ag.z * u[2]; if (Math.abs(dg) > 5) gyro.sgn = Math.sign(dg); }
  if (a && a.x !== null && gyro.sgn) {
    const aR = gyro.sgn * (a.x * Math.cos(gyro.n) + a.y * Math.sin(gyro.n));
    gyro.sv = (gyro.sv + (Math.abs(aR) > 0.25 ? aR : 0) * dt) * Math.exp(-dt / 0.35);
    gyro.sx = (gyro.sx + gyro.sv * dt) * Math.exp(-dt / 0.9);
    gyro.shift = clamp(gyro.sx / 0.07, -0.5, 0.5);
  }
}
function enableTilt() {
  if (gyro.asked || !window.DeviceOrientationEvent) return; gyro.asked = true;
  const go = () => addEventListener('deviceorientation', onTilt);
  try { if (typeof DeviceOrientationEvent.requestPermission === 'function') DeviceOrientationEvent.requestPermission().then((r) => { if (r === 'granted') go(); }).catch(() => {}); else go(); } catch (e) { /* blocked */ }
  const goM = () => addEventListener('devicemotion', onMotion);
  try { if (window.DeviceMotionEvent) { if (typeof DeviceMotionEvent.requestPermission === 'function') DeviceMotionEvent.requestPermission().then((r) => { if (r === 'granted') goM(); }).catch(() => {}); else goM(); } } catch (e) { /* blocked */ }
}
function setupTouch() {
  for (const z of document.querySelectorAll('#touch .zone')) {
    const k = z.dataset.k, px = (e) => (VIEW.rot ? e.clientY : e.clientX), py = (e) => (VIEW.rot ? -e.clientX : e.clientY);
    z.addEventListener('pointerdown', (e) => { e.preventDefault(); audio.init(); try { z.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } tz[k] = { id: e.pointerId, x: px(e), y: py(e), dx: 0, dy: 0, t: performance.now() }; z.classList.add('dn'); });
    z.addEventListener('pointermove', (e) => { const t = tz[k]; if (t && t.id === e.pointerId) { t.dx = clamp((px(e) - t.x) / 70, -1, 1); t.ry = (t.y - py(e)) / 70; const dy = (t.y - py(e)) / 60; t.dy = Math.abs(dy) < 0.3 ? 0 : clamp(dy, -1, 1); } });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) z.addEventListener(ev, (e) => { if (tz[k] && tz[k].id === e.pointerId) { tz[k] = null; z.classList.remove('dn'); } });
  }
  const tap = (id, fn) => $(id).addEventListener('click', (e) => { e.stopPropagation(); audio.init(); fn(); });
  tap('bCam', nextCam); tap('bTime', () => { timeSkip = 6; }); tap('bReset', reset); tap('bPause', pause); tap('bMute', toggleMute);
  tap('play', start); tap('resume', start); tap('bHelp', () => toggleHelp()); $('help').addEventListener('click', () => toggleHelp(false));
  $('helpKeys').innerHTML = $('keys').innerHTML;
  $('quality').value = qName in TIERS ? qName : 'auto';
  $('ride').value = rideMode; $('ride').addEventListener('change', (e) => { rideMode = e.target.value; store.set('ride2', rideMode); });
  $('quality').addEventListener('change', (e) => { store.set('q', e.target.value); location.reload(); });
}
let timeSkip = 0, hopReq = false;
function toggleHelp(on) { const el = $('help'); el.classList.toggle('on', on === undefined ? !el.classList.contains('on') : on); }
function readInput() {
  const k = keys; let thr = 0, brk = 0, steer = 0, lean = 0, pitch = 0;
  if (k.KeyW || k.ArrowUp) thr = 1; if (k.KeyS || k.ArrowDown) brk = 1;
  if (k.KeyA || k.ArrowLeft) steer -= 1; if (k.KeyD || k.ArrowRight) steer += 1;
  if (k.KeyQ) lean -= 1; if (k.KeyE) lean += 1;
  if (k.ShiftLeft || k.ShiftRight) pitch += 1; if (k.KeyX || k.KeyF) pitch -= 1;
  if (k.KeyT) timeSkip = Math.max(timeSkip, 0.1);
  // touch: right thumb gas, left thumb brake, both together shifts the weight back
  const g = tz.gas, b = tz.brake;
  if (g || b) {
    // gas is all or nothing; the rider meters it by blipping the throttle
    if (g) thr = 1; if (b && !g) brk = 1;
    const tilt = gyro.live && performance.now() - gyro.last < 1000;
    if (tilt) { steer = clamp(gyro.steer, -1, 1); lean = Math.sign(gyro.steer) * clamp((Math.abs(gyro.steer) - 0.75) / 0.6, 0, 1); if (Math.abs(gyro.pitch) > Math.abs(pitch)) pitch = gyro.pitch; }
    else { steer = clamp((g ? g.dx : 0) + (b ? b.dx : 0), -1, 1); lean = Math.sign(steer) * clamp((Math.abs(steer) - 0.8) / 0.2, 0, 1); const dy = (g ? g.dy : 0); if (Math.abs(dy) > Math.abs(pitch)) pitch = -dy; }
  } else if (touch && gyro.live && performance.now() - gyro.last < 1000) steer = clamp(gyro.steer, -1, 1);
  // gamepad
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const p of pads) {
    if (!p || !p.connected) continue; const ax = p.axes, bt = p.buttons, dz = (v) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
    const sx = dz(ax[0] || 0), sy = dz(ax[1] || 0), rt = bt[7] ? bt[7].value : 0, lt = bt[6] ? bt[6].value : 0;
    if (Math.abs(sx) > Math.abs(steer)) steer = sx; if (rt > thr) thr = rt; if (lt > brk) brk = lt; if (Math.abs(sy) > Math.abs(pitch)) pitch = sy;
    if (bt[4] && bt[4].pressed) lean -= 1; if (bt[5] && bt[5].pressed) lean += 1; const rx = dz(ax[2] || 0); if (Math.abs(rx) > Math.abs(lean)) lean = rx;
    const edge = (i) => bt[i] && bt[i].pressed && !padPrev[i];
    if (state === 'play') { if (edge(0)) hopReq = true; if (edge(3)) nextCam(); if (edge(2)) reset(); if (edge(9)) pause(); } else if (edge(0) || edge(9)) start();
    padPrev = bt.map((x) => x.pressed); break;
  }
  const ks = (k.KeyA || k.ArrowLeft || k.KeyD || k.ArrowRight) ? 1 : 0;
  // keys are on/off: ease them so the bars do not snap
  // manual riding: lean and bars are separate. On a phone the lean is the tilt and the bars are the twist;
  // on a keyboard Q/E lean and A/D turn the bars.
  const tiltNow = touch && gyro.live && performance.now() - gyro.last < 1000, twist = tiltNow && performance.now() - gyro.motion < 1000;
  const ctrMode = rideMode === 'counter' || rideMode === 'counterInv';
  inp.counter = ctrMode && (touch ? tiltNow : true);
  // counter-steer mode: tipping the phone like a wheel turns the bars, nothing else; the throttle does the rest
  if (inp.counter) { if (touch) { steer = clamp(gyro.steer / 1.65, -1, 1); pitch = 0; } if (rideMode === 'counterInv') steer = -steer; lean = 0; }
  inp.manual = !ctrMode && rideMode !== 'auto' && (touch ? twist : true);
  if (inp.manual && touch) { const inv = rideMode === 'manualInv' ? -1 : 1; lean = clamp(gyro.lean + gyro.shift, -1, 1); const y = gyro.yaw; steer = inv * Math.sign(y) * clamp((Math.abs(y) - 1.5) / 15, 0, 1); }
  const rate = ks ? 5 : 30; inp.steer += clamp(steer - inp.steer, -rate * frameDt, rate * frameDt);
  inp.throttle = thr; inp.brake = brk; inp.lean = clamp(lean, -1, 1); inp.pitch = clamp(pitch, -1, 1);
}

// ---------------------------------------------------------------- flow
function setUI(name) { document.body.dataset.ui = name; }
function start() {
  audio.init().then(() => audio.setMuted(muted)); if (touch) { enableTilt(); goFullscreen(); gyro.p0 = null; }
  state = 'play'; setUI('play'); lastT = performance.now();
  if (!started) { started = true; toast(touch ? 'Höger tumme gas · vänster broms · luta telefonen för att styra' : 'W gas · A D styr · Mellanslag tryck ifrån · H hjälp', 6); }
}
let started = false, muted = store.get('mute', false);
function pause() { if (state !== 'play') return; toggleHelp(false); state = 'pause'; setUI('pause'); audio.setMuted(true); }
function toggleMute() { muted = !muted; store.set('mute', muted); audio.setMuted(muted); $('bMute').classList.toggle('off', muted); toast(muted ? 'Ljud av' : 'Ljud på', 1.2); }
function nextCam() { camMode = (camMode + 1) % CAMS.length; store.set('cam3', camMode); scenic.t = 99; toast('Kamera: ' + CAMS[camMode].n, 1.2); }
function reset() { const yaw = Math.atan2(sled.Z.x, sled.Z.z); sled.place(sled.pos.x, sled.pos.z, yaw); for (const l of lastC) l.ok = false; toast('Uppställd', 1); }
function goFullscreen() { try { const el = document.documentElement; const p = !document.fullscreenElement && el.requestFullscreen ? el.requestFullscreen() : null; Promise.resolve(p).catch(() => {}).then(() => { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); }); } catch (e) { /* not allowed */ } }
function buzz(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* no */ } }
let toastT = 0;
function toast(text, secs = 2.5) { const el = $('toast'); el.textContent = text; el.classList.add('on'); toastT = secs; }

// ---------------------------------------------------------------- simulation step (one rendered frame)
const lastC = [0, 1, 2, 3].map(() => ({ x: 0, z: 0, ok: false }));
const rPos = new THREE.Vector3(), rQuat = new THREE.Quaternion(), tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), camPos = new THREE.Vector3(), camDir = new THREE.Vector3(0, 0, 1), look = new THREE.Vector3();
const brushT = new Map();
let sunk = 0, respawnT = 0, score = 0, best = store.get('bestDist', 0), runT = 0, restartT = 0;
// Points grow the longer a run lasts: metres ridden, worth more on steep ground and among trees, plus air time. Stuck, flipped or sunk ends the run.
function endRun(why) {
  if (restartT > 0) return;
  const rec = score > best; if (rec) { best = Math.round(score); store.set('bestDist', best); }
  toast(`${why} · ${Math.round(score)} m${rec ? ' · NYTT REKORD' : ''}`, 3.4); restartT = why === 'MÅL' ? 4 : 1.6;
}
let frameDt = 1 / 60;
function step(dt) {
  frameDt = dt; time += dt; frameNo++;
  readInput();
  const playing = state === 'play';
  const ctl = playing ? inp : IDLE;
  if (hopReq) { hopReq = false; if (playing && sled.hop()) { model.crouchV += 2.5; buzz(15); } }
  acc += dt; let n = 0;
  while (acc >= DT && n < 8) { sled.step(ctl, trees); acc -= DT; n++; }
  if (acc > DT) acc = 0;
  const alpha = acc / DT;
  rPos.copy(sled.prevPos).lerp(sled.pos, alpha); rQuat.copy(sled.prevQuat).slerp(sled.quat, alpha);
  // events from the physics
  for (const e of sled.events) {
    if (e.type === 'land') {
      const k = clamp(e.vy / 9, 0.1, 1.6);
      parts.burst(sled.pos.x, heightAt(sled.pos.x, sled.pos.z) + 0.1, sled.pos.z, Math.floor((24 + e.vy * 16) * Q.partScale), 2.5 + e.vy * 0.55, 1.2 + e.vy * 0.4, 0.5 + k * 0.35, 1.6 + k, 0.5, sled.vel);
      tracks.stamp(sled.pos.x, sled.pos.z, sled.pos.x + sled.Z.x * 0.6, sled.pos.z + sled.Z.z * 0.6, 0.8 + k * 0.5, Math.min(0.5, 0.08 + e.vy * 0.04), 0.06 + k * 0.08, 0.2);
      shake = Math.max(shake, k * 0.5); audio.thud(k); buzz(Math.round(30 + 60 * k));

      if (e.air > 0.7) { bestAir = Math.max(bestAir, e.air); toast(`LUFT ${e.air.toFixed(1).replace('.', ',')} s · ${Math.round(e.dist)} m`, 2.2); }
    } else if (e.type === 'tree') {
      emitTree(parts, trees, e.id, clamp(e.v / 10, 0.2, 1)); shake = Math.max(shake, clamp(e.v / 14, 0.1, 0.6)); audio.thud(clamp(e.v / 10, 0.2, 1)); buzz(80);
    } else if (e.type === 'brush') {
      if ((brushT.get(e.id) || -9) < time - 3) { brushT.set(e.id, time); emitTree(parts, trees, e.id, 0.25); }
    } else if (e.type === 'rock') { audio.thud(0.35); buzz(25); }
    else if (e.type === 'crack') { audio.crack(false); parts.burst(sled.pos.x, sled.pos.y - 0.4, sled.pos.z, 6, 2, 1, 0.12, 0.5, 0.5, sled.vel); buzz(12); }
    else if (e.type === 'icebreak') { holes.push([sled.pos.x, sled.pos.z, 2.6]); if (holes.length > 14) holes.shift(); tracks.stamp(sled.pos.x, sled.pos.z, sled.pos.x + 0.01, sled.pos.z, 2.9, -1, 0); audio.crack(false); }
    else if (e.type === 'sink') {
      parts.burst(sled.pos.x, levelZ(sled.pos.z) + 0.1, sled.pos.z, Math.floor(50 * Q.partScale), 4, 5, 0.22, 1.1, 0.4, null);
      audio.crack(true); audio.thud(0.8); buzz([60, 40, 120]); shake = 0.5; toast(e.water ? 'ÖPPET VATTEN · för långsamt' : 'ISEN BRAST · för långsamt', 2.6);
    } else if (e.type === 'drowned') { sunk++; respawnT = 1.1; endRun('SJÖNK'); }
    else if (e.type === 'tree' && e.v > 6.5) endRun('TRÄD');
    else if (e.type === 'flip') endRun('VURPA');
  }
  sled.events.length = 0;
  if (respawnT > 0) { respawnT -= dt; if (respawnT <= 0) { sled.safeT = sled.safeT || 1; sled.place(sled.safe.x, sled.safe.z, sled.safeYaw); for (const l of lastC) l.ok = false; rPos.copy(sled.pos); rQuat.copy(sled.quat); camPos.copy(sled.pos); camPos.y += 3; scenic.t = 99; toast('Tillbaka på fast mark. Över öppet vatten gäller full gas.', 3.5); } }
  model.root.position.copy(rPos); model.root.quaternion.copy(rQuat);
  model.update(sled, dt, ctl);
  // tracks: two ski grooves and the trench of the track
  tracks.center(sled.pos.x, sled.pos.z);
  for (let i = 0; i < 4; i++) {
    const L = lastC[i]; let x, z, on, w, depth, soft;
    const D = sled.surf ? 0 : sled.powder;
    if (i < 2) { const c = sled.c[i]; x = c.p.x; z = c.p.z; on = c.on && !sled.surf; w = 0.16; depth = c.sink + c.base + 0.03 + 0.1 * D; soft = 0.35; }
    else if (i === 2) { const a = sled.c[2], b = sled.c[3]; on = (a.on || b.on) && !sled.surf; x = (a.p.x + b.p.x) / 2; z = (a.p.z + b.p.z) / 2; w = 0.36; depth = (a.sink + b.sink) / 2 + a.base + sled.dig + 0.05 + 0.25 * D; soft = 0.6; }
    else { on = !sled.surf && (sled.hull > 200 || sled.c[2].on); x = sled.pos.x + sled.Z.x * 0.3; z = sled.pos.z + sled.Z.z * 0.3; w = 0.74; depth = clamp((sled.c[2].sink + sled.c[0].sink) * 0.5 + 0.42 * D, 0, 0.62); soft = 0.15; }
    if (on) { if (L.ok && Math.hypot(x - L.x, z - L.z) < 4) tracks.stamp(L.x, L.z, x, z, w, depth, depth * 0.18 + 0.02, soft); L.x = x; L.z = z; }
    L.ok = on;
  }
  tracks.flush();
  // particles
  if (playing || state === 'menu') emitSled(parts, sled, dt, Q);
  camera.getWorldDirection(tmp); tmp.y = 0; tmp.normalize();
  emitAmbient(parts, camera.position, tmp, dt, Q, 1.1 + 0.5 * Math.sin(time * 0.13));
  parts.update(dt, windV);
  updateCamera(dt);
  // light
  const fast = timeSkip > 0 ? 70 : 1; if (timeSkip > 0) timeSkip -= dt;
  sky.update(dt, (state === 'pause' ? 0 : timeSpeed) * fast);
  U.uTime.value = time;
  // headlight
  const lampOn = sky.elev < 2.5;
  tmp.copy(model.headlight).applyQuaternion(rQuat).add(rPos); U.uHeadPos.value.copy(tmp);
  tmp2.set(0, -0.1, 1).normalize().applyQuaternion(rQuat); U.uHeadDir.value.copy(tmp2);
  const hk = lampOn ? sm(2.5, -3, sky.elev) : 0; U.uHeadCol.value.set(0.42 * hk, 0.4 * hk, 0.36 * hk);
  model.lampMat.uniforms.uEmis.value = 6 + 30 * hk;
  U.uSledInv.value.compose(rPos, rQuat, tmp.set(1, 1, 1)).invert();
  // HUD
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').classList.remove('on'); }
  if (playing) {
    const rel = sled.pos.y - floorY(sled.pos.z); if (sled.grounded && rel > hi + 12) { hi = rel; if (hi > 120) toast(`HIGHMARK ${Math.round(hi)} m`, 2); }
    // the score is how far down the course the sled has come
    if (restartT <= 0) { score = Math.max(score, COURSE.z0 - sled.pos.z); if (sled.pos.z < COURSE.z1) endRun('MÅL'); else if (Math.abs(sled.pos.x - courseX(sled.pos.z)) > 90 && sled.pos.z < COURSE.z0) endRun('UTANFÖR BANAN'); }
    else if ((restartT -= dt) <= 0) { score = 0; runT = 0; sled.place(spawn.x, spawn.z, Math.atan2(courseX(COURSE.z0 - 12) - spawn.x, -12)); for (const l of lastC) l.ok = false; }
    if (sled.stuckT > 4 && score > 30) endRun('FAST');
    if (sled.stuckT > 1.3 && toastT <= 0.3) toast(touch ? 'FAST · gunga loss: luta vänster–höger, eller backa' : 'FAST · gunga loss med Q och E, eller backa med S', 1.2);
  }
  hud();
  audio.update({ rpm: sled.rpm + (sled.rpm < 1700 ? Math.sin(time * 9) * 40 : 0), thr: playing ? sled.throttle : 0, load: clamp(sled.thrust / 2600, 0, 1), vt: sled.vt, speed: sled.speed, slip: sled.slip, ground: sled.grounded });
}
const IDLE = { throttle: 0, brake: 0, steer: 0, lean: 0, pitch: 0 };

let hudSpeed = -1, hudPhase = '', hudRpm = -1;
function hud() {
  if (barsOn !== !!(inp.manual || inp.counter)) { barsOn = !!(inp.manual || inp.counter); $('bars').style.display = barsOn ? 'block' : 'none'; }
  if (barsOn) {
    $('barsLean').style.transform = `rotate(${((inp.counter ? sled.lean : inp.lean) * 26).toFixed(1)}deg)`; $('barsSteer').style.transform = `translateX(${(inp.steer * 52).toFixed(0)}px)`;
    const bite = sled.counter > 0.45 && Math.abs(inp.counter ? sled.lean : inp.lean) > 0.3 && sled.carve > 0.5;
    if (bite !== biteOn) { biteOn = bite; $('barsLean').classList.toggle('on', bite); if (bite) buzz(14); }
  }
  const v = Math.round(sled.speed * 3.6); if (v !== hudSpeed) { hudSpeed = v; $('speed').textContent = v; }
  const r = Math.round(clamp((sled.rpm - 1000) / 7600, 0, 1) * 50) / 50; if (r !== hudRpm) { hudRpm = r; $('rpm').style.transform = `scaleX(${r})`; $('rpm').classList.toggle('hot', sled.rpm > 7900); }
  if (sky.phase !== hudPhase) { hudPhase = sky.phase; $('phase').textContent = hudPhase; }
  if (frameNo % 6 === 0) $('score').textContent = `${Math.round(score)} m` + (best ? `  ·  rekord ${best} m` : '');
  if (frameNo % 20 === 0) $('alt').textContent = `${Math.round(sled.pos.y)} m ö.h.` + (hi > 60 ? ` · highmark ${Math.round(hi)} m` : '');
}

// ---------------------------------------------------------------- camera
// Chase views sit close to the sled. Scenic cuts between film shots: a fly-by, a slow orbit, a low front tracking shot, a high wide.
const CAMS = [{ n: 'Nära', d: 3.9, h: 1.45, la: 2.4 }, { n: 'Låg', d: 3.2, h: 0.7, la: 3 }, { n: 'Bred', d: 7.5, h: 2.7, la: 4 }, { n: 'Förare', pov: 1 }, { n: 'Sida', side: 1, d: 5.2, h: 1.1, la: 1.2 }, { n: 'Scenic', scenic: 1 }];
let povNow = false;
const scenic = { shot: -1, t: 99, dur: 6, p: new THREE.Vector3(), side: 1, ang: 0 }, sideV = new THREE.Vector3();
function updateCamera(dt) {
  const sp = sled.speed, C = CAMS[state === 'menu' ? 5 : camMode], Z = sled.Z;
  tmp.set(Z.x, 0, Z.z); if (tmp.lengthSq() < 1e-4) tmp.set(0, 0, 1); tmp.normalize();
  if (sp > 2) { const k = sm(2, 12, sp) * 0.65; tmp.multiplyScalar(1 - k).addScaledVector(tmp2.set(sled.vel.x, 0, sled.vel.z).normalize(), k).normalize(); }
  camDir.lerp(tmp, 1 - Math.exp(-3.2 * dt)).normalize(); sideV.set(camDir.z, 0, -camDir.x);
  let fov = 58 + 14 * sm(6, 32, sp), cut = false, kp = 1 - Math.exp(-8 * dt), ky = 1 - Math.exp(-5 * dt), roll = -sled.roll * 0.1;
  look.copy(rPos); look.y += 0.75;
  if (C.pov) {
    // on the bars, just behind the rider's helmet
    // the rider's eyes: bars, hood and ski tips in the lower part of the frame, the line ahead above them
    tmp.copy(rPos).addScaledVector(sled.Y, 1.42 + 0.2 * model.stand - model.crouch * 0.6).addScaledVector(Z, -0.52 + 0.06 * model.stand).addScaledVector(sled.X, -model.leanS * (0.22 + 0.2 * model.stand)); camPos.copy(tmp); kp = ky = 1;
    look.copy(rPos).addScaledVector(Z, 4.2).addScaledVector(sled.Y, -0.4).addScaledVector(sideV, -inp.steer * 1.2); roll = -sled.roll * (inp.manual && touch ? 0.9 : 0.55); fov = 76 + 8 * sm(6, 32, sp);
  } else if (C.scenic) {
    scenic.t += dt;
    const far = camPos.distanceTo(rPos);
    if (scenic.t > scenic.dur || far > 70 || (scenic.shot === 0 && scenic.t > 1.5 && far > 34)) {
      scenic.shot = (scenic.shot + 1) % 4; scenic.t = 0; scenic.side = Math.random() < 0.5 ? 1 : -1; scenic.dur = 5 + Math.random() * 2.5; cut = true;
      if (scenic.shot === 0) { // fly-by: the camera waits beside the line and the sled comes past
        scenic.p.copy(rPos).addScaledVector(camDir, 10 + sp * 2.0).addScaledVector(sideV, scenic.side * (5 + Math.random() * 4)); scenic.p.y = heightAt(scenic.p.x, scenic.p.z) + 0.9 + Math.random();
      }
      scenic.ang = Math.atan2(camDir.x, camDir.z) + Math.PI + scenic.side * 0.9;
    }
    if (scenic.shot === 0) { tmp.copy(scenic.p); fov = 34; kp = ky = 1; }
    else if (scenic.shot === 1) { scenic.ang += dt * 0.28 * scenic.side; tmp.set(rPos.x + Math.sin(scenic.ang) * 8.5, rPos.y + 2.6, rPos.z + Math.cos(scenic.ang) * 8.5); fov = 46; }
    else if (scenic.shot === 2) { tmp.copy(rPos).addScaledVector(camDir, 7.5 + sp * 0.12).addScaledVector(sideV, scenic.side * 2.6); tmp.y += 0.5; fov = 42; }
    else { tmp.copy(rPos).addScaledVector(camDir, -20).addScaledVector(sideV, scenic.side * 11); tmp.y += 10; fov = 40; look.addScaledVector(camDir, 6); }
    roll = 0;
  } else if (C.side) {
    tmp.copy(rPos).addScaledVector(sideV, C.d).addScaledVector(camDir, 1.5 + sp * 0.06); tmp.y += C.h; look.addScaledVector(camDir, C.la);
  } else {
    tmp.copy(rPos).addScaledVector(camDir, -(C.d + sp * 0.035 + (sled.air > 0.2 ? 0.8 : 0))); tmp.y += C.h;
    look.addScaledVector(camDir, C.la + sp * 0.08);
  }
  if (cut || camPos.distanceTo(tmp) > 60) camPos.copy(tmp);
  else { camPos.x += (tmp.x - camPos.x) * kp; camPos.z += (tmp.z - camPos.z) * kp; camPos.y += (tmp.y - camPos.y) * ky; }
  // keep the chase camera out of the trees
  if (!C.pov) trees.near(camPos.x, camPos.z, 2.4, (id, dx, dz, d) => { if (camPos.y < trees.y[id] + trees.h[id]) { const k = (2.4 - d) / Math.max(d, 0.05); camPos.x += dx * k; camPos.z += dz * k; } });
  const minY = heightAt(camPos.x, camPos.z) + (C.pov ? 0.2 : 0.55); if (camPos.y < minY) camPos.y = minY;
  povNow = !!C.pov; const nr = povNow ? 0.08 : 0.35; if (camera.near !== nr) { camera.near = nr; camera.updateProjectionMatrix(); }
  shake = Math.max(0, shake - dt * 1.8);
  const eng = state === 'play' && !C.scenic ? 0.003 * sled.throttle + 0.0004 * sp + shake * 0.1 : 0;
  camera.position.copy(camPos); camera.position.x += (Math.random() - 0.5) * eng; camera.position.y += (Math.random() - 0.5) * eng;
  camera.up.set(0, 1, 0); camera.lookAt(look);
  camera.rotateZ(roll * (state === 'play' ? 1 : 0));
  if (cut) camera.fov = fov;
  if (Math.abs(fov - camera.fov) > 0.05) { camera.fov = damp(camera.fov, fov, 3, dt); camera.updateProjectionMatrix(); }
  camera.updateMatrixWorld(true);
}

// ---------------------------------------------------------------- render
function render() {
  if (!VIEW.w) return;
  camera.getWorldDirection(tmp);
  terrain.update(camera.position.x, camera.position.z, tmp.x, tmp.z);
  terrain.updateShadow(false);
  if (frameNo % 12 === 1) trees.updateLOD(camera.position.x, camera.position.z);
  sky.dome.visible = false; parts.mesh.visible = false; flakes.mesh.visible = false; terrain.group.visible = false;
  shadows.update(scene, camera, U.uSunDir.value);
  if (U.uHeadCol.value.x > 0) shadows.updateHead(scene, U.uHeadPos.value, U.uHeadDir.value);
  sky.dome.visible = true; parts.mesh.visible = true; flakes.mesh.visible = true; terrain.group.visible = true;
  // from the rider's eyes his own head and body are not drawn (they still cast their shadow)
  for (const m of model.povHide) m.visible = !povNow;
  terrain.shared.uGlitter.value = sky.keyIsMoon ? 0.5 : 1;
  flakes.u.uPx.value = post.h / (2 * Math.tan(camera.fov * Math.PI / 360));
  renderer.setRenderTarget(post.scene); renderer.setClearColor(0x000000, 0); renderer.clear();
  renderer.render(scene, camera);
  post.finish(camera, sky, null);
  for (const m of model.povHide) m.visible = true;
}
function fullH() { return window.visualViewport ? visualViewport.height : innerHeight; }
function resize() {
  const H = fullH(), b = document.body, rot = touch && H > innerWidth * 1.05, w = rot ? H : innerWidth, h = rot ? innerWidth : H;
  VIEW.w = w; VIEW.h = h; VIEW.rot = rot; b.classList.toggle('rot', rot); b.style.width = rot ? w + 'px' : ''; b.style.height = rot ? h + 'px' : '';
  const pr = Q.dpr * Q.scale * Q.dyn, pw = Math.round(w * pr), ph = Math.round(h * pr);
  renderer.setSize(pw, ph, false); if (post) post.setSize(pw, ph);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  if (shadows) shadows.fit(camera.aspect, 76);
}

let lastT = 0, ema = 16, slow = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const raw = now - lastT; lastT = now; if (raw > 500 || raw <= 0) return;
  const dt = Math.min(raw / 1000, 1 / 20);
  step(dt); render();
  // hold the frame rate by trading resolution
  ema += (raw - ema) * 0.05;
  if (frameNo % 45 === 0 && state === 'play') {
    if (ema > 21 && Q.dyn > 0.76) { Q.dyn = Math.max(0.75, Q.dyn - 0.1); resize(); }
    else if (ema > 21 && AUTO && level > 0) { if (++slow >= 2) { slow = 0; quick = 0; applyLevel(level - 1); Q.dyn = 0.85; resize(); } }
    else if (ema > 21 && Q.dyn > 0.56) { Q.dyn = Math.max(0.55, Q.dyn - 0.1); resize(); }
    else if (ema > 30 && !AUTO && Q.tier > 0 && ++slow === 4) toast('Hackar det? Välj lägre grafik i pausmenyn', 4);
    else if (ema < 14.5 && Q.dyn < 1) { Q.dyn = Math.min(1, Q.dyn + 0.05); resize(); }
    else if (ema < 12.5 && AUTO && level < 2 && ++quick >= 8) { quick = 0; slow = 0; applyLevel(level + 1); }
    else if (ema >= 12.5 && ema <= 21) { slow = 0; quick = 0; }
  }
}
let quick = 0;

addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
setupTouch();
window.__ps = { heightAt, courseX, THREE, sled, inp, keys, Q, U, step, render, renderer, camera, scene, audio, get sky() { return sky; }, get terrain() { return terrain; }, get trees() { return trees; }, get parts() { return parts; }, get post() { return post; }, get tracks() { return tracks; }, get model() { return model; },
  start, state: () => state, level: () => level, applyLevel, setTime: (t) => { sky.setTime(t, true); for (let i = 0; i < 3; i++) terrain.updateShadow(true); }, setCam: (m) => { camMode = m; scenic.t = 99; }, scenic, sim(secs, input) { state = 'play'; for (let t = 0; t < secs; t += 1 / 60) { Object.assign(keys, input || {}); step(1 / 60); } }, ready: false };
boot().then(() => { window.__ps.ready = true; }).catch((e) => { console.error(e); $('bootMsg').textContent = 'Något gick fel: ' + e.message; });
