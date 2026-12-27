// Snowmobile dynamics at a fixed 120 Hz: rigid body, two sprung skis and a sprung track on soft snow.
// Body frame: +Z forward, +Y up, +X left. Origin is the centre of mass.
import * as THREE from './three.module.min.js';
import { heightAt, normalAt, surfaceAt } from './terrain.js';
import { powderAt, levelZ, WX, WZ } from './heightfn.js';
import { clamp, sm, lerp } from './util.js';

export const DT = 1 / 120;
const MASS = 340, IX = 210, IY = 230, IZ = 62, G = 9.81;
const V = () => new THREE.Vector3();

// Suspension points: attach point in body space, free length, travel, spring, damper, kind (0 ski, 1 track).
const SUSP = [
  { a: new THREE.Vector3(0.48, -0.12, 0.98), L: 0.455, tr: 0.22, k: 9990, d: 900, kind: 0 },
  { a: new THREE.Vector3(-0.48, -0.12, 0.98), L: 0.455, tr: 0.22, k: 9990, d: 900, kind: 0 },
  { a: new THREE.Vector3(0.15, -0.15, -0.3), L: 0.44, tr: 0.28, k: 5100, d: 520, kind: 1 },
  { a: new THREE.Vector3(-0.15, -0.15, -0.3), L: 0.44, tr: 0.28, k: 5100, d: 520, kind: 1 },
  { a: new THREE.Vector3(0.15, -0.15, -1.3), L: 0.44, tr: 0.28, k: 5100, d: 520, kind: 1 },
  { a: new THREE.Vector3(-0.15, -0.15, -1.3), L: 0.44, tr: 0.28, k: 5100, d: 520, kind: 1 },
];
// Hard points of the chassis and rider that can hit the snow.
const HULL = [[0, -0.2, 1.3], [0, -0.34, 0.45], [0, -0.12, -1.65], [0.42, 0.1, 0.2], [-0.42, 0.1, 0.2], [0, 1.2, -0.25], [0.36, 0.72, 0.12], [-0.36, 0.72, 0.12], [0, 0.3, -1.0]].map((p) => new THREE.Vector3(...p));

const PDRAG = 8;
export class Sled {
  constructor() {
    this.pos = V(); this.vel = V(); this.quat = new THREE.Quaternion(); this.w = V();
    this.prevPos = V(); this.prevQuat = new THREE.Quaternion();
    this.X = V(); this.Y = V(); this.Z = V();
    this.c = SUSP.map(() => ({ comp: 0, f: 0, sink: 0, base: 0, p: V(), on: false, vlat: 0 }));
    this.vt = 0; this.rpm = 1500; this.trackPhase = 0; this.slip = 0; this.thrust = 0;
    this.dig = 0; this.settle = 0; this.stuckT = 0; this.rocks = 0; this.lastLeanSign = 0; this.lastRockT = -9; this.time = 0;
    this.steerAngle = 0; this.steerVis = 0; this.counter = 0; this.gasIn = 0; this.carve = 0; this.rollT = 0; this.roll = 0; this.pitch = 0; this.air = 0; this.airStart = V(); this.grounded = true; this.airPeak = 0;
    this.speed = 0; this.vlong = 0; this.powder = 0.6; this.nose = 0; this.loadT = 0; this.loadS = 0; this.gload = 1;
    this.surf = 0; this.sinking = false; this.wetT = 0; this.thinT = 0; this.crackT = 0; this.landT = 9; this.safe = V(); this.safeYaw = 0; this.safeT = 0;
    this.events = []; this.throttle = 0; this.reverse = false; this.flipT = 0; this.lean = 0; this.pitchIn = 0; this.hull = 0;
    this._f = V(); this._t = V(); this._a = V(); this._b = V(); this._c = V(); this._n = V(); this._tf = V(); this._tl = V(); this._r = V(); this._vp = V();
  }
  place(x, z, yaw) {
    this.pos.set(x, heightAt(x, z) + 0.45, z); this.vel.set(0, 0, 0); this.w.set(0, 0, 0);
    const n = normalAt(x, z, this._n, 2), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n).multiply(q);
    this.prevPos.copy(this.pos); this.prevQuat.copy(this.quat);
    this.vt = 0; this.dig = 0; this.settle = 0; this.air = 0; this.stuckT = 0; this.flipT = 0; this.sinking = false; this.wetT = 0; this.thinT = 0; this.landT = 9;
    if (!this.safeT) { this.safe.copy(this.pos); this.safeYaw = yaw; }
    for (const c of this.c) { c.sink = 0.1; c.comp = 0; c.f = 0; }
  }
  // The rider stamps down and pushes off: a small hop to clear a lip or unweight the sled.
  hop() {
    if (!this.grounded || this.time - (this.lastHop || -9) < 0.7) return false;
    this.lastHop = this.time; this.vel.addScaledVector(this.Y, 2.9); this.w.addScaledVector(this.X, -0.45); return true;
  }
  addForce(F, P) { // force F at world point P
    this._f.add(F); this._r.subVectors(P, this.pos); this._t.add(this._c.crossVectors(this._r, F));
  }
  step(inp, trees) {
    const dt = DT, s = this; s.time += dt;
    s.prevPos.copy(s.pos); s.prevQuat.copy(s.quat);
    const X = s.X.set(1, 0, 0).applyQuaternion(s.quat), Y = s.Y.set(0, 1, 0).applyQuaternion(s.quat), Z = s.Z.set(0, 0, 1).applyQuaternion(s.quat);
    const F = s._f.set(0, -MASS * G, 0), T = s._t.set(0, 0, 0);
    const speed = s.speed = s.vel.length(), vlong = s.vlong = s.vel.dot(Z);
    // what is under the sled: snow, ice, thin ice or open water
    const surf = s.surf = surfaceAt(s.pos.x, s.pos.z), hspeed = Math.hypot(s.vel.x, s.vel.z), lowY = s.pos.y - heightAt(s.pos.x, s.pos.z) < 1.3;
    if (s.sinking) {
      // through the ice or into the water: the sled goes down
      s.vel.y -= G * 0.45 * dt; s.vel.multiplyScalar(1 - dt * 2.2); s.w.multiplyScalar(1 - dt * 2.5); s.w.addScaledVector(X, 0.9 * dt);
      s.pos.addScaledVector(s.vel, dt);
      const q0 = s.quat, w0 = s.w, ax0 = w0.x * dt * 0.5, ay0 = w0.y * dt * 0.5, az0 = w0.z * dt * 0.5, x0 = q0.x, y0 = q0.y, z0 = q0.z, ww = q0.w;
      q0.x += ax0 * ww + ay0 * z0 - az0 * y0; q0.y += ay0 * ww + az0 * x0 - ax0 * z0; q0.z += az0 * ww + ax0 * y0 - ay0 * x0; q0.w += -ax0 * x0 - ay0 * y0 - az0 * z0; q0.normalize();
      s.vt *= 1 - dt * 3; s.rpm += (1300 - s.rpm) * dt * 2; s.throttle = 0; s.loadT = 0; s.slip = 0; s.grounded = false; s.nose = 0; for (const c of s.c) c.on = false;
      if (s.pos.y < levelZ(s.pos.z) - 2.4 && !s.drowned) { s.drowned = true; s.events.push({ type: 'drowned' }); }
      return;
    }
    if (lowY && surf === 3) { if (hspeed < 11.5) s.wetT += dt; else s.wetT = Math.max(0, s.wetT - dt); if (s.wetT > 0.22) { s.sinking = true; s.drowned = false; s.events.push({ type: 'sink', water: true }); } }
    else if (lowY && surf === 2) {
      if (hspeed < 9.5) { s.thinT += dt; if (s.thinT > 0.3) { s.sinking = true; s.drowned = false; s.events.push({ type: 'icebreak' }); s.events.push({ type: 'sink', water: false }); } }
      else { s.thinT = 0; if (s.time - s.crackT > 0.25) { s.crackT = s.time; s.events.push({ type: 'crack' }); } }
    } else { s.wetT = 0; s.thinT = 0; }
    const hard = surf > 0, D = s.powder = hard ? 0.03 : powderAt(s.pos.x, s.pos.z);
    const thr = s.throttle = inp.throttle, brk = inp.brake;
    // steering: less lock at speed, plus roll steer so a leaned sled carves
    const lock = 0.62 / (1 + speed * (inp.manual ? 0.015 : 0.04));
    s.steerAngle += (inp.steer * lock - s.steerAngle) * Math.min(1, dt * 12);
    // lean the rider wants: explicit weight shift, plus leaning into the turn
    // Manual riding: the rider leans and steers separately. In powder the lean only bites when the bars are turned
    // the other way (counter-steer); bars turned into the turn stand the sled back up.
    // Counter-steer riding: the only steering input is the bars. In powder at speed, bars turned one way plus throttle
    // lays the sled over the other way; how far depends on both - a little of each is a gentle arc, a lot of each a hard carve.
    const ctr = !!inp.counter, man = !!inp.manual || ctr;
    s.gasIn += ((ctr ? Math.min(1, thr * 1.15) : 0) - s.gasIn) * Math.min(1, dt * (thr * 1.15 > s.gasIn ? 2.6 : 1.8));
    const lv = Math.abs(inp.steer) * s.gasIn, leanIn = ctr ? -Math.sign(inp.steer) * Math.pow(lv, 0.85) * 0.8 * (hard ? 0 : sm(2, 6, speed)) : inp.lean;
    const leanCmd = s.lean = man ? clamp(leanIn, -1, 1) : clamp(inp.lean + inp.steer * 0.85 * sm(1, 6, speed), -1, 1);
    const cs = man && !ctr ? clamp(-inp.steer * Math.sign(leanCmd), -1, 1) * Math.min(1, Math.abs(leanCmd) * 2.5) : 1;
    s.counter = cs;

    const tilt = hard ? 0 : Math.tan(clamp(s.rollT, -0.85, 0.85)) * s.carve;
    // ---- suspension, soft snow support ----
    const n = s._n, P = s._a, tip = s._b, vp = s._vp;
    let loadT = 0, loadS = 0, nOn = 0, nx = 0, ny = 0, nz = 0;
    const upright = Y.y > 0.25;
    for (let i = 0; i < 6; i++) {
      const S = SUSP[i], c = s.c[i];
      tip.copy(S.a).applyQuaternion(s.quat).add(s.pos).addScaledVector(Y, -S.L);
      // laid over in powder the inside ski and track edge cut down into the snow, the outside ones come up
      const h = heightAt(tip.x, tip.z) - c.sink - c.base - (S.kind ? s.dig * (S.a.z < -1 ? 1 : 0.7) : 0) - Math.min(0.75 * D, Math.max(0, -S.a.x * tilt));
      let comp = upright ? (h - tip.y) / Math.max(0.45, Y.y) : 0;
      c.on = comp > 0; c.f = 0;
      if (c.on) {
        comp = Math.min(comp, S.tr + 0.25);
        P.copy(tip).addScaledVector(Y, comp); c.p.copy(P);
        normalAt(P.x, P.z, n, 0.9);
        vp.copy(s.w).cross(s._r.subVectors(P, s.pos)).add(s.vel);
        const vy = vp.dot(Y); let f = S.k * Math.min(comp, S.tr) + Math.max(0, comp - S.tr) * S.k * 5 - S.d * (vy > 0 ? 2.6 : 1.5) * vy;
        if (f < 0) f = 0; if (f > 26000) f = 26000;
        c.f = f; c.comp = comp;
        nOn++; nx += n.x; ny += n.y; nz += n.z;
        if (S.kind) loadT += f; else loadS += f;
      } else c.comp += (0 - c.comp) * Math.min(1, dt * 14);
    }
    // drivetrain needs the track load, so it sits between the two contact passes
    const slip = s.slip = s.vt - vlong;
    // a slow sled sits deep with the track bellied in loose snow: the paddles dig instead of driving
    const sinkT = (s.c[2].sink + s.c[3].sink + s.c[4].sink + s.c[5].sink) / 4, deep = 1 - 0.6 * sm(0.22, 0.46, sinkT) * (1 - sm(1, 4.5, speed));
    const grip = 1.18 * (1.02 - 0.2 * D) * deep * (surf === 3 ? 0.55 : hard ? 0.8 : 1) / (1 + (s.dig / 0.22) * (s.dig / 0.22));
    const sa = 0.4 + 0.1 * Math.abs(s.vt), th = Math.tanh(slip / sa);
    // shear grip under the track, plus the paddles throwing snow: that part grows with slip and is what a roost pushes against
    const pad = 3.4 * deep * (surf === 3 ? 1 : hard ? 0.25 : 1) * Math.min(1, loadT / 700) / (1 + (s.dig / 0.22) * (s.dig / 0.22));
    let Fg = grip * loadT * th + pad * slip * Math.abs(slip); const kg = grip * loadT * (1 - th * th) / sa + 2 * pad * Math.abs(slip);
    const revWanted = brk > 0.5 && thr < 0.1 && vlong < 1.2 && s.vt < 0.6;
    s.reverse = revWanted;
    const pc = clamp((s.rpm - 3000) / 4300, 0.12, 1);
    let Fe = 0, Fb = 0, kb = 0;
    if (thr > 0.03) Fe = Math.min(80000 * thr * pc / Math.max(Math.abs(s.vt), 5.5), 4800 * thr);
    if (revWanted) Fe = -1500 * brk * (s.vt > -3.2 ? 1 : 0);
    else {
      // brake, or with a closed throttle the drag of the driveline that keeps a parked sled from rolling
      const bf = Math.max(5200 * brk, thr > 0.03 ? 0 : 900 + 1600 * (1 - sm(0.5, 3, Math.abs(s.vt))));
      Fb = bf * clamp(s.vt * 4, -1, 1); if (Math.abs(s.vt) < 0.25) kb = bf * 4;
    }
    // implicit in the track speed: the slip curve is far too stiff for an explicit step
    const dv = dt * (Fe - Fg - Fb) / (22 + dt * (kg + kb));
    s.vt += dv; Fg += kg * dv;
    s.vt = clamp(s.vt, -4, 34);
    s.trackPhase += s.vt * dt; s.thrust = Fg;
    // engine speed: the variator holds revs near the power peak and lets the belt do the gearing
    let R;
    if (thr > 0.04) {
      const load = clamp(Fg / (grip * loadT + 200), 0, 1) * (1 - clamp(s.vt / 30, 0, 1));
      R = 4000 + 4300 * Math.pow(thr, 0.7) - 650 * load * thr;
      R = Math.max(R, 2300 + s.vt * 178);
    } else R = s.vt > 4 ? 2500 + s.vt * 62 : 1500;
    R = Math.min(R, 8650);
    s.rpm += (R - s.rpm) * (1 - Math.exp(-dt / (R > s.rpm ? 0.085 : 0.3)));

    // ---- contact forces ----
    const tf = s._tf, tl = s._tl, fv = s._c, drive = loadT > 1 ? clamp(Fg / 2000, 0, 1) * (1 - clamp(Math.abs(slip) / 12, 0, 0.8)) : 0;
    let sinkAvg = 0;
    for (let i = 0; i < 6; i++) {
      const S = SUSP[i], c = s.c[i];
      // how far this runner sinks: more load sinks it, speed (and a driving track) floats it
      const cap = S.kind ? 330 * (1 + (speed / 8) * (speed / 8) + 1.2 * drive) : 520 * (1 + (speed / 9) * (speed / 9));
      const target = c.on ? D * (S.kind ? 0.7 : 0.55) * (1 - Math.exp(-c.f / cap)) : 0.02;
      // loose top layer the sled always rides down in, whatever the speed; it adds depth, not resistance
      c.base += ((hard ? 0 : D * (S.kind ? 0.34 : 0.27)) - c.base) * Math.min(1, dt * 6);
      c.sink += (target - c.sink) * Math.min(1, dt / (target > c.sink ? 0.1 : 0.28));
      sinkAvg += c.sink / 6;
      if (!c.on) continue;
      normalAt(c.p.x, c.p.z, n, 0.9);
      vp.copy(s.w).cross(s._r.subVectors(c.p, s.pos)).add(s.vel);
      if (S.kind === 0) { const d = s.steerAngle * (ctr ? -(1 - 0.4 * s.carve) : man ? 1 - 1.6 * s.carve * sm(0.1, 0.35, Math.abs(s.roll)) : 1) + 0.4 * s.roll; tf.copy(Z).multiplyScalar(Math.cos(d)).addScaledVector(X, -Math.sin(d)); } else tf.copy(Z);
      tf.addScaledVector(n, -tf.dot(n)).normalize(); tl.crossVectors(n, tf);
      const vlo = vp.dot(tf), vla = vp.dot(tl), f = c.f, sk = c.sink + (S.kind ? s.dig : 0);
      c.vlat = vla;
      fv.copy(n).multiplyScalar(f);
      const stat = Math.tanh(vlo / 0.6);
      if (S.kind === 0) {
        fv.addScaledVector(tl, -(hard ? 0.45 : 1.0) * (1 + 1.3 * sk) * f * Math.tanh(6 * vla / (Math.abs(vlo) + 2)));
        fv.addScaledVector(tf, -(0.045 * f + 950 * sk * sk + 600 * s.settle * D * D * (1 - sm(0.3, 1.2, speed))) * stat - 95 * sk * vlo);
      } else {
        // a track set on its edge into the hill bites harder: that is what holds a sidehill
        const edge = (1 + 0.5 * clamp(Math.abs(s.roll) * 2, 0, 1)) * (S.a.z < -1 ? 1 - 0.55 * Math.abs(inp.steer) : 1);
        fv.addScaledVector(tl, -(hard ? 0.45 : 0.8) * (1 + 1.0 * sk) * edge * f * Math.tanh(5 * vla / (Math.abs(vlo) + 2)));
        fv.addScaledVector(tf, (loadT > 1 ? Fg * f / loadT : 0) - (420 * sk * sk + 420 * s.settle * D * D * (1 - sm(0.3, 1.2, speed))) * stat - 55 * sk * vlo);
      }
      s.addForce(fv, c.p);
    }
    s.loadT = loadT; s.loadS = loadS;

    // ---- hull against the snow: bellying out, nose dives, crashes ----
    let hull = 0; s.nose = 0;
    for (let i = 0; i < HULL.length; i++) {
      P.copy(HULL[i]).applyQuaternion(s.quat).add(s.pos);
      const raw = heightAt(P.x, P.z), h = raw - (i < 3 || i === 8 ? D * 1.0 + 0.1 : 0.1) - Math.min(0.75 * D, Math.max(0, -HULL[i].x * tilt));
      if (i === 0) s.nose = raw - P.y;
      const pen = h - P.y; if (pen <= 0) continue;
      normalAt(P.x, P.z, n, 1.2);
      vp.copy(s.w).cross(s._r.subVectors(P, s.pos)).add(s.vel);
      const vn = vp.dot(n); let f = 26000 * Math.min(pen, 0.5) - (vn < 0 ? 5200 : 9000) * vn; if (f <= 0) continue; if (f > 24000) f = 24000;
      fv.copy(n).multiplyScalar(f);
      tf.copy(vp).addScaledVector(n, -vn); const vt2 = tf.length();
      if (vt2 > 0.01) fv.addScaledVector(tf, -Math.min(0.55 * f / vt2, 2600));
      s.addForce(fv, P); hull += f;
    }
    s.hull = hull;
    // loose powder the body pushes through
    const powDrag = sm(0.3, 0.8, s.nose) * D;
    F.addScaledVector(s.vel, -(0.75 * speed + (hard || !nOn ? 0 : PDRAG * D * speed) + 70 * powDrag + (nOn ? 9 : 0) + (surf === 3 && lowY ? 150 : 0)));

    // ---- rider ----
    const grounded = nOn >= 2;
    let tn = n;
    // in the air the rider squares the sled up with the snow it is about to meet
    if (nOn) tn.set(nx, ny, nz).normalize(); else { normalAt(s.pos.x + s.vel.x * 0.35, s.pos.z + s.vel.z * 0.35, tn, 3); tn.y += 0.6; tn.normalize(); }
    s.roll = Math.asin(clamp(X.dot(tn), -1, 1));
    const zf = tf.copy(Z).addScaledVector(tn, -Z.dot(tn)); const zl = zf.length();
    s.pitch = Math.atan2(Z.dot(tn), zl); // nose up positive (relative to the snow, or to level in the air)
    const wx = s.w.dot(X), wy = s.w.dot(Y), wz = s.w.dot(Z);
    const touching = nOn > 0 || hull > 50;
    if (grounded) {
      if (upright) {
        // on a sidehill the rider hangs off the uphill side by himself, so the sled stays close to level and can be steered
        const cross = clamp(Math.asin(clamp(X.y, -1, 1)) - s.roll, -0.7, 0.7);
        // In powder the sled is laid on its side panel to turn; throttle is what tips it in and holds it there.
        const carve = hard ? 0 : sm(2, 7, speed), auth = hard ? 1 : 0.5 + 0.5 * Math.min(1, thr * 1.6 + sm(9, 16, speed) * 0.5);
        const bite = man ? lerp(1, cs >= 0 ? 0.5 + 0.5 * cs : 0.5 + 0.35 * cs, carve) : 1;
        const rollT = leanCmd * (ctr ? 0.62 : 0.6 + 0.2 * carve * Math.min(1, thr * 1.5)) * bite - 0.75 * cross;
        T.addScaledVector(Z, clamp(3600 * auth * (man ? lerp(1, 0.65 + 0.35 * Math.max(cs, 0), carve) : 1) * (rollT - s.roll) - 620 * wz, -3000, 3000));
        s.carve = carve; s.rollT = rollT + 0.75 * cross;
        // the rider moves forward by himself when the front comes up on a climb; only a deliberate pull holds a wheelie
        const lim = inp.pitch > 0.3 ? 0.5 : 0.12;
        let pitchT = inp.pitch * 680; if (s.pitch > lim) pitchT -= (s.pitch - lim) * 9000; pitchT -= 260 * -wx;
        T.addScaledVector(X, -pitchT);
      }
      // the turn comes from the leaned hull, so it lags the bars: tip in first, then it carves
      const cv = hard ? 0 : (ctr ? 1 : man ? 0.88 : 0.6) * sm(2, 7, speed), turnIn = (ctr ? -inp.steer : inp.steer) * (1 - cv) + cv * clamp((s.roll + 0.75 * clamp(Math.asin(clamp(X.y, -1, 1)) - s.roll, -0.7, 0.7)) / 0.62, -1.25, 1.25) * (0.75 + 0.35 * Math.min(1, thr * 1.6));
      T.addScaledVector(Y, -turnIn * (ctr ? 0.7 : 1) * (170 + 30 * Math.min(speed, 16)) * (1 + 1.6 * sm(0.04, 0.22, 1 - tn.y)) * (upright ? 1 : 0));
      T.addScaledVector(s.w, -34);
    } else {
      // In the air the rider holds the sled square to the snow below: no roll, no yaw.
      // Weight back or forward turns it deliberately about one axis only (a clean backflip or frontflip); let go and it levels out.
      const pf = Math.atan2(Z.dot(tn), Y.dot(tn)), rf = Math.atan2(X.dot(tn), Math.abs(Y.dot(tn)) + 0.2);
      T.addScaledVector(Z, clamp(4200 * (leanCmd * 0.12 - rf) - 700 * wz, -2600, 2600));
      T.addScaledVector(Y, -420 * wy);
      let pitchT;
      if (Math.abs(inp.pitch) > 0.25) pitchT = clamp((inp.pitch * 6.2 - -wx) * 420, -1900, 1900);
      else pitchT = clamp(2600 * (0.06 - pf) - 620 * -wx, -1900, 1900) + (thr - brk) * 60;
      T.addScaledVector(X, -pitchT);
    }
    // touchdown: powder swallows the impact. No rebound, and the snow grabs the sled so it does not tumble on.
    if (touching) {
      if (s.air > 0.25) s.landT = 0;
      if (s.landT < 0.6) {
        const vn = s.vel.dot(tn); if (vn > 0.3) s.vel.addScaledVector(tn, -vn * Math.min(1, dt * 16));
        T.addScaledVector(s.w, -170 * (1 - s.landT / 0.6));
      }
      // on its side or roof: it ploughs in and stops instead of rolling like a ball
      if (!upright) { s.vel.multiplyScalar(1 - dt * 3.5); s.w.multiplyScalar(1 - dt * 6); }
    }
    s.landT += dt;
    // parked: snow stiction holds the sled on anything but a steep face
    if (grounded && thr < 0.03 && !revWanted && speed < 0.7 && tn.y > 0.8) s.vel.multiplyScalar(1 - dt * 9);

    // ---- stuck, digging in, rocking free ----
    const aslip = Math.abs(slip);
    if (grounded) {
      s.dig += dt * clamp(aslip - 3, 0, 9) * 0.016 * D * (1 - sm(0.6, 3, speed));
      s.dig -= dt * s.dig * (0.3 + 2.5 * sm(1.2, 4, speed));
      if (speed < 0.5) s.settle = Math.min(1, s.settle + dt * 0.45); else s.settle = Math.max(0, s.settle - dt * (0.4 + speed));
    } else s.dig *= 1 - dt * 6;
    s.dig = clamp(s.dig, 0, 0.46);
    if (thr > 0.4 && speed < 0.9 && grounded) s.stuckT += dt; else if (speed > 2.2 || thr < 0.1) s.stuckT = Math.max(0, s.stuckT - dt * 2);
    const ls = Math.abs(inp.lean) > 0.5 ? Math.sign(inp.lean) : 0;
    if (ls && ls !== s.lastLeanSign) {
      if (speed < 1.6 && s.time - s.lastRockT < 1.6 && (s.dig > 0.03 || s.settle > 0.2)) {
        s.dig = Math.max(0, s.dig - 0.13); s.settle = Math.max(0, s.settle - 0.34); s.rocks++;
        s.w.addScaledVector(Z, ls * 0.9); s.vel.addScaledVector(Z, 0.3); s.events.push({ type: 'rock' });
      }
      s.lastLeanSign = ls; s.lastRockT = s.time;
    }

    { const k = (hard ? 0 : 1) * sm(0.14, 0.42, Math.abs(s.roll)) * sm(2, 6, speed) * (grounded ? 1 : 0);
      s.steerVis += (lerp(s.steerAngle, -clamp(s.roll, -0.6, 0.6) * 0.75, man ? 0 : k) - s.steerVis) * Math.min(1, dt * 9); }
    // ---- integrate ----
    s.vel.addScaledVector(F, dt / MASS);
    // angular: world torque to body rates
    const tx = T.dot(X), ty = T.dot(Y), tz = T.dot(Z);
    const ax = (tx - (IZ - IY) * wy * wz) / IX, ay = (ty - (IX - IZ) * wz * wx) / IY, az = (tz - (IY - IX) * wx * wy) / IZ;
    const nwx = clamp(wx + ax * dt, -9, 9), nwy = clamp(wy + ay * dt, -7, 7), nwz = clamp(wz + az * dt, -9, 9);
    s.w.set(0, 0, 0).addScaledVector(X, nwx).addScaledVector(Y, nwy).addScaledVector(Z, nwz);
    s.pos.addScaledVector(s.vel, dt);
    const q = s.quat, w = s.w, hx = w.x * dt * 0.5, hy = w.y * dt * 0.5, hz = w.z * dt * 0.5;
    const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    q.x += hx * qw + hy * qz - hz * qy; q.y += hy * qw + hz * qx - hx * qz; q.z += hz * qw + hx * qy - hy * qx; q.w += -hx * qx - hy * qy - hz * qz; q.normalize();

    // ---- trees ----
    if (trees) trees.near(s.pos.x, s.pos.z, 2.2, (id, dx, dz, d) => {
      const top = trees.y[id] + trees.h[id]; if (s.pos.y - 0.6 > top) return;
      const R = 0.78 + trees.h[id] * 0.012;
      if (d < R && d > 1e-3) {
        const ux = dx / d, uz = dz / d, vn = s.vel.x * ux + s.vel.z * uz;
        s.pos.x += ux * (R - d); s.pos.z += uz * (R - d);
        if (vn < 0) { s.vel.x -= 1.25 * vn * ux; s.vel.z -= 1.25 * vn * uz; s.vel.multiplyScalar(0.72); s.w.y += (ux * Z.z - uz * Z.x) * clamp(-vn * 0.25, 0, 2.5); s.vt *= 0.6; s.events.push({ type: 'tree', id, v: -vn }); }
      } else if (d < 2.1 && speed > 3) s.events.push({ type: 'brush', id, v: speed });
    });
    // keep inside the map
    const m = 90;
    if (s.pos.x < m) s.vel.x += (m - s.pos.x) * dt * 2; if (s.pos.x > WX - m) s.vel.x -= (s.pos.x - WX + m) * dt * 2;
    if (s.pos.z < m) s.vel.z += (m - s.pos.z) * dt * 2; if (s.pos.z > WZ - m) s.vel.z -= (s.pos.z - WZ + m) * dt * 2;

    // ---- air time and landings ----
    s.gload += ((loadT + loadS + hull) / (MASS * G) - s.gload) * Math.min(1, dt * 12);
    if (!grounded && hull < 50) {
      if (s.air === 0) { s.airStart.copy(s.pos); s.airPeak = s.pos.y; s.airVy = 0; }
      s.air += dt; s.airPeak = Math.max(s.airPeak, s.pos.y); s.airVy = s.vel.y;
    } else if (s.air > 0) {
      if (s.air > 0.3) s.events.push({ type: 'land', air: s.air, dist: Math.hypot(s.pos.x - s.airStart.x, s.pos.z - s.airStart.z), drop: s.airPeak - s.pos.y, vy: -s.airVy });
      s.air = 0;
    }
    s.grounded = grounded;
    if (grounded && upright && surf === 0 && speed > 3 && s.time - s.safeT > 1.5) { s.safeT = s.time; s.safe.copy(s.pos); s.safeYaw = Math.atan2(Z.x, Z.z); }
    // upside down or on its side and going nowhere: the rider rights it
    if (Y.y < 0.35 && speed < 5 && touching) { s.flipT += dt; if (s.flipT > 0.8) { s.events.push({ type: 'flip' }); s.flipT = 0; } } else s.flipT = 0;
    if (!(s.pos.y === s.pos.y) || s.pos.y < heightAt(s.pos.x, s.pos.z) - 4) s.events.push({ type: 'flip' });
  }
}
export { SUSP };
