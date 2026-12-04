// Map "Citadel" — an original two-site tactical layout (A site, B site, mid, two spawns).
// The map is a grid of cells; every non-floor cell becomes a solid box.
// Shared by the browser client and the Node server (pure JS, no dependencies).

export const CS = 3;          // cell size in world units
export const W = 48, D = 36;  // grid size in cells
export const HEIGHTS = { '#': 8, 'C': 2.3, 'c': 1.1, 'P': 1.0, 's': 0.5 };

const grid = Array.from({ length: D }, () => Array(W).fill('#'));
const carve = (x0, z0, x1, z1, ch = '.') => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) grid[z][x] = ch; };
const put = (list, ch) => list.forEach(([x, z]) => grid[z][x] = ch);

// Named areas (callouts). Order matters for lookup: first match wins.
export const AREAS = [
  ['A Heaven', 2, 3, 5, 5], ['B Heaven', 42, 3, 45, 5],
  ['A Site', 2, 3, 14, 12], ['B Site', 33, 3, 45, 12],
  ['Defender Spawn', 18, 1, 29, 6], ['Attacker Spawn', 18, 29, 29, 34],
  ['A Rafters', 13, 3, 17, 3], ['B Rafters', 30, 5, 34, 5],
  ['Mid Top', 22, 7, 25, 13], ['Mid Courtyard', 16, 14, 31, 23], ['Mid Bottom', 22, 24, 25, 28],
  ['A Link', 15, 9, 19, 13], ['A Main', 4, 13, 7, 23], ['A Lobby', 3, 24, 11, 32], ['A Exit', 12, 31, 17, 31],
  ['B Market', 32, 17, 36, 19], ['B Lobby', 35, 13, 40, 19],
  ['B Long', 42, 13, 44, 20], ['B Long', 37, 21, 44, 32], ['B Exit', 30, 30, 36, 30],
];

// --- carve walkable space ---
carve(18, 1, 29, 6);    // defender spawn
carve(18, 29, 29, 34);  // attacker spawn
carve(2, 3, 14, 12);    // A site
carve(33, 3, 45, 12);   // B site
carve(13, 3, 17, 3);    // A rafters (def -> A), offset row breaks long sightlines
carve(30, 5, 34, 5);    // B rafters (def -> B)
carve(22, 7, 25, 13);   // mid top
carve(16, 14, 31, 23);  // mid courtyard
carve(22, 24, 25, 28);  // mid bottom
carve(15, 9, 19, 11); carve(17, 12, 19, 13);  // A link
carve(5, 13, 6, 13); carve(4, 14, 7, 23);     // A main (door at row 13)
carve(3, 24, 11, 32);   // A lobby
carve(12, 31, 17, 31);  // A exit from attacker spawn
carve(32, 17, 36, 19);  // B market
carve(35, 14, 40, 19); carve(37, 13, 38, 13); // B lobby + door to B site
carve(42, 13, 44, 20); carve(37, 21, 44, 32); // B long
carve(30, 30, 36, 30);  // B exit from attacker spawn

// --- cover / elevation ---
carve(2, 3, 4, 5, 'P'); carve(5, 3, 5, 5, 's');        // A heaven + stairs
carve(43, 3, 45, 5, 'P'); carve(42, 3, 42, 5, 's');    // B heaven + stairs
put([[8, 6], [9, 6], [8, 7], [12, 4]], 'C'); put([[9, 7], [11, 10], [4, 9], [12, 8]], 'c');           // A site
put([[38, 6], [39, 6], [38, 7], [39, 7]], 'C'); put([[40, 7], [37, 8], [35, 10], [43, 10]], 'c');     // B site
put([[19, 17], [20, 17], [23, 20], [24, 20], [21, 22]], 'c'); put([[27, 19], [28, 19]], 'C');       // courtyard
put([[18, 21], [29, 16]], '#');                                                                      // courtyard pillars
put([[20, 5]], 'c'); put([[27, 3]], 'C'); put([[20, 31], [27, 32]], 'c');                            // spawns
put([[6, 28], [7, 28]], 'C'); put([[9, 26], [22, 10]], 'c');                                         // A lobby, mid top
put([[40, 26], [42, 17]], 'c'); put([[43, 29]], 'C');                                                // B long

export const GRID = grid.map(r => r.join(''));
export const cellAt = (x, z) => { const cx = Math.floor(x / CS), cz = Math.floor(z / CS); return (cx < 0 || cz < 0 || cx >= W || cz >= D) ? '#' : grid[cz][cx]; };
export const areaAt = (x, z) => { const cx = Math.floor(x / CS), cz = Math.floor(z / CS); for (const [n, x0, z0, x1, z1] of AREAS) if (cx >= x0 && cx <= x1 && cz >= z0 && cz <= z1) return n; return ''; };
export const SITES = [{ name: 'A', x: 8.5 * CS, z: 9.5 * CS }, { name: 'B', x: 36 * CS, z: 9.5 * CS }];

// --- greedy-merge cells into boxes ---
function buildBoxes() {
  const boxes = [], used = Array.from({ length: D }, () => Array(W).fill(false));
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const ch = grid[z][x]; if (used[z][x] || !(ch in HEIGHTS)) continue;
    let x1 = x; while (x1 + 1 < W && grid[z][x1 + 1] === ch && !used[z][x1 + 1]) x1++;
    let z1 = z; outer: while (z1 + 1 < D) { for (let i = x; i <= x1; i++) if (grid[z1 + 1][i] !== ch || used[z1 + 1][i]) break outer; z1++; }
    for (let j = z; j <= z1; j++) for (let i = x; i <= x1; i++) used[j][i] = true;
    const outer = ch === '#' && (x === 0 || z === 0 || x1 === W - 1 || z1 === D - 1);
    boxes.push({ min: [x * CS, 0, z * CS], max: [(x1 + 1) * CS, HEIGHTS[ch] + (outer ? 4 : 0), (z1 + 1) * CS], t: ch });
  }
  return boxes;
}
export const BOXES = buildBoxes();
export const FLOOR = { min: [0, -1, 0], max: [W * CS, 0, D * CS], t: '_' };
const SOLIDS = [FLOOR, ...BOXES];

// --- walkable floor cells (for spawns and bot navigation) ---
export const WALK = [];
for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) if (grid[z][x] === '.') WALK.push([x, z]);
export const isWalk = (cx, cz) => cx >= 0 && cz >= 0 && cx < W && cz < D && grid[cz][cx] === '.';

// --- geometry helpers ---
export function overlaps(min, max, ignoreFloor = false) {
  const out = [];
  for (const b of SOLIDS) {
    if (ignoreFloor && b === FLOOR) continue;
    if (min[0] < b.max[0] && max[0] > b.min[0] && min[1] < b.max[1] && max[1] > b.min[1] && min[2] < b.max[2] && max[2] > b.min[2]) out.push(b);
  }
  return out;
}

// Ray vs axis-aligned box (slab). Returns entry distance or -1.
export function rayBox(o, d, min, max, tMax = Infinity) {
  let t0 = 0, t1 = tMax;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < min[i] || o[i] > max[i]) return -1; continue; }
    let a = (min[i] - o[i]) / d[i], b = (max[i] - o[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    if (a > t0) t0 = a; if (b < t1) t1 = b;
    if (t0 > t1) return -1;
  }
  return t0;
}
// Nearest world hit along a ray: {t, n:[nx,ny,nz]} or null
export function rayWorld(o, d, tMax = 300) {
  let best = tMax, hitB = null;
  for (const b of SOLIDS) { const t = rayBox(o, d, b.min, b.max, best); if (t >= 0 && t < best) { best = t; hitB = b; } }
  if (!hitB) return null;
  const p = [o[0] + d[0] * best, o[1] + d[1] * best, o[2] + d[2] * best], n = [0, 0, 0];
  let m = Infinity, ax = 0, sg = 1;
  for (let i = 0; i < 3; i++) for (const [v, s] of [[hitB.min[i], -1], [hitB.max[i], 1]]) { const e = Math.abs(p[i] - v); if (e < m) { m = e; ax = i; sg = s; } }
  n[ax] = sg;
  return { t: best, n, p };
}
export const lineOfSight = (a, b) => {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d);
  if (L < 1e-6) return true;
  const h = rayWorld(a, [d[0] / L, d[1] / L, d[2] / L], L);
  return !h;
};
