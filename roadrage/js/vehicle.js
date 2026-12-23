// The player's car: free-driving physics in world space, collisions, dents, flight, boxing glove.
import * as THREE from './three.module.min.js';
import { clamp, lerp, sm, damp, hash, mergeGeoms, mat4, col } from './util.js';
import { terrainH, groundH, surfaceAt, nearStatics } from './island.js';
import { buildPlayerCar, disposeCar } from './cars.js';

// Overlap of two oriented boxes { x, z, c, s, hx, hz } (local x = (c,-s), local z = (s,c)).
// Returns the push-out direction for a, or null.
const out = { nx: 0, nz: 0, d: 0, px: 0, pz: 0 };
export function obb(a, b) {
  const dx = a.x - b.x, dz = a.z - b.z; let best = 1e9, bx = 0, bz = 0;
  const ax = [[a.c, -a.s], [a.s, a.c], [b.c, -b.s], [b.s, b.c]];
  for (let i = 0; i < 4; i++) {
    const [x, z] = ax[i], ra = a.hx * Math.abs(a.c * x - a.s * z) + a.hz * Math.abs(a.s * x + a.c * z), rb = b.hx * Math.abs(b.c * x - b.s * z) + b.hz * Math.abs(b.s * x + b.c * z);
    const p = dx * x + dz * z, o = ra + rb - Math.abs(p); if (o <= 0) return null;
    if (o < best) { best = o; const s = p < 0 ? -1 : 1; bx = x * s; bz = z * s; }
  }
  out.nx = bx; out.nz = bz; out.d = best;
  // contact point: mean of corners inside the other box
  let n = 0, sx = 0, sz = 0;
  for (const [p, q] of [[a, b], [b, a]]) for (const i of [-1, 1]) for (const j of [-1, 1]) { const x = p.x + p.c * i * p.hx + p.s * j * p.hz, z = p.z - p.s * i * p.hx + p.c * j * p.hz, ex = x - q.x, ez = z - q.z; if (Math.abs(ex * q.c - ez * q.s) <= q.hx + 0.05 && Math.abs(ex * q.s + ez * q.c) <= q.hz + 0.05) { sx += x; sz += z; n++; } }
  if (n) { out.px = sx / n; out.pz = sz / n; } else { out.px = (a.x + b.x) / 2; out.pz = (a.z + b.z) / 2; }
  return out;
}
export function obbCircle(a, c) {
  const dx = c.x - a.x, dz = c.z - a.z, lx = dx * a.c - dz * a.s, lz = dx * a.s + dz * a.c, qx = clamp(lx, -a.hx, a.hx), qz = clamp(lz, -a.hz, a.hz); let ex = qx - lx, ez = qz - lz, d = Math.hypot(ex, ez);
  if (d >= c.r) return null;
  if (d < 1e-5) { const ox = a.hx - Math.abs(lx), oz = a.hz - Math.abs(lz); if (ox < oz) { ex = -Math.sign(lx) || 1; ez = 0; d = -ox; } else { ex = 0; ez = -Math.sign(lz) || 1; d = -oz; } } else { ex /= d; ez /= d; }
  out.nx = ex * a.c + ez * a.s; out.nz = -ex * a.s + ez * a.c; out.d = c.r - d; out.px = a.x + qx * a.c + qz * a.s; out.pz = a.z - qx * a.s + qz * a.c;
  return out;
}

// Push the vertices around a local point inwards. Works on any car body geometry.
const _n = new THREE.Vector3();
export function dent(geo, lx, ly, lz, dx, dz, depth, rad, seed = 0) {
  const P = geo.attributes.position, A = P.array; let hit = false;
  for (let i = 0; i < P.count; i++) {
    const o = i * 3, x = A[o] - lx, y = (A[o + 1] - ly) * 0.8, z = A[o + 2] - lz, d2 = x * x + y * y + z * z; if (d2 > rad * rad) continue;
    const k = 1 - Math.sqrt(d2) / rad, w = k * k * (3 - 2 * k), h = hash(Math.round(A[o] * 9) * 73 + Math.round(A[o + 1] * 9) * 179 + Math.round(A[o + 2] * 9) * 283 + seed), q = depth * w * (0.55 + 0.9 * h);
    A[o] += dx * q + (h - 0.5) * 0.1 * w * Math.min(1, depth * 4); A[o + 1] += (hash(i * 13 + seed) - 0.45) * 0.42 * q; A[o + 2] += dz * q; hit = true;
  }
  if (hit) { P.needsUpdate = true; geo.computeVertexNormals(); }
  return hit;
}

// grip, rolling drag, top speed factor
const SURF = [[1, 0.35, 1], [0.8, 0.7, 0.88], [0.72, 1.3, 0.72], [0.6, 2.4, 0.55], [0.5, 7, 0.22], [0.75, 1.2, 0.72]];
const GEARS = [0.17, 0.3, 0.45, 0.62, 0.8, 1.05];
const ARMOR = { vega: 1, kaster: 1.25, skadi: 0.9, bore: 1.05, fenrir: 1.2 };
const box = { x: 0, z: 0, c: 1, s: 0, hx: 0.95, hz: 2.25 };

export class Player {
  constructor(scene, wingGeo, wingMat, ev) {
    this.scene = scene; this.ev = ev; this.wingGeo = wingGeo; this.wingMat = wingMat; this.key = ''; this.car = null; this.m = 1.2;
    this.glove = this.makeGlove(); this.reset(0, 0, 0);
  }
  reset(x, z, yaw) {
    Object.assign(this, { x, z, y: groundH(x, z, 999), yaw, vx: 0, vy: 0, vz: 0, yr: 0, steer: 0, pitch: 0, roll: 0, grounded: true, airT: 0, fly: false, fuel: 1, fp: 0, bank: 0, nitro: 0.4, nitroOn: false, vf: 0, vl: 0, acc: 0, slip: 0, scrape: 0, gear: 0, rpm: 1000, shiftT: 0, surf: 0, st: 0, gas: 0, brake: 0, hand: 0, inv: 0, wing: 0, bp: 0, br: 0, punchT: 9, punchCd: 0, punchDir: 0, punchLen: 3, mis: 0, flyLock: 0, dead: false, tumble: 0, rollX: 0, slide: 0, sd: 1 });
  }
  get speed() { return Math.hypot(this.vx, this.vz); }

  // ---------- bodywork ----------
  setCar(spec, idx, paint, rim, rimHex, key) {
    if (this.key === key) return; this.key = key;
    if (this.car) { this.scene.remove(this.car.group); this.car.body.remove(this.glove); disposeCar(this.car); }
    const c = this.car = buildPlayerCar(spec, paint, rim, rimHex); c.idx = idx; c.group.rotation.order = 'YXZ'; this.scene.add(c.group);
    c.wings = new THREE.Mesh(this.wingGeo, this.wingMat); c.wings.castShadow = true; c.wings.visible = false; c.body.add(c.wings);
    c.parts = []; c.body.traverse((o) => { if (o.isMesh && o !== c.shell && o !== c.cabin && o !== c.wings && !c.flames.includes(o) && o.parent === c.body) c.parts.push({ o, p: o.position.clone(), r: o.rotation.clone() }); });
    for (const g of [c.shell.geometry, c.cabin.geometry]) { g.userData.p0 = g.attributes.position.array.slice(); g.userData.n0 = g.attributes.normal.array.slice(); }
    c.wheelBase = c.wheels.map((w) => w.base.clone()); this.glove.position.set(0, spec.top[3][1] + spec.cabH - 0.06, 0.25); c.body.add(this.glove);
    this.hl = c.len / 2; this.hw = c.width / 2; this.st0 = spec.stats; this.armor = ARMOR[spec.id] || 1; this.repair();
  }
  repair() {
    this.hp = 100; this.d = { f: 0, b: 0, l: 0, r: 0 }; this.pull = 0; this.bias = Math.random() < 0.5 ? -1 : 1; const c = this.car; if (!c) return;
    for (const g of [c.shell.geometry, c.cabin.geometry]) { g.attributes.position.array.set(g.userData.p0); g.attributes.normal.array.set(g.userData.n0); g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true; }
    for (const q of c.parts) { q.o.position.copy(q.p); q.o.rotation.copy(q.r); q.o.visible = true; }
    c.wheels.forEach((w, i) => { w.base.copy(c.wheelBase[i]); w.hub.position.copy(w.base); w.camber = 0; }); c.mats.paint.roughness = 0.3; c.mats.paint.clearcoat = 1; c.mats.paint.metalness = 0.78; this.lost = 0;
  }
  // World-space hit: point, direction the force pushes the car, impact speed (m/s), damage scale.
  hit(px, pz, nx, nz, imp, k = 1, kind = '') {
    if (this.inv > 0 || this.dead) return 0;
    const dmg = Math.max(0, imp - 3.2) * 1.35 * k / this.armor; if (dmg <= 0.2) return 0;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), ex = px - this.x, ez = pz - this.z, lx = clamp(ex * c - ez * s, -this.hw, this.hw), lz = clamp(ex * s + ez * c, -this.hl, this.hl), dx = nx * c - nz * s, dz = nx * s + nz * c;
    const zone = lz < -this.hl * 0.5 ? 'f' : lz > this.hl * 0.5 ? 'b' : lx < 0 ? 'l' : 'r', depth = clamp(0.05 + dmg * 0.012, 0.05, 0.42), rad = clamp(0.55 + dmg * 0.022, 0.6, 1.35);
    this.hp = Math.max(0, this.hp - dmg); this.d[zone] = Math.min(1, this.d[zone] + dmg / 42); if (zone === 'f' || zone === 'b') this.d[lx < 0 ? 'l' : 'r'] = Math.min(1, this.d[lx < 0 ? 'l' : 'r'] + dmg / 130);
    const h = [lx, kind === 'land' ? 0.3 : 0.6, lz, dx, dz, depth, rad, dmg, Math.floor(imp * 7)]; this.crumple(h); this.ev.dent(h);
    this.wear(); if (this.car.wingMesh && this.car.wingMesh.visible && this.d.b > 0.6) { this.car.wingMesh.visible = false; this.ev.part(); }
    this.ev.hit(dmg, imp, px, pz, zone); if (this.hp <= 0 && !this.dead) { this.dead = true; this.fly = false; this.ev.wreck(); }
    return dmg;
  }
  // Bends the bodywork; also used for the dents of other players.
  crumple([lx, ly, lz, dx, dz, depth, rad, dmg, seed]) {
    const car = this.car; dent(car.shell.geometry, lx, ly, lz, dx, dz, depth, rad, seed); if (dmg > 14) dent(car.cabin.geometry, lx, 1.0, lz * 0.8, dx, dz, depth * 0.6, rad, 5);
    for (const q of car.parts) { const w = clamp(1 - Math.hypot(q.o.position.x - lx, q.o.position.z - lz) / (rad * 1.2), 0, 1); if (!w || q.o.position.lengthSq() < 1e-6) continue; q.o.position.x += dx * depth * w; q.o.position.z += dz * depth * w; q.o.position.y -= depth * w * 0.15; q.o.rotation.z += (Math.random() - 0.5) * w * depth * 2; q.o.rotation.x += (Math.random() - 0.5) * w * depth; }
    for (const w of car.wheels) { const near = clamp(1 - Math.hypot(w.base.x - lx, w.base.z - lz) / 1.4, 0, 1); w.camber = clamp((w.camber || 0) + near * depth * 0.9, 0, 0.34); }
  }
  wear() {
    const car = this.car, tot = 1 - this.hp / 100; car.mats.paint.roughness = 0.3 + tot * 0.4; car.mats.paint.clearcoat = 1 - tot * 0.75;
    for (const [i, z] of [[0, 'l'], [1, 'r']]) if (car.heads[i] && this.d.f > 0.55 && this.d[z] > 0.22) car.heads[i].visible = false;
  }
  // How the car behaves with its current damage.
  perf() { const d = this.d; return { pow: 1 - 0.42 * d.f - 0.1 * (1 - this.hp / 100), top: 1 - 0.34 * d.f, brake: 1 - 0.5 * d.b, grip: 1 - 0.16 * Math.max(d.l, d.r) - 0.1 * d.b, pull: (d.r - d.l) * 0.13 + d.f * 0.045 * this.bias }; }

  // ---------- physics ----------
  step(dt, inp) {
    const F = this.perf(), st = this.st0, c0 = Math.cos(this.yaw), s0 = Math.sin(this.yaw), fx = -s0, fz = -c0, rx = c0, rz = -s0;
    this.inv = Math.max(0, this.inv - dt); this.scrape = Math.max(0, this.scrape - dt * 6); this.punchT += dt; this.punchCd = Math.max(0, this.punchCd - dt);
    let vf = this.vx * fx + this.vz * fz, vl = this.vx * rx + this.vz * rz;
    const dead = this.dead, gas = dead ? 0 : inp.gas, brake = dead ? 0 : inp.brake, hand = dead ? 1 : inp.hand; this.gas = gas; this.brake = brake; this.hand = hand;
    this.steer = inp.analog ? damp(this.steer, inp.steer, 15, dt) : this.steer + clamp(inp.steer - this.steer, -(inp.steer * this.steer <= 0 ? 9 : 5) * dt, (inp.steer * this.steer <= 0 ? 9 : 5) * dt);
    this.nitroOn = !dead && inp.nitro > 0 && this.nitro > 0.01; if (this.nitroOn) this.nitro = Math.max(0, this.nitro - dt * 0.24 / st.nitro);
    if (--this.st <= 0) { this.st = 6; this.surf = this.fly || !this.grounded ? 0 : surfaceAt(this.x, this.z, terrainH(this.x, this.z)); }
    const S = SURF[this.surf], vTop = st.top * 0.7 / 3.6 * F.top;
    // engine and gearbox
    const vm = vTop * S[2] * (this.nitroOn ? 1.28 : 1), av = Math.abs(vf), vg = GEARS[this.gear] * vTop;
    this.rpm = damp(this.rpm, this.fly || !this.grounded ? (gas ? 7200 : 3200) : clamp(av / vg * 8200, 950 + gas * 700, 8700), 14, dt);
    if (this.shiftT > 0) this.shiftT -= dt; else if (this.gear < 5 && av > vg * 0.97 && gas) { this.gear++; this.shiftT = 0.13; this.ev.shift(true, gas); } else if (this.gear > 0 && av < GEARS[this.gear - 1] * vTop * 0.7) { this.gear--; this.shiftT = 0.05; this.ev.shift(false, gas); }
    if (this.fly) { this.stepFly(dt, inp, gas, fx, fz); this.collide(dt); return; }

    const gy = groundH(this.x, this.z, this.y), e = 1.3, hF = groundH(this.x + fx * e, this.z + fz * e, this.y + 0.3), hB = groundH(this.x - fx * e, this.z - fz * e, this.y + 0.3), hR = groundH(this.x + rx * 0.8, this.z + rz * 0.8, this.y + 0.3), hL = groundH(this.x - rx * 0.8, this.z - rz * 0.8, this.y + 0.3);
    let up = (hF - gy) / e; const dn = (gy - hB) / e; if (up < dn - 0.55) up = dn;      // the lip of a ramp: keep its slope, do not dive off the edge
    const sf = clamp((up + dn) / 2, -1.4, 1.4), sl = clamp((hR - hL) / 1.6, -1.4, 1.4), gvy = vf * sf + vl * sl;
    if (this.grounded) {
      const trac = clamp(1.5 - Math.abs(sf) * 1.15, 0.12, 1) * lerp(1, S[0], 0.55);
      if (this.mis > 0) this.mis -= dt; else if (this.d.f > 0.45 && gas > 0.3 && Math.random() < dt * this.d.f * 1.3) { this.mis = 0.1 + Math.random() * 0.22; this.ev.misfire(); }
      // the brake works like a handbrake at speed: the harder you steer, the more the rear lets go
      const spd = Math.hypot(vf, vl), turn = Math.max(Math.abs(this.steer), Math.abs(vl) * 0.12), spun = this.slide > 0.25;
      // sd: which way the car was going when it let go. A slide that began forwards keeps turning past 90 degrees, so braking and steering spins it right round;
      // reversing fast, then steering and hitting the gas does the same from the other direction.
      if (this.slide < 0.15) this.sd = vf >= -0.5 ? 1 : -1;
      const st1 = Math.abs(this.steer), wheel = sm(0.03, 0.28, turn), keep = spun ? sm(0.6, 2.2, spd) : 0; let slT = hand;
      if (this.sd > 0 && (vf > 0 || spun)) slT = Math.max(slT, brake * wheel * Math.max(keep, sm(3.5, 8, spd)), vf > 0 ? 0.42 * gas * sm(0.5, 0.95, st1) * sm(7, 14, av) : 0);
      else if (this.sd < 0 && vf < 5) slT = Math.max(slT, gas * sm(0.15, 0.5, st1) * Math.max(spun ? sm(2, 4, spd) : 0, sm(7, 11, -vf)));
      const slide = this.slide = damp(this.slide, slT, slT > this.slide ? 14 : 3.2, dt);      // lets go fast, bites again gradually
      let a = 0; const want = Math.max(gas, this.nitroOn ? 1 : 0);
      if (want > 0) a += st.acc * 1.45 * F.pow * want * trac * (this.nitroOn ? 1.75 : 1) * (this.mis > 0 ? 0 : 1) * (vf < 0 ? 1.6 : Math.max(-0.3, 1 - Math.pow(vf / vm, 2.4))) * (this.shiftT > 0 ? 0.3 : 1) * (this.sd < 0 && vf < 2 ? 1 - 0.85 * slide : 1);
      if (brake > 0) { if (vf > 0.6 || (slide > 0.3 && this.sd > 0 && spd > 1.2)) a -= Math.sign(vf) * lerp(15.5, 3, slide) * F.brake * brake * (0.45 + 0.55 * S[0]); else a -= vf > -20.9 * F.top * S[2] ? 11.5 * brake * F.pow * trac * Math.max(0.12, 1 + vf / 24) : 0; }
      if (vf > vm) a -= (vf - vm) * 0.9;
      a -= Math.sign(vf) * Math.min(Math.abs(vf) / dt, (want ? 0.35 : 1) * S[1] + 0.0006 * vf * vf + (hand ? 6.5 : 0) + (this.surf === 4 ? av * 0.5 : 0));
      a -= 9.81 * sf / Math.hypot(1, sf) * 0.85;
      this.acc = damp(this.acc, a, 10, dt); vf += a * dt;
      // steering: yaw rate towards what the front wheels ask for, limited by grip
      const grip = 16.2 * st.grip * F.grip * S[0] * (1 + 0.38 * sm(16, 46, av)), delta = clamp(this.steer + F.pull * sm(2, 14, av) + (this.d.f > 0.6 ? Math.sin(this.x * 0.7 + this.z * 0.7) * 0.03 : 0), -1, 1) * lerp(0.68, 0.12, sm(4, 48, av));
      let yrT = -vf * Math.tan(delta) / 2.65; const lim = grip * 1.05 / Math.max(3, av); yrT = clamp(yrT, -lim, lim) * (av > 4 ? lerp(1, 1.85, slide) : 1);
      const spin = -clamp(this.steer * 1.25, -1, 1) * this.sd * 3.3 * sm(0.3, 3, spd); if (av > 1 || spd > 0.8) yrT = lerp(yrT, spin, slide * slide);
      this.yr = damp(this.yr, yrT, lerp(9.5, 5.5, slide), dt);
      const latG = lerp(1, 0.17, slide) * grip * 1.18, k = clamp(-vl * 11, -latG, latG); vl += (k - 9.81 * sl / Math.hypot(1, sl) * (Math.abs(sl) > 0.45 ? 0.9 : 0.1)) * dt;
      this.slip = Math.max(0, Math.abs(vl) - 0.9) + (brake > 0.8 && av > 14 && this.surf < 2 ? 1 : 0);
      this.vx = fx * vf + rx * vl; this.vz = fz * vf + rz * vl;
      if (slide > 0.05 && spd > 0.5 && brake > 0) { const q = Math.max(0, 1 - 6.2 * F.brake * brake * slide * dt / spd); this.vx *= q; this.vz *= q; }
      if (Math.abs(vl) > 3) { const q = 1 - Math.min(0.02, Math.abs(vl) * 0.05 * dt) * (1 - 0.6 * slide); this.vx *= q; this.vz *= q; }
    } else { this.yr = damp(this.yr, -this.steer * 0.9, 1.2, dt); this.slip = 0; this.acc = damp(this.acc, 0, 6, dt); this.airT += dt; }
    this.vf = vf; this.vl = vl;
    this.x += this.vx * dt; this.z += this.vz * dt; this.yaw += this.yr * dt;
    // vertical: follow the ground, leave it over crests and ramps
    this.vy -= (this.grounded ? 9.81 : 13) * dt; this.y += this.vy * dt;
    const g2 = groundH(this.x, this.z, this.y + 0.2), was = this.grounded;
    if (this.y <= g2 + (was && this.vy - gvy < 2.2 ? 0.16 : 0)) {
      const impV = gvy - this.vy; this.y = g2; if (!was) { this.ev.land(this.airT, impV); if (impV > 13) this.hit(this.x + fx, this.z + fz, -fx, -fz, 3.2 + (impV - 13) * 0.9, 1, 'land'); this.airT = 0; }
      this.vy = clamp(gvy, -30, 40); this.grounded = true;
      const pT = Math.atan(sf), rT = Math.atan(sl); this.pitch = damp(this.pitch, pT, was ? 16 : 9, dt); this.roll = damp(this.roll, rT, was ? 14 : 9, dt); this.rollX = damp(this.rollX, Math.round(this.rollX / 6.2832) * 6.2832, 9, dt);
    } else { if (was) this.airT = 0; this.grounded = false; this.pitch = damp(this.pitch, clamp(Math.atan2(this.vy, Math.max(8, av)) * 0.7, -0.6, 0.6), 1.8, dt); this.roll = damp(this.roll, 0, 1, dt); if (this.dead) this.rollX += this.tumble * dt; }
    if (terrainH(this.x, this.z) < -1.1 && this.y < -0.6 && !this.dead) this.ev.water();
    this.collide(dt);
  }
  // Take-off and landing are the player's call; the wings give lift only while there is fuel.
  toggleFly() {
    if (this.dead) return ''; if (this.fly) { this.fly = false; this.grounded = false; this.airT = 0; return 'off'; }
    if (this.fuel < 0.25) return 'fuel'; if (this.speed < 19) return 'slow';
    this.fly = true; this.flyLock = 1.1; this.fp = 0.12; this.y += 0.3; this.grounded = false; this.airT = 0; return 'on';
  }
  stepFly(dt, inp, gas, fx, fz) {
    const st = this.st0; let v = Math.max(5, Math.hypot(this.vx, this.vy, this.vz)); this.fuel = Math.max(0, this.fuel - dt / 14); this.flyLock -= dt;
    const dry = this.fuel <= 0, stall = v < 15, vm = 56 * (this.nitroOn ? 1.3 : 1) * (1 - 0.25 * this.d.f);
    let pT = this.flyLock > 0 ? 0.3 : inp.pitch * 0.55; if (dry) pT = Math.min(pT, -0.16); if (stall) pT = -0.4; if (this.y > 260) pT = Math.min(pT, (290 - this.y) * 0.01);
    this.fp = damp(this.fp, pT, 3.2, dt);
    v += (dry ? -0.5 : (gas || this.flyLock > 0 ? st.acc * 0.8 : -1.2) * (this.nitroOn ? 1.7 : 1) * Math.max(-1, 1 - v / vm)) * dt - this.brake * 9 * dt - 6 * Math.sin(this.fp) * dt;
    this.yr = damp(this.yr, -clamp(this.steer + (this.d.r - this.d.l) * 0.15, -1, 1) * 1.15, 4, dt); this.yaw += this.yr * dt; this.bank = damp(this.bank, -this.yr * 0.6, 5, dt);
    const c = Math.cos(this.fp), hx = -Math.sin(this.yaw), hz = -Math.cos(this.yaw); this.vx = damp(this.vx, hx * v * c, 4.5, dt); this.vz = damp(this.vz, hz * v * c, 4.5, dt); this.vy = Math.sin(this.fp) * v;
    this.x += this.vx * dt; this.z += this.vz * dt; this.y += this.vy * dt; this.vf = v; this.vl = 0; this.slip = 0; this.airT += dt; this.acc = damp(this.acc, 0, 5, dt);
    const g = Math.max(groundH(this.x, this.z, this.y + 0.3), -0.4), up = (groundH(this.x + fx * 2, this.z + fz * 2, this.y + 0.5) - groundH(this.x - fx * 2, this.z - fz * 2, this.y + 0.5)) / 4;
    if (this.y <= g && this.flyLock < 0.6) {
      if (g <= -0.3) { this.fly = false; this.ev.water(); return; }
      const imp = Math.max(0, up * v * c - this.vy); this.y = g; this.fly = false; this.grounded = true; this.ev.land(this.airT, imp, true); this.airT = 0; if (imp > 9) this.hit(this.x + fx * 2, this.z + fz * 2, -fx, -fz, 3 + (imp - 9) * 1.1, 1, 'land'); this.vy = up * v; const q = imp > 9 ? 0.75 : 1; this.vx *= q; this.vz *= q; this.fp = 0;
    } else if (this.y < g) this.y = g;
  }
  collide(dt) {
    box.x = this.x; box.z = this.z; box.c = Math.cos(this.yaw); box.s = Math.sin(this.yaw); box.hx = this.hw - 0.04; box.hz = this.hl - 0.04;
    const fix = (r, soft) => {
      if (!r) return; this.x += r.nx * r.d; this.z += r.nz * r.d; box.x = this.x; box.z = this.z;
      const ox = r.px - this.x, oz = r.pz - this.z, vn = this.vx * r.nx + this.vz * r.nz; if (vn >= 0) return;
      const e = soft ? 0.1 : 0.22, j = -(1 + e) * vn; this.vx += r.nx * j; this.vz += r.nz * j; const tx = -r.nz, tz = r.nx, vt = this.vx * tx + this.vz * tz, fr = clamp(-vt, -0.16 * j, 0.16 * j); this.vx += tx * fr; this.vz += tz * fr;
      this.yr += clamp((oz * r.nx - ox * r.nz) * j * 0.09, -2.2, 2.2); const imp = -vn;
      if (imp > 1.2) this.hit(r.px, r.pz, r.nx, r.nz, imp, soft ? 0.8 : 1, 'wall'); if (this.speed > 4) { this.scrape = 1; this.ev.spark(r.px, r.pz, imp); }
      if (this.fly && imp > 7) { this.fly = false; this.airT = 0; }
    };
    nearStatics(this.x, this.z, 5, (b) => { if (b.y1 < this.y + 0.35) return; fix(obb(box, b), false); }, (c) => { if (c.y1 < this.y + 0.35) return; fix(obbCircle(box, c), c.kind === 1); });
  }
  boxNow() { box.x = this.x; box.z = this.z; box.c = Math.cos(this.yaw); box.s = Math.sin(this.yaw); box.hx = this.hw; box.hz = this.hl; return box; }

  // ---------- boxing glove ----------
  makeGlove() {
    const g = new THREE.Group(), red = new THREE.MeshStandardMaterial({ color: 0xd3120f, roughness: 0.38 }), wh = new THREE.MeshStandardMaterial({ color: 0xf5efe4, roughness: 0.6 }), dk = new THREE.MeshStandardMaterial({ color: 0x2a2c2f, roughness: 0.5, metalness: 0.6 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.32, 0.12, 14), dk); base.position.y = 0.03; g.add(base);
    const arm = this.gArm = new THREE.Group(); arm.position.y = 0.2; g.add(arm);
    const sp = []; for (let i = 0; i < 9; i++) sp.push({ g: new THREE.TorusGeometry(0.13, 0.028, 6, 14), m: 0, mat: mat4(0, 0, -(i + 0.5) / 9, 0.18) }); this.gSpring = new THREE.Mesh(mergeGeoms(sp), dk); arm.add(this.gSpring);
    const f = this.gFist = new THREE.Group(); arm.add(f); const a = (geo, mat, x, y, z, rx = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.x = rx; f.add(m); };
    a(new THREE.SphereGeometry(0.32, 16, 12).scale(1, 0.92, 1.12), red, 0, 0.02, -0.24); a(new THREE.SphereGeometry(0.13, 10, 8).scale(0.9, 0.9, 1.7), red, -0.27, 0.06, -0.14); a(new THREE.CylinderGeometry(0.2, 0.22, 0.2, 14).rotateX(Math.PI / 2), wh, 0, 0, 0.08);
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; }); return g;
  }
  // angle: direction in the car's own frame, 0 = straight ahead, positive = left
  punch(angle, len) { this.punchT = 0; this.punchCd = 0.85; this.punchDir = angle; this.punchLen = clamp(len, 2.2, 10.5); }

  // ---------- visuals ----------
  sync(dt, time, night) {
    const c = this.car, g = c.group, d = this.d, sp = this.speed; g.position.set(this.x, this.y, this.z);
    this.bp = damp(this.bp, this.grounded ? clamp(this.acc * 0.0045, -0.06, 0.045) : 0, 7, dt); this.br = damp(this.br, this.grounded ? clamp(this.yr * sp * 0.0042, -0.09, 0.09) : 0, 7, dt); if (!this.fly) this.bank = damp(this.bank, 0, 5, dt);
    g.rotation.set(this.fly ? this.fp : this.pitch, this.yaw, (this.fly ? 0 : this.roll) - this.bank + this.rollX); if (Math.abs(Math.sin(this.rollX / 2)) > 0.1) g.position.y += Math.abs(Math.sin(this.rollX / 2)) * 1.1;
    const rough = this.grounded && this.surf > 0 ? Math.min(1, sp / 18) * 0.03 : 0, bob = Math.sin(time * 31) * rough + Math.sin(time * 47) * rough * 0.6;
    c.body.rotation.set(this.bp + bob * 0.4, 0, this.br + (d.l - d.r) * 0.035); c.body.position.y = bob - 0.03 * Math.max(d.l, d.r);
    this.wing = damp(this.wing, this.fly ? 1 : 0, 7, dt); c.wings.visible = this.wing > 0.03; c.wings.scale.x = Math.max(0.02, this.wing);
    for (const w of c.wheels) { const lock = this.hand && !w.front; w.spin.rotation.x += lock ? 0 : -w.side * this.vf * dt / w.R; if (w.front) w.hub.rotation.y = -this.steer * lerp(0.5, 0.12, sm(5, 45, sp)); w.hub.rotation.z = w.side * (w.camber || 0) * (0.8 + 0.2 * Math.sin(time * sp * 0.6)); w.hub.position.y = w.base.y - (this.grounded ? 0 : 0.07) + bob * 0.5; }
    c.mats.tail.emissiveIntensity = this.brake > 0.1 || this.hand ? 9 : 1.4 + 2 * night; c.mats.head.emissiveIntensity = 1.5 + 5 * night;
    c.mats.flame.opacity = damp(c.mats.flame.opacity, this.nitroOn ? 1 : this.fly && this.gas ? 0.5 : 0, 20, dt); if (this.nitroOn) c.mats.flame.color.setRGB(0.25, 0.9, 3.2); else c.mats.flame.color.setRGB(3, 1, 0.2); for (const f of c.flames) f.scale.set(1, 1, (this.nitroOn ? 0.9 : 0.35) + Math.random() * 0.5);
    g.visible = !(this.inv > 0 && (time * 9) % 1 < 0.35);
    // glove: spring out, hold, wind back
    const t = this.punchT, k = t < 0.09 ? t / 0.09 : t < 0.2 ? 1 : t < 0.55 ? 1 - (t - 0.2) / 0.35 : 0, len = lerp(0.42, this.punchLen, k); this.gArm.rotation.y = damp(this.gArm.rotation.y, k > 0 ? this.punchDir : 0, k > 0 ? 40 : 6, dt); this.gArm.rotation.x = -0.12 * k; this.gSpring.scale.set(1, 1, len); this.gFist.position.z = -len; this.gFist.scale.setScalar(1 + 0.55 * k);
  }
}
