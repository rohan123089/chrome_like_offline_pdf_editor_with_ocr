/**
 * Kula Agent — context pack + session Markdown (Wave B2).
 * Electron-free: Node tests import directly; browser passes pack/session strings via IPC later.
 *
 * Agent panel API (high level):
 *   buildContextPack, mergePackFields, serializeSession, parseSession
 *   resolveSessionWritePath, readSessionFromDisk, writeSessionToDisk
 *   appendTranscriptTurn, loadSessionModelContext
 *   listSessionIndex, scanAgentSessions, upsertSessionIndex, searchAgentSessions
 *   createAgentSession, updateAgentSessionPack, startAgentSessionWithTask
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter, rankFuzzy, shouldSkipDir, splitFrontmatter } from "../home/homeModel.js";
import { beginTask, makeTaskId, TASK_ID_RE } from "./agentTask.js";

export const AGENT_SESSION_TYPE = "agent-session";
export const AGENT_SESSIONS_DIR = "Agent/Sessions";
export const AGENT_INDEX_REL = "Agent/sessions-index.json";
export const BESIDE_AGENT_SUFFIX = " - Agent.md";

const SESSION_ID_RE = /^kula_sess_\d{8}_[a-z0-9]{6,16}$/;
const ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
const INDEX_VERSION = 1;
const SKIP_SCAN = new Set([".versions", ".journal", ".obsidian", "node_modules"]);

function randomSuffix(len = 10) {
  const bytes = crypto.randomBytes(len);
  let out = "";
  for (const b of bytes) out += ID_ALPHABET[b % ID_ALPHABET.length];
  return out;
}

/** @param {() => number} [now] */
export function makeSessionId(now = () => Date.now()) {
  const d = new Date(now());
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `kula_sess_${y}${m}${day}_${randomSuffix()}`;
}

export function normalizeVaultRel(rel) {
  return String(rel || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

export function vaultRelFromAbs(vaultRoot, absPath) {
  const root = path.resolve(vaultRoot);
  const abs = path.resolve(absPath);
  if (!abs.toLowerCase().startsWith(root.toLowerCase())) return normalizeVaultRel(path.basename(abs));
  return normalizeVaultRel(path.relative(root, abs));
}

function yamlQuote(s) {
  const t = String(s ?? "");
  if (!t) return '""';
  if (/[\n\r:#"\\]/.test(t) || /^\s|\s$/.test(t)) return `"${t.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  return t;
}

function yamlScalar(v) {
  if (v == null || v === "") return '""';
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return yamlQuote(v);
}

/** Minimal YAML block for session frontmatter. */
export function stringifySessionFrontmatter(meta) {
  const lines = ["---"];
  const order = [
    "type",
    "session_id",
    "title",
    "task_id",
    "rules_version",
    "open_path",
    "page",
    "selection",
    "pack_updated",
    "created",
    "updated",
  ];
  const keys = new Set(order);
  for (const k of order) {
    if (meta[k] == null || meta[k] === "") continue;
    lines.push(`${k}: ${yamlScalar(meta[k])}`);
  }
  for (const k of Object.keys(meta)) {
    if (keys.has(k)) continue;
    if (meta[k] == null || meta[k] === "") continue;
    lines.push(`${k}: ${yamlScalar(meta[k])}`);
  }
  lines.push("---");
  return lines.join("\n");
}

/**
 * Locked pack fields — always present; task_id only when set.
 * @param {{ openPath?: string, page?: number|null, selection?: string, taskId?: string|null }} fields
 */
export function buildContextPack(fields = {}) {
  const pack = {
    open_path: normalizeVaultRel(fields.openPath ?? fields.open_path ?? ""),
    page: pageNumber(fields.page),
    selection: String(fields.selection ?? ""),
  };
  const taskId = fields.taskId ?? fields.task_id;
  if (taskId != null && String(taskId).trim()) pack.task_id = String(taskId).trim();
  return pack;
}

export function pageNumber(page) {
  if (page == null || page === "") return null;
  const n = Number(page);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

/** @param {string} openPath absolute or vault-relative doc path */
export function sessionBesidePath(openPath) {
  const p = String(openPath || "").trim();
  if (!p) return "";
  const dir = path.dirname(p);
  const ext = path.extname(p);
  const base = path.basename(p, ext);
  if (!base) return "";
  return path.join(dir, `${base}${BESIDE_AGENT_SUFFIX}`);
}

/** @param {string} vaultRoot @param {string} sessionId */
export function sessionFallbackPath(vaultRoot, sessionId) {
  return path.join(vaultRoot, ...AGENT_SESSIONS_DIR.split("/"), `${sessionId}.md`);
}

/**
 * Prefer `<doc-dir>/<name> - Agent.md` when openPath is set; else vault `Agent/Sessions/<id>.md`.
 */
export function resolveSessionWritePath(vaultRoot, openPath, sessionId) {
  const beside = sessionBesidePath(openPath);
  if (beside) return beside;
  return sessionFallbackPath(vaultRoot, sessionId);
}

/** Absolute path for an open doc under a vault (absolute or vault-relative input). */
export function resolveOpenDocAbs(vaultRoot, openPath) {
  const p = String(openPath || "").trim();
  if (!p) return "";
  return path.isAbsolute(p) ? p : path.join(path.resolve(vaultRoot), ...normalizeVaultRel(p).split("/"));
}

export function packOpenPath(vaultRoot, openPath) {
  const abs = resolveOpenDocAbs(vaultRoot, openPath);
  return abs ? vaultRelFromAbs(vaultRoot, abs) : "";
}

export function isBesideAgentSession(fileName) {
  return new RegExp(`${BESIDE_AGENT_SUFFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i").test(String(fileName || ""));
}

export function isAgentSessionFileName(fileName) {
  const n = String(fileName || "");
  if (!/\.md$/i.test(n)) return false;
  if (isBesideAgentSession(n)) return true;
  return /^kula_sess_\d{8}_[a-z0-9]+\.md$/i.test(n);
}

const TRANSCRIPT_HEADING = "## Transcript";

export function defaultSessionBody(title = "") {
  const lines = [];
  if (title) lines.push(`# ${title}`, "");
  lines.push(TRANSCRIPT_HEADING, "", "_Transcript turns are stored here; loading a past session for the model does not include this section._", "");
  return lines.join("\n");
}

/**
 * @param {{
 *   sessionId: string,
 *   title?: string,
 *   pack: ReturnType<buildContextPack>,
 *   rulesVersion?: string|null,
 *   created?: string,
 *   updated?: string,
 *   body?: string,
 *   extraMeta?: Record<string, string>,
 * }} doc
 */
export function serializeSession(doc) {
  const nowIso = new Date().toISOString();
  const meta = {
    type: AGENT_SESSION_TYPE,
    session_id: doc.sessionId,
    title: doc.title || sessionTitleFromPath(doc.pack?.open_path),
    rules_version: doc.rulesVersion || undefined,
    open_path: doc.pack?.open_path ?? "",
    page: doc.pack?.page ?? "",
    selection: doc.pack?.selection ?? "",
    pack_updated: doc.updated || nowIso,
    created: doc.created || nowIso,
    updated: doc.updated || nowIso,
    ...(doc.extraMeta || {}),
  };
  if (doc.pack?.task_id) meta.task_id = doc.pack.task_id;
  const body = doc.body != null ? String(doc.body) : defaultSessionBody(meta.title);
  return `${stringifySessionFrontmatter(meta)}\n\n${body.replace(/^\n+/, "")}`;
}

function sessionTitleFromPath(openPath) {
  const rel = normalizeVaultRel(openPath);
  if (!rel) return "Agent session";
  const base = path.basename(rel, path.extname(rel));
  return base ? `${base} — agent` : "Agent session";
}

/**
 * @param {string} text full session .md
 * @param {{ path?: string }} [ctx]
 */
export function parseSession(text, ctx = {}) {
  const { fm, body } = splitFrontmatter(text);
  const meta = parseFrontmatter(fm);
  const pack = buildContextPack({
    open_path: meta.open_path,
    page: meta.page,
    selection: meta.selection,
    task_id: meta.task_id,
  });
  const transcript = sectionBody(body, "Transcript");
  return {
    meta: {
      type: String(meta.type || "").toLowerCase(),
      session_id: String(meta.session_id || meta.session || "").trim(),
      title: String(meta.title || "").trim(),
      task_id: pack.task_id || null,
      rules_version: String(meta.rules_version || "").trim() || null,
      open_path: pack.open_path,
      page: pack.page,
      selection: pack.selection,
      cli_session_id: String(meta.cli_session_id || "").trim(),
      pack_updated: String(meta.pack_updated || meta.updated || "").trim(),
      created: String(meta.created || "").trim(),
      updated: String(meta.updated || "").trim(),
    },
    pack,
    body,
    transcript,
    path: ctx.path || "",
  };
}

function sectionBody(body, heading) {
  const re = new RegExp(`^##\\s+${heading}\\s*$`, "mi");
  const m = re.exec(body);
  if (!m) return "";
  const rest = body.slice(m.index + m[0].length);
  const next = /^##\s+\S/m.exec(rest);
  return (next ? rest.slice(0, next.index) : rest).trim();
}

/**
 * Model-facing load: pack + pointer only — never the full transcript body.
 * @param {string} text
 * @param {{ path?: string, sliceChars?: number }} [opts]
 */
export function loadSessionModelContext(text, opts = {}) {
  const parsed = parseSession(text, { path: opts.path });
  const sliceChars = Number(opts.sliceChars) > 0 ? Number(opts.sliceChars) : 0;
  const transcript = parsed.transcript || "";
  const pointer = {
    session_path: opts.path || parsed.path || "",
    session_id: parsed.meta.session_id,
    title: parsed.meta.title || sessionTitleFromPath(parsed.pack.open_path),
    transcript_heading: TRANSCRIPT_HEADING,
    transcript_chars: transcript.length,
    transcript_turns: countTranscriptTurns(transcript),
  };
  let slice = "";
  if (sliceChars && transcript.length) {
    slice = transcript.slice(-sliceChars);
  }
  const out = {
    session_id: parsed.meta.session_id,
    title: pointer.title,
    pack: { ...parsed.pack },
    rules_version: parsed.meta.rules_version,
    pointer,
  };
  if (slice) out.pointer.transcript_tail_slice = slice;
  if (!out.pack.open_path && !out.pack.page && !out.pack.selection && !out.pack.task_id) {
    /* pack still exposes keys; open_path/page/selection always on buildContextPack */
  }
  return out;
}

function countTranscriptTurns(transcript) {
  return (String(transcript || "").match(/^###\s+(user|assistant|system)\b/gim) || []).length;
}

/**
 * Merge locked pack fields into an existing session file (preserves transcript).
 * @param {string} text
 * @param {ReturnType<buildContextPack>} pack
 * @param {{ now?: () => number }} [opts]
 */
export function mergePackIntoSession(text, pack, opts = {}) {
  const parsed = parseSession(text);
  const nowIso = new Date(opts.now ? opts.now() : Date.now()).toISOString();
  const sessionId = parsed.meta.session_id || makeSessionId(opts.now);
  return serializeSession({
    sessionId,
    title: parsed.meta.title,
    pack: buildContextPack({ ...parsed.pack, ...pack }),
    rulesVersion: parsed.meta.rules_version,
    created: parsed.meta.created || nowIso,
    updated: nowIso,
    body: parsed.body,
    extraMeta: parsed.meta.cli_session_id ? { cli_session_id: parsed.meta.cli_session_id } : undefined,
  });
}

export function appendTranscriptTurn(text, role, content, opts = {}) {
  const parsed = parseSession(text);
  const stamp = new Date(opts.now ? opts.now() : Date.now()).toISOString();
  const r = String(role || "user").toLowerCase();
  const turn = `### ${r} — ${stamp}\n\n${String(content || "").trim()}\n`;
  let body = parsed.body || defaultSessionBody(parsed.meta.title);
  if (!/^##\s+Transcript\s*$/im.test(body)) {
    body = `${body.replace(/\s+$/, "")}\n\n${TRANSCRIPT_HEADING}\n\n`;
  }
  const re = /^##\s+Transcript\s*$/im;
  const m = re.exec(body);
  const head = m ? body.slice(0, m.index + m[0].length) : body;
  const tail = m ? body.slice(m.index + m[0].length) : "\n";
  const newBody = `${head}\n\n${turn}\n${tail.replace(/^\n+/, "")}`.replace(/\n{4,}/g, "\n\n\n");
  const nowIso = stamp;
  return serializeSession({
    sessionId: parsed.meta.session_id || makeSessionId(opts.now),
    title: parsed.meta.title,
    pack: parsed.pack,
    rulesVersion: parsed.meta.rules_version,
    created: parsed.meta.created || nowIso,
    updated: nowIso,
    body: newBody,
    extraMeta: parsed.meta.cli_session_id ? { cli_session_id: parsed.meta.cli_session_id } : undefined,
  });
}

/** @param {string} vaultRoot */
export function indexFilePath(vaultRoot) {
  return path.join(vaultRoot, ...AGENT_INDEX_REL.split("/"));
}

/**
 * @param {{ sessions?: object[] }} raw
 */
export function normalizeSessionIndex(raw) {
  const sessions = Array.isArray(raw?.sessions) ? raw.sessions : [];
  return {
    version: INDEX_VERSION,
    sessions: sessions.map((s) => ({
      session_id: String(s.session_id || ""),
      title: String(s.title || ""),
      path: String(s.path || ""),
      open_path: normalizeVaultRel(s.open_path || ""),
      task_id: s.task_id ? String(s.task_id) : null,
      mtime_ms: Number(s.mtime_ms) || 0,
    })),
  };
}

export function sessionToIndexEntry(parsed, absPath, vaultRoot, mtimeMs = 0) {
  return {
    session_id: parsed.meta.session_id,
    title: parsed.meta.title || sessionTitleFromPath(parsed.pack.open_path),
    path: vaultRelFromAbs(vaultRoot, absPath),
    open_path: parsed.pack.open_path,
    task_id: parsed.pack.task_id || null,
    mtime_ms: mtimeMs,
  };
}

export function upsertSessionIndex(index, entry) {
  const base = normalizeSessionIndex(index);
  const i = base.sessions.findIndex((s) => s.session_id === entry.session_id || s.path === entry.path);
  if (i >= 0) base.sessions[i] = { ...base.sessions[i], ...entry };
  else base.sessions.push(entry);
  base.sessions.sort((a, b) => b.mtime_ms - a.mtime_ms || a.title.localeCompare(b.title));
  return base;
}

/**
 * Slash-palette fuzzy search over session index rows (title + vault path + open_path).
 * @param {ReturnType<normalizeSessionIndex>["sessions"]} sessions
 */
export function searchAgentSessions(sessions, query, limit = 25) {
  const items = (sessions || []).map((s) => ({
    name: s.title || path.basename(s.path, ".md"),
    path: [s.path, s.open_path].filter(Boolean).join(" "),
    boost: Math.min(20, (Number(s.mtime_ms) || 0) / 1e12),
    session: s,
  }));
  return rankFuzzy(items, query, limit).map((x) => x.session);
}

function walkMdSessions(dir, out, depth = 0) {
  if (!fs.existsSync(dir) || depth > 12) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.isFile() && isAgentSessionFileName(e.name)) {
      out.push(path.join(dir, e.name));
      continue;
    }
    if (!e.isDirectory()) continue;
    const name = e.name;
    if (SKIP_SCAN.has(name) || shouldSkipDir(name)) continue;
    walkMdSessions(path.join(dir, name), out, depth + 1);
  }
}

/** Discover session files under vault (beside notes + Agent/Sessions). */
export function scanAgentSessionFiles(vaultRoot) {
  const root = path.resolve(vaultRoot);
  const out = [];
  const sessionsDir = path.join(root, ...AGENT_SESSIONS_DIR.split("/"));
  if (fs.existsSync(sessionsDir)) walkMdSessions(sessionsDir, out, 0);
  walkMdSessions(root, out, 0);
  const seen = new Set();
  return out.filter((p) => {
    const key = path.resolve(p).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function readSessionFromDisk(absPath) {
  const text = fs.readFileSync(absPath, "utf8");
  return parseSession(text, { path: absPath });
}

export function writeSessionToDisk(absPath, text) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, text, "utf8");
}

export function loadSessionModelContextFromDisk(absPath, opts = {}) {
  const text = fs.readFileSync(absPath, "utf8");
  return loadSessionModelContext(text, { path: absPath, ...opts });
}

export function readSessionIndex(vaultRoot) {
  const p = indexFilePath(vaultRoot);
  if (!fs.existsSync(p)) return normalizeSessionIndex({});
  try {
    return normalizeSessionIndex(JSON.parse(fs.readFileSync(p, "utf8")));
  } catch {
    return normalizeSessionIndex({});
  }
}

export function writeSessionIndex(vaultRoot, index) {
  const p = indexFilePath(vaultRoot);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, `${JSON.stringify(normalizeSessionIndex(index), null, 2)}\n`, "utf8");
}

export function rebuildSessionIndex(vaultRoot) {
  const files = scanAgentSessionFiles(vaultRoot);
  let sessions = [];
  for (const abs of files) {
    try {
      const st = fs.statSync(abs);
      const parsed = readSessionFromDisk(abs);
      if (parsed.meta.type && parsed.meta.type !== AGENT_SESSION_TYPE) continue;
      sessions.push(sessionToIndexEntry(parsed, abs, vaultRoot, st.mtimeMs));
    } catch {
      /* skip unreadable */
    }
  }
  const index = { version: INDEX_VERSION, sessions };
  writeSessionIndex(vaultRoot, index);
  return index;
}

/**
 * Create a new session file and index entry.
 * @param {{
 *   vaultRoot: string,
 *   openPath?: string,
 *   page?: number|null,
 *   selection?: string,
 *   taskId?: string|null,
 *   title?: string,
 *   makeSessionId?: () => string,
 *   now?: () => number,
 * }} opts
 */
export function createAgentSession(opts) {
  const sessionId = (opts.makeSessionId || (() => makeSessionId(opts.now)))();
  const openAbs = resolveOpenDocAbs(opts.vaultRoot, opts.openPath || "");
  const pack = buildContextPack({
    openPath: packOpenPath(opts.vaultRoot, opts.openPath || ""),
    page: opts.page,
    selection: opts.selection,
    taskId: opts.taskId,
  });
  const absPath = resolveSessionWritePath(opts.vaultRoot, openAbs, sessionId);
  const text = serializeSession({
    sessionId,
    title: opts.title,
    pack,
    created: new Date(opts.now ? opts.now() : Date.now()).toISOString(),
  });
  writeSessionToDisk(absPath, text);
  const parsed = parseSession(text, { path: absPath });
  const mtimeMs = opts.now ? opts.now() : Date.now();
  const entry = sessionToIndexEntry(parsed, absPath, opts.vaultRoot, mtimeMs);
  const index = upsertSessionIndex(readSessionIndex(opts.vaultRoot), entry);
  writeSessionIndex(opts.vaultRoot, index);
  return { sessionId, absPath, vaultRel: entry.path, pack, text, indexEntry: entry };
}

/**
 * @param {string} absPath
 * @param {Partial<ReturnType<buildContextPack>>} packFields
 */
export function updateAgentSessionPack(absPath, packFields, opts = {}) {
  const text = fs.readFileSync(absPath, "utf8");
  const merged = mergePackIntoSession(text, buildContextPack(packFields), opts);
  writeSessionToDisk(absPath, merged);
  const parsed = parseSession(merged, { path: absPath });
  const st = fs.statSync(absPath);
  const vaultRoot = opts.vaultRoot;
  if (vaultRoot) {
    const entry = sessionToIndexEntry(parsed, absPath, vaultRoot, st.mtimeMs);
    writeSessionIndex(opts.vaultRoot, upsertSessionIndex(readSessionIndex(vaultRoot), entry));
  }
  return { text: merged, pack: parsed.pack, meta: parsed.meta };
}

/**
 * beginTask + new session with task_id on the pack.
 * @param {Parameters<beginTask>[0] & { vaultRoot: string, openPath?: string, page?: number|null, selection?: string, title?: string }} opts
 */
export function startAgentSessionWithTask(opts) {
  const task = beginTask({
    goal: opts.goal,
    rulesDir: opts.rulesDir,
    context: { ...(opts.context || {}), openPath: opts.openPath || opts.context?.openPath },
    now: opts.now,
    makeId: opts.makeId,
  });
  const created = createAgentSession({
    vaultRoot: opts.vaultRoot,
    openPath: opts.openPath,
    page: opts.page,
    selection: opts.selection,
    taskId: task.task_id,
    title: opts.title,
    makeSessionId: opts.makeSessionId,
    now: opts.now,
  });
  return { ...created, task, rules_version: task.rules_version };
}

export { SESSION_ID_RE, TASK_ID_RE };
