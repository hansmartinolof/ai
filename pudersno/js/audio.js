// All sound is synthesised. The engine is a two-cylinder two-stroke modelled as a train of exhaust pulses,
// one per firing, ringing a tuned pipe; it runs in an AudioWorklet so misfires and uneven idle are per-pulse.
const ENGINE_WORKLET = `
class TwoStroke extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: 'rpm', defaultValue: 1500, automationRate: 'k-rate' }, { name: 'thr', defaultValue: 0, automationRate: 'k-rate' }, { name: 'load', defaultValue: 0, automationRate: 'k-rate' }]; }
  constructor() {
    super(); this.ph = 0; this.cyl = 0; this.t = [9, 9]; this.a = [0, 0]; this.jit = 0; this.seed = 12345;
    this.rpm = 1500; this.thr = 0; this.f = [{ l: 0, b: 0 }, { l: 0, b: 0 }, { l: 0, b: 0 }]; this.lp = 0; this.dc = 0; this.dcx = 0; this.miss = 0;
  }
  rnd() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }
  svf(s, x, fc, q) { const f = 2 * Math.sin(Math.PI * Math.min(fc, sampleRate * 0.22) / sampleRate); const h = x - s.l - q * s.b; s.b += f * h; s.l += f * s.b; return s.b; }
  process(inputs, outputs, p) {
    const out = outputs[0][0], n = out.length, sr = sampleRate, rpmT = p.rpm[0], thrT = p.thr[0], load = p.load[0];
    for (let i = 0; i < n; i++) {
      this.rpm += (rpmT - this.rpm) * 0.0008; this.thr += (thrT - this.thr) * 0.002;
      const rpm = this.rpm, thr = this.thr, fire = rpm / 60 * 2; // two firings per revolution
      this.ph += fire / sr * (1 + this.jit);
      if (this.ph >= 1) {
        this.ph -= 1; this.cyl ^= 1;
        // light load: a two-stroke four-strokes, firing properly only now and then. That is the ring-ding at idle.
        const lean = 1 - Math.min(1, thr * 2.2 + Math.max(0, rpm - 5200) / 2500);
        let amp = 0.5 + 0.5 * thr;
        if (this.rnd() < lean * 0.42 || this.miss > 0) { amp *= 0.18 + 0.2 * this.rnd(); this.miss = this.miss > 0 ? this.miss - 1 : (this.rnd() < lean * 0.5 ? 1 : 0); }
        else amp *= 0.82 + 0.36 * this.rnd();
        if (this.cyl) amp *= 0.93;
        this.a[this.cyl] = amp; this.t[this.cyl] = 0;
        this.jit = (this.rnd() - 0.5) * (0.03 + 0.16 * lean);
      }
      // exhaust pulse: fast rise, decay over about one firing period, with a burst of gas noise riding on it
      let x = 0; const dec = fire * 2.6, dt = 1 / sr;
      for (let c = 0; c < 2; c++) { const t = this.t[c]; if (t < 0.05) { const e = Math.exp(-t * dec) * (1 - Math.exp(-t * 9000)); x += this.a[c] * e * (1 + (this.rnd() - 0.5) * (0.5 + 1.1 * thr)); this.t[c] = t + dt; } }
      // tuned pipe: resonances that climb with revs, and come alive once the engine is on the pipe
      const pipe = Math.min(1, Math.max(0, (rpm - 4800) / 2600)), k = rpm / 8000;
      const y = this.svf(this.f[0], x, 190 + 520 * k, 0.55) * 1.5 + this.svf(this.f[1], x, 620 + 1250 * k, 0.32) * (0.55 + 1.5 * pipe) + this.svf(this.f[2], x, 2100 + 1900 * k, 0.5) * (0.12 + 0.5 * pipe * thr);
      this.lp += (x - this.lp) * 0.09;
      let s = y * (0.55 + 0.75 * thr + 0.25 * load) + this.lp * 0.9;
      s = Math.tanh(s * (1.5 + 2.4 * thr));
      this.dc += (s - this.dc) * 0.0006; out[i] = (s - this.dc) * 0.6;
    }
    return true;
  }
}
registerProcessor('two-stroke', TwoStroke);`;

export class Audio {
  constructor() { this.ctx = null; this.ready = false; this.muted = false; this.vol = 0.8; }
  async init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const ctx = this.ctx = new AC();
    await this.build(ctx);
    this.ready = true;
  }
  async build(ctx) {
    const master = this.master = ctx.createGain(); master.gain.value = this.muted ? 0 : this.vol;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.2;
    master.connect(comp); comp.connect(ctx.destination);
    // noise source shared by wind, track and snow
    const nb = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), d = nb.getChannelData(0); let b0 = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b0 = 0.985 * b0 + 0.15 * w; d[i] = w * 0.6 + b0 * 1.2; }
    const noise = () => { const s = ctx.createBufferSource(); s.buffer = nb; s.loop = true; s.playbackRate.value = 0.8 + Math.random() * 0.4; s.start(); return s; };
    const chain = (src, type, f, q, gain) => { const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = ctx.createGain(); g.gain.value = gain; src.connect(fl); fl.connect(g); g.connect(master); return { fl, g }; };
    // engine
    const eg = this.engGain = ctx.createGain(); eg.gain.value = 0.55;
    const tone = this.engTone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 5200; tone.Q.value = 0.4;
    eg.connect(tone); tone.connect(master);
    try {
      const url = URL.createObjectURL(new Blob([ENGINE_WORKLET], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      const node = this.eng = new AudioWorkletNode(ctx, 'two-stroke', { numberOfInputs: 0, outputChannelCount: [1] });
      node.connect(eg); this.pRpm = node.parameters.get('rpm'); this.pThr = node.parameters.get('thr'); this.pLoad = node.parameters.get('load');
    } catch (e) {
      // fallback: plain oscillators on the firing frequency through a waveshaper
      const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), o3 = ctx.createOscillator(); o1.type = 'sawtooth'; o2.type = 'square'; o3.type = 'sawtooth';
      const ws = ctx.createWaveShaper(), cv = new Float32Array(256); for (let i = 0; i < 256; i++) cv[i] = Math.tanh((i / 128 - 1) * 3); ws.curve = cv;
      const mix = ctx.createGain(); mix.gain.value = 0.3; const g2 = ctx.createGain(); g2.gain.value = 0.5; const g3 = ctx.createGain(); g3.gain.value = 0.25;
      o1.connect(mix); o2.connect(g2); g2.connect(mix); o3.connect(g3); g3.connect(mix); mix.connect(ws); ws.connect(eg); o1.start(); o2.start(); o3.start();
      this.osc = [o1, o2, o3];
    }
    // echo off the valley walls
    const send = ctx.createGain(); send.gain.value = 0.2; const d1 = ctx.createDelay(2), d2 = ctx.createDelay(2); d1.delayTime.value = 0.57; d2.delayTime.value = 0.93;
    const elp = ctx.createBiquadFilter(); elp.type = 'lowpass'; elp.frequency.value = 1300; const fb = ctx.createGain(); fb.gain.value = 0.3; const eo = ctx.createGain(); eo.gain.value = 0.55;
    tone.connect(send); send.connect(elp); elp.connect(d1); elp.connect(d2); d1.connect(fb); fb.connect(elp); d1.connect(eo); d2.connect(eo); eo.connect(master);
    this.echoSend = send;
    // track hiss and lug whine, wind, thrown snow
    this.track = chain(noise(), 'bandpass', 900, 1.2, 0); this.wind = chain(noise(), 'bandpass', 400, 0.5, 0); this.snow = chain(noise(), 'highpass', 2500, 0.3, 0);
    this.whine = ctx.createOscillator(); this.whine.type = 'triangle'; this.whineG = ctx.createGain(); this.whineG.gain.value = 0; this.whine.connect(this.whineG); this.whineG.connect(master); this.whine.start();
    this.nb = nb; this.thudSend = send;
  }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : this.vol, this.ctx.currentTime, 0.05); }
  update(s) {
    if (!this.ready) return; const t = this.ctx.currentTime, set = (p, v, k = 0.03) => p.setTargetAtTime(v, t, k);
    const fire = s.rpm / 60 * 2;
    if (this.pRpm) { set(this.pRpm, s.rpm, 0.01); set(this.pThr, s.thr, 0.02); set(this.pLoad, s.load, 0.05); }
    else { this.osc[0].frequency.setTargetAtTime(fire, t, 0.02); this.osc[1].frequency.setTargetAtTime(fire / 2, t, 0.02); this.osc[2].frequency.setTargetAtTime(fire * 2.01, t, 0.02); }
    set(this.engGain.gain, 0.3 + 0.4 * s.thr + 0.1 * Math.min(1, s.rpm / 8000));
    set(this.engTone.frequency, 2600 + 4200 * s.thr + s.rpm * 0.25);
    const vt = Math.abs(s.vt);
    set(this.track.fl.frequency, 500 + vt * 70); set(this.track.g.gain, Math.min(0.16, vt * 0.006) * (s.ground ? 1 : 0.5));
    set(this.whine.frequency, 40 + vt * 29); set(this.whineG.gain, Math.min(0.035, vt * 0.0015));
    set(this.wind.fl.frequency, 250 + s.speed * 28); set(this.wind.g.gain, Math.min(0.5, s.speed * s.speed * 0.0004) + 0.015, 0.1);
    set(this.snow.g.gain, Math.min(0.22, (Math.abs(s.slip) * 0.008 + s.speed * 0.0025) * (s.ground ? 1 : 0)), 0.05);
  }
  // Ice cracking under the sled, or a splash when wet is true.
  crack(wet) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, s = ctx.createBufferSource(); s.buffer = this.nb;
    const f = ctx.createBiquadFilter(); f.type = wet ? 'bandpass' : 'highpass'; f.frequency.value = wet ? 900 : 2600; f.Q.value = wet ? 0.6 : 2;
    const g = ctx.createGain(), len = wet ? 1.1 : 0.16; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(wet ? 0.7 : 0.5, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f); f.connect(g); g.connect(this.master); g.connect(this.thudSend); s.start(t, Math.random() * 2); s.stop(t + len + 0.05);
  }
  // Muffled thump: landings, trees, the sled dropping back on its skis.
  thud(strength) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, k = Math.min(1, strength);
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(95 + 40 * k, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.22);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.75 * k + 0.1, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    o.connect(g); g.connect(this.master); g.connect(this.thudSend); o.start(t); o.stop(t + 0.45);
    const s = ctx.createBufferSource(); s.buffer = this.nb; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(900 + 1500 * k, t); f.frequency.exponentialRampToValueAtTime(180, t + 0.5);
    const g2 = ctx.createGain(); g2.gain.setValueAtTime(0.0001, t); g2.gain.exponentialRampToValueAtTime(0.5 * k + 0.05, t + 0.02); g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    s.connect(f); f.connect(g2); g2.connect(this.master); s.start(t, Math.random() * 2); s.stop(t + 0.75);
  }
}
export { ENGINE_WORKLET };
