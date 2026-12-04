'use strict';
/* =====================================================================
 *  LASERZ — core engine: simulation, AI, rendering
 * ===================================================================== */

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[(Math.random() * arr.length) | 0];
const d2 = (ax, ay, bx, by) => { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; };
const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; };

const CFG = {
  PR: 16, SPEED: 250, ACCEL: 14,
  PLAYER_BEAM_R: 8,                                     // real players' lasers are thicker: this much extra hit radius (px) on bodies, half on heads. Bots don't get it
  DASH_SPEED: 980, DASH_TIME: 0.14, DASH_CD: 2.2,
  JUMP_V: 560, GRAVITY: 1500, AIR_CONTROL: 0.3,     // big jump: ~105 px (2.6 m) high, ~0.75 s in the air
  FIRE_INT: 0.17, RAPID_INT: 0.085, DMG: 25,
  HEAT_SHOT: 13, HEAT_COOL: 50, OVERHEAT_COOL: 62, HEAT_DELAY: 0.28,
  CHARGE_TIME: 0.85, CHARGE_HEAT: 32, SUPER_CD: 4,   // super charge: hold to charge, 4 s cooldown after firing
  SPLASH_R: 110, SPLASH_DMG: 0.5,                     // super charge splash: radius (px) and share of the hit's damage (half at the centre, a quarter at the edge)
  RESPAWN: 3, SPAWN_PROT: 1.6, REGEN_DELAY: 3.5, REGEN_RATE: 32,
  BEAM_LEN: 1700, PAD_RESPAWN: 14, OVERSHIELD: 50,
  POWER_DUR: { rapid: 8, rico: 10, haste: 8 },
};

const TEAM_COLORS = ['#27e8ff', '#ff2d6f'];
const TEAM_NAMES = ['BLUE', 'RED'];
const FFA_COLORS = ['#27e8ff', '#ff2d6f', '#b6ff3b', '#ffb627', '#b56bff', '#ff6b3d', '#3dffb0', '#ffe93d', '#ff5ce1', '#5c8bff', '#ff9d9d', '#9dfff0'];
const BOT_NAMES = ['VIPER', 'NOVA', 'GLITCH', 'ZERO', 'PHANTOM', 'BLAZE', 'RAZOR', 'ECHO', 'KRYPT', 'VOLT', 'HEX', 'ORBIT', 'PULSE', 'SPECTRE', 'JINX', 'NYX', 'RIFT', 'CIPHER', 'FLUX', 'ONYX', 'SABLE', 'TALON', 'WRAITH', 'QUASAR'];
const POWERS = {
  rapid: { label: 'RAPID', color: '#ffb627', glyph: 'R' },
  shield: { label: 'OVERSHIELD', color: '#7cf8ff', glyph: 'S' },
  rico: { label: 'RICOCHET', color: '#b6ff3b', glyph: 'B' },
  haste: { label: 'HASTE', color: '#ff5ce1', glyph: 'H' },
};
/* Arena Tag bot skill. Bots aim like real players (see AIMBOT_LEVELS below): react = how far (in seconds) their
   crosshair trails a moving target, spread = how much each shot strays (radians), head = share of shots at the head,
   wobble = aim drift while tracking, recoil = extra spread per follow-up shot (they fire full auto, so it's small).
   reaction = delay before the first shot at a new target, turn = turn speed. */
const DIFF = {
  rookie:  { recoil: 0.15, react: 0.45, spread: 0.045, head: 0.04, wobble: 0.025, reaction: 0.6,  turn: 5,  dash: 0.12, heatLimit: 65, charge: 0.04, strafe: 0.5 },
  veteran: { recoil: 0.15, react: 0.34, spread: 0.03,  head: 0.1,  wobble: 0.015, reaction: 0.4,  turn: 8,  dash: 0.3,  heatLimit: 78, charge: 0.12, strafe: 0.8 },
  elite:   { recoil: 0.15, react: 0.26, spread: 0.021, head: 0.18, wobble: 0.01,  reaction: 0.28, turn: 11, dash: 0.5,  heatLimit: 86, charge: 0.2,  strafe: 1 },
  insane:  { recoil: 0.15, react: 0.19, spread: 0.015, head: 0.25, wobble: 0.006, reaction: 0.18, turn: 15, dash: 0.7,  heatLimit: 90, charge: 0.28, strafe: 1 },
};
const MODES = {
  tdm:  { name: 'TEAM TAG', limit: 50, teams: true },
  ffa:  { name: 'FREE-FOR-ALL', limit: 20, teams: false },
  zone: { name: 'ZONE CONTROL', limit: 120, teams: true },
};

/* Weapons, the same in every mode. Guns have magazines; the knife never runs out but swings once every 0.5 s.
   dmg: per shot to the body (headshots double it). The crystal rifle fires a burst of `burst` shots per click,
   `burstGap` seconds apart, each straying by `spread` (radians); it unlocks after `unlockTags` career tags. */
const WEAPONS = {
  rifle:   { name: 'VK-47 RIFLE',  short: 'VK-47',    mag: 24, reload: 2.0, interval: 0.15, dmg: 25 },
  pistol:  { name: 'P9 PISTOL',    short: 'P9',       mag: 24, reload: 1.2, interval: 0.18, dmg: 25 },
  crystal: { name: 'PRISM CRYSTAL RIFLE', short: 'PRISM', mag: 50, reload: 2.4, interval: 0.34, dmg: 20, burst: 5, burstGap: 0.04, spread: 0.02, unlockTags: 40 },
  // INFERNO minigun (unlocks at 750 tags): 10 bullets per click, 25 damage each.
  // Its super charge fires `superBeams` fire beams at once from the crosshair (fanning out `superFan` radians apart)
  // that ricochet off walls, floor and ceiling up to `bounces` times until they hit someone, including you:
  // hit yourself and you're burned (slowed to `burnSlow` x for `burnTime` s).
  minigun: { name: 'INFERNO MINIGUN', short: 'INFERNO', mag: 120, reload: 3.2, interval: 0.5, dmg: 25, burst: 10, burstGap: 0.03, spread: 0.035, unlockTags: 750,
    superBeams: 5, superFan: 0.03, superDmg: 1, bounces: 7, burnSlow: 0.5, burnTime: 5 },
};
const KNIFE = { name: 'KNIFE', dmg: 50, interval: 0.5, reach: 30, arc: 0.8, speed: 1.15 };

/* Weapon skins, picked per weapon (rifle, pistol, knife) on the setup screen. They unlock at `unlockTags` career tags.
   VOID: black faceted metal with glowing purple edges. A super charge fired from a VOID gun opens a void where it
   lands: for `time` seconds it sucks enemies within `radius` px toward its centre (up to `pull` px/s) and deals `dps`
   damage per second to them. (40 px is about 1 m, so 800 px is 20 m; the arenas are about 60 x 40 m.) */
const SKINS = { void: {
  name: 'VOID', unlockTags: 100, radius: 800, pull: 660, dps: 80, time: 1.8,
  // VOID guns (VK-47 and P9): a `mag`-round magazine, and every click fires a burst of `burst` shots
  gun: { mag: 35, burst: 4, burstGap: 0.045, spread: 0.018, interval: { rifle: 0.3, pistol: 0.33 } },
  // VOID knife = the VOID KATANA. No normal slashes; its VOID SLASH is its ammo: `charges` uses, one per press of the
  // super charge key (C), at most one every `cd` seconds, then a `reload` s refill. Each use sends `cuts` void cuts at
  // once across the whole map, `fan` radians apart, crossing in an X. Every enemy on the map takes `dmg`; anyone within
  // `band` px of a cut line takes `lineDmg` instead (it doesn't stack). Walls are untouched.
  // `windup`: seconds of the draw (pull the katana back to the hip while void energy charges, then a fast draw-slash)
  // before the cuts release
  slash: { dmg: 20, lineDmg: 70, band: 120, cd: 1.25, charges: 4, reload: 3, cuts: 2, fan: 0.16, windup: 0.3 },
  // the katana also blocks laser shots that come at you within `arc` radians of where you face, while it's out
  block: { arc: 1.1 },
  // VOID pistol: press super charge (C) with the pistol out: every enemy within `radius` px (800 px = 20 m) is pinned
  // by crushing gravity for `time` seconds: no moving, jumping or dashing (they can still aim and shoot).
  gravity: { radius: 800, time: 4, cd: 3 },
  // VOID VK-47: the cooldown of its super charge (the void)
  rifleCd: 3,
} };
const SKIN_SLOTS = ['rifle', 'pistol', 'knife'];
function cleanSkins(o) { const out = {}; for (const k of SKIN_SLOTS) out[k] = o && o[k] === 'void' ? 'void' : ''; return out; }
const skinOf = (p, w) => (p.skins && p.skins[w]) || '';

/* Version 2 — LONE WOLF: one player against waves of aimbot bots. */
MODES.survival = { name: 'LONE WOLF', limit: 0, teams: true, solo: true };
MODES.rush = { name: 'BOT RUSH', limit: 0, teams: true, solo: true };
const RUSH = { TIME: 30, BOTS_ALIVE: 3, RESPAWN_BOT: 0.8, PLAYER_RESPAWN: 1.2 };
const SURV = {
  PLAYER_HP: 100, BOT_HP: 150,
  BODY_DMG: 25, HEAD_DMG: 50, HEAD_R: 7,        // head = the core of the operator (radius in px)
  BOT_MAG: 3, BOT_RELOAD: 4,
  LIVES: 3,                   // you get 3 lives in Lone Wolf and Bot Rush
  RESPAWN: 2,                 // Lone Wolf: seconds until you're back after losing a life
  WAVE_BREAK: 4, MAX_BOTS: 8,
};
/* Aimbot levels (Lone Wolf and Bot Rush). NOOB is for learning the game, PRO is a fair fight, ELITE is for experts.
   Bots aim like real players: their crosshair trails you by their reaction time (react, seconds), so they shoot
   where you were a moment ago, and every shot has some spread (radians), which grows on long bursts, while the
   bot is moving and right after it gets hit.
   lock: seconds a bot needs a clear line on you before it fires · fireInt: seconds between its shots
   head: share of shots aimed at the head · lockBreak: chance a dash or jump shakes off a bot that is locking on
   dodge: how often a bot dodges when hit · wobble: how much its aim drifts while tracking (radians) */
const AIMBOT_LEVELS = {
  noob:  { name: 'NOOB',  lock: 1.0,  fireInt: 0.7,  head: 0.05, react: 0.4,  spread: 0.042, lockBreak: 0.8, dodge: 0.1, wobble: 0.05 },
  pro:   { name: 'PRO',   lock: 0.6,  fireInt: 0.5,  head: 0.15, react: 0.27, spread: 0.026, lockBreak: 0.5, dodge: 0.3, wobble: 0.025 },
  elite: { name: 'ELITE', lock: 0.45, fireInt: 0.4,  head: 0.25, react: 0.18, spread: 0.016, lockBreak: 0.3, dodge: 0.5, wobble: 0.012 },
};
/* Bots scale with the real players' loadouts (the strongest one in the match decides):
   tier 0: standard guns · tier 1: someone has the crystal rifle · tier 2: someone has a VOID weapon or the minigun.
   Each tier multiplies the bots' aim settings (smaller spread / reaction / lock-on / time between shots = stronger,
   smaller lockBreak = harder to shake off), adds to their headshot chance and multiplies their health. */
const BOT_BOOST = [
  { spread: 1, react: 1, lock: 1, fireInt: 1, lockBreak: 1, head: 0, hp: 1 },
  { spread: 0.8, react: 0.8, lock: 0.85, fireInt: 0.9, lockBreak: 0.8, head: 0.05, hp: 1.15, label: 'CRYSTAL RIFLE DETECTED' },
  { spread: 0.5, react: 0.55, lock: 0.65, fireInt: 0.7, lockBreak: 0.4, head: 0.15, hp: 1.6, label: 'VOID / INFERNO WEAPONS DETECTED' },
];
function loadoutTier(p) {
  if (p.skins && SKIN_SLOTS.some(w => p.skins[w] === 'void')) return 2;
  if (p.weapon === 'minigun') return 2;
  return p.weapon === 'crystal' ? 1 : 0;
}
// the tier for this match: worked out when it starts and whenever someone joins or leaves online
function refreshBotTier() {
  G.botTier = G.players.filter(p => !p.isBot && !p.left).reduce((t, p) => Math.max(t, loadoutTier(p)), 0);
  return G.botTier;
}
const botBoost = () => BOT_BOOST[G.botTier || 0];
const boostCache = new Map();
function boosted(base) {
  const t = G.botTier || 0;
  if (!t) return base;
  const key = (base.name || base.react + '|' + base.spread) + '#' + t;
  let c = boostCache.get(key);
  if (!c) {
    const B = BOT_BOOST[t];
    c = Object.assign({}, base, { spread: base.spread * B.spread, react: base.react * B.react, head: Math.min(0.6, (base.head || 0) + B.head) });
    if (base.lock != null) Object.assign(c, { lock: base.lock * B.lock, fireInt: base.fireInt * B.fireInt, lockBreak: base.lockBreak * B.lockBreak });
    if (base.reaction != null) c.reaction = base.reaction * B.react;
    boostCache.set(key, c);
  }
  return c;
}
const aimLevel = () => boosted(AIMBOT_LEVELS[G.cfg && G.cfg.aimLevel] || AIMBOT_LEVELS.pro);
/* Online, with 2 or more real players in the match: VOID ability cooldowns are this many times longer */
const VOID_ONLINE_CD = 3;
const voidCdMult = () => (G.net && G.players.filter(p => !p.isBot && !p.left).length >= 2 ? VOID_ONLINE_CD : 1);
// "solo" rules (aimbots, magazines, headshots) apply to Lone Wolf and Bot Rush
const isSurvival = () => !!G.cfg && (G.cfg.mode === 'survival' || G.cfg.mode === 'rush');
const isWaves = () => !!G.cfg && G.cfg.mode === 'survival';
const isRush = () => !!G.cfg && G.cfg.mode === 'rush';

/* First-person geometry (in world px; 40 px ≈ 1 m). */
const V3 = {
  EYE: 60, GUN_Z: 46, BODY_TOP: 62, HEAD_Z: 69, HEAD_R: 7.5, BODY_AIM: 34,
  CEIL: 200, WALL_H: 150, BORDER_H: 190, PITCH_MAX: 1.25,
};

/* ---------------------------- input ---------------------------- */
const Input = { keys: {}, mx: innerWidth / 2, my: innerHeight / 2, lmb: false, rmb: false, charge: false, dash: false, jump: false, reload: false, slot: null, lookX: 0, lookY: 0, sens: 0.0025 };

/* ---------------------------- geometry ---------------------------- */
function rayRect(ox, oy, dx, dy, r) {
  let tmin = -Infinity, tmax = Infinity, nx = 0, ny = 0;
  if (Math.abs(dx) < 1e-9) { if (ox < r.x || ox > r.x + r.w) return null; }
  else {
    let t1 = (r.x - ox) / dx, t2 = (r.x + r.w - ox) / dx, n = -1;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; n = 1; }
    if (t1 > tmin) { tmin = t1; nx = n; ny = 0; }
    if (t2 < tmax) tmax = t2;
  }
  if (Math.abs(dy) < 1e-9) { if (oy < r.y || oy > r.y + r.h) return null; }
  else {
    let t1 = (r.y - oy) / dy, t2 = (r.y + r.h - oy) / dy, n = -1;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; n = 1; }
    if (t1 > tmin) { tmin = t1; nx = 0; ny = n; }
    if (t2 < tmax) tmax = t2;
  }
  if (tmax < tmin || tmax < 0 || tmin < 1e-4) return null;
  return { t: tmin, nx, ny };
}
function rayCircle(ox, oy, dx, dy, cx, cy, r) {
  const fx = ox - cx, fy = oy - cy;
  const b = fx * dx + fy * dy, c = fx * fx + fy * fy - r * r;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  let t = -b - s;
  if (t < 0) t = -b + s;
  return t < 0 ? -1 : t;
}
function segBlocked(ax, ay, bx, by, pad) {
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
  if (len < 1e-6) return false;
  const ux = dx / len, uy = dy / len;
  for (const w of G.walls) {
    const r = pad ? { x: w.x - pad, y: w.y - pad, w: w.w + pad * 2, h: w.h + pad * 2 } : w;
    if (ax > r.x && ax < r.x + r.w && ay > r.y && ay < r.y + r.h) return true;
    const h = rayRect(ax, ay, ux, uy, r);
    if (h && h.t < len) return true;
  }
  return false;
}
function pointInWall(x, y, pad) {
  for (const w of G.walls) if (x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad) return true;
  return false;
}
/* Pits (Warzone craters). pad > 0 grows the hole (for bots keeping clear), pad < 0 shrinks it
   so you only fall when your centre is properly over the edge. */
function pitAt(x, y, pad) {
  for (const q of G.pits) if (x > q.x - pad && x < q.x + q.w + pad && y > q.y - pad && y < q.y + q.h + pad) return q;
  return null;
}
// like segBlocked, but pits count as obstacles too (used for bot paths)
function segBlockedNav(ax, ay, bx, by, pad) {
  if (segBlocked(ax, ay, bx, by, pad)) return true;
  if (!G.pits.length) return false;
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
  if (len < 1e-6) return false;
  const ux = dx / len, uy = dy / len;
  for (const q of G.pits) {
    const r = { x: q.x - pad, y: q.y - pad, w: q.w + pad * 2, h: q.h + pad * 2 };
    if (ax > r.x && ax < r.x + r.w && ay > r.y && ay < r.y + r.h) return true;
    const h = rayRect(ax, ay, ux, uy, r);
    if (h && h.t < len) return true;
  }
  return false;
}

/* ---------------------------- pathfinding grid ---------------------------- */
const Nav = {
  CS: 40, cols: 0, rows: 0, blocked: null,
  build() {
    this.cols = Math.ceil(G.map.W / this.CS); this.rows = Math.ceil(G.map.H / this.CS);
    this.blocked = new Uint8Array(this.cols * this.rows);
    for (let j = 0; j < this.rows; j++)
      for (let i = 0; i < this.cols; i++)
        this.blocked[j * this.cols + i] = pointInWall((i + 0.5) * this.CS, (j + 0.5) * this.CS, CFG.PR + 6) || pitAt((i + 0.5) * this.CS, (j + 0.5) * this.CS, CFG.PR + 10) ? 1 : 0;
  },
  cellOf(x, y) { return [clamp((x / this.CS) | 0, 0, this.cols - 1), clamp((y / this.CS) | 0, 0, this.rows - 1)]; },
  nearestFree(i, j) {
    if (!this.blocked[j * this.cols + i]) return [i, j];
    for (let r = 1; r < 8; r++)
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          const ni = i + di, nj = j + dj;
          if (ni >= 0 && nj >= 0 && ni < this.cols && nj < this.rows && !this.blocked[nj * this.cols + ni]) return [ni, nj];
        }
    return [i, j];
  },
  find(sx, sy, tx, ty) {
    const C = this.cols, R = this.rows, CS = this.CS;
    let [si, sj] = this.nearestFree(...this.cellOf(sx, sy));
    let [ti, tj] = this.nearestFree(...this.cellOf(tx, ty));
    const start = sj * C + si, goal = tj * C + ti;
    if (start === goal) return [{ x: tx, y: ty }];
    const N = C * R;
    const g = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const heap = [];
    const h = (i, j) => { const dx = Math.abs(i - ti), dy = Math.abs(j - tj); return (dx + dy) + (1.4142 - 2) * Math.min(dx, dy); };
    const push = (n, f) => { heap.push([f, n]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
    g[start] = 0; push(start, h(si, sj));
    let iter = 0;
    while (heap.length && iter++ < 4000) {
      const [, cur] = pop();
      if (cur === goal) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const ci = cur % C, cj = (cur / C) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= C || nj >= R) continue;
        const n = nj * C + ni;
        if (this.blocked[n] || closed[n]) continue;
        if (di && dj && (this.blocked[cj * C + ni] || this.blocked[nj * C + ci])) continue;
        const ng = g[cur] + (di && dj ? 1.4142 : 1);
        if (ng < g[n]) { g[n] = ng; came[n] = cur; push(n, ng + h(ni, nj)); }
      }
    }
    if (came[goal] === -1) return null;
    const path = [];
    for (let n = goal; n !== start && n !== -1; n = came[n]) path.push({ x: (n % C + 0.5) * CS, y: (((n / C) | 0) + 0.5) * CS });
    path.reverse();
    path[path.length - 1] = { x: tx, y: ty };
    return path;
  },
};

/* ---------------------------- game state ---------------------------- */
const G = {
  pits: [],
  state: 'idle', attract: false, cfg: null, map: null, walls: [], players: [], beams: [], parts: [], texts: [], pads: [], voids: [], slashes: [], gravs: [],
  time: 0, timeLeft: 0, teamScore: [0, 0], human: null, cam: { x: 1200, y: 800, zoom: 1, shake: 0, follow: null, followT: 0 },
  hitmarker: 0, hitmarkerKill: false, dmgInd: [], slowmo: 0, countdown: 0, firstBlood: false, zoneOwner: -1, zoneContested: false,
  lastKillerOfHuman: null, matchTime: 0, view: 'fps', settings: { shake: true, bloom: true, fps: false, headGlow: true }, listeners: {},
};
G.on = (ev, fn) => { (G.listeners[ev] = G.listeners[ev] || []).push(fn); };
G.emit = (ev, ...a) => { (G.listeners[ev] || []).forEach(fn => fn(...a)); };

function isEnemy(a, b) { return a !== b && (G.cfg.mode === 'ffa' || a.team !== b.team); }

function makePlayer(name, team, color, isBot, diff) {
  return {
    id: G.players.length, name, team, color, isBot, diff: DIFF[diff] || DIFF.veteran,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: CFG.PR, angle: 0,
    hp: 100, maxHp: 100, overshield: 0, alive: false, respawnT: 0, spawnProt: 0,
    ammo: 0, mag: 0, reloadT: 0, headshots: 0, weapon: 'rifle', slot: 'gun', wantSlot: null, superCd: 0, swingT: 0,
    heat: 0, overheated: false, fireCd: 0, charge: 0, charging: false, dashCd: 0, dashT: 0,
    power: { rapid: 0, rico: 0, haste: 0 }, lastHurt: -99, lastFired: -99, recoil: 0, hurtFlash: 0,
    input: { x: 0, y: 0 }, pitch: 0, wantFire: false, wantJump: false, wantCharge: false, wantDash: false,
    tags: 0, deaths: 0, assists: 0, shots: 0, hitsLanded: 0, streak: 0, bestStreak: 0, zoneTime: 0,
    multiCount: 0, multiT: 0, damagers: new Map(), lastKiller: null,
    ai: isBot ? { thinkT: Math.random() * 0.3, target: null, reaction: 0, path: null, pathT: 0, goal: null, strafe: 1, strafeT: 0, noise: 0, noiseT: 0, lastSeen: null, lastSeenT: -99, wantChargeT: 0, chargeHold: 0, role: Math.random(), stuckT: 0, lx: 0, ly: 0 } : null,
  };
}

function startMatch(cfg, attract) {
  G.matchId = (G.matchId || 0) + 1;
  G.cfg = cfg; G.attract = !!attract;
  G.map = buildMap(cfg.map);
  G.walls = G.map.walls;
  G.pits = G.map.pits;
  Nav.build();
  G.players = []; G.beams = []; G.parts = []; G.texts = []; G.dmgInd = []; G.voids = []; G.slashes = []; G.gravs = [];
  G.pads = G.map.pads.map((p, i) => ({ x: p.x, y: p.y, type: pick(Object.keys(POWERS)), active: i % 2 === 0 || Math.random() < 0.5, t: rand(4, 10), bob: Math.random() * TAU }));
  G.teamScore = [0, 0]; G.time = 0; G.matchTime = 0; G.firstBlood = false; G.zoneOwner = -1; G.zoneContested = false;
  G.timeLeft = cfg.minutes * 60; G.slowmo = 0; G.hitmarker = 0; G.lastKillerOfHuman = null;
  const mode = MODES[cfg.mode];
  G.limit = mode.limit;
  G.net = cfg.net ? { role: cfg.net.role, events: [] } : null;
  G.byId = null;
  if (cfg.mode === 'survival' || cfg.mode === 'rush') { startSurvival(cfg); return; }
  if (cfg.net) { startOnline(cfg); return; }
  const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5);
  const total = cfg.players;
  G.human = null;
  for (let i = 0; i < total; i++) {
    const isHuman = !attract && i === 0;
    const team = mode.teams ? (i % 2) : i;
    const color = mode.teams ? TEAM_COLORS[team] : FFA_COLORS[i % FFA_COLORS.length];
    const p = makePlayer(isHuman ? cfg.callsign : names[i % names.length], team, color, !isHuman, cfg.diff);
    p.weapon = isHuman ? (cfg.weapon || 'rifle') : botWeapon(i);
    if (isHuman) p.skins = cleanSkins(cfg.skins);
    G.players.push(p);
    if (isHuman) G.human = p;
  }
  refreshBotTier();
  for (const p of G.players) spawnPlayer(p, true);
  G.cam.follow = G.human || G.players[0];
  G.cam.x = G.cam.follow.x; G.cam.y = G.cam.follow.y;
  G.state = attract ? 'playing' : 'countdown';
  G.countdown = attract ? 0 : 3;
  G.emit('start');
}

/* Online: everyone builds the same players in the same order from the host's roster. */
function startOnline(cfg) {
  const { roster, me, role } = cfg.net;
  roster.forEach((r, i) => {
    const p = makePlayer(r.name, r.team, r.color, r.kind === 'bot', cfg.diff);
    p.weapon = WEAPONS[r.weapon] ? r.weapon : 'rifle';
    p.skins = cleanSkins(r.skins);
    p.id = i; p.pid = r.pid; p.gid = r.gid;
    if (role === 'host' && r.kind === 'remote') { p.remote = true; p.ai = null; }
    if (role === 'guest' && i !== me) { p.puppet = true; p.ai = null; }
    G.players.push(p);
  });
  G.byId = G.players.slice();
  G.human = G.players[me];
  refreshBotTier();
  for (const p of G.players) spawnPlayer(p, true);
  // guests wait for the host's first snapshot to learn where everyone spawned
  if (role === 'guest') for (const p of G.players) p.spawnCount = 0;
  G.cam.follow = G.human; G.cam.x = G.human.x; G.cam.y = G.human.y;
  G.state = 'countdown'; G.countdown = 3;
  G.emit('start');
}

function startSurvival(cfg) {
  G.wave = 0; G.waveBreak = 1.5; G.botsLeft = 0; G.bestWave = 0;
  G.rushPending = [];
  if (cfg.mode === 'rush') { G.timeLeft = RUSH.TIME; G.waveBreak = 0; }
  G.lives = SURV.LIVES; G.outOfLives = false;
  const h = makePlayer(cfg.callsign, 0, TEAM_COLORS[0], false);
  h.weapon = cfg.weapon || 'pistol';
  h.skins = cleanSkins(cfg.skins);
  h.maxHp = SURV.PLAYER_HP;
  G.players.push(h); G.human = h;
  refreshBotTier();
  spawnPlayer(h, true);
  G.cam.follow = h; G.cam.x = h.x; G.cam.y = h.y;
  G.state = 'countdown'; G.countdown = 3;
  G.emit('start');
}
function survivalSpawnPoint() {
  const h = G.human;
  for (let tries = 0; tries < 200; tries++) {
    const i = (Math.random() * Nav.cols) | 0, j = (Math.random() * Nav.rows) | 0;
    if (Nav.blocked[j * Nav.cols + i]) continue;
    const x = (i + 0.5) * Nav.CS, y = (j + 0.5) * Nav.CS;
    const far = tries > 150 ? 500 : 900;
    if (d2(x, y, h.x, h.y) < far * far) continue;
    if (G.players.some(o => o.alive && d2(x, y, o.x, o.y) < 60 * 60)) continue;
    return { x, y };
  }
  return pick(G.map.spawns[1]);
}
function spawnAimbot(name) {
  const b = makePlayer(name, 1, TEAM_COLORS[1], true, 'insane');
  b.id = G.nextId = (G.nextId || 100) + 1;
  b.maxHp = SURV.BOT_HP; b.mag = SURV.BOT_MAG;
  G.players.push(b);
  spawnPlayer(b, true);
  const pt = survivalSpawnPoint();
  b.x = pt.x; b.y = pt.y; b.spawnProt = 1;
  b.ai.lock = 0;
  ring(b.x, b.y, b.color, 70, 0.6, 3); sparks(b.x, b.y, b.color, 16, 240);
  return b;
}
/* Bot Rush: keep RUSH.BOTS_ALIVE aimbots in the arena; tag as many as you can in 30 s. */
function updateRush(dt) {
  if (G.state !== 'playing') return;
  G.timeLeft -= dt;
  if (G.timeLeft <= 0) { G.timeLeft = 0; endMatch(); return; }
  const h = G.human;
  // forget bots that were tagged a while ago
  G.players = G.players.filter(p => p === h || p.alive || G.time - p.diedAt < 1);
  const alive = G.players.filter(p => p.isBot && p.alive).length;
  G.rushPending = G.rushPending.filter(t => t > G.time);
  for (let i = alive + G.rushPending.length; i < RUSH.BOTS_ALIVE; i++) G.rushPending.push(G.time + (G.matchTime < 0.5 ? 0 : RUSH.RESPAWN_BOT));
  G.rushPending.sort((a, b) => a - b);
  while (G.rushPending.length && G.rushPending[0] <= G.time + 1e-6) { G.rushPending.shift(); spawnAimbot(pick(BOT_NAMES)); }
  G.botsLeft = G.players.filter(p => p.isBot && p.alive).length;
  respawnSolo(dt);
}
// Lone Wolf / Bot Rush: you're back after a short wait while you still have lives
function respawnSolo(dt) {
  const h = G.human;
  if (h.alive || G.lives <= 0) return;
  h.respawnT -= dt;
  if (h.respawnT <= 0) { spawnPlayer(h, false); G.emit('respawn', G.lives); }
}

function startWave() {
  G.wave++;
  G.players = G.players.filter(p => p === G.human);
  const n = Math.min(1 + G.wave, SURV.MAX_BOTS);
  const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5);
  for (let i = 0; i < n; i++) spawnAimbot(names[i % names.length]);
  G.botsLeft = n;
  G.emit('wave', G.wave, n);
}
function updateSurvival(dt) {
  if (G.state !== 'playing') return;
  respawnSolo(dt);
  if (G.waveBreak > 0) {
    G.waveBreak -= dt;
    if (G.waveBreak <= 0) startWave();
    return;
  }
  G.botsLeft = G.players.filter(p => p.isBot && p.alive).length;
  if (G.botsLeft === 0 && G.human.alive) {
    G.waveBreak = SURV.WAVE_BREAK;
    const h = G.human;
    h.hp = h.maxHp; h.ammo = h.mag; h.reloadT = 0;
    ring(h.x, h.y, '#b6ff3b', 80, 0.6, 3);
    G.emit('waveClear', G.wave);
  }
}

function spawnPoints(p) {
  if (G.cfg.mode === 'ffa') return G.map.spawns[0].concat(G.map.spawns[1]);
  return G.map.spawns[p.team];
}
function spawnPlayer(p, initial) {
  const pts = spawnPoints(p);
  let best = pts[0], bestScore = -Infinity;
  const used = new Set();
  if (initial) for (const o of G.players) if (o.alive) used.add(o.spawnKey);
  pts.forEach((s, idx) => {
    let minD = Infinity;
    for (const o of G.players) if (o.alive && isEnemy(p, o)) minD = Math.min(minD, d2(s.x, s.y, o.x, o.y));
    let score = (minD === Infinity ? 1e9 : minD) + Math.random() * 40000;
    if (used.has(idx)) score -= 1e12;
    if (score > bestScore) { bestScore = score; best = s; p.spawnKey = idx; }
  });
  p.x = best.x + rand(-6, 6); p.y = best.y + rand(-6, 6);
  p.spawnCount = (p.spawnCount || 0) + 1;
  p.mag = gunStats(p).mag; p.slot = 'gun'; p.superCd = 0; p.swingT = 0;
  p.slashAmmo = SKINS.void.slash.charges; p.slashReloadT = 0; p.slashWindT = 0;
  if (p.isBot) p.maxHp = Math.round((isSurvival() ? SURV.BOT_HP : 100) * botBoost().hp);   // tougher bots against strong loadouts
  p.vx = p.vy = 0; p.z = p.vz = 0; p.falling = false; p.hp = p.maxHp; p.ammo = p.mag; p.reloadT = 0; p.overshield = 0; p.alive = true; p.spawnProt = initial ? 0 : CFG.SPAWN_PROT;
  p.heat = 0; p.overheated = false; p.charge = 0; p.charging = false; p.dashCd = 0; p.dashT = 0;
  p.power = { rapid: 0, rico: 0, haste: 0 }; p.damagers.clear(); p.streak = 0;
  const cx = G.map.W / 2;
  p.angle = p.x < cx ? 0 : Math.PI;
  if (G.cfg.mode === 'ffa') p.angle = Math.atan2(G.map.H / 2 - p.y, cx - p.x);
  if (p.ai) { p.ai.path = null; p.ai.target = null; p.ai.goal = null; }
  if (!initial) { ring(p.x, p.y, p.color, 60, 0.5); sparks(p.x, p.y, p.color, 14, 220); }
}

/* ---------------------------- effects ---------------------------- */
// z is the height above the floor, used by the first-person renderer (top-down ignores it)
function sparks(x, y, color, n, speed, life = 0.5, z = 40) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, s = speed * (0.3 + Math.random());
    G.parts.push({ k: 's', x, y, z, vx: Math.cos(a) * s, vy: Math.sin(a) * s, vz: rand(-0.4, 1) * speed * 0.6, life: life * rand(0.5, 1), max: life, size: rand(1.5, 3), color });
  }
}
function ring(x, y, color, radius, life = 0.4, width = 3, z = 24) { G.parts.push({ k: 'r', x, y, z, life, max: life, radius, color, width }); }
function glowPuff(x, y, color, size, life = 0.3, z = 40) { G.parts.push({ k: 'g', x, y, z, life, max: life, size, color }); }
function floatText(x, y, text, color, size = 14) { G.texts.push({ x, y, text, color, size, life: 0.9, max: 0.9 }); }
function shake(amount) { if (G.settings.shake) G.cam.shake = Math.min(24, G.cam.shake + amount); }
function audioFor(x, y) {
  const f = G.cam.follow || { x: G.cam.x, y: G.cam.y };
  const d = Math.hypot(x - f.x, y - f.y);
  let pan = clamp((x - G.cam.x) / 900, -1, 1);
  if (G.view === 'fps' && G.human && !G.attract) {
    // pan relative to where the player is looking
    const rel = Math.atan2(y - G.human.y, x - G.human.x) - G.human.angle;
    pan = clamp(Math.sin(rel), -1, 1) * clamp(d / 200, 0, 1);
  }
  return { v: clamp(1 - d / 1500, 0, 1) * (G.attract ? 0.3 : 1), pan };
}

/* ---------------------------- lasers ---------------------------- */
// Top-down: a beam is a headshot when it passes through the operator's core.
function isHead(ox, oy, dx, dy, p, thick = 0) { return Math.abs((p.x - ox) * dy - (p.y - oy) * dx) <= SURV.HEAD_R + thick * 0.5; }

// First person: beams also travel vertically. z = z0 + k * t, where t is distance along the floor.
// Operators are a body cylinder (floor to BODY_TOP) with a head sphere on top.
// thick: extra beam radius (a real player's thicker laser): widens the body by that much and the head by half
function hitPlayer3D(ox, oy, dx, dy, zs, k, p, thick = 0) {
  let best = null;
  zs -= p.z || 0; // work in the target's frame so jumping lifts the whole hitbox
  // head sphere
  const fx = ox - p.x, fy = oy - p.y, fz = zs - V3.HEAD_Z;
  const hr = V3.HEAD_R + thick * 0.5;
  const A = 1 + k * k, B = 2 * (fx * dx + fy * dy + fz * k), C = fx * fx + fy * fy + fz * fz - hr * hr;
  let disc = B * B - 4 * A * C;
  if (disc >= 0) {
    const s = Math.sqrt(disc);
    let t = (-B - s) / (2 * A);
    if (t < 0) t = (-B + s) / (2 * A);
    if (t >= 0) best = { t, head: true };
  }
  // body cylinder
  const br = p.r + thick, top = V3.BODY_TOP + thick, bot = -thick;
  const b = fx * dx + fy * dy, c = fx * fx + fy * fy - br * br;
  disc = b * b - c;
  if (disc >= 0) {
    const s = Math.sqrt(disc), tIn = -b - s, tOut = -b + s;
    if (tOut >= 0) {
      const t0 = Math.max(0, tIn), z0 = zs + k * t0;
      let t = -1;
      if (z0 >= bot && z0 <= top) t = t0;
      else if (z0 > top && k < 0) { const tc = (top - zs) / k; if (tc >= t0 && tc <= tOut) t = tc; }
      else if (z0 < bot && k > 0) { const tc = (bot - zs) / k; if (tc >= t0 && tc <= tOut) t = tc; }
      if (t >= 0 && (!best || t < best.t)) best = { t, head: false };
    }
  }
  return best;
}

// opts: maxBounce / len override the bounce limit and range; hitSelf lets the beam hit its own shooter after a bounce;
// bounceFloor makes it bounce off the floor and ceiling too instead of stopping there
function traceBeam(shooter, ox, oy, ang, pierce, rico, vert, opts = {}) {
  let dx = Math.cos(ang), dy = Math.sin(ang);
  let remaining = opts.len || CFG.BEAM_LEN, bounces = 0;
  const maxBounce = opts.maxBounce != null ? opts.maxBounce : rico ? 4 : 3;
  const segs = [], hits = [], hitSet = new Set(), bouncePts = [];
  const thick = shooter && !shooter.isBot ? CFG.PLAYER_BEAM_R : 0;   // real players shoot thicker lasers
  let k = vert ? vert.k : 0;
  let zs = vert ? vert.z : 40;
  const seg = (ex, ey, t) => segs.push([ox, oy, ex, ey, zs, zs + k * t]);
  for (let iter = 0; iter < Math.max(8, maxBounce + 2); iter++) {
    let best = remaining, bn = null, bw = null, floor = false;
    if (vert && k) {
      // the beam dies when it reaches the floor or flies out of the arena
      const tEnd = k < 0 ? -zs / k : (V3.CEIL - zs) / k;
      if (tEnd < best) { best = tEnd; floor = true; }
    }
    for (const w of G.walls) {
      const h = rayRect(ox, oy, dx, dy, w);
      if (h && h.t < best) { best = h.t; bn = h; bw = w; floor = false; }
    }
    let nearestP = null, nearestT = best, nearestHead = false;
    for (const p of G.players) {
      const self = opts.hitSelf && p === shooter && bounces > 0;
      if (!p.alive || hitSet.has(p) || !(isEnemy(shooter, p) || self)) continue;
      let t, head;
      if (vert) { const r = hitPlayer3D(ox, oy, dx, dy, zs, k, p, thick); if (!r) continue; t = r.t; head = r.head; }
      else { t = rayCircle(ox, oy, dx, dy, p.x, p.y, p.r + 1 + thick); head = isHead(ox, oy, dx, dy, p, thick); }
      if (t < 0 || t >= best) continue;
      if (pierce) { hitSet.add(p); hits.push({ p, x: ox + dx * t, y: oy + dy * t, z: zs + k * t, bounces, head }); }
      else if (t < nearestT) { nearestT = t; nearestP = p; nearestHead = head; }
    }
    if (nearestP) {
      const ex = ox + dx * nearestT, ey = oy + dy * nearestT;
      seg(ex, ey, nearestT);
      hits.push({ p: nearestP, x: ex, y: ey, z: zs + k * nearestT, bounces, head: nearestHead });
      return { segs, hits, bouncePts, end: { x: ex, y: ey, z: zs + k * nearestT, hitPlayer: true } };
    }
    const ex = ox + dx * best, ey = oy + dy * best, ez = zs + k * best;
    seg(ex, ey, best);
    if (floor && opts.bounceFloor && bounces < maxBounce) {
      k = -k; ox = ex; oy = ey; zs = clamp(ez, 0.5, V3.CEIL - 0.5);
      remaining -= best; bounces++;
      bouncePts.push({ x: ex, y: ey, z: ez });
      if (remaining < 10) break;
      continue;
    }
    if (bn && (bw.mirror || rico) && bounces < maxBounce) {
      if (bn.nx) dx = -dx; else dy = -dy;
      ox = ex + bn.nx * 0.6; oy = ey + bn.ny * 0.6; zs = ez;
      remaining -= best; bounces++;
      bouncePts.push({ x: ex, y: ey, z: ez, mirror: bw.mirror });
      if (remaining < 10) break;
      continue;
    }
    return { segs, hits, bouncePts, end: { x: ex, y: ey, z: ez, floor, nx: bn ? bn.nx : 0, ny: bn ? bn.ny : 0 } };
  }
  const last = segs[segs.length - 1];
  return { segs, hits, bouncePts, end: { x: last[2], y: last[3], z: last[5] } };
}

// vertical aim for a shot in first person (null in top-down)
// first person = shots travel in 3D. Each player's own camera decides; a bot follows its target's.
function usesFp(p) {
  if (G.attract) return false;
  if (p.isBot) return !!(p.ai && p.ai.target && p.ai.target.fp);
  return !!p.fp;
}
function beamVert(p) {
  if (!usesFp(p)) return null;
  if (!p.isBot) return { z: V3.EYE + p.z, k: Math.tan(p.pitch || 0) };
  const t = p.ai && p.ai.target;
  const gz = V3.GUN_Z + p.z;
  if (!t || !t.alive) return { z: gz, k: 0 };
  const dist = Math.max(30, Math.hypot(t.x - p.x, t.y - p.y));
  // bots aim where their crosshair is (it trails a jump too) and their shots spread up and down as well
  const az = p.ai.az != null ? p.ai.az : t.z;
  const aimZ = (p.aimHead ? V3.HEAD_Z : V3.BODY_AIM) + az + randn() * (p.shotSpread || 0) * 0.6 * dist;
  return { z: gz, k: (aimZ - gz) / dist };
}

// opts.ricochet: an INFERNO super charge beam: flat, doesn't pierce, bounces until it hits someone (you included)
function fireBeam(p, charged, chargeAmt, angOverride, opts = {}) {
  const ang = angOverride == null ? p.angle : angOverride;
  const vert = beamVert(p);   // INFERNO ricochets leave along your crosshair too, then bounce off anything
  // super charge bounces off every wall (like the Ricochet power-up), not only mirrors
  const res = opts.ricochet
    ? traceBeam(p, p.x, p.y, ang, false, true, vert, { maxBounce: WEAPONS.minigun.bounces, len: 6000, hitSelf: true, bounceFloor: true })
    : traceBeam(p, p.x, p.y, ang, charged, p.power.rico > 0 || charged, vert);
  // hit by your own INFERNO ricochet: no damage, but you're burned (slowed)
  res.hits = res.hits.filter(h => {
    if (h.p !== p) return true;
    burnSelf(p, h.x, h.y, h.z);
    return false;
  });
  // a VOID KATANA held toward the shot blocks it: no damage, and the shot is deflected off the blade
  res.hits = res.hits.filter(h => {
    if (!katanaBlocks(h.p, p.x, p.y)) return true;
    blockFx(h.p, h.x, h.y, h.z);
    netEvent({ k: 'block', v: h.p.id, x: Math.round(h.x), y: Math.round(h.y), z: Math.round(h.z || 40) });
    return false;
  });
  const muzzle = p.r + 12;
  const s0 = res.segs[0];
  const l0 = Math.hypot(s0[2] - s0[0], s0[3] - s0[1]);
  if (l0 > muzzle) { s0[0] += Math.cos(ang) * muzzle; s0[1] += Math.sin(ang) * muzzle; }
  p.shots++; p.lastFired = G.time; p.recoil = 1;
  if (res.hits.length) p.hitsLanded++;
  beamFx(p, res, charged, chargeAmt);
  if (G.net) {
    const r1 = v => Math.round(v * 10) / 10;
    netEvent({
      k: 'beam', s: p.id, c: charged ? 1 : 0, ca: chargeAmt,
      segs: res.segs.map(sg => sg.map(r1)),
      bp: res.bouncePts.map(q => [r1(q.x), r1(q.y), r1(q.z)]),
      end: { x: r1(res.end.x), y: r1(res.end.y), z: r1(res.end.z || 40), hp: res.end.hitPlayer ? 1 : 0 },
      hits: res.hits.map(h => [h.p.id, r1(h.x), r1(h.y), r1(h.z || 40), h.head ? 1 : 0]),
    });
  }
  const surv = isSurvival();
  for (const h of res.hits) {
    // headshots do double damage in every mode
    const head = h.head;
    // super charge: 35-100 to the body in Arena Tag, 25-75 in Lone Wolf / Bot Rush (aimbots have 150 HP); doubled on the head
    const base = (charged ? (surv ? 25 + 50 * chargeAmt : 35 + 65 * chargeAmt) : (gunStats(p).dmg || CFG.DMG)) * (opts.ricochet ? WEAPONS.minigun.superDmg : 1);
    const dmg = head ? base * 2 : base;
    damage(h.p, dmg, p, { charged, bounces: h.bounces, fromX: p.x, fromY: p.y, head });
  }
  // VOID skin: the super charge opens a void where it lands (on the first operator it hits, else where it ends)
  if (charged && skinOf(p, p.weapon) === 'void') {
    const at = res.hits[0] || res.end;
    openVoid(p, at.x, at.y, at.z || 40);
  }
  // super charge splash: enemies standing close to someone it hits take some damage too, but splash never tags anyone out
  if (charged) {
    const direct = new Set(res.hits.map(h => h.p));
    const base = surv ? 25 + 50 * chargeAmt : 35 + 65 * chargeAmt;
    for (const h of res.hits) {
      for (const o of G.players) {
        if (direct.has(o) || !o.alive || !isEnemy(p, o)) continue;
        const d = Math.hypot(o.x - h.x, o.y - h.y);
        if (d > CFG.SPLASH_R || Math.abs((o.z || 0) - (h.p.z || 0)) > 70) continue;
        direct.add(o);   // one splash per shot
        const amt = base * CFG.SPLASH_DMG * (1 - 0.5 * d / CFG.SPLASH_R);
        damage(o, amt, p, { charged: true, splash: true, fromX: h.x, fromY: h.y });
      }
    }
  }
}

// Visuals and sound for a shot. Online guests replay this from the host's events.
function beamFx(p, res, charged, chargeAmt) {
  const s0 = res.segs[0];
  const inferno = p.weapon === 'minigun' && p.slot !== 'knife';
  const color = inferno ? (charged ? '#ff5a1f' : '#ffb020') : p.color;   // INFERNO shots burn orange
  // real players' lasers look thicker too (they also hit a wider area, see traceBeam)
  const width = (charged ? 4 + chargeAmt * 6 : 2.4) * (p.isBot ? 1 : 1.7) * (inferno && charged ? 0.6 : 1);   // five at once: thinner each
  if (inferno) {
    // embers trailing along the beam (lots on the super charges), and a burst of flame at every bounce
    for (const sg of res.segs) {
      const L = Math.hypot(sg[2] - sg[0], sg[3] - sg[1]), step = charged ? 120 : 240;
      for (let d = step * Math.random(); d < L; d += step) {
        const f = d / L;
        sparks(sg[0] + (sg[2] - sg[0]) * f, sg[1] + (sg[3] - sg[1]) * f, Math.random() < 0.5 ? '#ff7a1a' : '#ffd25a', charged ? 2 : 1, 90, 0.45, sg[4] + (sg[5] - sg[4]) * f);
      }
    }
    for (const b of res.bouncePts) { glowPuff(b.x, b.y, '#ff6a00', 34, 0.25, b.z); sparks(b.x, b.y, '#ffd25a', 5, 200, 0.3, b.z); }
  }
  G.beams.push({ segs: res.segs, color, width, life: charged ? 0.4 : 0.14, max: charged ? 0.4 : 0.14, charged, shooter: p });
  // in first person your own muzzle flash is drawn on the weapon model instead
  if (!(p === G.human && G.view === 'fps' && !G.attract)) glowPuff(s0[0], s0[1], color, charged ? 60 : 30, 0.12, s0[4]);
  for (const b of res.bouncePts) { glowPuff(b.x, b.y, '#ffffff', 26, 0.2, b.z); sparks(b.x, b.y, color, 4, 160, 0.25, b.z); }
  if (!res.end.hitPlayer) { sparks(res.end.x, res.end.y, color, charged ? 12 : 5, 200, 0.3, res.end.z); glowPuff(res.end.x, res.end.y, color, charged ? 40 : 18, 0.15, res.end.z); }
  p.recoil = 1;
  const a = audioFor(p.x, p.y);
  if (charged) { Sound.sfx.charged(a.v, a.pan); if (p === G.cam.follow) shake(6 + chargeAmt * 6); }
  else Sound.sfx.shoot(a.v * (p === G.cam.follow ? 1 : 0.55) * (p.weapon === 'crystal' ? 0.7 : 1), a.pan, (p.weapon === 'pistol' ? 1.25 : p.weapon === 'crystal' ? 1.6 : 0.92) * (p === G.cam.follow ? 1 : 0.95 + (p.id % 5) * 0.03));
  for (const h of res.hits) {
    const head = h.head;
    sparks(h.x, h.y, head ? '#ffe93d' : h.p.color, charged || head ? 18 : 9, 260, 0.4, h.z);
    sparks(h.x, h.y, '#ffffff', 4, 180, 0.2, h.z);
    if (head) ring(h.x, h.y, '#ffe93d', 26, 0.25, 2, h.z);
    if (charged) { ring(h.x, h.y, color, CFG.SPLASH_R, 0.35, 3, h.z); glowPuff(h.x, h.y, color, 50, 0.2, h.z); }
  }
}

// online: the host queues events for its guests (no-op otherwise)
function netEvent(e) { if (G.net && G.net.role === 'host') G.net.events.push(e); }
function playerById(id) { return G.byId ? G.byId[id] : G.players.find(p => p.id === id); }

function damage(v, amount, by, info) {
  if (!v.alive || v.spawnProt > 0) return;
  let dmg = amount;
  if (v.overshield > 0) { const a = Math.min(v.overshield, dmg); v.overshield -= a; dmg -= a; }
  // splash damage can't finish anyone: it leaves at least 1 HP
  if (info.splash) {
    const room = Math.max(0, v.hp - 1);
    if (dmg > room) { amount -= dmg - room; dmg = room; }
    if (amount <= 0) return;
  }
  v.hp -= dmg;
  v.lastHurt = G.time; v.hurtFlash = 1;
  v.damagers.set(by, G.time);
  if (info.head && by) by.headshots++;
  damageFx(v, by, amount, info, v.hp <= 0);
  netEvent({ k: 'dmg', v: v.id, by: by ? by.id : -1, amt: Math.round(amount), head: info.head ? 1 : 0, ch: info.charged ? 1 : 0, fx: Math.round(info.fromX), fy: Math.round(info.fromY), l: v.hp <= 0 ? 1 : 0 });
  if (v.ai && by) { v.ai.target = v.ai.target && v.ai.target.alive ? v.ai.target : by; v.ai.reaction = Math.min(v.ai.reaction, 0.15); }
  if (v.hp <= 0) tagOut(v, by, info);
}

function damageFx(v, by, amount, info, lethal) {
  v.hurtFlash = 1;
  const a = audioFor(v.x, v.y);
  if (v === G.human) {
    Sound.sfx.hurt(); shake(info.head ? 9 : 5);
    if (info.head) floatText(v.x, v.y - 30, 'HEADSHOT -' + Math.round(amount), '#ff2d6f', 15);
    G.dmgInd.push({ ang: Math.atan2(info.fromY - v.y, info.fromX - v.x), t: 1 });
    G.emit('hurt');
  } else Sound.sfx.hit(a.v * 0.7, a.pan);
  if (by === G.human) {
    G.hitmarker = 0.22; G.hitmarkerKill = lethal; G.hitmarkerHead = !!info.head; Sound.sfx.hitmark();
    if (info.head) { Sound.sfx.headshot(); floatText(v.x + rand(-10, 10), v.y - 30, 'HEADSHOT ' + Math.round(amount), '#ffe93d', 17); }
    else floatText(v.x + rand(-10, 10), v.y - 26, '-' + Math.round(amount), info.charged ? '#ffb627' : '#ffffff', info.charged ? 18 : 14);
  }
}

// explosion + sounds when someone is tagged out
function tagFx(v, by) {
  ring(v.x, v.y, v.color, 90, 0.5, 4); ring(v.x, v.y, '#ffffff', 50, 0.3, 2);
  sparks(v.x, v.y, v.color, 40, 420, 0.8); sparks(v.x, v.y, '#ffffff', 12, 300, 0.4);
  glowPuff(v.x, v.y, v.color, 140, 0.4);
  const a = audioFor(v.x, v.y);
  if (v === G.cam.follow || by === G.cam.follow) shake(10);
  if (by === G.human) Sound.sfx.tag();
  else if (by && v !== G.human) Sound.sfx.tagFar(a.v, a.pan);
  if (v === G.human) { Sound.sfx.tagged(); Sound.chargeStop(); G.lastKillerOfHuman = by; }
}

function tagOut(v, by, info) {
  v.alive = false; v.hp = 0; v.respawnT = CFG.RESPAWN; v.deaths++; v.charging = false; v.charge = 0;
  const lostStreak = v.streak;
  v.streak = 0; v.lastKiller = by;
  tagFx(v, by);
  const tags = [];
  if (by) {
    by.tags++; by.streak++; by.bestStreak = Math.max(by.bestStreak, by.streak);
    if (G.time - by.multiT < 3.5) by.multiCount++; else by.multiCount = 1;
    by.multiT = G.time;
    if (G.cfg.mode === 'tdm') G.teamScore[by.team]++;
    for (const [p, t] of v.damagers) if (p !== by && G.time - t < 5 && isEnemy(p, v)) p.assists++;
    if (info.fell) tags.push('PIT PUSH');
    if (info.knife) tags.push('KNIFED');
    if (info.voidHit) tags.push(info.slash ? 'SLICED' : 'VOIDED');
    if (info.bounces > 0) tags.push('BANK SHOT');
    if (Math.hypot(v.x - by.x, v.y - by.y) > 850) tags.push('LONG SHOT');
    if (by.lastKiller === v) { tags.push('REVENGE'); by.lastKiller = null; }
    if (lostStreak >= 5) tags.push('SHUTDOWN');
    if (!G.firstBlood) { G.firstBlood = true; tags.unshift('FIRST TAG'); }
  }
  v.diedAt = G.time;
  if (isSurvival()) {
    v.respawnT = Infinity;
    if (v === G.human) {
      G.lives = Math.max(0, G.lives - 1);
      if (G.lives > 0) v.respawnT = isRush() ? RUSH.PLAYER_RESPAWN : SURV.RESPAWN;
    }
  }
  if (info.head) tags.unshift('HEADSHOT');
  if (info.fell && !by) tags.push('FELL');
  netEvent({ k: 'tag', v: v.id, by: by ? by.id : -1, info: { charged: !!info.charged, bounces: info.bounces || 0, head: !!info.head, fell: !!info.fell, knife: !!info.knife }, tags, bs: by ? by.streak : 0, bm: by ? by.multiCount : 0, rt: v.respawnT });
  G.emit('tag', { victim: v, by, info, tags });
  if (isSurvival() && v === G.human && G.lives <= 0) { G.outOfLives = true; endMatch(); }
  checkWin();
}

/* ---------------------------- player update ---------------------------- */
function updatePlayer(p, dt) {
  if (!p.alive) {
    if (isSurvival()) return; // Lone Wolf: no respawns; Bot Rush respawns you in updateRush
    p.respawnT -= dt;
    if (p.respawnT <= 0 && G.state === 'playing') spawnPlayer(p, false);
    return;
  }
  p.spawnProt = Math.max(0, p.spawnProt - dt);
  p.fireCd = Math.max(0, p.fireCd - dt);
  p.recoil = Math.max(0, p.recoil - dt * 8);
  p.hurtFlash = Math.max(0, p.hurtFlash - dt * 5);
  for (const k in p.power) p.power[k] = Math.max(0, p.power[k] - dt);

  // heat
  if (p.overheated) {
    p.heat -= CFG.OVERHEAT_COOL * dt;
    if (p.heat <= 0) { p.heat = 0; p.overheated = false; if (p === G.human) Sound.sfx.cooled(); }
  } else if (G.time - p.lastFired > CFG.HEAT_DELAY && !p.charging) p.heat = Math.max(0, p.heat - CFG.HEAT_COOL * dt);

  // vest regen
  const surv = isSurvival();
  if (!(surv && p.isBot) && G.time - p.lastHurt > CFG.REGEN_DELAY && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + CFG.REGEN_RATE * dt);

  const canAct = G.state === 'playing';
  // remote players (online) move on their own machine; the host only receives their position
  if (!p.remote) movePlayer(p, dt, canAct);
  updatePit(p, dt);
  if (!p.alive) return;

  // pads
  for (const pad of G.pads) {
    if (surv && p.isBot) break;
    if (pad.active && d2(p.x, p.y, pad.x, pad.y) < (p.r + 22) ** 2) grabPower(p, pad);
  }

  if (!canAct) { p.charging = false; p.charge = 0; return; }
  updateWeapons(p, dt);
}
/* Movement: walking, dash and jump. Also runs on its own for your player when you are an online guest. */
function movePlayer(p, dt, canAct) {
  p.dashCd = Math.max(0, p.dashCd - dt);
  const haste = p.power.haste > 0;
  p.burnT = Math.max(0, (p.burnT || 0) - dt);
  const speed = CFG.SPEED * (haste ? 1.4 : 1) * (p.charging ? 0.55 : 1) * (p.slot === 'knife' ? KNIFE.speed : 1)
    * (p.burnT > 0 ? WEAPONS.minigun.burnSlow : 1);   // INFERNO: burned if your own ricochet hits you
  const airborne = p.z > 0;
  const phys = G.map.phys;
  if (p.falling) {
    // falling into a pit: no control, slide to the middle and drop
    const q = pitAt(p.x, p.y, 20);
    if (q) { p.vx = lerp(p.vx, (q.x + q.w / 2 - p.x) * 3, Math.min(1, dt * 6)); p.vy = lerp(p.vy, (q.y + q.h / 2 - p.y) * 3, Math.min(1, dt * 6)); }
    p.vz -= CFG.GRAVITY * dt;
    p.z += p.vz * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.wantDash = p.wantJump = false;
    return;
  }
  let ix = canAct ? p.input.x : 0, iy = canAct ? p.input.y : 0;
  // VOID pistol gravity: pinned players can't move, jump or dash, and drop out of the air
  p.pinT = Math.max(0, (p.pinT || 0) - dt);
  const pinned = p.pinT > 0;
  if (pinned) { ix = iy = 0; p.dashT = 0; p.wantDash = false; p.wantJump = false; }
  if (p.dashT > 0) {
    p.dashT -= dt;
    if (Math.random() < 0.9) G.parts.push({ k: 'ghost', x: p.x, y: p.y, angle: p.angle, color: p.color, life: 0.25, max: 0.25 });
  } else {
    // ease toward the target speed the same way at any frame rate
    const k = 1 - Math.exp(-CFG.ACCEL * phys.accel * dt * (airborne ? CFG.AIR_CONTROL : 1));
    p.vx = lerp(p.vx, ix * speed, k); p.vy = lerp(p.vy, iy * speed, k);
  }
  if (p.wantDash && canAct && p.dashCd <= 0 && p.dashT <= 0) {
    let dx = ix, dy = iy;
    if (!dx && !dy) { dx = Math.cos(p.angle); dy = Math.sin(p.angle); }
    const l = Math.hypot(dx, dy); dx /= l; dy /= l;
    // bots won't dash into a crater
    if (p.ai && G.pits.length && (pitAt(p.x + dx * 80, p.y + dy * 80, 12) || pitAt(p.x + dx * 160, p.y + dy * 160, 12))) { p.wantDash = false; dx = dy = 0; }
  }
  if (p.wantDash && canAct && p.dashCd <= 0 && p.dashT <= 0) {
    let dx = ix, dy = iy;
    if (!dx && !dy) { dx = Math.cos(p.angle); dy = Math.sin(p.angle); }
    const l = Math.hypot(dx, dy); dx /= l; dy /= l;
    p.vx = dx * CFG.DASH_SPEED; p.vy = dy * CFG.DASH_SPEED;
    p.dashT = CFG.DASH_TIME; p.dashCd = CFG.DASH_CD * (haste ? 0.55 : 1);
    const a = audioFor(p.x, p.y); Sound.sfx.dash(a.v, a.pan);
    ring(p.x, p.y, p.color, 34, 0.25, 2, p.z + 24);
  }
  p.wantDash = false;
  // big jump
  if (p.wantJump && canAct && !airborne) {
    p.vz = CFG.JUMP_V * phys.jump;
    const a = audioFor(p.x, p.y); Sound.sfx.jump(a.v, a.pan);
    ring(p.x, p.y, p.color, 30, 0.3, 2, 2);
  }
  p.wantJump = false;
  if (p.z > 0 || p.vz > 0) {
    p.vz -= CFG.GRAVITY * phys.gravity * (pinned ? 4 : 1) * dt;
    p.z += p.vz * dt;
    if (p.z <= 0) {
      p.z = 0; p.vz = 0;
      ring(p.x, p.y, p.color, 36, 0.3, 2, 2);
      if (p === G.human) { Sound.sfx.land(); shake(2); }
    }
  }
  p.x += p.vx * dt; p.y += p.vy * dt;
  collideWalls(p);
  checkPitFall(p);
}

// start falling when you're on the ground with your centre over a pit
function checkPitFall(p) {
  if (p.falling || p.z > 0 || !p.alive || !G.pits.length || !pitAt(p.x, p.y, -6)) return;
  p.falling = true; p.fallT = 0; p.vz = -40; p.charging = false;
  if (p === G.human) { Sound.chargeStop(); Sound.sfx.fall(); shake(4); }
}
// host / solo: whoever falls far enough is tagged out. Whoever shot them in the last 4 s gets the tag.
function updatePit(p, dt) {
  if (!G.pits.length || !p.alive) return;
  if (p.remote) checkPitFall(p);
  if (!p.falling) return;
  p.fallT += dt;
  if (p.fallT < 0.65) return;
  let by = null, last = -1;
  for (const [q, t] of p.damagers) if (G.time - t < 4 && t > last && isEnemy(q, p)) { by = q; last = t; }
  tagOut(p, by, { fell: true });
}

/* Version 2 guns: magazine + reload instead of heat/overcharge. */
// magazine size, reload time and fire interval for a player's gun
function gunStats(p) {
  // Lone Wolf / Bot Rush aimbots: 3 shots, 4 s reload. Everyone else uses their gun's stats, in every mode.
  if (isSurvival() && p.isBot) return { mag: SURV.BOT_MAG, reload: SURV.BOT_RELOAD, interval: aimLevel().fireInt, dmg: SURV.BODY_DMG };
  if (p.isBot && p.weapon === 'crystal') return BOT_CRYSTAL;
  const w = WEAPONS[p.weapon] || WEAPONS.rifle;
  // VOID-skinned VK-47 / P9: bigger magazine and 4-shot bursts
  if ((p.weapon === 'rifle' || p.weapon === 'pistol') && skinOf(p, p.weapon) === 'void') {
    const V = SKINS.void.gun;
    return voidGunCache[p.weapon] || (voidGunCache[p.weapon] = Object.assign({}, w, { mag: V.mag, burst: V.burst, burstGap: V.burstGap, spread: V.spread, interval: V.interval[p.weapon] }));
  }
  return w;
}
const voidGunCache = {};
// Arena Tag bots: about 1 in 4 carries the crystal rifle, the rest a mix of rifles and pistols
const botWeapon = i => (i % 4 === 3 ? 'crystal' : i % 3 === 0 ? 'pistol' : 'rifle');
const BOT_CRYSTAL = Object.assign({}, WEAPONS.crystal, { mag: 20 });   // bots' crystal rifles hold 20 rounds
// one shot from a gun: bots aim like real players, the crystal rifle's shots stray a little
function gunShot(p, gs, rapid, aimbot) {
  const ang = p.ai ? botAimAngle(p) : gs.spread ? p.angle + randn() * gs.spread : null;
  fireBeam(p, false, 0, ang);
  if (!rapid || aimbot) p.ammo--;
  if (p.ammo <= 0) { p.burstLeft = 0; startReload(p); }
}
function startReload(p) {
  if (p.reloadT > 0 || p.ammo >= p.mag) return;
  p.reloadT = gunStats(p).reload;
  if (p === G.human) Sound.sfx.reload();
}

function updateWeapons(p, dt) {
  p.superCd = Math.max(0, p.superCd - dt);
  p.swingT = Math.max(0, p.swingT - dt);
  // switch between gun (1) and knife (2)
  if (p.wantSlot && p.wantSlot !== p.slot && !p.charging) {
    p.slot = p.wantSlot; p.fireCd = Math.max(p.fireCd, 0.12);
    if (p === G.human) Sound.sfx.swap();
  }
  p.wantSlot = null;
  // the gun keeps reloading even while you hold the knife
  if (p.reloadT > 0) {
    p.reloadT -= dt;
    if (p.reloadT <= 0) { p.reloadT = 0; p.ammo = p.mag; if (p === G.human) Sound.sfx.cooled(); }
  }
  // VOID KATANA draw: release the cuts at the end of the wind-up (if the katana is still out)
  if (p.slashWindT > 0) {
    p.slashWindT -= dt;
    if (p.slashWindT <= 0) { p.slashWindT = 0; if (p.alive && p.slot === 'knife' && G.state === 'playing') voidSlash(p); }
  }
  // VOID KATANA ammo: its slash charges refill after a reload once they run out (even while it's put away)
  if (p.slashReloadT > 0) { p.slashReloadT -= dt; if (p.slashReloadT <= 0) { p.slashReloadT = 0; p.slashAmmo = SKINS.void.slash.charges; if (p === G.human) Sound.sfx.cooled(); } }
  // VOID skin abilities on the super charge key: katana -> VOID SLASH, pistol -> GRAVITY CRUSH
  const ability = voidAbility(p);
  if (ability && p.wantCharge && p.superCd <= 0 && !p.charging && G.state === 'playing') {
    if (ability === 'slash') {
      if (p.slashAmmo > 0 && !(p.slashWindT > 0)) {
        // start the draw: the cuts release when the wind-up ends (see the top of updateWeapons)
        p.slashWindT = SKINS.void.slash.windup;
        netEvent({ k: 'vwind', s: p.id });
        const a = audioFor(p.x, p.y); Sound.sfx.swap(a.v, a.pan);
        p.slashAmmo--;
        p.superCd = p.superMax = SKINS.void.slash.cd * voidCdMult();
        if (p.slashAmmo <= 0) p.slashReloadT = p.slashReloadMax = SKINS.void.slash.reload * voidCdMult();
      }
    } else {
      gravityCrush(p);
      p.superCd = p.superMax = SKINS.void.gravity.cd * voidCdMult();
    }
    return;
  }
  // SUPER CHARGE: hold to charge, release to fire a piercing beam (no ammo, 4 s cooldown)
  if (p.wantCharge && p.superCd <= 0 && !ability) {
    if (p.slot === 'knife') p.slot = 'gun';
    if (!p.charging) { p.charging = true; p.charge = 0; if (p === G.human) Sound.chargeStart(); }
    p.charge = Math.min(1, p.charge + dt / CFG.CHARGE_TIME);
    if (p === G.human) Sound.chargeUpdate(p.charge);
  } else if (p.charging) {
    p.charging = false;
    if (p === G.human) Sound.chargeStop();
    if (p.charge >= 0.25) {
      const c = p.charge;
      if (p.weapon === 'minigun' && p.slot !== 'knife') {
        // INFERNO: 5 fire beams at once out of the barrels, ricocheting until they hit someone
        const M = WEAPONS.minigun;
        const aim = p.ai ? botAimAngle(p) : p.angle;
        for (let i = 0; i < M.superBeams; i++) fireBeam(p, true, c, aim + (i - (M.superBeams - 1) / 2) * M.superFan, { ricochet: true });
        infernoBlastFx(p);
      } else fireBeam(p, true, c, p.ai ? botAimAngle(p) : null);
      p.vx -= Math.cos(p.angle) * 260 * c; p.vy -= Math.sin(p.angle) * 260 * c;
      p.superCd = p.superMax = skinOf(p, p.weapon) === 'void' ? SKINS.void.rifleCd * voidCdMult() : CFG.SUPER_CD;
      p.fireCd = 0.3;
    }
    p.charge = 0;
  }
  if (p.charging || p.slot === 'knife') p.burstLeft = 0;   // charging or pulling the knife cuts a burst short
  if (p.charging) return;
  if (p.slot === 'knife') {
    if (p.wantFire && p.fireCd <= 0 && skinOf(p, 'knife') !== 'void') knifeSwing(p);   // the VOID knife only slashes with its ability
    p.wantReload = false;
    return;
  }
  if (p.reloadT > 0) { p.wantReload = false; return; }
  if (p.wantReload) { p.wantReload = false; startReload(p); return; }
  const rapid = p.power.rapid > 0;
  const aimbot = isSurvival() && p.isBot;
  const gs = gunStats(p);
  // crystal rifle: the rest of the burst fires on its own, one shot every burstGap seconds
  if (p.burstLeft > 0) {
    p.burstT -= dt;
    while (p.burstLeft > 0 && p.burstT <= 0 && p.ammo > 0) { p.burstLeft--; p.burstT += gs.burstGap; gunShot(p, gs, rapid, aimbot); }
    if (p.burstLeft > 0) return;
  }
  if (p.wantFire && p.fireCd <= 0 && p.ammo > 0) {
    p.fireCd = rapid && !aimbot && !gs.burst ? CFG.RAPID_INT : gs.interval;
    if (gs.burst) { p.burstLeft = gs.burst - 1; p.burstT = gs.burstGap; }
    gunShot(p, gs, rapid, aimbot);
  }
  // bots top up between fights
  if (p.ai && !aimbot && !p.ai.target && p.ammo < p.mag * 0.5) startReload(p);
}

/* Knife: a quick slash in front of you. Silent, so it doesn't show you on radar. */
function knifeSwing(p) {
  p.fireCd = KNIFE.interval;
  p.swingT = 0.25;
  p.shots++;
  let best = null, bd = Infinity;
  for (const q of G.players) {
    if (!q.alive || !isEnemy(p, q)) continue;
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d > p.r + q.r + KNIFE.reach || Math.abs(q.z - p.z) > 70) continue;
    if (Math.abs(angDiff(p.angle, Math.atan2(q.y - p.y, q.x - p.x))) > KNIFE.arc) continue;
    if (segBlocked(p.x, p.y, q.x, q.y, 0)) continue;
    if (d < bd) { bd = d; best = q; }
  }
  slashFx(p, !!best);
  netEvent({ k: 'slash', p: p.id, hit: best ? 1 : 0 });
  if (best) {
    p.hitsLanded++;
    damage(best, KNIFE.dmg, p, { knife: true, fromX: p.x, fromY: p.y, head: false });
  }
}
function slashFx(p, hit) {
  p.swingT = 0.25;
  G.parts.push({ k: 'slash', x: p.x, y: p.y, angle: p.angle, color: p.color, life: 0.18, max: 0.18, z: p.z + 45 });
  const a = audioFor(p.x, p.y);
  Sound.sfx.slash(a.v, a.pan);
  if (hit) {
    const hx = p.x + Math.cos(p.angle) * (p.r + 22), hy = p.y + Math.sin(p.angle) * (p.r + 22);
    sparks(hx, hy, '#ffffff', 10, 220, 0.3, p.z + 40);
    Sound.sfx.stab(a.v, a.pan);
  }
}

// roughly normal random number (mean 0, standard deviation 1, never beyond ±3)
function randn() { return (Math.random() + Math.random() + Math.random() - 1.5) * 2; }

// How far an aimbot's shot can stray, in radians: wider on a long burst, while it moves, right after it
// gets hit, and when you're dashing or in the air.
// aim settings for a bot: the aimbot level in Lone Wolf / Bot Rush, its skill in Arena Tag
const botAim = b => isSurvival() ? aimLevel() : boosted(b.diff);

// A bot's crosshair chases its target with a delay (its reaction time); when it first spots someone it flicks
// roughly onto them. It never leads a moving target, so strafing, dashing and jumping make it miss.
function trackCrosshair(b, t, dt) {
  const ai = b.ai, P = botAim(b);
  if (ai.ax == null || ai.aimFor !== t || G.time - (ai.aimSeenT || -9) > 0.5) {
    const off = rand(30, 70) * (Math.random() < 0.5 ? -1 : 1);
    ai.ax = t.x - Math.sin(b.angle) * off; ai.ay = t.y + Math.cos(b.angle) * off; ai.az = t.z;
    ai.aimFor = t;
  }
  const k = 1 - Math.exp(-dt / P.react);
  ai.ax += (t.x - ai.ax) * k; ai.ay += (t.y - ai.ay) * k; ai.az += (t.z - ai.az) * k;
  ai.aimSeenT = G.time;
  return Math.atan2(ai.ay - b.y, ai.ax - b.x) + Math.sin(G.time * 3.1 + (+b.id || 0) * 1.7) * P.wobble;
}

function botSpread(b, t) {
  const L = botAim(b), ai = b.ai;
  let sd = L.spread;
  sd *= 1 + (L.recoil != null ? L.recoil : 0.35) * Math.min(3, ai.burst || 0);   // recoil: follow-up shots get sloppier
  if (Math.hypot(b.vx, b.vy) > 60) sd *= 1.35;                  // shooting on the move
  if (G.time - b.lastHurt < 0.6) sd *= 1.6;                     // flinch after being hit
  if (t.dashT > 0 || t.z > 4) sd *= 1.3;                        // hard to follow a dash or a jump
  return sd;
}

// Bot shot: aimbots fire at their crosshair, Arena Tag bots where their gun points (they may still be turning),
// plus spread. Every bot, in every mode, misses like a real player.
function botAimAngle(b) {
  const t = b.ai.target, ai = b.ai;
  if (!t) return b.angle;
  ai.burst = G.time - (ai.lastShot || -9) < 0.9 ? (ai.burst || 0) + 1 : 0;
  ai.lastShot = G.time;
  const sd = botSpread(b, t);
  b.shotSpread = sd;
  b.aimHead = Math.random() < botAim(b).head;
  if (!isSurvival()) return b.angle + randn() * sd;
  const ax = ai.ax != null ? ai.ax : t.x, ay = ai.ay != null ? ai.ay : t.y;
  return Math.atan2(ay - b.y, ax - b.x) + randn() * sd;
}


/* VOID skin ability: a void that sucks enemies toward its centre and damages them (see SKINS.void). */
function openVoid(owner, x, y, z) {
  const S = SKINS.void;
  G.voids.push({ x, y, z, owner, t: S.time, max: S.time, tick: 0 });
  netEvent({ k: 'void', x: Math.round(x), y: Math.round(y), z: Math.round(z), o: owner.id });
  voidFx(x, y, z);
}
function voidFx(x, y, z) {
  ring(x, y, '#b06bff', SKINS.void.radius, 0.6, 4, z); ring(x, y, '#e2c8ff', 70, 0.4, 3, z);
  glowPuff(x, y, '#7a2cf0', 90, 0.5, z);
  G.emit('voidflash', 'void');
  const a = audioFor(x, y); Sound.sfx.fall(a.v, a.pan);
}
// Pulls happen on every machine (an online guest only pulls themselves, the host moves everyone else);
// damage only where the match is run (solo or the host).
function updateVoids(dt, guest) {
  for (const s of G.slashes) s.t -= dt;
  for (const g of G.gravs) g.t -= dt;
  if (G.slashes.length) G.slashes = G.slashes.filter(s => s.t > 0);
  if (G.gravs.length) G.gravs = G.gravs.filter(g => g.t > 0);
  // VOID KATANA wind-up: void energy spirals into the drawing player (online guests also run the timer, for the visuals)
  for (const p of G.players) {
    if (!(p.slashWindT > 0)) continue;
    if (guest) p.slashWindT = Math.max(0, p.slashWindT - dt);
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * TAU, r = rand(40, 90);
      G.parts.push({ k: 's', x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r, z: p.z + rand(30, 80), vx: -Math.cos(a) * r * 5 - Math.sin(a) * 160, vy: -Math.sin(a) * r * 5 + Math.cos(a) * 160, vz: 0, life: 0.18, max: 0.18, size: rand(1.5, 2.6), color: Math.random() < 0.6 ? '#b06bff' : '#ffffff' });
    }
  }
  // burned players (INFERNO self-hit): flames licking up off them
  for (const p of G.players) if (p.alive && p.burnT > 0 && Math.random() < 0.6) {
    G.parts.push({ k: 's', x: p.x + rand(-14, 14), y: p.y + rand(-14, 14), z: (p.z || 0) + rand(10, 50), vx: 0, vy: 0, vz: 160, life: 0.4, max: 0.4, size: rand(1.8, 3), color: Math.random() < 0.5 ? '#ff6a00' : '#ffd25a' });
  }
  // pinned players: purple streaks pressing down on them
  for (const p of G.players) if (p.alive && p.pinT > 0 && Math.random() < 0.5) {
    G.parts.push({ k: 's', x: p.x + rand(-16, 16), y: p.y + rand(-16, 16), z: rand(80, 140), vx: 0, vy: 0, vz: -420, life: 0.3, max: 0.3, size: rand(1.5, 2.5), color: Math.random() < 0.5 ? '#b06bff' : '#e2c8ff' });
  }
  if (!G.voids.length) return;
  const S = SKINS.void;
  for (const v of G.voids) {
    v.t -= dt;
    if (G.state !== 'playing') continue;
    const fade = Math.min(1, v.t / 0.3);
    v.tick -= dt;
    const tick = v.tick <= 0;
    if (tick) v.tick = 0.25;
    for (const p of G.players) {
      if (!p.alive || p.falling || !isEnemy(v.owner, p)) continue;
      const dx = v.x - p.x, dy = v.y - p.y, d = Math.hypot(dx, dy);
      if (d > S.radius) continue;
      const mine = guest ? p === G.human : !p.remote;
      if (mine && p.spawnProt <= 0 && d > 14) {
        const pull = S.pull * (0.35 + 0.65 * (1 - d / S.radius)) * fade;
        const step = Math.min(d - 10, pull * dt);
        p.x += dx / d * step; p.y += dy / d * step;
        collideWalls(p);
      }
      if (tick && !guest) damage(p, S.dps * 0.25, v.owner, { voidHit: true, fromX: v.x, fromY: v.y });
    }
    // swirling particles falling into the centre
    if (Math.random() < 0.9) {
      const a = Math.random() * TAU, r = S.radius * rand(0.3, 1);
      G.parts.push({ k: 's', x: v.x + Math.cos(a) * r, y: v.y + Math.sin(a) * r, z: v.z + rand(-10, 30), vx: -Math.cos(a) * r * 1.6 - Math.sin(a) * 120, vy: -Math.sin(a) * r * 1.6 + Math.cos(a) * 120, vz: 0, life: 0.5, max: 0.5, size: rand(1.5, 3), color: Math.random() < 0.5 ? '#b06bff' : '#e2c8ff' });
    }
  }
  G.voids = G.voids.filter(v => v.t > 0);
}

// is this player holding a VOID KATANA toward a shot coming from (fromX, fromY)?
function katanaBlocks(v, fromX, fromY) {
  if (!v.alive || v.slot !== 'knife' || skinOf(v, 'knife') !== 'void') return false;
  return Math.abs(angDiff(v.angle, Math.atan2(fromY - v.y, fromX - v.x))) <= SKINS.void.block.arc;
}
function blockFx(v, x, y, z) {
  sparks(x, y, '#ffffff', 10, 320, 0.3, z); sparks(x, y, '#b06bff', 12, 260, 0.4, z);
  ring(x, y, '#e2c8ff', 30, 0.25, 3, z);
  v.swingT = 0.18;
  const a = audioFor(x, y); Sound.sfx.slash(a.v * 0.8, a.pan);
  if (v === G.human) floatText(v.x, v.y - 34, 'BLOCKED', '#e2c8ff', 15);
}

// INFERNO: the volley leaves the barrels in a burst of fire
function infernoBlastFx(p) {
  const x = p.x + Math.cos(p.angle) * 30, y = p.y + Math.sin(p.angle) * 30, z = (p.z || 0) + 46;
  glowPuff(x, y, '#ff5a1f', 90, 0.35, z); ring(x, y, '#ffb020', 60, 0.3, 4, z);
  sparks(x, y, '#ff7a1a', 24, 320, 0.5, z); sparks(x, y, '#ffd25a', 12, 220, 0.4, z);
  netEvent({ k: 'inferno', v: p.id });
  if (p === G.cam.follow) shake(12);
}
// hit by your own INFERNO ricochet: burned and slowed for a while
function burnSelf(p, x, y, z) {
  p.burnT = WEAPONS.minigun.burnTime;
  netEvent({ k: 'burn', v: p.id, x: Math.round(x), y: Math.round(y), z: Math.round(z || 40) });
  burnFx(p, x, y, z);
}
function burnFx(p, x, y, z) {
  glowPuff(x, y, '#ff5a1f', 70, 0.4, z); sparks(x, y, '#ff7a1a', 18, 260, 0.5, z);
  const a = audioFor(x, y); Sound.sfx.hurt(a.v, a.pan);
  if (p === G.human) { floatText(p.x, p.y - 34, 'BURNED · SLOWED', '#ff9a3a', 15); G.emit('burned'); }
}

// which VOID ability the super charge key fires right now ('slash', 'gravity' or none)
function voidAbility(p) {
  if (p.slot === 'knife') return skinOf(p, 'knife') === 'void' ? 'slash' : '';
  return p.weapon === 'pistol' && skinOf(p, 'pistol') === 'void' ? 'gravity' : '';
}
// VOID SLASH: one cut across the whole map. It passes through walls (they take no damage) and hits every enemy.
function voidSlash(p) {
  const S = SKINS.void.slash;
  const angles = Array.from({ length: S.cuts }, (_, i) => p.angle + (i - (S.cuts - 1) / 2) * S.fan);
  netEvent({ k: 'vslash', x: Math.round(p.x), y: Math.round(p.y), a: Math.round(p.angle * 1000) / 1000, s: p.id });
  voidSlashFx(p, p.x, p.y, p.angle);
  for (const e of G.players) {
    if (!e.alive || !isEnemy(p, e)) continue;
    const onLine = angles.some(a => {
      const dx = Math.cos(a), dy = Math.sin(a);
      return Math.abs((e.x - p.x) * dy - (e.y - p.y) * dx) <= S.band && (e.x - p.x) * dx + (e.y - p.y) * dy > 0;
    });
    damage(e, onLine ? S.lineDmg : S.dmg, p, { voidHit: true, slash: true, fromX: p.x, fromY: p.y });
  }
}
// draws the fan of cuts around angle `a`
function voidSlashFx(p, x, y, a) {
  const S = SKINS.void.slash;
  for (let i = 0; i < S.cuts; i++) {
    const ca = a + (i - (S.cuts - 1) / 2) * S.fan, dx = Math.cos(ca), dy = Math.sin(ca);
    G.slashes.push({ x, y, a: ca, t: 1.1 - i * 0.05, max: 1.1, color: p.color, tilt: (i % 2 ? -1 : 1) * 0.5 });   // alternate tilts: the cuts cross in an X
    for (let d = 40; d < 3200; d += 110) {
      const px = x + dx * d, py = y + dy * d;
      if (px < -50 || py < -50 || px > G.map.W + 50 || py > G.map.H + 50) break;
      sparks(px, py, Math.random() < 0.5 ? '#b06bff' : '#e2c8ff', 2, 260, 0.6, rand(10, 90));
    }
  }
  p.swingT = 0.25;
  shake(16);
  G.emit('voidflash', 'slash');
  const s = audioFor(x, y); Sound.sfx.slash(s.v, s.pan); Sound.sfx.charged(s.v, s.pan);
}
// GRAVITY CRUSH: pin every enemy near you to the floor
function gravityCrush(p) {
  const S = SKINS.void.gravity, ids = [];
  for (const e of G.players) {
    if (!e.alive || !isEnemy(p, e) || Math.hypot(e.x - p.x, e.y - p.y) > S.radius) continue;
    pinPlayer(e, S.time);
    ids.push(e.id);
  }
  netEvent({ k: 'grav', x: Math.round(p.x), y: Math.round(p.y), s: p.id, ids });
  gravityFx(p, p.x, p.y);
}
function pinPlayer(e, time) {
  e.pinT = time; e.dashT = 0; e.vx = e.vy = 0;
  if (e.z > 0) e.vz = Math.min(e.vz, -500);
}
function gravityFx(p, x, y) {
  G.gravs.push({ x, y, t: 1.2, max: 1.2 });
  ring(x, y, '#b06bff', SKINS.void.gravity.radius, 0.9, 5, 6); ring(x, y, '#e2c8ff', 120, 0.5, 4, 6);
  glowPuff(x, y, '#7a2cf0', 160, 0.6, 30);
  shake(10);
  G.emit('voidflash', 'gravity');
  const s = audioFor(x, y); Sound.sfx.fall(s.v, s.pan); Sound.sfx.land(s.v, s.pan);
}

function grabPower(p, pad) {
  pad.active = false; pad.t = CFG.PAD_RESPAWN;
  const t = pad.type;
  if (t === 'shield') p.overshield = CFG.OVERSHIELD;
  else p.power[t] = CFG.POWER_DUR[t];
  // every crystal also restores your vest, fills your magazine and makes super charge ready to fire
  p.hp = p.maxHp; p.ammo = p.mag; p.reloadT = 0; p.superCd = 0;
  powerFx(p, pad, t);
  netEvent({ k: 'power', p: p.id, t, i: G.pads.indexOf(pad) });
  pad.type = pick(Object.keys(POWERS));
}
function powerFx(p, pad, t) {
  ring(pad.x, pad.y, POWERS[t].color, 70, 0.5, 3);
  sparks(pad.x, pad.y, POWERS[t].color, 20, 250, 0.5);
  if (p === G.human) { Sound.sfx.power(); G.emit('power', t); }
}
function collideWalls(p) {
  for (let pass = 0; pass < 2; pass++) {
    for (const w of G.walls) {
      const cx = clamp(p.x, w.x, w.x + w.w), cy = clamp(p.y, w.y, w.y + w.h);
      let dx = p.x - cx, dy = p.y - cy;
      const dd = dx * dx + dy * dy;
      if (dd >= p.r * p.r) continue;
      if (dd > 1e-6) {
        const d = Math.sqrt(dd), push = p.r - d;
        dx /= d; dy /= d;
        p.x += dx * push; p.y += dy * push;
        const vn = p.vx * dx + p.vy * dy;
        if (vn < 0) { p.vx -= vn * dx; p.vy -= vn * dy; }
      } else {
        const l = p.x - w.x, r = w.x + w.w - p.x, t = p.y - w.y, b = w.y + w.h - p.y;
        const m = Math.min(l, r, t, b);
        if (m === l) p.x = w.x - p.r; else if (m === r) p.x = w.x + w.w + p.r;
        else if (m === t) p.y = w.y - p.r; else p.y = w.y + w.h + p.r;
      }
    }
  }
}
function collidePlayers() {
  const ps = G.players;
  for (let i = 0; i < ps.length; i++) {
    const a = ps[i]; if (!a.alive) continue;
    for (let j = i + 1; j < ps.length; j++) {
      const b = ps[j]; if (!b.alive) continue;
      const dx = b.x - a.x, dy = b.y - a.y, dd = dx * dx + dy * dy, min = a.r + b.r;
      if (dd < min * min && dd > 1e-6) {
        const d = Math.sqrt(dd), push = (min - d) / 2, nx = dx / d, ny = dy / d;
        a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
      }
    }
  }
}

/* ---------------------------- AI ---------------------------- */
function canSee(a, b) { return !segBlocked(a.x, a.y, b.x, b.y, 0); }

function botThink(b) {
  const ai = b.ai, D = boosted(b.diff);   // bots sharpen up against strong loadouts
  // target acquisition
  let best = null, bd = 1250 * 1250;
  for (const p of G.players) {
    if (!p.alive || !isEnemy(b, p)) continue;
    const dd = d2(b.x, b.y, p.x, p.y);
    const score = dd * (p === ai.target ? 0.6 : 1) * (p.spawnProt > 0 ? 3 : 1);
    if (score < bd && canSee(b, p)) { bd = score; best = p; }
  }
  if (best && best !== ai.target) { ai.reaction = D.reaction * rand(0.8, 1.3); }
  ai.target = best;
  if (best) { ai.lastSeen = { x: best.x, y: best.y }; ai.lastSeenT = G.time; }

  // goal selection
  let goal = null;
  const zoneMode = G.cfg.mode === 'zone';
  const z = G.map.zone;
  if ((!best || b.hp < 40) && !isSurvival()) {
    // hunt power-ups nearby
    let bp = null, bpd = (b.hp < 50 ? 900 : 650) ** 2;
    for (const pad of G.pads) {
      if (!pad.active) continue;
      const dd = d2(b.x, b.y, pad.x, pad.y);
      if (dd < bpd) { bpd = dd; bp = pad; }
    }
    if (bp) goal = { x: bp.x, y: bp.y };
  }
  if (!goal && zoneMode && ai.role < 0.8) {
    if (!ai.zonePt || d2(b.x, b.y, ai.zonePt.x, ai.zonePt.y) < 40 * 40 || Math.random() < 0.05) {
      const a = Math.random() * TAU, r = Math.random() * z.r * 0.8;
      let zx = z.x + Math.cos(a) * r, zy = z.y + Math.sin(a) * r;
      if (pointInWall(zx, zy, CFG.PR + 4) || pitAt(zx, zy, CFG.PR + 10)) { zx = z.x + Math.cos(a) * z.r * 0.75; zy = z.y + Math.sin(a) * z.r * 0.75; }
      ai.zonePt = { x: zx, y: zy };
    }
    goal = ai.zonePt;
  }
  if (!goal && best) {
    const dist = Math.sqrt(d2(b.x, b.y, best.x, best.y));
    if (dist > 520) goal = { x: best.x, y: best.y };
  }
  if (!goal && !best && ai.lastSeen && G.time - ai.lastSeenT < 4) goal = ai.lastSeen;
  if (!goal && !best) {
    // hunt: head for the nearest enemy (radar sense) with some wandering
    let tgt = null, td = Infinity;
    for (const p of G.players) if (p.alive && isEnemy(b, p)) { const dd = d2(b.x, b.y, p.x, p.y); if (dd < td) { td = dd; tgt = p; } }
    if (tgt && ai.role > 0.15) goal = { x: tgt.x + rand(-150, 150), y: tgt.y + rand(-150, 150) };
    else if (!ai.goal || d2(b.x, b.y, ai.goal.x, ai.goal.y) < 60 * 60) goal = { x: rand(120, G.map.W - 120), y: rand(120, G.map.H - 120) };
    else goal = ai.goal;
  }
  if (goal) {
    const changed = !ai.goal || d2(goal.x, goal.y, ai.goal.x, ai.goal.y) > 80 * 80;
    if (changed || G.time - ai.pathT > 1.2 || !ai.path) {
      ai.goal = goal;
      ai.path = Nav.find(b.x, b.y, goal.x, goal.y);
      ai.pathT = G.time;
    }
  } else { ai.goal = null; ai.path = null; }

  // charged-shot decision
  if (best && ai.wantChargeT <= 0 && b.superCd <= 0 && Math.random() < D.charge * 0.25) {
    const dist = Math.sqrt(d2(b.x, b.y, best.x, best.y));
    if (dist > 450) { ai.wantChargeT = rand(0.6, 0.95); ai.chargeHold = 0; }
  }
}

function botUpdate(b, dt) {
  const ai = b.ai, D = boosted(b.diff);   // bots sharpen up against strong loadouts
  ai.thinkT -= dt;
  if (ai.thinkT <= 0) { ai.thinkT = rand(0.18, 0.32); botThink(b); }
  if (ai.target && !ai.target.alive) ai.target = null;
  const t = ai.target;

  // path following
  let mx = 0, my = 0;
  if (ai.path && ai.path.length) {
    while (ai.path.length > 1 && !segBlockedNav(b.x, b.y, ai.path[1].x, ai.path[1].y, CFG.PR - 2)) ai.path.shift();
    const n = ai.path[0];
    const dx = n.x - b.x, dy = n.y - b.y, l = Math.hypot(dx, dy);
    if (l < 18) ai.path.shift();
    else { mx = dx / l; my = dy / l; }
  }
  // combat movement
  if (t) {
    const dx = t.x - b.x, dy = t.y - b.y, dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist, uy = dy / dist;
    ai.strafeT -= dt;
    if (ai.strafeT <= 0) { ai.strafe = Math.random() < 0.5 ? -1 : 1; ai.strafeT = rand(0.35, 1.1); }
    const sx = -uy * ai.strafe * D.strafe, sy = ux * ai.strafe * D.strafe;
    const pref = 380 + (b.id % 4) * 40;
    let fx = 0, fy = 0;
    if (dist < pref - 140) { fx = -ux; fy = -uy; }
    else if (dist > pref + 160 && !(ai.path && ai.path.length)) { fx = ux; fy = uy; }
    if (G.cfg.mode === 'zone' && ai.role < 0.8 && ai.path && ai.path.length) { fx = mx; fy = my; }
    mx = sx + fx * 0.8 + mx * 0.4; my = sy + fy * 0.8 + my * 0.4;
    // avoid strafing into walls
    if (pointInWall(b.x + mx * 30, b.y + my * 30, CFG.PR) || pitAt(b.x + mx * 40, b.y + my * 40, CFG.PR)) { ai.strafe *= -1; ai.strafeT = rand(0.4, 0.9); }
  }
  const ml = Math.hypot(mx, my);
  b.input.x = ml > 0.01 ? mx / ml : 0; b.input.y = ml > 0.01 ? my / ml : 0;

  // stuck detection
  ai.stuckT += dt;
  if (ai.stuckT > 0.6) {
    if (d2(b.x, b.y, ai.lx, ai.ly) < 12 * 12 && ml > 0.01) { ai.path = null; ai.goal = null; ai.thinkT = 0; b.input.x = rand(-1, 1); b.input.y = rand(-1, 1); }
    ai.lx = b.x; ai.ly = b.y; ai.stuckT = 0;
  }

  if (isSurvival()) { aimbotUpdate(b, dt, mx, my, ml); return; }

  // aim: turn toward its crosshair, which trails the target like a real player's
  b.wantFire = false; b.wantCharge = false;
  let desired;
  if (t) {
    desired = trackCrosshair(b, t, dt);
    ai.reaction -= dt;
    const err = Math.abs(angDiff(b.angle, desired));
    if (ai.wantChargeT > 0 && ai.reaction <= 0) {
      ai.wantChargeT -= dt; ai.chargeHold += dt;
      // keep holding until the aim is on target, then release
      if (ai.wantChargeT <= 0 && err > 0.1 && ai.chargeHold < 2) ai.wantChargeT = 0.05;
      b.wantCharge = ai.wantChargeT > 0;
    } else if (ai.reaction <= 0 && err < 0.05 && t.spawnProt <= 0) b.wantFire = true;   // only fires once its gun is on the crosshair
    // dodge when hurt
    if (G.time - b.lastHurt < 0.05 && Math.random() < D.dash) {
      if (Math.random() < 0.35 && b.z <= 0) b.wantJump = true;
      else if (b.dashCd <= 0) { b.input.x = -Math.sin(desired) * ai.strafe; b.input.y = Math.cos(desired) * ai.strafe; b.wantDash = true; }
    }
  } else {
    ai.wantChargeT = 0;
    if (b.charging) { b.charging = false; b.charge = 0; }
    desired = ml > 0.01 ? Math.atan2(my, mx) : b.angle;
  }
  const da = angDiff(b.angle, desired);
  const maxTurn = D.turn * dt * (t ? 1 : 0.6);
  b.angle += clamp(da, -maxTurn, maxTurn);
}

function aimbotUpdate(b, dt, mx, my, ml) {
  const ai = b.ai, L = aimLevel();
  b.wantFire = false; b.wantCharge = false;
  const t = G.human && G.human.alive ? G.human : null;
  const sees = t && d2(b.x, b.y, t.x, t.y) < 1400 * 1400 && canSee(b, t);
  if (sees) {
    ai.target = t;
    b.angle = trackCrosshair(b, t, dt);
    // a dash or jump can shake off a bot that is still locking on
    const evading = t.dashT > 0 || t.z > 4;
    if (evading && !ai.evadeSeen && ai.lock > 0 && ai.lock < L.lock && Math.random() < L.lockBreak) ai.lock = 0;
    ai.evadeSeen = evading;
    if (b.reloadT > 0) ai.lock = 0;
    else {
      ai.lock = Math.min(L.lock, (ai.lock || 0) + dt);
      if (ai.lock >= L.lock) b.wantFire = true;
    }
    if (G.time - b.lastHurt < 0.05 && Math.random() < L.dodge) {
      if (Math.random() < 0.4 && b.z <= 0) b.wantJump = true;
      else if (b.dashCd <= 0) { b.input.x = -Math.sin(b.angle) * ai.strafe; b.input.y = Math.cos(b.angle) * ai.strafe; b.wantDash = true; }
    }
  } else {
    ai.lock = Math.max(0, (ai.lock || 0) - dt * 2);
    const desired = ml > 0.01 ? Math.atan2(my, mx) : b.angle;
    b.angle += clamp(angDiff(b.angle, desired), -8 * dt, 8 * dt);
  }
}

/* ---------------------------- match flow ---------------------------- */
function checkWin() {
  if (G.state !== 'playing' || G.attract || isSurvival()) return;
  const m = G.cfg.mode;
  if (m === 'ffa') { if (G.players.some(p => p.tags >= G.limit)) endMatch(); }
  else if (G.teamScore[0] >= G.limit || G.teamScore[1] >= G.limit) endMatch();
}
function standings() {
  const score = p => p.tags * 100 + p.assists * 40 + Math.floor(p.zoneTime) * 5 + (isSurvival() && p === G.human ? p.headshots * 25 + Math.max(0, (G.wave || 1) - 1) * 250 : 0);
  return G.players.map(p => ({ p, score: score(p) })).sort((a, b) => b.p.tags - a.p.tags || b.score - a.score || a.p.deaths - b.p.deaths);
}
function endMatch() {
  if (G.state === 'over') return;
  G.state = 'over'; G.slowmo = 1.6;
  Sound.chargeStop();
  let result = 'draw';
  const h = G.human;
  if (isRush()) result = 'rush';
  else if (isWaves()) result = 'survival';
  else if (G.cfg.mode === 'ffa') {
    const s = standings();
    result = s[0].p === h ? 'win' : 'lose';
    G.placement = s.findIndex(e => e.p === h) + 1;
  } else if (G.teamScore[0] !== G.teamScore[1]) result = (G.teamScore[0] > G.teamScore[1]) === (h.team === 0) ? 'win' : 'lose';
  G.result = result;
  netEvent({ k: 'over' });
  const id = G.matchId;
  setTimeout(() => { if (G.matchId === id) G.emit('over', result); }, 1700);
}
function updateZone(dt) {
  if (G.cfg.mode !== 'zone') return;
  const z = G.map.zone, inside = [0, 0];
  for (const p of G.players) if (p.alive && d2(p.x, p.y, z.x, z.y) < z.r * z.r) { inside[p.team]++; p.zoneTime += dt; }
  G.zoneContested = inside[0] > 0 && inside[1] > 0;
  const owner = G.zoneContested ? -1 : inside[0] ? 0 : inside[1] ? 1 : -1;
  if (owner !== G.zoneOwner) G.emit('zone', owner, G.zoneContested);
  G.zoneOwner = owner;
  if (owner >= 0 && G.state === 'playing') {
    const before = Math.floor(G.teamScore[owner]);
    G.teamScore[owner] += dt * (1 + Math.min(inside[owner] - 1, 2) * 0.25);
    if (Math.floor(G.teamScore[owner]) !== before && G.human && G.human.team === owner && G.human.alive && d2(G.human.x, G.human.y, z.x, z.y) < z.r * z.r) Sound.sfx.zone();
    checkWin();
  }
}

function update(rdt) {
  let dt = Math.min(rdt, 1 / 30);
  if (G.state === 'paused' || G.state === 'idle') return;
  if (G.slowmo > 0) { G.slowmo -= rdt; dt *= 0.25; }
  G.time += dt;
  const guest = G.net && G.net.role === 'guest';
  if (guest) {
    // online guest: the host runs the match; we only move ourselves and replay what it sends
    if (G.state === 'playing') G.matchTime += dt;
  } else if (G.state === 'countdown') {
    const before = Math.ceil(G.countdown);
    G.countdown -= rdt;
    if (Math.ceil(G.countdown) !== before) G.emit('count', Math.max(0, Math.ceil(G.countdown)));
    if (G.countdown <= 0) { G.state = 'playing'; G.emit('go'); }
  } else if (G.state === 'playing') {
    G.matchTime += dt;
    if (isRush()) updateRush(dt);
    else if (isWaves()) updateSurvival(dt);
    else if (!G.attract) { G.timeLeft -= dt; if (G.timeLeft <= 0) { G.timeLeft = 0; endMatch(); } }
  }
  updateVoids(dt, guest);

  // human input
  const h = G.human;
  if (h) h.fp = G.view === 'fps';
  if (h && h.alive) {
    let ix = 0, iy = 0;
    const K = Input.keys;
    if (K.KeyW || K.ArrowUp) iy -= 1;
    if (K.KeyS || K.ArrowDown) iy += 1;
    if (K.KeyA || K.ArrowLeft) ix -= 1;
    if (K.KeyD || K.ArrowRight) ix += 1;
    if (G.view === 'fps') {
      // mouse look; WASD relative to where you face
      h.angle += Input.lookX * Input.sens;
      h.pitch = clamp(h.pitch - Input.lookY * Input.sens, -V3.PITCH_MAX, V3.PITCH_MAX);
      const fwd = -iy, side = ix, ca = Math.cos(h.angle), sa = Math.sin(h.angle);
      ix = ca * fwd - sa * side; iy = sa * fwd + ca * side;
    }
    const l = Math.hypot(ix, iy);
    h.input.x = l ? ix / l : 0; h.input.y = l ? iy / l : 0;
    if (G.view !== 'fps') {
      const w = screenToWorld(Input.mx, Input.my);
      h.angle = Math.atan2(w.y - h.y, w.x - h.x);
    }
    h.wantFire = Input.lmb; h.wantCharge = Input.rmb || Input.charge;
    if (Input.dash) h.wantDash = true;
    if (Input.jump) h.wantJump = true;
    if (Input.reload) h.wantReload = true;
    if (Input.slot) { h.wantSlot = Input.slot; if (G.net && G.net.role === 'guest') h.slot = Input.slot; }
  }
  Input.slot = null;
  Input.dash = false; Input.jump = false; Input.reload = false; Input.lookX = 0; Input.lookY = 0;

  if (guest) {
    if (h && h.alive && G.state !== 'over') { h.recoil = Math.max(0, h.recoil - dt * 8); movePlayer(h, dt, G.state === 'playing'); }
    Net.guestTick(dt);
  } else if (G.state !== 'over' || G.slowmo > 0) {
    for (const p of G.players) if (p.ai && p.alive && G.state !== 'countdown') botUpdate(p, dt);
    for (const p of G.players) updatePlayer(p, dt);
    collidePlayers();
    for (const p of G.players) if (p.alive) collideWalls(p);
    updateZone(dt);
  }
  if (G.net && G.net.role === 'host') Net.hostTick(dt);

  for (const pad of G.pads) {
    pad.bob += dt * 3;
    if (!pad.active && !guest) { pad.t -= dt; if (pad.t <= 0) { pad.active = true; ring(pad.x, pad.y, POWERS[pad.type].color, 50, 0.5); } }
  }
  for (let i = G.beams.length - 1; i >= 0; i--) if ((G.beams[i].life -= dt) <= 0) G.beams.splice(i, 1);
  for (let i = G.parts.length - 1; i >= 0; i--) {
    const q = G.parts[i];
    q.life -= dt;
    if (q.life <= 0) { G.parts.splice(i, 1); continue; }
    if (q.k === 's') {
      q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 1 - 4 * dt; q.vy *= 1 - 4 * dt;
      q.z += q.vz * dt; q.vz -= 500 * dt;
      if (q.z < 0) { q.z = 0; q.vz *= -0.35; }
    }
  }
  for (let i = G.texts.length - 1; i >= 0; i--) { const t = G.texts[i]; t.life -= dt; t.y -= 40 * dt; if (t.life <= 0) G.texts.splice(i, 1); }
  for (let i = G.dmgInd.length - 1; i >= 0; i--) if ((G.dmgInd[i].t -= rdt * 1.2) <= 0) G.dmgInd.splice(i, 1);
  G.hitmarker = Math.max(0, G.hitmarker - rdt);

  // camera
  const cam = G.cam;
  if (G.attract) {
    cam.followT -= rdt;
    if (!cam.follow || !cam.follow.alive || cam.followT <= 0) {
      const alive = G.players.filter(p => p.alive);
      const busy = alive.filter(p => p.ai.target);
      cam.follow = pick(busy.length ? busy : alive) || cam.follow;
      cam.followT = rand(5, 9);
    }
  } else cam.follow = h;
  const f = cam.follow;
  if (f) {
    let tx = f.x, ty = f.y;
    if (f === h && !G.attract) {
      const w = screenToWorld(Input.mx, Input.my);
      tx += clamp((w.x - f.x) * 0.22, -220, 220);
      ty += clamp((w.y - f.y) * 0.22, -160, 160);
    }
    const k = Math.min(1, rdt * (G.attract ? 1.6 : 7));
    cam.x = lerp(cam.x, tx, k); cam.y = lerp(cam.y, ty, k);
    // keep the view inside the arena when it fits, otherwise centre it
    const hw = VW / 2 / cam.zoom, hh = VH / 2 / cam.zoom, M = 20;
    cam.x = hw * 2 >= G.map.W + M * 2 ? G.map.W / 2 : clamp(cam.x, hw - M, G.map.W - hw + M);
    cam.y = hh * 2 >= G.map.H + M * 2 ? G.map.H / 2 : clamp(cam.y, hh - M, G.map.H - hh + M);
  }
  cam.shake = Math.max(0, cam.shake - rdt * 40);
}

/* =====================================================================
 *  RENDERING
 * ===================================================================== */
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let VW = 0, VH = 0, DPR = 1;
const glowCache = {};

function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  VW = innerWidth; VH = innerHeight;
  canvas.width = VW * DPR; canvas.height = VH * DPR;
  G.cam.zoom = clamp(Math.min(VW / 1500, VH / 940), 0.45, 1.4);
}
window.addEventListener('resize', resize);

function glowSprite(color) {
  if (glowCache[color]) return glowCache[color];
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, color + 'cc'); gr.addColorStop(0.25, color + '55'); gr.addColorStop(1, color + '00');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return (glowCache[color] = c);
}
function screenToWorld(sx, sy) {
  const z = G.cam.zoom;
  return { x: (sx - VW / 2) / z + G.cam.x, y: (sy - VH / 2) / z + G.cam.y };
}

function render() {
  if (typeof FPS !== 'undefined') FPS.frame(G.lastDt || 1 / 60);
  const cam = G.cam, z = cam.zoom;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (fpsActive()) {
    // the 3D renderer draws the world; this canvas only carries the HUD layer on top
    ctx.clearRect(0, 0, VW, VH);
    if (!G.attract && G.human) { FPS.overlay(ctx, VW, VH); drawScreenHud(); }
    return;
  }
  ctx.fillStyle = G.map ? G.map.theme.bg : '#020309'; ctx.fillRect(0, 0, VW, VH);
  if (!G.map) return;
  const sx = cam.shake ? rand(-cam.shake, cam.shake) * 0.5 : 0, sy = cam.shake ? rand(-cam.shake, cam.shake) * 0.5 : 0;
  ctx.setTransform(DPR * z, 0, 0, DPR * z, DPR * (VW / 2 - (cam.x + sx) * z), DPR * (VH / 2 - (cam.y + sy) * z));
  const bloom = G.settings.bloom;

  // floor
  const style = G.map.theme.style;
  ctx.fillStyle = floorPatternFor(style); ctx.fillRect(0, 0, G.map.W, G.map.H);
  // team bases
  if (G.cfg.mode !== 'ffa') {
    let gr = ctx.createLinearGradient(40, 0, 360, 0);
    gr.addColorStop(0, 'rgba(39,232,255,0.12)'); gr.addColorStop(1, 'rgba(39,232,255,0)');
    ctx.fillStyle = gr; ctx.fillRect(40, 40, 320, G.map.H - 80);
    gr = ctx.createLinearGradient(G.map.W - 40, 0, G.map.W - 360, 0);
    gr.addColorStop(0, 'rgba(255,45,111,0.12)'); gr.addColorStop(1, 'rgba(255,45,111,0)');
    ctx.fillStyle = gr; ctx.fillRect(G.map.W - 360, 40, 320, G.map.H - 80);
  }
  // center marking
  if (style === 'neon') {
    ctx.strokeStyle = 'rgba(120,200,255,0.06)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(G.map.W / 2, 40); ctx.lineTo(G.map.W / 2, G.map.H - 40); ctx.stroke();
  }
  drawPits();

  drawZone();
  drawPads(bloom);
  drawWalls(bloom);

  // ghosts
  for (const q of G.parts) if (q.k === 'ghost') {
    ctx.globalAlpha = (q.life / q.max) * 0.35;
    ctx.fillStyle = q.color;
    ctx.beginPath(); ctx.arc(q.x, q.y, CFG.PR, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (isSurvival()) drawAimbotSights();
  for (const p of G.players) if (p.alive) drawPlayer(p, bloom);

  // beams + particles (additive)
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const b of G.beams) {
    const a = b.life / b.max;
    ctx.beginPath();
    for (const s of b.segs) { ctx.moveTo(s[0], s[1]); ctx.lineTo(s[2], s[3]); }
    if (bloom) { ctx.strokeStyle = b.color; ctx.globalAlpha = a * 0.18; ctx.lineWidth = b.width * 7; ctx.stroke(); }
    ctx.globalAlpha = a * 0.7; ctx.lineWidth = b.width * 2.2; ctx.strokeStyle = b.color; ctx.stroke();
    ctx.globalAlpha = a; ctx.lineWidth = b.width * 0.7; ctx.strokeStyle = '#ffffff'; ctx.stroke();
  }
  for (const q of G.parts) {
    const a = q.life / q.max;
    if (q.k === 's') {
      ctx.globalAlpha = a; ctx.strokeStyle = q.color; ctx.lineWidth = q.size;
      ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x - q.vx * 0.03, q.y - q.vy * 0.03); ctx.stroke();
    } else if (q.k === 'r') {
      ctx.globalAlpha = a; ctx.strokeStyle = q.color; ctx.lineWidth = q.width * a + 0.5;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.radius * (1 - a * a * 0.8), 0, TAU); ctx.stroke();
    } else if (q.k === 'slash') {
      ctx.globalAlpha = a; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(q.x, q.y, CFG.PR + 24, q.angle - 0.9 + (1 - a) * 0.4, q.angle + 0.9 * (1 - a)); ctx.stroke();
    } else if (q.k === 'g' && bloom) {
      ctx.globalAlpha = a; const s = q.size * (1.5 - a * 0.5);
      ctx.drawImage(glowSprite(q.color), q.x - s, q.y - s, s * 2, s * 2);
    }
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';

  // floating texts
  ctx.textAlign = 'center';
  for (const t of G.texts) {
    ctx.globalAlpha = clamp(t.life / t.max * 1.5, 0, 1);
    ctx.font = `700 ${t.size}px Orbitron, sans-serif`;
    ctx.fillStyle = t.color; ctx.fillText(t.text, t.x, t.y);
  }
  ctx.globalAlpha = 1;

  // screen space
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (G.human && !G.attract) drawScreenHud();
}

// telegraph: a red sight line grows brighter as a bot locks on
function drawAimbotSights() {
  const h = G.human;
  if (!h || !h.alive) return;
  ctx.lineCap = 'round';
  for (const b of G.players) {
    if (!b.isBot || !b.alive || !b.ai.lock || b.reloadT > 0) continue;
    const f = b.ai.lock / aimLevel().lock;
    const firing = f >= 1;
    ctx.globalAlpha = firing ? 0.9 : 0.15 + f * 0.55;
    ctx.strokeStyle = firing ? '#ffffff' : '#ff2d6f';
    ctx.lineWidth = firing ? 1.5 : 1 + f;
    ctx.setLineDash(firing ? [] : [10, 8]);
    ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(h.x, h.y); ctx.stroke();
  }
  ctx.setLineDash([]); ctx.globalAlpha = 1;
}

/* ---------- arena themes (top-down) ---------- */
const floorPatterns = {};
function seeded(seed) { let s = seed >>> 0; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9 >>> 0) / 4294967296); }
function makeFloorPattern(style) {
  const size = style === 'war' || style === 'ice' ? 160 : 80;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  const R = seeded(7);
  if (style === 'retro') {
    // checkerboard of chunky tiles with a pixel highlight
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      g.fillStyle = (i + j) % 2 ? '#1a2347' : '#141c3b'; g.fillRect(i * 40, j * 40, 40, 40);
      g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(i * 40, j * 40, 40, 4); g.fillRect(i * 40, j * 40, 4, 40);
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(i * 40, j * 40 + 36, 40, 4); g.fillRect(i * 40 + 36, j * 40, 4, 40);
    }
  } else if (style === 'war') {
    g.fillStyle = '#2b2417'; g.fillRect(0, 0, size, size);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = R() < 0.5 ? 'rgba(0,0,0,0.18)' : 'rgba(255,220,160,0.06)';
      const r = 1 + R() * 3; g.fillRect(R() * size, R() * size, r, r);
    }
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1.5;
    g.beginPath(); let x = R() * size, y = 0; g.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += (R() - 0.5) * 40; y += size / 6; g.lineTo(x, y); }
    g.stroke();
  } else if (style === 'ice') {
    g.fillStyle = '#0e2335'; g.fillRect(0, 0, size, size);
    g.strokeStyle = 'rgba(200,240,255,0.06)'; g.lineWidth = 6;
    for (let k = -size; k < size * 2; k += 46) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + size, size); g.stroke(); }
    g.strokeStyle = 'rgba(170,230,255,0.22)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(10, 30); g.lineTo(60, 52); g.lineTo(80, 40); g.lineTo(120, 90); g.moveTo(60, 52); g.lineTo(52, 100); g.stroke();
    g.strokeStyle = 'rgba(150,210,255,0.08)'; g.lineWidth = 1; g.strokeRect(0.5, 0.5, size, size);
  } else if (style === 'space') {
    g.fillStyle = '#121722'; g.fillRect(0, 0, size, size);
    g.fillStyle = '#161c29'; g.fillRect(4, 4, size - 8, size - 8);
    g.strokeStyle = '#0b0e15'; g.lineWidth = 2; g.strokeRect(1, 1, size - 2, size - 2);
    g.fillStyle = '#2a3245'; for (const [x, y] of [[9, 9], [size - 9, 9], [9, size - 9], [size - 9, size - 9]]) { g.beginPath(); g.arc(x, y, 2, 0, TAU); g.fill(); }
    g.strokeStyle = 'rgba(120,150,210,0.08)'; g.beginPath(); g.moveTo(size / 2, 8); g.lineTo(size / 2, size - 8); g.stroke();
  } else {
    g.fillStyle = '#060913'; g.fillRect(0, 0, 80, 80);
    g.strokeStyle = 'rgba(90,150,255,0.07)'; g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, 80, 80);
    g.strokeStyle = 'rgba(90,150,255,0.035)';
    g.beginPath(); g.moveTo(40, 0); g.lineTo(40, 80); g.moveTo(0, 40); g.lineTo(80, 40); g.stroke();
    g.fillStyle = 'rgba(120,200,255,0.18)'; g.fillRect(0, 0, 2, 2);
  }
  return (floorPatterns[style] = ctx.createPattern(c, 'repeat'));
}
const floorPatternFor = style => floorPatterns[style] || makeFloorPattern(style);

function hazardStripes(x, y, w, h, band, a = 1) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x - band, y - band, w + band * 2, h + band * 2); ctx.rect(x, y, w, h); ctx.clip('evenodd');
  ctx.globalAlpha = a;
  ctx.fillStyle = '#f2c230'; ctx.fillRect(x - band, y - band, w + band * 2, h + band * 2);
  ctx.strokeStyle = '#151515'; ctx.lineWidth = band * 0.7;
  ctx.beginPath();
  for (let k = -h - band * 2; k < w + h + band * 2; k += band * 1.6) { ctx.moveTo(x + k, y - band); ctx.lineTo(x + k + h + band * 2, y + h + band); }
  ctx.stroke();
  ctx.restore();
}
function drawPits() {
  const style = G.map.theme.style;
  for (const q of G.pits) {
    // jagged-ish rim, then a hole that gets darker towards the middle
    ctx.fillStyle = style === 'war' ? '#1a140b' : '#05070d';
    ctx.fillRect(q.x - 6, q.y - 6, q.w + 12, q.h + 12);
    const gr = ctx.createRadialGradient(q.x + q.w / 2, q.y + q.h / 2, 4, q.x + q.w / 2, q.y + q.h / 2, Math.max(q.w, q.h) * 0.75);
    gr.addColorStop(0, '#000'); gr.addColorStop(0.7, '#050403'); gr.addColorStop(1, style === 'war' ? '#2a1d10' : '#101828');
    ctx.fillStyle = gr; ctx.fillRect(q.x, q.y, q.w, q.h);
    hazardStripes(q.x, q.y, q.w, q.h, 8, 0.9);
    // warning chevrons pulse so pits are easy to spot
    ctx.globalAlpha = 0.25 + 0.2 * Math.sin(G.time * 4);
    ctx.strokeStyle = '#ff4d2d'; ctx.lineWidth = 2;
    ctx.strokeRect(q.x - 12, q.y - 12, q.w + 24, q.h + 24);
    ctx.globalAlpha = 1;
  }
}

function drawWallNeon(w, bloom, t) {
  if (w.mirror) {
    ctx.fillStyle = 'rgba(160,240,255,0.14)'; ctx.fillRect(w.x, w.y, w.w, w.h);
    ctx.save(); ctx.beginPath(); ctx.rect(w.x, w.y, w.w, w.h); ctx.clip();
    ctx.strokeStyle = 'rgba(200,250,255,0.28)'; ctx.lineWidth = 2;
    ctx.beginPath();
    const off = (t * 20) % 16;
    for (let k = -w.h; k < w.w + w.h; k += 16) { ctx.moveTo(w.x + k + off, w.y); ctx.lineTo(w.x + k + off - w.h, w.y + w.h); }
    ctx.stroke(); ctx.restore();
    if (bloom) { ctx.strokeStyle = 'rgba(160,245,255,0.25)'; ctx.lineWidth = 8; ctx.strokeRect(w.x, w.y, w.w, w.h); }
    ctx.strokeStyle = '#d8fdff'; ctx.lineWidth = 2; ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);
  } else {
    ctx.fillStyle = '#0c1430'; ctx.fillRect(w.x, w.y, w.w, w.h);
    ctx.fillStyle = 'rgba(80,120,255,0.08)'; ctx.fillRect(w.x + 5, w.y + 5, w.w - 10, w.h - 10);
    if (bloom) { ctx.strokeStyle = 'rgba(70,120,255,0.22)'; ctx.lineWidth = 8; ctx.strokeRect(w.x, w.y, w.w, w.h); }
    ctx.strokeStyle = '#4f7dff'; ctx.lineWidth = 2; ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);
  }
}
function bevel(w, light, dark, b) {
  ctx.fillStyle = light; ctx.fillRect(w.x, w.y, w.w, b); ctx.fillRect(w.x, w.y, b, w.h);
  ctx.fillStyle = dark; ctx.fillRect(w.x, w.y + w.h - b, w.w, b); ctx.fillRect(w.x + w.w - b, w.y, b, w.h);
}
function drawWallRetro(w) {
  if (w.mirror) {
    ctx.fillStyle = '#29adff'; ctx.fillRect(w.x, w.y, w.w, w.h);
    bevel(w, '#a8e4ff', '#1560a0', 6);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(w.x + 12, w.y + 12, 8, 8); ctx.fillRect(w.x + 22, w.y + 12, 4, 4); ctx.fillRect(w.x + 12, w.y + 22, 4, 4);
    return;
  }
  const border = w.border;
  ctx.fillStyle = border ? '#5c2a26' : '#ab5236'; ctx.fillRect(w.x, w.y, w.w, w.h);
  // bricks: staggered rows with dark mortar
  ctx.save(); ctx.beginPath(); ctx.rect(w.x, w.y, w.w, w.h); ctx.clip();
  ctx.fillStyle = border ? '#3b1b19' : '#6e2c1c';
  const bh = 20, bw = 40;
  for (let row = 0, y = w.y; y < w.y + w.h; row++, y += bh) {
    ctx.fillRect(w.x, y, w.w, 3);
    for (let x = w.x + (row % 2 ? bw / 2 : 0); x < w.x + w.w; x += bw) ctx.fillRect(x, y, 3, bh);
  }
  ctx.restore();
  bevel(w, border ? '#7a3a32' : '#e07a52', border ? '#2a1210' : '#5a2416', 5);
}
function drawWallWar(w) {
  const { x, y } = w;
  if (w.border) { ctx.fillStyle = '#3a332a'; ctx.fillRect(x, y, w.w, w.h); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x + 6, y + 6, w.w - 12, w.h - 12); return; }
  if (w.kind === 'c') {
    // wooden crates, 80 px each
    for (let cx = x; cx < x + w.w - 1; cx += 80) for (let cy = y; cy < y + w.h - 1; cy += 80) {
      const s = Math.min(80, x + w.w - cx), t = Math.min(80, y + w.h - cy);
      ctx.fillStyle = '#8b5a2b'; ctx.fillRect(cx, cy, s, t);
      ctx.strokeStyle = '#5e3a19'; ctx.lineWidth = 3;
      ctx.beginPath(); for (let k = 1; k < 4; k++) { ctx.moveTo(cx, cy + t * k / 4); ctx.lineTo(cx + s, cy + t * k / 4); } ctx.stroke();
      ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(cx + 6, cy + 6); ctx.lineTo(cx + s - 6, cy + t - 6); ctx.stroke();
      ctx.strokeStyle = '#3e2410'; ctx.lineWidth = 5; ctx.strokeRect(cx + 2.5, cy + 2.5, s - 5, t - 5);
    }
    return;
  }
  if (w.kind === 's') {
    // sandbags: staggered rounded bags
    ctx.fillStyle = '#6f5f3e'; ctx.fillRect(x, y, w.w, w.h);
    const vertical = w.h > w.w;
    const len = vertical ? w.h : w.w, thick = vertical ? w.w : w.h;
    for (let row = 0; row * 20 < thick; row++) for (let k = (row % 2 ? -18 : 0); k < len; k += 36) {
      const a = Math.max(0, k), b = Math.min(len, k + 34);
      if (b - a < 6) continue;
      const bx = vertical ? x + row * 20 : x + a, by = vertical ? y + a : y + row * 20;
      const bwid = vertical ? 19 : b - a, bhei = vertical ? b - a : 19;
      ctx.fillStyle = '#a8926a'; ctx.strokeStyle = '#5a4a2c'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bx + 1, by + 1, bwid - 2, bhei - 2, 7) : ctx.rect(bx + 1, by + 1, bwid - 2, bhei - 2); ctx.fill(); ctx.stroke();
    }
    return;
  }
  if (w.mirror) {
    // sheet metal with rivets reflects lasers
    ctx.fillStyle = '#9fb3c8'; ctx.fillRect(x, y, w.w, w.h);
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(x + 4, y + 4, Math.max(4, w.w * 0.3), w.h - 8);
    ctx.strokeStyle = '#5d6f82'; ctx.lineWidth = 3; ctx.strokeRect(x + 1.5, y + 1.5, w.w - 3, w.h - 3);
    ctx.fillStyle = '#4a5a6a'; for (let k = y + 10; k < y + w.h - 5; k += 30) { ctx.fillRect(x + 6, k, 4, 4); ctx.fillRect(x + w.w - 10, k, 4, 4); }
    return;
  }
  // concrete barrier
  ctx.fillStyle = '#61666e'; ctx.fillRect(x, y, w.w, w.h);
  ctx.fillStyle = '#7a8088'; ctx.fillRect(x + 4, y + 4, w.w - 8, w.h - 8);
  ctx.strokeStyle = '#3e4248'; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, w.w - 2, w.h - 2);
  ctx.strokeStyle = 'rgba(30,30,30,0.5)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(x + w.w * 0.3, y + 4); ctx.lineTo(x + w.w * 0.5, y + w.h * 0.4); ctx.lineTo(x + w.w * 0.35, y + w.h * 0.7); ctx.stroke();
}
function drawWallIce(w, bloom) {
  if (w.border) { ctx.fillStyle = '#2d4a63'; ctx.fillRect(w.x, w.y, w.w, w.h); ctx.fillStyle = 'rgba(220,245,255,0.25)'; ctx.fillRect(w.x, w.y, w.w, 6); return; }
  if (w.mirror) {
    ctx.fillStyle = 'rgba(120,220,255,0.55)'; ctx.fillRect(w.x, w.y, w.w, w.h);
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(w.x + 6, w.y + w.h * 0.7); ctx.lineTo(w.x + w.w * 0.6, w.y + 6); ctx.moveTo(w.x + w.w * 0.3, w.y + w.h - 6); ctx.lineTo(w.x + w.w - 6, w.y + w.h * 0.35); ctx.stroke();
    if (bloom) { ctx.strokeStyle = 'rgba(150,230,255,0.3)'; ctx.lineWidth = 8; ctx.strokeRect(w.x, w.y, w.w, w.h); }
    ctx.strokeStyle = '#e8fbff'; ctx.lineWidth = 2; ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);
    return;
  }
  ctx.fillStyle = '#dff4ff'; ctx.fillRect(w.x, w.y, w.w, w.h);
  bevel(w, '#ffffff', '#9fd0ea', 5);
  ctx.fillStyle = 'rgba(120,180,220,0.25)'; ctx.fillRect(w.x + 8, w.y + w.h * 0.55, w.w - 16, 3);
}
function drawWallSpace(w, bloom, t) {
  if (w.border) { ctx.fillStyle = '#262c3a'; ctx.fillRect(w.x, w.y, w.w, w.h); hazardStripes(w.x + 8, w.y + 8, Math.max(1, w.w - 16), Math.max(1, w.h - 16), 4, 0.35); return; }
  if (w.mirror) {
    // energy shield panel
    ctx.fillStyle = 'rgba(79,216,255,0.22)'; ctx.fillRect(w.x, w.y, w.w, w.h);
    ctx.save(); ctx.beginPath(); ctx.rect(w.x, w.y, w.w, w.h); ctx.clip();
    ctx.strokeStyle = 'rgba(160,240,255,0.45)'; ctx.lineWidth = 1.5;
    const off = (t * 30) % 10;
    ctx.beginPath(); for (let k = w.y + off; k < w.y + w.h; k += 10) { ctx.moveTo(w.x, k); ctx.lineTo(w.x + w.w, k); } ctx.stroke();
    ctx.restore();
    if (bloom) { ctx.strokeStyle = 'rgba(79,216,255,0.35)'; ctx.lineWidth = 8; ctx.strokeRect(w.x, w.y, w.w, w.h); }
    ctx.strokeStyle = '#a9f0ff'; ctx.lineWidth = 2; ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);
    return;
  }
  ctx.fillStyle = '#4a5367'; ctx.fillRect(w.x, w.y, w.w, w.h);
  ctx.fillStyle = '#566078'; ctx.fillRect(w.x + 4, w.y + 4, w.w - 8, w.h - 8);
  ctx.strokeStyle = '#2a303d'; ctx.lineWidth = 2; ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);
  ctx.fillStyle = '#f2c230'; // little warning lights
  ctx.fillRect(w.x + 6, w.y + 6, 5, 5); ctx.fillRect(w.x + w.w - 11, w.y + w.h - 11, 5, 5);
}
function drawWalls(bloom) {
  const t = G.time, style = G.map.theme.style;
  for (const w of G.walls) {
    if (style === 'retro') drawWallRetro(w);
    else if (style === 'war') drawWallWar(w);
    else if (style === 'ice') drawWallIce(w, bloom);
    else if (style === 'space') drawWallSpace(w, bloom, t);
    else if (w.border) { ctx.fillStyle = '#070b18'; ctx.fillRect(w.x, w.y, w.w, w.h); }
    else drawWallNeon(w, bloom, t);
  }
  if (style !== 'neon') return;
  // inner border line
  const T = 40;
  if (bloom) { ctx.strokeStyle = 'rgba(80,120,255,0.2)'; ctx.lineWidth = 10; ctx.strokeRect(T, T, G.map.W - 2 * T, G.map.H - 2 * T); }
  ctx.strokeStyle = '#3a5fd0'; ctx.lineWidth = 2; ctx.strokeRect(T, T, G.map.W - 2 * T, G.map.H - 2 * T);
}

function drawZone() {
  if (G.cfg.mode !== 'zone') return;
  const z = G.map.zone;
  const col = G.zoneContested ? '#ffb627' : G.zoneOwner >= 0 ? TEAM_COLORS[G.zoneOwner] : '#ffffff';
  const gr = ctx.createRadialGradient(z.x, z.y, z.r * 0.2, z.x, z.y, z.r);
  gr.addColorStop(0, col + '00'); gr.addColorStop(1, col + '2a');
  ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(z.x, z.y, z.r, 0, TAU); ctx.fill();
  ctx.save(); ctx.translate(z.x, z.y); ctx.rotate(G.time * 0.3);
  ctx.strokeStyle = col; ctx.globalAlpha = 0.7; ctx.lineWidth = 3; ctx.setLineDash([22, 14]);
  ctx.beginPath(); ctx.arc(0, 0, z.r, 0, TAU); ctx.stroke();
  ctx.rotate(-G.time * 0.7); ctx.globalAlpha = 0.3; ctx.lineWidth = 1.5; ctx.setLineDash([4, 10]);
  ctx.beginPath(); ctx.arc(0, 0, z.r - 14, 0, TAU); ctx.stroke();
  ctx.restore(); ctx.setLineDash([]); ctx.globalAlpha = 1;
}

function drawPads(bloom) {
  for (const pad of G.pads) {
    const P = POWERS[pad.type];
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(pad.x, pad.y, 26, 0, TAU); ctx.stroke();
    if (!pad.active) {
      const f = 1 - pad.t / CFG.PAD_RESPAWN;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(pad.x, pad.y, 26, -Math.PI / 2, -Math.PI / 2 + f * TAU); ctx.stroke();
      continue;
    }
    const y = pad.y + Math.sin(pad.bob) * 3;
    if (bloom) { ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(glowSprite(P.color), pad.x - 50, y - 50, 100, 100); ctx.globalCompositeOperation = 'source-over'; }
    ctx.save(); ctx.translate(pad.x, y); ctx.rotate(Math.PI / 4 + pad.bob * 0.15);
    ctx.fillStyle = '#05070f'; ctx.strokeStyle = P.color; ctx.lineWidth = 3;
    ctx.fillRect(-13, -13, 26, 26); ctx.strokeRect(-13, -13, 26, 26);
    ctx.restore();
    ctx.fillStyle = P.color; ctx.font = '900 14px Orbitron, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(P.glyph, pad.x, y + 1);
    ctx.textBaseline = 'alphabetic';
  }
}

/* Classic Roblox "noob" colours: yellow skin, blue shirt, green pants */
const NOOB_2D = { skin: '#f5cd30', shirt: '#0d69ac', pants: '#4b974b' };
function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (sh) => Math.round(((pa >> sh) & 255) * (1 - t) + ((pb >> sh) & 255) * t);
  return '#' + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1);
}

/* Cartoon guns (top-down): drawn as a side profile along the aim direction, black outlines. */
function gunPart(c, fill, draw) { c.fillStyle = fill; c.beginPath(); draw(); c.fill(); c.stroke(); }
function drawGun2D(p, rec, c = ctx) {
  c.save();
  c.translate(4 - rec, 5);
  c.strokeStyle = '#05060a'; c.lineWidth = 1.4; c.lineJoin = 'round';
  const glow = p.charging ? '#ffffff' : p.color;
  if (skinOf(p, p.slot === 'knife' ? 'knife' : p.weapon) === 'void') { drawVoidGun2D(p, c, glow); c.restore(); return; }
  if (p.slot === 'knife') {
    // swing: sweep the blade across in front
    const sw = p.swingT > 0 ? Math.sin((1 - p.swingT / 0.25) * Math.PI) : 0;
    c.rotate(-0.5 + sw * 1.4);
    gunPart(c, '#1e1a17', () => { c.rect(2, -1.8, 8, 3.6); });                                                  // handle
    gunPart(c, '#6b7280', () => { c.rect(10, -3.2, 1.8, 6.4); });                                              // guard
    gunPart(c, '#d9dee6', () => { c.moveTo(11.8, -1.9); c.lineTo(22, -1.3); c.lineTo(26, 0.4); c.lineTo(11.8, 1.9); c.closePath(); }); // blade
    c.fillStyle = glow; c.fillRect(3.5, -0.5, 5, 1);                                                          // neon grip line
    c.restore();
    return;
  }
  if (p.weapon === 'pistol') {
    gunPart(c, '#2a2420', () => { c.moveTo(6, 0); c.lineTo(11, 0); c.lineTo(10, 8); c.lineTo(5.5, 8); c.closePath(); });   // grip
    gunPart(c, '#2b303b', () => { c.arc(11, 2, 2.6, 0, Math.PI); });                                                        // trigger guard
    gunPart(c, '#4a505e', () => { c.rect(4, -3, 16, 4.4); });                                                               // slide
    c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 0.8;
    c.beginPath(); for (let k = 6; k < 10; k += 1.3) { c.moveTo(k, -2.6); c.lineTo(k, 0.8); } c.stroke();
    c.strokeStyle = '#05060a'; c.lineWidth = 1.4;
    gunPart(c, '#1b1e25', () => { c.rect(20, -1.8, 2, 2.6); });                                                            // muzzle
    c.fillStyle = glow; c.fillRect(10, -1.6, 9, 1.2);                                                                  // neon strip
  } else if (p.weapon === 'minigun') {
    // INFERNO minigun: flame-painted housing, ammo drum, carry handle and a six-barrel cluster
    gunPart(c, '#b3261e', () => { c.arc(9, 6, 5, 0, Math.PI * 2); });                                                       // ammo drum
    gunPart(c, '#2a2224', () => { c.moveTo(6, 1); c.lineTo(10, 1); c.lineTo(9, 9); c.lineTo(5, 9); c.closePath(); });         // rear grip
    gunPart(c, '#2a2224', () => { c.rect(24, 2, 3, 7); });                                                                  // front handle
    gunPart(c, '#1c1517', () => { c.rect(0, -4.5, 20, 7.5); });                                                             // motor housing
    gunPart(c, '#3d3a40', () => { c.rect(4, -8, 12, 1.6); c.rect(5, -8, 1.4, 4); c.rect(13.6, -8, 1.4, 4); });               // carry handle
    gunPart(c, '#b3261e', () => { c.rect(19, -4, 3, 6.5); });                                                               // collar
    gunPart(c, '#3d3a40', () => { c.rect(22, -3.4, 22, 5.2); });                                                            // barrel cluster
    c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 0.7;
    c.beginPath(); for (const y of [-1.7, 0, 1.7]) { c.moveTo(22, y); c.lineTo(44, y); } c.stroke();
    c.strokeStyle = '#05060a'; c.lineWidth = 1.4;
    gunPart(c, '#b3261e', () => { c.rect(42, -4, 2.4, 6.4); });                                                             // hot muzzle clamp
    c.fillStyle = '#ff7a1a'; c.beginPath(); c.moveTo(2, 2); c.quadraticCurveTo(7, -3, 9, -4); c.quadraticCurveTo(10, 0, 14, 2); c.closePath(); c.fill(); // painted flames
    c.fillStyle = '#ffc23a'; c.beginPath(); c.moveTo(5, 2); c.quadraticCurveTo(8, -1, 9, -2); c.quadraticCurveTo(10, 0.5, 12, 2); c.closePath(); c.fill();
    if (rec > 1) { c.fillStyle = 'rgba(255,140,30,0.9)'; c.beginPath(); c.moveTo(44.4, -3); c.lineTo(50 + rec * 2, 0); c.lineTo(44.4, 2.6); c.closePath(); c.fill(); } // muzzle fire
    c.fillStyle = glow; c.fillRect(1, 1.4, 16, 1);                                                                          // neon strip
  } else if (p.weapon === 'crystal') {
    // PRISM crystal rifle ("Crystal Fury"): dark frame overgrown with purple and blue crystal shards
    const V = '#8a4dff', I = '#6f3be0', A = '#7fa8ff', P = '#d6d0ff';
    const spike = (x, y, ang, len, w, col) => gunPart(c, col, () => {       // a crystal shard from (x, y) pointing at ang
      const ca = Math.cos(ang), sa = Math.sin(ang), nx = -sa * w, ny = ca * w;
      c.moveTo(x - nx, y - ny); c.lineTo(x + ca * len * 0.35 + nx * 1.3, y + sa * len * 0.35 + ny * 1.3);
      c.lineTo(x + ca * len, y + sa * len); c.lineTo(x + ca * len * 0.35 - nx * 1.3, y + sa * len * 0.35 - ny * 1.3); c.closePath();
    });
    spike(2, 0.5, Math.PI + 0.25, 10, 2.2, V);                              // crystal fin stock
    spike(3, -1.5, Math.PI + 0.75, 7, 1.4, A);
    spike(3, 2.5, Math.PI - 0.6, 6, 1.2, I);
    spike(16, 3.5, 1.75, 9, 1.8, V);                                         // crystal magazine
    spike(13.5, 3.5, 2.05, 6.5, 1.2, A);
    gunPart(c, '#1a1428', () => { c.moveTo(4, -3.6); c.lineTo(24, -3.6); c.lineTo(26, -1.8); c.lineTo(26, 3); c.lineTo(4, 3.6); c.closePath(); });   // receiver
    gunPart(c, '#2a2140', () => { c.rect(6, -4.8, 16, 1.6); });                                                                                   // plating
    gunPart(c, '#1a1428', () => { c.rect(26, -1.5, 18, 3); });                                                                                    // barrel
    gunPart(c, '#3a3352', () => { c.rect(43, -2.2, 1.8, 4.4); });                                                                                 // muzzle collar
    for (const [x, len, col] of [[30, 4.5, A], [35, 4, V], [39.5, 3.4, A]]) { spike(x, -1.5, -2.2, len, 0.9, col); spike(x - 1.5, 1.5, 2.2, len * 0.8, 0.8, col === A ? I : V); } // barrel shards
    for (const [x, ang, len, col] of [[11, -1.9, 9, I], [14, -1.62, 12, V], [17, -1.35, 10, A], [20, -1.15, 7, V], [9, -2.25, 6, A]]) spike(x, -4.6, ang, len, 1.6, col); // spiky top cluster
    spike(45, 0, 0, 7, 1.9, P);                                                                                                                 // crystal spear tip
    gunPart(c, P, () => { c.moveTo(11, 0); c.lineTo(14.5, -2.8); c.lineTo(18, 0); c.lineTo(14.5, 2.8); c.closePath(); });                         // glowing diamond
    c.fillStyle = glow; c.fillRect(5.5, 1.6, 17, 1); c.fillRect(27, -0.4, 15, 0.8);                                                             // neon strips
  } else {
    gunPart(c, '#b8692e', () => { c.moveTo(-4, -2.6); c.lineTo(8, -2.2); c.lineTo(8, 2.4); c.lineTo(-4, 4.6); c.closePath(); }); // wooden stock
    gunPart(c, '#c4511d', () => { c.moveTo(15, 2); c.lineTo(19.5, 2); c.quadraticCurveTo(21, 7, 25, 10.5); c.lineTo(21, 12); c.quadraticCurveTo(17, 7.5, 15, 2); }); // banana mag
    gunPart(c, '#2b2f3a', () => { c.rect(8, -2.8, 13, 5.2); });                                                            // receiver
    gunPart(c, '#b8692e', () => { c.rect(21, -2.4, 8, 4.6); });                                                            // handguard
    gunPart(c, '#1b1e25', () => { c.rect(21, -4, 10, 1.6); });                                                             // gas tube
    gunPart(c, '#1b1e25', () => { c.rect(29, -1.1, 9, 2.2); });                                                            // barrel
    gunPart(c, '#1b1e25', () => { c.rect(34, -4, 1.6, 3); });                                                              // front sight
    gunPart(c, '#1b1e25', () => { c.rect(38, -1.7, 2.6, 3.4); });                                                          // muzzle brake
    c.fillStyle = glow; c.fillRect(9.5, -0.6, 10, 1.2);                                                                // neon strip
  }
  c.restore();
}

// VOID skins (rifle, pistol, knife): black faceted metal with glowing purple edges
function drawVoidGun2D(p, c, glow) {
  const D = '#120e1a', PL = '#241b33', E = '#b06bff', W = '#e2c8ff';
  const edgeLine = (pts, w = 0.9) => { c.save(); c.strokeStyle = E; c.lineWidth = w; c.beginPath(); c.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.stroke(); c.restore(); };
  if (p.slot === 'knife') {
    const sw = p.swingT > 0 ? Math.sin((1 - p.swingT / 0.25) * Math.PI) : 0;
    c.rotate(-0.5 + sw * 1.4);
    // VOID KATANA: wrapped handle, glowing guard, long curved black blade with a pale edge and a violet void line
    gunPart(c, D, () => { c.rect(-4, -1.6, 12, 3.2); });                                                           // handle
    c.save(); c.strokeStyle = E; c.lineWidth = 0.7; c.beginPath(); for (let x = -3; x < 7; x += 2.4) { c.moveTo(x, -1.4); c.lineTo(x + 1.6, 1.4); } c.stroke(); c.restore(); // wrap
    gunPart(c, PL, () => { c.ellipse(9, 0, 1.2, 3.2, 0, 0, Math.PI * 2); });                                       // guard
    c.save(); c.strokeStyle = E; c.lineWidth = 0.6; c.beginPath(); c.ellipse(9, 0, 1.2, 3.2, 0, 0, Math.PI * 2); c.stroke(); c.restore();
    c.save(); c.globalAlpha = 0.35; c.fillStyle = E; c.beginPath(); c.moveTo(10, -3.4); c.quadraticCurveTo(28, -6, 44, -6.4); c.lineTo(44, -2.6); c.quadraticCurveTo(28, 1.6, 10, 2.4); c.closePath(); c.fill(); c.restore(); // void aura
    gunPart(c, D, () => { c.moveTo(10, -1.5); c.quadraticCurveTo(28, -3.4, 43, -4.6); c.lineTo(46, -4.4); c.quadraticCurveTo(29, 0.2, 10, 1.3); c.closePath(); }); // blade
    edgeLine([10.5, 1.1, 20, 0.2, 30, -1.4, 45, -4.2], 0.8);                                                         // void line
    c.save(); c.strokeStyle = W; c.lineWidth = 0.6; c.beginPath(); c.moveTo(10.5, 1.4); c.quadraticCurveTo(29, 0.6, 46, -4.3); c.stroke(); c.restore(); // pale cutting edge
    c.fillStyle = glow; c.fillRect(-2, -0.4, 7, 0.8);
    return;
  }
  if (p.weapon === 'pistol') {
    gunPart(c, D, () => { c.moveTo(6, 0); c.lineTo(11, 0); c.lineTo(10, 8); c.lineTo(5.5, 8); c.closePath(); });   // grip
    edgeLine([10.6, 0.5, 9.7, 7.6]);
    gunPart(c, PL, () => { c.arc(11, 2, 2.6, 0, Math.PI); });                                                     // trigger guard
    gunPart(c, D, () => { c.moveTo(4, -3); c.lineTo(18, -3); c.lineTo(20, -1); c.lineTo(20, 1.4); c.lineTo(4, 1.4); c.closePath(); }); // slide
    edgeLine([5, -1.2, 18.5, -1.2]);                                                                              // glowing slot
    gunPart(c, W, () => { c.moveTo(20, -1.6); c.lineTo(24, -0.2); c.lineTo(20, 1.2); c.closePath(); });          // muzzle spike
    c.fillStyle = glow; c.fillRect(8, 0.2, 7, 0.9);
    return;
  }
  // rifle: "Void Requiem"
  gunPart(c, D, () => { c.moveTo(-3, -2.8); c.lineTo(8, -2.2); c.lineTo(8, 2.4); c.lineTo(-3, 4); c.closePath(); });       // stock
  gunPart(c, PL, () => { c.moveTo(-1, 2.5); c.quadraticCurveTo(-6, 6, -8, 11); c.lineTo(-4, 9); c.quadraticCurveTo(-2, 6, 3, 3.2); c.closePath(); }); // curved blade fin
  edgeLine([-1, 2.6, -5.6, 7, -8, 11]);
  gunPart(c, D, () => { c.moveTo(15, 2); c.lineTo(19.5, 2); c.quadraticCurveTo(21, 7, 25, 10.5); c.lineTo(21, 12); c.quadraticCurveTo(17, 7.5, 15, 2); }); // curved magazine
  edgeLine([19.6, 2.4, 21.2, 7, 24.6, 10.2]);
  gunPart(c, D, () => { c.rect(7, -3, 15, 5.6); });                                                             // receiver
  edgeLine([8, -2.2, 21, -2.2]);
  gunPart(c, PL, () => { c.rect(22, -2.2, 9, 4.2); });                                                          // handguard
  gunPart(c, D, () => { c.rect(31, -1, 9, 2); });                                                               // barrel
  for (const x of [24, 28, 34]) gunPart(c, E, () => { c.moveTo(x, -2.2); c.lineTo(x + 1.6, -4.6); c.lineTo(x + 2.4, -2.2); c.closePath(); }); // spikes
  gunPart(c, W, () => { c.moveTo(40, -1.8); c.lineTo(45, 0); c.lineTo(40, 1.8); c.closePath(); });             // muzzle spike
  gunPart(c, '#050308', () => { c.arc(14.5, 0, 2.6, 0, Math.PI * 2); });                                        // the void eye
  c.save(); c.strokeStyle = E; c.lineWidth = 0.9; c.beginPath(); c.arc(14.5, 0, 2.6, 0, Math.PI * 2); c.stroke(); c.restore();
  c.fillStyle = W; c.beginPath(); c.moveTo(14.5, -1.4); c.lineTo(14.9, 0); c.lineTo(14.5, 1.4); c.lineTo(14.1, 0); c.closePath(); c.fill();
  c.fillStyle = glow; c.fillRect(8, 1, 4, 0.9);
}

function drawPlayer(p, bloom) {
  const blink = p.spawnProt > 0 && Math.floor(G.time * 12) % 2 === 0;
  if (bloom) {
    ctx.globalCompositeOperation = 'lighter';
    const s = 64 + (p.charging ? p.charge * 40 : 0);
    ctx.globalAlpha = blink ? 0.3 : 0.8;
    ctx.drawImage(glowSprite(p.color), p.x - s, p.y - s, s * 2, s * 2);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  if (p.z > 0) {
    // airborne: shadow stays on the floor, the operator rises and grows
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r * (1 - p.z / 400), p.r * 0.7 * (1 - p.z / 400), 0, 0, TAU); ctx.fill();
  }
  ctx.save();
  ctx.translate(p.x, p.y - Math.max(0, p.z) * 0.3);
  if (p.z > 0) ctx.scale(1 + p.z / 220, 1 + p.z / 220);
  if (p.z < 0) { const k = Math.max(0.08, 1 + p.z / 140); ctx.scale(k, k); ctx.globalAlpha = k; } // falling into a pit
  if (blink) ctx.globalAlpha = 0.45;
  // gun
  ctx.save(); ctx.rotate(p.angle);
  drawGun2D(p, p.recoil * 4);
  ctx.restore();
  // Roblox-style "noob", seen from above: blue shoulders in a team vest, yellow arms on the gun, yellow head
  const flash = p.hurtFlash > 0 ? p.hurtFlash : 0;
  const tint = (hex) => flash ? `rgba(255,255,255,${0.35 + flash * 0.55})` : hex;
  ctx.save(); ctx.rotate(p.angle);
  ctx.lineJoin = 'round'; ctx.strokeStyle = '#05060a'; ctx.lineWidth = 1.6;
  const limb = (x, y, w, h, rot) => { ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.beginPath(); ctx.rect(0, -h / 2, w, h); ctx.fill(); ctx.stroke(); ctx.restore(); };
  ctx.fillStyle = tint(NOOB_2D.skin);
  limb(-1, 13, 17, 6.5, -0.32);   // right arm reaching to the grip
  limb(-1, -13, 20, 6.5, 0.62);   // left arm across to the handguard
  ctx.fillStyle = tint(NOOB_2D.shirt);
  ctx.beginPath(); ctx.rect(-6.5, -15, 13, 30); ctx.fill(); ctx.stroke();               // torso / shoulders
  ctx.fillStyle = p.color;                                                              // laser tag vest
  ctx.fillRect(-6.5, -15, 3, 30); ctx.fillRect(3.5, -15, 3, 30);
  ctx.fillRect(-6.5, -3, 13, 6);
  ctx.restore();
  // head (the headshot target): plain yellow, or glowing team colour with the head-glow setting
  const glowHead = G.settings.headGlow;
  if (glowHead && G.settings.bloom) { ctx.shadowColor = p.color; ctx.shadowBlur = 12; }
  ctx.fillStyle = tint(glowHead ? mixHex(NOOB_2D.skin, p.color, 0.55) : NOOB_2D.skin);
  ctx.strokeStyle = glowHead ? p.color : '#05060a'; ctx.lineWidth = glowHead ? 2.2 : 1.6;
  ctx.beginPath(); ctx.arc(0, 0, SURV.HEAD_R + 0.5, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.shadowBlur = 0;
  // vest integrity arc
  ctx.strokeStyle = p.hp < p.maxHp * 0.35 ? '#ff2d6f' : p.color; ctx.globalAlpha *= 0.6; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, p.r + 3, -Math.PI / 2, -Math.PI / 2 + TAU * (p.hp / p.maxHp)); ctx.stroke();
  ctx.globalAlpha = blink ? 0.45 : 1;
  // overshield
  if (p.overshield > 0) {
    ctx.save(); ctx.rotate(G.time * 2);
    ctx.strokeStyle = '#7cf8ff'; ctx.globalAlpha = 0.5 + 0.5 * (p.overshield / CFG.OVERSHIELD); ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.arc(0, 0, p.r + 7, 0, TAU); ctx.stroke(); ctx.restore(); ctx.setLineDash([]);
  }
  if (p.spawnProt > 0) {
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, 0, p.r + 10 + Math.sin(G.time * 10) * 2, 0, TAU); ctx.stroke();
  }
  // charge
  if (p.charging) {
    ctx.strokeStyle = p.charge >= 1 ? '#ffffff' : '#ffb627'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, p.r + 12, -Math.PI / 2, -Math.PI / 2 + TAU * p.charge); ctx.stroke();
    if (p.charge >= 1 && Math.floor(G.time * 20) % 2) { ctx.fillStyle = 'rgba(255,255,255,0.2)'; ctx.beginPath(); ctx.arc(0, 0, p.r, 0, TAU); ctx.fill(); }
  }
  // power auras
  if (p.power.haste > 0 || p.power.rapid > 0 || p.power.rico > 0) {
    const k = p.power.rapid > 0 ? 'rapid' : p.power.rico > 0 ? 'rico' : 'haste';
    ctx.strokeStyle = POWERS[k].color; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.6;
    for (let i = 0; i < 3; i++) { const a = G.time * 4 + i * TAU / 3; ctx.beginPath(); ctx.arc(0, 0, p.r + 4, a, a + 0.6); ctx.stroke(); }
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // name tag
  if (p !== G.human) {
    ctx.textAlign = 'center';
    ctx.font = '700 12px Rajdhani, sans-serif';
    ctx.fillStyle = p.color; ctx.globalAlpha = 0.9;
    ctx.fillText(p.name, p.x, p.y - p.r - 16);
    ctx.globalAlpha = 1;
    const bw = p.maxHp > 100 ? 42 : 34, hp = p.hp / p.maxHp;
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(p.x - bw / 2, p.y - p.r - 11, bw, 3);
    ctx.fillStyle = hp < 0.35 ? '#ff2d6f' : p.color; ctx.fillRect(p.x - bw / 2, p.y - p.r - 11, bw * hp, 3);
    if (p.overshield > 0) { ctx.fillStyle = '#7cf8ff'; ctx.fillRect(p.x - bw / 2, p.y - p.r - 14, bw * p.overshield / CFG.OVERSHIELD, 2); }
    if (isSurvival() && p.isBot && p.reloadT > 0) {
      const f = 1 - p.reloadT / SURV.BOT_RELOAD;
      ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r + 9, 0, TAU); ctx.stroke();
      ctx.strokeStyle = '#ffb627';
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r + 9, -Math.PI / 2, -Math.PI / 2 + TAU * f); ctx.stroke();
      ctx.font = '700 10px Rajdhani, sans-serif'; ctx.fillStyle = '#ffb627';
      ctx.fillText('RELOADING ' + p.reloadT.toFixed(1), p.x, p.y + p.r + 24);
    }
  }
}

// the game is first person only; the menus show a 3D chase camera of the demo match
function fpsActive() { return G.view === 'fps' && !!G.map && (G.attract || !!G.human) && typeof FPS !== 'undefined' && FPS.ready; }
function drawScreenHud() {
  const h = G.human;
  const fp = fpsActive();
  const mx = fp ? VW / 2 : Input.mx, my = fp ? VH / 2 : Input.my;
  // damage direction indicators (first person: relative to where you look, forward = up)
  const z = G.cam.zoom;
  const hx = fp ? VW / 2 : (h.x - G.cam.x) * z + VW / 2, hy = fp ? VH / 2 : (h.y - G.cam.y) * z + VH / 2;
  for (const d of G.dmgInd) {
    ctx.save(); ctx.translate(hx, hy); ctx.rotate(fp ? d.ang - h.angle - Math.PI / 2 : d.ang);
    ctx.globalAlpha = clamp(d.t, 0, 1);
    const gr = ctx.createLinearGradient(70, 0, 110, 0);
    gr.addColorStop(0, 'rgba(255,45,111,0)'); gr.addColorStop(1, 'rgba(255,45,111,0.9)');
    ctx.strokeStyle = gr; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(0, 0, 95, -0.35, 0.35); ctx.stroke();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  if (!h.alive || G.state === 'over') return;
  // crosshair
  const knife = h.slot === 'knife';
  const spread = (knife ? 4 : 7) + (h.recoil * 5);
  const col = !knife && h.reloadT > 0 ? '#ff2d6f' : '#ffffff';
  ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.lineCap = 'butt';
  ctx.shadowColor = h.color; ctx.shadowBlur = G.settings.bloom ? 6 : 0;
  ctx.beginPath();
  ctx.moveTo(mx - spread - 8, my); ctx.lineTo(mx - spread, my);
  ctx.moveTo(mx + spread, my); ctx.lineTo(mx + spread + 8, my);
  ctx.moveTo(mx, my - spread - 8); ctx.lineTo(mx, my - spread);
  ctx.moveTo(mx, my + spread); ctx.lineTo(mx, my + spread + 8);
  ctx.stroke();
  ctx.fillStyle = col; ctx.fillRect(mx - 1, my - 1, 2, 2);
  ctx.lineWidth = 2.5;
  if (knife) {
    // knife: ring fills back up over the 0.5 s between swings
    const f = 1 - Math.min(1, h.fireCd / KNIFE.interval);
    ctx.strokeStyle = f >= 1 ? 'rgba(255,255,255,0.8)' : '#ffb627';
    ctx.beginPath(); ctx.arc(mx, my, 22, -Math.PI / 2, -Math.PI / 2 + TAU * f); ctx.stroke();
  } else if (h.reloadT > 0) {
    ctx.strokeStyle = '#ffb627';
    ctx.beginPath(); ctx.arc(mx, my, 22, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - h.reloadT / gunStats(h).reload)); ctx.stroke();
  } else if (h.mag > 0) {
    // ammo pips under the crosshair
    ctx.fillStyle = h.ammo <= Math.ceil(h.mag * 0.2) ? '#ffb627' : 'rgba(255,255,255,0.8)';
    const n = h.mag;
    for (let i = 0; i < n; i++) {
      const a = Math.PI * 0.62 + (i / Math.max(1, n - 1)) * Math.PI * 0.76;
      if (i < h.ammo) ctx.fillRect(mx + Math.cos(a) * 24 - 1.2, my + Math.sin(a) * 24 - 1.2, 2.4, 2.4);
    }
  }
  if (h.charging) {
    ctx.strokeStyle = h.charge >= 1 ? '#ffffff' : '#ffb627'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(mx, my, 20, -Math.PI / 2, -Math.PI / 2 + TAU * h.charge); ctx.stroke();
  }
  // hitmarker
  if (G.hitmarker > 0) {
    const a = G.hitmarker / 0.22, s = 6 + (1 - a) * 4, o = 5;
    ctx.globalAlpha = a; ctx.strokeStyle = G.hitmarkerKill ? '#ff2d6f' : G.hitmarkerHead ? '#ffe93d' : '#ffffff'; ctx.lineWidth = G.hitmarkerKill || G.hitmarkerHead ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(mx - o, my - o); ctx.lineTo(mx - o - s, my - o - s);
    ctx.moveTo(mx + o, my - o); ctx.lineTo(mx + o + s, my - o - s);
    ctx.moveTo(mx - o, my + o); ctx.lineTo(mx - o - s, my + o + s);
    ctx.moveTo(mx + o, my + o); ctx.lineTo(mx + o + s, my + o + s);
    ctx.stroke(); ctx.globalAlpha = 1;
  }
  ctx.shadowBlur = 0;
}

/* ---------------------------- minimap ---------------------------- */
const mm = document.getElementById('minimap');
const mmc = mm.getContext('2d');
function renderMinimap() {
  if (!G.map || !G.human) return;
  const dpr = DPR;
  if (mm.width !== 240 * dpr) { mm.width = 240 * dpr; mm.height = 160 * dpr; }
  const s = (240 / G.map.W) * dpr;
  mmc.setTransform(1, 0, 0, 1, 0, 0);
  mmc.fillStyle = (PREVIEW[G.map.theme.style] || PREVIEW.neon).floor; mmc.fillRect(0, 0, mm.width, mm.height);
  mmc.setTransform(s, 0, 0, s, 0, 0);
  if (G.cfg.mode === 'zone') {
    const z = G.map.zone;
    mmc.fillStyle = G.zoneContested ? 'rgba(255,182,39,0.25)' : G.zoneOwner >= 0 ? TEAM_COLORS[G.zoneOwner] + '40' : 'rgba(255,255,255,0.08)';
    mmc.beginPath(); mmc.arc(z.x, z.y, z.r, 0, TAU); mmc.fill();
  }
  const MP = PREVIEW[G.map.theme.style] || PREVIEW.neon;
  for (const q of G.pits) { mmc.fillStyle = '#000'; mmc.fillRect(q.x, q.y, q.w, q.h); mmc.strokeStyle = '#f2c230'; mmc.lineWidth = 14; mmc.strokeRect(q.x, q.y, q.w, q.h); }
  for (const w of G.walls) { mmc.fillStyle = wallPreviewColor(MP, w); mmc.fillRect(w.x, w.y, w.w, w.h); }
  for (const pad of G.pads) if (pad.active) { mmc.fillStyle = POWERS[pad.type].color; mmc.fillRect(pad.x - 20, pad.y - 20, 40, 40); }
  // view rect
  const tl = screenToWorld(0, 0), br = screenToWorld(VW, VH);
  mmc.strokeStyle = 'rgba(255,255,255,0.2)'; mmc.lineWidth = 8; mmc.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  const h = G.human;
  for (const p of G.players) {
    if (!p.alive) continue;
    const friendly = p === h || !isEnemy(h, p);
    const pinged = isSurvival() || G.time - p.lastFired < 1.2;
    if (!friendly && !pinged) continue;
    const a = friendly || isSurvival() ? 1 : clamp(1.2 - (G.time - p.lastFired), 0, 1);
    mmc.globalAlpha = a; mmc.fillStyle = p.color;
    mmc.beginPath(); mmc.arc(p.x, p.y, p === h ? 42 : 32, 0, TAU); mmc.fill();
    if (p === h) {
      mmc.strokeStyle = '#fff'; mmc.lineWidth = 12;
      mmc.beginPath(); mmc.moveTo(p.x, p.y); mmc.lineTo(p.x + Math.cos(p.angle) * 110, p.y + Math.sin(p.angle) * 110); mmc.stroke();
    }
  }
  mmc.globalAlpha = 1;
}

/* ---------------------------- full-screen map (M) ---------------------------- */
// Shows the whole arena with every player: you, your team and all opponents / bots.
const bigmap = document.getElementById('bigmap');
const bmc = bigmap.getContext('2d');
G.mapOpen = false;
function renderBigMap() {
  if (!G.mapOpen || !G.map || !G.human) return;
  const scale = Math.min(Math.min(VW * 0.88, 1250) / G.map.W, (VH * 0.72) / G.map.H);
  const w = Math.round(G.map.W * scale), h = Math.round(G.map.H * scale);
  if (bigmap.width !== Math.round(w * DPR) || bigmap.height !== Math.round(h * DPR)) {
    bigmap.width = Math.round(w * DPR); bigmap.height = Math.round(h * DPR);
    bigmap.style.width = w + 'px'; bigmap.style.height = h + 'px';
    bigmap.parentElement.style.width = (w + 32) + 'px';   // the card hugs the map; the header wraps
  }
  const MP = PREVIEW[G.map.theme.style] || PREVIEW.neon;
  const c = bmc, s = scale * DPR, k = 1 / scale; // k: one screen pixel in world units
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = MP.floor; c.fillRect(0, 0, bigmap.width, bigmap.height);
  c.setTransform(s, 0, 0, s, 0, 0);
  c.strokeStyle = MP.grid; c.lineWidth = k;
  for (let x = 0; x <= G.map.W; x += 160) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, G.map.H); c.stroke(); }
  for (let y = 0; y <= G.map.H; y += 160) { c.beginPath(); c.moveTo(0, y); c.lineTo(G.map.W, y); c.stroke(); }
  if (G.cfg.mode !== 'ffa' && !isSurvival()) {
    c.fillStyle = 'rgba(39,232,255,0.10)'; c.fillRect(40, 40, 320, G.map.H - 80);
    c.fillStyle = 'rgba(255,45,111,0.10)'; c.fillRect(G.map.W - 360, 40, 320, G.map.H - 80);
  }
  if (G.cfg.mode === 'zone') {
    const z = G.map.zone;
    c.fillStyle = G.zoneContested ? 'rgba(255,182,39,0.22)' : G.zoneOwner >= 0 ? TEAM_COLORS[G.zoneOwner] + '38' : 'rgba(255,255,255,0.07)';
    c.strokeStyle = 'rgba(255,255,255,0.4)'; c.lineWidth = 2 * k; c.setLineDash([10 * k, 8 * k]);
    c.beginPath(); c.arc(z.x, z.y, z.r, 0, TAU); c.fill(); c.stroke(); c.setLineDash([]);
  }
  for (const q of G.pits) {
    c.fillStyle = '#000'; c.fillRect(q.x, q.y, q.w, q.h);
    c.strokeStyle = '#f2c230'; c.lineWidth = 3 * k; c.setLineDash([8 * k, 6 * k]); c.strokeRect(q.x, q.y, q.w, q.h); c.setLineDash([]);
  }
  for (const wl of G.walls) { c.fillStyle = wallPreviewColor(MP, wl); c.fillRect(wl.x, wl.y, wl.w, wl.h); }
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const pad of G.pads) {
    if (!pad.active) continue;
    const P = POWERS[pad.type];
    c.fillStyle = P.color; c.globalAlpha = 0.9;
    c.beginPath(); c.arc(pad.x, pad.y, 9 * k, 0, TAU); c.fill(); c.globalAlpha = 1;
    c.fillStyle = '#05060a'; c.font = `900 ${10 * k}px Orbitron, sans-serif`; c.fillText(P.glyph, pad.x, pad.y + 0.5 * k);
  }
  // players
  const me = G.human;
  const order = G.players.filter(p => p !== me).concat([me]);
  for (const p of order) {
    if (!p.alive || p.left) continue;
    const mine = p === me, ally = !mine && !isEnemy(me, p);
    const r = (mine ? 9 : 7) * k;
    // facing
    c.strokeStyle = p.color; c.lineWidth = 2.5 * k;
    c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x + Math.cos(p.angle) * r * 2.4, p.y + Math.sin(p.angle) * r * 2.4); c.stroke();
    c.fillStyle = p.color;
    c.beginPath();
    if (!mine && !ally) { c.moveTo(p.x, p.y - r * 1.2); c.lineTo(p.x + r * 1.2, p.y); c.lineTo(p.x, p.y + r * 1.2); c.lineTo(p.x - r * 1.2, p.y); c.closePath(); }  // enemies are diamonds
    else c.arc(p.x, p.y, r, 0, TAU);
    c.fill();
    c.strokeStyle = mine ? '#ffffff' : '#05060a'; c.lineWidth = (mine ? 2.5 : 1.5) * k; c.stroke();
    if (mine) {
      c.strokeStyle = 'rgba(255,255,255,' + (0.35 + 0.35 * Math.sin(G.time * 5)) + ')'; c.lineWidth = 2 * k;
      c.beginPath(); c.arc(p.x, p.y, r + 7 * k, 0, TAU); c.stroke();
    }
    // name + health
    c.font = `700 ${11 * k}px Rajdhani, sans-serif`;
    c.fillStyle = mine ? '#ffffff' : p.color;
    c.fillText(mine ? 'YOU' : p.name, p.x, p.y - r - 9 * k);
    const bw = 26 * k, hp = clamp(p.hp / p.maxHp, 0, 1);
    c.fillStyle = 'rgba(0,0,0,0.6)'; c.fillRect(p.x - bw / 2, p.y + r + 4 * k, bw, 3 * k);
    c.fillStyle = hp < 0.35 ? '#ff2d6f' : p.color; c.fillRect(p.x - bw / 2, p.y + r + 4 * k, bw * hp, 3 * k);
  }
  c.textBaseline = 'alphabetic';
  // counts for the legend
  const enemies = G.players.filter(p => p.alive && isEnemy(me, p)).length;
  const allies = G.players.filter(p => p.alive && p !== me && !isEnemy(me, p)).length;
  const el = document.getElementById('mapview-counts');
  const txt = `${allies} ALLIES · ${enemies} ${isSurvival() ? 'AIMBOTS' : 'ENEMIES'} ALIVE`;
  if (el && el.textContent !== txt) el.textContent = txt;
}

/* ---------------------------- main loop ---------------------------- */
let last = performance.now(), fpsAcc = 0, fpsFrames = 0, fpsVal = 60;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  G.lastDt = dt;
  update(dt);
  render();
  if (!G.attract && G.human) { renderMinimap(); renderBigMap(); }
  G.emit('frame', dt);
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc > 0.5) { fpsVal = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
  requestAnimationFrame(frame);
}
G.fps = () => fpsVal;
G.standings = standings;
G.startMatch = startMatch;
G.endMatch = endMatch;
resize();
requestAnimationFrame(frame);
