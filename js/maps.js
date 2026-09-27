'use strict';
/*
 * Arena definitions. Maps are 2400x1600 and point-symmetric: `half` pieces are mirrored
 * through the centre to build the other side, `center` pieces are used as-is.
 * Wall tuple: [x, y, w, h, kind]  kind 'w' = absorbing wall, 'm' = mirror (reflects lasers)
 */
const MAP_W = 2400, MAP_H = 1600;

const MAP_DEFS = {
  foundry: {
    name: 'FOUNDRY',
    desc: 'Tight lanes, mirrored core.',
    accent: '#27e8ff',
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
    name: 'PRISM',
    desc: 'Mirror lattice. Bank shots rule.',
    accent: '#b6ff3b',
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
    name: 'VOID',
    desc: 'Wide open. Long sightlines.',
    accent: '#ff2d6f',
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
};

function buildMap(key) {
  const d = MAP_DEFS[key] || MAP_DEFS.foundry;
  const walls = [];
  const add = (x, y, w, h, k, border) => walls.push({ x, y, w, h, mirror: k === 'm', border: !!border });
  const T = 40;
  add(0, 0, MAP_W, T, 'w', 1); add(0, MAP_H - T, MAP_W, T, 'w', 1);
  add(0, 0, T, MAP_H, 'w', 1); add(MAP_W - T, 0, T, MAP_H, 'w', 1);
  for (const [x, y, w, h, k] of d.half) {
    add(x, y, w, h, k);
    add(MAP_W - x - w, MAP_H - y - h, w, h, k);
  }
  for (const [x, y, w, h, k] of d.center) add(x, y, w, h, k);
  const blue = d.spawns.map(([x, y]) => ({ x, y }));
  const red = d.spawns.map(([x, y]) => ({ x: MAP_W - x, y: MAP_H - y }));
  const pads = [];
  for (const [x, y] of d.pads) { pads.push({ x, y }); pads.push({ x: MAP_W - x, y: MAP_H - y }); }
  return {
    key, name: d.name, accent: d.accent, W: MAP_W, H: MAP_H, walls,
    spawns: [blue, red],
    pads,
    zone: { x: MAP_W / 2, y: MAP_H / 2, r: 210 },
  };
}

/* Small preview renderer used by the menu map cards. */
function drawMapPreview(canvas, key) {
  const m = buildMap(key);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = canvas.clientWidth || 200, ch = canvas.clientHeight || 133;
  canvas.width = cw * dpr; canvas.height = ch * dpr;
  const c = canvas.getContext('2d');
  const s = (cw * dpr) / m.W;
  c.setTransform(s, 0, 0, s, 0, 0);
  c.fillStyle = '#03040a'; c.fillRect(0, 0, m.W, m.H);
  c.strokeStyle = 'rgba(120,200,255,0.07)'; c.lineWidth = 4;
  for (let x = 0; x <= m.W; x += 160) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, m.H); c.stroke(); }
  for (let y = 0; y <= m.H; y += 160) { c.beginPath(); c.moveTo(0, y); c.lineTo(m.W, y); c.stroke(); }
  c.fillStyle = 'rgba(39,232,255,0.12)'; c.fillRect(40, 40, 260, m.H - 80);
  c.fillStyle = 'rgba(255,45,111,0.12)'; c.fillRect(m.W - 300, 40, 260, m.H - 80);
  c.strokeStyle = 'rgba(255,255,255,0.25)'; c.lineWidth = 8; c.setLineDash([30, 20]);
  c.beginPath(); c.arc(m.zone.x, m.zone.y, m.zone.r, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
  for (const w of m.walls) {
    c.fillStyle = w.mirror ? '#bff9ff' : (w.border ? '#1b2a4a' : '#2d4a7a');
    c.fillRect(w.x, w.y, w.w, w.h);
  }
  for (const p of m.pads) { c.fillStyle = '#ffb627'; c.beginPath(); c.arc(p.x, p.y, 34, 0, Math.PI * 2); c.fill(); }
}
