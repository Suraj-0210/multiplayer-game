// Multiplayer server for both games:
//   /         Bitfront FPS     (WebSocket /ws)
//   /racing/  Bitfront Racing  (WebSocket /ws-race)
// Each game has public lobbies (auto-split when full) plus private rooms joined by code.
// Run: npm install && npm start  (PORT env var supported, e.g. on Render)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game } from './shared/sim.js';
import { MATCH } from './shared/config.js';
import { RaceGame, RACE } from './racing/sim.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const FILES = {
  '/': 'index.html', '/index.html': 'index.html', '/client.js': 'client.js',
  '/shared/map.js': 'shared/map.js', '/shared/config.js': 'shared/config.js', '/shared/sim.js': 'shared/sim.js',
  '/racing/': 'racing/index.html', '/racing/index.html': 'racing/index.html', '/racing/client.js': 'racing/client.js',
  '/racing/track.js': 'racing/track.js', '/racing/sim.js': 'racing/sim.js',
};

// ---------- room manager (one per game) ----------
function roomManager(name, make, maxPlayers, botFill) {
  const rooms = new Map();
  const clean = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return {
    rooms,
    get(code, bots) {
      code = clean(code);
      if (code) {
        let r = rooms.get(code);
        if (!r) { r = { game: make({ botFill: bots ? botFill : 0 }), priv: true, code }; rooms.set(code, r); console.log(`[${name}] room ${code} created${bots ? '' : ' (no bots)'}`); }
        return r;
      }
      for (const r of rooms.values()) if (!r.priv && r.game.humans < maxPlayers) return r;
      let n = 1; while (rooms.has('PUBLIC' + n)) n++;
      const r = { game: make({}), priv: false, code: 'PUBLIC' + n }; rooms.set(r.code, r); return r;
    },
    stats() {
      let pub = 0, priv = 0, lobbies = 0;
      for (const r of rooms.values()) { const h = r.game.humans; if (r.priv) priv += h; else { pub += h; lobbies++; } }
      return { online: pub + priv, public: pub, private: priv, lobbies, maxPerLobby: maxPlayers };
    },
    tick(dt, t) {
      for (const [code, r] of rooms) {
        if (r.game.humans === 0) { r.emptySince ||= t; if (t - r.emptySince > 60000) { rooms.delete(code); continue; } } else r.emptySince = 0;
        r.game.tick(dt);
      }
    },
  };
}
const fps = roomManager('fps', o => new Game(o), MATCH.maxPlayers, MATCH.botFill);
const race = roomManager('race', o => new RaceGame(o), RACE.maxPlayers, RACE.botFill);

// ---------- http ----------
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const json = o => { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (url === '/health') { res.writeHead(200); return res.end('ok'); }
  if (url === '/stats') return json(fps.stats());
  if (url === '/racing/stats') return json(race.stats());
  if (url === '/racing') { res.writeHead(301, { Location: '/racing/' + ((req.url || '').includes('?') ? '?' + req.url.split('?')[1] : '') }); return res.end(); }
  const rel = FILES[url];
  if (!rel) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(path.join(ROOT, rel), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(rel)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---------- websockets ----------
function attach(wss, mgr) {
  wss.on('connection', ws => {
    let id = null, room = null, msgs = 0;
    const send = msg => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
    ws.isAlive = true; ws.on('pong', () => ws.isAlive = true);
    ws.resetFlood = () => msgs = 0;
    ws.on('message', raw => {
      if (++msgs > 120) return;                          // flood guard (~120 msgs/s)
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (m.t === 'join' && id === null) {
        room = mgr.get(m.room, m.bots !== false);
        id = room.game.join(m.name, m.cls ?? { color: m.color }, send);
        if (id === null) { room = null; return; }
        send({ t: 'room', code: room.code, priv: room.priv });
      } else if (id !== null) room.game.message(id, m);
    });
    ws.on('close', () => { if (id !== null && room) room.game.leave(id); });
  });
}
const wssFps = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
const wssRace = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
attach(wssFps, fps); attach(wssRace, race);
server.on('upgrade', (req, socket, head) => {
  const p = (req.url || '').split('?')[0];
  const wss = p === '/ws' ? wssFps : p === '/ws-race' ? wssRace : null;
  if (!wss) return socket.destroy();
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
setInterval(() => { for (const w of [wssFps, wssRace]) for (const ws of w.clients) ws.resetFlood?.(); }, 1000);
setInterval(() => { for (const w of [wssFps, wssRace]) for (const ws of w.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 25000);

// ---------- game loop ----------
let last = performance.now();
setInterval(() => { const t = performance.now(), dt = Math.min(.1, (t - last) / 1000); last = t; fps.tick(dt, t); race.tick(dt, t); }, 1000 / 30);

server.listen(PORT, () => console.log(`Server running: http://localhost:${PORT}  (racing: /racing/)`));
