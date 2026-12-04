// Multiplayer server: serves the game files and runs the match over WebSockets.
// Run: npm install && npm start  (PORT env var supported, e.g. on Render)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game } from './shared/sim.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const PUBLIC = new Set(['index.html', 'client.js', 'shared/map.js', 'shared/config.js', 'shared/sim.js']);

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/health') { res.writeHead(200); return res.end('ok'); }
  const rel = url === '/' ? 'index.html' : url.replace(/^\/+/, '');
  if (!PUBLIC.has(rel)) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(path.join(ROOT, rel), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(rel)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const game = new Game();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

wss.on('connection', ws => {
  let id = null;
  const send = msg => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  ws.isAlive = true;
  ws.on('pong', () => ws.isAlive = true);
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'join' && id === null) id = game.join(m.name, m.cls, send);
    else if (id !== null) game.message(id, m);
  });
  ws.on('close', () => { if (id !== null) game.leave(id); });
});

// keep-alive (Render and other proxies drop idle sockets)
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 25000);

let last = performance.now();
setInterval(() => { const t = performance.now(); game.tick(Math.min(.1, (t - last) / 1000)); last = t; }, 1000 / 30);

server.listen(PORT, () => console.log(`Game server running on http://localhost:${PORT}`));
