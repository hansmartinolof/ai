// Missions that need wings: balloons, cake bombing, drones, parcels, low flying and spot landings.
import * as THREE from './three.module.min.js';
import { clamp, mergeGeoms, mat4 } from './util.js';
import { AIR, edges, terrainH, groundH, lanePoint, inCity } from './island.js';

// sky: true = the marker is a ring up in the air
export const SKY = {
  balloon: { name: 'BALLONGJAKT', color: 0xff5ad0, wings: true, text: 'Flyg in i ballongerna eller skjut dem' },
  drop: { name: 'TÅRTBOMBNING', color: 0xffa04a, wings: true, text: 'Flyg över målen och släpp tårtor med BOXA' },
  dog: { name: 'LUFTSTRID', color: 0xff3a1a, wings: true, sky: true, text: 'Skjut ner drönarna med missiler' },
  catch: { name: 'PAKETREGN', color: 0x44e06a, wings: true, sky: true, text: 'Fånga paketen innan de landar' },
  low: { name: 'LÅGFLYGNING', color: 0x22e0ff, wings: true, sky: true, text: 'Flyg under 12 meters höjd' },
  land: { name: 'PRECISIONSLANDNING', color: 0xffd21a, wings: true, sky: true, text: 'Landa i den gula ringen' },
};
const rnd = (a, b) => a + Math.random() * (b - a), lp = { x: 0, z: 0, tx: 0, tz: 0 }, R_DROP = 13, R_LAND = 20, LOW = 12, ROADS = edges.filter((e) => e.type === 0 && !e.dead && e.len > 160);
const ground = (x, z) => Math.max(0, terrainH(x, z));

// A point above a country road, clear of houses and steep slopes on every side.
export function skySpot() {
  for (let k = 0; k < 60; k++) { const e = ROADS[Math.floor(Math.random() * ROADS.length)]; lanePoint(e, 1, e.len * rnd(0.2, 0.8), lp, 0); const { x, z } = lp, h = ground(x, z); if (inCity(x, z, 60)) continue; let top = h; for (let a = 0; a < 8; a++) top = Math.max(top, ground(x + Math.cos(a * 0.785) * 45, z + Math.sin(a * 0.785) * 45)); if (top - h > 14) continue; return { x, z, y: h + 34 }; }
  return { x: AIR.x, z: AIR.z, y: AIR.h + 34 };
}

export class SkyOps {
  constructor(scene, api) {
    this.api = api; this.on = false; const mk = (n, f) => Array.from({ length: n }, () => { const m = f(); m.visible = false; scene.add(m); return m; }), std = (o) => new THREE.MeshStandardMaterial(o), glow = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) });
    const bg = mergeGeoms([{ g: new THREE.SphereGeometry(2.6, 20, 14), m: 0, mat: mat4(0, 0, 0) }, { g: new THREE.ConeGeometry(0.5, 0.9, 10), m: 0, mat: mat4(0, -2.8, 0) }, { g: new THREE.CylinderGeometry(0.05, 0.05, 5, 5), m: 0, mat: mat4(0, -5.6, 0) }]); let bi = 0;
    this.balls = mk(8, () => { const c = [0xff2a6a, 0xffc21a, 0x2aa8ff, 0x44e06a][bi++ % 4]; return new THREE.Mesh(bg, std({ color: c, emissive: c, emissiveIntensity: 0.4, roughness: 0.25 })); });
    const dg = []; for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) dg.push({ g: new THREE.TorusGeometry(1.05, 0.16, 6, 18).rotateX(Math.PI / 2), m: 0, mat: mat4(a * 1.7, 0.2, b * 1.7) }); dg.push({ g: new THREE.BoxGeometry(4.6, 0.25, 0.4).rotateY(0.785), m: 0 }, { g: new THREE.BoxGeometry(4.6, 0.25, 0.4).rotateY(-0.785), m: 0 }, { g: new THREE.SphereGeometry(0.95, 14, 10), m: 0, mat: mat4(0, 0, 0) }); const dgeo = mergeGeoms(dg);
    this.drones = mk(5, () => { const m = new THREE.Mesh(dgeo, std({ color: 0xff3a1a, metalness: 0.2, roughness: 0.4, emissive: 0xa01800 })), e = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), glow(6, 0.6, 0.2)); e.position.set(0, -0.1, -0.8); m.add(e); m.castShadow = true; return m; });
    const pg = new THREE.BoxGeometry(1.9, 1.9, 1.9), rg = mergeGeoms([{ g: new THREE.BoxGeometry(2, 2, 0.45), m: 0 }, { g: new THREE.BoxGeometry(0.45, 2, 2), m: 0 }]), cg = new THREE.SphereGeometry(3, 16, 6, 0, 6.283, 0, 1.25).scale(1, 0.7, 1);
    this.parcels = mk(5, () => { const g = new THREE.Group(), c = new THREE.Mesh(cg, std({ color: 0xffffff, emissive: 0x884040, side: THREE.DoubleSide })); c.position.y = 3.6; g.add(new THREE.Mesh(pg, std({ color: 0xd3120f, emissive: 0x700806 })), new THREE.Mesh(rg, std({ color: 0xffd21a, emissive: 0x806000 })), c); return g; });
    const kg = mergeGeoms([{ g: new THREE.CylinderGeometry(0.9, 0.9, 0.55, 18), m: 0 }, { g: new THREE.CylinderGeometry(0.6, 0.6, 0.5, 18), m: 0, mat: mat4(0, 0.5, 0) }, { g: new THREE.SphereGeometry(0.2, 8, 6), m: 0, mat: mat4(0, 0.9, 0) }]); this.cakes = mk(6, () => new THREE.Mesh(kg, std({ color: 0xffc8dc, emissive: 0x80405a, roughness: 0.6 })));
    const flat = (r, t) => new THREE.TorusGeometry(r, t, 6, 48).rotateX(Math.PI / 2); this.pads = mk(5, () => new THREE.Mesh(mergeGeoms([{ g: flat(R_DROP, 0.55), m: 0 }, { g: flat(5, 0.55), m: 0 }]), glow(3, 1.2, 0.25))); this.strip = mk(1, () => new THREE.Mesh(mergeGeoms([{ g: flat(R_LAND, 0.6), m: 0 }, { g: flat(9, 0.6), m: 0 }]), glow(3, 2, 0.2)))[0]; this.aim = mk(1, () => new THREE.Mesh(flat(2.2, 0.35), glow(0.4, 3, 4)))[0];
    this.all = [...this.balls, ...this.drones, ...this.parcels, ...this.cakes, ...this.pads, this.strip, this.aim]; this.shots = this.cakes.map((m) => ({ m, on: false }));
  }
  stop() { this.on = false; for (const o of this.all) o.visible = false; for (const c of this.shots) c.on = false; }
  landing(px, pz) { // a straight, level stretch of road or the runway
    for (let k = 0; k < 150; k++) { const e = ROADS[Math.floor(Math.random() * ROADS.length)], s = rnd(70, e.len - 70); if (e.len < 180) continue; lanePoint(e, 1, s, lp, 0); const { x, z, tx, tz } = lp, d = Math.hypot(x - px, z - pz); if (d < 280 || d > 800 || inCity(x, z, 50)) continue; const h = terrainH(x, z); let ok = h > 1.5; for (const q of [-55, 55]) { lanePoint(e, 1, s + q, lp, 0); if (lp.tx * tx + lp.tz * tz < 0.985 || Math.abs(terrainH(lp.x, lp.z) - h) > 4) ok = false; } if (ok) return { x, z, y: h }; }
    return { x: AIR.x, z: AIR.z, y: AIR.h };
  }
  begin(m, s) {
    const { pl } = this.api, P = m.pts; this.stop(); this.on = true; pl.fuel = 1; this.cd = 0; this.st = 0.5; m.pay = 4500;
    if (m.type === 'balloon') { for (let k = 0; k < 200 && P.length < 6; k++) { const a = rnd(0, 6.283), d = rnd(120, 420), x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d; if (inCity(x, z, 20) || P.some((p) => Math.hypot(p.x - x, p.z - z) < 70)) continue; P.push({ x, z, y: ground(x, z) + rnd(20, 38), on: true }); } m.goal = P.length; m.left = 110; }
    if (m.type === 'drop') { for (let k = 0; k < 300 && P.length < 5; k++) { const e = ROADS[Math.floor(Math.random() * ROADS.length)]; lanePoint(e, 1, rnd(20, e.len - 20), lp, 0); const d = Math.hypot(lp.x - s.x, lp.z - s.z); if (d < 180 || d > 480 + k * 3 || inCity(lp.x, lp.z, 30) || P.some((p) => Math.hypot(p.x - lp.x, p.z - lp.z) < 100)) continue; P.push({ x: lp.x, z: lp.z, y: ground(lp.x, lp.z), on: true }); } m.goal = P.length; m.left = 120; }
    if (m.type === 'dog') { for (let i = 0; i < 5; i++) { const a = pl.yaw + rnd(-0.7, 0.7), d = 110 + i * 35, x = pl.x - Math.sin(a) * d, z = pl.z - Math.cos(a) * d; P.push({ x, z, y: Math.max(pl.y, ground(x, z) + 26), yaw: a, vx: 0, vz: 0, on: true, ph: i * 2.1 }); } m.goal = 5; m.left = 90; this.api.arm(7); }
    if (m.type === 'catch') { m.goal = 6; m.left = 75; } if (m.type === 'low') { m.goal = 20; m.f = 0; m.left = 50; } if (m.type === 'land') { P.push(this.landing(pl.x, pl.z)); P.push(this.landing(P[0].x, P[0].z)); m.goal = 2; m.left = 135; }
  }
  // things missiles can lock on to
  targets(m) { return m && (m.type === 'dog' || m.type === 'balloon') ? m.pts.filter((p) => p.on) : []; }
  pop(m, p) { p.on = false; m.n++; this.api.pl.fuel = Math.min(1, this.api.pl.fuel + 0.15); if (m.type === 'dog') this.api.boom(p.x, p.y, p.z); else this.api.spark(p.x, p.y, p.z, 40, 12); this.api.sound(); this.api.buzz(40, 0.5); }
  blast(m, x, y, z, r) { for (const p of this.targets(m)) if (Math.hypot(p.x - x, p.y - y, p.z - z) < r) this.pop(m, p); }
  punch(m) {
    const { pl } = this.api; if (!m) return false; if (m.type !== 'drop') { this.blast(m, pl.x, pl.y, pl.z, 13); return false; } if (pl.grounded) return false; if (this.cd > 0) return true; const c = this.shots.find((q) => !q.on); if (!c) return true;
    this.cd = 0.55; Object.assign(c, { on: true, x: pl.x, y: pl.y - 0.6, z: pl.z, vx: pl.vx, vy: pl.fly ? Math.min(0, pl.vy) : pl.vy, vz: pl.vz }); c.m.visible = true; this.api.drop(); return true;
  }
  target(m) { const { pl } = this.api; if (m.type === 'land') return m.pts[m.n]; if (m.type === 'low') return null; let b = null, d = 1e9; for (const p of m.pts) if (p.on) { const q = Math.hypot(p.x - pl.x, p.z - pl.z); if (q < d) { d = q; b = p; } } return b; }
  text(m) {
    const { pl } = this.api; if (m.type === 'low') return pl.fly ? `Höjd ${Math.max(0, Math.round(m.h || 0))} m, håll dig under ${LOW}` : 'Lyft igen, max 12 meter upp'; if (!pl.fly && m.type !== 'land') return 'Kör fort och lyft med FLYG';
    if (m.type === 'land') return pl.fly ? 'Landa i den gula ringen' : 'Lyft och flyg till nästa landning'; const t = this.target(m); if (!t || m.type === 'drop') return m.T.text; const dy = t.y - pl.y; return m.T.text + (dy > 9 ? ' ▲' : dy < -9 ? ' ▼' : '');
  }
  update(m, dt, time, live) {
    const { pl } = this.api, P = m.pts; this.cd -= dt; if (!live) return;
    if (pl.fly) pl.fuel = Math.min(1, pl.fuel + dt / 14 * 0.72); else pl.fuel = Math.min(1, pl.fuel + dt / 9); // about 50 s in the air, quick refill on the ground
    const hit = (p, r) => Math.hypot(p.x - pl.x, p.y - pl.y - 0.6, p.z - pl.z) < r;
    if (m.type === 'balloon') P.forEach((p, i) => { const o = this.balls[i]; o.visible = p.on; if (!p.on) return; o.position.set(p.x, p.y + Math.sin(time * 1.3 + i) * 0.8, p.z); o.scale.setScalar(clamp(Math.hypot(p.x - pl.x, p.z - pl.z) / 130, 1, 2.6)); if (hit(p, 5.6)) this.pop(m, p); });
    if (m.type === 'dog') P.forEach((p, i) => {
      const o = this.drones[i]; o.visible = p.on; if (!p.on) return; const dx = p.x - pl.x, dz = p.z - pl.z, d = Math.hypot(dx, dz), w = this.api.wrap; let want = p.yaw + Math.sin(time * 0.9 + p.ph) * 0.8; if (d > 170) want = Math.atan2(dx, dz); else if (d < 45) want = Math.atan2(-dx, -dz) + Math.sin(time * 2 + p.ph) * 0.9;
      p.yaw += clamp(w(want - p.yaw), -1.3 * dt, 1.3 * dt); const sp = d < 60 ? 33 : 25; p.vx = -Math.sin(p.yaw) * sp; p.vz = -Math.cos(p.yaw) * sp; p.x += p.vx * dt; p.z += p.vz * dt; const y = Math.max(ground(p.x, p.z), ground(p.x + p.vx, p.z + p.vz)) + 26 + Math.sin(time * 0.7 + p.ph) * 7; p.y += clamp(y - p.y, -9 * dt, 16 * dt);
      o.scale.setScalar(clamp(d / 55, 1.1, 3)); o.position.set(p.x, p.y, p.z); o.rotation.set(-0.25, p.yaw, Math.sin(time * 3 + p.ph) * 0.15); if (hit(p, 4.6)) this.pop(m, p);
    });
    if (m.type === 'catch') {
      if ((this.st -= dt) <= 0) { this.st = 2.6; const i = [0, 1, 2, 3, 4].find((k) => !P[k] || !P[k].on); if (i !== undefined) { const f = rnd(130, 175), l = rnd(-32, 32), sn = Math.sin(pl.yaw), cs = Math.cos(pl.yaw), x = pl.x - sn * f + cs * l, z = pl.z - cs * f - sn * l; P[i] = { x, z, y: Math.max(ground(x, z) + 34, pl.y + rnd(6, 20)), on: true }; } }
      this.parcels.forEach((o, i) => { const p = P[i]; o.visible = !!p && p.on; if (!o.visible) return; p.y -= 4 * dt; o.position.set(p.x + Math.sin(time * 1.4 + i) * 0.7, p.y, p.z); o.scale.setScalar(clamp(Math.hypot(p.x - pl.x, p.z - pl.z) / 60, 1.2, 2.4)); o.rotation.set(0, time * 0.6 + i, Math.sin(time * 1.4 + i) * 0.14); if (hit(p, 6.5) || hit({ x: p.x, y: p.y + 3, z: p.z }, 5)) { p.on = false; m.n++; this.api.spark(p.x, p.y, p.z, 30, 9); this.api.sound(); this.api.buzz(35, 0.4); } else if (p.y < ground(p.x, p.z) + 1) { p.on = false; this.api.spark(p.x, p.y, p.z, 14, 5); } else if ((p.x - pl.x) * -Math.sin(pl.yaw) + (p.z - pl.z) * -Math.cos(pl.yaw) < -45) p.on = false; });
    }
    if (m.type === 'low') { m.h = pl.y - Math.max(0, groundH(pl.x, pl.z, pl.y)); if (pl.fly && m.h < LOW) m.f += dt; const n = Math.min(m.goal, Math.floor(m.f)); if (n > m.n && n % 5 === 0) this.api.sound(); m.n = n; }
    if (m.type === 'land') {
      const p = P[m.n]; if (pl.fly) m.flew = true; else if (pl.grounded && m.flew) { m.flew = false; const d = Math.hypot(p.x - pl.x, p.z - pl.z); if (d < R_LAND + 2) { m.n++; this.api.sound(true); if (m.n < m.goal) this.api.toast(d < 9 ? 'MITT I PRICK' : 'BRA LANDAT', 0, true); } else this.api.toast(`MISS <b>${Math.round(d)} m från ringen, lyft och försök igen</b>`, 0); }
      const q = P[m.n]; this.strip.visible = !!q; if (q) this.strip.position.set(q.x, q.y + 0.5, q.z);
    }
    if (m.type === 'drop') {
      this.pads.forEach((o, i) => { const p = P[i]; o.visible = !!p && p.on; if (o.visible) o.position.set(p.x, p.y + 0.6, p.z); }); const G = 17;
      for (const c of this.shots) { if (!c.on) continue; c.vy -= G * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt; c.m.position.set(c.x, c.y, c.z); c.m.rotation.x += dt * 3; if (c.y > Math.max(0, groundH(c.x, c.z, c.y + 2))) continue; c.on = false; c.m.visible = false; this.api.spark(c.x, c.y + 0.5, c.z, 34, 9); this.api.splat(c.x, c.y, c.z); const p = P.find((q) => q.on && Math.hypot(q.x - c.x, q.z - c.z) < R_DROP + 1); if (p) { p.on = false; m.n++; this.api.sound(true); this.api.toast('FULLTRÄFF', 0, true); } }
      this.aim.visible = !pl.grounded; if (this.aim.visible) { let x = pl.x, y = pl.y - 0.6, z = pl.z, vy = pl.fly ? Math.min(0, pl.vy) : pl.vy; for (let i = 0; i < 90 && y > ground(x, z); i++) { vy -= G * 0.06; x += pl.vx * 0.06; y += vy * 0.06; z += pl.vz * 0.06; } this.aim.position.set(x, ground(x, z) + 0.8, z); }
    }
  }
}
