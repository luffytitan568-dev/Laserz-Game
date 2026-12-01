'use strict';
/* =====================================================================
 *  Online play (WebRTC via PeerJS).
 *
 *  One player hosts: their game runs the match, bots included. Guests connect
 *  to the host's player ID, move their own operator locally and send their
 *  position, aim and trigger to the host about 30 times a second. The host
 *  sends everyone a snapshot about 20 times a second, together with the
 *  events (shots, hits, tags, power-ups) for guests to replay.
 *
 *  Players can join a match that's already running: they take over a bot's
 *  slot, and a bot takes the slot back if they leave. Quick Match looks for a
 *  public Arena Tag game on a few well-known IDs (laserz-pub-0, -1, ...) and,
 *  if none has room, hosts one with bots that other players can drop into.
 * ===================================================================== */
const Net = (() => {
  const PREFIX = 'laserz-';
  const SNAP_INT = 1 / 20, INPUT_INT = 1 / 30;
  const MAX_PLAYERS = 12;
  const PUBLIC_PREFIX = 'laserz-pub-', PUBLIC_SLOTS = 6, PUBLIC_SIZE = 8;
  const api = {
    role: null,            // 'host' | 'guest' | null
    peer: null,
    status: 'offline',
    lobby: null,           // { players: [...], settings: {...}, hostId }
    myPid: null,
    hostCode: null,
    inMatch: false,
    // callbacks set by the UI
    onLobby: () => {}, onStart: () => {}, onError: () => {}, onClosed: () => {}, onStatus: () => {},
  };
  const conns = new Map();   // host: peer id -> DataConnection
  let hostConn = null;       // guest: connection to the host
  let snapT = 0, inputT = 0, lastInputAt = new Map(), lateJoin = false;

  const available = () => typeof Peer !== 'undefined';
  api.available = available;

  /* ---------- IDs ---------- */
  // "lz 7k3f q92d", "LZ-7K3F-Q92D" and "lz7k3fq92d" all mean the same player
  function normalizeCode(code) {
    const raw = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const body = raw.startsWith('LZ') ? raw.slice(2) : raw;
    if (body.length !== 8) return null;
    return `LZ-${body.slice(0, 4)}-${body.slice(4)}`;
  }
  api.normalizeCode = normalizeCode;
  const peerIdFor = code => PREFIX + code.toLowerCase();

  function peerOptions() {
    const cfg = (window.LASERZ_CONFIG && window.LASERZ_CONFIG.peer) || null;
    // ?peer=host:port/path lets you point at your own PeerServer without editing files
    const q = new URLSearchParams(location.search).get('peer');
    if (q) {
      const m = q.match(/^([^:/]+)(?::(\d+))?(\/.*)?$/);
      if (m) return { host: m[1], port: +(m[2] || 443), path: m[3] || '/', secure: (m[2] || '443') === '443', debug: 1 };
    }
    return cfg ? Object.assign({ debug: 1 }, cfg) : { debug: 1 };
  }

  function setStatus(s) { api.status = s; api.onStatus(s); }

  function send(conn, msg) { if (conn && conn.open) { try { conn.send(msg); } catch (e) { /* closed */ } } }
  function broadcast(msg) { for (const c of conns.values()) send(c, msg); }

  /* ---------- hosting ---------- */
  // opts.publicSlot: host a public Quick Match game on that slot instead of on your own ID
  // opts.settings: starting lobby settings
  api.host = (profile, opts = {}) => new Promise((resolve, reject) => {
    if (!available()) return reject(new Error('Online play could not load (PeerJS missing).'));
    api.leave(true);
    api.role = 'host';
    api.hostCode = profile.id;
    setStatus('connecting');
    const pub = opts.publicSlot != null;
    const peer = new Peer(pub ? PUBLIC_PREFIX + opts.publicSlot : peerIdFor(profile.id), peerOptions());
    api.peer = peer;
    let settled = false;
    peer.on('open', id => {
      api.myPid = id;
      api.lobby = {
        hostId: profile.id,
        players: [{ pid: id, name: profile.name, gid: profile.id, team: 0, host: true, avatar: profile.picture || '', weapon: profile.weapon || 'rifle', skins: cleanSkins(profile.skins) }],
        settings: Object.assign({ mode: 'tdm', map: 'foundry', minutes: 5, bots: 4, diff: 'veteran', timeOfDay: 'night' }, opts.settings || {}),
        public: pub,
      };
      setStatus('online');
      settled = true;
      api.onLobby(api.lobby);
      resolve(api.lobby);
    });
    peer.on('connection', conn => {
      conn.on('data', msg => hostReceive(conn, msg));
      conn.on('close', () => dropGuest(conn.peer));
      conn.on('error', () => dropGuest(conn.peer));
    });
    peer.on('disconnected', () => { if (api.role === 'host') { setStatus('reconnecting'); try { peer.reconnect(); } catch (e) { /* gone */ } } });
    peer.on('error', err => {
      const msg = err.type === 'unavailable-id'
        ? (pub ? 'slot taken' : 'Your ID is already hosting in another tab or window.')
        : err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error'
          ? 'Could not reach the matchmaking server. Check your internet connection.'
          : 'Online error: ' + (err.type || err.message);
      if (!settled) { settled = true; api.leave(true); const e = new Error(msg); e.code = err.type; reject(e); }
      else api.onError(msg);
    });
  });

  function hostReceive(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'hello') {
      if (api.inMatch) { joinRunningMatch(conn, msg); return; }
      if (api.lobby.players.length >= MAX_PLAYERS) { send(conn, { t: 'deny', reason: 'The lobby is full.' }); setTimeout(() => conn.close(), 300); return; }
      conns.set(conn.peer, conn);
      const teams = [0, 1].map(t => api.lobby.players.filter(p => p.team === t).length);
      api.lobby.players = api.lobby.players.filter(p => p.pid !== conn.peer);
      api.lobby.players.push({
        pid: conn.peer, name: String(msg.name || 'GUEST').slice(0, 12).toUpperCase(),
        gid: normalizeCode(msg.gid) || '', team: teams[0] <= teams[1] ? 0 : 1, host: false,
        avatar: typeof msg.avatar === 'string' && msg.avatar.startsWith('https://') ? msg.avatar : '',
        weapon: WEAPONS[msg.weapon] ? msg.weapon : 'rifle', skins: cleanSkins(msg.skins),
      });
      pushLobby();
    } else if (msg.t === 'weapon') {
      const p = api.lobby.players.find(q => q.pid === conn.peer);
      if (p) { p.weapon = WEAPONS[msg.weapon] ? msg.weapon : 'rifle'; pushLobby(); }
    } else if (msg.t === 'in' && api.inMatch) {
      applyGuestInput(conn.peer, msg);
    } else if (msg.t === 'bye') {
      dropGuest(conn.peer);
    }
  }

  function dropGuest(pid) {
    if (!conns.has(pid) && !(api.lobby && api.lobby.players.some(p => p.pid === pid))) return;
    conns.delete(pid);
    if (!api.lobby) return;
    const gone = api.lobby.players.find(p => p.pid === pid);
    api.lobby.players = api.lobby.players.filter(p => p.pid !== pid);
    if (api.inMatch && G.players) {
      const p = G.players.find(q => q.pid === pid);
      if (p) botTakesOver(p);
    }
    if (gone) api.onError(`${gone.name} left ${api.inMatch ? 'the match. A bot took their place' : 'the lobby'}.`);
    pushLobby();
  }

  function pushLobby() {
    if (api.role !== 'host' || !api.lobby) return;
    broadcast({ t: 'lobby', lobby: api.lobby });
    api.onLobby(api.lobby);
  }
  api.setSettings = (patch) => {
    if (api.role !== 'host') return;
    Object.assign(api.lobby.settings, patch);
    pushLobby();
  };
  // change your gun in the lobby (host updates directly, guests ask the host)
  api.setWeapon = (weapon) => {
    if (api.role === 'host') { const me = api.lobby.players.find(p => p.host); if (me) { me.weapon = weapon; pushLobby(); } }
    else if (api.role === 'guest') send(hostConn, { t: 'weapon', weapon });
  };
  api.swapTeam = (pid) => {
    if (api.role !== 'host') return;
    const p = api.lobby.players.find(q => q.pid === pid);
    if (p) { p.team = 1 - p.team; pushLobby(); }
  };

  // Build the roster everyone uses, so every machine has the same players in the same order.
  api.startMatch = () => {
    if (api.role !== 'host') return;
    const st = api.lobby.settings;
    const teams = st.mode !== 'ffa';
    const roster = [];
    const humans = api.lobby.players.slice();
    humans.forEach((h, i) => roster.push({ name: h.name, gid: h.gid, pid: h.pid, kind: h.host ? 'host' : 'remote', team: teams ? h.team : i, weapon: h.weapon || 'rifle', skins: cleanSkins(h.skins) }));
    const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5);
    const counts = [0, 1].map(t => roster.filter(r => r.team === t).length);
    for (let i = 0; i < Math.min(st.bots, MAX_PLAYERS - humans.length); i++) {
      let team;
      if (teams) { team = counts[0] <= counts[1] ? 0 : 1; counts[team]++; } else team = roster.length;
      roster.push({ name: names[i % names.length], gid: '', pid: '', kind: 'bot', team, weapon: botWeapon(i) });
    }
    roster.forEach((r, i) => { r.color = teams ? TEAM_COLORS[r.team] : FFA_COLORS[i % FFA_COLORS.length]; });
    const cfg = { mode: st.mode, map: st.map, minutes: st.minutes, diff: st.diff, timeOfDay: st.timeOfDay === 'day' ? 'day' : 'night' };
    api.cfg = cfg;
    roster.forEach((r, i) => {
      if (r.kind === 'remote') send(conns.get(r.pid), { t: 'start', cfg, roster, me: i });
    });
    api.inMatch = true;
    snapT = 0;
    api.onStart(cfg, roster, 0);
  };
  api.endMatch = () => {
    // flush a last snapshot so guests always get the final events (the match-over one included)
    if (api.role === 'host' && api.inMatch) { snapT = SNAP_INT; api.hostTick(0); }
    api.inMatch = false;
  };
  api.backToLobby = () => {
    api.inMatch = false;
    if (api.role === 'host') pushLobby();
  };

  /* ---------- joining a match that's already running ---------- */
  const guestProfile = msg => ({
    name: String(msg.name || 'GUEST').slice(0, 12).toUpperCase(), gid: normalizeCode(msg.gid) || '',
    avatar: typeof msg.avatar === 'string' && msg.avatar.startsWith('https://') ? msg.avatar : '',
    weapon: WEAPONS[msg.weapon] ? msg.weapon : 'rifle', skins: cleanSkins(msg.skins),
  });
  // the roster as it is right now (same order as when the match started)
  function currentRoster() {
    return G.byId.map(p => ({
      name: p.name, gid: p.gid || '', pid: p.pid || '', team: p.team, weapon: p.weapon, skins: cleanSkins(p.skins), color: p.color,
      kind: p === G.human ? 'host' : p.remote ? 'remote' : 'bot',
    }));
  }
  // the newcomer takes over a bot, on the team with fewer real players
  function joinRunningMatch(conn, msg) {
    const bots = G.byId ? G.byId.filter(p => p.isBot && !p.remote) : [];
    if (!bots.length) { send(conn, { t: 'deny', reason: 'This match has no free spot. Try again when it ends.' }); setTimeout(() => conn.close(), 300); return; }
    const humans = t => G.byId.filter(p => !p.isBot && p.team === t).length;
    const teams = G.cfg.mode !== 'ffa';
    bots.sort((a, b) => (teams ? humans(a.team) - humans(b.team) : 0) || a.tags - b.tags);
    const p = bots[0], g = guestProfile(msg);
    p.isBot = false; p.ai = null; p.remote = true; p.left = false;
    p.pid = conn.peer; p.gid = g.gid; p.name = g.name; p.weapon = g.weapon; p.skins = g.skins;
    p.tags = p.deaths = p.assists = p.shots = p.hitsLanded = p.streak = p.bestStreak = p.headshots = 0; p.zoneTime = 0;
    p.wantFire = p.wantCharge = false;
    refreshBotTier();
    spawnPlayer(p, false);
    conns.set(conn.peer, conn);
    api.lobby.players = api.lobby.players.filter(q => q.pid !== conn.peer);
    api.lobby.players.push({ pid: conn.peer, name: g.name, gid: g.gid, team: teams ? p.team : 0, host: false, avatar: g.avatar, weapon: g.weapon, skins: g.skins });
    broadcast({ t: 'lobby', lobby: api.lobby });
    send(conn, { t: 'start', cfg: api.cfg, roster: currentRoster(), me: p.id, late: true });
    netEvent({ k: 'who', i: p.id, name: p.name, gid: p.gid, bot: 0, w: p.weapon, sk: p.skins });
    G.emit('netjoin', p);
  }
  // a player left mid-match: a bot takes their slot so the teams stay even
  function botTakesOver(p) {
    const used = new Set(G.players.map(q => q.name));
    const name = BOT_NAMES.find(n => !used.has(n)) || pick(BOT_NAMES);
    const tmp = makePlayer(name, p.team, p.color, true, G.cfg.diff);
    p.isBot = true; p.remote = false; p.left = false; p.ai = tmp.ai; p.diff = tmp.diff;
    p.pid = ''; p.gid = ''; p.name = name; p.wantFire = p.wantCharge = false;
    p.weapon = 'rifle'; p.skins = cleanSkins(null); p.mag = Math.min(p.mag, WEAPONS.rifle.mag); p.ammo = Math.min(p.ammo, p.mag);
    netEvent({ k: 'who', i: p.id, name, gid: '', bot: 1, w: 'rifle', sk: '' });
    refreshBotTier();
  }

  function applyGuestInput(pid, m) {
    const p = G.players && G.players.find(q => q.pid === pid);
    if (!p || p.left) return;
    const now = performance.now();
    const prev = lastInputAt.get(pid) || now;
    lastInputAt.set(pid, now);
    p.angle = +m.a || 0; p.pitch = clamp(+m.pt || 0, -V3.PITCH_MAX, V3.PITCH_MAX);
    p.wantFire = !!m.f; p.wantCharge = !!m.c; p.fp = !!m.v;
    const slot = m.w === 2 ? 'knife' : 'gun';
    if (slot !== p.slot) p.wantSlot = slot;
    if (m.r) p.wantReload = true;
    // ignore positions sent before the guest learned about its latest respawn
    if (p.alive && m.sc === p.spawnCount && Number.isFinite(m.x) && Number.isFinite(m.y)) {
      const dt = Math.max(0.016, (now - prev) / 1000);
      let nx = clamp(m.x, 40, G.map.W - 40), ny = clamp(m.y, 40, G.map.H - 40);
      // sanity limit: nobody moves faster than a dash
      const d = Math.hypot(nx - p.x, ny - p.y), max = CFG.DASH_SPEED * dt * 1.5 + 40;
      if (d > max) { nx = p.x + (nx - p.x) / d * max; ny = p.y + (ny - p.y) / d * max; }
      p.vx = (nx - p.x) / dt; p.vy = (ny - p.y) / dt;
      p.x = nx; p.y = ny; p.z = clamp(+m.z || 0, -400, 300);
      collideWalls(p);
    }
  }

  const r1 = v => Math.round(v * 10) / 10;
  const r2 = v => Math.round(v * 100) / 100;
  api.hostTick = (dt) => {
    if (api.role !== 'host' || !api.inMatch) { G.net && (G.net.events.length = 0); return; }
    snapT += dt;
    if (snapT < SNAP_INT) return;
    snapT = 0;
    const padTypes = Object.keys(POWERS);
    const snap = {
      t: 'snap',
      st: G.state, cd: r2(G.countdown), tl: r1(G.timeLeft), mt: r1(G.matchTime),
      ts: G.teamScore.map(r2), zo: G.zoneOwner, zc: G.zoneContested ? 1 : 0,
      pads: G.pads.map(p => [p.active ? 1 : 0, padTypes.indexOf(p.type)]),
      ps: G.players.map(p => [
        p.id, r1(p.x), r1(p.y), r1(p.z), r2(p.angle), r2(p.pitch || 0), Math.round(p.hp), Math.round(p.overshield),
        p.alive ? 1 : 0, r1(Math.min(99, p.respawnT)), r1(p.spawnProt), Math.round(p.heat), p.overheated ? 1 : 0,
        p.charging ? 1 : 0, r2(p.charge), r1(p.power.rapid), r1(p.power.rico), r1(p.power.haste),
        p.tags, p.deaths, p.assists, p.shots, p.hitsLanded, p.streak, p.bestStreak, p.spawnCount || 0,
        p.maxHp, Math.round(p.zoneTime), p.headshots, p.left ? 1 : 0,
        p.slot === 'knife' ? 2 : 1, p.ammo, p.mag, r1(p.reloadT), r1(p.superCd),
        p.slashAmmo, r1(p.slashReloadT || 0), r1(p.superMax || 0), r1(p.slashReloadMax || 0),
      ]),
      ev: G.net.events.splice(0),
    };
    broadcast(snap);
  };

  /* ---------- joining ---------- */
  api.join = (code, profile) => {
    if (!available()) return Promise.reject(new Error('Online play could not load (PeerJS missing).'));
    const norm = normalizeCode(code);
    if (!norm) return Promise.reject(new Error('That does not look like a player ID. It should look like LZ-7K3F-Q92D.'));
    if (norm === profile.id) return Promise.reject(new Error('That is your own ID. Ask a friend for theirs, or host a lobby.'));
    return joinPeerId(peerIdFor(norm), norm, profile, 15000);
  };
  // err.code: 'missing' (nobody there), 'deny' (full / refused), 'timeout', 'net' (can't reach the server)
  const joinPeerId = (target, label, profile, wait) => new Promise((resolve, reject) => {
    api.leave(true);
    api.role = 'guest';
    api.hostCode = label;
    setStatus('connecting');
    const peer = new Peer(undefined, peerOptions());
    api.peer = peer;
    let settled = false;
    const fail = (msg, code) => { if (settled) { api.onError(msg); return; } settled = true; api.leave(true); const e = new Error(msg); e.code = code; reject(e); };
    const timer = setTimeout(() => fail('No answer from that ID. Make sure your friend is hosting a lobby.', 'timeout'), wait);
    peer.on('open', id => {
      api.myPid = id;
      const conn = peer.connect(target, { serialization: 'json', reliable: true });
      hostConn = conn;
      conn.on('open', () => send(conn, { t: 'hello', name: profile.name, gid: profile.id, avatar: profile.picture || '', weapon: profile.weapon || 'rifle', skins: cleanSkins(profile.skins) }));
      conn.on('data', msg => {
        if (msg && msg.t === 'deny') { clearTimeout(timer); fail(msg.reason || 'The host refused the connection.', 'deny'); return; }
        if (msg && (msg.t === 'lobby' || msg.t === 'start') && !settled) { settled = true; clearTimeout(timer); setStatus('online'); if (msg.t === 'lobby') api.lobby = msg.lobby; resolve(api.lobby); }
        guestReceive(msg);
      });
      conn.on('close', () => {
        clearTimeout(timer);
        if (!settled) { fail('Could not join that lobby.', 'deny'); return; }
        if (api.role === 'guest') { const was = api.inMatch; api.leave(true); api.onClosed(was ? 'The host left the match.' : 'The host closed the lobby.'); }
      });
    });
    peer.on('error', err => {
      clearTimeout(timer);
      if (err.type === 'peer-unavailable') fail(`No lobby found for ${label}. Check the ID and make sure your friend is hosting.`, 'missing');
      else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') fail('Could not reach the matchmaking server. Check your internet connection.', 'net');
      else fail('Online error: ' + (err.type || err.message), 'net');
    });
  });

  /* ---------- Quick Match ---------- */
  // Join the first public Arena Tag game with room, or host a new one (with bots) that others can drop into.
  // onProgress(text) reports what it's doing. Resolves { joined: true } or { hosted: true }.
  api.quickMatch = async (profile, prefs, onProgress = () => {}) => {
    if (!available()) throw new Error('Online play could not load (PeerJS missing).');
    for (let i = 0; i < PUBLIC_SLOTS; i++) {
      onProgress(`Looking for a match… (${i + 1}/${PUBLIC_SLOTS})`);
      try { await joinPeerId(PUBLIC_PREFIX + i, 'PUBLIC MATCH', profile, 9000); return { joined: true }; }
      catch (e) { if (e.code === 'net') throw e; }   // nobody there, full or no answer: try the next one
    }
    for (let i = 0; i < PUBLIC_SLOTS; i++) {
      onProgress('No open match found. Starting one with bots…');
      try {
        await api.host(profile, { publicSlot: i, settings: Object.assign({}, prefs, { bots: PUBLIC_SIZE - 1 }) });
        api.startMatch();
        return { hosted: true };
      } catch (e) { if (e.code !== 'unavailable-id') throw e; }
    }
    throw new Error('Every public match is busy right now. Try again in a minute, or host a lobby for friends.');
  };

  function guestReceive(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'lobby') { api.lobby = msg.lobby; api.onLobby(api.lobby); }
    else if (msg.t === 'start') { api.inMatch = true; inputT = 0; lateJoin = !!msg.late; api.onStart(msg.cfg, msg.roster, msg.me); }
    else if (msg.t === 'snap' && api.inMatch && G.net && G.net.role === 'guest') applySnapshot(msg);
  }

  function applySnapshot(s) {
    const prevState = G.state;
    if (G.state !== 'over' && G.state !== 'paused') G.state = s.st === 'over' ? G.state : s.st;
    G.countdown = s.cd; G.timeLeft = s.tl; G.teamScore = s.ts; G.zoneOwner = s.zo; G.zoneContested = !!s.zc;
    if (prevState === 'countdown' && G.state === 'playing') {
      G.matchTime = s.mt;
      if (lateJoin) { lateJoin = false; G.emit('go'); }   // joined mid-match: skip the countdown
    }
    const padTypes = Object.keys(POWERS);
    s.pads.forEach((q, i) => { const pad = G.pads[i]; if (pad) { pad.active = !!q[0]; pad.type = padTypes[q[1]] || pad.type; } });
    for (const a of s.ps) {
      const p = G.byId[a[0]];
      if (!p) continue;
      const me = p === G.human;
      const respawned = a[25] !== p.spawnCount;
      if (me) {
        if (respawned || (a[8] && !p.alive)) {
          p.x = a[1]; p.y = a[2]; p.z = a[3]; p.vx = p.vy = p.vz = 0; p.angle = a[4]; p.pitch = 0; p.falling = false;
          p.spawnCount = a[25];
        } else if (Math.hypot(a[1] - p.x, a[2] - p.y) > 260 && p.alive) { p.x = a[1]; p.y = a[2]; } // badly out of sync: trust the host
      } else {
        if (respawned || p.tx == null || Math.hypot(a[1] - p.x, a[2] - p.y) > 300) { p.x = a[1]; p.y = a[2]; p.z = a[3]; p.angle = a[4]; }
        p.tx = a[1]; p.ty = a[2]; p.tz = a[3]; p.ta = a[4]; p.pitch = a[5];
        p.spawnCount = a[25];
      }
      p.hp = a[6]; p.overshield = a[7]; p.alive = !!a[8]; p.respawnT = a[9]; p.spawnProt = a[10];
      p.heat = a[11]; p.overheated = !!a[12]; p.charging = !!a[13]; p.charge = a[14];
      p.power.rapid = a[15]; p.power.rico = a[16]; p.power.haste = a[17];
      p.tags = a[18]; p.deaths = a[19]; p.assists = a[20]; p.shots = a[21]; p.hitsLanded = a[22];
      p.streak = a[23]; p.bestStreak = a[24]; p.maxHp = a[26]; p.zoneTime = a[27]; p.headshots = a[28]; p.left = !!a[29];
      if (!me) p.slot = a[30] === 2 ? 'knife' : 'gun';
      p.ammo = a[31]; p.mag = a[32]; p.reloadT = a[33]; p.superCd = a[34];
      p.slashAmmo = a[35]; p.slashReloadT = a[36]; if (a[37]) p.superMax = a[37]; if (a[38]) p.slashReloadMax = a[38];
    }
    for (const e of s.ev) guestEvent(e);
  }

  function guestEvent(e) {
    const P = id => G.byId[id];
    switch (e.k) {
      case 'beam': {
        const p = P(e.s); if (!p) return;
        const res = {
          segs: e.segs,
          bouncePts: e.bp.map(q => ({ x: q[0], y: q[1], z: q[2] })),
          end: { x: e.end.x, y: e.end.y, z: e.end.z, hitPlayer: !!e.end.hp },
          hits: e.hits.map(h => ({ p: P(h[0]) || p, x: h[1], y: h[2], z: h[3], head: !!h[4] })),
        };
        beamFx(p, res, !!e.c, e.ca);
        break;
      }
      case 'dmg': {
        const v = P(e.v); if (!v) return;
        damageFx(v, P(e.by) || null, e.amt, { head: !!e.head, charged: !!e.ch, fromX: e.fx, fromY: e.fy }, !!e.l);
        break;
      }
      case 'tag': {
        const v = P(e.v); if (!v) return;
        const by = P(e.by) || null;
        v.alive = false; v.streak = 0; v.respawnT = e.rt;
        if (by) { by.streak = e.bs; by.multiCount = e.bm; }
        tagFx(v, by);
        G.emit('tag', { victim: v, by, info: e.info, tags: e.tags });
        break;
      }
      case 'slash': { const p = P(e.p); if (p) slashFx(p, !!e.hit); break; }
      case 'power': { const p = P(e.p), pad = G.pads[e.i]; if (p && pad) powerFx(p, pad, e.t); break; }
      case 'count': G.emit('count', e.n); break;
      case 'go': G.emit('go'); break;
      case 'zone': G.emit('zone', e.o, !!e.c); break;
      case 'over': endMatch(); break;
      case 'vwind': {
        // a VOID KATANA draw started: play the wind-up (the cuts follow in a 'vslash' event)
        const p = P(e.s); if (!p) return;
        p.slashWindT = SKINS.void.slash.windup;
        const a = audioFor(p.x, p.y); Sound.sfx.swap(a.v, a.pan);
        break;
      }
      case 'vslash': {
        const p = P(e.s); if (!p) return;
        voidSlashFx(p, e.x, e.y, e.a);
        break;
      }
      case 'grav': {
        // gravity crush: everyone it caught is pinned (that includes pinning ourselves, since we move our own operator)
        const p = P(e.s); if (!p) return;
        for (const id of e.ids) { const q = P(id); if (q) pinPlayer(q, SKINS.void.gravity.time); }
        gravityFx(p, e.x, e.y);
        break;
      }
      case 'block': { const v = P(e.v); if (v) blockFx(v, e.x, e.y, e.z); break; }
      // INFERNO minigun: the volley's fire blast, and someone burned by their own ricochet (we slow ourselves, since we move our own operator)
      case 'inferno': { const p = P(e.v); if (p) infernoBlastFx(p); break; }
      case 'burn': { const p = P(e.v); if (p) { p.burnT = WEAPONS.minigun.burnTime; burnFx(p, e.x, e.y, e.z); } break; }
      case 'void': {
        // a VOID skin super charge opened a void: show it and let it pull us (the host deals the damage)
        const o = P(e.o); if (!o) return;
        G.voids.push({ x: e.x, y: e.y, z: e.z, owner: o, t: SKINS.void.time, max: SKINS.void.time, tick: 0 });
        voidFx(e.x, e.y, e.z);
        break;
      }
      case 'who': {
        // someone joined mid-match (took over a bot) or left (a bot took over)
        const p = P(e.i); if (!p || p === G.human) return;
        const was = p.name;
        p.name = e.name; p.gid = e.gid; p.isBot = !!e.bot;
        if (e.w && WEAPONS[e.w]) p.weapon = e.w;
        p.skins = cleanSkins(e.sk);
        G.emit(e.bot ? 'netleave' : 'netjoin', p, was);
        break;
      }
    }
  }

  // runs every frame on a guest: smooth other players and send our input to the host
  api.guestTick = (dt) => {
    const k = Math.min(1, dt * 14);
    for (const p of G.players) {
      if (p === G.human || p.tx == null) continue;
      p.vx = (p.tx - p.x) * 14; p.vy = (p.ty - p.y) * 14;
      p.x += (p.tx - p.x) * k; p.y += (p.ty - p.y) * k; p.z += (p.tz - p.z) * k;
      p.angle += angDiff(p.angle, p.ta) * k;
      p.recoil = Math.max(0, p.recoil - dt * 8);
      p.hurtFlash = Math.max(0, p.hurtFlash - dt * 5);
      p.swingT = Math.max(0, p.swingT - dt);
    }
    const h = G.human;
    h.hurtFlash = Math.max(0, h.hurtFlash - dt * 5);
    h.swingT = Math.max(0, h.swingT - dt);
    inputT += dt;
    if (inputT < INPUT_INT || !hostConn) return;
    inputT = 0;
    send(hostConn, {
      t: 'in', x: r1(h.x), y: r1(h.y), z: r1(h.z), a: r2(h.angle), pt: r2(h.pitch || 0),
      f: h.wantFire ? 1 : 0, c: h.wantCharge ? 1 : 0, r: h.wantReload ? 1 : 0, sc: h.spawnCount, v: G.view === 'fps' ? 1 : 0,
      w: h.slot === 'knife' ? 2 : 1,
    });
    h.wantReload = false;
  };

  // the host forwards these game events to guests
  G.on('count', n => netEvent({ k: 'count', n }));
  G.on('go', () => netEvent({ k: 'go' }));
  G.on('zone', (o, c) => netEvent({ k: 'zone', o, c: c ? 1 : 0 }));

  /* ---------- leaving ---------- */
  api.leave = (quiet) => {
    if (api.role === 'guest' && hostConn) send(hostConn, { t: 'bye' });
    for (const c of conns.values()) { try { c.close(); } catch (e) { /* closed */ } }
    conns.clear();
    if (hostConn) { try { hostConn.close(); } catch (e) { /* closed */ } }
    hostConn = null;
    if (api.peer) { try { api.peer.destroy(); } catch (e) { /* gone */ } }
    api.peer = null; api.role = null; api.lobby = null; api.inMatch = false; api.myPid = null; lateJoin = false;
    lastInputAt.clear();
    if (!quiet) setStatus('offline'); else api.status = 'offline';
  };
  window.addEventListener('beforeunload', () => api.leave(true));

  return api;
})();
