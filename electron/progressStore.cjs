/**
 * Shared question progress: the one record Study, the Practice Map and any vault HTML app read and write.
 *
 * Stored as append-only event logs, one file per device, in `<vault>/.kula/progress/<device>.jsonl`
 * (one writer per file, so Syncthing never has a conflict to resolve). State is always folded from
 * the events, never stored, so every reader gets the same box, counts and due date:
 *   { q, ok: 0|1, t, src }                              one answer
 *   { q, seed: { right, wrong, box, last, due }, t }    counts carried over from an older store
 *   { q, clear: true, t }                               forget everything before t
 * The box rule is Study's Leitner rule (tests/progress-store-tests.mjs checks it against studyDeck.js).
 */
"use strict";

const fs = require("node:fs");
const fsp = fs.promises;
const os = require("node:os");
const path = require("node:path");

const BOX_DAYS = [0, 0, 1, 3, 7, 21];
const MAX_BOX = 5;
const HIST = 20;
const DIR = path.join(".kula", "progress");

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return ymd(new Date(y, m - 1, d + days));
}

function deviceName() {
  return String(os.hostname() || "device").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 40) || "device";
}

function dirOf(vault) {
  return path.join(vault, DIR);
}

/** Folds events (any order, duplicates allowed) into { [q]: state }. Pure. */
function fold(events) {
  const sorted = events.filter((e) => e && typeof e.q === "string" && e.q).sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
  const seen = new Set();
  const out = {};
  for (const e of sorted) {
    const t = Number(e.t) || 0;
    if (e.clear) {
      delete out[e.q];
      continue;
    }
    if (e.seed) {
      const k = `${e.q}|seed`;
      if (seen.has(k)) continue;
      seen.add(k);
      const s = e.seed;
      const right = Math.max(0, Number(s.right) || 0);
      const wrong = Math.max(0, Number(s.wrong) || 0);
      if (right + wrong <= 0) continue;
      const cur = out[e.q];
      if (cur && cur.right + cur.wrong >= right + wrong) continue; // never shrink what is already known
      out[e.q] = {
        box: Math.max(0, Math.min(MAX_BOX, Number(s.box) || 0)),
        right,
        wrong,
        last: s.last || "",
        due: s.due || "",
        t,
        ok: s.box > 1 ? 1 : 0,
        hist: [],
      };
      continue;
    }
    if (typeof e.ok === "undefined") continue;
    const k = `${e.q}|${t}|${e.ok ? 1 : 0}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const cur = out[e.q] || (out[e.q] = { box: 0, right: 0, wrong: 0, last: "", due: "", t: 0, ok: 0, hist: [] });
    if (e.ok) {
      cur.right += 1;
      cur.box = Math.min(MAX_BOX, Math.max(cur.box, 1) + 1);
    } else {
      cur.wrong += 1;
      cur.box = 1;
    }
    cur.last = ymd(new Date(t || Date.now()));
    cur.due = addDays(cur.last, BOX_DAYS[cur.box]);
    cur.t = t;
    cur.ok = e.ok ? 1 : 0;
    cur.hist.push([t, cur.ok]);
    if (cur.hist.length > HIST) cur.hist.shift();
  }
  return out;
}

function parseLines(text) {
  const out = [];
  for (const line of String(text || "").split("\n")) {
    const l = line.trim();
    if (!l) continue;
    try {
      out.push(JSON.parse(l));
    } catch {
      /* a half-written last line */
    }
  }
  return out;
}

const cache = new Map(); // vault -> { rev, states }

async function listLogs(vault) {
  let names;
  try {
    names = await fsp.readdir(dirOf(vault));
  } catch {
    return [];
  }
  return names.filter((n) => n.endsWith(".jsonl")).sort();
}

/** { rev, states } for the whole vault. rev changes whenever any device's log does. */
async function load(vault) {
  const names = await listLogs(vault);
  const stats = await Promise.all(
    names.map((n) => fsp.stat(path.join(dirOf(vault), n)).then((s) => `${n}:${s.size}:${Math.round(s.mtimeMs)}`, () => `${n}:gone`)),
  );
  const rev = stats.join("|");
  const hit = cache.get(vault);
  if (hit && hit.rev === rev) return hit;
  const events = [];
  for (const n of names) {
    try {
      events.push(...parseLines(await fsp.readFile(path.join(dirOf(vault), n), "utf8")));
    } catch {
      /* a file mid-sync: the next read gets it */
    }
  }
  const next = { rev, states: fold(events) };
  cache.set(vault, next);
  return next;
}

async function append(vault, events) {
  const list = events.filter((e) => e && typeof e.q === "string" && e.q);
  if (!list.length) return 0;
  await fsp.mkdir(dirOf(vault), { recursive: true });
  const file = path.join(dirOf(vault), `${deviceName()}.jsonl`);
  await fsp.appendFile(file, list.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  cache.delete(vault);
  return list.length;
}

async function record(vault, { q, ok, t, src } = {}) {
  if (typeof q !== "string" || !q || q.length > 400) throw new Error("A question id is needed.");
  const n = await append(vault, [{ q, ok: ok ? 1 : 0, t: Number.isFinite(Number(t)) && Number(t) > 0 ? Number(t) : Date.now(), src: String(src || "app").slice(0, 24) }]);
  return { ok: n === 1 };
}

async function clear(vault, q) {
  if (typeof q !== "string" || !q) throw new Error("A question id is needed.");
  await append(vault, [{ q, clear: true, t: Date.now() }]);
  return { ok: true };
}

/** Carry over a record from an older store (Study's saved progress). Only counts if it is richer than what is here. */
async function seed(vault, items) {
  const { states } = await load(vault);
  const events = [];
  for (const it of items || []) {
    if (!it || typeof it.q !== "string" || !it.rec) continue;
    const right = Number(it.rec.right) || 0;
    const wrong = Number(it.rec.wrong) || 0;
    const cur = states[it.q];
    if (right + wrong <= 0 || (cur && cur.right + cur.wrong >= right + wrong)) continue;
    // t = now: this replaces what the store knew (it is richer), and later answers fold on top of it.
    events.push({ q: it.q, seed: { right, wrong, box: Number(it.rec.box) || 0, last: it.rec.last || "", due: it.rec.due || "" }, t: Date.now(), src: "study-import" });
  }
  await append(vault, events);
  return { seeded: events.length };
}

/** Practice Map's ledger.json + attempts.jsonl -> events. Pure, so it can be tested. */
function legacyMapEvents(ledgerText, attemptsText) {
  const events = [];
  let ledger = {};
  try {
    ledger = JSON.parse(ledgerText || "{}").q || {};
  } catch {
    /* no ledger */
  }
  for (const [q, e] of Object.entries(ledger)) {
    const r = Array.isArray(e?.r) ? e.r : [];
    let rr = 0;
    let ww = 0;
    for (const [t, ok] of r) {
      events.push({ q, ok: ok ? 1 : 0, t: Number(t) || 0, src: "map-import" });
      if (ok) rr += 1;
      else ww += 1;
    }
    // The ledger only keeps the newest 20; older answers survive as counts.
    const n = Number(e?.n) || r.length;
    const w = Number(e?.w);
    const extraWrong = Number.isFinite(w) ? Math.max(0, w - ww) : 0;
    const extraRight = Math.max(0, n - r.length - extraWrong);
    if (extraRight + extraWrong > 0) {
      const first = r.length ? Math.min(...r.map((x) => Number(x[0]) || 0)) : Date.now();
      events.push({ q, seed: { right: extraRight, wrong: extraWrong, box: extraRight > extraWrong ? 2 : 1, last: ymd(new Date(first - 1000)), due: "" }, t: first - 1000, src: "map-import" });
    }
  }
  for (const a of parseLines(attemptsText)) {
    if (!a || typeof a.id !== "string" || typeof a.ok === "undefined") continue;
    events.push({ q: a.id, ok: a.ok ? 1 : 0, t: Number(a.t) || 0, src: "map-import" });
  }
  return events;
}

/**
 * First Aid Tracker's ledger.json + captures.json -> events. Pure.
 * Per-topic right/missed counts become a seed on `fa:<blockId>` (so nothing the tracker counted is lost, including
 * answers it only holds as counts); each UWorld capture becomes one answer on `uworld:<qid>`. The tracker's own
 * topic states, notes and keywords stay in its ledger.json (that is app data, not question progress).
 */
function legacyFirstAidEvents(ledgerText, capturesText) {
  const events = [];
  let blocks = {};
  try {
    blocks = JSON.parse(ledgerText || "{}").blocks || {};
  } catch {
    /* no ledger */
  }
  for (const [id, b] of Object.entries(blocks)) {
    const right = Math.max(0, Number(b?.q?.[0]) || 0);
    const wrong = Math.max(0, Number(b?.q?.[1]) || 0);
    if (right + wrong <= 0) continue;
    const last = /^\d{4}-\d{2}-\d{2}$/.test(b.t || "") ? b.t : "";
    events.push({ q: `fa:${id}`, seed: { right, wrong, box: wrong > right ? 1 : 2, last, due: /^\d{4}-\d{2}-\d{2}$/.test(b.d || "") ? b.d : "" }, t: Number(b.u) || Date.now(), src: "firstaid-import" });
  }
  let caps = [];
  try {
    caps = JSON.parse(capturesText || "{}").records || [];
  } catch {
    /* no captures */
  }
  for (const r of caps) {
    if (!r || !r.qid || typeof r.correct === "undefined" || !Number(r.ts)) continue;
    events.push({ q: `${String(r.bank || "uworld")}:${r.qid}`, ok: r.correct ? 1 : 0, t: Number(r.ts), src: "firstaid-import", b: Array.isArray(r.blocks) ? r.blocks.slice(0, 4) : undefined });
  }
  return events;
}

async function importOnce(vault, markerName, dir, fileNames, toEvents) {
  const marker = path.join(dirOf(vault), markerName);
  if (fs.existsSync(marker)) return { imported: 0, already: true };
  const texts = await Promise.all(fileNames.map((f) => fsp.readFile(path.join(dir, f), "utf8").catch(() => "")));
  const events = toEvents(...texts);
  await append(vault, events);
  await fsp.mkdir(dirOf(vault), { recursive: true });
  await fsp.writeFile(marker, JSON.stringify({ at: new Date().toISOString(), events: events.length, from: path.basename(dir) }), "utf8");
  return { imported: events.length, already: false };
}

/** One-time: fold the old stores (Practice Map, First Aid Tracker) into the shared record. Safe to call every time. */
async function importLegacyOnce(vault, medRoots) {
  const out = {};
  for (const med of medRoots) {
    const map = path.join(med, "Practice Map");
    if (fs.existsSync(path.join(map, "space.md"))) out.map = await importOnce(vault, "imported-map.json", map, ["ledger.json", "attempts.jsonl"], legacyMapEvents);
    const fa = path.join(med, "First Aid Tracker");
    if (fs.existsSync(path.join(fa, "ledger.json"))) out.firstAid = await importOnce(vault, "imported-firstaid.json", fa, ["ledger.json", "captures.json"], legacyFirstAidEvents);
  }
  return out;
}

/** Folders that may hold old stores: the app's/notes' Medical School folder, and the vault's own. */
function medRootsFor(vault, hint) {
  const roots = [];
  if (hint) roots.push(hint);
  const own = path.join(vault, "Medical School");
  if (!roots.includes(own) && fs.existsSync(own)) roots.push(own);
  return roots;
}

module.exports = { BOX_DAYS, fold, load, record, clear, seed, legacyMapEvents, legacyFirstAidEvents, importLegacyOnce, medRootsFor, deviceName };
