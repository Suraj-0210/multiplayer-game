// Authoritative race logic: grid -> countdown -> race -> results -> repeat.
// Runs in the Node server, or in the browser for offline practice.
import { LAPS, TRACK_LEN, project, sample, curvature, onPad, gridSlot } from './track.js';

export const CAR_COLORS = ['#ff4d4d', '#3fa9ff', '#ffcc33', '#4ade80', '#c084fc', '#fb923c', '#22d3ee', '#f472b6', '#e5e7eb', '#a3e635', '#94a3b8', '#f43f5e'];
export const RACE = { maxPlayers: 12, botFill: 6, countdown: 4, lobbyWait: 4, raceCap: 300, afterFirst: 30, results: 9 };
const BOT_NAMES = ['Turbo', 'Drifty', 'Nitro', 'Apex', 'Piston', 'Comet', 'Torque', 'Rally', 'Skid', 'Bolt'];
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
const rnd = (a, b) => a + Math.random() * (b - a);
const clean = s => String(s || '').replace(/[^\w \-.]/g, '').trim().slice(0, 16);

export class RaceGame {
  constructor(opts = {}) {
    this.opts = { ...RACE, ...opts };
    this.players = new Map(); this.nextId = 1;
    this.phase = 'grid'; this.phaseEnd = now() + this.opts.lobbyWait;
    this.snapT = 0; this.rosterT = 0; this.finishOrder = []; this.raceStart = 0;
  }
  get humans() { let n = 0; for (const p of this.players.values()) if (!p.bot) n++; return n; }

  // ---------- connections ----------
  join(name, extra, send) {
    if (this.humans >= this.opts.maxPlayers) { send({ t: 'full' }); return null; }
    const used = new Set([...this.players.values()].map(p => p.color));
    const color = CAR_COLORS.includes(extra?.color) && !used.has(extra.color) ? extra.color : CAR_COLORS.find(c => !used.has(c)) || CAR_COLORS[0];
    const p = this.addPlayer(clean(name) || 'Racer' + Math.floor(Math.random() * 900 + 100), color, send, false);
    send({ t: 'welcome', id: p.id, laps: LAPS });
    if (this.phase === 'grid' || this.phase === 'countdown') this.placeOnGrid();
    else this.send(p, { t: 'spectate' });
    this.balanceBots();
    this.broadcast({ t: 'chat', n: '', m: `${p.name} joined` });
    this.sendPhase(); this.sendRoster();
    return p.id;
  }
  leave(id) {
    const p = this.players.get(id); if (!p) return;
    this.players.delete(id);
    this.broadcast({ t: 'chat', n: '', m: `${p.name} left` });
    if (this.phase === 'grid' || this.phase === 'countdown') this.balanceBots();
    this.sendRoster();
  }
  addPlayer(name, color, send, bot) {
    const p = { id: this.nextId++, name, color, send, bot, racing: false, x: 0, z: 0, h: 0, v: 0, drift: 0,
      s: 0, hint: -1, lap: -1, cp: 0, lapStart: 0, best: 0, lastLap: 0, finished: 0, place: 0, ping: 0, lastT: 0,
      ai: bot ? { s: 0, v: 0, lane: rnd(-4, 4), laneT: rnd(1, 3), skill: rnd(.9, 1.0), boost: 0 } : null };
    this.players.set(p.id, p); return p;
  }
  balanceBots() {
    if (this.phase !== 'grid' && this.phase !== 'countdown') return;
    const all = [...this.players.values()], h = all.filter(p => !p.bot).length, bots = all.filter(p => p.bot);
    const want = h === 0 ? 0 : Math.max(0, this.opts.botFill - h);
    while (bots.length < want) {
      const usedN = new Set(all.map(p => p.name)), usedC = new Set(all.map(p => p.color));
      const b = this.addPlayer(BOT_NAMES.find(n => !usedN.has(n)) || 'Bot' + this.nextId, CAR_COLORS.find(c => !usedC.has(c)) || '#999', null, true);
      bots.push(b); all.push(b);
    }
    while (bots.length > want) this.players.delete(bots.pop().id);
    this.placeOnGrid();
  }
  placeOnGrid() {
    // humans first (front of the grid), then bots
    const list = [...this.players.values()].sort((a, b) => (a.bot - b.bot) || (a.id - b.id));
    list.forEach((p, k) => {
      const g = gridSlot(k);
      Object.assign(p, { racing: true, x: g.x, z: g.z, h: g.h, v: 0, lap: -1, cp: 0, s: project(g.x, g.z).s, hint: -1, finished: 0, best: 0, lastLap: 0, place: k + 1 });
      if (p.ai) { p.ai.s = p.s - TRACK_LEN; p.ai.v = 0; p.ai.boost = 0; }
      this.send(p, { t: 'grid', x: g.x, z: g.z, h: g.h });
    });
  }

  // ---------- messaging ----------
  send(p, m) { if (p.send) try { p.send(m); } catch { } }
  broadcast(m) { for (const p of this.players.values()) this.send(p, m); }
  roster() { return [...this.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color, bot: p.bot, best: +p.best.toFixed(3), ping: p.ping })); }
  sendRoster() { this.broadcast({ t: 'roster', list: this.roster() }); }
  sendPhase() { this.broadcast({ t: 'phase', ph: this.phase, left: Math.max(0, this.phaseEnd - now()) }); }

  message(id, m) {
    const p = this.players.get(id); if (!p || !m || typeof m !== 'object') return;
    if (m.t === 'st') {
      if (!p.racing || this.phase !== 'race' || p.finished) return;
      const x = +m.x, z = +m.z, t = now();
      if (!isFinite(x) || !isFinite(z)) return;
      if (p.lastT && Math.hypot(x - p.x, z - p.z) > (t - p.lastT) * 110 + 4) { this.send(p, { t: 'reset', x: p.x, z: p.z, h: p.h }); return; }   // anti-teleport
      p.x = x; p.z = z; p.h = +m.h || 0; p.v = +m.v || 0; p.drift = m.d ? 1 : 0; p.lastT = t;
      this.progress(p, t);
    } else if (m.t === 'ping') this.send(p, { t: 'pong', c: m.c, s: now() });
    else if (m.t === 'rtt') p.ping = Math.max(0, Math.min(999, Math.round(+m.ms || 0)));
    else if (m.t === 'chat') { const s = String(m.m || '').slice(0, 120).trim(); if (s) this.broadcast({ t: 'chat', n: p.name, m: s }); }
  }

  // lap counting with sector checks (must pass sectors 1, 2 and 3 before the line counts)
  progress(p, t) {
    const pr = project(p.x, p.z, p.hint); p.hint = pr.i;
    const L = TRACK_LEN, s = pr.s, sec = Math.floor(s / L * 4);
    if (p.s > L * .75 && s < L * .25) {                       // crossed the line forwards
      if (p.lap < 0 || p.cp === 0b1110) {
        p.lap++; p.cp = 0;
        if (p.lap >= 1) this.lapDone(p, t);
      }
    } else if (p.s < L * .25 && s > L * .75) {                // reversed back over the line
      p.lap--; p.cp = 0b1110;
    }
    if (sec > 0) p.cp |= 1 << sec;
    p.s = s;
  }
  metric(p) { return p.bot ? p.ai.s : p.lap * TRACK_LEN + p.s; }
  lapDone(p, t) {
    const lt = t - p.lapStart; p.lapStart = t; p.lastLap = lt;
    if (!p.best || lt < p.best) p.best = lt;
    this.broadcast({ t: 'lap', id: p.id, lap: p.lap, time: +lt.toFixed(3), best: +p.best.toFixed(3) });
    if (p.lap >= LAPS && !p.finished) {
      p.finished = t - this.raceStart; this.finishOrder.push(p.id);
      this.broadcast({ t: 'finish', id: p.id, name: p.name, place: this.finishOrder.length, time: +p.finished.toFixed(3) });
      if (this.finishOrder.length === 1) this.phaseEnd = Math.min(this.phaseEnd, t + this.opts.afterFirst);
      this.sendPhase();
    }
  }

  // ---------- phases ----------
  setPhase(ph, dur) { this.phase = ph; this.phaseEnd = now() + dur; this.sendPhase(); }
  tick(dt) {
    const t = now();
    if (this.phase === 'grid') {
      if (this.humans === 0) this.phaseEnd = t + this.opts.lobbyWait;
      else if (t >= this.phaseEnd) this.setPhase('countdown', this.opts.countdown);
    } else if (this.phase === 'countdown' && t >= this.phaseEnd) {
      this.raceStart = t; this.finishOrder = [];
      for (const p of this.players.values()) { p.lapStart = t; p.lastT = 0; }
      this.setPhase('race', this.opts.raceCap);
    } else if (this.phase === 'race') {
      const racers = [...this.players.values()].filter(p => p.racing);
      const humansLeft = racers.filter(p => !p.bot && !p.finished).length;
      if (t >= this.phaseEnd || !racers.some(p => !p.bot) || humansLeft === 0) this.endRace();   // no human racing, or all humans done
    } else if (this.phase === 'results' && t >= this.phaseEnd) {
      this.setPhase('grid', this.opts.lobbyWait);
      this.balanceBots(); this.placeOnGrid(); this.sendRoster();
    }
    if (this.phase === 'race') for (const p of this.players.values()) if (p.bot && p.racing && !p.finished) this.botDrive(p, dt, t);
    // positions
    const racers = [...this.players.values()].filter(p => p.racing);
    racers.sort((a, b) => (a.finished && b.finished) ? this.finishOrder.indexOf(a.id) - this.finishOrder.indexOf(b.id) : a.finished ? -1 : b.finished ? 1 : this.metric(b) - this.metric(a));
    racers.forEach((p, i) => p.place = i + 1);
    this.snapT += dt;
    if (this.snapT >= 1 / 20) {
      this.snapT = 0;
      const cars = [...this.players.values()].map(p => [p.id, +p.x.toFixed(2), +p.z.toFixed(2), +p.h.toFixed(3), +p.v.toFixed(1), p.racing ? 1 : 0, p.bot ? Math.max(-1, Math.floor(p.ai.s / TRACK_LEN)) : p.lap, p.place, p.finished ? 1 : 0, p.drift]);
      this.broadcast({ t: 'snap', ts: t, cars, ph: this.phase, left: Math.max(0, this.phaseEnd - t), el: this.phase === 'race' ? t - this.raceStart : 0 });
    }
    this.rosterT += dt; if (this.rosterT > 2) { this.rosterT = 0; this.sendRoster(); }
  }
  endRace() {
    const t = now();
    const list = [...this.players.values()].filter(p => p.racing).sort((a, b) => a.place - b.place)
      .map(p => ({ id: p.id, name: p.name, color: p.color, bot: p.bot, place: p.place, time: p.finished ? +p.finished.toFixed(3) : 0, best: +p.best.toFixed(3) }));
    this.setPhase('results', this.opts.results);
    this.broadcast({ t: 'results', list });
    for (const p of this.players.values()) p.racing = false;
  }

  // ---------- bots: follow the track, slow for corners, use boost pads ----------
  botDrive(b, dt, t) {
    const ai = b.ai;
    let k = 0; for (let ahead = 0; ahead <= 60; ahead += 10) k = Math.max(k, curvature(ai.s + ahead));
    const vmax = 47 * ai.skill * (ai.boost > 0 ? 1.3 : 1);
    const target = Math.min(vmax, Math.sqrt(34 * ai.skill / Math.max(k, 1e-4)));
    ai.v += Math.max(-40 * dt, Math.min(22 * dt, target - ai.v));
    ai.boost = Math.max(0, ai.boost - dt);
    ai.laneT -= dt; if (ai.laneT <= 0) { ai.laneT = rnd(1.5, 4); ai.lane = rnd(-4.5, 4.5); }
    b.lane = (b.lane ?? ai.lane) + (ai.lane - (b.lane ?? ai.lane)) * Math.min(1, dt * .8);
    const before = ai.s; ai.s += ai.v * dt;
    const pos = sample(ai.s, b.lane);
    if (onPad(((ai.s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN, b.lane)) ai.boost = 1.1;
    b.x = pos.x; b.z = pos.z; b.h = pos.h; b.v = ai.v; b.drift = k > .02 && ai.v > 30 ? 1 : 0;
    b.s = ((ai.s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
    // laps for bots come straight from distance travelled
    const lb = Math.floor(before / TRACK_LEN), la = Math.floor(ai.s / TRACK_LEN);
    if (la > lb && la >= 1) { b.lap = la; this.lapDone(b, t); }
  }
}
