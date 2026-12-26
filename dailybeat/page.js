// The playable grid on the Daily Beat page. The day and the sound come from beat.js.
(function () {
  var LANES = [["KICK", "#faa14d"], ["SNARE", "#f5707a"], ["HAT+PERC", "#6bd1db"], ["BASS", "#9e8ff0"], ["SYNTH", "#a3db70"]];
  var steps = [[0, 6, 8, 11], [4, 12], [2, 6, 10, 13, 14], [0, 3, 6, 8, 11, 14], [2, 7, 10, 15]]
    .map(function (on) { return on.reduce(function (bits, s) { return bits | 1 << s; }, 0); });
  var $ = function (id) { return document.getElementById(id); };
  var pads = [], context = null, node = null, playing = false, starting = false, now = -1;

  // --- Days ---
  function dayBefore(n) {
    var d = new Date();
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - n);
    var two = function (x) { return String(x).padStart(2, "0"); };
    var iso = d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate());
    var day = DailyBeat.day(iso);
    day.label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    day.weekday = d.toLocaleDateString("en-US", { weekday: "long" }).toUpperCase() + " · " + d.getFullYear();
    day.info = day.keyName + " " + day.scale.toUpperCase() + " · " + day.bpm + " BPM";
    return day;
  }
  var days = [0, 1, 2, 3, 4].map(dayBefore), current = days[0];

  var rows = days.map(function (day) {
    var row = document.createElement("button");
    row.type = "button";
    row.innerHTML = day.label + "<span>" + day.info + '</span><i aria-hidden="true"></i>';
    row.addEventListener("click", function () {
      if (playing && current === day) return stop();
      current = day;
      showDay();
      if (node) node.port.postMessage({ day: day });
      if (!playing) play();
    });
    $("days").appendChild(row);
    return row;
  });

  function showDay() {
    $("weekday").textContent = current.weekday;
    $("date").textContent = current.label;
    $("info").textContent = current.info;
    showPlaying();
  }

  function showPlaying() {
    var button = $("sound");
    button.setAttribute("aria-pressed", String(playing));
    button.children[0].textContent = playing ? "止める" : "音を出す";
    button.children[1].textContent = playing ? "Stop" : "Play";
    rows.forEach(function (row, i) {
      var on = playing && days[i] === current;
      row.setAttribute("aria-pressed", String(on));
      row.lastChild.textContent = on ? "■" : "▶\uFE0E";
    });
  }

  // --- Grid ---
  LANES.forEach(function (lane, l) {
    var box = document.createElement("div");
    box.className = "lane";
    box.style.setProperty("--c", lane[1]);
    box.innerHTML = '<div class="lane-name" aria-hidden="true">' + lane[0] + '</div><div class="pads"></div>';
    var area = box.lastChild;
    pads.push([]);
    for (var s = 0; s < 16; s++) {
      var pad = document.createElement("button");
      pad.type = "button";
      pad.setAttribute("aria-label", lane[0] + " " + (s + 1));
      area.appendChild(pad);
      pads[l].push(pad);
    }

    function set(step, on) {
      steps[l] = on ? steps[l] | 1 << step : steps[l] & ~(1 << step);
      pads[l][step].setAttribute("aria-pressed", String(on));
      if (node) node.port.postMessage({ steps: steps });
    }
    pads[l].forEach(function (_, step) { set(step, !!(steps[l] >> step & 1)); });

    // As in the app: the first pad touched decides whether the drag fills or clears,
    // and the drag stays in its lane. If the touch turns out to be a scroll, undo it.
    var paint = null, before = 0, last = null;
    function touch(x, y) {
      var step = pads[l].indexOf(document.elementFromPoint(x, y));
      if (step < 0) return;
      if (paint === null) paint = !(steps[l] >> step & 1);
      if (!!(steps[l] >> step & 1) !== paint) set(step, paint);
    }
    area.addEventListener("pointerdown", function (e) {
      if (e.button || !e.isPrimary) return;
      before = steps[l]; paint = null;
      if (e.target.hasPointerCapture(e.pointerId)) e.target.releasePointerCapture(e.pointerId);
      touch(e.clientX, e.clientY);
      last = e;
    });
    window.addEventListener("pointermove", function (e) {
      if (paint === null || !e.isPrimary) return;
      // A quick drag reports points far apart, so walk the line between them.
      var dx = e.clientX - last.clientX, dy = e.clientY - last.clientY, n = Math.ceil(Math.hypot(dx, dy) / 12);
      for (var i = 1; i <= n; i++) touch(last.clientX + dx * i / n, last.clientY + dy * i / n);
      last = e;
    });
    window.addEventListener("pointerup", function (e) { if (e.isPrimary) paint = null; });
    window.addEventListener("pointercancel", function (e) {
      if (paint === null || !e.isPrimary) return;
      paint = null;
      for (var s = 0; s < 16; s++) set(s, !!(before >> s & 1));
    });
    area.addEventListener("click", function (e) {
      var step = pads[l].indexOf(e.target);
      if (step >= 0 && e.detail === 0) set(step, !(steps[l] >> step & 1));   // keyboard
      if (step >= 0 && !playing) play();
    });
    $("lanes").appendChild(box);
  });

  function showStep(step) {
    if (now >= 0) pads.forEach(function (lane) { lane[now].classList.remove("now"); });
    now = step;
    if (now >= 0) pads.forEach(function (lane) { lane[now].classList.add("now"); });
  }

  // --- Sound ---
  async function play() {
    if (starting) return;
    starting = true;
    try {
      // Like the app, play even when the iPhone is in silent mode.
      if (navigator.audioSession) navigator.audioSession.type = "playback";
      if (!context) context = new (window.AudioContext || window.webkitAudioContext)();
      var resumed = context.resume();
      if (!node) {
        await context.audioWorklet.addModule("beat.js");
        node = new AudioWorkletNode(context, "daily-beat", { numberOfInputs: 0, outputChannelCount: [2] });
        node.port.onmessage = function (e) { if (playing) showStep(e.data); };
        node.port.postMessage({ day: current, steps: steps });
        node.connect(context.destination);
      }
      await resumed;
      playing = true;
      muteClip();
    } catch (e) {
      console.error(e);
    }
    starting = false;
    showPlaying();
  }

  function stop() {
    playing = false;
    if (context) context.suspend();
    showStep(-1);
    showPlaying();
  }

  $("sound").addEventListener("click", function () { if (playing) stop(); else play(); });
  document.addEventListener("visibilitychange", function () { if (document.hidden) { if (playing) stop(); muteClip(); } });

  // --- The shared video: plays while on screen, silent until asked ---
  var clip = $("clip"), clipSound = $("clip-sound"), still = matchMedia("(prefers-reduced-motion: reduce)");
  function showClip() {
    clipSound.setAttribute("aria-pressed", String(!clip.muted));
    clipSound.children[0].textContent = clip.muted ? "音を出す" : "音を消す";
    clipSound.children[1].textContent = clip.muted ? "Sound" : "Mute";
  }
  function muteClip() { clip.muted = true; showClip(); }
  clipSound.addEventListener("click", function () {
    clip.muted = !clip.muted;
    if (!clip.muted) { if (playing) stop(); clip.currentTime = 0; clip.play(); }
    showClip();
  });
  new IntersectionObserver(function (entries) {
    if (entries[0].isIntersecting && !still.matches) { var p = clip.play(); if (p) p.catch(function () {}); }
    else if (!entries[0].isIntersecting) { clip.pause(); muteClip(); }
  }, { threshold: 0.2 }).observe(clip);

  showDay();
})();
