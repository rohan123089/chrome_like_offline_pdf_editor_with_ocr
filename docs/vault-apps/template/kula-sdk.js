/* kula-sdk.js: makes `window.kula` exist when the app is NOT running inside Kula (a plain browser tab, a phone,
   a file opened by double-click). Include it before your own script:  <script src="kula-sdk.js"></script>
   Inside Kula, window.kula is already provided and this file does nothing.
   Standalone, the same calls work but the data lives in this browser only:
     kula.questions()      reads questions.json next to the page (the file Practice Map's indexer writes)
     kula.progress.*       answers kept in localStorage, with the same box/due rule as Kula
     kula.store(name)      settings kept in localStorage
   To move standalone answers into Kula later: kula.progress.exportEvents() then paste the result into a
   file named <device>.jsonl in <vault>/.kula/progress/ (one JSON object per line). */
(function () {
  if (window.kula) return;
  var BOX_DAYS = [0, 0, 1, 3, 7, 21], MAX_BOX = 5, HIST = 20, KEY = "kula-standalone-progress.v1";
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function addDays(s, n) { var p = s.split("-").map(Number); return ymd(new Date(p[0], p[1] - 1, p[2] + n)); }
  /* Same folding rule as Kula's electron/progressStore.cjs (tests/progress-store-tests.mjs keeps them identical). */
  function fold(events) {
    var sorted = events.filter(function (e) { return e && typeof e.q === "string" && e.q; }).sort(function (a, b) { return (Number(a.t) || 0) - (Number(b.t) || 0); });
    var seen = {}, out = {};
    sorted.forEach(function (e) {
      var t = Number(e.t) || 0;
      if (e.clear) { delete out[e.q]; return; }
      if (e.seed) {
        var k0 = e.q + "|seed"; if (seen[k0]) return; seen[k0] = 1;
        var s = e.seed, right = Math.max(0, Number(s.right) || 0), wrong = Math.max(0, Number(s.wrong) || 0);
        if (right + wrong <= 0) return;
        var c = out[e.q]; if (c && c.right + c.wrong >= right + wrong) return;
        out[e.q] = { box: Math.max(0, Math.min(MAX_BOX, Number(s.box) || 0)), right: right, wrong: wrong, last: s.last || "", due: s.due || "", t: t, ok: s.box > 1 ? 1 : 0, hist: [] };
        return;
      }
      if (typeof e.ok === "undefined") return;
      var k = e.q + "|" + t + "|" + (e.ok ? 1 : 0); if (seen[k]) return; seen[k] = 1;
      var cur = out[e.q] || (out[e.q] = { box: 0, right: 0, wrong: 0, last: "", due: "", t: 0, ok: 0, hist: [] });
      if (e.ok) { cur.right += 1; cur.box = Math.min(MAX_BOX, Math.max(cur.box, 1) + 1); } else { cur.wrong += 1; cur.box = 1; }
      cur.last = ymd(new Date(t || Date.now())); cur.due = addDays(cur.last, BOX_DAYS[cur.box]);
      cur.t = t; cur.ok = e.ok ? 1 : 0; cur.hist.push([t, cur.ok]); if (cur.hist.length > HIST) cur.hist.shift();
    });
    return out;
  }
  function load() { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch (e) { return []; } }
  function save(ev) { localStorage.setItem(KEY, JSON.stringify(ev)); }
  function snapshot() { var ev = load(); return { rev: String(ev.length) + ":" + (ev.length ? ev[ev.length - 1].t : 0), states: fold(ev) }; }
  var listeners = [];
  window.addEventListener("storage", function (e) { if (e.key === KEY) listeners.forEach(function (f) { f(); }); });
  function needsKula(name) { return function () { return Promise.reject(new Error(name + " needs Kula. Open this app from your vault in Kula.")); }; }
  window.kula = {
    version: 1,
    standalone: true,
    questions: function () {
      return fetch("questions.json").then(function (r) { if (!r.ok) throw new Error("questions.json " + r.status); return r.text(); }).then(function (text) { return { text: text, mtimeMs: 0 }; });
    },
    study: needsKula("Opening Study"),
    progress: {
      all: function () { return Promise.resolve(snapshot()); },
      record: function (id, ok, t) { var ev = load(); ev.push({ q: String(id), ok: ok ? 1 : 0, t: t || Date.now(), src: "standalone" }); save(ev); listeners.forEach(function (f) { f(); }); return Promise.resolve({ ok: true }); },
      clear: function (id) { var ev = load(); ev.push({ q: String(id), clear: true, t: Date.now() }); save(ev); listeners.forEach(function (f) { f(); }); return Promise.resolve({ ok: true }); },
      onChange: function (cb) { listeners.push(cb); return function () { listeners = listeners.filter(function (f) { return f !== cb; }); }; },
      exportEvents: function () { return load().map(function (e) { return JSON.stringify(e); }).join("\n") + "\n"; }
    },
    store: function (name) {
      var k = "kula-standalone-store." + String(name || "app").replace(/[^A-Za-z0-9_-]/g, "");
      return { get: function () { try { return Promise.resolve(JSON.parse(localStorage.getItem(k) || "null")); } catch (e) { return Promise.resolve(null); } }, set: function (v) { localStorage.setItem(k, JSON.stringify(v)); return Promise.resolve({ ok: true }); } };
    },
    read: needsKula("Reading vault files"), write: needsKula("Writing vault files"), list: needsKula("Listing vault files"), open: needsKula("Opening notes")
  };
})();
