// Missions for two or more players. Everyone derives the same markers from a shared counter; progress is shared as events.
import * as THREE from './three.module.min.js';
import { clamp, rng, mergeGeoms, mat4, canvasTex } from './util.js';
import { obbCircle } from './vehicle.js';
import { edges, terrainH, groundH, nearestRoad, lanePoint, route, inCity, ramps, AIR, PLACES } from './island.js';

const T = [{ name: 'PARKÖRNING', text: 'Båda ska genom varje port', color: '#22e0ff' }, { name: 'STORSAMLING', text: 'Dela upp er och hämta alla lådor', color: '#44e06a' }, { name: 'STOPPA TRANSPORTEN', text: 'Slå ut lastbilen tillsammans', color: '#ffc21a' }, { name: 'RASERIVÅG', text: 'Slå ut åtta rasande förare ihop', color: '#ff2a6a' },
  { name: 'FASTKEDJADE', text: 'Ni sitter ihop. Ta er genom portarna', color: '#c9d2da' }, { name: 'BOMBEN', text: 'Kör intill varandra och passa bomben, sedan till målet', color: '#ff5a12' }, { name: 'JÄTTEBOLLEN', text: 'Gör tre mål, valfritt mål', color: '#ffffff' },
  { name: 'LIVVAKT', text: 'Få kungen välbehållen till målet', color: '#ffd21a' }, { name: 'SYNKHOPP', text: 'Var i luften samtidigt, från ramper', color: '#ff8ad8' }, { name: 'FORMATIONSFLYGNING', text: 'Flyg nära varandra', color: '#b48cff' }];
const CO = '#22e0ff', WHY = ['Bättre lycka nästa gång', 'Tiden tog slut', 'Bomben smällde', 'Kungen klarade sig inte', 'Medspelaren lämnade ön'], GOAL = { 2: 1, 3: 8, 5: 5, 6: 3, 7: 1, 8: 4, 9: 20 }, FUSE = 14, FIELD = { x: AIR.x, z: AIR.z - 95, l: 60, w: 24, g: 8 }, BR = 2.3;
export const isGate = (t) => t === 0 || t === 4;
const lp = { x: 0, z: 0, tx: 0, tz: 0 }, r1 = (v) => Math.round(v * 10) / 10;

// A signpost that floats over a marker: name, distance and that it takes two.
class Sign {
  constructor(scene) { const c = document.createElement('canvas'); c.width = 512; c.height = 176; this.g = c.getContext('2d'); this.t = new THREE.CanvasTexture(c); this.t.colorSpace = THREE.SRGBColorSpace; this.s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.t, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false })); this.s.center.set(0.5, 0); this.s.renderOrder = 8; this.s.visible = false; scene.add(this.s); this.k = ''; }
  draw(name, d, on) {
    const k = name + d + on; if (k === this.k) return; this.k = k; const g = this.g, f = (z) => `italic 900 ${z}px "Saira Condensed","Arial Narrow",Arial,sans-serif`; g.clearRect(0, 0, 512, 176); g.fillStyle = 'rgba(13,14,16,.86)'; g.fillRect(4, 4, 504, 140); g.fillStyle = on ? CO : '#8b979e'; g.fillRect(4, 4, 504, 44); g.beginPath(); g.moveTo(232, 144); g.lineTo(280, 144); g.lineTo(256, 174); g.fill(); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#0d0e10'; g.font = f(34); g.fillText(on ? `PARUPPDRAG · ${d} m` : 'KRÄVER TVÅ SPELARE', 256, 28); g.fillStyle = '#fff'; let z = 72; g.font = f(z); while (g.measureText(name).width > 480 && z > 30) g.font = f(z -= 3); g.fillText(name, 256, 98); this.t.needsUpdate = true;
  }
}
export class Coop {
  constructor(scene, api, beamMat) {
    this.api = api; this.id = 1; this.m = null; this.path = []; this.pathT = 0; const g = new THREE.CylinderGeometry(1, 1, 1, 28, 1, true).translate(0, 0.5, 0);
    this.beams = [0, 1, 2, 3].map(() => { const m = new THREE.Mesh(g, beamMat(0xffffff)); m.visible = false; m.frustumCulled = false; m.renderOrder = 4; scene.add(m); return m; });
    this.boxes = []; for (let i = 0; i < 14; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.7, 1.7), new THREE.MeshStandardMaterial({ color: 0x44e06a, emissive: 0x1f8a3a, emissiveIntensity: 1.3, roughness: 0.4 })); m.visible = false; scene.add(m); this.boxes.push(m); }
    this.others = []; this.signs = [0, 1, 2, 3].map(() => new Sign(scene)); this.near = null; this.alone = 0; this.props(scene);
  }
  props(scene) {
    const std = (o) => new THREE.MeshStandardMaterial(o), add = (g, m) => { const q = new THREE.Mesh(g, m); q.visible = false; q.castShadow = true; scene.add(q); return q; };
    const link = new THREE.TorusGeometry(0.2, 0.06, 6, 12).scale(1, 1.6, 1).rotateX(Math.PI / 2); this.chain = new THREE.InstancedMesh(link, std({ color: 0xb8c0c6, metalness: 0.8, roughness: 0.3 }), 60); this.chain.frustumCulled = false; this.chain.visible = false; this.chain.castShadow = true; scene.add(this.chain);
    this.bomb = add(new THREE.SphereGeometry(0.62, 20, 14), std({ color: 0x15161a, emissive: 0xff2000, emissiveIntensity: 0, roughness: 0.35, metalness: 0.4 }));
    const tex = canvasTex(256, 128, (g) => { g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 256, 128); for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2) { g.fillStyle = i % 4 < 2 ? '#c8160c' : '#17191c'; g.fillRect(i * 32, j * 32, 32, 32); } }); this.ball = add(new THREE.SphereGeometry(BR, 28, 18), std({ map: tex, roughness: 0.45 }));
    const gp = []; for (const e of [-1, 1]) { const z = FIELD.z + e * FIELD.l; for (const a of [-1, 1]) gp.push({ g: new THREE.BoxGeometry(0.5, 6, 0.5), m: 0, mat: mat4(FIELD.x + a * FIELD.g, AIR.h + 3, z) }); gp.push({ g: new THREE.BoxGeometry(FIELD.g * 2 + 0.5, 0.5, 0.5), m: 0, mat: mat4(FIELD.x, AIR.h + 6, z) }); } for (const a of [-1, 1]) gp.push({ g: new THREE.BoxGeometry(0.2, 0.5, FIELD.l * 2), m: 0, mat: mat4(FIELD.x + a * FIELD.w, AIR.h + 0.25, FIELD.z) }); this.goals = add(mergeGeoms(gp), std({ color: 0xffffff, emissive: 0xff5a12, emissiveIntensity: 0.5 }));
    const cr = [{ g: new THREE.CylinderGeometry(0.42, 0.38, 0.28, 16, 1, true), m: 0 }]; for (let i = 0; i < 6; i++) { const a = i / 6 * 6.283; cr.push({ g: new THREE.ConeGeometry(0.13, 0.4, 5), m: 0, mat: mat4(Math.cos(a) * 0.38, 0.32, Math.sin(a) * 0.38) }); } this.crown = add(mergeGeoms(cr), std({ color: 0xffc21a, emissive: 0x9a6200, emissiveIntensity: 0.7, metalness: 0.7, roughness: 0.25, side: THREE.DoubleSide })); this.b = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }; this.q = new THREE.Quaternion(); this.ax = new THREE.Vector3();
  }
  kick() { Object.assign(this.b, { x: FIELD.x, y: AIR.h + 9, z: FIELD.z, vx: 0, vy: 0, vz: 0 }); }
  sendBall() { const b = this.b, m = this.m; m.auth = this.api.net.n; this.api.net.send('coball', m.id, r1(b.x), r1(b.y), r1(b.z), r1(b.vx), r1(b.vy), r1(b.vz)); }
  // the boxing glove works on the ball too
  hitBall(nx, nz, v) { const b = this.b; b.vx += nx * v; b.vz += nz * v; b.vy = Math.max(b.vy, v * 0.13); this.claim = performance.now(); this.sendBall(); }
  who(n) { return n === this.api.net.n ? this.api.pl : this.others.find((o) => o.n === n) || null; }
  // rules for the special missions; true when the mission ended
  special(m, dt, time, live) {
    const { pl, net, audio } = this.api, O = this.others, me = net.n; if (!O.length) { if ((m.alone = (m.alone || 0) + dt) > 5) { this.finish(false, true, 4); return true; } } else m.alone = 0;
    const mate = O.reduce((a, o) => (!a || o.dist < a.dist ? o : a), null);
    if (m.type === 4 && mate && live) {
      const d = mate.dist; if (!m.tied && d < 18) { m.tied = true; audio.wrench(); this.api.toast('FASTKEDJADE', 0, true); } if (m.tied && (d > 75 || pl.dead || mate.dead)) m.tied = false;
      if (m.tied && d > 14) { const f = Math.min(34, (d - 14) * 3.2) * dt, nx = (mate.x - pl.x) / d, nz = (mate.z - pl.z) / d; pl.vx += nx * f; pl.vz += nz * f; const out = pl.vx * nx + pl.vz * nz; if (d > 20 && out < 0) { pl.vx -= nx * out * Math.min(1, 5 * dt); pl.vz -= nz * out * Math.min(1, 5 * dt); } }
    }
    if (m.type === 5) {
      m.fuse -= dt; m.held += dt; if ((m.beep -= dt) <= 0) { m.beep = clamp(m.fuse / 14, 0.09, 1); if (audio.ctx) audio.tone('square', m.fuse < 4 ? 1500 : 1000, 990, 0.05, 0.05); }
      if (m.hold === me && live) { const t = O.find((o) => o.dist < 6 && !o.dead); if (t && m.held > 1.6) { m.hold = t.n; m.n = Math.min(m.goal, m.n + 1); m.fuse = FUSE; m.held = 0; net.send('copass', m.id, t.n, m.n); this.api.sound(true); this.api.toast('BOMBEN PASSAD', 0); } else if (m.n >= m.goal && Math.hypot(m.pts[0][0] - pl.x, m.pts[0][1] - pl.z) < 12) { this.finish(true); return true; } else if (m.fuse <= 0) { net.send('coboom', m.id, me); this.blow(me); this.finish(false, true, 2); return true; } }
      if (!this.who(m.hold) && O.length) { m.hold = m.own === me || !this.who(m.own) ? me : m.own; m.fuse = FUSE; }
    }
    if (m.type === 6) {
      const b = this.b, g = AIR.h + BR; b.vy -= 13 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; if (b.y < g) { b.y = g; b.vy = b.vy < -1.5 ? -b.vy * 0.62 : 0; } const f = Math.exp(-(b.y < g + 0.1 ? 0.35 : 0.08) * dt); b.vx *= f; b.vz *= f;
      for (const [k, v, c, h] of [['x', 'vx', FIELD.x, FIELD.w], ['z', 'vz', FIELD.z, FIELD.l]]) { const o = b[k] - c; if (Math.abs(o) < h - BR) continue; if (k === 'z' && Math.abs(b.x - FIELD.x) < FIELD.g - 0.6 && b.y < AIR.h + 6) { if (Math.abs(o) > h + 1 && m.auth === me && live) { m.n++; net.send('cogoal', m.id, m.n); this.goal(); if (m.n >= m.goal) { this.finish(true); return true; } this.sendBall(); break; } continue; } b[k] = c + Math.sign(o) * (h - BR); if (b[v] * o > 0) b[v] *= -0.7; }
      if (live && b.y - pl.y < BR + 1.3) { const r = obbCircle(pl.boxNow(), { x: b.x, z: b.z, r: BR }); if (r) { const nx = -r.nx, nz = -r.nz, vn = (pl.vx - b.vx) * nx + (pl.vz - b.vz) * nz; b.x += nx * r.d; b.z += nz * r.d; if (vn > 0) { b.vx += nx * vn * 1.45; b.vz += nz * vn * 1.45; b.vy += Math.min(4.5, vn * 0.14); pl.vx -= nx * vn * 0.12; pl.vz -= nz * vn * 0.12; if (vn > 3) { audio.bump(clamp(vn / 20, 0.2, 0.8)); this.api.buzz(20, 0.3); } this.claim = performance.now(); this.sendBall(); m.bt = 0.1; } } }
      if (m.auth === me && (m.bt = (m.bt || 0) - dt) <= 0) { m.bt = 0.12; this.sendBall(); }
    }
    if (m.type === 7) {
      const vip = this.who(m.own), mine = m.own === me; if (!vip) { this.finish(false, true, 4); return true; }
      if (mine && live) { const s = pl.speed; if (s > 25 && !pl.fly) { const k = 1 - Math.min(0.9, (s - 25) * 0.9 * dt); pl.vx *= k; pl.vz *= k; } if (pl.dead) { this.finish(false, true, 3); return true; } if (Math.hypot(m.pts[0][0] - pl.x, m.pts[0][1] - pl.z) < 11) { this.finish(true); return true; } }
      if (live && (m.sp -= dt) <= 0) { m.sp = 7; if (this.api.traffic.count('rage') < 2) { const v = this.api.traffic.spawnRager(mine ? pl : vip, this.api.cam, ['sedan', 'suv', 'hatch', 'van'][Math.floor(Math.random() * 4)]); if (v && !mine) v.tgt = m.own; } }
    }
    if (m.type === 8) {
      const up = (o, y) => !o.grounded && !o.fly && !o.dead && o.y - y > 1.1; for (const o of [pl, ...O]) { o.jT = up(o, terrainH(o.x, o.z)) ? (o.jT || 0) + dt : 0; if (o.jT > 0.25) o.jL = time; }
      const ok = O.length && pl.jL && time - pl.jL < 0.45 && O.every((o) => o.jL && time - o.jL < 0.45); if (m.own === me) { if (ok && !m.lock) { m.lock = true; m.n++; net.send('cojump', m.id, m.n); this.api.sound(true); this.api.toast('SYNKAT', 0, true); if (m.n >= m.goal) { this.finish(true); return true; } } if (!ok && O.every((o) => !o.jT) && !pl.jT) m.lock = false; }
    }
    if (m.type === 9) { if (live) pl.fuel = 1; const ok = live && pl.fly && mate && mate.fly && mate.dist < 40 && Math.abs(mate.y - pl.y) < 25; m.close = ok; if (ok && m.own === me) { m.acc = (m.acc || 0) + dt; if (Math.floor(m.acc) > m.n) { m.n = Math.floor(m.acc); net.send('coform', m.id, m.n); if (m.n % 5 === 0) this.api.sound(); if (m.n >= m.goal) { this.finish(true); return true; } } } }
    return false;
  }
  blow(n) { const p = this.who(n); if (!p) return; this.api.bigBoom(p.x, p.y, p.z); if (n === this.api.net.n) this.api.shove(Math.random() - 0.5, Math.random() - 0.5, 14, 12, 34); }
  goal() { const b = this.b; this.api.boom(b.x, b.y, b.z); this.api.toast('MÅL', 0, true); this.api.sound(true); this.kick(); }
  draw(time) {
    const m = this.m, t = m ? m.type : -1, { pl } = this.api, top = (p) => p.y + 2.35; this.bomb.visible = t === 5; this.ball.visible = this.goals.visible = t === 6; this.crown.visible = t === 7; this.chain.visible = false;
    if (t === 5) { const p = this.who(m.hold) || pl, f = m.fuse < 4 ? 14 : 5; this.bomb.position.set(p.x, top(p) + 0.35, p.z); this.bomb.scale.setScalar(1 + (1 - clamp(m.fuse / FUSE, 0, 1)) * 0.5); this.bomb.material.emissiveIntensity = Math.sin(time * f * 2) > 0 ? 2.2 : 0; }
    if (t === 6) { const b = this.b, dt = Math.min(0.05, time - (this.lt || time)); this.lt = time; const s = Math.hypot(b.vx, b.vz); if (s > 0.05) { this.ax.set(b.vz / s, 0, -b.vx / s); this.q.setFromAxisAngle(this.ax, s * dt / BR); this.ball.quaternion.premultiply(this.q); } this.ball.position.set(b.x, b.y, b.z); }
    if (t === 7) { const p = this.who(m.own); if (p) { this.crown.position.set(p.x, top(p) + 0.5 + Math.sin(time * 3) * 0.1, p.z); this.crown.rotation.y = time; } }
    if (t === 4 && m.tied) { const o = this.others.reduce((a, p) => (!a || p.dist < a.dist ? p : a), null); if (o) { this.chain.visible = true; const n = Math.min(60, Math.max(8, Math.ceil(o.dist / 0.5))), M = new THREE.Matrix4(), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1), Q = new THREE.Quaternion(), D = new THREE.Vector3(o.x - pl.x, o.y - pl.y, o.z - pl.z).normalize(), Z = new THREE.Vector3(0, 0, 1), R = new THREE.Quaternion(), sag = clamp((16 - o.dist) * 0.06, 0, 0.7); Q.setFromUnitVectors(Z, D); for (let i = 0; i < n; i++) { const k = (i + 0.5) / n; P.set(pl.x + (o.x - pl.x) * k, pl.y + (o.y - pl.y) * k + 0.8 - sag * 4 * k * (1 - k), pl.z + (o.z - pl.z) * k); R.setFromAxisAngle(Z, i % 2 ? Math.PI / 2 : 0); M.compose(P, Q.clone().multiply(R), S); this.chain.setMatrixAt(i, M); } this.chain.count = n; this.chain.instanceMatrix.needsUpdate = true; } }
  }
  // four markers, the same for everyone
  spots() { if (this.sid !== this.id) { this.sid = this.id; const r = rng(this.id * 977 + 5), E = edges.filter((e) => e.type === 0 && !e.dead && e.len > 200); const K = T.map((_, i) => i), o = (this.id - 1) * 4; for (let i = 9; i > 0; i--) { const j = Math.floor(rng(Math.floor(o / 10) * 7 + i)() * (i + 1)); [K[i], K[j]] = [K[j], K[i]]; } this.sp = [0, 1, 2, 3].map((k) => { const type = K[(o + k) % 10]; if (type === 6) return { type, x: FIELD.x, z: FIELD.z }; const e = E[Math.floor(r() * E.length)]; lanePoint(e, 1, e.len * (0.3 + r() * 0.4), lp, 0); return { type, x: lp.x, z: lp.z }; }); } return this.sp; }
  begin(s) {
    const { pl, net, traffic } = this.api, pts = []; let left = 120, v = 0; const seed = rng(this.id * 31 + s.type);
    if (isGate(s.type)) { let x = s.x, z = s.z, len = 0; const a0 = seed() * 6.28; for (let i = 0; i < 9 && pts.length < (s.type ? 5 : 7); i++) { const a = a0 + i * 0.85, r = nearestRoad(s.x * 0.6 + Math.cos(a) * (220 + i * 45), s.z * 0.6 + Math.sin(a) * (220 + i * 45), 8, (e) => e.type !== 2); if (!r.e) continue; lanePoint(r.e, 1, r.s, lp, 0); if (Math.hypot(lp.x - x, lp.z - z) < 80) continue; const R = route(x, z, lp.x, lp.z); for (let q = 1; q < R.length; q++) len += Math.hypot(R[q][0] - R[q - 1][0], R[q][1] - R[q - 1][1]); pts.push([r1(lp.x), r1(lp.z)]); x = lp.x; z = lp.z; } left = (s.type ? 70 : 40) + len / (s.type ? 13 : 17); }
    if (s.type === 1) { for (let k = 0; k < 500 && pts.length < 14; k++) { const a = seed() * 6.28, d = 60 + seed() * 520, r = nearestRoad(s.x * 0.8 + Math.cos(a) * d, s.z * 0.8 + Math.sin(a) * d, 3); if (!r.e) continue; lanePoint(r.e, 1, r.s, lp, 0); if (pts.some((p) => Math.hypot(p[0] - lp.x, p[1] - lp.z) < 70)) continue; pts.push([r1(lp.x), r1(lp.z)]); } left = 150; }
    if (s.type === 2) { const c = traffic.spawnFlee(pl.x - Math.sin(pl.yaw) * 110, pl.z - Math.cos(pl.yaw) * 110, 'truck', 950); v = c.i; left = 170; }
    if (s.type === 3) left = 180; if (s.type === 6) left = 200; if (s.type === 8) left = 210; if (s.type === 9) left = 150;
    if (s.type === 5 || s.type === 7) { let b = null; for (let k = 0; k < 60; k++) { const p = PLACES[Math.floor(Math.random() * PLACES.length)], r = nearestRoad(p.x, p.z, 8, (e) => e.type !== 2 && !e.dead); if (!r.e) continue; lanePoint(r.e, 1, r.s, lp, 0); const R = route(pl.x, pl.z, lp.x, lp.z); let len = 0; for (let q = 1; q < R.length; q++) len += Math.hypot(R[q][0] - R[q - 1][0], R[q][1] - R[q - 1][1]); if (!b || Math.abs(len - 1300) < Math.abs(b[2] - 1300)) b = [r1(lp.x), r1(lp.z), len]; } pts.push([b[0], b[1]]); left = s.type === 5 ? 190 : 60 + b[2] / 14; }
    const def = [this.id, s.type, r1(left), net.n, v, pts]; net.send('coop', ...def); this.open(def);
  }
  open(d) { const [id, type, left, own, v, pts] = d; if (!T[type] || !Array.isArray(pts) || pts.some((p) => !Array.isArray(p) || p.length < 2)) return; if (this.m && this.m.id >= id) return; this.id = id; this.m = { id, type, left, own, v, pts, T: T[type], got: new Set(), pass: new Map(), i: 0, n: 0, goal: GOAL[type] || pts.length, seen: 0, sp: 4, hold: own, fuse: FUSE + 8, held: 0, beep: 0, auth: own }; if (type === 6) this.kick(); this.pathT = 0; this.api.abort(); this.api.toast(`TILLSAMMANS: ${T[type].name} <b>${type === 7 && own === this.api.net.n ? 'Du kör kungen, max 90 km/h' : type === 7 ? 'Skydda kungen, spelare ' + own : T[type].text}</b>`, 0, true); this.api.sound(true); }
  def() { const m = this.m; return m ? [m.id, m.type, r1(m.left), m.own, m.v, m.pts] : null; }
  finish(ok, tell = true, why = 0) { const m = this.m; if (!m) return; this.m = null; this.id = m.id + 1; this.path = []; if (tell) this.api.net.send('coend', m.id, ok ? 1 : 0, why); if (ok) this.api.done(m.T.name, 6000 + Math.round(Math.min(150, m.left)) * 15); else this.api.fail(m.T.name, WHY[why] && why ? WHY[why] : WHY[m.left <= 0 ? 1 : 0]); }
  // events from the others
  on(k, from, a) { const m = this.m; if (k === 'coop') { this.open(a); return; } if (!m || a[0] !== m.id) return; if (k === 'coend') this.finish(!!a[1], false, a[2]); else if (k === 'coball') { if (m.type === 6 && performance.now() - (this.claim || 0) > 260) { m.auth = from; const b = this.b, far = Math.hypot(b.x - a[1], b.z - a[3]) > 5, s = far ? 1 : 0.55; b.x += (a[1] - b.x) * s; b.y += (a[2] - b.y) * s; b.z += (a[3] - b.z) * s; [b.vx, b.vy, b.vz] = [a[4], a[5], a[6]]; } } else if (k === 'cogoal') { m.n = a[1]; this.goal(); } else if (k === 'copass') { m.hold = a[1]; m.n = a[2]; m.fuse = FUSE; m.held = 0; this.api.sound(true); if (a[1] === this.api.net.n) { this.api.toast('DU HAR BOMBEN', 0, true, true); this.api.buzz([60, 40, 60], 0.7); } } else if (k === 'coboom') this.blow(a[1]); else if (k === 'cojump') { m.n = a[1]; this.api.toast('SYNKAT', 0, true); this.api.sound(true); } else if (k === 'coform') m.n = a[1]; else if (k === 'cobox' && a[1] >= 0 && a[1] < m.goal) { if (!m.got.has(a[1])) { m.got.add(a[1]); this.api.sound(); } } else if (k === 'cogate') this.gate(from, a[1]); else if (k === 'coko') { m.n++; this.api.sound(); } }
  gate(n, i) { const m = this.m; if (!m.pass.has(n)) m.pass.set(n, -1); if (i > m.pass.get(n)) m.pass.set(n, i); }
  ko(v, mode) { const m = this.m; if (!m) return; if (m.type === 2 && this.truck() === v) this.finish(true); else if (m.type === 3 && mode === 'rage') { m.n++; this.api.net.send('coko', m.id); } }
  truck() { const m = this.m, L = this.api.traffic.list; if (!m || m.type !== 2) return null; return m.own === this.api.net.n ? (L[m.v].on ? L[m.v] : null) : L.find((v) => v.on && v.net && v.owner === m.own && v.oid === m.v) || null; }
  target() {
    const m = this.m, { pl } = this.api; if (!m) return null; if (isGate(m.type)) return m.pts[m.i] ? { x: m.pts[m.i][0], z: m.pts[m.i][1] } : null; if (m.type === 2) return this.truck(); if (m.type === 1) { let b = null, d = 1e9; m.pts.forEach((p, i) => { if (m.got.has(i)) return; const q = Math.hypot(p[0] - pl.x, p[1] - pl.z); if (q < d) { d = q; b = { x: p[0], z: p[1] }; } }); return b; }
    if (m.type === 5) return m.n >= m.goal || m.hold !== this.api.net.n ? (m.n >= m.goal ? { x: m.pts[0][0], z: m.pts[0][1] } : this.who(m.hold)) : this.others[0] || null; if (m.type === 6) return this.b; if (m.type === 7) return m.own === this.api.net.n ? { x: m.pts[0][0], z: m.pts[0][1] } : this.who(m.own); if (m.type === 8) return ramps.reduce((a, q) => (!a || Math.hypot(q.x - pl.x, q.z - pl.z) < Math.hypot(a.x - pl.x, a.z - pl.z) ? q : a), null); if (m.type === 9) return this.others[0] || null; return null;
  }
  update(dt, time, live, others) {
    this.others = others;
    const { pl, net, traffic, cam } = this.api, near = (x, z, r) => Math.hypot(x - pl.x, z - pl.z) < r, m = this.m, on = others.length > 0; for (const o of others) if (!m && o.coop > this.id && o.coop < 1e6) this.id = o.coop;
    if (!m && on && live) for (const s of this.spots()) if (near(s.x, s.z, 7.5)) { this.begin(s); break; }
    if (!m && !on && live && (this.alone -= dt) <= 0) for (const s of this.spots()) if (near(s.x, s.z, 9)) { this.alone = 10; this.api.toast('PARUPPDRAG <b>be en kompis öppna spelet, så kan ni köra det ihop</b>', 0, true); break; }
    if (m) {
      m.left -= dt; if (m.type >= 4 && this.special(m, dt, time, live)) return; if (isGate(m.type)) { const p = m.pts[m.i], mine = m.pass.get(net.n) ?? -1; if (live && p && mine < m.i && near(p[0], p[1], 10)) { this.gate(net.n, m.i); net.send('cogate', m.id, m.i); this.api.sound(); if (others.some((o) => (m.pass.get(o.n) ?? -1) < m.i)) this.api.toast('VÄNTA PÅ DIN MEDSPELARE', 0); } if (p && (m.pass.get(net.n) ?? -1) >= m.i && others.every((o) => (m.pass.get(o.n) ?? -1) >= m.i)) { m.i++; this.pathT = 0; this.api.sound(true); } m.n = m.i; if (m.i >= m.goal) return this.finish(true); }
      if (m.type === 1) { if (live) m.pts.forEach((p, i) => { if (!m.got.has(i) && near(p[0], p[1], 4)) { m.got.add(i); net.send('cobox', m.id, i); this.pathT = 0; this.api.sound(true); } }); m.n = m.got.size; if (m.n >= m.goal) return this.finish(true); }
      if (m.type === 2) { if (this.truck()) m.seen = 0; else if ((m.seen += dt) > 7) return this.finish(false); }
      if (m.type === 3) { if (m.n >= 8) return this.finish(true); if (live && (m.sp -= dt) <= 0) { m.sp = 6; if (traffic.count('rage') < 2) traffic.spawnRager(pl, cam, ['sedan', 'suv', 'sport', 'van'][Math.floor(Math.random() * 4)]); } }
      if (m.left <= 0) return this.finish(false, net.host);
    }
    const t = this.target(); if ((this.pathT -= dt) <= 0) { this.pathT = 1.5; { const h = t && this.m ? t : on && !this.m ? this.closest() : null; this.path = h ? route(pl.x, pl.z, h.x, h.z) : []; } if (this.m && [6, 9].includes(this.m.type)) this.path = []; }
    const L = this.m ? (isGate(this.m.type) && t ? [t] : [5, 7].includes(this.m.type) ? [{ x: this.m.pts[0][0], z: this.m.pts[0][1] }] : []) : this.spots(), lit = !!this.m || on, busy = this.api.busy(); this.near = !this.m && on ? this.closest() : null; this.beams.forEach((b, i) => { const p = L[i]; b.visible = !!p; if (!p) return; const d = Math.hypot(p.x - pl.x, p.z - pl.z), k = Math.max(1, d / 240); b.position.set(p.x, terrainH(p.x, p.z) - 0.3, p.z); const w = (this.m ? 7 : lit ? 8 + Math.sin(time * 4) * 0.8 : 4) * k; b.scale.set(w, (this.m ? 46 : lit ? 80 : 22) * k, w); b.material.uniforms.c.value.set(lit ? 0x22e0ff : 0x5a7c8a); b.material.uniforms.t.value = time * 2; });
    this.boxes.forEach((b, i) => { const p = this.m && this.m.type === 1 && this.m.pts[i]; b.visible = !!p && !this.m.got.has(i); if (b.visible) { b.position.set(p[0], groundH(p[0], p[1], 999) + 1.5 + Math.sin(time * 3 + i) * 0.2, p[1]); b.rotation.y = time * 1.5; } });
  }
  closest() { const { pl } = this.api; return this.spots().reduce((a, s) => (!a || Math.hypot(s.x - pl.x, s.z - pl.z) < Math.hypot(a.x - pl.x, a.z - pl.z) ? s : a), null); }
  // drawn after the camera has moved; far signs are pulled in so that they stay readable
  drawSigns(cam, show) {
    const on = this.others.length > 0, S = this.m || !show || this.api.busy() ? [] : this.spots(); this.signs.forEach((q, i) => { const s = S[i]; if (!s) { q.s.visible = false; return; } const dx = s.x - cam.x, dz = s.z - cam.z, d = Math.hypot(dx, dz), first = s === this.near; q.s.visible = on ? first || d < 900 : d < 160; if (!q.s.visible) return;
      const { pl } = this.api; q.draw(T[s.type].name, Math.round(Math.hypot(s.x - pl.x, s.z - pl.z) / 10) * 10, on); const k = Math.min(1, 300 / d), y = terrainH(s.x, s.z) + 5 + d * 0.015, w = Math.max(13, d * k * (first ? 0.34 : 0.24)); q.s.position.set(cam.x + dx * k, cam.y + (y - cam.y) * k, cam.z + dz * k); q.s.scale.set(w, w * 176 / 512, 1); q.s.material.opacity = first ? 1 : 0.8; });
  }
  // shown at the top of the screen between missions
  hint() { const s = this.near; return s && { name: 'PARUPPDRAG', text: T[s.type].name, left: -1, n: 0, goal: 1, color: CO, at: s }; }
  icons(on) { const o = [], m = this.m; if (m && m.type === 8) for (const q of ramps) o.push([q.x, q.z, '#ff8ad8', '▲']); if (!m) { for (const s of this.spots()) o.push([s.x, s.z, on ? CO : '#7d888e', '2', on ? 1.45 : 0.9, T[s.type].name]); return o; } if (m.type === 1) m.pts.forEach((p, i) => { if (!m.got.has(i)) o.push([p[0], p[1], T[1].color, '']); }); else { const t = this.target(); if (t) o.push([t.x, t.z, m.T.color, '★']); } return o; }
  line() { const m = this.m; if (!m) return null; const v = this.truck(); return { name: m.T.name, text: m.type === 2 && v ? `${m.T.text} · ${Math.max(0, Math.round(v.hp / 9.5))}% kvar` : m.type === 4 && !m.tied ? 'Kör ihop för att kedjas fast' : m.type === 5 ? (m.hold === this.api.net.n ? (m.n >= m.goal ? 'Du har den, till målet' : 'Du har den, passa') : 'Kör nära medspelaren') + ` · smäller om ${Math.max(0, Math.ceil(m.fuse))}` : m.type === 7 && this.who(m.own) ? `Kungens bil ${Math.ceil(this.who(m.own).hp)}%` : m.type === 9 && m.close ? 'Bra, håll ihop' : m.T.text, left: Math.max(0, m.left), n: m.n, goal: m.goal, color: m.T.color }; }
}
