/**
 * Built-in narration via Web Speech API (no API keys).
 * Speaks line-by-line with growing silence toward the end of the session.
 */
window.NightDriftSpeech = (function () {
  let lines = [];
  let index = 0;
  let paused = false;
  let playing = false;
  let stopRequested = false;
  let pauseTimer = null;
  let preferredVoiceURI = "";
  let genderPreference = "female"; // "female" | "male"
  let rate = 0.78;
  let pitch = 0.85;
  let volume = 0.7;
  let onStatus = null;
  let onLine = null;
  let onDone = null;
  let watchdogTimer = null;

  const FEMALE_NAMES =
    /\b(female|woman|zira|samantha|moira|karen|serena|aria|jenny|sonia|emma|susan|fiona|victoria|hazel|catherine|linda|heather|joanna|kendra|kimberly|salli|ivy|amy|emily|lisa|michelle|ashley|olivia|ava|isabella|sophia|charlotte|mia|amelia|harper|evelyn|abigail|elizabeth|sofia|camila|victoria|scarlett|penelope|layla|nora|riley|zoey|aurora|savannah|brooklyn|bella|claire|skylar|lucy|paisley|eleanor|natalie|hannah|lillian|addison|aubrey|ellie|stella|natalia|leah|hazel|violet|aurora|savannah|audrey|skylar|bella|lucy|anna|eva|grace|chloe|zoe|lily|ella|maya|nova|luna|google uk english female|microsoft zira|microsoft jenny|microsoft aria)\b/i;

  const MALE_NAMES =
    /\b(male|man|david|mark|daniel|george|james|john|robert|michael|william|richard|joseph|thomas|charles|christopher|matthew|anthony|donald|steven|paul|andrew|joshua|kenneth|kevin|brian|george|timothy|ronald|edward|jason|jeffrey|ryan|jacob|gary|nicholas|eric|jonathan|stephen|larry|justin|scott|brandon|benjamin|samuel|raymond|gregory|frank|alexander|patrick|jack|dennis|jerry|tyler|aaron|jose|henry|adam|douglas|nathan|peter|zachary|kyle|noah|ethan|jeremy|walter|christian|keith|roger|terry|austin|sean|gerald|carl|harold|dylan|arthur|lawrence|jordan|jesse|bryan|billy|bruce|gabriel|joe|logan|albert|willie|alan|eugene|russell|vincent|philip|bobby|johnny|bradley|alex|guy|fred|tom|microsoft david|microsoft mark|microsoft guy|google uk english male|ravi|shaun|lee)\b/i;

  function supported() {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }

  function setHandlers(handlers) {
    onStatus = handlers.onStatus || null;
    onLine = handlers.onLine || null;
    onDone = handlers.onDone || null;
  }

  function notify(msg) {
    if (onStatus) onStatus(msg);
  }

  function getVoices() {
    if (!supported()) return [];
    return window.speechSynthesis.getVoices() || [];
  }

  function voiceLabel(voice) {
    return `${voice.name || ""} ${voice.lang || ""} ${voice.voiceURI || ""}`.toLowerCase();
  }

  /** Guess gender from voice name (browsers rarely expose real gender metadata). */
  function guessGender(voice) {
    const n = voiceLabel(voice);
    // Explicit tags win
    if (/\bfemale\b|\bwoman\b/.test(n) && !/\bmale\b/.test(n)) return "female";
    if (/\bmale\b|\bman\b|\bguy\b/.test(n) && !/\bfemale\b/.test(n)) return "male";

    const femaleHit = FEMALE_NAMES.test(n);
    const maleHit = MALE_NAMES.test(n);
    // Reset lastIndex if engines ever mark these global
    FEMALE_NAMES.lastIndex = 0;
    MALE_NAMES.lastIndex = 0;

    if (femaleHit && !maleHit) return "female";
    if (maleHit && !femaleHit) return "male";
    if (femaleHit && maleHit) {
      if (/female|woman|zira|samantha|aria|jenny|hazel/.test(n)) return "female";
      if (/male|man|david|mark|guy|james|george/.test(n)) return "male";
    }
    return "unknown";
  }

  /** Prefer US English; push Australian (and other non-US) accents down. */
  function localeScore(v) {
    const lang = (v.lang || "").toLowerCase().replace("_", "-");
    const n = voiceLabel(v);
    let score = 0;

    if (lang === "en-us" || lang.startsWith("en-us") || /en-us|en_us|united states|us english|\busa\b/.test(n)) {
      score += 40;
    } else if (lang === "en" && !/en-(au|gb|in|ie|za|nz|ca)/.test(n) && !/australian|british|india|ireland|south africa|new zealand|canadian/.test(n)) {
      score += 20; // bare "en" — ok, not ideal
    } else if (/en-gb|en_gb|british|uk english/.test(lang + " " + n)) {
      score += 5;
    } else if (/en-ca|en_ca|canadian/.test(lang + " " + n)) {
      score += 8;
    } else if (/en/.test(lang)) {
      score += 4;
    } else {
      score -= 10;
    }

    // Explicitly demote Australian accents
    if (/en-au|en_au|australian|australia|\bau\b/.test(lang + " " + n)) {
      score -= 50;
    }

    return score;
  }

  function qualityScore(v, gender) {
    const n = voiceLabel(v);
    let score = localeScore(v);

    if (/natural|neural|premium|enhanced|online|wavenet|studio|desktop/.test(n)) score += 8;
    if (/microsoft|google|apple|siri|amazon|polly/.test(n)) score += 4;
    if (/robot|compact|espeak|dummy|mobile/.test(n)) score -= 6;

    const g = guessGender(v);
    if (gender === "male") {
      if (g === "male") score += 25;
      if (g === "female") score -= 40; // never prefer a female voice for male mode
      if (g === "unknown") score -= 5;
      // Strong male name hits
      if (/\b(david|mark|james|george|guy|richard|thomas|microsoft david|microsoft mark|microsoft guy)\b/.test(n)) {
        score += 12;
      }
    } else {
      if (g === "female") score += 25;
      if (g === "male") score -= 40;
      if (g === "unknown") score -= 5;
      if (/\b(zira|samantha|aria|jenny|hazel|susan|linda|microsoft zira|microsoft jenny|microsoft aria)\b/.test(n)) {
        score += 12;
      }
    }

    return score;
  }

  function sortVoices(pool, gender) {
    return pool.slice().sort((a, b) => qualityScore(b, gender) - qualityScore(a, gender));
  }

  function voicesForGender(gender) {
    const voices = getVoices();
    const g = gender === "male" ? "male" : "female";

    // Prefer correctly gendered voices, US-first via sort
    let matched = voices.filter((v) => guessGender(v) === g);
    if (matched.length) return sortVoices(matched, g);

    // Next: unknown-gender English, still US-first (better than wrong gender)
    let enUnknown = voices.filter(
      (v) => /en/i.test(v.lang || "") && guessGender(v) === "unknown"
    );
    if (enUnknown.length) return sortVoices(enUnknown, g);

    // Last resort: any English, still ranked (wrong gender heavily penalized)
    const en = voices.filter((v) => /en/i.test(v.lang || ""));
    return sortVoices(en.length ? en : voices, g);
  }

  /** Best voice for the requested gender (US preferred). */
  function pickDefaultVoice(gender) {
    const g = gender || genderPreference || "female";
    const pool = voicesForGender(g);
    if (!pool.length) return null;
    return pool[0];
  }

  function resolveVoice() {
    const voices = getVoices();
    if (!voices.length) return null;

    // Explicit pick from dropdown — but reject clear wrong-gender or AU if better exists
    if (preferredVoiceURI) {
      const match = voices.find(
        (v) => v.voiceURI === preferredVoiceURI || v.name === preferredVoiceURI
      );
      if (match) {
        const g = guessGender(match);
        const isAu = /en-au|en_au|australian|australia/i.test(voiceLabel(match));
        const wrongGender =
          (genderPreference === "male" && g === "female") ||
          (genderPreference === "female" && g === "male");
        if (!wrongGender && !isAu) return match;
        // Fall through to auto pick for wrong gender / Australian
      }
    }
    return pickDefaultVoice(genderPreference);
  }

  function setGender(g) {
    genderPreference = g === "male" ? "male" : "female";
  }

  function getGender() {
    return genderPreference;
  }

  function setVoiceURI(uri) {
    preferredVoiceURI = uri || "";
  }

  /**
   * Strong pitch separation so male/female don't sound the same
   * when the OS reuses similar voices.
   * Range is roughly 0–2 for SpeechSynthesisUtterance.pitch
   */
  function pitchForGender() {
    if (genderPreference === "male") {
      // Deeper — user base pitch is a soft ceiling
      return Math.min(0.65, pitch * 0.75);
    }
    // Slightly higher / clearer for female guide
    return Math.min(1.15, Math.max(0.95, pitch * 1.05));
  }

  function setRate(r) {
    rate = Math.max(0.5, Math.min(1.2, r));
  }

  function setPitch(p) {
    pitch = Math.max(0.5, Math.min(1.4, p));
  }

  function setVolume(v) {
    volume = Math.max(0, Math.min(1, v));
  }

  /** Split script into speakable chunks (sentences / short lines). */
  function splitScript(script) {
    const raw = String(script || "")
      .replace(/\r\n/g, "\n")
      .trim();
    if (!raw) return [];

    const paragraphs = raw.split(/\n+/).map((p) => p.trim()).filter(Boolean);
    const chunks = [];

    paragraphs.forEach((para) => {
      // Split on sentence boundaries; keep short fragments together
      const parts = para.match(/[^.!?…]+[.!?…]+|[^.!?…]+$/g) || [para];
      parts.forEach((part) => {
        const t = part.trim();
        if (t) chunks.push(t);
      });
    });

    return chunks;
  }

  /**
   * Pause after line i grows toward the end (ms).
   * Early lines: short rest. Final lines: long quiet.
   */
  function pauseAfterMs(i, total) {
    if (total <= 1) return 800;
    const t = i / (total - 1); // 0 → 1
    // 0.9s → ~9s curve
    const ms = 900 + t * t * 8200;
    return Math.round(ms);
  }

  function clearPauseTimer() {
    if (pauseTimer) {
      clearTimeout(pauseTimer);
      pauseTimer = null;
    }
  }

  function stopWatchdog() {
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function startWatchdog() {
    stopWatchdog();
    // Mobile OS often kills speech when the screen locks; restart mid-session.
    watchdogTimer = setInterval(() => {
      if (!playing || paused || stopRequested) return;
      if (!supported()) return;
      // Intentional quiet gap between lines
      if (pauseTimer) return;
      const synth = window.speechSynthesis;
      if (synth.speaking || synth.pending) return;
      // Should be speaking a line but engine went idle — kick it
      notify("Resuming voice…");
      try {
        synth.resume();
      } catch (_) {
        /* ignore */
      }
      speakNext();
    }, 2500);
  }

  function cancelSpeech() {
    if (!supported()) return;
    try {
      window.speechSynthesis.cancel();
    } catch (_) {
      /* ignore */
    }
  }

  function finish() {
    playing = false;
    paused = false;
    stopRequested = false;
    clearPauseTimer();
    stopWatchdog();
    notify("Session finished.");
    if (onDone) onDone();
  }

  function speakNext() {
    if (stopRequested) {
      playing = false;
      paused = false;
      return;
    }
    if (paused) return;

    if (index >= lines.length) {
      finish();
      return;
    }

    const text = lines[index];
    if (onLine) onLine(index, lines.length, text);

    const utter = new SpeechSynthesisUtterance(text);
    const voice = resolveVoice();
    if (voice) utter.voice = voice;
    // Slow a little more as we near the end
    const progress = lines.length <= 1 ? 0 : index / (lines.length - 1);
    const basePitch = pitchForGender();
    utter.rate = Math.max(0.55, rate - progress * 0.12);
    utter.pitch = Math.max(0.55, basePitch - progress * 0.06);
    utter.volume = volume;
    utter.lang = (voice && voice.lang) || "en-US";

    utter.onend = () => {
      if (stopRequested || paused) return;
      const wait = pauseAfterMs(index, lines.length);
      index += 1;
      if (index >= lines.length) {
        // Extra quiet tail after last line
        notify("Drifting…");
        pauseTimer = setTimeout(() => finish(), 4000);
        return;
      }
      notify(`Quiet… (${Math.round(wait / 1000)}s)`);
      pauseTimer = setTimeout(() => {
        pauseTimer = null;
        speakNext();
      }, wait);
    };

    utter.onerror = (e) => {
      // 'interrupted' / 'canceled' is normal on pause/stop
      if (e.error === "interrupted" || e.error === "canceled") {
        // On mobile, screen-lock often fires "interrupted" — watchdog will resume
        return;
      }
      notify("Voice hiccup — trying to continue…");
      // Don't fully abort; let watchdog re-kick speakNext
    };

    notify(`Speaking ${index + 1} / ${lines.length}`);
    window.speechSynthesis.speak(utter);
  }

  function play(script) {
    if (!supported()) {
      notify("This browser can’t speak text. Try Chrome or Edge.");
      return false;
    }

    stopRequested = false;
    clearPauseTimer();
    cancelSpeech();

    lines = splitScript(script);
    if (!lines.length) {
      notify("No script text to speak.");
      return false;
    }

    // Some browsers need a kick after cancel
    window.speechSynthesis.resume();

    index = 0;
    paused = false;
    playing = true;
    notify("Starting…");
    startWatchdog();
    // Tiny delay helps after cancel() on Chrome
    pauseTimer = setTimeout(() => {
      pauseTimer = null;
      speakNext();
    }, 120);
    return true;
  }

  function pause() {
    if (!playing || paused) return;
    paused = true;
    clearPauseTimer();
    if (supported()) window.speechSynthesis.pause();
    notify("Paused.");
  }

  function resume() {
    if (!playing || !paused) return;
    paused = false;
    if (supported()) {
      window.speechSynthesis.resume();
      // If nothing is queued (paused during quiet gap), continue
      if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
        speakNext();
      }
    }
    notify("Resumed.");
  }

  /** Call when page becomes visible again after screen sleep. */
  function recoverFromBackground() {
    if (!playing || paused || stopRequested) return;
    if (!supported()) return;
    try {
      window.speechSynthesis.resume();
    } catch (_) {
      /* ignore */
    }
    // If engine is dead, restart current line
    if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending && !pauseTimer) {
      notify("Picking up where we left off…");
      speakNext();
    }
  }

  function stop(notifyDone) {
    if (notifyDone === undefined) notifyDone = true;
    stopRequested = true;
    playing = false;
    paused = false;
    clearPauseTimer();
    stopWatchdog();
    cancelSpeech();
    index = 0;
    if (notifyDone) {
      notify("Stopped.");
      if (onDone) onDone();
    }
  }

  function getProgress() {
    return { index, total: lines.length, playing, paused };
  }

  function isPlaying() {
    return playing && !paused;
  }

  function isPaused() {
    return playing && paused;
  }

  function isActive() {
    return playing;
  }

  // Chrome loads voices asynchronously
  if (supported()) {
    window.speechSynthesis.onvoiceschanged = function () {
      /* voices now available for pickDefaultVoice */
    };
  }

  return {
    supported,
    getVoices,
    guessGender,
    voicesForGender,
    pickDefaultVoice,
    setGender,
    getGender,
    setVoiceURI,
    setRate,
    setPitch,
    setVolume,
    setHandlers,
    play,
    pause,
    resume,
    stop,
    recoverFromBackground,
    getProgress,
    isPlaying,
    isPaused,
    isActive,
    splitScript
  };
})();
