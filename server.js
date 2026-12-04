// Multiplayer server: serves the game files and runs matches over WebSockets.
// Rooms: "public" lobbies (auto-split when full) plus private rooms joined by code.
// Run: npm install && npm start  (PORT env var supported, e.g. on Render)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game } from './shared/sim.js';
import { MATCH } from './shared/config.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const PUBLIC = new Set(['index.html', 'client.js', 'shared/map.js', 'shared/config.js', 'shared/sim.js']);

// ---------- rooms ----------
const rooms = new Map();   // code -> { game, priv, bots }
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
function getRoom(code, bots) {
  code = cleanCode(code);
  if (code) {                                  // private room
    let r = rooms.get(code);
    if (!r) { r = { game: new Game({ botFill: bots ? MATCH.botFill : 0 }), priv: true, code }; rooms.set(code, r); console.log('room created', code, bots ? 'with bots' : 'no bots'); }
    return r;
  }
  // public: first lobby with space, else open a new one
  for (const [c, r] of rooms) if (!r.priv && r.game.humans < MATCH.maxPlayers) return r;
  let n = 1; while (rooms.has('PUBLIC' + n)) n++;
  const r = { game: new Game(), priv: false, code: 'PUBLIC' + n }; rooms.set(r.code, r); return r;
}
function stats() {
  let pub = 0, priv = 0, lobbies = 0;
  for (const r of rooms.values()) { const h = r.game.humans; if (r.priv) priv += h; else { pub += h; lobbies++; } }
  return { online: pub + priv, public: pub, private: priv, lobbies, maxPerLobby: MATCH.maxPlayers };
}

// ---------- http ----------
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/health') { res.writeHead(200); return res.end('ok'); }
  if (url === '/stats') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(stats())); }
  const rel = url === '/' ? 'index.html' : url.replace(/^\/+/, '');
  if (!PUBLIC.has(rel)) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(path.join(ROOT, rel), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(rel)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---------- websockets ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', ws => {
  let id = null, room = null, msgs = 0;
  const send = msg => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  ws.isAlive = true;
  ws.on('pong', () => ws.isAlive = true);
  ws.on('message', raw => {
    if (++msgs > 120) return;                  // flood guard: max ~120 msgs per second
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'join' && id === null) {
      room = getRoom(m.room, m.bots !== false);
      id = room.game.join(m.name, m.cls, send);
      if (id === null) { room = null; return; }
      send({ t: 'room', code: room.code, priv: room.priv });
    } else if (id !== null) room.game.message(id, m);
  });
  ws.on('close', () => { if (id !== null && room) room.game.leave(id); });
  ws.resetFlood = () => msgs = 0;
});
setInterval(() => { for (const ws of wss.clients) ws.resetFlood?.(); }, 1000);

// keep-alive (Render and other proxies drop idle sockets)
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 25000);

// ---------- game loop ----------
let last = performance.now();
setInterval(() => {
  const t = performance.now(), dt = Math.min(.1, (t - last) / 1000); last = t;
  for (const [code, r] of rooms) {
    if (r.game.humans === 0) { if (!r.emptySince) r.emptySince = t; if (t - r.emptySince > 60000) { rooms.delete(code); continue; } }
    else r.emptySince = 0;
    r.game.tick(dt);
  }
}, 1000 / 30);

server.listen(PORT, () => console.log(`Game server running on http://localhost:${PORT}`));
