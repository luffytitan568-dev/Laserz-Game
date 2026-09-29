'use strict';
/* =====================================================================
 *  UI layer: menus, HUD, announcer, scoreboard, results, persistence
 * ===================================================================== */
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('laserz.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('laserz.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
};

const setup = Object.assign({ version: 1, view: 'top', callsign: 'OPERATOR', mode: 'tdm', map: 'foundry', diff: 'veteran', players: 8, minutes: 5 }, store.get('setup', {}));
const settings = Object.assign({ master: 80, sfx: 80, music: 45, sens: 40, shake: true, voice: true, bloom: true, fps: false }, store.get('settings', {}));
const career = Object.assign({ matches: 0, wins: 0, tags: 0, streak: 0, bestWave: 0, bestScore: 0 }, store.get('career', {}));
const RANKS = [[0, 'RECRUIT'], [10, 'CADET'], [40, 'OPERATIVE'], [100, 'SPECIALIST'], [200, 'VANGUARD'], [400, 'ELITE'], [750, 'PHANTOM'], [1200, 'LEGEND']];
const TIPS = [
  'Mirror walls bounce every laser. Aim at them to tag enemies hiding around corners.',
  'Fire in short bursts. An overheated laser leaves you defenceless for almost two seconds.',
  'A fully charged overcharge beam tags in one hit and pierces everyone in a line.',
  'Dash through a firefight to break the enemy\'s aim, then turn and fire.',
  'Enemies appear on radar only while they shoot. Stay quiet to flank them.',
  'Your vest recharges after 3.5 seconds without taking hits. Break line of sight to heal.',
  'Ricochet turns every wall into a mirror. Tight corridors become kill zones.',
  'In Zone Control, more teammates inside the zone score faster, up to 3.',
];

let screen = 'menu';
let uiScale = 1;

/* ---------------------------- menu ---------------------------- */
function initMenu() {
  $('callsign').value = setup.callsign;
  $('callsign').addEventListener('input', e => {
    setup.callsign = (e.target.value.toUpperCase().replace(/[^A-Z0-9_\- ]/g, '').trim() || 'OPERATOR').slice(0, 12);
    saveSetup(); renderLineup();
  });

  document.querySelectorAll('#mode-cards .card').forEach(c => c.addEventListener('click', () => {
    setup.mode = c.dataset.mode; saveSetup(); refreshMenu(); Sound.sfx.uiSelect(); restartAttract();
  }));

  const mapCards = $('map-cards');
  for (const key of Object.keys(MAP_DEFS)) {
    const b = document.createElement('button');
    b.className = 'card'; b.dataset.map = key;
    b.innerHTML = `<canvas></canvas><b>${MAP_DEFS[key].name}</b><small>${MAP_DEFS[key].desc}</small>`;
    b.addEventListener('click', () => { setup.map = key; saveSetup(); refreshMenu(); Sound.sfx.uiSelect(); restartAttract(); });
    mapCards.appendChild(b);
  }
  requestAnimationFrame(() => mapCards.querySelectorAll('.card').forEach(c => drawMapPreview(c.querySelector('canvas'), c.dataset.map)));

  segment('diff-seg', 'diff', v => v);
  segment('view-seg', 'view', v => v);
  segment('time-seg', 'minutes', v => +v);

  document.querySelectorAll('#version-switch button').forEach(b => b.addEventListener('click', () => {
    setup.version = +b.dataset.version; saveSetup(); refreshMenu(); Sound.sfx.uiSelect();
  }));

  const bots = $('bots');
  bots.value = setup.players;
  bots.addEventListener('input', () => { setup.players = +bots.value; saveSetup(); refreshMenu(); });

  $('deploy').addEventListener('click', deploy);
  document.querySelectorAll('button, .card').forEach(b => b.addEventListener('mouseenter', () => Sound.sfx.ui()));
  refreshMenu();
  refreshCareer();
  $('menu-tip').innerHTML = `<b>TIP</b>${pick(TIPS)}`;
}

function segment(id, key, conv) {
  document.querySelectorAll(`#${id} button`).forEach(b => b.addEventListener('click', () => {
    setup[key] = conv(b.dataset.v); saveSetup(); refreshMenu(); Sound.sfx.uiSelect();
  }));
}
function saveSetup() { store.set('setup', setup); }

function refreshMenu() {
  document.querySelectorAll('#mode-cards .card').forEach(c => c.classList.toggle('active', c.dataset.mode === setup.mode));
  document.querySelectorAll('#map-cards .card').forEach(c => c.classList.toggle('active', c.dataset.map === setup.map));
  document.querySelectorAll('#diff-seg button').forEach(b => b.classList.toggle('active', b.dataset.v === setup.diff));
  document.querySelectorAll('#time-seg button').forEach(b => b.classList.toggle('active', +b.dataset.v === setup.minutes));
  document.querySelectorAll('#view-seg button').forEach(b => b.classList.toggle('active', b.dataset.v === setup.view));
  $('bots-val').textContent = setup.players;
  document.querySelectorAll('#version-switch button').forEach(b => b.classList.toggle('active', +b.dataset.version === setup.version));
  document.body.classList.toggle('v2', setup.version === 2);
  $('deploy').querySelector('span').textContent = setup.version === 2 ? 'GO SOLO' : 'DEPLOY';
  renderLineup();
}

function renderLineup() {
  const el = $('lineup');
  const n = setup.players;
  if (setup.mode === 'ffa') {
    el.innerHTML = `<span class="me" style="--c:${FFA_COLORS[0]}">${esc(setup.callsign)}</span>` +
      Array.from({ length: n - 1 }, (_, i) => `<span style="--c:${FFA_COLORS[(i + 1) % FFA_COLORS.length]}">BOT</span>`).join('');
  } else {
    const blue = Math.ceil(n / 2), red = Math.floor(n / 2);
    el.innerHTML = `<span class="me" style="--c:${TEAM_COLORS[0]}">${esc(setup.callsign)}</span>` +
      Array.from({ length: blue - 1 }, () => `<span style="--c:${TEAM_COLORS[0]}">ALLY</span>`).join('') +
      `<span class="vs">VS</span>` +
      Array.from({ length: red }, () => `<span style="--c:${TEAM_COLORS[1]}">ENEMY</span>`).join('');
  }
}

function refreshCareer() {
  $('car-matches').textContent = career.matches;
  $('car-wins').textContent = career.wins;
  $('car-tags').textContent = career.tags;
  $('car-streak').textContent = career.streak;
  $('v2-best').textContent = career.bestWave ? `WAVE ${career.bestWave} · ${career.bestScore} PTS` : '—';
  let idx = 0;
  RANKS.forEach((r, i) => { if (career.tags >= r[0]) idx = i; });
  $('car-rank').textContent = RANKS[idx][1];
  const next = RANKS[idx + 1];
  if (next) {
    const cur = RANKS[idx][0];
    $('car-xp').style.width = ((career.tags - cur) / (next[0] - cur) * 100) + '%';
    $('car-xp-label').textContent = `${career.tags} / ${next[0]} TAGS → ${next[1]}`;
  } else { $('car-xp').style.width = '100%'; $('car-xp-label').textContent = 'MAX RANK'; }
}

function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function show(id) {
  ['menu', 'pause', 'results'].forEach(s => $(s).classList.toggle('hidden', s !== id));
  screen = id;
}

/* ---------------------------- match lifecycle ---------------------------- */
function restartAttract() {
  if (screen !== 'menu') return;
  const n = setup.mode === 'ffa' ? 8 : 8;
  G.startMatch({ mode: setup.mode, map: setup.map, diff: 'elite', players: n, minutes: 99, callsign: 'CPU' }, true);
}

function deploy() {
  Sound.init();
  Sound.sfx.uiSelect();
  if (document.activeElement) document.activeElement.blur();
  show(null);
  document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
  $('hud').classList.remove('hidden');
  document.body.classList.add('playing');
  const mode = setup.version === 2 ? 'survival' : setup.mode;
  G.view = setup.view === 'fps' && FPS.ready ? 'fps' : 'top';
  if (setup.view === 'fps' && !FPS.ready) toast('FIRST PERSON NEEDS WEBGL · USING TOP-DOWN');
  lockPointer();
  G.startMatch({ mode, map: setup.map, diff: setup.diff, players: setup.players, minutes: setup.minutes, callsign: setup.callsign }, false);
  Sound.playMusic('battle');
  hudInit();
}

/* ---------------------------- first-person pointer lock ---------------------------- */
let ignoreUnlock = false;
function lockPointer() {
  if (G.view !== 'fps' || document.pointerLockElement === canvas) return;
  try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* not available */ }
}
function unlockPointer() {
  if (!document.pointerLockElement) return;
  ignoreUnlock = true;
  document.exitPointerLock();
}
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement) return;
  if (ignoreUnlock) { ignoreUnlock = false; return; }
  // Esc releases the mouse in first person: treat it as pause
  if (G.view === 'fps') pauseGame();
});
function setView(v) {
  if (v === 'fps' && !FPS.ready) { toast('FIRST PERSON NEEDS WEBGL'); return; }
  G.view = v; setup.view = v; saveSetup(); refreshMenu();
  if (v === 'fps') { lockPointer(); if (G.human) G.human.pitch = 0; }
  else unlockPointer();
  toast(v === 'fps' ? 'FIRST-PERSON VIEW' : 'TOP-DOWN VIEW');
}
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
}

function pauseGame() {
  if (G.attract || (G.state !== 'playing' && G.state !== 'countdown')) return;
  G.prevState = G.state; G.state = 'paused';
  Input.lmb = Input.rmb = false; Input.keys = {};
  Sound.chargeStop();
  document.body.classList.remove('playing');
  unlockPointer();
  show('pause');
}
function resumeGame() {
  if (G.state !== 'paused') return;
  G.state = G.prevState || 'playing';
  show(null);
  document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
  document.body.classList.add('playing');
  lockPointer();
}
function toMenu() {
  Sound.chargeStop();
  unlockPointer();
  document.body.classList.remove('playing');
  $('hud').classList.add('hidden');
  $('scoreboard').classList.add('hidden');
  $('countdown').classList.add('hidden');
  show('menu');
  refreshCareer();
  $('menu-tip').innerHTML = `<b>TIP</b>${pick(TIPS)}`;
  Sound.playMusic('menu');
  restartAttract();
}

$('btn-resume').addEventListener('click', resumeGame);
$('btn-quit').addEventListener('click', toMenu);
$('btn-menu').addEventListener('click', toMenu);
$('btn-rematch').addEventListener('click', deploy);

/* ---------------------------- modals & settings ---------------------------- */
document.addEventListener('click', e => {
  const open = e.target.closest('[data-open]');
  if (open) { $(open.dataset.open).classList.remove('hidden'); Sound.sfx.uiSelect(); }
  const close = e.target.closest('[data-close]');
  if (close) close.closest('.modal').classList.add('hidden');
  if (e.target.classList.contains('modal')) e.target.classList.add('hidden');
});

function applySettings() {
  Sound.setVolume('master', settings.master / 100);
  Sound.setVolume('sfx', settings.sfx / 100);
  Sound.setVolume('music', settings.music / 100);
  Sound.setVoice(settings.voice);
  G.settings.shake = settings.shake;
  G.settings.bloom = settings.bloom;
  G.settings.fps = settings.fps;
  Input.sens = 0.0006 + settings.sens * 0.00005;
  $('fps').classList.toggle('hidden', !settings.fps);
  store.set('settings', settings);
}
document.querySelectorAll('[data-set]').forEach(el => {
  const k = el.dataset.set;
  if (el.type === 'checkbox') el.checked = !!settings[k]; else el.value = settings[k];
  el.addEventListener('input', () => {
    settings[k] = el.type === 'checkbox' ? el.checked : +el.value;
    applySettings();
    if (k === 'sfx' || k === 'master') Sound.sfx.hitmark();
  });
});

/* ---------------------------- input ---------------------------- */
window.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') {
    if (e.code === 'Enter') { e.target.blur(); deploy(); }
    return;
  }
  Sound.init();
  if (e.code === 'Escape') {
    const openModal = [...document.querySelectorAll('.modal')].find(m => !m.classList.contains('hidden'));
    if (openModal) { openModal.classList.add('hidden'); return; }
    if (G.state === 'paused') resumeGame(); else pauseGame();
    return;
  }
  if (e.code === 'Tab') { e.preventDefault(); if (!G.attract && G.human) { renderScoreboard(); $('scoreboard').classList.remove('hidden'); } return; }
  if (e.code === 'Enter' && screen === 'menu') { deploy(); return; }
  if (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') { if (!e.repeat) Input.dash = true; e.preventDefault(); }
  if (e.code === 'KeyE') Input.rmb = true;
  if (e.code === 'KeyR' && !e.repeat) Input.reload = true;
  if (e.code === 'KeyV' && !e.repeat && !G.attract && G.human && G.state !== 'over') setView(G.view === 'fps' ? 'top' : 'fps');
  Input.keys[e.code] = true;
});
window.addEventListener('keyup', e => {
  Input.keys[e.code] = false;
  if (e.code === 'Tab') $('scoreboard').classList.add('hidden');
  if (e.code === 'KeyE') Input.rmb = false;
});
window.addEventListener('blur', () => { Input.keys = {}; Input.lmb = Input.rmb = false; if (!G.attract) pauseGame(); });
window.addEventListener('mousemove', e => {
  Input.mx = e.clientX; Input.my = e.clientY;
  if (G.view === 'fps' && !G.attract && (G.state === 'playing' || G.state === 'countdown')) {
    Input.lookX += e.movementX || 0; Input.lookY += e.movementY || 0;
  }
});
canvas.addEventListener('mousedown', e => {
  Sound.init();
  if (G.view === 'fps' && !G.attract && G.state !== 'paused') lockPointer();
  if (e.button === 0) Input.lmb = true;
  if (e.button === 2) Input.rmb = true;
});
window.addEventListener('mouseup', e => {
  if (e.button === 0) Input.lmb = false;
  if (e.button === 2) Input.rmb = false;
});
window.addEventListener('contextmenu', e => { if (!G.attract) e.preventDefault(); });
document.addEventListener('pointerdown', () => { Sound.init(); if (screen === 'menu') Sound.playMusic('menu'); }, { once: true });

/* ---------------------------- HUD ---------------------------- */
const hudCache = {};
function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } }
function setStyle(id, prop, v) {
  const k = id + prop;
  if (hudCache[k] === v) return;
  hudCache[k] = v;
  if (prop.startsWith('--')) $(id).style.setProperty(prop, v); else $(id).style[prop] = v;
}

function hudInit() {
  for (const k in hudCache) delete hudCache[k];
  $('killfeed').innerHTML = '';
  $('powerups').innerHTML = '';
  powerEls = {};
  $('death-screen').classList.add('hidden');
  $('announcer').classList.remove('show');
  const m = G.cfg.mode;
  const surv = m === 'survival';
  $('mode-label').textContent = surv ? 'LONE WOLF · SURVIVE' : `${MODES[m].name} · ${m === 'zone' ? G.limit + ' PTS' : 'FIRST TO ' + G.limit}`;
  $('heat-label').textContent = surv ? 'MAGAZINE' : 'LASER TEMP';
  $('st-deaths-label').textContent = surv ? 'HEADSHOTS' : 'DEATHS';
  $('ab-charge-icon').innerHTML = surv ? '&#8635;' : '&#9889;';
  $('ab-charge-key').textContent = surv ? 'R' : 'RMB';
  $('ab-charge-name').textContent = surv ? 'RELOAD' : 'OVERCHARGE';
  document.querySelector('.hp-ticks').style.visibility = surv ? 'hidden' : '';
  $('mm-map').textContent = G.map.name;
  $('v-name').textContent = G.human.name;
  $('v-name').style.color = G.human.color;
  $('countdown').classList.remove('hidden');
  $('cd-num').textContent = '3'; $('cd-sub').textContent = surv ? `${G.map.name} · ONE LIFE · AIMBOTS NEVER MISS` : `${G.map.name} · ${MODES[m].name}`;
  popCount();
  Sound.sfx.beep(false);
}
function popCount() { const n = $('cd-num'); n.classList.remove('pop'); void n.offsetWidth; n.classList.add('pop'); }

function fmtTime(t) { t = Math.max(0, Math.ceil(t)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; }

let powerEls = {};
function updateHud() {
  const h = G.human;
  if (!h || G.attract) return;
  const m = G.cfg.mode;
  const surv = m === 'survival';
  // top bar
  if (surv) {
    setText('ts-left-label', 'WAVE');
    setText('ts-left', G.wave || 0);
    setStyle('ts-left-bar', 'width', Math.min(100, (G.wave || 0) / SURV.MAX_BOTS * 100) + '%');
    const total = G.players.filter(p => p.isBot).length;
    setText('ts-right-label', 'HOSTILES');
    setText('ts-right', G.botsLeft || 0);
    setStyle('ts-right-bar', 'width', (total ? G.botsLeft / total * 100 : 0) + '%');
  } else if (m === 'ffa') {
    const s = G.standings();
    const rank = s.findIndex(e => e.p === h) + 1;
    const leader = s[0].p === h ? s[1] && s[1].p : s[0].p;
    setText('ts-left-label', 'YOU · #' + rank);
    setText('ts-left', h.tags);
    setStyle('ts-left-bar', 'width', (h.tags / G.limit * 100) + '%');
    setText('ts-right-label', s[0].p === h ? 'NEXT · ' + (leader ? leader.name : '-') : 'LEADER · ' + leader.name);
    setText('ts-right', leader ? leader.tags : 0);
    setStyle('ts-right-bar', 'width', ((leader ? leader.tags : 0) / G.limit * 100) + '%');
  } else {
    const mine = h.team;
    setText('ts-left-label', TEAM_NAMES[0] + (mine === 0 ? ' · YOU' : ''));
    setText('ts-right-label', TEAM_NAMES[1] + (mine === 1 ? ' · YOU' : ''));
    setText('ts-left', Math.floor(G.teamScore[0]));
    setText('ts-right', Math.floor(G.teamScore[1]));
    setStyle('ts-left-bar', 'width', Math.min(100, G.teamScore[0] / G.limit * 100) + '%');
    setStyle('ts-right-bar', 'width', Math.min(100, G.teamScore[1] / G.limit * 100) + '%');
  }
  setText('clock', fmtTime(surv ? G.matchTime : G.timeLeft));
  $('clock').classList.toggle('warn', !surv && G.timeLeft < 30 && G.state === 'playing');
  if (surv) {
    const brk = G.waveBreak > 0 && G.state === 'playing';
    setText('zone-status', brk ? `NEXT WAVE IN ${Math.ceil(G.waveBreak)}` : `${G.botsLeft} AIMBOT${G.botsLeft === 1 ? '' : 'S'} ACTIVE`);
    setStyle('zone-status', 'color', brk ? '#b6ff3b' : '#ff2d6f');
  } else if (m === 'zone') {
    const zs = G.zoneContested ? 'CONTESTED' : G.zoneOwner < 0 ? 'ZONE NEUTRAL' : `${TEAM_NAMES[G.zoneOwner]} HOLDS ZONE`;
    setText('zone-status', zs);
    setStyle('zone-status', 'color', G.zoneContested ? '#ffb627' : G.zoneOwner < 0 ? '#7d8bb0' : TEAM_COLORS[G.zoneOwner]);
  } else setText('zone-status', '');

  // stats
  setText('st-tags', h.tags); setText('st-deaths', surv ? h.headshots : h.deaths); setText('st-streak', h.streak);
  setText('st-acc', (h.shots ? Math.round(h.hitsLanded / h.shots * 100) : 0) + '%');

  // vitals
  const hp = Math.max(0, Math.ceil(h.hp));
  setText('v-hp', hp + (h.overshield > 0 ? '+' + Math.ceil(h.overshield) : ''));
  setStyle('hp-fill', 'width', (hp / h.maxHp * 100) + '%');
  $('hp-fill').classList.toggle('low', hp < h.maxHp * 0.35);
  setStyle('os-fill', 'width', (h.overshield / CFG.OVERSHIELD * 30) + '%');
  const regen = h.alive && h.hp < 100 && G.time - h.lastHurt > CFG.REGEN_DELAY;
  setText('v-regen', regen ? 'RECHARGING ▲' : '');
  setStyle('fx-lowhp', 'opacity', h.alive && hp < 35 ? '1' : '0');

  if (surv) updateAmmoHud(h); else updateHeatHud(h);
  setStyle('ab-dash', '--p', (1 - h.dashCd / (CFG.DASH_CD * (h.power.haste > 0 ? 0.55 : 1))).toFixed(3));
  $('ab-dash').classList.toggle('ready', h.dashCd <= 0);
  updatePowerChips(h);
  updateDeathScreen(h);
  if (settings.fps) setText('fps', G.fps() + ' FPS');
  if (!$('scoreboard').classList.contains('hidden')) renderScoreboard();
}

function updateAmmoHud(h) {
  const reloading = h.reloadT > 0;
  setStyle('heat-fill', 'width', (reloading ? (1 - h.reloadT / SURV.PLAYER_RELOAD) : h.ammo / h.mag) * 100 + '%');
  $('heat-fill').classList.toggle('over', false);
  $('heat-fill').classList.toggle('ammo', !reloading);
  $('heat-fill').classList.toggle('reloading', reloading);
  setText('heat-state', h.power.rapid > 0 ? 'RAPID · INFINITE' : reloading ? `RELOADING ${h.reloadT.toFixed(1)}s` : `${h.ammo} / ${h.mag}`);
  $('heat-state').className = reloading ? 'hot' : h.ammo <= 2 ? 'over' : '';
  setStyle('ab-charge', '--p', (reloading ? 1 - h.reloadT / SURV.PLAYER_RELOAD : 1).toFixed(3));
  $('ab-charge').classList.toggle('ready', !reloading && h.ammo < h.mag);
}

function updateHeatHud(h) {
  // heat
  $('heat-fill').classList.remove('ammo', 'reloading');
  setStyle('heat-fill', 'width', h.heat + '%');
  $('heat-fill').classList.toggle('over', h.overheated);
  const hs = h.power.rapid > 0 ? 'RAPID · NO HEAT' : h.overheated ? 'OVERHEATED' : h.heat > 70 ? 'HOT' : 'NOMINAL';
  setText('heat-state', hs);
  $('heat-state').className = h.overheated ? 'over' : h.heat > 70 ? 'hot' : '';

  const cp = h.charging ? h.charge : h.overheated ? 0 : 1;
  setStyle('ab-charge', '--p', cp.toFixed(3));
  $('ab-charge').classList.toggle('ready', !h.overheated && !h.charging);
}

function updatePowerChips(h) {
  const pu = $('powerups');
  const active = [];
  for (const k of ['rapid', 'rico', 'haste']) if (h.power[k] > 0) active.push([k, h.power[k] / CFG.POWER_DUR[k]]);
  for (const k in powerEls) if (!active.find(a => a[0] === k)) { powerEls[k].remove(); delete powerEls[k]; }
  for (const [k, f] of active) {
    if (!powerEls[k]) {
      const el = document.createElement('div');
      el.className = 'pu-chip'; el.style.setProperty('--c', POWERS[k].color);
      el.innerHTML = `<i>${POWERS[k].glyph}</i>${POWERS[k].label}<div class="pu-t"></div>`;
      pu.appendChild(el); powerEls[k] = el;
    }
    powerEls[k].querySelector('.pu-t').style.width = (f * 100) + '%';
  }
}

function updateDeathScreen(h) {
  const ds = $('death-screen');
  if (!h.alive && G.state === 'playing') {
    ds.classList.remove('hidden');
    const k = G.lastKillerOfHuman;
    setText('ds-killer', k ? k.name : 'THE ARENA');
    setStyle('ds-killer', 'color', k ? k.color : '#fff');
    setText('ds-time', Math.max(0, h.respawnT).toFixed(1));
    setStyle('ds-bar', 'width', ((1 - h.respawnT / CFG.RESPAWN) * 100) + '%');
  } else ds.classList.add('hidden');
}

/* announcer */
let annTimer = null, annPriority = 0;
function announce(main, sub, color, priority = 1, voice) {
  if (priority < annPriority) return;
  annPriority = priority;
  const a = $('announcer');
  $('ann-main').textContent = main;
  $('ann-sub').textContent = sub || '';
  $('ann-main').style.color = '#fff';
  $('ann-main').style.textShadow = `0 0 20px ${color}, 0 0 50px ${color}`;
  a.classList.remove('show'); void a.offsetWidth; a.classList.add('show');
  clearTimeout(annTimer);
  annTimer = setTimeout(() => { a.classList.remove('show'); annPriority = 0; }, 2000);
  if (voice) Sound.speak(voice);
}

function killfeed(ev) {
  const { victim, by, info, tags } = ev;
  const el = document.createElement('div');
  el.className = 'kf' + (victim === G.human || by === G.human ? ' me' : '');
  const icon = info.charged ? '⚡' : info.bounces ? '↯' : '▸';
  el.innerHTML = by
    ? `<b style="color:${by.color}">${esc(by.name)}</b><span class="ic">${icon}</span><b style="color:${victim.color}">${esc(victim.name)}</b>${tags.length ? `<span class="tagline">${tags.join(' · ')}</span>` : ''}`
    : `<b style="color:${victim.color}">${esc(victim.name)}</b><span class="ic">✕</span>`;
  const kf = $('killfeed');
  kf.prepend(el);
  while (kf.children.length > 6) kf.lastChild.remove();
  setTimeout(() => el.remove(), 6200);
}

const MULTI = { 2: 'DOUBLE TAG', 3: 'TRIPLE TAG', 4: 'QUAD TAG', 5: 'PENTA TAG' };
const STREAK = { 3: 'ON FIRE', 5: 'RAMPAGE', 8: 'UNSTOPPABLE', 12: 'GODLIKE', 16: 'LEGENDARY' };

G.on('tag', ev => {
  if (G.attract) return;
  killfeed(ev);
  const h = G.human;
  if (ev.by === h) {
    const mc = h.multiCount;
    if (mc >= 2) { const t = MULTI[Math.min(5, mc)]; announce(t, `+${mc} IN A ROW`, '#ffb627', 3, t.toLowerCase()); Sound.sfx.streak(); }
    else if (STREAK[h.streak]) { announce(STREAK[h.streak], `${h.streak} TAG STREAK`, '#ff5ce1', 3, STREAK[h.streak].toLowerCase()); Sound.sfx.streak(); }
    else if (ev.tags.length) announce(ev.tags[0], `TAGGED ${ev.victim.name}`, '#b6ff3b', 2, ev.tags[0].toLowerCase());
    else announce('TAGGED', ev.victim.name, ev.victim.color, 1);
  } else if (ev.victim === h) {
    Sound.chargeStop();
  } else if (ev.tags.includes('FIRST TAG')) {
    announce('FIRST TAG', `${ev.by ? ev.by.name : ''} DRAWS FIRST BLOOD`, ev.by ? ev.by.color : '#fff', 1);
  }
  if (ev.by && ev.by !== h && STREAK[ev.by.streak] && ev.by.streak >= 5) {
    announce(`${ev.by.name}`, `IS ${STREAK[ev.by.streak]}`, ev.by.color, 1);
  }
  if (G.cfg.mode === 'tdm') {
    const lim = G.limit, s = G.teamScore;
    for (const t of [0, 1]) if (s[t] === lim - 5 && ev.by && ev.by.team === t) announce(`${TEAM_NAMES[t]} · 5 TO WIN`, 'MATCH POINT APPROACHING', TEAM_COLORS[t], 2, t === h.team ? 'five tags to victory' : 'enemy team close to victory');
  }
});
G.on('wave', (w, n) => {
  if (G.attract) return;
  announce(`WAVE ${w}`, `${n} AIMBOTS INBOUND`, '#ff2d6f', 4, `wave ${w}`);
  Sound.sfx.beep(true);
});
G.on('waveClear', w => {
  if (G.attract) return;
  announce('WAVE CLEARED', `VEST RESTORED · NEXT WAVE IN ${SURV.WAVE_BREAK}`, '#b6ff3b', 4, 'wave cleared');
  Sound.sfx.streak();
});
G.on('power', t => { announce(POWERS[t].label, 'POWER-UP ACQUIRED', POWERS[t].color, 1); });
G.on('hurt', () => {
  const d = $('fx-damage');
  d.style.transition = 'none'; d.style.opacity = '0.55';
  requestAnimationFrame(() => { d.style.transition = 'opacity .45s'; d.style.opacity = '0'; });
});
G.on('zone', (owner, contested) => {
  if (G.attract || G.state !== 'playing') return;
  if (contested) return;
  if (owner >= 0) {
    const mine = owner === G.human.team;
    announce(mine ? 'ZONE SECURED' : 'ZONE LOST', mine ? 'HOLD THE LINE' : 'RETAKE THE CORE', TEAM_COLORS[owner], 1, mine ? 'zone secured' : 'zone lost');
  }
});
G.on('count', n => {
  if (G.attract) return;
  if (n > 0) { $('cd-num').textContent = n; popCount(); Sound.sfx.beep(false); }
});
G.on('go', () => {
  if (G.attract) return;
  $('cd-num').textContent = 'ENGAGE'; $('cd-sub').textContent = G.cfg.mode === 'zone' ? 'CAPTURE THE ZONE' : 'TAG THEM ALL';
  popCount(); Sound.sfx.beep(true); Sound.speak('engage');
  setTimeout(() => $('countdown').classList.add('hidden'), 800);
});
G.on('frame', () => { if (screen !== 'menu') updateHud(); });

/* ---------------------------- scoreboard ---------------------------- */
function rowsHtml(list, h, mvp, live) {
  return list.map(({ p, score }, i) => `
    <tr class="${p === h ? 'me' : ''} ${live && !p.alive ? 'dead' : ''}">
      <td>${i + 1}</td>
      <td class="name" style="--c:${p.color}"><i></i>${esc(p.name)}${p === mvp ? '<span class="badge">MVP</span>' : ''}${p === h ? '<span class="badge" style="border-color:#fff;color:#fff">YOU</span>' : ''}</td>
      <td>${p.tags}</td><td>${p.deaths}</td><td>${p.assists}</td>
      <td>${p.shots ? Math.round(p.hitsLanded / p.shots * 100) : 0}%</td>
      <td>${p.bestStreak}</td>
      <td>${score}</td>
    </tr>`).join('');
}
const HEAD = '<tr><th>#</th><th>OPERATOR</th><th>TAGS</th><th>DEATHS</th><th>ASSISTS</th><th>ACC</th><th>STREAK</th><th>SCORE</th></tr>';
function tableHtml(live) {
  const h = G.human, s = G.standings(), mvp = s[0] && s[0].p;
  if (G.cfg.mode === 'ffa') return `<table class="sb">${HEAD}${rowsHtml(s, h, mvp, live)}</table>`;
  return [0, 1].map(t => `
    <div class="sb-team" style="color:${TEAM_COLORS[t]}"><span>${TEAM_NAMES[t]} TEAM</span><span>${Math.floor(G.teamScore[t])}</span></div>
    <table class="sb">${HEAD}${rowsHtml(s.filter(e => e.p.team === t), h, mvp, live)}</table>`).join('');
}
function renderScoreboard() {
  const now = performance.now();
  if (renderScoreboard.t && now - renderScoreboard.t < 250) return;
  renderScoreboard.t = now;
  $('scoreboard').innerHTML = `<div class="sb-title"><span>${MODES[G.cfg.mode].name} · ${G.map.name}</span><span>${fmtTime(G.timeLeft)}</span></div>${tableHtml(true)}`;
}

/* ---------------------------- results ---------------------------- */
G.on('over', result => {
  if (G.attract) return;
  unlockPointer();
  const h = G.human;
  document.body.classList.remove('playing');
  $('hud').classList.add('hidden');
  $('scoreboard').classList.add('hidden');
  const banner = $('res-banner');
  const ffa = G.cfg.mode === 'ffa';
  if (result === 'survival') { survivalResults(h); return; }
  $('res-table').classList.remove('hidden');
  banner.textContent = result === 'win' ? (ffa ? '1ST PLACE' : 'VICTORY') : result === 'lose' ? (ffa ? `${ordinal(G.placement)} PLACE` : 'DEFEAT') : 'DRAW';
  banner.className = 'res-banner ' + result;
  $('res-sub').textContent = `${MODES[G.cfg.mode].name} · ${G.map.name} · ${G.cfg.diff.toUpperCase()} BOTS · ${fmtTime(G.matchTime)}`;
  $('res-score').innerHTML = ffa
    ? `<span class="b">${h.tags}</span><span class="dash">TAGS</span>`
    : `<span class="b">${Math.floor(G.teamScore[0])}</span><span class="dash">—</span><span class="r">${Math.floor(G.teamScore[1])}</span>`;
  const s = G.standings();
  const me = s.find(e => e.p === h);
  const acc = h.shots ? Math.round(h.hitsLanded / h.shots * 100) : 0;
  const kd = (h.tags / Math.max(1, h.deaths)).toFixed(2);
  const best = (k, f) => G.players.every(p => f(h) >= f(p));
  const cards = [
    ['TAGS', h.tags, best('tags', p => p.tags)],
    ['DEATHS', h.deaths, false],
    ['K/D', kd, best('kd', p => p.tags / Math.max(1, p.deaths))],
    ['ACCURACY', acc + '%', best('acc', p => p.shots ? p.hitsLanded / p.shots : 0)],
    ['BEST STREAK', h.bestStreak, best('st', p => p.bestStreak)],
    ['SCORE', me.score, s[0].p === h],
  ];
  $('res-cards').innerHTML = cards.map(([k, v, hi], i) => `<div class="res-card ${hi ? 'hi' : ''}" style="animation-delay:${0.3 + i * 0.07}s"><span>${k}</span><b>${v}</b></div>`).join('');
  $('res-table').innerHTML = tableHtml();
  show('results');
  result === 'win' ? Sound.sfx.win() : Sound.sfx.lose();
  Sound.speak(result === 'win' ? (ffa ? 'first place' : 'victory') : result === 'lose' ? (ffa ? 'match over' : 'defeat') : 'draw');
  // career
  career.matches++;
  if (result === 'win') career.wins++;
  career.tags += h.tags;
  career.streak = Math.max(career.streak, h.bestStreak);
  store.set('career', career);
  Sound.playMusic('menu');
});
function survivalResults(h) {
  const wave = G.wave || 1;
  const score = G.standings().find(e => e.p === h).score;
  const newBest = score > 0 && (wave > career.bestWave || (wave === career.bestWave && score > career.bestScore));
  const banner = $('res-banner');
  banner.textContent = 'ELIMINATED';
  banner.className = 'res-banner lose';
  $('res-sub').textContent = `LONE WOLF · ${G.map.name} · SURVIVED ${fmtTime(G.matchTime)}${newBest ? ' · NEW PERSONAL BEST' : ''}`;
  $('res-score').innerHTML = `<span class="r">WAVE ${wave}</span>`;
  const acc = h.shots ? Math.round(h.hitsLanded / h.shots * 100) : 0;
  const hsRate = h.hitsLanded ? Math.round(h.headshots / h.hitsLanded * 100) : 0;
  const cards = [
    ['WAVE', wave, newBest], ['TAGS', h.tags, false], ['HEADSHOTS', h.headshots, false],
    ['HEADSHOT %', hsRate + '%', false], ['ACCURACY', acc + '%', false], ['SCORE', score, newBest],
  ];
  $('res-cards').innerHTML = cards.map(([k, v, hi], i) => `<div class="res-card ${hi ? 'hi' : ''}" style="animation-delay:${0.3 + i * 0.07}s"><span>${k}</span><b>${v}</b></div>`).join('');
  $('res-table').classList.add('hidden');
  show('results');
  Sound.sfx.lose();
  Sound.speak(newBest ? 'new personal best' : 'eliminated');
  career.matches++;
  career.tags += h.tags;
  career.streak = Math.max(career.streak, h.bestStreak);
  if (newBest) { career.bestWave = wave; career.bestScore = score; }
  store.set('career', career);
  Sound.playMusic('menu');
}
function ordinal(n) { const s = ['TH', 'ST', 'ND', 'RD'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

/* ---------------------------- boot ---------------------------- */
initMenu();
applySettings();
show('menu');
restartAttract();
