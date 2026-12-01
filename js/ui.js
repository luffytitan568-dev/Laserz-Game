'use strict';
/* =====================================================================
 *  UI layer: menus, HUD, announcer, scoreboard, results, persistence
 * ===================================================================== */
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('laserz.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('laserz.' + k, JSON.stringify(v)); Vault.touch(); } catch (e) { /* storage unavailable */ } },
};

const setup = Object.assign({ version: 1, view: 'top', weapon: 'rifle', callsign: 'OPERATOR', mode: 'tdm', map: 'foundry', diff: 'veteran', aimLevel: 'noob', skins: {}, timeOfDay: 'night', players: 8, minutes: 5 }, store.get('setup', {}));
const settings = Object.assign({ binds: {}, master: 80, sfx: 80, music: 45, sens: 40, headGlow: true, shake: true, voice: true, bloom: true, fps: false }, store.get('settings', {}));
/* ---------------------------- key binds ---------------------------- */
const BIND_DEFAULTS = { jump: 'KeyZ', dash: 'KeyX', charge: 'KeyC', reload: 'KeyR', gun: 'Digit1', knife: 'Digit3', map: 'KeyM' };
const BIND_LABELS = { jump: 'JUMP', dash: 'DASH', charge: 'SUPER CHARGE (hold)', reload: 'RELOAD', gun: 'GUN', knife: 'KNIFE', map: 'MAP' };
// these keys always work as well, whatever the binds are
const BIND_ALT = { jump: ['Space'], dash: ['ShiftLeft', 'ShiftRight', 'KeyQ'], charge: ['KeyE'], reload: [], gun: [], knife: ['Digit2'], map: [] };
const BIND_ALT_LABEL = { jump: 'SPACE', dash: 'SHIFT', charge: 'HOLD · RMB', reload: '', gun: 'WHEEL', knife: '2 · WHEEL', map: '' };
const RESERVED_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Escape', 'Tab', 'Enter'];
function keyLabel(code) {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'NUM ' + code.slice(6);
  const names = { Space: 'SPACE', ShiftLeft: 'L-SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'L-CTRL', ControlRight: 'R-CTRL', AltLeft: 'L-ALT', AltRight: 'R-ALT', CapsLock: 'CAPS', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\' };
  return names[code] || code.toUpperCase();
}
function actionFor(code) {
  const b = settings.binds;
  for (const k in b) if (b[k] === code) return k;
  for (const k in BIND_ALT) if (BIND_ALT[k].includes(code)) return k;
  return null;
}

// career totals are kept per player ID
const CAREER0 = { matches: 0, wins: 0, tags: 0, streak: 0, bestWave: 0, bestScore: 0, bestRush: 0 };
let career = Object.assign({}, CAREER0);
function loadCareer() {
  const id = Profile.current ? Profile.current.id : 'anon';
  career = Object.assign({}, CAREER0, store.get('career.' + id, null) || {});
}
function saveCareer() { store.set('career.' + (Profile.current ? Profile.current.id : 'anon'), career); }
// v2 of the binds: knife moved to 3 (2 still works) and M opens the map
if ((settings.bindsV || 1) < 2) { if (settings.binds.knife === 'Digit2') settings.binds.knife = 'Digit3'; settings.bindsV = 2; }
settings.binds = Object.assign({}, BIND_DEFAULTS, settings.binds);
const RANKS = [[0, 'RECRUIT'], [10, 'CADET'], [40, 'OPERATIVE'], [100, 'SPECIALIST'], [200, 'VANGUARD'], [400, 'ELITE'], [750, 'PHANTOM'], [1200, 'LEGEND']];
const TIPS = [
  'Mirror walls bounce every laser. Aim at them to tag enemies hiding around corners.',
  'Fire in short bursts. An overheated laser leaves you defenceless for almost two seconds.',
  'Hold C to super charge. A full charge tags in one hit and pierces everyone in a line.',
  'Press 2 for the knife: unlimited, silent on radar and you run faster. Press 1 to get your gun back.',
  'Rebind Jump, Dash and Super charge in Settings → Key binds.',
  'Dash through a firefight to break the enemy\'s aim, then turn and fire.',
  'Enemies appear on radar only while they shoot. Stay quiet to flank them.',
  'Your vest recharges after 3.5 seconds without taking hits. Break line of sight to heal.',
  'Ricochet turns every wall into a mirror. Tight corridors become kill zones.',
  'In Zone Control, more teammates inside the zone score faster, up to 3.',
];

let screen = 'login';
let uiScale = 1;

/* ---------------------------- menu ---------------------------- */
function initMenu() {
  $('callsign').addEventListener('input', e => {
    setup.callsign = Profile.callsign(e.target.value);
    Profile.rename(setup.callsign);
    saveSetup(); renderLineup();
  });
  $('setup-back').addEventListener('click', () => { Sound.sfx.uiSelect(); goDashboard(); });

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

  document.querySelectorAll('#weapon-cards .card').forEach(c => c.addEventListener('click', () => {
    if (!weaponUnlocked(c.dataset.weapon)) { lockedToast(c.dataset.weapon); return; }
    setup.weapon = c.dataset.weapon; saveSetup(); refreshMenu(); Sound.sfx.uiSelect();
  }));
  requestAnimationFrame(() => document.querySelectorAll('#weapon-cards .card').forEach(c => drawGunPreview(c.querySelector('canvas'), c.dataset.weapon)));
  segment('diff-seg', 'diff', v => v);
  segment('aim-seg', 'aimLevel', v => v);
  // morning / night: the menu's demo match behind the setup screen switches too, as a preview
  document.querySelectorAll('#tod-seg button').forEach(b => b.addEventListener('click', () => { setup.timeOfDay = b.dataset.v; saveSetup(); refreshMenu(); Sound.sfx.uiSelect(); restartAttract(); }));
  segment('time-seg', 'minutes', v => +v);

  const bots = $('bots');
  bots.value = setup.players;
  bots.addEventListener('input', () => { setup.players = +bots.value; saveSetup(); refreshMenu(); });

  $('deploy').addEventListener('click', deploy);
  document.querySelectorAll('button, .card').forEach(b => b.addEventListener('mouseenter', () => Sound.sfx.ui()));
  refreshMenu();
  refreshCareer();
  $('menu-tip').innerHTML = `<b>TIP</b>${pick(TIPS)}`;
}

/* Some guns unlock after a number of career tags (across every mode): the PRISM crystal rifle at 40,
   the INFERNO minigun at 750. */
const weaponUnlocked = w => !WEAPONS[w] || !WEAPONS[w].unlockTags || (career.tags || 0) >= WEAPONS[w].unlockTags;
const crystalUnlocked = () => weaponUnlocked('crystal');
const WEAPON_NOTES = { crystal: '50 rounds. Every click fires a burst of 5.', minigun: '120 rounds · 10 per click · 5 ricochet fire super charges · heavy (75% speed)' };
// the gun you actually carry: a locked gun falls back to the VK-47
const myWeapon = () => !WEAPONS[setup.weapon] || !weaponUnlocked(setup.weapon) ? 'rifle' : setup.weapon;
/* Weapon skins (VOID) unlock after 100 career tags; until then everything uses the standard look. */
const skinsUnlocked = () => (career.tags || 0) >= SKINS.void.unlockTags;
const mySkins = () => skinsUnlocked() ? cleanSkins(setup.skins) : cleanSkins(null);
function refreshSkins() {
  const open = skinsUnlocked(), need = SKINS.void.unlockTags, sk = mySkins();
  $('skins-note').textContent = open ? 'pick a look for each weapon' : `🔒 unlock at ${need} tags (${Math.min(career.tags || 0, need)} / ${need})`;
  document.querySelectorAll('#skin-rows .skin-row').forEach(row => {
    const w = row.dataset.w;
    row.querySelectorAll('button').forEach(b => { b.classList.toggle('active', b.dataset.v === sk[w]); b.classList.toggle('locked', b.dataset.v === 'void' && !open); });
    drawGunPreview(row.querySelector('canvas'), w, sk[w]);
  });
  document.querySelectorAll('#weapon-cards .card').forEach(c => drawGunPreview(c.querySelector('canvas'), c.dataset.weapon, sk[c.dataset.weapon] || ''));
}
document.querySelectorAll('#skin-rows .skin-row').forEach(row => row.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
  if (b.dataset.v === 'void' && !skinsUnlocked()) {
    const left = SKINS.void.unlockTags - (career.tags || 0);
    toast(`TAG ${left} MORE TIME${left === 1 ? '' : 'S'} TO UNLOCK VOID SKINS`); Sound.sfx.ui(); return;
  }
  setup.skins = Object.assign({}, setup.skins, { [row.dataset.w]: b.dataset.v }); saveSetup(); refreshSkins(); Sound.sfx.uiSelect();
})));
function lockedToast(w = 'crystal') {
  const left = WEAPONS[w].unlockTags - (career.tags || 0);
  toast(`TAG ${left} MORE TIME${left === 1 ? '' : 'S'} TO UNLOCK THE ${w === 'minigun' ? 'INFERNO MINIGUN' : 'CRYSTAL RIFLE'}`);
  Sound.sfx.ui();
}
function drawGunPreview(canvas, weapon, skin = '') {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 130, h = canvas.clientHeight || 56;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const c = canvas.getContext('2d');
  const scale = (weapon === 'pistol' ? 4.2 : weapon === 'crystal' ? 1.95 : 2.6) * dpr;
  c.setTransform(scale, 0, 0, scale, (weapon === 'pistol' ? 22 : weapon === 'crystal' ? 18 : 8) * dpr, h * dpr * (weapon === 'crystal' ? 0.5 : 0.36));
  if (weapon === 'knife') c.setTransform((skin === 'void' ? 2.3 : 3.4) * dpr, 0, 0, (skin === 'void' ? 2.3 : 3.4) * dpr, (skin === 'void' ? 12 : 12) * dpr, h * dpr * (skin === 'void' ? 0.62 : 0.55));
  drawGun2D({ weapon, color: '#27e8ff', charging: false, slot: weapon === 'knife' ? 'knife' : 'gun', swingT: 0, skins: { [weapon]: skin } }, 0, c);
}

const AIM_DESC = {
  noob: '<b>For beginners.</b> Bots react slowly, take 1 s to lock on, fire slowly and almost never go for the head. They hit about 1 shot in 4 if you stand still, and far fewer if you keep moving. Start here to learn the game.',
  pro: '<b>A fair fight.</b> Bots lock on in 0.6 s and aim like a decent player. They hit about 4 shots in 10 if you stand still, about 2 in 10 if you keep moving.',
  elite: '<b>For experts.</b> Bots lock on in 0.45 s, react fast and go for the head more often. They hit about half their shots if you stand still. Keep moving!',
};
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
  document.querySelectorAll('#tod-seg button').forEach(b => b.classList.toggle('active', b.dataset.v === (setup.timeOfDay || 'night')));
  if (!AIMBOT_LEVELS[setup.aimLevel]) setup.aimLevel = 'noob';
  const L = AIMBOT_LEVELS[setup.aimLevel];
  document.querySelectorAll('#aim-seg button').forEach(b => b.classList.toggle('active', b.dataset.v === setup.aimLevel));
  $('aim-desc').innerHTML = AIM_DESC[setup.aimLevel];
  document.querySelectorAll('.aim-name').forEach(e => { e.textContent = L.name; });
  document.querySelectorAll('.aim-lock').forEach(e => { e.textContent = L.lock + ' s'; });
  document.querySelectorAll('#weapon-cards .card').forEach(c => c.classList.toggle('active', c.dataset.weapon === myWeapon()));
  for (const w of Object.keys(WEAPON_NOTES)) {
    const open = weaponUnlocked(w), need = WEAPONS[w].unlockTags;
    document.querySelector(`#weapon-cards .card[data-weapon="${w}"]`).classList.toggle('locked', !open);
    $(w + '-note').textContent = open ? WEAPON_NOTES[w] : `LOCKED · TAG ${need} TIMES TO UNLOCK (${Math.min(career.tags, need)} / ${need})`;
  }
  refreshSkins();
  $('bots-val').textContent = setup.players;
  // version 1 = Arena Tag, 2 = Lone Wolf, 3 = Bot Rush
  document.body.classList.toggle('v2', setup.version === 2 || setup.version === 3);
  document.body.classList.toggle('v3', setup.version === 3);
  const titles = { 1: ['VERSION 1', 'ARENA TAG'], 2: ['VERSION 2', 'LONE WOLF'], 3: ['30 SECONDS', 'BOT RUSH'] };
  const [kick, title] = titles[setup.version] || titles[1];
  $('setup-kicker').textContent = kick; $('setup-title').textContent = title;
  $('deploy').querySelector('span').textContent = setup.version === 1 ? 'DEPLOY' : setup.version === 2 ? 'GO SOLO' : 'START RUSH';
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
  // match history is the source of truth; career keeps the personal bests
  const S = summarize(History.all());
  career.matches = S.matches; career.wins = S.wins; career.tags = S.tags; career.streak = S.bestStreak;
  career.bestRush = Math.max(career.bestRush || 0, S.bestRush);
  $('car-matches').textContent = career.matches;
  $('car-wins').textContent = career.wins;
  $('car-tags').textContent = career.tags;
  $('car-streak').textContent = career.streak;
  $('v2-best').textContent = career.bestWave ? `WAVE ${career.bestWave} · ${career.bestScore} PTS` : '—';
  $('rush-best').textContent = career.bestRush ? `${career.bestRush} TAGS` : '—';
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

const SCREENS = ['login', 'dash', 'menu', 'lobby', 'pause', 'results'];
function show(id) {
  SCREENS.forEach(s => $(s).classList.toggle('hidden', s !== id));
  screen = id;
}
const inMenus = () => screen === 'login' || screen === 'dash' || screen === 'menu' || screen === 'lobby';

/* ---------------------------- match lifecycle ---------------------------- */
function restartAttract() {
  if (!inMenus()) return;
  const n = setup.mode === 'ffa' ? 8 : 8;
  G.startMatch({ mode: setup.mode, map: setup.map, diff: 'elite', players: n, minutes: 99, callsign: 'CPU', timeOfDay: setup.timeOfDay }, true);
}

function deploy() {
  Sound.init();
  Sound.sfx.uiSelect();
  if (document.activeElement) document.activeElement.blur();
  show(null);
  document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
  $('hud').classList.remove('hidden');
  document.body.classList.add('playing');
  if (Net.role) Net.leave(true);
  const mode = setup.version === 2 ? 'survival' : setup.version === 3 ? 'rush' : setup.mode;
  if (!FPS.ready) { show3DError(); return; }
  G.view = 'fps';
  lockPointer();
  G.startMatch({ mode, map: setup.map, diff: setup.diff, aimLevel: setup.aimLevel, players: setup.players, minutes: setup.minutes, callsign: setup.callsign, weapon: myWeapon(), skins: mySkins(), timeOfDay: setup.timeOfDay }, false);
  Sound.playMusic('battle');
  hudInit();
}

/* ---------------------------- first-person pointer lock ---------------------------- */
let ignoreUnlock = false;
// set when the browser refuses to capture the mouse (some browsers, or the game embedded in another app):
// the game then plays without capture instead of blocking clicks
let lockFailed = false;
const mouseLocked = () => document.pointerLockElement === canvas;
document.addEventListener('pointerlockerror', () => { lockFailed = true; document.body.classList.add('nolock'); });
// in a match but the browser isn't giving us the mouse (lock refused, lost, or not asked for yet)
const needsMouse = () => G.view === 'fps' && !G.attract && !!G.human && !screen && !mouseLocked() && !lockFailed &&
  (G.state === 'playing' || G.state === 'countdown') && document.body.classList.contains('playing');
function lockPointer() {
  if (G.view !== 'fps' || mouseLocked()) return;
  // raw mouse input (no OS acceleration) makes turning 1:1 with your hand; fall back where it isn't supported
  const fail = () => { lockFailed = true; document.body.classList.add('nolock'); };
  const plain = () => { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(fail); } catch (e) { fail(); } };
  try {
    const r = canvas.requestPointerLock({ unadjustedMovement: true });
    if (r && r.catch) r.catch(plain);
  } catch (e) { plain(); }
}
function unlockPointer() {
  if (!document.pointerLockElement) return;
  ignoreUnlock = true;
  document.exitPointerLock();
}
document.addEventListener('pointerlockchange', () => {
  document.body.classList.toggle('locked', mouseLocked());
  if (mouseLocked()) { lockFailed = false; document.body.classList.remove('nolock'); }   // a fallback request worked after all
  Input.lookX = Input.lookY = 0;   // drop any movement from before the mouse was captured
  if (document.pointerLockElement) return;
  if (ignoreUnlock) { ignoreUnlock = false; return; }
  // Esc releases the mouse in first person: treat it as pause
  if (G.view === 'fps') pauseGame();
});
// LASERZ is first person only, so it needs 3D graphics (WebGL) to run
function show3DError() {
  toast('3D GRAPHICS COULD NOT START');
  const why = typeof THREE === 'undefined'
    ? 'The 3D engine did not load. Check your internet connection and reload the page.'
    : 'Your browser could not start 3D graphics (WebGL). Turn on hardware acceleration in your browser settings, then reload.';
  setOnlineStatus && setOnlineStatus(why, 'error');
  alertBox(why);
}
function alertBox(msg) {
  let el = document.getElementById('gl-error');
  if (!el) {
    el = document.createElement('div'); el.id = 'gl-error'; el.className = 'gl-error';
    document.body.appendChild(el);
  }
  el.innerHTML = `<b>3D GRAPHICS COULD NOT START</b><span>${esc(msg)}</span><button class="btn" onclick="this.parentNode.remove()">OK</button>`;
}
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
}

function pauseGame() {
  if (G.attract || (G.state !== 'playing' && G.state !== 'countdown')) return;
  if (G.net) {
    // online matches keep running while the menu is open
    if (screen === 'pause') return;
    Input.lmb = Input.rmb = false; Input.keys = {};
    document.body.classList.remove('playing');
    unlockPointer();
    $('btn-quit').textContent = 'LEAVE MATCH';
    show('pause');
    return;
  }
  $('btn-quit').textContent = 'ABANDON MATCH';
  G.prevState = G.state; G.state = 'paused';
  Input.lmb = Input.rmb = false; Input.keys = {};
  Sound.chargeStop();
  document.body.classList.remove('playing');
  unlockPointer();
  show('pause');
}
function resumeGame() {
  if (G.net && screen === 'pause') { show(null); document.body.classList.add('playing'); lockPointer(); return; }
  if (G.state !== 'paused') return;
  G.state = G.prevState || 'playing';
  show(null);
  document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
  document.body.classList.add('playing');
  lockPointer();
}
// full-screen arena map (M). The match keeps running underneath.
function toggleMap(force) {
  const open = force != null ? force : !G.mapOpen;
  if (open && (G.attract || !G.human || screen)) return;
  G.mapOpen = open;
  $('mapview').classList.toggle('hidden', !open);
  if (open) { $('mapview-title').textContent = `${G.map.name} · ${G.net ? 'ONLINE · ' : ''}${MODES[G.cfg.mode].name}`; Sound.sfx.ui(); }
}
function leaveGameView() {
  toggleMap(false);
  Sound.chargeStop();
  unlockPointer();
  document.body.classList.remove('playing');
  $('hud').classList.add('hidden');
  $('scoreboard').classList.add('hidden');
  $('countdown').classList.add('hidden');
}
// back to the dashboard (leaves any online lobby)
function toMenu() {
  leaveGameView();
  if (Net.role) Net.leave();
  goDashboard();
}

$('btn-resume').addEventListener('click', resumeGame);
$('btn-quit').addEventListener('click', toMenu);
$('btn-menu').addEventListener('click', () => {
  if (Net.role && Net.lobby) { leaveGameView(); Net.leave(); }
  toMenu();
});
$('btn-rematch').addEventListener('click', () => {
  if (Net.role && Net.lobby) { leaveGameView(); Net.backToLobby(); openLobby(); return; }
  deploy();
});

/* ---------------------------- login ---------------------------- */
function showLogin() {
  leaveGameView();
  show('login');
  $('guest-name').value = setup.callsign && setup.callsign !== 'OPERATOR' ? setup.callsign : '';
  const errEl = $('gsi-error');
  errEl.classList.add('hidden');
  GoogleAuth.render($('gsi-btn'), payload => {
    const prev = Profile.current;
    Profile.fromGoogle(payload);
    // signing in from a guest profile: bring its stats along (unless this Google account already has some)
    if (prev && prev.provider === 'guest' && prev.id !== Profile.current.id) carryOver(prev.id, Profile.current.id);
    afterLogin(true);
  }, msg => { errEl.textContent = msg; errEl.classList.remove('hidden'); }).then(rendered => {
    $('gsi-missing').classList.toggle('hidden', rendered);
    $('gsi-btn').classList.toggle('hidden', !rendered);
  });
  Sound.playMusic('menu');
  restartAttract();
}
$('guest-go').addEventListener('click', () => {
  Sound.init(); Sound.sfx.uiSelect();
  Profile.guest($('guest-name').value || 'OPERATOR');
  afterLogin(true);
});
$('guest-name').addEventListener('keydown', e => { if (e.code === 'Enter') { e.stopPropagation(); $('guest-go').click(); } });
function carryOver(from, to) {
  for (const k of ['hist.', 'career.']) {
    const old = store.get(k + from, null);
    if (old != null && store.get(k + to, null) == null) store.set(k + to, old);
  }
}
// guests can switch to Google from the dashboard (the login page is skipped once you've signed in)
$('pf-google').addEventListener('click', () => { Sound.init(); Sound.sfx.uiSelect(); if (Net.role) Net.leave(); showLogin(); });
function afterLogin(fresh) {
  Vault.persist();
  loadCareer();
  refreshCareer();
  setup.callsign = Profile.current.name; saveSetup();
  $('callsign').value = setup.callsign;
  if (fresh) toast(`SIGNED IN · YOUR ID IS ${Profile.current.id}`);
  goDashboard();
}

/* ---------------------------- dashboard ---------------------------- */
let dashTab = 'play';
function goDashboard(tab) {
  if (!Profile.current) { showLogin(); return; }
  if (tab) dashTab = tab;
  show('dash');
  renderDashboard();
  Sound.playMusic('menu');
  restartAttract();
}
function rankOf(tags) {
  let idx = 0;
  RANKS.forEach((r, i) => { if (tags >= r[0]) idx = i; });
  const next = RANKS[idx + 1];
  return { name: RANKS[idx][1], next, frac: next ? (tags - RANKS[idx][0]) / (next[0] - RANKS[idx][0]) : 1 };
}
function renderDashboard() {
  const prof = Profile.current;
  document.querySelectorAll('#dash-nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === dashTab));
  $('tab-play').classList.toggle('hidden', dashTab !== 'play');
  $('tab-stats').classList.toggle('hidden', dashTab !== 'stats');
  $('pf-avatar').innerHTML = avatarHtml(prof);
  $('pf-name').textContent = prof.name;
  $('pf-google').classList.toggle('hidden', prof.provider !== 'guest' || !GoogleAuth.clientId);
  $('pf-id').textContent = prof.id;
  $('online-id').textContent = prof.id;
  if (dashTab === 'stats') { StatsView.render($('tab-stats')); return; }
  refreshCareer();
  const hist = History.all();
  const S = summarize(hist);
  const rk = rankOf(career.tags);
  $('hero-name').textContent = prof.name;
  $('hero-rank').textContent = rk.name;
  $('hero-xp').style.width = (rk.frac * 100) + '%';
  $('hero-xp-label').textContent = rk.next ? `${career.tags} / ${rk.next[0]} TAGS TO ${rk.next[1]}` : 'MAX RANK';
  const pct = v => v == null ? '—' : Math.round(v * 100) + '%';
  $('hero-kpis').innerHTML = [
    ['MATCHES', S.matches], ['WIN RATE', pct(S.winRate)], ['TAGS', S.tags], ['ACCURACY', pct(S.acc)],
  ].map(([k, v]) => `<div class="kpi"><span>${k}</span><b>${esc(v)}</b></div>`).join('');
  $('mt-best-1').textContent = S.bestArenaTags ? `BEST: ${S.bestArenaTags} TAGS IN A MATCH` : 'NOT PLAYED YET';
  $('mt-best-2').textContent = S.bestWave ? `BEST: WAVE ${S.bestWave}` : 'NOT PLAYED YET';
  $('mt-best-3').textContent = S.bestRush ? `BEST: ${S.bestRush} TAGS` : 'NOT PLAYED YET';
  const recent = hist.slice(-6).reverse();
  $('recent').innerHTML = recent.length
    ? recent.map(r => `<div class="recent-row">
        <span class="rr-mode">${r.online ? '<span class="badge" style="border-color:var(--lime);color:var(--lime);margin:0 6px 0 0">ONLINE</span>' : ''}${esc(MODE_LABEL[r.mode] || r.mode)}</span>
        <span class="rr-map">${esc((r.map || '').toUpperCase())}</span>
        ${resultBadge(r)}
        <span class="rr-stat"><b>${r.tags || 0}</b> TAGS</span>
        <span class="rr-stat"><b>${r.shots ? Math.round(r.hits / r.shots * 100) : 0}%</b> ACC</span>
        <span class="rr-time">${esc(new Date(r.ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</span>
      </div>`).join('')
    : '<div class="recent-empty">No matches yet. Pick a mode above to play your first one.</div>';
}
document.querySelectorAll('#dash-nav button').forEach(b => b.addEventListener('click', () => { Sound.sfx.uiSelect(); dashTab = b.dataset.tab; renderDashboard(); }));
$('open-stats').addEventListener('click', () => { Sound.sfx.uiSelect(); dashTab = 'stats'; renderDashboard(); });
document.querySelectorAll('.mode-tile[data-play]').forEach(b => b.addEventListener('click', () => {
  Sound.init(); Sound.sfx.uiSelect();
  setup.version = +b.dataset.play; saveSetup();
  openSetup();
}));
function openSetup() {
  show('menu');
  refreshMenu(); refreshCareer();
  $('callsign').value = setup.callsign;
  $('menu-tip').innerHTML = `<b>TIP</b>${pick(TIPS)}`;
  restartAttract();
}
function copyText(text) {
  const done = () => toast('COPIED ' + text);
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => toast(text));
  else toast(text);
}
$('pf-copy').addEventListener('click', () => copyText(Profile.current.id));
$('pf-signout').addEventListener('click', () => {
  if (Net.role) Net.leave();
  GoogleAuth.signOut();
  Profile.signOut();
  toast('SIGNED OUT');
  showLogin();
});

/* ---------------------------- online lobby ---------------------------- */
function setOnlineStatus(msg, kind) {
  const el = $('online-status');
  el.textContent = msg || '';
  el.className = 'online-status ' + (kind || '');
}
$('host-btn').addEventListener('click', async () => {
  Sound.init(); Sound.sfx.uiSelect();
  setOnlineStatus('Opening a lobby…');
  try { await Net.host(Object.assign({}, Profile.current, { weapon: myWeapon(), skins: mySkins() })); setOnlineStatus(''); openLobby(); }
  catch (e) { setOnlineStatus(e.message, 'error'); }
});
async function joinFromInput() {
  Sound.init(); Sound.sfx.uiSelect();
  const code = $('join-code').value;
  setOnlineStatus('Connecting to ' + (Net.normalizeCode(code) || code) + '…');
  try { await Net.join(code, Object.assign({}, Profile.current, { weapon: myWeapon(), skins: mySkins() })); setOnlineStatus(''); if (!Net.inMatch) openLobby(); }
  catch (e) { setOnlineStatus(e.message, 'error'); }
}

/* Online Arena Tag: Quick Match finds a public game (or starts one with bots), Host With Friends opens a lobby
   with your setup. Other players can join a running match: they take over a bot. */
const ARENA_MODES = ['tdm', 'ffa', 'zone'];
function onlinePrefs() {
  return { mode: ARENA_MODES.includes(setup.mode) ? setup.mode : 'tdm', map: setup.map, minutes: setup.minutes, diff: setup.diff === 'insane' ? 'elite' : setup.diff, timeOfDay: setup.timeOfDay };
}
let quickBusy = false;
async function quickMatch(say) {
  if (quickBusy) return;
  quickBusy = true;
  Sound.init(); Sound.sfx.uiSelect();
  try {
    const r = await Net.quickMatch(Object.assign({}, Profile.current, { weapon: myWeapon(), skins: mySkins() }), onlinePrefs(), msg => say(msg));
    say('');
    if (r.joined && !Net.inMatch) openLobby();
  } catch (e) { say(e.message, 'error'); }
  quickBusy = false;
}
$('quick-btn').addEventListener('click', () => quickMatch(setOnlineStatus));
function setupOnlineStatus(msg, kind) {
  const el = $('setup-online-status');
  el.textContent = msg || 'Play this setup online. Other players join and take over bots.';
  el.className = kind || '';
}
$('setup-quick').addEventListener('click', () => quickMatch(setupOnlineStatus));
$('setup-host').addEventListener('click', async () => {
  Sound.init(); Sound.sfx.uiSelect();
  setupOnlineStatus('Opening a lobby…');
  const settings = Object.assign(onlinePrefs(), { bots: clamp(setup.players - 1, 0, 10) });
  try { await Net.host(Object.assign({}, Profile.current, { weapon: myWeapon(), skins: mySkins() }), { settings }); setupOnlineStatus(''); openLobby(); }
  catch (e) { setupOnlineStatus(e.message, 'error'); }
});
// someone joined a running match (took over a bot) or left it (a bot took over)
G.on('netjoin', p => { if (!G.attract) toast(`${p.name} JOINED THE MATCH`); });
G.on('netleave', (p, was) => { if (!G.attract) toast(`${was} LEFT · ${p.name} (BOT) TOOK OVER`); });
$('join-btn').addEventListener('click', joinFromInput);
$('join-code').addEventListener('keydown', e => { if (e.code === 'Enter') { e.stopPropagation(); joinFromInput(); } });

function openLobby() {
  if (!Net.lobby) { goDashboard(); return; }
  if (Net.inMatch && G.net) return;   // already in the match
  show('lobby');
  renderLobby();
  restartAttract();
}
function renderLobby() {
  const L = Net.lobby;
  if (!L) return;
  const host = Net.role === 'host';
  const st = L.settings;
  $('lb-code').textContent = L.public ? 'PUBLIC MATCH' : L.hostId;
  $('lb-copy').classList.toggle('hidden', !!L.public);
  $('lb-help').innerHTML = L.public
    ? 'A public Arena Tag game. Anyone who presses <b>QUICK MATCH</b> can join, even mid-match: they take over a bot.'
    : host
    ? 'Friends join from their dashboard: <b>ONLINE → JOIN</b>, then they type this ID. They can join mid-match too and take over a bot.'
    : 'You are in <b>' + esc(L.players.find(p => p.host) ? L.players.find(p => p.host).name : 'the host') + '</b>\'s lobby. The host picks the settings and starts the match.';
  $('lb-count').textContent = `${L.players.length} / 12`;
  $('lb-status').textContent = Net.status === 'online' ? 'CONNECTED' : Net.status.toUpperCase();
  const teams = st.mode !== 'ffa';
  const row = p => `<div class="lb-player ${p.pid === Net.myPid ? 'me' : ''}" style="--c:${teams ? TEAM_COLORS[p.team] : 'var(--cyan)'}">
      <div class="avatar">${p.avatar ? `<img src="${esc(p.avatar)}" alt="" referrerpolicy="no-referrer">` : esc(p.name.slice(0, 2))}</div>
      <div class="lbp-text"><b>${esc(p.name)}</b><small>${esc(p.gid || '')}</small></div>
      <span class="lbp-gun">${p.weapon === 'pistol' ? 'P9' : 'VK-47'}</span>
      ${p.host ? '<span class="badge">HOST</span>' : ''}${p.pid === Net.myPid ? '<span class="badge" style="border-color:#fff;color:#fff">YOU</span>' : ''}
      ${host && teams ? `<button class="lbp-swap" data-pid="${esc(p.pid)}" title="Move to the other team">⇄</button>` : ''}
    </div>`;
  const bots = st.bots ? `<div class="lb-bots">+ ${st.bots} BOT${st.bots === 1 ? '' : 'S'} (${st.diff.toUpperCase()})</div>` : '';
  $('lb-players').innerHTML = teams
    ? [0, 1].map(t => `<div class="lb-team" style="--c:${TEAM_COLORS[t]}"><div class="lb-team-name">${TEAM_NAMES[t]} TEAM</div>${L.players.filter(p => p.team === t).map(row).join('') || '<div class="lb-emptyslot">No players yet</div>'}</div>`).join('') + bots
    : L.players.map(row).join('') + bots;
  $('lb-players').querySelectorAll('.lbp-swap').forEach(b => b.addEventListener('click', () => Net.swapTeam(b.dataset.pid)));
  const segSet = (id, v) => document.querySelectorAll(`#${id} button`).forEach(b => { b.classList.toggle('active', b.dataset.v === String(v)); b.disabled = !host && id !== 'lb-view' && id !== 'lb-weapon'; });
  segSet('lb-mode', st.mode); segSet('lb-map', st.map); segSet('lb-time', st.minutes); segSet('lb-diff', st.diff); segSet('lb-tod', st.timeOfDay || 'night');
  const meL = L.players.find(p => p.pid === Net.myPid);
  segSet('lb-weapon', meL && meL.weapon ? meL.weapon : myWeapon());
  for (const w of Object.keys(WEAPON_NOTES)) {
    const cb = document.querySelector(`#lb-weapon button[data-v="${w}"]`);
    cb.classList.toggle('locked', !weaponUnlocked(w)); cb.title = weaponUnlocked(w) ? '' : `Tag ${WEAPONS[w].unlockTags} times to unlock`;
  }
  $('lb-bots').value = st.bots; $('lb-bots').disabled = !host; $('lb-bots-val').textContent = st.bots;
  $('lb-start').classList.toggle('hidden', !host);
  $('lb-wait').classList.toggle('hidden', host);
}
// lobby arena buttons come from the map list
$('lb-map').innerHTML = Object.keys(MAP_DEFS).map(k => `<button data-v="${k}">${esc(MAP_DEFS[k].name)}</button>`).join('');
[['lb-mode', 'mode', v => v], ['lb-map', 'map', v => v], ['lb-time', 'minutes', v => +v], ['lb-diff', 'diff', v => v], ['lb-tod', 'timeOfDay', v => v]].forEach(([id, key, conv]) => {
  document.querySelectorAll(`#${id} button`).forEach(b => b.addEventListener('click', () => {
    if (Net.role !== 'host') return;
    Sound.sfx.uiSelect(); Net.setSettings({ [key]: conv(b.dataset.v) });
  }));
});
document.querySelectorAll('#lb-weapon button').forEach(b => b.addEventListener('click', () => {
  if (!weaponUnlocked(b.dataset.v)) { lockedToast(b.dataset.v); return; }
  Sound.sfx.uiSelect(); setup.weapon = b.dataset.v; saveSetup(); Net.setWeapon(setup.weapon); renderLobby();
}));
$('lb-bots').addEventListener('input', () => { $('lb-bots-val').textContent = $('lb-bots').value; Net.setSettings({ bots: +$('lb-bots').value }); });
$('lb-start').addEventListener('click', () => { Sound.init(); Net.startMatch(); });
$('lb-leave').addEventListener('click', () => { Sound.sfx.uiSelect(); Net.leave(); goDashboard(); });
$('lb-copy').addEventListener('click', () => copyText(Net.lobby ? Net.lobby.hostId : ''));

Net.onLobby = () => { if (screen === 'lobby') renderLobby(); };
Net.onStatus = () => { if (screen === 'lobby') renderLobby(); };
Net.onError = msg => toast(msg.toUpperCase());
Net.onClosed = msg => {
  leaveGameView();
  goDashboard();
  setOnlineStatus(msg, 'error');
  toast(msg.toUpperCase());
};
Net.onStart = (cfg, roster, me) => {
  Sound.init();
  if (document.activeElement) document.activeElement.blur();
  show(null);
  document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
  $('hud').classList.remove('hidden');
  document.body.classList.add('playing');
  if (!FPS.ready) show3DError();
  G.view = 'fps';
  lockPointer();
  G.startMatch(Object.assign({}, cfg, { players: roster.length, callsign: Profile.current.name, net: { role: Net.role, roster, me } }), false);
  Sound.playMusic('battle');
  hudInit();
};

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
  G.settings.headGlow = settings.headGlow;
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
    if (k === 'bloom' && settings.bloom && FPS.resetGlow) FPS.resetGlow();   // you asked for the glow back
  });
});

/* ---------------------------- key bind settings ---------------------------- */
let rebinding = null;
function renderBinds() {
  $('binds').innerHTML = Object.keys(BIND_DEFAULTS).map(k => `
    <div class="bind-row">
      <span>${BIND_LABELS[k]}</span>
      <span class="bind-alt">${BIND_ALT_LABEL[k] ? 'also ' + BIND_ALT_LABEL[k] : ''}</span>
      <button class="bind-key ${rebinding === k ? 'listening' : ''}" data-bind="${k}">${rebinding === k ? 'PRESS A KEY…' : esc(keyLabel(settings.binds[k]))}</button>
    </div>`).join('');
  $('binds').querySelectorAll('.bind-key').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();   // the list re-renders, so don't let the outside-click check see this click
    rebinding = b.dataset.bind; Sound.sfx.uiSelect(); renderBinds();
  }));
}
function captureBind(e) {
  e.preventDefault(); e.stopPropagation();
  const act = rebinding;
  if (e.code === 'Escape') { rebinding = null; renderBinds(); return; }
  if (RESERVED_KEYS.includes(e.code)) { toast(`${keyLabel(e.code)} IS USED FOR MOVING / MENUS`); return; }
  // if another ability already uses this key, give it this ability's old key
  const other = Object.keys(settings.binds).find(k => k !== act && settings.binds[k] === e.code);
  if (other) settings.binds[other] = settings.binds[act];
  settings.binds[act] = e.code;
  rebinding = null;
  store.set('settings', settings);
  renderBinds(); refreshBindLabels();
  toast(`${BIND_LABELS[act].replace(' (hold)', '')} → ${keyLabel(e.code)}`);
}
function refreshBindLabels() {
  const b = settings.binds;
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set('key-jump', keyLabel(b.jump)); set('key-dash', keyLabel(b.dash)); set('key-charge', keyLabel(b.charge));
  set('key-reload', keyLabel(b.reload)); set('key-gun', keyLabel(b.gun)); set('key-knife', keyLabel(b.knife));
  set('hint-jump', keyLabel(b.jump)); set('hint-dash', keyLabel(b.dash)); set('hint-charge', keyLabel(b.charge));
  set('hint-reload', keyLabel(b.reload)); set('hint-gun', keyLabel(b.gun)); set('hint-knife', keyLabel(b.knife));
  set('key-map', keyLabel(b.map)); set('hint-map', keyLabel(b.map));
}
$('binds-reset').addEventListener('click', () => {
  settings.binds = Object.assign({}, BIND_DEFAULTS); rebinding = null;
  store.set('settings', settings); renderBinds(); refreshBindLabels(); toast('KEY BINDS RESET · Z JUMP · X DASH · C SUPER CHARGE');
});
renderBinds();
refreshBindLabels();
// stop listening for a key if the settings window is closed
document.addEventListener('click', e => { if (rebinding && !e.target.closest('#binds')) { rebinding = null; renderBinds(); } });

/* ---------------------------- input ---------------------------- */
window.addEventListener('keydown', e => {
  if (rebinding) { captureBind(e); return; }
  if (e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') {
    if (e.code === 'Enter') { e.target.blur(); deploy(); }
    return;
  }
  Sound.init();
  // lost the mouse mid-match? pressing a movement or ability key grabs it back (a key press counts as a click for this)
  if (e.code !== 'Escape' && needsMouse()) lockPointer();
  if (e.code === 'Escape' && G.mapOpen) { toggleMap(false); return; }
  if (e.code === 'Escape') {
    const openModal = [...document.querySelectorAll('.modal')].find(m => !m.classList.contains('hidden'));
    if (openModal) { openModal.classList.add('hidden'); return; }
    if (screen === 'lobby' || screen === 'dash' || screen === 'menu' || screen === 'login') return;
    if (G.state === 'paused' || (G.net && screen === 'pause')) resumeGame(); else pauseGame();
    return;
  }
  if (e.code === 'Tab') { e.preventDefault(); if (!G.attract && G.human) { renderScoreboard(); $('scoreboard').classList.remove('hidden'); } return; }
  if (e.code === 'Enter' && screen === 'menu') { deploy(); return; }
  if (inMenus() || screen === 'results') return;
  const act = actionFor(e.code);
  if (act) e.preventDefault();
  if (!e.repeat) {
    if (act === 'jump') Input.jump = true;
    else if (act === 'dash') Input.dash = true;
    else if (act === 'reload') Input.reload = true;
    else if (act === 'gun' || act === 'knife') Input.slot = act;
    else if (act === 'map') toggleMap();
  }
  if (act === 'charge') Input.charge = true;
  Input.keys[e.code] = true;
});
window.addEventListener('keyup', e => {
  Input.keys[e.code] = false;
  if (e.code === 'Tab') $('scoreboard').classList.add('hidden');
  if (actionFor(e.code) === 'charge') Input.charge = false;
});
// mouse wheel swaps gun / knife
let lastWheel = 0;
window.addEventListener('wheel', e => {
  if (G.attract || !G.human || inMenus() || performance.now() - lastWheel < 180) return;
  lastWheel = performance.now();
  Input.slot = (G.human.wantSlot || G.human.slot) === 'knife' ? 'gun' : 'knife';
}, { passive: true });
window.addEventListener('blur', () => { Input.keys = {}; Input.lmb = Input.rmb = Input.charge = false; if (!G.attract) pauseGame(); });
window.addEventListener('mousemove', e => {
  Input.mx = e.clientX; Input.my = e.clientY;
  // only turn while the game has the mouse: otherwise your real cursor and the crosshair drift apart
  if (G.view === 'fps' && !G.attract && (mouseLocked() || lockFailed) && (G.state === 'playing' || G.state === 'countdown')) {
    const dx = e.movementX || 0, dy = e.movementY || 0;
    // some browsers send a bogus huge jump (e.g. right after the mouse is captured): skip it instead of spinning
    if (Math.abs(dx) > 600 || Math.abs(dy) > 600) return;
    Input.lookX += dx; Input.lookY += dy;
  }
});
// Clicks anywhere on the game view shoot (left) or super charge (right), and also (re)capture the mouse.
// They always fire: if the browser won't capture the mouse, players can still shoot.
window.addEventListener('mousedown', e => {
  Sound.init();
  const inGame = G.view === 'fps' && !G.attract && !!G.human && !screen && document.body.classList.contains('playing');
  if (!inGame || e.target.closest('button, input, select, a, .modal')) return;
  if (!mouseLocked() && !lockFailed) lockPointer();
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
  toggleMap(false);
  for (const k in hudCache) delete hudCache[k];
  $('killfeed').innerHTML = '';
  $('powerups').innerHTML = '';
  powerEls = {};
  $('death-screen').classList.add('hidden');
  $('announcer').classList.remove('show');
  const m = G.cfg.mode;
  const rush = m === 'rush';
  const surv = m === 'survival' || rush;
  $('mode-label').textContent = rush ? 'BOT RUSH · 30 SECONDS' : surv ? 'LONE WOLF · SURVIVE' : `${G.net ? 'ONLINE · ' : ''}${MODES[m].name} · ${m === 'zone' ? G.limit + ' PTS' : 'FIRST TO ' + G.limit}`;
  $('st-deaths-label').textContent = surv ? 'HEADSHOTS' : 'DEATHS';
  $('slot-gun-name').textContent = (WEAPONS[G.human.weapon] || WEAPONS.rifle).short;
  refreshBindLabels();
  document.querySelector('.hp-ticks').style.visibility = surv ? 'hidden' : '';
  $('mm-map').textContent = G.map.name;
  $('v-name').textContent = G.human.name;
  $('v-name').style.color = G.human.color;
  $('countdown').classList.remove('hidden');
  $('cd-num').textContent = '3'; $('cd-sub').textContent = rush ? `${G.map.name} · TAG AS MANY AS YOU CAN` : surv ? `${G.map.name} · 3 LIVES · ${aimLevel().name} AIMBOTS` : `${G.map.name} · ${MODES[m].name}`;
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
  const rush = m === 'rush';
  const surv = m === 'survival' || rush;
  // top bar
  if (rush) {
    setText('ts-left-label', 'TAGS');
    setText('ts-left', h.tags);
    setStyle('ts-left-bar', 'width', Math.min(100, h.tags / Math.max(1, career.bestRush || 10) * 100) + '%');
    setText('ts-right-label', 'PERSONAL BEST');
    setText('ts-right', career.bestRush || 0);
    setStyle('ts-right-bar', 'width', '100%');
  } else if (surv) {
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
  setText('clock', fmtTime(surv && !rush ? G.matchTime : G.timeLeft));
  $('clock').classList.toggle('warn', (rush ? G.timeLeft < 10 : !surv && G.timeLeft < 30) && G.state === 'playing');
  if (rush) {
    const beat = career.bestRush && h.tags > career.bestRush;
    setText('zone-status', beat ? 'NEW PERSONAL BEST!' : `${G.botsLeft || 0} AIMBOTS IN THE ARENA`);
    setStyle('zone-status', 'color', beat ? '#b6ff3b' : '#ffb627');
  } else if (surv) {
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

  $('lock-hint').classList.toggle('hidden', !needsMouse());
  // vitals
  $('lives').classList.toggle('hidden', !surv);
  if (surv) $('lives').querySelectorAll('i').forEach((e, i) => e.classList.toggle('lost', i >= G.lives));
  const hp = Math.max(0, Math.ceil(h.hp));
  setText('v-hp', hp + (h.overshield > 0 ? '+' + Math.ceil(h.overshield) : ''));
  setStyle('hp-fill', 'width', (hp / h.maxHp * 100) + '%');
  $('hp-fill').classList.toggle('low', hp < h.maxHp * 0.35);
  setStyle('os-fill', 'width', (h.overshield / CFG.OVERSHIELD * 30) + '%');
  const regen = h.alive && h.hp < 100 && G.time - h.lastHurt > CFG.REGEN_DELAY;
  setText('v-regen', regen ? 'RECHARGING ▲' : '');
  setStyle('fx-lowhp', 'opacity', h.alive && hp < 35 ? '1' : '0');

  updateAmmoHud(h);
  setStyle('ab-dash', '--p', (1 - h.dashCd / (CFG.DASH_CD * (h.power.haste > 0 ? 0.55 : 1))).toFixed(3));
  $('ab-dash').classList.toggle('ready', h.dashCd <= 0);
  document.body.classList.toggle('burning', h.alive && h.burnT > 0);   // INFERNO self-burn: orange vignette while slowed
  setText('cd-dash', h.dashCd > 0.05 ? h.dashCd.toFixed(1) + 's' : '');
  setStyle('ab-jump', '--p', h.z > 0 ? (1 - Math.min(1, h.z / 105)).toFixed(3) : '1');
  $('ab-jump').classList.toggle('ready', h.z <= 0);
  updatePowerChips(h);
  updateDeathScreen(h);
  if (settings.fps) setText('fps', G.fps() + ' FPS');
  if (!$('scoreboard').classList.contains('hidden')) renderScoreboard();
}

function updateAmmoHud(h) {
  const knife = h.slot === 'knife';
  const st = gunStats(h);
  const reloading = h.reloadT > 0;
  const rapid = h.power.rapid > 0;
  const voidKnife = knife && skinOf(h, 'knife') === 'void';
  setText('heat-label', voidKnife ? 'VOID KATANA' : knife ? 'KNIFE' : (isSurvival() ? (WEAPONS[h.weapon] || WEAPONS.rifle).short : st.name || 'GUN'));
  if (voidKnife) {
    // the VOID knife has no normal slashes: show the VOID SLASH reload instead
    // the VOID KATANA's ammo is its slash charges
    const S = SKINS.void.slash, ammo = h.slashAmmo == null ? S.charges : h.slashAmmo, reloading = h.slashReloadT > 0;
    const f = reloading ? clamp(1 - h.slashReloadT / (h.slashReloadMax || S.reload), 0, 1) : ammo / S.charges;
    setText('ammo-now', String(ammo)); setText('ammo-max', `/ ${S.charges} · PRESS ${keyLabel(settings.binds.charge)}`);
    setStyle('heat-fill', 'width', (f * 100) + '%');
    setText('heat-state', reloading ? `RELOADING ${h.slashReloadT.toFixed(1)}s` : h.superCd > 0 ? 'SLASHING' : 'READY');
    $('heat-state').className = reloading ? 'hot' : '';
  } else if (knife) {
    const f = 1 - Math.min(1, h.fireCd / KNIFE.interval);
    setText('ammo-now', '∞'); setText('ammo-max', 'UNLIMITED');
    setStyle('heat-fill', 'width', (f * 100) + '%');
    setText('heat-state', f >= 1 ? 'READY' : 'SWING');
    $('heat-state').className = f >= 1 ? '' : 'hot';
  } else {
    setText('ammo-now', rapid ? '∞' : String(h.ammo)); setText('ammo-max', '/ ' + h.mag);
    setStyle('heat-fill', 'width', (reloading ? (1 - h.reloadT / st.reload) : h.ammo / Math.max(1, h.mag)) * 100 + '%');
    const low = h.ammo <= Math.ceil(h.mag * 0.2);
    setText('heat-state', rapid ? 'RAPID · INFINITE' : reloading ? `RELOADING ${h.reloadT.toFixed(1)}s` : h.ammo === 0 ? 'EMPTY' : low ? 'LOW AMMO' : 'READY');
    $('heat-state').className = reloading ? 'hot' : low ? 'over' : '';
  }
  $('heat-fill').classList.toggle('ammo', knife || !reloading);
  $('heat-fill').classList.toggle('reloading', !knife && reloading);
  $('slot-gun').classList.toggle('active', !knife);
  $('slot-knife').classList.toggle('active', knife);
  // super charge ability: fills while charging, then refills over the cooldown
  const cp = h.charging ? h.charge : clamp(1 - h.superCd / (h.superMax || CFG.SUPER_CD), 0, 1);
  const ab = voidAbility(h);
  const inferno = !ab && h.weapon === 'minigun' && h.slot !== 'knife';
  setText('ab-charge-name', ab === 'slash' ? 'VOID SLASH' : ab === 'gravity' ? 'GRAVITY CRUSH' : inferno ? 'INFERNO ×5' : 'SUPER CHARGE');
  $('ab-charge').classList.toggle('inferno', inferno);
  $('ab-charge').classList.toggle('void', !!ab);
  // pinned by an enemy's GRAVITY CRUSH
  const pinned = h.alive && h.pinT > 0;
  $('grav-lock').classList.toggle('hidden', !pinned);
  if (pinned) setText('grav-t', h.pinT.toFixed(1) + 's');
  $('fx-void').classList.toggle('pinned', pinned);
  setStyle('ab-charge', '--p', cp.toFixed(3));
  $('ab-charge').classList.toggle('ready', h.superCd <= 0 && !h.charging);
  $('ab-charge').classList.toggle('charging', h.charging);
  // cooldown countdown on the ability box (for the VOID KATANA, its reload once the slashes run out)
  const cdLeft = ab === 'slash' && h.slashReloadT > 0 ? Math.max(h.slashReloadT, h.superCd) : h.superCd;
  setText('cd-charge', !h.charging && cdLeft > 0.05 ? cdLeft.toFixed(1) + 's' : '');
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
    const full = isRush() ? RUSH.PLAYER_RESPAWN : G.cfg.mode === 'survival' ? SURV.RESPAWN : CFG.RESPAWN;
    setStyle('ds-bar', 'width', ((1 - h.respawnT / full) * 100) + '%');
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
  const icon = info.fell ? '⤓' : info.charged ? '⚡' : info.bounces ? '↯' : '▸';
  el.innerHTML = by
    ? `<b style="color:${by.color}">${esc(by.name)}</b><span class="ic">${icon}</span><b style="color:${victim.color}">${esc(victim.name)}</b>${tags.length ? `<span class="tagline">${tags.join(' · ')}</span>` : ''}`
    : `<b style="color:${victim.color}">${esc(victim.name)}</b><span class="ic">✕</span>${tags.length ? `<span class="tagline">${tags.join(' · ')}</span>` : ''}`;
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
    const solo = G.cfg.mode === 'survival' || G.cfg.mode === 'rush';
    if (solo && G.lives > 0) announce('LIFE LOST', `${G.lives} ${G.lives === 1 ? 'LIFE' : 'LIVES'} LEFT`, '#ff2d6f', 4, G.lives === 1 ? 'last life' : 'life lost');
    else if (solo) announce('OUT OF LIVES', 'GAME OVER', '#ff2d6f', 4);
    else if (ev.info && ev.info.fell) announce('YOU FELL', ev.by ? `${ev.by.name} PUSHED YOU IN` : 'WATCH THE CRATERS', '#ff2d6f', 2);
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
// VOID abilities flash the screen purple
G.on('voidflash', kind => {
  if (G.attract) return;
  const f = $('fx-void');
  f.classList.remove('flash', 'flash-slash'); void f.offsetWidth;
  f.classList.add(kind === 'slash' ? 'flash-slash' : 'flash');
  // the whole 3D view snaps to an inverted flash, then drains to black and white for a moment
  const gl = document.getElementById('gl');
  gl.classList.remove('void-bw'); void gl.offsetWidth; gl.classList.add('void-bw');
  clearTimeout(voidBwTimer); voidBwTimer = setTimeout(() => gl.classList.remove('void-bw'), 1300);
});
let voidBwTimer = null;
G.on('burned', () => toast('BURNED BY YOUR OWN FIRE · SLOWED FOR 5s'));
G.on('perf', what => { if (what === 'bloom-off') toast('GLOW TURNED OFF FOR SMOOTHER PLAY · SETTINGS TO TURN IT BACK ON'); });
G.on('power', t => { announce(POWERS[t].label, 'VEST · AMMO · SUPER CHARGE RESTORED', POWERS[t].color, 1); });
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
  // tell players when the bots scaled up to match a strong loadout, and when online VOID cooldowns are longer
  setTimeout(() => {
    if (G.attract || G.state !== 'playing') return;
    if (G.botTier > 0 && G.players.some(p => p.isBot)) announce('BOTS POWERED UP', BOT_BOOST[G.botTier].label, '#ff2d6f', 3, 'bots powered up');
    if (voidCdMult() > 1 && G.players.some(p => !p.isBot && p.skins && SKIN_SLOTS.some(w => p.skins[w] === 'void'))) toast(`ONLINE MATCH · VOID COOLDOWNS ×${VOID_ONLINE_CD}`);
  }, 1300);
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
function recordMatch(result) {
  const h = G.human;
  const me = G.standings().find(e => e.p === h);
  History.add({
    ts: Date.now(), mode: G.cfg.mode, online: !!G.net, map: G.cfg.map, view: G.view, result,
    tags: h.tags, deaths: h.deaths, assists: h.assists, shots: h.shots, hits: h.hitsLanded, headshots: h.headshots,
    streak: h.bestStreak, wave: G.wave || 0, score: me ? me.score : 0, secs: Math.round(G.matchTime),
    level: G.cfg.mode === 'survival' || G.cfg.mode === 'rush' ? G.cfg.aimLevel || 'pro' : undefined,
  });
}
G.on('over', result => {
  if (G.attract) return;
  unlockPointer();
  const tagsBefore = summarize(History.all()).tags;
  recordMatch(result);
  const tagsNow = summarize(History.all()).tags, need = WEAPONS.crystal.unlockTags;
  if (tagsBefore < need && tagsNow >= need) setTimeout(() => { toast('NEW WEAPON UNLOCKED · PRISM CRYSTAL RIFLE'); Sound.sfx.streak(); }, 2200);
  const needGun = WEAPONS.minigun.unlockTags;
  if (tagsBefore < needGun && tagsNow >= needGun) setTimeout(() => { toast('NEW WEAPON UNLOCKED · INFERNO MINIGUN'); Sound.sfx.streak(); }, 6200);
  const needSkin = SKINS.void.unlockTags;
  if (tagsBefore < needSkin && tagsNow >= needSkin) setTimeout(() => { toast('VOID SKINS UNLOCKED · PICK THEM ON THE SETUP SCREEN'); Sound.sfx.streak(); }, 4200);
  if (Net.role) Net.endMatch();
  const online = !!(Net.role && Net.lobby);
  $('btn-rematch').textContent = online ? 'BACK TO LOBBY' : 'PLAY AGAIN';
  $('btn-menu').textContent = online ? 'LEAVE LOBBY' : 'DASHBOARD';
  const h = G.human;
  document.body.classList.remove('playing');
  $('hud').classList.add('hidden');
  $('scoreboard').classList.add('hidden');
  const banner = $('res-banner');
  const ffa = G.cfg.mode === 'ffa';
  if (result === 'survival') { survivalResults(h); return; }
  if (result === 'rush') { rushResults(h); return; }
  $('res-table').classList.remove('hidden');
  banner.textContent = result === 'win' ? (ffa ? '1ST PLACE' : 'VICTORY') : result === 'lose' ? (ffa ? `${ordinal(G.placement)} PLACE` : 'DEFEAT') : 'DRAW';
  banner.className = 'res-banner ' + result;
  $('res-sub').textContent = `${G.net ? 'ONLINE · ' : ''}${MODES[G.cfg.mode].name} · ${G.map.name} · ${G.cfg.diff.toUpperCase()} BOTS · ${fmtTime(G.matchTime)}`;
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
  saveCareer();
  Sound.playMusic('menu');
});
function survivalResults(h) {
  const wave = G.wave || 1;
  const score = G.standings().find(e => e.p === h).score;
  const newBest = score > 0 && (wave > career.bestWave || (wave === career.bestWave && score > career.bestScore));
  const banner = $('res-banner');
  banner.textContent = 'OUT OF LIVES';
  banner.className = 'res-banner lose';
  $('res-sub').textContent = `LONE WOLF · ${G.map.name} · ${aimLevel().name} AIMBOTS · SURVIVED ${fmtTime(G.matchTime)}${newBest ? ' · NEW PERSONAL BEST' : ''}`;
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
  saveCareer();
  Sound.playMusic('menu');
}
function rushResults(h) {
  const tags = h.tags;
  const newBest = tags > (career.bestRush || 0);
  const banner = $('res-banner');
  banner.textContent = G.outOfLives ? 'OUT OF LIVES' : "TIME'S UP";
  banner.className = 'res-banner ' + (newBest ? 'win' : 'draw');
  $('res-sub').textContent = `BOT RUSH · ${G.map.name} · ${aimLevel().name} AIMBOTS · ${G.outOfLives ? 'LASTED ' + fmtTime(G.matchTime) : '30 SECONDS'}${newBest ? ' · NEW PERSONAL BEST' : ''}`;
  $('res-score').innerHTML = `<span class="b">${tags}</span><span class="dash">TAGS</span>`;
  const acc = h.shots ? Math.round(h.hitsLanded / h.shots * 100) : 0;
  const hsRate = h.hitsLanded ? Math.round(h.headshots / h.hitsLanded * 100) : 0;
  const cards = [
    ['TAGS', tags, newBest], ['PERSONAL BEST', Math.max(tags, career.bestRush || 0), newBest], ['HEADSHOTS', h.headshots, false],
    ['HEADSHOT %', hsRate + '%', false], ['ACCURACY', acc + '%', false], ['TIMES TAGGED', h.deaths, false],
  ];
  $('res-cards').innerHTML = cards.map(([k, v, hi], i) => `<div class="res-card ${hi ? 'hi' : ''}" style="animation-delay:${0.3 + i * 0.07}s"><span>${k}</span><b>${v}</b></div>`).join('');
  $('res-table').classList.add('hidden');
  show('results');
  newBest ? Sound.sfx.win() : Sound.sfx.lose();
  Sound.speak(newBest ? 'new personal best' : 'time');
  career.matches++;
  career.tags += tags;
  career.streak = Math.max(career.streak, h.bestStreak);
  if (newBest) career.bestRush = tags;
  saveCareer();
  Sound.playMusic('menu');
}
function ordinal(n) { const s = ['TH', 'ST', 'ND', 'RD'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

/* ---------------------------- boot ---------------------------- */
initMenu();
applySettings();
// if the browser cleared the saved data, bring back the backup copy first (then reload so everything picks it up)
Vault.restoreIfNeeded().then(restored => {
  if (restored) { location.reload(); return; }
  if (Profile.current) afterLogin(false); else showLogin();
});
