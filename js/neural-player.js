/**
 * Plays pre-generated Grok TTS MP3s with Media Session support
 * (lock-screen / notification media controls on Android & iOS).
 */
window.NightDriftNeural = (function () {
  let audioEl = null;
  let onStatus = null;
  let onDone = null;
  let onStop = null;
  let onPlaybackChange = null;
  let active = false;
  let sessionMeta = { title: "Night Drift", artist: "Night Drift" };
  let positionTimer = null;
  const SEEK_STEP = 30;

  function ensureEl() {
    if (audioEl) return audioEl;
    audioEl = new Audio();
    audioEl.preload = "auto";
    audioEl.setAttribute("playsinline", "true");
    // Helps some Android notification controls treat this as real media
    try {
      audioEl.setAttribute("controlslist", "nodownload");
    } catch (_) {
      /* ignore */
    }
    // Keep element in the document — improves Media Session reliability on Android Chrome
    try {
      audioEl.setAttribute("id", "nd-neural-audio");
      audioEl.style.display = "none";
      if (document.body && !document.getElementById("nd-neural-audio")) {
        document.body.appendChild(audioEl);
      }
    } catch (_) {
      /* ignore */
    }

    audioEl.addEventListener("ended", () => {
      active = false;
      stopPositionLoop();
      clearMediaSession();
      emitPlayback();
      if (onDone) onDone();
    });
    audioEl.addEventListener("error", () => {
      active = false;
      stopPositionLoop();
      if (onStatus) onStatus("Could not load neural audio file.");
      emitPlayback();
      if (onDone) onDone();
    });
    audioEl.addEventListener("timeupdate", () => {
      emitPlayback();
      updatePositionState();
    });
    audioEl.addEventListener("play", () => {
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "playing";
        } catch (_) {
          /* ignore */
        }
      }
      emitPlayback();
      updatePositionState();
    });
    audioEl.addEventListener("pause", () => {
      if ("mediaSession" in navigator && active) {
        try {
          navigator.mediaSession.playbackState = "paused";
        } catch (_) {
          /* ignore */
        }
      }
      emitPlayback();
      updatePositionState();
    });
    audioEl.addEventListener("loadedmetadata", () => {
      emitPlayback();
      updatePositionState();
    });
    audioEl.addEventListener("durationchange", () => {
      emitPlayback();
      updatePositionState();
    });
    audioEl.addEventListener("seeking", () => emitPlayback());
    audioEl.addEventListener("seeked", () => {
      emitPlayback();
      updatePositionState();
    });
    return audioEl;
  }

  function emitPlayback() {
    if (!onPlaybackChange) return;
    const el = audioEl;
    onPlaybackChange({
      active: active,
      playing: !!(active && el && !el.paused && !el.ended),
      paused: !!(active && el && el.paused && !el.ended),
      currentTime: el && Number.isFinite(el.currentTime) ? el.currentTime : 0,
      duration:
        el && Number.isFinite(el.duration) && el.duration !== Infinity
          ? el.duration
          : 0
    });
  }

  function setHandlers(h) {
    onStatus = (h && h.onStatus) || null;
    onDone = (h && h.onDone) || null;
    onStop = (h && h.onStop) || null;
    onPlaybackChange = (h && h.onPlaybackChange) || null;
  }

  function artworkList() {
    try {
      const base = document.baseURI || location.href;
      const svg = new URL("icons/icon.svg", base).href;
      return [
        { src: svg, sizes: "any", type: "image/svg+xml" },
        { src: svg, sizes: "512x512", type: "image/svg+xml" },
        { src: svg, sizes: "192x192", type: "image/svg+xml" }
      ];
    } catch (_) {
      return [{ src: "icons/icon.svg", sizes: "any", type: "image/svg+xml" }];
    }
  }

  function safeSetAction(name, handler) {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler(name, handler);
    } catch (_) {
      /* action not supported on this browser */
    }
  }

  function bindMediaSessionActions() {
    if (!("mediaSession" in navigator)) return;

    safeSetAction("play", async function () {
      const el = ensureEl();
      if (!active || !el.src) return;
      try {
        await el.play();
        navigator.mediaSession.playbackState = "playing";
        if (onStatus) onStatus("Playing Grok voice");
        emitPlayback();
      } catch (e) {
        if (onStatus) onStatus("Tap Play in the app to resume.");
      }
    });

    safeSetAction("pause", function () {
      const el = ensureEl();
      if (!active) return;
      el.pause();
      try {
        navigator.mediaSession.playbackState = "paused";
      } catch (_) {
        /* ignore */
      }
      if (onStatus) onStatus("Paused");
      emitPlayback();
    });

    safeSetAction("stop", function () {
      // Do not fire onDone (that would look like track finished / may start a repeat)
      stop(false);
      if (onStop) onStop();
      else if (onStatus) onStatus("Stopped");
    });

    safeSetAction("seekbackward", function (details) {
      const step =
        details && details.seekOffset ? Number(details.seekOffset) : SEEK_STEP;
      seekBy(-(Number.isFinite(step) && step > 0 ? step : SEEK_STEP));
    });

    safeSetAction("seekforward", function (details) {
      const step =
        details && details.seekOffset ? Number(details.seekOffset) : SEEK_STEP;
      seekBy(Number.isFinite(step) && step > 0 ? step : SEEK_STEP);
    });

    safeSetAction("seekto", function (details) {
      if (!details) return;
      if (details.fastSeek && audioEl && typeof audioEl.fastSeek === "function") {
        try {
          audioEl.fastSeek(details.seekTime);
          updatePositionState();
          emitPlayback();
          return;
        } catch (_) {
          /* fall through */
        }
      }
      if (typeof details.seekTime === "number") {
        seekTo(details.seekTime);
      }
    });

    // Not a multi-track queue; clear skip handlers so Android does not show broken buttons
    safeSetAction("previoustrack", null);
    safeSetAction("nexttrack", null);
  }

  function setMediaSession(title, artist) {
    if (!("mediaSession" in navigator)) return;
    sessionMeta = {
      title: title || "Night Drift",
      artist: artist || "Night Drift"
    };
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: sessionMeta.title,
        artist: sessionMeta.artist,
        album: "Sleep sessions",
        artwork: artworkList()
      });
      navigator.mediaSession.playbackState = "playing";
    } catch (_) {
      /* older browsers */
    }
    bindMediaSessionActions();
    updatePositionState();
  }

  function updatePositionState() {
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) {
      return;
    }
    if (!audioEl || !active) return;
    const duration = audioEl.duration;
    const position = audioEl.currentTime;
    if (!Number.isFinite(duration) || duration <= 0 || duration === Infinity) return;
    if (!Number.isFinite(position) || position < 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: duration,
        playbackRate: audioEl.playbackRate || 1,
        position: Math.min(position, duration)
      });
    } catch (_) {
      /* ignore invalid state */
    }
  }

  function startPositionLoop() {
    stopPositionLoop();
    // Android often needs periodic position updates while screen is off
    positionTimer = setInterval(function () {
      if (!active) return;
      updatePositionState();
    }, 1000);
  }

  function stopPositionLoop() {
    if (positionTimer) {
      clearInterval(positionTimer);
      positionTimer = null;
    }
  }

  function clearMediaSession() {
    stopPositionLoop();
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.playbackState = "none";
      navigator.mediaSession.metadata = null;
      if (navigator.mediaSession.setPositionState) {
        try {
          navigator.mediaSession.setPositionState(null);
        } catch (_) {
          /* some browsers reject null */
        }
      }
    } catch (_) {
      /* ignore */
    }
  }

  function clampTime(t) {
    const el = ensureEl();
    const d =
      Number.isFinite(el.duration) && el.duration !== Infinity ? el.duration : 0;
    if (!Number.isFinite(t)) return 0;
    if (d <= 0) return Math.max(0, t);
    return Math.max(0, Math.min(d, t));
  }

  function seekTo(seconds) {
    if (!active || !audioEl) return false;
    try {
      audioEl.currentTime = clampTime(seconds);
      updatePositionState();
      emitPlayback();
      return true;
    } catch (_) {
      return false;
    }
  }

  function seekBy(deltaSeconds) {
    if (!active || !audioEl) return false;
    return seekTo((audioEl.currentTime || 0) + deltaSeconds);
  }

  async function play(url, meta) {
    const el = ensureEl();
    stop(false);
    active = true;
    el.src = url;
    el.currentTime = 0;
    setMediaSession(meta && meta.title, meta && meta.artist);
    if (onStatus) onStatus("Loading Grok voice…");
    try {
      await el.play();
      startPositionLoop();
      updatePositionState();
      emitPlayback();
      if (onStatus) {
        onStatus("Playing Grok voice — use notification / lock-screen controls");
      }
      return true;
    } catch (e) {
      active = false;
      stopPositionLoop();
      emitPlayback();
      if (onStatus) onStatus("Playback blocked — tap Play again.");
      return false;
    }
  }

  function pause() {
    if (!audioEl || !active) return;
    audioEl.pause();
    if ("mediaSession" in navigator) {
      try {
        navigator.mediaSession.playbackState = "paused";
      } catch (_) {
        /* ignore */
      }
    }
    updatePositionState();
    emitPlayback();
  }

  async function resume() {
    if (!audioEl || !active) return false;
    try {
      await audioEl.play();
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "playing";
        } catch (_) {
          /* ignore */
        }
      }
      startPositionLoop();
      updatePositionState();
      emitPlayback();
      return true;
    } catch (_) {
      emitPlayback();
      return false;
    }
  }

  async function togglePlayPause() {
    if (!active || !audioEl) return "idle";
    if (audioEl.paused) {
      const ok = await resume();
      return ok ? "playing" : "paused";
    }
    pause();
    return "paused";
  }

  function stop(notifyDone) {
    if (notifyDone === undefined) notifyDone = true;
    stopPositionLoop();
    if (!audioEl) {
      active = false;
      emitPlayback();
      return;
    }
    try {
      audioEl.pause();
      audioEl.removeAttribute("src");
      audioEl.load();
    } catch (_) {
      /* ignore */
    }
    active = false;
    clearMediaSession();
    emitPlayback();
    if (notifyDone && onDone) onDone();
  }

  function isActive() {
    return active && audioEl && !audioEl.paused;
  }

  function isPaused() {
    return active && audioEl && audioEl.paused;
  }

  function isSessionActive() {
    return active;
  }

  function getCurrentTime() {
    return audioEl && Number.isFinite(audioEl.currentTime) ? audioEl.currentTime : 0;
  }

  function getDuration() {
    if (!audioEl) return 0;
    const d = audioEl.duration;
    return Number.isFinite(d) && d !== Infinity ? d : 0;
  }

  function setVolume(v) {
    ensureEl().volume = Math.max(0, Math.min(1, v));
  }

  return {
    setHandlers,
    play,
    pause,
    resume,
    togglePlayPause,
    stop,
    seekTo,
    seekBy,
    isActive,
    isPaused,
    isSessionActive,
    getCurrentTime,
    getDuration,
    setVolume,
    SEEK_STEP
  };
})();
