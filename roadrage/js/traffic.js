// Everyone else on the road: lane-following traffic, collisions, road ragers, a fugitive for the chase mission.
import * as THREE from './three.module.min.js';
import { clamp, lerp, sm, damp, canvasTex } from './util.js';
import { edges, nodes, terrainH, groundH, nearestRoad, lanePoint, nearStatics, segHit, inCity, route } from './island.js';
import { buildTrafficVehicle, setTrafficType } from './cars.js';
import { obb, obbCircle, dent } from './vehicle.js';

const SPEC = { sedan: { m: 1, hp: 100, v: 47, a: 9 }, hatch: { m: 0.85, hp: 85, v: 45, a: 9 }, suv: { m: 1.35, hp: 130, v: 45, a: 8.5 }, sport: { m: 0.95, hp: 90, v: 56, a: 12 }, van: { m: 1.7, hp: 150, v: 38, a: 7 }, bus: { m: 4.5, hp: 260, v: 32, a: 5.5 }, truck: { m: 6, hp: 320, v: 30, a: 4.5 } };
export const NMAX = 17, NNET = 20;
const TYPES = Object.keys(SPEC), MODES = ['drive', 'rage', 'flee', 'loose', 'dead'], r2 = (v) => Math.round(v * 100) / 100;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };
const A = { x: 0, z: 0, c: 1, s: 0, hx: 1, hz: 2 }, B = { x: 0, z: 0, c: 1, s: 0, hx: 1, hz: 2 }, lp = { x: 0, z: 0, tx: 0, tz: 0 };
const setBox = (o, v) => { o.x = v.x; o.z = v.z; o.c = Math.cos(v.yaw); o.s = Math.sin(v.yaw); o.hx = v.hw; o.hz = v.hl; return o; };

export class Traffic {
  constructor(scene, glow, g0, ev) {
    this.ev = ev; this.glow = glow; this.g0 = g0; this.list = []; this.t = 0; this.spawnT = 0; this.trail = []; this.want = 12;
    const mt = canvasTex(128, 128, (g) => { g.fillStyle = '#e0180c'; g.beginPath(); g.moveTo(64, 6); g.lineTo(124, 118); g.lineTo(4, 118); g.closePath(); g.fill(); g.lineWidth = 7; g.strokeStyle = '#fff'; g.stroke(); g.fillStyle = '#fff'; g.font = '900 78px Arial'; g.textAlign = 'center'; g.fillText('!', 64, 106); }, { repeat: false });
    const tt = canvasTex(128, 128, (g) => { g.fillStyle = '#f0b800'; g.beginPath(); g.arc(64, 64, 56, 0, 7); g.fill(); g.lineWidth = 8; g.strokeStyle = '#17191c'; g.stroke(); g.fillStyle = '#17191c'; g.font = '900 84px Arial'; g.textAlign = 'center'; g.fillText('$', 64, 94); }, { repeat: false });
    this.tex = [mt, tt];
    this.gen = 1; this.by = 0;
    for (let i = 0; i < NMAX + NNET; i++) {
      const v = buildTrafficVehicle(); v.i = i; v.net = i >= NMAX; v.on = false; v.gen = 0; v.color0 = new THREE.Color(); scene.add(v.mesh);
      v.mark = new THREE.Sprite(new THREE.SpriteMaterial({ map: mt, depthTest: false, transparent: true, fog: false })); v.mark.visible = false; v.mark.renderOrder = 8; scene.add(v.mark); this.list.push(v);
    }
  }
  reset() { for (const v of this.list) this.off(v); this.trail.length = 0; this.spawnT = 0; }
  off(v) { v.on = false; v.mesh.visible = false; v.mark.visible = false; if (v.own) { v.own.dispose(); v.own = null; } for (let k = 0; k < 4; k++) this.glow.set(this.g0 + v.i * 4 + k, 0, -99, 0, 0, 0, 0, 0); }
  count(mode) { let n = 0; for (const v of this.list) if (v.on && !v.net && v.mode === mode) n++; return n; }

  place(v, type, x, z, yaw, mode) {
    setTrafficType(v, type, Math.random()); const S = SPEC[type]; v.color0.copy(v.mats[0].color); v.mats[0].roughness = 0.4;
    v.gen = ++this.gen; Object.assign(v, { tgt: 0, lastBy: 0, on: true, mode, S, m: S.m, hp: S.hp, x, z, y: groundH(x, z, 999), yaw, vx: 0, vy: 0, vz: 0, yr: 0, v: 0, hw: v.info.width / 2, hl: v.info.len / 2, pitch: 0, roll: 0, rollX: 0, rollV: 0, air: false, calm: 0, stuck: 0, rev: 0, rageT: 0, wait: 0, brakeOn: false, deadT: 0, hitT: 0, ti: 0, honkT: 0, angry: 0, e: null, next: null, ghost: 0, target: null, path: null, pathT: 0, pi: 0, see: undefined, seeT: 0, back: null, nm: 0 });
    v.mesh.visible = true; return v;
  }
  free() { return this.list.find((v) => !v.on && !v.net); }
  join(v, x, z, ok) {          // find a lane to follow from where the car is
    const r = nearestRoad(x, z, 3, ok || ((e) => e.type !== 2 && !e.dead)); if (!r.e) return false;
    const e = r.e, fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw); v.e = e; v.dir = fx * e.tx[r.i] + fz * e.tz[r.i] >= 0 ? 1 : -1; v.s = v.dir > 0 ? r.s : e.len - r.s; v.next = this.nextEdge(v); return true;
  }
  nextEdge(v) {
    const n = v.dir > 0 ? v.e.b : v.e.a, big = v.type === 'truck' || v.type === 'bus';
    let o = nodes[n].e.filter((i) => i !== v.e.id && !edges[i].dead && edges[i].type !== 2); if (big) { const q = o.filter((i) => edges[i].type === 0); if (q.length) o = q; }
    if (!o.length) return { e: v.e, dir: -v.dir }; const e = edges[pick(o)]; return { e, dir: e.a === n ? 1 : -1 };
  }
  spawn(pl, cam) {
    const v = this.free(); if (!v) return false;
    for (let k = 0; k < 8; k++) {
      const a = Math.random() * 6.283, d = 130 + Math.random() * 190, x = pl.x + Math.cos(a) * d, z = pl.z + Math.sin(a) * d, r = nearestRoad(x, z, 1, (e) => e.type !== 2 && !e.dead); if (!r.e || r.d > 45) continue;
      const e = r.e, dir = Math.random() < 0.5 ? 1 : -1, s = clamp(dir > 0 ? r.s : e.len - r.s, 8, e.len - 8); lanePoint(e, dir, s, lp);
      const dd = Math.hypot(lp.x - pl.x, lp.z - pl.z); if (dd < 95) continue; const dx = lp.x - cam.x, dz = lp.z - cam.z; if (dd < 230 && (dx * cam.fx + dz * cam.fz) / dd > 0.5 && segHit(cam.x, cam.z, lp.x, lp.z, 12) > 1) continue;
      if (this.list.some((w) => w.on && Math.hypot(w.x - lp.x, w.z - lp.z) < 16)) continue;
      const city = e.type === 1, type = city ? pick(['sedan', 'sedan', 'hatch', 'hatch', 'suv', 'van', 'sport', 'bus']) : pick(['sedan', 'sedan', 'hatch', 'suv', 'suv', 'van', 'sport', 'bus', 'truck']);
      this.place(v, type, lp.x, lp.z, Math.atan2(-lp.tx, -lp.tz), 'drive'); v.e = e; v.dir = dir; v.s = s; v.next = this.nextEdge(v); v.v = e.limit * 0.8; v.mood = 0.85 + Math.random() * 0.3; return true;
    }
    return false;
  }
  enrage(v, sec = 38, at = 0) {
    if (v && v.net) { if (v.on && v.mode === 'drive') this.ev.netRage(v); return false; }
    if (!v || !v.on || v.mode === 'dead' || v.mode === 'rage' || v.mode === 'flee') return false;
    v.angry = 1; v.rageT = sec; v.tgt = at; if (v.mode === 'drive') { v.vx = -Math.sin(v.yaw) * v.v; v.vz = -Math.cos(v.yaw) * v.v; v.mode = 'rage'; } v.mark.material.map = this.tex[0]; v.ti = this.trail.length; this.ev.rage(v); return true;
  }
  // A furious driver arrives from outside the view.
  spawnRager(pl, cam, type) { for (let k = 0; k < 14; k++) { const f = this.free() || this.recycle(pl); if (!f) return null; if (this.spawn(pl, cam)) { const v = f; if (type) { const { e, dir, s, next } = v; this.place(v, type, v.x, v.z, v.yaw, 'drive'); Object.assign(v, { e, dir, s, next, v: 12, mood: 1 }); } this.enrage(v, 55); return v; } } return null; }
  recycle(pl) { let b = null, bd = 90; for (const v of this.list) if (v.on && !v.net && v.mode === 'drive') { const d = Math.hypot(v.x - pl.x, v.z - pl.z); if (d > bd) { bd = d; b = v; } } if (b) this.off(b); return b; }
  spawnFlee(x, z, type = 'sport', hp = 100) {
    const v = this.free() || this.recycle({ x, z }) || this.list[0]; this.off(v); const r = nearestRoad(x, z, 4, (e) => e.type !== 2 && !e.dead); const e = r.e, dir = 1, s = clamp(r.s, 10, e.len - 10); lanePoint(e, dir, s, lp);
    this.place(v, type, lp.x, lp.z, Math.atan2(-lp.tx, -lp.tz), 'flee'); v.e = e; v.dir = dir; v.s = s; v.next = this.nextEdge(v); v.hp = v.hp0 = hp; v.mats[0].color.setHex(0xf0b800); v.color0.copy(v.mats[0].color); v.mark.material.map = this.tex[1]; v.mood = 1; return v;
  }

  // ---------- being hit ----------
  // Force direction (nx,nz) on v at point p. Turns the car loose and hurts it.
  strike(v, px, pz, nx, nz, dv, dmg, lift = 0, by = 0) {
    if (v.net) { if (dmg > 2 || dv > 1.5) { this.ev.netStrike(v, px, pz, nx, nz, dv, dmg, lift); if (dmg > 2) this.bend(v, px, pz, nx, nz, dmg); v.x += nx * dv * 0.03; v.z += nz * dv * 0.03; } return; }
    if (dmg > 2) v.lastBy = by;
    if (v.mode === 'drive') { v.vx = -Math.sin(v.yaw) * v.v; v.vz = -Math.cos(v.yaw) * v.v; }
    const was = v.mode; v.vx += nx * dv; v.vz += nz * dv; v.yr += clamp(((pz - v.z) * nx - (px - v.x) * nz) * dv * 0.12 / Math.max(1, v.hl / 2.3), -5, 5); if (lift) { v.vy = Math.max(v.vy, 0) + lift; v.air = true; v.y += 0.1; v.rollV = (nx * Math.cos(v.yaw) - nz * Math.sin(v.yaw)) * -lift * 0.75; }
    if (was === 'drive' && (dv > 1.6 || lift)) { v.mode = 'loose'; v.calm = 0; } else if (was === 'rage' || was === 'flee') { v.back = was; if (dv > 7 || lift) { v.mode = 'loose'; v.calm = 0; } }
    if (dmg > 2) {
      v.hp -= dmg; this.bend(v, px, pz, nx, nz, dmg);
      if (v.hp <= 0 && v.mode !== 'dead') { v.mode = 'dead'; v.deadT = 0; v.mark.visible = false; v.mats[0].color.multiplyScalar(0.25); v.mats[0].roughness = 0.9; this.ev.ko(v, was === 'loose' ? v.back || (v.angry ? 'rage' : 'drive') : was, v.lastBy); }
    }
  }

  // ---------- simulation ----------
  update(dt, pl, cam, live, others = []) {
    this.others = others; this.t += dt; const T = this.trail, L = T.length; if (!L || Math.hypot(T[L - 1][0] - pl.x, T[L - 1][1] - pl.z) > 7) T.push([pl.x, pl.z]);
    if (T.length > 240) { T.splice(0, 80); for (const v of this.list) v.ti = Math.max(0, v.ti - 80); }
    if ((this.spawnT -= dt) <= 0) { this.spawnT = 0.35; let n = 0; for (const v of this.list) if (v.on && (!v.net || v.dist < 260)) n++; if (n < this.want + (inCity(pl.x, pl.z, 60) ? 3 : 0)) this.spawn(pl, cam); }
    for (const v of this.list) {
      if (!v.on) continue; const d = Math.hypot(v.x - pl.x, v.z - pl.z); v.dist = d; v.hitT = Math.max(0, v.hitT - dt); v.honkT -= dt; if (v.net) { this.ghost(v, dt); continue; } let far = d; for (const o of others) far = Math.min(far, Math.hypot(v.x - o.x, v.z - o.z));
      if (far > (v.mode === 'flee' ? 900 : v.mode === 'rage' ? 420 : 400) || (v.mode === 'dead' && (v.deadT += dt) > 9 && (d > 70 || v.deadT > 20))) { if (v.mode === 'rage') this.ev.lost(v); this.off(v); continue; }
      if (v.mode === 'drive') this.drive(v, dt, pl); else if (v.mode === 'rage') this.rage(v, dt, pl, live); else if (v.mode === 'flee') this.flee(v, dt, pl); else this.loose(v, dt);
    }
    this.pairs(pl);
  }
  follow(v, look, dt) {        // aim point along the route; advances from edge to edge
    if (v.s > v.e.len) { v.s -= v.e.len; v.e = v.next.e; v.dir = v.next.dir; v.next = this.nextEdge(v); }
    const s = v.s + look; if (s <= v.e.len) lanePoint(v.e, v.dir, s, lp); else lanePoint(v.next.e, v.next.dir, Math.min(s - v.e.len, v.next.e.len), lp); return lp;
  }
  drive(v, dt, pl) {
    const look = 5 + v.v * 0.5 + v.hl * 0.6, p = this.follow(v, look), dx = p.x - v.x, dz = p.z - v.z, al = wrap(Math.atan2(-dx, -dz) - v.yaw), fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
    if (Math.hypot(dx, dz) > look + 16) { if (!this.join(v, v.x, v.z)) { this.off(v); return; } }
    // look further ahead for bends, and at whatever is in the way
    let tv = v.e.limit * v.mood; const q = this.follow(v, look + 9 + v.v * 0.7), bend = Math.abs(wrap(Math.atan2(-(q.x - v.x), -(q.z - v.z)) - v.yaw)); tv *= clamp(1.12 - bend * 1.15, 0.24, 1);
    let gap = 1e9; const see = 7 + v.v * 1.3 + v.hl;
    const chk = (o, vo) => { const ex = o.x - v.x, ez = o.z - v.z, f = ex * fx + ez * fz; if (f < 0 || f > see + o.hl) return; const l = Math.abs(ex * fz * -1 + ez * fx); if (l > v.hw + o.hw + 0.35 + (Math.abs(o.y - v.y) > 3 ? -9 : 0)) return; const g = f - v.hl - o.hl; if (g < gap) { gap = g; v.lead = vo; } };
    for (const w of this.list) if (w.on && w !== v) chk(w, Math.max(0, w.vx * fx + w.vz * fz)); chk(pl, Math.max(0, pl.vx * fx + pl.vz * fz));
    if (gap < 1e8) { if (v.v < 1) v.wait += dt; if (v.wait < 5 || gap < 1.2) tv = Math.min(tv, Math.max(0, v.lead + (gap - 3) * 0.7)); else if (v.wait > 8) v.wait = 0; if (v.wait > 1.6 && v.wait < 1.7 && v.dist < 60) this.ev.honk(v, 0.5); } else v.wait = Math.max(0, v.wait - dt);
    const a = clamp((tv - v.v) * 1.6, -9, 3.2); v.brakeOn = a < -1.5 || v.v < 0.5; v.v = Math.max(0, v.v + a * dt);
    v.yaw += clamp(2 * v.v * Math.sin(al) / Math.max(5, look), -1.5, 1.5) * dt; const f = Math.max(0.2, Math.cos(al)); v.vx = -Math.sin(v.yaw) * v.v; v.vz = -Math.cos(v.yaw) * v.v; v.x += v.vx * dt; v.z += v.vz * dt; v.s += v.v * f * dt; v.yr = 0;
    this.settle(v, dt);
  }
  // A simple dynamic car used for ragers and the fugitive.
  power(v, steer, thr, vmax, dt) {
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), rx = -fz, rz = fx; let f = v.vx * fx + v.vz * fz, l = v.vx * rx + v.vz * rz;
    if (!v.air) { if (thr > 0) f += v.S.a * thr * Math.max(-0.5, 1 - f / vmax) * dt; else f += (f > 0 ? 13 : 7) * thr * dt; f -= Math.sign(f) * 0.4 * dt; const gr = 14; l += clamp(-l * 9, -gr, gr) * dt; const lim = Math.min(1.9, gr / Math.max(3, Math.abs(f))); v.yr = damp(v.yr, clamp(-steer * f * 0.22, -lim, lim), 7, dt); }
    v.brakeOn = thr < 0; v.vx = fx * f + rx * l; v.vz = fz * f + rz * l; v.v = f; v.x += v.vx * dt; v.z += v.vz * dt; v.yaw += v.yr * dt; this.settle(v, dt); this.statics(v);
  }
  rage(v, dt, pl, live) {
    let own = true; if (v.tgt) { const o = this.others.find((q) => q.n === v.tgt); if (o) { pl = o; own = false; v.dist = Math.hypot(v.x - o.x, v.z - o.z); } else v.tgt = 0; }
    v.rageT -= dt; if (v.rageT <= 0 || !live) { v.angry = 0; v.mark.visible = false; if (this.join(v, v.x, v.z)) v.mode = 'drive'; else v.mode = 'dead'; v.v = Math.max(0, v.v); if (live) this.ev.lost(v); return; }
    let tx = pl.x + pl.vx * clamp(v.dist / 45, 0, 0.7), tz = pl.z + pl.vz * clamp(v.dist / 45, 0, 0.7); const T = own ? this.trail : [];
    if (v.dist > 26) {       // out of sight: follow the player's own tracks
      if (v.see === undefined || (v.seeT = (v.seeT || 0) - dt) <= 0) { v.seeT = 0.3; v.see = segHit(v.x, v.z, pl.x, pl.z, v.y + 1) > 1 && v.dist < 130; }
      if (!v.see && (v.dist > 70 || !own)) {         // far away: take the roads
        if (!v.path || (v.pathT -= dt) <= 0) { v.pathT = 3 + Math.random(); v.path = route(v.x, v.z, pl.x, pl.z); v.pi = 0; }
        while (v.pi < v.path.length - 1 && Math.hypot(v.path[v.pi][0] - v.x, v.path[v.pi][1] - v.z) < 11) v.pi++; const q = v.path[v.pi]; if (q) { tx = q[0]; tz = q[1]; }
      } else if (!v.see) { if (v.ti >= T.length || Math.hypot(T[v.ti][0] - v.x, T[v.ti][1] - v.z) > 90) { let b = 1e9; T.forEach((q, i) => { const d = Math.hypot(q[0] - v.x, q[1] - v.z); if (d < b) { b = d; v.ti = i; } }); } while (v.ti < T.length - 1 && Math.hypot(T[v.ti][0] - v.x, T[v.ti][1] - v.z) < 9) v.ti++; tx = T[v.ti][0]; tz = T[v.ti][1]; } else v.ti = T.length - 1;
    }
    const al = wrap(Math.atan2(-(tx - v.x), -(tz - v.z)) - v.yaw), sp = pl.speed, vm = Math.min(v.S.v, Math.max(20, sp + 5 + v.dist * 0.16));
    let st = clamp(-al * 2.2, -1, 1), th = Math.abs(al) > 1.4 && v.v > 9 ? -0.7 : 1; if (pl.y - v.y > 6 && v.dist < 40) th = v.v > 6 ? -0.4 : 0.1;
    if (v.rev > 0) { v.rev -= dt; th = -1; st = -st; } else if (Math.abs(v.v) < 1.6 && v.dist > 7) { if ((v.stuck += dt) > 1) { v.stuck = 0; v.rev = 1.1; } } else v.stuck = 0;
    if (terrainH(v.x + v.vx, v.z + v.vz) < -0.2) th = -1;
    this.power(v, st, th, vm, dt); if (v.honkT < 0 && v.dist < 45) { v.honkT = 2.5 + Math.random() * 4; this.ev.honk(v, 1); }
  }
  flee(v, dt, pl) {
    const look = 8 + Math.abs(v.v) * 0.55, p = this.follow(v, look), dx = p.x - v.x, dz = p.z - v.z, al = wrap(Math.atan2(-dx, -dz) - v.yaw); if (Math.hypot(dx, dz) > look + 26) this.join(v, v.x, v.z);
    const q = this.follow(v, look + 16), bend = Math.abs(wrap(Math.atan2(-(q.x - v.x), -(q.z - v.z)) - v.yaw)); const vm = Math.min(v.type === 'truck' ? 23 : 99, lerp(33, 17, sm(40, 160, v.dist))) * (0.72 + 0.28 * v.hp / (v.hp0 || 100)) * clamp(1.15 - bend * 0.8, 0.4, 1);
    let th = v.v > vm + 2 ? -0.6 : 1, st = clamp(-al * 2.4, -1, 1); if (v.rev > 0) { v.rev -= dt; th = -1; st = -st; } else if (Math.abs(v.v) < 1.2) { if ((v.stuck += dt) > 1) { v.stuck = 0; v.rev = 1; } } else v.stuck = 0;
    this.power(v, st, th, Math.max(vm, 8), dt); v.s += Math.max(0, v.v) * Math.max(0.2, Math.cos(al)) * dt;
  }
  loose(v, dt) {
    if (!v.air) { const s = Math.hypot(v.vx, v.vz), k = Math.max(0, 1 - 7.5 * dt / Math.max(0.1, s)); v.vx *= k; v.vz *= k; v.yr *= Math.exp(-1.8 * dt); if (s < 1.2) v.calm += dt; }
    v.x += v.vx * dt; v.z += v.vz * dt; v.yaw += v.yr * dt; v.v = 0; this.settle(v, dt); this.statics(v);
    if (v.mode === 'loose' && v.calm > 1.1) { v.rollX = 0; v.rollV = 0; const b = v.back; v.back = null; if (b === 'flee') { v.mode = 'flee'; this.join(v, v.x, v.z); } else if (b === 'rage' && v.rageT > 0) v.mode = 'rage'; else if (v.angry && v.rageT > 0) v.mode = 'rage'; else if (this.join(v, v.x, v.z)) { v.mode = 'drive'; v.v = 0; } else v.mode = 'dead'; }
  }
  settle(v, dt) {              // vertical motion, pitch and roll
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), g = groundH(v.x, v.z, v.y + 0.4), e = v.hl * 0.6;
    if (v.air || v.y > g + 0.7) { v.air = true; v.vy -= 15 * dt; v.y += v.vy * dt; v.rollX += v.rollV * dt; if (v.y <= g) { v.y = g; v.air = false; if (v.vy < -5) this.ev.thud(v, -v.vy); v.vy = 0; v.rollX = Math.round(v.rollX / Math.PI) * Math.PI; v.rollV = 0; v.yr *= 0.4; } } else { v.y = g; v.vy = 0; }
    if (g < -1 && v.y < 0) { if (v.mode !== 'dead') { this.ev.sunk(v, v.mode); v.mode = 'dead'; v.mark.visible = false; v.deadT = 3; } }
    if (!v.air && v.dist < 200) { const p = Math.atan((groundH(v.x + fx * e, v.z + fz * e, v.y + 1) - groundH(v.x - fx * e, v.z - fz * e, v.y + 1)) / (2 * e)), r = Math.atan((terrainH(v.x - fz * 0.8, v.z + fx * 0.8) - terrainH(v.x + fz * 0.8, v.z - fx * 0.8)) / 1.6); v.pitch = damp(v.pitch, p, 12, dt); v.roll = damp(v.roll, r, 12, dt); }
  }
  statics(v) {
    setBox(A, v); const fix = (r, soft) => { if (!r) return; v.x += r.nx * r.d; v.z += r.nz * r.d; A.x = v.x; A.z = v.z; const vn = v.vx * r.nx + v.vz * r.nz; if (vn >= 0) return; v.vx -= r.nx * vn * 1.25; v.vz -= r.nz * vn * 1.25; v.yr += clamp(((r.pz - v.z) * r.nx - (r.px - v.x) * r.nz) * -vn * 0.08, -1.5, 1.5); if (-vn > 6 && v.hitT <= 0) { v.hitT = 0.4; this.strike(v, r.px, r.pz, r.nx, r.nz, 0, (-vn - 4) * 1.5); this.ev.thud(v, -vn); } };
    nearStatics(v.x, v.z, v.hl + 3, (b) => { if (b.y1 > v.y + 0.4) fix(obb(A, b)); }, (c) => { if (c.y1 > v.y + 0.4) fix(obbCircle(A, c)); });
  }
  pairs(pl) {
    const L = this.list;
    for (let i = 0; i < L.length; i++) {
      const a = L[i]; if (!a.on) continue;
      if (a.dist < a.hl + 5 && Math.abs(a.y - pl.y) < (a.info.h || 1.5)) this.vsPlayer(a, pl);
      for (let j = i + 1; j < L.length; j++) {
        const b = L[j]; if (!b.on || (a.net && b.net) || Math.abs(a.x - b.x) > a.hl + b.hl || Math.abs(a.z - b.z) > a.hl + b.hl || Math.abs(a.y - b.y) > 2) continue; const r = obb(setBox(A, a), setBox(B, b)); if (!r) continue;
        const k = a.net ? 0 : b.net ? 1 : b.m / (a.m + b.m), nx = r.nx, nz = r.nz, px = r.px, pz = r.pz; a.x += nx * r.d * k; a.z += nz * r.d * k; b.x -= nx * r.d * (1 - k); b.z -= nz * r.d * (1 - k);
        const vn = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz; if (vn >= -0.3) continue; const J = -1.3 * vn / (1 / a.m + 1 / b.m), d = Math.max(0, -vn - 4) * 2; if (-vn > 5 && a.hitT <= 0) { a.hitT = b.hitT = 0.3; this.ev.thud(a, -vn); if (!a.net) this.strike(a, px, pz, nx, nz, J / a.m, d / a.m); if (!b.net) this.strike(b, px, pz, -nx, -nz, J / b.m, d / b.m); } else for (const [q, s] of [[a, 1], [b, -1]]) { if (q.net) continue; if (q.mode === 'drive') q.v = Math.max(0, q.v * 0.9); else { q.vx += nx * s * J / q.m; q.vz += nz * s * J / q.m; } }
      }
    }
  }
  vsPlayer(v, pl) {
    const r = obb(pl.boxNow(), setBox(B, v)); if (!r) return; const nx = r.nx, nz = r.nz, px = r.px, pz = r.pz, k = v.net ? 1 : v.m / (v.m + pl.m); pl.x += nx * r.d * k; pl.z += nz * r.d * k; v.x -= nx * r.d * (1 - k); v.z -= nz * r.d * (1 - k);
    const vn = (pl.vx - v.vx) * nx + (pl.vz - v.vz) * nz; if (vn >= -0.2) return; const imp = -vn, J = 1.25 * imp / (1 / pl.m + 1 / v.m);
    pl.vx += nx * J / pl.m; pl.vz += nz * J / pl.m; pl.yr += clamp(((pz - pl.z) * nx - (px - pl.x) * nz) * J / pl.m * 0.09, -2.4, 2.4);
    // who rammed whom: the front of a car takes less than a flank does, and nitro turns yours into a battering ram
    const fr = -(nx * -Math.sin(pl.yaw) + nz * -Math.cos(pl.yaw)), ram = pl.nitroOn && fr > 0.5, own = pl.vx * -nx + pl.vz * -nz;
    pl.hit(px, pz, nx, nz, imp, (ram ? 0.25 : fr > 0.6 ? 0.55 : 0.85) * clamp(v.m, 0.8, 1.9) * (v.hitT > 0 ? 0.3 : 1), 'car'); pl.ev.spark(px, pz, imp);
    if (v.hitT <= 0 || imp > 6) { const first = v.hitT <= 0; v.hitT = 0.25; this.strike(v, px, pz, -nx, -nz, J / v.m, Math.max(0, imp - 3) * (ram ? 5.5 : 3) / Math.sqrt(v.m), ram && imp > 9 ? 3.5 / v.m + 1 : 0); if (first) this.ev.bump(v, imp, own + 1 > 0 && fr > 0.2, ram); }
    else if (v.mode !== 'drive' && !v.net) { v.vx -= nx * J / v.m; v.vz -= nz * J / v.m; }
  }

  // ---------- cars that belong to other players ----------
  // Each player runs the traffic around their own car and shows it to the others.
  pack(others) { const o = []; if (others.length) for (const v of this.list) if (v.on && !v.net && others.some((p) => Math.hypot(p.x - v.x, p.z - v.z) < 520 || v.mode === 'flee')) o.push([v.i, v.gen, TYPES.indexOf(v.type), v.color0.getHex(), MODES.indexOf(v.mode), r2(v.x), r2(v.y), r2(v.z), r2(wrap(v.yaw)), r2(v.vx), r2(v.vy), r2(v.vz), r2(v.pitch), r2(v.roll), r2(v.rollX), Math.round(v.hp), v.angry ? 1 : 0, v.brakeOn ? 1 : 0, r2(v.yr)]); return o; }
  unpack(owner, L) {
    for (const s of L) {
      if (!Array.isArray(s) || s.length < 19 || !TYPES[s[2]] || !MODES[s[4]]) continue; let v = this.list.find((q) => q.net && q.on && q.owner === owner && q.oid === s[0]), mode = MODES[s[4]];
      if (v && v.ogen !== s[1]) { this.off(v); v = null; } if (!v) { v = this.list.find((q) => q.net && !q.on); if (!v) continue; this.place(v, TYPES[s[2]], s[5], s[7], s[8], mode); v.owner = owner; v.oid = s[0]; v.ogen = s[1]; v.color0.setHex(s[3] & 0xffffff); v.y = s[6]; v.was = mode; v.mark.material.map = this.tex[mode === 'flee' ? 1 : 0]; }
      if (mode === 'dead' && v.mode !== 'dead') { v.mats[0].color.copy(v.color0).multiplyScalar(0.25); this.ev.netDead(v); } if (mode === 'rage' && v.mode !== 'rage') v.mark.material.map = this.tex[0];
      v.mode = mode; v.tx = s[5]; v.ty = s[6]; v.tz = s[7]; v.tyaw = s[8]; v.vx = s[9]; v.vy = s[10]; v.vz = s[11]; v.tp = s[12]; v.tr = s[13]; v.rollX = s[14]; v.hp = s[15]; v.angry = s[16]; v.brakeOn = !!s[17]; v.yr = s[18]; v.v = Math.hypot(v.vx, v.vz); v.age = 0;
    }
  }
  ghost(v, dt) { v.age += dt; if (v.age > 1.6) { this.off(v); return; } const a = Math.min(0.4, v.age + 0.05), k = 1 - Math.exp(-13 * dt); v.x += (v.tx + v.vx * a - v.x) * k; v.z += (v.tz + v.vz * a - v.z) * k; v.y += (v.ty + v.vy * a - v.y) * k; v.yaw += wrap(v.tyaw + v.yr * a - v.yaw) * k; v.pitch += (v.tp - v.pitch) * k; v.roll += (v.tr - v.roll) * k; }
  forget(owner) { for (const v of this.list) if (v.net && v.on && v.owner === owner) this.off(v); for (const v of this.list) if (v.tgt === owner) v.tgt = 0; }
  bend(v, px, pz, nx, nz, dmg) { if (!v.own) { v.own = v.info.geo.clone(); v.mesh.geometry = v.own; } const c = Math.cos(v.yaw), s = Math.sin(v.yaw), ex = px - v.x, ez = pz - v.z; dent(v.own, clamp(ex * c - ez * s, -v.hw, v.hw), 0.7, clamp(ex * s + ez * c, -v.hl, v.hl), nx * c - nz * s, nx * s + nz * c, clamp(0.08 + dmg * 0.008, 0.08, 0.45), clamp(0.7 + dmg * 0.012, 0.7, 1.4), v.i); }

  // ---------- drawing ----------
  sync(dt, night, time) {
    for (const v of this.list) {
      if (!v.on) continue; const m = v.mesh, up = Math.abs(Math.sin(v.rollX / 2)) * (v.info.h || 1.4) * 0.92; m.position.set(v.x, v.y + up, v.z); m.rotation.set(v.pitch, v.yaw, v.roll + v.rollX);
      const dead = v.mode === 'dead', rage = v.mode === 'rage' || (v.mode === 'loose' && v.angry), fl = rage && (time * 5 + v.i) % 1 < 0.5; v.mats[4].emissiveIntensity = dead ? 0 : v.brakeOn ? 6 : 0.7 + night * 1.6; const hz = (time * 2.6) % 1 < 0.5 && v.mode === 'loose' && !rage ? 6 : 0; v.mats[6].emissiveIntensity = v.mats[7].emissiveIntensity = hz;
      if (rage) v.mats[0].color.copy(v.color0).lerp(RED, 0.35 + 0.35 * Math.sin(time * 7)); else if (!dead) v.mats[0].color.copy(v.color0);
      v.mark.visible = !dead && (rage || v.mode === 'flee'); if (v.mark.visible) { const s = clamp(v.dist * 0.035, 1.1, 5) * (rage ? 1 + 0.12 * Math.sin(time * 12) : 1); v.mark.scale.set(s, s, 1); v.mark.position.set(v.x, v.y + (v.info.h || 1.5) + 0.8 + s * 0.5, v.z); }
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw), G = this.g0 + v.i * 4, hk = dead ? 0 : 1.3 * night + (fl ? 1.6 : 0), tk = dead ? 0 : v.brakeOn ? 0.55 : 0.32 * night;
      for (let q = 0; q < 2; q++) { const o = (q ? 1 : -1) * v.info.lx; this.glow.set(G + q, v.x + c * o - s * v.hl, v.y + v.info.headY, v.z - s * o - c * v.hl, hk, 0.93 * hk, 0.8 * hk, 1.5); this.glow.set(G + 2 + q, v.x + c * o + s * v.hl, v.y + v.info.tailY, v.z - s * o + c * v.hl, tk, 0.07 * tk, 0.02 * tk, 1.1); }
    }
  }
}
const RED = new THREE.Color(0xff1000);
