import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CS, W, D, GRID, BOXES, AREAS, SITES, areaAt, rayWorld, rayBox } from './shared/map.js';
import { CLASSES, CLASS_IDS, PLAYER, PHYS, hitboxes, eyeHeight, moveBody, accelerate, friction, canStand } from './shared/config.js';

const $ = id => document.getElementById(id);
const clamp = THREE.MathUtils.clamp;
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const fmtT = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ======================= settings =======================
const S = { name: '', cls: 'rifle', sens: 1, fov: 85, vol: .6 };
try { Object.assign(S, JSON.parse(localStorage.getItem('bitfront') || '{}')); } catch { }
const saveS = () => { try { localStorage.setItem('bitfront', JSON.stringify(S)); } catch { } };
if (!CLASSES[S.cls]) S.cls = 'rifle';

// ======================= renderer & scene =======================
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.autoClear = false;

const scene = new THREE.Scene();
const SKY = new THREE.Color('#9fd0ee');
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, 70, 190);
const camera = new THREE.PerspectiveCamera(S.fov, innerWidth / innerHeight, 0.05, 400);
camera.rotation.order = 'YXZ';

scene.add(new THREE.HemisphereLight('#e4f2ff', '#8c7a5c', 1.25));
const sun = new THREE.DirectionalLight('#fff0d4', 2.3);
const MID = new THREE.Vector3(W * CS / 2, 0, D * CS / 2);
sun.position.copy(MID).add(new THREE.Vector3(-45, 80, 30)); sun.target.position.copy(MID);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 10, far: 220 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);

// ======================= pixel-art textures =======================
let seed = 7; const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
function pixTex(draw, size = 32) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function noise(g, s, base, j) {
  const c = new THREE.Color(base);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const k = 1 + (rand() - .5) * j; g.fillStyle = `rgb(${c.r * 255 * k | 0},${c.g * 255 * k | 0},${c.b * 255 * k | 0})`; g.fillRect(x, y, 1, 1);
  }
}
const TEX = {
  wall: pixTex((g, s) => { noise(g, s, '#d9c29b', .12); g.fillStyle = 'rgba(120,90,60,.45)';
    for (let r = 0; r < 4; r++) { g.fillRect(0, r * 8, s, 1); const off = r % 2 ? 8 : 0; for (let x = off; x < s; x += 16) g.fillRect(x, r * 8, 1, 8); } }),
  floor: pixTex((g, s) => { noise(g, s, '#a7a49c', .1); g.fillStyle = 'rgba(60,60,60,.35)'; g.fillRect(0, 0, s, 1); g.fillRect(0, 0, 1, s); g.fillRect(0, 16, s, 1); g.fillRect(16, 0, 1, s); }),
  crate: pixTex((g, s) => { noise(g, s, '#b9773a', .14); g.fillStyle = '#6b3f1a'; g.fillRect(0, 0, s, 3); g.fillRect(0, s - 3, s, 3); g.fillRect(0, 0, 3, s); g.fillRect(s - 3, 0, 3, s);
    g.fillStyle = 'rgba(80,45,20,.5)'; for (let x = 8; x < s; x += 8) g.fillRect(x, 3, 1, s - 6); }),
  metal: pixTex((g, s) => { noise(g, s, '#3f8a8a', .1); g.fillStyle = 'rgba(0,0,0,.25)'; for (let x = 0; x < s; x += 4) g.fillRect(x, 0, 1, s); g.fillStyle = '#2b5f5f'; g.fillRect(0, 0, s, 2); g.fillRect(0, s - 2, s, 2); }),
  stone: pixTex((g, s) => { noise(g, s, '#7c8594', .14); g.fillStyle = 'rgba(30,30,40,.4)'; g.fillRect(0, 0, s, 1); g.fillRect(0, 16, s, 1); g.fillRect(0, 0, 1, 16); g.fillRect(16, 16, 1, 16); }),
};
const MATS = {
  '#': new THREE.MeshLambertMaterial({ map: TEX.wall }),
  'c': new THREE.MeshLambertMaterial({ map: TEX.crate }),
  'C': new THREE.MeshLambertMaterial({ map: TEX.metal }),
  'P': new THREE.MeshLambertMaterial({ map: TEX.stone }),
  's': new THREE.MeshLambertMaterial({ map: TEX.stone }),
};
const TEXSCALE = { '#': 2.5, 'c': 1.1, 'C': 2.3, 'P': 2, 's': 2 };

// ======================= build the map =======================
function boxGeo(b, scale) {
  const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1], d = b.max[2] - b.min[2];
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
  const uv = g.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const k = f * 4 + i; uv.setXY(k, uv.getX(k) * dims[f][0] / scale, uv.getY(k) * dims[f][1] / scale); }
  return g;
}
{
  const groups = {};
  for (const b of BOXES) (groups[b.t] ||= []).push(boxGeo(b, TEXSCALE[b.t]));
  for (const t in groups) {
    const m = new THREE.Mesh(mergeGeometries(groups[t]), MATS[t]);
    m.castShadow = m.receiveShadow = true; scene.add(m);
  }
  const fg = new THREE.PlaneGeometry(W * CS, D * CS); fg.rotateX(-Math.PI / 2); fg.translate(W * CS / 2, 0, D * CS / 2);
  const uv = fg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * W * CS / 3, uv.getY(i) * D * CS / 3);
  const floor = new THREE.Mesh(fg, new THREE.MeshLambertMaterial({ map: TEX.floor })); floor.receiveShadow = true; scene.add(floor);

  // site markers and spawn tints
  const decal = (txt, col) => {
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
    g.strokeStyle = col; g.lineWidth = 14; g.beginPath(); g.arc(128, 128, 110, 0, 7); g.stroke();
    g.fillStyle = col; g.font = 'bold 170px "Russo One", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 128, 140);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  for (const s of SITES) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshLambertMaterial({ map: decal(s.name, s.name === 'A' ? '#ff5a4f' : '#3fa9ff'), transparent: true, opacity: .85, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(s.x, 0.02, s.z + 3); scene.add(m);
  }
  const tint = (x0, z0, x1, z1, col) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry((x1 - x0 + 1) * CS, (z1 - z0 + 1) * CS), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .16, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set((x0 + x1 + 1) / 2 * CS, 0.015, (z0 + z1 + 1) / 2 * CS); scene.add(m);
  };
  tint(18, 1, 29, 6, '#3fa9ff'); tint(18, 29, 29, 34, '#ff5a4f');

  // distant scenery outside the walls (fogged blocky towers & mountains)
  const sceneryMat = new THREE.MeshLambertMaterial({ color: '#c9b48e' }), mtnMat = new THREE.MeshLambertMaterial({ color: '#8fa7b8' });
  const geos = [], mgeos = [];
  for (let i = 0; i < 70; i++) {
    const a = rand() * Math.PI * 2, r = 110 + rand() * 60, w = 6 + rand() * 14, h = 8 + rand() * 30;
    const g = new THREE.BoxGeometry(w, h, w); g.translate(MID.x + Math.cos(a) * r, h / 2, MID.z + Math.sin(a) * r); geos.push(g);
  }
  for (let i = 0; i < 26; i++) {
    const a = i / 26 * Math.PI * 2, r = 185, h = 30 + rand() * 50;
    const g = new THREE.ConeGeometry(30 + rand() * 20, h, 4); g.translate(MID.x + Math.cos(a) * r, h / 2 - 2, MID.z + Math.sin(a) * r); mgeos.push(g);
  }
  scene.add(new THREE.Mesh(mergeGeometries(geos), sceneryMat), new THREE.Mesh(mergeGeometries(mgeos), mtnMat));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshLambertMaterial({ color: '#c2ad86' }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(MID.x, -0.05, MID.z); scene.add(ground);
}

// ======================= minimap =======================
const mini = $('mini'), mctx = mini.getContext('2d');
const miniBase = document.createElement('canvas');
{
  const k = 4; miniBase.width = W * k; miniBase.height = D * k; const g = miniBase.getContext('2d');
  const col = { '#': '#262a33', 'c': '#b9773a', 'C': '#3f8a8a', 'P': '#7c8594', 's': '#7c8594', '.': '#cfc6b4' };
  GRID.forEach((row, z) => [...row].forEach((ch, x) => { g.fillStyle = col[ch] || '#cfc6b4'; g.fillRect(x * k, z * k, k, k); }));
  g.font = 'bold 22px "Russo One", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const s of SITES) { g.fillStyle = s.name === 'A' ? '#ff5a4f' : '#3fa9ff'; g.fillText(s.name, s.x / CS * k, s.z / CS * k); }
}
function drawMini() {
  const w = mini.width, h = mini.height, k = 4, z = 1.6; // zoomed, centred on player
  mctx.clearRect(0, 0, w, h);
  mctx.save(); mctx.globalAlpha = .9;
  mctx.translate(w / 2, h / 2); mctx.scale(z, z);
  mctx.translate(-me.p[0] / CS * k, -me.p[2] / CS * k);
  mctx.drawImage(miniBase, 0, 0); mctx.restore();
  mctx.save(); mctx.translate(w / 2, h / 2); mctx.rotate(-me.yaw);
  mctx.fillStyle = '#ffcc33'; mctx.strokeStyle = '#000'; mctx.lineWidth = 2;
  mctx.beginPath(); mctx.moveTo(0, -8); mctx.lineTo(6, 6); mctx.lineTo(0, 3); mctx.lineTo(-6, 6); mctx.closePath(); mctx.fill(); mctx.stroke();
  mctx.restore();
}

// ======================= audio =======================
let AC = null, master = null, noiseBuf = null;
function initAudio() {
  if (AC) return;
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = S.vol; master.connect(AC.destination);
    noiseBuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch { AC = null; }
}
const SHOT_SND = { rifle: [1700, .16, .55], sniper: [900, .45, .8], smg: [2400, .1, .45], shotgun: [650, .38, .85] };
function panTo(p) {   // -1 (left) .. 1 (right) relative to where I'm looking
  const a = Math.atan2(p[0] - me.p[0], p[2] - me.p[2]) - Math.atan2(-Math.sin(me.yaw), -Math.cos(me.yaw));
  return clamp(-Math.sin(a), -1, 1) * .85;
}
function out(pan) { if (!pan || !AC.createStereoPanner) return master; const sp = AC.createStereoPanner(); sp.pan.value = pan; sp.connect(master); return sp; }
function sndShot(cls, vol = 1, pan = 0) {
  if (!AC || vol < .02) return;
  const dest = out(pan);
  const [f, dur, v] = SHOT_SND[cls] || SHOT_SND.rifle, t = AC.currentTime;
  const src = AC.createBufferSource(); src.buffer = noiseBuf; src.playbackRate.value = .9 + Math.random() * .2;
  const flt = AC.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.setValueAtTime(f * 2, t); flt.frequency.exponentialRampToValueAtTime(f * .3, t + dur);
  const gn = AC.createGain(); gn.gain.setValueAtTime(v * vol, t); gn.gain.exponentialRampToValueAtTime(.001, t + dur);
  src.connect(flt).connect(gn).connect(dest); src.start(t); src.stop(t + dur);
  const o = AC.createOscillator(), og = AC.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + .12);
  og.gain.setValueAtTime(.5 * vol, t); og.gain.exponentialRampToValueAtTime(.001, t + .14); o.connect(og).connect(dest); o.start(t); o.stop(t + .15);
}
function tone(freq, dur, type = 'square', vol = .15, delay = 0) {
  if (!AC) return; const t = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + .02);
}
function sndNoise(freq, dur, vol, pan = 0) {
  if (!AC || vol < .01) return; const t = AC.currentTime, s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
  s.buffer = noiseBuf; f.type = 'lowpass'; f.frequency.value = freq; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur);
  s.connect(f).connect(g).connect(out(pan)); s.start(t, Math.random() * .5); s.stop(t + dur);
}

// ======================= avatars (other players) =======================
const PCOL = ['#ff5a4f', '#3fa9ff', '#ffcc33', '#5ec27a', '#c084fc', '#fb923c', '#22d3ee', '#f472b6', '#a3e635', '#e5e7eb'];
const lam = c => new THREE.MeshLambertMaterial({ color: c });
const faceTex = pixTex((g, s) => { g.fillStyle = '#f2c79a'; g.fillRect(0, 0, s, s); g.fillStyle = '#1b1b1b'; g.fillRect(8, 12, 5, 6); g.fillRect(19, 12, 5, 6); g.fillStyle = '#b5835c'; g.fillRect(11, 23, 10, 2); }, 32);
function nameTag(name) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.font = 'bold 34px Rubik, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,.8)'; g.strokeText(name, 128, 32); g.fillStyle = '#fff'; g.fillText(name, 128, 32);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthWrite: false, transparent: true }));
  sp.scale.set(2.2, .55, 1); sp.position.y = 2.25; return sp;
}
function makeAvatar(id, name, cls) {
  const col = PCOL[id % PCOL.length], g = new THREE.Group(), body = new THREE.Group();
  const box = (w, h, d, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = true; return b; };
  const shirt = lam(col), pants = lam('#2b3448'), skin = lam('#f2c79a');
  const legL = box(.26, .8, .28, pants, -.15, .4, 0), legR = box(.26, .8, .28, pants, .15, .4, 0);
  legL.geometry.translate(0, -.4, 0); legL.position.y = .8; legR.geometry.translate(0, -.4, 0); legR.position.y = .8;
  const torso = box(.66, .62, .36, shirt, 0, 1.12, 0);
  const headMats = [skin, skin, skin, skin, skin, new THREE.MeshLambertMaterial({ map: faceTex })];  // face on -z (forward)
  const head = new THREE.Mesh(new THREE.BoxGeometry(.5, .5, .5), headMats); head.position.y = 1.62; head.castShadow = true;
  const arms = new THREE.Group(); arms.position.set(0, 1.32, 0);
  arms.add(box(.18, .18, .6, shirt, -.3, 0, -.25), box(.18, .18, .6, shirt, .3, 0, -.25));
  const gun = box(.12, .16, .8, lam('#2a2d33'), .12, .02, -.6); gun.add(box(.05, .05, .3, lam(CLASSES[cls]?.color || '#999'), 0, .1, -.1));
  arms.add(gun);
  body.add(legL, legR, torso, head, arms); g.add(body);
  const tag = nameTag(name); g.add(tag);
  scene.add(g);
  return { g, body, legL, legR, head, arms, gun, tag, name, cls };
}

// ======================= viewmodel =======================
const vmScene = new THREE.Scene();
const vmCam = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.01, 10);
vmScene.add(new THREE.HemisphereLight('#ffffff', '#666677', 1.6));
const vmSun = new THREE.DirectionalLight('#fff3dd', 1.6); vmSun.position.set(1, 2, 1); vmScene.add(vmSun);
const vm = new THREE.Group(); vmScene.add(vm);
const muzzle = new THREE.Object3D();
const flash = new THREE.Mesh(new THREE.PlaneGeometry(.35, .35), new THREE.MeshBasicMaterial({ map: pixTex((g, s) => { const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, '#fff8d0'); gr.addColorStop(.4, '#ffc14d'); gr.addColorStop(1, 'rgba(255,120,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, s, s); }), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
const GUNS = {
  rifle:   [[.1, .14, .75, '#2a2d33', 0, 0, -.35], [.07, .07, .3, '#1a1c20', 0, .02, -.85], [.08, .2, .1, '#e0a03c', 0, -.15, -.35], [.09, .12, .25, '#3a3f48', 0, -.02, .08], [.03, .05, .12, '#111', 0, .1, -.4]],
  sniper:  [[.1, .13, .9, '#2c3a2f', 0, 0, -.4], [.05, .05, .55, '#1a1c20', 0, .02, -1.1], [.08, .09, .38, '#111', 0, .14, -.35], [.1, .11, .3, '#5ec27a', 0, -.03, .1], [.07, .14, .08, '#3a3f48', 0, -.12, -.3]],
  smg:     [[.11, .15, .5, '#30343c', 0, 0, -.25], [.06, .06, .18, '#1a1c20', 0, .02, -.58], [.07, .28, .08, '#58a8f0', 0, -.2, -.2], [.03, .05, .1, '#111', 0, .1, -.3]],
  shotgun: [[.14, .14, .85, '#3a2a22', 0, 0, -.4], [.06, .06, .5, '#1a1c20', -.03, .05, -.85], [.06, .06, .5, '#1a1c20', .03, .05, -.85], [.12, .1, .26, '#e8605a', 0, -.06, -.55], [.11, .13, .25, '#5a3a28', 0, -.03, .08]],
};
const MUZZLE_Z = { rifle: -1.0, sniper: -1.4, smg: -.68, shotgun: -1.1 };
function buildGun(cls) {
  vm.clear();
  const gun = new THREE.Group();
  for (const [w, h, d, c, x, y, z] of GUNS[cls]) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color: c })); m.position.set(x, y, z); gun.add(m); }
  const hand = new THREE.Mesh(new THREE.BoxGeometry(.13, .13, .45), lam('#f2c79a')); hand.position.set(.02, -.12, .25); hand.rotation.x = .3; gun.add(hand);
  muzzle.position.set(0, .02, MUZZLE_Z[cls]); gun.add(muzzle);
  flash.position.copy(muzzle.position); flash.visible = false; gun.add(flash);
  vm.add(gun); vm.userData.gun = gun;
}

// ======================= effects =======================
const fx = { tracers: [], parts: [], decals: [] };
const partGeo = new THREE.BoxGeometry(.07, .07, .07);
function tracer(a, b, col = '#ffe27a') {
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]);
  const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: .9 }));
  scene.add(l); fx.tracers.push({ l, life: .09 });
}
function sparks(p, col, n = 6) {
  for (let i = 0; i < n; i++) {
    if (fx.parts.length > 200) { const o = fx.parts.shift(); scene.remove(o.m); }
    const m = new THREE.Mesh(partGeo, new THREE.MeshBasicMaterial({ color: col })); m.position.set(...p); scene.add(m);
    fx.parts.push({ m, v: new THREE.Vector3((Math.random() - .5) * 5, Math.random() * 4, (Math.random() - .5) * 5), life: .45 });
  }
}
const decalGeo = new THREE.PlaneGeometry(.14, .14), decalMat = new THREE.MeshBasicMaterial({ color: '#1a1a1a', transparent: true, opacity: .8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
function bulletHole(h) {
  const m = new THREE.Mesh(decalGeo, decalMat);
  m.position.set(h.p[0] + h.n[0] * .01, h.p[1] + h.n[1] * .01, h.p[2] + h.n[2] * .01);
  m.lookAt(m.position.x + h.n[0], m.position.y + h.n[1], m.position.z + h.n[2]);
  scene.add(m); fx.decals.push(m); if (fx.decals.length > 120) scene.remove(fx.decals.shift());
}

// ======================= game state =======================
const me = { id: 0, p: [0, 0, 0], v: [0, 0, 0], yaw: 0, pitch: 0, crouch: false, eye: PLAYER.eye, grounded: false, slideT: 0, hp: 100, alive: false,
  cls: S.cls, ammo: CLASSES[S.cls].mag, reloadT: 0, nextFire: 0, triggerHeld: false, ads: 0, recoil: 0, bloom: 0, stepD: 0, kick: 0 };
const remotes = new Map();
let roster = [], timeLeft = 360, phase = 'play', inGame = false, chatOpen = false, boardOpen = false;
let clockOff = null, pings = [], pingMs = 0, roomCode = '', roomPriv = false;
const INTERP = .1;   // render other players 100 ms in the past for smooth movement
const serverNow = () => performance.now() / 1000 + (clockOff ?? 0);
const keys = {}; let mouseL = false, mouseR = false;

// ======================= networking =======================
let ws = null, local = null, inbox = [], online = false;
const send = m => {
  if (local) local.game.message(local.id, JSON.parse(JSON.stringify(m)));
  else if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
};
function connect() {
  return new Promise(res => {
    if (location.protocol === 'file:' || new URLSearchParams(location.search).has('offline')) return res(false);
    try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`); } catch { return res(false); }
    const to = setTimeout(() => { try { ws.close(); } catch { } res(false); }, 3500);
    ws.onopen = () => { clearTimeout(to); res(true); };
    ws.onerror = () => { clearTimeout(to); res(false); };
  });
}
connect().then(ok => {
  online = ok;
  const st = $('status');
  st.className = ok ? 'on' : 'off';
  st.querySelector('span').textContent = ok ? 'Online server' : 'Offline practice vs bots';
  if (!ok) { $('rooms').style.display = 'none'; }
  else pollStats();
  if (ok) {
    ws.onmessage = e => { try { handle(JSON.parse(e.data)); } catch (err) { console.error(err); } };
    ws.onclose = () => { if (inGame) { document.exitPointerLock?.(); $('discon').classList.add('on'); } online = false; };
  }
});
async function startLocal() {
  const { Game } = await import('./shared/sim.js');
  const game = new Game();
  const id = game.join(S.name, S.cls, m => inbox.push(JSON.parse(JSON.stringify(m))));
  local = { game, id };
  let last = performance.now();
  setInterval(() => { const t = performance.now(); game.tick(Math.min(.1, (t - last) / 1000)); last = t; }, 1000 / 30);
}

function handle(m) {
  switch (m.t) {
    case 'welcome': me.id = m.id; timeLeft = m.endsAt; break;
    case 'room': roomCode = m.code; roomPriv = m.priv; showRoom(); break;
    case 'pong': {
      const t = performance.now() / 1000, rtt = t - m.c;
      pings.push(rtt); if (pings.length > 5) pings.shift();
      if (rtt <= Math.min(...pings) + .005) clockOff = m.s + rtt / 2 - t;   // trust the fastest round trip
      pingMs = Math.round(Math.min(...pings) * 1000); send({ t: 'rtt', ms: pingMs }); break;
    }
    case 'spawn':
      me.p = m.p.slice(); me.v = [0, 0, 0]; me.yaw = m.yaw; me.pitch = 0; me.hp = m.hp ?? 100; me.alive = true;
      me.ammo = CLASSES[me.cls].mag; me.reloadT = 0; me.slideT = 0; me.crouch = false;
      $('death').style.display = 'none'; break;
    case 'snap': {
      timeLeft = m.tl; phase = m.ph;
      const ts = m.ts ?? performance.now() / 1000;
      if (clockOff === null) clockOff = ts - performance.now() / 1000 - .05;
      const seen = new Set();
      for (const [id, x, y, z, yaw, pitch, c, alive, hp, cls] of m.ps) {
        if (id === me.id) { me.hp = hp; continue; }
        seen.add(id);
        let r = remotes.get(id);
        const name = roster.find(p => p.id === id)?.name || '…';
        if (!r || r.cls !== cls || r.name !== name) { if (r) scene.remove(r.av.g); r = { av: makeAvatar(id, name, cls), cur: [x, y, z], buf: [], yaw, pitch, crouch: !!c, alive: !!alive, cls, name, walk: 0, stepPh: 0 }; remotes.set(id, r); }
        if (!r.alive && alive) { r.buf = []; r.cur = [x, y, z]; }   // respawned: don't slide across the map
        r.buf.push({ ts, p: [x, y, z], yaw, pitch, c: !!c }); if (r.buf.length > 30) r.buf.shift();
        r.alive = !!alive; r.hp = hp;
      }
      for (const [id, r] of remotes) if (!seen.has(id)) { scene.remove(r.av.g); remotes.delete(id); }
      break;
    }
    case 'roster': roster = m.list; renderLead(); if (boardOpen) renderBoard(); break;
    case 'shot': {
      const r = remotes.get(m.id); if (!r) break;
      const o = [r.cur[0], r.cur[1] + (r.crouch ? 1.0 : 1.4), r.cur[2]];
      for (const e of m.e || []) tracer(o, e, '#ffd36b');
      const d = Math.hypot(o[0] - me.p[0], o[2] - me.p[2]);
      sndShot(r.cls, clamp(1 - d / 90, 0, 1) * .8, panTo(o));
      break;
    }
    case 'hit':
      if (m.by === me.id) {
        const hm = $('hitm'); hm.className = m.head ? 'head' : ''; hm.style.opacity = 1; clearTimeout(hm._t); hm._t = setTimeout(() => hm.style.opacity = 0, 140);
        tone(m.head ? 2200 : 1500, .05, 'square', .12);
        const r = remotes.get(m.to); if (r) sparks([r.cur[0], r.cur[1] + 1.2, r.cur[2]], m.head ? '#ff3344' : '#ff8888', 5);
      }
      if (m.to === me.id) {
        me.hp = m.hp; $('vig').style.opacity = .55; setTimeout(() => $('vig').style.opacity = 0, 180);
        const a = Math.atan2(-(m.from[0] - me.p[0]), -(m.from[2] - me.p[2])) - me.yaw;
        const dd = $('dmgDir'); dd.style.transform = `rotate(${-a}rad)`; dd.style.opacity = 1; clearTimeout(dd._t); dd._t = setTimeout(() => dd.style.opacity = 0, 600);
        sndNoise(300, .15, .5);
      }
      break;
    case 'kill': {
      const f = el('div', m.k === me.id || m.v === me.id ? 'mine' : '');
      f.append(el('span', 'k', m.kn), el('span', 'w', `[${CLASSES[m.w]?.name || m.w}]${m.head ? ' ⌖' : ''}`), el('span', 'v', m.vn));
      $('feed').prepend(f); setTimeout(() => f.remove(), 5000); while ($('feed').children.length > 6) $('feed').lastChild.remove();
      const r = remotes.get(m.v); if (r) sparks([r.cur[0], r.cur[1] + 1, r.cur[2]], '#ffffff', 14);
      if (m.k === me.id) {
        const km = $('killmsg'); km.replaceChildren(document.createTextNode('ELIMINATED '), el('b', '', m.vn), el('span', '', `+${m.head ? 150 : 100}${m.streak >= 3 ? ` · ${m.streak} KILL STREAK` : ''}`));
        km.style.opacity = 1; clearTimeout(km._t); km._t = setTimeout(() => km.style.opacity = 0, 1800);
        tone(880, .09, 'triangle', .2); tone(1320, .14, 'triangle', .2, .08);
      }
      if (m.v === me.id) {
        me.alive = false; me.deathT = performance.now() / 1000 + 3;
        $('deathBy').textContent = `Killed by ${m.kn} (${CLASSES[m.w]?.name || ''}${m.head ? ', headshot' : ''})`;
        $('death').style.display = 'grid';
      }
      break;
    }
    case 'end': {
      phase = 'end'; me.alive = false; $('death').style.display = 'none';
      const b = m.board, win = b[0];
      $('endTitle').textContent = win ? `${win.name} wins!` : 'Match over';
      $('endSub').textContent = `Next match in ${m.next} seconds…`;
      fillTable($('endBody'), b, false);
      $('endS').classList.add('on'); break;
    }
    case 'start': phase = 'play'; $('endS').classList.remove('on'); break;
    case 'chat': {
      const d = el('div', m.n ? '' : 'sys'); if (m.n) d.append(el('b', '', m.n + ': ')); d.append(document.createTextNode(m.m));
      $('chat').append(d); setTimeout(() => d.remove(), 9000); while ($('chat').children.length > 7) $('chat').firstChild.remove(); break;
    }
    case 'full': alert('Server is full'); break;
  }
}

// ======================= HUD =======================
function renderLead() {
  const top = [...roster].sort((a, b) => b.s - a.s).slice(0, 5);
  $('lead').replaceChildren(...top.map((p, i) => { const d = el('div', p.id === me.id ? 'me' : ''); d.append(el('span', '', `${i + 1}. ${p.name}`), el('span', '', p.k)); return d; }));
}
function fillTable(tb, list, withCls = true) {
  tb.replaceChildren(...[...list].sort((a, b) => b.s - a.s).map((p, i) => {
    const tr = el('tr', p.id === me.id ? 'me' : '');
    tr.append(el('td', '', i + 1), el('td', '', p.name + (p.bot ? ' (bot)' : '')));
    if (withCls) tr.append(el('td', '', CLASSES[p.cls]?.name || ''));
    tr.append(el('td', 'n', p.k), el('td', 'n', p.d), el('td', 'n', p.s));
    if (withCls) tr.append(el('td', 'n', p.bot ? 'BOT' : local ? '-' : (p.ping || 0)));
    return tr;
  }));
}
function renderBoard() { fillTable($('boardBody'), roster); }
let hudT = 0, lastArea = '';
function updateHud(dt) {
  const c = CLASSES[me.cls];
  hudT -= dt;
  if (hudT <= 0) {
    hudT = .1;
    $('timer').textContent = fmtT(timeLeft);
    $('ping').textContent = local ? 'Offline' : `${pingMs} ms`; $('ping').className = pingMs > 150 ? 'bad' : '';
    const hp = Math.max(0, Math.round(me.hp)); $('hpNum').textContent = hp;
    const bar = $('hpBar').firstElementChild; bar.style.width = hp + '%'; bar.className = hp < 35 ? 'low' : '';
    $('ammo').replaceChildren(document.createTextNode(me.ammo), el('small', '', ` / ${c.mag}`));
    $('clsName').textContent = c.name;
    $('reload').style.display = me.reloadT > 0 && me.alive ? 'block' : 'none';
    const a = areaAt(me.p[0], me.p[2]); if (a !== lastArea) { lastArea = a; $('area').textContent = a; }
    if (!me.alive && me.deathT) $('deathT').textContent = phase === 'play' ? `Respawning in ${Math.max(0, Math.ceil(me.deathT - performance.now() / 1000))}…` : '';
  }
  // dynamic crosshair
  const gap = 4 + (currentSpread() * 900) | 0;
  const cr = $('cross').children;
  cr[0].style.top = `${-gap - 9}px`; cr[1].style.top = `${gap}px`; cr[2].style.left = `${-gap - 9}px`; cr[3].style.left = `${gap}px`;
  const scoped = c.scope && me.ads > .85;
  $('cross').style.display = scoped || (me.ads > .6 && !c.scope) ? 'none' : '';
  $('scope').style.display = scoped ? 'block' : 'none';
  drawMini();
}

// ======================= input =======================
const canvas = renderer.domElement;
const lock = () => canvas.requestPointerLock?.()?.catch?.(() => { });
addEventListener('keydown', e => {
  if (chatOpen) {
    if (e.code === 'Enter') { const v = $('chatIn').value.trim(); if (v) send({ t: 'chat', m: v }); closeChat(); }
    else if (e.code === 'Escape') closeChat();
    return;
  }
  if (inGame && e.code === 'Enter' && document.pointerLockElement) { e.preventDefault(); openChat(); return; }
  keys[e.code] = true;
  if (['Space', 'Tab'].includes(e.code)) e.preventDefault();
  if (e.code === 'Tab' && inGame) { boardOpen = true; renderBoard(); $('board').classList.add('on'); }
  if (e.code === 'KeyR' && me.alive) startReload();
});
addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code === 'Tab') { boardOpen = false; $('board').classList.remove('on'); }
});
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseL = mouseR = false; });
function openChat() { chatOpen = true; for (const k in keys) keys[k] = false; $('chatIn').style.display = 'block'; $('chatIn').value = ''; document.exitPointerLock?.(); setTimeout(() => $('chatIn').focus(), 0); }
function closeChat() { chatOpen = false; $('chatIn').style.display = 'none'; $('chatIn').blur(); lock(); }
canvas.addEventListener('mousedown', e => {
  if (!inGame) return;
  if (!document.pointerLockElement) { lock(); return; }
  if (e.button === 0) mouseL = true; if (e.button === 2) mouseR = true;
});
addEventListener('mouseup', e => { if (e.button === 0) { mouseL = false; me.triggerHeld = false; } if (e.button === 2) mouseR = false; });
addEventListener('contextmenu', e => e.preventDefault());
let swayX = 0, swayY = 0;
addEventListener('mousemove', e => {
  if (!document.pointerLockElement || !inGame) return;
  const z = 1 + (CLASSES[me.cls].zoom - 1) * me.ads, k = .0022 * S.sens / z;
  me.yaw -= e.movementX * k; me.pitch = clamp(me.pitch - e.movementY * k, -1.55, 1.55);
  swayX += e.movementX * .0004; swayY += e.movementY * .0004;
});
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && inGame && !chatOpen) { $('menu').classList.add('on'); $('playBtn').textContent = 'RESUME'; mouseL = mouseR = false; }
  if (document.pointerLockElement) $('menu').classList.remove('on');
});

// ======================= menu =======================
const statMax = { dmg: 90, rpm: 900, mag: 32 };
$('classes').replaceChildren(...CLASS_IDS.map(id => {
  const c = CLASSES[id], b = el('button', 'cls' + (id === S.cls ? ' sel' : ''));
  b.style.setProperty('--c', c.color); b.dataset.id = id; b.type = 'button';
  b.append(el('b', '', c.name), el('small', '', c.desc));
  for (const [lab, val] of [['DMG', c.dmg * c.pellets / statMax.dmg], ['RATE', c.rpm / statMax.rpm], ['MAG', c.mag / statMax.mag]]) {
    const s = el('div', 'stat'); const em = el('em'); const u = el('u'); u.style.width = Math.min(100, val * 100) + '%'; em.append(u); s.append(el('span', '', lab), em); b.append(s);
  }
  b.onclick = () => { S.cls = id; saveS(); for (const x of $('classes').children) x.classList.toggle('sel', x.dataset.id === id); if (inGame) switchClass(id); };
  return b;
}));
function switchClass(id) { me.cls = id; me.ammo = CLASSES[id].mag; me.reloadT = 0; buildGun(id); send({ t: 'cls', cls: id }); }
$('name').value = S.name;
for (const [id, fmt] of [['sens', v => (+v).toFixed(2)], ['fov', v => v], ['vol', v => Math.round(v * 100) + '%']]) {
  const inp = $(id); inp.value = S[id]; $(id + 'V').textContent = fmt(S[id]);
  inp.oninput = () => { S[id] = +inp.value; $(id + 'V').textContent = fmt(S[id]); saveS(); if (id === 'vol' && master) master.gain.value = S.vol; };
}
if (matchMedia('(pointer: coarse)').matches) $('warn').style.display = 'block';
$('playBtn').onclick = async () => {
  initAudio();
  if (!inGame) {
    S.name = $('name').value.trim().slice(0, 16) || 'Player' + Math.floor(Math.random() * 900 + 100); saveS();
    me.cls = S.cls; buildGun(me.cls);
    $('playBtn').disabled = true; $('playBtn').textContent = 'JOINING…';
    if (online) send({ t: 'join', name: S.name, cls: S.cls, room: joinCode, bots: joinBots });
    else await startLocal();
    inGame = true; $('hud').classList.add('on'); $('playBtn').disabled = false;
  }
  $('menu').classList.remove('on'); lock();
};
$('name').addEventListener('keydown', e => { if (e.code === 'Enter') $('playBtn').click(); e.stopPropagation(); });

// ======================= rooms (private matches) =======================
const qs = new URLSearchParams(location.search);
let joinCode = (qs.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8), joinBots = qs.get('bots') !== '0';
$('botsChk').checked = joinBots;
const inviteUrl = () => `${location.origin}${location.pathname}?room=${roomCode || joinCode}${joinBots ? '' : '&bots=0'}`;
function setRoom(code, bots) {
  joinCode = code; joinBots = bots;
  if (inGame) { location.href = inviteUrl(); return; }        // switching rooms mid-game: reload into the new room
  history.replaceState(null, '', code ? `?room=${code}${bots ? '' : '&bots=0'}` : location.pathname);
  showRoom();
}
function showRoom() {
  const code = roomCode && roomPriv ? roomCode : joinCode;
  const info = $('roomInfo');
  $('roomLbl').textContent = roomPriv ? `Room ${roomCode}` : (inGame && !local ? 'Public match' : '');
  if (!code) { info.style.display = 'none'; $('playBtn').textContent = inGame ? 'RESUME' : 'PLAY'; return; }
  const link = inviteUrl(), copy = el('button', 'ghost', 'Copy invite link'); copy.type = 'button';
  copy.onclick = () => { navigator.clipboard?.writeText(link).then(() => copy.textContent = 'Copied!', () => copy.textContent = 'Copy the link shown'); };
  const leave = el('button', 'ghost', 'Back to public'); leave.type = 'button'; leave.onclick = () => setRoom('', true);
  info.replaceChildren(document.createTextNode('Private room'), el('b', '', code), el('code', '', link), copy, leave);
  info.style.display = 'flex';
  if (!inGame) $('playBtn').textContent = 'PLAY PRIVATE';
}
$('createBtn').onclick = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; setRoom(Array.from({ length: 5 }, () => A[Math.floor(Math.random() * A.length)]).join(''), $('botsChk').checked); };
$('joinBtn').onclick = () => { const c = $('codeIn').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c) setRoom(c, true); };
$('codeIn').addEventListener('keydown', e => { if (e.code === 'Enter') $('joinBtn').click(); e.stopPropagation(); });
showRoom();
async function pollStats() {
  if (!online || inGame) return;
  try { const st = await (await fetch('/stats', { cache: 'no-store' })).json(); $('onlineCt').textContent = `${st.online} player${st.online === 1 ? '' : 's'} online right now · ${st.public} in public matches · up to ${st.maxPerLobby} per match`; } catch { }
}
setInterval(pollStats, 5000);

// ======================= player update =======================
const fwd = new THREE.Vector3(), rightV = new THREE.Vector3(), upV = new THREE.Vector3();
function speedH() { return Math.hypot(me.v[0], me.v[2]); }
function currentSpread() {
  const c = CLASSES[me.cls], moving = speedH() > 1;
  let s = c.spread + (c.adsSpread - c.spread) * me.ads;
  if (c.scope && me.ads < .9) s = c.spread;
  if (moving) s += c.moveSpread * Math.min(1, speedH() / 8) * (1 - me.ads * .6);
  if (!me.grounded) s += .03;
  return s + me.bloom;
}
function startReload() { const c = CLASSES[me.cls]; if (me.reloadT > 0 || me.ammo === c.mag) return; me.reloadT = c.reload; tone(400, .05, 'square', .08); tone(600, .05, 'square', .08, c.reload * .8); }
let wasCrouchKey = false;
function updateMe(dt) {
  const c = CLASSES[me.cls];
  const active = document.pointerLockElement && !chatOpen && me.alive && phase === 'play';
  const k = code => active && keys[code];
  // wish direction
  const f = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0), s = (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0);
  let wx = -Math.sin(me.yaw) * f + Math.cos(me.yaw) * s, wz = -Math.cos(me.yaw) * f - Math.sin(me.yaw) * s;
  const wl = Math.hypot(wx, wz); if (wl) { wx /= wl; wz /= wl; }
  // crouch / slide
  const crouchKey = k('ShiftLeft') || k('ShiftRight') || k('KeyC');
  if (crouchKey && !wasCrouchKey && me.grounded && speedH() > 6 && me.slideT <= 0) {
    me.slideT = PHYS.slideTime; const sp = speedH() || 1;
    const add = Math.min(PHYS.slideBoost, PHYS.maxSpeed - sp); me.v[0] += me.v[0] / sp * add; me.v[2] += me.v[2] / sp * add;
    sndNoise(500, .35, .25);
  }
  wasCrouchKey = crouchKey;
  if (crouchKey) me.crouch = true; else if (me.crouch && canStand(me.p)) me.crouch = false;
  if (!me.crouch) me.slideT = 0;
  // movement
  const maxS = (me.crouch && me.slideT <= 0 ? PHYS.crouchSpeed : PHYS.speed) * c.speed * (1 - me.ads * .3);
  if (me.grounded) {
    if (k('Space')) { me.v[1] = PHYS.jump; me.grounded = false; me.slideT = Math.min(me.slideT, .1); }
    else if (me.slideT > 0) { me.slideT -= dt; friction(me.v, PHYS.slideFriction, dt); }
    else { friction(me.v, PHYS.friction, dt); accelerate(me.v, wx, wz, wl ? maxS : 0, PHYS.accel, dt); }
  }
  if (!me.grounded && wl) {
    const cur = me.v[0] * wx + me.v[2] * wz, add = PHYS.airCap - cur;
    if (add > 0) { const a = Math.min(PHYS.airAccel * dt, add); me.v[0] += a * wx; me.v[2] += a * wz; }
  }
  const sp = speedH(); if (sp > PHYS.maxSpeed) { me.v[0] *= PHYS.maxSpeed / sp; me.v[2] *= PHYS.maxSpeed / sp; }
  me.v[1] -= PHYS.gravity * dt;
  const wasG = me.grounded;
  me.grounded = moveBody(me.p, me.v, dt, me.crouch, me.grounded).grounded;
  if (!wasG && me.grounded) sndNoise(400, .08, .2);
  if (me.grounded && sp > 2 && me.slideT <= 0) { me.stepD += sp * dt; if (me.stepD > 2.6) { me.stepD = 0; sndNoise(700, .05, .12); } }
  me.eye += (eyeHeight(me.crouch) - me.eye) * Math.min(1, dt * 14);

  // aim / reload / fire
  me.ads += ((active && mouseR && me.reloadT <= 0 ? 1 : 0) - me.ads) * Math.min(1, dt * (c.scope ? 9 : 12));
  if (me.reloadT > 0) { me.reloadT -= dt; if (me.reloadT <= 0) me.ammo = c.mag; }
  me.bloom = Math.max(0, me.bloom - dt * .12);
  me.kick = Math.max(0, me.kick - dt * 6);
  if (active && mouseL && me.reloadT <= 0) {
    const t = performance.now() / 1000;
    if (me.ammo <= 0) startReload();
    else if (t >= me.nextFire && (c.auto || !me.triggerHeld)) { fire(c); me.nextFire = t + 60 / c.rpm; me.triggerHeld = true; }
  }
}

function fire(c) {
  me.ammo--;
  camera.updateMatrixWorld();
  const o = camera.getWorldPosition(new THREE.Vector3());
  camera.getWorldDirection(fwd); rightV.set(Math.cos(me.yaw), 0, -Math.sin(me.yaw)); upV.crossVectors(rightV, fwd);
  const spread = currentSpread(), dirs = [], ends = [], hits = [];
  // muzzle position in world (viewmodel -> camera space -> world)
  vm.updateMatrixWorld(true); const mz = muzzle.getWorldPosition(new THREE.Vector3()).applyMatrix4(camera.matrixWorld);
  const scoped = c.scope && me.ads > .85;
  for (let i = 0; i < c.pellets; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
    const d = fwd.clone().addScaledVector(rightV, Math.cos(a) * r).addScaledVector(upV, Math.sin(a) * r).normalize();
    const oa = o.toArray(), da = d.toArray();
    const wh = rayWorld(oa, da, 300); let best = wh ? wh.t : 300, hit = null;
    for (const [id, rp] of remotes) {
      if (!rp.alive) continue;
      const hb = hitboxes(rp.cur, rp.crouch);
      const th = rayBox(oa, da, hb.head[0], hb.head[1], best); if (th >= 0 && th < best) { best = th; hit = { id, head: true, di: i }; }
      const tb = rayBox(oa, da, hb.body[0], hb.body[1], best); if (tb >= 0 && tb < best) { best = tb; hit = { id, head: false, di: i }; }
    }
    const end = [oa[0] + da[0] * best, oa[1] + da[1] * best, oa[2] + da[2] * best];
    dirs.push(da.map(v => +v.toFixed(4))); ends.push(end.map(v => +v.toFixed(2)));
    if (hit) hits.push(hit);
    else if (wh) { bulletHole(wh); sparks(wh.p, '#d8cfb8', 3); }
    if (!scoped || i === 0) tracer(scoped ? [o.x, o.y - .15, o.z] : mz.toArray(), end);
  }
  send({ t: 'shot', o: o.toArray().map(v => +v.toFixed(3)), d: dirs, e: ends, h: hits, rt: +(serverNow() - INTERP).toFixed(3) });
  sndShot(me.cls, 1);
  me.pitch = Math.min(1.55, me.pitch + c.recoil * (1 - me.ads * .4));
  me.yaw += (Math.random() - .5) * c.recoil * .4;
  me.bloom = Math.min(.06, me.bloom + c.recoil * .25);
  me.kick = 1;
  flash.visible = !scoped; flash.rotation.z = Math.random() * 6; setTimeout(() => flash.visible = false, 45);
  if (me.ammo <= 0) setTimeout(startReload, 250);
}

// ======================= remote interpolation =======================
function updateRemotes(dt) {
  for (const r of remotes.values()) {
    const a = r.av; a.g.visible = r.alive;
    if (!r.alive) continue;
    const prev = r.cur.slice(), rt = serverNow() - INTERP, b = r.buf;
    if (b.length) {
      let s0 = b[0], s1 = b[b.length - 1];
      for (let i = b.length - 1; i > 0; i--) if (b[i - 1].ts <= rt) { s0 = b[i - 1]; s1 = b[i]; break; }
      const k = rt <= s0.ts ? 0 : rt >= s1.ts ? 1 : (rt - s0.ts) / ((s1.ts - s0.ts) || 1);
      for (let i = 0; i < 3; i++) r.cur[i] = s0.p[i] + (s1.p[i] - s0.p[i]) * k;
      let dyaw = s1.yaw - s0.yaw; dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
      r.yaw = s0.yaw + dyaw * k; r.pitch = s0.pitch + (s1.pitch - s0.pitch) * k; r.crouch = k < .5 ? s0.c : s1.c;
    }
    a.g.position.set(...r.cur);
    let dy = r.yaw - a.body.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); a.body.rotation.y += dy * Math.min(1, dt * 18);
    a.arms.rotation.x = r.pitch; a.head.rotation.x = r.pitch * .6;
    a.body.scale.y += ((r.crouch ? .72 : 1) - a.body.scale.y) * Math.min(1, dt * 12);
    a.tag.position.y = r.crouch ? 1.75 : 2.25;
    const v = Math.hypot(r.cur[0] - prev[0], r.cur[2] - prev[2]) / dt;
    r.walk += v * dt * 2.2; const sw = v > .5 ? Math.sin(r.walk) * .6 : 0;
    a.legL.rotation.x = sw; a.legR.rotation.x = -sw;
    // enemy footsteps you can hear (louder when close, panned left/right)
    const ph = Math.floor(r.walk / Math.PI);
    if (ph !== r.stepPh) { r.stepPh = ph; const d = Math.hypot(r.cur[0] - me.p[0], r.cur[2] - me.p[2]); if (v > 3 && !r.crouch && d < 28 && inGame) sndNoise(650, .05, .14 * (1 - d / 28), panTo(r.cur)); }
  }
}

// ======================= main loop =======================
const clock = new THREE.Clock(); let netT = 0, bobT = 0, menuT = 0, pingT = 0;
function loop() {
  const dt = Math.min(clock.getDelta(), 1 / 20);
  while (inbox.length) handle(inbox.shift());
  if (inGame) {
    if (me.alive) updateMe(dt);
    netT += dt;
    if (me.alive && netT > 1 / 30) { netT = 0; send({ t: 'st', p: me.p.map(v => +v.toFixed(3)), y: +me.yaw.toFixed(3), x: +me.pitch.toFixed(3), c: me.crouch ? 1 : 0 }); }
    timeLeft = Math.max(0, timeLeft - dt);
    pingT -= dt; if (pingT <= 0) { pingT = 2; send({ t: 'ping', c: performance.now() / 1000 }); }
  }
  updateRemotes(dt);
  // effects
  for (let i = fx.tracers.length - 1; i >= 0; i--) { const t = fx.tracers[i]; t.life -= dt; t.l.material.opacity = Math.max(0, t.life / .09); if (t.life <= 0) { scene.remove(t.l); t.l.geometry.dispose(); fx.tracers.splice(i, 1); } }
  for (let i = fx.parts.length - 1; i >= 0; i--) { const p = fx.parts[i]; p.life -= dt; p.v.y -= 14 * dt; p.m.position.addScaledVector(p.v, dt); if (p.life <= 0) { scene.remove(p.m); fx.parts.splice(i, 1); } }

  // camera
  if (inGame) {
    const c = CLASSES[me.cls];
    if (me.alive) camera.position.set(me.p[0], me.p[1] + me.eye, me.p[2]);
    else camera.position.y += (me.p[1] + 3 - camera.position.y) * Math.min(1, dt * 2);
    camera.rotation.set(me.pitch + (me.alive ? 0 : -.6), me.yaw, me.slideT > 0 ? .06 : 0);
    const z = 1 + (c.zoom - 1) * me.ads, fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(S.fov) / 2) / z));
    if (Math.abs(camera.fov - fov) > .01) { camera.fov = fov; camera.updateProjectionMatrix(); }
    // viewmodel
    const sp = me.grounded ? speedH() : 0; bobT += dt * sp * 1.3;
    swayX *= Math.pow(.001, dt); swayY *= Math.pow(.001, dt);
    const ads = me.ads, hip = [.28, -.26, -.5], aim = [0, -.155, -.38];
    const g = vm.userData.gun;
    if (g) {
      g.position.set(hip[0] + (aim[0] - hip[0]) * ads - swayX + Math.sin(bobT) * .012 * (1 - ads), hip[1] + (aim[1] - hip[1]) * ads + swayY + Math.abs(Math.cos(bobT)) * .012 * (1 - ads) - (me.slideT > 0 ? .05 : 0), hip[2] + (aim[2] - hip[2]) * ads + me.kick * .06);
      const rl = me.reloadT > 0 ? Math.sin(Math.min(1, 1 - me.reloadT / c.reload) * Math.PI) : 0;
      g.rotation.set(me.kick * .08 - rl * .9, 0, me.slideT > 0 ? .25 : rl * .3);
      vm.visible = me.alive && !(c.scope && ads > .85);
    }
  } else {
    // menu flyover
    menuT += dt * .05;
    camera.position.set(MID.x + Math.cos(menuT) * 55, 26, MID.z + Math.sin(menuT) * 45);
    camera.lookAt(MID.x, 0, MID.z); vm.visible = false;
  }
  renderer.clear(); renderer.render(scene, camera);
  if (vm.visible) { renderer.clearDepth(); renderer.render(vmScene, vmCam); }
  if (inGame) updateHud(dt);
  requestAnimationFrame(loop);
}
addEventListener('resize', () => {
  camera.aspect = vmCam.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); vmCam.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
requestAnimationFrame(loop);
window.__g = { me, remotes, keys, get roster() { return roster; }, handle, send, get local() { return local; } };
