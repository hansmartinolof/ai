// Missions for two or more players. Everyone derives the same markers from a shared counter; progress is shared as events.
import * as THREE from './three.module.min.js';
import { clamp, rng, hash } from './util.js';
import { edges, terrainH, groundH, nearestRoad, lanePoint, route, inCity } from './island.js';

const T = [{ name: 'PARKÖRNING', text: 'Båda ska genom varje port', color: '#22e0ff' }, { name: 'STORSAMLING', text: 'Dela upp er och hämta alla lådor', color: '#44e06a' }, { name: 'STOPPA TRANSPORTEN', text: 'Slå ut lastbilen tillsammans', color: '#ffc21a' }, { name: 'RASERIVÅG', text: 'Slå ut åtta rasande förare ihop', color: '#ff2a6a' }];
const lp = { x: 0, z: 0, tx: 0, tz: 0 }, r1 = (v) => Math.round(v * 10) / 10;

export class Coop {
  constructor(scene, api, beamMat) {
    this.api = api; this.id = 1; this.m = null; this.path = []; this.pathT = 0; const g = new THREE.CylinderGeometry(1, 1, 1, 28, 1, true).translate(0, 0.5, 0);
    this.beams = [0, 1].map(() => { const m = new THREE.Mesh(g, beamMat(0xffffff)); m.visible = false; m.frustumCulled = false; m.renderOrder = 4; scene.add(m); return m; });
    this.boxes = []; for (let i = 0; i < 14; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.7, 1.7), new THREE.MeshStandardMaterial({ color: 0x44e06a, emissive: 0x1f8a3a, emissiveIntensity: 1.3, roughness: 0.4 })); m.visible = false; scene.add(m); this.boxes.push(m); }
  }
  // two markers, the same for everyone
  spots() { if (this.sid !== this.id) { this.sid = this.id; const r = rng(this.id * 977 + 5), E = edges.filter((e) => e.type === 0 && !e.dead && e.len > 200); this.sp = [0, 1].map((k) => { const e = E[Math.floor(r() * E.length)]; lanePoint(e, 1, e.len * (0.3 + r() * 0.4), lp, 0); return { type: (this.id + k * 2) % 4, x: lp.x, z: lp.z }; }); } return this.sp; }
  begin(s) {
    const { pl, net, traffic } = this.api, pts = []; let left = 120, v = 0; const seed = rng(this.id * 31 + s.type);
    if (s.type === 0) { let x = s.x, z = s.z, len = 0; const a0 = seed() * 6.28; for (let i = 0; i < 9 && pts.length < 7; i++) { const a = a0 + i * 0.85, r = nearestRoad(s.x * 0.6 + Math.cos(a) * (220 + i * 45), s.z * 0.6 + Math.sin(a) * (220 + i * 45), 8, (e) => e.type !== 2); if (!r.e) continue; lanePoint(r.e, 1, r.s, lp, 0); if (Math.hypot(lp.x - x, lp.z - z) < 80) continue; const R = route(x, z, lp.x, lp.z); for (let q = 1; q < R.length; q++) len += Math.hypot(R[q][0] - R[q - 1][0], R[q][1] - R[q - 1][1]); pts.push([r1(lp.x), r1(lp.z)]); x = lp.x; z = lp.z; } left = 40 + len / 17; }
    if (s.type === 1) { for (let k = 0; k < 500 && pts.length < 14; k++) { const a = seed() * 6.28, d = 60 + seed() * 520, r = nearestRoad(s.x * 0.8 + Math.cos(a) * d, s.z * 0.8 + Math.sin(a) * d, 3); if (!r.e) continue; lanePoint(r.e, 1, r.s, lp, 0); if (pts.some((p) => Math.hypot(p[0] - lp.x, p[1] - lp.z) < 70)) continue; pts.push([r1(lp.x), r1(lp.z)]); } left = 150; }
    if (s.type === 2) { const c = traffic.spawnFlee(pl.x - Math.sin(pl.yaw) * 110, pl.z - Math.cos(pl.yaw) * 110, 'truck', 950); v = c.i; left = 170; }
    if (s.type === 3) left = 180; const def = [this.id, s.type, r1(left), net.n, v, pts]; net.send('coop', ...def); this.open(def);
  }
  open(d) { const [id, type, left, own, v, pts] = d; if (!T[type] || !Array.isArray(pts) || pts.some((p) => !Array.isArray(p) || p.length < 2)) return; if (this.m && this.m.id >= id) return; this.id = id; this.m = { id, type, left, own, v, pts, T: T[type], got: new Set(), pass: new Map(), i: 0, n: 0, goal: type === 2 ? 1 : type === 3 ? 8 : pts.length, seen: 0, sp: 0 }; this.pathT = 0; this.api.abort(); this.api.toast(`TILLSAMMANS: ${T[type].name} <b>${T[type].text}</b>`, 0, true); this.api.sound(true); }
  def() { const m = this.m; return m ? [m.id, m.type, r1(m.left), m.own, m.v, m.pts] : null; }
  finish(ok, tell = true) { const m = this.m; if (!m) return; this.m = null; this.id = m.id + 1; this.path = []; if (tell) this.api.net.send('coend', m.id, ok ? 1 : 0); if (ok) this.api.done(m.T.name, 6000 + Math.round(m.left) * 15); else this.api.fail(m.T.name, m.left <= 0 ? 'Tiden tog slut' : 'Bättre lycka nästa gång'); }
  // events from the others
  on(k, from, a) { const m = this.m; if (k === 'coop') { this.open(a); return; } if (!m || a[0] !== m.id) return; if (k === 'coend') this.finish(!!a[1], false); else if (k === 'cobox' && a[1] >= 0 && a[1] < m.goal) { if (!m.got.has(a[1])) { m.got.add(a[1]); this.api.sound(); } } else if (k === 'cogate') this.gate(from, a[1]); else if (k === 'coko') { m.n++; this.api.sound(); } }
  gate(n, i) { const m = this.m; if (!m.pass.has(n)) m.pass.set(n, -1); if (i > m.pass.get(n)) m.pass.set(n, i); }
  ko(v, mode) { const m = this.m; if (!m) return; if (m.type === 2 && this.truck() === v) this.finish(true); else if (m.type === 3 && mode === 'rage') { m.n++; this.api.net.send('coko', m.id); } }
  truck() { const m = this.m, L = this.api.traffic.list; if (!m || m.type !== 2) return null; return m.own === this.api.net.n ? (L[m.v].on ? L[m.v] : null) : L.find((v) => v.on && v.net && v.owner === m.own && v.oid === m.v) || null; }
  target() {
    const m = this.m, { pl } = this.api; if (!m) return null; if (m.type === 0) return m.pts[m.i] ? { x: m.pts[m.i][0], z: m.pts[m.i][1] } : null; if (m.type === 2) return this.truck(); if (m.type === 1) { let b = null, d = 1e9; m.pts.forEach((p, i) => { if (m.got.has(i)) return; const q = Math.hypot(p[0] - pl.x, p[1] - pl.z); if (q < d) { d = q; b = { x: p[0], z: p[1] }; } }); return b; } return null;
  }
  update(dt, time, live, others) {
    const { pl, net, traffic, cam } = this.api, near = (x, z, r) => Math.hypot(x - pl.x, z - pl.z) < r, m = this.m, on = others.length > 0; for (const o of others) if (!m && o.coop > this.id && o.coop < 1e6) this.id = o.coop;
    if (!m && on && live) for (const s of this.spots()) if (near(s.x, s.z, 7.5)) { this.begin(s); break; }
    if (m) {
      m.left -= dt; if (m.type === 0) { const p = m.pts[m.i], mine = m.pass.get(net.n) ?? -1; if (live && p && mine < m.i && near(p[0], p[1], 10)) { this.gate(net.n, m.i); net.send('cogate', m.id, m.i); this.api.sound(); if (others.some((o) => (m.pass.get(o.n) ?? -1) < m.i)) this.api.toast('VÄNTA PÅ DIN MEDSPELARE', 0); } if (p && (m.pass.get(net.n) ?? -1) >= m.i && others.every((o) => (m.pass.get(o.n) ?? -1) >= m.i)) { m.i++; this.pathT = 0; this.api.sound(true); } m.n = m.i; if (m.i >= m.goal) return this.finish(true); }
      if (m.type === 1) { if (live) m.pts.forEach((p, i) => { if (!m.got.has(i) && near(p[0], p[1], 4)) { m.got.add(i); net.send('cobox', m.id, i); this.pathT = 0; this.api.sound(true); } }); m.n = m.got.size; if (m.n >= m.goal) return this.finish(true); }
      if (m.type === 2) { if (this.truck()) m.seen = 0; else if ((m.seen += dt) > 7) return this.finish(false); }
      if (m.type === 3) { if (m.n >= 8) return this.finish(true); if (live && (m.sp -= dt) <= 0) { m.sp = 6; if (traffic.count('rage') < 2) traffic.spawnRager(pl, cam, ['sedan', 'suv', 'sport', 'van'][Math.floor(Math.random() * 4)]); } }
      if (m.left <= 0) return this.finish(false, net.host);
    }
    const t = this.target(); if ((this.pathT -= dt) <= 0) { this.pathT = 1.5; this.path = t && this.m ? route(pl.x, pl.z, t.x, t.z) : []; }
    const L = this.m ? (this.m.type === 0 && t ? [t] : []) : on ? this.spots() : []; this.beams.forEach((b, i) => { const p = L[i]; b.visible = !!p; if (!p) return; const d = Math.hypot(p.x - pl.x, p.z - pl.z), k = Math.max(1, d / 240); b.position.set(p.x, terrainH(p.x, p.z) - 0.3, p.z); b.scale.set(7 * k, 46 * k, 7 * k); b.material.uniforms.c.value.set(this.m ? 0x22e0ff : 0xffffff); b.material.uniforms.t.value = time * 2; });
    this.boxes.forEach((b, i) => { const p = this.m && this.m.type === 1 && this.m.pts[i]; b.visible = !!p && !this.m.got.has(i); if (b.visible) { b.position.set(p[0], groundH(p[0], p[1], 999) + 1.5 + Math.sin(time * 3 + i) * 0.2, p[1]); b.rotation.y = time * 1.5; } });
  }
  icons(on) { const o = [], m = this.m; if (!m) { if (on) for (const s of this.spots()) o.push([s.x, s.z, '#ffffff', '2']); return o; } if (m.type === 1) m.pts.forEach((p, i) => { if (!m.got.has(i)) o.push([p[0], p[1], T[1].color, '']); }); else { const t = this.target(); if (t) o.push([t.x, t.z, m.T.color, '★']); } return o; }
  line() { const m = this.m; if (!m) return null; const v = this.truck(); return { name: m.T.name, text: m.type === 2 && v ? `${m.T.text} · ${Math.max(0, Math.round(v.hp / 9.5))}% kvar` : m.T.text, left: Math.max(0, m.left), n: m.n, goal: m.goal, color: m.T.color }; }
}
