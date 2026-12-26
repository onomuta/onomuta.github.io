// Daily Beat's own rules for turning a date into sound, ported from the app
// (MusicalGeneratorV1 and the render core). Loaded twice: by the page, for the
// day's key, tempo and notes, and by an AudioWorklet, which makes the sound.
(function (scope) {
  "use strict";

  // --- The day (MusicalGeneratorV1; frozen, like the app's) ---
  var MASK = (1n << 64n) - 1n;

  function hash(text) {
    var h = 0xCBF29CE484222325n;
    for (var i = 0; i < text.length; i++) h = ((h ^ BigInt(text.charCodeAt(i))) * 0x100000001B3n) & MASK;
    return h;
  }

  function stream(iso, name) {
    var state = hash("dailybeat|v1|" + iso + "|" + name);
    function next() {
      state = (state + 0x9E3779B97F4A7C15n) & MASK;
      var z = state;
      z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & MASK;
      z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & MASK;
      return z ^ (z >> 31n);
    }
    return function below(bound) {
      var range = BigInt(bound), threshold = ((1n << 64n) - range) % range, draw = next();
      while (draw < threshold) draw = next();
      return Number(draw % range);
    };
  }

  var KEYS = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
  var SCALES = [
    ["major", [0, 2, 4, 5, 7, 9, 11]],
    ["dorian", [0, 2, 3, 5, 7, 9, 10]],
    ["phrygian", [0, 1, 3, 5, 7, 8, 10]],
    ["mixolydian", [0, 2, 4, 5, 7, 9, 10]],
    ["aeolian", [0, 2, 3, 5, 7, 8, 10]]
  ];
  var PROGRESSIONS = [
    [0, 0, 0, 0], [0, 3, 4, 0], [0, 5, 3, 4], [0, 6, 5, 4],
    [0, 4, 5, 3], [0, 3, 5, 4], [0, 5, 0, 4], [0, 2, 5, 4]
  ];
  var SOUND_SETS = ["slate", "ember", "glass", "moss", "ion", "dusk", "chalk", "tide"];

  function pick(below, weights) {
    var rest = below(weights.reduce(function (a, b) { return a + b; }, 0));
    for (var i = 0; i < weights.length; i++) { if (rest < weights[i]) return i; rest -= weights[i]; }
  }

  function line(below, key, scale, progression, low, high, weights) {
    var notes = [], previous = Math.floor((low + high) / 2);
    for (var step = 0; step < 16; step++) {
      var degree = progression[step >> 2] + 2 * pick(below, weights);
      var pitch = (key + scale[degree % 7]) % 12, best = null;
      for (var n = low; n <= high; n++) {
        if (n % 12 === pitch && (best === null || Math.abs(n - previous) < Math.abs(best - previous))) best = n;
      }
      notes.push(best);
      previous = best;
    }
    return notes;
  }

  function day(iso) {
    var key = stream(iso, "key")(12);
    var scale = SCALES[stream(iso, "scale")(SCALES.length)];
    var progression = PROGRESSIONS[stream(iso, "progression")(PROGRESSIONS.length)];
    return {
      key: key, keyName: KEYS[key], scale: scale[0], progression: progression,
      bpm: 80 + stream(iso, "bpm")(61),
      soundSet: SOUND_SETS[stream(iso, "soundSet")(SOUND_SETS.length)],
      perc: stream(iso, "hatPercVoice")(2) === 1,
      bass: line(stream(iso, "bassLine"), key, scale[1], progression, 28, 51, [60, 12, 20, 8]),
      synth: line(stream(iso, "synthLine"), key, scale[1], progression, 60, 84, [22, 26, 24, 18, 10])
    };
  }

  // --- The sound (SoundSetVoicing, Voices and SequencerRenderCore) ---
  // kick: start Hz, end Hz, pitch s, amp s | snare: Hz, noise mix, s, noise cutoff
  // hat: s, brightness | perc: Hz, s, noise mix | bass, synth: square, cutoff, s
  var RECIPES = {
    slate: [[110, 46, .035, .30], [180, .65, .15, 3800], [.040, .70], [300, .10, .45], [0, 380, .24], [0, 2200, .20]],
    ember: [[140, 52, .045, .38], [210, .55, .19, 3200], [.055, .60], [260, .14, .35], [1, 340, .30], [0, 1700, .26]],
    glass: [[100, 44, .028, .24], [240, .80, .12, 5200], [.030, .88], [520, .08, .55], [0, 520, .20], [1, 3400, .16]],
    moss: [[118, 42, .035, .34], [165, .60, .18, 3000], [.050, .58], [280, .13, .40], [0, 300, .28], [0, 1500, .28]],
    ion: [[160, 55, .022, .22], [260, .85, .10, 6000], [.026, .92], [640, .07, .65], [1, 620, .18], [1, 4200, .14]],
    dusk: [[105, 40, .050, .42], [150, .50, .22, 2600], [.065, .50], [220, .17, .30], [0, 260, .34], [0, 1200, .32]],
    chalk: [[125, 50, .035, .28], [200, .75, .14, 4400], [.036, .80], [420, .09, .60], [0, 460, .22], [0, 2800, .18]],
    tide: [[132, 45, .040, .36], [175, .68, .20, 3400], [.058, .66], [350, .15, .50], [1, 360, .32], [0, 1900, .30]]
  };
  var TAU = 2 * Math.PI, FLOOR = 0.0001;

  function noise() {
    var s = 0x12345678;
    return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s / 2147483648; };
  }

  // steps: five 16-bit numbers, in the order kick, snare, hat + perc, bass, synth.
  function Player(rate) {
    this.rate = rate;
    this.frame = 0; this.next = 0; this.origin = 0; this.originStep = 0;
    this.steps = [0, 0, 0, 0, 0];
    this.kick = { a: 0, p: 0, e: 0 };
    this.snare = { a: 0, p: 0, l: 0, m: 0, n: noise() };
    this.hat = { a: 0, p: 0, l: 0, n: noise() };
    this.bass = { a: 0, p: 0, l: 0, f: 0 };
    this.synth = { a: 0, p: 0, l: 0, f: 0 };
  }

  Player.prototype.setDay = function (d) {
    var rate = this.rate, r = RECIPES[d.soundSet];
    function decay(s) { return Math.pow(0.001, 1 / Math.max(1, Math.floor(s * rate))); }
    function pole(hz) { var x = TAU * hz / rate; return x / (x + 1); }
    function hz(n) { return 440 * Math.pow(2, (n - 69) / 12); }
    var tone = pole(r[1][3]);
    // The step after this one falls a whole step of the new tempo from now.
    this.origin = this.frame;
    this.originStep = Math.max(0, this.next - 1);
    this.bpm = d.bpm;
    this.v = {
      k0: r[0][0], k1: r[0][1], kp: decay(r[0][2]), ka: decay(r[0][3]),
      s0: r[1][0], sm: r[1][1], sa: decay(r[1][2]), st: tone, su: Math.sqrt((2 - tone) / tone),
      ha: decay(r[2][0]), hb: 1 - r[2][1], perc: d.perc, p0: r[3][0], pa: decay(r[3][1]), pm: r[3][2],
      b: [r[4][0], pole(r[4][1]), decay(r[4][2])], y: [r[5][0], pole(r[5][1]), decay(r[5][2])],
      bassHz: d.bass.map(hz), synthHz: d.synth.map(hz)
    };
  };

  Player.prototype.trigger = function (step) {
    var on = 1 << step, s = this.steps;
    if (s[0] & on) { this.kick.a = 1; this.kick.e = 1; this.kick.p = 0; }
    if (s[1] & on) { this.snare.a = 1; this.snare.p = 0; }
    if (s[2] & on) { this.hat.a = 1; this.hat.p = 0; }
    if (s[3] & on) { this.bass.a = 1; this.bass.p = 0; this.bass.f = this.v.bassHz[step]; }
    if (s[4] & on) { this.synth.a = 1; this.synth.p = 0; this.synth.f = this.v.synthHz[step]; }
  };

  function pitched(o, set, rate) {
    if (o.a <= FLOOR) return 0;
    o.p += o.f / rate; if (o.p >= 1) o.p -= 1;
    var raw = set[0] ? (o.p < 0.5 ? 1 : -1) : 2 * o.p - 1;
    o.l += set[1] * (raw - o.l);
    var out = o.l * o.a;
    o.a *= set[2];
    return out;
  }

  // Fills out; calls onStep(step) as each step sounds.
  Player.prototype.render = function (out, onStep) {
    var v = this.v, rate = this.rate, k = this.kick, s = this.snare, h = this.hat, x, raw;
    for (var i = 0; i < out.length; i++) {
      if (this.frame >= this.origin + Math.floor((this.next - this.originStep) * rate * 15 / this.bpm)) {
        this.trigger(this.next % 16);
        if (onStep) onStep(this.next % 16);
        this.next++;
      }
      x = 0;
      if (k.a > FLOOR) {
        k.p += (v.k1 + (v.k0 - v.k1) * k.e) / rate; if (k.p >= 1) k.p -= 1;
        x += Math.sin(TAU * k.p) * k.a * 1.5;
        k.e *= v.kp; k.a *= v.ka;
      }
      if (s.a > FLOOR) {
        s.p += v.s0 / rate; if (s.p >= 1) s.p -= 1;
        s.l += v.st * (s.n() - s.l);
        s.m += v.st * (s.l - s.m);
        x += (s.m * v.su * v.sm + Math.sin(TAU * s.p) * (1 - v.sm)) * s.a * 0.8;
        s.a *= v.sa;
      }
      if (h.a > FLOOR) {
        // The app applies the envelope just after stepping it.
        raw = h.n();
        if (v.perc) {
          h.p += v.p0 / rate; if (h.p >= 1) h.p -= 1;
          raw = raw * v.pm + Math.sin(TAU * h.p) * (1 - v.pm);
          h.a *= v.pa;
        } else {
          h.l += v.hb * (raw - h.l);
          raw -= h.l;
          h.a *= v.ha;
        }
        x += raw * h.a * 0.5;
      }
      x += pitched(this.bass, v.b, rate) * 0.9;
      x += pitched(this.synth, v.y, rate) * 0.45;
      out[i] = Math.tanh(x * 0.5);
      this.frame++;
    }
  };

  scope.DailyBeat = { day: day, Player: Player };

  if (typeof registerProcessor === "function") {
    registerProcessor("daily-beat", class extends AudioWorkletProcessor {
      constructor() {
        super();
        var player = this.player = new Player(sampleRate), port = this.port;
        this.onStep = function (step) { port.postMessage(step); };
        port.onmessage = function (e) {
          if (e.data.day) player.setDay(e.data.day);
          if (e.data.steps) player.steps = e.data.steps;
        };
      }
      process(inputs, outputs) {
        var out = outputs[0];
        if (this.player.v) {
          this.player.render(out[0], this.onStep);
          for (var c = 1; c < out.length; c++) out[c].set(out[0]);
        }
        return true;
      }
    });
  }
})(globalThis);
