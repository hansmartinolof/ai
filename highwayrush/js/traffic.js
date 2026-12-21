// Traffic: pooled vehicles with car-following, signalled lane changes and awareness of the player.
import * as THREE from './three.module.min.js';
import { clamp, lerp, sm, rng } from './util.js';
import { LW, MEDIAN, roadX, roadY, roadDX, roadDY, laneU, openLanes, lanesAt } from './track.js';
import { buildTrafficVehicle, setTrafficType, headMat } from './cars.js';

const N_SAME = 26, N_OPP = 10;

export class Traffic {
  constructor(scene, glow, glowBase) {
    this.glow = glow; this.gb = glowBase; this.list = []; this.r = rng(1234); this.cool = 0; this.coolO = 0;
    for (let i = 0; i < N_SAME + N_OPP; i++) {
      const v = buildTrafficVehicle();
      Object.assign(v, { i, active: false, opp: i >= N_SAME, s: 0, u: 0, lane: 0, v: 0, vd: 0, lc: -1, from: 0, to: 0, blink: 0, blinkT: 0, brake: false, think: 0, passed: false, threaded: false, len: 4.6, width: 1.8, du: 0 });
      scene.add(v.mesh); this.list.push(v);
    }
    this.same = this.list.slice(0, N_SAME); this.oppo = this.list.slice(N_SAME);
  }

  reset(ps, seed = 1) {
    this.r = rng(seed * 977 + 5);
    for (const v of this.list) { v.active = false; v.mesh.visible = false; }
    this.cool = 0; this.coolO = 0;
    for (let k = 0; k < 14; k++) this.spawn(ps + 90 + k * 85 + this.r() * 50, null);
    for (let k = 0; k < 5; k++) this.spawnOpp(ps + 150 + k * 240 + this.r() * 120);
  }

  pickType(lane, open) {
    const r = this.r(), right = lane >= open - 2;
    if (right && lane === open - 1) return r < 0.3 ? 'truck' : r < 0.4 ? 'bus' : r < 0.58 ? 'van' : r < 0.8 ? 'sedan' : 'hatch';
    if (right) return r < 0.12 ? 'truck' : r < 0.25 ? 'van' : r < 0.55 ? 'sedan' : r < 0.78 ? 'suv' : 'hatch';
    return r < 0.36 ? 'sedan' : r < 0.6 ? 'suv' : r < 0.82 ? 'hatch' : 'sport';
  }

  spawn(s, player) {
    const v = this.same.find(x => !x.active); if (!v) return false;
    const open = openLanes(s, 500), lane = Math.floor(this.r() * open), u = laneU(lane);
    const occ = new Set();
    for (const o of this.same) if (o.active) {
      if (Math.abs(o.s - s) < 70 && Math.abs(o.u - u) < 2.6) return false;
      if (Math.abs(o.s - s) < 48) occ.add(Math.round(o.u / LW - 0.5));
    }
    if (!occ.has(lane) && occ.size >= open - 1) return false;       // never build a wall across every lane
    if (player && Math.abs(player.s - s) < 60) return false;
    const type = this.pickType(lane, open);
    setTrafficType(v, type, this.r());
    const heavy = type === 'truck' || type === 'bus';
    v.active = true; v.s = s; v.lane = lane; v.u = u; v.lc = -1; v.blink = 0; v.brake = false; v.passed = false; v.threaded = false; v.du = 0;
    v.vd = heavy ? 23 + this.r() * 3 : lerp(37, 25, open > 1 ? lane / (open - 1) : 0) + this.r() * 5 + (type === 'sport' ? 5 : 0);
    v.v = v.vd; v.len = v.info.len; v.width = v.info.width; v.think = this.r();
    v.mesh.visible = true;
    return true;
  }
  spawnOpp(s) {
    const v = this.oppo.find(x => !x.active); if (!v) return;
    const lane = Math.floor(this.r() * 3), u = -MEDIAN - (lane + 0.5) * LW;
    for (const o of this.oppo) if (o.active && Math.abs(o.s - s) < 40 && Math.abs(o.u - u) < 2) return;
    setTrafficType(v, lane === 2 ? this.pickType(3, 4) : this.pickType(0, 4), this.r());
    v.active = true; v.s = s; v.u = u; v.v = lane === 2 ? 25 + this.r() * 4 : 30 + this.r() * 8; v.len = v.info.len; v.width = v.info.width; v.brake = false; v.blink = 0;
    v.mesh.visible = true;
  }

  // Is the stretch around `v` in lane `lane` free of traffic and of the player?
  free(v, lane, player, ttc) {
    const u = laneU(lane);
    for (const o of this.same) {
      if (!o.active || o === v || Math.abs(o.u - u) > 2.7) continue;
      const d = o.s - v.s;
      if (d > 0 ? d < 16 + Math.max(0, v.v - o.v) * 2.2 + (o.len + v.len) / 2 : -d < 13 + Math.max(0, o.v - v.v) * 2.6 + (o.len + v.len) / 2) return false;
    }
    if (player && Math.abs(player.u - u) < 3.0) {
      const d = player.s - v.s;
      if (d > 0 ? d < 18 + Math.max(0, v.v - player.v) * 2.2 : -d < 16 + Math.max(0, player.v - v.v) * ttc) return false;
    }
    return true;
  }

  update(dt, player, diff, live) {
    const r = this.r, ttc = lerp(3.2, 1.9, diff);
    for (const v of this.same) {
      if (!v.active) continue;
      if (v.s < player.s - 150 || v.s > player.s + 1800) { v.active = false; v.mesh.visible = false; continue; }
      // follow the vehicle (or player) ahead
      let gap = 1e9, lv = v.vd;
      for (const o of this.same) {
        if (!o.active || o === v || o.s <= v.s || Math.abs(o.u - v.u) > 2.1) continue;
        const g = o.s - v.s - (o.len + v.len) / 2; if (g < gap) { gap = g; lv = o.v; }
      }
      if (player.s > v.s && Math.abs(player.u - v.u) < 2.0) { const g = player.s - v.s - (player.len + v.len) / 2; if (g < gap) { gap = g; lv = player.v; } }
      let target = v.vd;
      const safe = 5 + v.v * 1.1;
      if (gap < safe * 2) target = Math.min(v.vd, lerp(lv * 0.7 - 2, lv + 2, clamp(gap / safe - 0.3, 0, 1)));
      const open = openLanes(v.s, 380);
      if (v.lane >= open && v.lc < 0) target = Math.min(target, 20);           // lane is about to end
      const acc = clamp((target - v.v) * 1.3, -8, 2.2);
      v.v = Math.max(0, v.v + acc * dt); v.brake = acc < -1.4;
      v.s += v.v * dt;
      // lane changes
      if (v.lc >= 0) {
        if (v.lc < 1) {                                // signalling
          v.lc += dt / v.sig;
          if (v.lc >= 1) { if (this.free(v, v.to, player, ttc)) v.lc = 1; else if (v.lane >= open) v.lc = 0.5; else { v.lc = -1; v.blink = 0; } }
        } else {
          v.lc += dt / v.dur;
          const k = sm(1, 2, v.lc), u0 = v.u;
          v.u = lerp(laneU(v.from), laneU(v.to), k); v.du = (v.u - u0) / Math.max(1e-3, v.v * dt);
          if (v.lc >= 2) { v.lane = v.to; v.u = laneU(v.to); v.lc = -1; v.blink = 0; v.du = 0; }
        }
      } else if ((v.think -= dt) < 0) {
        v.think = 0.5 + r() * 0.7;
        let to = -1;
        if (v.lane >= open) to = v.lane - 1;
        else if (gap < 50 && lv < v.vd - 2.5) to = (v.lane > 0 && r() < 0.75) ? v.lane - 1 : (v.lane + 1 < open ? v.lane + 1 : -1);
        else if (r() < 0.015 + 0.085 * diff) to = v.lane + (r() < 0.5 ? -1 : 1);
        else if (v.lane < open - 1 && r() < 0.06) to = v.lane + 1;
        const heavy = v.type === 'truck' || v.type === 'bus';
        if (to >= 0 && to < open && !(heavy && to < open - 2 && v.lane < open) && this.free(v, to, player, ttc + 0.8)) {
          v.lc = 0; v.from = v.lane; v.to = to; v.blink = to < v.lane ? -1 : 1; v.sig = 0.9 + r() * 0.5; v.dur = heavy ? 3.4 : 2.2 + r() * 0.8;
        }
      }
    }
    for (const v of this.oppo) {
      if (!v.active) continue;
      v.s -= v.v * dt;
      if (v.s < player.s - 130) { v.active = false; v.mesh.visible = false; }
    }
    if (!live) return;
    // spawning ahead, out of sight in the haze
    const want = Math.round(clamp(10 + diff * 17, 10, N_SAME - 1));
    let n = 0; for (const v of this.same) if (v.active) n++;
    if ((this.cool -= dt) < 0 && n < want) { this.cool = this.spawn(player.s + 1180 + r() * 320, player) ? lerp(0.9, 0.2, diff) * (30 / Math.max(player.v, 18)) : 0.1; }
    if ((this.coolO -= dt) < 0) { this.coolO = 0.4 + r() * 1.2; this.spawnOpp(player.s + 1300 + r() * 300); }
  }

  sync(night, time, tunnel) {
    headMat.emissiveIntensity = 1.2 + 4 * Math.max(night, tunnel);
    const lit = Math.max(night, tunnel), bl = (time * 1.7) % 1 < 0.5;
    for (const v of this.list) {
      const gi = this.gb + v.i * 2;
      if (!v.active) { this.glow.set(gi, 0, -999, 0, 0, 0, 0, 0); this.glow.set(gi + 1, 0, -999, 0, 0, 0, 0, 0); continue; }
      const x = roadX(v.s), y = roadY(v.s), dx = roadDX(v.s), dir = v.opp ? -1 : 1;
      v.mesh.position.set(x + v.u, y, -v.s);
      const yaw = Math.atan(dx + (v.opp ? 0 : v.du));
      v.mesh.rotation.set(Math.atan(roadDY(v.s)) * dir, -yaw + (v.opp ? Math.PI : 0), 0);
      v.mats[4].emissiveIntensity = v.brake ? 6 : 0.8 + 1.4 * lit;
      v.mats[6].emissiveIntensity = v.blink < 0 && bl ? 7 : 0; v.mats[7].emissiveIntensity = v.blink > 0 && bl ? 7 : 0;
      const I = v.info, half = v.len / 2;
      if (v.opp) {
        const k = 0.25 + 1.6 * lit;
        for (let j = 0; j < 2; j++) this.glow.set(gi + j, x + v.u + (j ? 1 : -1) * I.lx, y + I.headY, -v.s - half - 0.1, 1.0 * k, 0.95 * k, 0.82 * k, 2.6);
      } else {
        const k = v.brake ? 1.2 : 0.08 + 0.45 * lit;
        for (let j = 0; j < 2; j++) this.glow.set(gi + j, x + v.u + (j ? 1 : -1) * I.lx, y + I.tailY, -v.s + half + 0.1, 1.0 * k, 0.07 * k, 0.03 * k, v.brake ? 1.9 : 1.3);
      }
    }
  }
}
