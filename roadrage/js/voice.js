// Proximity voice chat. Speech is packed (16 kHz, 4 bits per sample) and rides along with the ordinary game messages,
// so it works on every network the game works on. Nothing is sent while the microphone is off, nobody is near, or you are silent.
import { clamp } from './util.js';

export const NEAR = 90, FAR = 600, RATE = 16000, FRAME = 960;      // metres; samples per packet (60 ms)
export const loudness = (d) => (d <= NEAR ? 1 : d >= FAR ? 0 : Math.pow(1 - (d - NEAR) / (FAR - NEAR), 1.7));

// ---------- IMA ADPCM ----------
const STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767], ADJ = [-1, -1, -1, -1, 2, 4, 6, 8];
const next = (s, code) => { const st = STEP[s.i]; let d = st >> 3; if (code & 4) d += st; if (code & 2) d += st >> 1; if (code & 1) d += st >> 2; s.p = clamp(s.p + (code & 8 ? -d : d), -32768, 32767); s.i = clamp(s.i + ADJ[code & 7], 0, 88); return s.p; };
export function encode(f32, state) {
  const out = new Uint8Array(3 + (f32.length >> 1)); out[0] = state.p & 255; out[1] = (state.p >> 8) & 255; out[2] = state.i;      // each packet can be decoded on its own
  for (let k = 0; k < f32.length; k++) { const x = clamp(Math.round(f32[k] * 32767), -32768, 32767), st = STEP[state.i]; let d = x - state.p, c = 0; if (d < 0) { c = 8; d = -d; } if (d >= st) { c |= 4; d -= st; } if (d >= st >> 1) { c |= 2; d -= st >> 1; } if (d >= st >> 2) c |= 1; next(state, c); out[3 + (k >> 1)] |= k & 1 ? c << 4 : c; }
  let s = ''; for (const b of out) s += String.fromCharCode(b); return btoa(s);
}
export function decode(b64) {
  const s = atob(b64); if (s.length !== 3 + FRAME / 2) return null; const p = s.charCodeAt(0) | (s.charCodeAt(1) << 8), st = { p: p > 32767 ? p - 65536 : p, i: clamp(s.charCodeAt(2), 0, 88) }, o = new Float32Array(FRAME);
  for (let k = 0; k < FRAME; k++) { const b = s.charCodeAt(3 + (k >> 1)); o[k] = next(st, k & 1 ? b >> 4 : b & 15) / 32768; } return o;
}

// Runs on the audio thread: averages the microphone down to 16 kHz and hands over 60 ms at a time.
const WORKLET = `class Cap extends AudioWorkletProcessor { constructor(){ super(); this.b=new Float32Array(${FRAME}); this.n=0; this.s=0; this.c=0; this.t=0; this.k=${RATE}/sampleRate; }
  process(I){ const x=I[0]&&I[0][0]; if(!x) return true; for(let i=0;i<x.length;i++){ this.s+=x[i]; this.c++; this.t+=this.k; if(this.t>=1){ this.t-=1; this.b[this.n++]=this.s/this.c; this.s=0; this.c=0; if(this.n===${FRAME}){ this.port.postMessage(this.b.slice()); this.n=0; } } } return true; } }
registerProcessor('cap', Cap);`;

export class Voice {
  // api: { audio, net, near(): anyone close enough and listening }
  constructor(api) { this.api = api; this.want = false; this.hear = true; this.state = 'off'; this.sending = false; this.floor = 0.004; this.hang = 0; this.seq = 0; this.enc = { p: 0, i: 0 }; this.peers = new Map(); this.heard = 0; this.gen = 0; }
  // Must be called from a tap or key press the first time, so that the browser may ask for permission.
  async mic(on) {
    this.want = on; const g = ++this.gen; if (!on) { this.release(); this.state = 'off'; return 'off'; } if (this.stream) { this.state = 'on'; return 'on'; }
    const { audio } = this.api; audio.init(); const c = audio.ctx; if (!c || !c.audioWorklet || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { this.want = false; this.state = 'off'; return 'none'; }
    this.state = 'wait'; try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch (e) { /* only Safari has it */ }
    let s; try { s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); } catch (e) { if (g === this.gen) { this.want = false; this.state = 'off'; this.session(); } return e && e.name === 'NotFoundError' ? 'none' : 'denied'; }
    if (g !== this.gen) { s.getTracks().forEach((t) => t.stop()); return this.state; }
    try { if (!this.loaded) { const u = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })); await c.audioWorklet.addModule(u); URL.revokeObjectURL(u); this.loaded = true; } } catch (e) { s.getTracks().forEach((t) => t.stop()); this.want = false; this.state = 'off'; this.session(); return 'none'; }
    if (g !== this.gen) { s.getTracks().forEach((t) => t.stop()); return this.state; }
    this.stream = s; this.src = c.createMediaStreamSource(s); this.hp = c.createBiquadFilter(); this.hp.type = 'highpass'; this.hp.frequency.value = 110; this.node = new AudioWorkletNode(c, 'cap'); this.sink = c.createGain(); this.sink.gain.value = 0;
    this.src.connect(this.hp); this.hp.connect(this.node); this.node.connect(this.sink); this.sink.connect(c.destination); this.node.port.onmessage = (e) => this.frame(e.data); if (c.state === 'suspended') c.resume();
    for (const t of s.getTracks()) t.onended = () => { if (this.stream === s) { this.release(); this.state = 'off'; } }; this.state = 'on'; return 'on';
  }
  session() { try { if (navigator.audioSession) navigator.audioSession.type = 'auto'; } catch (e) { /* ignore */ } }
  release() { this.sending = false; this.prev = null; if (!this.stream) return; for (const t of this.stream.getTracks()) { t.onended = null; t.stop(); } this.node.port.onmessage = null; for (const n of [this.src, this.hp, this.node, this.sink]) n.disconnect(); this.stream = null; this.session(); }
  // Phone locked or menu open: let go of the microphone but remember the choice.
  pause() { this.gen++; this.release(); this.state = 'off'; }
  frame(x) {
    let e = 0; for (let i = 0; i < x.length; i++) e += x[i] * x[i]; e = Math.sqrt(e / x.length); this.floor = e < this.floor ? this.floor * 0.7 + e * 0.3 : Math.min(0.03, this.floor * 1.012 + 1e-6);
    const talk = e > Math.max(0.0075, this.floor * 2.6); this.hang = talk ? 7 : this.hang - 1; const go = this.hang > 0 && this.api.near(); if (go && !this.sending && this.prev) this.post(this.prev); if (go) this.post(x); this.prev = go ? null : x; this.sending = go;
  }
  post(x) { this.api.net.send('v', this.seq = (this.seq + 1) % 65536, encode(x, this.enc)); }

  // ---------- the others ----------
  recv(n, b64) {
    const c = this.api.audio.ctx; if (!this.hear || !c || c.state !== 'running') return; const q = this.peer(n); if (!q) return; let f; try { f = decode(b64); } catch (e) { return; } if (!f) return; q.last = performance.now(); if (q.vol < 0.004) return;
    const t = c.currentTime; if (q.t < t + 0.015) q.t = Math.ceil((t + 0.13) * RATE) / RATE; else if (q.t > t + 0.6) return; const b = c.createBuffer(1, FRAME, RATE); b.copyToChannel(f, 0); const s = c.createBufferSource(); s.buffer = b; s.connect(q.lp); s.start(q.t); q.t += FRAME / RATE; this.heard++;
  }
  peer(n) {
    let q = this.peers.get(n); if (q) return q; const c = this.api.audio.ctx; if (!c) return null; if (!this.bus) { this.bus = c.createDynamicsCompressor(); this.bus.threshold.value = -20; this.bus.ratio.value = 4; const g = c.createGain(); g.gain.value = 1.7; this.bus.connect(g); g.connect(c.destination); }
    q = { t: 0, last: -1e9, vol: 0, lp: c.createBiquadFilter(), g: c.createGain(), pan: c.createStereoPanner ? c.createStereoPanner() : null }; q.lp.type = 'lowpass'; q.g.gain.value = 0; q.lp.connect(q.g); if (q.pan) { q.g.connect(q.pan); q.pan.connect(this.bus); } else q.g.connect(this.bus); this.peers.set(n, q); return q;
  }
  talking(n) { const q = this.peers.get(n); return !!q && this.hear && performance.now() - q.last < 350 && q.vol > 0.01; }
  place(n, dist, pan) { const c = this.api.audio.ctx, q = c && this.peer(n); if (!q) return; q.vol = this.hear ? loudness(dist) : 0; const t = c.currentTime; q.g.gain.setTargetAtTime(q.vol, t, 0.08); q.lp.frequency.setTargetAtTime(1400 + 6600 * q.vol, t, 0.1); if (q.pan) q.pan.pan.setTargetAtTime(clamp(pan, -1, 1) * 0.75, t, 0.08); }
  drop(n) { const q = this.peers.get(n); if (q) { q.g.disconnect(); this.peers.delete(n); } }
}
