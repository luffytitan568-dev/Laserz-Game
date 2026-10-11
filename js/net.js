'use strict';
/* =====================================================================
 *  Online play (WebRTC via PeerJS).
 *
 *  One player hosts: their game runs the match, bots included. Guests connect
 *  to the host's player ID, move their own operator locally and send their
 *  position, aim and trigger to the host about 30 times a second. The host
 *  sends everyone a snapshot about 20 times a second, together with the
 *  events (shots, hits, tags, power-ups) for guests to replay.
 * ===================================================================== */
const Net = (() => {
  const PREFIX = 'laserz-';
  const SNAP_INT = 1 / 20, INPUT_INT = 1 / 30;
  const MAX_PLAYERS = 12;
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
  let snapT = 0, inputT = 0, lastInputAt = new Map();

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
  api.host = (profile) => new Promise((resolve, reject) => {
    if (!available()) return reject(new Error('Online play could not load (PeerJS missing).'));
    api.leave(true);
    api.role = 'host';
    api.hostCode = profile.id;
    setStatus('connecting');
    const peer = new Peer(peerIdFor(profile.id), peerOptions());
    api.peer = peer;
    let settled = false;
    peer.on('open', id => {
      api.myPid = id;
      api.lobby = {
        hostId: profile.id,
        players: [{ pid: id, name: profile.name, gid: profile.id, team: 0, host: true, avatar: profile.picture || '', weapon: profile.weapon || 'rifle' }],
        settings: { mode: 'tdm', map: 'foundry', minutes: 5, bots: 4, diff: 'veteran' },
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
        ? 'Your ID is already hosting in another tab or window.'
        : err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error'
          ? 'Could not reach the matchmaking server. Check your internet connection.'
          : 'Online error: ' + (err.type || err.message);
      if (!settled) { settled = true; api.leave(true); reject(new Error(msg)); }
      else api.onError(msg);
    });
  });

  function hostReceive(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'hello') {
      if (api.inMatch) { send(conn, { t: 'deny', reason: 'A match is already running. Try again when it ends.' }); setTimeout(() => conn.close(), 300); return; }
      if (api.lobby.players.length >= MAX_PLAYERS) { send(conn, { t: 'deny', reason: 'The lobby is full.' }); setTimeout(() => conn.close(), 300); return; }
      conns.set(conn.peer, conn);
      const teams = [0, 1].map(t => api.lobby.players.filter(p => p.team === t).length);
      api.lobby.players = api.lobby.players.filter(p => p.pid !== conn.peer);
      api.lobby.players.push({
        pid: conn.peer, name: String(msg.name || 'GUEST').slice(0, 12).toUpperCase(),
        gid: normalizeCode(msg.gid) || '', team: teams[0] <= teams[1] ? 0 : 1, host: false,
        avatar: typeof msg.avatar === 'string' && msg.avatar.startsWith('https://') ? msg.avatar : '',
        weapon: msg.weapon === 'pistol' ? 'pistol' : 'rifle',
      });
      pushLobby();
    } else if (msg.t === 'weapon') {
      const p = api.lobby.players.find(q => q.pid === conn.peer);
      if (p) { p.weapon = msg.weapon === 'pistol' ? 'pistol' : 'rifle'; pushLobby(); }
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
      if (p) { p.left = true; p.alive = false; p.respawnT = Infinity; p.remote = true; }
    }
    if (gone) api.onError(`${gone.name} left the lobby.`);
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
    humans.forEach((h, i) => roster.push({ name: h.name, gid: h.gid, pid: h.pid, kind: h.host ? 'host' : 'remote', team: teams ? h.team : i, weapon: h.weapon || 'rifle' }));
    const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5);
    const counts = [0, 1].map(t => roster.filter(r => r.team === t).length);
    for (let i = 0; i < Math.min(st.bots, MAX_PLAYERS - humans.length); i++) {
      let team;
      if (teams) { team = counts[0] <= counts[1] ? 0 : 1; counts[team]++; } else team = roster.length;
      roster.push({ name: names[i % names.length], gid: '', pid: '', kind: 'bot', team, weapon: i % 3 === 0 ? 'pistol' : 'rifle' });
    }
    roster.forEach((r, i) => { r.color = teams ? TEAM_COLORS[r.team] : FFA_COLORS[i % FFA_COLORS.length]; });
    const cfg = { mode: st.mode, map: st.map, minutes: st.minutes, diff: st.diff };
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
      ]),
      ev: G.net.events.splice(0),
    };
    broadcast(snap);
  };

  /* ---------- joining ---------- */
  api.join = (code, profile) => new Promise((resolve, reject) => {
    if (!available()) return reject(new Error('Online play could not load (PeerJS missing).'));
    const norm = normalizeCode(code);
    if (!norm) return reject(new Error('That does not look like a player ID. It should look like LZ-7K3F-Q92D.'));
    if (norm === profile.id) return reject(new Error('That is your own ID. Ask a friend for theirs, or host a lobby.'));
    api.leave(true);
    api.role = 'guest';
    api.hostCode = norm;
    setStatus('connecting');
    const peer = new Peer(undefined, peerOptions());
    api.peer = peer;
    let settled = false;
    const fail = (msg) => { if (settled) { api.onError(msg); return; } settled = true; api.leave(true); reject(new Error(msg)); };
    const timer = setTimeout(() => fail('No answer from that ID. Make sure your friend is hosting a lobby.'), 15000);
    peer.on('open', id => {
      api.myPid = id;
      const conn = peer.connect(peerIdFor(norm), { serialization: 'json', reliable: true });
      hostConn = conn;
      conn.on('open', () => send(conn, { t: 'hello', name: profile.name, gid: profile.id, avatar: profile.picture || '', weapon: profile.weapon || 'rifle' }));
      conn.on('data', msg => {
        if (msg && msg.t === 'deny') { clearTimeout(timer); fail(msg.reason || 'The host refused the connection.'); return; }
        if (msg && msg.t === 'lobby' && !settled) { settled = true; clearTimeout(timer); setStatus('online'); resolve(msg.lobby); }
        guestReceive(msg);
      });
      conn.on('close', () => {
        clearTimeout(timer);
        if (!settled) { fail('Could not join that lobby.'); return; }
        if (api.role === 'guest') { const was = api.inMatch; api.leave(true); api.onClosed(was ? 'The host left the match.' : 'The host closed the lobby.'); }
      });
    });
    peer.on('error', err => {
      clearTimeout(timer);
      if (err.type === 'peer-unavailable') fail(`No lobby found for ${norm}. Check the ID and make sure your friend is hosting.`);
      else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') fail('Could not reach the matchmaking server. Check your internet connection.');
      else fail('Online error: ' + (err.type || err.message));
    });
  });

  function guestReceive(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'lobby') { api.lobby = msg.lobby; api.onLobby(api.lobby); }
    else if (msg.t === 'start') { api.inMatch = true; inputT = 0; api.onStart(msg.cfg, msg.roster, msg.me); }
    else if (msg.t === 'snap' && api.inMatch && G.net && G.net.role === 'guest') applySnapshot(msg);
  }

  function applySnapshot(s) {
    const prevState = G.state;
    if (G.state !== 'over' && G.state !== 'paused') G.state = s.st === 'over' ? G.state : s.st;
    G.countdown = s.cd; G.timeLeft = s.tl; G.teamScore = s.ts; G.zoneOwner = s.zo; G.zoneContested = !!s.zc;
    if (prevState === 'countdown' && G.state === 'playing') G.matchTime = s.mt;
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
    api.peer = null; api.role = null; api.lobby = null; api.inMatch = false; api.myPid = null;
    lastInputAt.clear();
    if (!quiet) setStatus('offline'); else api.status = 'offline';
  };
  window.addEventListener('beforeunload', () => api.leave(true));

  return api;
})();
