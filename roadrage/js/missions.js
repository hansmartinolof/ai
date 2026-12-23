// Missions, map markers, world beacons and pickups.
import * as THREE from './three.module.min.js';
import { clamp, lerp, rng } from './util.js';
import { SKY, SkyOps, skySpot } from './skyops.js';
import { PLACES, NUTS, SHOPS, AIR, edges, terrainH, groundH, nearestRoad, lanePoint, route, place, inCity } from './island.js';

const TYPES = {
  deliver: { name: 'LEVERANS', color: 0x2aa8ff }, race: { name: 'TIDSLOPP', color: 0xffc21a }, chase: { name: 'JAKT', color: 0xff3a1a },
  collect: { name: 'SAMLA', color: 0x44e06a }, revenge: { name: 'HÄMND', color: 0xff2a6a }, air: { name: 'FLYGPOST', color: 0xb48cff, wings: true }, ...SKY,
};
const CARGO = ['en tårta', 'svärmor', 'ett akvarium', 'tre arga höns', 'en kristallkrona', 'nybakta bullar', 'en flygel', 'kommunens porslin'];
const pick = (a) => a[Math.floor(Math.random() * a.length)], lp = { x: 0, z: 0, tx: 0, tz: 0 };
const hex = (h) => '#' + h.toString(16).padStart(6, '0');
// A point on the nearest sealed road, so that targets can always be reached.
const onRoad = (x, z) => { const r = nearestRoad(x, z, 8, (e) => e.type !== 2); lanePoint(r.e, 1, r.s, lp, 0); return { x: lp.x, z: lp.z }; };

export class Missions {
  constructor(scene, api) {
    this.scene = scene; this.api = api; this.m = null; this.spots = []; this.path = []; this.pathT = 0; this.streak = 0; this.ops = new SkyOps(scene, api); this.under = 0;
    this.gates = [0, 1, 2].map(() => { const g = new THREE.Group(), r = new THREE.Mesh(new THREE.TorusGeometry(9, 0.7, 10, 44), new THREE.MeshBasicMaterial()), d = new THREE.Mesh(new THREE.CircleGeometry(8.6, 40), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide })); g.add(r, d); g.visible = false; scene.add(g); return g; });
    const beam = new THREE.CylinderGeometry(1, 1, 1, 28, 1, true).translate(0, 0.5, 0);
    this.beamMat = (c) => new THREE.ShaderMaterial({ uniforms: { c: { value: new THREE.Color(c) }, t: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'uniform vec3 c; uniform float t; varying vec2 u; void main(){ float a=pow(clamp(1.-u.y,0.,1.),2.2)*(.55+.2*sin(u.y*40.-t*5.)); gl_FragColor=vec4(c*a*1.4,1.); }' });
    this.beams = []; for (let i = 0; i < 9; i++) { const m = new THREE.Mesh(beam, this.beamMat(0xffffff)); m.visible = false; m.frustumCulled = false; m.renderOrder = 4; scene.add(m); this.beams.push(m); }
    this.rings = []; for (let i = 0; i < 9; i++) { const m = new THREE.Mesh(new THREE.TorusGeometry(6, 0.35, 8, 36), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.1, 3) })); m.visible = false; scene.add(m); this.rings.push(m); }
    this.boxes = []; for (let i = 0; i < 10; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.3, 1.3), new THREE.MeshStandardMaterial({ color: 0x44e06a, emissive: 0x1f8a3a, emissiveIntensity: 1.2, roughness: 0.4 })); m.visible = false; m.castShadow = true; scene.add(m); this.boxes.push(m); }
    const ng = new THREE.CylinderGeometry(0.75, 0.75, 0.5, 6).rotateX(Math.PI / 2), nm = new THREE.MeshStandardMaterial({ color: 0xffb81a, emissive: 0xb06a00, emissiveIntensity: 1, roughness: 0.25, metalness: 0.6 });
    this.nuts = NUTS.map((n) => { const g = new THREE.Group(), m = new THREE.Mesh(ng, nm), h = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.54, 14).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x1a1206 })); m.castShadow = true; g.add(m, h); g.position.set(n.x, groundH(n.x, n.z, 999) + 1.2, n.z); scene.add(g); return g; });
  }
  reset(found) { this.abort(); this.streak = 0; this.spots.length = 0; this.fill(); this.nuts.forEach((n, i) => { n.visible = !found.includes(i); }); }
  // five markers on the ground and three rings in the air
  fill() { const n = (q) => this.spots.filter((s) => !!s.sky === q).length; while (n(false) < 5) this.addSpot(false); while (n(true) < 3) this.addSpot(true); }
  addSpot(sky) {
    const all = Object.keys(TYPES).filter((t) => !!TYPES[t].sky === sky), have = this.spots.map((s) => s.type), left = all.filter((t) => !have.includes(t) && t !== this.last), type = pick(left.length ? left : all); let p;
    for (let k = 0; k < 40; k++) {
      if (sky) { p = skySpot(); const pl = this.api.pl; if (Math.hypot(p.x - pl.x, p.z - pl.z) > 150 && this.spots.every((s) => !s.sky || Math.hypot(s.x - p.x, s.z - p.z) > 380)) break; continue; }
      if (type === 'air') p = { x: AIR.x + (Math.random() - 0.5) * 12, z: AIR.z + 180 * (Math.random() < 0.5 ? -1 : 1) };
      else { const e = pick(edges); if (e.type === 2 || e.dead) continue; lanePoint(e, 1, e.len * (0.25 + Math.random() * 0.5), lp, e.type === 1 ? 0 : 0); p = { x: lp.x, z: lp.z }; }
      const pl = this.api.pl; if (Math.hypot(p.x - pl.x, p.z - pl.z) > 90 && this.spots.every((s) => Math.hypot(s.x - p.x, s.z - p.z) > 260)) break;
    }
    if (p) this.spots.push({ type, x: p.x, z: p.z, y: sky ? p.y : terrainH(p.x, p.z), sky });
  }
  abort() { if (this.m && this.m.v) this.m.v.fled = false; this.m = null; this.path = []; this.ops.stop(); for (const o of [...this.rings, ...this.boxes]) o.visible = false; }

  begin(s) {
    const pl = this.api.pl, T = TYPES[s.type], m = { type: s.type, T, t: 0, left: 60, n: 0, goal: 1, hp0: pl.hp, pay: 2000, pts: [] }; this.last = s.type; this.spots.splice(this.spots.indexOf(s), 1);
    const reach = (a) => { let q = 0; for (let i = 1; i < a.length; i++) q += Math.hypot(a[i][0] - a[i - 1][0], a[i][1] - a[i - 1][1]); return q; };
    if (SKY[s.type]) { m.text = T.text; this.ops.begin(m, s); }
    else if (s.type === 'deliver') {
      let b = null; for (let k = 0; k < 30; k++) { const p = pick(PLACES.filter((q) => !['strand', 'ruin', 'sten', 'topp'].includes(q.id))), d = Math.hypot(p.x - pl.x, p.z - pl.z); if (d > 450) { b = p; if (d < 1300) break; } } b ||= PLACES[0];
      const q = onRoad(b.x, b.z), len = reach(route(pl.x, pl.z, q.x, q.z)); m.pts = [q]; m.left = 14 + len / 19; m.pay = 1500 + Math.round(len / 100) * 100; m.text = `Kör ${m.cargo = pick(CARGO)} till ${b.name}`;
    } else if (s.type === 'race') {
      let x = pl.x, z = pl.z, len = 0; const a0 = Math.random() * 6.28; for (let i = 0; i < 7; i++) { const a = a0 + i * 0.9, q = onRoad(pl.x * 0.7 + Math.cos(a) * (180 + i * 45), pl.z * 0.7 + Math.sin(a) * (180 + i * 45)); if (Math.hypot(q.x - x, q.z - z) < 70) continue; len += reach(route(x, z, q.x, q.z)); m.pts.push(q); x = q.x; z = q.z; } m.goal = m.pts.length; m.left = 12 + len / 21; m.pay = 1200 + m.goal * 400; m.text = 'Kör genom alla portar';
    } else if (s.type === 'chase') { m.v = this.api.traffic.spawnFlee(pl.x - Math.sin(pl.yaw) * 90, pl.z - Math.cos(pl.yaw) * 90); m.left = 95; m.pay = 4000; m.text = 'Stoppa biltjuven. Ramma eller boxa.'; }
    else if (s.type === 'collect') { for (let k = 0; k < 200 && m.pts.length < 8; k++) { const a = Math.random() * 6.28, d = 40 + Math.random() * 210, x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d, r = nearestRoad(x, z, 2), h = terrainH(x, z); if (!r.e || h < 2 || (r.d > 45 && k < 120) || Math.abs(terrainH(x + 5, z) - h) > 1.8 || Math.abs(terrainH(x, z + 5) - h) > 1.8) continue; const q = inCity(x, z, 8) ? (lanePoint(r.e, 1, r.s, lp, 0), { x: lp.x, z: lp.z }) : { x, z }; if (this.api.blocked(q.x, q.z) || m.pts.some((p) => Math.hypot(p.x - q.x, p.z - q.z) < (k < 100 ? 45 : 25))) continue; m.pts.push(q); } m.goal = m.pts.length; m.left = 25 + m.goal * 11; m.pay = 1000 + m.goal * 300; m.text = 'Hämta de gröna lådorna'; }
    else if (s.type === 'revenge') { m.goal = 3; m.left = 110; m.pay = 4500; m.text = 'Slå ut tre rasande förare'; m.spawnT = 0; }
    else { const d = s.z > AIR.z ? -1 : 1; for (let i = 0; i < 7; i++) m.pts.push({ x: s.x + Math.sin(i * 0.75) * 85 * (i > 1 ? 1 : 0), z: s.z + d * (170 + i * 125), y: 0 }); m.pts.forEach((p, i) => { p.y = Math.max(terrainH(p.x, p.z), 0) + 18 + [0, 8, 18, 24, 18, 26, 14][i]; }); m.goal = 7; m.left = 62; m.pay = 4500; m.text = 'Lyft och flyg genom ringarna'; pl.fuel = 1; }
    this.m = m; this.pathT = 0; this.api.toast(T.name + ` <b>${m.text}</b>`, 0, true); this.api.sound(true);
  }
  finish(ok, why) {
    const m = this.m; if (!m) return; this.abort(); this.fill();
    if (!ok) { this.streak = 0; this.api.fail(m.T.name, why); return; }
    this.streak++; const bonus = Math.round(m.left) * 25, care = m.type === 'deliver' && this.api.pl.hp >= m.hp0 - 6 ? 1000 : 0, mult = 1 + Math.min(4, this.streak - 1) * 0.25; this.api.done(m.T.name, Math.round((m.pay + bonus + care) * mult), this.streak, care);
  }
  onKO(v, mode) { const m = this.m; if (!m) return; if (m.type === 'chase' && v === m.v) this.finish(true); else if (m.type === 'revenge' && mode === 'rage') { m.n++; this.api.sound(true); if (m.n >= m.goal) this.finish(true); } }
  target() { const m = this.m; if (!m) return null; if (SKY[m.type]) return this.ops.target(m); if (m.v) return { x: m.v.x, z: m.v.z, y: m.v.y }; if (m.type === 'collect') { let b = null, d = 1e9; for (const p of m.pts) if (!p.got) { const q = Math.hypot(p.x - this.api.pl.x, p.z - this.api.pl.z); if (q < d) { d = q; b = p; } } return b; } return m.pts[m.type === 'deliver' ? 0 : m.n] || null; }

  update(dt, time, live, hide = false) {
    const pl = this.api.pl, m = this.m, near = (p, r) => Math.hypot(p.x - pl.x, p.z - pl.z) < r;
    this.hide = hide; if (live && !hide) {
      if (!m) { this.under -= dt; for (const s of this.spots) if (s.sky ? Math.hypot(s.x - pl.x, s.y - pl.y, s.z - pl.z) < 10.5 : near(s, 6.5) && Math.abs(pl.y - s.y) < 5) { this.begin(s); break; } else if (s.sky && pl.grounded && this.under <= 0 && near(s, 16)) { this.under = 12; this.api.toast('UPPDRAG I LUFTEN <b>flyg in i ringen ovanför</b>', 0); } }
      else {
        m.t += dt; m.left -= dt; const p = this.target();
        if (SKY[m.type]) { this.ops.update(m, dt, time, live); if (m.n >= m.goal) this.finish(true); }
        else if (m.type === 'deliver' && p && near(p, 9) && pl.y - terrainH(pl.x, pl.z) < 4) this.finish(true);
        else if (m.type === 'race' && p && near(p, 9.5)) { m.n++; this.pathT = 0; this.api.sound(); if (m.n >= m.goal) this.finish(true); }
        else if (m.type === 'collect') { for (const q of m.pts) if (!q.got && near(q, 3.6)) { q.got = true; m.n++; this.pathT = 0; this.api.sound(); } if (m.n >= m.goal) this.finish(true); }
        else if (m.type === 'air' && p && Math.hypot(p.x - pl.x, p.y - pl.y, p.z - pl.z) < 8.5) { m.n++; pl.fuel = Math.min(1, pl.fuel + 0.22); this.api.sound(); if (m.n >= m.goal) this.finish(true); }
        else if (m.type === 'chase' && (!m.v.on || m.v.dist > 700)) this.finish(false, 'Tjuven kom undan');
        else if (m.type === 'revenge') { if ((m.spawnT -= dt) <= 0) { m.spawnT = 6; if (this.api.traffic.count('rage') < 2) this.api.traffic.spawnRager(pl, this.api.cam, pick(['sedan', 'suv', 'sport', 'van'])); } }
        if (this.m && m.left <= 0) this.finish(false, 'Tiden tog slut');
      }
    }
    // route line for the map
    const tg = this.target(); if ((this.pathT -= dt) <= 0) { this.pathT = 1.5; this.path = tg && this.m && !this.m.T.wings && this.m.type !== 'collect' ? route(pl.x, pl.z, tg.x, tg.z) : []; }
    // beacons
    let n = 0; const beam = (p, c, r, h, y) => { const b = this.beams[n++]; if (!b) return; b.visible = true; b.position.set(p.x, y ?? terrainH(p.x, p.z) - 0.3, p.z); const d = Math.hypot(p.x - pl.x, p.z - pl.z), k = Math.max(1, d / 260); b.scale.set(r * k, h * k, r * k); b.material.uniforms.c.value.setHex(c); b.material.uniforms.t.value = time; };
    if (this.m) { if (['deliver', 'race'].includes(this.m.type)) { if (tg) beam(tg, this.m.T.color, 6, 26); const q = this.m.pts[this.m.n + 1]; if (this.m.type === 'race' && q) beam(q, 0x6a5010, 5, 12); } } else if (!hide) for (const s of this.spots) if (s.sky) beam(s, TYPES[s.type].color, 2.5, 60, s.y + 9); else beam(s, TYPES[s.type].color, 5, 24);
    if (this.m && ['drop', 'land'].includes(this.m.type) && tg) beam(tg, this.m.T.color, 6, 40);
    { let i = 0; for (const s of this.spots) if (s.sky) { const g = this.gates[i++]; if (!g) break; g.visible = !this.m && !hide; if (!g.visible) continue; const c = TYPES[s.type].color, dx = pl.x - s.x, dz = pl.z - s.z; g.position.set(s.x, s.y, s.z); g.rotation.y = Math.atan2(dx, dz); g.scale.setScalar(clamp(Math.hypot(dx, dz) / 220, 1, 2) * (1 + Math.sin(time * 3 + i) * 0.03)); g.children[0].material.color.setHex(c).multiplyScalar(2); g.children[1].material.color.setHex(c); } for (; i < 3; i++) this.gates[i].visible = false; }
    for (; n < this.beams.length; n++) this.beams[n].visible = false;
    if (this.m && this.m.type === 'air') this.rings.forEach((r, i) => { const p = this.m.pts[i], q = this.m.pts[i + 1] || p, o = this.m.pts[i - 1] || p; r.visible = !!p && i >= this.m.n; if (!r.visible) return; r.position.set(p.x, p.y, p.z); r.rotation.y = Math.atan2(q.x - o.x, q.z - o.z); if (i === this.m.n) r.material.color.setRGB(3, 1.4, 0.2); else r.material.color.setRGB(1, 0.7, 2); });
    if (this.m && this.m.type === 'collect') this.boxes.forEach((b, i) => { const p = this.m.pts[i]; b.visible = !!p && !p.got; if (b.visible) { b.position.set(p.x, groundH(p.x, p.z, 999) + 1.3 + Math.sin(time * 3 + i) * 0.2, p.z); b.rotation.y = time * 1.5; } });
    this.nuts.forEach((g, i) => { if (!g.visible) return; g.rotation.y = time * 2 + i; if (live && Math.hypot(g.position.x - pl.x, g.position.z - pl.z) < 3.4 && Math.abs(pl.y - g.position.y) < 4) { g.visible = false; this.api.nut(i); } });
  }
  // everything the maps should show
  icons() {
    const out = []; for (const s of SHOPS) out.push([s.x, s.z, '#ff5a12', 'V']); const t = this.target();
    if (!this.m) { if (!this.hide) for (const s of this.spots) out.push([s.x, s.z, hex(TYPES[s.type].color), s.sky ? '▲' : '!']); } else if (this.m.type === 'collect') { for (const p of this.m.pts) if (!p.got) out.push([p.x, p.z, '#44e06a', '']); } else if (t) out.push([t.x, t.z, hex(this.m.T.color), '★']); return out;
  }
  line() { const m = this.m; if (!m) return null; return { name: m.T.name, text: SKY[m.type] ? this.ops.text(m) : m.text, left: Math.max(0, m.left), n: m.n, goal: m.goal, color: hex(m.T.color) }; }
}
