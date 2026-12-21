// Road Rage Island: the meeting place. Passes messages between players; knows nothing about the game itself.
// Every frame from a client is a JSON array of messages: [kind, sender number, ...numbers].
import { DurableObject } from 'cloudflare:workers';

const MAX_PLAYERS = 8, MAX_BYTES = 24000, MAX_FRAMES = 45;      // frames per second and player
const okOrigin = (o, env) => (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).includes(o);

export default {
  async fetch(request, env) {
    const url = new URL(request.url), m = url.pathname.match(/^\/room\/([a-z0-9-]{1,32})$/);
    if (m) {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket krävs', { status: 426 });
      if (!okOrigin(request.headers.get('Origin') || '', env)) return new Response('Fel avsändare', { status: 403 });
      return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(request);
    }
    if (url.pathname !== '/') return new Response('Finns inte', { status: 404 });
    const play = `${env.GAME_URL}?server=${url.host}`;
    return new Response(`<!DOCTYPE html><html lang="sv"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Road Rage Island, server</title><body style="font:18px/1.5 system-ui;background:#0d0e10;color:#f5efe4;max-width:34em;margin:12vh auto;padding:0 20px"><h1 style="color:#ff5a12">Servern är igång</h1><p>Adress: <b style="user-select:all">${url.host}</b></p><p><a style="display:inline-block;background:#ff5a12;color:#0d0e10;font-weight:800;padding:10px 22px;text-decoration:none" href="${play}">Spela via servern</a></p><p>Skicka adressen till Claude, så blir servern standard för alla som öppnar spelet.</p>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.seen = new Map(); this.rate = new Map(); this.swept = Date.now(); }
  players() { return this.ctx.getWebSockets().map((ws) => ({ ws, n: (ws.deserializeAttachment() || {}).n })).filter((p) => p.n && p.ws.readyState === 1); }
  async fetch() {
    const [client, server] = Object.values(new WebSocketPair()), all = this.players(); this.ctx.acceptWebSocket(server);
    if (all.length >= MAX_PLAYERS) { server.close(4001, 'full'); return new Response(null, { status: 101, webSocket: client }); }
    let n = 1; while (all.some((p) => p.n === n)) n++;
    server.serializeAttachment({ n }); const now = Date.now(); for (const p of all) if (!this.seen.has(p.n)) this.seen.set(p.n, now); this.seen.set(n, now);
    server.send(JSON.stringify([['welcome', 0, n], ...all.map((p) => ['join', p.n])])); this.cast([['join', n]], n);
    return new Response(null, { status: 101, webSocket: client });
  }
  cast(data, from) { const s = typeof data === 'string' ? data : JSON.stringify(data); for (const p of this.players()) if (p.n !== from) try { p.ws.send(s); } catch (e) { /* closing */ } }
  webSocketMessage(ws, msg) {
    const { n } = ws.deserializeAttachment() || {}, now = Date.now(); if (!n) return;
    const r = this.rate.get(n) || { t: now, c: 0 }; if (now - r.t > 1000) { r.t = now; r.c = 0; } this.rate.set(n, r); if (++r.c > MAX_FRAMES) return; this.seen.set(n, now);
    if (typeof msg !== 'string' || msg.length > MAX_BYTES) return; let d; try { d = JSON.parse(msg); } catch (e) { return; }
    // nobody may speak for someone else
    if (!Array.isArray(d) || d.length > 60 || !d.every((m) => Array.isArray(m) && typeof m[0] === 'string' && m[0].length < 8 && !['welcome', 'join', 'left'].includes(m[0]) && m[1] === n)) return;
    this.cast(msg, n);
    if (now - this.swept > 8000) { this.swept = now; for (const p of this.players()) if (now - (this.seen.get(p.n) || now) > 25000) { try { p.ws.close(4002, 'tyst'); } catch (e) { /* gone */ } this.bye(p.ws); } }
  }
  bye(ws) { const { n } = ws.deserializeAttachment() || {}; if (!n) return; ws.serializeAttachment({}); this.seen.delete(n); this.rate.delete(n); this.cast([['left', n]], n); }
  webSocketClose(ws, code) { this.bye(ws); try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch (e) { /* already closed */ } }
  webSocketError(ws) { this.bye(ws); }
}
