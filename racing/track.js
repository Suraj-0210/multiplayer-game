// Track "Lagoon Ring": an original closed circuit, shared by client, server and bots.
// The centre line is a Catmull-Rom spline resampled to evenly spaced points.

export const LAPS = 3;
export const ROAD_W = 16;          // road width
export const CURB = 1.5;           // curb strip width (each side)
export const BARRIER = 14;         // barrier distance from centre line
const STEP = 2;                    // spacing of resampled points

const CTRL = [
  [0, 0], [110, 0], [190, 8], [245, 55], [255, 125], [222, 178], [160, 182], [128, 140],
  [88, 118], [52, 142], [50, 205], [10, 250], [-70, 252], [-128, 210], [-158, 140], [-150, 62], [-96, 12],
].map(([x, z]) => [x * 1.45, z * 1.45]);

function cr(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [0, 1].map(i => .5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3));
}
// dense sampling
const dense = [], n = CTRL.length;
for (let i = 0; i < n; i++) for (let k = 0; k < 40; k++) dense.push(cr(CTRL[(i - 1 + n) % n], CTRL[i], CTRL[(i + 1) % n], CTRL[(i + 2) % n], k / 40));
const cum = [0];
for (let i = 1; i <= dense.length; i++) { const a = dense[i - 1], b = dense[i % dense.length]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
const total = cum[cum.length - 1];
const COUNT = Math.round(total / STEP);
export const TRACK_LEN = COUNT * STEP;

// resample evenly
export const PTS = [];
for (let k = 0, j = 0; k < COUNT; k++) {
  const target = k / COUNT * total;
  while (cum[j + 1] < target) j++;
  const a = dense[j], b = dense[(j + 1) % dense.length], f = (target - cum[j]) / (cum[j + 1] - cum[j]);
  PTS.push({ x: a[0] + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, s: k * STEP });
}
for (let k = 0; k < COUNT; k++) {
  const a = PTS[(k - 1 + COUNT) % COUNT], b = PTS[(k + 1) % COUNT], L = Math.hypot(b.x - a.x, b.z - a.z);
  const p = PTS[k]; p.tx = (b.x - a.x) / L; p.tz = (b.z - a.z) / L;
  p.nx = p.tz; p.nz = -p.tx;                     // normal (points to the right of travel when looking down +tangent... see sample())
  p.h = Math.atan2(p.tx, p.tz);                  // heading: forward = (sin h, cos h)
}

const wrap = s => ((s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
// Point on the track at arc length s, offset sideways by `off`
export function sample(s, off = 0) {
  s = wrap(s);
  const f = s / STEP, i = Math.floor(f) % COUNT, k = f - Math.floor(f), a = PTS[i], b = PTS[(i + 1) % COUNT];
  let tx = a.tx + (b.tx - a.tx) * k, tz = a.tz + (b.tz - a.tz) * k; const L = Math.hypot(tx, tz); tx /= L; tz /= L;
  const nx = tz, nz = -tx;
  return { x: a.x + (b.x - a.x) * k + nx * off, z: a.z + (b.z - a.z) * k + nz * off, tx, tz, nx, nz, h: Math.atan2(tx, tz) };
}

// Project a world point onto the centre line. `hint` = last index (speeds up search); -1 = full scan.
// Returns { i, s, d } where d is the signed sideways distance (same sign convention as sample's `off`).
export function project(x, z, hint = -1) {
  let best = -1, bd = Infinity;
  const scan = (from, to) => { for (let j = from; j <= to; j++) { const k = ((j % COUNT) + COUNT) % COUNT, p = PTS[k], d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = k; } } };
  if (hint >= 0) { scan(hint - 25, hint + 25); if (bd > (BARRIER * 2) ** 2) { bd = Infinity; scan(0, COUNT - 1); } }
  else scan(0, COUNT - 1);
  // refine on the neighbouring segments
  let bs = PTS[best].s, bdd = Infinity, side = 0;
  for (const j of [best - 1, best]) {
    const a = PTS[((j % COUNT) + COUNT) % COUNT], b = PTS[(j + 1 + COUNT) % COUNT];
    const ex = b.x - a.x, ez = b.z - a.z, len2 = ex * ex + ez * ez;
    const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / len2));
    const px = a.x + ex * t, pz = a.z + ez * t, dd = (x - px) ** 2 + (z - pz) ** 2;
    if (dd < bdd) { bdd = dd; bs = a.s + t * STEP; side = (x - px) * a.nx + (z - pz) * a.nz; }
  }
  return { i: best, s: wrap(bs), d: Math.sign(side) * Math.sqrt(bdd) };
}

// How sharply the track turns around s (radians per unit length, absolute)
export function curvature(s, span = 12) {
  const a = sample(s - span / 2), b = sample(s + span / 2);
  let d = b.h - a.h; d = Math.atan2(Math.sin(d), Math.cos(d));
  return Math.abs(d) / span;
}

export const PADS = [0.1, 0.44, 0.71, 0.9].map(f => Math.round(f * TRACK_LEN));   // boost pad positions (arc length)
export const PAD_LEN = 9, PAD_W = 7;
export function onPad(s, d) { for (const p of PADS) { const ds = wrap(s - p); if (ds < PAD_LEN && Math.abs(d) < PAD_W / 2) return true; } return false; }

// Starting grid: two columns, rows behind the start line
export function gridSlot(k) {
  const row = Math.floor(k / 2), col = k % 2;
  return sample(TRACK_LEN - 10 - row * 9 - col * 3, col ? 3.6 : -3.6);
}

export const BOUNDS = PTS.reduce((b, p) => ({ minX: Math.min(b.minX, p.x), maxX: Math.max(b.maxX, p.x), minZ: Math.min(b.minZ, p.z), maxZ: Math.max(b.maxZ, p.z) }), { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });
