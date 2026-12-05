(function () {
  var APP_VER = window.NIGHT_DRIFT_APP_VER || "60";
  var STATS_KEY = "nd-session-stats";
  var SORT_KEY = "nd-sort";
  // Phone cannot write PC folders; feedback posts here and lands in F:\night-drift\feedback\
  var FEEDBACK_PORT = 8788;
  var FEEDBACK_TIMEOUT_MS = 6000;

  function appHomeUrl() {
    // Stay on the current app root. Never invent /night-drift/ (LAN root is :8787/).
    // Never build .../index.html/?v= — that 404s on IIS.
    var path = window.location.pathname || "/";
    path = path.replace(/\/index\.html?$/i, "/");
    if (path !== "/" && !/\/$/.test(path) && /\.[a-z0-9]+$/i.test(path)) {
      path = path.replace(/\/[^/]+$/, "/");
    }
    if (!/\/$/.test(path)) path += "/";
    return (
      window.location.protocol +
      "//" +
      window.location.host +
      path +
      "?v=" +
      encodeURIComponent(APP_VER) +
      "&t=" +
      Date.now()
    );
  }

  async function hardRefresh() {
    try {
      if ("caches" in window) {
        var keys = await caches.keys();
        await Promise.all(
          keys.map(function (k) {
            return caches.delete(k);
          })
        );
      }
      if ("serviceWorker" in navigator) {
        var regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(
          regs.map(function (r) {
            return r.unregister();
          })
        );
      }
    } catch (_) {
      /* ignore */
    }
    try {
      // Keep version markers so the next load does NOT auto-hardRefresh again
      // (clearing them caused an infinite reload loop on phones).
      localStorage.setItem("nd-app-ver", APP_VER);
      sessionStorage.setItem("nd-ver-reload", "1");
    } catch (_) {
      /* ignore */
    }
    window.location.replace(appHomeUrl());
  }

  try {
    var storedVer = localStorage.getItem("nd-app-ver");
    if (storedVer !== APP_VER && !sessionStorage.getItem("nd-ver-reload")) {
      sessionStorage.setItem("nd-ver-reload", "1");
      localStorage.setItem("nd-app-ver", APP_VER);
      hardRefresh();
      return;
    }
    localStorage.setItem("nd-app-ver", APP_VER);
  } catch (_) {
    /* private mode etc. */
  }

  try {
    initNightDrift();
  } catch (err) {
    console.error("Night Drift failed to start:", err);
    var list = document.getElementById("session-list");
    if (list) {
      list.innerHTML =
        "<li class='intro'>Something went wrong loading the app. Reload the page.<br><br>" +
        String(err && err.message ? err.message : err) +
        "</li>";
    }
  }

  var forceBtn = document.getElementById("force-refresh-btn");
  if (forceBtn) {
    forceBtn.addEventListener("click", function () {
      hardRefresh();
    });
  }

  function initNightDrift() {
    const sessions = window.NIGHT_DRIFT_SESSIONS || [];
    const audio = window.NightDriftAudio;
    const neural = window.NightDriftNeural;
    const keepAwake = window.NightDriftKeepAwake;

    const listEl = document.getElementById("session-list");
    const libraryView = document.getElementById("library-view");
    const playerView = document.getElementById("player-view");
    const playerTitle = document.getElementById("player-title");
    const playerMeta = document.getElementById("player-meta");
    const playerBlurb = document.getElementById("player-blurb");
    const playerStats = document.getElementById("player-stats");
    const playStatus = document.getElementById("play-status");
    const playBtn = document.getElementById("play-btn");
    const pauseBtn = document.getElementById("pause-btn");
    const stopBtn = document.getElementById("stop-btn");
    const mediaControls = document.getElementById("media-controls");
    const mediaControlsToggle = document.getElementById("media-controls-toggle");
    const mediaControlsBody = document.getElementById("media-controls-body");
    const seekSlider = document.getElementById("seek-slider");
    const seekBackBtn = document.getElementById("seek-back-btn");
    const seekFwdBtn = document.getElementById("seek-fwd-btn");
    const mediaPlayPauseBtn = document.getElementById("media-play-pause-btn");
    const timeCurrentEl = document.getElementById("time-current");
    const timeDurationEl = document.getElementById("time-duration");
    const ambientSelect = document.getElementById("ambient-select");
    const ambientVolume = document.getElementById("ambient-volume");
    const helpDialog = document.getElementById("help-dialog");
    const keepAwakeCheck = document.getElementById("keep-awake");
    const settleSelect = document.getElementById("settle-select");
    const repeatSelect = document.getElementById("repeat-select");
    const randomBtn = document.getElementById("random-btn");
    const homeBtn = document.getElementById("home-btn");
    const homeBrandBtn = document.getElementById("home-brand-btn");
    const favoriteBtn = document.getElementById("favorite-btn");
    const sessionNote = document.getElementById("session-note");
    const saveNoteBtn = document.getElementById("save-note-btn");
    const noteStatus = document.getElementById("note-status");
    const ratingHint = document.getElementById("rating-hint");

    let activeFilter = "all";
    let activeSort = "newest";
    let currentSession = null;
    let playing = false;
    let scrubbing = false;
    let mediaUi = { active: false, playing: false, paused: false, currentTime: 0, duration: 0 };
    let settling = false;
    let playsLeft = 0;
    let playRound = 0;
    let totalRounds = 1;
    let runToken = 0;
    let settleTimer = null;
    let inPlayerView = false;
    let countedPlayForToken = -1;
    let statsCache = loadAllStats();

    if (!listEl) {
      throw new Error("session-list element missing");
    }
    if (!sessions.length) {
      listEl.innerHTML =
        "<li class='intro'>No sessions found. sessions.js may not have loaded. Pull to refresh.</li>";
      return;
    }

    function loadAllStats() {
      try {
        const raw = localStorage.getItem(STATS_KEY);
        if (!raw) return {};
        const data = JSON.parse(raw);
        return data && typeof data === "object" ? data : {};
      } catch (_) {
        return {};
      }
    }

    function saveAllStats() {
      try {
        localStorage.setItem(STATS_KEY, JSON.stringify(statsCache));
      } catch (_) {
        /* ignore */
      }
    }

    function emptyStats() {
      return {
        plays: 0,
        lastPlayed: 0,
        rating: 0,
        note: "",
        favorite: false
      };
    }

    function getStats(id) {
      if (!id) return emptyStats();
      if (!statsCache[id]) statsCache[id] = emptyStats();
      const s = statsCache[id];
      return {
        plays: Number(s.plays) || 0,
        lastPlayed: Number(s.lastPlayed) || 0,
        rating: Math.min(5, Math.max(0, Number(s.rating) || 0)),
        note: typeof s.note === "string" ? s.note : "",
        favorite: !!s.favorite
      };
    }

    function feedbackTargets() {
      var list = [];
      var path = window.location.pathname || "";
      if (/night-drift/i.test(path)) {
        list.push(window.location.origin + "/night-drift/feedback");
      }
      if (window.location.protocol !== "https:") {
        var host = window.location.hostname || "localhost";
        list.push("http://" + host + ":" + FEEDBACK_PORT + "/feedback");
      }
      return list;
    }

    function postFeedback(payload) {
      var targets = feedbackTargets();
      function attempt(i) {
        if (i >= targets.length) return Promise.resolve({ ok: false, error: "unreachable" });
        var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        var timer = null;
        if (ctrl) {
          timer = setTimeout(function () {
            try { ctrl.abort(); } catch (_) {}
          }, FEEDBACK_TIMEOUT_MS);
        }
        return fetch(targets[i], {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: ctrl ? ctrl.signal : undefined
        })
          .then(function (res) {
            return res.json().then(function (body) {
              return { ok: !!(res.ok && body && body.ok), body: body };
            });
          })
          .catch(function (err) {
            var msg =
              err && err.name === "AbortError"
                ? "timeout"
                : err && err.message
                  ? String(err.message)
                  : "network";
            return { ok: false, error: msg };
          })
          .then(function (result) {
            if (timer) clearTimeout(timer);
            if (result.ok) return result;
            return attempt(i + 1);
          });
      }
      return attempt(0);
    }

    function pushFeedbackToPc(id, reason) {
      if (!id) return Promise.resolve({ ok: false, body: null, error: "no-id" });
      const session = sessions.find((s) => s.id === id);
      const st = getStats(id);
      const payload = {
        sessionId: id,
        title: session ? session.title : id,
        category: session ? session.category : "",
        reason: reason || "update",
        plays: st.plays,
        lastPlayed: st.lastPlayed,
        rating: st.rating,
        note: st.note,
        favorite: st.favorite,
        client: (navigator.userAgent || "").slice(0, 160)
      };
      return postFeedback(payload);
    }

    function syncSavedFeedback() {
      Object.keys(statsCache).forEach(function (id) {
        var st = getStats(id);
        if (!st.rating && !st.note && !st.favorite && !st.plays) return;
        pushFeedbackToPc(id, "sync");
      });
    }

    function updateStats(id, patch, reason) {
      if (!id) return getStats(id);
      const next = Object.assign({}, getStats(id), patch);
      statsCache[id] = next;
      saveAllStats();
      // Mirror to PC folder (async); localStorage is only a phone cache
      pushFeedbackToPc(id, reason || "update");
      return next;
    }

    function recordPlay(id) {
      if (!id) return;
      if (countedPlayForToken === runToken) return;
      countedPlayForToken = runToken;
      const cur = getStats(id);
      updateStats(
        id,
        {
          plays: cur.plays + 1,
          lastPlayed: Date.now()
        },
        "play"
      );
    }

    function releaseKeepAwake() {
      if (keepAwake && keepAwake.release) keepAwake.release();
    }

    async function acquireKeepAwake() {
      /* Screen may sleep. Lock-screen media controls still work without a wake lock. */
      releaseKeepAwake();
    }

    function categoryLabel(cat) {
      const map = {
        mind: "Mind",
        body: "Body",
        wake: "Back to sleep",
        story: "Drift",
        science: "Science"
      };
      return map[cat] || cat;
    }

    function currentGender() {
      return localStorage.getItem("nd-gender") === "male" ? "male" : "female";
    }

    function setGenderUi(gender) {
      document.querySelectorAll(".gender-chip").forEach((chip) => {
        chip.classList.toggle("active", chip.dataset.gender === gender);
      });
    }

    function neuralUrlFor(session) {
      if (!session || !session.neural) return null;
      const g = currentGender();
      return session.neural[g] || session.neural.female || session.neural.male || null;
    }

    function getSettleSeconds() {
      const n = settleSelect ? parseInt(settleSelect.value, 10) : 15;
      return Number.isFinite(n) && n >= 0 ? n : 15;
    }

    function getRepeatCount() {
      const n = repeatSelect ? parseInt(repeatSelect.value, 10) : 1;
      return n === 2 || n === 3 ? n : 1;
    }

    function loadPrefs() {
      try {
        const settle = localStorage.getItem("nd-settle");
        if (settleSelect && settle != null && settleSelect.querySelector('option[value="' + settle + '"]')) {
          settleSelect.value = settle;
        }
        const rep = localStorage.getItem("nd-repeat");
        if (repeatSelect && (rep === "1" || rep === "2" || rep === "3")) {
          repeatSelect.value = rep;
        }
        activeSort = "newest";
        localStorage.setItem(SORT_KEY, "newest");
      } catch (_) {
        /* ignore */
      }
      setSortUi(activeSort);
    }

    function setSortUi(sort) {
      document.querySelectorAll(".sort-chip").forEach((chip) => {
        chip.classList.toggle("active", chip.dataset.sort === sort);
      });
    }

    function saveSettle() {
      try {
        if (settleSelect) localStorage.setItem("nd-settle", settleSelect.value);
      } catch (_) {
        /* ignore */
      }
    }

    function saveRepeat() {
      try {
        if (repeatSelect) localStorage.setItem("nd-repeat", repeatSelect.value);
      } catch (_) {
        /* ignore */
      }
    }

    async function neuralFileExists(url) {
      if (!url) return false;
      try {
        const res = await fetch(url, { method: "HEAD", cache: "no-cache" });
        if (res.ok) return true;
      } catch (_) {
        /* continue */
      }
      try {
        const res = await fetch(url, {
          method: "GET",
          headers: { Range: "bytes=0-1" },
          cache: "no-cache"
        });
        return res.ok || res.status === 206;
      } catch (_) {
        return false;
      }
    }

    function escapeHtml(str) {
      return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function formatLastPlayed(ts) {
      if (!ts) return "";
      const d = new Date(ts);
      if (Number.isNaN(d.getTime())) return "";
      const now = new Date();
      const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const startThat = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const dayDiff = Math.round((startToday - startThat) / 86400000);
      if (dayDiff === 0) return "today";
      if (dayDiff === 1) return "yesterday";
      if (dayDiff > 1 && dayDiff < 7) return dayDiff + " days ago";
      return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    }

    function starsText(rating) {
      if (!rating) return "";
      return "\u2605".repeat(rating) + "\u2606".repeat(5 - rating);
    }

    function statsLine(id) {
      const st = getStats(id);
      const bits = [];
      if (st.favorite) bits.push("Favorite");
      if (st.plays > 0) bits.push("Played " + st.plays + "\u00d7");
      if (st.lastPlayed) bits.push("last " + formatLastPlayed(st.lastPlayed));
      if (st.rating > 0) bits.push(starsText(st.rating));
      return bits.join(" \u00b7 ");
    }

    function sessionAddedMs(session) {
      if (!session || !session.added) return 0;
      const t = Date.parse(session.added);
      return Number.isFinite(t) ? t : 0;
    }

    /** YYYY-MM-DD → "Aug 26, 2026" (local parse, no TZ shift). */
    function formatAddedDate(iso) {
      if (!iso || typeof iso !== "string") return "";
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
      if (!m) return "";
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (Number.isNaN(d.getTime())) return "";
      return d.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric"
      });
    }

    function newestAddedIso() {
      let best = "";
      for (let i = 0; i < sessions.length; i++) {
        const a = sessions[i] && sessions[i].added;
        if (a && a > best) best = a;
      }
      return best;
    }

    function isNewSession(session) {
      // NEW = shares the latest `added` date. Next install with a newer date moves the label.
      const newest = newestAddedIso();
      return !!(newest && session && session.added === newest);
    }

    function sortedSessions(list) {
      const items = list.slice();
      items.sort(function (a, b) {
        const sa = getStats(a.id);
        const sb = getStats(b.id);
        // Favorites always float to top within any sort except pure "favorites" mode
        if (activeSort !== "favorites") {
          if (sa.favorite !== sb.favorite) return sa.favorite ? -1 : 1;
        }
        if (activeSort === "plays") {
          if (sb.plays !== sa.plays) return sb.plays - sa.plays;
          if (sb.lastPlayed !== sa.lastPlayed) return sb.lastPlayed - sa.lastPlayed;
        } else if (activeSort === "rating") {
          if (sb.rating !== sa.rating) return sb.rating - sa.rating;
          if (sb.plays !== sa.plays) return sb.plays - sa.plays;
        } else if (activeSort === "favorites") {
          if (sa.favorite !== sb.favorite) return sa.favorite ? -1 : 1;
          if (sb.plays !== sa.plays) return sb.plays - sa.plays;
        } else {
          // newest
          const da = sessionAddedMs(a);
          const db = sessionAddedMs(b);
          if (db !== da) return db - da;
        }
        return String(a.title || "").localeCompare(String(b.title || ""));
      });
      return items;
    }

    function sessionHasVoice(session, gender) {
      return !!(session && session.neural && session.neural[gender]);
    }

    function filteredSessions() {
      let list =
        activeFilter === "all"
          ? sessions.slice()
          : sessions.filter((s) => s.category === activeFilter);
      return sortedSessions(list);
    }

    function syncVoiceChooser(session) {
      const panel = document.getElementById("voice-panel");
      const female = sessionHasVoice(session, "female");
      const male = sessionHasVoice(session, "male");
      const both = female && male;
      if (panel) panel.hidden = !both;
      if (both) {
        setGenderUi(currentGender());
        return;
      }
      const only = female ? "female" : male ? "male" : currentGender();
      localStorage.setItem("nd-gender", only);
      setGenderUi(only);
    }

    function setPlaybackChrome(active) {
      const actions = document.getElementById("playback-actions");
      if (actions) actions.hidden = !active;
      if (mediaControls) mediaControls.hidden = !active;
      if (playBtn) playBtn.hidden = !!active;
    }

    function voiceNote(session) {
      const female = sessionHasVoice(session, "female");
      const male = sessionHasVoice(session, "male");
      if (female && male) return "";
      if (male) return "Male";
      if (female) return "Female";
      return "";
    }

    function ensureGenderForSession(session) {
      const g = currentGender();
      if (sessionHasVoice(session, g)) return;
      const other = g === "male" ? "female" : "male";
      if (!sessionHasVoice(session, other)) return;
      localStorage.setItem("nd-gender", other);
      setGenderUi(other);
    }

    const LAST_SECTION_KEY = "nd-last-section";
    const CATEGORY_ORDER = ["science", "mind", "body", "wake", "story"];

    function readLastSection() {
      try {
        return localStorage.getItem(LAST_SECTION_KEY) || "";
      } catch (_) {
        return "";
      }
    }

    function rememberSection(key) {
      if (!key) return;
      try {
        localStorage.setItem(LAST_SECTION_KEY, key);
      } catch (_) {
        /* ignore */
      }
    }

    function forgetSection(key) {
      try {
        if (readLastSection() === key) localStorage.removeItem(LAST_SECTION_KEY);
      } catch (_) {
        /* ignore */
      }
    }

    // Start with only the last category they opened. Everything else stays closed.
    let openSections = new Set();
    if (readLastSection()) openSections.add(readLastSection());

    function sessionCardButton(session) {
      const st = getStats(session.id);
      const btn = document.createElement("button");
      const cat = session.category || "mind";
      btn.type = "button";
      btn.className =
        "session-card cat-" + cat + (st.favorite ? " is-favorite" : "");
      const line = statsLine(session.id);
      const addedLabel = formatAddedDate(session.added);
      const showNew = isNewSession(session);
      const voiceLabel = voiceNote(session);
      btn.innerHTML =
        '<div class="meta"><span class="cat-badge cat-badge-' +
        cat +
        '">' +
        categoryLabel(cat) +
        "</span>" +
        (showNew ? '<span class="new-badge">New</span>' : "") +
        (voiceLabel
          ? '<span class="voice-badge">' + escapeHtml(voiceLabel) + "</span>"
          : "") +
        "<span>" +
        escapeHtml(session.duration) +
        "</span>" +
        (addedLabel
          ? '<span class="added-date">Added ' + escapeHtml(addedLabel) + "</span>"
          : "") +
        (st.favorite ? "<span class='fav-tag'>Favorite</span>" : "") +
        '</div><h2>' +
        escapeHtml(session.title) +
        "</h2><p>" +
        escapeHtml(session.blurb) +
        "</p>" +
        (line ? '<p class="card-stats">' + escapeHtml(line) + "</p>" : "");
      btn.addEventListener("click", function () {
        rememberSection(cat);
        openSections = new Set([cat]);
        openSession(session.id);
      });
      return btn;
    }

    function appendCards(parent, sessionsToShow) {
      sessionsToShow.forEach(function (session) {
        const li = document.createElement("li");
        li.appendChild(sessionCardButton(session));
        parent.appendChild(li);
      });
    }

    function appendSection(key, label, sessionsToShow) {
      if (!sessionsToShow.length) return;
      const open = openSections.has(key);
      const li = document.createElement("li");
      li.className = "cat-section" + (open ? " is-open" : "");
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "cat-toggle";
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.innerHTML =
        '<span class="cat-toggle-label">' +
        escapeHtml(label) +
        '</span><span class="cat-count">' +
        sessionsToShow.length +
        '</span><span class="cat-chevron" aria-hidden="true"></span>';
      const cards = document.createElement("ul");
      cards.className = "cat-cards";
      appendCards(cards, sessionsToShow);
      toggle.addEventListener("click", function () {
        const now = !li.classList.contains("is-open");
        li.classList.toggle("is-open", now);
        toggle.setAttribute("aria-expanded", now ? "true" : "false");
        if (now) {
          openSections.add(key);
          rememberSection(key);
        } else {
          openSections.delete(key);
          forgetSection(key);
        }
      });
      li.appendChild(toggle);
      li.appendChild(cards);
      listEl.appendChild(li);
    }

    function renderList() {
      const items = filteredSessions();
      listEl.innerHTML = "";
      if (!items.length) {
        listEl.innerHTML =
          activeSort === "favorites"
            ? "<li class='intro'>No favorites yet. Open a session and tap \u2606.</li>"
            : "<li class='intro'>No sessions in this filter.</li>";
        return;
      }
      let display = items;

      // Home is always grouped. An old phone sort (plays / rating / favorites)
      // used to skip this and dump every session into one flat list.
      try {
        localStorage.setItem(SORT_KEY, "newest");
      } catch (_) {
        /* ignore */
      }
      activeSort = "newest";

      const newest = display.filter(isNewSession);
      appendSection("new", "New", newest);
      CATEGORY_ORDER.forEach(function (cat) {
        const group = display.filter(function (s) {
          return (s.category || "mind") === cat;
        });
        appendSection(cat, categoryLabel(cat), group);
      });
      const known = new Set(CATEGORY_ORDER);
      const extraCats = [];
      display.forEach(function (s) {
        const c = s.category || "mind";
        if (!known.has(c) && extraCats.indexOf(c) < 0) extraCats.push(c);
      });
      extraCats.forEach(function (cat) {
        appendSection(
          cat,
          categoryLabel(cat),
          display.filter(function (s) {
            return (s.category || "mind") === cat;
          })
        );
      });
    }

    function setStarUi(rating) {
      document.querySelectorAll(".star-btn").forEach((btn) => {
        const n = parseInt(btn.dataset.star, 10);
        const on = rating > 0 && n <= rating;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      });
      if (ratingHint) {
        ratingHint.textContent = rating
          ? "Rated " + rating + " of 5. Tap again to change."
          : "Tap a star anytime. Helps us know which sessions to improve.";
      }
    }

    function setFavoriteUi(on) {
      if (!favoriteBtn) return;
      favoriteBtn.textContent = on ? "\u2605" : "\u2606";
      favoriteBtn.classList.toggle("active", !!on);
      favoriteBtn.setAttribute("aria-pressed", on ? "true" : "false");
      favoriteBtn.setAttribute("aria-label", on ? "Remove favorite" : "Favorite");
    }

    function refreshPlayerStatsUi() {
      if (!currentSession) return;
      const st = getStats(currentSession.id);
      if (playerStats) {
        const line = statsLine(currentSession.id);
        playerStats.textContent = line || "Not played yet \u00b7 rate anytime";
      }
      setFavoriteUi(st.favorite);
      setStarUi(st.rating);
      if (sessionNote) sessionNote.value = st.note || "";
      if (noteStatus) noteStatus.textContent = "";
    }

    function cancelSettle() {
      settling = false;
      if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
    }

    function bumpRun() {
      runToken += 1;
      cancelSettle();
      return runToken;
    }

    function formatTime(sec) {
      const s = Math.max(0, Math.floor(Number(sec) || 0));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      if (h > 0) {
        return h + ":" + String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0");
      }
      return m + ":" + String(r).padStart(2, "0");
    }

    function updateMediaControlUi(state) {
      if (state) mediaUi = state;
      const active = !!(mediaUi && mediaUi.active);
      const isPlaying = !!(mediaUi && mediaUi.playing);
      const isPaused = !!(mediaUi && mediaUi.paused);
      const cur = mediaUi ? mediaUi.currentTime : 0;
      const dur = mediaUi ? mediaUi.duration : 0;

      if (timeCurrentEl) timeCurrentEl.textContent = formatTime(cur);
      if (timeDurationEl) timeDurationEl.textContent = dur > 0 ? formatTime(dur) : "0:00";

      if (seekSlider && !scrubbing) {
        seekSlider.max = dur > 0 ? String(Math.floor(dur)) : "0";
        seekSlider.value = String(Math.floor(cur || 0));
        seekSlider.disabled = !active || dur <= 0;
      }

      if (seekBackBtn) seekBackBtn.disabled = !active;
      if (seekFwdBtn) seekFwdBtn.disabled = !active;
      if (mediaPlayPauseBtn) {
        mediaPlayPauseBtn.disabled = !active && !playing;
        if (!active && !playing) mediaPlayPauseBtn.textContent = "Play";
        else if (isPlaying) mediaPlayPauseBtn.textContent = "Pause";
        else if (isPaused || active) mediaPlayPauseBtn.textContent = "Resume";
        else mediaPlayPauseBtn.textContent = "Play";
      }
    }

    function setTransportIdle() {
      playing = false;
      settling = false;
      if (playBtn) {
        playBtn.disabled = false;
        playBtn.textContent = "Play";
      }
      if (pauseBtn) pauseBtn.textContent = "Pause";
      mediaUi = { active: false, playing: false, paused: false, currentTime: 0, duration: 0 };
      updateMediaControlUi(mediaUi);
      setPlaybackChrome(false);
    }

    function setTransportBusy(label) {
      playing = true;
      if (playBtn) {
        playBtn.disabled = true;
        playBtn.textContent = label || "Playing…";
      }
      if (pauseBtn) {
        pauseBtn.disabled = settling;
        pauseBtn.textContent = "Pause";
        if (settling) pauseBtn.disabled = true;
      }
      if (stopBtn) stopBtn.disabled = false;
      updateMediaControlUi(mediaUi);
      setPlaybackChrome(true);
    }

    function setTransportPlaying() {
      settling = false;
      playing = true;
      if (playBtn) {
        playBtn.disabled = true;
        playBtn.textContent =
          totalRounds > 1 ? "Playing " + playRound + "/" + totalRounds + "…" : "Playing…";
      }
      if (pauseBtn) {
        pauseBtn.disabled = false;
        pauseBtn.textContent = "Pause";
      }
      if (stopBtn) stopBtn.disabled = false;
      updateMediaControlUi(mediaUi);
      setPlaybackChrome(true);
    }

    function setTransportPaused() {
      if (playBtn) {
        playBtn.disabled = true;
        playBtn.textContent = "Paused";
      }
      if (pauseBtn) {
        pauseBtn.disabled = false;
        pauseBtn.textContent = "Resume";
      }
      if (stopBtn) stopBtn.disabled = false;
      updateMediaControlUi(mediaUi);
      setPlaybackChrome(true);
    }

    function stopVoice() {
      if (neural && neural.stop) neural.stop(false);
    }

    function stopAmbient() {
      if (audio && audio.stop) audio.stop();
    }

    function openSession(id, opts) {
      opts = opts || {};
      const session = sessions.find((s) => s.id === id);
      if (!session) return;

      stopVoice();
      cancelSettle();
      releaseKeepAwake();
      syncVoiceChooser(session);
      currentSession = session;
      playsLeft = 0;
      playRound = 0;
      totalRounds = 1;
      setTransportIdle();

      if (playerTitle) playerTitle.textContent = session.title;
      if (playerMeta) {
        const addedLabel = formatAddedDate(session.added);
        let meta =
          categoryLabel(session.category) +
          " \u00b7 " +
          session.duration +
          " \u00b7 Grok voice";
        if (isNewSession(session)) meta += " \u00b7 New";
        if (addedLabel) meta += " \u00b7 Added " + addedLabel;
        playerMeta.textContent = meta;
      }
      if (playerBlurb) playerBlurb.textContent = session.blurb;
      refreshPlayerStatsUi();
      if (playStatus) playStatus.textContent = "";

      if (libraryView) libraryView.classList.add("hidden");
      if (playerView) playerView.classList.remove("hidden");
      inPlayerView = true;
      window.scrollTo(0, 0);

      if (!opts.fromPop) {
        try {
          history.pushState(
            { nd: "player", id: session.id },
            "",
            "#session/" + encodeURIComponent(session.id)
          );
        } catch (_) {
          /* ignore */
        }
      }
    }

    function showLibrary(opts) {
      opts = opts || {};
      stopVoice();
      stopAmbient();
      cancelSettle();
      bumpRun();
      releaseKeepAwake();
      if (playerView) playerView.classList.add("hidden");
      if (libraryView) libraryView.classList.remove("hidden");
      currentSession = null;
      playsLeft = 0;
      inPlayerView = false;
      if (playStatus) playStatus.textContent = "";
      setTransportIdle();
      renderList();
      window.scrollTo(0, 0);

      if (!opts.fromPop) {
        try {
          if (location.hash) {
            history.pushState({ nd: "library" }, "", location.pathname + location.search);
          } else {
            history.replaceState({ nd: "library" }, "", location.pathname + location.search);
          }
        } catch (_) {
          /* ignore */
        }
      }
    }

    function goHome() {
      if (inPlayerView) {
        if (history.state && history.state.nd === "player") {
          history.back();
        } else {
          showLibrary();
        }
      } else {
        window.scrollTo(0, 0);
      }
    }

    async function ensureAmbientForPlay() {
      if (!audio || !ambientSelect) return;
      const type = ambientSelect.value;
      if (type === "none") {
        if (audio.isPlaying && audio.isPlaying()) audio.stop();
        return;
      }
      if (!audio.isPlaying || !audio.isPlaying() || audio.getType() !== type) {
        await audio.play(type);
      }
    }

    function sleepMs(ms, token) {
      return new Promise(function (resolve) {
        settleTimer = setTimeout(function () {
          settleTimer = null;
          resolve(token === runToken);
        }, ms);
      });
    }

    async function runSettleCountdown(seconds, token) {
      if (seconds <= 0) return true;
      settling = true;
      setTransportBusy("Settling…");
      for (let left = seconds; left > 0; left--) {
        if (token !== runToken) return false;
        if (playStatus) {
          playStatus.textContent =
            "Settle time — get comfortable. Voice starts in " + left + "s…";
        }
        const ok = await sleepMs(1000, token);
        if (!ok) return false;
      }
      settling = false;
      return token === runToken;
    }

    async function playVoiceOnce(token) {
      if (!currentSession || token !== runToken) return false;
      if (!neural || !neural.play) {
        if (playStatus) playStatus.textContent = "Player not loaded. Refresh the page.";
        return false;
      }

      const url = neuralUrlFor(currentSession);
      if (!url) {
        if (playStatus) playStatus.textContent = "No Grok track for this session.";
        return false;
      }

      // Voice uses the device media volume (HTML audio at 1.0). Ambient has its own slider.
      if (neural.setVolume) neural.setVolume(1);
      if (playStatus) {
        playStatus.textContent =
          totalRounds > 1
            ? "Loading Grok voice… (play " + playRound + " of " + totalRounds + ")"
            : "Loading Grok voice…";
      }

      const exists = await neuralFileExists(url);
      if (token !== runToken) return false;
      if (!exists) {
        if (playStatus) {
          playStatus.textContent = "Grok file not found on server. Redeploy from PC.";
        }
        return false;
      }

      const ok = await neural.play(url, {
        title: currentSession.title,
        artist: "Night Drift \u00b7 Grok " + currentGender()
      });
      if (token !== runToken) return false;
      return ok;
    }

    async function startSession() {
      if (!currentSession) return;
      if (!neural || !neural.play) {
        if (playStatus) playStatus.textContent = "Player not loaded. Refresh the page.";
        return;
      }

      const token = bumpRun();
      stopVoice();

      totalRounds = getRepeatCount();
      playsLeft = totalRounds;
      playRound = 0;

      await acquireKeepAwake();
      await ensureAmbientForPlay();
      if (token !== runToken) return;

      const settle = getSettleSeconds();
      const settled = await runSettleCountdown(settle, token);
      if (!settled) return;

      playRound = 1;
      playsLeft = totalRounds - 1;
      const ok = await playVoiceOnce(token);
      if (token !== runToken) return;

      if (ok) {
        recordPlay(currentSession.id);
        refreshPlayerStatsUi();
        setTransportPlaying();
        if (playStatus) {
          let msg = "Playing Grok " + currentGender() + " voice";
          if (totalRounds > 1) msg += " \u00b7 " + playRound + " of " + totalRounds;
          playStatus.textContent = msg;
        }
      } else {
        releaseKeepAwake();
        setTransportIdle();
        if (playStatus) playStatus.textContent = "Could not start — tap Play again.";
      }
    }

    async function onVoiceDone() {
      if (settling) return;
      if (playsLeft > 0 && currentSession && inPlayerView) {
        const token = runToken;
        playRound += 1;
        playsLeft -= 1;
        if (playStatus) {
          playStatus.textContent =
            "Repeating… starting play " + playRound + " of " + totalRounds;
        }
        setTransportBusy("Repeating…");
        const okWait = await sleepMs(1500, token);
        if (!okWait) return;
        const ok = await playVoiceOnce(token);
        if (token !== runToken) return;
        if (ok) {
          setTransportPlaying();
          if (playStatus) {
            playStatus.textContent =
              "Playing Grok " + currentGender() + " voice \u00b7 " + playRound + " of " + totalRounds;
          }
        } else {
          playsLeft = 0;
          releaseKeepAwake();
          setTransportIdle();
          if (playStatus) playStatus.textContent = "Could not repeat — tap Play again.";
        }
        return;
      }

      playing = false;
      releaseKeepAwake();
      setTransportIdle();
      if (playStatus) {
        const st = currentSession ? getStats(currentSession.id) : null;
        let done =
          totalRounds > 1
            ? "All " + totalRounds + " plays finished."
            : "Session finished.";
        if (st && !st.rating) done += " Optional: rate with stars below.";
        if (audio && audio.isPlaying && audio.isPlaying()) {
          done = "Guide finished. Background still playing." + (st && !st.rating ? " Rate below if you like." : "");
        }
        playStatus.textContent = done;
      }
    }

    async function pauseAmbient() {
      if (audio && audio.pause) audio.pause();
    }

    async function resumeAmbient() {
      if (!audio || !audio.resume) return;
      await audio.resume();
    }

    async function togglePause() {
      if (settling) return;
      if (!neural || !neural.isSessionActive || !neural.isSessionActive()) {
        // Not mid-session — media play button can start a session
        if (!playing && currentSession) {
          await startSession();
        }
        return;
      }
      if (neural.isPaused && neural.isPaused()) {
        await acquireKeepAwake();
        const ok = neural.resume ? await neural.resume() : false;
        if (ok === false && neural.isPaused && neural.isPaused()) {
          if (playStatus) playStatus.textContent = "Could not resume — tap again.";
          setTransportPaused();
          return;
        }
        await resumeAmbient();
        setTransportPlaying();
        if (playStatus) {
          let msg = "Playing Grok " + currentGender() + " voice";
          if (totalRounds > 1) msg += " \u00b7 " + playRound + " of " + totalRounds;
          playStatus.textContent = msg;
        }
      } else {
        if (neural.pause) neural.pause();
        await pauseAmbient();
        setTransportPaused();
        if (playStatus) playStatus.textContent = "Paused";
      }
    }

    function seekByUi(delta) {
      if (!neural || !neural.isSessionActive || !neural.isSessionActive()) return;
      if (neural.seekBy) neural.seekBy(delta);
      const t = neural.getCurrentTime ? neural.getCurrentTime() : 0;
      const d = neural.getDuration ? neural.getDuration() : 0;
      if (playStatus) {
        playStatus.textContent =
          "At " + formatTime(t) + (d > 0 ? " / " + formatTime(d) : "");
      }
    }

    function seekToUi(seconds) {
      if (!neural || !neural.isSessionActive || !neural.isSessionActive()) return;
      if (neural.seekTo) neural.seekTo(seconds);
    }

    function stopSession() {
      bumpRun();
      stopVoice();
      stopAmbient();
      releaseKeepAwake();
      playsLeft = 0;
      setTransportIdle();
      if (playStatus) {
        const st = currentSession ? getStats(currentSession.id) : null;
        playStatus.textContent =
          st && !st.rating
            ? "Stopped. Optional: rate with stars below."
            : "Stopped.";
      }
    }

    function onGenderChange(gender) {
      localStorage.setItem("nd-gender", gender);
      setGenderUi(gender);
      if (settling || (neural && neural.isSessionActive && neural.isSessionActive())) {
        stopSession();
        if (playStatus) {
          playStatus.textContent = "Switched to " + gender + " Grok voice. Press Play.";
        }
      } else if (currentSession && playStatus) {
        playStatus.textContent = "Using " + gender + " Grok voice. Press Play.";
      }
      renderList();
    }

    function playRandom() {
      const pool = filteredSessions();
      let list = pool.length ? pool : sessions;
      if (activeSort === "favorites") {
        list = list.filter((s) => getStats(s.id).favorite);
        if (!list.length) list = sessions.slice();
      }
      if (!list.length) return;
      const pick = list[Math.floor(Math.random() * list.length)];
      openSession(pick.id);
      setTimeout(function () {
        startSession();
      }, 50);
    }

    function toggleFavorite() {
      if (!currentSession) return;
      const st = getStats(currentSession.id);
      updateStats(currentSession.id, { favorite: !st.favorite }, "favorite");
      refreshPlayerStatsUi();
    }

    function setRating(n) {
      if (!currentSession) return;
      const rating = Math.min(5, Math.max(0, n | 0));
      // Tap same star again to clear
      const cur = getStats(currentSession.id).rating;
      const nextStar = cur === rating ? 0 : rating;
      const next = Object.assign({}, getStats(currentSession.id), { rating: nextStar });
      statsCache[currentSession.id] = next;
      saveAllStats();
      refreshPlayerStatsUi();
      if (noteStatus) noteStatus.textContent = "Saving rating to PC…";
      pushFeedbackToPc(currentSession.id, "rating").then(function (r) {
        if (noteStatus) {
          noteStatus.textContent = r.ok
            ? "Rating saved on the PC (feedback folder)."
            : "PC feedback server not running (port 8788). Rating kept on phone — on the PC run start-feedback-server.bat";
        }
      });
    }

    function saveNote() {
      if (!currentSession) return;
      const note = sessionNote ? String(sessionNote.value || "").trim().slice(0, 400) : "";
      const next = Object.assign({}, getStats(currentSession.id), { note: note });
      statsCache[currentSession.id] = next;
      saveAllStats();
      if (noteStatus) noteStatus.textContent = "Saving note to PC…";
      pushFeedbackToPc(currentSession.id, "note").then(function (r) {
        if (noteStatus) {
          noteStatus.textContent = r.ok
            ? note
              ? "Note saved on the PC (feedback folder)."
              : "Note cleared on PC."
            : "PC feedback server not running (port 8788). Note kept on phone — on the PC run start-feedback-server.bat";
        }
        refreshPlayerStatsUi();
      });
    }

    // --- init UI ---
    loadPrefs();
    renderList();
    syncSavedFeedback();
    setGenderUi(currentGender());
    setTransportIdle();

    try {
      history.replaceState({ nd: "library" }, "", location.pathname + location.search);
    } catch (_) {
      /* ignore */
    }

    if (location.hash && location.hash.indexOf("#session/") === 0) {
      const id = decodeURIComponent(location.hash.replace("#session/", ""));
      if (sessions.some((s) => s.id === id)) {
        openSession(id, { fromPop: true });
        try {
          history.replaceState({ nd: "player", id: id }, "", location.hash);
        } catch (_) {
          /* ignore */
        }
      }
    }

    window.addEventListener("popstate", function (ev) {
      const st = ev.state;
      if (st && st.nd === "player" && st.id) {
        openSession(st.id, { fromPop: true });
        return;
      }
      showLibrary({ fromPop: true });
    });

    document.querySelectorAll(".chip[data-filter]").forEach((chip) => {
      chip.addEventListener("click", function () {
        document.querySelectorAll(".chip[data-filter]").forEach((c) => {
          c.classList.remove("active");
        });
        chip.classList.add("active");
        activeFilter = chip.dataset.filter || "all";
        renderList();
      });
    });

    document.querySelectorAll(".sort-chip").forEach((chip) => {
      chip.addEventListener("click", function () {
        activeSort = chip.dataset.sort || "newest";
        try {
          localStorage.setItem(SORT_KEY, activeSort);
        } catch (_) {
          /* ignore */
        }
        setSortUi(activeSort);
        renderList();
      });
    });

    document.querySelectorAll(".gender-chip").forEach((chip) => {
      chip.addEventListener("click", function () {
        onGenderChange(chip.dataset.gender === "male" ? "male" : "female");
      });
    });

    document.querySelectorAll(".star-btn").forEach((btn) => {
      btn.addEventListener("click", function () {
        setRating(parseInt(btn.dataset.star, 10) || 0);
      });
    });

    if (favoriteBtn) favoriteBtn.addEventListener("click", toggleFavorite);
    if (saveNoteBtn) saveNoteBtn.addEventListener("click", saveNote);
    if (homeBtn) homeBtn.addEventListener("click", goHome);
    if (homeBrandBtn) homeBrandBtn.addEventListener("click", goHome);
    if (randomBtn) randomBtn.addEventListener("click", playRandom);
    if (playBtn) playBtn.addEventListener("click", startSession);
    if (pauseBtn) pauseBtn.addEventListener("click", togglePause);
    if (stopBtn) stopBtn.addEventListener("click", stopSession);

    if (mediaControlsToggle && mediaControls) {
      const savedOpen = localStorage.getItem("nd-media-controls");
      if (savedOpen === "0") {
        mediaControls.classList.add("is-collapsed");
        mediaControlsToggle.setAttribute("aria-expanded", "false");
      }
      mediaControlsToggle.addEventListener("click", function () {
        const collapsed = mediaControls.classList.toggle("is-collapsed");
        mediaControlsToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
        localStorage.setItem("nd-media-controls", collapsed ? "0" : "1");
      });
    }

    if (mediaPlayPauseBtn) {
      mediaPlayPauseBtn.addEventListener("click", function () {
        togglePause();
      });
    }
    if (seekBackBtn) {
      seekBackBtn.addEventListener("click", function () {
        seekByUi(-(neural && neural.SEEK_STEP ? neural.SEEK_STEP : 30));
      });
    }
    if (seekFwdBtn) {
      seekFwdBtn.addEventListener("click", function () {
        seekByUi(neural && neural.SEEK_STEP ? neural.SEEK_STEP : 30);
      });
    }
    if (seekSlider) {
      seekSlider.addEventListener("pointerdown", function () {
        scrubbing = true;
      });
      seekSlider.addEventListener("pointerup", function () {
        scrubbing = false;
        seekToUi(Number(seekSlider.value));
      });
      seekSlider.addEventListener("change", function () {
        scrubbing = false;
        seekToUi(Number(seekSlider.value));
      });
      seekSlider.addEventListener("input", function () {
        if (timeCurrentEl) timeCurrentEl.textContent = formatTime(Number(seekSlider.value));
      });
      // Touch / mouse leave safety
      seekSlider.addEventListener("pointercancel", function () {
        scrubbing = false;
      });
    }

    if (settleSelect) settleSelect.addEventListener("change", saveSettle);
    if (repeatSelect) repeatSelect.addEventListener("change", saveRepeat);

    if (ambientSelect) {
      ambientSelect.addEventListener("change", async function () {
        if (!audio) return;
        if (!playing && !(audio.isPlaying && audio.isPlaying())) return;
        const type = ambientSelect.value;
        if (type === "none") audio.stop();
        else await audio.play(type);
      });
    }
    if (ambientVolume && audio && audio.setVolume) {
      ambientVolume.addEventListener("input", function () {
        audio.setVolume(Number(ambientVolume.value));
      });
      audio.setVolume(Number(ambientVolume.value));
    }
    // Voice level follows the phone/PC media volume (neural element stays at 1.0).
    if (neural && neural.setVolume) neural.setVolume(1);

    if (document.getElementById("help-btn") && helpDialog) {
      document.getElementById("help-btn").addEventListener("click", function () {
        if (typeof helpDialog.showModal === "function") helpDialog.showModal();
      });
    }

    if (keepAwakeCheck) {
      const saved = localStorage.getItem("nd-keep-awake");
      if (saved === "0") keepAwakeCheck.checked = false;
      keepAwakeCheck.addEventListener("change", async function () {
        localStorage.setItem("nd-keep-awake", keepAwakeCheck.checked ? "1" : "0");
        if (playing && !settling) {
          if (keepAwakeCheck.checked) await acquireKeepAwake();
          else releaseKeepAwake();
        }
      });
    }

    if (neural && neural.setHandlers) {
      neural.setHandlers({
        onStatus: function (msg) {
          if (settling) return;
          if (playStatus) playStatus.textContent = msg;
        },
        onDone: function () {
          onVoiceDone();
        },
        onStop: function () {
          // Notification / lock-screen Stop
          bumpRun();
          stopAmbient();
          releaseKeepAwake();
          playsLeft = 0;
          setTransportIdle();
          if (playStatus) playStatus.textContent = "Stopped.";
        },
        onPlaybackChange: function (state) {
          updateMediaControlUi(state);
          // Keep main Pause/Resume label in sync when Android notification toggles
          if (!state || !state.active) return;
          if (settling) return;
          if (state.playing) {
            resumeAmbient();
            if (pauseBtn) pauseBtn.textContent = "Pause";
            if (playBtn && playing) {
              playBtn.textContent =
                totalRounds > 1
                  ? "Playing " + playRound + "/" + totalRounds + "…"
                  : "Playing…";
            }
          } else if (state.paused) {
            pauseAmbient();
            if (pauseBtn) {
              pauseBtn.disabled = false;
              pauseBtn.textContent = "Resume";
            }
            if (playBtn) playBtn.textContent = "Paused";
          }
        }
      });
    }

    updateMediaControlUi(mediaUi);

    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      navigator.serviceWorker
        .register("./sw.js?v=" + APP_VER)
        .catch(function () {});
    }

    window.addEventListener("beforeunload", function () {
      bumpRun();
      stopVoice();
      releaseKeepAwake();
    });
  }
})();
