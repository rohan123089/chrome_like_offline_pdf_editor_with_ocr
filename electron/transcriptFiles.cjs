/**
 * Recorder files:
 * - "<note> - Recording YYYY-MM-DD HHmm.md" next to the note it was started from,
 *   "<pdf> - Transcript YYYY-MM-DD HHmm.md" next to the PDF that was open when recording began,
 *   or "Recording YYYY-MM-DD HHmm.md" in the Home folder being browsed or the default folder.
 *   The main process derives every path; the page only gets a session id back, so it can append
 *   to and rewrite its own transcript but can't name other files.
 * - The audio, streamed to userData/recordings while recording (so a crash keeps it), then moved
 *   next to the transcript or deleted when the user decides on Stop.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { app, dialog, ipcMain } = require("electron");
const { isAllowed, markSelfWrite } = require("./fileSave.cjs");
const { isWritableText } = require("./textFiles.cjs");
const { insideHomeRoot } = require("./homeFileOps.cjs");
const { journalVaultWrite } = require("./vaultWrite.cjs");

const TRANSCRIPT_MAX_BYTES = 2 * 1024 * 1024;
const AUDIO_CHUNK_MAX_BYTES = 8 * 1024 * 1024;
const STALE_RECORDING_MS = 14 * 24 * 3600 * 1000;

const settingsPath = () => path.join(app.getPath("userData"), "recorder.json");
const recordingsDir = () => path.join(app.getPath("userData"), "recordings");

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), "utf8")) || {};
  } catch {
    return {};
  }
}

function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(next));
  return next;
}

async function isDir(p) {
  const st = await fs.promises.stat(p).catch(() => null);
  return Boolean(st?.isDirectory());
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function stamp(date) {
  const d = new Date(Number(date) || Date.now());
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function pdfBase(pdfPath) {
  return path.basename(path.resolve(pdfPath)).replace(/\.pdf$/i, "");
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "name.md", or "name (2).md" etc. when taken. */
async function uniquePath(dir, base, ext) {
  for (let i = 1; i < 100; i++) {
    const abs = path.join(dir, `${base}${i > 1 ? ` (${i})` : ""}${ext}`);
    if (!(await fs.promises.stat(abs).catch(() => null))) return abs;
  }
  throw new Error("Couldn't find a free file name for the transcript.");
}

/** id -> { path, pdfPath, journaledAt? } for transcripts created this session. */
const sessions = new Map();
/** Streaming appends are journaled at most this often per session. */
const APPEND_JOURNAL_MS = 60 * 1000;
/** id -> { file } for audio being recorded. */
const recordings = new Map();

function sameDir(a, b) {
  return Boolean(a && b) && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

/**
 * Where the transcript goes, by anchor: beside the note it was started from, beside the PDF,
 * in a folder being browsed on Home (inside a pinned folder), or in the default folder.
 */
async function targetFor({ notePath, pdfPath, folderPath, startedAt }) {
  if (notePath) {
    if (!/\.(md|markdown)$/i.test(String(notePath)) || !isWritableText(notePath)) throw new Error("Recordings are only linked to a note that's open.");
    const abs = path.resolve(notePath);
    return { dir: path.dirname(abs), base: `${path.basename(abs, path.extname(abs))} - Recording ${stamp(startedAt)}` };
  }
  if (pdfPath) {
    if (!/\.pdf$/i.test(String(pdfPath)) || !isAllowed(pdfPath)) throw new Error("Transcripts are only kept next to a PDF you opened.");
    return { dir: path.dirname(path.resolve(pdfPath)), base: `${pdfBase(pdfPath)} - Transcript ${stamp(startedAt)}` };
  }
  const folder = readSettings().folder;
  if (folderPath) {
    const ok = typeof folderPath === "string" && path.isAbsolute(folderPath) && (insideHomeRoot(folderPath) || sameDir(folderPath, folder));
    if (!ok) throw new Error("Recordings only go into a pinned Home folder or the default folder.");
    if (!(await isDir(folderPath))) throw new Error("That folder no longer exists.");
    return { dir: path.resolve(folderPath), base: `Recording ${stamp(startedAt)}` };
  }
  if (!folder || !(await isDir(folder))) return null;
  return { dir: folder, base: `Recording ${stamp(startedAt)}` };
}

async function createTranscript({ notePath = "", pdfPath = "", folderPath = "", startedAt, text = "" } = {}) {
  const target = await targetFor({ notePath, pdfPath, folderPath, startedAt });
  if (!target) return { ok: false, needsFolder: true };
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > TRANSCRIPT_MAX_BYTES) throw new Error("Bad transcript text.");
  const file = await uniquePath(target.dir, target.base, ".md");
  markSelfWrite(file);
  await fs.promises.writeFile(file, text, { encoding: "utf8", flag: "wx" });
  const id = crypto.randomUUID();
  sessions.set(id, { path: file, pdfPath: pdfPath ? path.resolve(pdfPath) : "" });
  const st = await fs.promises.stat(file);
  await journalVaultWrite({
    absPath: file,
    before: null,
    after: text,
    created: true,
    client: "recorder",
    tool: "recorder",
    op: "create",
  });
  return { ok: true, id, path: file, name: path.basename(file), mtimeMs: st.mtimeMs };
}

function sessionFor(id) {
  const s = sessions.get(String(id || ""));
  if (!s) throw new Error("That transcript isn't open for writing.");
  return s;
}

async function appendTranscript({ id, text } = {}) {
  const s = sessionFor(id);
  if (typeof text !== "string" || !text) return { ok: true };
  const st = await fs.promises.stat(s.path).catch(() => null);
  if (!st) throw new Error("The transcript file was moved or deleted.");
  if (st.size + Buffer.byteLength(text, "utf8") > TRANSCRIPT_MAX_BYTES) throw new Error("The transcript is over 2 MB.");
  // Coalesced: first append of a session, then at most once a minute.
  const now = Date.now();
  const willJournal = !s.journaledAt || now - s.journaledAt >= APPEND_JOURNAL_MS;
  // Only journaled appends pay for the extra reads. Their "before" is the file as it was just before
  // this append, so undo rolls back that minute's last append window, not the whole recording
  // (appends made between journal lines are lumped into the next journaled one's baseline).
  const beforeText = willJournal ? await fs.promises.readFile(s.path, "utf8").catch(() => "") : null;
  markSelfWrite(s.path);
  await fs.promises.appendFile(s.path, text, "utf8");
  if (willJournal) {
    s.journaledAt = now;
    try {
      const afterText = await fs.promises.readFile(s.path, "utf8");
      await journalVaultWrite({ absPath: s.path, before: beforeText, after: afterText, created: false, client: "recorder", tool: "recorder", op: "append" });
    } catch {
      // History only; never fail the append.
    }
  }
  return { ok: true };
}

let tmpSeq = 0;

async function writeTranscript({ id, text } = {}) {
  const s = sessionFor(id);
  if (typeof text !== "string") throw new Error("Missing transcript text.");
  if (Buffer.byteLength(text, "utf8") > TRANSCRIPT_MAX_BYTES) throw new Error("The transcript would be over 2 MB.");
  const before = await fs.promises.readFile(s.path, "utf8").catch(() => null);
  const tmp = `${s.path}.${process.pid}.${++tmpSeq}.ope-tmp`;
  markSelfWrite(s.path);
  markSelfWrite(tmp);
  await fs.promises.writeFile(tmp, text, "utf8");
  try {
    await fs.promises.rename(tmp, s.path);
  } catch (error) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw error;
  }
  markSelfWrite(s.path);
  const st = await fs.promises.stat(s.path);
  if (before !== text) {
    await journalVaultWrite({
      absPath: s.path,
      before,
      after: text,
      created: before == null,
      client: "recorder",
      tool: "recorder",
      op: before == null ? "create" : "edit",
    });
  }
  return { ok: true, path: s.path, mtimeMs: st.mtimeMs };
}

/** A recording that heard nothing: its transcript file is removed rather than left empty. */
async function discardTranscript({ id } = {}) {
  const s = sessionFor(id);
  sessions.delete(String(id));
  // Keep the discarded text in the journal so it can be recovered.
  const before = await fs.promises.readFile(s.path, "utf8").catch(() => null);
  if (before != null) {
    try {
      await journalVaultWrite({
        absPath: s.path,
        before,
        after: "",
        created: false,
        removed: true,
        client: "recorder",
        tool: "recorder",
        op: "discard",
      });
    } catch {
      // History only.
    }
  }
  markSelfWrite(s.path);
  await fs.promises.unlink(s.path).catch(() => {});
  return { ok: true };
}

/** File names only (from the PDF's embedded link list): nothing that leaves the PDF's folder. */
function safeName(name) {
  const n = String(name || "").trim();
  if (!n || n !== path.basename(n) || /[<>:"/\\|?*\u0000-\u001f]/.test(n) || !/\.md$/i.test(n) || n.startsWith(".")) return "";
  return n;
}

/**
 * Transcripts linked to a PDF: "<pdf> - Transcript *.md" in its folder, plus any `names` the PDF
 * lists in its embedded links that still exist (renamed ones, or ones made before a rename).
 */
async function listTranscripts({ pdfPath, names = [] } = {}) {
  if (!pdfPath || !/\.pdf$/i.test(String(pdfPath))) return [];
  const dir = path.dirname(path.resolve(pdfPath));
  const pattern = new RegExp(`^${escapeRegExp(pdfBase(pdfPath))} - Transcript .*\\.md$`, "i");
  const wanted = new Set((Array.isArray(names) ? names : []).map(safeName).filter(Boolean).map((n) => n.toLowerCase()));
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const ent of entries) {
    if (!ent.isFile() || !(pattern.test(ent.name) || wanted.has(ent.name.toLowerCase()))) continue;
    const abs = path.join(dir, ent.name);
    const st = await fs.promises.stat(abs).catch(() => null);
    if (st) out.push({ path: abs, name: ent.name, mtimeMs: st.mtimeMs });
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

async function pickFolder(win) {
  const result = await dialog.showOpenDialog(win || undefined, {
    title: "Default folder for recordings made without a PDF open",
    properties: ["openDirectory", "createDirectory"],
    defaultPath: readSettings().folder || undefined,
  });
  if (result.canceled || !result.filePaths?.length) return { folder: readSettings().folder || "" };
  return { folder: writeSettings({ folder: result.filePaths[0] }).folder };
}

// ---------- audio ----------

async function beginRecording({ ext = "webm" } = {}) {
  const safeExt = /^(webm|ogg)$/.test(ext) ? ext : "webm";
  await fs.promises.mkdir(recordingsDir(), { recursive: true });
  const id = crypto.randomUUID();
  const file = path.join(recordingsDir(), `${id}.${safeExt}`);
  await fs.promises.writeFile(file, Buffer.alloc(0));
  recordings.set(id, { file });
  return { ok: true, id };
}

async function appendRecording({ id, bytes } = {}) {
  const rec = recordings.get(String(id || ""));
  if (!rec) throw new Error("That recording isn't open.");
  const buf = ArrayBuffer.isView(bytes) ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Buffer.from(bytes || []);
  if (buf.length > AUDIO_CHUNK_MAX_BYTES) throw new Error("Audio chunk too large.");
  if (buf.length) await fs.promises.appendFile(rec.file, buf);
  return { ok: true };
}

async function moveFile(from, to) {
  try {
    await fs.promises.rename(from, to);
  } catch (error) {
    if (error?.code !== "EXDEV") throw error;
    await fs.promises.copyFile(from, to);
    await fs.promises.unlink(from);
  }
}

const SEEKABLE_MAX_BYTES = 200 * 1024 * 1024;

/**
 * MediaRecorder's WebM has no duration and no seek index, so players can't jump to a time.
 * Rewrites its metadata in place with both (ts-ebml); a file it can't parse is left as it was.
 */
async function makeWebmSeekable(file) {
  const st = await fs.promises.stat(file).catch(() => null);
  if (!st || !st.size || st.size > SEEKABLE_MAX_BYTES) return false;
  const { Decoder, Reader, tools } = require("ts-ebml");
  const buf = await fs.promises.readFile(file);
  const reader = new Reader();
  reader.logging = false;
  reader.drop_default_duration = false;
  for (const el of new Decoder().decode(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))) reader.read(el);
  reader.stop();
  if (!reader.metadatas.length || !reader.duration) return false;
  const head = Buffer.from(tools.makeMetadataSeekable(reader.metadatas, reader.duration, reader.cues));
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
  try {
    await fs.promises.writeFile(tmp, Buffer.concat([head, buf.subarray(reader.metadataSize)]));
    await fs.promises.rename(tmp, file);
  } catch (error) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw error;
  }
  return true;
}

/** keep: move the audio next to the transcript (same base name); otherwise delete it. */
async function finishRecording({ id, keep = false, transcriptId } = {}) {
  const rec = recordings.get(String(id || ""));
  if (!rec) throw new Error("That recording isn't open.");
  recordings.delete(String(id));
  if (!keep) {
    await fs.promises.unlink(rec.file).catch(() => {});
    return { ok: true, kept: false };
  }
  if (rec.file.endsWith(".webm")) await makeWebmSeekable(rec.file).catch(() => false);
  const s = sessionFor(transcriptId);
  const dir = path.dirname(s.path);
  const base = path.basename(s.path, ".md");
  const dest = await uniquePath(dir, base, path.extname(rec.file));
  markSelfWrite(dest);
  await moveFile(rec.file, dest);
  return { ok: true, kept: true, path: dest, name: path.basename(dest) };
}

// ---------- 16 kHz PCM for the second pass and crash recovery ----------
//
// "<id>.pcm" (mono Int16, ~115 MB an hour) plus "<id>.json", the sidecar: state, the meta the
// transcript was written with, the page timeline and per-frame levels. Main records the
// transcript's path from its own session table, so a sidecar never names a file the page chose.

const PCM_STATES = new Set(["recording", "stopped", "done"]);
const SIDECAR_MAX_BYTES = 8 * 1024 * 1024;
/** id -> { pcm, json } for PCM being recorded or refined this run. */
const pcmRecordings = new Map();

function validId(id) {
  const s = String(id || "");
  if (!/^[0-9a-f-]{36}$/i.test(s)) throw new Error("Bad recording id.");
  return s;
}

function pcmPaths(id) {
  const safe = validId(id);
  return { pcm: path.join(recordingsDir(), `${safe}.pcm`), json: path.join(recordingsDir(), `${safe}.json`) };
}

async function readSidecar(id) {
  const { json } = pcmPaths(id);
  const text = await fs.promises.readFile(json, "utf8").catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function writeSidecar(id, data) {
  const { json } = pcmPaths(id);
  const text = JSON.stringify({ ...data, updatedAt: Date.now() });
  if (Buffer.byteLength(text) > SIDECAR_MAX_BYTES) throw new Error("Recording details are too large.");
  const tmp = `${json}.${process.pid}.${++tmpSeq}.tmp`;
  await fs.promises.writeFile(tmp, text, "utf8");
  await fs.promises.rename(tmp, json);
}

/** Only these come from the page; `transcriptPath` is filled in from the session here. */
function cleanPatch(patch = {}) {
  const out = {};
  if (patch.state != null) {
    if (!PCM_STATES.has(patch.state)) throw new Error("Bad recording state.");
    out.state = patch.state;
  }
  if (patch.meta && typeof patch.meta === "object") out.meta = patch.meta;
  if (Array.isArray(patch.timeline)) out.timeline = patch.timeline.filter((x) => x && Number.isFinite(Number(x.t))).map((x) => ({ t: Number(x.t), page: Number(x.page) || 0 }));
  if (patch.levels && typeof patch.levels === "object") out.levels = patch.levels;
  if (Array.isArray(patch.terms)) out.terms = patch.terms.map(String).slice(0, 400);
  if (Number.isFinite(Number(patch.audioSec))) out.audioSec = Number(patch.audioSec);
  if (patch.audioKept != null) out.audioKept = String(patch.audioKept || "");
  return out;
}

async function beginPcm({ transcriptId, ...patch } = {}) {
  const s = sessionFor(transcriptId);
  await fs.promises.mkdir(recordingsDir(), { recursive: true });
  const id = crypto.randomUUID();
  const paths = pcmPaths(id);
  await fs.promises.writeFile(paths.pcm, Buffer.alloc(0));
  await writeSidecar(id, { v: 1, id, state: "recording", startedAt: Date.now(), transcriptPath: s.path, pdfPath: s.pdfPath || "", ...cleanPatch(patch) });
  pcmRecordings.set(id, paths);
  return { ok: true, id };
}

async function appendPcm({ id, bytes } = {}) {
  const rec = pcmRecordings.get(String(id || ""));
  if (!rec) throw new Error("That recording isn't open.");
  const buf = ArrayBuffer.isView(bytes) ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Buffer.from(bytes || []);
  if (buf.length > AUDIO_CHUNK_MAX_BYTES || buf.length % 2) throw new Error("Bad audio chunk.");
  if (buf.length) await fs.promises.appendFile(rec.pcm, buf);
  return { ok: true };
}

async function updatePcmState({ id, ...patch } = {}) {
  const current = await readSidecar(id);
  if (!current) throw new Error("That recording's details are missing.");
  await writeSidecar(id, { ...current, ...cleanPatch(patch) });
  return { ok: true };
}

async function discardPcm({ id } = {}) {
  const paths = pcmPaths(id);
  pcmRecordings.delete(String(id));
  await fs.promises.unlink(paths.pcm).catch(() => {});
  await fs.promises.unlink(paths.json).catch(() => {});
  return { ok: true };
}

/** Recordings a crash (or closing mid-recording) left unfinished: sidecar still recording/stopped, PCM present. */
async function pendingRecordings() {
  const names = await fs.promises.readdir(recordingsDir()).catch(() => []);
  const out = [];
  for (const name of names) {
    const m = /^([0-9a-f-]{36})\.json$/i.exec(name);
    if (!m || pcmRecordings.has(m[1])) continue;
    const side = await readSidecar(m[1]);
    if (!side || !["recording", "stopped"].includes(side.state)) continue;
    const st = await fs.promises.stat(pcmPaths(m[1]).pcm).catch(() => null);
    if (!st || st.size < 32000) continue;
    out.push({
      id: m[1],
      state: side.state,
      title: String(side.meta?.title || "Recording"),
      startedAt: Number(side.meta?.startedAt || side.startedAt) || 0,
      durationSec: st.size / 32000,
      transcriptName: path.basename(String(side.transcriptPath || "")),
    });
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

/**
 * Picks an unfinished recording back up: its transcript (re-created at the same place if it was
 * deleted) is opened for writing again, and its details are returned for the second pass.
 */
async function recoverPcm({ id } = {}) {
  const side = await readSidecar(id);
  if (!side || !side.transcriptPath) throw new Error("That recording's details are missing.");
  const paths = pcmPaths(id);
  if (!(await fs.promises.stat(paths.pcm).catch(() => null))) throw new Error("The recording's audio is gone.");
  const file = path.resolve(side.transcriptPath);
  let text = await fs.promises.readFile(file, "utf8").catch(() => null);
  let recreated = false;
  if (text == null) {
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    text = "";
    recreated = true;
    markSelfWrite(file);
    try {
      await fs.promises.writeFile(file, text, { encoding: "utf8", flag: "wx" });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      text = await fs.promises.readFile(file, "utf8");
      recreated = false;
    }
  }
  const transcriptId = crypto.randomUUID();
  sessions.set(transcriptId, { path: file, pdfPath: side.pdfPath || "" });
  pcmRecordings.set(validId(id), paths);
  // Existing file: metadata-only re-bind. Missing file: full create line so undo can quarantine.
  try {
    if (recreated) {
      await journalVaultWrite({ absPath: file, before: null, after: text, created: true, client: "recorder", tool: "recorder", op: "recover" });
    } else {
      await journalVaultWrite({ absPath: file, before: null, after: "", created: false, client: "recorder", tool: "recorder", op: "recover" });
    }
  } catch {
    // History only.
  }
  return { ok: true, transcriptId, path: file, name: path.basename(file), text, sidecar: side };
}

/** For transcribeJob: the PCM file of a recording opened this run. */
function pcmFileFor(id) {
  const rec = pcmRecordings.get(String(id || ""));
  if (!rec) throw new Error("That recording isn't open.");
  return rec.pcm;
}

/** Recordings orphaned by a crash are kept two weeks in userData/recordings, then cleared. */
async function clearStaleRecordings() {
  const entries = await fs.promises.readdir(recordingsDir()).catch(() => []);
  const now = Date.now();
  for (const name of entries) {
    const abs = path.join(recordingsDir(), name);
    const st = await fs.promises.stat(abs).catch(() => null);
    if (st && now - st.mtimeMs > STALE_RECORDING_MS) await fs.promises.unlink(abs).catch(() => {});
  }
}

async function asResult(fn) {
  try {
    return await fn();
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

function registerTranscriptFiles(getWindow) {
  ipcMain.handle("recorder-folder-get", () => ({ folder: readSettings().folder || "" }));
  ipcMain.handle("recorder-folder-pick", () => pickFolder(getWindow?.()));
  ipcMain.handle("transcript-create", (_event, payload) => asResult(() => createTranscript(payload)));
  ipcMain.handle("transcript-append", (_event, payload) => asResult(() => appendTranscript(payload)));
  ipcMain.handle("transcript-write", (_event, payload) => asResult(() => writeTranscript(payload)));
  ipcMain.handle("transcript-discard", (_event, payload) => asResult(() => discardTranscript(payload)));
  ipcMain.handle("transcripts-list", (_event, payload) => listTranscripts(payload));
  ipcMain.handle("recording-begin", (_event, payload) => asResult(() => beginRecording(payload)));
  ipcMain.handle("recording-append", (_event, payload) => asResult(() => appendRecording(payload)));
  ipcMain.handle("recording-finish", (_event, payload) => asResult(() => finishRecording(payload)));
  ipcMain.handle("recording-pcm-begin", (_event, payload) => asResult(() => beginPcm(payload)));
  ipcMain.handle("recording-pcm-append", (_event, payload) => asResult(() => appendPcm(payload)));
  ipcMain.handle("recording-state", (_event, payload) => asResult(() => updatePcmState(payload)));
  ipcMain.handle("recording-pcm-discard", (_event, payload) => asResult(() => discardPcm(payload)));
  ipcMain.handle("recordings-pending", () => pendingRecordings().catch(() => []));
  ipcMain.handle("recording-recover", (_event, payload) => asResult(() => recoverPcm(payload)));
  app.whenReady().then(() => setTimeout(() => clearStaleRecordings().catch(() => {}), 10_000));
}

module.exports = {
  registerTranscriptFiles,
  listTranscripts,
  createTranscript,
  appendTranscript,
  writeTranscript,
  discardTranscript,
  stamp,
  safeName,
  beginPcm,
  appendPcm,
  updatePcmState,
  discardPcm,
  pendingRecordings,
  recoverPcm,
  readSidecar,
  pcmFileFor,
  makeWebmSeekable,
};
