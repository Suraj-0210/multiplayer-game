import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAPS, ROAD_W, CURB, BARRIER, TRACK_LEN, PTS, PADS, PAD_LEN, PAD_W, BOUNDS, sample, project, onPad } from './track.js';
import { CAR_COLORS } from './sim.js';

const $ = id => document.getElementById(id);
const clamp = THREE.MathUtils.clamp;
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const fmt = t => { if (!t || t < 0) return '-:--.--'; const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(2).padStart(5, '0')}`; };
const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

// ======================= settings =======================
const S = { name: '', color: CAR_COLORS[0], cam: 0 };
try { Object.assign(S, JSON.parse(localStorage.getItem('bitfront-race') || '{}')); } catch { }
const saveS = () => { try { localStorage.setItem('bitfront-race', JSON.stringify(S)); } catch { } };

// ======================= renderer & scene =======================
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
const SKY = new THREE.Color('#8fd0f0');
scene.background = SKY; scene.fog = new THREE.Fog(SKY, 160, 520);
const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.1, 1200);
scene.add(new THREE.HemisphereLight('#e8f6ff', '#5d7a3a', 1.3));
const sun = new THREE.DirectionalLight('#fff2d8', 2.2);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 10, far: 260 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);
const CX = (BOUNDS.minX + BOUNDS.maxX) / 2, CZ = (BOUNDS.minZ + BOUNDS.maxZ) / 2;

// ======================= pixel textures =======================
let seed = 11; const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
function pixTex(draw, w = 32, h = w) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function noise(g, w, h, base, j) { const c = new THREE.Color(base); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = 1 + (rand() - .5) * j; g.fillStyle = `rgb(${c.r * 255 * k | 0},${c.g * 255 * k | 0},${c.b * 255 * k | 0})`; g.fillRect(x, y, 1, 1); } }
const TEX = {
  road: pixTex((g, w, h) => { noise(g, w, h, '#4a4d55', .18); g.fillStyle = '#e8e8e8'; g.fillRect(15, 2, 2, 12); g.fillStyle = '#d8d8d8'; g.fillRect(1, 0, 1, h); g.fillRect(w - 2, 0, 1, h); }),
  grass: pixTex((g, w, h) => { noise(g, w, h, '#5fae48', .2); }),
  curb: pixTex((g, w, h) => { g.fillStyle = '#e63946'; g.fillRect(0, 0, w, h / 2); g.fillStyle = '#f1f1f1'; g.fillRect(0, h / 2, w, h / 2); }, 8, 16),
  check: pixTex((g, w, h) => { for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) { g.fillStyle = (x + y) / 4 % 2 ? '#111' : '#f5f5f5'; g.fillRect(x, y, 4, 4); } }),
  pad: pixTex((g, w, h) => { g.fillStyle = '#ffb300'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff3b0'; for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(4, 12 + i * 8); g.lineTo(16, 4 + i * 8); g.lineTo(28, 12 + i * 8); g.lineTo(28, 16 + i * 8); g.lineTo(16, 8 + i * 8); g.lineTo(4, 16 + i * 8); g.fill(); } }),
  crowd: pixTex((g, w, h) => { const cols = ['#ff5a4f', '#3fa9ff', '#ffcc33', '#fff', '#4ade80', '#c084fc', '#222']; for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { g.fillStyle = cols[Math.floor(rand() * cols.length)]; g.fillRect(x, y, 2, 2); } }),
};

// ======================= build the circuit =======================
function ribbon(offA, offB, mat, vLen, y) {
  const pos = [], uv = [], idx = [], N = PTS.length;
  for (let k = 0; k <= N; k++) {
    const p = PTS[k % N];
    pos.push(p.x + p.nx * offA, y, p.z + p.nz * offA, p.x + p.nx * offB, y, p.z + p.nz * offB);
    const v = k * (TRACK_LEN / N) / vLen; uv.push(0, v, 1, v);
    if (k < N) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat); m.receiveShadow = true; scene.add(m); return m;
}
{
  const lam = (o) => new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, ...o });
  ribbon(-ROAD_W / 2, ROAD_W / 2, lam({ map: TEX.road }), 8, .03);
  ribbon(ROAD_W / 2, ROAD_W / 2 + CURB, lam({ map: TEX.curb }), 4, .05);
  ribbon(-ROAD_W / 2 - CURB, -ROAD_W / 2, lam({ map: TEX.curb }), 4, .05);
  ribbon(ROAD_W / 2 + CURB, BARRIER, lam({ color: '#c9b98f' }), 8, .02);         // run-off sand
  ribbon(-BARRIER, -ROAD_W / 2 - CURB, lam({ color: '#c9b98f' }), 8, .02);
  TEX.grass.repeat.set(160, 160);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.MeshLambertMaterial({ map: TEX.grass }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(CX, 0, CZ); ground.receiveShadow = true; scene.add(ground);

  // barriers: alternating red/white blocks on both sides
  const red = [], white = [];
  for (let s = 0, k = 0; s < TRACK_LEN; s += 3, k++) for (const side of [-1, 1]) {
    const p = sample(s, side * (BARRIER + .5)); const g = new THREE.BoxGeometry(1, 1.1, 3.05);
    g.rotateY(p.h); g.translate(p.x, .55, p.z); (k % 2 ? red : white).push(g);
  }
  for (const [list, col] of [[red, '#e63946'], [white, '#f1f1f1']]) { const m = new THREE.Mesh(mergeGeometries(list), new THREE.MeshLambertMaterial({ color: col })); m.castShadow = m.receiveShadow = true; scene.add(m); }

  // start line + gantry
  const s0 = sample(0);
  const line = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W, 3), new THREE.MeshLambertMaterial({ map: TEX.check }));
  TEX.check.repeat.set(4, 1); line.rotation.set(-Math.PI / 2, 0, -s0.h + Math.PI / 2); line.rotation.order = 'YXZ'; line.rotation.set(-Math.PI / 2, s0.h, 0);
  line.position.set(s0.x, .06, s0.z); scene.add(line);
  const gant = new THREE.Group(), gm = new THREE.MeshLambertMaterial({ color: '#2b2f3a' });
  for (const side of [-1, 1]) { const post = new THREE.Mesh(new THREE.BoxGeometry(1, 8, 1), gm); post.position.set(side * (ROAD_W / 2 + 2.5), 4, 0); post.castShadow = true; gant.add(post); }
  const bannerTex = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, 512, 64); g.fillStyle = '#ffcc33'; g.font = 'bold 44px "Russo One", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('BITFRONT  RACING', 256, 34); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const beam = new THREE.Mesh(new THREE.BoxGeometry(ROAD_W + 6, 2, .8), [gm, gm, gm, gm, new THREE.MeshBasicMaterial({ map: bannerTex }), new THREE.MeshBasicMaterial({ map: bannerTex })]);
  beam.position.y = 8; beam.castShadow = true; gant.add(beam);
  gant.position.set(s0.x, 0, s0.z); gant.rotation.y = s0.h; scene.add(gant);

  // grandstands along the start straight
  for (const [s, side] of [[40, 1], [90, 1], [60, -1]]) {
    const p = sample(s, side * (BARRIER + 9)), g = new THREE.Group();
    for (let i = 0; i < 5; i++) { const step = new THREE.Mesh(new THREE.BoxGeometry(28, 1.2, 2.2), new THREE.MeshLambertMaterial({ map: TEX.crowd })); step.position.set(0, .6 + i * 1.2, side * i * 2); step.castShadow = step.receiveShadow = true; g.add(step); }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(30, .4, 12), new THREE.MeshLambertMaterial({ color: '#3fa9ff' })); roof.position.set(0, 9, side * 4); roof.castShadow = true; g.add(roof);
    g.position.set(p.x, 0, p.z); g.rotation.y = p.h + Math.PI / 2 * 0; g.rotation.y = p.h - Math.PI / 2; scene.add(g);
  }

  // trees (kept clear of the circuit)
  const trunks = [], leaves = [];
  for (let i = 0; i < 260; i++) {
    const x = BOUNDS.minX - 120 + rand() * (BOUNDS.maxX - BOUNDS.minX + 240), z = BOUNDS.minZ - 120 + rand() * (BOUNDS.maxZ - BOUNDS.minZ + 240);
    if (Math.abs(project(x, z).d) < BARRIER + 7) continue;
    const s = .8 + rand() * .9, t = new THREE.BoxGeometry(.8 * s, 3 * s, .8 * s); t.translate(x, 1.5 * s, z); trunks.push(t);
    for (let j = 0; j < 3; j++) { const w = (4 - j * 1.1) * s, l = new THREE.BoxGeometry(w, 1.8 * s, w); l.translate(x, (3 + j * 1.5) * s, z); leaves.push(l); }
  }
  const tm = new THREE.Mesh(mergeGeometries(trunks), new THREE.MeshLambertMaterial({ color: '#7a5230' })), lm = new THREE.Mesh(mergeGeometries(leaves), new THREE.MeshLambertMaterial({ color: '#2f7d3a' }));
  tm.castShadow = lm.castShadow = true; scene.add(tm, lm);
  // distant mountains
  const mg = [];
  for (let i = 0; i < 30; i++) { const a = i / 30 * Math.PI * 2, r = 560, h = 60 + rand() * 90; const g = new THREE.ConeGeometry(60 + rand() * 40, h, 4); g.translate(CX + Math.cos(a) * r, h / 2 - 3, CZ + Math.sin(a) * r); mg.push(g); }
  scene.add(new THREE.Mesh(mergeGeometries(mg), new THREE.MeshLambertMaterial({ color: '#8fb3c8' })));
}
// boost pads (animated)
for (const ps of PADS) {
  const p = sample(ps + PAD_LEN / 2);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(PAD_W, PAD_LEN), new THREE.MeshBasicMaterial({ map: TEX.pad, transparent: true, opacity: .95 }));
  m.rotation.order = 'YXZ'; m.rotation.set(-Math.PI / 2, p.h + Math.PI, 0); m.position.set(p.x, .07, p.z); scene.add(m);
}
TEX.pad.repeat.set(1, 2);

// ======================= minimap =======================
const mini = $('mini'), mctx = mini.getContext('2d'), miniBase = document.createElement('canvas');
const MS = 360 / Math.max(BOUNDS.maxX - BOUNDS.minX, BOUNDS.maxZ - BOUNDS.minZ);
const mx = x => 20 + (x - BOUNDS.minX) * MS, mz = z => 20 + (z - BOUNDS.minZ) * MS;
{
  miniBase.width = miniBase.height = 400; const g = miniBase.getContext('2d');
  g.lineJoin = 'round'; g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 14; g.beginPath(); PTS.forEach((p, i) => i ? g.lineTo(mx(p.x), mz(p.z)) : g.moveTo(mx(p.x), mz(p.z))); g.closePath(); g.stroke();
  g.strokeStyle = '#e8e8e8'; g.lineWidth = 7; g.stroke();
  const s0 = sample(0); g.strokeStyle = '#ffcc33'; g.lineWidth = 4; g.beginPath(); g.moveTo(mx(s0.x + s0.nx * 10), mz(s0.z + s0.nz * 10)); g.lineTo(mx(s0.x - s0.nx * 10), mz(s0.z - s0.nz * 10)); g.stroke();
}
function drawMini() {
  mctx.clearRect(0, 0, 400, 400); mctx.drawImage(miniBase, 0, 0);
  const dot = (x, z, col, r, ring) => { mctx.beginPath(); mctx.arc(mx(x), mz(z), r, 0, 7); mctx.fillStyle = col; mctx.fill(); if (ring) { mctx.lineWidth = 3; mctx.strokeStyle = '#fff'; mctx.stroke(); } };
  for (const r of remotes.values()) if (r.racing) dot(r.cur[0], r.cur[1], r.color, 7);
  if (me.racing) dot(me.x, me.z, S.color, 9, true);
}

// ======================= cars =======================
const wheelGeo = new THREE.CylinderGeometry(.42, .42, .36, 10); wheelGeo.rotateZ(Math.PI / 2);
const wheelMat = new THREE.MeshLambertMaterial({ color: '#1b1b1f' });
function makeCar(color, name) {
  const g = new THREE.Group(), body = new THREE.Group();
  const box = (w, h, d, c, x, y, z, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat || new THREE.MeshLambertMaterial({ color: c })); m.position.set(x, y, z); m.castShadow = true; return m; };
  const paint = new THREE.MeshLambertMaterial({ color });
  body.add(box(2.0, .55, 4.2, 0, 0, .65, 0, paint), box(1.7, .5, 1.9, '#1d2430', 0, 1.15, -.35), box(1.72, .12, 1.95, 0, 0, 1.45, -.35, paint),
    box(2.1, .12, .6, '#1d2430', 0, 1.25, -2.05), box(.12, .45, .12, '#1d2430', -.7, 1.0, -2.0), box(.12, .45, .12, '#1d2430', .7, 1.0, -2.0),
    box(2.05, .25, .3, '#222', 0, .45, 2.15), box(.45, .18, .08, '#fffbe0', -.65, .72, 2.11), box(.45, .18, .08, '#fffbe0', .65, .72, 2.11),
    box(.5, .16, .08, '#ff2a2a', -.65, .75, -2.11), box(.5, .16, .08, '#ff2a2a', .65, .75, -2.11), box(.55, .03, 4.22, '#ffffff', 0, .935, 0));
  const wheels = [], fronts = [];
  for (const [x, z, front] of [[-1.05, 1.35, 1], [1.05, 1.35, 1], [-1.05, -1.35, 0], [1.05, -1.35, 0]]) {
    const piv = new THREE.Group(); piv.position.set(x, .42, z); const w = new THREE.Mesh(wheelGeo, wheelMat); w.castShadow = true; piv.add(w); body.add(piv); wheels.push(w); if (front) fronts.push(piv);
  }
  const flame = new THREE.Mesh(new THREE.ConeGeometry(.22, 1.2, 6), new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: .85 }));
  flame.rotation.x = -Math.PI / 2; flame.position.set(0, .55, -2.7); flame.visible = false; body.add(flame);
  g.add(body);
  let tag = null;
  if (name) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d');
    x.font = 'bold 34px Rubik, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 6; x.strokeStyle = 'rgba(0,0,0,.8)'; x.strokeText(name, 128, 32); x.fillStyle = '#fff'; x.fillText(name, 128, 32);
    tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthWrite: false, transparent: true })); tag.scale.set(3.2, .8, 1); tag.position.y = 2.6; g.add(tag);
  }
  scene.add(g);
  return { g, body, wheels, fronts, flame, tag };
}

// ======================= particles =======================
const parts = [], partGeo = new THREE.BoxGeometry(.5, .5, .5);
function puff(x, y, z, col, size = 1, life = .8, vy = 1.5) {
  if (parts.length > 220) { const o = parts.shift(); scene.remove(o.m); }
  const m = new THREE.Mesh(partGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .7, depthWrite: false }));
  m.position.set(x, y, z); m.scale.setScalar(size); scene.add(m);
  parts.push({ m, life, max: life, v: new THREE.Vector3((Math.random() - .5) * 2, vy, (Math.random() - .5) * 2) });
}

// ======================= audio =======================
let AC = null, master, noiseBuf, eng = null, screech = null;
function initAudio() {
  if (AC) return;
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = .55; master.connect(AC.destination);
    noiseBuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const o1 = AC.createOscillator(), o2 = AC.createOscillator(), f = AC.createBiquadFilter(), g = AC.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; f.type = 'lowpass'; f.frequency.value = 900; g.gain.value = 0;
    o1.connect(f); o2.connect(f); f.connect(g).connect(master); o1.start(); o2.start(); eng = { o1, o2, f, g };
    const n = AC.createBufferSource(); n.buffer = noiseBuf; n.loop = true; const bf = AC.createBiquadFilter(); bf.type = 'bandpass'; bf.frequency.value = 1400; bf.Q.value = 3; const sg = AC.createGain(); sg.gain.value = 0;
    n.connect(bf).connect(sg).connect(master); n.start(); screech = sg;
  } catch { AC = null; }
}
function tone(freq, dur, type = 'square', vol = .15, delay = 0) { if (!AC) return; const t = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain(); o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur); o.connect(g).connect(master); o.start(t); o.stop(t + dur + .02); }
function whoosh(vol = .3, dur = .5, f0 = 400, f1 = 2400) { if (!AC) return; const t = AC.currentTime, s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); s.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur); s.connect(f).connect(g).connect(master); s.start(t); s.stop(t + dur); }

// ======================= state =======================
const CAR = { max: 46, acc: 24, brake: 52, rev: 13, drag: .22, offMax: 22, grip: 9, driftGrip: 1.7, steer: 2.3, boostMul: 1.38 };
const me = { id: 0, x: 0, z: 0, h: 0, vx: 0, vz: 0, steer: 0, nitro: .3, boostT: 0, driftT: 0, racing: false, finished: false, lap: -1, place: 0, hint: -1, s: 0, wrongT: 0, resetT: 0, bumpT: 0, padIn: false };
let car = null, phase = 'grid', phaseLeft = 0, raceEl = 0, lapStartEl = 0, lastLap = 0, bestLap = 0, inGame = false, standOpen = false;
const remotes = new Map(); let roster = [];
let clockOff = null, pings = [], pingMs = 0, roomCode = '', roomPriv = false;
const INTERP = .1, serverNow = () => performance.now() / 1000 + (clockOff ?? 0);
const keys = {};

// ======================= networking =======================
let ws = null, local = null, inbox = [], online = false;
const send = m => { if (local) local.game.message(local.id, JSON.parse(JSON.stringify(m))); else if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
function connect() {
  return new Promise(res => {
    if (location.protocol === 'file:' || new URLSearchParams(location.search).has('offline')) return res(false);
    try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws-race`); } catch { return res(false); }
    const to = setTimeout(() => { try { ws.close(); } catch { } res(false); }, 3500);
    ws.onopen = () => { clearTimeout(to); res(true); }; ws.onerror = () => { clearTimeout(to); res(false); };
  });
}
connect().then(ok => {
  online = ok; const st = $('status'); st.className = ok ? 'on' : 'off';
  st.querySelector('span').textContent = ok ? 'Online server' : 'Offline practice vs bots';
  if (!ok) $('rooms').style.display = 'none'; else pollStats();
  if (ok) {
    ws.onmessage = e => { try { handle(JSON.parse(e.data)); } catch (err) { console.error(err); } };
    ws.onclose = () => { if (inGame) $('discon').classList.add('on'); online = false; };
  }
});
async function startLocal() {
  const { RaceGame } = await import('./sim.js');
  const game = new RaceGame();
  const id = game.join(S.name, { color: S.color }, m => inbox.push(JSON.parse(JSON.stringify(m))));
  local = { game, id }; let last = performance.now();
  setInterval(() => { const t = performance.now(); game.tick(Math.min(.1, (t - last) / 1000)); last = t; }, 1000 / 30);
}

function placeMe(x, z, h) { me.x = x; me.z = z; me.h = h; me.vx = me.vz = 0; me.steer = 0; me.hint = -1; me.boostT = 0; me.driftT = 0; }
let lastCount = 0;
function handle(m) {
  switch (m.t) {
    case 'welcome': me.id = m.id; break;
    case 'room': roomCode = m.code; roomPriv = m.priv; showRoom(); break;
    case 'pong': { const t = performance.now() / 1000, rtt = t - m.c; pings.push(rtt); if (pings.length > 5) pings.shift(); if (rtt <= Math.min(...pings) + .005) clockOff = m.s + rtt / 2 - t; pingMs = Math.round(Math.min(...pings) * 1000); send({ t: 'rtt', ms: pingMs }); break; }
    case 'grid': placeMe(m.x, m.z, m.h); me.racing = true; me.finished = false; me.lap = -1; me.nitro = .3; lastLap = bestLap = 0; lapStartEl = 0; $('resS').classList.remove('on'); $('banner').style.display = 'none'; break;
    case 'reset': placeMe(m.x, m.z, m.h); break;
    case 'spectate': me.racing = false; break;
    case 'phase':
      if (m.ph === 'race' && phase !== 'race') { showCenter('GO!', '#4ade80'); tone(880, .5, 'square', .2); lapStartEl = 0; }
      phase = m.ph; phaseLeft = m.left; break;
    case 'snap': {
      phase = m.ph; phaseLeft = m.left; raceEl = m.el;
      const ts = m.ts; if (clockOff === null) clockOff = ts - performance.now() / 1000 - .05;
      const seen = new Set();
      for (const [id, x, z, h, v, racing, lap, place, fin, drift] of m.cars) {
        if (id === me.id) { me.place = place; me.racing = !!racing; me.lap = Math.max(me.lap, lap); continue; }
        seen.add(id);
        const info = roster.find(p => p.id === id) || {};
        let r = remotes.get(id);
        if (!r || r.color !== (info.color || r.color) || r.name !== (info.name || r.name)) {
          if (r) scene.remove(r.car.g);
          r = { car: makeCar(info.color || '#999', info.name || '…'), color: info.color || '#999', name: info.name || '…', cur: [x, z], h, buf: [], spin: 0 }; remotes.set(id, r);
        }
        if (r.buf.length && Math.hypot(x - r.buf[r.buf.length - 1].x, z - r.buf[r.buf.length - 1].z) > 30) r.buf = [];   // teleported (new grid)
        r.buf.push({ ts, x, z, h, v }); if (r.buf.length > 30) r.buf.shift();
        Object.assign(r, { racing: !!racing, lap, place, fin: !!fin, drift: !!drift, v });
      }
      for (const [id, r] of remotes) if (!seen.has(id)) { scene.remove(r.car.g); remotes.delete(id); }
      break;
    }
    case 'roster': roster = m.list; break;
    case 'lap':
      if (m.id === me.id) {
        lastLap = m.time; bestLap = m.best; lapStartEl = raceEl;
        if (m.lap < LAPS) { showMsg(m.lap === LAPS - 1 ? 'FINAL LAP' : `LAP ${m.lap + 1}`, fmt(m.time)); tone(1046, .15, 'triangle', .18); }
      }
      break;
    case 'finish':
      if (m.id === me.id) { me.finished = true; showCenter(ord(m.place) + '!', m.place === 1 ? '#ffcc33' : '#fff'); showMsg(`Finished ${ord(m.place)}`, fmt(m.time)); tone(784, .15, 'triangle', .2); tone(1046, .15, 'triangle', .2, .15); tone(1568, .3, 'triangle', .2, .3); }
      addChat('', `${m.name} finished ${ord(m.place)} (${fmt(m.time)})`);
      break;
    case 'results': {
      const body = $('resBody'), mine = m.list.find(p => p.id === me.id);
      body.replaceChildren(...m.list.map(p => { const tr = el('tr', p.id === me.id ? 'me' : ''); const td = el('td'); const sw = el('i'); sw.style.background = p.color; td.append(sw, document.createTextNode(p.name + (p.bot ? ' (bot)' : '')));
        tr.append(el('td', '', p.place), td, el('td', 'n', p.time ? fmt(p.time) : 'DNF'), el('td', 'n', p.best ? fmt(p.best) : '-')); return tr; }));
      $('resTitle').textContent = mine ? `You finished ${ord(mine.place)}` : 'Race results';
      $('resS').classList.add('on'); me.racing = false; break;
    }
    case 'chat': addChat(m.n, m.m); break;
    case 'full': $('banner').textContent = 'This race is full (12 players). Try another room.'; $('banner').style.display = 'block'; break;
  }
}
function addChat(n, txt) { const d = el('div', n ? '' : 'sys'); if (n) d.append(el('b', '', n + ': ')); d.append(document.createTextNode(txt)); $('chat').append(d); setTimeout(() => d.remove(), 8000); while ($('chat').children.length > 5) $('chat').firstChild.remove(); }
function showCenter(txt, col) { const c = $('center'); c.textContent = txt; c.style.color = col || '#fff'; c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); clearTimeout(c._t); c._t = setTimeout(() => c.textContent = '', 1100); }
function showMsg(a, b) { const m = $('msg'); m.replaceChildren(document.createTextNode(a + ' '), el('span', '', b)); m.style.opacity = 1; clearTimeout(m._t); m._t = setTimeout(() => m.style.opacity = 0, 2200); }

// ======================= input =======================
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && inGame) e.preventDefault();
  if (!inGame) return;
  if (e.code === 'Escape') { $('menu').classList.toggle('on'); $('playBtn').textContent = 'RESUME'; }
  if (e.code === 'KeyC') { S.cam = (S.cam + 1) % 2; saveS(); }
  if (e.code === 'KeyR' && me.racing && phase === 'race' && performance.now() / 1000 > me.resetT) {
    me.resetT = performance.now() / 1000 + 2; const pr = project(me.x, me.z, me.hint), p = sample(pr.s, 0); placeMe(p.x, p.z, p.h);
  }
  if (e.code === 'Tab') standOpen = true;
});
addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'Tab') standOpen = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

// ======================= menu =======================
$('colors').replaceChildren(...CAR_COLORS.map(c => { const b = el('button', 'sw' + (c === S.color ? ' sel' : '')); b.type = 'button'; b.style.background = c; b.setAttribute('aria-label', 'Car colour ' + c); b.onclick = () => { S.color = c; saveS(); for (const x of $('colors').children) x.classList.toggle('sel', x === b); }; return b; }));
$('name').value = S.name;
$('name').addEventListener('keydown', e => { if (e.code === 'Enter') $('playBtn').click(); e.stopPropagation(); });
$('playBtn').onclick = async () => {
  initAudio(); if (AC?.state === 'suspended') AC.resume();
  if (!inGame) {
    S.name = $('name').value.trim().slice(0, 16) || 'Racer' + Math.floor(Math.random() * 900 + 100); saveS();
    $('playBtn').disabled = true; $('playBtn').textContent = 'JOINING…';
    car = makeCar(S.color, null);
    if (online) send({ t: 'join', name: S.name, color: S.color, room: joinCode, bots: joinBots }); else await startLocal();
    inGame = true; $('hud').classList.add('on'); $('playBtn').disabled = false;
  }
  $('menu').classList.remove('on');
};
// rooms
const qs = new URLSearchParams(location.search);
let joinCode = (qs.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8), joinBots = qs.get('bots') !== '0';
$('botsChk').checked = joinBots;
const inviteUrl = () => `${location.origin}${location.pathname}?room=${roomCode && roomPriv ? roomCode : joinCode}${joinBots ? '' : '&bots=0'}`;
function setRoom(code, bots) {
  joinCode = code; joinBots = bots;
  if (inGame) { location.href = inviteUrl(); return; }
  history.replaceState(null, '', code ? `?room=${code}${bots ? '' : '&bots=0'}` : location.pathname); showRoom();
}
function showRoom() {
  const code = roomCode && roomPriv ? roomCode : joinCode, info = $('roomInfo');
  $('roomLbl').textContent = roomPriv ? `Room ${roomCode}` : (inGame && !local ? 'Public race' : '');
  if (!code) { info.style.display = 'none'; if (!inGame) $('playBtn').textContent = 'RACE'; return; }
  const link = inviteUrl(), copy = el('button', 'ghost', 'Copy invite link'); copy.type = 'button';
  copy.onclick = () => { navigator.clipboard?.writeText(link).then(() => copy.textContent = 'Copied!', () => copy.textContent = 'Copy the link shown'); };
  const leave = el('button', 'ghost', 'Back to public'); leave.type = 'button'; leave.onclick = () => setRoom('', true);
  info.replaceChildren(document.createTextNode('Private room'), el('b', '', code), el('code', '', link), copy, leave); info.style.display = 'flex';
  if (!inGame) $('playBtn').textContent = 'RACE PRIVATE';
}
$('createBtn').onclick = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; setRoom(Array.from({ length: 5 }, () => A[Math.floor(Math.random() * A.length)]).join(''), $('botsChk').checked); };
$('joinBtn').onclick = () => { const c = $('codeIn').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c) setRoom(c, true); };
$('codeIn').addEventListener('keydown', e => { if (e.code === 'Enter') $('joinBtn').click(); e.stopPropagation(); });
showRoom();
async function pollStats() {
  if (!online || inGame) return;
  try { const st = await (await fetch('stats', { cache: 'no-store' })).json(); $('onlineCt').textContent = `${st.online} racer${st.online === 1 ? '' : 's'} online right now · up to ${st.maxPerLobby} per race`; } catch { }
}
setInterval(pollStats, 5000);

// ======================= driving =======================
function drive(dt) {
  const k = c => keys[c] && !$('menu').classList.contains('on');
  const canDrive = me.racing && !me.finished && phase === 'race';
  const thr = canDrive && (k('KeyW') || k('ArrowUp')) ? 1 : 0, brk = canDrive && (k('KeyS') || k('ArrowDown')) ? 1 : 0;
  const steerIn = canDrive ? ((k('KeyD') || k('ArrowRight')) ? 1 : 0) - ((k('KeyA') || k('ArrowLeft')) ? 1 : 0) : 0;
  const hand = canDrive && k('Space'), nitroKey = canDrive && (k('ShiftLeft') || k('ShiftRight'));
  const fx = Math.sin(me.h), fz = Math.cos(me.h), rx = Math.cos(me.h), rz = -Math.sin(me.h);
  let fwd = me.vx * fx + me.vz * fz, lat = me.vx * rx + me.vz * rz;
  const pr = project(me.x, me.z, me.hint); me.hint = pr.i; me.s = pr.s;
  const off = Math.abs(pr.d) > ROAD_W / 2 + CURB;
  // nitro & boosts
  if (onPad(pr.s, pr.d)) { if (!me.padIn) { whoosh(.35); me.padIn = true; } me.boostT = Math.max(me.boostT, 1.1); } else me.padIn = false;
  if (nitroKey && me.nitro > 0 && fwd > 5) { me.boostT = Math.max(me.boostT, .12); me.nitro = Math.max(0, me.nitro - dt * .45); }
  const boosting = me.boostT > 0; me.boostT = Math.max(0, me.boostT - dt);
  const maxS = (off ? CAR.offMax : CAR.max) * (boosting ? CAR.boostMul : 1);
  // steering
  me.steer += (steerIn - me.steer) * Math.min(1, dt * 8);
  const speedF = Math.min(1, Math.abs(fwd) / CAR.max);
  const turn = CAR.steer * me.steer * clamp(fwd / 7, -1, 1) * (1 - .42 * speedF) * (hand ? 1.35 : 1);
  me.h -= turn * dt;
  // throttle / brake
  if (thr) fwd += (fwd < maxS ? CAR.acc * (boosting ? 1.8 : 1) : 0) * dt;
  if (boosting && !thr) fwd += CAR.acc * .8 * dt;
  if (brk) fwd = fwd > .5 ? fwd - CAR.brake * dt : Math.max(-CAR.rev, fwd - CAR.acc * .6 * dt);
  if (fwd > maxS) fwd -= (fwd - maxS) * Math.min(1, dt * (off ? 2.5 : 1.5));
  fwd -= fwd * (CAR.drag + (off ? .9 : 0) + (thr || brk ? 0 : .35)) * dt;
  if (hand) fwd -= Math.sign(fwd) * 6 * dt;
  // grip & drift
  const drifting = hand && Math.abs(fwd) > 14;
  lat *= Math.exp(-(drifting ? CAR.driftGrip : CAR.grip) * dt);
  if (drifting && Math.abs(me.steer) > .3) { me.driftT += dt; me.nitro = Math.min(1, me.nitro + dt * .28); }
  else if (!hand && me.driftT > 0) { if (me.driftT > .9) { me.boostT = Math.max(me.boostT, .55); whoosh(.25, .4); } me.driftT = 0; }
  // recompose velocity in the new heading
  const nfx = Math.sin(me.h), nfz = Math.cos(me.h), nrx = Math.cos(me.h), nrz = -Math.sin(me.h);
  me.vx = nfx * fwd + nrx * lat; me.vz = nfz * fwd + nrz * lat;
  me.x += me.vx * dt; me.z += me.vz * dt;
  // barriers
  const p2 = project(me.x, me.z, me.hint), lim = BARRIER - 1.1;
  if (Math.abs(p2.d) > lim) {
    const side = Math.sign(p2.d), pt = sample(p2.s, side * lim); me.x = pt.x; me.z = pt.z;
    const nx = pt.nx * side, nz = pt.nz * side, vn = me.vx * nx + me.vz * nz;
    if (vn > 0) { me.vx -= nx * vn * 1.3; me.vz -= nz * vn * 1.3; me.vx *= .85; me.vz *= .85; if (vn > 6 && performance.now() / 1000 > me.bumpT) { me.bumpT = performance.now() / 1000 + .3; whoosh(.4, .15, 200, 120); shake = .4; for (let i = 0; i < 5; i++) puff(me.x, .6, me.z, '#ffd27a', .4, .4, 3); } }
  }
  // car-to-car bumps
  for (const r of remotes.values()) {
    if (!r.racing) continue;
    const dx = me.x - r.cur[0], dz = me.z - r.cur[1], d = Math.hypot(dx, dz);
    if (d < 2.8 && d > 0.01) {
      const nx = dx / d, nz = dz / d; me.x += nx * (2.8 - d); me.z += nz * (2.8 - d);
      const vn = me.vx * nx + me.vz * nz; if (vn < 0) { me.vx -= nx * vn * 1.2; me.vz -= nz * vn * 1.2; if (vn < -4 && performance.now() / 1000 > me.bumpT) { me.bumpT = performance.now() / 1000 + .3; tone(90, .12, 'square', .2); shake = .25; } }
    }
  }
  // wrong way
  const tan = sample(p2.s); const along = nfx * tan.tx + nfz * tan.tz;
  me.wrongT = canDrive && along < -.4 && fwd > 4 ? me.wrongT + dt : 0;
  // effects & audio
  const sp = Math.hypot(me.vx, me.vz);
  if (car) {
    car.flame.visible = boosting; car.flame.scale.setScalar(.8 + Math.random() * .5);
    if ((drifting && Math.abs(lat) > 3) || (off && sp > 8)) { const bx = me.x - nfx * 2, bz = me.z - nfz * 2; if (Math.random() < .6) puff(bx + (Math.random() - .5) * 2, .4, bz, off ? '#a88f5c' : '#dddddd', .8, .9); }
    if (boosting && Math.random() < .5) puff(me.x - nfx * 2.8, .6, me.z - nfz * 2.8, '#7dd3fc', .35, .3, .5);
  }
  if (eng) {
    const f = 55 + (sp / CAR.max) * 160 + (boosting ? 40 : 0);
    eng.o1.frequency.setTargetAtTime(f, AC.currentTime, .05); eng.o2.frequency.setTargetAtTime(f * .5, AC.currentTime, .05);
    eng.g.gain.setTargetAtTime(inGame && me.racing ? .035 + thr * .035 : 0, AC.currentTime, .1);
    screech.gain.setTargetAtTime(drifting && Math.abs(lat) > 3 ? .09 : 0, AC.currentTime, .05);
  }
  return { fwd, sp, boosting };
}

// ======================= remote cars =======================
function updateRemotes(dt) {
  const rt = serverNow() - INTERP;
  for (const r of remotes.values()) {
    r.car.g.visible = r.racing;
    if (!r.racing || !r.buf.length) continue;
    const b = r.buf; let s0 = b[0], s1 = b[b.length - 1];
    for (let i = b.length - 1; i > 0; i--) if (b[i - 1].ts <= rt) { s0 = b[i - 1]; s1 = b[i]; break; }
    const k = rt <= s0.ts ? 0 : rt >= s1.ts ? 1 : (rt - s0.ts) / ((s1.ts - s0.ts) || 1);
    r.cur = [s0.x + (s1.x - s0.x) * k, s0.z + (s1.z - s0.z) * k];
    let dh = s1.h - s0.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); const h = s0.h + dh * k;
    r.car.g.position.set(r.cur[0], 0, r.cur[1]); r.car.g.rotation.y = h;
    r.spin += (r.v || 0) * dt / .42; for (const w of r.car.wheels) w.rotation.x = r.spin;
    r.car.flame.visible = (r.v || 0) > CAR.max * 1.05;
    if (r.drift && Math.random() < .35) puff(r.cur[0] - Math.sin(h) * 2, .4, r.cur[1] - Math.cos(h) * 2, '#dddddd', .7, .7);
  }
}

// ======================= HUD =======================
let hudT = 0, lastCountShown = 0;
function updateHud(dt, sp) {
  hudT -= dt;
  if (phase === 'countdown') { const n = Math.ceil(phaseLeft - .05); if (n !== lastCountShown && n > 0 && n <= 3) { lastCountShown = n; showCenter(String(n), '#ffcc33'); tone(440, .25, 'square', .18); } }
  else lastCountShown = 0;
  $('kmh').replaceChildren(document.createTextNode(Math.round(sp * 3.6)), el('small', '', ' km/h'));
  $('nitro').firstElementChild.style.width = (me.nitro * 100) + '%';
  $('wrong').style.display = me.wrongT > .8 ? 'block' : 'none';
  if (hudT > 0) return; hudT = .1;
  const racers = [...remotes.values()].filter(r => r.racing).length + (me.racing ? 1 : 0);
  $('pos').replaceChildren(document.createTextNode(me.racing ? me.place || '-' : '-'), el('small', '', `/${racers}`));
  $('lap').textContent = phase === 'race' && me.racing ? (me.finished ? 'FINISHED' : `LAP ${clamp(me.lap + 1, 1, LAPS)}/${LAPS}`) : phase === 'race' ? 'SPECTATING' : phase === 'grid' ? 'ON THE GRID' : phase === 'countdown' ? 'GET READY' : 'RESULTS';
  const cur = phase === 'race' && !me.finished ? raceEl - lapStartEl : 0;
  $('times').replaceChildren(document.createTextNode('Lap '), el('b', '', fmt(cur)), document.createTextNode('  ·  Best '), el('b', '', fmt(bestLap)), document.createTextNode('  ·  Total '), el('b', '', fmt(phase === 'race' ? raceEl : 0)));
  $('ping').textContent = local ? 'Offline' : `${pingMs} ms`; $('ping').className = pingMs > 150 ? 'bad' : '';
  // standings
  const list = [...remotes.entries()].filter(([, r]) => r.racing).map(([id, r]) => ({ id, name: r.name, color: r.color, place: r.place, lap: r.lap, fin: r.fin }));
  if (me.racing) list.push({ id: me.id, name: S.name, color: S.color, place: me.place, lap: me.lap, fin: me.finished });
  list.sort((a, b) => a.place - b.place);
  $('stand').style.display = list.length ? '' : 'none';
  $('stand').replaceChildren(...list.slice(0, standOpen ? 12 : 6).map(p => { const d = el('div', p.id === me.id ? 'me' : ''); const sw = el('i'); sw.style.background = p.color; d.append(sw, el('span', '', `${p.place}. ${p.name}`), el('em', '', p.fin ? 'FIN' : `L${clamp(p.lap + 1, 1, LAPS)}`)); return d; }));
  // banners
  const ban = $('banner');
  if (!me.racing && phase === 'race') { ban.textContent = "Race in progress. You're spectating and will join the next race."; ban.style.display = 'block'; }
  else if (phase === 'grid') { ban.textContent = `Race starts in ${Math.ceil(phaseLeft)}s… share your invite link to bring friends`; ban.style.display = 'block'; }
  else ban.style.display = 'none';
  if (phase === 'results') $('resSub').textContent = `Next race in ${Math.ceil(phaseLeft)} seconds…`;
}

// ======================= main loop =======================
const clock = new THREE.Clock(); let netT = 0, pingT = 0, shake = 0, spin = 0, menuT = 0;
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(); let camH = 0;
function loop() {
  const dt = Math.min(clock.getDelta(), 1 / 20);
  while (inbox.length) handle(inbox.shift());
  let d = { fwd: 0, sp: 0, boosting: false };
  if (inGame) {
    d = drive(dt);
    netT += dt; if (netT > 1 / 30 && me.racing && phase === 'race' && !me.finished) { netT = 0; send({ t: 'st', x: +me.x.toFixed(2), z: +me.z.toFixed(2), h: +me.h.toFixed(3), v: +d.fwd.toFixed(1), d: me.driftT > 0 ? 1 : 0 }); }
    pingT -= dt; if (pingT <= 0) { pingT = 2; send({ t: 'ping', c: performance.now() / 1000 }); }
    raceEl += phase === 'race' ? dt : 0;
  }
  updateRemotes(dt);
  for (let i = parts.length - 1; i >= 0; i--) { const p = parts[i]; p.life -= dt; p.m.position.addScaledVector(p.v, dt); p.m.scale.multiplyScalar(1 + dt * 1.5); p.m.material.opacity = .7 * p.life / p.max; if (p.life <= 0) { scene.remove(p.m); parts.splice(i, 1); } }
  TEX.pad.offset.y -= dt * 1.5;

  // my car + camera
  if (inGame && car) {
    car.g.visible = me.racing;
    car.g.position.set(me.x, 0, me.z); car.g.rotation.y = me.h;
    car.body.rotation.z = -me.steer * Math.min(1, d.sp / CAR.max) * .05; car.body.rotation.x = -clamp(d.fwd, -10, 10) * 0;
    spin += d.fwd * dt / .42; for (const w of car.wheels) w.rotation.x = spin;
    for (const f of car.fronts) f.rotation.y = -me.steer * .45;
  }
  let target = null;
  if (inGame && me.racing) target = { x: me.x, z: me.z, h: me.h, sp: d.sp };
  else if (inGame) { const lead = [...remotes.values()].filter(r => r.racing).sort((a, b) => a.place - b.place)[0]; if (lead) target = { x: lead.cur[0], z: lead.cur[1], h: lead.car.g.rotation.y, sp: lead.v || 0 }; }
  if (target) {
    const fx = Math.sin(target.h), fz = Math.cos(target.h), sf = Math.min(1.3, target.sp / CAR.max);
    if (S.cam === 1 && me.racing) { camPos.set(target.x + fx * .3, 1.55, target.z + fz * .3); camLook.set(target.x + fx * 20, 1.2, target.z + fz * 20); camera.position.copy(camPos); }
    else {
      // follow the car exactly; only the camera's heading is smoothed (so it never falls behind at speed)
      let dh = target.h - camH; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); camH += dh * Math.min(1, dt * 5);
      const cx = Math.sin(camH), cz = Math.cos(camH), dist = 7 + sf * 1.2;
      camera.position.set(target.x - cx * dist, 3.1 + sf * .3, target.z - cz * dist);
      camLook.set(target.x + cx * 5, 1.2, target.z + cz * 5);
    }
    if (shake > 0) { camera.position.x += (Math.random() - .5) * shake; camera.position.y += (Math.random() - .5) * shake; shake = Math.max(0, shake - dt * 2); }
    camera.lookAt(camLook);
    const fov = 68 + sf * 14 + (d.boosting ? 8 : 0); camera.fov += (fov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix();
    sun.position.set(target.x - 40, 90, target.z + 30); sun.target.position.set(target.x, 0, target.z);
  } else {
    menuT += dt * .04; const s = sample(menuT * 260);
    camera.position.set(s.x + s.nx * 30, 14, s.z + s.nz * 30); camera.lookAt(s.x, 0, s.z);
    sun.position.set(s.x - 40, 90, s.z + 30); sun.target.position.set(s.x, 0, s.z);
  }
  renderer.render(scene, camera);
  if (inGame) { updateHud(dt, d.sp); drawMini(); }
  requestAnimationFrame(loop);
}
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
requestAnimationFrame(loop);
window.__r = { me, remotes, keys, handle, send, get phase() { return phase; }, get roster() { return roster; } };
