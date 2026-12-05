(function () {
  var CUES = [
    { id: "breath-in", title: "Breathe in", text: "Take a slow breath in." },
    { id: "breath-in-deep", title: "Deep breath in", text: "Take a deep breath in." },
    { id: "breath-out", title: "Breathe out", text: "Let the breath out." },
    { id: "breath-out-deep", title: "Deep breath out", text: "Let that breath out slowly." },
    { id: "breath-pair", title: "Breathe in, then out", text: "Take a deep breath in. Then, after a pause, breathe out." },
    { id: "shoulders", title: "Shoulders", text: "Relax your shoulders. Let them drop." },
    { id: "jaw", title: "Jaw", text: "Let your jaw rest. There is nothing it needs to hold." },
    { id: "hands", title: "Hands", text: "Let your hands rest. Let them be loose." },
    { id: "belly", title: "Belly", text: "Let your belly rest. There is nothing to hold." },
    { id: "forehead", title: "Forehead and eyes", text: "Take a moment to relax your shoulders, and let your forehead and your eyes rest." },
    { id: "limbs", title: "Arms and legs", text: "Let your arms rest. And let your legs rest." }
  ];

  var KEY = "nd-cue-ratings";
  var VOICE_KEY = "nd-cue-voice";
  var FEEDBACK_PORT = 8788;
  var voice = "ara";
  var audio = new Audio();
  var playingId = "";

  function loadAll() {
    try {
      var raw = localStorage.getItem(KEY);
      var data = raw ? JSON.parse(raw) : {};
      return data && typeof data === "object" ? data : {};
    } catch (_) {
      return {};
    }
  }

  function saveAll(data) {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch (_) {
      /* ignore */
    }
  }

  function getCue(id) {
    var all = loadAll();
    var row = all[id] || {};
    return {
      rating: Math.min(5, Math.max(0, Number(row.rating) || 0)),
      note: typeof row.note === "string" ? row.note : ""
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
      if (i >= targets.length) return Promise.resolve(false);
      var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      var timer = ctrl
        ? setTimeout(function () {
            try { ctrl.abort(); } catch (_) {}
          }, 6000)
        : null;
      return fetch(targets[i], {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl ? ctrl.signal : undefined
      })
        .then(function (res) {
          return res.json().then(function (body) {
            return !!(res.ok && body && body.ok);
          });
        })
        .catch(function () {
          return false;
        })
        .then(function (ok) {
          if (timer) clearTimeout(timer);
          if (ok) return true;
          return attempt(i + 1);
        });
    }
    return attempt(0);
  }

  function pushCue(id, reason) {
    var cue = CUES.filter(function (c) { return c.id === id; })[0];
    var st = getCue(id);
    var payload = {
      sessionId: "cue:" + id,
      title: cue ? cue.title : id,
      category: "cue",
      reason: reason || "rating",
      plays: 0,
      lastPlayed: Date.now(),
      rating: st.rating,
      note: st.note,
      favorite: false,
      client: (navigator.userAgent || "").slice(0, 160)
    };
    return postFeedback(payload);
  }

  function syncSavedCues() {
    var all = loadAll();
    Object.keys(all).forEach(function (id) {
      var row = all[id] || {};
      if (!row.rating && !row.note) return;
      pushCue(id, "sync");
    });
  }

  function setStatus(id, text) {
    var el = document.querySelector('[data-status="' + id + '"]');
    if (el) el.textContent = text;
  }

  function paintStars(id) {
    var rating = getCue(id).rating;
    document.querySelectorAll('[data-cue="' + id + '"] .star-btn').forEach(function (btn) {
      var n = parseInt(btn.getAttribute("data-star"), 10);
      btn.classList.toggle("active", rating > 0 && n <= rating);
    });
  }

  function setRating(id, n) {
    var all = loadAll();
    var cur = getCue(id);
    var next = cur.rating === n ? 0 : n;
    all[id] = { rating: next, note: cur.note };
    saveAll(all);
    paintStars(id);
    setStatus(id, "Saving…");
    pushCue(id, "rating").then(function (ok) {
      setStatus(id, ok ? "Saved on the PC." : "Saved on this phone.");
    });
  }

  function saveNote(id, text) {
    var all = loadAll();
    var cur = getCue(id);
    all[id] = { rating: cur.rating, note: text.slice(0, 400) };
    saveAll(all);
    setStatus(id, "Saving…");
    pushCue(id, "note").then(function (ok) {
      setStatus(id, ok ? "Saved on the PC." : "Saved on this phone.");
    });
  }

  function stopAudio() {
    try {
      audio.pause();
      audio.currentTime = 0;
    } catch (_) {}
    playingId = "";
    document.querySelectorAll(".cue-play").forEach(function (btn) {
      btn.textContent = "Play";
    });
  }

  function playCue(id) {
    if (playingId === id) {
      stopAudio();
      return;
    }
    stopAudio();
    playingId = id;
    var btn = document.querySelector('.cue-play[data-id="' + id + '"]');
    if (btn) btn.textContent = "Stop";
    audio.src = "audio/cues/" + id + "-" + voice + ".mp3";
    var done = audio.play();
    if (done && done.catch) {
      done.catch(function () {
        stopAudio();
        setStatus(id, "Could not play this voice.");
      });
    }
  }

  audio.addEventListener("ended", stopAudio);

  function render() {
    var list = document.getElementById("cue-list");
    list.innerHTML = "";
    CUES.forEach(function (cue) {
      var st = getCue(cue.id);
      var li = document.createElement("li");
      li.className = "cue-card";
      li.setAttribute("data-cue", cue.id);
      li.innerHTML =
        "<div class='cue-card-top'><div><h2>" +
        cue.title +
        "</h2><p>" +
        cue.text +
        "</p></div><button type='button' class='btn secondary cue-play' data-id='" +
        cue.id +
        "'>Play</button></div>" +
        "<div class='star-row' role='group' aria-label='Rate " +
        cue.title +
        "'>" +
        [1, 2, 3, 4, 5]
          .map(function (n) {
            return (
              "<button type='button' class='star-btn" +
              (st.rating >= n ? " active" : "") +
              "' data-star='" +
              n +
              "' aria-label='" +
              n +
              " star'>\u2605</button>"
            );
          })
          .join("") +
        "</div>" +
        "<label class='option-field note-field'>Note<textarea data-note='" +
        cue.id +
        "' rows='2' maxlength='400' placeholder='Optional'></textarea></label>" +
        "<p class='field-hint' data-status='" +
        cue.id +
        "'></p>";
      var note = li.querySelector("textarea");
      note.value = st.note;
      list.appendChild(li);
    });

    list.addEventListener("click", function (ev) {
      var play = ev.target.closest(".cue-play");
      if (play) {
        playCue(play.getAttribute("data-id"));
        return;
      }
      var star = ev.target.closest(".star-btn");
      if (star) {
        var card = star.closest("[data-cue]");
        setRating(card.getAttribute("data-cue"), parseInt(star.getAttribute("data-star"), 10));
      }
    });

    list.addEventListener("focusout", function (ev) {
      var note = ev.target.closest("textarea[data-note]");
      if (!note) return;
      var id = note.getAttribute("data-note");
      if (note.value !== getCue(id).note) saveNote(id, note.value);
    });
  }

  try {
    var savedVoice = localStorage.getItem(VOICE_KEY);
    if (savedVoice === "ara" || savedVoice === "sal" || savedVoice === "leo") voice = savedVoice;
  } catch (_) {}

  document.querySelectorAll(".cue-voice").forEach(function (btn) {
    btn.classList.toggle("active", btn.getAttribute("data-voice") === voice);
    btn.addEventListener("click", function () {
      voice = btn.getAttribute("data-voice");
      try { localStorage.setItem(VOICE_KEY, voice); } catch (_) {}
      document.querySelectorAll(".cue-voice").forEach(function (b) {
        b.classList.toggle("active", b === btn);
      });
      stopAudio();
    });
  });

  render();
  syncSavedCues();
})();
