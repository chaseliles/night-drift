/**
 * Procedural ambient audio for Night Drift (no external audio files).
 */
window.NightDriftAudio = (function () {
  let ctx = null;
  let master = null;
  let currentType = "none";
  let nodes = [];
  let fadeTimer = null;
  let intendedGain = 0.35;
  let ambientPaused = false;

  function ensureContext() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = intendedGain;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended" && !ambientPaused) {
      return ctx.resume();
    }
    return Promise.resolve();
  }

  function stopAll() {
    if (fadeTimer) {
      clearInterval(fadeTimer);
      fadeTimer = null;
    }
    ambientPaused = false;
    nodes.forEach((n) => {
      try {
        if (n.stop) n.stop();
        if (n.disconnect) n.disconnect();
      } catch (_) {
        /* ignore */
      }
    });
    nodes = [];
    currentType = "none";
  }

  function noiseBuffer(seconds) {
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * seconds;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  function startWaves() {
    const buffer = noiseBuffer(4);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 520;
    filter.Q.value = 0.7;

    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 280;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const swell = ctx.createGain();
    swell.gain.value = 0.22;

    const swellLfo = ctx.createOscillator();
    swellLfo.frequency.value = 0.05;
    const swellDepth = ctx.createGain();
    swellDepth.gain.value = 0.12;
    swellLfo.connect(swellDepth);
    swellDepth.connect(swell.gain);

    src.connect(filter);
    filter.connect(swell);
    swell.connect(master);

    src.start();
    lfo.start();
    swellLfo.start();
    nodes.push(src, filter, lfo, lfoGain, swell, swellLfo, swellDepth);
  }

  function startPad() {
    const freqs = [110, 164.81, 220];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 1 ? "triangle" : "sine";
      osc.frequency.value = f;

      const g = ctx.createGain();
      g.gain.value = 0.04;

      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.03 + i * 0.01;
      const depth = ctx.createGain();
      depth.gain.value = 0.015;
      lfo.connect(depth);
      depth.connect(g.gain);

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 600;

      osc.connect(filter);
      filter.connect(g);
      g.connect(master);
      osc.start();
      lfo.start();
      nodes.push(osc, g, lfo, depth, filter);
    });
  }

  function startRain() {
    const buffer = noiseBuffer(2);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 900;

    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 4200;

    const g = ctx.createGain();
    g.gain.value = 0.08;

    src.connect(hp);
    hp.connect(lp);
    lp.connect(g);
    g.connect(master);
    src.start();
    nodes.push(src, hp, lp, g);
  }

  /** Soft brown noise — deep, steady hush (like a distant fan). */
  function startBrown() {
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * 4;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Leaky integrator → brown-ish noise, kept in range
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 280;
    lp.Q.value = 0.5;

    const g = ctx.createGain();
    g.gain.value = 0.16;

    src.connect(lp);
    lp.connect(g);
    g.connect(master);
    src.start();
    nodes.push(src, lp, g);
  }

  /**
   * Sparse distant wind chimes — soft metallic tones at irregular intervals.
   * Not busy or sparkly; meant to sit under a guide voice.
   */
  function startChimes() {
    const bus = ctx.createGain();
    bus.gain.value = 0.11;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 2400;

    // Soft reverb-ish tail via convolver-free delay + feedback
    const delay = ctx.createDelay(2.0);
    delay.delayTime.value = 0.45;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.28;
    const delayMix = ctx.createGain();
    delayMix.gain.value = 0.35;

    bus.connect(filter);
    filter.connect(master);
    filter.connect(delay);
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(delayMix);
    delayMix.connect(master);

    // Pentatonic-ish calm chime set (Hz)
    const tones = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
    let stopped = false;
    let timer = null;

    function strike() {
      if (stopped || currentType !== "chimes") return;
      const now = ctx.currentTime;
      const f = tones[Math.floor(Math.random() * tones.length)];
      const partials = [1, 2.76, 5.4]; // slightly inharmonic, bell-like
      partials.forEach((mult, i) => {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = f * mult;
        const g = ctx.createGain();
        const peak = 0.045 / (i + 1);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(peak, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 2.8 + i * 0.4);
        osc.connect(g);
        g.connect(bus);
        osc.start(now);
        osc.stop(now + 4);
        nodes.push(osc, g);
      });
      // Next strike: 4–11 seconds (sparse)
      const wait = 4000 + Math.random() * 7000;
      timer = setTimeout(strike, wait);
    }

    // First chime after a short calm gap
    timer = setTimeout(strike, 1500 + Math.random() * 2000);

    // Stash cancel hook on a dummy object so stopAll can clear timeout
    const ctl = {
      stop: function () {
        stopped = true;
        if (timer) clearTimeout(timer);
      },
      disconnect: function () {}
    };
    nodes.push(bus, filter, delay, feedback, delayMix, ctl);
  }

  async function play(type) {
    ambientPaused = false;
    await ensureContext();
    if (ctx && ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch (_) {
        /* ignore */
      }
    }
    stopAll();
    ambientPaused = false;
    currentType = type || "none";
    if (currentType === "none") return;
    master.gain.setTargetAtTime(intendedGain, ctx.currentTime, 0.05);
    if (currentType === "waves") startWaves();
    else if (currentType === "pad") startPad();
    else if (currentType === "rain") startRain();
    else if (currentType === "brown") startBrown();
    else if (currentType === "chimes") startChimes();
  }

  function setVolume(pct) {
    intendedGain = Math.max(0, Math.min(1, pct / 100));
    if (master && ctx && !ambientPaused) {
      master.gain.setTargetAtTime(intendedGain, ctx.currentTime, 0.05);
    }
  }

  /** Pause ambient without tearing down the graph (pairs with voice pause). */
  function pause() {
    if (!isPlaying() || !ctx) return;
    ambientPaused = true;
    if (master) {
      try {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.02);
      } catch (_) {
        /* ignore */
      }
    }
    if (ctx.state === "running") {
      try {
        ctx.suspend();
      } catch (_) {
        /* ignore */
      }
    }
  }

  /** Resume after pause(); no-op if ambient was stopped or never started. */
  async function resume() {
    if (!ambientPaused) return;
    if (!isPlaying() || !ctx) {
      ambientPaused = false;
      return;
    }
    ambientPaused = false;
    try {
      if (ctx.state === "suspended") await ctx.resume();
    } catch (_) {
      /* ignore */
    }
    if (master) {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(intendedGain, ctx.currentTime, 0.05);
    }
  }

  function isPaused() {
    return ambientPaused && isPlaying();
  }

  function isPlaying() {
    return currentType !== "none" && nodes.length > 0;
  }

  function getType() {
    return currentType;
  }

  /** Linear fade to silence over durationMs, then stop. */
  function fadeOut(durationMs = 120000) {
    if (!master || !ctx || !isPlaying()) return Promise.resolve();
    if (fadeTimer) {
      clearInterval(fadeTimer);
      fadeTimer = null;
    }
    const start = ctx.currentTime;
    const startGain = master.gain.value;
    const seconds = durationMs / 1000;
    master.gain.cancelScheduledValues(start);
    master.gain.setValueAtTime(startGain, start);
    master.gain.linearRampToValueAtTime(0.0001, start + seconds);

    return new Promise((resolve) => {
      fadeTimer = setTimeout(() => {
        stopAll();
        master.gain.setValueAtTime(intendedGain, ctx.currentTime);
        fadeTimer = null;
        resolve();
      }, durationMs + 50);
    });
  }

  function stop() {
    stopAll();
  }

  return {
    play,
    stop,
    pause,
    resume,
    setVolume,
    isPlaying,
    isPaused,
    getType,
    fadeOut,
    ensureContext
  };
})();
