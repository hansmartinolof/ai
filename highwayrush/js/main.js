// Highway Rush: game loop, driving model, scoring, camera, interface.
import * as THREE from './three.module.min.js';
import { clamp, lerp, sm, damp, rng, noise2, canvasTex } from './util.js';
import { LW, MEDIAN, roadX, roadY, roadDX, roadDY, roadDDX, laneU, uRight, zoneAt, lanesAt, openLanes } from './track.js';
import { Sky } from './sky.js';
import { World, Glow } from './world.js';
import { Post } from './post.js';
import { CARS, PAINTS, RIMS, RIM_COLORS, buildPlayerCar, disposeCar, envMats } from './cars.js';
import { Traffic } from './traffic.js';
import { GameAudio } from './audio.js';
import { Flight, groundH, wingGeo } from './flight.js';

const TEST = location.search.includes('hrtest');
const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.round(n).toLocaleString('sv-SE');

// ---------- save data ----------
const KEY = 'highwayrush.v1';
const save = { career: 0, best: [], car: 0, paint: {}, rim: {}, rimC: {}, longest: 0, top: 0, runs: 0, name: '', set: { music: 60, sfx: 80, gfx: 'auto', blur: 1, shake: 1, vib: 1 } };
try { const d = JSON.parse(localStorage.getItem(KEY) || 'null') || window.claude?.hot?.data; if (d) { Object.assign(save, d, { set: Object.assign(save.set, d.set || {}) }); } } catch (e) { /* storage unavailable */ }
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) { /* ignore */ } };
try { window.claude?.hot?.snapshot?.(() => save); } catch (e) { /* ignore */ }
const unlocked = (i) => save.career >= CARS[i].unlock;

// ---------- renderer ----------
const canvas = $('gl');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false }); } catch (e) { renderer = null; }
if (!renderer || !renderer.capabilities.isWebGL2) { $('nogl').style.display = 'flex'; $('boot').classList.add('done'); throw new Error('WebGL2 missing'); }
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 9000);
const sky = new Sky(scene, renderer);
const world = new World(scene, sky);
const N_GLOW = 36 * 2 + 8;
const glow = new Glow(scene, N_GLOW);
const traffic = new Traffic(scene, glow, 8);
const post = new Post(renderer);
const flight = new Flight(scene);
const audio = new GameAudio();
audio.musicVol = save.set.music / 100; audio.sfxVol = save.set.sfx / 100;

// blob shadows keep every vehicle grounded, also at night and beyond the shadow map
const blobs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
  map: canvasTex(64, 128, (g, w, h) => { const gr = g.createRadialGradient(32, 64, 4, 32, 64, 62); gr.addColorStop(0, 'rgba(0,0,0,.85)'); gr.addColorStop(0.5, 'rgba(0,0,0,.6)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.setTransform(1, 0, 0, 1, 0, 0); g.scale(1, 1); g.fillStyle = gr; g.save(); g.translate(32, 64); g.scale(0.5, 1); g.translate(-32, -64); g.fillRect(-64, 0, 192, 128); g.restore(); }, { repeat: false }),
  transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16, color: 0x000000 }), 37);
blobs.frustumCulled = false; blobs.renderOrder = 1; scene.add(blobs);
const headlight = new THREE.SpotLight(0xfff0dc, 0, 190, 0.62, 0.75, 1.35);
scene.add(headlight, headlight.target);

// ---------- particles ----------
class Particles {
  constructor(n, additive) {
    this.n = n; this.i = 0; this.add = additive;
    this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3); this.c = new Float32Array(n * 4); this.sz = new Float32Array(n); this.life = new Float32Array(n); this.max = new Float32Array(n); this.gr = new Float32Array(n);
    const g = this.g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3)); g.setAttribute('col', new THREE.BufferAttribute(this.c, 4)); g.setAttribute('size', new THREE.BufferAttribute(this.sz, 1));
    this.mat = new THREE.ShaderMaterial({ uniforms: { uScale: { value: 500 } }, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute float size; attribute vec4 col; varying vec4 vC; uniform float uScale; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(size*uScale/max(-mv.z,.5),0.,300.); vC=col; }`,
      fragmentShader: `varying vec4 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,${additive ? '.0' : '.2'},d); gl_FragColor=vec4(vC.rgb,vC.a*a); }` });
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 6; scene.add(this.pts);
  }
  spawn(x, y, z, vx, vy, vz, life, size, r, g, b, grow = 0) {
    const i = this.i; this.i = (i + 1) % this.n;
    this.p.set([x, y, z], i * 3); this.v.set([vx, vy, vz], i * 3); this.c.set([r, g, b, 1], i * 4); this.sz[i] = size; this.life[i] = this.max[i] = life; this.gr[i] = grow;
  }
  update(dt, gravity) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt; const o = i * 3;
      this.v[o + 1] += gravity * dt;
      this.p[o] += this.v[o] * dt; this.p[o + 1] += this.v[o + 1] * dt; this.p[o + 2] += this.v[o + 2] * dt;
      this.sz[i] += this.gr[i] * dt;
      const k = Math.max(0, this.life[i] / this.max[i]); this.c[i * 4 + 3] = this.add ? k : k * 0.2;
      if (this.life[i] <= 0) this.sz[i] = 0;
    }
    const a = this.g.attributes; a.position.needsUpdate = a.col.needsUpdate = a.size.needsUpdate = true;
  }
}
const sparks = new Particles(1100, true), smoke = new Particles(160, false);

// ---------- player ----------
let car = null, carKey = '';
const pl = { s: 60, u: laneU(1), v: 30, yaw: 0, yawV: 0, vLat: 0, steer: 0, rpm: 3000, gear: 2, shiftT: 0, nitro: 0.4, nitroOn: false, acc: 0, slip: 0, scrape: 0,
  roll: 0, pitch: 0, len: 4.5, width: 1.92, fly: false, h: 0, vh: 0, fp: 0, bank: 0, tube: false, zt: '', fireT: 0, wing: 0, crashed: false, cr: null, gas: 0, brake: 0, hand: 0, popT: 0 };
const GEARS = [0.19, 0.31, 0.44, 0.58, 0.73, 0.89, 1.12];
function ensureCar(idx) {
  const c = CARS[idx], p = save.paint[c.id] ?? idx % PAINTS.length, r = save.rim[c.id] ?? idx % RIMS.length, rc = save.rimC[c.id] ?? (idx % 2);
  const key = [idx, p, r, rc].join('-'); if (key === carKey) return;
  if (car) { scene.remove(car.group); disposeCar(car); }
  car = buildPlayerCar(c, PAINTS[p].hex, r, RIM_COLORS[rc].hex); carKey = key; car.idx = idx;
  car.group.rotation.order = 'YXZ'; scene.add(car.group);
  car.wings = new THREE.Mesh(wingGeo(car.width / 2), flight.wingMat); car.wings.castShadow = true; car.wings.scale.x = 0.02; car.wings.visible = false; car.body.add(car.wings);
  pl.len = car.len; pl.width = car.width;
}

// ---------- input ----------
let hudCache = {};
const keys = {}, inp = { steer: 0, gas: 0, brake: 0, hand: 0, nitro: 0 }, drag = { tGas: 0, tBrake: 0, pGas: 0, pBrake: 0 }, aim = { lock: null, dir: new THREE.Vector3(), org: new THREE.Vector3() };
const VIEW = { w: innerWidth, h: innerHeight, rot: false };
// Tilt steering: the roll of the phone in the plane of its screen, from the orientation sensor.
const gyro = { asked: false, live: false, steer: 0, last: 0, pitch: 0, p0: null };
let lastPad = null, flyBuzz = 0;
// Haptics: phone vibration where the browser has it, rumble on a gamepad.
function buzz(p, strong = 0.5) {
  if (!save.set.vib) return;
  try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* not available */ }
  try { const a = lastPad && lastPad.vibrationActuator; if (a && a.playEffect) a.playEffect('dual-rumble', { duration: Array.isArray(p) ? p.reduce((x, y) => x + y, 0) : p, strongMagnitude: strong, weakMagnitude: strong * 0.6 }).catch(() => {}); } catch (e) { /* not available */ }
}
function onTilt(e) {
  if (e.beta === null || e.gamma === null) return;
  const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180, ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b);
  gyro.live = true; gyro.last = performance.now();
  // pitch: how far the screen leans back, measured from where the phone was held when the run began
  const lean = Math.atan2(Math.cos(b) * Math.cos(g), Math.hypot(ux, uy)) * 180 / Math.PI;
  if (gyro.p0 === null) gyro.p0 = lean;
  const dp = lean - gyro.p0; gyro.pitch = Math.abs(dp) < 5 ? 0 : Math.sign(dp) * Math.min(1, (Math.abs(dp) - 5) / 15);
  if (Math.hypot(ux, uy) < 0.3) return;                       // lying flat: no usable roll
  const ang = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0);
  const neutral = VIEW.rot ? -90 : ang === 90 ? -90 : (ang === 270 || ang === -90) ? 90 : ang === 180 ? 180 : 0;
  let d = Math.atan2(-ux, uy) * 180 / Math.PI - neutral; d = ((d + 540) % 360) - 180;
  const a = Math.abs(d) < 1.5 ? 0 : (Math.abs(d) - 1.5) / 24;
  gyro.steer = Math.sign(d) * Math.min(1, a);
}
function enableTilt() {
  if (gyro.asked || !window.DeviceOrientationEvent) { gyro.asked = true; return; }
  gyro.asked = true;
  const go = () => addEventListener('deviceorientation', onTilt);
  try { if (typeof DeviceOrientationEvent.requestPermission === 'function') DeviceOrientationEvent.requestPermission().then((r) => { if (r === 'granted') go(); }).catch(() => {}); else go(); } catch (e) { /* blocked */ }
}
function goLandscape() {
  try { const el = document.documentElement, p = !document.fullscreenElement && el.requestFullscreen ? el.requestFullscreen() : Promise.resolve();
    Promise.resolve(p).catch(() => {}).then(() => { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); }); } catch (e) { /* not allowed here */ }
}
const MAP = { KeyW: 'gas', ArrowUp: 'up', KeyS: 'brake', ArrowDown: 'down', KeyX: 'fire', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', ShiftLeft: 'nitro', ShiftRight: 'nitro', Space: 'hand' };
let padPrev = {};
function readInput() {
  let steer = (keys.right ? 1 : 0) - (keys.left ? 1 : 0), gas = keys.gas ? 1 : 0, brake = keys.brake ? 1 : 0, hand = keys.hand ? 1 : 0, nitro = keys.nitro ? 1 : 0, analog = false, pitch = (keys.up ? 1 : 0) - (keys.down ? 1 : 0), fire = keys.fire || (keys.hand && pl.fly) ? 1 : 0;
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const gp of pads) {
    if (!gp || !gp.connected) continue;
    lastPad = gp;
    const ax = gp.axes[0] || 0, b = (i) => (gp.buttons[i] ? gp.buttons[i].value : 0);
    if (Math.abs(ax) > 0.12) { steer = Math.sign(ax) * Math.pow((Math.abs(ax) - 0.12) / 0.88, 1.4); analog = true; }
    if (b(14) > 0.5) steer = -1; if (b(15) > 0.5) steer = 1;
    gas = Math.max(gas, b(7)); brake = Math.max(brake, b(6)); nitro = Math.max(nitro, b(0) > 0.5 ? 1 : 0); hand = Math.max(hand, b(2) > 0.5 || b(1) > 0.5 ? 1 : 0);
    const ay = gp.axes[1] || 0; if (Math.abs(ay) > 0.2) pitch = clamp(ay * 1.3, -1, 1); if (b(12) > 0.5) pitch = 1; if (b(13) > 0.5) pitch = -1; if (b(5) > 0.5) fire = 1;
    const edge = (i) => { const d = b(i) > 0.5, was = padPrev[i]; padPrev[i] = d; return d && !was; };
    if (edge(3)) nextCam(); if (edge(9)) togglePause();
    if (edge(0) && (ui === 'over' || (ui === 'menu' && save.name))) startRun();
    break;
  }
  if (document.body.classList.contains('touch')) {
    const both = keys.tGas && keys.tBrake;
    if (keys.tGas) gas = 1; if (keys.tBrake && !both) brake = 1; if (both) nitro = 1;
    const tilt = gyro.live && performance.now() - gyro.last < 1000;
    if (tilt) { steer = gyro.steer; analog = true; } else if (keys.tGas || keys.tBrake) { steer = clamp(drag.tGas + drag.tBrake, -1, 1); analog = true; }
    if (keys.tGas || keys.tBrake) pitch = clamp(drag.pGas + drag.pBrake, -1, 1); if (tilt && Math.abs(gyro.pitch) > Math.abs(pitch)) pitch = gyro.pitch; if (pl.fly && aim.lock) fire = 1;
    if (hudCache.nos !== both) { hudCache.nos = both; $('touch').classList.toggle('nos', !!both); }
    if (ui === 'play' && hudCache.tilt !== tilt) { hudCache.tilt = tilt; const el = $('steerInfo'); el.textContent = tilt ? 'Luta för att styra · luta bakåt för att lyfta · båda tummarna = NOS' : 'Lutningssensorn svarar inte här · dra tummen i sidled för att styra'; el.style.opacity = 1; clearTimeout(el.t); el.t = setTimeout(() => { el.style.opacity = 0; }, 6000); }
  }
  inp.steer = steer; inp.analog = analog; inp.gas = gas; inp.brake = brake; inp.hand = hand; inp.nitro = nitro; inp.pitch = pitch; inp.fire = fire;
}

// ---------- run state ----------
let ui = 'boot', state = 'menu', runTime = 0, tDay = 0, timeScale = 1, camMode = 0, fade = 1, flash = 0, shake = 0, time = 0, settingsBack = 'menu', seed = 1;
const sc = { score: 0, dist: 0, mult: 1, comboT: 0, overtakes: 0, near: 0, maxMult: 1, top: 0, t250: 0, t300: 0, start: 0 };
function setUI(v) { ui = v; document.body.dataset.ui = v; }

function resetPlayer(s, v) {
  Object.assign(pl, { s, u: laneU(1), v, yaw: 0, yawV: 0, vLat: 0, steer: 0, gear: 2, shiftT: 0, nitro: 0.25, fuel: 1, nitroOn: false, crashed: false, cr: null, slip: 0, scrape: 0, roll: 0, pitch: 0, acc: 0, fly: false, h: 0, vh: 0, fp: 0, bank: 0, tube: false, fireT: 0, inv: 0 });
  cam.h = 0; flight.reset();
  cam.u = pl.u; cam.dist = 6.4; cam.fov = 60; cam.blend = 0;
}
function startRun() {
  bank();
  audio.init(); audio.intensity = 1;
  if (document.body.classList.contains('touch')) { enableTilt(); goLandscape(); }
  gyro.p0 = null;
  if (!unlocked(save.car)) save.car = 0;
  ensureCar(save.car);
  seed++; world.reset(); traffic.reset(60, seed);
  resetPlayer(60, 34);
  Object.assign(sc, { score: 0, dist: 0, mult: 1, comboT: 0, overtakes: 0, near: 0, maxMult: 1, top: 0, t250: 0, t300: 0, start: pl.s, kills: 0, hinted: false, crashes: 0, banked: false });
  kickT = -4; fw.length = 0; $('kick').classList.remove('on');
  runTime = 0; tDay = 0; timeScale = 1; state = 'play'; fade = 1; flash = 0; shake = 0;
  world.update(pl.s, 99);
  $('toasts').innerHTML = ''; $('hint').style.opacity = 1; setTimeout(() => { $('hint').style.opacity = 0; }, 6000);
  setUI('play'); hudCache = {};
}
function toMenu() {
  bank();
  state = 'menu'; audio.intensity = 0; timeScale = 1;
  ensureCar(save.car);
  world.reset(); traffic.reset(200, 7); resetPlayer(200, 30); pl.u = laneU(2); cam.u = pl.u;
  sky.setTime(0.03); world.update(pl.s, 99); fade = 1;
  refreshMenu(); setUI('menu');
}
function togglePause() {
  if (ui === 'play' && state === 'play') { setUI('pause'); audio.update({ rpm: 1000, load: 0, speed: 0, slip: 0, nitro: 0, scrape: 0, tunnel: 0, on: false }, 0.1); }
  else if (ui === 'pause') setUI('play');
  else if (ui === 'settings' && settingsBack === 'pause') setUI('pause');
}
function nextCam() { camMode = (camMode + 1) % 3; }
function fullscreen() {
  try { if (document.fullscreenElement) document.exitFullscreen(); else (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen).call(document.documentElement).catch(() => {}); } catch (e) { /* not allowed here */ }
}

// ---------- scoring ----------
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const diff = () => (state === 'menu' ? 0.2 : clamp(0.3 + sc.dist / 9000, 0, 1));
let kickT = -99;
// Now and then a big moment gets the driver's name on screen.
function kick(p) { if (runTime - kickT < 7 || Math.random() > p) return; setTimeout(() => { if (state === 'play') showKick(); }, 500); kickT = runTime; }
// The big one: name across the screen, rockets and explosions in the sky ahead.
const fw = [];
function showKick() {
  kickT = runTime;
  const el = $('kick'); $('kickName').textContent = (save.name || 'Förare').toUpperCase();
  el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
  flash = Math.max(flash, 0.22); shake += 0.5; buzz([40, 50, 40, 50, 60], 0.5);
  for (let i = 0; i < 8; i++) fw.push({ t: runTime + i * 0.26 + Math.random() * 0.1, side: (i % 2 ? 1 : -1) * (5 + Math.random() * 24), up: 7 + Math.random() * 15, ahead: 34 + Math.random() * 44, hue: Math.random(), lit: false });
}
function fireworks() {
  if (!fw.length) return;
  const g = car.group, fwd = _v.set(0, 0, -1).applyQuaternion(g.quaternion), right = _v2.set(1, 0, 0).applyQuaternion(g.quaternion), vx = fwd.x * pl.v, vz = fwd.z * pl.v;
  for (let i = fw.length - 1; i >= 0; i--) {
    const f = fw[i], x = g.position.x + fwd.x * f.ahead + right.x * f.side, z = g.position.z + fwd.z * f.ahead + right.z * f.side, y = g.position.y + f.up;
    if (!f.lit && runTime > f.t) {                       // rocket trail going up
      f.lit = true; audio.rocket();
      for (let k = 0; k < 14; k++) sparks.spawn(x, y - 22 + k * 1.4, z, vx, 46, vz, 0.2 + k * 0.022, 0.3, 6, 4, 2);
    }
    if (runTime > f.t + 0.42) {                          // burst
      _c3.setHSL(f.hue, 1, 0.55);
      const n = 100, sp = 17 + Math.random() * 11;
      sparks.spawn(x, y, z, vx, 0, vz, 0.28, 9, 5, 4.5, 4);
      for (let k = 0; k < n; k++) {
        const a = Math.random() * 6.283, b = Math.acos(2 * Math.random() - 1), q = sp * (0.75 + Math.random() * 0.35), w = Math.random() < 0.15;
        sparks.spawn(x, y, z, vx + Math.sin(b) * Math.cos(a) * q, Math.cos(b) * q + 4, vz + Math.sin(b) * Math.sin(a) * q, 1.0 + Math.random() * 0.9, 0.42 + Math.random() * 0.36, w ? 8 : _c3.r * 9 + 0.4, w ? 8 : _c3.g * 9 + 0.4, w ? 8 : _c3.b * 9 + 0.4);
      }
      for (let k = 0; k < 4; k++) smoke.spawn(x + (Math.random() - 0.5) * 4, y + (Math.random() - 0.5) * 4, z, vx * 0.9, 1, vz * 0.9, 1.2, 3, 0.35, 0.3, 0.3, 5);
      audio.boom(0.55); flash = Math.max(flash, 0.1); shake += 0.12;
      fw.splice(i, 1);
    }
  }
}
const _c3 = new THREE.Color();
function toast(text, pts, big) {
  const t = document.createElement('div'); t.className = 'toast' + (big ? ' big' : ''); t.innerHTML = text + (pts ? `<b>+${fmt(pts)}</b>` : '');
  const box = $('toasts'); box.prepend(t); while (box.children.length > 3) box.lastChild.remove();
  setTimeout(() => t.remove(), 1500);
}
function award(base, label, comboUp, nitro, big) {
  if (comboUp) { const m0 = sc.mult; sc.mult = Math.min(10, sc.mult + comboUp); sc.comboT = 5; sc.maxMult = Math.max(sc.maxMult, sc.mult); if ((m0 < 5 && sc.mult >= 5) || (m0 < 10 && sc.mult >= 10)) kick(1); }
  else if (sc.mult > 1) sc.comboT = Math.max(sc.comboT, 3.5);
  const pts = base * sc.mult; sc.score += pts;
  pl.nitro = Math.min(1, pl.nitro + nitro);
  if (label) { toast(label + (sc.mult > 1 ? ` ×${sc.mult}` : ''), pts, big); audio.award(big); }
}
function breakCombo() { sc.mult = 1; sc.comboT = 0; }

function checkTraffic() {
  for (const v of traffic.same) {
    if (!v.active) continue;
    const rel = v.s - pl.s, prev = v.prevRel === undefined ? rel : v.prevRel; v.prevRel = rel;
    if (rel > 0) { v.passed = false; continue; }
    if (v.passed || prev <= 0 || pl.crashed) continue;
    v.passed = true;
    if (pl.h > 3) continue;
    const dv = pl.v - v.v; if (dv < 3) continue;
    const side = Math.sign(v.u - pl.u) || 1, gap = Math.abs(pl.u - v.u) - (pl.width + v.width) / 2;
    audio.whoosh(side * clamp(1.6 - gap * 0.25, 0.3, 1), dv, v.type === 'truck' || v.type === 'bus');
    sc.overtakes++;
    if (pl.v < 22) { award(100, '', 0, 0.02); continue; }
    let threaded = false;
    if (!v.threaded && gap < 1.9) for (const w of traffic.same) {
      if (!w.active || w === v || (w.u - pl.u) * side >= 0) continue;
      if (Math.abs(w.s - v.s) > (w.len + v.len) / 2 + 6) continue;
      if (Math.abs(pl.u - w.u) - (pl.width + w.width) / 2 < 1.9) { threaded = true; w.threaded = true; break; }
    }
    if (threaded) { sc.near++; award(2000, 'MELLAN TVÅ FORDON', 3, 0.3, true); shake += 0.25; pl.fuel = Math.min(1, pl.fuel + 0.35); kick(0.6); }
    else if (gap < 0.38) { sc.near++; award(1000, 'EXTREMT NÄRA', 2, 0.18, true); shake += 0.2; pl.fuel = Math.min(1, pl.fuel + 0.25); kick(0.35); }
    else if (gap < 1.0) { sc.near++; award(500, 'NÄRA OMKÖRNING', 1, 0.09); shake += 0.1; pl.fuel = Math.min(1, pl.fuel + 0.12); }
    else award(100, gap < 3 ? 'OMKÖRNING' : '', 0, 0.03);
  }
}

// ---------- physics (fixed 120 Hz) ----------
const moveTo = (a, b, d) => (Math.abs(b - a) <= d ? b : a + Math.sign(b - a) * d);
function stepPlayer(dt) {
  const st = car.spec.stats, vmax = st.top / 3.6;
  if (pl.crashed) return stepCrash(dt);
  let gas = inp.gas, brake = inp.brake, hand = pl.fly ? 0 : inp.hand, steerIn = inp.steer, nitroIn = inp.nitro, pitchIn = state === 'play' ? inp.pitch : 0;
  if (state === 'menu') {             // attract mode: cruise on autopilot
    gas = pl.v < 30 ? 0.6 : 0; brake = 0; hand = 0; nitroIn = 0;
    steerIn = clamp((laneU(Math.min(2, Math.floor(lanesAt(pl.s + 300)) - 1)) - pl.u) * 0.25 - pl.yaw * 6, -1, 1);
    for (const v of traffic.same) if (v.active && v.s > pl.s && v.s - pl.s < 45 && Math.abs(v.u - pl.u) < 2.2 && v.v < pl.v) { gas = 0; brake = 0.25; }
  }
  pl.gas = gas; pl.brake = brake; pl.hand = hand;
  pl.steer = inp.analog ? damp(pl.steer, steerIn, 14, dt) : moveTo(pl.steer, steerIn, (steerIn === 0 || steerIn * pl.steer < 0 ? 10 : 6.5) * dt);
  // nitro
  pl.nitroOn = nitroIn > 0 && pl.nitro > 0.01 && gas > 0.1;
  if (pl.nitroOn) pl.nitro = Math.max(0, pl.nitro - dt * 0.21 / st.nitro);
  // gearbox
  const tops = GEARS, vTop = tops[pl.gear] * vmax;
  const rpmT = clamp(pl.v / vTop * 8300, 1100, 8700);
  pl.rpm = damp(pl.rpm, pl.shiftT > 0 ? rpmT * 0.82 : rpmT, 18, dt);
  if (pl.shiftT > 0) pl.shiftT -= dt;
  else if (pl.gear < 6 && pl.v > vTop * 0.965) { pl.gear++; pl.shiftT = 0.14; audio.shift(true, gas); pl.pitchKick = -0.012; }
  else if (pl.gear > 0 && pl.v < tops[pl.gear - 1] * vmax * 0.68) { pl.gear--; pl.shiftT = 0.07; audio.shift(false, gas); }
  // longitudinal
  const vm = vmax * (pl.nitroOn ? 1.085 : 1), rf = clamp(pl.rpm / 8300, 0, 1);
  let thrust = st.acc * (pl.nitroOn ? 1.65 : 1) * gas * lerp(1.3, 0.8, pl.gear / 6) * (0.74 + 0.34 * Math.sin(Math.PI * rf * 0.9)) * Math.max(0, 1 - Math.pow(pl.v / vm, 3.2));
  if (pl.shiftT > 0) thrust *= 0.1;
  const drag = 0.45 + 0.00014 * pl.v * pl.v;
  const a = thrust - drag * (gas > 0.05 ? 0.3 : 1) - brake * (pl.fly ? 7 : 18) - hand * 9 - (pl.fly ? 7 * Math.sin(pl.fp) : 0) - Math.max(0, pl.v - vm) * 0.8;
  pl.acc = damp(pl.acc, a, 12, dt);
  pl.v = Math.max(0, pl.v + a * dt);
  if (gas < 0.1 && pl.lastGas > 0.6 && pl.rpm > 5800 && pl.popT <= 0) { audio.pops(2 + Math.floor(Math.random() * 3)); pl.popT = 1.2; pl.flameT = 0.35; }
  pl.lastGas = gas; pl.popT -= dt;
  // lateral
  const vE = Math.max(pl.v, 5), maxLat = (4.4 + pl.v * 0.064) * (0.9 + 0.1 * st.grip) * (pl.fly ? 2.2 : 1);
  let yawT = pl.steer * Math.asin(Math.min(0.5, maxLat / vE)) * (hand ? 2.1 : 1) * clamp(pl.v / 4, 0, 1);
  const k = hand ? 38 : 100, c = hand ? 9 : 18.5;
  pl.yawV += ((yawT - pl.yaw) * k - pl.yawV * c) * dt; pl.yaw += pl.yawV * dt;
  const latT = pl.v * Math.sin(pl.yaw), grip = pl.fly ? 4.5 : hand ? 2.0 : 10.5 * st.grip;
  const aC = pl.fly ? 0 : -roadDDX(pl.s) * pl.v * pl.v * 0.8;
  pl.vLat += (latT - pl.vLat) * Math.min(1, grip * dt) + aC * dt;
  pl.slip = Math.abs(latT - pl.vLat) + (hand && pl.v > 12 ? 3 : 0);
  if (pl.slip > 2) pl.v = Math.max(0, pl.v - pl.slip * 0.22 * dt);
  pl.u += pl.vLat * dt; pl.s += pl.v * Math.cos(pl.yaw) * dt;
  // barriers
  const hw = pl.width / 2, uMin = -MEDIAN / 2 + 0.34 + hw, uMax = uRight(pl.s) - 0.1 - hw;
  pl.scrape = Math.max(0, pl.scrape - dt * 5); pl.inv = Math.max(0, (pl.inv || 0) - dt);
  // flight: lift off with pitch-up at speed, land softly on the road, anything else is a crash
  const zt = zoneAt(pl.s).type;
  if (!pl.fly) pl.fuel = Math.min(1, pl.fuel + dt * 0.035);
  if (!pl.fly && state === 'play' && pitchIn > 0.3 && pl.v > 42 && pl.fuel < 0.3 && time - (pl.noFuelT || 0) > 2.5) { pl.noFuelT = time; toast('FLYGBRÄNSLE SLUT · KÖR NÄRA FÖR ATT FYLLA PÅ', 0); }
  if (!pl.fly && state === 'play' && pitchIn > 0.3 && pl.v > 42 && pl.fuel >= 0.3) { pl.fly = true; pl.tube = zt === 'tunnel'; pl.fp = 0.04; toast('FLYGLÄGE', 0, true); audio.award(true); buzz(35, 0.3); }
  if (pl.fly) {
    if (zt !== 'tunnel') pl.tube = false; else if (pl.zt !== 'tunnel') pl.tube = pl.h < 5.3;
    pl.fuel = Math.max(0, pl.fuel - dt / 8);                  // about eight seconds of flight on a full tank
    const stall = pl.v < 36, dry = pl.fuel <= 0;
    let pT = stall ? -0.35 : dry ? Math.min(pitchIn * 0.33, -0.22) : pitchIn * 0.33;
    if (pl.h > 100) pT = Math.min(pT, (120 - pl.h) * 0.016);
    if (pl.h < 9 && pl.u > uMin - 0.3 && pl.u < uMax + 0.3 && (zt !== 'tunnel' || pl.tube)) pT = Math.max(pT, -0.05 - pl.h * 0.03);   // flare over the road
    pl.fp = damp(pl.fp, pT, stall ? 1.5 : 3.4, dt);
    pl.vh = pl.v * Math.sin(pl.fp); pl.h += pl.vh * dt;
    if (pl.tube && pl.h > 5.0) { pl.h = 5.0; pl.fp = Math.min(pl.fp, 0); pl.scrape = 1; }
    pl.u = clamp(pl.u, -240, 270);
    const g = groundH(pl.s, pl.u, pl.tube);
    if (pl.h <= g) {
      if (g === 0 && pl.u > uMin - 0.3 && pl.u < uMax + 0.3 && pl.vh > -14) { pl.fly = false; pl.h = 0; pl.fp = 0; pl.vh = 0; shake += 0.4; audio.bump(0.7); buzz(60, 0.5); }
      else { pl.h = g; crash(null, 30); return; }
    } else if (zt === 'city' && world.hitsBuilding(roadX(pl.s) + pl.u, roadY(pl.s) + pl.h, -pl.s)) { crash(null, 40); return; }
    for (const e of flight.enemies) if (e.active && !(pl.inv > 0) && Math.abs(e.s - pl.s) < 4.4 && Math.abs(e.u - pl.u) < 2 && Math.abs(e.h - pl.h) < 1.5) { e.active = false; e.mesh.visible = false; crash(null, 40); return; }
  }
  pl.zt = zt;
  if ((pl.u < uMin || pl.u > uMax) && (pl.tube || (pl.h < 1.3 && pl.u > uMin - 2.5 && pl.u < uMax + 2.5))) {
    const side = pl.u < uMin ? -1 : 1, imp = Math.max(0, pl.vLat * side);
    pl.u = clamp(pl.u, uMin, uMax);
    if (imp > 1.2) { pl.v *= 1 - Math.min(0.2, imp * 0.018); shake += Math.min(0.6, imp * 0.06); audio.bump(Math.min(1, imp * 0.12)); breakCombo(); buzz(45, 0.5); }
    pl.vLat = -pl.vLat * 0.2; pl.yaw = -pl.yaw * 0.25; pl.yawV = 0;
    pl.v = Math.max(0, pl.v - 7 * dt); pl.scrape = 1;
    if (pl.v > 8) emitSparks(side, 2);
  }
  // traffic
  for (const v of traffic.same) {
    if (!v.active || pl.inv > 0 || pl.h > v.info.h + 0.3) continue;
    const ds = v.s - pl.s, du = v.u - pl.u, ls = (v.len + pl.len) / 2 - 0.1, lu = (v.width + pl.width) / 2 - 0.12;
    if (Math.abs(ds) >= ls || Math.abs(du) >= lu) continue;
    const os = ls - Math.abs(ds), ou = lu - Math.abs(du), dv = pl.v - v.v;
    if (ou < 0.45 && ou < os * 0.5) {           // side contact: trade paint, stay alive
      pl.u -= Math.sign(du) * ou; pl.vLat = -Math.sign(du) * 2.2; pl.v *= 0.985; shake += 0.3; emitSparks(Math.sign(du), 6); breakCombo();
      if (!v.hitT || time - v.hitT > 0.4) { audio.bump(0.8); toast('KONTAKT', 0); } v.hitT = time;
    } else if (state === 'play' && (ds > 0 ? dv > 5 : dv < -8)) { crash(v, dv); return; }
    else { if (ds > 0) { pl.v = Math.max(0, v.v - 1.5); v.v += 1.5; pl.s = v.s - ls - 0.02; } else { v.v = Math.max(0, pl.v - 1.5); } if (state === 'play') { shake += 0.4; audio.bump(1); breakCombo(); } }
  }
}
function emitSparks(side, n) {
  const x = roadX(pl.s) + pl.u + side * pl.width / 2, y = roadY(pl.s) + 0.5, z = -pl.s, f = pl.v * 0.75;
  for (let i = 0; i < n; i++) sparks.spawn(x, y + Math.random() * 0.3, z + (Math.random() - 0.5) * 2, roadDX(pl.s) * f - side * (1 + Math.random() * 4), 1 + Math.random() * 4, -f + (Math.random() - 0.5) * 8, 0.25 + Math.random() * 0.5, 0.04 + Math.random() * 0.05, 5, 2.6, 0.8);
}
const LIVES = 3;
function crash(v, dv) {
  pl.crashed = true; state = 'crash';
  const tun = zoneAt(pl.s).type === 'tunnel' && (pl.tube || pl.h < 6);
  sc.crashes++;
  const last = sc.crashes >= LIVES, loss = last ? 0 : Math.round(sc.score * 0.3); sc.score -= loss;
  toast(last ? 'SISTA LIVET' : 'KRASCH <b>−' + fmt(loss) + '</b>', 0, true);
  const open = openLanes(pl.s + 120, 300), lane = clamp(Math.round(pl.u / LW - 0.5), 0, open - 1);
  const side = (v ? Math.sign(pl.u - v.u) : 0) || (Math.random() < 0.5 ? -1 : 1);
  // thrown high and far, tumbling, then back down on the road and on with the run
  pl.cr = { t: 0, T: tun ? 1.6 : 2.4, vs: Math.max(34, pl.v * 0.8), u0: pl.u, u1: laneU(lane), h0: pl.h, H: tun ? 2.6 : 11 + Math.min(9, dv * 0.25), flips: tun ? 1 : 2, side, h: pl.h, rx: 0, ry: 0, rz: 0, real: 0, air: !v, hit: false, last };
  if (v) v.v += dv * 0.3;
  pl.fly = false; pl.fp = 0;
  timeScale = 0.3; flash = 0.5; shake = 1.2; audio.crash(); buzz([180, 60, 260, 70, 380], 1);
  const x = roadX(pl.s) + pl.u, y = roadY(pl.s) + 0.6 + pl.h, z = -pl.s - pl.len / 2;
  pl.h = 0;
  for (let i = 0; i < 110; i++) sparks.spawn(x + (Math.random() - 0.5) * 1.6, y + Math.random() * 0.6, z, (Math.random() - 0.5) * 22, Math.random() * 12, -pl.v * 0.5 + (Math.random() - 0.5) * 22, 0.4 + Math.random() * 1.1, 0.04 + Math.random() * 0.07, 6, 3 + Math.random(), 0.9);
  for (let i = 0; i < 26; i++) smoke.spawn(x + (Math.random() - 0.5) * 2, y + Math.random(), z, (Math.random() - 0.5) * 5, 1 + Math.random() * 3, -pl.v * 0.3, 1.5 + Math.random(), 0.9, 0.22, 0.22, 0.23, 2.2);
  breakCombo();
}
function stepCrash(dt) {
  const c = pl.cr; c.t += dt;
  const k = clamp(c.t / c.T, 0, 1), a = Math.min(1, k / 0.74), b = k > 0.74 ? (k - 0.74) / 0.26 : 0, e = a * a * (3 - 2 * a);
  pl.v = c.vs; pl.s += c.vs * dt; pl.u = lerp(c.u0, c.u1, e);
  c.h = a < 1 ? c.h0 * (1 - a) + 4 * c.H * a * (1 - a) : 4 * 1.2 * b * (1 - b);
  c.rx = -Math.PI * 2 * c.flips * e; c.rz = c.side * Math.PI * 2 * e + (b > 0 ? c.side * 0.14 * Math.sin(b * 9) * (1 - b) : 0); c.ry = c.side * Math.sin(a * Math.PI) * 0.5;
  if (!c.hit && a >= 1) { c.hit = true; emitSparks(-1, 10); emitSparks(1, 10); shake += 0.7; audio.bump(1); buzz(160, 0.9); }
  pl.rpm = damp(pl.rpm, 3000, 4, dt); pl.slip = 0; pl.nitroOn = false; pl.acc = 0;
  if (k >= 1 && c.last) { finishRun(); return; }
  if (k >= 1) {
    const vmax = car.spec.stats.top / 3.6; let g = 0; while (g < 6 && c.vs > GEARS[g] * vmax * 0.95) g++;
    Object.assign(pl, { crashed: false, cr: null, u: c.u1, h: 0, fly: false, fp: 0, yaw: 0, yawV: 0, vLat: 0, steer: 0, v: c.vs, gear: g, inv: 2.5, tube: false });
    state = 'play'; timeScale = 1;
  }
}
// Add the run to career points and records. Returns null if there is nothing to add.
function bank() {
  if (sc.banked || !(state === 'play' || state === 'crash') || sc.score < 1) return null;
  sc.banked = true;
  const total = Math.round(sc.score), prevBest = save.best[0]?.score || 0, before = CARS.map((_, i) => unlocked(i));
  save.career += total; save.runs++; save.longest = Math.max(save.longest, sc.dist); save.top = Math.max(save.top, sc.top);
  save.best.push({ score: total, dist: Math.round(sc.dist), top: Math.round(sc.top * 3.6), car: CARS[car.idx].name, d: new Date().toISOString().slice(0, 10) });
  save.best.sort((x, y) => y.score - x.score); save.best.length = Math.min(8, save.best.length); store();
  return { total, prevBest, before };
}
function finishRun() {
  const r = bank(); if (!r) { toMenu(); return; }
  const { total, prevBest, before } = r;
  if (pl.cr) Object.assign(pl, { crashed: false, cr: null, h: 0 });
  state = 'over'; timeScale = 1;
  $('overScore').textContent = fmt(total);
  $('overNew').textContent = total > prevBest && prevBest > 0 ? 'Nytt rekord' : '';
  $('overStats').innerHTML = [['Sträcka', (sc.dist / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' km'], ['Toppfart', Math.round(sc.top * 3.6) + ' km/h'], ['Omkörningar', sc.overtakes], ['Nära omkörningar', sc.near], ['Nedskjutna', sc.kills], ['Krascher', sc.crashes], ['Högsta kombo', '×' + sc.maxMult], ['Karriärpoäng', fmt(save.career)]].map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('');
  const got = CARS.filter((c, i) => !before[i] && unlocked(i)), nxt = CARS.find((c, i) => !unlocked(i)), box = $('overUnlock');
  box.style.display = got.length || nxt ? 'block' : 'none';
  box.textContent = got.length ? `Upplåst: ${got.map(c => c.name).join(', ')}. Hämta den i garaget.` : nxt ? `${fmt(nxt.unlock - save.career)} karriärpoäng kvar till ${nxt.name}.` : '';
  setUI('over');
}

// ---------- guns ----------
function onShotHit(e, dead) {
  for (let i = 0; i < (dead ? 90 : 6); i++) sparks.spawn(e.pos.x, e.pos.y + 0.6, e.pos.z, e.vel.x + (Math.random() - 0.5) * (dead ? 40 : 14), (Math.random() - 0.3) * (dead ? 30 : 10), e.vel.z + (Math.random() - 0.5) * (dead ? 40 : 14), 0.3 + Math.random() * (dead ? 1.2 : 0.3), 0.05 + Math.random() * (dead ? 0.12 : 0.04), 6, 3, 0.9);
  if (!dead) return;
  for (let i = 0; i < 18; i++) smoke.spawn(e.pos.x + (Math.random() - 0.5) * 3, e.pos.y + Math.random() * 2, e.pos.z, e.vel.x * 0.5, 1 + Math.random() * 3, e.vel.z * 0.5, 1.4 + Math.random(), 1.4, 0.2, 0.2, 0.2, 3);
  audio.boom(); flash = Math.max(flash, 0.18); shake += 0.3; sc.kills++; buzz(90, 0.7);
  award(2500, 'NEDSKJUTEN', 1, 0.2, true); pl.fuel = Math.min(1, pl.fuel + 0.3); kick(0.5);
}
function updateGuns(dt) {
  const g = car.group, fwd = _v.set(0, 0, -1).applyQuaternion(g.quaternion);
  aim.org.copy(g.position).addScaledVector(fwd, 2.6); aim.org.y += 0.5;
  aim.dir.copy(fwd);
  aim.lock = pl.fly ? flight.lock(aim.org, fwd, aim.dir) : null;
  pl.fireT -= dt;
  if (inp.fire && pl.fly && pl.fireT <= 0) {
    pl.fireT = 0.085; pl.gun = !pl.gun;
    const right = _v2.set(1, 0, 0).applyQuaternion(g.quaternion);
    flight.fire(_p.copy(aim.org).addScaledVector(right, pl.gun ? 0.75 : -0.75), aim.dir); audio.shot(); shake += 0.03;
  }
  if (!sc.hinted && !pl.fly && pl.v > 45 && runTime > 4) { sc.hinted = true; toast(document.body.classList.contains('touch') ? (gyro.live ? 'LUTA TELEFONEN BAKÅT FÖR ATT LYFTA' : 'DRA TUMMEN UPPÅT FÖR ATT LYFTA') : 'TRYCK ↑ FÖR ATT LYFTA', 0); }
}
function place(el, v3) {
  _v.copy(v3).project(camera);
  const on = _v.z < 1 && Math.abs(_v.x) < 1.02 && Math.abs(_v.y) < 1.02;
  el.style.display = on ? 'block' : 'none';
  if (on) el.style.transform = `translate(${((_v.x * 0.5 + 0.5) * VIEW.w).toFixed(1)}px,${((-_v.y * 0.5 + 0.5) * VIEW.h).toFixed(1)}px)`;
}
function updateFlightHUD() {
  const fly = pl.fly && state === 'play';
  if (hudCache.fly !== fly) { hudCache.fly = fly; $('alt').style.opacity = fly ? 1 : 0; if (!fly) { $('aim').style.display = 'none'; for (const m of document.querySelectorAll('.mk')) m.style.display = 'none'; } }
  if (!fly) return;
  setTxt('altV', Math.round(pl.h));
  const A = $('aim'); place(A, _p.copy(aim.org).addScaledVector(aim.dir, 240));
  if (hudCache.lk !== !!aim.lock) { hudCache.lk = !!aim.lock; A.classList.toggle('lock', !!aim.lock); }
  const mk = document.querySelectorAll('.mk');
  flight.enemies.forEach((e, i) => { if (e.active && e.s > pl.s + 12) { place(mk[i], e.pos); mk[i].firstChild.textContent = Math.round(e.pos.distanceTo(aim.org)) + ' m'; } else mk[i].style.display = 'none'; });
}

// ---------- camera ----------
const cam = { u: 0, dist: 6.4, fov: 60, roll: 0, blend: 0, orbit: 0 };
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
function updateCamera(dt) {
  const st = car.spec.stats, sp = clamp(pl.v / (st.top / 3.6), 0, 1.15), px = roadX(pl.s) + pl.u, py = roadY(pl.s), pz = -pl.s, head = Math.atan(roadDX(pl.s));
  shake = Math.max(0, shake - dt * 2.2);
  const shk = save.set.shake ? (Math.pow(sp, 3) * 0.02 + shake * 0.09) : 0;
  const n1 = (noise2(time * 23, 1) - 0.5) * shk, n2 = (noise2(time * 27, 9) - 0.5) * shk;
  let fovT = 60, near = 0.5;
  if (state === 'menu' || ui === 'garage' || state === 'over') {
    cam.orbit += dt * (state === 'crash' ? 0.5 : 0.1) / Math.max(timeScale, 0.16) * (state === 'crash' ? timeScale : 1);
    const garage = ui === 'garage', r = garage ? 6.3 : state === 'menu' ? 7.4 : 8.5, a = cam.orbit + (state === 'menu' || garage ? 2.5 : 0.6), h = garage ? 1.5 : 1.5 + 0.5 * Math.sin(cam.orbit * 0.7);
    const ox = Math.sin(a) * r, oz = Math.cos(a) * r, ch = Math.cos(head), shh = Math.sin(head);
    const ch_ = pl.cr ? pl.cr.h : 0;
    camera.position.set(px + ox * ch + oz * -shh * -1, Math.max(py, roadY(pl.s - oz)) + h + ch_, pz + oz * ch + ox * shh * -1 * -1);
    camera.up.set(0, 1, 0); camera.lookAt(px, py + (garage ? 0.05 : 0.75) + ch_, pz);
    fovT = garage ? 42 : 46; cam.fov = damp(cam.fov, fovT, 4, dt);
  } else if (camMode === 0) {
    cam.u = damp(cam.u, pl.u, 7.5, dt);
    cam.dist = damp(cam.dist, 5.9 + 1.5 * sp + clamp(pl.acc * 0.045, -0.9, 0.8) + (pl.nitroOn ? 0.5 : 0) + (pl.fly ? 2.6 : 0) + (pl.cr ? 4 : 0), 4, dt);
    cam.h = damp(cam.h || 0, pl.cr ? pl.cr.h * 0.72 : pl.h, 14, dt);
    const sb = pl.s - cam.dist, h = 1.8 - 0.3 * sp + (pl.fly ? 0.9 : 0) + cam.h - pl.fp * 1.2;
    camera.position.set(roadX(sb) + cam.u + n1, lerp(roadY(sb), py, 0.35) + h + n2, -sb);
    const sa = pl.s + 9 + sp * 8;
    _v.set(roadX(sa) + lerp(cam.u, pl.u, 0.75) + (pl.u - cam.u) * 0.4, roadY(sa) + 0.95 + pl.h + (pl.cr ? pl.cr.h * 0.95 : 0) + Math.tan(pl.fp) * (sa - pl.s) * 0.6, -sa);
    cam.roll = damp(cam.roll, -pl.vLat * 0.0045 * (pl.fly ? 2.2 : 1), 5, dt);
    camera.up.set(Math.sin(cam.roll), Math.cos(cam.roll), 0); camera.lookAt(_v);
    fovT = 56 + 25 * Math.pow(sp, 1.4) + (pl.nitroOn ? 7 : 0); cam.fov = damp(cam.fov, fovT, 3, dt);
  } else {
    const hood = camMode === 1, sp_ = car.spec;
    _v.set(hood ? 0 : -0.34, hood ? 1.13 : car.eyeY, hood ? -0.95 : car.len / 2 - lerp(sp_.cab[0], sp_.cab[1], 0.5) * car.len + 0.05);
    _e.set(Math.atan(roadDY(pl.s)) + pl.fp + n2 * 0.4 - (hood ? 0.03 : 0.02), -(head + pl.yaw * 0.5) + n1 * 0.3, pl.roll * 0.5 - pl.bank * 0.6);
    _q.setFromEuler(_e); _v.applyQuaternion(_q);
    camera.position.set(px + _v.x, py + pl.h + _v.y + n2, pz + _v.z); camera.quaternion.copy(_q);
    fovT = (hood ? 66 : 72) + 18 * Math.pow(sp, 1.4) + (pl.nitroOn ? 6 : 0); cam.fov = damp(cam.fov, fovT, 3, dt); near = 0.12;
  }
  if (Math.abs(camera.fov - cam.fov) > 0.01 || camera.near !== near) { camera.fov = cam.fov; camera.near = near; camera.updateProjectionMatrix(); }
  const cockpit = camMode === 2 && state === 'play' && ui !== 'garage';
  car.cabin.visible = !cockpit; car.interior.visible = cockpit;
}

// ---------- car visuals ----------
function updateCarVisual(dt) {
  const g = car.group, head = Math.atan(roadDX(pl.s)), px = roadX(pl.s) + pl.u, py = roadY(pl.s), c = pl.cr;
  const drift = clamp((pl.v * Math.sin(pl.yaw) - pl.vLat) * 0.035, -0.5, 0.5);
  g.position.set(px, py + (c ? c.h + Math.min(0.5, Math.abs(Math.sin(c.rz)) * 0.6 + Math.abs(Math.sin(c.rx)) * 0.8) : pl.h), -pl.s);
  pl.bank = damp(pl.bank, pl.fly ? clamp(pl.yaw * 5 + pl.steer * 0.3, -0.75, 0.75) : 0, 5, dt);
  g.rotation.set(Math.atan(roadDY(pl.s)) + (c ? c.rx : pl.fp), -(head + pl.yaw * 1.5 + drift) + (c ? c.ry : 0), c ? c.rz : -pl.bank);
  pl.wing = damp(pl.wing, pl.fly ? 1 : 0, 7, dt); car.wings.visible = pl.wing > 0.03; car.wings.scale.x = Math.max(0.02, pl.wing);
  pl.roll = damp(pl.roll, clamp(-pl.yawV * 0.02 - (pl.v * Math.sin(pl.yaw)) * 0.006, -0.07, 0.07), 9, dt);
  pl.pitchKick = damp(pl.pitchKick || 0, 0, 10, dt);
  pl.pitch = damp(pl.pitch, clamp(pl.acc * 0.0022, -0.05, 0.03) + pl.pitchKick, 8, dt);
  const sp = pl.v / 95, bob = (noise2(pl.s * 0.25, 3) - 0.5) * 0.02 * sp;
  car.body.rotation.set(pl.pitch, 0, pl.roll); car.body.position.y = bob - Math.abs(pl.pitch) * 0.4;
  for (const w of car.wheels) {
    w.spin.rotation.x += -w.side * pl.v * dt / w.R * (pl.hand && !w.front ? 0.1 : 1);
    if (w.front) w.hub.rotation.y = -pl.steer * 0.22 * (1 - 0.6 * clamp(pl.v / 80, 0, 1)) - pl.yaw * 0.8;
    w.hub.position.y = w.base.y + (noise2(pl.s * 0.4 + w.base.z, w.side) - 0.5) * 0.012 * sp;
  }
  const lit = Math.max(sky.night, tunnelK), braking = pl.brake > 0.1 || pl.hand > 0;
  g.visible = !(pl.inv > 0 && (time * 9) % 1 < 0.35);
  car.mats.tail.emissiveIntensity = braking ? 9 : 1.6 + 1.6 * lit;
  car.mats.head.emissiveIntensity = 2 + 5 * lit;
  pl.flameT = Math.max(0, (pl.flameT || 0) - dt);
  const fl = pl.nitroOn ? 1 : pl.flameT > 0 ? 0.6 : pl.fly && pl.gas > 0.1 ? 0.55 : 0;
  car.mats.flame.opacity = damp(car.mats.flame.opacity, fl, 20, dt);
  if (pl.nitroOn) car.mats.flame.color.setRGB(0.25, 0.9, 3.2); else car.mats.flame.color.setRGB(3, 1.0, 0.2);
  for (const f of car.flames) f.scale.set(1, 1, (pl.nitroOn ? 0.9 : 0.35) + Math.random() * 0.5);
  // lights that follow the car
  const fwd = _v.set(0, 0, -1).applyQuaternion(g.quaternion);
  headlight.position.set(px, g.position.y + 0.75, -pl.s).addScaledVector(fwd, 1.6);
  headlight.target.position.copy(headlight.position).addScaledVector(fwd, 40); headlight.target.position.y -= 3.2;
  headlight.intensity = state === 'crash' || state === 'over' ? 0 : lit * 1500;
  // glow sprites: tail lights, headlights, nitro
  const right = _v2.set(1, 0, 0).applyQuaternion(g.quaternion), tk = braking ? 0.9 : 0.06 + 0.26 * lit;
  for (let j = 0; j < 2; j++) {
    const sx = j ? 1 : -1;
    glow.set(j, px + right.x * sx * car.tailX - fwd.x * car.len / 2, g.position.y + car.tailY, -pl.s + right.z * sx * car.tailX - fwd.z * (car.len / 2 + 0.05), tk, 0.06 * tk, 0.02 * tk, braking ? 1.5 : 1.1);
    const hk = 0.04 + 1.5 * lit;
    glow.set(2 + j, px + right.x * sx * car.headX + fwd.x * car.len * 0.43, g.position.y + car.headY, -pl.s + right.z * sx * car.headX + fwd.z * car.len * 0.43, hk, 0.95 * hk, 0.85 * hk, 1.5);
    const nk = car.mats.flame.opacity * (pl.nitroOn ? 0.45 : 0.35);
    glow.set(4 + j, px + right.x * sx * 0.3 - fwd.x * (car.len / 2 + 0.3), g.position.y + car.exY, -pl.s + right.z * sx * 0.3 - fwd.z * (car.len / 2 + 0.3), pl.nitroOn ? 0.3 * nk : 1.2 * nk, 0.8 * nk, pl.nitroOn ? 2.2 * nk : 0.2 * nk, 1.3);
  }
  // tyre smoke
  if (pl.slip > 3.2 && pl.v > 10 && !c) for (const s of [-1, 1]) if (Math.random() < 0.6)
    smoke.spawn(px + right.x * s * 0.8 - fwd.x * 1.4, py + 0.15, -pl.s + right.z * s * 0.8 - fwd.z * 1.4, (Math.random() - 0.5) * 2, 0.6 + Math.random(), pl.v * 0.25 * -fwd.z * -1 * 0.2, 0.7 + Math.random() * 0.5, 0.6, 0.6, 0.6, 0.6, 2.4);
}
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s3 = new THREE.Vector3(), _q2 = new THREE.Quaternion(), _e2 = new THREE.Euler();
function updateBlobs() {
  const put = (i, s, u, yaw, w, l, on, lift = 0) => {
    if (!on) { _m.makeScale(0, 0, 0); blobs.setMatrixAt(i, _m); return; }
    _e2.set(Math.atan(roadDY(s)), -yaw, 0, 'YXZ'); _q2.setFromEuler(_e2);
    const k = 1 + lift * 0.4;
    blobs.setMatrixAt(i, _m.compose(_p.set(roadX(s) + u, roadY(s) + 0.035, -s), _q2, _s3.set(w * 1.45 * k, 1, l * 1.3 * k)));
  };
  for (const v of traffic.list) put(v.i, v.s, v.u, Math.atan(roadDX(v.s)), v.width, v.len, v.active);
  put(36, pl.s, pl.u, Math.atan(roadDX(pl.s)) + pl.yaw + (pl.cr ? -pl.cr.ry : 0), pl.width, pl.len, pl.h < 30 && !(pl.cr && pl.cr.air), pl.cr ? Math.min(pl.cr.h, 6) : Math.min(pl.h, 30) * 0.12);
  blobs.instanceMatrix.needsUpdate = true;
  blobs.material.opacity = lerp(0.55, 0.8, sky.night);
}

// ---------- HUD ----------
const setTxt = (id, v) => { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } };
function updateHUD() {
  const lv = LIVES - sc.crashes; if (hudCache.lv !== lv) { hudCache.lv = lv; [...$('lives').children].forEach((e, i) => e.classList.toggle('off', i >= lv)); }
  setTxt('scoreV', fmt(sc.score)); setTxt('speed', Math.round(pl.v * 3.6)); setTxt('gear', pl.gear + 1);
  setTxt('distV', (sc.dist / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const r = Math.round(clamp(pl.rpm / 9000, 0, 1) * 100);
  if (hudCache.rpm !== r) { hudCache.rpm = r; const a = $('rpmArc'); a.setAttribute('stroke-dasharray', r + ' 100'); a.setAttribute('stroke', r > 88 ? '#ff5a12' : '#f5efe4'); }
  const fu = Math.round(pl.fuel * 100); if (hudCache.fu !== fu) { hudCache.fu = fu; $('fuelBar').style.width = fu + '%'; $('fuel').classList.toggle('low', fu < 30); }
  const n = Math.round(pl.nitro * 100); if (hudCache.n !== n) { hudCache.n = n; $('nitroBar').style.width = n + '%'; }
  if (hudCache.non !== pl.nitroOn) { hudCache.non = pl.nitroOn; $('nitro').classList.toggle('on', pl.nitroOn); }
  const on = sc.mult > 1; if (hudCache.con !== on) { hudCache.con = on; $('combo').classList.toggle('on', on); }
  if (on) { setTxt('comboV', '×' + sc.mult); $('comboBar').style.width = clamp(sc.comboT / 6, 0, 1) * 100 + '%'; }
  const kmh = pl.v * 3.6, b = (id, act, t) => { const e = $(id); if (hudCache[id] !== act) { hudCache[id] = act; e.classList.toggle('on', act); } e.querySelector('i').style.width = (t / 10 * 100) + '%'; };
  b('b250', kmh >= 250 && kmh < 300, sc.t250); b('b300', kmh >= 300, sc.t300);
}

// ---------- menus ----------
function refreshMenu() {
  const standalone = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone;
  $('fsTip').style.display = document.body.classList.contains('touch') && !standalone && !document.documentElement.requestFullscreen ? 'block' : 'none';
  $('menuCarName').textContent = CARS[save.car].name;
  $('mName').textContent = save.name ? 'Förare: ' + save.name + ' · byt' : 'Ange förarnamn';
  $('menuBest').textContent = save.best[0] ? `Rekord ${fmt(save.best[0].score)}` : 'Inget rekord ännu';
}
let gi = 0, nameRun = false;
function refreshGarage() {
  const c = CARS[gi], ok = unlocked(gi);
  ensureCar(gi);
  $('gName').textContent = c.name; $('gTag').textContent = c.tag;
  $('gLock').textContent = ok ? '' : `Låst · ${fmt(c.unlock)} karriärpoäng krävs (du har ${fmt(save.career)})`;
  const pick = $('gPick'); pick.disabled = !ok; pick.textContent = !ok ? 'Låst' : gi === save.car ? 'Vald' : 'Välj bil';
  const s = c.stats, bars = [['Toppfart', (s.top - 290) / 70, s.top + ' km/h'], ['Acceleration', (s.acc - 8) / 5.5], ['Grepp', (s.grip - 0.8) / 0.42], ['Nitro', (s.nitro - 0.7) / 0.7]];
  $('gStats').innerHTML = bars.map(([k, v]) => `<span class="lbl">${k}</span><span class="b"><i style="width:${clamp(v, 0.08, 1) * 100}%"></i></span>`).join('');
  const p = save.paint[c.id] ?? gi % PAINTS.length, r = save.rim[c.id] ?? gi % RIMS.length, rc = save.rimC[c.id] ?? (gi % 2);
  const hex = (h) => '#' + h.toString(16).padStart(6, '0');
  $('gPaint').innerHTML = PAINTS.map((x, i) => `<button data-p="${i}" class="${i === p ? 'sel' : ''}" style="background:${hex(x.hex)}" title="${x.name}" aria-label="${x.name}"></button>`).join('');
  $('gRim').innerHTML = RIMS.map((x, i) => `<button data-r="${i}" class="txt ${i === r ? 'sel' : ''}">${x.name}</button>`).join('');
  $('gRimC').innerHTML = RIM_COLORS.map((x, i) => `<button data-rc="${i}" class="${i === rc ? 'sel' : ''}" style="background:${hex(x.hex)}" title="${x.name}" aria-label="${x.name}"></button>`).join('');
}
function refreshRecords() {
  $('recTotals').innerHTML = [['Karriärpoäng', fmt(save.career)], ['Längsta körning', (save.longest / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 2 }) + ' km'], ['Högsta fart', Math.round(save.top * 3.6) + ' km/h'], ['Antal körningar', save.runs]].map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('');
  $('recTable').innerHTML = save.best.length ? '<tr><th>#</th><th>Poäng</th><th>Sträcka</th><th>Toppfart</th><th>Bil</th></tr>' + save.best.map((b, i) => `<tr><td>${i + 1}</td><td class="s">${fmt(b.score)}</td><td>${(b.dist / 1000).toFixed(1).replace('.', ',')} km</td><td>${b.top} km/h</td><td>${b.car}</td></tr>`).join('') : '<tr><td>Inga körningar ännu. Tryck på Spela.</td></tr>';
}
function refreshSettings() {
  $('sMusic').value = save.set.music; $('sSfx').value = save.set.sfx;
  for (const [id, v] of [['sGfx', save.set.gfx], ['sBlur', String(save.set.blur)], ['sShake', String(save.set.shake)], ['sVib', String(save.set.vib)]]) for (const b of $(id).children) b.classList.toggle('sel', b.dataset.v === v);
}
function bindUI() {
  const on = (id, fn) => $(id).addEventListener('click', (e) => { audio.init(); audio.ui(id === 'mPlay' || id === 'oAgain'); fn(e); e.currentTarget.blur(); });
  const askName = (thenRun) => { nameRun = thenRun; $('nameIn').value = save.name || ''; setUI('name'); setTimeout(() => { try { $('nameIn').focus(); } catch (e) { /* ignore */ } }, 50); };
  const play = () => (save.name ? startRun() : askName(true));
  on('mPlay', play); on('oAgain', startRun); on('pRestart', startRun); on('mName', () => askName(false));
  $('nameForm').addEventListener('submit', (e) => {
    e.preventDefault(); audio.init(); audio.ui(true);
    save.name = $('nameIn').value.trim().slice(0, 14) || 'Förare'; store(); $('nameIn').blur();
    if (nameRun) startRun(); else { refreshMenu(); setUI('menu'); }
  });
  on('mGarage', () => { gi = save.car; refreshGarage(); setUI('garage'); }); on('oGarage', () => { toMenu(); gi = save.car; refreshGarage(); setUI('garage'); });
  on('mRecords', () => { refreshRecords(); setUI('records'); });
  on('mSettings', () => { settingsBack = 'menu'; refreshSettings(); setUI('settings'); }); on('pSettings', () => { settingsBack = 'pause'; refreshSettings(); setUI('settings'); });
  on('mFull', fullscreen); on('pResume', togglePause); on('pMenu', finishRun); on('oMenu', toMenu); on('pauseBtn', togglePause);
  for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => { audio.ui(); if (ui === 'settings') setUI(settingsBack); else { ensureCar(save.car); refreshMenu(); setUI('menu'); } });
  on('gPrev', () => { gi = (gi + CARS.length - 1) % CARS.length; refreshGarage(); }); on('gNext', () => { gi = (gi + 1) % CARS.length; refreshGarage(); });
  on('gPick', () => { if (unlocked(gi)) { save.car = gi; store(); refreshGarage(); } });
  $('garage').addEventListener('click', (e) => {
    const d = e.target.dataset, id = CARS[gi].id; if (!d) return;
    if (d.p !== undefined) save.paint[id] = +d.p; else if (d.r !== undefined) save.rim[id] = +d.r; else if (d.rc !== undefined) save.rimC[id] = +d.rc; else return;
    audio.ui(); store(); refreshGarage();
  });
  $('sMusic').addEventListener('input', (e) => { save.set.music = +e.target.value; audio.init(); audio.setVolumes(save.set.music / 100, save.set.sfx / 100); store(); });
  $('sSfx').addEventListener('input', (e) => { save.set.sfx = +e.target.value; audio.init(); audio.setVolumes(save.set.music / 100, save.set.sfx / 100); audio.ui(); store(); });
  for (const [id, k, num] of [['sGfx', 'gfx', false], ['sBlur', 'blur', true], ['sShake', 'shake', true], ['sVib', 'vib', true]]) $(id).addEventListener('click', (e) => { const v = e.target.dataset.v; if (v === undefined) return; save.set[k] = num ? +v : v; store(); refreshSettings(); applyQuality(); audio.ui(); });
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    const k = MAP[e.code]; if (k) { keys[k] = true; e.preventDefault(); }
    if (e.repeat) return;
    audio.init();
    if (e.code === 'KeyC') nextCam();
    else if (e.code === 'KeyF') fullscreen();
    else if (e.code === 'Escape' || e.code === 'KeyP') { if (ui === 'play' || ui === 'pause' || (ui === 'settings' && settingsBack === 'pause')) togglePause(); else if (ui !== 'menu' && ui !== 'over' && ui !== 'boot') { ensureCar(save.car); refreshMenu(); setUI('menu'); } }
    else if (e.code === 'KeyR') { if (ui === 'play' || ui === 'pause' || ui === 'over') startRun(); }
    else if (e.code === 'Enter') { if (ui === 'menu') $('mPlay').click(); else if (ui === 'over') startRun(); else if (ui === 'pause') togglePause(); }
  });
  addEventListener('keyup', (e) => { const k = MAP[e.code]; if (k) keys[k] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; if (ui === 'play' && state === 'play' && !TEST) togglePause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (ui === 'play' && state === 'play') togglePause(); audio.suspend(true); } else audio.suspend(false); });
  // touch
  const touchOn = () => { document.body.classList.add('touch'); resize(); };
  if (matchMedia('(pointer: coarse)').matches) touchOn();
  addEventListener('touchstart', touchOn, { once: true, passive: true });
  // two thumb zones: right = gas, left = brake, both = nitro. Sliding a thumb sideways steers when no tilt sensor answers.
  for (const z of document.querySelectorAll('#touch .zone')) {
    const k = z.dataset.k, ids = new Map();
    const refresh = () => { keys[k] = ids.size > 0; z.classList.toggle('dn', ids.size > 0); let d = 0, q = 0; for (const p of ids.values()) { d += p.d; q += p.q; } drag[k] = d; drag[k === 'tGas' ? 'pGas' : 'pBrake'] = q; };
    const pos = (e) => (VIEW.rot ? e.clientY : e.clientX), posY = (e) => (VIEW.rot ? -e.clientX : e.clientY);
    z.addEventListener('pointerdown', (e) => { e.preventDefault(); audio.init(); try { z.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } ids.set(e.pointerId, { x: pos(e), y: posY(e), d: 0, q: 0 }); refresh(); });
    z.addEventListener('pointermove', (e) => { const p = ids.get(e.pointerId); if (p) { p.d = clamp((pos(e) - p.x) / 60, -1, 1); const dy = (p.y - posY(e)) / 55; p.q = Math.abs(dy) < 0.35 ? 0 : clamp(dy, -1, 1); refresh(); } });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) z.addEventListener(ev, (e) => { ids.delete(e.pointerId); refresh(); });
  }
  on('camBtn', nextCam);
  addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('pointerdown', () => audio.init());
  addEventListener('resize', resize);
}

// ---------- quality and sizing ----------
const Q = { dpr: 1, samples: 4, dyn: 1, ms: 16, acc: 0, blurTaps: true };
function applyQuality() {
  const g = save.set.gfx, d = Math.min(window.devicePixelRatio || 1, 2);
  if (g === 'low') { Q.dpr = Math.min(d, 1); Q.samples = 0; sky.sun.shadow.mapSize.set(1024, 1024); }
  else if (g === 'med') { Q.dpr = Math.min(d, 1.25); Q.samples = 2; sky.sun.shadow.mapSize.set(2048, 2048); }
  else if (g === 'high') { Q.dpr = d; Q.samples = 4; sky.sun.shadow.mapSize.set(2048, 2048); }
  else { Q.dpr = Math.min(d, 1.5); Q.samples = 4; sky.sun.shadow.mapSize.set(2048, 2048); }
  if (g !== 'auto') Q.dyn = 1;
  if (sky.sun.shadow.map) { sky.sun.shadow.map.dispose(); sky.sun.shadow.map = null; }
  resize();
}
function resize() {
  // phones held upright get the whole game turned a quarter, so it always plays in landscape
  const b = document.body, rot = b.classList.contains('touch') && innerHeight > innerWidth * 1.05, w = rot ? innerHeight : innerWidth, h = rot ? innerWidth : innerHeight;
  VIEW.w = w; VIEW.h = h; VIEW.rot = rot;
  b.classList.toggle('rot', rot); b.classList.toggle('short', h <= 480);
  b.style.width = rot ? w + 'px' : ''; b.style.height = rot ? h + 'px' : '';
  renderer.setPixelRatio(Q.dpr); renderer.setSize(w, h, false);
  post.setSize(w * Q.dpr * Q.dyn, h * Q.dpr * Q.dyn, Q.samples);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
function adapt(dtReal) {
  Q.ms = lerp(Q.ms, dtReal * 1000, 0.05); Q.acc += dtReal;
  if (save.set.gfx !== 'auto' || Q.acc < 1.2 || TEST) return;
  Q.acc = 0; const old = Q.dyn, os = Q.samples;
  if (Q.ms > 21) { Q.dyn = Math.max(0.5, Q.dyn * (Q.ms > 34 ? 0.7 : 0.86)); if (Q.dyn <= 0.62 && Q.samples > 0) Q.samples = Q.samples === 4 ? 2 : 0; }
  else if (Q.ms < 14.5 && Q.dyn < 1) Q.dyn = Math.min(1, Q.dyn * 1.07);
  if (old !== Q.dyn || os !== Q.samples) resize();
}

// ---------- frame ----------
let tunnelK = 0;
const FIX = 1 / 120; let accT = 0;
function frame(dtReal) {
  dtReal = Math.min(dtReal, 0.05);
  readInput();
  const paused = ui === 'pause' || (ui === 'settings' && settingsBack === 'pause');
  const dt = paused ? 0 : dtReal * timeScale;
  time += dtReal;
  if (!paused) {
    accT += dt; let n = 0;
    while (accT >= FIX && n < 8) { stepPlayer(FIX); traffic.update(FIX, pl, diff(), true); flight.step(FIX, pl, state === 'play', 3 + Math.round(diff() * 2), onShotHit); accT -= FIX; n++; }
    if (state === 'play') {
      updateGuns(dt);
      runTime += dt; sc.dist = pl.s - sc.start; sc.top = Math.max(sc.top, pl.v);
      const ds = pl.v * dt; sc.score += ds;
      checkTraffic();
      if (runTime - kickT > 30) showKick();
      fireworks();
      if (pl.fly && (flyBuzz -= dtReal) <= 0) { flyBuzz = 0.42; buzz(pl.nitroOn ? 18 : 9, 0.12); }
      if (sc.mult > 1 && (sc.comboT -= dt) <= 0) breakCombo();
      const kmh = pl.v * 3.6;
      if (kmh >= 300) { sc.t300 += dt; sc.t250 = 0; pl.nitro = Math.min(1, pl.nitro + dt * 0.012); if (sc.t300 >= 10) { sc.t300 = 0; award(3000, '10 S ÖVER 300 KM/H', 0, 0.15, true); } }
      else if (kmh >= 250) { sc.t250 += dt; sc.t300 = 0; pl.nitro = Math.min(1, pl.nitro + dt * 0.008); if (sc.t250 >= 10) { sc.t250 = 0; award(1500, '10 S ÖVER 250 KM/H', 0, 0.1, true); } }
      else { sc.t250 = Math.max(0, sc.t250 - dt * 2); sc.t300 = Math.max(0, sc.t300 - dt * 2); }
      tDay = clamp((runTime - 20) / 230, 0, 1); sky.setTime(tDay);
    } else if (state === 'crash') {
      if (pl.cr) { pl.cr.real += dtReal; if (pl.cr.real > 0.4) timeScale = damp(timeScale, 1, 5, dtReal); }
    }
    updateCarVisual(dt);
    sparks.update(dt, -12); smoke.update(dt, 0.6);
  }
  world.update(pl.s, 1);
  const zc = zoneAt(pl.s), inT = zc.type === 'tunnel' && pl.s > zc.start + 4 && pl.s < zc.end - 6;
  tunnelK = damp(tunnelK, inT ? 1 : 0, 6, dtReal);
  updateCamera(paused ? 0 : dtReal);
  const gs = VIEW.h * Q.dpr * Q.dyn / (2 * Math.tan(camera.fov * Math.PI / 360));
  traffic.sync(sky.night, time, tunnelK); glow.commit(); glow.mat.uniforms.uScale.value = gs; sparks.mat.uniforms.uScale.value = smoke.mat.uniforms.uScale.value = gs;
  updateBlobs(); flight.sync(gs, time);
  _v.set(roadX(pl.s + 35) + pl.u * 0.5, roadY(pl.s + 35), -(pl.s + 35));
  sky.update(camera.position, _v, time, tunnelK, dtReal);
  world.setNight(sky.night, gs);
  const envK = lerp(1, 0.22, tunnelK) * lerp(1, 0.75, sky.night), tex = sky.cubeRT.texture;
  for (const m of envMats) { if (m.envMap !== tex) { m.envMap = tex; m.needsUpdate = true; } m.envMapIntensity = m.userData.env * envK; }
  // post
  const sp = clamp(pl.v / 95, 0, 1.1), u = post.u;
  fade = Math.max(0, fade - dtReal * 2.2); flash = Math.max(0, flash - dtReal * 1.6);
  u.uBlur.value = save.set.blur && state !== 'menu' && ui !== 'garage' ? Math.pow(sp, 1.6) * (camMode === 0 ? 1 : 0.7) + (pl.nitroOn ? 0.25 : 0) : 0;
  u.uExposure.value = sky.exposure * lerp(1, 1.25, tunnelK * (1 - sky.night)); u.uTime.value = time % 100; u.uFade.value = fade; u.uFlash.value = flash;
  u.uCenter.value.set(0.5, camMode === 0 ? 0.44 : 0.5);
  post.render(scene, camera);
  if (ui === 'play') { updateHUD(); updateFlightHUD(); }
  audio.update({ rpm: pl.rpm, load: pl.shiftT > 0 ? 0.1 : pl.gas * (pl.nitroOn ? 1 : 0.85), speed: sp, slip: (pl.slip - 2.5) / 5, nitro: pl.nitroOn ? 1 : 0, scrape: pl.scrape * clamp(pl.v / 30, 0, 1), tunnel: tunnelK, on: !paused && state !== 'over' && ui !== 'boot' }, dtReal);
  adapt(dtReal);
}

// ---------- boot ----------
function boot() {
  bindUI(); refreshSettings(); applyQuality();
  if (!unlocked(save.car)) save.car = 0;
  ensureCar(save.car);
  toMenu();
  frame(0.016);
  $('boot').classList.add('done');
  if (!TEST) { let last = performance.now(); const loop = (now) => { requestAnimationFrame(loop); frame((now - last) / 1000); last = now; }; requestAnimationFrame(loop); }
}
window.__hr = { frame, flight, aim, gyro, VIEW, drag, pl, sc, sky, keys, inp, save, cam, Q, start: startRun, menu: toMenu, traffic, world, post, renderer,
  setCam: (m) => { camMode = m; }, settle: () => { fade = 0; flash = 0; }, day: (t) => { runTime = 20 + t * 230; }, ui: () => ui, state: () => state, setUI, garage: (i) => { gi = i; refreshGarage(); setUI('garage'); },
  sim: (sec, dt = 1 / 60) => { for (let t = 0; t < sec; t += dt) simStep(dt); }, tp: (s) => { pl.s = s; world.reset(); world.update(s, 99); traffic.reset(s, 3); cam.u = pl.u; } };
// test helper: advance the simulation without rendering
function simStep(dtReal) {
  readInput(); const dt = dtReal * timeScale; time += dtReal; accT += dt; let n = 0;
  while (accT >= FIX && n < 8) { stepPlayer(FIX); traffic.update(FIX, pl, diff(), true); flight.step(FIX, pl, state === 'play', 3, onShotHit); accT -= FIX; n++; }
  if (state === 'play') { updateCarVisual(dt); updateGuns(dt); runTime += dt; sc.dist = pl.s - sc.start; sc.score += pl.v * dt; sc.top = Math.max(sc.top, pl.v); checkTraffic(); }
  else if (state === 'crash' && pl.cr) pl.cr.real += dtReal;
  world.update(pl.s, 2);
}
boot();
