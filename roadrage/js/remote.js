// The other players: their cars, name tags and the arrows that point at them.
import * as THREE from './three.module.min.js';
import { clamp, damp } from './util.js';
import { Player } from './vehicle.js';
import { groundH } from './island.js';
import { CARS, PAINTS, RIMS, RIM_COLORS } from './cars.js';

export const PCOL = ['#ffffff', '#ffe14a', '#22c7ff', '#7dff4a', '#ff4ad0', '#ff8a3a', '#b48cff', '#4affc8', '#ff8a8a'];
const r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000, wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };
const NOP = () => {}, ev = { shift: NOP, misfire: NOP, spark: NOP, hit: NOP, part: NOP, land: NOP, water: NOP, wreck: NOP, dent: NOP };

export const pack = (p, extra) => [r2(p.x), r2(p.y), r2(p.z), r3(wrap(p.yaw)), r2(p.vx), r2(p.vy), r2(p.vz), r2(p.yr), r3(p.fly ? p.fp : p.pitch), r3(p.roll), r2(p.rollX), r2(p.bank), r2(p.steer), Math.round(p.hp), (p.fly ? 1 : 0) | (p.nitroOn ? 2 : 0) | (p.brake > 0.1 ? 4 : 0) | (p.dead ? 8 : 0) | (p.grounded ? 16 : 0) | (extra.play ? 32 : 0) | (extra.paused ? 64 : 0) | (p.inv > 0 ? 128 : 0) | (extra.mic ? 256 : 0) | (extra.deaf ? 512 : 0), Math.round(extra.score), Math.round(extra.day), extra.coop];

export class Remotes {
  constructor(scene, wingGeo, wingMat, box) { this.scene = scene; this.wg = wingGeo; this.wm = wingMat; this.box = box; this.map = new Map(); }
  add(n) {
    if (this.map.has(n)) return this.map.get(n); const el = document.createElement('div'); el.className = 'who'; el.innerHTML = '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 2 36 34 20 26 4 34Z"/></svg><span></span><em>PRATAR</em>'; el.style.setProperty('--c', PCOL[n] || '#fff'); this.box.append(el);
    const p = new Player(this.scene, this.wg, this.wm, ev); p.n = n; p.el = el; p.age = 9; p.play = false; p.t = null; p.score = 0; this.map.set(n, p); this.look(n, 0, (n * 4) % PAINTS.length, 0, 0); p.car.group.visible = false; return p;
  }
  remove(n) { const p = this.map.get(n); if (!p) return; p.el.remove(); this.scene.remove(p.car.group); this.map.delete(n); }
  look(n, c, pa, ri, rc) { const p = this.map.get(n); if (!p || !CARS[c] || !PAINTS[pa] || !RIMS[ri] || !RIM_COLORS[rc]) return; p.setCar(CARS[c], c, PAINTS[pa].hex, ri, RIM_COLORS[rc].hex, [c, pa, ri, rc].join('-')); }
  state(n, s) {
    const p = this.map.get(n); if (!p || s.length < 18) return; const f = s[14], first = !p.t; p.t = { x: s[0], y: s[1], z: s[2], yaw: s[3] }; [p.vx, p.vy, p.vz, p.yr] = s.slice(4, 8); if (Math.hypot(p.vx, p.vz) > 200) p.vx = p.vz = 0; p.age = 0;
    p.fly = !!(f & 1); if (p.fly) p.fp = s[8]; p.pt = s[8]; p.rt = s[9]; p.rollX = s[10]; p.bt = s[11]; p.steer = s[12]; p.hp = clamp(s[13], 0, 100); p.nitroOn = !!(f & 2); p.brake = f & 4 ? 1 : 0; p.dead = !!(f & 8); p.grounded = !!(f & 16); p.play = !!(f & 32); p.pausd = !!(f & 64); p.inv = f & 128 ? 1 : 0; p.mic = !!(f & 256); p.deaf = !!(f & 512); p.score = s[15]; p.day = s[16]; p.coop = s[17];
    if (first || Math.hypot(p.x - s[0], p.z - s[2]) > 25) { p.x = s[0]; p.y = s[1]; p.z = s[2]; p.yaw = s[3]; }
  }
  active() { const o = []; for (const p of this.map.values()) if (p.play && p.t && p.age < 5) o.push(p); return o; }
  update(dt, pl) {
    for (const p of this.map.values()) {
      if (!p.t) continue; p.age += dt; p.punchT += dt; const a = Math.min(p.age + 0.05, 0.35), k = p.pausd ? 0 : a; p.x = damp(p.x, p.t.x + p.vx * k, 14, dt); p.z = damp(p.z, p.t.z + p.vz * k, 14, dt); let y = p.t.y + p.vy * k; if (p.grounded) y = groundH(p.x, p.z, p.t.y + 0.6); p.y = damp(p.y, y, 16, dt);
      p.yaw += wrap(p.t.yaw + p.yr * k - p.yaw) * (1 - Math.exp(-14 * dt)); p.pitch = damp(p.pitch, p.pt, 12, dt); p.roll = damp(p.roll, p.rt, 12, dt); p.bank = damp(p.bank, p.bt, 8, dt); p.vf = p.vx * -Math.sin(p.yaw) + p.vz * -Math.cos(p.yaw); p.dist = Math.hypot(p.x - pl.x, p.z - pl.z); p.m = 1.2;
    }
  }
  sync(dt, time, night) { for (const p of this.map.values()) { if (!p.play || !p.t || p.age > 5) { p.car.group.visible = false; continue; } p.sync(dt, time, night); } }
  // name tag above the car when it is in view, otherwise an arrow at the edge of the screen
  arrows(camera, V, show) {
    const v = new THREE.Vector3(); for (const p of this.map.values()) {
      const on = show && p.play && p.t && p.age < 5; if (p.shown !== on) { p.shown = on; p.el.style.display = on ? 'flex' : 'none'; } if (!on) continue;
      v.set(p.x, p.y + 2.3, p.z).applyMatrix4(camera.matrixWorldInverse); const back = v.z > -0.5; v.applyMatrix4(camera.projectionMatrix); let x = v.x, y = v.y; if (back) { x = -x; y = -Math.abs(y); } const inside = !back && Math.abs(x) < 0.88 && Math.abs(y) < 0.8; let rot = 180;
      if (!inside) { if (back && Math.abs(x) < 0.02) x = 0.02; const l = Math.max(Math.abs(x) / 0.56, y > 0 ? y / 0.42 : -y / 0.3) || 1; x /= l; y /= l; rot = Math.atan2(x * V.w, y * V.h) * 180 / Math.PI; }
      const X = (x * 0.5 + 0.5) * V.w, Y = (0.5 - y * 0.5) * V.h, d = p.dist < 1000 ? Math.round(p.dist / 5) * 5 + ' m' : (p.dist / 1000).toFixed(1).replace('.', ',') + ' km', t = `SPELARE ${p.n} · ${p.pausd ? 'PAUS' : d}`; if (p.txt !== t) p.el.children[1].textContent = p.txt = t; if (p.tk !== p.talk) p.el.classList.toggle('talk', !!(p.tk = p.talk));
      p.el.classList.toggle('edge', !inside); p.el.style.transform = `translate(${X.toFixed(1)}px,${Y.toFixed(1)}px) translate(-50%,-50%)`; p.el.firstChild.style.transform = `rotate(${rot.toFixed(0)}deg)`;
    }
  }
}
