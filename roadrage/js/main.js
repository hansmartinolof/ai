// Road Rage Island: game loop, scoring, camera, input, interface.
import * as THREE from './three.module.min.js';
import { clamp, lerp, sm, damp, noise2, canvasTex, mergeGeoms } from './util.js';
import * as I from './island.js';
import { PLACES, SHOPS, NUTS, CITY, HALF, G1, terrainH, groundH, edges, nearestRoad, lanePoint, segHit } from './island.js';
import { Sky } from './sky.js';
import { World, Glow } from './world.js';
import { Post } from './post.js';
import { CARS, PAINTS, RIMS, RIM_COLORS, envMats } from './cars.js';
import { Player, obb } from './vehicle.js';
import { Traffic, NMAX, NNET } from './traffic.js';
import { Net } from './net.js';
import { Remotes, pack, PCOL } from './remote.js';
import { Combat } from './combat.js';
import { Coop } from './coop.js';
import { Coach, CONTROLS, by } from './coach.js';
import { Voice, FAR } from './voice.js';
import { Missions } from './missions.js';
import { GameAudio } from './audio.js';

const TEST = location.search.includes('rrtest'), $ = (id) => document.getElementById(id), fmt = (n) => Math.round(n).toLocaleString('sv-SE'), rnd = (a, b) => a + Math.random() * (b - a);

// ---------- save data ----------
const KEY = 'roadrage.v1';
const save = { career: 0, best: [], car: 0, paint: {}, rim: {}, rimC: {}, nuts: [], places: [], runs: 0, tut: 0, tips: [], legend: 1, mic: 0, hear: 1, set: { music: 50, sfx: 80, gfx: 'auto', blur: 1, shake: 1, vib: 1, sens: 100, invS: 0, invP: 0, ctl: 'tilt' } };
try { const d = JSON.parse(localStorage.getItem(KEY) || 'null'); if (d) Object.assign(save, d, { set: Object.assign(save.set, d.set || {}) }); } catch (e) { /* storage unavailable */ }
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) { /* ignore */ } };
const unlocked = (i) => save.career >= CARS[i].unlock;

// ---------- scene ----------
let renderer; try { renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false }); } catch (e) { renderer = null; }
if (!renderer || !renderer.capabilities.isWebGL2) { $('nogl').style.display = 'flex'; $('boot').classList.add('done'); throw new Error('WebGL2 missing'); }
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, 0.5, 6000), sky = new Sky(scene, renderer), world = new World(scene, sky), post = new Post(renderer), audio = new GameAudio();
audio.musicVol = save.set.music / 100; audio.sfxVol = save.set.sfx / 100;
const NV = NMAX + NNET, glow = new Glow(scene, NV * 4 + 6);
const blobs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: canvasTex(64, 64, (g) => { const q = g.createRadialGradient(32, 32, 3, 32, 32, 31); q.addColorStop(0, 'rgba(0,0,0,.9)'); q.addColorStop(0.55, 'rgba(0,0,0,.6)'); q.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); }, { repeat: false }), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -20, color: 0, opacity: 0.6 }), NV + 1);
blobs.frustumCulled = false; blobs.renderOrder = 1; scene.add(blobs);
const headlight = new THREE.SpotLight(0xfff0dc, 0, 150, 0.62, 0.75, 1.35); scene.add(headlight, headlight.target);

class Particles {
  constructor(n, add) {
    this.n = n; this.i = 0; this.add = add; this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3); this.c = new Float32Array(n * 4); this.sz = new Float32Array(n); this.life = new Float32Array(n); this.max = new Float32Array(n); this.gr = new Float32Array(n); this.al = new Float32Array(n);
    const g = this.g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.p, 3)); g.setAttribute('col', new THREE.BufferAttribute(this.c, 4)); g.setAttribute('size', new THREE.BufferAttribute(this.sz, 1));
    this.mat = new THREE.ShaderMaterial({ uniforms: { uScale: { value: 500 } }, transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, vertexShader: 'attribute float size; attribute vec4 col; varying vec4 vC; uniform float uScale; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(size*uScale/max(-mv.z,.5),0.,300.); vC=col; }', fragmentShader: `varying vec4 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,${add ? '.0' : '.2'},d); gl_FragColor=vec4(vC.rgb,vC.a*a); }` });
    const m = new THREE.Points(g, this.mat); m.frustumCulled = false; m.renderOrder = 6; scene.add(m);
  }
  spawn(x, y, z, vx, vy, vz, life, size, r, g, b, grow = 0, alpha = 0.22) { const i = this.i; this.i = (i + 1) % this.n; this.p.set([x, y, z], i * 3); this.v.set([vx, vy, vz], i * 3); this.c.set([r, g, b, 1], i * 4); this.sz[i] = size; this.life[i] = this.max[i] = life; this.gr[i] = grow; this.al[i] = this.add ? 1 : alpha; }
  update(dt, grav) { for (let i = 0; i < this.n; i++) { if (this.life[i] <= 0) continue; this.life[i] -= dt; const o = i * 3; this.v[o + 1] += grav * dt; for (let k = 0; k < 3; k++) this.p[o + k] += this.v[o + k] * dt; this.sz[i] += this.gr[i] * dt; this.c[i * 4 + 3] = Math.max(0, this.life[i] / this.max[i]) * this.al[i]; if (this.life[i] <= 0) this.sz[i] = 0; } const a = this.g.attributes; a.position.needsUpdate = a.col.needsUpdate = a.size.needsUpdate = true; }
}
const sparks = new Particles(1700, true), smoke = new Particles(420, false);
function wingGeo(hw) {
  const parts = [], x0 = hw * 0.45, x1 = hw + 2.3;
  for (const s of [-1, 1]) { const sh = new THREE.Shape(); sh.moveTo(s * x0, -0.75); sh.lineTo(s * x1, 0.62); sh.lineTo(s * x1, 1.15); sh.lineTo(s * x0, 0.75); sh.closePath(); parts.push({ g: new THREE.ExtrudeGeometry(sh, { depth: 0.07, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, 0.6, 0.25), m: 0 }, { g: new THREE.BoxGeometry(0.05, 0.42, 0.5).translate(s * x1, 0.72, 1.12), m: 0 }, { g: new THREE.BoxGeometry(0.05, 0.6, 0.7).rotateZ(s * -0.35).translate(s * hw * 0.55, 1.2, hw * 2), m: 0 }); }
  return mergeGeoms(parts);
}

// ---------- state ----------
let ui = 'boot', state = 'menu', back = 'menu', time = 0, runTime = 0, timeScale = 1, camMode = 0, fade = 1, flash = 0, shake = 0, wreckT = 0, rageTimer = 40, hud = {}, shopCd = 0, dayT = 0;
const LIVES = 3, sc = { score: 0, banked: 0, lives: LIVES, ko: 0, missions: 0, smashed: 0, combo: 1, comboT: 0, top: 0, dist: 0, drift: 0, driftT: 0, pun: 0 };
const cam = { x: 0, y: 40, z: 0, fx: 0, fz: -1, yaw: 0, dist: 6.5, fov: 60, orbit: 0, h: 2, ly: 0 };
const setUI = (v) => { ui = v; document.body.dataset.ui = v; };
const spark = (x, y, z, n, pow, vx = 0, vz = 0) => { for (let i = 0; i < n; i++) sparks.spawn(x, y + Math.random() * 0.4, z, vx * 0.4 + rnd(-pow, pow), Math.random() * pow, vz * 0.4 + rnd(-pow, pow), rnd(0.25, 0.8), rnd(0.04, 0.09), 6, 3, 0.9); };
const boom = (x, y, z) => { sparks.spawn(x, y + 0.8, z, 0, 0, 0, 0.35, 9, 6, 3.4, 1.2); for (let i = 0; i < 26; i++) sparks.spawn(x, y + 0.8, z, rnd(-7, 7), rnd(1, 9), rnd(-7, 7), rnd(0.4, 0.9), rnd(1, 2.2), 3, 1.1, 0.25, 1); spark(x, y + 0.6, z, 70, 15); for (let i = 0; i < 24; i++) smoke.spawn(x + rnd(-1.5, 1.5), y + rnd(0.4, 2), z + rnd(-1.5, 1.5), rnd(-2, 2), rnd(2, 5), rnd(-2, 2), rnd(1.6, 3), 1.6, 0.07, 0.07, 0.07, 2.4, 0.6); audio.boom(); };

// ---------- scoring ----------
function toast(html, pts, big, bad) { const t = document.createElement('div'); t.className = 'toast' + (big ? ' big' : '') + (bad ? ' bad' : ''); t.innerHTML = html + (pts ? `<b>+${fmt(pts)}</b>` : ''); const b = $('toasts'); b.prepend(t); while (b.children.length > 3) b.lastChild.remove(); if (big) t.style.animationDuration = '2.6s'; setTimeout(() => t.remove(), big ? 2600 : 1500); }
function award(p, label, big, combo = false) { if (state !== 'play') return; if (combo) { sc.combo = sc.comboT > 0 ? Math.min(5, sc.combo + 1) : 1; sc.comboT = 3.5; p *= sc.combo; if (label && sc.combo > 1) label += ' ×' + sc.combo; } sc.score += p; if (label) { toast(label, p, big); audio.award(big); } pl.nitro = Math.min(1, pl.nitro + p / 9000); }
function bank() { const d = Math.round(sc.score - sc.banked); if (d) { save.career = Math.max(0, save.career + d); sc.banked = Math.round(sc.score); store(); } }

// ---------- events from the car ----------
const evP = {
  shift: (u, g) => audio.shift(u, g), misfire: () => { audio.misfire(); smoke.spawn(pl.x, pl.y + 0.9, pl.z, 0, 2, 0, 1, 0.6, 0.1, 0.1, 0.1, 2, 0.5); },
  spark: (x, z, imp) => spark(x, pl.y + 0.5, z, Math.min(24, 2 + imp * 1.4 | 0), 3 + imp * 0.4, pl.vx, pl.vz),
  hit: (dmg, imp) => { shake = Math.min(2.5, shake + imp * 0.07); if (dmg > 12) { audio.crash(); flash = Math.max(flash, 0.12); } else audio.bump(clamp(imp / 12, 0.3, 1)); buzz(dmg > 12 ? [120, 40, 160] : 30 + imp * 4, clamp(dmg / 25, 0.3, 1)); if (dmg > 18) for (let i = 0; i < 8; i++) smoke.spawn(pl.x + rnd(-1, 1), pl.y + 0.7, pl.z + rnd(-1, 1), rnd(-2, 2), rnd(1, 3), rnd(-2, 2), 1.2, 0.8, 0.3, 0.3, 0.3, 2); if (pl.hp < 30 && !hud.warned) { hud.warned = true; toast('BILEN FALLER ISÄR <b>Sök verkstad</b>', 0, true, true); } },
  part: () => { toast('DU TAPPADE VINGEN', 0, false, true); }, dent: (h) => { net.send('dent', ...h.map((v) => Math.round(v * 100) / 100)); dents.push(h); if (dents.length > 14) dents.shift(); }, land: (t, v, fly) => { if (v > 3) { audio.bump(clamp(v / 12, 0.2, 1)); shake += Math.min(0.8, v * 0.05); buzz(25 + v * 4, 0.5); } if (!fly && t > 0.75 && state === 'play') award(Math.round(t * 400 / 50) * 50, `LUFTFÄRD ${t.toFixed(1).replace('.', ',')} s`, t > 1.6); },
  water: () => { if (state !== 'play') { respawnRoad(); return; } audio.splash(); buzz(200, 0.8); for (let i = 0; i < 40; i++) smoke.spawn(pl.x + rnd(-2, 2), 0.3, pl.z + rnd(-2, 2), rnd(-4, 4), rnd(4, 10), rnd(-4, 4), 1.2, 0.8, 0.8, 0.9, 0.95, 1.5, 0.6); pl.hp = Math.max(8, pl.hp - 15); const c = Math.min(500, Math.round(sc.score)); sc.score -= c; toast(`PLASK! BÄRGAD <b>−${c}</b>`, 0, true, true); respawnRoad(); },
  wreck: () => { state = 'wreck'; wreckT = 0; timeScale = 0.3; flash = 0.5; shake = 2; sc.lives--; missions.finish(false, 'Bilen är totalförstörd'); { const c = CARS[save.car], hex = PAINTS[save.paint[c.id] ?? save.car % PAINTS.length].hex; combat.bigBoom(pl.x, pl.y, pl.z, hex, true); net.send('die', pl.x, pl.y, pl.z, hex); } audio.crash(); buzz([180, 60, 260, 70, 380], 1); pl.vy = 13; pl.y += 0.3; pl.grounded = false; pl.tumble = (Math.random() < 0.5 ? -1 : 1) * 6.5; toast(sc.lives > 0 ? `TOTALHAVERI <b>${sc.lives} liv kvar</b>` : 'TOTALHAVERI', 0, true, true); },
};
let ready = false; const dents = [], WG = wingGeo(0.94), WM = new THREE.MeshStandardMaterial({ color: 0x18191c, roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide }), pl = new Player(scene, WG, WM, evP);
{ const fix = pl.repair.bind(pl); pl.repair = () => { fix(); dents.length = 0; if (ready) net.send('fix'); }; }
const near = (v) => clamp(1 - (v.dist || 0) / 90, 0, 1), panOf = (v) => clamp(((v.x - pl.x) * Math.cos(pl.yaw) - (v.z - pl.z) * Math.sin(pl.yaw)) / 20, -1, 1);
const evT = {
  honk: (v, k) => { if (near(v) > 0.2) audio.honk(panOf(v), k * near(v), v.m > 3); }, thud: (v, i) => { if (near(v) > 0.3) audio.bump(near(v) * clamp(i / 14, 0.2, 1)); spark(v.x, v.y + 0.5, v.z, 8, 5); },
  rage: (v) => { if (state !== 'play') return; toast({ bus: 'ARG BUSSCHAUFFÖR', truck: 'ARG LASTBIL', van: 'ARG HANTVERKARE', suv: 'ARG SUV' }[v.type] || 'ROAD RAGE', 0, true, true); audio.honk(panOf(v), 1, v.m > 3); buzz([60, 40, 60], 0.6); },
  lost: () => { if (state === 'play') { award(750, 'DU SKAKADE AV DIG EN ILSKEN'); } },
  sunk: (v, mode) => { audio.splash(); if (state === 'play' && mode === 'flee') { missions.onKO(v, 'flee'); coop.ko(v, 'flee'); } else if (state === 'play' && v.angry) { sc.ko++; award(1500, 'I PLURRET', true); missions.onKO(v, 'rage'); coop.ko(v, 'rage'); } },
  netStrike: (v, ...a) => net.send('strike', v.owner, v.oid, v.ogen, ...a), netRage: (v) => net.send('rage', v.owner, v.oid, v.ogen), netDead: (v) => { if (near(v) > 0) boom(v.x, v.y, v.z); },
  ko: (v, mode, by) => { if (v.type === 'truck' && mode === 'flee') combat.bigBoom(v.x, v.y, v.z, 0xf0b800, true); if (by) net.send('ko', by, mode === 'rage' ? 1 : mode === 'flee' ? 2 : 0, v.m); coop.ko(v, mode); if (near(v) > 0) boom(v.x, v.y, v.z); v.vy = 6; v.air = true; v.y += 0.2; v.rollV = rnd(-1, 1) > 0 ? 5 : -5; if (state !== 'play' || by || v.dist > 200) return; shake += clamp(0.6 - v.dist / 100, 0, 0.5); if (mode === 'rage') { sc.ko++; award(1500 + (v.m > 1.5 ? 1000 : 0), 'UTSLAGEN', true, true); } else if (mode !== 'flee') award(200, 'SKROTAD', false, true); missions.onKO(v, mode); },
  bump: (v, imp, own, ram) => { if (state !== 'play') return; if (imp > 7) audio.crash(); if (ram && imp > 8) award(400, 'NITRORAM', true, true); else if (own && imp > 3) award(50, '', false, true); if (own && imp > 2.4 && Math.random() < 0.7) traffic.enrage(v); },
};
const traffic = new Traffic(scene, glow, 6, evT);
const blocked = (x, z) => { let b = false; I.nearStatics(x, z, 3, (o) => { if (Math.abs((x - o.x) * o.c - (z - o.z) * o.s) < o.hx + 2 && Math.abs((x - o.x) * o.s + (z - o.z) * o.c) < o.hz + 2) b = true; }); return b; };
const missions = new Missions(scene, { boom: (...a) => boom(...a), spark: (...a) => spark(...a), buzz: (...a) => buzz(...a), wrap: (a) => wrap(a), arm: (n) => { combat.ammo = Math.max(combat.ammo, n); }, drop: () => { audio.punch(false); buzz(20, 0.4); }, splat: (x, y, z) => { if (Math.hypot(x - pl.x, z - pl.z) < 200) audio.bump(0.6); }, pl, traffic, cam, toast, blocked, sound: (big) => audio.award(big), fail: (n, why) => { toast(`${n} MISSLYCKADES <b>${why}</b>`, 0, true, true); }, done: (n, pts, streak, care) => { sc.missions++; award(pts, `${n} KLAR${streak > 1 ? ' · ' + streak + ' I RAD' : ''}`, true); if (care) toast('HELT LASTEN', 1000); buzz([40, 40, 80], 0.5); bank(); },
  nut: (i) => { if (!save.nuts.includes(i)) save.nuts.push(i); award(1000, `GULDMUTTER ${save.nuts.length}/${NUTS.length}`, true); if (save.nuts.length === NUTS.length) award(25000, 'ALLA GULDMUTTRAR', true); buzz(60, 0.4); store(); } });


// ---------- the others ----------
let others = [], sendT = 0, carT = 0, lookKey = ''; const remotes = new Remotes(scene, WG, WM, $('hud')), n2 = (v, a, b) => clamp(+v || 0, a, b);
const sendLook = () => { const c = CARS[save.car], i = save.car; net.send('hi', i, save.paint[c.id] ?? i % PAINTS.length, save.rim[c.id] ?? i % RIMS.length, save.rimC[c.id] ?? i % 2); };
const mineCar = (a) => { const v = a[0] === net.n && traffic.list[a[1]]; return v && !v.net && v.on && v.gen === a[2] ? v : null; };
const net = new Net({
  ready: () => { sendT = 0; }, join: (n) => { remotes.add(n); setTimeout(() => { sendLook(); for (const h of dents) net.send('dent', ...h); if (coop.m) net.send('coop', ...coop.def()); }, 300); refreshOnline(); },
  leave: (n) => { const p = remotes.map.get(n); if (p && p.play && state === 'play') toast(`SPELARE ${n} LÄMNADE ÖN`, 0); remotes.remove(n); voice.drop(n); traffic.forget(n); refreshOnline(); },
  msg: (d) => {
    const [k, n, ...a] = d, p = remotes.map.get(n) || (n > 0 && n < 9 && n !== net.n ? remotes.add(n) : null); if (!p) return;
    if (k === 'v') { voice.recv(n, a[1]); return; }
    if (k === 's') { const was = p.play; remotes.state(n, a); if (p.play !== was) { refreshOnline(); if (p.play && state === 'play') { toast(`SPELARE ${n} ÄR PÅ ÖN <b>nu finns paruppdrag, följ de blå skyltarna</b>`, 0, true); audio.award(true); buzz([40, 40, 40], 0.5); } } }
    else if (k === 'cars') traffic.unpack(n, a); else if (k === 'hi') remotes.look(n, ...a); else if (k === 'dent') { if (a.length === 9) p.crumple([n2(a[0], -2, 2), n2(a[1], 0, 2), n2(a[2], -4, 4), n2(a[3], -1, 1), n2(a[4], -1, 1), n2(a[5], 0, 0.5), n2(a[6], 0.4, 1.5), n2(a[7], 0, 99), n2(a[8], 0, 9999)]); } else if (k === 'fix') p.repair();
    else if (k === 'pun') p.punch(n2(a[0], -7, 7), n2(a[1], 2, 11)); else if (k === 'die') { combat.bigBoom(a[0], a[1], a[2], a[3] & 0xffffff, false); if (state === 'play') toast(`SPELARE ${n} SPRÄNGDES`, 0, true, true); }
    else if (k === 'hitp' && a[0] === net.n) shove(n2(a[1], -1, 1), n2(a[2], -1, 1), 15, 4.5, 8, true); else if (k === 'boom' && a[0] === net.n) shove(n2(a[1], -1, 1), n2(a[2], -1, 1), 11, 6, n2(a[3], 0, 26), false);
    else if (k === 'mis') { const t = a[7] === 1 ? (a[8] === net.n ? { p: me, me: true } : remotes.map.get(a[8]) && { p: remotes.map.get(a[8]) }) : a[7] === 2 ? (() => { const v = traffic.list.find((q) => q.on && (a[8] === net.n ? !q.net && q.i === a[9] : q.net && q.owner === a[8] && q.oid === a[9])); return v && { v, g: v.gen }; })() : null; combat.launch(a[0], a[1], a[2], a[3], 0.35, a[4], n2(a[5], 10, 110), t, false); if (t && t.me) { toast('MISSIL PÅ VÄG', 0, true, true); buzz([50, 50, 50, 50, 50], 0.8); } audio.rocket(); }
    else if (k === 'strike') { const v = mineCar(a); if (v) traffic.strike(v, a[3], a[4], n2(a[5], -1, 1), n2(a[6], -1, 1), n2(a[7], 0, 30), n2(a[8], 0, 160), n2(a[9], 0, 10), n); } else if (k === 'rage') { const v = mineCar(a); if (v) traffic.enrage(v, 38, n); }
    else if (k === 'ko') { if (a[0] === net.n && state === 'play') { if (a[1] === 1) { sc.ko++; award(1500 + (a[2] > 1.5 ? 1000 : 0), 'UTSLAGEN', true, true); } else if (!a[1]) award(200, 'SKROTAD', false, true); } } else if (k === 'brk') { const b = world.brk[a[0]]; if (b && b.st === 0) world.knock(b, n2(a[1], -60, 60), n2(a[2], -60, 60)); } else if (k.startsWith('co')) coop.on(k, n, a);
  },
});
ready = true;
// ---------- voice ----------
const voice = new Voice({ audio, net, near: () => state !== 'menu' && !paused() && others.some((p) => p.dist < FAR && !p.deaf && !p.pausd) }); voice.hear = !!save.hear; let vKey = '';
async function setMic(on, quiet) { save.mic = on ? 1 : 0; const r = await voice.mic(on); if (on && r !== 'on') { if (r !== 'off') { save.mic = 0; if (!quiet || r === 'denied') toast(r === 'denied' ? 'MIKROFONEN ÄR BLOCKERAD <b>tillåt den i webbläsaren</b>' : 'INGEN MIKROFON HITTADES', 0, false, true); } } else if (!quiet) toast(on ? 'MIKROFON PÅ <b>hörs av den som är nära</b>' : 'MIKROFON AV', 0); store(); voiceUI(); }
function setHear(on) { save.hear = on ? 1 : 0; voice.hear = on; store(); toast(on ? 'DU HÖR ANDRA SPELARE' : 'ANDRA SPELARE TYSTADE', 0); voiceUI(); }
function voiceUI() { const k = [voice.state, voice.sending, save.hear, others.length > 0].join(); if (k === vKey) return; vKey = k; const m = $('vMic'), h = $('vHear'), on = voice.state === 'on'; m.classList.toggle('on', on); m.classList.toggle('talk', voice.sending); m.setAttribute('aria-pressed', on); h.classList.toggle('on', !!save.hear); h.setAttribute('aria-pressed', !!save.hear); m.lastChild.textContent = voice.state === 'wait' ? '…' : on ? 'PÅ' : 'AV'; h.lastChild.textContent = save.hear ? 'PÅ' : 'AV'; $('voice').classList.toggle('alone', !others.length); }
function voiceTick() { const c = Math.cos(cam.yaw), s = Math.sin(cam.yaw); for (const p of others) { const d = Math.hypot(p.x - pl.x, p.y - pl.y, p.z - pl.z), side = ((p.x - pl.x) * c - (p.z - pl.z) * s) / Math.max(6, d); voice.place(p.n, d, side); p.talk = voice.talking(p.n); } voiceUI(); }
const me = { play: true, dead: false, age: 0, get x() { return pl.x; }, get y() { return pl.y; }, get z() { return pl.z; }, get vx() { return pl.vx; }, get vz() { return pl.vz; } };
function shove(nx, nz, dv, up, dmg, punched) { if (state !== 'play' || pl.inv > 0) return; pl.vx += nx * dv; pl.vz += nz * dv; pl.vy = up; pl.y += 0.25; pl.grounded = false; pl.fly = false; pl.airT = 0; pl.yr += rnd(-3, 3); if (punched) audio.punch(true); shake += 1; pl.hit(pl.x - nx * pl.hw, pl.z - nz * pl.hw, nx, nz, 3.2 + dmg / 1.35, 1, 'net'); }
const NETTXT = { wait: 'Ansluter…', alone: 'Ansluten. Du är ensam just nu.', blocked: 'Någon annan är online, men kopplingen går inte fram. Försöker igen.', off: 'Ingen kontakt med servern. Försöker igen. Du kan spela ensam.' }, NETHUD = { wait: 'ansluter', alone: 'ensam online', blocked: 'ingen koppling', off: 'ej ansluten' }; let netKey = '';
function refreshOnline() {
  const q = net.seen.size, a = remotes.active().length, s = net.status, k = s + q + '/' + a; if (k === netKey) return; netKey = k; const m = $('menuOn'), o = $('online'); m.dataset.s = o.dataset.s = s; o.textContent = s === 'with' ? `${q + 1} online` : NETHUD[s];
  m.textContent = s !== 'with' ? NETTXT[s] : a ? `${a === 1 ? 'En annan spelare är' : a + ' andra spelare är'} på ön just nu. Tryck på Spela så hamnar du där.` : q === 1 ? 'En till har spelet öppet just nu.' : `${q} till har spelet öppet just nu.`;
}
function netTick(real) {
  others = remotes.active(); refreshOnline(); voiceTick(); if (!net.n || !net.seen.size) return; const on = state === 'play' || state === 'wreck', key = [save.car, JSON.stringify(save.paint), JSON.stringify(save.rim), JSON.stringify(save.rimC)].join(); if (key !== lookKey) { lookKey = key; sendLook(); }
  if ((sendT -= real) <= 0) { sendT = on ? 0.066 : 1; net.send('s', ...pack(pl, { play: on, paused: paused(), score: sc.score, day: dayT, coop: coop.id, mic: voice.state === 'on', deaf: !save.hear })); } if ((carT -= real) <= 0) { carT = 0.12; if (on) { const c = traffic.pack(others); if (c.length) net.send('cars', ...c); } }
  const lead = others.reduce((a, p) => (p.n < net.n && (!a || p.n < a.n) ? p : a), null); if (lead && Math.abs(lead.day - dayT) > 1.5) dayT = lead.day;
}
// two players bumping: each one moves and dents only their own car
const rb = { x: 0, z: 0, c: 1, s: 0, hx: 1, hz: 2 };
function bumpOthers() { for (const p of others) { if (Math.abs(p.x - pl.x) > 7 || Math.abs(p.z - pl.z) > 7 || Math.abs(p.y - pl.y) > 1.6 || p.dead) continue; rb.x = p.x; rb.z = p.z; rb.c = Math.cos(p.yaw); rb.s = Math.sin(p.yaw); rb.hx = p.hw; rb.hz = p.hl; const r = obb(pl.boxNow(), rb); if (!r) continue; const { nx, nz, px, pz } = r; pl.x += nx * r.d * 0.6; pl.z += nz * r.d * 0.6; const vn = (pl.vx - p.vx) * nx + (pl.vz - p.vz) * nz; if (vn >= -0.2) continue; pl.vx -= nx * vn * 0.65; pl.vz -= nz * vn * 0.65; pl.yr += clamp(((pz - pl.z) * nx - (px - pl.x) * nz) * -vn * 0.06, -2, 2); if (time - (p.bT || 0) > 0.4) { p.bT = time; pl.hit(px, pz, nx, nz, -vn, coop.m ? 0.25 : 0.5, 'car'); evP.spark(px, pz, -vn); audio.bump(clamp(-vn / 12, 0.2, 1)); } } }

// ---------- boxing ----------
let punchQ = null;
function punch() {
  if (state !== 'play' || missions.ops.punch(missions.m) || pl.punchCd > 0) return; let b = null, bd = 8.9;
  for (const v of traffic.list) { if (!v.on || v.mode === 'dead' || v.dist > 17 || Math.abs(v.y - pl.y) > 3) continue; const r = v.dist - pl.hw - Math.min(v.hl, 2.4) * 0.7, a = Math.abs(wrap(Math.atan2(-(v.x - pl.x), -(v.z - pl.z)) - pl.yaw)), q = r + a * 0.5 - (v.angry || v.mode === 'flee' ? 2 : 0); if (r < 8.6 && q < bd) { bd = q; b = v; } }
  for (const p of others) { const r = p.dist - 2; if (!p.dead && r < 8.6 && r < bd - (coop.m ? 4 : 0) && Math.abs(p.y - pl.y) < 3) { bd = r; b = p; } }
  if (coop.m && coop.m.type === 6) { const o = coop.b, d = Math.hypot(o.x - pl.x, o.z - pl.z); if (d < 11 && o.y - pl.y < 6) b = { ball: true, x: o.x, z: o.z, dist: d }; }
  const a = b ? wrap(Math.atan2(-(b.x - pl.x), -(b.z - pl.z)) - pl.yaw) : 0; pl.punch(a, b ? b.dist - 0.6 : 5.5); net.send('pun', a, pl.punchLen); audio.punch(false); punchQ = { t: 0.07, v: b }; buzz(20, 0.4);
}
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };
function landPunch() {
  const v = punchQ.v; punchQ = null; if (!v || v.dist > 14) return; if (v.ball) { if (coop.m) { const d = v.dist || 1; coop.hitBall((v.x - pl.x) / d, (v.z - pl.z) / d, 26); audio.punch(true); shake += 0.5; buzz(70, 0.8); } return; } if (v.el) { const d = v.dist || 1; net.send('hitp', v.n, (v.x - pl.x) / d, (v.z - pl.z) / d); audio.punch(true); shake += 0.5; timeScale = 0.35; buzz(70, 0.8); spark(v.x, v.y + 0.9, v.z, 26, 9); sc.pun++; if (!coop.m) award(300, 'KNOCKOUT', true, true); return; } if (!v.on) return; const dx = v.x - pl.x, dz = v.z - pl.z, d = Math.hypot(dx, dz) || 1, nx = dx / d, nz = dz / d, mode = v.mode;
  traffic.strike(v, v.x - nx * v.hw, v.z - nz * v.hw, nx, nz, 17 / Math.pow(v.m, 0.75), 46, clamp(6.5 / v.m, 0.5, 7)); audio.punch(true); shake += 0.5; timeScale = 0.35; buzz(70, 0.8); spark(v.x - nx * v.hw, v.y + 0.9, v.z - nz * v.hw, 26, 9); sparks.spawn(v.x - nx * v.hw, v.y + 1, v.z - nz * v.hw, 0, 0, 0, 0.12, 1.8, 4, 3, 1.5);
  pl.vx -= nx * 1.5 * v.m; pl.vz -= nz * 1.5 * v.m; sc.pun++; award(mode === 'rage' ? 300 : 150, 'KNOCKOUT', false, true); if (mode === 'drive' || mode === 'loose') { if (Math.random() < 0.55) traffic.enrage(v); }
}

// ---------- run ----------
function ensureCar(i) { const c = CARS[i], p = save.paint[c.id] ?? i % PAINTS.length, r = save.rim[c.id] ?? i % RIMS.length, q = save.rimC[c.id] ?? i % 2; pl.setCar(c, i, PAINTS[p].hex, r, RIM_COLORS[q].hex, [i, p, r, q].join('-')); }
function put(x, z, yaw) { pl.reset(x, z, yaw); cam.yaw = yaw; cam.x = x; cam.z = z; cam.y = pl.y + 3; cam.ly = pl.y; }
function atShop() { let b = SHOPS[0], d = 1e9; for (const s of SHOPS) { const q = Math.hypot(s.x - pl.x, s.z - pl.z); if (q < d) { d = q; b = s; } } const f = [-Math.sin(b.yaw), -Math.cos(b.yaw)]; put(b.x + f[0] * 9, b.z + f[1] * 9, b.yaw); }
function respawnRoad() { const n = pl.nitro, f = pl.fuel, look = (x, z) => nearestRoad(x, z, 12, (e) => e.type !== 2), r = [1, 0.85, 0.7, 0.55, 0.4, 0.2].reduce((q, k) => (q && q.e ? q : look(pl.x * k, pl.z * k)), null), p = lanePoint(r.e, 1, clamp(r.s, 6, r.e.len - 6), { x: 0, z: 0, tx: 0, tz: 0 }); put(p.x, p.z, Math.atan2(-p.tx, -p.tz)); pl.inv = 2.5; pl.nitro = n; pl.fuel = f; fade = 1; }
const coop = new Coop(scene, { pl, net, traffic, cam, toast, abort: () => missions.abort(), busy: () => !!missions.m, sound: (b) => audio.award(b), audio, buzz, boom, bigBoom: (x, y, z) => combat.bigBoom(x, y, z, 0xff5a12, false), shove: (a, b, dv, up, d) => shove(a, b, dv, up, d, false), done: (n, p) => { if (state !== 'play') return; sc.missions++; award(p, `${n} KLAR TILLSAMMANS`, true); buzz([40, 40, 80], 0.5); bank(); }, fail: (n, w) => toast(`${n} MISSLYCKADES <b>${w}</b>`, 0, true, true) }, missions.beamMat);
const combat = new Combat(scene, { air: () => (coop.m ? [] : missions.ops.targets(missions.m)), airBlast: (x, y, z) => missions.ops.blast(missions.m, x, y, z, 9), pl, traffic, net, audio, world, sparks, smoke, toast, boom, buzz, award, wrap, players: () => others, truce: () => !!coop.m, shake: (v) => { shake = Math.min(2.6, shake + v); } });
// ---------- learning the controls ----------
let padT = -1e9; const device = () => (performance.now() - padT < 8000 ? 'pad' : document.body.classList.contains('touch') ? 'touch' : 'key');
const coach = new Coach({ el: $('coach'), pl, device, stick: () => useStick(), tilt: () => !useStick() && gyro.live && performance.now() - gyro.last < 1500, shots: () => combat.shots, mission: () => !!(missions.m || coop.m), sound: () => audio.award(true), tips: () => save.tips, store, finished: () => { save.tut = 1; store(); toast('DU KAN GRUNDERNA <b>nu är ön din</b>', 0, true); } });
const endGuide = () => { if (coach.active) { coach.stop(); save.tut = 1; store(); } };
function tips() {
  if (pl.hp < 55) coach.tip('hp', 'Bilen är illa däran', `Kör till en verkstad, <em>V</em> på kartan, och stanna inne i den.`, 'Skador gör bilen långsammare och sämre att styra.');
  if (traffic.count('rage')) coach.tip('rage', 'Någon är arg på dig', by('Boxa med <kbd>E</kbd>, skjut med <kbd>R</kbd>, eller kör ifrån', 'Tryck <em>BOXA</em> eller <em>MISSIL</em>, eller kör ifrån', 'Boxa med <kbd>X</kbd>, skjut med <kbd>RB</kbd>, eller kör ifrån'), 'Rött märke på kartan. Utslagna ger mycket poäng.');
  if (runTime > 25) coach.tip('ctl', 'Byt styrning', by('', () => (useStick() ? 'Pausa med <em>II</em> och välj Gyro om du hellre vrider telefonen' : 'Pausa med <em>II</em> och välj Joystick om du hellre styr med tummen'), '')); if (others.length) coach.tip('voice', 'Prata med varandra', by('Slå på mikrofonen med <kbd>V</kbd>', 'Tryck på mikrofonen under kartan', 'Styrkors upp slår på mikrofonen'), 'Ju närmare ni är, desto bättre hörs det. Hörlurar ger bäst ljud.'), coach.tip('coop', 'Ni är två på ön', 'Pilen visar var den andra är. Blå ljuspelare med skylt, <em>2</em> på kartan, är paruppdrag. En av er kör in, så startar det för båda.');
  if (runTime > 100) coach.tip('ramp', 'Hoppa', 'Orange ramper längs vägarna. Fånga stjärnor och missiler i luften.'); if (runTime > 60) coach.tip('sky', 'Uppdrag i luften', 'Flyg in i de stora ringarna, <em>▲</em> på kartan.', 'Minst 70 km/h för att lyfta.'); if (runTime > 170) coach.tip('nuts', 'Leta', 'Det finns 30 guldmuttrar gömda på ön.');
}
function showHelp() { let d = device(); const draw = () => { $('helpList').innerHTML = CONTROLS[d === 'touch' && useStick() ? 'stick' : d].map(([a, b]) => `<span>${a}</span><div>${b}</div>`).join(''); for (const b of $('helpTabs').children) b.classList.toggle('sel', b.dataset.v === d); }; $('helpTabs').onclick = (e) => { if (e.target.dataset.v) { d = e.target.dataset.v; draw(); } }; draw(); setUI('help'); }
const legend = () => $('hint').classList.toggle('off', !save.legend);
const co = () => coop.m, goal = () => (co() ? coop : missions);
function startRun(guide = false) {
  audio.init(); audio.intensity = 0.75; if (document.body.classList.contains('touch')) { if (!useStick()) enableTilt(); goLandscape(); } if (!unlocked(save.car)) save.car = 0; ensureCar(save.car); pl.repair();
  put(CITY.x + 60 + 3.1, CITY.z + 58, 0); { const s = SHOPS[0]; if (others[0]) { pl.x = others[0].x; pl.z = others[0].z; atShop(); pl.x += Math.cos(pl.yaw) * 5; pl.z -= Math.sin(pl.yaw) * 5; } else put(s.x - Math.sin(s.yaw) * 10, s.z - Math.cos(s.yaw) * 10, s.yaw); } combat.reset();
  pl.inv = 2.5; Object.assign(sc, { score: 0, banked: 0, lives: LIVES, ko: 0, missions: 0, smashed: 0, combo: 1, comboT: 0, top: 0, dist: 0, drift: 0, driftT: 0, pun: 0 }); world.resetBreak(); traffic.reset(); missions.reset(save.nuts); state = 'play'; runTime = 0; timeScale = 1; fade = 1; flash = shake = 0; rageTimer = 45; shopCd = 3; dayT = 0; punchQ = null; hud = {}; $('toasts').innerHTML = ''; legend(); setUI('play'); if (guide || !save.tut) { coach.start(); rageTimer = 110; } else coach.stop(); if (save.mic && voice.state !== 'on') setMic(true, true);
  setTimeout(() => { if (state === 'play' && !coach.active) toast(others.length ? 'NI ÄR FLERA PÅ ÖN <b>kör in i en blå pelare för paruppdrag</b>' : 'KÖR IN I EN LJUSPELARE <b>för att ta uppdrag</b>', 0, true); }, 1500);
}
function finishRun() {
  voice.pause();
  missions.abort(); bank(); save.runs++; const total = Math.round(sc.score), prev = save.best[0] ? save.best[0].score : 0, b0 = CARS.map((c) => save.career - total >= c.unlock); save.best.push({ score: total, m: sc.missions, ko: sc.ko, top: Math.round(sc.top * 3.6), car: CARS[save.car].name }); save.best.sort((a, b) => b.score - a.score); save.best.length = Math.min(8, save.best.length); store(); state = 'over'; timeScale = 1; traffic.reset();
  $('overScore').textContent = fmt(total); $('overNew').textContent = total > prev && prev > 0 ? 'Nytt rekord' : '';
  $('overStats').innerHTML = [['Uppdrag', sc.missions], ['Utslagna bilister', sc.ko], ['Boxningar', sc.pun], ['Krossade saker', sc.smashed], ['Toppfart', Math.round(sc.top * 3.6) + ' km/h'], ['Sträcka', (sc.dist / 1000).toFixed(1).replace('.', ',') + ' km'], ['Guldmuttrar', `${save.nuts.length}/${NUTS.length}`], ['Karriärpoäng', fmt(save.career)]].map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('');
  const got = CARS.filter((c, i) => !b0[i] && unlocked(i)), nx = CARS.find((c, i) => !unlocked(i)), u = $('overUnlock'); u.style.display = got.length || nx ? 'block' : 'none'; u.textContent = got.length ? `Upplåst: ${got.map((c) => c.name).join(', ')}. Hämta i garaget.` : nx ? `${fmt(nx.unlock - save.career)} karriärpoäng kvar till ${nx.name}.` : ''; setUI('over');
}
function toMenu() { state = 'menu'; audio.intensity = 0; timeScale = 1; if (!unlocked(save.car)) save.car = 0; ensureCar(save.car); pl.repair(); put(CITY.x + 60 - 20, CITY.z - 60 + 22, 0.7); traffic.reset(); missions.reset(save.nuts); missions.spots.length = 0; fade = 1; refreshMenu(); setUI('menu'); }
const paused = () => ['pause', 'map', 'over'].includes(ui) || (['settings', 'help'].includes(ui) && back === 'pause');
function togglePause() { if (ui === 'play') { setUI('pause'); bank(); } else if (['pause', 'map'].includes(ui)) setUI('play'); }
function toggleMap() { if (ui === 'map') setUI('play'); else if (ui === 'play' || ui === 'pause') { setUI('map'); drawBig(); } }
function fly() {
  if (state !== 'play') return; const r = pl.toggleFly(); if (r === 'on') { gyro.p0 = null; toast('FLYGLÄGE', 0, true); audio.award(true); buzz(35, 0.3); } else if (r === 'slow') toast('MER FART FÖR ATT LYFTA <b>70 km/h</b>', 0); else if (r === 'fuel') toast('FLYGBRÄNSLET LADDAR', 0);
}

// ---------- input ----------
const stk = { on: false, x: 0, y: 0 }, useStick = () => save.set.ctl === 'stick';
const keys = {}, inp = { steer: 0, gas: 0, brake: 0, hand: 0, nitro: 0, pitch: 0, analog: false }, drag = { tGas: 0, tBrake: 0, pGas: 0, pBrake: 0 }, VIEW = { w: innerWidth, h: innerHeight, rot: false }, gyro = { asked: false, live: false, steer: 0, last: 0, pitch: 0, p0: null }; let lastPad = null, padPrev = {};
function buzz(p, s = 0.5) { if (!save.set.vib) return; try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* no */ } try { const a = lastPad && lastPad.vibrationActuator; if (a && a.playEffect) a.playEffect('dual-rumble', { duration: Array.isArray(p) ? p.reduce((x, y) => x + y, 0) : p, strongMagnitude: s, weakMagnitude: s * 0.6 }).catch(() => {}); } catch (e) { /* no */ } }
// Tilt: steering is the roll of the phone in the plane of its screen, pitch is how far it leans back since take-off.
function onTilt(e) {
  if (e.beta === null || e.gamma === null) return; const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180, ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b); gyro.live = true; gyro.last = performance.now();
  const lean = Math.atan2(Math.cos(b) * Math.cos(g), Math.hypot(ux, uy)) * 180 / Math.PI; if (gyro.p0 === null) gyro.p0 = lean; const dp = (gyro.p0 - lean) * (save.set.invP ? -1 : 1); gyro.pitch = Math.abs(dp) < 4 ? 0 : Math.sign(dp) * Math.min(1, (Math.abs(dp) - 4) / 15);
  if (Math.hypot(ux, uy) < 0.3) return; const ang = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0), neutral = VIEW.rot ? -90 : ang === 90 ? -90 : (ang === 270 || ang === -90) ? 90 : ang === 180 ? 180 : 0;
  let d = Math.atan2(-ux, uy) * 180 / Math.PI - neutral; d = ((d + 540) % 360) - 180; const a = Math.abs(d) < 1.5 ? 0 : (Math.abs(d) - 1.5) / 26 * save.set.sens / 100; gyro.steer = Math.sign(d) * Math.min(1, a) * (save.set.invS ? -1 : 1);
}
// Left thumb stick. It appears where the thumb lands and follows along when the thumb goes past the rim.
const RIM = 54;
function moveStick(p) {
  const el = $('stick'), knob = el.firstElementChild; stk.on = !!p; el.classList.toggle('on', stk.on); if (!p) { stk.x = stk.y = 0; el.style.left = el.style.top = el.style.bottom = ''; knob.style.transform = ''; return; }
  let dx = p.cx - p.bx, dy = p.cy - p.by; const d = Math.hypot(dx, dy); if (d > RIM) { const k = 1 - RIM / d; p.bx += dx * k; p.by += dy * k; dx = p.cx - p.bx; dy = p.cy - p.by; }
  const ax = Math.abs(dx / RIM), ay = Math.abs(dy / RIM); stk.x = ax < 0.08 ? 0 : Math.sign(dx) * Math.min(1, Math.pow((ax - 0.08) / 0.84, 1.25)); stk.y = ay < 0.28 ? 0 : -Math.sign(dy) * Math.min(1, (ay - 0.28) / 0.6) * (save.set.invP ? -1 : 1);
  el.style.left = p.bx + 'px'; el.style.top = p.by + (VIEW.rot ? innerWidth : 0) + 'px'; el.style.bottom = 'auto'; knob.style.transform = `translate(${dx}px,${dy}px)`;
}
function applyCtl(user) { document.body.classList.toggle('stick', useStick()); moveStick(null); keys.tBrk = keys.tNitro = keys.tBrake = keys.tGas = false; hud.tilt = null; gyro.p0 = null; if (user && !useStick() && document.body.classList.contains('touch')) enableTilt(); }
function enableTilt() { if (gyro.asked) return; gyro.asked = true; if (!window.DeviceOrientationEvent) return; const go = () => addEventListener('deviceorientation', onTilt); try { if (typeof DeviceOrientationEvent.requestPermission === 'function') DeviceOrientationEvent.requestPermission().then((r) => { if (r === 'granted') go(); }).catch(() => {}); else go(); } catch (e) { /* blocked */ } }
function goLandscape() { try { const el = document.documentElement, p = !document.fullscreenElement && el.requestFullscreen ? el.requestFullscreen() : Promise.resolve(); Promise.resolve(p).catch(() => {}).then(() => { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); }); } catch (e) { /* not allowed */ } }
function fullscreen() { try { if (document.fullscreenElement) document.exitFullscreen(); else (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen).call(document.documentElement).catch(() => {}); } catch (e) { /* not allowed */ } }
const MAP = { KeyW: 'gas', ArrowUp: 'up', KeyS: 'brake', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', ShiftLeft: 'nitro', ShiftRight: 'nitro', Space: 'hand' };
function readInput() {
  let steer = (keys.right ? 1 : 0) - (keys.left ? 1 : 0), gas = keys.gas || (keys.up && !pl.fly) ? 1 : 0, brake = keys.brake || (keys.down && !pl.fly) ? 1 : 0, hand = keys.hand ? 1 : 0, nitro = keys.nitro ? 1 : 0, analog = false, pitch = (keys.up ? 1 : 0) - (keys.down ? 1 : 0);
  for (const gp of navigator.getGamepads ? navigator.getGamepads() : []) {
    if (!gp || !gp.connected) continue; lastPad = gp; if (gp.buttons.some((q) => q.pressed) || Math.abs(gp.axes[0] || 0) > 0.3) padT = performance.now(); const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0, b = (i) => (gp.buttons[i] ? gp.buttons[i].value : 0), edge = (i) => { const d = b(i) > 0.5, w = padPrev[i]; padPrev[i] = d; return d && !w; };
    if (Math.abs(ax) > 0.12) { steer = Math.sign(ax) * Math.pow((Math.abs(ax) - 0.12) / 0.88, 1.4); analog = true; } if (Math.abs(ay) > 0.2) pitch = clamp(ay * 1.2, -1, 1); gas = Math.max(gas, b(7)); brake = Math.max(brake, b(6)); nitro = Math.max(nitro, b(0) > 0.5 ? 1 : 0); hand = Math.max(hand, b(1) > 0.5 ? 1 : 0);
    if (edge(2)) punch(); if (edge(3)) fly(); if (edge(5) && state === 'play') combat.fire(); if (edge(12)) setMic(voice.state !== 'on'); if (edge(13)) setHear(!save.hear); if (edge(9)) togglePause(); if (edge(8)) toggleMap(); break;
  }
  if (document.body.classList.contains('touch')) {
    const S = useStick(), both = S ? keys.tNitro : keys.tGas && keys.tBrake; if (S) { if (keys.tNitro) gas = 1; if (keys.tBrk) { brake = 1; gas = 0; } steer = stk.x; pitch = stk.y; analog = true; } if (keys.tGas && !(S && keys.tBrk)) gas = 1; if (keys.tBrake && !both) brake = 1; if (both) nitro = 1; const tilt = !S && gyro.live && performance.now() - gyro.last < 1000;
    if (tilt) { steer = gyro.steer; analog = true; } else if (!S && (keys.tGas || keys.tBrake)) { steer = clamp(drag.tGas + drag.tBrake, -1, 1); analog = true; } if (!S && (keys.tGas || keys.tBrake)) pitch = clamp(drag.pGas + drag.pBrake, -1, 1); if (tilt && Math.abs(gyro.pitch) > Math.abs(pitch)) pitch = gyro.pitch;
    if (hud.nos !== both) { hud.nos = both; $('touch').classList.toggle('nos', !!both); }
    const how = S ? 2 : tilt; if (ui === 'play' && hud.tilt !== how && runTime > 1) { hud.tilt = how; const el = $('steerInfo'); el.textContent = S ? 'Styr med vänster tumme · gasa med höger' : tilt ? 'Vrid telefonen för att styra · båda tummarna = nitro' : 'Ingen lutningssensor · dra tummen i sidled för att styra'; el.style.opacity = 1; clearTimeout(el.t); el.t = setTimeout(() => { el.style.opacity = 0; }, 6000); }
  }
  Object.assign(inp, { steer, gas, brake, hand, nitro, pitch, analog }); if (state !== 'play') Object.assign(inp, { steer: 0, gas: 0, brake: state === 'menu' ? 1 : 0, hand: 1, nitro: 0, pitch: 0 }); if (state === 'menu') inp.brake = 0;
}

// ---------- game rules, once per frame ----------
function rules(dt) {
  coach.update(dt); if (!coach.active) tips(); runTime += dt; dayT += dt; const v = pl.speed; sc.top = Math.max(sc.top, v); sc.dist += v * dt; if ((sc.comboT -= dt) <= 0) sc.combo = 1; if (!pl.fly) pl.fuel = Math.min(1, pl.fuel + dt / 26); pl.nitro = Math.min(1, pl.nitro + dt * 0.012);
  // things that break
  if (pl.y - terrainH(pl.x, pl.z) < 4) world.nearBreak(pl.x, pl.z, (b) => { const T = b.T, dx = b.x - pl.x, dz = b.z - pl.z, c = Math.cos(pl.yaw), s = Math.sin(pl.yaw); if (pl.y > b.y + T.h || Math.abs(dx * c - dz * s) > pl.hw + T.r || Math.abs(dx * s + dz * c) > pl.hl + T.r || v < 1.5) return; world.knock(b, pl.vx, pl.vz); net.send('brk', world.brk.indexOf(b), pl.vx, pl.vz); const k = 1 - T.m * 0.5; pl.vx *= k; pl.vz *= k; sc.smashed++; if (T.dmg && v > 8) pl.hit(b.x, b.z, -pl.vx / v, -pl.vz / v, 3.2 + T.dmg * 0.8, 1); audio.bump(0.4 + T.m * 3); buzz(18, 0.3); if (b.type === 'lamp') spark(b.x, b.y + 2, b.z, 14, 5); award(T.pts, T.pts >= 75 ? { lamp: 'LYKTSTOLPE', hay: 'HÖBAL', sign: 'SKYLT', sol: 'PARASOLL' }[b.type] || '' : '', false, true); });
  // drift
  if (pl.grounded && !pl.fly && Math.abs(pl.vl) > 4 && v > 11) { sc.drift += dt * Math.abs(pl.vl) * 14; sc.driftT = 0.5; } else if (sc.drift > 0 && (sc.driftT -= dt) <= 0) { if (sc.drift > 90) award(Math.round(sc.drift / 10) * 10, 'SLADD'); sc.drift = 0; }
  // near misses
  for (const w of traffic.list) if (w.on && w.mode === 'drive') { const n = w.dist < w.hw + pl.hw + 2.2 && v > 19; if (n && !w.nm) w.nm = 1; else if (w.nm === 1 && w.dist > 6) { w.nm = 0; if (w.hitT <= 0) award(150, 'NÄRA ÖGAT', false, true); } if (w.dist < 14 && v > 24 && Math.random() < dt * 0.05) traffic.enrage(w); }
  // places
  for (const p of PLACES) if (!save.places.includes(p.id) && Math.hypot(p.x - pl.x, p.z - pl.z) < p.r) { save.places.push(p.id); award(750, `NY PLATS: ${p.name}`, true); store(); }
  // road rage now and then, more of it as the score grows
  const lim = 1 + (sc.score > 12000 ? 1 : 0) + (sc.score > 40000 ? 1 : 0), n = traffic.count('rage'); traffic.want = 11 + Math.min(4, sc.score / 15000);
  if ((rageTimer -= dt) <= 0) { rageTimer = rnd(38, 75) / (1 + sc.score / 60000); if (n < lim && !(co() && coop.m.type !== 3) && !(missions.m && missions.m.T.wings)) { const c = traffic.list.filter((w) => w.on && w.mode === 'drive' && w.dist < 110).sort((a, b) => a.dist - b.dist)[0]; if (c && Math.random() < 0.6) traffic.enrage(c); else traffic.spawnRager(pl, cam, sc.score > 30000 && Math.random() < 0.35 ? 'bus' : null); } }
  // workshops
  shopCd -= dt; for (const s of SHOPS) if (Math.hypot(s.x - pl.x, s.z - pl.z) < 5.2) { if (v < 3.5 && shopCd <= 0 && !pl.fly && pl.hp < 99.5) { const c = Math.min(Math.round(sc.score), Math.round((100 - pl.hp) * 22 / 50) * 50); sc.score -= c; pl.repair(); combat.ammo = Math.max(3, combat.ammo); shopCd = 4; hud.warned = false; toast(`${s.name}: SOM NY <b>−${fmt(c)}</b>`, 0, true); audio.wrench(); buzz([30, 60, 30, 60, 30], 0.4); } else if (shopCd <= 0 && v < 3.5 && pl.hp >= 99.5) { shopCd = 6; toast('BILEN ÄR REDAN HEL', 0); } }
  if (punchQ && (punchQ.t -= dt) <= 0) landPunch(); if (timeScale < 1 && state === 'play') timeScale = Math.min(1, timeScale + dt * 6);
  if (Math.floor(runTime / 20) !== Math.floor((runTime - dt) / 20)) bank();
}

// ---------- camera ----------
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
function updateCamera(dt) {
  const sp = pl.speed, k = clamp(sp / 60, 0, 1.2), menu = state === 'menu', gar = ui === 'garage'; shake = Math.max(0, shake - dt * 2.4); const sh = save.set.shake ? shake * 0.1 + k * k * 0.012 : 0, n1 = (noise2(time * 23, 1) - 0.5) * sh, n2 = (noise2(time * 27, 9) - 0.5) * sh; let fov = 60;
  if (menu || state === 'over' || gar) { cam.orbit += dt * 0.12; const r = gar ? 6 : 7.6, a = cam.orbit + 2.4, h = gar ? 1.5 : 1.7 + 0.4 * Math.sin(cam.orbit); cam.x = pl.x + Math.sin(a) * r; cam.z = pl.z + Math.cos(a) * r; cam.y = Math.max(terrainH(cam.x, cam.z) + 0.6, pl.y + h); camera.position.set(cam.x, cam.y, cam.z); camera.up.set(0, 1, 0); const off = menu && !gar ? 1.6 : 0; camera.lookAt(pl.x + Math.cos(a) * -off, pl.y + (gar ? 0.1 : 0.9), pl.z + Math.sin(a) * off); cam.fov = gar ? 42 : 48; }
  else if (camMode === 2 && state === 'play') { const c = pl.car; _v.set(0, 1.2, -0.75); _e.set((pl.fly ? pl.fp : pl.pitch) - 0.04 + n2 * 0.4, pl.yaw + n1 * 0.4, (pl.fly ? 0 : pl.roll) - pl.bank * 0.6); camera.quaternion.setFromEuler(_e); _v.applyEuler(_e); camera.position.set(pl.x + _v.x, pl.y + _v.y, pl.z + _v.z); cam.x = pl.x; cam.y = pl.y + 1.2; cam.z = pl.z; cam.yaw = pl.yaw; cam.fov = damp(cam.fov, 68 + 16 * k + (pl.nitroOn ? 6 : 0), 4, dt); }
  else {
    // follow the direction of travel more than the nose, so slides read well; look back when reversing hard is not needed
    const rev = pl.vf < -3 && pl.slide < 0.25, mv = Math.atan2(-pl.vx, -pl.vz), tgt = sp > 5 && !rev && state === 'play' ? pl.yaw + clamp(wrap(mv - pl.yaw), -0.6, 0.6) * 0.45 * (1 - pl.slide) - pl.steer * pl.sd * 0.5 * pl.slide : pl.yaw; cam.yaw += wrap(tgt - cam.yaw) * (1 - Math.exp(-(state === 'play' ? 5.5 + 5 * pl.slide : 0.6) * dt));
    cam.dist = damp(cam.dist, (camMode === 1 ? 9.5 : 6) + 1.5 * k + (pl.nitroOn ? 0.6 : 0) + (pl.fly ? 2.4 : 0) + (state === 'wreck' ? 3 : 0), 4, dt); cam.h = damp(cam.h, (camMode === 1 ? 3.4 : 2.15) + (pl.fly ? 0.6 - pl.fp * 2 : 0) + (state === 'wreck' ? 1.2 : 0), 4, dt); cam.ly = damp(cam.ly, pl.y, pl.grounded ? 14 : 9, dt); if (Math.abs(cam.ly - pl.y) > 4) cam.ly = pl.y + Math.sign(cam.ly - pl.y) * 4;
    const bx = Math.sin(cam.yaw), bz = Math.cos(cam.yaw), slope = pl.grounded ? Math.tan(pl.pitch) * -cam.dist * 0.5 : 0; let d = cam.dist, x = pl.x + bx * d, z = pl.z + bz * d; const y = cam.ly + cam.h + slope, t = segHit(pl.x, pl.z, x, z, pl.y + 1.4, y); if (t < 1) { d = Math.max(2.2, d * t - 0.35); x = pl.x + bx * d; z = pl.z + bz * d; }
    cam.x = x; cam.z = z; cam.y = Math.max(y, terrainH(x, z) + 0.9, 0.7); camera.position.set(x + n1, cam.y + n2, z + n1); camera.up.set(Math.cos(cam.yaw) * pl.bank * 0.22, 1, -Math.sin(cam.yaw) * pl.bank * 0.22); const la = 4 + 4 * k; camera.lookAt(pl.x - bx * la, cam.ly + 1.05 + (pl.fly ? Math.tan(pl.fp) * la * 0.7 : 0) - slope * 0.35, pl.z - bz * la); fov = 58 + 20 * Math.pow(k, 1.3) + (pl.nitroOn ? 8 : 0); cam.fov = damp(cam.fov, fov, 3.5, dt);
  }
  camera.getWorldDirection(_v); const l = Math.hypot(_v.x, _v.z) || 1; cam.fx = _v.x / l; cam.fz = _v.z / l; if (Math.abs(camera.fov - cam.fov) > 0.01) { camera.fov = cam.fov; camera.updateProjectionMatrix(); }
}

// ---------- effects around the car ----------
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function effects(dt) {
  const n = sky.night, c = pl.car, fx = -Math.sin(pl.yaw), fz = -Math.cos(pl.yaw), rx = -fz, rz = fx, sp = pl.speed;
  headlight.position.set(pl.x + fx * 1.8, pl.y + 0.8, pl.z + fz * 1.8); headlight.target.position.set(pl.x + fx * 40, pl.y - 2 + pl.pitch * 38, pl.z + fz * 40); headlight.intensity = n * 1300 * (c.heads.filter((h) => h.visible).length / 2) * (pl.dead ? 0 : 1);
  const br = pl.brake > 0.1 || pl.hand, tk = (br ? 0.7 : 0.3 * n), hk = 1.3 * n;
  for (let j = 0; j < 2; j++) { const s = j ? 1 : -1, o = c.tailX * s, q = c.headX * s, h = c.heads[j].visible ? hk : 0; glow.set(j, pl.x + rx * o - fx * pl.hl, pl.y + c.tailY, pl.z + rz * o - fz * pl.hl, tk, 0.06 * tk, 0.02 * tk, 0.9); glow.set(2 + j, pl.x + rx * q + fx * pl.hl * 0.88, pl.y + c.headY, pl.z + rz * q + fz * pl.hl * 0.88, h, 0.95 * h, 0.85 * h, 1.5); const k = c.mats.flame.opacity * 0.4; glow.set(4 + j, pl.x + rx * 0.3 * s - fx * (pl.hl + 0.3), pl.y + c.exY, pl.z + rz * 0.3 * s - fz * (pl.hl + 0.3), pl.nitroOn ? 0.3 * k : 1.2 * k, 0.8 * k, pl.nitroOn ? 2.2 * k : 0.2 * k, 1.3); }
  if (pl.grounded && sp > 6) { const dirt = pl.surf > 0, S = [[0.6, 0.6, 0.6], [0.62, 0.52, 0.4], [0.42, 0.36, 0.24], [0.75, 0.66, 0.46], [0.75, 0.85, 0.9], [0.5, 0.47, 0.42]][pl.surf]; if ((dirt && Math.random() < sp * 0.02) || pl.slip > 2.4) for (const s of [-1, 1]) if (Math.random() < 0.6) smoke.spawn(pl.x + rx * s * 0.8 - fx * 1.5, pl.y + 0.15, pl.z + rz * s * 0.8 - fz * 1.5, rnd(-1, 1) + pl.vx * 0.15, rnd(0.5, 1.6), rnd(-1, 1) + pl.vz * 0.15, rnd(0.5, 1.1), 0.5, ...S, 2.4, dirt ? 0.3 : 0.2); }
  const hurt = 1 - pl.hp / 100; if (hurt > 0.5 && Math.random() < dt * 60 * (hurt - 0.42) * 0.8) { const g = lerp(0.45, 0.08, sm(0.5, 0.85, hurt)); smoke.spawn(pl.x + fx * 1.4 + rnd(-0.4, 0.4), pl.y + 0.95, pl.z + fz * 1.4 + rnd(-0.4, 0.4), pl.vx * 0.5, rnd(1, 2.4), pl.vz * 0.5, rnd(0.8, 1.6), 0.5, g, g, g, 1.8, 0.45); }
  if (hurt > 0.78 && Math.random() < dt * 40) sparks.spawn(pl.x + fx * 1.4 + rnd(-0.3, 0.3), pl.y + 0.85, pl.z + fz * 1.4 + rnd(-0.3, 0.3), pl.vx * 0.7, rnd(1.4, 3), pl.vz * 0.7, rnd(0.2, 0.4), rnd(0.3, 0.6), 3, 1.1, 0.2);
  for (const v of traffic.list) if (v.on && v.dist < 130) { if ((v.mode === 'dead' || v.hp < v.S.hp * 0.45) && Math.random() < dt * 14) smoke.spawn(v.x, v.y + 1.1, v.z, v.vx * 0.4, 2, v.vz * 0.4, 1.6, 0.7, 0.1, 0.1, 0.1, 1.8, 0.5); }
  const put = (i, x, z, yaw, w, l, on, y) => { if (!on) _m.makeScale(0, 0, 0); else { const g = groundH(x, z, y + 0.5), k = clamp(1 - (y - g) * 0.03, 0.2, 1); _v2.set(terrainH(x - 1.5, z) - terrainH(x + 1.5, z), 3, terrainH(x, z - 1.5) - terrainH(x, z + 1.5)).normalize(); _q.setFromUnitVectors(UP, _v2).multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw)); _m.compose(_p.set(x, g + 0.1, z), _q, _s.set(w * 1.5 * k, 1, l * 1.25 * k)); } blobs.setMatrixAt(i, _m); };
  for (const v of traffic.list) put(v.i, v.x, v.z, v.yaw, v.hw * 2, v.hl * 2, v.on && v.dist < 260, v.y); put(NV, pl.x, pl.z, pl.yaw, pl.hw * 2, pl.hl * 2, true, pl.y); blobs.instanceMatrix.needsUpdate = true;
}

// ---------- maps ----------
const base = document.createElement('canvas'); base.width = base.height = G1 * 2; const M2 = (x) => (x + HALF) / I.CELL * 2;
{
  const t = document.createElement('canvas'); t.width = t.height = G1; t.getContext('2d').putImageData(new ImageData(world.mapPix, G1, G1), 0, 0); const g = base.getContext('2d'); g.imageSmoothingEnabled = true; g.drawImage(t, 0, 0, G1 * 2, G1 * 2); g.lineCap = g.lineJoin = 'round';
  g.fillStyle = 'rgba(60,56,52,.75)'; for (const b of I.boxes) if (I.inCity(b.x, b.z)) g.fillRect(M2(b.x - b.hx), M2(b.z - b.hz), b.hx / 1.5, b.hz / 1.5);
  for (const pass of [0, 1]) for (const e of edges) { g.beginPath(); for (let i = 0; i <= e.n; i++) g.lineTo(M2(e.x[i]), M2(e.z[i])); g.lineWidth = (e.type === 2 ? 4 : 6) + (pass ? 0 : 3); g.strokeStyle = pass ? (e.type === 2 ? '#d8b98a' : '#f5efe4') : 'rgba(20,20,22,.7)'; g.stroke(); }
  g.beginPath(); g.moveTo(M2(I.AIR.x), M2(I.AIR.z - I.AIR.half)); g.lineTo(M2(I.AIR.x), M2(I.AIR.z + I.AIR.half)); g.lineWidth = 11; g.lineCap = 'butt'; g.strokeStyle = '#3b3d42'; g.stroke();
}
const icon = (g, x, y, c, t, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = c; g.fill(); g.lineWidth = r * 0.22; g.strokeStyle = '#0d0e10'; g.stroke(); if (t) { g.fillStyle = '#0d0e10'; g.font = `900 ${r * 1.4}px Arial`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, x, y + r * 0.08); } };
const pathLine = (g, w) => { const P = !co() && !missions.m ? coop.path : goal().path; if (!P.length) return; g.beginPath(); for (const p of P) g.lineTo(M2(p[0]), M2(p[1])); g.lineWidth = w; g.strokeStyle = !co() && !missions.m ? '#22e0ff' : '#ff5a12'; g.lineJoin = 'round'; g.stroke(); };
const mg = $('mini').getContext('2d');
function drawMini() {
  const g = mg, R = 150, z = lerp(1.7, 1.05, clamp(pl.speed / 50, 0, 1)); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 300, 300); g.save(); g.beginPath(); g.arc(R, R, R, 0, 7); g.clip(); g.fillStyle = '#17394c'; g.fillRect(0, 0, 300, 300); g.translate(R, R + 22); g.rotate(cam.yaw); g.scale(z, z); g.translate(-M2(pl.x), -M2(pl.z)); const s = 200 / z, sx = clamp(M2(pl.x) - s, 0, 1082), sy = clamp(M2(pl.z) - s, 0, 1082), sw = Math.min(1082 - sx, 2 * s), sh = Math.min(1082 - sy, 2 * s); if (sw > 1 && sh > 1) g.drawImage(base, sx, sy, sw, sh, sx, sy, sw, sh); pathLine(g, 6 / z); g.restore();
  const c = Math.cos(cam.yaw), n = Math.sin(cam.yaw), put = (x, zz, col, t, r, clampIt) => { let dx = (M2(x) - M2(pl.x)) * z, dy = (M2(zz) - M2(pl.z)) * z, X = dx * c - dy * n, Y = dx * n + dy * c + 22; const d = Math.hypot(X, Y); if (d > 134) { if (!clampIt) return; X *= 134 / d; Y *= 134 / d; } icon(g, R + X, R + Y, col, t, r); };
  for (const v of traffic.list) if (v.on && v.mode !== 'dead') { const a = v.angry && v.mode !== 'drive'; put(v.x, v.z, a ? '#ff2010' : v.mode === 'flee' ? '#ffc21a' : '#ffffff', '', a ? 9 : 5, a || v.mode === 'flee'); }
  for (const [x, zz, col, t, k = 1] of [...missions.icons(), ...coop.icons(others.length > 0)]) put(x, zz, col, t, 14 * k, k >= 1); for (const p of others) put(p.x, p.z, PCOL[p.n] || '#fff', String(p.n), 17, true); g.save(); g.translate(R, R + 22); g.rotate(-(pl.yaw - cam.yaw)); g.beginPath(); g.moveTo(0, -16); g.lineTo(11, 12); g.lineTo(0, 6); g.lineTo(-11, 12); g.closePath(); g.fillStyle = '#ff5a12'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke(); g.restore();
}
function drawBig() {
  const g = $('bigmap').getContext('2d'); g.drawImage(base, 0, 0); pathLine(g, 7); g.textAlign = 'center'; for (const p of PLACES) { const ok = save.places.includes(p.id), x = M2(p.x), y = M2(p.z); g.font = 'italic 800 25px "Saira Condensed","Arial Narrow",sans-serif'; g.lineWidth = 6; g.strokeStyle = 'rgba(13,14,16,.85)'; g.fillStyle = ok ? '#fff' : 'rgba(255,255,255,.6)'; g.textBaseline = 'bottom'; const t = ok ? p.name : '?'; g.strokeText(t, x, y - 10); g.fillText(t, x, y - 10); }
  NUTS.forEach((n, i) => { if (save.nuts.includes(i)) icon(g, M2(n.x), M2(n.z), '#ffc21a', '', 7); }); for (const [x, z, c, t, k = 1, name] of [...missions.icons(), ...coop.icons(others.length > 0)]) { icon(g, M2(x), M2(z), c, t, 17 * k); if (name) { g.font = 'italic 900 27px "Saira Condensed","Arial Narrow",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'top'; g.lineWidth = 7; g.strokeStyle = 'rgba(13,14,16,.9)'; g.strokeText(name, M2(x), M2(z) + 24); g.fillStyle = c; g.fillText(name, M2(x), M2(z) + 24); } } for (const p of others) icon(g, M2(p.x), M2(p.z), PCOL[p.n] || '#fff', String(p.n), 21); g.save(); g.translate(M2(pl.x), M2(pl.z)); g.rotate(-pl.yaw); g.beginPath(); g.moveTo(0, -24); g.lineTo(16, 18); g.lineTo(0, 9); g.lineTo(-16, 18); g.closePath(); g.fillStyle = '#ff5a12'; g.fill(); g.lineWidth = 4; g.strokeStyle = '#fff'; g.stroke(); g.restore();
  const m = goal().line(); $('mapInfo').innerHTML = `<h2>Karta</h2>${m ? `<b>${m.name}</b><br>${m.text}<br><br>` : ''}<b style="color:#ff5a12">V</b> Verkstad: kör in och stanna<br><b>!</b> Uppdrag<br><b>▲</b> Uppdrag i luften: flyg in i ringen<br><b style="color:#22e0ff">2</b> Paruppdrag${others.length ? '' : ', kräver två spelare på ön'}<br><br>Platser hittade: <b>${save.places.length}/${PLACES.length}</b><br>Guldmuttrar: <b>${save.nuts.length}/${NUTS.length}</b><br><br><button class="btn pri" id="mapBack">Kör vidare</button>`; $('mapBack').onclick = toggleMap;
}

// ---------- HUD ----------
const txt = (id, v) => { if (hud[id] !== v) { hud[id] = v; $(id).textContent = v; } }; let miniT = 0;
function updateHUD(dt) {
  txt('scoreV', fmt(sc.score)); txt('speed', Math.round(pl.speed * 3.6)); txt('gear', pl.vf < -0.5 ? 'R' : pl.gear + 1); txt('hpV', Math.ceil(pl.hp)); if (hud.lv !== sc.lives) { hud.lv = sc.lives; [...$('lives').children].forEach((e, i) => e.classList.toggle('off', i >= sc.lives)); }
  for (const z of 'fblr') { const q = Math.round(pl.d[z] * 10); if (hud['z' + z] !== q) { hud['z' + z] = q; $('z' + z).style.fill = q < 1 ? 'rgba(245,239,228,.25)' : `hsl(${lerp(55, 0, q / 10)},95%,52%)`; } }
  const w = (id, v) => { const q = Math.round(v * 100); if (hud[id] !== q) { hud[id] = q; $(id).style.width = q + '%'; } }; w('nitroBar', pl.nitro); w('fuelBar', pl.fuel); if (hud.non !== pl.nitroOn) { hud.non = pl.nitroOn; $('nitro').classList.toggle('on', pl.nitroOn); }
  const r = Math.round(clamp(pl.rpm / 9000, 0, 1) * 100); if (hud.rpm !== r) { hud.rpm = r; const a = $('rpmArc'); a.setAttribute('stroke-dasharray', r + ' 100'); a.setAttribute('stroke', r > 88 ? '#ff5a12' : '#f5efe4'); }
  txt('ammoN', combat.ammo); txt('ammoB', combat.ammo); const m = goal().line() || coop.hint(), t = m && m.at ? m.at : goal().target(); if (hud.mi !== !!m) { hud.mi = !!m; $('obj').classList.toggle('on', !!m); } if (m) { txt('objN', m.name); txt('objT', m.text); txt('objL', m.at ? '' : Math.ceil(m.left) + ' s'); txt('objD', m.goal > 1 ? `${m.n}/${m.goal}` : t ? Math.round(Math.hypot(t.x - pl.x, t.z - pl.z) / 10) * 10 + ' m' : ''); if (hud.mc !== m.color) { hud.mc = m.color; $('obj').style.borderColor = m.color; } $('objL').style.color = m.left < 10 && !m.at ? '#ff5a4a' : ''; const q = t || (() => { const v = traffic.list.find((o) => o.on && o.mode === 'rage'); return v; })(); $('objA').style.visibility = q ? 'visible' : 'hidden'; if (q) $('objA').style.transform = `rotate(${-wrap(Math.atan2(-(q.x - pl.x), -(q.z - pl.z)) - cam.yaw)}rad)`; }
  const n = traffic.count('rage'); if (hud.rg !== n) { hud.rg = n; $('rageBar').classList.toggle('on', n > 0); $('rageBar').textContent = n > 1 ? `ROAD RAGE ×${n}` : 'ROAD RAGE'; } $('rageBar').style.top = m ? '104px' : '64px'; if (hud.fl !== pl.fly) { hud.fl = pl.fly; $('bFly').classList.toggle('on', pl.fly); } const fo = !pl.fly && (pl.fuel < 0.25 || pl.speed < 19); if (hud.fo !== fo) { hud.fo = fo; $('bFly').classList.toggle('off', fo); }
  if ((miniT -= dt) <= 0) { miniT = 0.05; drawMini(); }
}

// ---------- menus ----------
function refreshMenu() { const sa = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone; $('fsTip').style.display = document.body.classList.contains('touch') && !sa && !document.documentElement.requestFullscreen ? 'block' : 'none'; $('mFull').style.display = sa ? 'none' : ''; $('menuCarName').textContent = CARS[save.car].name; $('menuBest').textContent = save.best[0] ? `Rekord ${fmt(save.best[0].score)}` : 'Inget rekord ännu'; }
let gi = 0;
function refreshGarage() {
  const c = CARS[gi], ok = unlocked(gi), s = c.stats, hx = (h) => '#' + h.toString(16).padStart(6, '0'); ensureCar(gi); $('gName').textContent = c.name; $('gTag').textContent = c.tag; $('gLock').textContent = ok ? '' : `Låst · ${fmt(c.unlock)} karriärpoäng krävs (du har ${fmt(save.career)})`; const p = $('gPick'); p.disabled = !ok; p.textContent = !ok ? 'Låst' : gi === save.car ? 'Vald' : 'Välj bil';
  $('gStats').innerHTML = [['Toppfart', (s.top - 290) / 70], ['Acceleration', (s.acc - 8) / 5.5], ['Grepp', (s.grip - 0.8) / 0.42], ['Tålighet', (pl.armor - 0.75) / 0.55]].map(([k, v]) => `<span class="lbl">${k}</span><span class="b"><i style="width:${clamp(v, 0.08, 1) * 100}%"></i></span>`).join(''); const a = save.paint[c.id] ?? gi % PAINTS.length, r = save.rim[c.id] ?? gi % RIMS.length, q = save.rimC[c.id] ?? gi % 2;
  $('gPaint').innerHTML = PAINTS.map((x, i) => `<button data-p="${i}" class="${i === a ? 'sel' : ''}" style="background:${hx(x.hex)}" aria-label="${x.name}"></button>`).join(''); $('gRim').innerHTML = RIMS.map((x, i) => `<button data-r="${i}" class="txt ${i === r ? 'sel' : ''}">${x.name}</button>`).join(''); $('gRimC').innerHTML = RIM_COLORS.map((x, i) => `<button data-rc="${i}" class="${i === q ? 'sel' : ''}" style="background:${hx(x.hex)}" aria-label="${x.name}"></button>`).join('');
}
function refreshRecords() { $('recTotals').innerHTML = [['Karriärpoäng', fmt(save.career)], ['Platser hittade', `${save.places.length}/${PLACES.length}`], ['Guldmuttrar', `${save.nuts.length}/${NUTS.length}`], ['Antal rundor', save.runs]].map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join(''); $('recTable').innerHTML = save.best.length ? '<tr><th>#</th><th>Poäng</th><th>Uppdrag</th><th>Utslagna</th><th>Bil</th></tr>' + save.best.map((b, i) => `<tr><td>${i + 1}</td><td class="s">${fmt(b.score)}</td><td>${b.m}</td><td>${b.ko}</td><td>${b.car}</td></tr>`).join('') : '<tr><td>Inga rundor ännu. Tryck på Spela.</td></tr>'; }
const SEG = [['sCtl', 'ctl', 0], ['pCtl', 'ctl', 0], ['sGfx', 'gfx', 0], ['sBlur', 'blur', 1], ['sShake', 'shake', 1], ['sVib', 'vib', 1], ['sInvS', 'invS', 1], ['sInvP', 'invP', 1]];
function refreshSettings() { $('sMusic').value = save.set.music; $('sSfx').value = save.set.sfx; $('sSens').value = save.set.sens; for (const [id, k] of SEG) for (const b of $(id).children) b.classList.toggle('sel', b.dataset.v === String(save.set[k])); }
function bindUI() {
  const on = (id, fn) => $(id).addEventListener('click', (e) => { audio.init(); audio.ui(id === 'mPlay' || id === 'oAgain'); fn(e); e.currentTarget.blur(); });
  on('mPlay', () => startRun()); on('oAgain', () => startRun()); on('mHelp', () => { back = 'menu'; showHelp(); }); on('pHelp', () => { back = 'pause'; showHelp(); }); on('hGuide', () => { bank(); startRun(true); }); $('coachSkip').addEventListener('pointerdown', (e) => { e.stopPropagation(); endGuide(); });
  addEventListener('mousedown', (e) => { if (ui !== 'play' || state !== 'play' || document.body.classList.contains('touch') || e.target.closest('button')) return; if (e.button === 0) punch(); else if (e.button === 2) combat.fire(); }); on('mGarage', () => { gi = save.car; refreshGarage(); setUI('garage'); }); on('oGarage', () => { toMenu(); gi = save.car; refreshGarage(); setUI('garage'); }); on('mRecords', () => { refreshRecords(); setUI('records'); }); on('mSettings', () => { back = 'menu'; refreshSettings(); setUI('settings'); }); on('pSettings', () => { back = 'pause'; refreshSettings(); setUI('settings'); }); on('mFull', fullscreen); on('pResume', togglePause); on('pMap', toggleMap); on('pMenu', finishRun); on('oMenu', toMenu); on('pauseBtn', () => { togglePause(); refreshSettings(); }); applyCtl(false); on('mapBtn', toggleMap); on('camBtn', () => { camMode = (camMode + 1) % 3; });
  for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => { audio.ui(); if (ui === 'settings' || ui === 'help') setUI(back); else { ensureCar(save.car); refreshMenu(); setUI('menu'); } });
  on('gPrev', () => { gi = (gi + CARS.length - 1) % CARS.length; refreshGarage(); }); on('gNext', () => { gi = (gi + 1) % CARS.length; refreshGarage(); }); on('gPick', () => { if (unlocked(gi)) { save.car = gi; store(); refreshGarage(); } });
  $('garage').addEventListener('click', (e) => { const d = e.target.dataset, id = CARS[gi].id; if (d.p !== undefined) save.paint[id] = +d.p; else if (d.r !== undefined) save.rim[id] = +d.r; else if (d.rc !== undefined) save.rimC[id] = +d.rc; else return; audio.ui(); store(); refreshGarage(); });
  for (const [id, k] of [['sMusic', 'music'], ['sSfx', 'sfx'], ['sSens', 'sens']]) $(id).addEventListener('input', (e) => { save.set[k] = +e.target.value; audio.init(); audio.setVolumes(save.set.music / 100, save.set.sfx / 100); store(); });
  for (const [id, k, num] of SEG) $(id).addEventListener('click', (e) => { const v = e.target.dataset.v; if (v === undefined) return; save.set[k] = num ? +v : v; store(); refreshSettings(); if (k === 'gfx') applyQuality(); if (k === 'ctl') applyCtl(true); audio.ui(); });
  addEventListener('keydown', (e) => { if (e.target.tagName === 'INPUT') return; const k = MAP[e.code]; if (k) { keys[k] = true; e.preventDefault(); } if (e.repeat) return; audio.init(); const c = e.code; if ((k || 'KeyE KeyR KeyQ'.includes(c)) && document.body.classList.contains('touch')) { document.body.classList.remove('touch'); resize(); } if (c === 'KeyV' && ui === 'play') setMic(voice.state !== 'on'); if (c === 'KeyB' && ui === 'play') setHear(!save.hear); if (c === 'KeyH') { save.legend = save.legend ? 0 : 1; store(); legend(); } if (c === 'KeyC') camMode = (camMode + 1) % 3; else if (c === 'KeyF') fullscreen(); else if (c === 'KeyE' && ui === 'play') punch(); else if (c === 'KeyQ' && ui === 'play') fly(); else if (c === 'KeyR' && ui === 'play' && state === 'play') combat.fire(); else if (c === 'KeyM') toggleMap(); else if (c === 'Escape' || c === 'KeyP') { if (['play', 'pause', 'map'].includes(ui)) togglePause(); else if (ui === 'settings' || ui === 'help') setUI(back); else if (ui !== 'over' && ui !== 'menu') { ensureCar(save.car); setUI('menu'); } } else if (c === 'Enter') { if (ui === 'menu' || ui === 'over') startRun(); else if (ui === 'pause') togglePause(); } });
  addEventListener('keyup', (e) => { const k = MAP[e.code]; if (k) keys[k] = false; }); addEventListener('blur', () => { for (const k in keys) keys[k] = false; if (ui === 'play' && !TEST) togglePause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (ui === 'play') togglePause(); bank(); audio.suspend(true); voice.pause(); net.stop(); } else { audio.suspend(false); goOnline(); if (save.mic && state !== 'menu' && state !== 'over') setMic(true, true); } }); addEventListener('pagehide', () => { bank(); net.stop(); });
  const touchOn = () => { document.body.classList.add('touch'); resize(); }; if (matchMedia('(pointer: coarse)').matches) touchOn(); addEventListener('touchstart', () => { if (!document.body.classList.contains('touch')) touchOn(); }, { passive: true });
  // thumb zones: right = gas, left = brake, both = nitro. Sliding sideways steers when no tilt sensor answers.
  for (const z of document.querySelectorAll('#touch .zone')) { const k = z.dataset.k, ids = new Map(), ref = () => { if (k === 'tBrake' && useStick()) { keys[k] = false; z.classList.remove('dn'); moveStick([...ids.values()].pop()); return; } keys[k] = ids.size > 0; z.classList.toggle('dn', ids.size > 0); let d = 0, q = 0; for (const p of ids.values()) { d += p.d; q += p.q; } drag[k] = d; drag[k === 'tGas' ? 'pGas' : 'pBrake'] = q; }, px = (e) => (VIEW.rot ? e.clientY : e.clientX), py = (e) => (VIEW.rot ? -e.clientX : e.clientY); z.addEventListener('pointerdown', (e) => { e.preventDefault(); audio.init(); try { z.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } ids.set(e.pointerId, { x: px(e), y: py(e), bx: px(e), by: py(e), cx: px(e), cy: py(e), d: 0, q: 0 }); ref(); }); z.addEventListener('pointermove', (e) => { const p = ids.get(e.pointerId); if (p) { p.cx = px(e); p.cy = py(e); p.d = clamp((px(e) - p.x) / 60, -1, 1); const dy = (p.y - py(e)) / 55; p.q = Math.abs(dy) < 0.35 ? 0 : clamp(dy, -1, 1); ref(); } }); for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) z.addEventListener(ev, (e) => { ids.delete(e.pointerId); ref(); }); }
  for (const [id, k] of [['bBrk', 'tBrk'], ['bNos', 'tNitro']]) { const b = $(id), set = (v) => { keys[k] = v; b.classList.toggle('dn', v); }; b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); audio.init(); try { b.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } set(true); }); for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => set(false)); }
  for (const [id, fn] of [['bBox', punch], ['bFly', fly], ['bMis', () => { if (state === 'play') combat.fire(); }]]) { const b = $(id); b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); b.classList.add('dn'); fn(); }); for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => b.classList.remove('dn')); }
  for (const [id, fn] of [['vMic', () => setMic(voice.state !== 'on')], ['vHear', () => setHear(!save.hear)]]) $(id).addEventListener('click', (e) => { audio.init(); fn(); e.currentTarget.blur(); });
  addEventListener('contextmenu', (e) => e.preventDefault()); addEventListener('pointerdown', () => audio.init()); addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 350));
}

// ---------- quality ----------
const Q = { dpr: 1, samples: 4, dyn: 1, ms: 16, acc: 0 };
function applyQuality() { const g = save.set.gfx, d = Math.min(devicePixelRatio || 1, 2), ph = matchMedia('(pointer: coarse)').matches; Q.dyn = 1; const [dpr, s, sh] = { low: [1, 0, 1024], med: [1.25, 2, 2048], high: [2, 4, 2048], auto: [1.5, ph ? 2 : 4, ph ? 1024 : 2048] }[g]; Q.dpr = Math.min(d, dpr); Q.samples = s; sky.sun.shadow.mapSize.set(sh, sh); if (sky.sun.shadow.map) { sky.sun.shadow.map.dispose(); sky.sun.shadow.map = null; } resize(); }
// Started from the iPhone home screen, iOS reports a height without the status bar and would leave a black strip.
const fullH = () => (navigator.standalone && innerHeight > innerWidth ? Math.max(innerHeight, screen.height) : innerHeight);
function resize() { const H = fullH(), b = document.body, rot = b.classList.contains('touch') && H > innerWidth * 1.05, w = rot ? H : innerWidth, h = rot ? innerWidth : H; document.documentElement.style.height = H > innerHeight ? H + 'px' : ''; VIEW.w = w; VIEW.h = h; VIEW.rot = rot; b.classList.toggle('rot', rot); b.classList.toggle('short', h <= 480); b.style.width = rot ? w + 'px' : ''; b.style.height = rot ? h + 'px' : ''; renderer.setPixelRatio(Q.dpr); renderer.setSize(w, h, false); post.setSize(w * Q.dpr * Q.dyn, h * Q.dpr * Q.dyn, Q.samples); camera.aspect = w / h; camera.updateProjectionMatrix(); }
function adapt(dt) { Q.ms = lerp(Q.ms, dt * 1000, 0.05); Q.acc += dt; if (save.set.gfx !== 'auto' || Q.acc < 1.2 || TEST) return; Q.acc = 0; const o = Q.dyn, s = Q.samples; if (Q.ms > 21) { Q.dyn = Math.max(0.5, Q.dyn * (Q.ms > 34 ? 0.7 : 0.86)); if (Q.dyn <= 0.62 && Q.samples) Q.samples = Q.samples === 4 ? 2 : 0; if (Q.dyn <= 0.5 && Q.ms > 30) sky.sun.shadow.autoUpdate = (Q.half = !Q.half); } else if (Q.ms < 14.5 && Q.dyn < 1) Q.dyn = Math.min(1, Q.dyn * 1.07); if (o !== Q.dyn || s !== Q.samples) resize(); }

// ---------- frame ----------
const FIX = 1 / 120; let accT = 0, tick = 0;
function simulate(dt, real) {
  accT += dt; let n = 0; while (accT >= FIX && n < 10) { pl.step(FIX, inp); if (++tick % 2 === 0) { if (state === 'play') bumpOthers(); traffic.update(FIX * 2, pl, cam, state === 'play', others); } accT -= FIX; n++; }
  if (state === 'play') rules(dt); else if (state === 'wreck') { wreckT += real; if (wreckT > 0.6) timeScale = damp(timeScale, 1, 4, real); if (wreckT > 3.4) { if (sc.lives <= 0) finishRun(); else { timeScale = 1; atShop(); pl.repair(); pl.inv = 3; state = 'play'; fade = 1; hud.warned = false; toast('NY PLÅT. KÖR FÖRSIKTIGT.', 0, true); } } }
  missions.update(dt, time, state === 'play', !!co()); coop.update(dt, time, state === 'play', others); combat.update(dt, time, state === 'play');
}
function draw(real, dt) {
  pl.sync(dt, time, sky.night); remotes.sync(real, time, sky.night); coop.draw(time); updateCamera(real); coop.drawSigns(camera.position, state === 'play'); effects(dt); sparks.update(dt, -12); smoke.update(dt, 0.6); const gs = VIEW.h * Q.dpr * Q.dyn / (2 * Math.tan(camera.fov * Math.PI / 360)); glow.mat.uniforms.uScale.value = sparks.mat.uniforms.uScale.value = smoke.mat.uniforms.uScale.value = gs;
  traffic.sync(dt, sky.night, time); glow.commit(); const d = state === 'menu' ? 0.45 : 0.18 + 0.82 * Math.pow(0.5 - 0.5 * Math.cos(dayT / 480 * 6.2832), 1.5); if (!draw.day) sky.setTime(d); sky.fogK = pl.y > 60 ? lerp(1, 0.6, sm(60, 200, pl.y)) : 1; _v.set(pl.x + cam.fx * 30, pl.y, pl.z + cam.fz * 30); sky.update(camera.position, _v, time, 0, real); world.update(pl.x, pl.z, dt, sky.night, gs, Q.dyn < 0.7);
  const tex = sky.cubeRT.texture, k = lerp(1, 0.75, sky.night); for (const m of envMats) { if (m.envMap !== tex) { m.envMap = tex; m.needsUpdate = true; } m.envMapIntensity = m.userData.env * k; }
  const u = post.u, sp = clamp(pl.speed / 62, 0, 1.2); fade = Math.max(0, fade - real * 1.8); flash = Math.max(0, flash - real * 1.6); u.uBlur.value = save.set.blur && state === 'play' ? Math.pow(sp, 2) * 0.7 + (pl.nitroOn ? 0.3 : 0) : 0; u.uExposure.value = sky.exposure; u.uTime.value = time % 100; u.uFade.value = fade; u.uFlash.value = flash; u.uCenter.value.set(0.5, 0.47); u.uSat.value = pl.hp < 25 && state === 'play' ? 0.8 : 1.1; post.render(scene, camera);
}
function frame(real) {
  real = Math.min(real, 0.05); readInput(); const p = paused(), dt = p ? 0 : real * timeScale; time += real; remotes.update(real, pl); netTick(real); if (!p) simulate(dt, real); draw(p ? 0 : real, dt); if (ui === 'play') { updateHUD(real); remotes.arrows(camera, VIEW, true); }
  audio.update({ rpm: pl.rpm, load: (pl.shiftT > 0 ? 0.1 : pl.gas * (pl.nitroOn ? 1 : 0.8)) * (pl.mis > 0 ? 0.1 : 1), speed: clamp(pl.speed / 70, 0, 1), slip: pl.surf < 2 ? (pl.slip - 1.6) / 5 : 0, nitro: pl.nitroOn ? 1 : 0, scrape: pl.scrape * clamp(pl.speed / 20, 0, 1), tunnel: 0, duck: others.some((p) => p.talk), on: !p && (state === 'play' || state === 'wreck') && !pl.dead }, real); adapt(real);
}
const goOnline = () => { if (!TEST || /[?&](peer|server)=/.test(location.search)) net.start(); };
bindUI(); refreshSettings(); applyQuality(); toMenu(); if (!TEST || location.search.includes('live')) frame(0.016); $('boot').classList.add('done'); goOnline();
if (!TEST) { let last = performance.now(); const loop = (now) => { requestAnimationFrame(loop); frame((now - last) / 1000); last = now; }; requestAnimationFrame(loop); }
window.__rr = { voice, setMic, setHear, coach, showHelp, device, tick: (dt) => { readInput(); time += dt; remotes.update(dt, pl); netTick(dt); if (!paused()) for (let q = dt; q > 0.0001; q -= 1 / 60) simulate(Math.min(q, 1 / 60) * timeScale, Math.min(q, 1 / 60)); updateCamera(dt); }, net, remotes, combat, coop, others: () => others, frame, pl, sc, keys, inp, traffic, missions, world, sky, cam, save, gyro, I, Q, renderer, scene, camera, THREE, start: startRun, menu: toMenu, put, punch, fly, evP, state: () => state, ui: () => ui, setUI, toggleMap, onTilt, day: (t) => { draw.day = 1; sky.setTime(t); }, settle: () => { fade = flash = shake = 0; }, camMode: (m) => { camMode = m; }, rage: (v) => traffic.enrage(v), sim: (s, dt = 1 / 60) => { for (let t = 0; t < s; t += dt) { readInput(); time += dt; simulate(dt * timeScale, dt); updateCamera(dt); if (state !== 'play' && state !== 'wreck' && state !== 'menu') break; } }, wrap };
