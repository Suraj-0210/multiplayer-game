import { overlaps } from './map.js';

// ---------- weapon classes ----------
// falloff: [startDist, endDist, minMultiplier]
export const CLASSES = {
  rifle:   { name: 'Rifle',   desc: 'Full-auto all-rounder', auto: true,  rpm: 600, dmg: 22, head: 1.75, mag: 30, reload: 1.5, spread: 0.010, adsSpread: 0.002, moveSpread: 0.03, recoil: 0.016, zoom: 1.45, speed: 1.0,  falloff: [35, 80, 0.65], pellets: 1, color: '#e0a03c' },
  sniper:  { name: 'Sniper',  desc: 'One headshot, one kill',  auto: false, rpm: 55,  dmg: 85, head: 2.0,  mag: 3,  reload: 2.0, spread: 0.08,  adsSpread: 0,     moveSpread: 0.10, recoil: 0.07,  zoom: 3.4,  speed: 0.95, falloff: [999, 999, 1], pellets: 1, scope: true, color: '#5ec27a' },
  smg:     { name: 'SMG',     desc: 'Fast fire, fast feet',    auto: true,  rpm: 900, dmg: 14, head: 1.5,  mag: 32, reload: 1.2, spread: 0.018, adsSpread: 0.007, moveSpread: 0.022, recoil: 0.011, zoom: 1.25, speed: 1.12, falloff: [15, 45, 0.55], pellets: 1, color: '#58a8f0' },
  shotgun: { name: 'Shotgun', desc: 'Two shells of pain',      auto: false, rpm: 75,  dmg: 13, head: 1.3,  mag: 2,  reload: 1.6, spread: 0.075, adsSpread: 0.055, moveSpread: 0.02, recoil: 0.06,  zoom: 1.15, speed: 1.05, falloff: [8, 25, 0.25],  pellets: 9, color: '#e8605a' },
};
export const CLASS_IDS = Object.keys(CLASSES);
export function damageAt(cls, dist, head) {
  const c = CLASSES[cls], [a, b, m] = c.falloff;
  const f = dist <= a ? 1 : dist >= b ? m : 1 - (1 - m) * (dist - a) / (b - a);
  return c.dmg * f * (head ? c.head : 1);
}

// ---------- player ----------
export const PLAYER = { radius: 0.4, height: 1.8, crouchH: 1.2, eye: 1.6, crouchEye: 1.05, maxHp: 100, regenDelay: 4, regenRate: 25 };
export const eyeHeight = crouch => crouch ? PLAYER.crouchEye : PLAYER.eye;

// Hitboxes for a player standing at feet position p. Returns {body:[min,max], head:[min,max]}
export function hitboxes(p, crouch) {
  const h = crouch ? PLAYER.crouchH : PLAYER.height, r = 0.42, hr = 0.27, hy = p[1] + h - 0.28;
  return {
    body: [[p[0] - r, p[1], p[2] - r], [p[0] + r, hy - hr + 0.04, p[2] + r]],
    head: [[p[0] - hr, hy - hr, p[2] - hr], [p[0] + hr, hy + hr, p[2] + hr]],
  };
}

// ---------- movement (Quake-style: bhop + air strafing + slide) ----------
export const PHYS = { gravity: 26, jump: 8.6, speed: 8.6, crouchSpeed: 4.2, accel: 11, airAccel: 70, airCap: 1.2, friction: 7, slideBoost: 5.5, slideFriction: 0.9, slideTime: 0.8, maxSpeed: 21, step: 0.6 };

export function accelerate(v, wx, wz, wishSpeed, accel, dt) {
  const cur = v[0] * wx + v[2] * wz, add = wishSpeed - cur;
  if (add <= 0) return;
  const a = Math.min(accel * wishSpeed * dt, add);
  v[0] += a * wx; v[2] += a * wz;
}
export function friction(v, f, dt) {
  const s = Math.hypot(v[0], v[2]); if (s < 0.01) { v[0] = v[2] = 0; return; }
  const drop = Math.max(s, 1.5) * f * dt, ns = Math.max(0, s - drop) / s;
  v[0] *= ns; v[2] *= ns;
}

// Move an upright box through the world, resolving collisions per axis, with auto step-up.
// Mutates p and v. Returns { grounded }.
export function moveBody(p, v, dt, crouch, wasGrounded) {
  const r = PLAYER.radius, h = crouch ? PLAYER.crouchH : PLAYER.height;
  const box = () => [[p[0] - r, p[1], p[2] - r], [p[0] + r, p[1] + h, p[2] + r]];
  for (const ax of [0, 2]) {
    const d = v[ax] * dt; if (!d) continue;
    p[ax] += d;
    let [mn, mx] = box(); let hits = overlaps(mn, mx);
    if (!hits.length) continue;
    // try stepping up
    const top = Math.max(...hits.map(b => b.max[1]));
    if (wasGrounded && top - p[1] <= PHYS.step && top > p[1]) {
      const oy = p[1]; p[1] = top + 0.001; [mn, mx] = box();
      if (!overlaps(mn, mx).length) continue;
      p[1] = oy;
    }
    for (const b of hits) p[ax] = d > 0 ? Math.min(p[ax], b.min[ax] - r - 0.001) : Math.max(p[ax], b.max[ax] + r + 0.001);
    v[ax] = 0;
  }
  p[1] += v[1] * dt;
  let grounded = false;
  const [mn, mx] = box(); const hits = overlaps(mn, mx);
  if (hits.length) {
    if (v[1] <= 0) { p[1] = Math.max(...hits.map(b => b.max[1])); grounded = true; }
    else p[1] = Math.min(...hits.map(b => b.min[1])) - h - 0.001;
    v[1] = 0;
  } else if (v[1] <= 0) {
    // ground probe (stick to stairs going down)
    const probe = overlaps([p[0] - r, p[1] - 0.05, p[2] - r], [p[0] + r, p[1], p[2] + r]);
    if (probe.length) { grounded = true; }
  }
  return { grounded };
}

// Can a standing player fit here (used to stand up from crouch)?
export const canStand = p => !overlaps([p[0] - PLAYER.radius, p[1] + 0.01, p[2] - PLAYER.radius], [p[0] + PLAYER.radius, p[1] + PLAYER.height, p[2] + PLAYER.radius]).length;

export const MATCH = { duration: 360, killLimit: 30, intermission: 10, respawn: 3, botFill: 6, maxPlayers: 12 };
