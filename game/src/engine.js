// WHEN THE MOUNTAIN CALLS — an original ASCII roguelike (engine).
//
// Pure game logic: no DOM, no wall clock, no Math.random. Every random draw
// comes from a seeded generator stored in the game state, so the same seed
// plus the same actions always produce the same run (the test suite in
// dev/ relies on this). The browser shell in main.js renders this state;
// nothing here knows about canvas or keyboards.
//
// The mountain is a 3x3 grid of nine connected regions. Each seed picks one
// quest (recover a relic, break a curse, or drive out a beast), places the
// gear that opens the way, and carves a true clue into the trail stone at
// base camp. Completing the quest wakes the storm: the pass changes behind
// you for the walk home. Death ends the run.

export const RW = 46; // region width  (tiles)
export const RH = 21; // region height (tiles)
export const WW = RW * 3; // world width  = 138
export const WH = RH * 3; // world height = 63

// Tile codes (single characters, drawn as-is by the renderer).
export const T = {
  WALL: '#', PINE: 'T', FLOOR: '.', TRAIL: ':', SCREE: ',', ICE: '~',
  THINICE: 'i', WATER: '=', CHASM: ' ', RIDGE: '^', BRIDGE: '-',
  ANCHOR: '+', FIRE: 'F', ALTAR: 'A', HOME: 'H', STONE: '?', DRIFT: 'd',
};

const BLOCKING = new Set([T.WALL, T.PINE, T.DRIFT]);
export function isBlocking(t) { return BLOCKING.has(t); }
export function blocksSight(t) { return t === T.WALL || t === T.PINE; }

// --- seeded RNG (mulberry32) -------------------------------------------------
export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  const s = String(str == null || str === '' ? 'ALPINE' : str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rnd(g) {
  g.rng = (g.rng + 0x6d2b79f5) >>> 0;
  let t = g.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function ri(g, n) { return Math.floor(rnd(g) * n); } // 0..n-1
function rr(g, a, b) { return a + ri(g, b - a + 1); } // a..b inclusive
function pick(g, arr) { return arr[ri(g, arr.length)]; }
function shuffle(g, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = ri(g, i + 1);
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr;
}

// --- world layout -------------------------------------------------------------
// Canonical layout (rx, ry), ry = 0 is the high north. A seed may mirror the
// mountain east-west, which swaps the summit and cloud-ridge corners.
const LAYOUT = [
  // ry = 0 (high)
  [{ biome: 'ridge', name: 'Cloud Ridge', alt: 3100 },
   { biome: 'icefall', name: 'The Icefall', alt: 3250 },
   { biome: 'summit', name: 'Summit Shrine', alt: 3400 }],
  // ry = 1 (mid)
  [{ biome: 'scree', name: 'Scree Fields', alt: 2400 },
   { biome: 'mine', name: 'The Old Mine', alt: 2300 },
   { biome: 'lake', name: 'Frozen Lake', alt: 2500 }],
  // ry = 2 (low)
  [{ biome: 'pinewood', name: 'Pinewood', alt: 1600 },
   { biome: 'base', name: 'Base Camp', alt: 1500 },
   { biome: 'ford', name: 'River Ford', alt: 1700 }],
];

export function regionIndex(x, y) {
  return Math.floor(y / RH) * 3 + Math.floor(x / RW);
}
export function regionAt(g, x, y) { return g.regions[regionIndex(x, y)]; }
export function idx(x, y) { return y * WW + x; }
export function inWorld(x, y) { return x >= 0 && y >= 0 && x < WW && y < WH; }
export function tileAt(g, x, y) { return inWorld(x, y) ? g.tiles[idx(x, y)] : T.WALL; }
function setTile(g, x, y, t) { if (inWorld(x, y)) g.tiles[idx(x, y)] = t; }

const DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
function cheb(ax, ay, bx, by) { return Math.max(Math.abs(ax - bx), Math.abs(ay - by)); }
function manh(ax, ay, bx, by) { return Math.abs(ax - bx) + Math.abs(ay - by); }

// Walkable for a ground creature with the given gear set (used by generation,
// pathfinding and the storm's "can you still get home" check).
function groundWalkable(g, x, y, gear) {
  const t = tileAt(g, x, y);
  if (BLOCKING.has(t)) return false;
  if (t === T.CHASM) return false;
  return true;
}

// BFS distances over walkable tiles. pass(x,y) decides walkability.
function bfs(g, sx, sy, pass) {
  const dist = new Int32Array(WW * WH).fill(-1);
  const q = [idx(sx, sy)];
  dist[idx(sx, sy)] = 0;
  for (let head = 0; head < q.length; head++) {
    const cur = q[head];
    const cx = cur % WW, cy = Math.floor(cur / WW);
    for (const [dx, dy] of DIRS4) {
      const nx = cx + dx, ny = cy + dy;
      if (!inWorld(nx, ny)) continue;
      const ni = idx(nx, ny);
      if (dist[ni] !== -1) continue;
      if (!pass(nx, ny)) continue;
      dist[ni] = dist[cur] + 1;
      q.push(ni);
    }
  }
  return dist;
}

// Next step (4-dir) from (sx,sy) toward (tx,ty), or null. Deterministic:
// BFS from the target, ties broken by DIRS4 order.
function bfsStep(g, sx, sy, tx, ty, pass) {
  if (sx === tx && sy === ty) return null;
  const dist = bfs(g, tx, ty, (x, y) => pass(x, y) || (x === sx && y === sy));
  let best = null, bestD = Infinity;
  for (const [dx, dy] of DIRS4) {
    const nx = sx + dx, ny = sy + dy;
    if (!inWorld(nx, ny)) continue;
    const d = dist[idx(nx, ny)];
    if (d >= 0 && d < bestD) { bestD = d; best = [dx, dy]; }
  }
  return best;
}

// Line of sight (Bresenham); endpoints never block their own view.
export function los(g, ax, ay, bx, by) {
  let x = ax, y = ay;
  const dx = Math.abs(bx - ax), dy = Math.abs(by - ay);
  const sx = ax < bx ? 1 : -1, sy = ay < by ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard < 400; guard++) {
    if (x === bx && y === by) return true;
    if (!(x === ax && y === ay) && blocksSight(tileAt(g, x, y))) return false;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
  return false;
}

// --- region generation ---------------------------------------------------------
function regionRect(rx, ry) { return { x0: rx * RW, y0: ry * RH, x1: rx * RW + RW - 1, y1: ry * RH + RH - 1 }; }

function fillRect(g, x0, y0, x1, y1, t) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setTile(g, x, y, t);
}

function genRegion(g, region) {
  const { x0, y0, x1, y1 } = regionRect(region.rx, region.ry);
  const ix0 = x0 + 1, iy0 = y0 + 1, ix1 = x1 - 1, iy1 = y1 - 1; // interior
  const b = region.biome;
  if (b === 'base') {
    fillRect(g, ix0, iy0, ix1, iy1, T.FLOOR);
    // a few pines and a trail to the shrine
    for (let i = 0; i < 10; i++) setTile(g, rr(g, ix0, ix1), rr(g, iy0, iy1), T.PINE);
    const cy = Math.floor((iy0 + iy1) / 2);
    for (let x = ix0; x <= ix1; x++) setTile(g, x, cy, T.TRAIL);
  } else if (b === 'pinewood') {
    fillRect(g, ix0, iy0, ix1, iy1, T.FLOOR);
    for (let i = 0; i < 46; i++) {
      const cx = rr(g, ix0, ix1), cy = rr(g, iy0, iy1);
      setTile(g, cx, cy, T.PINE);
      if (rnd(g) < 0.5) setTile(g, cx + rr(g, -1, 1), cy + rr(g, -1, 1), T.PINE);
    }
    for (let i = 0; i < 12; i++) setTile(g, rr(g, ix0, ix1), rr(g, iy0, iy1), T.SCREE);
  } else if (b === 'ford') {
    fillRect(g, ix0, iy0, ix1, iy1, T.FLOOR);
    // a river band running north-south, crossed by a shallow ford
    const riverX = x0 + rr(g, 16, 28);
    const fordY = y0 + rr(g, 6, RH - 7);
    for (let y = iy0; y <= iy1; y++) {
      for (let dx = -1; dx <= 1; dx++) setTile(g, riverX + dx, y, T.WATER);
    }
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) setTile(g, riverX + dx, fordY + dy, T.BRIDGE);
    for (let i = 0; i < 14; i++) setTile(g, rr(g, ix0, ix1), rr(g, iy0, iy1), T.PINE);
    region.riverX = riverX;
  } else if (b === 'scree') {
    fillRect(g, ix0, iy0, ix1, iy1, T.FLOOR);
    for (let i = 0; i < 9; i++) {
      const cx = rr(g, ix0 + 2, ix1 - 2), cy = rr(g, iy0 + 2, iy1 - 2);
      const r = rr(g, 1, 3);
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (cheb(x, y, cx, cy) <= r && rnd(g) < 0.8) setTile(g, x, y, T.SCREE);
      }
    }
    for (let i = 0; i < 6; i++) setTile(g, rr(g, ix0, ix1), rr(g, iy0, iy1), T.RIDGE);
  } else if (b === 'mine') {
    // rooms and corridors carved from rock
    const rooms = [];
    for (let i = 0; i < 7; i++) {
      const w = rr(g, 5, 9), h = rr(g, 3, 5);
      const rx0 = rr(g, ix0, ix1 - w), ry0 = rr(g, iy0, iy1 - h);
      fillRect(g, rx0, ry0, rx0 + w, ry0 + h, T.FLOOR);
      rooms.push([rx0 + Math.floor(w / 2), ry0 + Math.floor(h / 2)]);
    }
    for (let i = 1; i < rooms.length; i++) carveCorridor(g, rooms[i - 1][0], rooms[i - 1][1], rooms[i][0], rooms[i][1]);
    region.rooms = rooms;
  } else if (b === 'lake') {
    fillRect(g, ix0, iy0, ix1, iy1, T.FLOOR);
    const cx = Math.floor((ix0 + ix1) / 2), cy = Math.floor((iy0 + iy1) / 2);
    for (let y = iy0; y <= iy1; y++) for (let x = ix0; x <= ix1; x++) {
      const d = Math.abs(x - cx) / 17 + Math.abs(y - cy) / 7.5;
      if (d < 1) setTile(g, x, y, T.ICE);
      else if (d < 1.15 && rnd(g) < 0.5) setTile(g, x, y, T.ICE);
    }
    for (let i = 0; i < 8; i++) setTile(g, rr(g, ix0, ix1), rr(g, iy0, iy1), T.RIDGE);
  } else if (b === 'ridge') {
    fillRect(g, ix0, iy0, ix1, iy1, T.FLOOR);
    for (let i = 0; i < 16; i++) setTile(g, rr(g, ix0, ix1), rr(g, iy0, iy1), T.RIDGE);
    // a chasm cuts the ridge in two; a rope anchor crosses it mid-way, and a
    // narrow ledge hugs the far end for those without a rope.
    const chasmY = y0 + rr(g, 9, 12);
    const anchorX = x0 + rr(g, 12, 30);
    const ledgeAtEast = region.rx === 0; // ledge on the icefall side
    for (let x = ix0; x <= ix1; x++) setTile(g, x, chasmY, T.CHASM);
    const ledgeX = ledgeAtEast ? ix1 : ix0;
    setTile(g, ledgeX, chasmY, T.RIDGE);
    setTile(g, ledgeX + (ledgeAtEast ? -1 : 1), chasmY, T.RIDGE);
    setTile(g, anchorX, chasmY - 1, T.ANCHOR);
    setTile(g, anchorX, chasmY + 1, T.ANCHOR);
    region.chasmY = chasmY; region.anchorX = anchorX;
  } else if (b === 'icefall') {
    fillRect(g, ix0, iy0, ix1, iy1, T.ICE);
    // a zig-zag of high ridge switchbacks climbs the fall; crampons make the
    // whole slope walkable, without them you slide back down.
    let x = ix0 + 2;
    let dir = 1;
    for (let y = iy1; y >= iy0; y -= 2) {
      for (let k = 0; k < 5; k++) {
        setTile(g, x, y, T.RIDGE);
        setTile(g, x, y - 1 >= iy0 ? y - 1 : y, T.RIDGE);
        x += dir;
        if (x > ix1 - 2) { x = ix1 - 2; dir = -1; }
        if (x < ix0 + 2) { x = ix0 + 2; dir = 1; }
      }
    }
    for (let i = 0; i < 10; i++) setTile(g, rr(g, ix0, ix1), rr(g, iy0, iy1), T.SCREE);
  } else if (b === 'summit') {
    fillRect(g, ix0, iy0, ix1, iy1, T.FLOOR);
    for (let i = 0; i < 14; i++) setTile(g, rr(g, ix0, ix1), rr(g, iy0, iy1), T.RIDGE);
    for (let i = 0; i < 8; i++) setTile(g, rr(g, ix0, ix1), rr(g, iy0, iy1), T.ICE);
    // a ring of standing stones around the altar clearing
    const cx = Math.floor((ix0 + ix1) / 2), cy = Math.floor((iy0 + iy1) / 2);
    for (let a = 0; a < 10; a++) {
      const ang = (a / 10) * Math.PI * 2;
      const sx = cx + Math.round(Math.cos(ang) * 6), sy = cy + Math.round(Math.sin(ang) * 3.4);
      if (a % 3 !== 0) setTile(g, sx, sy, T.WALL);
    }
    fillRect(g, cx - 2, cy - 1, cx + 2, cy + 1, T.FLOOR);
    region.altar = { x: cx, y: cy };
  }
}

function carveCorridor(g, ax, ay, bx, by) {
  let x = ax, y = ay;
  const horizFirst = rnd(g) < 0.5;
  const carve = (cx, cy) => { if (tileAt(g, cx, cy) === T.WALL) setTile(g, cx, cy, T.FLOOR); };
  const goH = () => { while (x !== bx) { x += bx > x ? 1 : -1; carve(x, y); } };
  const goV = () => { while (y !== by) { y += by > y ? 1 : -1; carve(x, y); } };
  if (horizFirst) { goH(); goV(); } else { goV(); goH(); }
}

// Two pass openings per shared region edge.
function carvePasses(g) {
  g.passes = [];
  const carvePass = (x, y, vertical) => {
    setTile(g, x, y, T.TRAIL);
    if (vertical) { setTile(g, x - 1, y, T.TRAIL); setTile(g, x + 1, y, T.TRAIL); }
    else { setTile(g, x, y - 1, T.TRAIL); setTile(g, x, y + 1, T.TRAIL); }
    g.passes.push({ x, y });
  };
  for (let ry = 0; ry < 3; ry++) for (let rx = 0; rx < 3; rx++) {
    const { x0, y0 } = regionRect(rx, ry);
    if (rx < 2) { // east edge: x = x0 + RW - 1 / + RW
      const ex = x0 + RW - 1;
      const ys = shuffle(g, [y0 + 4, y0 + 8, y0 + 12, y0 + 16]).slice(0, 2);
      for (const y of ys) { carvePass(ex, y, true); carvePass(ex + 1, y, true); }
    }
    if (ry < 2) { // south edge: y = y0 + RH - 1 / + RH
      const ey = y0 + RH - 1;
      const xs = shuffle(g, [x0 + 9, x0 + 19, x0 + 29, x0 + 39]).slice(0, 2);
      for (const x of xs) { carvePass(x, ey, false); carvePass(x, ey + 1, false); }
    }
  }
}

// Connect every walkable pocket to the main network by carving corridors.
// Chasms are never carved through (the ridge ledge keeps both banks joined).
function repairConnectivity(g) {
  const pass = (x, y) => groundWalkable(g, x, y, null);
  for (let iter = 0; iter < 60; iter++) {
    const dist = bfs(g, g.baseShrine.x, g.baseShrine.y, pass);
    let target = null;
    for (let y = 0; y < WH && !target; y++) for (let x = 0; x < WW; x++) {
      if (pass(x, y) && dist[idx(x, y)] < 0) { target = [x, y]; break; }
    }
    if (!target) return true;
    // nearest reached cell (manhattan scan is fine at this size)
    let best = null, bestD = Infinity;
    for (let y = 0; y < WH; y++) for (let x = 0; x < WW; x++) {
      if (dist[idx(x, y)] >= 0) {
        const d = manh(x, y, target[0], target[1]);
        if (d < bestD) { bestD = d; best = [x, y]; }
      }
    }
    if (!best) return false;
    carveCorridorSafe(g, target[0], target[1], best[0], best[1]);
  }
  return false;
}

function carveCorridorSafe(g, ax, ay, bx, by) {
  // L-corridor that refuses to cross chasm: if the direct L hits chasm, jog
  // along the chasm bank until a ledge/bridge column appears.
  let x = ax, y = ay;
  const carve = (cx, cy) => {
    const t = tileAt(g, cx, cy);
    if (t === T.WALL || t === T.PINE) setTile(g, cx, cy, T.FLOOR);
  };
  let guard = 0;
  while ((x !== bx || y !== by) && guard++ < 600) {
    carve(x, y);
    let nx = x, ny = y;
    if (x !== bx && (y === by || rnd(g) < 0.6)) nx = x + (bx > x ? 1 : -1);
    else ny = y + (by > y ? 1 : -1);
    if (tileAt(g, nx, ny) === T.CHASM) {
      // walk along the bank toward the target's column
      if (nx !== x) { nx = x; ny = y + (by > y ? 1 : -1); if (tileAt(g, nx, ny) === T.CHASM) ny = y - (by > y ? 1 : -1); }
      else { ny = y; nx = x + (bx > x ? 1 : -1); if (tileAt(g, nx, ny) === T.CHASM) nx = x - (bx > x ? 1 : -1); }
      if (tileAt(g, nx, ny) === T.CHASM) break;
    }
    x = nx; y = ny;
  }
  carve(x, y);
}

// --- creatures ------------------------------------------------------------------
export const MONSTERS = {
  wolf:    { glyph: 'w', name: 'wolf',       hp: 7,  speed: 130, dmg: [2, 3], aggro: 8 },
  ram:     { glyph: 'r', name: 'mountain ram', hp: 9, speed: 100, dmg: [2, 3], aggro: 8 },
  yeti:    { glyph: 'Y', name: 'yeti',       hp: 18, speed: 60,  dmg: [4, 6], aggro: 7 },
  crow:    { glyph: 'c', name: 'thieving crow', hp: 4, speed: 150, dmg: [1, 1], aggro: 9 },
  wraith:  { glyph: 'W', name: 'mine wraith', hp: 9, speed: 90,  dmg: [2, 4], aggro: 9 },
  spitter: { glyph: 's', name: 'spitter',    hp: 6,  speed: 80,  dmg: [2, 2], aggro: 8 },
  sleeper: { glyph: 'z', name: 'cave bear',  hp: 16, speed: 70,  dmg: [4, 6], aggro: 6 },
  beast:   { glyph: 'B', name: 'the Beast of the Pass', hp: 22, speed: 110, dmg: [3, 5], aggro: 10 },
};

export const GEAR = {
  crampons: { glyph: 'K', name: 'crampons', desc: 'spiked irons: ice and the steep Icefall no longer slide you' },
  lantern:  { glyph: 'L', name: 'storm lantern', desc: 'light for the Old Mine; wraiths keep their distance, and F flares' },
  rope:     { glyph: 'R', name: 'climbing rope', desc: 'cross chasms at anchor posts (+); G snares a beast beside you' },
  blade:    { glyph: 'S', name: 'silver blade', desc: '+2 damage, and +3 more against wraiths and the Beast' },
  charm:    { glyph: 'U', name: 'sun charm', desc: 'the cursed shrine will let you near; U breaks the curse' },
};

function log(g, msg) {
  g.log.push(msg);
  if (g.log.length > 60) g.log.splice(0, g.log.length - 60);
  g.events.push({ type: 'log', msg });
}

function occupied(g, x, y) {
  if (g.player && g.player.x === x && g.player.y === y) return true;
  for (const m of g.monsters) if (m.hp > 0 && m.x === x && m.y === y) return true;
  for (const b of g.boulders) if (b.x === x && b.y === y) return true;
  return false;
}
export function monsterAt(g, x, y) {
  for (const m of g.monsters) if (m.hp > 0 && m.x === x && m.y === y) return m;
  return null;
}
export function boulderAt(g, x, y) {
  for (const b of g.boulders) if (b.x === x && b.y === y) return b;
  return null;
}
export function itemAt(g, x, y) {
  for (const it of g.items) if (!it.taken && it.x === x && it.y === y) return it;
  return null;
}

// Random free floor cell inside a region, at least minPassDist from any pass.
function freeCellIn(g, region, opts) {
  const o = opts || {};
  const { x0, y0, x1, y1 } = regionRect(region.rx, region.ry);
  for (let tries = 0; tries < 300; tries++) {
    const x = rr(g, x0 + 2, x1 - 2), y = rr(g, y0 + 2, y1 - 2);
    const t = tileAt(g, x, y);
    if (BLOCKING.has(t) || t === T.CHASM || t === T.WATER) continue;
    if (occupied(g, x, y) || itemAt(g, x, y)) continue;
    if (o.minPassDist) {
      let ok = true;
      for (const p of g.passes) if (cheb(x, y, p.x, p.y) < o.minPassDist) { ok = false; break; }
      if (!ok) continue;
    }
    if (o.avoid && cheb(x, y, o.avoid.x, o.avoid.y) < (o.avoidDist || 4)) continue;
    if (o.tiles && !o.tiles.includes(t)) continue;
    return { x, y };
  }
  return null;
}

function addMonster(g, kind, x, y) {
  const def = MONSTERS[kind];
  const m = {
    id: g.nextId++, kind, x, y, hp: def.hp, maxhp: def.hp, energy: 0,
    state: kind === 'sleeper' ? 'sleep' : 'idle', aimDir: null, aimCell: null,
    stun: 0, snared: 0, blind: 0, windup: false, stolen: null, roared: 0,
    chargeCd: 0,
  };
  g.monsters.push(m);
  return m;
}

export function createGame(seedStr) {
  const g = {
    seed: String(seedStr == null || seedStr === '' ? 'ALPINE' : seedStr),
    rng: hashSeed(seedStr), turn: 0, phase: 'play', events: [],
    tiles: new Array(WW * WH).fill(T.WALL),
    explored: new Uint8Array(WW * WH), visible: new Uint8Array(WW * WH),
    regions: [], passes: [], monsters: [], items: [], boulders: [],
    fires: {}, log: [], nextId: 1, storm: false,
    windDir: [1, 0], windIn: 99, windWarned: false, noise: null,
    stats: { kills: 0, dmgDealt: 0, dmgTaken: 0, regions: new Set(), potionsUsed: 0 },
  };
  g.mirror = rnd(g) < 0.5;
  for (let ry = 0; ry < 3; ry++) for (let rx = 0; rx < 3; rx++) {
    const src = LAYOUT[ry][g.mirror ? 2 - rx : rx];
    g.regions.push({ rx, ry, biome: src.biome, name: src.name, alt: src.alt });
  }
  const byBiome = (b) => g.regions.find((r) => r.biome === b);
  g.baseRegion = byBiome('base');
  g.summitRegion = byBiome('summit');

  // Base shrine position first (connectivity repair starts there).
  {
    const { x0, y0 } = regionRect(g.baseRegion.rx, g.baseRegion.ry);
    g.baseShrine = { x: x0 + Math.floor(RW / 2), y: y0 + Math.floor(RH / 2) - 3 };
  }
  for (const region of g.regions) genRegion(g, region);
  carvePasses(g);
  // stamp base-camp features, then repair connectivity around them
  setTile(g, g.baseShrine.x, g.baseShrine.y, T.HOME);
  g.player = {
    x: g.baseShrine.x, y: g.baseShrine.y + 2, hp: 34, maxhp: 34,
    stam: 10, maxstam: 10, potions: 2, stones: 3,
    gear: { crampons: false, lantern: false, rope: false, blade: false, charm: false },
    carryingRelic: false, flareCd: 0, snareCd: 0, channel: 0, poison: 0,
  };
  repairConnectivity(g);
  // re-stamp (repair may carve over nothing important, but be safe)
  setTile(g, g.baseShrine.x, g.baseShrine.y, T.HOME);

  // campfires: base camp, the mine, and one on the scree
  const fireAt = (region, near) => {
    const c = freeCellIn(g, region, { tiles: [T.FLOOR, T.TRAIL], avoid: near, avoidDist: 2 });
    if (c) { setTile(g, c.x, c.y, T.FIRE); g.fires[idx(c.x, c.y)] = 30; }
    return c;
  };
  fireAt(g.baseRegion, g.player);
  fireAt(byBiome('mine'));
  fireAt(byBiome('scree'));

  // trail stone (the true clue) beside the base shrine
  g.trailStone = { x: g.baseShrine.x + 2, y: g.baseShrine.y };
  setTile(g, g.trailStone.x, g.trailStone.y, T.STONE);
  setTile(g, g.baseShrine.x + 1, g.baseShrine.y, T.FLOOR);

  // summit altar
  g.altar = { x: g.summitRegion.altar.x, y: g.summitRegion.altar.y };
  setTile(g, g.altar.x, g.altar.y, T.ALTAR);

  // --- the seed's quest -------------------------------------------------------
  const questType = pick(g, ['relic', 'curse', 'beast']);
  g.quest = { type: questType, stage: 'seek', clueRead: false, gearKind: null, gearRegionName: null };
  // gear placement: every piece sits in a region reachable without it.
  const lowCorners = [byBiome('pinewood'), byBiome('ford')];
  shuffle(g, lowCorners);
  const placeGear = (kind, region) => {
    const c = freeCellIn(g, region, { minPassDist: 3 });
    if (c) g.items.push({ kind, x: c.x, y: c.y, taken: false });
    return c;
  };
  placeGear('crampons', lowCorners[0]);
  placeGear('lantern', lowCorners[1]);
  placeGear('rope', pick(g, [byBiome('scree'), byBiome('ford'), byBiome('pinewood')]));
  if (questType === 'beast') {
    g.quest.gearKind = 'blade';
    const r = pick(g, [byBiome('mine'), byBiome('scree')]);
    placeGear('blade', r);
    g.quest.gearRegionName = r.name;
    const c = freeCellIn(g, g.summitRegion, { avoid: g.altar, avoidDist: 3 });
    addMonster(g, 'beast', c ? c.x : g.altar.x + 3, c ? c.y : g.altar.y);
  } else if (questType === 'curse') {
    g.quest.gearKind = 'charm';
    const r = pick(g, [byBiome('mine'), byBiome('lake')]);
    placeGear('charm', r);
    g.quest.gearRegionName = r.name;
  } else {
    g.items.push({ kind: 'relic', x: g.altar.x, y: g.altar.y, taken: false });
  }

  // boulders (pushable: crush monsters, bridge chasms)
  const boulderRegions = [byBiome('scree'), byBiome('ridge'), byBiome('lake'), byBiome('pinewood')];
  for (const r of boulderRegions) {
    const n = r.biome === 'ridge' ? 2 : rr(g, 1, 2);
    for (let i = 0; i < n; i++) {
      const c = freeCellIn(g, r, { tiles: [T.FLOOR, T.SCREE, T.RIDGE, T.ICE] });
      if (c) g.boulders.push({ x: c.x, y: c.y });
    }
  }

  // monsters per region
  const spawns = {
    pinewood: [['wolf', 3], ['crow', 2]],
    ford: [['spitter', 2], ['wolf', 1], ['crow', 1]],
    scree: [['ram', 2], ['wolf', 1]],
    mine: [['sleeper', 2], ['wraith', 2]],
    lake: [['spitter', 2], ['ram', 2]],
    ridge: [['crow', 2], ['wraith', 1], ['ram', 1]],
    icefall: [['yeti', 1], ['ram', 2]],
    summit: questType === 'beast' ? [['wolf', 2]] : [['yeti', 1], ['ram', 1]],
    base: [],
  };
  for (const region of g.regions) {
    for (const [kind, n] of spawns[region.biome] || []) {
      for (let i = 0; i < n; i++) {
        const c = freeCellIn(g, region, { minPassDist: 4, avoid: region.biome === 'summit' ? g.altar : null, avoidDist: 3 });
        if (c) addMonster(g, kind, c.x, c.y);
      }
    }
  }

  // consumables
  const scatter = (kind, n, regions) => {
    for (let i = 0; i < n; i++) {
      const c = freeCellIn(g, pick(g, regions), { minPassDist: 2 });
      if (c) g.items.push({ kind, x: c.x, y: c.y, taken: false });
    }
  };
  scatter('potion', 6, g.regions.filter((r) => r.biome !== 'base'));
  scatter('stones', 7, g.regions.filter((r) => r.biome !== 'base'));
  const bp = freeCellIn(g, g.baseRegion, {});
  if (bp) g.items.push({ kind: 'stones', x: bp.x, y: bp.y, taken: false });

  // the true clue, carved on the trail stone
  const dirName = g.mirror ? 'northwest' : 'northeast';
  const questLine = {
    relic: 'the Sun Relic rests on the summit altar. Take it, and carry it home',
    curse: 'a curse gnaws the summit shrine. Only the sun charm can break it',
    beast: 'the Beast of the Pass lairs at the summit shrine. Silver bites it deepest',
  }[questType];
  const gearLine = g.quest.gearKind
    ? 'Seek the ' + GEAR[g.quest.gearKind].name + ' in ' + g.quest.gearRegionName + '.'
    : 'The relic is heavy: every beast on the mountain will smell it on the way down.';
  g.clueText = [
    'The trail stone reads:',
    '"Climb ' + dirName + ' to the Summit Shrine: ' + questLine + '."',
    '"' + gearLine + ' Crampons, lantern and rope each open a way that is shut without them."',
    '"And mind the walk home. The pass is never the same twice."',
  ];

  g.stats.regions.add(regionIndex(g.player.x, g.player.y));
  log(g, 'The mountain calls. Read the trail stone (?) beside the shrine.');
  computeFov(g);
  return g;
}

// --- field of view ---------------------------------------------------------------
export function fovRadius(g) {
  const biome = regionAt(g, g.player.x, g.player.y).biome;
  let r = g.player.gear.lantern ? 9 : 7;
  if (biome === 'mine' && !g.player.gear.lantern) r = 2;
  if (g.storm) r = Math.min(r, g.player.gear.lantern ? 7 : 5);
  return r;
}
export function computeFov(g) {
  g.visible.fill(0);
  const px = g.player.x, py = g.player.y, r = fovRadius(g);
  for (let y = py - r; y <= py + r; y++) for (let x = px - r; x <= px + r; x++) {
    if (!inWorld(x, y)) continue;
    if (cheb(x, y, px, py) > r) continue;
    if (los(g, px, py, x, y)) {
      g.visible[idx(x, y)] = 1;
      g.explored[idx(x, y)] = 1;
    }
  }
  g.visible[idx(px, py)] = 1;
  g.explored[idx(px, py)] = 1;
}
export function monsterVisible(g, m) {
  if (!g.visible[idx(m.x, m.y)]) return false;
  if (m.kind === 'wraith' && cheb(m.x, m.y, g.player.x, g.player.y) > 5 && !g.player.gear.lantern) return false;
  return true;
}

// Where the quest pointer aims right now (for HUD + minimap).
export function objective(g) {
  const p = g.player;
  if (g.phase === 'won') return { x: g.baseShrine.x, y: g.baseShrine.y, label: 'Home. The mountain lets you go.', exact: true };
  if (g.quest.stage === 'return') {
    return { x: g.baseShrine.x, y: g.baseShrine.y, label: 'Carry it home to the Base Camp shrine (H)', exact: true };
  }
  if (!g.quest.clueRead) return { x: g.trailStone.x, y: g.trailStone.y, label: 'Read the trail stone (?)', exact: true };
  if (g.quest.gearKind && !p.gear[g.quest.gearKind]) {
    const it = g.items.find((i) => i.kind === g.quest.gearKind && !i.taken);
    if (it) {
      const sameRegion = regionIndex(p.x, p.y) === regionIndex(it.x, it.y);
      return { x: it.x, y: it.y, label: 'Find the ' + GEAR[g.quest.gearKind].name + ' in ' + g.quest.gearRegionName, exact: sameRegion };
    }
  }
  const label = { relic: 'Take the Sun Relic (*) from the summit altar', curse: 'Break the curse at the summit shrine (U)', beast: 'Drive out the Beast (B) at the summit' }[g.quest.type];
  return { x: g.altar.x, y: g.altar.y, label, exact: regionIndex(p.x, p.y) === regionIndex(g.altar.x, g.altar.y) };
}

export function score(g) {
  let s = g.stats.kills * 15 + g.stats.regions.size * 50 + Math.max(0, 600 - g.turn);
  if (g.phase === 'won') s += 1000 + g.player.hp * 10;
  else if (g.quest.stage === 'return') s += 400;
  return s;
}

// --- movement & combat helpers ---------------------------------------------------
function passForMonster(g, m) {
  return (x, y) => {
    if (!inWorld(x, y)) return false;
    const t = tileAt(g, x, y);
    if (m.kind === 'crow' || m.kind === 'wraith') {
      if (m.kind === 'wraith' && t === T.CHASM) return true; // floats
      return true; // crow flies over everything but cannot end in a wall: handled below
    }
    if (BLOCKING.has(t) || t === T.CHASM) return false;
    if (boulderAt(g, x, y)) return m.kind === 'yeti';
    return true;
  };
}
function monsterCanEnter(g, m, x, y) {
  if (!inWorld(x, y)) return false;
  if (x === g.player.x && y === g.player.y) return false;
  if (monsterAt(g, x, y)) return false;
  const t = tileAt(g, x, y);
  if (m.kind === 'crow') return !BLOCKING.has(t);
  if (m.kind === 'wraith') return true; // phases through rock and pine
  if (BLOCKING.has(t) || t === T.CHASM) return false;
  const b = boulderAt(g, x, y);
  if (b) return m.kind === 'yeti' && canPushBoulder(g, b, Math.sign(x - m.x), Math.sign(y - m.y));
  return true;
}
function canPushBoulder(g, b, dx, dy) {
  const nx = b.x + dx, ny = b.y + dy;
  if (!inWorld(nx, ny)) return false;
  const t = tileAt(g, nx, ny);
  if (BLOCKING.has(t)) return false;
  if (boulderAt(g, nx, ny)) return false;
  return true;
}
function pushBoulder(g, b, dx, dy, byPlayer) {
  const nx = b.x + dx, ny = b.y + dy;
  const t = tileAt(g, nx, ny);
  const m = monsterAt(g, nx, ny);
  if (m) {
    damageMonster(g, m, 4, 'crushed by a boulder');
    if (m.hp > 0) return false; // boulder stays, shove spent
  }
  if (t === T.CHASM) {
    setTile(g, nx, ny, T.BRIDGE);
    g.boulders.splice(g.boulders.indexOf(b), 1);
    log(g, 'The boulder wedges into the chasm: a bridge!');
    g.noise = { x: nx, y: ny, r: 5 };
    return true;
  }
  if (nx === g.player.x && ny === g.player.y) return false;
  b.x = nx; b.y = ny;
  return true;
}

function nearestShore(g, x, y) {
  const dist = bfs(g, x, y, (cx, cy) => {
    const t = tileAt(g, cx, cy);
    return !BLOCKING.has(t) && t !== T.CHASM && t !== T.WATER && !boulderAt(g, cx, cy) && !monsterAt(g, cx, cy);
  });
  let best = null, bestD = Infinity;
  for (let cy = 0; cy < WH; cy++) for (let cx = 0; cx < WW; cx++) {
    const d = dist[idx(cx, cy)];
    if (d > 0 && d < bestD && !(cx === g.player.x && cy === g.player.y)) { bestD = d; best = { x: cx, y: cy }; }
  }
  return best;
}

function knockback(g, ent, dx, dy, dist, isPlayer) {
  for (let i = 0; i < dist; i++) {
    const nx = ent.x + dx, ny = ent.y + dy;
    const t = tileAt(g, nx, ny);
    if (BLOCKING.has(t) || boulderAt(g, nx, ny)) {
      if (isPlayer) damagePlayer(g, 2, 'slammed into rock');
      return;
    }
    if (t === T.CHASM) {
      if (isPlayer) {
        damagePlayer(g, 4, 'fell into the chasm');
        const shore = nearestShore(g, nx, ny);
        if (shore && g.player.hp > 0) { ent.x = shore.x; ent.y = shore.y; log(g, 'You haul yourself out of the chasm, bleeding.'); }
        return;
      }
      if (ent.kind === 'crow' || ent.kind === 'wraith') return; // hovers at the edge
      ent.hp = 0;
      log(g, 'The ' + MONSTERS[ent.kind].name + ' plunges into the chasm!');
      onMonsterDeath(g, ent);
      return;
    }
    if (isPlayer && monsterAt(g, nx, ny)) return;
    if (!isPlayer && nx === g.player.x && ny === g.player.y) return;
    if (!isPlayer && monsterAt(g, nx, ny)) return;
    ent.x = nx; ent.y = ny;
  }
}

function damagePlayer(g, dmg, cause) {
  const p = g.player;
  if (p.hp <= 0) return;
  p.hp -= dmg;
  g.stats.dmgTaken += dmg;
  g.events.push({ type: 'phurt', dmg, cause });
  if (p.hp <= 0) {
    p.hp = 0;
    g.phase = 'dead';
    g.deathCause = cause;
    log(g, 'You die on the mountain (' + cause + '). The pass keeps its secret.');
  }
}

function damageMonster(g, m, dmg, cause) {
  if (m.hp <= 0) return;
  m.hp -= dmg;
  g.stats.dmgDealt += dmg;
  g.events.push({ type: 'mhurt', id: m.id, dmg });
  if (m.kind === 'sleeper' && m.state === 'sleep') { m.state = 'chase'; log(g, 'The cave bear wakes with a roar!'); }
  if (m.kind === 'beast') {
    const frac = m.hp / m.maxhp;
    if ((m.roared === 0 && frac <= 0.66) || (m.roared === 1 && frac <= 0.33)) {
      m.roared++;
      log(g, 'The Beast ROARS — wolves answer from the rocks!');
      for (let i = 0; i < 2; i++) {
        const c = freeCellIn(g, g.summitRegion, { avoid: g.player, avoidDist: 4 });
        if (c) addMonster(g, 'wolf', c.x, c.y);
      }
    }
  }
  if (m.hp <= 0) onMonsterDeath(g, m, cause);
}

function onMonsterDeath(g, m, cause) {
  m.hp = 0;
  g.stats.kills++;
  log(g, 'The ' + MONSTERS[m.kind].name + ' dies' + (cause ? ' (' + cause + ')' : '') + '.');
  if (m.stolen) {
    g.items.push({ kind: m.stolen, x: m.x, y: m.y, taken: false });
    log(g, 'It drops your stolen ' + m.stolen + '.');
    m.stolen = null;
  } else if (rnd(g) < 0.3) {
    g.items.push({ kind: rnd(g) < 0.5 ? 'potion' : 'stones', x: m.x, y: m.y, taken: false });
  }
  if (m.kind === 'beast' && g.quest.type === 'beast' && g.quest.stage === 'seek') {
    g.quest.stage = 'return';
    log(g, 'The Beast is driven out! The pass is yours — now get home.');
    triggerStorm(g);
  }
}

function playerAttack(g, m) {
  const p = g.player;
  let dmg = rr(g, 3, 6);
  if (p.gear.blade) dmg += 2 + (m.kind === 'beast' || m.kind === 'wraith' ? 3 : 0);
  if (tileAt(g, p.x, p.y) === T.RIDGE && tileAt(g, m.x, m.y) !== T.RIDGE) dmg += 1;
  if (m.state === 'sleep') dmg += 3;
  if (m.stun > 0) dmg += 2;
  log(g, 'You hit the ' + MONSTERS[m.kind].name + ' for ' + dmg + '.');
  damageMonster(g, m, dmg);
  // hitting a ram mid-aim breaks its aim only if it dies; otherwise it still charges
  return 100;
}

// Slide on ice. Returns final position; applies crash damage.
function slideMove(g, ent, dx, dy, isPlayer) {
  let cx = ent.x, cy = ent.y;
  let steps = 0;
  while (steps < 12) {
    const nx = cx + dx, ny = cy + dy;
    const t = tileAt(g, nx, ny);
    const blocked = BLOCKING.has(t) || t === T.CHASM || boulderAt(g, nx, ny) ||
      (isPlayer ? !!monsterAt(g, nx, ny) : (nx === g.player.x && ny === g.player.y) || !!monsterAt(g, nx, ny));
    if (blocked) {
      if (steps > 0) {
        if (isPlayer) {
          const m = monsterAt(g, nx, ny);
          if (m) { log(g, 'You slide into the ' + MONSTERS[m.kind].name + '!'); damageMonster(g, m, 2, 'bowled over'); }
          else damagePlayer(g, 1, 'slammed on the ice');
        } else if (nx === g.player.x && ny === g.player.y) {
          damagePlayer(g, 2, 'bowled over on the ice');
        }
      }
      break;
    }
    cx = nx; cy = ny; steps++;
    const tt = tileAt(g, cx, cy);
    if (tt !== T.ICE && tt !== T.THINICE) break;
  }
  ent.x = cx; ent.y = cy;
  return steps > 0;
}

// --- the storm: the pass changes behind you ---------------------------------------
function reachableHome(g, extraBlocked) {
  const p = g.player;
  const pass = (x, y) => {
    if (extraBlocked && extraBlocked.has(idx(x, y))) return false;
    const t = tileAt(g, x, y);
    if (BLOCKING.has(t)) return false;
    if (t === T.CHASM) {
      // rope anchors count as crossings only with a rope
      if (!p.gear.rope) return false;
      return tileAt(g, x, y - 1) === T.ANCHOR || tileAt(g, x, y + 1) === T.ANCHOR;
    }
    return true;
  };
  const dist = bfs(g, p.x, p.y, pass);
  return dist[idx(g.baseShrine.x, g.baseShrine.y)] >= 0;
}

function triggerStorm(g) {
  if (g.storm) return;
  g.storm = true;
  g.windIn = 6;
  g.windDir = pick(g, DIRS4);
  log(g, '--- The storm breaks over the pass. The way home has changed. ---');
  // avalanche: seal one pass opening, but only if a way home remains
  const candidates = shuffle(g, g.passes.slice());
  for (const ps of candidates) {
    const blocked = new Set([idx(ps.x, ps.y)]);
    if (reachableHome(g, blocked)) {
      setTile(g, ps.x, ps.y, T.DRIFT);
      log(g, 'An avalanche seals a pass behind you (snowdrift d).');
      break;
    }
  }
  // the frozen lake cracks
  const lake = g.regions.find((r) => r.biome === 'lake');
  const { x0, y0, x1, y1 } = regionRect(lake.rx, lake.ry);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (tileAt(g, x, y) === T.ICE) setTile(g, x, y, T.THINICE);
  }
  log(g, 'The Frozen Lake groans: its ice is thin now (i).');
  // hungry things come down the mountain
  for (const biome of ['pinewood', 'ford', 'scree']) {
    const r = g.regions.find((x) => x.biome === biome);
    const c = freeCellIn(g, r, { avoid: g.player, avoidDist: 8 });
    if (c) addMonster(g, 'wolf', c.x, c.y);
  }
  const sc = freeCellIn(g, g.regions.find((r) => r.biome === 'scree'), { avoid: g.player, avoidDist: 8 });
  if (sc) addMonster(g, 'yeti', sc.x, sc.y);
  log(g, 'Wolves are hunting the low trails. Get home.');
}

// --- monster AI ---------------------------------------------------------------------
function monsterAttackPlayer(g, m) {
  const def = MONSTERS[m.kind];
  let dmg = rr(g, def.dmg[0], def.dmg[1]);
  // pack tactics: being surrounded hurts (+1 while any other monster is adjacent)
  let adj = 0;
  for (const o of g.monsters) if (o.hp > 0 && o !== m && cheb(o.x, o.y, g.player.x, g.player.y) <= 1) adj++;
  if (adj > 0) dmg += 1;
  if (tileAt(g, g.player.x, g.player.y) === T.RIDGE && tileAt(g, m.x, m.y) !== T.RIDGE) dmg = Math.max(1, dmg - 1);
  log(g, 'The ' + def.name + ' hits you for ' + dmg + '.');
  damagePlayer(g, dmg, 'killed by a ' + def.name);
  if (m.kind === 'wraith') { g.player.stam = Math.max(0, g.player.stam - 2); log(g, 'Its touch drains your strength.'); }
}

function moveMonsterToward(g, m, tx, ty) {
  const pass = (x, y) => monsterCanEnter(g, m, x, y) || (x === m.x && y === m.y);
  let step = bfsStep(g, m.x, m.y, tx, ty, pass);
  if (!step) {
    // greedy fallback (e.g. target across a chasm)
    let best = null, bestD = cheb(m.x, m.y, tx, ty);
    for (const [dx, dy] of DIRS8) {
      const nx = m.x + dx, ny = m.y + dy;
      if (!monsterCanEnter(g, m, nx, ny)) continue;
      const d = cheb(nx, ny, tx, ty);
      if (d < bestD) { bestD = d; best = [dx, dy]; }
    }
    step = best;
  }
  if (!step) return false;
  const [dx, dy] = step;
  const nx = m.x + dx, ny = m.y + dy;
  const b = boulderAt(g, nx, ny);
  if (b && m.kind === 'yeti') pushBoulder(g, b, dx, dy, false);
  m.x = nx; m.y = ny;
  // ground monsters slide on ice too
  const t = tileAt(g, m.x, m.y);
  if ((t === T.ICE || t === T.THINICE) && m.kind !== 'crow' && m.kind !== 'wraith') {
    slideMove(g, m, dx, dy, false);
  }
  return true;
}

function chargeMonster(g, m, maxCells, dmg) {
  const [dx, dy] = m.aimDir;
  const onIce = tileAt(g, m.x, m.y) === T.ICE || tileAt(g, m.x, m.y) === T.THINICE;
  const cells = onIce ? maxCells + 3 : maxCells;
  for (let i = 0; i < cells; i++) {
    const nx = m.x + dx, ny = m.y + dy;
    if (nx === g.player.x && ny === g.player.y) {
      log(g, 'The ' + MONSTERS[m.kind].name + ' charges into you!');
      damagePlayer(g, dmg, 'trampled by a ' + MONSTERS[m.kind].name);
      if (g.player.hp > 0) knockback(g, g.player, dx, dy, 1, true);
      m.state = 'idle'; m.aimDir = null; m.chargeCd = 3;
      return;
    }
    const other = monsterAt(g, nx, ny);
    if (other) {
      damageMonster(g, other, 3, 'caught in a charge');
      m.state = 'idle'; m.aimDir = null; m.chargeCd = 3;
      return;
    }
    const t = tileAt(g, nx, ny);
    if (BLOCKING.has(t) || t === T.CHASM || boulderAt(g, nx, ny)) {
      log(g, 'The ' + MONSTERS[m.kind].name + ' crashes and staggers!');
      damageMonster(g, m, 3, 'crashed');
      m.stun = 2;
      m.state = 'idle'; m.aimDir = null; m.chargeCd = 3;
      g.noise = { x: m.x, y: m.y, r: 4 };
      return;
    }
    m.x = nx; m.y = ny;
  }
  m.state = 'idle'; m.aimDir = null; m.chargeCd = 3;
}

function alignedCharge(g, m, maxDist) {
  const p = g.player;
  if (m.x !== p.x && m.y !== p.y) return null;
  const d = manh(m.x, m.y, p.x, p.y);
  if (d < 2 || d > maxDist) return null;
  if (!los(g, m.x, m.y, p.x, p.y)) return null;
  const dx = Math.sign(p.x - m.x), dy = Math.sign(p.y - m.y);
  // path must be clear of monsters
  let x = m.x, y = m.y;
  while (x !== p.x || y !== p.y) {
    x += dx; y += dy;
    if (monsterAt(g, x, y)) return null;
    const t = tileAt(g, x, y);
    if (BLOCKING.has(t) || t === T.CHASM || boulderAt(g, x, y)) return null;
  }
  return [dx, dy];
}

function monsterAct(g, m) {
  const p = g.player;
  if (m.hp <= 0 || g.phase !== 'play') return;
  if (m.stun > 0) { m.stun--; return; }
  if (m.snared > 0) { m.snared--; return; }
  if (m.blind > 0) { m.blind--; return; }
  if (m.chargeCd > 0) m.chargeCd--;
  const def = MONSTERS[m.kind];
  const distP = cheb(m.x, m.y, p.x, p.y);
  const aggro = def.aggro + (p.carryingRelic ? 3 : 0);
  const sees = distP <= aggro && (m.kind === 'wraith' || los(g, m.x, m.y, p.x, p.y));

  if (m.state === 'sleep') {
    const loud = g.noise && cheb(m.x, m.y, g.noise.x, g.noise.y) <= g.noise.r;
    if (distP <= 2 || loud) { m.state = 'chase'; log(g, 'The cave bear wakes with a roar!'); }
    else return;
  }

  // telegraphed charges resolve first
  if (m.state === 'aim' && m.aimDir) {
    chargeMonster(g, m, m.kind === 'beast' ? 5 : 4, m.kind === 'beast' ? 5 : 4);
    return;
  }
  // spitter resolves its marked shot
  if (m.kind === 'spitter' && m.aimCell) {
    const c = m.aimCell; m.aimCell = null; m.chargeCd = 2; // reload before marking again
    if (p.x === c.x && p.y === c.y) {
      log(g, 'The spitter\'s glob hits you!');
      damagePlayer(g, 2, 'poisoned by a spitter');
      p.poison = 2;
    } else log(g, 'The spitter\'s glob splats where you stood.');
    return;
  }

  if (!sees && m.state !== 'flee') {
    if (rnd(g) < 0.3) {
      const [dx, dy] = pick(g, DIRS8);
      if (monsterCanEnter(g, m, m.x + dx, m.y + dy)) { m.x += dx; m.y += dy; }
    }
    return;
  }

  switch (m.kind) {
    case 'wolf': case 'sleeper': {
      if (distP <= 1) monsterAttackPlayer(g, m);
      else moveMonsterToward(g, m, p.x, p.y);
      break;
    }
    case 'ram': case 'beast': {
      const dir = m.chargeCd === 0 ? alignedCharge(g, m, m.kind === 'beast' ? 5 : 4) : null;
      if (dir) {
        m.state = 'aim'; m.aimDir = dir;
        log(g, 'The ' + def.name + ' paws the ground, aiming at you! Move!');
      } else if (distP <= 1) monsterAttackPlayer(g, m);
      else moveMonsterToward(g, m, p.x, p.y);
      break;
    }
    case 'yeti': {
      if (distP <= 1) {
        if (m.windup) {
          m.windup = false;
          log(g, 'The yeti SLAMS you!');
          damagePlayer(g, rr(g, 4, 6), 'crushed by a yeti');
          if (p.hp > 0) knockback(g, p, Math.sign(p.x - m.x) || 1, Math.sign(p.y - m.y), 2, true);
        } else { m.windup = true; log(g, 'The yeti raises both arms...'); }
      } else { m.windup = false; moveMonsterToward(g, m, p.x, p.y); }
      break;
    }
    case 'crow': {
      if (m.stolen) {
        m.state = 'flee';
        // flee toward the nearest pass; vanish (with the loot) on reaching one
        let best = null, bestD = Infinity;
        for (const ps of g.passes) { const d = manh(m.x, m.y, ps.x, ps.y); if (d < bestD) { bestD = d; best = ps; } }
        if (best && cheb(m.x, m.y, best.x, best.y) <= 1) {
          log(g, 'The crow escapes with your ' + m.stolen + '!');
          m.hp = 0; m.stolen = null; m.escaped = true;
        } else if (best) moveMonsterToward(g, m, best.x, best.y);
      } else if (distP <= 1) {
        if (p.potions > 0) { p.potions--; m.stolen = 'potion'; log(g, 'The crow snatches a potion and flees!'); }
        else if (p.stones >= 2) { p.stones -= 2; m.stolen = 'stones'; log(g, 'The crow snatches your stones and flees!'); }
        else monsterAttackPlayer(g, m);
      } else moveMonsterToward(g, m, p.x, p.y);
      break;
    }
    case 'wraith': {
      if (distP <= 1) monsterAttackPlayer(g, m);
      else if (p.gear.lantern && distP <= 3) {
        // lantern light holds it at bay: it circles at the edge of the light
        const [dx, dy] = pick(g, DIRS8);
        if (monsterCanEnter(g, m, m.x + dx, m.y + dy) && cheb(m.x + dx, m.y + dy, p.x, p.y) >= 3) { m.x += dx; m.y += dy; }
      } else moveMonsterToward(g, m, p.x, p.y);
      break;
    }
    case 'spitter': {
      if (distP <= 4 && m.chargeCd === 0 && los(g, m.x, m.y, p.x, p.y)) {
        m.aimCell = { x: p.x, y: p.y };
        log(g, 'The spitter rears back, aiming at your feet!');
      } else if (distP < 3) {
        // back away
        let best = null, bestD = distP;
        for (const [dx, dy] of DIRS8) {
          const nx = m.x + dx, ny = m.y + dy;
          if (!monsterCanEnter(g, m, nx, ny)) continue;
          const d = cheb(nx, ny, p.x, p.y);
          if (d > bestD) { bestD = d; best = [dx, dy]; }
        }
        if (best) { m.x += best[0]; m.y += best[1]; }
      } else moveMonsterToward(g, m, p.x, p.y);
      break;
    }
  }
}

function monsterPhase(g, timeCost) {
  // energy system: monsters gain speed * (timeCost/100) energy; act at >=100
  for (const m of g.monsters) {
    if (m.hp <= 0) continue;
    let speed = MONSTERS[m.kind].speed;
    if (m.kind === 'beast' && m.hp / m.maxhp < 0.3) speed = 140;
    m.energy += speed * (timeCost / 100);
  }
  let guard = 0;
  while (guard++ < 40) {
    let actor = null;
    for (const m of g.monsters) {
      if (m.hp > 0 && m.energy >= 100 && (!actor || m.energy > actor.energy)) actor = m;
    }
    if (!actor) break;
    actor.energy -= 100;
    monsterAct(g, actor);
    if (g.phase !== 'play') return;
  }
  g.monsters = g.monsters.filter((m) => m.hp > 0);
}

// --- player actions ------------------------------------------------------------------
function invalid(g, msg) {
  g.events.push({ type: 'invalid', msg });
  log(g, msg);
  return false;
}

function pickupAt(g) {
  const p = g.player;
  const it = itemAt(g, p.x, p.y);
  if (!it) return;
  it.taken = true;
  if (it.kind === 'potion') { p.potions++; log(g, 'You pick up a potion (!). Press P to drink.'); }
  else if (it.kind === 'stones') { p.stones += 3; log(g, 'You gather throwing stones (o). Press T then a direction.'); }
  else if (it.kind === 'relic') {
    p.carryingRelic = true;
    g.quest.stage = 'return';
    log(g, 'You lift the Sun Relic. It is heavy, and it hums. Every beast will smell it.');
    triggerStorm(g);
  } else if (GEAR[it.kind]) {
    p.gear[it.kind] = true;
    log(g, 'You take the ' + GEAR[it.kind].name + ' (' + GEAR[it.kind].glyph + '): ' + GEAR[it.kind].desc + '.');
    g.events.push({ type: 'gear', kind: it.kind });
  }
}

function readClue(g) {
  if (!g.quest.clueRead) {
    g.quest.clueRead = true;
    for (const line of g.clueText) log(g, line);
  } else {
    log(g, g.clueText[1] + ' ' + g.clueText[2]);
  }
}

function playerMove(g, dx, dy) {
  const p = g.player;
  const nx = p.x + dx, ny = p.y + dy;
  const m = monsterAt(g, nx, ny);
  if (m) return playerAttack(g, m);
  const b = boulderAt(g, nx, ny);
  if (b) {
    if (!canPushBoulder(g, b, dx, dy) && !monsterAt(g, nx + dx, ny + dy)) return invalid(g, 'The boulder will not budge that way.');
    if (pushBoulder(g, b, dx, dy, true)) { p.x = nx; p.y = ny; }
    return 100;
  }
  const t = tileAt(g, nx, ny);
  if (BLOCKING.has(t)) return invalid(g, t === T.PINE ? 'A pine blocks the way.' : 'Solid rock.');
  if (t === T.CHASM) {
    // rope crossing at anchor posts
    const far = tileAt(g, nx + dx, ny + dy);
    if (tileAt(g, p.x, p.y) === T.ANCHOR && far === T.ANCHOR) {
      if (!p.gear.rope) return invalid(g, 'Anchor posts, but no rope. The chasm yawns.');
      p.x = nx + dx; p.y = ny + dy;
      log(g, 'You cross on your rope, hand over hand.');
      return 100;
    }
    return invalid(g, 'A chasm. You are not jumping that.');
  }
  p.x = nx; p.y = ny;
  let cost = 100;
  if (t === T.SCREE || t === T.WATER) cost = 200;
  if ((t === T.ICE || t === T.THINICE) && !p.gear.crampons) {
    const biome = regionAt(g, nx, ny).biome;
    if (biome === 'icefall') {
      // steep ice: you slide back down (south) unless the move was downhill
      if (dy < 0 || (dy === 0 && rnd(g) < 0.5)) {
        log(g, 'The steep ice sends you sliding back down! (Crampons would hold.)');
        slideMove(g, p, 0, 1, true);
      } else slideMove(g, p, dx, dy, true);
    } else slideMove(g, p, dx, dy, true);
  }
  return cost;
}

function playerThrow(g, dx, dy) {
  const p = g.player;
  if (p.stones <= 0) return invalid(g, 'No stones to throw. Look for stone piles (o).');
  p.stones--;
  let x = p.x, y = p.y;
  for (let i = 0; i < 5; i++) {
    x += dx; y += dy;
    const t = tileAt(g, x, y);
    if (BLOCKING.has(t)) { log(g, 'Your stone clatters off the rock.'); g.noise = { x, y, r: 4 }; return 100; }
    const m = monsterAt(g, x, y);
    if (m) {
      log(g, 'Your stone cracks the ' + MONSTERS[m.kind].name + ' for 3.');
      damageMonster(g, m, 3, 'stoned');
      g.noise = { x, y, r: 3 };
      return 100;
    }
  }
  log(g, 'Your stone whistles away into the wind.');
  g.noise = { x, y, r: 3 };
  return 100;
}

function playerFlare(g) {
  const p = g.player;
  if (!p.gear.lantern) return invalid(g, 'You need the storm lantern (L) to flare.');
  if (p.flareCd > 0) return invalid(g, 'The lantern needs a moment to recover (' + p.flareCd + ').');
  if (p.stam < 3) return invalid(g, 'Too winded to flare (needs 3 stamina). Wait (.) to recover.');
  p.stam -= 3; p.flareCd = 5;
  log(g, 'You flare the lantern — white fire!');
  g.noise = { x: p.x, y: p.y, r: 5 };
  for (const m of g.monsters) {
    if (m.hp <= 0) continue;
    if (cheb(m.x, m.y, p.x, p.y) <= 3) {
      if (m.kind === 'wraith') { log(g, 'The wraith shrieks in the light!'); damageMonster(g, m, 4, 'burned by lantern light'); }
      else m.blind = 1;
    }
  }
  return 100;
}

function playerSnare(g, dx, dy) {
  const p = g.player;
  if (!p.gear.rope) return invalid(g, 'You need the climbing rope (R) to snare.');
  if (p.snareCd > 0) return invalid(g, 'The rope is still being recoiled (' + p.snareCd + ').');
  if (p.stam < 2) return invalid(g, 'Too winded to snare (needs 2 stamina).');
  const m = monsterAt(g, p.x + dx, p.y + dy);
  if (!m) return invalid(g, 'Nothing there to snare.');
  if (m.kind === 'crow' || m.kind === 'wraith') return invalid(g, 'The rope passes through the ' + MONSTERS[m.kind].name + '.');
  p.stam -= 2; p.snareCd = 4;
  m.snared = 3;
  m.state = 'idle'; m.aimDir = null; m.windup = false;
  log(g, 'You snare the ' + MONSTERS[m.kind].name + ' — it thrashes, held fast!');
  return 100;
}

function playerUse(g) {
  const p = g.player;
  // trail stone
  if (cheb(p.x, p.y, g.trailStone.x, g.trailStone.y) <= 1) { readClue(g); return 100; }
  // summit altar: break the curse
  if (cheb(p.x, p.y, g.altar.x, g.altar.y) <= 1) {
    if (g.quest.type === 'curse' && g.quest.stage === 'seek') {
      if (!p.gear.charm) {
        log(g, 'The cursed shrine repels you — you need the sun charm (U).');
        damagePlayer(g, 2, 'blasted by the curse');
        knockback(g, p, Math.sign(p.x - g.altar.x) || 1, Math.sign(p.y - g.altar.y), 1, true);
        return 100;
      }
      if (p.channel === 0) {
        p.channel = 3;
        log(g, 'You raise the sun charm. The curse fights back — hold for 3 turns (U or .)! Moving breaks the rite.');
      } else {
        p.channel--;
        if (p.channel <= 0) {
          g.quest.stage = 'return';
          log(g, 'The curse breaks like ice on a lake! The shrine is clean. Now get home.');
          triggerStorm(g);
          return 100;
        }
        log(g, 'The rite holds... ' + p.channel + ' more turn' + (p.channel > 1 ? 's' : '') + '.');
      }
      // the curse sends a wraith each turn of the rite
      const c = freeCellIn(g, g.summitRegion, { avoid: p, avoidDist: 3 });
      if (c) { addMonster(g, 'wraith', c.x, c.y); log(g, 'A wraith boils out of the shrine stones!'); }
      return 100;
    }
    if (g.quest.type === 'relic') { log(g, 'The altar. ' + (p.carryingRelic ? 'Empty now.' : 'The Sun Relic (*) waits — step onto it.')); return 100; }
    if (g.quest.type === 'beast') { log(g, 'The Beast\'s lair. Drive it out or die trying.'); return 100; }
  }
  return invalid(g, 'Nothing to use here. (U reads stones and works shrines.)');
}

// One full turn. action: {type:'move'|'wait'|'throw'|'flare'|'snare'|'potion'|'use', dx, dy}
// Returns true if a turn was consumed.
export function step(g, action) {
  g.events = [];
  if (g.phase !== 'play') return false;
  const p = g.player;
  const prevX = p.x, prevY = p.y;
  let cost = 100;
  let acted = true;
  switch (action.type) {
    case 'move': cost = playerMove(g, action.dx, action.dy); if (cost === false) acted = false; break;
    case 'wait': cost = 100; break;
    case 'throw': cost = playerThrow(g, action.dx, action.dy); if (cost === false) acted = false; break;
    case 'flare': cost = playerFlare(g); if (cost === false) acted = false; break;
    case 'snare': cost = playerSnare(g, action.dx, action.dy); if (cost === false) acted = false; break;
    case 'potion': {
      if (p.potions <= 0) { invalid(g, 'No potions left.'); acted = false; }
      else if (p.hp >= p.maxhp) { invalid(g, 'You are already hale. Save the potion.'); acted = false; }
      else { p.potions--; p.hp = Math.min(p.maxhp, p.hp + 12); g.stats.potionsUsed++; log(g, 'You drink a potion. Warmth spreads (+12 HP).'); cost = 100; }
      break;
    }
    case 'use': cost = playerUse(g); if (cost === false) acted = false; break;
    default: acted = false;
  }
  if (!acted) { computeFov(g); return false; }
  g.turn++;

  // moving breaks the curse rite
  if (p.channel > 0 && (p.x !== prevX || p.y !== prevY)) {
    p.channel = 0;
    log(g, 'You move — the rite shatters. The curse re-knits itself.');
  }

  // waiting beside the altar also holds the curse rite (and draws its wraiths)
  if (action.type === 'wait' && p.channel > 0 && cheb(p.x, p.y, g.altar.x, g.altar.y) <= 1) {
    p.channel--;
    if (p.channel <= 0) {
      g.quest.stage = 'return';
      log(g, 'The curse breaks like ice on a lake! The shrine is clean. Now get home.');
      triggerStorm(g);
    } else {
      log(g, 'The rite holds... ' + p.channel + ' more turn' + (p.channel > 1 ? 's' : '') + '.');
      const c = freeCellIn(g, g.summitRegion, { avoid: p, avoidDist: 3 });
      if (c) { addMonster(g, 'wraith', c.x, c.y); log(g, 'A wraith boils out of the shrine stones!'); }
    }
  }

  pickupAt(g);
  if (tileAt(g, p.x, p.y) === T.STONE && !g.quest.clueRead) readClue(g);
  g.stats.regions.add(regionIndex(p.x, p.y));

  // campfire rest: waiting on or beside a lit fire heals
  if (action.type === 'wait') {
    let rested = false;
    for (const [dx, dy] of [[0, 0], ...DIRS4]) {
      const k = idx(p.x + dx, p.y + dy);
      if (tileAt(g, p.x + dx, p.y + dy) === T.FIRE && g.fires[k] > 0) {
        g.fires[k]--;
        if (g.fires[k] <= 0) setTile(g, p.x + dx, p.y + dy, T.FLOOR);
        rested = true;
        break;
      }
    }
    if (rested && p.hp < p.maxhp) { p.hp = Math.min(p.maxhp, p.hp + 2); log(g, 'You rest by the fire (+2 HP).'); }
    p.stam = Math.min(p.maxstam, p.stam + 2);
  }

  // thin ice cracks under you (crampons spread your weight)
  if (tileAt(g, p.x, p.y) === T.THINICE && !p.gear.crampons) {
    setTile(g, p.x, p.y, T.WATER);
    log(g, 'The thin ice cracks — you plunge through!');
    damagePlayer(g, 3, 'drowned under the ice');
    if (p.hp > 0) {
      const shore = nearestShore(g, p.x, p.y);
      if (shore) { p.x = shore.x; p.y = shore.y; log(g, 'You drag yourself onto solid ice.'); }
    }
  }

  // poison ticks
  if (p.poison > 0 && p.hp > 0) {
    p.poison--;
    damagePlayer(g, 1, 'succumbed to spitter poison');
    if (p.hp > 0) log(g, 'Poison burns in your veins (-1 HP).');
  }

  if (p.hp > 0) monsterPhase(g, cost);
  g.noise = null;

  // wind: telegraphed one turn ahead, then it shoves everyone
  if (p.hp > 0 && (g.storm || regionAt(g, p.x, p.y).biome === 'ridge')) {
    if (!g.storm && g.windIn > 6) g.windIn = 6;
    g.windIn--;
    if (g.windIn === 1 && !g.windWarned) {
      g.windWarned = true;
      const arrow = { '1,0': 'east', '-1,0': 'west', '0,1': 'south', '0,-1': 'north' }[g.windDir.join(',')];
      log(g, 'The wind gathers... a gust will shove everything ' + arrow + ' next turn!');
    } else if (g.windIn <= 0) {
      g.windWarned = false;
      g.windIn = rr(g, 5, 8);
      const [dx, dy] = g.windDir;
      log(g, 'The gust hits!');
      const pushEnt = (ent, isPlayer) => {
        const nx = ent.x + dx, ny = ent.y + dy;
        const t = tileAt(g, nx, ny);
        if (BLOCKING.has(t) || boulderAt(g, nx, ny)) return;
        if (t === T.CHASM) {
          if (isPlayer) { damagePlayer(g, 2, 'blown off the ridge'); log(g, 'You cling to the chasm edge!'); }
          else if (ent.kind !== 'crow' && ent.kind !== 'wraith') { ent.hp = 0; log(g, 'The wind takes the ' + MONSTERS[ent.kind].name + ' into the chasm!'); onMonsterDeath(g, ent); }
          return;
        }
        if (isPlayer && monsterAt(g, nx, ny)) return;
        if (!isPlayer && (nx === p.x && ny === p.y || monsterAt(g, nx, ny))) return;
        ent.x = nx; ent.y = ny;
      };
      pushEnt(p, true);
      for (const m of g.monsters) if (m.hp > 0) pushEnt(m, false);
      g.windDir = pick(g, DIRS4);
      pickupAt(g);
    }
  }

  // stamina & cooldowns
  if (!(p.carryingRelic && g.turn % 2 === 0)) p.stam = Math.min(p.maxstam, p.stam + 1);
  if (p.flareCd > 0) p.flareCd--;
  if (p.snareCd > 0) p.snareCd--;

  // cursed shrine zaps the charm-less who linger
  if (g.quest.type === 'curse' && g.quest.stage === 'seek' && !p.gear.charm &&
      cheb(p.x, p.y, g.altar.x, g.altar.y) <= 1 && p.hp > 0) {
    log(g, 'The curse lashes out at you!');
    damagePlayer(g, 2, 'blasted by the curse');
    if (p.hp > 0) knockback(g, p, Math.sign(p.x - g.altar.x) || 1, Math.sign(p.y - g.altar.y), 1, true);
  }

  // victory: home with the quest settled
  if (p.hp > 0 && g.quest.stage === 'return' && p.x === g.baseShrine.x && p.y === g.baseShrine.y) {
    if (g.quest.type !== 'relic' || p.carryingRelic) {
      g.phase = 'won';
      log(g, 'You set your burden down at the shrine. The mountain lets you go. YOU WIN.');
    }
  }

  computeFov(g);
  return true;
}

// --- rendering styles (shared by the browser shell and the screenshot tool) --------
export const TILE_STYLE = {
  '#': { fg: '#8a93a6', bg: '#232936' },
  'T': { fg: '#3f9e5f', bg: '#14251a' },
  '.': { fg: '#5b6474', bg: '#171c26' },
  ':': { fg: '#a08c5a', bg: '#1d1a12' },
  ',': { fg: '#b0a284', bg: '#26221a' },
  '~': { fg: '#a8dcf0', bg: '#1b3448' },
  'i': { fg: '#d7f2ff', bg: '#274b63' },
  '=': { fg: '#4aa3d8', bg: '#12293d' },
  ' ': { fg: '#000000', bg: '#05070c' },
  '^': { fg: '#e8e4d8', bg: '#2c2c34' },
  '-': { fg: '#c9a35f', bg: '#241c10' },
  '+': { fg: '#ffd75e', bg: '#2a2410' },
  'F': { fg: '#ffb347', bg: '#3a1f08' },
  'A': { fg: '#ffe9a8', bg: '#3d3410' },
  'H': { fg: '#ffe9a8', bg: '#10331f' },
  '?': { fg: '#7ee8fa', bg: '#10262e' },
  'd': { fg: '#eef4ff', bg: '#39445c' },
};
export const MONSTER_STYLE = {
  wolf: '#c9ced6', ram: '#e8d8b0', yeti: '#ffffff', crow: '#9db4ff',
  wraith: '#c792ff', spitter: '#9be15d', sleeper: '#d8b48a', beast: '#ff6b6b',
};
export const ITEM_STYLE = {
  potion: '#ff8fa3', stones: '#cfd6e4', crampons: '#ffd75e', lantern: '#ffd75e',
  rope: '#ffd75e', blade: '#e8f4ff', charm: '#ffe9a8', relic: '#ffd700',
};
export const ITEM_GLYPH = { potion: '!', stones: 'o', relic: '*' };

// Stable hash of everything that defines a run (determinism tests).
export function stateHash(g) {
  const parts = [
    g.seed, g.turn, g.phase, g.rng, g.storm ? 1 : 0,
    g.player.x, g.player.y, g.player.hp, g.player.stam, g.player.potions, g.player.stones,
    Object.values(g.player.gear).map((v) => (v ? 1 : 0)).join(''),
    g.quest.type, g.quest.stage,
    g.monsters.map((m) => m.kind + '@' + m.x + ',' + m.y + ':' + m.hp).join(';'),
    g.items.filter((i) => !i.taken).map((i) => i.kind + '@' + i.x + ',' + i.y).join(';'),
    g.tiles.join(''),
  ];
  let h = 2166136261 >>> 0;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}
