// All sound is synthesised with Web Audio: engine, turbo, wind, tyres, pass-bys with Doppler, tunnel reverb, music.
import { clamp, lerp } from './util.js';

export class GameAudio {
  constructor() { this.ctx = null; this.musicVol = 0.6; this.sfxVol = 0.8; this.intensity = 0; this.step = 0; this.boost = 0; }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC();
    const g = (v, to) => { const n = c.createGain(); n.gain.value = v; if (to) n.connect(to); return n; };
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 5; comp.connect(c.destination);
    this.master = g(0.9, comp); this.sfx = g(this.sfxVol, this.master); this.music = g(this.musicVol * 0.5, this.master);
    this.bus = g(1, this.sfx);
    // tunnel reverb
    const len = c.sampleRate * 1.9, ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.4) * (i < 600 ? i / 600 : 1); }
    const conv = c.createConvolver(); conv.buffer = ir; conv.connect(this.sfx);
    this.wet = g(0, conv); this.bus.connect(this.wet);
    const nb = this.noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const noise = (to) => { const s = c.createBufferSource(); s.buffer = nb; s.loop = true; s.connect(to); s.start(); return s; };
    const filt = (type, f, q, to) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; n.connect(to); return n; };
    const osc = (type, f, to) => { const o = c.createOscillator(); o.type = type; o.frequency.value = f; o.connect(to); o.start(); return o; };

    // engine: three detuned oscillators and intake noise through a waveshaper and a load-driven low-pass
    this.engGain = g(0, this.bus); this.engLP = filt('lowpass', 800, 0.7, this.engGain);
    const sh = c.createWaveShaper(), cv = new Float32Array(512); for (let i = 0; i < 512; i++) { const x = i / 256 - 1; cv[i] = Math.tanh(x * 2.6); } sh.curve = cv; sh.connect(this.engLP);
    const mix = g(0.5, sh);
    this.e1 = osc('sawtooth', 80, g(0.55, mix)); this.e2 = osc('sawtooth', 40, g(0.5, mix)); this.e3 = osc('square', 160, g(0.16, mix));
    this.engNoiseG = g(0, mix); this.engBP = filt('bandpass', 400, 1.2, this.engNoiseG); noise(this.engBP);
    this.turboG = g(0, this.bus); this.turbo = osc('sine', 2000, this.turboG);
    this.windG = g(0, this.bus); noise(filt('bandpass', 520, 0.45, this.windG));
    this.roadG = g(0, this.bus); noise(filt('lowpass', 130, 0.7, this.roadG));
    this.skidG = g(0, this.bus); noise(filt('bandpass', 1950, 7, this.skidG)); noise(filt('bandpass', 2700, 9, g(0.5, this.skidG)));
    this.scrapeG = g(0, this.bus); noise(filt('bandpass', 3400, 2.5, this.scrapeG));
    this.nitroG = g(0, this.bus); noise(filt('highpass', 2600, 0.7, this.nitroG)); this.nitroO = osc('sawtooth', 500, g(0.12, filt('lowpass', 1800, 2, this.nitroG)));
    // music
    this.delay = c.createDelay(1); this.delay.delayTime.value = 60 / 104 * 0.75; const fb = g(0.36, this.delay); this.delay.connect(fb); this.delay.connect(this.music);
    this.next = c.currentTime + 0.1;
    setInterval(() => this.tick(), 40);
  }
  setVolumes(m, s) { this.musicVol = m; this.sfxVol = s; if (!this.ctx) return; this.music.gain.setTargetAtTime(m * 0.5, this.ctx.currentTime, 0.05); this.sfx.gain.setTargetAtTime(s, this.ctx.currentTime, 0.05); }
  suspend(on) { if (this.ctx) { if (on) this.ctx.suspend(); else this.ctx.resume(); } }

  // st: { rpm, load, speed (0..1), slip, nitro, scrape, tunnel, on }
  update(st, dt) {
    const c = this.ctx; if (!c) return; if (this.duck !== st.duck) { this.duck = st.duck; this.master.gain.setTargetAtTime(st.duck ? 0.42 : 0.9, c.currentTime, st.duck ? 0.08 : 0.35); } const t = c.currentTime, set = (p, v, k = 0.04) => p.setTargetAtTime(v, t, k);
    const on = st.on ? 1 : 0, f = st.rpm / 60 * 3;
    set(this.e1.frequency, f); set(this.e2.frequency, f * 0.5); set(this.e3.frequency, f * 2.01);
    set(this.engLP.frequency, 350 + st.load * 3200 + st.rpm * 0.22);
    set(this.engGain.gain, on * (0.1 + 0.2 * st.load + 0.06 * st.rpm / 8000));
    set(this.engBP.frequency, f * 3.5); set(this.engNoiseG.gain, 0.3 + st.load * 0.9);
    this.boost = lerp(this.boost, st.load * clamp(st.rpm / 7000, 0, 1), clamp(dt * 2.5, 0, 1));
    set(this.turbo.frequency, 1700 + this.boost * 6500); set(this.turboG.gain, on * this.boost * this.boost * 0.018);
    set(this.windG.gain, on * st.speed * st.speed * 0.42, 0.1); set(this.roadG.gain, on * st.speed * 0.5, 0.1);
    set(this.skidG.gain, on * clamp(st.slip, 0, 1) * 0.16, 0.03); set(this.scrapeG.gain, on * st.scrape * 0.22, 0.02);
    set(this.nitroG.gain, on * st.nitro * 0.16, 0.05); set(this.nitroO.frequency, 500 + st.nitro * 500 + st.speed * 300);
    set(this.wet.gain, st.tunnel * 0.6, 0.15);
  }
  burst(type, f0, f1, q, dur, gain, dest, pan = 0) {
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const fl = c.createBiquadFilter(); fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f0, t); fl.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur * 0.2)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl); fl.connect(g);
    if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(dest || this.bus); } else g.connect(dest || this.bus);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  tone(type, f0, f1, dur, gain, dest, at = 0) {
    const c = this.ctx, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || this.bus); o.start(t); o.stop(t + dur + 0.05);
  }
  shift(up, load) {
    if (!this.ctx) return;
    this.burst('lowpass', 900, 200, 1, 0.09, 0.35); this.tone('sine', 140, 60, 0.08, 0.3);
    if (up && load > 0.6) this.burst('bandpass', 4200, 1500, 3, 0.32, 0.2);      // blow-off valve
  }
  pops(n) { if (!this.ctx) return; for (let i = 0; i < n; i++) setTimeout(() => this.burst('bandpass', 900 + Math.random() * 900, 300, 1.2, 0.05 + Math.random() * 0.04, 0.5), 40 + i * (60 + Math.random() * 90)); }
  whoosh(side, rel, heavy) {
    const c = this.ctx; if (!c) return;
    const dur = clamp(30 / Math.max(rel, 5), 0.2, 0.75), t = c.currentTime, pan = clamp(side, -1, 1) * 0.85;
    this.burst('bandpass', heavy ? 700 : 1300, heavy ? 200 : 420, 0.9, dur, heavy ? 0.6 : 0.42, null, pan);
    const o = c.createOscillator(), g = c.createGain(), lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
    o.type = 'sawtooth'; const f = heavy ? 95 : 150;                              // Doppler: pitch falls as it passes
    o.frequency.setValueAtTime(f * 1.3, t); o.frequency.exponentialRampToValueAtTime(f * 0.72, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + dur * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp); lp.connect(g);
    if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(this.bus); } else g.connect(this.bus);
    o.start(t); o.stop(t + dur + 0.05);
  }
  crash() {
    if (!this.ctx) return;
    this.burst('lowpass', 2400, 120, 0.7, 1.1, 1.3); this.tone('sine', 120, 30, 0.7, 1.0); this.tone('square', 70, 35, 0.25, 0.4);
    for (let i = 0; i < 7; i++) setTimeout(() => this.burst('highpass', 5200 + Math.random() * 3000, 3000, 1, 0.12 + Math.random() * 0.2, 0.28), 60 + i * 70 + Math.random() * 60);
  }
  shot() { if (!this.ctx) return; this.burst('highpass', 2600, 900, 0.8, 0.07, 0.22); this.tone('square', 520, 140, 0.06, 0.1); }
  boom(k = 1) { if (!this.ctx) return; this.burst('lowpass', 1800, 90, 0.7, 0.9, 1.0 * k); this.tone('sine', 100, 30, 0.6, 0.8 * k); if (k < 1) for (let i = 0; i < 5; i++) setTimeout(() => this.burst('highpass', 4000 + Math.random() * 3000, 2500, 1, 0.05, 0.12), 150 + i * 70 + Math.random() * 60); }
  rocket() { if (!this.ctx) return; this.tone('sine', 700, 2400, 0.4, 0.06); this.burst('bandpass', 1500, 4500, 3, 0.4, 0.1); }
  bump(k = 1) { if (!this.ctx) return; this.burst('lowpass', 900, 120, 0.8, 0.22, 0.7 * k); this.tone('sine', 90, 40, 0.18, 0.5 * k); }
  ui(hi) { if (!this.ctx) return; this.tone('triangle', hi ? 880 : 520, hi ? 1320 : 620, 0.07, 0.1, this.sfx); }
  award(big) { if (!this.ctx) return; this.tone('triangle', big ? 660 : 520, big ? 1320 : 780, 0.12, 0.09, this.sfx); if (big) this.tone('triangle', 990, 1980, 0.16, 0.07, this.sfx, 0.07); }

  honk(pan = 0, k = 1, low = false) { if (!this.ctx) return; for (const [f, at] of [[1, 0], [1, 0.26], [1, 0.5]].slice(0, k > 0.8 ? 3 : 1)) for (const m of [1, 1.26]) this.tone('square', (low ? 190 : 370) * f * m, (low ? 186 : 364) * f * m, at === 0.5 ? 0.5 : 0.2, 0.07 * k, null, at); }
  punch(hit) { if (!this.ctx) return; this.burst('bandpass', 500, 1900, 1.5, 0.12, 0.3); this.tone('sine', 260, 620, 0.12, 0.12); if (hit) { this.burst('lowpass', 1600, 100, 0.8, 0.35, 1.1); this.tone('sine', 160, 38, 0.35, 0.9); } }
  splash() { if (!this.ctx) return; this.burst('lowpass', 3500, 300, 0.6, 1.0, 0.9); this.burst('highpass', 3000, 1500, 0.6, 0.7, 0.3); }
  wrench() { if (!this.ctx) return; for (let i = 0; i < 6; i++) setTimeout(() => { this.tone('triangle', 1500 + Math.random() * 900, 1200, 0.06, 0.14); this.burst('highpass', 4000, 3000, 2, 0.04, 0.2); }, i * 110); this.tone('triangle', 660, 1320, 0.25, 0.12, this.sfx, 0.75); }
  misfire() { if (!this.ctx) return; this.burst('lowpass', 700, 150, 1, 0.09, 0.6); }

  // ---- music: a small step sequencer, A minor, 104 bpm ----
  tick() {
    const c = this.ctx; if (!c || c.state !== 'running') return;
    const sp = 60 / 104 / 4;
    if (this.next < c.currentTime - 0.5) this.next = c.currentTime + 0.05;
    while (this.next < c.currentTime + 0.14) { this.note(this.step, this.next, sp); this.step = (this.step + 1) % 128; this.next += sp; }
  }
  note(step, t, sp) {
    const c = this.ctx, bar = Math.floor(step / 16) % 8, s = step % 16, I = this.intensity;
    const roots = [110, 110, 87.31, 87.31, 130.81, 130.81, 98, 82.41], minor = [1, 1, 0, 0, 0, 0, 0, 1][bar];
    const root = roots[bar], chord = [1, minor ? 1.1892 : 1.2599, 1.4983, 2];
    const v = (type, f, dur, gain, cut, dest, att = 0.005) => {
      const o = c.createOscillator(), g = c.createGain(), lp = c.createBiquadFilter(); o.type = type; o.frequency.value = f; lp.type = 'lowpass'; lp.frequency.value = cut;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + att); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(lp); lp.connect(g); g.connect(dest || this.music); o.start(t); o.stop(t + dur + 0.05);
    };
    if (s === 0) for (const k of [1, 2]) for (const m of [chord[0] * 2, chord[1] * 2, chord[2] * 2]) v('sawtooth', root * m * (k === 1 ? 1.004 : 0.996), sp * 16.5, 0.028, 700 + I * 500, null, sp * 3);
    const arp = [0, 2, 3, 2, 1, 2, 3, 1, 0, 2, 3, 2, 1, 3, 2, 1][s];
    if (s % 2 === 0 || I > 0.5) v('triangle', root * 4 * chord[arp] * (bar % 2 && s > 11 ? 2 : 1), sp * 1.6, 0.05 + 0.03 * I, 2600, this.delay);
    if (I > 0.3) {
      if (s % 2 === 0) v('sawtooth', root * (s % 8 === 6 ? 2 : 1), sp * 1.7, 0.16 * I, 420 + (s % 4 === 0 ? 500 : 150));
      if (s % 4 === 0) { const o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12); g.gain.setValueAtTime(0.5 * I, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24); o.connect(g); g.connect(this.music); o.start(t); o.stop(t + 0.3); }
      const nz = (f, type, dur, gain) => { const b = c.createBufferSource(); b.buffer = this.noiseBuf; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); b.connect(fl); fl.connect(g); g.connect(this.music); b.start(t, Math.random()); b.stop(t + dur + 0.02); };
      if (s % 8 === 4) nz(1700, 'bandpass', 0.16, 0.3 * I);
      if (s % 2 === 1) nz(7500, 'highpass', 0.04, 0.09 * I);
    }
  }
}
