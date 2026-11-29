'use strict';
/* =====================================================================
 *  Profile (login + player ID), match history and the stats dashboard.
 *  Everything is stored in this browser's localStorage, keyed by player ID.
 * ===================================================================== */
/* Keeps player data safe without the player doing anything:
   - every save is also copied to a second browser store (IndexedDB),
   - if localStorage is ever found empty (the browser cleared it), the copy is put back at startup,
   - and the game asks the browser to keep its storage persistent, so it isn't cleared to free up space. */
const Vault = (() => {
  const DB = 'laserz-vault', STORE = 'kv', KEY = 'snapshot';
  let timer = null, ready = false, pending = false;
  function open() {
    return new Promise((res, rej) => {
      if (!window.indexedDB) { rej(new Error('IndexedDB unavailable')); return; }
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function run(mode, value) {
    const db = await open();
    try {
      return await new Promise((res, rej) => {
        const tx = db.transaction(STORE, mode), st = tx.objectStore(STORE);
        const req = mode === 'readonly' ? st.get(KEY) : st.put(value, KEY);
        tx.oncomplete = () => res(req.result); tx.onerror = () => rej(tx.error);
      });
    } finally { db.close(); }
  }
  function snapshot() {
    const data = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('laserz.')) data[k] = localStorage.getItem(k); }
    return data;
  }
  function save() { try { run('readwrite', { at: Date.now(), data: snapshot() }).catch(() => {}); } catch (e) { /* storage unavailable */ } }
  return {
    // called after every write; batched so a burst of writes makes one copy
    touch() { if (!ready) { pending = true; return; } clearTimeout(timer); timer = setTimeout(save, 300); },
    // at startup: put the copy back if localStorage lost the player's data. Resolves true if it restored anything.
    async restoreIfNeeded() {
      let restored = false;
      try {
        if (!localStorage.getItem('laserz.profile')) {
          const snap = await run('readonly');
          if (snap && snap.data && snap.data['laserz.profile']) {
            for (const [k, v] of Object.entries(snap.data)) if (localStorage.getItem(k) == null) localStorage.setItem(k, v);
            restored = true;
          }
        }
      } catch (e) { /* no backup available */ }
      ready = true;
      if (!restored && pending) this.touch();
      return restored;
    },
    // ask the browser not to clear our storage (granted silently in most browsers)
    persist() {
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then(p => p || navigator.storage.persist()).catch(() => {}); } catch (e) { /* unsupported */ }
    },
  };
})();

const LS = {
  get(k, d) { try { const v = localStorage.getItem('laserz.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('laserz.' + k, JSON.stringify(v)); Vault.touch(); } catch (e) { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem('laserz.' + k); Vault.touch(); } catch (e) { /* storage unavailable */ } },
};

const Profile = (() => {
  // no 0/O/1/I so IDs are easy to read out loud
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const fmt = chars => `LZ-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
  function hashId(str) {
    // two FNV-1a passes with different seeds -> 40 bits -> 8 characters
    let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ c, 0x01000193 + 0x2f) >>> 0;
    }
    let out = '';
    for (let i = 0; i < 4; i++) out += ALPHABET[(h1 >>> (i * 5)) & 31];
    for (let i = 0; i < 4; i++) out += ALPHABET[(h2 >>> (i * 5)) & 31];
    return fmt(out);
  }
  function randomId() {
    const b = new Uint8Array(8);
    (window.crypto || window.msCrypto).getRandomValues(b);
    return fmt(Array.from(b, x => ALPHABET[x & 31]).join(''));
  }
  const callsign = s => (String(s || '').toUpperCase().replace(/[^A-Z0-9_\- ]/g, '').trim() || 'OPERATOR').slice(0, 12);

  let current = LS.get('profile', null);
  return {
    get current() { return current; },
    hashId, callsign,
    fromGoogle(payload) {
      current = {
        provider: 'google', sub: payload.sub, id: hashId('google:' + payload.sub),
        name: callsign(payload.given_name || payload.name || 'OPERATOR'),
        fullName: payload.name || '', email: payload.email || '', picture: payload.picture || '',
        since: (LS.get('since.' + payload.sub, null) || Date.now()),
      };
      LS.set('since.' + payload.sub, current.since);
      LS.set('profile', current);
      return current;
    },
    guest(name) {
      let id = LS.get('guestId', null);
      if (!id) { id = randomId(); LS.set('guestId', id); }
      current = { provider: 'guest', id, name: callsign(name), picture: '', email: '', since: LS.get('guestSince', null) || Date.now() };
      LS.set('guestSince', current.since);
      LS.set('profile', current);
      return current;
    },
    rename(name) { if (!current) return; current.name = callsign(name); LS.set('profile', current); },
    signOut() { current = null; LS.del('profile'); },
  };
})();

/* Google Identity Services: renders the official button and decodes the ID token it returns.
   There is no game server, so the token is only used to name the player and derive a stable ID. */
const GoogleAuth = (() => {
  let loaded = null;
  function decodeJwt(token) {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(atob(part).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
    return JSON.parse(json);
  }
  function load() {
    if (loaded) return loaded;
    loaded = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true; s.defer = true;
      s.onload = () => resolve(window.google);
      s.onerror = () => reject(new Error('Could not load Google sign-in. Check your connection.'));
      document.head.appendChild(s);
    });
    return loaded;
  }
  return {
    get clientId() { return (window.LASERZ_CONFIG && window.LASERZ_CONFIG.googleClientId) || ''; },
    async render(el, onSignedIn, onError) {
      if (!this.clientId) return false;
      if (location.protocol === 'file:') { onError('Google sign-in needs the game served over http(s), not opened as a file. See the README.'); return true; }
      try {
        const google = await load();
        google.accounts.id.initialize({
          client_id: this.clientId,
          callback: resp => {
            try { onSignedIn(decodeJwt(resp.credential)); } catch (e) { onError('Google sign-in returned something unexpected.'); }
          },
          ux_mode: 'popup', auto_select: false,
        });
        el.innerHTML = '';
        google.accounts.id.renderButton(el, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with', width: 300 });
      } catch (e) { onError(e.message); }
      return true;
    },
    signOut() { try { window.google && google.accounts.id.disableAutoSelect(); } catch (e) { /* not loaded */ } },
  };
})();

/* ---------------------------- match history ---------------------------- */
const History = {
  key() { return 'hist.' + (Profile.current ? Profile.current.id : 'anon'); },
  all() { return LS.get(this.key(), []); },
  add(rec) {
    const list = this.all();
    list.push(rec);
    while (list.length > 300) list.shift();
    LS.set(this.key(), list);
  },
};

const MODE_LABEL = { tdm: 'TEAM TAG', ffa: 'FREE-FOR-ALL', zone: 'ZONE CONTROL', survival: 'LONE WOLF', rush: 'BOT RUSH' };
const GROUPS = [
  { key: 'all', label: 'ALL' },
  { key: 'arena', label: 'ARENA TAG' },
  { key: 'wolf', label: 'LONE WOLF' },
  { key: 'rush', label: 'BOT RUSH' },
  { key: 'online', label: 'ONLINE' },
];
function groupOf(r) { return r.online ? 'online' : r.mode === 'survival' ? 'wolf' : r.mode === 'rush' ? 'rush' : 'arena'; }

function summarize(list) {
  const sum = k => list.reduce((a, r) => a + (r[k] || 0), 0);
  const versus = list.filter(r => r.result === 'win' || r.result === 'lose' || r.result === 'draw');
  const wins = list.filter(r => r.result === 'win').length;
  const shots = sum('shots'), hits = sum('hits');
  const best = (filter, k) => list.filter(filter).reduce((m, r) => Math.max(m, r[k] || 0), 0);
  return {
    matches: list.length, wins, versus: versus.length,
    winRate: versus.length ? wins / versus.length : null,
    tags: sum('tags'), deaths: sum('deaths'), assists: sum('assists'), headshots: sum('headshots'),
    kd: sum('tags') / Math.max(1, sum('deaths')),
    acc: shots ? hits / shots : null,
    hsRate: hits ? sum('headshots') / hits : null,
    secs: sum('secs'),
    bestStreak: best(() => true, 'streak'),
    bestArenaTags: best(r => groupOf(r) === 'arena' || groupOf(r) === 'online', 'tags'),
    bestWave: best(r => r.mode === 'survival', 'wave'),
    bestWolfScore: best(r => r.mode === 'survival', 'score'),
    bestRush: best(r => r.mode === 'rush', 'tags'),
    onlineWins: list.filter(r => r.online && r.result === 'win').length,
  };
}

/* ---------------------------- charts (SVG) ---------------------------- */
const esc2 = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

// Single-series line chart with a hover crosshair + tooltip. pts: [{ v, label }]
function lineChart(el, pts, { color, fmt = v => v, max, unit = '' }) {
  const W = 560, H = 200, L = 40, R = 46, T = 14, B = 28;
  if (!pts.length) { el.innerHTML = '<div class="chart-empty">No data yet</div>'; return; }
  const top = max != null ? max : niceMax(Math.max(...pts.map(p => p.v)));
  const n = pts.length;
  const x = i => L + (n === 1 ? (W - L - R) / 2 : i * (W - L - R) / (n - 1));
  const y = v => T + (1 - v / top) * (H - T - B);
  const grid = [0, top / 2, top].map(g =>
    `<line x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" class="ch-grid"/><text x="${L - 8}" y="${y(g) + 4}" class="ch-axis" text-anchor="end">${esc2(fmt(g))}</text>`).join('');
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const area = `${line}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;
  const last = pts[n - 1];
  const gid = 'g' + Math.random().toString(36).slice(2, 8);
  el.innerHTML = `
    <div class="chart-wrap">
      <svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc2(el.dataset.title || 'chart')}">
        <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.22"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
        ${grid}
        <path d="${area}" fill="url(#${gid})"/>
        <path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        <circle cx="${x(n - 1)}" cy="${y(last.v)}" r="4" fill="${color}" stroke="var(--panel-solid)" stroke-width="2"/>
        <text x="${x(n - 1) + 8}" y="${y(last.v) + 4}" class="ch-label">${esc2(fmt(last.v))}${unit}</text>
        <text x="${L}" y="${H - 8}" class="ch-axis">${esc2(pts[0].label)}</text>
        <text x="${W - R}" y="${H - 8}" class="ch-axis" text-anchor="end">${esc2(last.label)}</text>
        <g class="ch-hover" style="display:none">
          <line class="ch-cross" y1="${T}" y2="${H - B}"/>
          <circle r="5" fill="${color}" stroke="var(--panel-solid)" stroke-width="2"/>
        </g>
        <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" class="ch-hit"/>
      </svg>
      <div class="ch-tip" style="display:none"></div>
    </div>`;
  const svg = el.querySelector('svg'), hov = el.querySelector('.ch-hover'), tip = el.querySelector('.ch-tip');
  const hit = el.querySelector('.ch-hit');
  const show = ev => {
    const rect = svg.getBoundingClientRect();
    const sx = (ev.clientX - rect.left) / rect.width * W;
    const i = n === 1 ? 0 : clamp(Math.round((sx - L) / ((W - L - R) / (n - 1))), 0, n - 1);
    const px = x(i), py = y(pts[i].v);
    hov.style.display = '';
    hov.querySelector('line').setAttribute('x1', px); hov.querySelector('line').setAttribute('x2', px);
    hov.querySelector('circle').setAttribute('cx', px); hov.querySelector('circle').setAttribute('cy', py);
    tip.style.display = '';
    tip.innerHTML = `<small>${esc2(pts[i].label)}</small><b>${esc2(fmt(pts[i].v))}${unit}</b>${pts[i].sub ? `<span>${esc2(pts[i].sub)}</span>` : ''}`;
    const left = px / W * rect.width, topPx = py / H * rect.height;
    tip.style.left = clamp(left, 60, rect.width - 60) + 'px';
    tip.style.top = Math.max(0, topPx - 64) + 'px';
  };
  hit.addEventListener('mousemove', show);
  hit.addEventListener('mouseleave', () => { hov.style.display = 'none'; tip.style.display = 'none'; });
}

// Horizontal bars (one hue). rows: [{ label, v }]
function barChart(el, rows, { color, fmt = v => v }) {
  const max = Math.max(1, ...rows.map(r => r.v));
  el.innerHTML = `<div class="bars">${rows.map(r => `
    <div class="bar-row" title="${esc2(r.label)}: ${esc2(fmt(r.v))}">
      <span class="bar-label">${esc2(r.label)}</span>
      <span class="bar-track"><i style="width:${r.v / max * 100}%;background:${color}"></i></span>
      <b class="bar-val">${esc2(fmt(r.v))}</b>
    </div>`).join('')}</div>`;
}

/* ---------------------------- stats page ---------------------------- */
const StatsView = {
  filter: 'all',
  render(el) {
    const prof = Profile.current;
    const all = History.all();
    const list = this.filter === 'all' ? all : all.filter(r => groupOf(r) === this.filter);
    const S = summarize(list);
    const pct = v => v == null ? '—' : Math.round(v * 100) + '%';
    const hrs = s => s >= 3600 ? (s / 3600).toFixed(1) + ' h' : Math.round(s / 60) + ' min';
    const since = prof && prof.since ? new Date(prof.since).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
    const kpis = [
      ['MATCHES', S.matches, ''], ['WIN RATE', pct(S.winRate), S.versus ? `${S.wins} of ${S.versus} versus matches` : 'No versus matches yet'],
      ['TAGS', S.tags, `${S.assists} assists`], ['K/D', S.matches ? S.kd.toFixed(2) : '—', `${S.deaths} deaths`],
      ['ACCURACY', pct(S.acc), ''], ['HEADSHOTS', S.headshots, pct(S.hsRate) + ' of hits'],
      ['BEST STREAK', S.bestStreak, 'tags without being tagged'], ['TIME PLAYED', hrs(S.secs), ''],
    ];
    el.innerHTML = `
      <div class="stats-head">
        <div class="sh-id">
          <div class="avatar big">${avatarHtml(prof)}</div>
          <div><small>STATS</small><h2>${esc2(prof ? prof.name : '')}</h2><span>${esc2(prof ? prof.id : '')}${since ? ' · playing since ' + esc2(since) : ''}${prof && prof.provider === 'google' ? ' · Google account' : ' · guest'}</span></div>
        </div>
        <div class="seg st-filter" id="st-filter">${GROUPS.map(g => `<button data-v="${g.key}" class="${g.key === this.filter ? 'active' : ''}">${g.label}</button>`).join('')}</div>
      </div>
      ${list.length ? `
      <div class="kpi-grid">${kpis.map(([k, v, sub]) => `<div class="kpi"><span>${k}</span><b>${esc2(v)}</b>${sub ? `<small>${esc2(sub)}</small>` : ''}</div>`).join('')}</div>
      <div class="chart-grid">
        <div class="chart-card"><div class="cc-title">TAGS PER MATCH <small>last ${Math.min(25, list.length)} matches</small></div><div id="ch-tags" data-title="Tags per match"></div></div>
        <div class="chart-card"><div class="cc-title">ACCURACY PER MATCH <small>shots that hit</small></div><div id="ch-acc" data-title="Accuracy per match"></div></div>
        <div class="chart-card"><div class="cc-title">MATCHES BY MODE</div><div id="ch-modes"></div></div>
        <div class="chart-card"><div class="cc-title">PERSONAL BESTS</div>
          <div class="bests">
            <div><span>MOST TAGS IN A MATCH</span><b>${S.bestArenaTags || '—'}</b></div>
            <div><span>LONE WOLF · BEST WAVE</span><b>${S.bestWave ? 'WAVE ' + S.bestWave : '—'}</b></div>
            <div><span>LONE WOLF · BEST SCORE</span><b>${S.bestWolfScore || '—'}</b></div>
            <div><span>BOT RUSH · MOST TAGS IN 30 s</span><b>${S.bestRush || '—'}</b></div>
            <div><span>ONLINE WINS</span><b>${S.onlineWins}</b></div>
            <div><span>LONGEST STREAK</span><b>${S.bestStreak || '—'}</b></div>
          </div>
        </div>
      </div>
      <div class="chart-card wide"><div class="cc-title">MATCH HISTORY <small>most recent first</small></div>${historyTable(list.slice().reverse().slice(0, 25))}</div>
      ` : `<div class="stats-empty"><b>No matches here yet.</b><span>Play a match and your stats will show up here.</span></div>`}`;
    el.querySelectorAll('#st-filter button').forEach(b => b.addEventListener('click', () => { this.filter = b.dataset.v; this.render(el); }));
    if (!list.length) return;
    const recent = list.slice(-25);
    const start = list.length - recent.length;
    const lbl = (r, i) => `#${start + i + 1} · ${MODE_LABEL[r.mode] || r.mode}`;
    lineChart(el.querySelector('#ch-tags'), recent.map((r, i) => ({ v: r.tags || 0, label: lbl(r, i), sub: new Date(r.ts).toLocaleDateString() })), { color: '#27e8ff' });
    const accPts = recent.map((r, i) => ({ v: r.shots ? Math.round(r.hits / r.shots * 100) : 0, label: lbl(r, i), sub: `${r.hits || 0} hits / ${r.shots || 0} shots` }));
    lineChart(el.querySelector('#ch-acc'), accPts, { color: '#b6ff3b', max: 100, unit: '%' });
    const counts = {};
    list.forEach(r => { const k = (r.online ? 'ONLINE · ' : '') + (MODE_LABEL[r.mode] || r.mode); counts[k] = (counts[k] || 0) + 1; });
    barChart(el.querySelector('#ch-modes'), Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([label, v]) => ({ label, v })), { color: '#27e8ff' });
  },
};

function avatarHtml(prof) {
  if (prof && prof.picture) return `<img src="${esc2(prof.picture)}" alt="" referrerpolicy="no-referrer">`;
  return esc2((prof && prof.name ? prof.name : '?').slice(0, 2));
}
function resultBadge(r) {
  const map = { win: ['WIN', 'win'], lose: ['LOSS', 'lose'], draw: ['DRAW', 'draw'], survival: [`WAVE ${r.wave || 1}`, 'wave'], rush: [`${r.tags} TAGS`, 'wave'] };
  const [t, c] = map[r.result] || [r.result, ''];
  return `<span class="rb ${c}">${esc2(t)}</span>`;
}
function historyTable(rows) {
  if (!rows.length) return '<div class="chart-empty">No matches yet</div>';
  return `<div class="tbl-wrap"><table class="sb hist">
    <tr><th>DATE</th><th>MODE</th><th>ARENA</th><th>RESULT</th><th>TAGS</th><th>DEATHS</th><th>ACC</th><th>HS</th><th>SCORE</th></tr>
    ${rows.map(r => `<tr>
      <td>${esc2(new Date(r.ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</td>
      <td>${r.online ? '<span class="badge" style="border-color:var(--lime);color:var(--lime)">ONLINE</span> ' : ''}${esc2(MODE_LABEL[r.mode] || r.mode)}${r.view === 'fps' ? ' <span class="dim">· FP</span>' : ''}</td>
      <td>${esc2((r.map || '').toUpperCase())}</td>
      <td>${resultBadge(r)}</td>
      <td>${r.tags || 0}</td><td>${r.deaths || 0}</td>
      <td>${r.shots ? Math.round(r.hits / r.shots * 100) + '%' : '—'}</td>
      <td>${r.headshots || 0}</td><td>${r.score || 0}</td>
    </tr>`).join('')}
  </table></div>`;
}
