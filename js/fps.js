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
  let renderer, scene, camera, composer, bloomPass, hemi, sun;
  let world = null, builtFor = null;
  const playerMeshes = new Map();
  const beamMeshes = new Map();
  const lockLines = new Map();
  let pads = [], zone = null;
  let sparkGeo, sparkPos, sparkCol;
  const MAX_SPARKS = 3000;
  const puffPool = [], ringPool = [];
  let gun, gunMuzzle, gunGlow, gunOrb;
  let deathT = 0, fovNow = 78, recoilKick = 0;
  // first-person walk feel: footstep phase, smoothed bob amount, strafe lean, landing dip, gun sway when turning
  const walk = { phase: 0, amt: 0, lean: 0, landT: 9, landAmp: 0, prevZ: 0, prevVz: 0, yaw: 0, pitch: 0, swayX: 0, swayY: 0, init: false };
  const STEP_LEN = 78;   // px per footstep (about 2 m)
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
    hemi = new THREE.HemisphereLight(0x7f9cff, 0x0a0c1c, 1.0);
    scene.add(hemi);
    sun = new THREE.DirectionalLight(0xffffff, 0.55);
    sun.position.set(0.4, 1, 0.25);
    scene.add(sun);
    // the glow (bloom) is optional: if its add-on scripts didn't load, render without it
    if (THREE.EffectComposer && THREE.RenderPass && THREE.UnrealBloomPass) {
      try {
        composer = new THREE.EffectComposer(renderer);
        composer.addPass(new THREE.RenderPass(scene, camera));
        bloomPass = new THREE.UnrealBloomPass(new THREE.Vector2(512, 512), 1.0, 0.5, 0.2);
        // the glow is soft anyway, so blur it at half resolution: looks the same, costs about a quarter as much
        const bloomSize = bloomPass.setSize.bind(bloomPass);
        bloomPass.setSize = (w, h) => bloomSize(Math.max(2, Math.round(w / 2)), Math.max(2, Math.round(h / 2)));
        composer.addPass(bloomPass);
      } catch (e) { composer = null; bloomPass = null; }
    }
    buildGun();
    buildParticles();
    resize();
    window.addEventListener('resize', resize);
    api.ready = true;
  }
  /* Auto quality: if the frame rate drops, render at a lower resolution (down to 60%), and as a last resort
     switch the glow off for this session, so turning and aiming stay smooth. */
  const perf = { acc: 0, n: 0, scale: 1, maxScale: 1, cool: 2, upAt: -1, slow: 0, noBloom: false };
  const MIN_SCALE = 0.6;
  function adaptQuality(dt) {
    if (G.state !== 'playing' || document.hidden) { perf.acc = perf.n = 0; return; }
    perf.acc += dt; perf.n++; perf.cool -= dt;
    if (perf.acc < 1) return;
    const fps = perf.n / perf.acc;
    perf.acc = perf.n = 0;
    if (fps < 50) {
      // going up made it worse: stay below that level from now on
      if (perf.upAt >= 0 && perf.cool > -3) perf.maxScale = Math.min(perf.maxScale, perf.upAt - 0.1);
      perf.upAt = -1;
      if (perf.scale > MIN_SCALE + 0.001) { perf.scale = Math.max(MIN_SCALE, perf.scale - 0.15); resize(); perf.cool = 3; }
      else if (++perf.slow >= 3 && !perf.noBloom && G.settings.bloom && composer) { perf.noBloom = true; G.emit('perf', 'bloom-off'); }
    } else {
      perf.slow = 0;
      if (fps >= 57 && perf.cool <= 0 && perf.scale < perf.maxScale - 0.001) {
        perf.scale = Math.min(perf.maxScale, perf.scale + 0.1); perf.upAt = perf.scale; resize(); perf.cool = 4;
      }
    }
  }
  const useBloom = () => G.settings.bloom && composer && !perf.noBloom;
  api.resetGlow = () => { perf.noBloom = false; perf.slow = 0; };
  api.quality = () => ({ scale: perf.scale, maxScale: perf.maxScale, bloom: !!useBloom(), bloomRes: bloomPass ? bloomPass.renderTargetBright.width : 0, screenRes: renderer.domElement.width });

  function resize() {
    const w = innerWidth, h = innerHeight, pr = Math.min(1.5, window.devicePixelRatio || 1) * perf.scale;
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    if (composer) { composer.setPixelRatio(pr); composer.setSize(w, h); }
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function disposeTree(o) {
    o.traverse(n => {
      if (n.geometry && n.geometry !== beamGeo && n.geometry !== ringGeo) n.geometry.dispose();
      if (n.material) (Array.isArray(n.material) ? n.material : [n.material]).forEach(m => { if (!m.userData.shared) m.dispose(); });
    });
  }

  /* ---------- arena themes (3D) ---------- */
  const themeTex = {};
  function cachedTex(key, size, draw, nearest) {
    if (themeTex[key]) return themeTex[key];
    const t = canvasTex(size, draw);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (nearest) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; }
    else t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return (themeTex[key] = t);
  }
  const speckle = (g, s, n, colors, seed) => {
    let r = seed;
    const R = () => ((r = (r * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) { g.fillStyle = colors[i % colors.length]; const k = 1 + R() * 3; g.fillRect(R() * s, R() * s, k, k); }
  };
  // returns { tex, size } where size is how many world px one texture tile covers
  function floorTexFor(style) {
    if (style === 'retro') return { size: 80, tex: cachedTex('f-retro', 32, (g) => {
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        g.fillStyle = (i + j) % 2 ? '#1f2a55' : '#172046'; g.fillRect(i * 16, j * 16, 16, 16);
        g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(i * 16, j * 16, 16, 2); g.fillRect(i * 16, j * 16, 2, 16);
      }
    }, true) };
    if (style === 'war') return { size: 320, tex: cachedTex('f-war', 256, (g, s) => {
      g.fillStyle = '#3a3020'; g.fillRect(0, 0, s, s);
      speckle(g, s, 1400, ['#2a2216', '#4a3e2a', '#30281b', '#55462e'], 7);
      g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(30, 0); g.lineTo(60, 80); g.lineTo(40, 150); g.lineTo(90, 256); g.moveTo(60, 80); g.lineTo(140, 110); g.stroke();
    }) };
    if (style === 'ice') return { size: 320, tex: cachedTex('f-ice', 256, (g, s) => {
      const gr = g.createLinearGradient(0, 0, s, s); gr.addColorStop(0, '#173a56'); gr.addColorStop(1, '#0f2a42');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
      g.strokeStyle = 'rgba(220,245,255,0.07)'; g.lineWidth = 10;
      for (let k = -s; k < s * 2; k += 60) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + s, s); g.stroke(); }
      g.strokeStyle = 'rgba(190,240,255,0.35)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(20, 60); g.lineTo(100, 96); g.lineTo(130, 80); g.lineTo(200, 170); g.moveTo(100, 96); g.lineTo(88, 190); g.stroke();
    }) };
    if (style === 'space') return { size: 80, tex: cachedTex('f-space', 128, (g, s) => {
      g.fillStyle = '#1a2030'; g.fillRect(0, 0, s, s);
      g.fillStyle = '#20283b'; g.fillRect(6, 6, s - 12, s - 12);
      g.strokeStyle = '#0d1018'; g.lineWidth = 4; g.strokeRect(2, 2, s - 4, s - 4);
      g.fillStyle = '#39445e'; for (const [x, y] of [[12, 12], [s - 12, 12], [12, s - 12], [s - 12, s - 12]]) { g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill(); }
    }) };
    floorTex.repeat.set(1, 1);
    return { size: 160, tex: floorTex };
  }
  const brickTex = () => cachedTex('w-brick', 32, (g) => {
    g.fillStyle = '#ab5236'; g.fillRect(0, 0, 32, 32);
    g.fillStyle = '#6e2c1c';
    for (let row = 0; row < 2; row++) { g.fillRect(0, row * 16, 32, 2); const off = row % 2 ? 0 : 16; g.fillRect(off, row * 16, 2, 16); }
    g.fillStyle = '#e07a52'; g.fillRect(2, 2, 12, 2); g.fillRect(20, 18, 10, 2);
  }, true);
  const crateTex = () => cachedTex('w-crate', 128, (g, s) => {
    g.fillStyle = '#9a6430'; g.fillRect(0, 0, s, s);
    g.strokeStyle = '#6a421c'; g.lineWidth = 4;
    for (let k = 1; k < 4; k++) { g.beginPath(); g.moveTo(0, k * s / 4); g.lineTo(s, k * s / 4); g.stroke(); }
    g.lineWidth = 12; g.beginPath(); g.moveTo(10, 10); g.lineTo(s - 10, s - 10); g.stroke();
    g.strokeStyle = '#4a2c12'; g.lineWidth = 10; g.strokeRect(5, 5, s - 10, s - 10);
  });
  const sandbagTex = () => cachedTex('w-bags', 128, (g, s) => {
    g.fillStyle = '#5e5034'; g.fillRect(0, 0, s, s);
    for (let row = 0; row < 4; row++) for (let k = row % 2 ? -32 : 0; k < s; k += 64) {
      g.fillStyle = '#a8926a'; g.strokeStyle = '#6a5838'; g.lineWidth = 3;
      g.beginPath(); g.ellipse(k + 32, row * 32 + 16, 30, 14, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    }
  });
  const concreteTex = () => cachedTex('w-concrete', 128, (g, s) => {
    g.fillStyle = '#767b83'; g.fillRect(0, 0, s, s);
    speckle(g, s, 500, ['#60656d', '#8a9098'], 11);
    g.strokeStyle = 'rgba(30,30,30,0.5)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(40, 0); g.lineTo(60, 50); g.lineTo(45, 90); g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(0, s - 8, s, 8);
  });
  const snowTex = () => cachedTex('w-snow', 128, (g, s) => {
    g.fillStyle = '#e6f6ff'; g.fillRect(0, 0, s, s);
    speckle(g, s, 300, ['#cde9f8', '#ffffff'], 5);
    g.fillStyle = 'rgba(120,180,220,0.25)'; g.fillRect(0, s * 0.55, s, 4);
  });
  const hullTex = () => cachedTex('w-hull', 128, (g, s) => {
    g.fillStyle = '#4a5367'; g.fillRect(0, 0, s, s);
    g.fillStyle = '#58627a'; g.fillRect(6, 6, s - 12, s - 12);
    g.strokeStyle = '#2a303d'; g.lineWidth = 4; g.strokeRect(2, 2, s - 4, s - 4);
    g.beginPath(); g.moveTo(s / 2, 6); g.lineTo(s / 2, s - 6); g.stroke();
    g.fillStyle = '#f2c230'; g.fillRect(12, 12, 8, 8);
  });
  const hazardTex = () => cachedTex('hazard', 64, (g, s) => {
    g.fillStyle = '#f2c230'; g.fillRect(0, 0, s, s);
    g.strokeStyle = '#151515'; g.lineWidth = 12;
    for (let k = -s; k < s * 2; k += 32) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + s, s); g.stroke(); }
  });
  const shaftTex = () => cachedTex('shaft', 64, (g, s) => {
    const gr = g.createLinearGradient(0, 0, 0, s);
    gr.addColorStop(0, '#3a2c1a'); gr.addColorStop(0.35, '#120d07'); gr.addColorStop(1, '#000');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  const scanTex = () => cachedTex('scan', 32, (g, s) => {
    g.fillStyle = 'rgba(80,220,255,0.15)'; g.fillRect(0, 0, s, s);
    g.fillStyle = 'rgba(180,245,255,0.6)'; for (let y = 0; y < s; y += 8) g.fillRect(0, y, s, 2);
  });

  // BoxGeometry UVs scaled to world size, so a texture keeps its size on every face
  function worldUV(geo, w, h, d, T) {
    const uv = geo.attributes.uv;
    const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) {
      const k = f * 4 + i;
      uv.setXY(k, uv.getX(k) * dims[f][0] / T, uv.getY(k) * dims[f][1] / T);
    }
    uv.needsUpdate = true;
    return geo;
  }
  // floor as 40 px tiles with the pits left out, so you can look down into them
  function floorGeometry(m, T) {
    if (!m.pits.length) {
      const g = new THREE.PlaneGeometry(m.W, m.H);
      g.rotateX(-Math.PI / 2); g.translate(m.W / 2, 0, m.H / 2);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * m.W / T, uv.getY(i) * m.H / T);
      return g;
    }
    const CS = 20, pos = [], uvs = [], idx = [];
    for (let y = 0; y < m.H; y += CS) for (let x = 0; x < m.W; x += CS) {
      if (m.pits.some(q => x + CS / 2 > q.x && x + CS / 2 < q.x + q.w && y + CS / 2 > q.y && y + CS / 2 < q.y + q.h)) continue;
      const v = pos.length / 3;
      pos.push(x, 0, y, x + CS, 0, y, x + CS, 0, y + CS, x, 0, y + CS);
      uvs.push(x / T, -y / T, (x + CS) / T, -y / T, (x + CS) / T, -(y + CS) / T, x / T, -(y + CS) / T);
      idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  const LIGHTS = {
    neon:  { sky: 0x7f9cff, ground: 0x0a0c1c, hemi: 1.0, sun: 0xffffff, sunI: 0.55 },
    retro: { sky: 0xffffff, ground: 0x404060, hemi: 0.95, sun: 0xffffff, sunI: 0.6 },
    war:   { sky: 0xffe2b0, ground: 0x2a2014, hemi: 0.75, sun: 0xffd7a0, sunI: 0.55 },
    ice:   { sky: 0xcfefff, ground: 0x10263a, hemi: 0.7, sun: 0xe8f8ff, sunI: 0.45 },
    space: { sky: 0x9fb0ff, ground: 0x080a14, hemi: 0.95, sun: 0xffffff, sunI: 0.6 },
  };
  /* MORNING (picked on the setup screen): a sunrise sky, bright light and a light haze instead of the night look.
     horizon/top: sky colours, fog: haze colour per arena style */
  const MORNING = {
    neon:  { top: 0x4f95ff, horizon: 0xffd2b0, fog: 0xc4d8f5, hemi: 1.25, sunI: 0.95 },
    retro: { top: 0x3f8cff, horizon: 0xffe0b8, fog: 0xc9e2ff, hemi: 1.1, sunI: 0.85 },
    war:   { top: 0x6aa6e8, horizon: 0xffc888, fog: 0xe6cfa4, hemi: 1.15, sunI: 0.9 },
    ice:   { top: 0x6fb8ff, horizon: 0xfff0dc, fog: 0xd6e8fa, hemi: 0.62, sunI: 0.5 },   // ice is bright already
    space: { top: 0x5a6cff, horizon: 0xffb8d8, fog: 0xc8c4f0, hemi: 1.2, sunI: 0.9 },
  };
  let stars = null, skyDome = null;
  function makeSkyDome() {
    const geo = new THREE.SphereGeometry(4200, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() } },
      vertexShader: 'varying float h; void main() { h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 horizon; varying float h; void main() { float k = pow(clamp(h, 0.0, 1.0), 0.55); gl_FragColor = vec4(mix(horizon, top, k), 1.0); }',
    });
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = -1;
    scene.add(m);
    return m;
  }
  function applyTheme(theme) {
    const L = LIGHTS[theme.style] || LIGHTS.neon;
    const morning = !!(G.cfg && G.cfg.timeOfDay === 'day'), M = MORNING[theme.style] || MORNING.neon;
    hemi.color.setHex(morning ? 0xffffff : L.sky); hemi.groundColor.setHex(morning ? 0x8a94b0 : L.ground); hemi.intensity = morning ? M.hemi : L.hemi;
    sun.color.setHex(morning ? 0xffe2b8 : L.sun); sun.intensity = morning ? M.sunI : L.sunI;
    scene.fog.color.setHex(morning ? M.fog : theme.fog); scene.fog.density = morning ? theme.fogDensity * 0.6 : theme.fogDensity;
    renderer.setClearColor(morning ? M.fog : theme.fog);
    if (bloomPass) { bloomPass.strength = morning ? theme.bloom * (theme.style === 'ice' ? 0.2 : 0.45) : theme.bloom; bloomPass.threshold = morning ? 0.95 : theme.bloomThreshold; }
    if (morning && !skyDome) skyDome = makeSkyDome();
    if (skyDome) {
      skyDome.visible = morning;
      skyDome.material.uniforms.top.value.setHex(M.top); skyDome.material.uniforms.horizon.value.setHex(M.horizon);
      skyDome.position.set(G.map.W / 2, 0, G.map.H / 2);
    }
    if (theme.style === 'space' && !stars) {
      const n = 1500, pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = 3500;
        const s = Math.sqrt(1 - u * u);
        pos[i * 3] = Math.cos(a) * s * r; pos[i * 3 + 1] = Math.abs(u) * r * 0.9 + 200; pos[i * 3 + 2] = Math.sin(a) * s * r;
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xdfe8ff, size: 2.2, sizeAttenuation: false, fog: false }));
      scene.add(stars);
    }
    if (stars) { stars.visible = theme.style === 'space' && !morning; stars.position.set(G.map.W / 2, 0, G.map.H / 2); }
  }

  /* ---------- arena ---------- */
  function build() {
    if (!api.ready || !G.map) return;
    if (world) { scene.remove(world); disposeTree(world); }
    playerMeshes.clear(); beamMeshes.clear(); lockLines.clear(); voidMeshes.clear(); slashMeshes.clear(); gravMeshes.clear();
    world = new THREE.Group();
    scene.add(world);
    builtFor = G.matchId;
    const m = G.map, style = m.theme.style;
    applyTheme(m.theme);

    const F = floorTexFor(style);
    const floorMat = style === 'neon' ? new THREE.MeshBasicMaterial({ map: F.tex }) : new THREE.MeshLambertMaterial({ map: F.tex });
    floorMat.userData.shared = false;
    world.add(new THREE.Mesh(floorGeometry(m, F.size), floorMat));

    if (G.cfg.mode !== 'ffa') {
      [[0, 200, 1], [1, m.W - 200, -1]].forEach(([team, cx, dir]) => {
        const mat = new THREE.MeshBasicMaterial({ map: baseTex, color: TEAM_COLORS[team], transparent: true, opacity: style === 'neon' ? 0.35 : 0.22, blending: THREE.AdditiveBlending, depthWrite: false });
        const base = new THREE.Mesh(new THREE.PlaneGeometry(320, m.H - 80), mat);
        base.rotation.x = -Math.PI / 2;
        if (dir < 0) base.rotation.z = Math.PI;
        base.position.set(cx, 0.6, m.H / 2);
        world.add(base);
      });
    }

    for (const w of m.walls) buildWall(w, style);
    for (const q of m.pits) buildPit(q);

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

  function addBox(w, H, mat, edgeColor) {
    const geo = new THREE.BoxGeometry(w.w, H, w.h);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(w.x + w.w / 2, H / 2, w.y + w.h / 2);
    world.add(mesh);
    if (edgeColor != null) {
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: edgeColor }));
      edges.position.copy(mesh.position);
      world.add(edges);
    }
    return geo;
  }
  function texMat(texture, T, w, H, opts = {}) {
    const t = texture.clone(); t.needsUpdate = true;
    return Object.assign(new THREE.MeshLambertMaterial({ map: t }), opts);
  }
  function buildWall(w, style) {
    const H = w.border ? V3.BORDER_H : style === 'retro' ? 120 : style === 'war' && w.kind === 's' ? 100 : style === 'war' && w.kind === 'c' ? 110 : V3.WALL_H;
    if (style === 'neon') return buildWallNeon(w, H);
    if (w.mirror) {
      if (style === 'retro') { addBox(w, H, new THREE.MeshLambertMaterial({ color: 0x29adff, emissive: 0x0b3a66 }), 0xffffff); return; }
      if (style === 'war') { const g = addBox(w, H, new THREE.MeshLambertMaterial({ color: 0xa9bccf, emissive: 0x1a2430 }), 0xdfeaf5); return g; }
      const mat = style === 'space'
        ? new THREE.MeshBasicMaterial({ map: scanTex(), color: 0x4fd8ff, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending })
        : new THREE.MeshBasicMaterial({ color: 0x7fdcff, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending });
      const geo = addBox(w, H, mat, style === 'space' ? 0xa9f0ff : 0xffffff);
      if (style === 'space') worldUV(geo, w.w, H, w.h, 40);
      return;
    }
    let T = 80, texture, edge = null;
    if (style === 'retro') { texture = w.border ? brickTex() : brickTex(); T = 40; }
    else if (style === 'war') { texture = w.kind === 'c' ? crateTex() : w.kind === 's' ? sandbagTex() : concreteTex(); T = w.kind === 'c' ? 110 : w.kind === 's' ? 100 : 160; }
    else if (style === 'ice') { texture = snowTex(); T = 160; edge = w.border ? null : 0xffffff; }
    else { texture = hullTex(); T = 80; }
    const mat = texMat(texture, T, w, H, w.border && style !== 'retro' ? { color: new THREE.Color(0x777777) } : {});
    if (w.border && style === 'retro') mat.color = new THREE.Color(0x8a6060);
    const geo = new THREE.BoxGeometry(w.w, H, w.h);
    worldUV(geo, w.w, H, w.h, T);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(w.x + w.w / 2, H / 2, w.y + w.h / 2);
    world.add(mesh);
    if (edge != null) { const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: edge })); e.position.copy(mesh.position); world.add(e); }
    if (style === 'space' && !w.border) addTrim(w, 6, new THREE.MeshBasicMaterial({ color: 0xf2c230 }));
  }
  function buildWallNeon(w, H) {
    const geo = new THREE.BoxGeometry(w.w, H, w.h);
    const cx = w.x + w.w / 2, cz = w.y + w.h / 2;
    if (w.mirror) {
      const tex = mirrorTex.clone(); tex.needsUpdate = true;
      tex.repeat.set(Math.max(w.w, w.h) / 60, H / 60);
      const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0x5fb8d8, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.FrontSide, blending: THREE.AdditiveBlending });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cx, H / 2, cz);
      world.add(mesh);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xe0fdff }));
      edges.position.copy(mesh.position);
      world.add(edges);
      addTrim(w, 3, new THREE.MeshBasicMaterial({ color: 0x8fe6ff }));
    } else {
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: w.border ? 0x0b1230 : 0x151f4a }));
      mesh.position.set(cx, H / 2, cz);
      world.add(mesh);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x5b86ff }));
      edges.position.copy(mesh.position);
      world.add(edges);
      const trimMat = new THREE.MeshBasicMaterial({ color: 0x5b86ff });
      if (!w.border) { addTrim(w, H - 14, trimMat); addTrim(w, 5, trimMat); }
      else addTrim(w, 8, trimMat);
    }
  }
  // a crater: dark shaft going down, hazard tape around the rim
  function buildPit(q) {
    const D = 420;
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(q.w, D, q.h), new THREE.MeshBasicMaterial({ map: shaftTex(), side: THREE.BackSide, fog: false }));
    shaft.position.set(q.x + q.w / 2, -D / 2, q.y + q.h / 2);
    world.add(shaft);
    const tape = hazardTex();
    const band = 10;
    for (const [x, y, w, h] of [[q.x - band, q.y - band, q.w + band * 2, band], [q.x - band, q.y + q.h, q.w + band * 2, band], [q.x - band, q.y, band, q.h], [q.x + q.w, q.y, band, q.h]]) {
      const t = tape.clone(); t.needsUpdate = true; t.repeat.set(Math.max(w, h) / 40, 1);
      if (h > w) t.rotation = Math.PI / 2;
      const g = new THREE.PlaneGeometry(w, h); g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: t, emissive: 0x332600 }));
      m.position.set(x + w / 2, 0.8, y + h / 2);
      world.add(m);
    }
  }
  function addTrim(w, y, mat) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(w.w + 1.5, 2.5, w.h + 1.5), mat);
    t.position.set(w.x + w.w / 2, y, w.y + w.h / 2);
    world.add(t);
  }

  /* ---------- operators: Roblox-style "noob" avatars ---------- */
  // Proportions fit the hitboxes: body cylinder to V3.BODY_TOP (62), head sphere at V3.HEAD_Z (69).
  const NOOB = { skin: 0xf5cd30, shirt: 0x0d69ac, pants: 0x4b974b };
  let faceTexture = null;
  function noobFace() {
    if (faceTexture) return faceTexture;
    // the cylinder's UVs wrap around the head; u = 0.25 faces forward (+x)
    faceTexture = canvasTex(256, (g, s) => {
      g.fillStyle = '#f5cd30'; g.fillRect(0, 0, s, s);
      const cx = s * 0.25, cy = s * 0.5;
      g.fillStyle = '#111';
      g.beginPath(); g.ellipse(cx - 16, cy - 16, 7, 13, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(cx + 16, cy - 16, 7, 13, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#111'; g.lineWidth = 7; g.lineCap = 'round';
      g.beginPath(); g.arc(cx, cy + 6, 26, 0.25 * Math.PI, 0.75 * Math.PI); g.stroke();
    });
    faceTexture.wrapS = THREE.RepeatWrapping;
    return faceTexture;
  }
  const noobMat = hex => new THREE.MeshToonMaterial({ color: hex, gradientMap: toonGrad, emissive: 0x000000 });
  // a limb that swings from its top: returns the pivot group
  function limb(parent, mat, w, h, d, px, py, pz, outline) {
    const pivot = new THREE.Group();
    pivot.position.set(px, py, pz);
    gunPart(pivot, box(w, h, d), mat, 0, -h / 2, 0, 0, outline);
    parent.add(pivot);
    return pivot;
  }

  function makePlayerMesh(p) {
    const g = new THREE.Group();
    const OL = 0.9;
    const skin = noobMat(NOOB.skin), shirt = noobMat(NOOB.shirt), pants = noobMat(NOOB.pants);
    const glowMat = new THREE.MeshBasicMaterial({ color: col(p.color).clone() });   // laser tag vest
    // legs (pivot at the hip)
    const legL = limb(g, pants, 8, 28, 9, 0, 28, -6.5, OL);
    const legR = limb(g, pants, 8, 28, 9, 0, 28, 6.5, OL);
    // torso
    gunPart(g, box(14, 32, 30), shirt, 0, 44, 0, 0, OL);
    // laser tag vest: chest plate, back plate, shoulder straps, belt
    gunPart(g, box(1.6, 15, 18), glowMat, 7.6, 46, 0, 0, 0);
    gunPart(g, box(1.6, 15, 18), glowMat, -7.6, 46, 0, 0, 0);
    gunPart(g, box(15.4, 3, 5), glowMat, 0, 59.2, 9, 0, 0);
    gunPart(g, box(15.4, 3, 5), glowMat, 0, 59.2, -9, 0, 0);
    gunPart(g, box(15.4, 3.2, 30.6), glowMat, 0, 30, 0, 0, 0);
    // arms (pivot at the shoulder), posed holding the gun forward
    const armR = limb(g, skin, 8, 27, 8, 0, 56, 19, OL);
    const armL = limb(g, skin, 8, 27, 8, 0, 56, -19, OL);
    // head: classic cylinder with the smiley face
    const headMat = new THREE.MeshToonMaterial({ map: noobFace(), gradientMap: toonGrad, emissive: 0x000000 });
    const headGeo = new THREE.CylinderGeometry(8.5, 8.5, 15, 24);
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.y = V3.HEAD_Z;
    const headOutline = new THREE.Mesh(headGeo, outlineMat);
    headOutline.scale.set(1.1, 1.08, 1.1);
    head.add(headOutline);
    g.add(head);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: col(p.color), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.35 }));
    halo.scale.setScalar(46); halo.position.y = V3.HEAD_Z; g.add(halo);
    const aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: col(p.color), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.16 }));
    aura.scale.set(70, 110, 1); aura.position.y = 36; g.add(aura);
    // cartoon gun in the hands, pointing forward (+x in the operator's frame)
    const gm = makeGunModel(p.weapon, p.color, 0.4, skinOf(p, p.weapon));
    const gs = p.weapon === 'pistol' ? 1.25 : p.weapon === 'minigun' ? 0.9 : 1.0;
    gm.group.scale.setScalar(gs);
    gm.group.rotation.y = -Math.PI / 2;
    gm.group.position.set(p.weapon === 'pistol' ? 26 : 28, 51, 8);   // grip in the right hand (rifle and crystal rifle alike)
    g.add(gm.group);
    const km = makeKnifeModel(p.color, 0.35, skinOf(p, 'knife'));
    km.group.scale.setScalar(skinOf(p, 'knife') === 'void' ? 0.95 : 1.35);
    km.group.rotation.y = -Math.PI / 2;
    km.group.position.set(27, 50, 9);
    km.group.visible = false;
    g.add(km.group);
    const shieldMat = addMat(0x7cf8ff, 0.14);
    const shield = new THREE.Mesh(new THREE.SphereGeometry(p.r + 18, 20, 14), shieldMat);
    shield.position.y = 40; g.add(shield);
    const orb = new THREE.Mesh(new THREE.SphereGeometry(4 / gs, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    orb.position.copy(gm.muzzle.position); gm.group.add(orb);
    world.add(g);
    return { g, skin, shirt, pants, headMat, glowMat, gunGlow: gm.glow, gunGroup: gm.group, gunFx: gm.spin ? gm : null, heatState: { spin: 0, heat: 0 }, knifeGroup: km.group, shield, shieldMat, orb, halo, aura, legL, legR, armL, armR, phase: Math.random() * 6, color: p.color };
  }

  const AIM_POSE = { r: [1.33, 0.42], l: [1.38, -1.05] };   // [lift forward, turn inward]
  function poseNoob(m, p, dt) {
    const speed = Math.hypot(p.vx || 0, p.vy || 0);
    // walk cycle follows the distance covered (one full stride = two steps per 150 px), easing in and out
    m.walk = (m.walk || 0) + (Math.min(1, speed / CFG.SPEED) - (m.walk || 0)) * Math.min(1, dt * 8);
    const moving = m.walk;
    m.phase += Math.min(speed, CFG.SPEED * 1.4) * dt * (Math.PI * 2 / 150);
    // legs swing the way the noob is moving (strafing, backpedalling), not only the way it faces
    if (speed > 20) {
      let rel = angDiff(p.angle, Math.atan2(p.vy, p.vx));
      if (rel > Math.PI / 2) rel -= Math.PI; else if (rel < -Math.PI / 2) rel += Math.PI;
      m.legYaw = (m.legYaw || 0) + angDiff(m.legYaw || 0, rel) * Math.min(1, dt * 10);
    }
    const legYaw = -(m.legYaw || 0);
    if (p.falling) {
      // flail on the way down
      const w = Math.sin(G.time * 22) * 0.5;
      m.armR.rotation.set(0, 0, 2.8 + w); m.armL.rotation.set(0, 0, 2.8 - w);
      m.legL.rotation.set(0, 0, 0.6 + w); m.legR.rotation.set(0, 0, -0.6 - w);
      return;
    }
    if (p.z > 0) {
      // jump pose
      m.legL.rotation.set(0, legYaw, 0.55); m.legR.rotation.set(0, legYaw, -0.35);
    } else {
      const swing = Math.sin(m.phase) * 0.7 * moving;
      m.legL.rotation.set(0, legYaw, swing); m.legR.rotation.set(0, legYaw, -swing);
      m.g.position.y += Math.abs(Math.sin(m.phase)) * 1.6 * moving;   // body rises a little with each step
    }
    const kick = p.recoil * 0.12;
    const knife = p.slot === 'knife';
    m.gunGroup.visible = !knife; m.knifeGroup.visible = knife;
    if (knife) {
      // slash with the right arm; the knife follows the hand
      const sw = p.swingT > 0 ? Math.sin((1 - p.swingT / 0.25) * Math.PI) : 0;
      // VOID KATANA draw: the arm pulls the blade back before the slash
      const wd = p.slashWindT > 0 ? Math.sin((1 - p.slashWindT / SKINS.void.slash.windup) * Math.PI / 2) : 0;
      m.armR.rotation.set(0, 0.2 - sw * 1.1 + wd * 1.1, 1.2 + sw * 0.3 - wd * 0.4);
      m.knifeGroup.rotation.set(0, -Math.PI / 2 - sw * 1.1 + wd * 1.2, wd * 0.5);
      m.knifeGroup.position.set(24 + sw * 6 - wd * 4, 50 - wd * 6, 12 - sw * 16 + wd * 12);
      m.armL.rotation.set(0, 0, Math.sin(m.phase) * 0.5 * Math.min(1, Math.hypot(p.vx || 0, p.vy || 0) / CFG.SPEED));
      return;
    }
    if (m.gunFx) animateMinigun(m.gunFx, m.heatState, p.recoil > 0.3, p.recoil, p.charging ? Math.max(0.02, p.charge) : 0, dt, G.time);
    m.armR.rotation.set(0, AIM_POSE.r[1], AIM_POSE.r[0] + kick);
    m.armL.rotation.set(0, AIM_POSE.l[1], AIM_POSE.l[0] + kick);
  }

  function syncPlayers(dt) {
    const h = G.human;
    for (const [p, m] of playerMeshes) {
      if (!G.players.includes(p)) { world.remove(m.g); disposeTree(m.g); playerMeshes.delete(p); }
    }
    const headGlow = G.settings.headGlow;
    for (const p of G.players) {
      if (p === h) continue;
      let m = playerMeshes.get(p);
      // rebuild the model if their gun or weapon skin changed (e.g. a player took over a bot mid-match)
      const look = p.weapon + '|' + skinOf(p, p.weapon) + '|' + skinOf(p, 'knife');
      if (m && m.look !== look) { world.remove(m.g); disposeTree(m.g); m = null; }
      if (!m) { m = makePlayerMesh(p); m.look = look; playerMeshes.set(p, m); }
      const blink = p.spawnProt > 0 && Math.floor(G.time * 12) % 2 === 0;
      m.g.visible = p.alive && !blink;
      if (!m.g.visible) continue;
      m.g.position.set(p.x, p.z, p.y);
      m.g.rotation.y = -p.angle;
      // pinned by GRAVITY CRUSH: squashed down, with a spinning purple ring at the feet
      const pinned = p.pinT > 0;
      m.g.scale.y = pinned ? 0.86 + 0.03 * Math.sin(G.time * 30) : 1;
      if (pinned && !m.pinRing) { m.pinRing = new THREE.Mesh(new THREE.TorusGeometry(26, 2.4, 8, 32), addMat(0xb06bff, 0.9)); m.pinRing.rotation.x = Math.PI / 2; m.pinRing.position.y = 3; m.g.add(m.pinRing); }
      if (m.pinRing) { m.pinRing.visible = pinned; m.pinRing.rotation.z += 0.15; }
      poseNoob(m, p, dt);
      const f = p.hurtFlash;
      for (const mat of [m.skin, m.shirt, m.pants]) mat.emissive.setRGB(f * 0.9, f * 0.9, f * 0.9);
      m.glowMat.color.copy(col(p.color)).lerp(col('#ffffff'), f * 0.8);
      if (p.hp < p.maxHp * 0.35) m.glowMat.color.multiplyScalar(0.55 + 0.45 * Math.abs(Math.sin(G.time * 10)));
      // head glow setting: team-coloured glowing head (easier headshots) or a plain noob head
      if (headGlow) m.headMat.emissive.copy(col(p.color)).multiplyScalar(0.22 + 0.08 * Math.sin(G.time * 4));
      else m.headMat.emissive.setRGB(f * 0.9, f * 0.9, f * 0.9);
      m.halo.visible = headGlow;
      m.gunGlow.color.copy(p.charging ? col('#ffffff') : col(p.color));
      m.shield.visible = p.overshield > 0;
      m.orb.visible = p.charging && !m.gunFx;   // a minigun shows 5 orbs at its barrels instead
      if (p.charging) m.orb.scale.setScalar(0.4 + p.charge * 1.3);
    }
  }

  /* ---------- cartoon guns (cel-shaded with black outlines) ---------- */
  const toonGrad = (() => {
    const t = new THREE.DataTexture(new Uint8Array([90, 170, 255]), 3, 1, THREE.LuminanceFormat);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
    return t;
  })();
  const sharedMats = {};
  const toon = hex => {
    if (!sharedMats[hex]) { sharedMats[hex] = new THREE.MeshToonMaterial({ color: hex, gradientMap: toonGrad }); sharedMats[hex].userData.shared = true; }
    return sharedMats[hex];
  };
  const outlineMat = new THREE.MeshBasicMaterial({ color: 0x05060a, side: THREE.BackSide });
  outlineMat.userData.shared = true;
  const WOOD = 0xb8692e, WOOD_DARK = 0x8a4a1c, METAL = 0x2b2f3a, METAL_LIGHT = 0x4a505e, BAKELITE = 0xc4511d, GRIP = 0x2a2420;

  // adds a part plus an outline shell that is a fixed thickness bigger on every side
  function gunPart(group, geo, mat, x, y, z, rx = 0, outline = 0.28) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.x = rx;
    group.add(m);
    if (outline) {
      const P = geo.parameters || {};
      const o = new THREE.Mesh(geo, outlineMat);
      if (P.width != null) o.scale.set((P.width + outline * 2) / P.width, (P.height + outline * 2) / P.height, (P.depth + outline * 2) / P.depth);
      else if (P.radiusTop != null) { const r = Math.max(P.radiusTop, P.radiusBottom); o.scale.set((r + outline) / r, (P.height + outline * 2) / P.height, (r + outline) / r); }
      else o.scale.setScalar(1.12);
      m.add(o);
    }
    return m;
  }
  const cyl = (r, len) => { const g = new THREE.CylinderGeometry(r, r, len, 12); g.rotateX(Math.PI / 2); g.parameters = { radiusTop: r, radiusBottom: r, height: len, width: r * 2, depth: len }; return g; };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

  // forward is -z. Returns { group, muzzle (Object3D at the barrel tip), glow (team-colour material) }
  /* ---------- VOID skins: black faceted metal with glowing purple edges (rifle, pistol and knife) ---------- */
  const VOID = { dark: 0x120e1a, plate: 0x241b33, edge: 0xb06bff, pale: 0xe2c8ff };
  // a stretched diamond (octahedron) pointing along its local +y, turned into place; used for spikes and blades
  function voidSpike(g, x, y, z, rx, rz, w, len, mat, outline, ry = 0) {
    const geo = new THREE.OctahedronGeometry(1, 0); geo.scale(w, len, w * 0.7);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    if (outline) { const o = new THREE.Mesh(geo, outlineMat); o.scale.setScalar(1 + outline / Math.max(0.6, w)); m.add(o); }
    g.add(m);
    return m;
  }
  function makeVoidGun(weapon, g, glow, muzzle, outline) {
    const dark = toon(VOID.dark), plate = toon(VOID.plate);
    const edge = new THREE.MeshBasicMaterial({ color: VOID.edge }), pale = new THREE.MeshBasicMaterial({ color: VOID.pale });
    if (weapon === 'pistol') {
      gunPart(g, box(2.3, 2.3, 12), dark, 0, 1.2, -4, 0, outline);                       // slide
      gunPart(g, box(1.6, 0.9, 10.5), plate, 0, 2.5, -4.3, 0, outline * 0.6);            // faceted top
      for (const sx of [-1, 1]) gunPart(g, box(0.2, 0.55, 9), edge, sx * 1.2, 1.3, -4.4, 0, 0); // glowing slot
      gunPart(g, box(2, 1.4, 9), plate, 0, -0.4, -3.4, 0, outline);                      // frame
      gunPart(g, box(2, 5.4, 2.8), dark, 0, -3.3, 0.7, 0.32, outline);                   // grip
      gunPart(g, box(0.25, 4.6, 0.3), edge, 0, -3.1, 2.15, 0.32, 0);                     // glowing grip edge
      gunPart(g, box(0.5, 0.45, 2.8), plate, 0, -1.7, -2.4, 0, outline * 0.6);           // trigger guard
      gunPart(g, box(0.45, 1.3, 0.45), plate, 0, -1.1, -1.4, 0.3, 0);                   // trigger
      voidSpike(g, 0, 1.2, -11.6, -Math.PI / 2, 0, 0.75, 2.2, pale, outline * 0.6);      // glowing muzzle spike
      voidSpike(g, 0, 3.4, -8, -1.1, 0, 0.35, 1.4, edge, outline * 0.5);                 // fin on the slide
      gunPart(g, box(0.3, 0.45, 6), glow, 0, -0.4, -4.5, 0, 0);                          // team-colour strip
      muzzle.position.set(0, 1.2, -13.8);
      return;
    }
    // rifle: "Void Requiem"
    gunPart(g, box(2.2, 3.4, 8.5), dark, 0, -0.9, 7.2, -0.12, outline);                  // stock
    voidSpike(g, 0, -2.6, 11.6, -2.45, 0, 0.6, 5.2, edge, outline);                      // curved blade fin sweeping down and back
    voidSpike(g, 0, 1.6, 11, -0.9, 0, 0.45, 3.2, edge, outline * 0.6);                   // upper fin
    gunPart(g, box(2.8, 3.4, 13), dark, 0, 0, -2, 0, outline);                           // receiver
    gunPart(g, box(2.2, 1, 11), plate, 0, 2.1, -2.2, 0, outline * 0.6);                  // top plate
    for (const sx of [-1, 1]) gunPart(g, box(0.2, 0.35, 11), edge, sx * 1.42, 1.45, -2.2, 0, 0); // glowing edges
    gunPart(g, box(1.8, 4, 2), dark, 0, -3, 1.8, 0.35, outline);                         // grip
    gunPart(g, box(0.45, 1.3, 0.45), plate, 0, -2, -0.4, 0.3, 0);                       // trigger
    for (let i = 0; i < 3; i++) gunPart(g, box(1.8, 2.5, 2.3), i === 2 ? plate : dark, 0, -2.7 - i * 2.05, -4.3 - i * 0.95, 0.25 + i * 0.2, outline); // curved magazine
    gunPart(g, box(0.25, 6.4, 0.3), edge, 0, -4.6, -6.2, 0.45, 0);                      // glowing magazine edge
    // the void eye: a glowing ring around a black core with a bright star, on both sides
    for (const sx of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.32, 8, 28), edge); ring.rotation.y = Math.PI / 2; ring.position.set(sx * 1.55, 0.2, -2); g.add(ring);
      const core = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 0.3, 24), new THREE.MeshBasicMaterial({ color: 0x050308 })); core.rotation.z = Math.PI / 2; core.position.set(sx * 1.5, 0.2, -2); g.add(core);
      voidSpike(g, sx * 1.75, 0.2, -2, 0, 0, 0.35, 0.9, pale, 0);
      voidSpike(g, sx * 1.75, 0.2, -2, Math.PI / 2, 0, 0.3, 0.7, pale, 0);
    }
    gunPart(g, box(2.6, 2.4, 7), plate, 0, -0.3, -11.2, 0, outline);                     // handguard
    for (const sx of [-1, 1]) gunPart(g, box(0.2, 0.3, 6.5), edge, sx * 1.32, 0.3, -11.2, 0, 0);
    gunPart(g, cyl(0.5, 10), dark, 0, 0.2, -19, 0, outline * 0.6);                       // barrel
    gunPart(g, cyl(0.8, 1.6), plate, 0, 0.2, -23.6, 0, outline * 0.6);                   // muzzle collar
    for (const [z, up] of [[-8.5, 1], [-13.5, 1], [-10, -1], [-16.5, 1]]) voidSpike(g, 0, 0.2 + up * 2, z, up > 0 ? 0.7 : Math.PI - 0.7, 0, 0.4, 1.6, edge, outline * 0.5); // spikes
    voidSpike(g, 0, 0.2, -26.3, -Math.PI / 2, 0, 0.8, 2.6, pale, outline * 0.6);         // glowing muzzle spike
    gunPart(g, box(0.3, 0.5, 7), glow, 1.42, -0.6, -2, 0, 0);                            // team-colour strips
    gunPart(g, box(0.3, 0.5, 7), glow, -1.42, -0.6, -2, 0, 0);
    muzzle.position.set(0, 0.2, -29);
  }

  function makeGunModel(weapon, color, outline = 0.28, gunSkin = '') {
    const g = new THREE.Group();
    const glow = new THREE.MeshBasicMaterial({ color: col(color).clone() });
    const muzzle = new THREE.Object3D();
    if (gunSkin === 'void' && (weapon === 'rifle' || weapon === 'pistol')) {
      makeVoidGun(weapon, g, glow, muzzle, outline);
    } else if (weapon === 'pistol') {
      gunPart(g, box(2.2, 2.2, 12), toon(METAL_LIGHT), 0, 1.2, -4, 0, outline);          // slide
      for (let i = 0; i < 4; i++) gunPart(g, box(2.32, 1.6, 0.25), toon(METAL), 0, 1.3, 0.2 + i * 0.5, 0, 0); // serrations
      gunPart(g, box(2, 1.4, 9), toon(METAL), 0, -0.4, -3.4, 0, outline);                // frame
      gunPart(g, box(2, 5.2, 2.8), toon(GRIP), 0, -3.2, 0.6, 0.28, outline);              // grip
      gunPart(g, box(0.5, 0.45, 2.8), toon(METAL), 0, -1.7, -2.4, 0, outline * 0.6);      // trigger guard
      gunPart(g, box(0.45, 1.3, 0.45), toon(METAL), 0, -1.1, -1.4, 0.3, 0);              // trigger
      gunPart(g, cyl(0.55, 0.9), toon(0x15171d), 0, 1.2, -10.3, 0, outline * 0.6);        // barrel tip
      gunPart(g, box(0.5, 0.6, 0.5), toon(METAL), 0, 2.55, -9.4, 0, 0);                   // front sight
      gunPart(g, box(1.4, 0.6, 0.5), toon(METAL), 0, 2.55, 1.5, 0, 0);                    // rear sight
      gunPart(g, box(0.3, 0.45, 8), glow, 1.16, 1.35, -4.2, 0, 0);                        // neon strip
      gunPart(g, box(0.3, 0.45, 8), glow, -1.16, 1.35, -4.2, 0, 0);
      muzzle.position.set(0, 1.2, -10.9);
    } else if (weapon === 'minigun') {
      return makeMinigun(g, glow, muzzle, outline);
    } else if (weapon === 'crystal') {
      // PRISM crystal rifle ("Crystal Fury"): a dark purple-black frame overgrown with purple and blue crystal
      // shards: a spiky cluster on top, a glowing diamond on each side, shards along the barrel, a crystal
      // magazine, a big crystal fin for a stock and a crystal spear tip
      const crystal = (c, e) => new THREE.MeshPhongMaterial({ color: c, emissive: e, emissiveIntensity: 0.7, specular: 0xffffff, shininess: 140, flatShading: true, transparent: true, opacity: 0.94 });
      const violet = crystal(0x8a4dff, 0x4a14c8), indigo = crystal(0x6f3be0, 0x3a12a8), azure = crystal(0x7fa8ff, 0x2a3cff), pale = crystal(0xd6d0ff, 0x6a5cff);
      const dark = toon(0x1a1428), plate = toon(0x2a2140), steel = toon(0x3a3352);
      // a long crystal shard pointing along its local +y, then turned into place
      const shard = (x, y, z, rx, rz, w, len, mat, ry = 0) => {
        const geo = new THREE.OctahedronGeometry(1, 0); geo.scale(w, len, w * 0.8);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
        if (outline) { const o = new THREE.Mesh(geo, outlineMat); o.scale.setScalar(1 + outline / Math.max(1, w)); m.add(o); }
        g.add(m);
        return m;
      };
      const hex = (r, len) => { const geo = new THREE.CylinderGeometry(r, r, len, 6); geo.rotateX(Math.PI / 2); geo.parameters = { radiusTop: r, radiusBottom: r, height: len }; return geo; };
      // frame
      gunPart(g, box(3, 3.8, 14), dark, 0, 0, -2, 0, outline);                     // receiver
      gunPart(g, box(3.4, 1.4, 10), plate, 0, 1.4, -2.5, 0, outline * 0.6);         // armour plating
      gunPart(g, box(1.4, 1, 12), steel, 0, 2.6, -3, 0, outline * 0.6);             // top rail
      gunPart(g, box(1.9, 4.6, 2.2), dark, 0, -3.3, 3, 0.35, outline);              // grip
      gunPart(g, box(0.45, 1.3, 0.45), steel, 0, -2.2, 1, 0.3, 0);                 // trigger
      gunPart(g, box(2.6, 2.4, 7), plate, 0, -0.6, -12, 0, outline);                // lower handguard
      gunPart(g, hex(0.95, 16), dark, 0, 0.9, -17, 0, outline * 0.6);               // barrel
      gunPart(g, hex(1.25, 1.4), steel, 0, 0.9, -24.6, 0, outline * 0.6);           // muzzle collar
      gunPart(g, box(2.6, 3, 5), dark, 0, -0.2, 7.5, -0.1, outline);                // stock body
      // glowing diamond set into each side of the receiver
      for (const sx of [-1, 1]) shard(sx * 1.55, 0.2, -2, 0, 0, 1.7, 2.6, pale, Math.PI / 2).scale.z = 0.45;
      // the spiky crystal cluster on top (tall in the middle, leaning out front and back)
      const top = [[0, -2, 0, 1.6, 7, violet], [0.4, -0.2, -0.45, 1.2, 5.5, azure], [-0.4, -3.8, 0.45, 1.2, 5.8, indigo], [0.6, -5.4, 0.8, 1, 4.5, azure],
        [-0.6, 1.4, -0.85, 1, 4.2, violet], [0.9, -2.6, 0.1, 0.8, 3.6, pale], [-0.9, -1.2, -0.25, 0.8, 3.8, azure], [0, 3, -1.1, 0.8, 3, indigo]];
      for (const [x, z, lean, w, len, mat] of top) shard(x, 3 + len * 0.45, z, lean, x * 0.35, w, len, mat);
      // shards along the barrel, swept back
      for (const [z, up, len, mat] of [[-10, 1, 3, azure], [-14.5, 1, 2.6, violet], [-19, 1, 2.2, azure], [-12, -1, 2.6, violet], [-17, -1, 2.2, indigo]])
        shard(0, 0.9 + up * (1 + len * 0.35), z, up * -0.9, 0, 0.6, len, mat);
      // crystal magazine: a cluster pointing down and forward
      shard(0, -5.2, -4.6, 0.35, 0, 1.4, 4.2, violet);
      shard(0.5, -4.6, -6.2, 0.75, 0.2, 0.9, 3.4, azure);
      shard(-0.5, -4.4, -3.2, -0.1, -0.2, 0.8, 3, indigo);
      // crystal fin stock: a big blade sweeping back, with smaller shards
      shard(0, 0.6, 11, -1.15, 0, 1.3, 7.5, violet).scale.x = 0.55;
      shard(0, 3.4, 9.5, -0.55, 0, 0.9, 4.6, azure);
      shard(0, -3.2, 10, -2.3, 0, 0.9, 4.2, indigo);
      // crystal spear tip
      shard(0, 0.9, -28.6, -Math.PI / 2, 0, 1.2, 4, pale);
      shard(0, 0.9, -26.2, -Math.PI / 2, 0, 0.7, 2.2, violet, Math.PI / 4);
      // neon strips in the team colour
      gunPart(g, box(0.3, 0.5, 11), glow, 1.56, -0.9, -2, 0, 0);
      gunPart(g, box(0.3, 0.5, 11), glow, -1.56, -0.9, -2, 0, 0);
      gunPart(g, box(0.25, 0.3, 14), glow, 0, 1.95, -17, 0, 0);
      muzzle.position.set(0, 0.9, -32.6);
    } else {
      gunPart(g, box(2.2, 3.2, 9), toon(WOOD), 0, -1.1, 7, -0.12, outline);              // stock
      gunPart(g, box(2.4, 4.4, 1.3), toon(WOOD_DARK), 0, -1.7, 11.5, -0.12, outline);     // butt plate
      gunPart(g, box(2.6, 3, 10), toon(METAL), 0, 0, -2, 0, outline);                     // receiver
      gunPart(g, box(2.2, 0.9, 9), toon(METAL_LIGHT), 0, 1.75, -1.8, 0, outline * 0.6);   // dust cover
      gunPart(g, box(1.8, 4, 2), toon(WOOD_DARK), 0, -3, 1.6, 0.35, outline);             // pistol grip
      gunPart(g, box(0.45, 1.3, 0.45), toon(METAL), 0, -2, -0.6, 0.3, 0);               // trigger
      for (let i = 0; i < 3; i++) gunPart(g, box(1.8, 2.5, 2.3), toon(BAKELITE), 0, -2.7 - i * 2.05, -4.3 - i * 0.95, 0.25 + i * 0.2, outline); // banana mag
      gunPart(g, box(2.8, 2.4, 6.5), toon(WOOD), 0, -0.4, -10.2, 0, outline);             // lower handguard
      gunPart(g, box(2, 1.2, 6), toon(WOOD_DARK), 0, 1.6, -10, 0, outline * 0.6);         // upper handguard
      gunPart(g, cyl(0.45, 9), toon(METAL), 0, 0, -17.5, 0, outline * 0.6);               // barrel
      gunPart(g, cyl(0.6, 4), toon(METAL), 0, 1.45, -14.6, 0, outline * 0.6);             // gas tube
      gunPart(g, box(0.5, 2.1, 0.8), toon(METAL), 0, 1.2, -19.6, 0, outline * 0.6);       // front sight
      gunPart(g, cyl(0.75, 1.7), toon(0x15171d), 0, 0, -22.6, 0, outline * 0.6);          // muzzle brake
      gunPart(g, box(0.3, 0.5, 8), glow, 1.36, 0.25, -2, 0, 0);                           // neon strip
      gunPart(g, box(0.3, 0.5, 8), glow, -1.36, 0.25, -2, 0, 0);
      muzzle.position.set(0, 0, -23.6);
    }
    g.add(muzzle);
    return { group: g, muzzle, glow };
  }

  // INFERNO minigun: a black-and-red motor housing painted with flames, a carry handle, a rear grip and a front
  // handle (it's held with both hands), a big ammo drum, and six barrels that spin up and glow red-hot.
  // Returns the extra parts the renderer animates: spin (the barrel cluster), heat (the glowing barrel tips),
  // flames (the muzzle fire) and embers (sparks drifting off the gun).
  function makeMinigun(g, glow, muzzle, outline) {
    const dark = toon(0x1c1517), red = toon(0xb3261e), steel = toon(0x3d3a40), char = toon(0x2a2224);
    const flameA = toon(0xff7a1a), flameB = toon(0xffc23a);
    gunPart(g, box(4.6, 4.8, 11), dark, 0, 0, 0, 0, outline);                  // motor housing
    gunPart(g, box(4.9, 1.6, 9), red, 0, 1.9, -0.4, 0, outline * 0.6);        // red top plate
    gunPart(g, cyl(2.6, 4), char, 0, 0, 7, 0, outline);                        // motor cap
    gunPart(g, box(0.8, 1.8, 0.8), steel, 0, 3.3, 2.6, 0, outline * 0.6);      // carry handle posts
    gunPart(g, box(0.8, 1.8, 0.8), steel, 0, 3.3, -3, 0, outline * 0.6);
    gunPart(g, box(0.9, 0.8, 6.4), steel, 0, 4.4, -0.2, 0, outline * 0.6);     // carry handle
    gunPart(g, box(1.9, 4.8, 2.4), char, 0, -4.4, 3.4, 0.3, outline);          // rear grip (right hand)
    gunPart(g, box(0.45, 1.3, 0.45), steel, 0, -2.9, 1.6, 0.3, 0);            // trigger
    gunPart(g, box(1.8, 5, 2.2), char, 0, -4.6, -9.6, -0.15, outline);         // front handle (left hand)
    // ammo drum on the left with a feed chute
    const drum = gunPart(g, new THREE.CylinderGeometry(3.6, 3.6, 3, 16), red, -4.4, -2.6, 1, 0, outline);
    drum.rotation.z = Math.PI / 2;
    gunPart(g, box(1.6, 1.4, 4), steel, -2.6, -0.4, -2.2, 0, outline * 0.6);
    // flames painted down each side of the housing
    for (const sx of [-1, 1]) for (const [y, z, h, w, m] of [[-1.2, 2.2, 1.4, 6, flameA], [0.2, 1, 1, 4.4, flameB], [-0.6, -2.8, 1.2, 3.2, flameA]]) {
      const f = new THREE.Mesh(box(0.2, h, w), m); f.position.set(sx * 2.4, y, z); f.rotation.x = 0.35; g.add(f);
    }
    // the spinning barrel cluster
    const spin = new THREE.Group(); spin.position.set(0, 0.4, -6); g.add(spin);
    gunPart(spin, cyl(1.1, 22), steel, 0, 0, -11, 0, 0);                        // centre spindle
    const heat = new THREE.MeshBasicMaterial({ color: 0xff3a00, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2, x = Math.cos(a) * 2, y = Math.sin(a) * 2;
      gunPart(spin, cyl(0.62, 21), dark, x, y, -11, 0, outline * 0.5);         // barrel
      const t = new THREE.Mesh(cyl(0.72, 5), heat); t.position.set(x, y, -19.6); spin.add(t);   // red-hot tip
    }
    for (const z of [-1.5, -11, -20.5]) {                                       // clamps holding the barrels together
      const c = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.55, 6, 18), z === -20.5 ? red : steel); c.position.z = z; spin.add(c);
    }
    gunPart(g, cyl(3.4, 2.4), red, 0, 0.4, -5, 0, outline);                    // barrel shroud collar
    // muzzle flames: three cones blasting forward plus a hot core
    const flames = new THREE.Group(); flames.position.set(0, 0.4, -28.6); g.add(flames);
    const flameMats = [addMat(0xff4a00, 0.85), addMat(0xffa21a, 0.9), addMat(0xfff0a0, 1)];
    flameMats.forEach((m, i) => {
      const geo = new THREE.ConeGeometry(3.2 - i * 0.9, 9 - i * 2.4, 10, 1, true); geo.rotateX(-Math.PI / 2); geo.translate(0, 0, -(4.5 - i * 1.2));
      flames.add(new THREE.Mesh(geo, m));
    });
    flames.visible = false;
    // embers drifting up off the barrels
    const emberMat = addMat(0xff8a2a, 1);
    const embers = [0, 1, 2, 3, 4].map(() => { const e = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), emberMat); g.add(e); return e; });
    // neon strips in the team colour
    gunPart(g, box(0.3, 0.5, 9), glow, 2.36, -1.6, 0, 0, 0);
    gunPart(g, box(0.3, 0.5, 9), glow, -2.36, -1.6, 0, 0, 0);
    muzzle.position.set(0, 0.4, -28.4);
    g.add(muzzle);
    // super charge: five charge orbs swell at the barrel tips, one for each fire beam
    const orbMat = new THREE.MeshBasicMaterial({ color: 0xfff1c4 });
    const chargeOrbs = [0, 1, 2, 3, 4].map(i => {
      const a = i / 5 * Math.PI * 2 + Math.PI / 2, o = new THREE.Mesh(new THREE.SphereGeometry(1.5, 12, 8), orbMat);
      o.position.set(Math.cos(a) * 3.4, 0.4 + Math.sin(a) * 3.4, -28); o.visible = false; g.add(o);
      return o;
    });
    return { group: g, muzzle, glow, spin, heat, flames, flameMats, embers, chargeOrbs, orbMat };
  }
  // spin the barrels, heat them up, flare the muzzle fire and drift the embers. heatState is { spin, heat } kept per gun.
  function animateMinigun(m, st, firing, recoil, charge, dt, t) {
    if (!m || !m.spin) return;
    st.spin += ((firing ? 30 : charge > 0 ? 8 + charge * 22 : 0) - st.spin) * Math.min(1, dt * (firing ? 6 : 1.6));
    st.heat = clamp(st.heat + (firing ? dt * 0.45 : -dt * 0.3) + (charge > 0 ? dt * 0.3 : 0), 0, 1);
    m.spin.rotation.z += st.spin * dt;
    m.chargeOrbs.forEach((o, i) => {
      o.visible = charge > 0;
      if (charge > 0) o.scale.setScalar((0.5 + charge * 0.8) * (1 + 0.12 * Math.sin(t * 24 + i * 1.3)));
    });
    m.orbMat.color.setRGB(1, 0.95 - charge * 0.35, 0.75 - charge * 0.6);   // white-hot to orange as it charges
    m.heat.opacity = Math.max(st.heat * 0.9, charge * 0.9);
    const flare = Math.max(recoil > 0.35 ? recoil : 0, charge * 0.7);
    m.flames.visible = flare > 0.05;
    if (m.flames.visible) {
      const f = flare * (0.75 + Math.random() * 0.5);
      m.flames.scale.set(0.6 + f * 0.8, 0.6 + f * 0.8, 0.4 + f * (1 + Math.random()));
      m.flames.rotation.z = Math.random() * Math.PI;
    }
    const hot = Math.max(st.heat, charge, flare * 0.6);
    m.embers.forEach((e, i) => {
      const ph = (t * (0.9 + i * 0.17) + i * 0.37) % 1;
      e.visible = hot > 0.15;
      e.position.set(Math.sin(i * 2.3 + t * 3) * 2.5, 2 + ph * 7, -10 - i * 3.2 - ph * 2);
      e.scale.setScalar((1 - ph) * (0.6 + hot));
    });
  }

  // cartoon combat knife, forward is -z
  function makeKnifeModel(color, outline = 0.25, gunSkin = '') {
    const g = new THREE.Group();
    const glow = new THREE.MeshBasicMaterial({ color: col(color).clone() });
    if (gunSkin === 'void') {
      // VOID KATANA: black wrapped handle, glowing guard ring, a long slightly curved black blade with a pale cutting
      // edge and a violet void line, wrapped in a flickering void aura with little void shards orbiting it
      const dark = toon(VOID.dark), plate = toon(VOID.plate);
      const edge = new THREE.MeshBasicMaterial({ color: VOID.edge }), pale = new THREE.MeshBasicMaterial({ color: VOID.pale });
      const k = new THREE.Group(); k.rotation.x = 0.12; g.add(k);                    // blade tips up a little
      gunPart(k, box(1.5, 1.7, 9), dark, 0, 0, 3.6, 0, outline);                     // handle
      for (let i = 0; i < 4; i++) { const w = new THREE.Mesh(box(1.62, 0.32, 0.7), edge); w.position.set(0, 0, 0.6 + i * 2); w.rotation.z = i % 2 ? 0.7 : -0.7; k.add(w); } // glowing wrap
      gunPart(k, box(1.7, 1.9, 1.2), plate, 0, 0, 8.7, 0, outline);                  // pommel
      const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.7, 0.6, 8), plate); tsuba.rotation.x = Math.PI / 2; tsuba.position.z = -1; k.add(tsuba);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.7, 0.25, 6, 24), edge); ring.position.z = -1; k.add(ring); // glowing guard ring
      gunPart(k, box(0.9, 2.1, 1.2), pale, 0, 0.1, -2, 0, 0);                        // collar
      const blade = new THREE.Group(); k.add(blade);
      for (let i = 0; i < 3; i++) {
        const seg = new THREE.Group(); seg.position.set(0, i * i * 0.4 + i * 0.2, -7.4 - i * 9.3); seg.rotation.x = i * 0.045; blade.add(seg);
        const h = 2 - i * 0.25;
        gunPart(seg, box(0.32, h, 9.6), dark, 0, 0, 0, 0, outline * 0.6);           // blade
        gunPart(seg, box(0.36, 0.34, 9.7), pale, 0, -h / 2 + 0.12, 0, 0, 0);        // cutting edge
        gunPart(seg, box(0.4, 0.42, 9.4), edge, 0, 0.15, 0, 0, 0);                  // void line (hamon)
      }
      voidSpike(k, 0, 2.2, -35.4, -Math.PI / 2 + 0.2, 0, 0.55, 2.8, pale, outline * 0.5); // tip
      const aura = new THREE.Mesh(box(1.6, 4.4, 30), addMat(0x9b4dff, 0.25)); aura.position.set(0, 1.2, -19); k.add(aura);
      const orbs = [0, 1, 2].map(i => { const o = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), i === 1 ? edge : pale); k.add(o); return o; });
      const muzzle = new THREE.Object3D(); muzzle.position.set(0, 2.2, -37); k.add(muzzle);
      return { group: g, muzzle, glow, aura, orbs };
    }
    gunPart(g, box(1.6, 1.9, 6), toon(0x1e1a17), 0, 0, 2.2, 0, outline);          // handle
    gunPart(g, box(2, 2.3, 1), toon(0x3a3f4a), 0, 0, 5.6, 0, outline);            // pommel
    gunPart(g, box(1.2, 4.6, 1), toon(0x6b7280), 0, 0, -1.3, 0, outline);         // guard
    gunPart(g, box(0.45, 2.2, 10), toon(0x9aa3ae), 0, 0.15, -6.8, 0, outline);    // blade
    gunPart(g, box(0.5, 0.35, 9.4), toon(0xc9d0d8), 0, -0.95, -6.6, 0, 0);       // sharpened edge
    gunPart(g, box(0.45, 1.55, 1.55), toon(0x9aa3ae), 0, 0.15, -11.6, Math.PI / 4, outline); // tip
    gunPart(g, box(1.7, 0.3, 4), glow, 0, 0.98, 2.2, 0, 0);                       // neon grip line
    const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -12);
    g.add(muzzle);
    return { group: g, muzzle, glow };
  }

  /* ---------- first-person weapon ---------- */
  const VIEW = {
    rifle:  { pos: [4.3, -5.0, -7.6], scale: 0.36 },
    crystal: { pos: [4.4, -5.4, -7.9], scale: 0.29 },
    minigun: { pos: [2.3, -3.1, -10.6], scale: 0.22 },
    pistol: { pos: [3.4, -4.2, -7.4], scale: 0.5 },
    knife:  { pos: [5.2, -4.8, -8.5], scale: 0.42 },
  };
  VIEW['void-rifle'] = VIEW.rifle; VIEW['void-pistol'] = VIEW.pistol; VIEW['void-knife'] = { pos: [5.0, -5.4, -8.6], scale: 0.3 };   // the katana
  let viewModels = {}, activeWeapon = null;
  function buildGun() {
    gun = new THREE.Group();
    camera.add(gun);
    for (const w of ['rifle', 'pistol', 'crystal', 'minigun', 'knife', 'void-rifle', 'void-pistol', 'void-knife']) {
      const base = w.replace('void-', ''), sk = w.startsWith('void-') ? 'void' : '';
      const m = base === 'knife' ? makeKnifeModel('#27e8ff', 0.25, sk) : makeGunModel(base, '#27e8ff', 0.3, sk);
      m.group.scale.setScalar(VIEW[w].scale);
      if (w === 'void-knife') {
        m.group.rotation.set(0.55, 0.12, -0.35);   // hold the katana up and across, like a sword
        // two noob hands gripping the handle, with blue sleeves running back toward the camera
        const skinM = toon(NOOB.skin), sleeveM = toon(NOOB.shirt);
        for (const [z, y] of [[1.6, 0], [6.2, -0.2]]) {
          gunPart(m.group, box(3, 3, 3.2), skinM, 0, y, z, 0, 0.35);
          gunPart(m.group, box(3.3, 3.3, 9), sleeveM, 0.6, y - 2.6, z + 5.5, 0.55, 0.35);
        }
      }
      if (w === 'minigun') {
        // INFERNO is held with both hands: right hand on the rear grip, left hand on the front handle
        const skinM = toon(NOOB.skin), sleeveM = toon(NOOB.shirt);
        gunPart(m.group, box(3.2, 3.2, 3.4), skinM, 0.2, -4.6, 3.6, 0.3, 0.35);
        gunPart(m.group, box(3.5, 3.5, 12), sleeveM, 1.4, -7.4, 10.2, 0.5, 0.35);
        const lh = gunPart(m.group, box(3.2, 3.2, 3.4), skinM, -0.2, -4.4, -9.6, -0.15, 0.35);
        const ls = gunPart(m.group, box(3.5, 3.5, 16), sleeveM, -5.4, -7.4, -2.4, 0.42, 0.35);
        lh.rotation.y = 0.1; ls.rotation.y = -0.62;
        m.heatState = { spin: 0, heat: 0 };
      }
      m.orb = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      m.orb.position.copy(m.muzzle.position);
      m.group.add(m.orb);
      m.group.visible = false;
      gun.add(m.group);
      viewModels[w] = m;
    }
    setViewWeapon('rifle');
  }
  function setViewWeapon(w) {
    if (activeWeapon === w) return;
    activeWeapon = w;
    for (const k in viewModels) viewModels[k].group.visible = k === w;
    gunMuzzle = viewModels[w].muzzle; gunGlow = viewModels[w].glow; gunOrb = viewModels[w].orb;
  }

  function animateGun(h, dt) {
    const vw = h.slot === 'knife' ? 'knife' : viewModels[h.weapon] ? h.weapon : 'rifle';
    setViewWeapon(skinOf(h, vw) === 'void' && viewModels['void-' + vw] ? 'void-' + vw : vw);
    const base = VIEW[activeWeapon].pos;
    const surv = isSurvival();
    // the gun bobs with your steps and lags a little behind the camera when you turn or look up and down
    if (!walk.init) { walk.yaw = h.angle; walk.pitch = h.pitch || 0; walk.init = true; }
    const yawRate = angDiff(walk.yaw, h.angle) / Math.max(dt, 1e-3), pitchRate = ((h.pitch || 0) - walk.pitch) / Math.max(dt, 1e-3);
    walk.yaw = h.angle; walk.pitch = h.pitch || 0;
    const ks = Math.min(1, dt * 12);
    walk.swayX += (clamp(-yawRate * 0.09, -0.9, 0.9) - walk.swayX) * ks;
    walk.swayY += (clamp(-pitchRate * 0.07, -0.7, 0.7) - walk.swayY) * ks;
    const bx = Math.sin(walk.phase) * 0.4 * walk.amt + walk.swayX;
    const by = (1 - Math.cos(2 * walk.phase)) * 0.5 * 0.5 * walk.amt - walk.swayY;
    let reloadTilt = 0;
    if (h.reloadT > 0) {
      const f = 1 - h.reloadT / gunStats(h).reload;
      reloadTilt = Math.sin(f * Math.PI) * 0.9;
    }
    // knife swing: slash across and forward
    const sw = activeWeapon === 'knife' && h.swingT > 0 ? Math.sin((1 - h.swingT / 0.25) * Math.PI) : 0;
    if (activeWeapon.endsWith('knife')) reloadTilt = 0;
    // VOID KATANA draw: pull the blade back to the left hip (as if into a sheath) while it charges,
    // then a fast draw-slash across to the right as the cuts release, then back to the guard
    let kx = 0, ky = 0, kz = 0, krx = 0, kry = 0, krz = 0;
    if (activeWeapon === 'void-knife') {
      const W = SKINS.void.slash.windup;
      if (h.slashWindT > 0) {
        const e = Math.sin((1 - h.slashWindT / W) * Math.PI / 2);                 // ease out
        kx = -3.6 * e; ky = -1.4 * e; kz = 1.2 * e; krx = -0.35 * e; kry = 0.3 * e; krz = 0.95 * e;
        kx += (Math.random() - 0.5) * 0.25 * e; ky += (Math.random() - 0.5) * 0.25 * e;   // trembling with power
      } else if (h.swingT > 0) {
        const r = 1 - h.swingT / 0.25;                                            // 0 -> 1 over the swing
        const a = 1 - Math.pow(1 - Math.min(1, r * 2.4), 3);                      // a very fast cut...
        const back = r > 0.5 ? (r - 0.5) / 0.5 : 0;                               // ...then settle back to the guard
        const f = 1 - back * back;
        kx = (-3.6 + 6 * a) * f; ky = (-1.4 + 2.3 * a) * f; kz = (1.2 - 2.8 * a) * f;
        krx = (-0.35 + 0.2 * a) * f; kry = (0.3 - 0.85 * a) * f; krz = (0.95 - 1.95 * a) * f;
      }
    }
    gun.position.set(base[0] + bx - sw * 3.5 + kx, base[1] - by - reloadTilt * 2.2 + sw * 1.2 + ky, base[2] + h.recoil * 1.2 - sw * 3 + kz);
    gun.rotation.set(h.recoil * 0.12 - reloadTilt * 0.6 - sw * 0.5 + walk.swayY * 0.04 + krx, reloadTilt * 0.4 + sw * 0.9 - walk.swayX * 0.05 + kry, reloadTilt * 0.3 + sw * 0.6 + krz);
    // VOID KATANA: flickering aura and void shards circling the blade
    const vk = viewModels['void-knife'];
    if (activeWeapon === 'void-knife' && vk.aura) {
      // while drawing, the aura blazes up and the shards spin in fast and tight
      const charge = h.slashWindT > 0 ? 1 - h.slashWindT / SKINS.void.slash.windup : 0;
      vk.aura.material.opacity = 0.18 + 0.55 * charge + 0.1 * Math.sin(G.time * 13) + 0.05 * Math.sin(G.time * 31);
      vk.aura.scale.set(1 + charge * 0.8, 1 + charge * 0.5, 1);
      const spin = 2.4 + charge * 14, rad = 2 - charge * 1.1;
      vk.orbs.forEach((o, i) => { const a = G.time * spin + i * 2.1, z = -10 - ((G.time * (9 + charge * 30) + i * 8) % 24); o.position.set(Math.cos(a) * rad, 1.2 + Math.sin(a) * rad, z); o.rotation.y += 0.2; o.scale.setScalar(1 + charge); });
    }
    // INFERNO: barrels spin up while you fire (and while charging), glow red-hot, and the muzzle spits fire
    if (activeWeapon === 'minigun') {
      const mg = viewModels.minigun;
      animateMinigun(mg, mg.heatState, Input.lmb && h.ammo > 0 && !(h.reloadT > 0) || h.recoil > 0.5, h.recoil, h.charging ? Math.max(0.02, h.charge) : 0, dt, G.time);
    }
    let c = col(h.color);
    if (h.reloadT > 0 && !activeWeapon.endsWith('knife')) c = col('#ffb627');
    gunGlow.color.copy(c);
    gunOrb.visible = (h.charging || h.recoil > 0.6) && !(activeWeapon === 'minigun' && h.charging);   // the minigun charges 5 orbs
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
  /* VOID skin voids: a black core, a spinning purple ring, a glowing disc and a faint circle on the floor showing its reach */
  const voidMeshes = new Map();
  function makeVoidMesh() {
    const g = new THREE.Group();
    const core = new THREE.Mesh(new THREE.SphereGeometry(22, 20, 14), new THREE.MeshBasicMaterial({ color: 0x030106 }));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(40, 4, 10, 40), new THREE.MeshBasicMaterial({ color: 0xb06bff }));
    const disc = new THREE.Mesh(new THREE.RingGeometry(26, 95, 48), addMat(0x7a2cf0, 0.45)); disc.material.side = THREE.DoubleSide;
    const reach = new THREE.Mesh(new THREE.RingGeometry(SKINS.void.radius - 8, SKINS.void.radius, 72), addMat(0xb06bff, 0.35)); reach.material.side = THREE.DoubleSide;
    disc.rotation.x = -Math.PI / 2 + 0.35; ring.rotation.x = Math.PI / 2 - 0.35;
    g.add(core, ring, disc);
    world.add(g);
    reach.rotation.x = -Math.PI / 2; world.add(reach);
    return { g, ring, disc, reach };
  }
  function syncVoids() {
    for (const [v, m] of voidMeshes) if (!G.voids.includes(v)) { world.remove(m.g); world.remove(m.reach); disposeTree(m.g); disposeTree(m.reach); voidMeshes.delete(v); }
    for (const v of G.voids) {
      let m = voidMeshes.get(v);
      if (!m) { m = makeVoidMesh(); voidMeshes.set(v, m); }
      const age = v.max - v.t, s = Math.min(1, age * 5) * Math.min(1, v.t / 0.3);   // grow in, shrink away
      m.g.position.set(v.x, Math.max(30, v.z), v.y); m.g.scale.setScalar(Math.max(0.01, s));
      m.ring.rotation.z += 0.12; m.disc.rotation.z -= 0.05;
      m.reach.position.set(v.x, 2, v.y); m.reach.material.opacity = 0.35 * s;
    }
  }

  /* VOID SLASH: a diagonal cut through the whole map: a glowing violet sheet with a dark gap and a white-hot core,
     drawn out from the slasher in a blink, plus a scar on the floor that lingers */
  const slashMeshes = new Map();
  const unitX = (w, h) => { const g = new THREE.PlaneGeometry(1, 1); g.translate(0.5, 0, 0); g.scale(1, h, 1); return g; };
  function makeSlashMesh(s) {
    const g = new THREE.Group();
    g.position.set(s.x, 0, s.y); g.rotation.y = -s.a;
    const tilt = new THREE.Group(); tilt.position.set(70, 52, 0); tilt.rotation.x = s.tilt != null ? s.tilt : 0.45;   // a diagonal cut, starting just ahead of the slasher
    const glow = new THREE.Mesh(unitX(1, 220), addMat(0x9b4dff, 0.5)); glow.material.side = THREE.DoubleSide;
    const gap = new THREE.Mesh(unitX(1, 34), new THREE.MeshBasicMaterial({ color: 0x05030a, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
    const core = new THREE.Mesh(unitX(1, 7), addMat(0xffffff, 1)); core.material.side = THREE.DoubleSide;
    const edge = new THREE.Mesh(unitX(1, 60), addMat(0xe2c8ff, 0.7)); edge.material.side = THREE.DoubleSide;
    gap.position.z = 0.5; core.position.z = 1;
    tilt.add(glow, edge, gap, core);
    const scar = new THREE.Mesh(unitX(1, 22), addMat(0xb06bff, 0.6)); scar.material.side = THREE.DoubleSide;
    scar.rotation.x = -Math.PI / 2; scar.position.y = 2;
    g.add(tilt, scar);
    world.add(g);
    return { g, tilt, glow, gap, core, edge, scar };
  }
  function syncSlashes() {
    for (const [s, m] of slashMeshes) if (!G.slashes.includes(s)) { world.remove(m.g); disposeTree(m.g); slashMeshes.delete(s); }
    const L = Math.hypot(G.map.W, G.map.H) + 200;
    for (const s of G.slashes) {
      let m = slashMeshes.get(s);
      if (!m) { m = makeSlashMesh(s); slashMeshes.set(s, m); }
      const age = s.max - s.t, reveal = Math.min(1, age / 0.14), life = s.t / s.max;
      const fade = Math.pow(life, 1.4) * (0.85 + 0.15 * Math.sin(age * 60));   // flickers as it fades
      for (const part of [m.glow, m.gap, m.core, m.edge, m.scar]) part.scale.x = L * reveal;
      m.glow.scale.y = 1 + age * 0.8;                                          // the sheet blooms open
      m.glow.material.opacity = 0.3 * fade; m.edge.material.opacity = 0.45 * fade;
      m.core.material.opacity = Math.min(1, fade * 1.6); m.gap.material.opacity = 0.9 * Math.min(1, life * 2);
      m.scar.material.opacity = 0.6 * Math.min(1, life * 1.5);
    }
  }

  /* GRAVITY CRUSH: a purple dome bursting out to the full range, with pressure rings slamming down to the floor */
  const gravMeshes = new Map();
  function makeGravMesh(gr) {
    const g = new THREE.Group(); g.position.set(gr.x, 0, gr.y);
    const domeGeo = new THREE.SphereGeometry(1, 36, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    const dome = new THREE.Mesh(domeGeo, addMat(0x7a2cf0, 0.22)); dome.material.side = THREE.DoubleSide;
    const wire = new THREE.Mesh(domeGeo, new THREE.MeshBasicMaterial({ color: 0xb06bff, wireframe: true, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
    const floor = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 72), addMat(0xe2c8ff, 0.8)); floor.rotation.x = -Math.PI / 2; floor.position.y = 2;
    const rings = [0, 1, 2].map(() => { const r = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 6, 64), addMat(0xc99bff, 0.8)); r.rotation.x = Math.PI / 2; g.add(r); return r; });
    g.add(dome, wire, floor);
    world.add(g);
    return { g, dome, wire, floor, rings };
  }
  function syncGravs() {
    for (const [gr, m] of gravMeshes) if (!G.gravs.includes(gr)) { world.remove(m.g); disposeTree(m.g); gravMeshes.delete(gr); }
    const R = SKINS.void.gravity.radius;
    for (const gr of G.gravs) {
      let m = gravMeshes.get(gr);
      if (!m) { m = makeGravMesh(gr); gravMeshes.set(gr, m); }
      const age = gr.max - gr.t, grow = 1 - Math.pow(1 - Math.min(1, age / 0.35), 3), fade = Math.min(1, gr.t / 0.6);
      const r = R * grow;
      m.dome.scale.set(r, r * 0.45, r); m.wire.scale.copy(m.dome.scale); m.floor.scale.setScalar(Math.max(1, r));
      m.dome.material.opacity = 0.22 * fade; m.wire.material.opacity = 0.4 * fade; m.floor.material.opacity = 0.8 * fade;
      m.rings.forEach((ring, i) => {
        const k = ((age * 1.6 + i / 3) % 1);                    // each ring falls from high up to the floor, over and over
        ring.position.y = 320 * (1 - k); ring.scale.setScalar(Math.max(1, r * (0.35 + 0.65 * k)));
        ring.material.opacity = 0.8 * fade * (1 - k * 0.6);
      });
    }
  }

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
      const f = Math.min(1, b.ai.lock / aimLevel().lock);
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
    if (G.attract || !h) { spectate(dt); return; }

    // camera
    adaptQuality(dt);
    const hs = Math.hypot(h.vx, h.vy);
    const grounded = h.z <= 0 && !h.falling;
    // head bob follows your footsteps (distance walked), and eases in and out when you start and stop
    walk.amt += ((grounded && h.alive && h.dashT <= 0 ? Math.min(1, hs / CFG.SPEED) : 0) - walk.amt) * Math.min(1, dt * 8);
    walk.phase += Math.min(hs, CFG.SPEED * 1.4) * dt / STEP_LEN * Math.PI;
    const bobY = -(1 - Math.cos(2 * walk.phase)) * 0.5 * 1.6 * walk.amt;   // one dip per step
    const bobX = Math.sin(walk.phase) * 0.8 * walk.amt;                      // sway from foot to foot
    // a small dip when you land from a jump
    if (walk.prevZ > 0 && h.z <= 0 && h.alive) { walk.landT = 0; walk.landAmp = Math.min(6, 1.5 + Math.abs(walk.prevVz) * 0.012); }
    walk.prevZ = h.z; walk.prevVz = h.vz || 0;
    walk.landT += dt;
    const land = walk.landT < 0.3 ? -Math.sin(walk.landT / 0.3 * Math.PI) * walk.landAmp : 0;
    // lean slightly into strafes
    const rx = -Math.sin(h.angle), ry = Math.cos(h.angle);
    const side = h.alive ? (h.vx * rx + h.vy * ry) / CFG.SPEED : 0;
    walk.lean += (clamp(-side, -1.2, 1.2) * 0.022 - walk.lean) * Math.min(1, dt * 8);
    let eye = V3.EYE + h.z + bobY + land, roll = walk.lean;
    if (!h.alive) {
      deathT += dt;
      const f = Math.min(1, deathT * 2.2);
      eye = V3.EYE + (12 - V3.EYE) * f; roll = 0.55 * f;
    } else deathT = 0;
    recoilKick = Math.max(recoilKick * (1 - dt * 14), h.recoil * 0.025);
    const sh = G.cam.shake * 0.25;
    camera.position.set(h.x + rx * bobX + (sh ? rand(-sh, sh) : 0), eye + (sh ? rand(-sh, sh) : 0), h.y + ry * bobX);
    camera.rotation.set(clamp(h.pitch + recoilKick, -V3.PITCH_MAX, V3.PITCH_MAX), -h.angle - Math.PI / 2, roll);
    const targetFov = 78 + (h.dashT > 0 ? 12 : 0) + (h.power.haste > 0 ? 4 : 0) - (h.charging ? h.charge * 6 : 0);
    fovNow += (targetFov - fovNow) * Math.min(1, dt * 12);
    if (Math.abs(camera.fov - fovNow) > 0.05) { camera.fov = fovNow; camera.updateProjectionMatrix(); }

    animateGun(h, dt);
    syncPlayers(dt);
    syncPads();
    syncBeams();
    syncParticles();
    syncVoids(); syncSlashes(); syncGravs();
    syncLockLines();

    if (useBloom()) composer.render();
    else renderer.render(scene, camera);
  }

  // menus: a chase camera behind whichever bot the demo match is following
  const chase = { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, init: false };
  function spectate(dt) {
    const f = G.cam.follow || G.players[0];
    if (!f) return;
    const dx = Math.cos(f.angle), dy = Math.sin(f.angle);
    const tx = f.x - dx * 130, ty = f.y - dy * 130, tz = 120 + f.z;
    const lx = f.x + dx * 160, ly = f.y + dy * 160, lz = 45 + f.z;
    const k = chase.init ? Math.min(1, dt * 2.5) : 1;
    chase.x += (tx - chase.x) * k; chase.y += (ty - chase.y) * k; chase.z += (tz - chase.z) * k;
    chase.lx += (lx - chase.lx) * k; chase.ly += (ly - chase.ly) * k; chase.lz += (lz - chase.lz) * k;
    chase.init = true;
    camera.position.set(chase.x, chase.z, chase.y);
    camera.lookAt(chase.lx, chase.lz, chase.ly);
    if (Math.abs(camera.fov - 70) > 0.05) { camera.fov = 70; camera.updateProjectionMatrix(); }
    gun.visible = false;
    syncPlayers(dt);
    syncPads();
    syncBeams();
    syncParticles();
    syncVoids(); syncSlashes(); syncGravs();
    if (useBloom()) composer.render();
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
    if (!api.ready || builtFor !== G.matchId || !G.human || G.attract) return;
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
        const f = Math.min(1, b.ai.lock / aimLevel().lock);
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
