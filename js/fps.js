'use strict';
/* =====================================================================
 *  First-person renderer (Three.js)
 *  Draws the same 2D simulation in 3D from the player's eyes.
 *  World mapping: 2D (x, y) -> 3D (x, z); height is 3D y. 40 px ≈ 1 m.
 * ===================================================================== */
const FPS = (() => {
  const api = { ready: false, frame() {}, overlay() {}, build() {} };
  if (typeof THREE === 'undefined') return api;

  const glCanvas = document.getElementById('gl');
  let renderer, scene, camera, composer, bloomPass;
  let world = null, builtFor = null;
  const playerMeshes = new Map();
  const beamMeshes = new Map();
  const lockLines = new Map();
  let pads = [], zone = null;
  let sparkGeo, sparkPos, sparkCol;
  const MAX_SPARKS = 3000;
  const puffPool = [], ringPool = [];
  let gun, gunMuzzle, gunGlow, gunOrb;
  let bobT = 0, deathT = 0, fovNow = 78, recoilKick = 0;
  const colorCache = new Map();
  const col = c => { let v = colorCache.get(c); if (!v) { v = new THREE.Color(c); colorCache.set(c, v); } return v; };
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
  beamGeo.rotateX(Math.PI / 2); // axis along +z so lookAt() aims it
  const ringGeo = new THREE.RingGeometry(0.86, 1, 48);
  ringGeo.rotateX(-Math.PI / 2);

  /* ---------- textures ---------- */
  function canvasTex(size, draw) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    draw(c.getContext('2d'), size);
    const t = new THREE.CanvasTexture(c);
    return t;
  }
  const floorTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#050816'; g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(80,140,255,0.16)'; g.lineWidth = 2;
    for (let i = 0; i <= 4; i++) { const p = i * s / 4; g.beginPath(); g.moveTo(p, 0); g.lineTo(p, s); g.moveTo(0, p); g.lineTo(s, p); g.stroke(); }
    g.strokeStyle = 'rgba(110,170,255,0.45)'; g.lineWidth = 3; g.strokeRect(0, 0, s, s);
    g.fillStyle = 'rgba(150,210,255,0.7)'; g.fillRect(0, 0, 5, 5);
  });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  const glowTex = canvasTex(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.2, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  const dotTex = canvasTex(32, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  const mirrorTex = canvasTex(128, (g, s) => {
    g.fillStyle = 'rgba(160,240,255,0.10)'; g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(220,252,255,0.55)'; g.lineWidth = 3;
    for (let k = -s; k < s * 2; k += 22) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k - s, s); g.stroke(); }
  });
  mirrorTex.wrapS = mirrorTex.wrapT = THREE.RepeatWrapping;
  const baseTex = canvasTex(128, (g, s) => {
    const gr = g.createLinearGradient(0, 0, s, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });

  const addMat = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });

  /* ---------- setup ---------- */
  function init() {
    try {
      renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, powerPreference: 'high-performance' });
    } catch (e) { return; }
    renderer.setClearColor(0x03040c);
    floorTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x03040c, 0.0008);
    camera = new THREE.PerspectiveCamera(78, 1, 1, 5000);
    camera.rotation.order = 'YXZ';
    scene.add(camera);
    scene.add(new THREE.HemisphereLight(0x7f9cff, 0x0a0c1c, 1.0));
    const sun = new THREE.DirectionalLight(0xffffff, 0.55);
    sun.position.set(0.4, 1, 0.25);
    scene.add(sun);
    composer = new THREE.EffectComposer(renderer);
    composer.addPass(new THREE.RenderPass(scene, camera));
    bloomPass = new THREE.UnrealBloomPass(new THREE.Vector2(512, 512), 1.0, 0.5, 0.2);
    composer.addPass(bloomPass);
    buildGun();
    buildParticles();
    resize();
    window.addEventListener('resize', resize);
    api.ready = true;
  }
  function resize() {
    const w = innerWidth, h = innerHeight, pr = Math.min(1.5, window.devicePixelRatio || 1);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function disposeTree(o) {
    o.traverse(n => {
      if (n.geometry && n.geometry !== beamGeo && n.geometry !== ringGeo) n.geometry.dispose();
      if (n.material) (Array.isArray(n.material) ? n.material : [n.material]).forEach(m => m.dispose());
    });
  }

  /* ---------- arena ---------- */
  function build() {
    if (!api.ready || !G.map) return;
    if (world) { scene.remove(world); disposeTree(world); }
    playerMeshes.clear(); beamMeshes.clear(); lockLines.clear();
    world = new THREE.Group();
    scene.add(world);
    builtFor = G.matchId;
    const m = G.map;

    floorTex.repeat.set(m.W / 160, m.H / 160);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(m.W, m.H), new THREE.MeshBasicMaterial({ map: floorTex }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(m.W / 2, 0, m.H / 2);
    world.add(floor);

    if (G.cfg.mode !== 'ffa') {
      [[0, 200, 1], [1, m.W - 200, -1]].forEach(([team, cx, dir]) => {
        const mat = new THREE.MeshBasicMaterial({ map: baseTex, color: TEAM_COLORS[team], transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false });
        const base = new THREE.Mesh(new THREE.PlaneGeometry(320, m.H - 80), mat);
        base.rotation.x = -Math.PI / 2;
        if (dir < 0) base.rotation.z = Math.PI;
        base.position.set(cx, 0.6, m.H / 2);
        world.add(base);
      });
    }

    const wallMat = new THREE.MeshLambertMaterial({ color: 0x151f4a });
    const borderMat = new THREE.MeshLambertMaterial({ color: 0x0b1230 });
    const trimMat = new THREE.MeshBasicMaterial({ color: 0x5b86ff });
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x5b86ff });
    const mirrorEdge = new THREE.LineBasicMaterial({ color: 0xe0fdff });
    const mirrorTrim = new THREE.MeshBasicMaterial({ color: 0x8fe6ff });
    for (const w of m.walls) {
      const H = w.border ? V3.BORDER_H : V3.WALL_H;
      const geo = new THREE.BoxGeometry(w.w, H, w.h);
      const cx = w.x + w.w / 2, cz = w.y + w.h / 2;
      if (w.mirror) {
        const tex = mirrorTex.clone(); tex.needsUpdate = true;
        tex.repeat.set(Math.max(w.w, w.h) / 60, H / 60);
        const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0x5fb8d8, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.FrontSide, blending: THREE.AdditiveBlending });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(cx, H / 2, cz);
        world.add(mesh);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), mirrorEdge);
        edges.position.copy(mesh.position);
        world.add(edges);
        addTrim(w, 3, mirrorTrim);
      } else {
        const mesh = new THREE.Mesh(geo, w.border ? borderMat : wallMat);
        mesh.position.set(cx, H / 2, cz);
        world.add(mesh);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
        edges.position.copy(mesh.position);
        world.add(edges);
        if (!w.border) { addTrim(w, H - 14, trimMat); addTrim(w, 5, trimMat); }
        else addTrim(w, 8, trimMat);
      }
    }

    // power-up pads
    pads = G.pads.map(pad => {
      const g = new THREE.Group();
      g.position.set(pad.x, 0, pad.y);
      const baseMat = addMat(0xffffff, 0.35);
      const base = new THREE.Mesh(ringGeo, baseMat);
      base.scale.setScalar(26); base.position.y = 0.8;
      const gemMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(11), gemMat);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6 }));
      halo.scale.setScalar(80);
      g.add(base, gem, halo);
      world.add(g);
      return { pad, g, gem, gemMat, halo, baseMat };
    });

    zone = null;
    if (G.cfg.mode === 'zone') {
      const z = m.zone;
      const ringMat = addMat(0xffffff, 0.8);
      const r = new THREE.Mesh(new THREE.RingGeometry(z.r - 5, z.r, 96), ringMat);
      r.rotation.x = -Math.PI / 2; r.position.set(z.x, 1, z.y);
      const wallMat2 = addMat(0xffffff, 0.07);
      wallMat2.side = THREE.DoubleSide;
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(z.r, z.r, 110, 64, 1, true), wallMat2);
      cyl.position.set(z.x, 55, z.y);
      world.add(r, cyl);
      zone = { ringMat, wallMat: wallMat2 };
    }
  }
  function addTrim(w, y, mat) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(w.w + 1.5, 2.5, w.h + 1.5), mat);
    t.position.set(w.x + w.w / 2, y, w.y + w.h / 2);
    world.add(t);
  }

  /* ---------- operators ---------- */
  function makePlayerMesh(p) {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshLambertMaterial({ color: 0x3a4680, emissive: 0x000000 });
    const glowMat = new THREE.MeshBasicMaterial({ color: col(p.color).clone() });
    const bodyH = V3.BODY_TOP - 3;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 0.82, p.r * 0.95, bodyH, 20), bodyMat);
    body.position.y = bodyH / 2;
    g.add(body);
    for (const y of [16, 30, 44]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 0.9 + 0.8, p.r * 0.9 + 0.8, 4, 24, 1, true), glowMat);
      band.position.y = y; g.add(band);
    }
    const chest = new THREE.Mesh(new THREE.BoxGeometry(4, 10, 12), glowMat);
    chest.position.set(p.r * 0.8, 32, 0); g.add(chest);
    const shoulders = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 0.95, p.r * 0.82, 5, 20), bodyMat);
    shoulders.position.y = bodyH; g.add(shoulders);
    const head = new THREE.Mesh(new THREE.SphereGeometry(V3.HEAD_R, 20, 14), glowMat);
    head.position.y = V3.HEAD_Z; g.add(head);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: col(p.color), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5 }));
    halo.scale.setScalar(48); halo.position.y = V3.HEAD_Z; g.add(halo);
    const aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: col(p.color), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.22 }));
    aura.scale.set(70, 110, 1); aura.position.y = 36; g.add(aura);
    const gunMesh = new THREE.Mesh(new THREE.BoxGeometry(24, 5, 5), bodyMat);
    gunMesh.position.set(p.r + 4, V3.GUN_Z, 6); g.add(gunMesh);
    const gunTip = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 3), glowMat);
    gunTip.position.set(p.r + 17, V3.GUN_Z, 6); g.add(gunTip);
    const shieldMat = addMat(0x7cf8ff, 0.14);
    const shield = new THREE.Mesh(new THREE.SphereGeometry(p.r + 14, 20, 14), shieldMat);
    shield.position.y = 40; g.add(shield);
    const orb = new THREE.Mesh(new THREE.SphereGeometry(4, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    orb.position.set(p.r + 20, V3.GUN_Z, 6); g.add(orb);
    world.add(g);
    return { g, bodyMat, glowMat, shield, shieldMat, orb, halo, color: p.color };
  }

  function syncPlayers() {
    const h = G.human;
    for (const [p, m] of playerMeshes) {
      if (!G.players.includes(p)) { world.remove(m.g); disposeTree(m.g); playerMeshes.delete(p); }
    }
    for (const p of G.players) {
      if (p === h) continue;
      let m = playerMeshes.get(p);
      if (!m) { m = makePlayerMesh(p); playerMeshes.set(p, m); }
      const blink = p.spawnProt > 0 && Math.floor(G.time * 12) % 2 === 0;
      m.g.visible = p.alive && !blink;
      if (!m.g.visible) continue;
      m.g.position.set(p.x, p.z, p.y);
      m.g.rotation.y = -p.angle;
      const f = p.hurtFlash;
      m.bodyMat.emissive.setRGB(f * 0.8, f * 0.8, f * 0.8);
      m.glowMat.color.copy(col(p.color)).lerp(col('#ffffff'), f * 0.8);
      if (p.hp < p.maxHp * 0.35) m.glowMat.color.multiplyScalar(0.55 + 0.45 * Math.abs(Math.sin(G.time * 10)));
      m.shield.visible = p.overshield > 0;
      m.orb.visible = p.charging;
      if (p.charging) m.orb.scale.setScalar(0.4 + p.charge * 1.3);
    }
  }

  /* ---------- first-person weapon ---------- */
  function buildGun() {
    gun = new THREE.Group();
    const dark = new THREE.MeshLambertMaterial({ color: 0x222c55 });
    const darker = new THREE.MeshLambertMaterial({ color: 0x121832 });
    gunGlow = new THREE.MeshBasicMaterial({ color: 0x27e8ff });
    const part = (geo, mat, x, y, z, rx = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.x = rx; gun.add(m); return m; };
    part(new THREE.BoxGeometry(3.2, 3.4, 13), dark, 0, 0, -5);
    part(new THREE.BoxGeometry(2.6, 5.5, 2.8), darker, 0, -3.8, -0.5, 0.3);
    part(new THREE.BoxGeometry(2.2, 1.2, 9), darker, 0, 2.2, -6);
    const barrel = part(new THREE.CylinderGeometry(0.9, 1.1, 8, 14), darker, 0, 0.3, -14);
    barrel.rotation.x = Math.PI / 2;
    part(new THREE.BoxGeometry(0.5, 0.7, 11), gunGlow, 1.7, 0.5, -5);
    part(new THREE.BoxGeometry(0.5, 0.7, 11), gunGlow, -1.7, 0.5, -5);
    part(new THREE.BoxGeometry(1.4, 0.5, 6), gunGlow, 0, 2.9, -6);
    const muzzleRing = part(new THREE.TorusGeometry(1.3, 0.35, 8, 20), gunGlow, 0, 0.3, -18);
    muzzleRing.rotation.x = 0;
    gunOrb = part(new THREE.SphereGeometry(1.2, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }), 0, 0.3, -19);
    gunMuzzle = new THREE.Object3D();
    gunMuzzle.position.set(0, 0.3, -19);
    gun.add(gunMuzzle);
    gun.scale.setScalar(0.46);
    gun.position.set(4.2, -4.3, -2.4);
    camera.add(gun);
  }

  function animateGun(h, dt) {
    const surv = isSurvival();
    const speed = Math.min(1, Math.hypot(h.vx, h.vy) / CFG.SPEED);
    const bx = Math.cos(bobT) * 0.35 * speed, by = Math.abs(Math.sin(bobT)) * 0.45 * speed;
    let reloadTilt = 0;
    if (surv && h.reloadT > 0) {
      const f = 1 - h.reloadT / SURV.PLAYER_RELOAD;
      reloadTilt = Math.sin(f * Math.PI) * 0.9;
    }
    gun.position.set(4.2 + bx, -4.3 - by - reloadTilt * 2.2, -2.4 + h.recoil * 1.2);
    gun.rotation.set(h.recoil * 0.12 - reloadTilt * 0.6, reloadTilt * 0.4, reloadTilt * 0.3);
    let c = col(h.color);
    if (h.overheated) c = col('#ff2d6f');
    else if (surv && h.reloadT > 0) c = col('#ffb627');
    gunGlow.color.copy(c);
    if (!surv && h.heat > 60 && !h.overheated) gunGlow.color.lerp(col('#ffb627'), (h.heat - 60) / 40);
    gunOrb.visible = h.charging || h.recoil > 0.6;
    gunOrb.scale.setScalar(h.charging ? 0.6 + h.charge * 1.8 : 1.4 * h.recoil);
    gun.visible = h.alive;
  }

  /* ---------- beams & particles ---------- */
  function syncBeams() {
    for (const [b, e] of beamMeshes) {
      if (!G.beams.includes(b)) {
        e.meshes.forEach(m => world.remove(m));
        e.outer.dispose(); e.core.dispose();
        beamMeshes.delete(b);
      }
    }
    for (const b of G.beams) {
      let e = beamMeshes.get(b);
      if (!e) e = addBeam(b);
      const a = b.life / b.max;
      e.outer.opacity = 0.75 * a;
      e.core.opacity = a;
    }
  }
  function addBeam(b) {
    const outer = addMat(b.color, 0.75), core = addMat(0xffffff, 1);
    const meshes = [];
    b.segs.forEach((s, i) => {
      const a = new THREE.Vector3(s[0], s[4] == null ? 40 : s[4], s[1]);
      const e = new THREE.Vector3(s[2], s[5] == null ? 40 : s[5], s[3]);
      if (i === 0 && b.shooter === G.human) gunMuzzle.getWorldPosition(a);
      const len = a.distanceTo(e);
      if (len < 1) return;
      for (const [mat, w] of [[outer, b.width * 0.75], [core, b.width * 0.28]]) {
        const m = new THREE.Mesh(beamGeo, mat);
        m.position.copy(a).add(e).multiplyScalar(0.5);
        m.lookAt(e);
        m.scale.set(w, w, len);
        world.add(m); meshes.push(m);
      }
    });
    const entry = { meshes, outer, core };
    beamMeshes.set(b, entry);
    return entry;
  }

  function buildParticles() {
    sparkGeo = new THREE.BufferGeometry();
    sparkPos = new Float32Array(MAX_SPARKS * 3);
    sparkCol = new Float32Array(MAX_SPARKS * 3);
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));
    const mat = new THREE.PointsMaterial({ size: 4, map: dotTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const pts = new THREE.Points(sparkGeo, mat);
    pts.frustumCulled = false;
    scene.add(pts);
  }
  function pooled(pool, make, i) {
    if (!pool[i]) { pool[i] = make(); scene.add(pool[i]); }
    pool[i].visible = true;
    return pool[i];
  }
  function syncParticles() {
    let n = 0, pi = 0, ri = 0;
    for (const q of G.parts) {
      const a = q.life / q.max;
      if (q.k === 's' && n < MAX_SPARKS) {
        sparkPos[n * 3] = q.x; sparkPos[n * 3 + 1] = q.z == null ? 40 : q.z; sparkPos[n * 3 + 2] = q.y;
        const c = col(q.color);
        sparkCol[n * 3] = c.r * a; sparkCol[n * 3 + 1] = c.g * a; sparkCol[n * 3 + 2] = c.b * a;
        n++;
      } else if (q.k === 'g' && pi < 80) {
        const s = pooled(puffPool, () => new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })), pi++);
        s.material.color.copy(col(q.color));
        s.material.opacity = a;
        s.position.set(q.x, q.z == null ? 40 : q.z, q.y);
        s.scale.setScalar(q.size * (1.5 - a * 0.5) * 1.4);
      } else if (q.k === 'r' && ri < 40) {
        const r = pooled(ringPool, () => new THREE.Mesh(ringGeo, addMat(0xffffff, 1)), ri++);
        r.material.color.copy(col(q.color));
        r.material.opacity = a;
        r.position.set(q.x, q.z == null ? 24 : q.z, q.y);
        r.scale.setScalar(Math.max(1, q.radius * (1 - a * a * 0.8)));
      }
    }
    for (let i = pi; i < puffPool.length; i++) puffPool[i].visible = false;
    for (let i = ri; i < ringPool.length; i++) ringPool[i].visible = false;
    sparkGeo.setDrawRange(0, n);
    sparkGeo.attributes.position.needsUpdate = true;
    sparkGeo.attributes.color.needsUpdate = true;
  }

  function syncPads() {
    for (const e of pads) {
      const P = POWERS[e.pad.type];
      e.gem.visible = e.halo.visible = e.pad.active;
      e.gemMat.color.copy(col(P.color));
      e.halo.material.color.copy(col(P.color));
      e.baseMat.color.copy(col(e.pad.active ? P.color : '#445070'));
      e.gem.position.y = 36 + Math.sin(e.pad.bob) * 4;
      e.gem.rotation.y = e.pad.bob * 0.6;
      e.halo.position.y = e.gem.position.y;
    }
    if (zone) {
      const c = G.zoneContested ? '#ffb627' : G.zoneOwner >= 0 ? TEAM_COLORS[G.zoneOwner] : '#ffffff';
      zone.ringMat.color.copy(col(c));
      zone.wallMat.color.copy(col(c));
      zone.wallMat.opacity = 0.05 + 0.03 * Math.sin(G.time * 3);
    }
  }

  // Lone Wolf: aimbot lock-on beams you can see coming
  function syncLockLines() {
    const h = G.human;
    for (const [b, m] of lockLines) if (!G.players.includes(b)) { world.remove(m); m.material.dispose(); lockLines.delete(b); }
    if (!isSurvival()) return;
    for (const b of G.players) {
      if (!b.isBot) continue;
      let m = lockLines.get(b);
      const on = b.alive && h.alive && b.ai.lock > 0 && b.reloadT <= 0 && b.ai.target === h;
      if (!m) { m = new THREE.Mesh(beamGeo, addMat(0xff2d6f, 0.5)); world.add(m); lockLines.set(b, m); }
      m.visible = on;
      if (!on) continue;
      const f = Math.min(1, b.ai.lock / SURV.BOT_LOCK);
      tmp.set(b.x + Math.cos(b.angle) * (b.r + 18), V3.GUN_Z + b.z, b.y + Math.sin(b.angle) * (b.r + 18));
      // stop short of you so the line reads as "coming at you" instead of cutting through the view
      const dd = Math.max(1, Math.hypot(b.x - h.x, b.y - h.y)), stop = Math.min(90, dd * 0.5);
      tmp2.set(h.x + (b.x - h.x) / dd * stop, 36 + h.z, h.y + (b.y - h.y) / dd * stop);
      const len = tmp.distanceTo(tmp2);
      m.position.copy(tmp).add(tmp2).multiplyScalar(0.5);
      m.lookAt(tmp2);
      m.scale.set(0.3 + f * 0.4, 0.3 + f * 0.4, len);
      m.material.color.copy(col(f >= 1 ? '#ffffff' : '#ff2d6f'));
      m.material.opacity = 0.25 + f * 0.6;
    }
  }

  /* ---------- per frame ---------- */
  function frame(dt) {
    if (!api.ready) return;
    const active = fpsActive();
    glCanvas.style.display = active ? 'block' : 'none';
    if (!active) return;
    if (builtFor !== G.matchId) build();
    const h = G.human;

    // camera
    const speed = Math.min(1, Math.hypot(h.vx, h.vy) / CFG.SPEED);
    bobT += dt * (4 + speed * 8);
    let eye = V3.EYE + h.z + (h.z > 0 ? 0 : Math.sin(bobT * 2) * 1.1 * speed), roll = 0;
    if (!h.alive) {
      deathT += dt;
      const f = Math.min(1, deathT * 2.2);
      eye = V3.EYE + (12 - V3.EYE) * f; roll = 0.55 * f;
    } else deathT = 0;
    recoilKick = Math.max(recoilKick * (1 - dt * 14), h.recoil * 0.025);
    const sh = G.cam.shake * 0.25;
    camera.position.set(h.x + (sh ? rand(-sh, sh) : 0), eye + (sh ? rand(-sh, sh) : 0), h.y);
    camera.rotation.set(clamp(h.pitch + recoilKick, -V3.PITCH_MAX, V3.PITCH_MAX), -h.angle - Math.PI / 2, roll);
    const targetFov = 78 + (h.dashT > 0 ? 12 : 0) + (h.power.haste > 0 ? 4 : 0) - (h.charging ? h.charge * 6 : 0);
    fovNow += (targetFov - fovNow) * Math.min(1, dt * 12);
    if (Math.abs(camera.fov - fovNow) > 0.05) { camera.fov = fovNow; camera.updateProjectionMatrix(); }

    animateGun(h, dt);
    syncPlayers();
    syncPads();
    syncBeams();
    syncParticles();
    syncLockLines();

    if (G.settings.bloom) composer.render();
    else renderer.render(scene, camera);
  }

  /* ---------- 2D overlay: name tags, damage numbers, lock warnings ---------- */
  function project(x, z, y, VW, VH) {
    tmp.set(x, z, y).project(camera);
    if (tmp.z > 1 || tmp.z < -1) return null;
    return { x: (tmp.x + 1) / 2 * VW, y: (1 - tmp.y) / 2 * VH };
  }
  function inFront(h, x, y) { return (x - h.x) * Math.cos(h.angle) + (y - h.y) * Math.sin(h.angle) > 0; }

  function overlay(ctx, VW, VH) {
    if (!api.ready || builtFor !== G.matchId) return;
    const h = G.human;
    const surv = isSurvival();
    ctx.textAlign = 'center';
    for (const p of G.players) {
      if (p === h || !p.alive || !inFront(h, p.x, p.y)) continue;
      const enemy = isEnemy(h, p);
      if (enemy && segBlocked(h.x, h.y, p.x, p.y, 0)) continue;
      const s = project(p.x, V3.HEAD_Z + 16 + p.z, p.y, VW, VH);
      if (!s) continue;
      const d = Math.hypot(p.x - h.x, p.y - h.y);
      const k = clamp(1.4 - d / 1400, 0.55, 1.1);
      ctx.globalAlpha = enemy ? 1 : 0.8;
      ctx.font = `700 ${Math.round(13 * k)}px Rajdhani, sans-serif`;
      ctx.fillStyle = p.color;
      ctx.fillText(p.name, s.x, s.y - 10 * k);
      const bw = (p.maxHp > 100 ? 52 : 40) * k, hp = clamp(p.hp / p.maxHp, 0, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(s.x - bw / 2, s.y - 4 * k, bw, 4 * k);
      ctx.fillStyle = hp < 0.35 ? '#ff2d6f' : p.color; ctx.fillRect(s.x - bw / 2, s.y - 4 * k, bw * hp, 4 * k);
      if (p.overshield > 0) { ctx.fillStyle = '#7cf8ff'; ctx.fillRect(s.x - bw / 2, s.y - 8 * k, bw * p.overshield / CFG.OVERSHIELD, 2); }
      if (surv && p.reloadT > 0) {
        ctx.font = `700 ${Math.round(11 * k)}px Rajdhani, sans-serif`;
        ctx.fillStyle = '#ffb627';
        ctx.fillText('RELOADING ' + p.reloadT.toFixed(1), s.x, s.y - 26 * k);
      }
    }
    ctx.globalAlpha = 1;

    // damage numbers
    for (const t of G.texts) {
      if (!inFront(h, t.x, t.y)) continue;
      const s = project(t.x, V3.HEAD_Z + 26 + (1 - t.life / t.max) * 24, t.y, VW, VH);
      if (!s) continue;
      ctx.globalAlpha = clamp(t.life / t.max * 1.5, 0, 1);
      ctx.font = `700 ${t.size}px Orbitron, sans-serif`;
      ctx.fillStyle = t.color; ctx.fillText(t.text, s.x, s.y);
    }
    ctx.globalAlpha = 1;

    // lock-on warnings: arcs around the crosshair pointing at bots aiming at you
    if (surv && h.alive) {
      let locked = 0, firing = false;
      for (const b of G.players) {
        if (!b.isBot || !b.alive || !(b.ai.lock > 0) || b.reloadT > 0 || b.ai.target !== h) continue;
        locked++;
        const f = Math.min(1, b.ai.lock / SURV.BOT_LOCK);
        if (f >= 1) firing = true;
        const rel = Math.atan2(b.y - h.y, b.x - h.x) - h.angle - Math.PI / 2;
        ctx.save(); ctx.translate(VW / 2, VH / 2); ctx.rotate(rel);
        ctx.strokeStyle = f >= 1 ? '#ffffff' : '#ff2d6f';
        ctx.globalAlpha = 0.35 + f * 0.65;
        ctx.lineWidth = 3 + f * 3;
        ctx.beginPath(); ctx.arc(0, 0, 130, -Math.PI / 2 - 0.22, -Math.PI / 2 + 0.22); ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath(); ctx.moveTo(-9, -142); ctx.lineTo(9, -142); ctx.lineTo(0, -156); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      if (locked) {
        ctx.globalAlpha = firing ? 1 : 0.6 + 0.4 * Math.abs(Math.sin(G.time * 12));
        ctx.font = '700 13px Orbitron, sans-serif';
        ctx.fillStyle = firing ? '#ffffff' : '#ff2d6f';
        ctx.fillText(firing ? '⚠ INCOMING FIRE' : `⚠ LOCK-ON ×${locked}`, VW / 2, VH / 2 + 180);
        ctx.globalAlpha = 1;
      }
    }
  }

  init();
  api.frame = frame;
  api.overlay = overlay;
  api.build = build;
  return api;
})();
