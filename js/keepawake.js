/**
 * Keep phone from sleeping mid-session.
 * 1) Screen Wake Lock API (best)
 * 2) Silent looping audio (helps some Android browsers keep the page "active")
 */
window.NightDriftKeepAwake = (function () {
  let wakeLock = null;
  let enabled = true;
  let silentCtx = null;
  let silentNodes = [];
  let reacquireBound = false;

  function isSupported() {
    return typeof navigator !== "undefined" && "wakeLock" in navigator;
  }

  function setEnabled(on) {
    enabled = !!on;
    if (!enabled) release();
  }

  function isEnabled() {
    return enabled;
  }

  async function requestWakeLock() {
    if (!enabled || !isSupported()) return false;
    try {
      // Re-request if already held but released by browser
      if (wakeLock && !wakeLock.released) return true;
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => {
        /* browser may release on tab hide; we re-request on visible */
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  function stopSilentAudio() {
    silentNodes.forEach((n) => {
      try {
        if (n.stop) n.stop();
        if (n.disconnect) n.disconnect();
      } catch (_) {
        /* ignore */
      }
    });
    silentNodes = [];
    if (silentCtx) {
      try {
        silentCtx.close();
      } catch (_) {
        /* ignore */
      }
      silentCtx = null;
    }
  }

  /** Near-silent tone so mobile browsers treat the page as playing media. */
  async function startSilentAudio() {
    stopSilentAudio();
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      silentCtx = new AC();
      if (silentCtx.state === "suspended") await silentCtx.resume();

      const osc = silentCtx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = 40;

      const gain = silentCtx.createGain();
      // Extremely quiet — shouldn't be noticeable over ambient
      gain.gain.value = 0.0008;

      osc.connect(gain);
      gain.connect(silentCtx.destination);
      osc.start();
      silentNodes.push(osc, gain);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function acquire() {
    if (!enabled) return { wakeLock: false, silent: false };
    if (!reacquireBound) {
      reacquireBound = true;
      document.addEventListener("visibilitychange", onVisibility);
    }
    const wl = await requestWakeLock();
    const silent = await startSilentAudio();
    return { wakeLock: wl, silent };
  }

  async function onVisibility() {
    if (!enabled) return;
    if (document.visibilityState === "visible") {
      await requestWakeLock();
      if (silentCtx && silentCtx.state === "suspended") {
        try {
          await silentCtx.resume();
        } catch (_) {
          /* ignore */
        }
      }
    }
  }

  function release() {
    stopSilentAudio();
    if (wakeLock) {
      try {
        wakeLock.release();
      } catch (_) {
        /* ignore */
      }
      wakeLock = null;
    }
  }

  return {
    isSupported,
    setEnabled,
    isEnabled,
    acquire,
    release,
    requestWakeLock
  };
})();
