// WHEN THE MOUNTAIN CALLS — browser shell.
// Renders the pure engine state (engine.js) on a canvas, feeds it keyboard
// and click actions, and keeps the HUD honest. No game rules live here.

import * as E from './engine.js';

const VW = 46, VH = 21, CW = 20, CH = 24;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
ctx.font = 'bold 17px "DejaVu Sans Mono","Noto Sans Mono",Consolas,monospace';
ctx.textAlign = 'center';
ctx.textBaseline = 'middle';

const $ = (id) => document.getElementById(id);
const els = {
  title: $('title-screen'), help: $('help-screen'), end: $('end-screen'),
  seed: $('seed'), preview: $('quest-preview'), mode: $('mode-line'),
  region: $('region-line'), hpFill: $('hp-fill'), hpText: $('hp-text'),
  stamFill: $('stam-fill'), stamText: $('stam-text'), objective: $('objective'),
  wind: $('wind-line'), gear: $('gear-list'), pack: $('pack'), log: $('log'),
  score: $('score-line'), minimap: $('minimap'),
};
const mctx = els.minimap.getContext('2d');

let g = null;
let mode = 'title'; // title | play | help | end
let pendingDir = null; // 'throw' | 'snare'
let restartArmed = false;
let flashes = new Map(); // "x,y" -> frames left
let seedCounter = 0;

function dim(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.floor(((n >> 16) & 255) * f), gg = Math.floor(((n >> 8) & 255) * f), b = Math.floor((n & 255) * f);
  return 'rgb(' + r + ',' + gg + ',' + b + ')';
}

function camera() {
  const cx = Math.max(0, Math.min(E.WW - VW, g.player.x - Math.floor(VW / 2)));
  const cy = Math.max(0, Math.min(E.WH - VH, g.player.y - Math.floor(VH / 2)));
  return [cx, cy];
}

function chargeCells(m) {
  const cells = [];
  if (m.state === 'aim' && m.aimDir) {
    let x = m.x, y = m.y;
    for (let i = 0; i < 7; i++) {
      x += m.aimDir[0]; y += m.aimDir[1];
      cells.push(x + ',' + y);
      const t = E.tileAt(g, x, y);
      if (E.isBlocking(t) || t === E.T.CHASM) break;
    }
  }
  return cells;
}

function draw() {
  if (!g) return;
  const [cx, cy] = camera();
  const p = g.player;
  const danger = new Set();
  const marks = new Set();
  for (const m of g.monsters) {
    if (m.hp <= 0) continue;
    for (const c of chargeCells(m)) danger.add(c);
    if (m.aimCell) marks.add(m.aimCell.x + ',' + m.aimCell.y);
  }
  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let vy = 0; vy < VH; vy++) for (let vx = 0; vx < VW; vx++) {
    const x = cx + vx, y = cy + vy;
    const i = E.idx(x, y);
    if (!g.explored[i]) continue;
    const seen = g.visible[i] === 1;
    const t = g.tiles[i];
    const st = E.TILE_STYLE[t] || E.TILE_STYLE['.'];
    const px = vx * CW, py = vy * CH;
    ctx.fillStyle = seen ? st.bg : dim(st.bg, 0.45);
    ctx.fillRect(px, py, CW, CH);
    if (seen && danger.has(x + ',' + y)) { ctx.fillStyle = 'rgba(255,60,60,0.22)'; ctx.fillRect(px, py, CW, CH); }
    if (flashes.has(x + ',' + y)) { ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(px, py, CW, CH); }
    if (t !== ' ') {
      ctx.fillStyle = seen ? st.fg : dim(st.fg, 0.4);
      ctx.fillText(t, px + CW / 2, py + CH / 2 + 1);
    }
    if (seen && marks.has(x + ',' + y)) {
      ctx.fillStyle = '#ff6b6b';
      ctx.fillText('x', px + CW / 2, py + CH / 2 + 1);
    }
    if (!seen) continue;
    // items
    const it = E.itemAt(g, x, y);
    if (it) {
      const glyph = E.ITEM_GLYPH[it.kind] || E.GEAR[it.kind].glyph;
      ctx.fillStyle = E.ITEM_STYLE[it.kind] || '#fff';
      ctx.fillText(glyph, px + CW / 2, py + CH / 2 + 1);
    }
    // boulders
    if (E.boulderAt(g, x, y)) {
      ctx.fillStyle = '#c9ced6';
      ctx.fillText('O', px + CW / 2, py + CH / 2 + 1);
    }
  }
  // monsters (with telegraphs)
  for (const m of g.monsters) {
    if (m.hp <= 0 || !E.monsterVisible(g, m)) continue;
    const vx = m.x - cx, vy = m.y - cy;
    if (vx < 0 || vy < 0 || vx >= VW || vy >= VH) continue;
    const px = vx * CW, py = vy * CH;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(px + 2, py + 3, CW - 4, CH - 6);
    ctx.fillStyle = E.MONSTER_STYLE[m.kind] || '#fff';
    ctx.fillText(E.MONSTERS[m.kind].glyph, px + CW / 2, py + CH / 2 + 1);
    // intent marker
    let mark = '';
    if (m.state === 'aim' || m.windup || m.aimCell) mark = '!';
    else if (m.state === 'sleep') mark = 'z';
    else if (m.snared > 0) mark = '~';
    else if (m.stun > 0) mark = '*';
    else if (m.stolen) mark = '$';
    if (mark) {
      ctx.fillStyle = mark === '!' ? '#ff6b6b' : '#ffd75e';
      ctx.font = 'bold 11px "DejaVu Sans Mono",monospace';
      ctx.fillText(mark, px + CW - 4, py + 6);
      ctx.font = 'bold 17px "DejaVu Sans Mono","Noto Sans Mono",Consolas,monospace';
    }
    // hp pips for tough monsters
    if (m.maxhp >= 10 && m.hp < m.maxhp) {
      ctx.fillStyle = '#3a0f0f'; ctx.fillRect(px + 2, py + CH - 4, CW - 4, 3);
      ctx.fillStyle = '#ff6b6b'; ctx.fillRect(px + 2, py + CH - 4, (CW - 4) * (m.hp / m.maxhp), 3);
    }
  }
  // player
  {
    const vx = p.x - cx, vy = p.y - cy;
    const px = vx * CW, py = vy * CH;
    ctx.fillStyle = 'rgba(255,215,94,0.18)';
    ctx.fillRect(px, py, CW, CH);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('@', px + CW / 2, py + CH / 2 + 1);
    if (p.channel > 0) {
      ctx.fillStyle = '#ffd75e';
      ctx.fillText('✦', px + CW / 2, py - 2);
    }
  }
  // objective edge arrow
  const obj = E.objective(g);
  const ox = obj.x - cx, oy = obj.y - cy;
  if (g.phase === 'play' && (ox < 0 || oy < 0 || ox >= VW || oy >= VH)) {
    const ax = Math.max(0, Math.min(VW - 1, ox)), ay = Math.max(0, Math.min(VH - 1, oy));
    const dx = Math.sign(obj.x - p.x), dy = Math.sign(obj.y - p.y);
    const arrow = { '1,0': '>', '-1,0': '<', '0,1': 'v', '0,-1': '^', '1,1': '↘', '1,-1': '↗', '-1,1': '↙', '-1,-1': '↖' }[dx + ',' + dy] || '*';
    ctx.fillStyle = '#ffd75e';
    ctx.fillText(arrow, ax * CW + CW / 2, ay * CH + CH / 2 + 1);
  }
  // storm tint
  if (g.storm && g.phase === 'play') {
    ctx.fillStyle = 'rgba(120,160,255,0.05)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  drawMinimap();
}

function drawMinimap() {
  const mw = els.minimap.width, mh = els.minimap.height;
  const sx = mw / E.WW, sy = mh / E.WH;
  mctx.fillStyle = '#05070c';
  mctx.fillRect(0, 0, mw, mh);
  for (let y = 0; y < E.WH; y++) for (let x = 0; x < E.WW; x++) {
    const i = E.idx(x, y);
    if (!g.explored[i]) continue;
    const t = g.tiles[i];
    mctx.fillStyle = E.isBlocking(t) ? '#232936' : t === E.T.CHASM ? '#05070c' : t === E.T.ICE || t === E.T.THINICE ? '#274b63' : '#3d465c';
    mctx.fillRect(x * sx, y * sy, Math.ceil(sx), Math.ceil(sy));
  }
  // region borders
  mctx.strokeStyle = 'rgba(255,215,94,0.25)';
  for (let k = 1; k < 3; k++) {
    mctx.beginPath(); mctx.moveTo(k * E.RW * sx, 0); mctx.lineTo(k * E.RW * sx, mh); mctx.stroke();
    mctx.beginPath(); mctx.moveTo(0, k * E.RH * sy); mctx.lineTo(mw, k * E.RH * sy); mctx.stroke();
  }
  const obj = E.objective(g);
  if (g.quest.clueRead || g.quest.stage === 'return') {
    mctx.fillStyle = '#ffd75e';
    mctx.fillRect(obj.x * sx - 2, obj.y * sy - 2, 5, 5);
  }
  mctx.fillStyle = '#ffffff';
  mctx.fillRect(g.player.x * sx - 2, g.player.y * sy - 2, 5, 5);
  // region names for visited regions
  mctx.font = '8px monospace';
  mctx.fillStyle = 'rgba(215,220,230,0.75)';
  for (const r of g.regions) {
    const ri = r.ry * 3 + r.rx;
    if (!g.stats.regions.has(ri)) continue;
    mctx.fillText(r.name.replace('The ', ''), (r.rx * E.RW + 2) * sx, (r.ry * E.RH + 3) * sy);
  }
}

function logClass(msg) {
  if (/die|hits you|SLAMS|charges into|plunge|crash|storm|avalanche|poison|curse lashes|ROARS|aiming|raises/.test(msg)) return 'warn';
  if (/WIN|breaks like|pick up|take the|bridge|home|relic|flare/.test(msg)) return 'good';
  return '';
}

function refreshHud() {
  const p = g.player;
  const region = E.regionAt(g, p.x, p.y);
  els.region.innerHTML = region.name + ' <span class="alt">' + region.alt + ' m</span>' + (g.storm ? ' · <span style="color:#7ee8fa">STORM</span>' : '');
  els.hpFill.style.width = Math.max(0, (p.hp / p.maxhp) * 100) + '%';
  els.hpText.textContent = 'HP ' + p.hp + ' / ' + p.maxhp + (p.poison > 0 ? ' · poisoned' : '');
  els.stamFill.style.width = (p.stam / p.maxstam) * 100 + '%';
  els.stamText.textContent = 'Stamina ' + p.stam + ' / ' + p.maxstam;
  const obj = E.objective(g);
  els.objective.textContent = 'Quest: ' + obj.label + (obj.exact ? '' : ' (follow the gold arrow)');
  if (g.windWarned) {
    const arrow = { '1,0': 'east', '-1,0': 'west', '0,1': 'south', '0,-1': 'north' }[g.windDir.join(',')];
    els.wind.textContent = 'Wind rising: gust shoves everything ' + arrow + ' next turn!';
  } else if (g.storm || region.biome === 'ridge') els.wind.textContent = 'Wind: gust in ' + g.windIn + ' turns.';
  else els.wind.textContent = '';
  els.gear.innerHTML = Object.entries(E.GEAR).map(([k, def]) =>
    '<li class="' + (p.gear[k] ? 'have' : '') + '"><b>' + def.glyph + '</b> ' + def.name + (p.gear[k] ? '' : ' — not yet found') + '</li>'
  ).join('') + (p.carryingRelic ? '<li class="have"><b>*</b> Sun Relic — carry it home!</li>' : '');
  els.pack.innerHTML = 'Potions <b>!</b> × ' + p.potions + ' (P) · Stones <b>o</b> × ' + p.stones + ' (T)' +
    (p.gear.lantern ? ' · Flare ' + (p.flareCd > 0 ? '(' + p.flareCd + ')' : 'ready (F)') : '') +
    (p.gear.rope ? ' · Snare ' + (p.snareCd > 0 ? '(' + p.snareCd + ')' : 'ready (G)') : '') +
    (p.channel > 0 ? ' · <b>Rite: ' + p.channel + ' turns — hold!</b>' : '');
  els.log.innerHTML = g.log.slice(-9).map((m) => '<div class="' + logClass(m) + '">' + m.replace(/</g, '&lt;') + '</div>').join('');
  els.score.textContent = 'Turn ' + g.turn + ' · Kills ' + g.stats.kills + ' · Regions ' + g.stats.regions.size + '/9 · Score ' + E.score(g) + ' · Seed ' + g.seed;
  els.mode.textContent = pendingDir ? (pendingDir === 'throw' ? 'Throw a stone — choose a direction (Esc cancels)' : 'Snare — choose a direction (Esc cancels)') : '';
  $('btn-throw').disabled = p.stones <= 0;
  $('btn-flare').disabled = !p.gear.lantern || p.flareCd > 0;
  $('btn-snare').disabled = !p.gear.rope || p.snareCd > 0;
  $('btn-potion').disabled = p.potions <= 0;
}

function act(action) {
  if (mode !== 'play' || !g || g.phase !== 'play') return;
  const consumed = E.step(g, action);
  for (const ev of g.events) {
    if (ev.type === 'phurt') {
      canvas.classList.add('hurt');
      setTimeout(() => canvas.classList.remove('hurt'), 160);
      flashes.set(g.player.x + ',' + g.player.y, 6);
    }
    if (ev.type === 'mhurt') {
      const m = g.monsters.find((mm) => mm.id === ev.id);
      if (m) flashes.set(m.x + ',' + m.y, 6);
    }
  }
  restartArmed = false;
  draw();
  refreshHud();
  if (g.phase === 'dead' || g.phase === 'won') showEnd();
  return consumed;
}

function showEnd() {
  mode = 'end';
  const won = g.phase === 'won';
  $('end-title').textContent = won ? 'THE MOUNTAIN LETS YOU GO' : 'YOU DIE ON THE MOUNTAIN';
  $('end-title').style.color = won ? '#7ee08a' : '#ff6b6b';
  $('end-text').textContent = won
    ? 'Quest settled, storm weathered, home again. The pass closes behind you — until it calls again.'
    : 'Death ends the run. The pass keeps its secret' + (g.deathCause ? ' (' + g.deathCause + ')' : '') + '.';
  $('end-stats').textContent = 'Seed ' + g.seed + ' · Quest: ' + g.quest.type + ' · Turns ' + g.turn + ' · Kills ' + g.stats.kills +
    ' · Regions ' + g.stats.regions.size + '/9 · HP left ' + g.player.hp + ' · Score ' + E.score(g);
  els.end.classList.add('show');
}

function questPreview() {
  const probe = E.createGame(els.seed.value.trim() || 'ALPINE');
  const label = { relic: 'recover the Sun Relic', curse: 'break the curse on the summit shrine', beast: 'drive out the Beast of the Pass' }[probe.quest.type];
  els.preview.textContent = 'This seed: ' + label + (probe.mirror ? ' (summit to the northwest)' : ' (summit to the northeast)') + '.';
}

function start(seed) {
  g = E.createGame(seed);
  mode = 'play';
  pendingDir = null;
  restartArmed = false;
  flashes.clear();
  els.title.classList.remove('show');
  els.help.classList.remove('show');
  els.end.classList.remove('show');
  draw();
  refreshHud();
  canvas.focus && canvas.focus();
}

const KEY_DIRS = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0],
  k: [0, -1], j: [0, 1], h: [-1, 0], l: [1, 0],
  q: [-1, -1], e: [1, -1], z: [-1, 1], c: [1, 1],
  '7': [-1, -1], '8': [0, -1], '9': [1, -1], '4': [-1, 0], '6': [1, 0], '1': [-1, 1], '2': [0, 1], '3': [1, 1],
};

document.addEventListener('keydown', (ev) => {
  const key = ev.key;
  if (mode === 'title') {
    if (key === 'Enter') { start(els.seed.value.trim() || 'ALPINE'); ev.preventDefault(); }
    if (key === '?') { els.help.classList.add('show'); mode = 'help'; }
    return;
  }
  if (mode === 'help') {
    if (key === 'Escape' || key === '?') {
      els.help.classList.remove('show');
      mode = g && g.phase === 'play' ? 'play' : 'title';
    }
    return;
  }
  if (mode === 'end') {
    if (key === 'r' || key === 'R' || key === 'Enter') start(g.seed);
    return;
  }
  // play mode
  if (key === '?') { els.help.classList.add('show'); mode = 'help'; return; }
  if (key === 'Escape') { pendingDir = null; refreshHud(); return; }
  if (key === 'r' || key === 'R') {
    if (restartArmed) start(g.seed);
    else { restartArmed = true; els.mode.textContent = 'Press R again to abandon this climb and restart the seed.'; }
    return;
  }
  const lk = key.length === 1 ? key.toLowerCase() : key;
  if (pendingDir) {
    const dir = KEY_DIRS[lk] || KEY_DIRS[key];
    if (dir) {
      const type = pendingDir;
      pendingDir = null;
      act({ type, dx: dir[0], dy: dir[1] });
      ev.preventDefault();
    }
    return;
  }
  if (lk === 't') { pendingDir = 'throw'; refreshHud(); return; }
  if (lk === 'g') { pendingDir = 'snare'; refreshHud(); return; }
  if (lk === 'f') { act({ type: 'flare' }); return; }
  if (lk === 'p') { act({ type: 'potion' }); return; }
  if (lk === 'u') { act({ type: 'use' }); return; }
  if (key === '.' || key === ' ' || key === '5') { act({ type: 'wait' }); ev.preventDefault(); return; }
  const dir = KEY_DIRS[key] || KEY_DIRS[lk];
  if (dir) { act({ type: 'move', dx: dir[0], dy: dir[1] }); ev.preventDefault(); }
});

// Keys: cardinals on arrows/WASD/HJKL, diagonals on QEZC + numpad.
// Actions: T throw, G snare (grab), F flare, P potion, U use, . wait.

canvas.addEventListener('click', (ev) => {
  if (mode !== 'play' || !g) return;
  const rect = canvas.getBoundingClientRect();
  const vx = Math.floor((ev.clientX - rect.left) / (rect.width / VW));
  const vy = Math.floor((ev.clientY - rect.top) / (rect.height / VH));
  const [cx, cy] = camera();
  const x = cx + vx, y = cy + vy;
  const dx = Math.sign(x - g.player.x), dy = Math.sign(y - g.player.y);
  if (dx === 0 && dy === 0) { act({ type: 'wait' }); return; }
  if (Math.abs(x - g.player.x) <= 1 && Math.abs(y - g.player.y) <= 1) {
    if (pendingDir) { const type = pendingDir; pendingDir = null; act({ type, dx, dy }); }
    else act({ type: 'move', dx, dy });
  }
});

$('btn-throw').addEventListener('click', () => { pendingDir = 'throw'; refreshHud(); });
$('btn-snare').addEventListener('click', () => { pendingDir = 'snare'; refreshHud(); });
$('btn-flare').addEventListener('click', () => act({ type: 'flare' }));
$('btn-potion').addEventListener('click', () => act({ type: 'potion' }));
$('btn-use').addEventListener('click', () => act({ type: 'use' }));
$('btn-wait').addEventListener('click', () => act({ type: 'wait' }));
$('begin').addEventListener('click', () => start(els.seed.value.trim() || 'ALPINE'));
$('title-help').addEventListener('click', () => { els.help.classList.add('show'); mode = 'help'; });
$('help-close').addEventListener('click', () => { els.help.classList.remove('show'); mode = g && g.phase === 'play' ? 'play' : 'title'; });
$('seed-random').addEventListener('click', () => {
  seedCounter++;
  const words = ['ALPINE', 'SUMMIT', 'GLACIER', 'RIDGE', 'STORM', 'EMBER', 'FROST', 'ECHO', 'PINE', 'WIND'];
  els.seed.value = words[seedCounter % words.length] + '-' + (100 + ((seedCounter * 37) % 900));
  questPreview();
});
els.seed.addEventListener('input', questPreview);
$('again-same').addEventListener('click', () => start(g.seed));
$('again-new').addEventListener('click', () => {
  els.end.classList.remove('show');
  els.title.classList.add('show');
  mode = 'title';
  questPreview();
});

// flash decay loop (visual only)
function loop() {
  if (flashes.size && g) {
    for (const [k, v] of flashes) { if (v <= 1) flashes.delete(k); else flashes.set(k, v - 1); }
    draw();
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// boot: seed from URL (?seed=) or the title default
const urlSeed = new URLSearchParams(location.search).get('seed');
if (urlSeed) els.seed.value = urlSeed.slice(0, 24);
g = E.createGame(els.seed.value.trim() || 'ALPINE');
questPreview();
draw();
refreshHud();
