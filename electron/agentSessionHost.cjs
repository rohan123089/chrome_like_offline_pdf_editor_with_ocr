/**
 * Agent session files + active task for Door C.
 * Wraps js/core/agentPack.js (ESM) from Electron main; stamps task_id / rules_version
 * onto journal writes via getActiveAgentTask().
 */

const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

const PACK_URL = pathToFileURL(path.join(__dirname, "..", "js", "core", "agentPack.js")).href;
const TASK_URL = pathToFileURL(path.join(__dirname, "..", "js", "core", "agentTask.js")).href;

/** @type {null | typeof import("../js/core/agentPack.js")} */
let packMod = null;
/** @type {null | typeof import("../js/core/agentTask.js")} */
let taskMod = null;

async function pack() {
  if (!packMod) packMod = await import(PACK_URL);
  return packMod;
}

async function task() {
  if (!taskMod) taskMod = await import(TASK_URL);
  return taskMod;
}

/** Live Agent chat state (one global session + per-doc pack). */
const state = {
  vaultRoot: "",
  absPath: "",
  kulaSessionId: "",
  cliSessionId: "",
  task_id: "",
  rules_version: "",
  open_path: "",
  page: null,
  selection: "",
  goal: "",
};

function getActiveAgentTask() {
  return {
    task_id: state.task_id || "",
    rules_version: state.rules_version || "",
    session_id: state.kulaSessionId || "",
    absPath: state.absPath || "",
  };
}

function setCliSessionId(id) {
  state.cliSessionId = String(id || "");
  // Fire-and-forget disk persist so --resume survives relaunch.
  if (state.cliSessionId && state.absPath) {
    saveCliSessionId(state.cliSessionId).catch(() => {});
  }
  return state.cliSessionId;
}

function getCliSessionId() {
  return state.cliSessionId || "";
}

function clearSession() {
  state.absPath = "";
  state.kulaSessionId = "";
  state.cliSessionId = "";
  state.task_id = "";
  state.rules_version = "";
  state.open_path = "";
  state.page = null;
  state.selection = "";
  state.goal = "";
}

function resolveVaultRoot(openPath, vaultHint) {
  const hint = String(vaultHint || "").trim();
  if (hint && fs.existsSync(hint)) return path.resolve(hint);
  const open = String(openPath || "").trim();
  if (!open) return "";
  try {
    const { findVaultRoot } = require("./studyFiles.cjs");
    return findVaultRoot(open) || path.dirname(open);
  } catch {
    return path.dirname(open);
  }
}

/**
 * Ensure a session file exists, refresh the pack, begin/reuse task_id.
 * @param {{
 *   vaultRoot?: string,
 *   openPath?: string,
 *   page?: number|null,
 *   selection?: string,
 *   goal?: string,
 *   forceNewTask?: boolean,
 * }} opts
 */
async function ensureSession(opts = {}) {
  const P = await pack();
  const T = await task();
  const openPath = String(opts.openPath || "").trim();
  const vaultRoot = resolveVaultRoot(openPath, opts.vaultRoot);
  if (!vaultRoot) {
    return { ok: false, error: "No vault folder for this document — open a file inside your notes vault first." };
  }
  state.vaultRoot = vaultRoot;
  state.open_path = openPath;
  state.page = opts.page == null || opts.page === "" ? null : Number(opts.page);
  state.selection = String(opts.selection || "");
  if (opts.goal != null) state.goal = String(opts.goal || "").trim();

  const needNew =
    opts.forceNewTask ||
    !state.absPath ||
    !fs.existsSync(state.absPath) ||
    !state.task_id ||
    !state.kulaSessionId;

  if (needNew) {
    const created = P.startAgentSessionWithTask({
      vaultRoot,
      openPath,
      page: state.page,
      selection: state.selection,
      goal: state.goal || null,
      rulesDir: T.defaultStarterRulesDir(),
      title: undefined,
    });
    state.absPath = created.absPath;
    state.kulaSessionId = created.sessionId;
    state.task_id = created.task.task_id;
    state.rules_version = created.task.rules_version;
    state.cliSessionId = "";
  } else {
    P.updateAgentSessionPack(
      state.absPath,
      {
        openPath: P.packOpenPath(vaultRoot, openPath),
        page: state.page,
        selection: state.selection,
        taskId: state.task_id,
      },
      { vaultRoot },
    );
    // Restore CLI --resume id from the session file when the app relaunches.
    try {
      const parsed = P.parseSession(fs.readFileSync(state.absPath, "utf8"), { path: state.absPath });
      const savedCli = String(parsed.meta?.cli_session_id || "").trim();
      if (savedCli && !state.cliSessionId) state.cliSessionId = savedCli;
    } catch {
      /* keep in-memory */
    }
  }

  const text = fs.readFileSync(state.absPath, "utf8");
  const modelCtx = P.loadSessionModelContext(text, { path: state.absPath, sliceChars: 4000 });
  return {
    ok: true,
    absPath: state.absPath,
    vaultRel: P.vaultRelFromAbs(vaultRoot, state.absPath),
    kulaSessionId: state.kulaSessionId,
    cliSessionId: state.cliSessionId,
    task_id: state.task_id,
    rules_version: state.rules_version,
    pack: modelCtx.pack,
    pointer: modelCtx.pointer,
    modelContext: modelCtx,
  };
}

/** Persist Claude/Cursor CLI session id into the session frontmatter for relaunch resume. */
async function saveCliSessionId(cliId) {
  const id = String(cliId || "").trim();
  state.cliSessionId = id;
  if (!id || !state.absPath || !fs.existsSync(state.absPath)) return { ok: Boolean(id) };
  const P = await pack();
  const before = fs.readFileSync(state.absPath, "utf8");
  const parsed = P.parseSession(before, { path: state.absPath });
  const next = P.serializeSession({
    sessionId: parsed.meta.session_id || state.kulaSessionId,
    title: parsed.meta.title,
    pack: parsed.pack,
    rulesVersion: parsed.meta.rules_version,
    created: parsed.meta.created,
    updated: new Date().toISOString(),
    body: parsed.body,
    extraMeta: { cli_session_id: id },
  });
  P.writeSessionToDisk(state.absPath, next);
  return { ok: true, absPath: state.absPath, cliSessionId: id };
}

async function appendTurn({ role, content } = {}) {
  if (!state.absPath || !fs.existsSync(state.absPath)) return { ok: false, error: "No active agent session file." };
  const P = await pack();
  const before = fs.readFileSync(state.absPath, "utf8");
  const next = P.appendTranscriptTurn(before, role || "user", content || "");
  P.writeSessionToDisk(state.absPath, next);
  if (state.vaultRoot) {
    const parsed = P.parseSession(next, { path: state.absPath });
    const st = fs.statSync(state.absPath);
    const entry = P.sessionToIndexEntry(parsed, state.absPath, state.vaultRoot, st.mtimeMs);
    P.writeSessionIndex(state.vaultRoot, P.upsertSessionIndex(P.readSessionIndex(state.vaultRoot), entry));
  }
  return { ok: true, absPath: state.absPath };
}

async function searchSessions({ query = "", limit = 25, vaultRoot = "" } = {}) {
  const P = await pack();
  const root = String(vaultRoot || state.vaultRoot || "").trim();
  if (!root) return { ok: true, sessions: [] };
  let index = P.readSessionIndex(root);
  if (!index.sessions.length) index = P.rebuildSessionIndex(root);
  const sessions = query ? P.searchAgentSessions(index.sessions, query, limit) : index.sessions.slice(0, limit);
  return { ok: true, sessions };
}

/** "### user — 2026-…\n\ntext" blocks, newest first in the file → oldest first here. Activity logs are skipped. */
function parseTranscriptTurns(transcript) {
  const turns = [];
  const re = /^###\s+(\w+)\s+—\s+\S+\s*$/gm;
  const marks = [];
  let m;
  while ((m = re.exec(transcript))) marks.push({ role: m[1].toLowerCase(), start: m.index, bodyStart: m.index + m[0].length });
  marks.forEach((k, i) => {
    const text = transcript
      .slice(k.bodyStart, i + 1 < marks.length ? marks[i + 1].start : undefined)
      .replace(/\n*_Transcript turns are stored here[^\n]*_\s*$/, "")
      .trim();
    if (text && (k.role === "user" || k.role === "assistant")) turns.push({ role: k.role, content: text });
  });
  return turns.reverse();
}

/** Re-open a recorded session (a file inside a known vault) so the next message continues it. */
async function resumeSession({ absPath = "", path: rel = "", vaultRoot = "" } = {}) {
  const P = await pack();
  const root = String(vaultRoot || state.vaultRoot || "").trim();
  const file = path.resolve(absPath ? String(absPath) : path.join(root || ".", String(rel || "")));
  if (!root || !P.isAgentSessionFileName(path.basename(file)) || !fs.existsSync(file) || path.relative(path.resolve(root), file).startsWith("..")) {
    return { ok: false, error: "That conversation isn't in your vault anymore." };
  }
  const parsed = P.parseSession(fs.readFileSync(file, "utf8"), { path: file });
  state.vaultRoot = path.resolve(root);
  state.absPath = file;
  state.kulaSessionId = parsed.meta.session_id;
  state.task_id = parsed.meta.task_id || state.task_id || "";
  state.rules_version = parsed.meta.rules_version || "";
  state.cliSessionId = String(parsed.meta.cli_session_id || "").trim();
  return { ok: true, title: parsed.meta.title, cliSessionId: state.cliSessionId, turns: parseTranscriptTurns(parsed.transcript) };
}

function registerAgentSessionIpc(ipcMain, deps = {}) {
  const getVaultHint = typeof deps.getVaultRoot === "function" ? deps.getVaultRoot : () => "";
  ipcMain.handle("agent-session-ensure", async (_e, payload = {}) => {
    try {
      return await ensureSession({ ...payload, vaultRoot: payload.vaultRoot || getVaultHint() });
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
  ipcMain.handle("agent-session-append", async (_e, payload = {}) => {
    try {
      return await appendTurn(payload);
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
  ipcMain.handle("agent-session-search", async (_e, payload = {}) => {
    try {
      return await searchSessions({ ...payload, vaultRoot: payload.vaultRoot || getVaultHint() });
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
  ipcMain.handle("agent-session-resume", async (_e, payload = {}) => {
    try {
      return await resumeSession({ ...payload, vaultRoot: payload.vaultRoot || getVaultHint() });
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
  ipcMain.handle("agent-session-clear", () => {
    clearSession();
    return { ok: true };
  });
  ipcMain.handle("agent-session-status", () => ({
    ok: true,
    ...getActiveAgentTask(),
    cliSessionId: getCliSessionId(),
    vaultRoot: state.vaultRoot,
    open_path: state.open_path,
    page: state.page,
    selection: state.selection,
    goal: state.goal,
  }));
  return { ensureSession, appendTurn, getActiveAgentTask, setCliSessionId, getCliSessionId, clearSession };
}

module.exports = {
  registerAgentSessionIpc,
  ensureSession,
  appendTurn,
  searchSessions,
  resumeSession,
  parseTranscriptTurns,
  getActiveAgentTask,
  setCliSessionId,
  getCliSessionId,
  saveCliSessionId,
  clearSession,
};
