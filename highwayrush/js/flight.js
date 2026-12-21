// Flight: ground height under the car, fold-out wings, flying rivals and tracer fire.
import * as THREE from './three.module.min.js';
import { clamp, damp, rng, mergeGeoms } from './util.js';
import { SEA_Y, U_LEFT, roadX, roadY, roadDX, roadDY, uRight, zoneAt, zoneParams } from './track.js';
import { terrainH, Glow } from './world.js';
import { buildTrafficVehicle, setTrafficType } from './cars.js';

const P = {};
// Height of whatever is below (s, u), relative to the road surface. tube: the car is inside a tunnel.
export function groundH(s, u, tube) {
  const z = zoneAt(s), uL = U_LEFT - 0.6, uR = uRight(s) + 0.6, tun = z.type === 'tunnel';
  if (u >= uL && u <= uR) return tun && !tube ? 9.6 : 0;
  zoneParams(s, P);
  const ry = roadY(s), side = u > uR ? 1 : -1, d = side > 0 ? u - uR : uL - u;
  return Math.max(terrainH(side, d, s, P, tun ? 1 : 0, ry, roadX(s) + u), SEA_Y - ry);
}

// Swept wings and twin fins, built around x = 0 so that scaling x folds them into the body.
export function wingGeo(hw) {
  const parts = [], x0 = hw * 0.45, x1 = hw + 2.3;
  for (const sx of [-1, 1]) {
    const sh = new THREE.Shape();
    sh.moveTo(sx * x0, -0.75); sh.lineTo(sx * x1, 0.62); sh.lineTo(sx * x1, 1.15); sh.lineTo(sx * x0, 0.75); sh.closePath();
    parts.push({ g: new THREE.ExtrudeGeometry(sh, { depth: 0.07, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, 0.6, 0.25), m: 0 });
    parts.push({ g: new THREE.BoxGeometry(0.05, 0.42, 0.5).translate(sx * x1, 0.72, 1.12), m: 0 });
    parts.push({ g: new THREE.BoxGeometry(0.05, 0.6, 0.7).rotateZ(sx * -0.35).translate(sx * hw * 0.55, 1.2, hw * 2.0), m: 0 });
  }
  return mergeGeoms(parts);
}

const N_EN = 5, N_SHOT = 48, SHOT_V = 430;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

export class Flight {
  constructor(scene) {
    this.r = rng(4711);
    this.glow = new Glow(scene, N_SHOT + N_EN * 2);
    this.wingMat = new THREE.MeshStandardMaterial({ color: 0x18191c, roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide });
    const wg = wingGeo(0.94);
    this.enemies = [];
    for (let i = 0; i < N_EN; i++) {
      const e = buildTrafficVehicle();
      setTrafficType(e, 'sport', 0);
      e.mats[0].color.setHex([0x7a0c10, 0x14161a, 0x5a2a80, 0x0d4a3a, 0x8a5a10][i]);
      const w = new THREE.Mesh(wg, this.wingMat); w.castShadow = true; e.mesh.add(w);
      Object.assign(e, { i, active: false, s: 0, u: 0, h: 0, v: 50, hp: 4, ph: 0, bu: 0, bh: 0, lift: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), bank: 0 });
      scene.add(e.mesh); this.enemies.push(e);
    }
    this.shots = [];
    for (let i = 0; i < N_SHOT; i++) this.shots.push({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3() });
    this.si = 0; this.cool = 0;
  }
  reset() { for (const e of this.enemies) { e.active = false; e.mesh.visible = false; } for (const s of this.shots) s.life = 0; this.cool = 1.5; }

  spawn(pl) {
    const e = this.enemies.find(x => !x.active); if (!e) return;
    const r = this.r;
    Object.assign(e, { active: true, s: pl.s + 380 + r() * 520, bu: -22 + r() * 50, bh: 20 + r() * 42, ph: r() * 10, hp: 4, lift: 0, v: clamp(pl.v * 0.8, 42, 74) });
    e.u = e.bu; e.h = e.bh; e.mesh.visible = true;
  }

  // Advance rivals and tracers. onHit(enemy, destroyed) is called for every tracer that lands.
  step(dt, pl, live, want, onHit) {
    let n = 0;
    for (const e of this.enemies) {
      if (!e.active) continue;
      if (e.s < pl.s - 90 || e.s > pl.s + 1700) { e.active = false; e.mesh.visible = false; continue; }
      n++;
      e.ph += dt;
      const gap = e.s - pl.s;
      e.v = damp(e.v, clamp(gap > 500 ? pl.v * 0.6 : pl.v * 0.86, 38, 78), 0.6, dt);
      e.s += e.v * dt;
      const u0 = e.u;
      e.u = e.bu + 13 * Math.sin(e.ph * 0.55) + 4 * Math.sin(e.ph * 1.3);
      e.lift = damp(e.lift, Math.max(0, groundH(e.s + 50, e.u, false) + 16 - (e.bh - 7)), 1.2, dt);
      e.h = e.bh + e.lift + 6 * Math.sin(e.ph * 0.8 + 1);
      e.bank = damp(e.bank, clamp((e.u - u0) / dt * 0.05, -0.6, 0.6), 4, dt);
      e.pos.set(roadX(e.s) + e.u, roadY(e.s) + e.h, -e.s);
      e.vel.set(roadDX(e.s) * e.v, roadDY(e.s) * e.v, -e.v);
    }
    if (live && (this.cool -= dt) < 0 && n < want) { this.cool = 2.5 + this.r() * 3; this.spawn(pl); }
    for (const s of this.shots) {
      if (s.life <= 0) continue;
      s.life -= dt;
      _a.copy(s.v).multiplyScalar(dt);                         // this step's travel
      for (const e of this.enemies) {
        if (!e.active) continue;
        _b.copy(e.pos).sub(s.p); const t = clamp(_b.dot(_a) / _a.lengthSq(), 0, 1);
        if (_c.copy(_a).multiplyScalar(t).sub(_b).lengthSq() < 7.3) {
          s.life = 0; e.hp--;
          const dead = e.hp <= 0; if (dead) { e.active = false; e.mesh.visible = false; }
          onHit(e, dead); break;
        }
      }
      s.p.add(_a);
    }
  }
  fire(origin, dir) {
    const s = this.shots[this.si]; this.si = (this.si + 1) % N_SHOT;
    s.life = 1.6; s.p.copy(origin); s.v.copy(dir).multiplyScalar(SHOT_V);
  }
  // Nearest rival inside the aiming cone; writes the lead direction into `out`.
  lock(origin, fwd, out) {
    let best = null, bc = Math.cos(9 * Math.PI / 180);
    for (const e of this.enemies) {
      if (!e.active) continue;
      _b.copy(e.pos).sub(origin); const d = _b.length(); if (d > 700 || d < 8) continue;
      const c = _b.dot(fwd) / d; if (c > bc) { bc = c; best = e; }
    }
    if (best) { const d = best.pos.distanceTo(origin); out.copy(best.pos).addScaledVector(best.vel, d / SHOT_V).sub(origin).normalize(); }
    return best;
  }
  sync(scale, time) {
    this.glow.mat.uniforms.uScale.value = scale;
    this.shots.forEach((s, i) => { if (s.life > 0) this.glow.set(i, s.p.x, s.p.y, s.p.z, 2.2, 1.5, 0.5, 1.0); else this.glow.set(i, 0, -999, 0, 0, 0, 0, 0); });
    for (const e of this.enemies) {
      const gi = N_SHOT + e.i * 2;
      if (!e.active) { this.glow.set(gi, 0, -999, 0, 0, 0, 0, 0); this.glow.set(gi + 1, 0, -999, 0, 0, 0, 0, 0); continue; }
      e.mesh.position.copy(e.pos);
      e.mesh.rotation.set(Math.atan(roadDY(e.s)), -Math.atan(roadDX(e.s)) - e.bank * 0.3, -e.bank);
      const bl = (time * 2 + e.i * 0.3) % 1 < 0.15 ? 2.5 : 0;
      this.glow.set(gi, e.pos.x, e.pos.y + 0.5, e.pos.z + 2.4, 1.6, 0.5, 0.15, 2.2);
      this.glow.set(gi + 1, e.pos.x, e.pos.y + 1.3, e.pos.z, bl, bl * 0.2, bl * 0.2, 2.4);
    }
    this.glow.commit();
  }
}
