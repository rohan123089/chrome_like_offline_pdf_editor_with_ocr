/**
 * Practice Map index, built in the main process from the vault's practice-question sets,
 * Study Journeys and study-mode decks. Mechanical (no AI). Folder apps that opt in with
 * `needs: practice-index` in space.md read it through kulaBridge.practiceIndex(); it refreshes
 * itself when a note changes. Tidy writes derived class/exam/kind/stop into set frontmatter
 * through the journal, so every change shows in History and can be undone.
 */
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const core = require("./practiceCore.cjs");
const progress = require("./progressStore.cjs");
const { findVaultRootSync } = require("./kulaIgnore.cjs");

const WATCH_DEBOUNCE_MS = 1200;
const caches = new Map(); // medRoot -> { text, mtimeMs, sig, dirty, watchers, timer }

function walk(dir, out = []) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name.startsWith("_") || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".md")) out.push(p);
  }
  return out;
}
const rel = (root, p) => path.relative(root, p).split(path.sep).join("/");

/** The "Medical School" folder: the app folder's parent when it holds Practice Questions. */
function medRootFor(appRoot) {
  const parent = path.dirname(appRoot);
  if (fs.existsSync(path.join(parent, "Practice Questions"))) return parent;
  return null;
}

function buildIndex(med) {
  const PQ = path.join(med, "Practice Questions");
  const CM = path.join(med, "Course Materials");
  const journeys = {};
  for (const p of walk(CM)) {
    if (!/Study Journey\.md$/.test(p)) continue;
    const r = rel(CM, p);
    const cls = /Path II/.test(r) ? "Path II" : /Pharm II/.test(r) ? "Pharm II" : /CSI II/.test(r) ? "CSI II"
      : /\/Micro\//.test("/" + r) ? "Micro" : /\/Pharmacology\//.test("/" + r) ? "Pharm" : /\/CSI\//.test("/" + r) ? "CSI"
      : /Path/.test(r) ? "Path" : null;
    const exam = (r.match(/Exam\s+(\d+)/) || [])[1];
    if (!cls || !exam) continue;
    const stops = core.parseJourney(fs.readFileSync(p, "utf8"));
    if (stops.length) journeys[`${cls}|${exam}`] = { rel: r, stops: stops.map((s) => ({ n: s.n, title: s.title, topics: s.topics })) };
  }
  const sets = [];
  const questions = [];
  const skipped = [];
  for (const p of walk(PQ).sort()) {
    const r = rel(PQ, p);
    if (/Index|Rules|Audit/i.test(path.basename(p))) continue;
    const { fm, title, questions: qs } = core.parseSet(fs.readFileSync(p, "utf8"));
    if (!qs.length) { skipped.push(r); continue; }
    const meta = core.deriveMeta(r, fm, title);
    const jr = journeys[`${meta.cls}|${meta.exam}`];
    const si = sets.length;
    sets.push({ id: r, title, ...meta, n: qs.length, mtime: Math.round(fs.statSync(p).mtimeMs) });
    for (const q of qs) {
      let stop = null, stopSrc = null;
      if (meta.kind === "stop") { stop = meta.stop; stopSrc = "name"; }
      else if (jr) { stop = core.stopFromJourney(q.topics, jr.stops); if (stop != null) stopSrc = "journey"; }
      questions.push({ id: `${r}#${q.n}`, set: si, n: q.n, letter: q.letter, topics: q.topics, stem: q.stem, stop, stopSrc });
    }
  }
  for (const p of walk(CM).sort()) {
    if (!/ - Study\.md$/.test(p)) continue;
    const r = rel(CM, p);
    const { questions: qs } = core.parseStudyDeck(fs.readFileSync(p, "utf8"));
    if (!qs.length) continue;
    const cls = r.split("/").find((x) => /^(CSI II|CSI|Micro II|Micro|Path II|Path|Pharm II|Pharm)$/.test(x)) || null;
    const exam = (r.match(/Exam\s+(\d+)/) || [])[1];
    const si = sets.length;
    sets.push({ id: "study:" + r, title: path.basename(p).replace(/ - Study\.md$/, ""), cls, exam: exam ? +exam : null, kind: "deck", stop: null, part: null, week: null, n: qs.length, mtime: Math.round(fs.statSync(p).mtimeMs) });
    for (const q of qs) questions.push({ id: `study:${r}#${q.n}`, set: si, n: q.n, letter: q.letter, topics: q.topics, stem: q.stem, stop: null, stopSrc: null, st: q.st });
  }
  return { version: 1, built: new Date().toISOString(), sets, questions, journeys, skipped };
}

function startWatch(med, c) {
  if (c.watchers) return;
  c.watchers = [];
  for (const dir of [path.join(med, "Practice Questions"), path.join(med, "Course Materials")]) {
    try {
      const w = fs.watch(dir, { recursive: true }, (_e, f) => { if (f && String(f).endsWith(".md")) { c.dirty = true; } });
      w.on("error", () => {});
      c.watchers.push(w);
    } catch { /* recursive watch unsupported here: dirty flag is also set by the mtime check below */ }
  }
}

/** Newest mtime across the source notes: cheap guard for platforms where fs.watch misses events. */
function newestMtime(med) {
  let m = 0;
  for (const dir of [path.join(med, "Practice Questions"), path.join(med, "Course Materials")]) {
    for (const p of walk(dir)) { try { m = Math.max(m, fs.statSync(p).mtimeMs); } catch { /* gone */ } }
  }
  return m;
}

/** { text, mtimeMs } like bridge read; mtimeMs only moves when the index content changes. */
function getIndex(appRoot) {
  const med = medRootFor(appRoot);
  if (!med) throw new Error("No Practice Questions folder next to this app.");
  let c = caches.get(med);
  if (!c) { c = { text: "", mtimeMs: 0, sig: "", dirty: true, watchers: null, newest: -1 }; caches.set(med, c); }
  startWatch(med, c);
  const newest = newestMtime(med);
  if (c.dirty || newest !== c.newest) {
    c.newest = newest; c.dirty = false;
    const idx = buildIndex(med);
    const sig = JSON.stringify({ ...idx, built: 0 });
    if (sig !== c.sig) { c.sig = sig; c.text = JSON.stringify(idx); c.mtimeMs = Date.now(); }
  }
  return { text: c.text, mtimeMs: c.mtimeMs };
}

function releaseWatchers(appRoot) {
  const med = medRootFor(appRoot);
  const c = med && caches.get(med);
  if (!c) return;
  for (const w of c.watchers || []) { try { w.close(); } catch { /* closed */ } }
  caches.delete(med);
}

/** Frontmatter keys Tidy would add (only missing ones; explicit values are never changed). */
function planTidy(appRoot) {
  const med = medRootFor(appRoot);
  if (!med) throw new Error("No Practice Questions folder next to this app.");
  const PQ = path.join(med, "Practice Questions");
  const plans = [];
  for (const p of walk(PQ).sort()) {
    if (/Index|Rules|Audit/i.test(path.basename(p))) continue;
    const raw = fs.readFileSync(p, "utf8");
    const { fm, title, questions } = core.parseSet(raw);
    if (!questions.length) continue;
    const nl = raw.includes("\r\n") ? "\r\n" : "\n";
    if (!raw.startsWith("---" + nl)) { plans.push({ abs: p, rel: rel(PQ, p), skip: "no frontmatter" }); continue; }
    const end = raw.indexOf(nl + "---", 3);
    if (end < 0) { plans.push({ abs: p, rel: rel(PQ, p), skip: "unterminated frontmatter" }); continue; }
    const meta = core.deriveMeta(rel(PQ, p), fm, title);
    const add = [];
    if (!fm.class && meta.cls) add.push(["class", meta.cls]);
    if (!fm.exam && meta.exam != null) add.push(["exam", meta.exam]);
    if (!fm.kind && meta.kind) add.push(["kind", meta.kind]);
    if (!fm.stop && meta.kind === "stop" && meta.stop != null) add.push(["stop", meta.stop]);
    if (!add.length) continue;
    const lines = add.map(([k, v]) => `${k}: ${typeof v === "string" && /\s/.test(v) ? '"' + v + '"' : v}`);
    plans.push({ abs: p, rel: rel(PQ, p), add, before: raw, after: raw.slice(0, end) + nl + lines.join(nl) + raw.slice(end) });
  }
  return plans;
}

function summarizeTidy(plans) {
  const todo = plans.filter((x) => x.add);
  const tally = {};
  todo.forEach((x) => x.add.forEach(([k]) => { tally[k] = (tally[k] || 0) + 1; }));
  return {
    notes: todo.length,
    keys: tally,
    skipped: plans.filter((x) => x.skip).map((x) => ({ rel: x.rel, why: x.skip })),
    examples: todo.slice(0, 8).map((x) => ({ rel: x.rel, add: x.add.map(([k, v]) => `${k}: ${v}`) })),
  };
}

/** Writes each note through the journal under one batch label so History shows it and it can be undone. */
async function applyTidy(appRoot, vaultRoot) {
  const plans = planTidy(appRoot).filter((x) => x.add);
  const { journalVaultWrite } = require("./vaultWrite.cjs");
  let done = 0;
  const batchIds = [];
  for (const x of plans) {
    const tmp = x.abs + ".kula-tmp-" + process.pid;
    await fsp.writeFile(tmp, x.after, "utf8");
    await fsp.rename(tmp, x.abs);
    const rec = await journalVaultWrite({
      vaultRoot, absPath: x.abs, before: x.before, after: x.after, created: false,
      client: "folder-app", tool: "practiceTidy", reason: "Tidy practice questions",
    });
    if (!rec) {
      await fsp.writeFile(x.abs, x.before, "utf8");
      throw new Error(`Couldn't record ${x.rel} in History; it was left unchanged. ${done} earlier notes were tidied and can be undone from History.`);
    }
    if (rec.batchId) batchIds.push(rec.batchId);
    done += 1;
  }
  return { applied: done, batchIds };
}

const MAX_STUDY_NOTES = 200;

/** Vault-relative note paths from the map -> absolute paths Study can read. Only .md under Practice Questions. */
function resolveStudyPaths(appRoot, rels, replace) {
  const med = medRootFor(appRoot);
  if (!med) throw new Error("No Practice Questions folder next to this app.");
  const vault = path.dirname(med);
  const pq = path.join(med, "Practice Questions") + path.sep;
  const paths = [];
  for (const rel of Array.isArray(rels) ? rels : []) {
    if (typeof rel !== "string" || paths.length >= MAX_STUDY_NOTES) continue;
    const abs = path.resolve(vault, ...rel.split("/"));
    if (!abs.startsWith(pq) || !abs.endsWith(".md") || !fs.existsSync(abs)) continue;
    paths.push(abs);
  }
  if (!paths.length) throw new Error("No practice sets to open.");
  return { paths, replace };
}

/** Where a practice note's questions live in the shared record: <path under Practice Questions>#<n>. */
function practiceNoteInfo(notePath) {
  if (typeof notePath !== "string") return null;
  const abs = path.resolve(notePath);
  const marker = path.sep + "Practice Questions" + path.sep;
  const at = abs.indexOf(marker);
  if (at < 0 || !abs.endsWith(".md")) return null;
  const med = abs.slice(0, at);
  return { med, vault: findVaultRootSync(med), prefix: abs.slice(at + marker.length).split(path.sep).join("/") + "#" };
}

async function ensureMapImported(info) {
  await progress.importLegacyOnce(info.vault, progress.medRootsFor(info.vault, info.med)).catch(() => {});
}

/** A graded Study question on a practice note -> the shared record. */
async function recordAttempt({ path: notePath, n, ok, t } = {}) {
  const info = practiceNoteInfo(notePath);
  if (!info || !/^[0-9A-Za-z.-]{1,8}$/.test(String(n ?? ""))) return { ok: false };
  await ensureMapImported(info);
  return progress.record(info.vault, { q: info.prefix + n, ok, t, src: "study" });
}

/** The shared record for one practice note: { [questionNumber]: { box, right, wrong, last, due } }. */
async function progressForNote(notePath) {
  const info = practiceNoteInfo(notePath);
  if (!info) return {};
  await ensureMapImported(info);
  const { states } = await progress.load(info.vault);
  const out = {};
  for (const [q, s] of Object.entries(states)) if (q.startsWith(info.prefix)) out[q.slice(info.prefix.length)] = s;
  return out;
}

/** Study's own saved progress for a note's questions, carried over once where it is richer. items: [{ n, rec }] */
async function seedForNote(notePath, items) {
  const info = practiceNoteInfo(notePath);
  if (!info) return { seeded: 0 };
  await ensureMapImported(info);
  return progress.seed(info.vault, (items || []).filter((x) => /^[0-9A-Za-z.-]{1,8}$/.test(String(x?.n ?? ""))).map((x) => ({ q: info.prefix + x.n, rec: x.rec })));
}

function registerPracticeIpc() {
  const { ipcMain } = require("electron");
  ipcMain.handle("practice-progress-for-note", (_e, notePath) => progressForNote(notePath).catch(() => ({})));
  ipcMain.handle("practice-progress-seed", (_e, notePath, items) => seedForNote(notePath, items).catch(() => ({ seeded: 0 })));
  ipcMain.handle("practice-attempt", (_e, payload) => recordAttempt(payload).catch(() => ({ ok: false })));
}

module.exports = { progressForNote, seedForNote, resolveStudyPaths, recordAttempt, registerPracticeIpc, getIndex, buildIndex, planTidy, summarizeTidy, applyTidy, releaseWatchers, medRootFor };
