// Finding the others: everyone who has the game open ends up in the same world.
// One player holds a well-known id at the public PeerJS broker and passes messages on; if that player leaves, another takes over.
// Messages are arrays: [kind, sender number, ...numbers]. Nothing but numbers is accepted, except packed speech in 'v'.
import { SERVER } from './config.js';
const VER = 'rri3', SLOTS = 3, MAX = 8;
const sound = (a) => a.length === 4 && Number.isInteger(a[1]) && Number.isInteger(a[2]) && typeof a[3] === 'string' && a[3].length < 700 && /^[A-Za-z0-9+/]+=*$/.test(a[3]);
const clean = (a, d = 0) => (d === 0 && Array.isArray(a) && a[0] === 'v' ? sound(a) : Array.isArray(a) && a.length < 400 && d < 4 && a.every((v, i) => (d === 0 && i === 0 ? typeof v === 'string' && v.length < 8 : typeof v === 'number' ? Number.isFinite(v) : Array.isArray(v) && clean(v, d + 1))));

export class Net {
  constructor(cb) { this.cb = cb; this.n = 0; this.host = false; this.peer = null; this.conns = new Map(); this.up = null; this.on = false; this.gen = 0; this.slot = 0; this.err = ''; this.seen = new Set(); this.ws = null; this.out = []; this.fails = 0; this.room = 1; }
  // The server from config.js, or one given in the address (?server=name.workers.dev).
  server() { const q = new URLSearchParams(location.search).get('server'); if (q && (/^[a-z0-9.-]+\.workers\.dev$/i.test(q) || (/^localhost:\d+$/.test(q) && location.hostname === 'localhost'))) return q; return new URLSearchParams(location.search).has('peer') ? '' : SERVER; }
  // What to tell the player: 'with' others, 'alone' but connected, 'wait' while connecting, 'blocked' when someone is there but cannot be reached, 'off' without a server.
  get status() { return this.n && this.seen.size ? 'with' : this.n && !this.lost ? 'alone' : this.lost || this.bad === 'off' ? 'off' : this.bad ? 'blocked' : 'wait'; }
  opts() { const q = new URLSearchParams(location.search).get('peer'); return q && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? { host: 'localhost', port: +q, path: '/', debug: 0 } : { debug: 0 }; }
  async start() {
    if (this.on) return; this.on = true; const g = ++this.gen; if (this.server() && !this.p2p) { this.fails = 0; this.dial(g); return; }
    if (!window.Peer) { try { await new Promise((ok, no) => { const s = document.createElement('script'); s.src = new URL('./peerjs.min.js', import.meta.url).href; s.onload = ok; s.onerror = no; document.head.append(s); }); } catch (e) { this.on = false; this.bad = 'off'; return; } }
    if (g === this.gen) { this.slot = 0; this.tryHost(g); }
  }
  // ---------- through the server ----------
  dial(g) {
    this.drop(); const host = this.server(), ws = this.ws = new WebSocket(`${host.startsWith('localhost') ? 'ws' : 'wss'}://${host}/room/${VER}-${this.room}`); let ok = false;
    this.later(g, 9000, () => { if (!ok && ws === this.ws) ws.close(); });
    ws.onmessage = (e) => {
      if (ws !== this.ws || typeof e.data !== 'string' || e.data.length > 30000) return; let L; try { L = JSON.parse(e.data); } catch (x) { return; } if (!Array.isArray(L)) return;
      for (const d of L) { if (!clean(d)) continue; if (d[0] === 'welcome') { ok = this.ever = true; clearTimeout(this.tm); this.fails = 0; this.bad = ''; this.n = d[2]; this.cb.ready(this.n); this.pump = setInterval(() => this.flush(), 66); } else if (d[0] === 'join') this.see(d[1]); else if (d[0] === 'left') this.gone(d[1]); else if (this.n && d[1] !== this.n) this.cb.msg(d); } this.lead();
    };
    ws.onclose = (e) => {
      if (g !== this.gen || ws !== this.ws) return; if (e.code === 4001) { this.room = this.room % 5 + 1; this.drop(); this.later(g, 200, () => this.dial(g)); return; }
      this.fails++; this.drop(); if (!ok) this.bad = 'off'; if (!this.ever && this.fails >= 3) { this.p2p = true; this.on = false; this.start(); return; } this.later(g, ok ? 700 : Math.min(15000, 900 * 2 ** this.fails), () => this.dial(g));
    };
  }
  lead() { if (this.ws) this.host = !!this.n && [...this.seen].every((m) => m > this.n); }
  flush() { const ws = this.ws; if (!this.out.length || !ws || ws.readyState !== 1) return; if (ws.bufferedAmount < 60000) ws.send(JSON.stringify(this.out.slice(0, 55))); this.out.length = 0; }

  // ---------- directly between the players ----------
  stop() { this.gen++; this.on = false; clearTimeout(this.tm); this.drop(); }
  drop() { clearInterval(this.pump); this.out.length = 0; const w = this.ws; this.ws = null; if (w) try { w.close(1000); } catch (e) { /* closed */ }
    const p = this.peer; this.lost = false; this.peer = null; this.host = false; this.up = null; this.conns.clear(); this.n = 0; for (const n of [...this.seen]) this.gone(n); if (p) try { p.destroy(); } catch (e) { /* already closed */ } }
  gone(n) { if (this.seen.delete(n)) this.cb.leave(n); }
  later(g, ms, fn) { clearTimeout(this.tm); this.tm = setTimeout(() => { if (g === this.gen) fn(); }, ms); }
  id() { return `${VER}-ruttnaplat-${this.slot}`; }

  // Claim the meeting place; if someone already has it, join them instead.
  tryHost(g) {
    this.drop(); const p = this.peer = new window.Peer(this.id(), this.opts()); let done = false;
    this.later(g, 15000, () => { if (!done) { this.bad = 'off'; this.retry(g); } });
    p.on('open', () => { if (g !== this.gen || p !== this.peer) return; done = true; clearTimeout(this.tm); this.host = true; this.lost = false; this.bad = ''; this.n = 1; this.cb.ready(1); });
    p.on('connection', (c) => {
      if (p !== this.peer) return; c.on('open', () => {
        if (p !== this.peer) return; let n = 2; while (this.conns.has(n)) n++; if (n > MAX) { c.close(); return; } this.conns.set(n, c); c.send(['welcome', 0, n]); this.see(n);
        for (const m of this.conns.keys()) if (m !== n) c.send(['join', m]);
        c.on('data', (d) => { if (!clean(d) || d[1] !== n) return; for (const [m, q] of this.conns) if (m !== n && q.open) q.send(d); this.cb.msg(d); });
        const bye = () => { if (this.conns.get(n) !== c) return; this.conns.delete(n); for (const q of this.conns.values()) if (q.open) q.send(['left', n]); this.gone(n); }; c.on('close', bye); c.on('error', bye);
        c.on('iceStateChanged', (s) => { if (s === 'failed' || s === 'closed') bye(); });
      });
    });
    p.on('disconnected', () => { if (p === this.peer && this.host) this.lost = true; if (p === this.peer && this.host) this.later(g, 2500, () => { try { p.reconnect(); } catch (e) { this.retry(g); } }); });
    p.on('error', (e) => { this.err = e.type; if (g !== this.gen || p !== this.peer) return; if (e.type === 'unavailable-id' && !done) { done = true; this.join(g); } else if (!done || ['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) { this.bad = 'off'; if (!this.conns.size) { done = true; this.retry(g, 9000); } } });
  }
  join(g) {
    this.drop(); const target = this.id(), p = this.peer = new window.Peer(this.opts()); let ok = false;
    const fail = () => { if (g !== this.gen || p !== this.peer) return; if (!ok && this.err !== 'peer-unavailable') this.bad = ['network', 'server-error', 'socket-error', 'socket-closed'].includes(this.err) ? 'off' : 'blocked'; if (!ok) this.slot = (this.slot + 1) % SLOTS; else this.slot = 0; this.retry(g, ok ? 300 + Math.random() * 1800 : 400); };
    this.later(g, 14000, fail);
    p.on('open', () => {
      if (p !== this.peer) return; const c = p.connect(target, { serialization: 'json', reliable: true }); this.up = c;
      c.on('data', (d) => { if (p !== this.peer || !clean(d)) return; if (d[0] === 'welcome') { ok = true; this.bad = ''; clearTimeout(this.tm); this.n = d[2]; this.cb.ready(this.n); this.see(1); } else if (d[0] === 'join') this.see(d[1]); else if (d[0] === 'left') this.gone(d[1]); else if (this.n) this.cb.msg(d); });
      c.on('close', fail); c.on('error', fail); c.on('iceStateChanged', (s) => { if (s === 'failed') fail(); });
    });
    p.on('error', (e) => { this.err = e.type; if (e.type === 'peer-unavailable' && !ok) this.slot = (this.slot + SLOTS - 1) % SLOTS; if (!ok || e.type === 'peer-unavailable') fail(); });
  }
  retry(g, ms = 1500) { this.drop(); this.later(g, ms, () => this.tryHost(g)); }
  see(n) { if (n === this.n || this.seen.has(n)) return; this.seen.add(n); this.cb.join(n); }
  send(kind, ...a) { if (!this.n || !this.seen.size) return; const d = [kind, this.n, ...a]; if (this.ws) { if (this.out.length < 55) this.out.push(d); return; } if (this.host) { for (const c of this.conns.values()) if (c.open && !(c.dataChannel && c.dataChannel.bufferedAmount > 120000)) c.send(d); } else if (this.up && this.up.open && !(this.up.dataChannel && this.up.dataChannel.bufferedAmount > 120000)) this.up.send(d); }
}
