'use strict';
/*
 * Arena definitions. Maps are 2400x1600 and point-symmetric: `half` pieces are mirrored
 * through the centre to build the other side, `center` pieces are used as-is.
 *
 * Wall tuple: [x, y, w, h, kind]
 *   'w' solid wall   'm' mirror (reflects lasers)   'c' crate   's' sandbags
 * Pit tuple:  [x, y, w, h]  holes in the floor: fall in and you're tagged out.
 *   Pits sit on the 40 px navigation grid so bots path around them.
 *
 * theme: how the arena looks (see THEMES).  phys: movement tweaks for the arena.
 */
const MAP_W = 2400, MAP_H = 1600;
const STD_SPAWNS = [[110, 250], [110, 520], [110, 800], [110, 1080], [110, 1350], [300, 800]];

const THEMES = {
  // bloom: glow strength in first person; bloomThreshold: how bright something must be to glow
  neon:   { style: 'neon',   bg: '#020309', fog: 0x03040c, fogDensity: 0.0008, bloom: 1.0, bloomThreshold: 0.4 },
  retro:  { style: 'retro',  bg: '#0b0f24', fog: 0x0b0f24, fogDensity: 0.0006, bloom: 0.5, bloomThreshold: 0.8 },
  war:    { style: 'war',    bg: '#120e08', fog: 0x2a2014, fogDensity: 0.0011, bloom: 0.4, bloomThreshold: 0.85 },
  ice:    { style: 'ice',    bg: '#06121e', fog: 0x0b2236, fogDensity: 0.0009, bloom: 0.45, bloomThreshold: 0.88 },
  space:  { style: 'space',  bg: '#010208', fog: 0x020308, fogDensity: 0.00045, bloom: 0.8, bloomThreshold: 0.6 },
};

const MAP_DEFS = {
  foundry: {
    name: 'FOUNDRY', desc: 'Tight lanes, mirrored core.', theme: 'neon',
    half: [
      [240, 360, 40, 240, 'w'], [240, 1000, 40, 240, 'w'],
      [440, 150, 40, 230, 'w'],
      [440, 760, 200, 80, 'm'],
      [600, 440, 260, 40, 'w'], [820, 480, 40, 180, 'w'],
      [700, 1040, 40, 220, 'm'],
      [980, 150, 40, 300, 'w'],
      [960, 1000, 220, 40, 'w'],
      [1130, 330, 140, 40, 'w'],
    ],
    center: [[1150, 700, 100, 200, 'm']],
    spawns: [[110, 250], [110, 520], [110, 800], [110, 1080], [110, 1350], [350, 800]],
    pads: [[1200, 190], [620, 620]],
  },
  prism: {
    name: 'PRISM', desc: 'Mirror lattice. Bank shots rule.', theme: 'neon',
    half: [
      [300, 200, 40, 300, 'w'], [300, 1100, 40, 300, 'w'],
      [520, 540, 60, 60, 'm'], [520, 1000, 60, 60, 'm'],
      [700, 240, 300, 40, 'w'], [700, 1320, 300, 40, 'w'],
      [860, 740, 60, 120, 'm'],
      [1060, 480, 40, 200, 'w'], [1060, 920, 40, 200, 'w'],
      [1170, 110, 60, 180, 'm'],
    ],
    center: [[1170, 770, 60, 60, 'm']],
    spawns: [[110, 300], [110, 560], [110, 800], [110, 1040], [110, 1300], [220, 800]],
    pads: [[640, 800], [1200, 430]],
  },
  void: {
    name: 'VOID', desc: 'Wide open. Long sightlines.', theme: 'neon',
    half: [
      [400, 300, 200, 200, 'w'], [400, 1100, 200, 200, 'w'],
      [800, 700, 40, 200, 'm'],
      [640, 540, 40, 40, 'm'], [640, 1020, 40, 40, 'm'],
      [1000, 300, 400, 40, 'w'],
    ],
    center: [[1100, 760, 200, 80, 'm']],
    spawns: [[110, 250], [110, 560], [110, 800], [110, 1040], [110, 1350], [300, 800]],
    pads: [[700, 800], [1200, 170]],
  },

  /* Retro: a Bomberman-style grid of brick blocks with a few glass blocks that reflect. */
  retro: {
    name: '8-BIT', desc: 'Blocky retro grid. Pixel bricks.', theme: 'retro',
    half: [
      [400, 280, 80, 80, 'w'], [720, 280, 80, 80, 'w'], [1040, 280, 80, 80, 'w'],
      [400, 600, 80, 80, 'w'], [720, 600, 80, 80, 'm'], [1040, 600, 80, 80, 'w'],
      [400, 920, 80, 80, 'w'], [720, 920, 80, 80, 'm'], [1040, 920, 80, 80, 'w'],
      [400, 1240, 80, 80, 'w'], [720, 1240, 80, 80, 'w'], [1040, 1240, 80, 80, 'w'],
      [560, 760, 80, 80, 'w'],
      [200, 120, 80, 80, 'w'], [200, 1400, 80, 80, 'w'],
    ],
    center: [[1160, 760, 80, 80, 'm']],
    spawns: STD_SPAWNS,
    pads: [[560, 440], [1200, 440]],
  },

  /* War zone: crates, sandbags, concrete and five craters. Jump or dash across, or go around. */
  warzone: {
    name: 'WARZONE', desc: 'Crates, sandbags and craters. Don\'t fall in.', theme: 'war',
    half: [
      [300, 250, 40, 260, 'w'], [300, 1090, 40, 260, 'w'],
      [560, 360, 160, 80, 'c'], [560, 1160, 80, 80, 'c'],
      [800, 620, 40, 160, 's'],
      [980, 200, 200, 40, 's'],
      [1000, 980, 40, 160, 'm'],
    ],
    center: [],
    pits: [[600, 1000, 120, 120], [900, 1240, 120, 120]],
    centerPits: [[1140, 740, 120, 120]],
    spawns: STD_SPAWNS,
    pads: [[560, 800], [1200, 300]],
  },

  /* Frostbite: slippery ice floor, ice walls that reflect lasers. */
  frost: {
    name: 'FROSTBITE', desc: 'Slippery ice. Ice walls reflect.', theme: 'ice',
    phys: { accel: 0.22 },
    half: [
      [320, 300, 60, 200, 'm'], [320, 1100, 60, 200, 'w'],
      [620, 520, 200, 60, 'w'], [620, 1020, 60, 180, 'm'],
      [920, 240, 60, 240, 'w'],
      [900, 760, 120, 80, 'm'],
      [1120, 420, 160, 60, 'w'],
    ],
    center: [[1170, 770, 60, 60, 'w']],
    spawns: STD_SPAWNS,
    pads: [[700, 800], [1200, 250]],
  },

  /* Orbital: a space station in low gravity. Floaty jumps, an energy-shield reactor in the middle. */
  orbital: {
    name: 'ORBITAL', desc: 'Low gravity space station.', theme: 'space',
    phys: { gravity: 0.6, jump: 0.92 },
    half: [
      [260, 380, 40, 160, 'w'], [260, 1060, 40, 160, 'w'],
      [520, 200, 280, 40, 'w'], [520, 1360, 280, 40, 'w'],
      [560, 700, 40, 200, 'm'],
      [860, 480, 160, 40, 'w'], [860, 1080, 160, 40, 'w'],
      [1000, 660, 40, 100, 'w'],
    ],
    center: [[1120, 680, 60, 60, 'm'], [1220, 680, 60, 60, 'm'], [1120, 860, 60, 60, 'm'], [1220, 860, 60, 60, 'm']],
    spawns: STD_SPAWNS,
    pads: [[760, 800], [1200, 320]],
  },
};

function buildMap(key) {
  const d = MAP_DEFS[key] || MAP_DEFS.foundry;
  const walls = [];
  const add = (x, y, w, h, k, border) => walls.push({ x, y, w, h, kind: border ? 'border' : k, mirror: k === 'm', border: !!border });
  const T = 40;
  add(0, 0, MAP_W, T, 'w', 1); add(0, MAP_H - T, MAP_W, T, 'w', 1);
  add(0, 0, T, MAP_H, 'w', 1); add(MAP_W - T, 0, T, MAP_H, 'w', 1);
  for (const [x, y, w, h, k] of d.half) {
    add(x, y, w, h, k);
    add(MAP_W - x - w, MAP_H - y - h, w, h, k);
  }
  for (const [x, y, w, h, k] of d.center) add(x, y, w, h, k);
  const pits = [];
  for (const [x, y, w, h] of d.pits || []) { pits.push({ x, y, w, h }); pits.push({ x: MAP_W - x - w, y: MAP_H - y - h, w, h }); }
  for (const [x, y, w, h] of d.centerPits || []) pits.push({ x, y, w, h });
  const blue = d.spawns.map(([x, y]) => ({ x, y }));
  const red = d.spawns.map(([x, y]) => ({ x: MAP_W - x, y: MAP_H - y }));
  const pads = [];
  for (const [x, y] of d.pads) { pads.push({ x, y }); pads.push({ x: MAP_W - x, y: MAP_H - y }); }
  return {
    key, name: d.name, W: MAP_W, H: MAP_H, walls, pits,
    theme: THEMES[d.theme] || THEMES.neon,
    phys: Object.assign({ accel: 1, gravity: 1, jump: 1 }, d.phys || {}),
    spawns: [blue, red],
    pads,
    zone: { x: MAP_W / 2, y: MAP_H / 2, r: 210 },
  };
}

/* Colours for the small previews and the minimap. */
const PREVIEW = {
  neon:  { floor: '#03040a', grid: 'rgba(120,200,255,0.07)', wall: '#2d4a7a', border: '#1b2a4a', mirror: '#bff9ff', crate: '#2d4a7a', bags: '#2d4a7a' },
  retro: { floor: '#151d3f', grid: 'rgba(255,255,255,0.05)', wall: '#c4553a', border: '#5c2a26', mirror: '#5ad1ff', crate: '#c4553a', bags: '#c4553a' },
  war:   { floor: '#2b2417', grid: 'rgba(255,220,160,0.04)', wall: '#6b6f76', border: '#3a332a', mirror: '#a9bccf', crate: '#94622f', bags: '#a8926a' },
  ice:   { floor: '#0d2234', grid: 'rgba(180,230,255,0.07)', wall: '#d6f1ff', border: '#53718a', mirror: '#79e2ff', crate: '#d6f1ff', bags: '#d6f1ff' },
  space: { floor: '#0f131d', grid: 'rgba(160,180,220,0.06)', wall: '#4a5367', border: '#262c3a', mirror: '#4fd8ff', crate: '#4a5367', bags: '#4a5367' },
};
function wallPreviewColor(P, w) {
  if (w.border) return P.border;
  if (w.mirror) return P.mirror;
  if (w.kind === 'c') return P.crate;
  if (w.kind === 's') return P.bags;
  return P.wall;
}

/* Small preview renderer used by the menu map cards. */
function drawMapPreview(canvas, key) {
  const m = buildMap(key);
  const P = PREVIEW[m.theme.style] || PREVIEW.neon;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = canvas.clientWidth || 200;
  canvas.width = cw * dpr; canvas.height = cw * dpr * m.H / m.W;
  const c = canvas.getContext('2d');
  const s = (cw * dpr) / m.W;
  c.setTransform(s, 0, 0, s, 0, 0);
  c.fillStyle = P.floor; c.fillRect(0, 0, m.W, m.H);
  c.strokeStyle = P.grid; c.lineWidth = 4;
  for (let x = 0; x <= m.W; x += 160) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, m.H); c.stroke(); }
  for (let y = 0; y <= m.H; y += 160) { c.beginPath(); c.moveTo(0, y); c.lineTo(m.W, y); c.stroke(); }
  c.fillStyle = 'rgba(39,232,255,0.12)'; c.fillRect(40, 40, 260, m.H - 80);
  c.fillStyle = 'rgba(255,45,111,0.12)'; c.fillRect(m.W - 300, 40, 260, m.H - 80);
  c.strokeStyle = 'rgba(255,255,255,0.25)'; c.lineWidth = 8; c.setLineDash([30, 20]);
  c.beginPath(); c.arc(m.zone.x, m.zone.y, m.zone.r, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
  for (const p of m.pits) {
    c.fillStyle = '#000'; c.fillRect(p.x, p.y, p.w, p.h);
    c.strokeStyle = '#ffcc00'; c.lineWidth = 10; c.setLineDash([24, 16]); c.strokeRect(p.x, p.y, p.w, p.h); c.setLineDash([]);
  }
  for (const w of m.walls) { c.fillStyle = wallPreviewColor(P, w); c.fillRect(w.x, w.y, w.w, w.h); }
  for (const p of m.pads) { c.fillStyle = '#ffb627'; c.beginPath(); c.arc(p.x, p.y, 34, 0, Math.PI * 2); c.fill(); }
}
