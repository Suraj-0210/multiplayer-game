// Authoritative game logic. Runs inside the Node server, or inside the browser for offline practice.
import { CS, W, D, WALK, isWalk, rayWorld, rayBox, lineOfSight } from './map.js';
import { CLASSES, CLASS_IDS, PLAYER, PHYS, MATCH, damageAt, hitboxes, eyeHeight, moveBody, accelerate, friction } from './config.js';

const BOT_NAMES = ['Viper', 'Ghost', 'Rook', 'Nova', 'Blitz', 'Echo', 'Jinx', 'Talon', 'Pixel', 'Frost', 'Havoc', 'Onyx', 'Zed', 'Kestrel'];
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
const rnd = (a, b) => a + Math.random() * (b - a);
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const cellOf = p => [Math.floor(p[0] / CS), Math.floor(p[2] / CS)];
const cellCenter = ([x, z]) => [(x + .5) * CS, 0, (z + .5) * CS];
const clean = s => String(s || '').replace(/[^\w \-.]/g, '').trim().slice(0, 16);

function bfs(from, to) {
  const key = (x, z) => z * W + x, prev = new Map([[key(...from), -1]]), q = [from];
  while (q.length) {
    const [x, z] = q.shift();
    if (x === to[0] && z === to[1]) break;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz, k = key(nx, nz);
      if (isWalk(nx, nz) && !prev.has(k)) { prev.set(k, key(x, z)); q.push([nx, nz]); }
    }
  }
  if (!prev.has(key(...to))) return [];
  const path = []; let k = key(...to);
  while (k !== -1) { path.push([k % W, Math.floor(k / W)]); k = prev.get(k); }
  return path.reverse();
}

export class Game {
  constructor(opts = {}) {
    this.opts = { ...MATCH, ...opts };
    this.players = new Map();
    this.nextId = 1;
    this.snapT = 0; this.rosterT = 0;
    this.startMatch();
  }

  // ---------- connections ----------
  join(name, cls, send) {
    const humans = [...this.players.values()].filter(p => !p.bot).length;
    if (humans >= this.opts.maxPlayers) { send({ t: 'full' }); return null; }
    const p = this.addPlayer(clean(name) || 'Player' + Math.floor(Math.random() * 900 + 100), cls, send, false);
    send({ t: 'welcome', id: p.id, endsAt: this.endsAt - now(), phase: this.phase });
    this.balanceBots();
    this.spawn(p);
    this.sendRoster();
    this.broadcast({ t: 'chat', n: '', m: `${p.name} joined` });
    return p.id;
  }
  leave(id) {
    const p = this.players.get(id); if (!p) return;
    this.players.delete(id);
    this.broadcast({ t: 'chat', n: '', m: `${p.name} left` });
    this.balanceBots(); this.sendRoster();
  }
  addPlayer(name, cls, send, bot) {
    const p = {
      id: this.nextId++, name, cls: CLASSES[cls] ? cls : 'rifle', send, bot,
      p: [0, 0, 0], v: [0, 0, 0], yaw: 0, pitch: 0, crouch: false, alive: false, hp: 100,
      kills: 0, deaths: 0, score: 0, streak: 0, lastHurt: 0, respawnAt: 0, lastShot: -1e9, spawnT: 0, hist: [], ping: 0,
      ai: bot ? { path: [], pathT: 0, target: null, seenT: 0, strafe: 1, strafeT: 0, jumpT: rnd(1, 4), grounded: true, wander: null } : null,
    };
    this.players.set(p.id, p);
    return p;
  }
  balanceBots() {
    const all = [...this.players.values()], humans = all.filter(p => !p.bot).length, bots = all.filter(p => p.bot);
    const want = humans === 0 ? 0 : Math.max(0, this.opts.botFill - humans);
    while (bots.length < want) {
      const used = new Set(all.map(p => p.name));
      const name = BOT_NAMES.find(n => !used.has(n)) || 'Bot' + this.nextId;
      const b = this.addPlayer(name, Math.random() < .6 ? 'rifle' : 'smg', null, true);
      bots.push(b); all.push(b); this.spawn(b);
    }
    while (bots.length > want) this.players.delete(bots.pop().id);
  }

  // ---------- messaging ----------
  send(p, msg) { if (p.send) try { p.send(msg); } catch { } }
  broadcast(msg, except) { for (const p of this.players.values()) if (p.id !== except) this.send(p, msg); }
  roster() { return [...this.players.values()].map(p => ({ id: p.id, name: p.name, cls: p.cls, k: p.kills, d: p.deaths, s: p.score, bot: p.bot, ping: p.ping })); }
  sendRoster() { this.broadcast({ t: 'roster', list: this.roster() }); }

  message(id, m) {
    const p = this.players.get(id); if (!p || !m || typeof m !== 'object') return;
    if (m.t === 'st' && p.alive && Array.isArray(m.p)) {
      const np = m.p.map(Number); if (np.some(n => !isFinite(n))) return;
      const t = now();
      // reject absurd teleports (anti-cheat lite)
      const last = p.hist[p.hist.length - 1];
      if (last && dist3(np, last.p) > (t - last.t) * 40 + 3) { this.send(p, { t: 'spawn', p: p.p, yaw: p.yaw }); return; }
      p.p = np; p.yaw = +m.y || 0; p.pitch = +m.x || 0; p.crouch = !!m.c;
      p.hist.push({ t, p: np.slice(), c: p.crouch }); while (p.hist.length && t - p.hist[0].t > 1) p.hist.shift();
    } else if (m.t === 'ping') this.send(p, { t: 'pong', c: m.c, s: now() });
    else if (m.t === 'rtt') p.ping = Math.max(0, Math.min(999, Math.round(+m.ms || 0)));
    else if (m.t === 'shot' && p.alive && this.phase === 'play') this.onShot(p, m);
    else if (m.t === 'cls' && CLASSES[m.cls]) { p.cls = m.cls; this.sendRoster(); }
    else if (m.t === 'chat') { const s = String(m.m || '').slice(0, 120).trim(); if (s) this.broadcast({ t: 'chat', n: p.name, m: s }); }
    else if (m.t === 'name') { const n = clean(m.name); if (n) { p.name = n; this.sendRoster(); } }
  }

  onShot(p, m) {
    const c = CLASSES[p.cls], t = now();
    if (t - p.lastShot < 60 / c.rpm * 0.8) return;           // fire-rate check
    p.lastShot = t; p.spawnT = 0;   // shooting ends spawn protection
    const o = (m.o || []).map(Number), dirs = (m.d || []).slice(0, c.pellets);
    const rt = isFinite(+m.rt) ? Math.min(t, Math.max(t - .5, +m.rt)) : t - .1;
    const eye = [p.p[0], p.p[1] + eyeHeight(p.crouch), p.p[2]];
    if (o.length !== 3 || o.some(n => !isFinite(n)) || dist3(o, eye) > 2) return;
    // relay tracers to others
    this.broadcast({ t: 'shot', id: p.id, o, e: (m.e || []).slice(0, c.pellets) }, p.id);
    const dmgBy = new Map();
    for (const h of (m.h || []).slice(0, c.pellets)) {
      const tgt = this.players.get(h.id), d = dirs[h.di];
      if (!tgt || !tgt.alive || tgt === p || !Array.isArray(d)) continue;
      const dn = d.map(Number), L = Math.hypot(...dn); if (!L) continue;
      const dir = dn.map(x => x / L);
      // lag compensation: rewind the target to where the shooter saw it (their render time), then check the ray
      const wall = rayWorld(o, dir, 300), wallT = wall ? wall.t : 300;
      let ok = false, distHit = 0;
      const samples = [rt - .07, rt, rt + .07].map(tm => this.posAt(tgt, tm));
      for (const s of samples) {
        const hb = hitboxes(s.p, s.c), mn = hb.body[0].map(v => v - .3), mx = hb.head[1].map(v => v + .3);
        const tt = rayBox(o, dir, mn, mx, wallT + .5);
        if (tt >= 0) { ok = true; distHit = tt; break; }
      }
      if (!ok) continue;
      const dmg = damageAt(p.cls, distHit, !!h.head);
      const prev = dmgBy.get(tgt) || { dmg: 0, head: false };
      dmgBy.set(tgt, { dmg: prev.dmg + dmg, head: prev.head || !!h.head });
    }
    for (const [tgt, { dmg, head }] of dmgBy) this.damage(p, tgt, dmg, head);
  }

  // Interpolated position of a player at server time tm, from their movement history
  posAt(pl, tm) {
    const h = pl.hist;
    if (!h.length) return { p: pl.p, c: pl.crouch };
    if (tm <= h[0].t) return h[0];
    for (let i = 1; i < h.length; i++) if (h[i].t >= tm) {
      const a = h[i - 1], b = h[i], k = (tm - a.t) / ((b.t - a.t) || 1);
      return { p: a.p.map((v, j) => v + (b.p[j] - v) * k), c: b.c };
    }
    return h[h.length - 1];
  }
  get humans() { let n = 0; for (const p of this.players.values()) if (!p.bot) n++; return n; }

  damage(att, tgt, dmg, head) {
    if (!tgt.alive || this.phase !== 'play' || now() - tgt.spawnT < 1.5) return;   // spawn protection
    tgt.hp = Math.max(0, tgt.hp - dmg); tgt.lastHurt = now();
    const hit = { t: 'hit', by: att.id, to: tgt.id, dmg: Math.round(dmg), head, hp: Math.round(tgt.hp), from: att.p };
    this.send(att, hit); this.send(tgt, hit);
    if (tgt.ai && !tgt.ai.target) { tgt.ai.target = att.id; tgt.ai.seenT = now() - .2; }
    if (tgt.hp <= 0) this.kill(att, tgt, head);
  }
  kill(att, tgt, head) {
    tgt.alive = false; tgt.deaths++; tgt.streak = 0; tgt.respawnAt = now() + this.opts.respawn; tgt.hist = [];
    att.kills++; att.streak++; att.score += head ? 150 : 100;
    this.broadcast({ t: 'kill', k: att.id, v: tgt.id, kn: att.name, vn: tgt.name, head, w: att.cls, streak: att.streak });
    this.sendRoster();
    if (att.kills >= this.opts.killLimit) this.endMatch();
  }

  // ---------- spawning ----------
  spawn(p) {
    const others = [...this.players.values()].filter(o => o.alive && o !== p);
    let best = null, bestD = -1;
    for (let i = 0; i < 24; i++) {
      const c = WALK[Math.floor(Math.random() * WALK.length)];
      const pos = cellCenter(c);
      const d = others.length ? Math.min(...others.map(o => dist3(o.p, pos))) : Math.random();
      if (d > bestD) { bestD = d; best = pos; }
    }
    p.p = best; p.v = [0, 0, 0]; p.hp = PLAYER.maxHp; p.alive = true; p.crouch = false;
    p.spawnT = now(); p.yaw = Math.random() * Math.PI * 2; p.hist = [{ t: now(), p: best.slice(), c: false }];
    if (p.ai) { p.ai.path = []; p.ai.target = null; }
    this.send(p, { t: 'spawn', p: best, yaw: p.yaw, hp: p.hp });
  }

  // ---------- match flow ----------
  startMatch() {
    this.phase = 'play'; this.endsAt = now() + this.opts.duration;
    for (const p of this.players.values()) { p.kills = p.deaths = p.score = p.streak = 0; this.spawn(p); }
    this.broadcast({ t: 'start', endsAt: this.opts.duration });
    this.sendRoster();
  }
  endMatch() {
    if (this.phase !== 'play') return;
    this.phase = 'end'; this.endsAt = now() + this.opts.intermission;
    for (const p of this.players.values()) p.alive = false;
    this.broadcast({ t: 'end', board: this.roster().sort((a, b) => b.s - a.s), next: this.opts.intermission });
  }

  // ---------- simulation ----------
  tick(dt) {
    const t = now();
    if (this.phase === 'play' && t >= this.endsAt) this.endMatch();
    else if (this.phase === 'end' && t >= this.endsAt) this.startMatch();
    for (const p of this.players.values()) {
      if (this.phase !== 'play') continue;
      if (!p.alive) { if (t >= p.respawnAt) this.spawn(p); continue; }
      if (p.hp < PLAYER.maxHp && t - p.lastHurt > PLAYER.regenDelay) p.hp = Math.min(PLAYER.maxHp, p.hp + PLAYER.regenRate * dt);
      if (p.bot) this.botThink(p, dt, t);
    }
    this.snapT += dt;
    if (this.snapT >= 1 / 20) {
      this.snapT = 0;
      const ps = [...this.players.values()].map(p => [p.id, +p.p[0].toFixed(2), +p.p[1].toFixed(2), +p.p[2].toFixed(2), +p.yaw.toFixed(2), +p.pitch.toFixed(2), p.crouch ? 1 : 0, p.alive ? 1 : 0, Math.round(p.hp), p.cls]);
      this.broadcast({ t: 'snap', ps, ts: t, tl: Math.max(0, this.endsAt - t), ph: this.phase });
    }
    this.rosterT += dt; if (this.rosterT > 2) { this.rosterT = 0; this.sendRoster(); }
  }

  // ---------- bots ----------
  botThink(b, dt, t) {
    const ai = b.ai, c = CLASSES[b.cls];
    const eye = [b.p[0], b.p[1] + PLAYER.eye, b.p[2]];
    // pick visible enemy
    let tgt = null, tgtD = Infinity;
    for (const o of this.players.values()) {
      if (o === b || !o.alive) continue;
      const d = dist3(o.p, b.p); if (d > 70) continue;
      const aim = [o.p[0], o.p[1] + (o.crouch ? 0.9 : 1.3), o.p[2]];
      if (d < tgtD && lineOfSight(eye, aim)) { tgt = o; tgtD = d; }
    }
    if (tgt && ai.target !== tgt.id) { ai.target = tgt.id; ai.seenT = t; }
    if (!tgt) ai.target = null;

    let wx = 0, wz = 0;
    if (tgt) {
      const dx = tgt.p[0] - b.p[0], dz = tgt.p[2] - b.p[2];
      b.yaw = Math.atan2(-dx, -dz);
      b.pitch = Math.atan2(tgt.p[1] + 1.2 - eye[1], Math.hypot(dx, dz));
      ai.strafeT -= dt; if (ai.strafeT <= 0) { ai.strafe = Math.random() < .5 ? -1 : 1; ai.strafeT = rnd(.4, 1.1); }
      const L = Math.hypot(dx, dz) || 1, fx = dx / L, fz = dz / L;
      wx = -fz * ai.strafe; wz = fx * ai.strafe;
      if (tgtD > 22) { wx += fx * .8; wz += fz * .8; } else if (tgtD < 7) { wx -= fx * .6; wz -= fz * .6; }
      // shoot after reaction time
      if (t - ai.seenT > rnd(.5, .9) && t - b.lastShot > 60 / c.rpm * rnd(1.8, 2.8) && t - tgt.spawnT > 1.5) {
        b.lastShot = t;
        const tv = tgt.hist.length > 1 ? dist3(tgt.hist[tgt.hist.length - 1].p, tgt.hist[0].p) : 0;
        const chance = Math.max(.05, .3 - tgtD * .004 - Math.min(tv, 6) * .03);
        const hit = Math.random() < chance, head = hit && Math.random() < .15;
        const aim = [tgt.p[0] + (hit ? 0 : rnd(-1.5, 1.5)), tgt.p[1] + (head ? 1.55 : 1.1) + (hit ? 0 : rnd(-.6, .9)), tgt.p[2] + (hit ? 0 : rnd(-1.5, 1.5))];
        this.broadcast({ t: 'shot', id: b.id, o: eye, e: [aim] });
        if (hit) this.damage(b, tgt, damageAt(b.cls, tgtD, head), head);
      }
    } else {
      // navigate toward the nearest living player (or wander)
      ai.pathT -= dt;
      if (ai.pathT <= 0 || !ai.path.length) {
        ai.pathT = rnd(.8, 1.5);
        let goal = null, gd = Infinity;
        for (const o of this.players.values()) if (o !== b && o.alive) { const d = dist3(o.p, b.p); if (d < gd) { gd = d; goal = cellOf(o.p); } }
        if (!goal || Math.random() < .25) goal = ai.wander || (ai.wander = WALK[Math.floor(Math.random() * WALK.length)]);
        const from = cellOf(b.p);
        ai.path = isWalk(...from) ? bfs(from, goal).slice(1) : [];
        if (!ai.path.length) ai.wander = null;
      }
      const next = ai.path[0];
      if (next) {
        const c2 = cellCenter(next), dx = c2[0] - b.p[0], dz = c2[2] - b.p[2], L = Math.hypot(dx, dz);
        if (L < 0.8) ai.path.shift();
        else { wx = dx / L; wz = dz / L; b.yaw = b.yaw + (Math.atan2(-dx, -dz) - b.yaw) * 0; b.yaw = Math.atan2(-dx, -dz); b.pitch = 0; }
      }
    }
    // physics
    const wl = Math.hypot(wx, wz); if (wl > 0) { wx /= wl; wz /= wl; }
    const speed = PHYS.speed * c.speed * .82;
    if (ai.grounded) { friction(b.v, PHYS.friction, dt); accelerate(b.v, wx, wz, wl ? speed : 0, PHYS.accel, dt); }
    ai.jumpT -= dt;
    if (ai.grounded && ai.jumpT <= 0 && tgt) { b.v[1] = PHYS.jump; ai.jumpT = rnd(1.5, 4); }
    b.v[1] -= PHYS.gravity * dt;
    const before = b.p.slice();
    ai.grounded = moveBody(b.p, b.v, dt, false, ai.grounded).grounded;
    if (wl && dist3(before, b.p) < speed * dt * .2) { ai.path = []; ai.pathT = 0; }
    b.hist.push({ t, p: b.p.slice(), c: false }); while (b.hist.length && t - b.hist[0].t > 1) b.hist.shift();
  }
}
