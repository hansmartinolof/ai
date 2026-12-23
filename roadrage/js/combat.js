// Homing missiles, big explosions with flying wreckage, and pickups that hang in the air.
import * as THREE from './three.module.min.js';
import { clamp, lerp, rng, mergeGeoms, mat4, col, canvasTex } from './util.js';
import { terrainH, groundH, ramps, segHit, edges, lanePoint, AIR, PEAK, inCity } from './island.js';

const rnd = (a, b) => a + Math.random() * (b - a), KIND = [['STJÄRNA', 0xffd21a], ['MISSILER', 0xff3a1a], ['FLYGBRÄNSLE', 0xb48cff], ['NITRO', 0x2aa8ff], ['LAGNING', 0x44e06a]];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _d = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, -1), _c = new THREE.Color();

function airSpots() {
  const L = [], add = (x, y, z, k) => L.push({ x, y, z, k, t: 0 });
  // along the arc of every jump
  ramps.forEach((r, i) => { const v = r.big ? 36 : 27, a = Math.atan2(r.h, r.hl * 2), up = v * Math.sin(a), f = v * Math.cos(a), x0 = r.x + r.fx * r.hl, z0 = r.z + r.fz * r.hl, y0 = r.y + r.h; [0.3, 0.6, 0.9].forEach((t, j) => { const x = x0 + r.fx * f * t, z = z0 + r.fz * f * t, y = Math.max(y0 + up * t - 6.5 * t * t, terrainH(x, z) + 0.4); add(x, y + 1, z, j === 1 ? [1, 3, 0, 4][i % 4] : 0); }); });
  // trails high above the roads, only reachable with wings
  const r = rng(616), lp = { x: 0, z: 0 }; edges.filter((e) => e.type === 0 && !e.dead && e.len > 330).forEach((e, i) => { for (let s = 60, j = 0; s < e.len - 40; s += 62, j++) { lanePoint(e, 1, s, lp, 0); if (r() < 0.25 || inCity(lp.x, lp.z, 40)) continue; add(lp.x, terrainH(lp.x, lp.z) + 20 + 14 * Math.sin(j * 0.9 + i), lp.z, j % 5 === 2 ? 2 : j % 5 === 4 ? [1, 3, 4][(i + j) % 3] : 0); } });
  for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; add(PEAK.x + Math.cos(a) * 95, 236 + 10 * Math.sin(i * 2), PEAK.z + Math.sin(a) * 95, i % 3 ? 0 : [1, 2][(i / 3) % 2 | 0]); }
  for (let i = 0; i < 8; i++) add(AIR.x, terrainH(AIR.x, AIR.z) + 14 + i * 5, AIR.z - 60 - i * 45, i % 3 === 2 ? 2 : 0);
  return L;
}

export class Combat {
  constructor(scene, api) {
    this.api = api; this.shots = 0; this.ammo = 3; this.regen = 0; this.cd = 0; const dk = 0x2a2c2f, B = (g, m, c) => ({ g, m: 0, mat: m, color: col(c) });
    const mg = mergeGeoms([B(new THREE.CylinderGeometry(0.13, 0.13, 1.1, 10).rotateX(Math.PI / 2), mat4(), 0xf5efe4), B(new THREE.ConeGeometry(0.13, 0.36, 10).rotateX(-Math.PI / 2), mat4(0, 0, -0.73), 0xd3120f), B(new THREE.BoxGeometry(0.62, 0.03, 0.26), mat4(0, 0, 0.45), 0xd3120f), B(new THREE.BoxGeometry(0.03, 0.62, 0.26), mat4(0, 0, 0.45), 0xd3120f)], true);
    const mm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }); this.mis = []; for (let i = 0; i < 14; i++) { const m = new THREE.Mesh(mg, mm); m.visible = false; m.castShadow = true; scene.add(m); this.mis.push({ m, on: false, x: 0, y: 0, z: 0, d: new THREE.Vector3() }); }
    // wreckage
    this.deb = []; this.dm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.3 }), 90); this.dm.frustumCulled = false; this.dm.castShadow = true; this.dm.count = 0; this.dm.setColorAt(0, _c.set(0xffffff)); scene.add(this.dm);
    this.wh = []; const wg = new THREE.CylinderGeometry(0.34, 0.34, 0.26, 16).rotateZ(Math.PI / 2), wm = new THREE.MeshStandardMaterial({ color: 0x111112, roughness: 0.9 }); for (let i = 0; i < 12; i++) { const m = new THREE.Mesh(wg, wm); m.visible = false; m.castShadow = true; scene.add(m); this.wh.push({ m, t: 9 }); } this.wi = 0;
    this.rings = []; for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 2.6, 0.9), transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })); m.visible = false; scene.add(m); this.rings.push({ m, t: 9 }); } this.ri = 0; this.queue = [];
    this.light = new THREE.PointLight(0xffa040, 0, 70, 1.6); scene.add(this.light);
    // lock-on marker
    const tx = canvasTex(128, 128, (g) => { g.strokeStyle = '#ff2a12'; g.lineWidth = 9; g.beginPath(); g.arc(64, 64, 44, 0, 7); g.stroke(); for (const [a, b, c, d] of [[64, 2, 64, 36], [64, 92, 64, 126], [2, 64, 36, 64], [92, 64, 126, 64]]) { g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); } }, { repeat: false }); this.lock = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, depthTest: false, transparent: true, fog: false })); this.lock.visible = false; this.lock.renderOrder = 9; scene.add(this.lock); this.tgt = null; this.lt = 0;
    // pickups
    this.spots = airSpots(); const star = new THREE.Shape(); for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283 + Math.PI / 2, q = i % 2 ? 0.42 : 0.95; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q); } const G = [new THREE.ExtrudeGeometry(star, { depth: 0.28, bevelEnabled: false }).translate(0, 0, -0.14), mergeGeoms([-0.35, 0, 0.35].map((x) => ({ g: new THREE.ConeGeometry(0.19, 1.4, 8), m: 0, mat: mat4(x, 0, 0) }))), new THREE.CylinderGeometry(0.5, 0.5, 1.2, 12), new THREE.OctahedronGeometry(0.85), mergeGeoms([{ g: new THREE.BoxGeometry(1.5, 0.5, 0.5), m: 0 }, { g: new THREE.BoxGeometry(0.5, 1.5, 0.5), m: 0 }])];
    this.pm = KIND.map(([, c], k) => { const n = this.spots.filter((s) => s.k === k).length, m = new THREE.InstancedMesh(G[k], new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.55, roughness: 0.35 }), Math.max(1, n)); m.frustumCulled = false; scene.add(m); return m; });
  }
  reset() { this.ammo = 3; for (const m of this.mis) { m.on = false; m.m.visible = false; } for (const s of this.spots) s.t = 0; this.queue.length = 0; this.tgt = null; }

  // ---------- missiles ----------
  // A target is { v } for a traffic car or { p } for a player.
  pick() {
    const { pl, traffic, players, truce } = this.api; let b = null, bd = 190; const see = (o, w) => { const d = Math.hypot(o.x - pl.x, o.z - pl.z), a = Math.abs(this.api.wrap(Math.atan2(-(o.x - pl.x), -(o.z - pl.z)) - pl.yaw)); if (d > 170) return 1e9; return d * (0.6 + a * 0.55) + w; };
    for (const v of traffic.list) { if (!v.on || v.mode === 'dead') continue; const q = see(v, v.angry || v.mode === 'flee' ? -70 : 40); if (q < bd) { bd = q; b = { v }; } } if (!truce()) for (const p of players()) { const q = see(p, 0); if (q < bd && !p.dead) { bd = q; b = { p }; } } for (const o of this.api.air()) { const q = see(o, -90); if (q < bd) { bd = q; b = { o }; } } return b;
  }
  alive(t) { return t && (t.o ? t.o.on : t.v ? t.v.on && t.v.mode !== 'dead' && t.v.gen === t.g : t.me ? true : t.p.play && !t.p.dead && t.p.age < 5); }
  fire() {
    if (this.cd > 0) return; if (this.ammo < 1) { this.api.toast('SLUT PÅ MISSILER <b>fånga fler i luften</b>', 0); this.cd = 0.6; return; } const { pl, net, audio } = this.api; this.ammo--; this.shots++; this.cd = 0.45; const t = this.pick(); if (t && t.v) t.g = t.v.gen; const fx = -Math.sin(pl.yaw), fz = -Math.cos(pl.yaw), x = pl.x + fx * 1.5, y = pl.y + 1.7, z = pl.z + fz * 1.5, sp = 26 + pl.speed;
    this.launch(x, y, z, fx, 0.35, fz, sp, t, true); audio.rocket(); audio.burst && audio.ctx && audio.burst('lowpass', 1600, 300, 0.7, 0.5, 0.5); this.api.buzz(45, 0.6); const v = t && t.v; net.send('mis', x, y, z, fx, fz, sp, t && t.p ? 1 : v ? 2 : 0, t && t.p ? t.p.n : v ? (v.net ? v.owner : net.n) : 0, v ? (v.net ? v.oid : v.i) : 0);
  }
  launch(x, y, z, dx, dy, dz, sp, tgt, own) { const m = this.mis.find((q) => !q.on) || this.mis[0]; Object.assign(m, { on: true, own, x, y, z, sp, tgt, t: 0 }); m.d.set(dx, dy, dz).normalize(); m.m.visible = true; }
  explode(m) {
    m.on = false; m.m.visible = false; const { x, y, z } = m, A = this.api; A.boom(x, y, z); this.ring(x, y, z, 9); A.shake(clamp(1.6 - Math.hypot(x - A.pl.x, z - A.pl.z) / 40, 0, 1.2)); if (!m.own) return; A.airBlast(x, y, z);
    this.blast(x, y, z, 8, 125, m.tgt && m.tgt.v); for (const p of A.players()) { const d = Math.hypot(p.x - x, p.z - z); if (d < 6.5 && Math.abs(p.y - y) < 6) A.net.send('boom', p.n, (p.x - x) / (d || 1), (p.z - z) / (d || 1), 24 * (1 - d / 9)); }
  }
  // Hurts and throws whatever stands near.
  blast(x, y, z, R, dmg, main) { const A = this.api; for (const v of A.traffic.list) { if (!v.on) continue; const d = Math.hypot(v.x - x, v.z - z); if (d > R + v.hl * 0.5 || Math.abs(v.y - y) > 7) continue; const k = v === main ? 1 : clamp(1 - d / (R * 1.5), 0.2, 1), l = d || 1; A.traffic.strike(v, x, z, (v.x - x) / l, (v.z - z) / l, 15 * k / Math.sqrt(v.m), dmg * k, 7.5 * k / Math.sqrt(v.m)); } for (const o of [[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9]]) A.world.nearBreak(x + o[0], z + o[1], (b) => { const d = Math.hypot(b.x - x, b.z - z); if (d < R + 1) A.world.knock(b, (b.x - x) / (d || 1) * 14, (b.z - z) / (d || 1) * 14); }); }
  ring(x, y, z, r) { const q = this.rings[this.ri++ % 4]; q.t = 0; q.r = r; q.m.visible = true; q.m.position.set(x, Math.max(y, terrainH(x, z) + 0.4), z); }
  // The end of a car: a chain of explosions, wheels and plate everywhere.
  bigBoom(x, y, z, hex, own) {
    this.queue.push([0, x, y, z, 1], [0.14, x + rnd(-2, 2), y + 1, z + rnd(-2, 2), 0], [0.34, x + rnd(-2, 2), y + 1.5, z + rnd(-2, 2), 0], [0.6, x, y + 1, z, 1], [1.05, x + rnd(-2, 2), y + 1, z + rnd(-2, 2), 0]); this.lightT = 1; this.light.position.set(x, y + 3, z);
    for (let i = 0; i < 38; i++) { const s = rnd(0.12, 0.7), a = rnd(0, 6.283), q = rnd(3, 15); if (this.deb.length > 86) this.deb.shift(); this.deb.push({ x: x + rnd(-1, 1), y: y + rnd(0.4, 1.4), z: z + rnd(-1.5, 1.5), vx: Math.cos(a) * q, vy: rnd(6, 21), vz: Math.sin(a) * q, rx: rnd(0, 6), ry: rnd(0, 6), wx: rnd(-14, 14), wy: rnd(-14, 14), sx: s, sy: rnd(0.03, 0.12), sz: s * rnd(0.4, 1.4), c: Math.random() < 0.6 ? hex : 0x1a1a1c, t: 0, hot: Math.random() < 0.4 }); }
    for (let i = 0; i < 4; i++) { const w = this.wh[this.wi++ % 12], a = rnd(0, 6.283); Object.assign(w, { t: 0, x: x + Math.cos(a), y: y + 0.6, z: z + Math.sin(a), vx: Math.cos(a) * rnd(5, 13), vy: rnd(8, 17), vz: Math.sin(a) * rnd(5, 13) }); w.m.visible = true; w.m.rotation.y = a; }
    if (own) this.blast(x, y, z, 11, 95, null);
  }

  update(dt, time, live) {
    const A = this.api, { pl, sparks, smoke } = A; this.cd -= dt; if (live && this.ammo < 3 && (this.regen += dt) > 14) { this.regen = 0; this.ammo++; }
    for (const m of this.mis) {
      if (!m.on) continue; m.t += dt; m.sp = Math.min(m.sp + 55 * dt, 88); const t = m.tgt; let near = 99; if (this.alive(t)) { const o = t.v || t.p || t.o, d = Math.hypot(o.x - m.x, o.y + 0.7 - m.y, o.z - m.z), lead = Math.min(0.5, d / m.sp); near = d; _d.set(o.x + (o.vx || 0) * lead - m.x, o.y + 0.7 + (d > 28 ? Math.min(9, d * 0.12) : 0) - m.y, o.z + (o.vz || 0) * lead - m.z).normalize(); const w = clamp((m.t < 0.18 ? 1.5 : 6.5) * dt, 0, 1); m.d.lerp(_d, w).normalize(); } else if (m.t > 0.25) m.d.y = lerp(m.d.y, terrainH(m.x + m.d.x * 20, m.z + m.d.z * 20) + 2 > m.y ? 0.35 : -0.05, 3 * dt);
      const px = m.x, pz = m.z, py = m.y; m.x += m.d.x * m.sp * dt; m.y += m.d.y * m.sp * dt; m.z += m.d.z * m.sp * dt; const g = groundH(m.x, m.z, m.y); if (near > 14 && m.y < g + 1.2) { m.y = g + 1.2; m.d.y = Math.max(m.d.y, 0.05); }
      m.m.position.set(m.x, m.y, m.z); m.m.quaternion.setFromUnitVectors(Z, m.d); sparks.spawn(m.x - m.d.x * 0.8, m.y - m.d.y * 0.8, m.z - m.d.z * 0.8, 0, 0, 0, 0.16, 0.9, 5, 2.4, 0.7); smoke.spawn(m.x - m.d.x, m.y - m.d.y, m.z - m.d.z, rnd(-0.4, 0.4), rnd(0, 0.6), rnd(-0.4, 0.4), 0.9, 0.4, 0.8, 0.8, 0.8, 1.4, 0.35);
      if (near < 2.4 + m.sp * dt || m.y < g || m.t > 7 || segHit(px, pz, m.x, m.z, py, m.y) <= 1) this.explode(m);
    }
    for (let i = this.queue.length - 1; i >= 0; i--) { const q = this.queue[i]; if ((q[0] -= dt) > 0) continue; this.queue.splice(i, 1); A.boom(q[1], q[2], q[3]); if (q[4]) this.ring(q[1], q[2], q[3], 17); A.shake(clamp(1.2 - Math.hypot(q[1] - pl.x, q[3] - pl.z) / 60, 0, 1)); for (let k = 0; k < 14; k++) sparks.spawn(q[1] + rnd(-2, 2), q[2] + rnd(0, 2), q[3] + rnd(-2, 2), rnd(-9, 9), rnd(4, 16), rnd(-9, 9), rnd(0.7, 1.4), rnd(1.2, 3), 3.4, 1.3, 0.3, 1.5); }
    this.lightT = Math.max(0, (this.lightT || 0) - dt * 0.6); this.light.intensity = this.lightT * 900;
    for (const q of this.rings) if (q.m.visible) { q.t += dt; const k = q.t / 0.55; if (k > 1) q.m.visible = false; else { q.m.scale.setScalar(1 + q.r * Math.sqrt(k)); q.m.material.opacity = 1 - k; } }
    let n = 0; for (let i = this.deb.length - 1; i >= 0; i--) { const b = this.deb[i]; b.t += dt; if (b.t > 9) { this.deb.splice(i, 1); continue; } b.vy -= 17 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; b.rx += b.wx * dt; b.ry += b.wy * dt; const g = terrainH(b.x, b.z) + 0.05; if (b.y < g) { b.y = g; b.vy *= -0.3; b.vx *= 0.6; b.vz *= 0.6; b.wx *= 0.4; b.wy *= 0.4; } if (b.hot && b.t < 1.6 && Math.random() < dt * 30) { sparks.spawn(b.x, b.y, b.z, 0, 0.5, 0, 0.3, 0.5, 3, 1.2, 0.2); smoke.spawn(b.x, b.y, b.z, 0, 1, 0, 1, 0.4, 0.1, 0.1, 0.1, 1.2, 0.4); } }
    for (const b of this.deb) { const k = b.t > 8 ? 9 - b.t : 1; _m.compose(_p.set(b.x, b.y, b.z), _q.setFromEuler(_e.set(b.rx, b.ry, 0)), _s.set(b.sx * k, b.sy * k, b.sz * k)); this.dm.setMatrixAt(n, _m); this.dm.setColorAt(n++, _c.setHex(b.c)); } this.dm.count = n; this.dm.instanceMatrix.needsUpdate = true; if (this.dm.instanceColor) this.dm.instanceColor.needsUpdate = true;
    for (const w of this.wh) if (w.m.visible) { w.t += dt; if (w.t > 8) { w.m.visible = false; continue; } w.vy -= 15 * dt; w.x += w.vx * dt; w.y += w.vy * dt; w.z += w.vz * dt; const g = terrainH(w.x, w.z) + 0.34; if (w.y < g) { w.y = g; w.vy *= -0.55; } w.m.position.set(w.x, w.y, w.z); w.m.rotation.x -= Math.hypot(w.vx, w.vz) * dt * 2.5; }
    // lock-on
    if ((this.lt -= dt) <= 0) { this.lt = 0.2; this.tgt = live && this.ammo > 0 ? this.pick() : null; if (this.tgt && this.tgt.v && !(this.tgt.v.angry || this.tgt.v.mode === 'flee')) this.tgt = null; } const o = this.tgt && (this.tgt.v || this.tgt.p || this.tgt.o); this.lock.visible = !!o; if (o) { const s = clamp(Math.hypot(o.x - pl.x, o.z - pl.z) * 0.05, 1.8, 7); this.lock.scale.set(s, s, 1); this.lock.position.set(o.x, o.y + 0.8, o.z); this.lock.material.rotation = time * 1.5; }
    // pickups
    const c = [0, 0, 0, 0, 0]; for (const s of this.spots) { const i = c[s.k]++; if (s.t > 0) s.t -= dt; const on = s.t <= 0; _m.compose(_p.set(s.x, s.y + Math.sin(time * 2 + s.x) * 0.25, s.z), _q.setFromEuler(_e.set(0, time * 2 + s.z, 0)), _s.setScalar(on ? 1.15 : 0)); this.pm[s.k].setMatrixAt(i, _m); if (on && live && Math.abs(s.x - pl.x) < 3.4 && Math.abs(s.z - pl.z) < 3.4 && Math.abs(s.y - pl.y - 0.6) < 2.9) { s.t = 45; this.take(s); } } for (const m of this.pm) m.instanceMatrix.needsUpdate = true;
  }
  take(s) { const { pl, award, audio, buzz } = this.api; buzz(20, 0.3); spark(this.api.sparks, s, KIND[s.k][1]); if (s.k === 0) award(200, 'STJÄRNA', false, true); else { if (s.k === 1) this.ammo = Math.min(9, this.ammo + 2); if (s.k === 2) pl.fuel = Math.min(1, pl.fuel + 0.45); if (s.k === 3) pl.nitro = 1; if (s.k === 4) pl.hp = Math.min(100, pl.hp + 25); award(100, KIND[s.k][0] + (s.k === 1 ? ' +2' : s.k === 4 ? ' +25%' : '')); } audio.award(true); }
}
function spark(S, s, c) { _c.setHex(c); for (let i = 0; i < 22; i++) S.spawn(s.x, s.y, s.z, rnd(-8, 8), rnd(-3, 9), rnd(-8, 8), rnd(0.3, 0.8), rnd(0.15, 0.35), _c.r * 5 + 0.3, _c.g * 5 + 0.3, _c.b * 5 + 0.3); }
