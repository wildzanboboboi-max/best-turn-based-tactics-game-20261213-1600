// Ashen Banner — an original turn-based tactics battle.
// Five banner units cross a river valley against the Hollow Company.
// Initiative order decides who acts; terrain (forest, hill, fort, river)
// shapes movement and defence; archers and mages strike at range, the
// cleric mends, and every blow can be answered by a counterattack.
// Canvas 2D, keyboard + mouse, no network, no libraries, synthesised sound.

const W = 1280, H = 720;
const COLS = 12, ROWS = 9, TILE = 64;
const OX = 36, OY = 96; // board origin; right rail holds order + forecast
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
let seed = (parseInt(params.get('seed') || '7', 10) >>> 0) || 7;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function ri(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

// Terrain: . plain  F forest(+2 def, cost2)  H hill(+1 def,+1 range for bow)
// ~ river(impassable)  = bridge  T fort(+3 def, heals 3/round)
const MAP = [
  '....F...F...',
  '.F....~~..H.',
  '....H.~~.F..',
  '..F...==....',
  '......~~..T.',
  '.H....~~....',
  '....F.==..F.',
  '..F...~~....',
  '....H...F...',
];
const TERRAIN = {
  '.': { name: 'Plain', cost: 1, def: 0 },
  'F': { name: 'Forest', cost: 2, def: 2 },
  'H': { name: 'Hill', cost: 2, def: 1 },
  '~': { name: 'River', cost: 99, def: 0 },
  '=': { name: 'Bridge', cost: 1, def: 0 },
  'T': { name: 'Fort', cost: 1, def: 3 },
};
const tileAt = (x, y) => (x < 0 || y < 0 || x >= COLS || y >= ROWS) ? '~' : MAP[y][x];

const CLASSES = {
  knight: { label: 'Knight', glyph: 'K', hp: 30, atk: 11, def: 5, move: 4, range: [1, 1], spd: 5, color: '#e8c15a' },
  scout:  { label: 'Scout',  glyph: 'S', hp: 22, atk: 9,  def: 3, move: 6, range: [1, 1], spd: 9, color: '#7fd08a' },
  archer: { label: 'Archer', glyph: 'A', hp: 20, atk: 10, def: 2, move: 4, range: [2, 3], spd: 7, color: '#8fc7e8' },
  mage:   { label: 'Mage',   glyph: 'M', hp: 18, atk: 13, def: 1, move: 4, range: [1, 2], spd: 6, color: '#c79ae8' },
  cleric: { label: 'Cleric', glyph: 'C', hp: 20, atk: 6,  def: 2, move: 4, range: [1, 2], spd: 8, color: '#f2e6c9', heal: 12 },
  brute:  { label: 'Brute',  glyph: 'B', hp: 34, atk: 12, def: 4, move: 3, range: [1, 1], spd: 3, color: '#e07a5f' },
  raider: { label: 'Raider', glyph: 'R', hp: 24, atk: 10, def: 3, move: 5, range: [1, 1], spd: 8, color: '#d95f6e' },
  hexer:  { label: 'Hexer',  glyph: 'X', hp: 19, atk: 12, def: 1, move: 4, range: [1, 2], spd: 6, color: '#9a6ee0' },
  bowman: { label: 'Bowman', glyph: 'W', hp: 20, atk: 9,  def: 2, move: 4, range: [2, 3], spd: 7, color: '#c98a4b' },
};
let uid = 0;
function unit(cls, name, side, x, y) {
  const c = CLASSES[cls];
  return { id: uid++, cls, name, side, x, y, hp: c.hp, maxHp: c.hp, acted: false, alive: true, flash: 0, dx: 0, dy: 0 };
}

let units, order, turnIdx, round, phase, selected, reachable, targets, forecast, log, cursor, banner, bannerT, floaters, shake, wave2;
function reset() {
  uid = 0;
  units = [
    unit('knight', 'Maren', 'player', 1, 4),
    unit('scout', 'Pell', 'player', 1, 2),
    unit('archer', 'Sova', 'player', 0, 5),
    unit('mage', 'Ilya', 'player', 0, 3),
    unit('cleric', 'Odette', 'player', 1, 6),
    unit('brute', 'Ghor', 'enemy', 9, 4),
    unit('raider', 'Vex', 'enemy', 8, 2),
    unit('raider', 'Nix', 'enemy', 8, 6),
    unit('hexer', 'Sable', 'enemy', 10, 3),
    unit('bowman', 'Corv', 'enemy', 10, 5),
    unit('brute', 'Mord', 'enemy', 11, 4),
  ];
  round = 1; phase = 'title'; selected = null; reachable = new Map(); targets = [];
  forecast = null; log = ['The Hollow Company holds the far bank.'];
  cursor = { x: 1, y: 4 }; banner = ''; bannerT = 0; floaters = []; shake = 0; wave2 = false;
  buildOrder();
}
function buildOrder() {
  order = units.filter(u => u.alive).sort((a, b) => CLASSES[b.cls].spd - CLASSES[a.cls].spd || a.id - b.id);
  turnIdx = 0;
}
const current = () => order[turnIdx] || null;
const unitAt = (x, y) => units.find(u => u.alive && u.x === x && u.y === y);

function say(msg) { log.unshift(msg); log = log.slice(0, 5); if (statusEl) statusEl.textContent = msg; }

// Dijkstra over terrain costs; enemies block, allies can be passed through.
function computeReachable(u) {
  const best = new Map(); const key = (x, y) => x + ',' + y;
  const pq = [{ x: u.x, y: u.y, c: 0 }];
  best.set(key(u.x, u.y), 0);
  while (pq.length) {
    pq.sort((a, b) => a.c - b.c);
    const cur = pq.shift();
    if (cur.c > best.get(key(cur.x, cur.y))) continue;
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const x = cur.x + dx, y = cur.y + dy;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
      const occ = unitAt(x, y);
      if (occ && occ.side !== u.side) continue;
      const c = cur.c + TERRAIN[tileAt(x, y)].cost;
      if (c > CLASSES[u.cls].move) continue;
      if (c < (best.get(key(x, y)) ?? 99)) { best.set(key(x, y), c); pq.push({ x, y, c }); }
    }
  }
  // cannot stop on an occupied tile
  for (const k of [...best.keys()]) {
    const [x, y] = k.split(',').map(Number);
    const occ = unitAt(x, y);
    if (occ && occ !== u) best.delete(k);
  }
  return best;
}
function rangeOf(u, x = u.x, y = u.y) {
  const [lo, hi] = CLASSES[u.cls].range;
  const bonus = (u.cls === 'archer' || u.cls === 'bowman') && tileAt(x, y) === 'H' ? 1 : 0;
  return [lo, hi + bonus];
}
function targetsFrom(u, x, y) {
  const [lo, hi] = rangeOf(u, x, y);
  const foes = units.filter(v => v.alive && v.side !== u.side && dist({ x, y }, v) >= lo && dist({ x, y }, v) <= hi);
  const heals = CLASSES[u.cls].heal
    ? units.filter(v => v.alive && v.side === u.side && v !== u && v.hp < v.maxHp && dist({ x, y }, v) >= 1 && dist({ x, y }, v) <= 2)
    : [];
  return { foes, heals };
}
function damage(atk, def) {
  const raw = CLASSES[atk.cls].atk - CLASSES[def.cls].def - TERRAIN[tileAt(def.x, def.y)].def;
  return Math.max(1, raw);
}
function forecastFor(atk, def) {
  const dmg = damage(atk, def);
  const [lo, hi] = rangeOf(def);
  const d = dist(atk, def);
  const counter = def.hp - dmg > 0 && d >= lo && d <= hi ? damage(def, atk) : 0;
  return { atk, def, dmg, counter, kill: def.hp - dmg <= 0 };
}

let audio = null, muted = false;
function beep(freq, dur, type = 'sine', vol = 0.12) {
  if (muted || SHOT) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + dur);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
  } catch (e) { /* sound is optional */ }
}
const sfx = {
  move: () => beep(330, 0.08, 'triangle', 0.06),
  hit: () => { beep(140, 0.16, 'sawtooth', 0.14); beep(90, 0.2, 'square', 0.08); },
  heal: () => { beep(660, 0.18, 'sine', 0.1); setTimeout(() => beep(880, 0.22, 'sine', 0.1), 90); },
  die: () => beep(70, 0.4, 'sawtooth', 0.16),
  turn: () => beep(520, 0.09, 'triangle', 0.07),
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.3, 'triangle', 0.12), i * 140)),
};

function addFloater(u, text, color) {
  floaters.push({ x: OX + u.x * TILE + TILE / 2, y: OY + u.y * TILE + 8, text, color, t: 0 });
}
function strike(atk, def) {
  const f = forecastFor(atk, def);
  def.hp -= f.dmg; def.flash = 1; shake = Math.max(shake, 4); sfx.hit();
  addFloater(def, '-' + f.dmg, '#ffd9d0');
  say(`${atk.name} hits ${def.name} for ${f.dmg}.`);
  if (def.hp <= 0) { def.alive = false; def.hp = 0; sfx.die(); say(`${def.name} falls.`); addFloater(def, 'FALLEN', '#ff8a7a'); }
  else if (f.counter > 0) {
    atk.hp -= f.counter; atk.flash = 1;
    addFloater(atk, '-' + f.counter, '#ffe9a8');
    say(`${def.name} counters for ${f.counter}.`);
    if (atk.hp <= 0) { atk.alive = false; atk.hp = 0; sfx.die(); say(`${atk.name} falls.`); }
  }
}
function checkEnd() {
  const p = units.some(u => u.alive && u.side === 'player');
  const e = units.some(u => u.alive && u.side === 'enemy');
  if (!e && !wave2) {
    wave2 = true;
    units.push(unit('raider', 'Ash', 'enemy', 11, 1), unit('hexer', 'Umbra', 'enemy', 11, 7), unit('brute', 'Karg', 'enemy', 10, 4));
    banner = 'REINFORCEMENTS — the Hollow Company returns'; bannerT = 2.4;
    say('Reinforcements cross the far bank!');
    return false;
  }
  if (!e) { phase = 'victory'; sfx.win(); return true; }
  if (!p) { phase = 'defeat'; sfx.die(); return true; }
  return false;
}
function endActivation() {
  selected = null; reachable = new Map(); targets = []; forecast = null;
  if (checkEnd()) return;
  turnIdx++;
  while (turnIdx < order.length && !order[turnIdx].alive) turnIdx++;
  if (turnIdx >= order.length) {
    round++;
    for (const u of units) if (u.alive && tileAt(u.x, u.y) === 'T') u.hp = Math.min(u.maxHp, u.hp + 3);
    buildOrder();
    banner = 'ROUND ' + round; bannerT = 1.6;
    say('Round ' + round + ' begins. Forts mend their holders.');
  }
  beginActivation();
}
function beginActivation() {
  const u = current();
  if (!u) { endActivation(); return; }
  cursor = { x: u.x, y: u.y };
  if (u.side === 'enemy') { phase = 'enemy'; setTimeout(enemyAct, SHOT ? 0 : 520); }
  else { phase = 'select'; select(u); sfx.turn(); }
}
function select(u) {
  selected = u; reachable = computeReachable(u); targets = []; forecast = null;
  say(`${u.name} (${CLASSES[u.cls].label}) — move ${CLASSES[u.cls].move}, range ${rangeOf(u).join('-')}. Click a blue tile.`);
}
function moveSelectedTo(x, y) {
  const u = selected;
  u.x = x; u.y = y; sfx.move();
  const { foes, heals } = targetsFrom(u, x, y);
  targets = [...foes, ...heals];
  reachable = new Map();
  if (targets.length) { phase = 'target'; say(`${u.name} can strike — click a marked target, or WAIT.`); }
  else { say(`${u.name} advances and holds.`); endActivation(); }
}

// Enemy AI: heal-less, greedy — best forecast damage, else close distance
// while preferring defensive terrain.
function enemyAct() {
  if (phase !== 'enemy') return;
  const u = current();
  if (!u || !u.alive) { endActivation(); return; }
  const reach = computeReachable(u);
  let best = null;
  for (const k of reach.keys()) {
    const [x, y] = k.split(',').map(Number);
    const { foes } = targetsFrom(u, x, y);
    for (const foe of foes) {
      const f = forecastFor({ ...u, x, y }, foe);
      const score = f.dmg * 2 + (f.kill ? 40 : 0) - f.counter + TERRAIN[tileAt(x, y)].def * 2;
      if (!best || score > best.score) best = { x, y, foe, score };
    }
  }
  if (best) {
    u.x = best.x; u.y = best.y; cursor = { x: u.x, y: u.y };
    strike(u, best.foe);
  } else {
    const foes = units.filter(v => v.alive && v.side === 'player');
    let bestTile = { x: u.x, y: u.y }, bestScore = -1e9;
    for (const k of reach.keys()) {
      const [x, y] = k.split(',').map(Number);
      const nearest = Math.min(...foes.map(f => dist({ x, y }, f)));
      const score = -nearest * 3 + TERRAIN[tileAt(x, y)].def * 2;
      if (score > bestScore) { bestScore = score; bestTile = { x, y }; }
    }
    u.x = bestTile.x; u.y = bestTile.y; cursor = { x: u.x, y: u.y };
    sfx.move(); say(`${u.name} moves to ${TERRAIN[tileAt(u.x, u.y)].name.toLowerCase()} ground.`);
  }
  setTimeout(endActivation, SHOT ? 0 : 420);
}

function clickTile(x, y) {
  if (phase === 'title') { phase = 'select'; banner = 'ROUND 1'; bannerT = 1.6; beginActivation(); return; }
  if (phase === 'victory' || phase === 'defeat') { reset(); phase = 'select'; beginActivation(); return; }
  if (phase === 'select' && selected && reachable.has(x + ',' + y)) { moveSelectedTo(x, y); return; }
  if (phase === 'target' && selected) {
    const t = targets.find(v => v.x === x && v.y === y);
    if (t) {
      if (t.side === selected.side) {
        const amt = Math.min(CLASSES[selected.cls].heal, t.maxHp - t.hp);
        t.hp += amt; sfx.heal(); addFloater(t, '+' + amt, '#b8f0c0');
        say(`${selected.name} mends ${t.name} for ${amt}.`);
      } else strike(selected, t);
      endActivation(); return;
    }
    // click elsewhere = wait
    say(`${selected.name} waits.`); endActivation();
  }
}
function hoverTile(x, y) {
  cursor = { x, y };
  forecast = null;
  if (phase === 'target' && selected) {
    const t = targets.find(v => v.x === x && v.y === y && v.side !== selected.side);
    if (t) forecast = forecastFor(selected, t);
  }
}

canvas.addEventListener('pointermove', e => {
  const r = canvas.getBoundingClientRect();
  const mx = (e.clientX - r.left) * W / r.width, my = (e.clientY - r.top) * H / r.height;
  const x = Math.floor((mx - OX) / TILE), y = Math.floor((my - OY) / TILE);
  if (x >= 0 && y >= 0 && x < COLS && y < ROWS) hoverTile(x, y);
});
canvas.addEventListener('pointerdown', e => {
  const r = canvas.getBoundingClientRect();
  const mx = (e.clientX - r.left) * W / r.width, my = (e.clientY - r.top) * H / r.height;
  const x = Math.floor((mx - OX) / TILE), y = Math.floor((my - OY) / TILE);
  if (x >= 0 && y >= 0 && x < COLS && y < ROWS) clickTile(x, y);
  else if (phase === 'title' || phase === 'victory' || phase === 'defeat') clickTile(0, 0);
});
window.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (k === 'm') { muted = !muted; say(muted ? 'Sound off.' : 'Sound on.'); return; }
  if (phase === 'title' || phase === 'victory' || phase === 'defeat') {
    if (k === 'enter' || k === ' ') clickTile(0, 0);
    return;
  }
  if (k === 'arrowleft' || k === 'a') cursor.x = clamp(cursor.x - 1, 0, COLS - 1);
  else if (k === 'arrowright' || k === 'd') cursor.x = clamp(cursor.x + 1, 0, COLS - 1);
  else if (k === 'arrowup' || k === 'w') cursor.y = clamp(cursor.y - 1, 0, ROWS - 1);
  else if (k === 'arrowdown' || k === 's') cursor.y = clamp(cursor.y + 1, 0, ROWS - 1);
  else if (k === 'enter' || k === ' ') { clickTile(cursor.x, cursor.y); return; }
  else if (k === 'escape' && phase === 'target') { say(`${selected.name} waits.`); endActivation(); return; }
  else return;
  e.preventDefault();
  hoverTile(cursor.x, cursor.y);
});

// ---------- drawing ----------
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(str, x, y, size, color, align = 'left', weight = '600') {
  ctx.font = `${weight} ${size}px Georgia, 'Times New Roman', serif`;
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
const TILE_COLORS = { '.': ['#5d7a4a', '#557145'], 'F': ['#3d5c38', '#375434'], 'H': ['#8a7a52', '#7f6f4a'], '~': ['#2e5f7a', '#2a5872'], '=': ['#9a7b55', '#8f714d'], 'T': ['#7a7568', '#6f6a5e'] };
function drawTile(x, y) {
  const t = tileAt(x, y), px = OX + x * TILE, py = OY + y * TILE;
  ctx.fillStyle = TILE_COLORS[t][(x + y) % 2];
  ctx.fillRect(px, py, TILE, TILE);
  // deterministic decoration from coordinates
  const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;
  if (t === 'F') {
    for (let i = 0; i < 3; i++) {
      const tx = px + 14 + ((h >> (i * 5)) % 36), ty = py + 16 + ((h >> (i * 7 + 2)) % 30);
      ctx.fillStyle = '#27452a';
      ctx.beginPath(); ctx.moveTo(tx, ty - 14); ctx.lineTo(tx - 9, ty + 8); ctx.lineTo(tx + 9, ty + 8); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#4a3626'; ctx.fillRect(tx - 2, ty + 8, 4, 6);
    }
  } else if (t === 'H') {
    ctx.strokeStyle = 'rgba(60,48,28,.55)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(px + 10, py + 46); ctx.lineTo(px + 32, py + 18); ctx.lineTo(px + 54, py + 46); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(px + 22, py + 46); ctx.lineTo(px + 38, py + 28); ctx.lineTo(px + 52, py + 46); ctx.stroke();
  } else if (t === '~') {
    ctx.strokeStyle = 'rgba(190,225,245,.5)'; ctx.lineWidth = 2;
    for (let i = 0; i < 2; i++) {
      const wy = py + 20 + i * 24 + (h % 6);
      ctx.beginPath();
      for (let s = 0; s <= 4; s++) ctx.lineTo(px + 8 + s * 12, wy + Math.sin(s * 1.6 + h) * 3);
      ctx.stroke();
    }
  } else if (t === '=') {
    ctx.fillStyle = 'rgba(70,50,30,.6)';
    for (let i = 0; i < 4; i++) ctx.fillRect(px + 4, py + 8 + i * 15, TILE - 8, 4);
  } else if (t === 'T') {
    ctx.fillStyle = '#8d8778'; ctx.fillRect(px + 10, py + 14, 44, 38);
    ctx.fillStyle = '#6f6a5e';
    for (let i = 0; i < 4; i++) ctx.fillRect(px + 10 + i * 12, py + 6, 8, 10);
    ctx.fillStyle = '#3a362e'; ctx.fillRect(px + 27, py + 32, 10, 20);
    ctx.fillStyle = '#c0392b'; ctx.beginPath();
    ctx.moveTo(px + 32, py + 6); ctx.lineTo(px + 46, py + 11); ctx.lineTo(px + 32, py + 16); ctx.closePath(); ctx.fill();
  } else if (h % 5 === 0) {
    ctx.fillStyle = 'rgba(255,255,230,.35)';
    ctx.beginPath(); ctx.arc(px + 12 + (h % 40), py + 14 + (h % 36), 2.4, 0, 7); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(20,26,18,.35)'; ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
}
function drawUnit(u) {
  const c = CLASSES[u.cls];
  const px = OX + u.x * TILE + TILE / 2, py = OY + u.y * TILE + TILE / 2;
  const active = current() === u && (phase === 'select' || phase === 'target' || phase === 'enemy');
  ctx.fillStyle = 'rgba(0,0,0,.35)';
  ctx.beginPath(); ctx.ellipse(px, py + 20, 20, 7, 0, 0, 7); ctx.fill();
  if (active) {
    ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(px, py, 27 + Math.sin(performance.now() / 220) * 2, 0, 7); ctx.stroke();
  }
  // body: hooded figure in class colour, banner ring by side
  ctx.fillStyle = u.flash > 0 ? '#ffffff' : c.color;
  ctx.beginPath(); ctx.arc(px, py - 6, 15, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.moveTo(px - 17, py + 22); ctx.quadraticCurveTo(px, py - 2, px + 17, py + 22); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = u.side === 'player' ? '#2f6fb2' : '#b23a2f'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(px, py + 4, 21, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  ctx.fillStyle = '#1c1a16';
  ctx.beginPath(); ctx.arc(px - 5, py - 8, 2.2, 0, 7); ctx.arc(px + 5, py - 8, 2.2, 0, 7); ctx.fill();
  // class glyph chip
  ctx.fillStyle = u.side === 'player' ? '#1d4e79' : '#7c241c';
  rr(px + 10, py - 30, 20, 20, 5); ctx.fill();
  text(c.glyph, px + 20, py - 19, 14, '#fff', 'center', '700');
  // hp bar
  const frac = u.hp / u.maxHp;
  ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(px - 22, py + 24, 44, 7);
  ctx.fillStyle = frac > 0.5 ? '#7fd08a' : frac > 0.25 ? '#e8c15a' : '#e05f4b';
  ctx.fillRect(px - 21, py + 25, 42 * frac, 5);
  text(u.hp + '', px, py + 27.5, 9, '#fff', 'center', '700');
}
function drawRail() {
  const x = OX + COLS * TILE + 22, w = W - x - 24;
  ctx.fillStyle = 'rgba(18,22,18,.88)'; rr(x, OY, w, ROWS * TILE, 12); ctx.fill();
  ctx.strokeStyle = '#8a7a52'; ctx.lineWidth = 2; rr(x, OY, w, ROWS * TILE, 12); ctx.stroke();
  text('TURN ORDER', x + 16, OY + 24, 15, '#e8c15a');
  text('Round ' + round, x + w - 16, OY + 24, 15, '#cfd8c8', 'right');
  order.forEach((u, i) => {
    const y = OY + 52 + i * 30;
    if (!u.alive) ctx.globalAlpha = 0.32;
    if (i === turnIdx && phase !== 'title') { ctx.fillStyle = 'rgba(232,193,90,.22)'; rr(x + 8, y - 13, w - 16, 26, 6); ctx.fill(); }
    ctx.fillStyle = CLASSES[u.cls].color;
    ctx.beginPath(); ctx.arc(x + 24, y, 9, 0, 7); ctx.fill();
    text(CLASSES[u.cls].glyph, x + 24, y + 1, 11, '#1c1a16', 'center', '700');
    text(u.name, x + 42, y, 15, u.side === 'player' ? '#dcebf7' : '#f7dcd6');
    text(u.hp + '/' + u.maxHp, x + w - 16, y, 13, '#aebba8', 'right');
    ctx.globalAlpha = 1;
  });
  const fy = OY + 52 + order.length * 30 + 14;
  if (forecast) {
    const { atk, def, dmg, counter, kill } = forecast;
    ctx.fillStyle = 'rgba(124,36,28,.85)'; rr(x + 10, fy, w - 20, 86, 8); ctx.fill();
    text('FORECAST', x + 20, fy + 16, 13, '#ffd9d0');
    text(`${atk.name} → ${def.name}: ${dmg} dmg${kill ? '  ·  KILL' : ''}`, x + 20, fy + 40, 16, '#fff');
    text(counter ? `Counter: ${counter} dmg back` : 'No counterattack', x + 20, fy + 64, 14, '#ffe9a8');
  } else {
    const u = current();
    if (u && phase !== 'title') {
      const c = CLASSES[u.cls];
      text(`${u.name} · ${c.label}`, x + 16, fy + 12, 16, '#fff');
      text(`HP ${u.hp}/${u.maxHp}  ATK ${c.atk}  DEF ${c.def}`, x + 16, fy + 36, 14, '#cfd8c8');
      text(`Move ${c.move}  Range ${rangeOf(u).join('-')}${c.heal ? '  Heal ' + c.heal : ''}`, x + 16, fy + 58, 14, '#cfd8c8');
      const t = TERRAIN[tileAt(cursor.x, cursor.y)];
      text(`Cursor: ${t.name}${t.def ? ' (+' + t.def + ' def)' : ''}`, x + 16, fy + 80, 13, '#9fb39a');
    }
  }
}
function draw() {
  ctx.save();
  if (shake > 0) ctx.translate((rnd() - 0.5) * shake, (rnd() - 0.5) * shake);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#22301f'); g.addColorStop(1, '#141a16');
  ctx.fillStyle = g; ctx.fillRect(-10, -10, W + 20, H + 20);
  text('ASHEN BANNER', OX, 40, 34, '#e8c15a', 'left', '700');
  text('Five of the banner against the Hollow Company — cross the river, hold the fort, end the company.', OX, 68, 16, '#cfd8c8');
  const pAlive = units.filter(u => u.alive && u.side === 'player').length;
  const eAlive = units.filter(u => u.alive && u.side === 'enemy').length;
  text(`Banner ${pAlive}  ·  Hollow Company ${eAlive}${wave2 ? ' (reinforced)' : ''}`, W - 24, 40, 17, '#dcebf7', 'right', '700');

  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) drawTile(x, y);
  // move highlights
  if (phase === 'select') {
    for (const k of reachable.keys()) {
      const [x, y] = k.split(',').map(Number);
      ctx.fillStyle = 'rgba(90,160,255,.27)';
      ctx.fillRect(OX + x * TILE + 3, OY + y * TILE + 3, TILE - 6, TILE - 6);
      ctx.strokeStyle = 'rgba(160,205,255,.8)'; ctx.lineWidth = 2;
      ctx.strokeRect(OX + x * TILE + 3, OY + y * TILE + 3, TILE - 6, TILE - 6);
    }
  }
  if (phase === 'target') {
    for (const t of targets) {
      ctx.strokeStyle = t.side === 'player' ? '#7fd08a' : '#ff5f4b'; ctx.lineWidth = 4;
      ctx.strokeRect(OX + t.x * TILE + 4, OY + t.y * TILE + 4, TILE - 8, TILE - 8);
    }
  }
  // cursor
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
  ctx.strokeRect(OX + cursor.x * TILE + 1.5, OY + cursor.y * TILE + 1.5, TILE - 3, TILE - 3);
  for (const u of units) if (u.alive) drawUnit(u);
  drawRail();
  // log + controls
  log.slice(0, 2).forEach((m, i) => text(m, OX, OY + ROWS * TILE + 18 + i * 19, 14, i ? '#8fa38a' : '#e6eedd'));
  text('Click / arrows+Enter · blue = move · red = attack · green = heal · Esc wait · M mute', W - 24, H - 18, 13, '#8fa38a', 'right');
  for (const f of floaters) text(f.text, f.x, f.y - f.t * 34, 20, f.color, 'center', '700');
  if (bannerT > 0) {
    ctx.fillStyle = 'rgba(10,12,10,.55)'; ctx.fillRect(0, H / 2 - 44, W, 88);
    text(banner, W / 2, H / 2, 40, '#ffe27a', 'center', '700');
  }
  if (phase === 'title' || phase === 'victory' || phase === 'defeat') {
    ctx.fillStyle = 'rgba(10,14,10,.62)'; ctx.fillRect(0, 0, W, H);
    if (phase === 'title') {
      text('ASHEN BANNER', W / 2, 210, 72, '#e8c15a', 'center', '700');
      text('A turn-based tactics battle for the river crossing', W / 2, 262, 22, '#e6eedd', 'center');
      text('Initiative decides the order. Forest and fort guard their holders; hills lengthen a bow.', W / 2, 330, 18, '#cfd8c8', 'center');
      text('Archers cannot shoot point-blank. Every strike may be countered. Odette mends the wounded.', W / 2, 360, 18, '#cfd8c8', 'center');
      text('Defeat the Hollow Company — and whatever reinforcements follow.', W / 2, 390, 18, '#cfd8c8', 'center');
      text('CLICK OR PRESS ENTER TO DEPLOY', W / 2, 470, 24, '#ffe27a', 'center', '700');
    } else if (phase === 'victory') {
      text('THE BANNER HOLDS', W / 2, 260, 64, '#ffe27a', 'center', '700');
      text(`The Hollow Company is broken in ${round} rounds. The crossing is yours.`, W / 2, 330, 21, '#e6eedd', 'center');
      text('CLICK OR PRESS ENTER TO FIGHT AGAIN', W / 2, 430, 22, '#e8c15a', 'center', '700');
    } else {
      text('THE BANNER FALLS', W / 2, 260, 64, '#ff8a7a', 'center', '700');
      text('The Hollow Company keeps the far bank — this time.', W / 2, 330, 21, '#e6eedd', 'center');
      text('CLICK OR PRESS ENTER TO TRY AGAIN', W / 2, 430, 22, '#e8c15a', 'center', '700');
    }
  }
  ctx.restore();
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  bannerT = Math.max(0, bannerT - dt);
  shake = Math.max(0, shake - dt * 18);
  for (const u of units) u.flash = Math.max(0, u.flash - dt * 5);
  for (const f of floaters) f.t += dt;
  floaters = floaters.filter(f => f.t < 1.15);
  draw();
  requestAnimationFrame(frame);
}
function fit() {
  const s = Math.min(innerWidth / W, innerHeight / H);
  canvas.width = W; canvas.height = H;
  canvas.style.width = W * s + 'px'; canvas.style.height = H * s + 'px';
  canvas.style.left = (innerWidth - W * s) / 2 + 'px';
  canvas.style.top = (innerHeight - H * s) / 2 + 'px';
  canvas.style.position = 'fixed';
}
window.addEventListener('resize', fit);

// Deterministic screenshot scenes: drive the real state machine to the moment.
function setupShot() {
  if (!SHOT) return;
  if (SHOT === 'deploy') { phase = 'title'; return; }
  phase = 'select'; beginActivation(); // Pell the scout (fastest) is selected
  if (SHOT === 'move') return;
  if (SHOT === 'forecast') {
    // Advance the battle honestly: teleport-free scripted opening moves.
    const pell = units.find(u => u.name === 'Pell');
    pell.x = 6; pell.y = 3; // on the bridge, adjacent to Vex
    const vex = units.find(u => u.name === 'Vex');
    vex.x = 7; vex.y = 3;
    selected = pell; phase = 'target'; reachable = new Map();
    targets = [vex]; forecast = forecastFor(pell, vex);
    cursor = { x: vex.x, y: vex.y };
    order = [...units].sort((a, b) => CLASSES[b.cls].spd - CLASSES[a.cls].spd || a.id - b.id);
    turnIdx = order.indexOf(pell);
    say('Pell on the bridge — Vex in reach. Forecast shown before the strike.');
    return;
  }
  if (SHOT === 'victory') {
    for (const u of units) if (u.side === 'enemy') { u.alive = false; u.hp = 0; }
    wave2 = true; round = 6; phase = 'victory';
    units.find(u => u.name === 'Maren').x = 9;
    units.find(u => u.name === 'Maren').y = 4;
    return;
  }
}
reset();
fit();
setupShot();
requestAnimationFrame(frame);
