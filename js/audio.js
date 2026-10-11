'use strict';
/* Procedural audio: every sound and the music loop are synthesized with WebAudio. */
const Sound = (() => {
  let ctx = null, master, sfxBus, musicBus, noiseBuf;
  const vol = { master: 0.8, sfx: 0.8, music: 0.5 };
  let voiceOn = true;

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 6;
    master = ctx.createGain();
    sfxBus = ctx.createGain();
    musicBus = ctx.createGain();
    sfxBus.connect(master); musicBus.connect(master);
    master.connect(comp); comp.connect(ctx.destination);
    const len = ctx.sampleRate;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    apply();
  }
  function apply() {
    if (!ctx) return;
    master.gain.value = vol.master;
    sfxBus.gain.value = vol.sfx;
    musicBus.gain.value = vol.music * 0.45;
  }
  function setVolume(k, v) { vol[k] = v; apply(); }
  function setVoice(on) { voiceOn = on; }

  function out(pan, dest) {
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      p.connect(dest || sfxBus);
      return p;
    }
    return dest || sfxBus;
  }

  function tone(o) {
    if (!ctx) return;
    const t = ctx.currentTime + (o.when || 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
    const v = o.vol == null ? 0.2 : o.vol;
    if (v < 0.0005) return;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + (o.attack || 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    let node = osc;
    if (o.lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = o.lp; f.Q.value = o.q || 1;
      osc.connect(f); node = f;
    }
    node.connect(g);
    g.connect(out(o.pan, o.dest));
    osc.start(t); osc.stop(t + o.dur + 0.02);
  }

  function noise(o) {
    if (!ctx) return;
    const t = ctx.currentTime + (o.when || 0);
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = o.ftype || 'bandpass';
    f.frequency.setValueAtTime(o.f0 || 2000, t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + o.dur);
    f.Q.value = o.q || 1;
    const g = ctx.createGain();
    const v = o.vol == null ? 0.2 : o.vol;
    if (v < 0.0005) return;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + (o.attack || 0.003));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f); f.connect(g); g.connect(out(o.pan, o.dest));
    src.start(t, Math.random() * 0.5); src.stop(t + o.dur + 0.02);
  }

  // ---- charge hum (continuous while the player holds overcharge) ----
  let hum = null;
  function chargeStart() {
    if (!ctx || hum) return;
    const osc = ctx.createOscillator(), osc2 = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    osc.type = 'sawtooth'; osc2.type = 'square';
    osc.frequency.value = 110; osc2.frequency.value = 111.5;
    f.type = 'lowpass'; f.frequency.value = 400; f.Q.value = 8;
    g.gain.value = 0.0001;
    g.gain.exponentialRampToValueAtTime(0.09, ctx.currentTime + 0.1);
    osc.connect(f); osc2.connect(f); f.connect(g); g.connect(sfxBus);
    osc.start(); osc2.start();
    hum = { osc, osc2, g, f };
  }
  function chargeUpdate(c) {
    if (!hum) return;
    const t = ctx.currentTime;
    hum.osc.frequency.setTargetAtTime(110 + c * 440, t, 0.03);
    hum.osc2.frequency.setTargetAtTime(111.5 + c * 446, t, 0.03);
    hum.f.frequency.setTargetAtTime(400 + c * 3200, t, 0.03);
  }
  function chargeStop() {
    if (!hum) return;
    const h = hum; hum = null;
    const t = ctx.currentTime;
    h.g.gain.cancelScheduledValues(t);
    h.g.gain.setValueAtTime(h.g.gain.value, t);
    h.g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    h.osc.stop(t + 0.08); h.osc2.stop(t + 0.08);
  }

  const sfx = {
    shoot(v = 1, pan = 0, pitch = 1) {
      tone({ type: 'sawtooth', f0: 1500 * pitch, f1: 160, dur: 0.13, vol: 0.13 * v, pan, lp: 5000 });
      tone({ type: 'square', f0: 820 * pitch, f1: 110, dur: 0.09, vol: 0.05 * v, pan });
      noise({ f0: 6000, f1: 1500, dur: 0.05, vol: 0.05 * v, pan, q: 0.7 });
    },
    charged(v = 1, pan = 0) {
      tone({ type: 'sawtooth', f0: 2200, f1: 60, dur: 0.45, vol: 0.2 * v, pan, lp: 6000 });
      tone({ type: 'square', f0: 90, f1: 40, dur: 0.35, vol: 0.14 * v, pan });
      noise({ f0: 3000, f1: 300, dur: 0.35, vol: 0.14 * v, pan, q: 0.6 });
    },
    hit(v = 1, pan = 0) {
      noise({ f0: 1800, f1: 600, dur: 0.1, vol: 0.12 * v, pan, q: 2 });
      tone({ type: 'triangle', f0: 380, f1: 160, dur: 0.12, vol: 0.1 * v, pan });
    },
    hitmark() {
      tone({ type: 'sine', f0: 1900, dur: 0.05, vol: 0.12 });
      tone({ type: 'sine', f0: 2600, dur: 0.05, vol: 0.08, when: 0.02 });
    },
    hurt() {
      tone({ type: 'square', f0: 200, f1: 90, dur: 0.15, vol: 0.14, lp: 1200 });
      noise({ f0: 900, dur: 0.12, vol: 0.12, q: 1 });
    },
    tag() {
      [880, 1175, 1760].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.16, vol: 0.14, when: i * 0.055 }));
      tone({ type: 'sine', f0: 3520, dur: 0.25, vol: 0.05, when: 0.15 });
    },
    tagFar(v = 1, pan = 0) {
      noise({ f0: 1200, f1: 200, dur: 0.35, vol: 0.12 * v, pan, q: 0.8 });
      tone({ type: 'sawtooth', f0: 500, f1: 60, dur: 0.35, vol: 0.06 * v, pan, lp: 1500 });
    },
    tagged() {
      tone({ type: 'sawtooth', f0: 600, f1: 50, dur: 0.9, vol: 0.18, lp: 2000 });
      tone({ type: 'square', f0: 300, f1: 40, dur: 0.9, vol: 0.08, lp: 900 });
      noise({ f0: 800, f1: 100, dur: 0.8, vol: 0.12, q: 0.6 });
    },
    power() {
      [523, 659, 784, 1046, 1318].forEach((f, i) => tone({ type: 'square', f0: f, dur: 0.1, vol: 0.07, when: i * 0.045, lp: 4000 }));
    },
    dash(v = 1, pan = 0) {
      noise({ ftype: 'highpass', f0: 400, f1: 4000, dur: 0.2, vol: 0.14 * v, pan, q: 0.7 });
    },
    overheat() {
      tone({ type: 'square', f0: 220, dur: 0.09, vol: 0.1, lp: 1500 });
      tone({ type: 'square', f0: 165, dur: 0.12, vol: 0.1, when: 0.11, lp: 1500 });
      noise({ ftype: 'highpass', f0: 3000, dur: 0.6, vol: 0.06, when: 0.05 });
    },
    cooled() { tone({ type: 'sine', f0: 1320, dur: 0.07, vol: 0.06 }); },
    ui() { tone({ type: 'sine', f0: 1400, dur: 0.04, vol: 0.06 }); },
    uiSelect() { tone({ type: 'triangle', f0: 900, f1: 1800, dur: 0.08, vol: 0.08 }); },
    beep(hi) { tone({ type: 'square', f0: hi ? 1320 : 660, dur: hi ? 0.5 : 0.14, vol: 0.12, lp: 3000 }); },
    streak() {
      [440, 660, 880, 1320].forEach((f, i) => tone({ type: 'sawtooth', f0: f, dur: 0.18, vol: 0.06, when: i * 0.07, lp: 3000 }));
    },
    win() {
      [523, 659, 784, 1046, 784, 1046, 1318].forEach((f, i) => tone({ type: 'square', f0: f, dur: 0.22, vol: 0.08, when: i * 0.13, lp: 3500 }));
    },
    lose() {
      [392, 370, 349, 262].forEach((f, i) => tone({ type: 'sawtooth', f0: f, dur: 0.35, vol: 0.08, when: i * 0.22, lp: 1500 }));
    },
    slash(v = 1, pan = 0) {
      noise({ ftype: 'bandpass', f0: 1200, f1: 5200, dur: 0.14, vol: 0.14 * v, pan, q: 1.2 });
    },
    stab(v = 1, pan = 0) {
      tone({ type: 'square', f0: 220, f1: 70, dur: 0.12, vol: 0.12 * v, pan, lp: 1200 });
      noise({ f0: 700, dur: 0.08, vol: 0.12 * v, pan, q: 1 });
    },
    swap() {
      tone({ type: 'square', f0: 900, dur: 0.03, vol: 0.05, lp: 3000 });
      tone({ type: 'square', f0: 600, dur: 0.04, vol: 0.05, lp: 3000, when: 0.05 });
    },
    jump(v = 1, pan = 0) {
      tone({ type: 'sine', f0: 220, f1: 660, dur: 0.18, vol: 0.12 * v, pan });
      noise({ ftype: 'highpass', f0: 1500, f1: 5000, dur: 0.15, vol: 0.06 * v, pan });
    },
    fall() {
      tone({ type: 'sawtooth', f0: 700, f1: 60, dur: 0.8, vol: 0.12, lp: 1800 });
      noise({ ftype: 'lowpass', f0: 2000, f1: 200, dur: 0.8, vol: 0.12 });
    },
    land() {
      tone({ type: 'sine', f0: 140, f1: 50, dur: 0.12, vol: 0.18 });
      noise({ f0: 600, dur: 0.06, vol: 0.08, q: 0.8 });
    },
    headshot() {
      tone({ type: 'square', f0: 2400, f1: 3200, dur: 0.08, vol: 0.08, lp: 6000 });
      tone({ type: 'sine', f0: 3600, dur: 0.12, vol: 0.07, when: 0.04 });
    },
    reload() {
      noise({ f0: 2500, dur: 0.05, vol: 0.1, q: 3 });
      tone({ type: 'square', f0: 300, f1: 180, dur: 0.06, vol: 0.06, lp: 1500, when: 0.02 });
    },
    zone() { tone({ type: 'sine', f0: 1046, dur: 0.06, vol: 0.05 }); },
  };

  // ---- music: small step sequencer with lookahead scheduling ----
  const music = { on: false, mode: 'menu', step: 0, next: 0, timer: null };
  const BPM = 124, STEP = 60 / BPM / 4;
  const bassA = [45, 0, 45, 45, 0, 45, 48, 0, 43, 0, 43, 43, 0, 43, 47, 0];
  const bassB = [41, 0, 41, 41, 0, 41, 45, 0, 43, 0, 43, 43, 0, 45, 47, 48];
  const arp = [69, 72, 76, 79, 76, 72, 69, 76];
  const midi = n => 440 * Math.pow(2, (n - 69) / 12);
  let bar = 0;

  function schedStep(s, t) {
    const when = t - ctx.currentTime;
    const battle = music.mode === 'battle';
    const bass = (bar % 4 < 2 ? bassA : bassB)[s];
    if (bass) tone({ type: 'sawtooth', f0: midi(bass), dur: STEP * 1.6, vol: 0.12, lp: battle ? 900 : 500, q: 6, when, dest: musicBus });
    if (battle) {
      if (s % 4 === 0) tone({ type: 'sine', f0: 150, f1: 38, dur: 0.22, vol: 0.5, when, dest: musicBus });
      if (s % 8 === 4) noise({ f0: 1800, dur: 0.14, vol: 0.18, when, q: 0.7, dest: musicBus });
      if (s % 2 === 1) noise({ ftype: 'highpass', f0: 8000, dur: 0.04, vol: 0.08, when, dest: musicBus });
      if (s % 2 === 0) tone({ type: 'square', f0: midi(arp[(s / 2 + bar) % 8] + (bar % 4 < 2 ? 0 : -4)), dur: STEP * 0.8, vol: 0.025, lp: 2500, when, dest: musicBus });
    } else {
      if (s % 4 === 2) noise({ ftype: 'highpass', f0: 7000, dur: 0.05, vol: 0.05, when, dest: musicBus });
      if (s % 4 === 0) tone({ type: 'triangle', f0: midi(arp[(s / 4 + bar * 2) % 8] + 12), dur: STEP * 3, vol: 0.03, when, dest: musicBus });
      if (s === 0) tone({ type: 'sine', f0: 110, f1: 40, dur: 0.3, vol: 0.25, when, dest: musicBus });
    }
  }
  function tick() {
    if (!ctx || !music.on) return;
    while (music.next < ctx.currentTime + 0.12) {
      schedStep(music.step, music.next);
      music.next += STEP;
      music.step = (music.step + 1) % 16;
      if (music.step === 0) bar++;
    }
  }
  function playMusic(mode) {
    if (!ctx) return;
    music.mode = mode;
    if (!music.on) {
      music.on = true; music.step = 0; music.next = ctx.currentTime + 0.05;
      music.timer = setInterval(tick, 25);
    }
  }
  function stopMusic() { music.on = false; clearInterval(music.timer); }

  function speak(text) {
    if (!voiceOn || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.05; u.pitch = 0.55; u.volume = Math.min(1, vol.master * 1.1);
      window.speechSynthesis.speak(u);
    } catch (e) { /* speech unavailable */ }
  }

  return { init, setVolume, setVoice, sfx, chargeStart, chargeUpdate, chargeStop, playMusic, stopMusic, speak, get ready() { return !!ctx; } };
})();
