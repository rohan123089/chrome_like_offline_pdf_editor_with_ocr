/**
 * Kula's agent engines, main-process side (foundation: IPC API only, no panel UI).
 *
 *   ollama  (default)  Ollama /api/chat with a tool loop whose tools are Kula's own MCP tools, called
 *                      in-process (mcpServer.openInProcess: same permission/pause/folder/journal checks).
 *   claude             Claude Code CLI, streaming, tools/MCP ON, using the user's own `claude` sign-in.
 *                      Never Electron OAuth. Separate from claudeCodeHost.runClaude (the tools-off
 *                      one-shot used by AI features); this file only borrows findClaude/friendlyError.
 *   cursor             Cursor Agent CLI (`agent -p`) with --workspace; plan mode for read-only runs;
 *                      never --force. Falls back to opening Cursor.exe on the workspace.
 *   codex              Codex CLI (`codex exec --json`) when installed.
 *
 * External engines reach Kula through the `kula` MCP server that mcpCli.registerAgent writes into
 * each tool's config; that registration happens once, before an engine's first run.
 *
 * "mode": "read" (default) limits the agent's connection to Read; "edit" turns on Write/Annotate/Images.
 * The limit is enforced by the MCP layer itself, so it holds for every engine.
 *
 * Electron-free core (createAgentHost + parsers) so tests can use fake CLIs and a fake Ollama.
 * IPC (registerAgentHost):
 *   agent-detect                 → { ollama, claude, cursor, codex }
 *   agent-ensure-ollama          → { running, started, installed, error? }
 *   agent-register { target }    → { ok, message }          target: claude-cli | cursor-file | codex-cli
 *   agent-run { engine, requestId?, prompt, model?, mode?, history?, sessionId?, workspace? }
 *                                → { ok, text, sessionId?, ... } | { ok:false, error } | { ok:false, aborted:true }
 *                                  streams `agent-event` { requestId, engine, type, ... } to the sender
 *   agent-cancel requestId
 */

const { spawn, execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const claudeHost = require("./claudeCodeHost.cjs");
const mcpCli = require("./mcpCli.cjs");
const layersLib = require("./answerLayers.cjs");

const OLLAMA_LOCAL = "http://127.0.0.1:11434";
const AGENT_CONNECTION_NAME = "Kula Agent";
const ENGINES = ["ollama", "claude", "cursor", "codex"];
/** How long a warmed model stays in memory with nobody using it. */
const WARM_KEEP_ALIVE = "10m";
const IDLE_RELEASE_MS = 10 * 60 * 1000;
const THINKING_MODEL = /^(qwen3|deepseek-r1|qwq|magistral|gpt-oss)/i;
const isThinkingModel = (name) => THINKING_MODEL.test(String(name || ""));
const ENGINE_TARGET = { claude: "claude-cli", cursor: "cursor-file", codex: "codex-cli" };
const MODE_PERMISSIONS = {
  talk: { read: false, write: false, annotate: false, images: false },
  read: { read: true, write: false, annotate: false, images: false },
  edit: { read: true, write: true, annotate: true, images: true },
};
const TOOL_RESULT_MAX = 20000;
const IDLE_MS = 180000;
const CMD_PROMPT_MAX = 6000;

// ---------- small helpers ----------

function normalMode(mode) {
  return mode === "edit" ? "edit" : mode === "talk" ? "talk" : "read";
}

// ---------- Ollama model choice and a small tool set ----------

/** Embedding / reranking models can't chat (Ollama answers 400 "does not support chat"). */
function isChatModel(name) {
  return !/embed|minilm|bge-|nomic|rerank|(^|[/:-])e5-|(^|[/:-])gte-|snowflake|mxbai|arctic-embed/i.test(String(name || ""));
}

const PREFERRED_CHAT_FAMILIES = ["qwen3", "llama3.2", "llama3.1", "qwen2.5", "gemma3", "mistral", "phi4", "phi3"];

/** The asked-for model if it exists, else the best chat model Ollama has. Never an embedding model. */
function pickChatModel(models, wanted = "") {
  const chat = (models || []).filter(isChatModel);
  const want = String(wanted || "");
  if (want) {
    const hit = chat.find((m) => m === want || m === `${want}:latest`) || chat.find((m) => m.startsWith(`${want}:`));
    if (hit) return hit;
  }
  for (const family of PREFERRED_CHAT_FAMILIES) {
    const hit = chat.find((m) => m === family || m.startsWith(`${family}:`));
    if (hit) return hit;
  }
  return chat[0] || "";
}

/**
 * Kula has ~77 tools; sending them all costs ~16,000 tokens per request, far more than a 4 GB card's context.
 * A small model gets the handful it needs, with short descriptions. Edit adds the writing tools.
 */
const OLLAMA_CORE_TOOLS = [
  "begin_task", "task_step", "end_task", "list_folders", "md_search", "md_find_files", "md_read", "md_outline",
  "search_pdfs", "pdf_search", "pdf_read_text", "find_evidence", "md_open", "pdf_open", "link_to_pdf_page", "current_time",
];
const OLLAMA_EDIT_TOOLS = ["md_edit", "md_append", "md_write", "md_replace_section", "append_daily_note", "pdf_highlight"];

function slimProps(props = {}) {
  const out = {};
  for (const [k, v] of Object.entries(props)) {
    if (!v || typeof v !== "object") continue;
    const o = {};
    for (const key of ["type", "enum", "items", "minimum", "maximum"]) if (v[key] !== undefined) o[key] = v[key];
    if (v.description) o.description = String(v.description).replace(/\s+/g, " ").slice(0, 70);
    if (o.items && typeof o.items === "object" && o.items.properties) o.items = { type: "object" };
    if (v.anyOf || v.oneOf) o.type = o.type || "string";
    out[k] = o;
  }
  return out;
}

function slimToolList(list, mode) {
  if (mode === "talk") return [];
  const want = new Set([...OLLAMA_CORE_TOOLS, ...(mode === "edit" ? OLLAMA_EDIT_TOOLS : [])]);
  return list
    .filter((t) => want.has(t.name))
    .map((t) => {
      const sentence = String(t.description || "").replace(/\s+/g, " ").split(/(?<=[.!?])\s/)[0] || "";
      const schema = t.inputSchema || {};
      return { name: t.name, description: sentence.slice(0, 160), inputSchema: { type: "object", properties: slimProps(schema.properties), required: schema.required || [] } };
    });
}

/** Small models sometimes print a tool call instead of making one: {"function":"x","arguments":{…}}. */
function parseToolCallText(text, names) {
  let raw = String(text || "").trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
  if (fenced) raw = fenced[1].trim();
  if (!raw.startsWith("{") && !raw.startsWith("[")) return null;
  const j = parseJson(raw);
  const one = Array.isArray(j) ? j[0] : j;
  if (!one || typeof one !== "object") return null;
  const inner = one.function && typeof one.function === "object" ? one.function : one;
  const name = String(inner.name || (typeof one.function === "string" ? one.function : "") || one.tool || one.tool_name || "");
  if (!name || !names.includes(name)) return null;
  const args = toolArgs(inner.arguments ?? inner.parameters ?? inner.args ?? inner.input ?? one.arguments ?? one.parameters ?? {});
  return { function: { name, arguments: args } };
}

/** A made-up absolute path is the commonest small-model mistake: refuse it before the tool runs. */
function invalidPathArg(args) {
  for (const [k, v] of Object.entries(args || {})) {
    if (typeof v !== "string" || !/path$|^fromnote$|^from$/i.test(k)) continue;
    if (!path.isAbsolute(v) && !/^[A-Za-z]:[\\/]/.test(v)) continue;
    try {
      fs.statSync(v);
    } catch {
      return `[not_found] "${v}" does not exist. Never invent file paths. Find the real path first with md_find_files or search_pdfs, then use exactly what they return.`;
    }
  }
  return "";
}

/** Steers every engine: collaborate, clarify, don't fake a finish. */
const COLLABORATE_NOTE = [
  "Collaborate with the user. Prefer a short clarifying question over guessing or a weak finish.",
  "If the goal, file, page, or selection is unclear; if you are stuck or looping; if evidence does not match the ask; or if quality is poor — stop and ask how to continue. Do not mark the task done.",
  "When proposing vault edits, always call the write tool with dryRun: true first. Do NOT call md_apply — Kula shows a Confirm button that applies the batchId. Describe what you will do and wait.",
].join(" ");

/** Tells every engine it is in a vault and how to start. Kept short: small models read all of it. */
const VAULT_NOTE =
  "You are working in the user's Kula vault (their notes and PDFs). Use the kula tools to look things up; do not guess what the notes say. Never make up a file path: find it with md_find_files or search_pdfs first and copy it exactly. Call tools with the tool-calling feature, never by printing JSON. Start a task by calling begin_task with the user's goal, follow what it returns, cite the notes you used, and call end_task when done. If the notes don't have the answer, say so.";

function modeNote(mode) {
  if (mode === "talk") return `${require("./clock.cjs").clockLine()}\n\nThe user chose "just chat": answer from what you know. You have no access to their notes or files in this chat, so don't pretend to read them; if they want that, tell them to switch to "Look things up".`;
  const modeLine =
    mode === "edit"
      ? "You may change the user's notes and PDF annotations through the kula tools. Prefer small edits. For every vault write: dryRun: true only; never md_apply."
      : "Read-only: look things up and answer, but do not change any note, annotation or file.";
  return `${require("./clock.cjs").clockLine()}\n\n${VAULT_NOTE}\n\n${COLLABORATE_NOTE}\n\n${modeLine}`;
}

/** Pull a Confirm plan out of a dryRun tool-result payload (JSON text). */
function planFromToolResultText(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  let j = null;
  try {
    j = JSON.parse(raw);
  } catch {
    const m = /\{[\s\S]*\}/.exec(raw);
    if (!m) return null;
    try {
      j = JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
  if (!j || typeof j !== "object") return null;
  const batchId = String(j.batchId || j.batch_id || "").trim();
  if (!batchId || !(j.dryRun === true || j.dry_run === true)) return null;
  if (j.changed === false) return null;
  const steps = [];
  if (Array.isArray(j.notes) && j.notes.length) {
    for (const n of j.notes.slice(0, 12)) {
      const p = n?.path || n?.rel || "";
      steps.push(p ? `Change ${p}` : "Change note");
    }
  } else if (j.path) steps.push(`Change ${j.path}`);
  else steps.push("Apply pending vault change");
  return {
    type: "plan",
    batchId,
    steps,
    diff: String(j.diff || (Array.isArray(j.notes) ? j.notes.map((n) => n.diff).filter(Boolean).join("\n") : "") || "").slice(0, 8000),
  };
}

function newId() {
  return crypto.randomBytes(6).toString("hex");
}

function abortError() {
  const err = new Error("Stopped.");
  err.name = "AbortError";
  return err;
}

/** How to start `file`: .cjs/.js fakes run under this Node/Electron, .cmd through cmd, else directly. */
function launcher(file, args) {
  if (/\.(c?js|mjs)$/i.test(file)) return { cmd: process.execPath, args: [file, ...args], env: { ELECTRON_RUN_AS_NODE: "1" }, viaCmd: false };
  if (/\.(cmd|bat)$/i.test(file)) return { cmd: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", file, ...args], env: {}, viaCmd: true };
  return { cmd: file, args, env: {}, viaCmd: false };
}

function killTree(child) {
  try {
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => {});
    }
    child.kill();
  } catch {
    /* already gone */
  }
}

function firstFile(list) {
  for (const file of list) {
    if (!file) continue;
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch {
      /* next */
    }
  }
  return "";
}

function pathCandidates(names) {
  const out = [];
  for (const dir of String(process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
    for (const n of names) out.push(path.join(dir, n));
  }
  return out;
}

/** Cursor Agent CLI (`agent`, older name `cursor-agent`). */
function findCursorAgent() {
  const win = process.platform === "win32";
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const names = win ? ["agent.cmd", "agent.exe", "cursor-agent.cmd", "cursor-agent.exe"] : ["agent", "cursor-agent"];
  return firstFile([
    process.env.OPE_CURSOR_AGENT_BIN,
    ...(win ? names.map((n) => path.join(local, "cursor-agent", n)) : []),
    ...names.map((n) => path.join(os.homedir(), ".local", "bin", n)),
    ...pathCandidates(names),
  ]);
}

function findCodex() {
  return firstFile([process.env.OPE_CODEX_BIN]) || mcpCli.findCli("codex");
}

function findCursorApp() {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return firstFile([
    process.env.OPE_CURSOR_APP,
    path.join(local, "Programs", "cursor", "Cursor.exe"),
    path.join(process.env.ProgramFiles || "C:\\Program Files", "cursor", "Cursor.exe"),
    "/Applications/Cursor.app/Contents/MacOS/Cursor",
    "/usr/bin/cursor",
  ]);
}

function openCursorApp(workspace) {
  const exe = findCursorApp();
  if (!exe) return false;
  const child = spawn(exe, [workspace], { detached: true, stdio: "ignore", windowsHide: false });
  child.on("error", () => {});
  child.unref();
  return true;
}

function runQuick(file, args, timeoutMs = 8000) {
  const l = launcher(file, args);
  return new Promise((resolve) => {
    execFile(l.cmd, l.args, { timeout: timeoutMs, windowsHide: true, env: { ...process.env, ...l.env } }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: String(stdout || ""), err: String(stderr || "") });
    });
  });
}

async function cliVersion(file) {
  const r = await runQuick(file, ["--version"], 15000);
  return r.ok ? r.out.trim().split("\n")[0].trim() : "";
}

/** true / false from `claude auth status`, null when the CLI can't say. */
async function claudeSignedIn(file) {
  const r = await runQuick(file, ["auth", "status"], 10000);
  const m = /\{[\s\S]*\}/.exec(r.out);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    return typeof j.loggedIn === "boolean" ? j.loggedIn : null;
  } catch {
    return null;
  }
}

/** Prompts passed as one argument through cmd.exe can't hold newlines or much text. */
function cmdSafe(text) {
  return String(text).replace(/\s*\r?\n\s*/g, " ").replace(/%/g, "％").slice(0, CMD_PROMPT_MAX);
}

function clip(text, n = 400) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, n);
}

function stripToolPrefix(name) {
  return String(name || "").replace(/^mcp__kula__/, "").replace(/^kula[.:/_-]{1,2}/, "");
}

function textOfContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c) => (typeof c === "string" ? c : c?.text || "")).join("");
}

// ---------- CLI stream parsers: one JSON line → [{ delta | message | tool | toolResult | session | final | error }] ----------

function parseJson(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** Claude Code `--output-format stream-json --verbose --include-partial-messages`. */
function parseClaudeAgentLine(line) {
  const msg = parseJson(line);
  if (!msg) return [];
  if (msg.type === "system" && msg.subtype === "init") return msg.session_id ? [{ session: String(msg.session_id) }] : [];
  if (msg.type === "stream_event") {
    const ev = msg.event || {};
    if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) return [{ delta: ev.delta.text }];
    return [];
  }
  if (msg.type === "assistant") {
    const out = [];
    for (const c of msg.message?.content || []) {
      if (c?.type === "text" && c.text) out.push({ message: c.text });
      else if (c?.type === "tool_use") out.push({ tool: { id: String(c.id || ""), name: stripToolPrefix(c.name), input: c.input || {} } });
    }
    return out;
  }
  if (msg.type === "user") {
    const out = [];
    for (const c of Array.isArray(msg.message?.content) ? msg.message.content : []) {
      if (c?.type === "tool_result") out.push({ toolResult: { id: String(c.tool_use_id || ""), ok: !c.is_error, text: clip(textOfContent(c.content), 4000) } });
    }
    return out;
  }
  if (msg.type === "result") {
    const out = msg.session_id ? [{ session: String(msg.session_id) }] : [];
    const u = msg.usage || {};
    const usage = {
      inputTokens: Number(u.input_tokens || 0) + Number(u.cache_read_input_tokens || 0) + Number(u.cache_creation_input_tokens || 0),
      outputTokens: Number(u.output_tokens || 0),
      costUsd: Number(msg.total_cost_usd || 0),
      durationMs: Number(msg.duration_ms || 0),
      turns: Number(msg.num_turns || 0),
    };
    if (usage.inputTokens || usage.outputTokens || usage.costUsd) out.push({ usage });
    if (msg.is_error || (msg.subtype && msg.subtype !== "success")) out.push({ error: String(msg.result || msg.error || msg.subtype || "Claude Code failed.") });
    else out.push({ final: String(msg.result ?? "") });
    return out;
  }
  return [];
}

/** Cursor Agent `--output-format stream-json` (no partial output: each assistant message is whole). */
function parseCursorAgentLine(line) {
  const msg = parseJson(line);
  if (!msg) return [];
  if (msg.type === "system" && msg.subtype === "init") return msg.session_id ? [{ session: String(msg.session_id) }] : [];
  if (msg.type === "assistant") {
    const text = textOfContent(msg.message?.content);
    return text ? [{ message: text }] : [];
  }
  if (msg.type === "tool_call") {
    const call = msg.tool_call && typeof msg.tool_call === "object" ? msg.tool_call : {};
    const key = Object.keys(call)[0] || "tool";
    const body = call[key] || {};
    const id = String(msg.call_id || "");
    if (msg.subtype === "started") {
      const name = stripToolPrefix(key === "mcpToolCall" ? body.args?.toolName || body.args?.name || key : key.replace(/ToolCall$/, ""));
      return [{ tool: { id, name, input: body.args?.args || body.args || {} } }];
    }
    if (msg.subtype === "completed") return [{ toolResult: { id, ok: !body.result?.error && !body.result?.rejected, text: clip(JSON.stringify(body.result ?? ""), 4000) } }];
    return [];
  }
  if (msg.type === "result") {
    const out = msg.session_id ? [{ session: String(msg.session_id) }] : [];
    if (msg.is_error || (msg.subtype && msg.subtype !== "success")) out.push({ error: String(msg.result || msg.error || msg.subtype || "Cursor Agent failed.") });
    else out.push({ final: String(msg.result ?? "") });
    return out;
  }
  return [];
}

/** Codex `exec --json`. */
function parseCodexLine(line) {
  const msg = parseJson(line);
  if (!msg) return [];
  if (msg.type === "thread.started" && msg.thread_id) return [{ session: String(msg.thread_id) }];
  if (msg.type === "turn.completed" && msg.usage) return [{ usage: { inputTokens: Number(msg.usage.input_tokens || 0), outputTokens: Number(msg.usage.output_tokens || 0) } }];
  if (msg.type === "turn.failed") return [{ error: String(msg.error?.message || "Codex failed.") }];
  if (msg.type === "error") return [{ error: String(msg.message || "Codex failed.") }];
  const item = msg.item || {};
  if (msg.type === "item.completed" && item.type === "agent_message" && item.text) return [{ message: String(item.text) }];
  if (item.type === "mcp_tool_call") {
    const id = String(item.id || "");
    if (msg.type === "item.started") return [{ tool: { id, name: stripToolPrefix(item.tool), input: item.arguments || {} } }];
    if (msg.type === "item.completed") return [{ toolResult: { id, ok: item.status !== "failed", text: clip(JSON.stringify(item.result ?? item.error ?? ""), 4000) } }];
  }
  return [];
}

/** An Error whose `.code` says what the panel can offer ("claude-auth" shows a Sign in again button). */
function cliError(engine, text) {
  const err = new Error(friendlyCliError(engine, text));
  if (engine === "claude" && claudeHost.isAuthProblem(text)) err.code = "claude-auth";
  return err;
}

function friendlyCliError(engine, text) {
  const t = String(text || "").trim();
  if (engine === "claude") return claudeHost.friendlyError(t);
  if (/not logged in|log ?in|unauthori[sz]ed|authenticat|api key/i.test(t)) {
    if (engine === "cursor") return "Cursor Agent isn't signed in. In a terminal, run `agent login`.";
    if (engine === "codex") return "Codex isn't signed in. In a terminal, run `codex login`.";
  }
  return t.slice(0, 400) || `${engine} stopped without an answer.`;
}

/**
 * Run a CLI to completion, streaming parsed events. `messagesAsDelta`: whole-message engines
 * (Cursor, Codex) show each message as text; Claude streams real deltas and keeps messages as fallback.
 */
function runProcess({ engine, file, args, cwd, stdin = "", parse, signal, onEvent, idleMs = IDLE_MS, env = {}, messagesAsDelta = false }) {
  const l = launcher(file, args);
  return new Promise((resolve, reject) => {
    const child = spawn(l.cmd, l.args, { cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...l.env, ...env } });
    let buf = "";
    let streamed = "";
    let messages = [];
    let final = null;
    let failure = "";
    let stderr = "";
    let sessionId = "";
    let done = false;
    let idle = null;
    const emit = (ev) => {
      try {
        onEvent?.(ev);
      } catch {
        /* a bad listener must not stop the run */
      }
    };
    const finish = (fn) => {
      if (done) return;
      done = true;
      clearTimeout(idle);
      signal?.removeEventListener?.("abort", onAbort);
      fn();
    };
    const touch = () => {
      clearTimeout(idle);
      idle = setTimeout(() => {
        killTree(child);
        finish(() => reject(new Error(`${engine} stopped responding (nothing for ${Math.round(idleMs / 1000)}s).`)));
      }, idleMs);
    };
    const onAbort = () => {
      killTree(child);
      finish(() => reject(abortError()));
    };
    if (signal?.aborted) {
      killTree(child);
      reject(abortError());
      return;
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });
    touch();
    const handle = (line) => {
      if (!line.trim()) return;
      for (const r of parse(line)) {
        if (r.delta) {
          streamed += r.delta;
          emit({ type: "delta", text: r.delta });
        }
        if (r.message) {
          messages.push(r.message);
          if (messagesAsDelta) {
            const text = `${streamed ? "\n\n" : ""}${r.message}`;
            streamed += text;
            emit({ type: "delta", text });
          }
        }
        if (r.usage) emit({ type: "usage", ...r.usage });
        if (r.tool) emit({ type: "tool", ...r.tool });
        if (r.toolResult) {
          emit({ type: "tool-result", ...r.toolResult });
          const plan = planFromToolResultText(r.toolResult.text);
          if (plan) emit(plan);
        }
        if (r.session && r.session !== sessionId) {
          sessionId = r.session;
          emit({ type: "session", sessionId });
        }
        if (r.error) failure = r.error;
        if (r.final != null) final = r.final;
      }
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      touch();
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        handle(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (c) => {
      const chunk = String(c || "");
      stderr += chunk;
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
      if (chunk.trim()) emit({ type: "stderr", text: chunk.slice(0, 2000) });
    });
    child.on("error", (err) => finish(() => reject(new Error(`Couldn't start ${engine}: ${err.message}`))));
    child.on("close", (code) => {
      handle(buf);
      finish(() => {
        if (failure) return reject(cliError(engine, failure));
        const text = streamed || (final != null && final !== "" ? final : messages.join("\n\n"));
        if (!text.trim()) return reject(cliError(engine, stderr || `${engine} exited with code ${code}.`));
        if (!streamed) emit({ type: "delta", text });
        resolve({ text: final != null && final !== "" && !messagesAsDelta ? final : text, sessionId });
      });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(String(stdin || ""), "utf8");
  });
}

// ---------- Ollama tool broker ----------

/**
 * Tools the Ollama loop can call: { list() → [{ name, description, inputSchema }], invoke(name, args) → { text, isError } }.
 * This one is backed by an in-process MCP client, so every call goes through the same tool layer
 * (permissions, pause, folder limits, journal) the HTTP server uses.
 */
function createHostTools(client) {
  return {
    async list() {
      const out = [];
      let cursor;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined);
        for (const t of page.tools || []) out.push({ name: t.name, description: t.description || t.title || "", inputSchema: t.inputSchema || { type: "object", properties: {} } });
        cursor = page.nextCursor;
      } while (cursor);
      return out;
    },
    async invoke(name, args) {
      const res = await client.callTool({ name, arguments: args || {} });
      const parts = Array.isArray(res.content) ? res.content : [];
      let images = 0;
      const text = parts
        .map((c) => {
          if (c?.type === "text") return c.text || "";
          if (c?.type === "image") {
            images += 1;
            return "";
          }
          return "";
        })
        .join("\n")
        .trim();
      return { text: images ? `${text}\n[${images} image(s) not shown to this model]`.trim() : text, isError: Boolean(res.isError) };
    },
  };
}

function ollamaToolDefs(list) {
  return list.map((t) => ({ type: "function", function: { name: t.name, description: String(t.description || "").slice(0, 1000), parameters: t.inputSchema || { type: "object", properties: {} } } }));
}

function toolArgs(raw) {
  if (raw && typeof raw === "object") return raw;
  if (typeof raw === "string" && raw.trim()) {
    const parsed = parseJson(raw);
    if (parsed && typeof parsed === "object") return parsed;
  }
  return {};
}

/** Ollama's streaming /api/chat: NDJSON lines { message: { content, thinking, tool_calls }, done, *_duration, *_count }. */
async function streamOllamaChat({ fetchImpl, baseUrl, body, signal, onDelta, onThought }) {
  let res = await fetchImpl(`${baseUrl}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, stream: true }), signal });
  if (!res.ok && body.think !== undefined) {
    // A model without a thinking mode refuses the `think` option: ask again without it.
    const raw = await res.text().catch(() => "");
    if (/think/i.test(parseJson(raw)?.error || raw)) {
      const { think: _drop, ...rest } = body;
      res = await fetchImpl(`${baseUrl}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...rest, stream: true }), signal });
    } else {
      res = { ok: false, status: res.status, text: async () => raw };
    }
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    const detail = parseJson(raw)?.error || raw;
    if (/does not support tools/i.test(detail)) throw new Error(`The model "${body.model}" can't use tools. Pick a tool-capable Ollama model (for example qwen3 or llama3.1).`);
    if (/does not support chat/i.test(detail)) throw new Error(`"${body.model}" is not a chat model (it is for search embeddings). Pick a different model in the box under the chat.`);
    if (/not found/i.test(detail)) throw new Error(`Ollama doesn't have the model "${body.model}". Pull it first (ollama pull ${body.model}).`);
    throw new Error(`Ollama answered ${res.status}: ${clip(detail, 300)}`);
  }
  let content = "";
  let thinking = "";
  const toolCalls = [];
  let stats = null;
  let pending = "";
  const take = (line) => {
    if (!line.trim()) return;
    const j = parseJson(line);
    if (!j) return;
    if (j.error) throw new Error(`Ollama: ${clip(j.error, 300)}`);
    const m = j.message || {};
    if (m.thinking) {
      thinking += m.thinking;
      onThought?.(m.thinking);
    }
    if (m.content) {
      content += m.content;
      onDelta?.(m.content);
    }
    for (const c of m.tool_calls || []) toolCalls.push(c);
    if (j.done) {
      const ms = (ns) => Math.round(Number(ns || 0) / 1e6);
      stats = { loadMs: ms(j.load_duration), promptTokens: Number(j.prompt_eval_count || 0), promptMs: ms(j.prompt_eval_duration), outTokens: Number(j.eval_count || 0), outMs: ms(j.eval_duration), totalMs: ms(j.total_duration) };
    }
  };
  const decoder = new TextDecoder();
  if (res.body?.getReader) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = pending.indexOf("\n")) >= 0) {
        take(pending.slice(0, nl));
        pending = pending.slice(nl + 1);
      }
    }
    pending += decoder.decode();
  } else {
    pending = await res.text();
    for (const line of pending.split("\n").slice(0, -1)) take(line);
    pending = pending.slice(pending.lastIndexOf("\n") + 1);
  }
  take(pending);
  return { content, thinking, toolCalls, stats };
}

/** Older Ollama/Qwen builds put thoughts inline as <think>…</think>: route them to the thinking block, not the answer. */
function makeThinkSplitter(onText, onThought) {
  let inThink = false;
  let buf = "";
  return (chunk) => {
    buf += chunk;
    for (;;) {
      const tag = inThink ? "</think>" : "<think>";
      const at = buf.indexOf(tag);
      if (at >= 0) {
        const before = buf.slice(0, at);
        if (before) (inThink ? onThought : onText)(before);
        buf = buf.slice(at + tag.length);
        inThink = !inThink;
        continue;
      }
      // keep a possible partial tag at the end for the next chunk
      const keep = Math.max(0, Math.min(buf.length, tag.length - 1));
      let cut = buf.length;
      for (let k = keep; k > 0; k -= 1) if (tag.startsWith(buf.slice(buf.length - k))) { cut = buf.length - k; break; }
      const out = buf.slice(0, cut);
      if (out) (inThink ? onThought : onText)(out);
      buf = buf.slice(cut);
      return;
    }
  };
}

// ---------- the host ----------

/**
 * @param {{
 *   getHost?: () => any,                       // the mcpServer host (settings.store, setup, update, openInProcess)
 *   userDataDir?: string,
 *   ollamaUrl?: string, fetchImpl?: typeof fetch,
 *   ensureOllama?: () => Promise<any>, findOllama?: () => any,
 *   registerAgent?: typeof mcpCli.registerAgent,
 *   findClaude?: () => string, findCursorAgent?: () => string, findCodex?: () => string, findCursorApp?: () => string,
 *   openCursorApp?: (workspace: string) => boolean,
 *   claudeSignedIn?: (file: string) => Promise<boolean|null>,
 *   defaultWorkspace?: string, idleMs?: number,
 * }} deps
 */
function createAgentHost(deps = {}) {
  const ollamaUrl = deps.ollamaUrl || OLLAMA_LOCAL;
  const doFetch = deps.fetchImpl || ((...a) => fetch(...a));
  const find = {
    claude: deps.findClaude || claudeHost.findClaude,
    cursor: deps.findCursorAgent || findCursorAgent,
    codex: deps.findCodex || findCodex,
    cursorApp: deps.findCursorApp || findCursorApp,
  };
  const stateFile = deps.userDataDir ? path.join(deps.userDataDir, "agent-host.json") : "";
  const registered = new Map();
  let agentConnectionId = "";

  const loadState = () => {
    if (!stateFile) return {};
    try {
      return JSON.parse(fs.readFileSync(stateFile, "utf8")).registered || {};
    } catch {
      return {};
    }
  };
  const saveState = () => {
    if (!stateFile) return;
    try {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify({ registered: Object.fromEntries(registered) }, null, 2), "utf8");
    } catch {
      /* best effort: worst case we register again next launch */
    }
  };
  for (const [k, v] of Object.entries(loadState())) registered.set(k, v);

  function needHost() {
    const host = deps.getHost?.();
    if (!host) throw new Error("AI Access hasn't started yet.");
    return host;
  }

  /** Kula's own agent connection (created on first use). */
  function ensureAgentConnection(host) {
    const list = host.store.list();
    let conn = list.find((c) => c.id === agentConnectionId) || list.find((c) => c.app === "agent" && c.name === AGENT_CONNECTION_NAME);
    if (!conn) conn = host.store.create({ name: AGENT_CONNECTION_NAME, app: "agent", permissions: MODE_PERMISSIONS.read });
    else if (conn.expired) {
      host.store.update(conn.id, { expiresInDays: 0 });
      conn = host.store.list().find((c) => c.id === conn.id);
    }
    agentConnectionId = conn.id;
    return conn;
  }

  /** The MCP layer enforces this, so read mode is read-only for every engine. */
  function applyMode(host, mode) {
    const conn = ensureAgentConnection(host);
    host.store.update(conn.id, { permissions: MODE_PERMISSIONS[normalMode(mode)] });
    return conn;
  }

  /** mcpCli.registerAgent once per target (remembered across launches). */
  async function ensureRegistered(target, { force = false } = {}) {
    const host = needHost();
    const conn = ensureAgentConnection(host);
    const known = registered.get(target);
    if (!force && known && known.connectionId === conn.id) return { ok: true, already: true, message: "Already set up." };
    if (!host.status().enabled) await host.update({ enabled: true });
    const info = host.setup(conn.id);
    const register = deps.registerAgent || mcpCli.registerAgent;
    const result = await register(target, info.stdio);
    if (!result?.ok) throw new Error(result?.message || `Couldn't set up ${target}.`);
    registered.set(target, { connectionId: conn.id, at: new Date().toISOString() });
    saveState();
    return { ok: true, already: false, message: result.message || "" };
  }

  /**
   * Make sure a terminal agent can really see the vault before it starts: Kula's MCP server is on, the agent
   * connection can list at least one folder, and the tools the instructions mention exist.
   * Resolves { ok, folders, tools, hasBeginTask } or { ok: false, error } with a message the person can act on.
   */
  async function checkVaultAccess() {
    let opened = null;
    try {
      const host = needHost();
      const conn = ensureAgentConnection(host);
      if (!host.status().enabled) await host.update({ enabled: true });
      opened = await host.openInProcess(conn.id);
      const broker = createHostTools(opened.client);
      const names = (await broker.list()).map((t) => t.name);
      const roots = await broker.invoke("list_folders", {});
      const folders = String(roots.text || "")
        .split("\n")
        .filter((l) => /^\s*[-*]\s|^\s*\d+\.\s|[A-Za-z]:\\|^\//.test(l)).length;
      if (roots.isError || !String(roots.text || "").trim() || /no folders/i.test(roots.text)) {
        return { ok: false, tools: names.length, hasBeginTask: names.includes("begin_task"), error: "Kula isn't sharing any vault folder with agents yet. Pin your notes folder on Home or add it under Settings > AI access." };
      }
      return { ok: true, folders, tools: names.length, hasBeginTask: names.includes("begin_task"), roots: String(roots.text).slice(0, 1500) };
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    } finally {
      try {
        await opened?.close?.();
      } catch {
        /* ignore */
      }
    }
  }

  /** Put Kula's begin_task block in the folder's CLAUDE.md / AGENTS.md so the agent reads it itself. */
  function prepareInstructions(cwd) {
    try {
      return (deps.writeAgentInstructions || require("./guideHost.cjs").writeAgentInstructions)(cwd);
    } catch {
      return [];
    }
  }

  /** Shared start for Claude Code / Cursor / Codex: register Kula's MCP, check vault access, write the instructions. */
  async function prepareCliTurn({ label, target, mode, workspace, onEvent }) {
    onEvent?.({ type: "status", text: `Connecting ${label} to your vault…` });
    await ensureRegistered(target);
    applyMode(needHost(), mode);
    const access = await (deps.checkVaultAccess || checkVaultAccess)();
    if (!access.ok) throw new Error(access.error || "Kula can't reach your vault right now.");
    const cwd = workspaceFor({ workspace });
    const wrote = prepareInstructions(cwd);
    if (wrote.length) onEvent?.({ type: "status", text: `Added Kula instructions to ${wrote.join(" and ")}.` });
    return { cwd, access };
  }

  function workspaceFor(payload) {
    const dir = payload?.workspace && path.isAbsolute(payload.workspace) ? payload.workspace : deps.defaultWorkspace || path.join(os.tmpdir(), "kula-agent");
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  // ----- detect -----

  async function ollamaState() {
    const installed = Boolean((deps.findOllama || (() => require("./aiBridge.cjs").findOllama()))());
    try {
      const v = await doFetch(`${ollamaUrl}/api/version`, { signal: AbortSignal.timeout(1500) });
      if (!v.ok) return { installed, running: false, models: [] };
      const tags = await doFetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(3000) }).then((r) => (r.ok ? r.json() : { models: [] })).catch(() => ({ models: [] }));
      const all = (tags.models || []).map((m) => String(m.name || m.model || "")).filter(Boolean);
      return { installed: true, running: true, models: all.filter(isChatModel), embeddingModels: all.filter((m) => !isChatModel(m)) };
    } catch {
      return { installed, running: false, models: [] };
    }
  }

  async function detect() {
    const claudeFile = find.claude();
    const cursorFile = find.cursor();
    const codexFile = find.codex();
    const cursorApp = find.cursorApp();
    const [ollama, claude, cursorVersion, codexVersion] = await Promise.all([
      ollamaState(),
      claudeFile ? Promise.all([cliVersion(claudeFile), (deps.claudeSignedIn || claudeSignedIn)(claudeFile)]) : [ "", null ],
      cursorFile ? cliVersion(cursorFile) : "",
      codexFile ? cliVersion(codexFile) : "",
    ]);
    return {
      ollama,
      claude: { found: Boolean(claudeFile), path: claudeFile, version: claude[0], signedIn: claude[1] },
      cursor: { agent: { found: Boolean(cursorFile), path: cursorFile, version: cursorVersion }, app: { found: Boolean(cursorApp), path: cursorApp } },
      codex: { found: Boolean(codexFile), path: codexFile, version: codexVersion },
      registered: Object.fromEntries(registered),
    };
  }

  async function ensureOllama() {
    return (deps.ensureOllama || (() => require("./aiBridge.cjs").ensureOllamaRunning()))();
  }

  /**
   * Start Ollama if needed and load the model into memory so the first message answers at once.
   * Only called when the person opens the Agent tab. Never throws: resolves { ok, stage, model?, ms?, error? }.
   * `emit` gets { stage: "starting"|"loading", text } so the panel can say what is happening.
   */
  async function warmOllama({ model = "", numCtx = 0, emit } = {}) {
    try {
      emit?.({ stage: "starting", text: "Starting Ollama…" });
      const up = await ensureOllama();
      if (!up?.running) {
        if (up?.installed === false) return { ok: false, stage: "missing", error: "Ollama isn't installed on this computer." };
        return { ok: false, stage: "failed", error: up?.error || "Ollama isn't running." };
      }
      const state = await ollamaState();
      const want = String(model || "");
      const chosen = pickChatModel(state.models, want);
      if (!chosen) return { ok: true, stage: "no-model", model: "" };
      emit?.({ stage: "loading", text: `Loading ${chosen}…`, model: chosen });
      const t0 = Date.now();
      const r = await doFetch(`${ollamaUrl}/api/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Same num_ctx as the chat requests, or Ollama unloads and reloads the model on the first message.
        body: JSON.stringify({ model: chosen, prompt: "", stream: false, keep_alive: WARM_KEEP_ALIVE, ...(numCtx ? { options: { num_ctx: Number(numCtx) } } : {}) }),
        signal: AbortSignal.timeout(180000),
      });
      if (!r.ok) return { ok: false, stage: "failed", model: chosen, error: `Ollama couldn't load ${chosen} (HTTP ${r.status}).` };
      return { ok: true, stage: "ready", model: chosen, ms: Date.now() - t0, started: Boolean(up.started) };
    } catch (error) {
      return { ok: false, stage: "failed", error: error?.message || String(error) };
    }
  }

  /** Unload whatever Ollama has in memory (idle cleanup). Ollama itself keeps running; it is small when empty. */
  async function releaseOllama() {
    try {
      const ps = await doFetch(`${ollamaUrl}/api/ps`, { signal: AbortSignal.timeout(2000) });
      if (!ps.ok) return { ok: true, released: [] };
      const loaded = ((await ps.json()).models || []).map((m) => String(m.name || m.model || "")).filter(Boolean);
      await Promise.all(
        loaded.map((model) =>
          doFetch(`${ollamaUrl}/api/generate`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ model, prompt: "", stream: false, keep_alive: 0 }),
            signal: AbortSignal.timeout(5000),
          }).catch(() => {}),
        ),
      );
      return { ok: true, released: loaded };
    } catch {
      return { ok: true, released: [] };
    }
  }

  // ----- Ollama -----

  async function modelLoaded(name) {
    try {
      const ps = await doFetch(`${ollamaUrl}/api/ps`, { signal: AbortSignal.timeout(1500) });
      if (ps.ok) return ((await ps.json()).models || []).some((x) => (x.name || x.model) === name);
    } catch {
      /* unknown: assume loaded */
    }
    return true;
  }

  /** One short model call with no tools: streams the text as reply deltas. Resolves { text, stats }. */
  async function writeWithModel({ system, user, chosen, ctx, signal, emit, maxTokens = 450 }) {
    const split = makeThinkSplitter((t) => emit({ type: "delta", text: t }), (t) => emit({ type: "reasoning", text: t }));
    const canThink = isThinkingModel(chosen);
    const turn = await streamOllamaChat({
      fetchImpl: doFetch,
      baseUrl: ollamaUrl,
      body: {
        model: chosen,
        messages: [{ role: "system", content: system }, { role: "user", content: canThink ? `${user}\n/no_think` : user }],
        ...(canThink ? { think: false } : {}),
        options: { num_ctx: ctx, num_predict: maxTokens },
        keep_alive: WARM_KEEP_ALIVE,
      },
      signal,
      onThought: (t) => emit({ type: "reasoning", text: t }),
      onDelta: split,
    });
    return { text: turn.content.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim(), stats: turn.stats };
  }

  /**
   * Layered answers (see answerLayers.cjs): find things with code, let the model only write.
   * Resolves a finished turn result, or null to let the normal tool loop take the question.
   */
  async function runAnswerLayers({ prompt, broker, chosen, ctx, signal, emit, t0, state }) {
    const cls = layersLib.classify(prompt);
    if (cls.intent === "other") return null;
    const finish = (text, extra = {}) => {
      emit({ type: "usage", durationMs: Date.now() - t0, model: chosen, numCtx: ctx, ...extra });
      return { text, messages: [{ role: "user", content: prompt }, { role: "assistant", content: text }], model: chosen, steps: 0, layered: cls.intent, ...extra };
    };
    const card = (name, input, ok, summary) => {
      const id = `${name}-${Math.random().toString(36).slice(2, 7)}`;
      emit({ type: "tool", id, name, input });
      emit({ type: "tool-result", id, ok, text: summary });
    };
    const topic = cls.topic;
    if (cls.intent === "locate") {
      emit({ type: "status", text: `Searching your vault for “${topic}”…` });
      const r = await layersLib.retrieveFiles(broker, { topic, kind: cls.kind, recent: cls.recent });
      card("md_find_files", { query: layersLib.searchTerms(topic).join(" "), kind: cls.kind }, true, r.files.length ? `${r.files.length} match${r.files.length === 1 ? "" : "es"}: ${r.files.slice(0, 3).map((f) => f.name).join(", ")}` : "No file or note matched.");
      if (r.files.length) {
        const text = layersLib.formatFiles({ files: r.files, topic, recent: cls.recent });
        emit({ type: "delta", text });
        if (cls.open) {
          const f = r.files[0];
          const opener = /\.pdf$/i.test(f.path) ? "pdf_open" : "md_open";
          const res = await broker.invoke(opener, opener === "pdf_open" ? { path: f.path } : { path: f.path, beside: false }).catch((e) => ({ isError: true, text: e.message }));
          card(opener, { path: f.path }, !res?.isError, res?.isError ? "Couldn't open it." : "Opened.");
        }
        return finish(text, { layer: "lookup, no model" });
      }
    }
    emit({ type: "status", text: `Searching your notes for “${topic}”…` });
    const r = await layersLib.retrievePassages(broker, { topic });
    const notes = new Set(r.passages.map((p) => p.path)).size;
    card("find_evidence", { query: r.terms.join(" ") }, true, r.passages.length ? `${r.passages.length} passage${r.passages.length === 1 ? "" : "s"} in ${notes} note${notes === 1 ? "" : "s"}` : "Nothing relevant in your vault.");
    const totals = {};
    const note = (res) => {
      if (res.stats) {
        totals.inputTokens = res.stats.promptTokens;
        totals.outputTokens = res.stats.outTokens;
        totals.loadMs = res.stats.loadMs;
        totals.promptMs = res.stats.promptMs;
        totals.outMs = res.stats.outMs;
      }
    };
    if (r.passages.length) {
      emit({ type: "status", text: `Found ${r.passages.length} passage${r.passages.length === 1 ? "" : "s"} in ${notes} note${notes === 1 ? "" : "s"}. ${state.loaded ? "Writing" : "Loading the model, then writing"} the answer from them…` });
      const pr = layersLib.composePrompt({ question: prompt, passages: r.passages });
      const res = await writeWithModel({ ...pr, chosen, ctx, signal, emit });
      note(res);
      const src = layersLib.sourcesLine(r.passages);
      emit({ type: "delta", text: src });
      return finish(res.text + src, { layer: "your notes + model", ...totals });
    }
    const lead = `Nothing in your vault on “${clip(topic, 80)}”.\n\nFrom the model's own knowledge, not your notes:\n\n`;
    emit({ type: "delta", text: lead });
    emit({ type: "status", text: `${state.loaded ? "Writing" : "Loading the model, then writing"} an answer from the model's own knowledge…` });
    const pr = layersLib.ownKnowledgePrompt({ question: prompt });
    const res = await writeWithModel({ ...pr, chosen, ctx, signal, emit });
    note(res);
    return finish(lead + res.text, { layer: "model's own knowledge", ...totals });
  }

  /**
   * One user turn on Ollama with a tool loop. `tools` is { list, invoke } (see createHostTools);
   * without it the in-process MCP layer is used. Resolves { text, messages, model, steps }.
   *
   * Speed: a small curated tool set (not all 77), a compact system prompt, history trimmed to the context window,
   * the same num_ctx the warm-up used, and thinking off unless asked (`think: true`).
   * Emits { type: "reasoning" } for the model's own thoughts and { type: "timing" } / { type: "usage" } for honest numbers.
   */
  async function runOllamaAgentTurn({ prompt, model = "", mode = "read", history = [], tools, system, signal, onEvent, maxSteps = 8, numCtx = 0, think = false, fullTools = false, layers = false } = {}) {
    const emit = (ev) => onEvent?.(ev);
    if (!String(prompt || "").trim()) throw new Error("Ask something first.");
    const m = normalMode(mode);
    const t0 = Date.now();
    emit({ type: "status", text: "Starting Ollama…" });
    const up = await ensureOllama();
    if (!up?.running) {
      throw new Error(up?.installed === false ? "Ollama isn't installed on this computer." : up?.error || "Ollama isn't running.");
    }
    if (model && !isChatModel(model)) throw new Error(`"${model}" is not a chat model (it is for search embeddings). Pick a different model in the box under the chat.`);
    const state = await ollamaState();
    const chosen = pickChatModel(state.models, model) || String(model || "");
    if (!chosen) throw new Error("Ollama has no chat models yet. Pull one first (for example `ollama pull qwen3:4b`).");
    const ctx = Number(numCtx) > 0 ? Number(numCtx) : 4096;

    let opened = null;
    let broker = tools;
    if (!broker) {
      const host = needHost();
      const conn = applyMode(host, m);
      opened = await host.openInProcess(conn.id);
      broker = createHostTools(opened.client);
    } else if (deps.getHost?.()) {
      applyMode(deps.getHost(), m);
    }
    try {
      const list = await broker.list();
      const useSlim = !fullTools && list.some((t) => OLLAMA_CORE_TOOLS.includes(t.name));
      const offered = m === "talk" ? [] : useSlim ? slimToolList(list, m) : list;
      const offeredNames = offered.map((t) => t.name);
      const defs = ollamaToolDefs(offered);
      let sys = system;
      if (sys == null) {
        let base = "";
        if (fullTools && m !== "talk") {
          try {
            base = require("./mcpTools.cjs").INSTRUCTIONS;
          } catch {
            /* tools layer unavailable in this process */
          }
        }
        // A 4 GB card writes about 7-10 tokens a second, so every word costs a second: ask for short answers.
        sys = `${base}\n\n${modeNote(m)}\n\nKeep answers short: at most about 8 sentences unless the user asks for more. Think briefly.`.trim();
      }
      if (layers && m !== "talk") {
        const done = await runAnswerLayers({ prompt: String(prompt), broker, chosen, ctx, signal, emit, t0, state: { loaded: await modelLoaded(chosen) } });
        if (done) return done;
      }
      // Fit the history into what is left of the context window (about 3.3 characters per token).
      const reserve = think ? 1800 : 900;
      const fixedTokens = Math.ceil((sys.length + JSON.stringify(defs).length + String(prompt).length) / 3.3);
      let budget = Math.max(0, Math.floor((ctx - fixedTokens - reserve) * 3.3));
      const kept = [];
      for (let i = history.length - 1; i >= 0; i -= 1) {
        const h = history[i];
        if (!((h?.role === "user" || h?.role === "assistant") && h.content)) continue;
        const text = String(h.content);
        if (text.length > budget) break;
        budget -= text.length;
        kept.unshift({ role: h.role, content: text });
      }
      while (kept.length && kept[0].role !== "user") kept.shift();
      const messages = [];
      if (sys) messages.push({ role: "system", content: sys });
      messages.push(...kept);
      const start = messages.length;
      // Qwen3 obeys /no_think and /think in the message even where the `think` option is ignored (older Ollama).
      const canThink0 = isThinkingModel(chosen);
      messages.push({ role: "user", content: canThink0 ? `${String(prompt)}\n${think ? "/think" : "/no_think"}` : String(prompt) });

      let loaded = true;
      try {
        const ps = await doFetch(`${ollamaUrl}/api/ps`, { signal: AbortSignal.timeout(1500) });
        if (ps.ok) loaded = ((await ps.json()).models || []).some((x) => (x.name || x.model) === chosen);
      } catch {
        /* unknown: assume loaded */
      }
      const canThink = isThinkingModel(chosen);
      const totals = { inputTokens: 0, outputTokens: 0, loadMs: 0, promptMs: 0, outMs: 0 };
      let text = "";
      let steps = 0;
      const finishUsage = () => {
        emit({ type: "usage", ...totals, durationMs: Date.now() - t0, model: chosen, numCtx: ctx, toolCount: defs.length });
      };
      for (; steps < maxSteps; steps += 1) {
        if (signal?.aborted) throw abortError();
        const approx = Math.ceil(messages.reduce((n, x) => n + String(x.content || "").length, 0) / 3.3 + JSON.stringify(defs).length / 3.3);
        emit({
          type: "status",
          text: steps === 0 && !loaded ? `Loading ${chosen} into memory (first message only), then reading your question…` : `${steps ? "Reading what the tool returned" : "Reading your question"} (about ${approx.toLocaleString("en-US")} tokens) with ${chosen}…`,
        });
        const sentAt = Date.now();
        let firstAt = 0;
        let decided = ""; // "" | "stream" | "hold"
        let held = "";
        let turn;
        const splitThink = (onText) => makeThinkSplitter(onText, (t) => {
          firstAt ||= Date.now();
          emit({ type: "reasoning", text: t });
        });
        try {
          turn = await streamOllamaChat({
            fetchImpl: doFetch,
            baseUrl: ollamaUrl,
            body: { model: chosen, messages, ...(defs.length ? { tools: defs } : {}), ...(canThink ? { think: Boolean(think) } : {}), options: { num_ctx: ctx, num_predict: think ? 3000 : 1200 }, keep_alive: WARM_KEEP_ALIVE },
            signal,
            onThought: (t) => {
              firstAt ||= Date.now();
              emit({ type: "reasoning", text: t });
            },
            onDelta: splitThink((t) => {
              firstAt ||= Date.now();
              if (decided === "stream") return emit({ type: "delta", text: t });
              held += t;
              if (decided === "hold") return undefined;
              const trimmed = held.trimStart();
              if (!trimmed) return undefined;
              // Text that starts like JSON may be a tool call printed as words: wait to see.
              if (/^[{[`]/.test(trimmed)) {
                decided = "hold";
                return undefined;
              }
              decided = "stream";
              emit({ type: "delta", text: held });
              held = "";
              return undefined;
            }),
          });
        } catch (err) {
          if (signal?.aborted) throw abortError();
          throw err;
        }
        let toolCalls = turn.toolCalls;
        let content = turn.content.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
        if (!toolCalls.length && decided === "hold") {
          const parsed = parseToolCallText(content, offeredNames);
          if (parsed) {
            toolCalls = [parsed];
            content = "";
            emit({ type: "status", text: "The model wrote a tool call as text; running it as a real tool call." });
          }
        }
        if (decided === "hold" && content) emit({ type: "delta", text: content });
        if (turn.stats) {
          totals.inputTokens += turn.stats.promptTokens;
          totals.outputTokens += turn.stats.outTokens;
          totals.loadMs += turn.stats.loadMs;
          totals.promptMs += turn.stats.promptMs;
          totals.outMs += turn.stats.outMs;
          emit({ type: "timing", step: steps + 1, ...turn.stats, firstTokenMs: firstAt ? firstAt - sentAt : 0, wallMs: Date.now() - sentAt, thoughtChars: turn.thinking.length });
        }
        text += content;
        const assistant = { role: "assistant", content };
        if (toolCalls.length) assistant.tool_calls = toolCalls;
        messages.push(assistant);
        if (!toolCalls.length) {
          if (!content.trim() && turn.thinking.trim()) {
            const note = think ? "(The model stopped after thinking without writing an answer. Ask again, or pick a bigger model.)" : "(The model returned no answer. Ask again.)";
            emit({ type: "delta", text: note });
            text += note;
          }
          finishUsage();
          return { text, messages: messages.slice(start), model: chosen, steps: steps + 1 };
        }
        for (const call of toolCalls) {
          const name = String(call?.function?.name || "");
          const args = toolArgs(call?.function?.arguments);
          const id = String(call?.id || `${name}-${steps}`);
          emit({ type: "tool", id, name, input: args });
          let out;
          const badPath = invalidPathArg(args);
          if (!list.some((t) => t.name === name)) {
            out = { text: `[not_found] There is no tool named "${name}". Tools you can use: ${offeredNames.join(", ")}.`, isError: true };
          } else if (badPath) out = { text: badPath, isError: true };
          else {
            try {
              out = await broker.invoke(name, args);
            } catch (err) {
              out = { text: `[internal] ${err?.message || err}`, isError: true };
            }
          }
          const body = String(out?.text ?? "");
          const trimmed = body.length > TOOL_RESULT_MAX ? `${body.slice(0, TOOL_RESULT_MAX)}\n[…cut, ${body.length - TOOL_RESULT_MAX} more characters]` : body;
          emit({ type: "tool-result", id, ok: !out?.isError, text: clip(body, 4000) });
          const plan = planFromToolResultText(body);
          if (plan) emit(plan);
          messages.push({ role: "tool", tool_name: name, content: trimmed });
        }
      }
      const note = "\n\n(Stopped: too many tool steps in one turn.)";
      emit({ type: "delta", text: note });
      finishUsage();
      return { text: text + note, messages: messages.slice(start), model: chosen, steps, truncated: true };
    } finally {
      await opened?.close();
    }
  }

  // ----- Claude -----

  /** Claude Code with tools/MCP on, streaming, on the user's own `claude` sign-in. */
  async function runClaudeAgentTurn({ prompt, model = "", mode = "read", sessionId = "", workspace, signal, onEvent } = {}) {
    if (!String(prompt || "").trim()) throw new Error("Ask something first.");
    const file = find.claude();
    if (!file) throw new Error("Claude Code isn't installed on this computer.");
    const m = normalMode(mode);
    if ((await (deps.claudeSignedIn || claudeSignedIn)(file)) === false) {
      const err = new Error("Claude Code isn't signed in. Press “Sign in again”, finish signing in in the window that opens, then send your message again.");
      err.code = "claude-auth";
      throw err;
    }
    const { cwd } = await prepareCliTurn({ label: "Claude Code", target: ENGINE_TARGET.claude, mode: m, workspace, onEvent });
    const args = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--tools",
      "",
      ...(m === "talk" ? ["--disallowedTools", "mcp__kula"] : ["--allowedTools", "mcp__kula"]),
      "--append-system-prompt",
      modeNote(m),
      ...(sessionId ? ["--resume", String(sessionId)] : []),
      ...(model && /^[\w.:-]{1,60}$/.test(model) ? ["--model", model] : []),
    ];
    return runProcess({ engine: "claude", file, args, cwd, stdin: String(prompt), parse: parseClaudeAgentLine, signal, onEvent, idleMs: deps.idleMs });
  }

  // ----- Cursor -----

  /** Cursor Agent CLI; plan mode when read-only; never --force. Falls back to opening Cursor on the workspace. */
  async function runCursorAgentTurn({ prompt, model = "", mode = "read", sessionId = "", workspace, signal, onEvent } = {}) {
    if (!String(prompt || "").trim()) throw new Error("Ask something first.");
    const m = normalMode(mode);
    const file = find.cursor();
    const { cwd } = await prepareCliTurn({ label: "Cursor", target: ENGINE_TARGET.cursor, mode: m, workspace, onEvent });
    if (!file) {
      const opened = (deps.openCursorApp || openCursorApp)(cwd);
      if (!opened) throw new Error("Cursor isn't installed on this computer.");
      return { text: "", fallback: "cursor-app", workspace: cwd, prompt: String(prompt), sessionId: "", message: "Opened Cursor on the workspace. Paste your question into its chat." };
    }
    const full = `${modeNote(m)}\n\n${String(prompt)}`;
    const l = launcher(file, []);
    const args = [
      "-p",
      l.viaCmd ? cmdSafe(full) : full,
      "--output-format",
      "stream-json",
      "--workspace",
      cwd,
      "--approve-mcps",
      ...(m !== "edit" ? ["--mode", "plan"] : []),
      ...(model && /^[\w.:/-]{1,80}$/.test(model) ? ["--model", model] : []),
      ...(sessionId ? ["--resume", String(sessionId)] : []),
    ];
    return runProcess({ engine: "cursor", file, args, cwd, parse: parseCursorAgentLine, signal, onEvent, idleMs: deps.idleMs, messagesAsDelta: true });
  }

  // ----- Codex -----

  async function runCodexAgentTurn({ prompt, model = "", mode = "read", sessionId = "", workspace, signal, onEvent } = {}) {
    if (!String(prompt || "").trim()) throw new Error("Ask something first.");
    const file = find.codex();
    if (!file) throw new Error("Codex isn't installed on this computer.");
    const m = normalMode(mode);
    const { cwd } = await prepareCliTurn({ label: "Codex", target: ENGINE_TARGET.codex, mode: m, workspace, onEvent });
    // The sandbox stays read-only: note and annotation edits go through Kula's tools, not the shell.
    const args = ["exec", "--json", "--skip-git-repo-check", "-C", cwd, "--sandbox", "read-only", ...(model && /^[\w.:-]{1,60}$/.test(model) ? ["-m", model] : []), ...(sessionId && /^[\w-]{8,80}$/.test(String(sessionId)) ? ["resume", String(sessionId)] : []), "-"];
    return runProcess({ engine: "codex", file, args, cwd, stdin: `${modeNote(m)}\n\n${String(prompt)}`, parse: parseCodexLine, signal, onEvent, idleMs: deps.idleMs, messagesAsDelta: true });
  }

  const runners = { ollama: runOllamaAgentTurn, claude: runClaudeAgentTurn, cursor: runCursorAgentTurn, codex: runCodexAgentTurn };

  /** Dispatch by engine; errors become readable messages (see registerAgentHost for the IPC shape). */
  function runAgentTurn(payload = {}) {
    const engine = ENGINES.includes(payload.engine) ? payload.engine : "ollama";
    return runners[engine](payload);
  }

  /** Confirm in the Agent tab: apply a dryRun pending batch for the Agent connection. */
  async function applyBatch({ batchId } = {}) {
    const id = String(batchId || "").trim();
    if (!id) return { ok: false, message: "This plan has no pending change to apply." };
    const host = needHost();
    const conn = ensureAgentConnection(host);
    try {
      const res = await host.files.applyPending(id, conn, { actor: `${conn.name} (${conn.id})` });
      return { ok: true, changed: Boolean(res?.changed), message: res?.changed === false ? "Nothing needed to change." : "Applied." };
    } catch (error) {
      return { ok: false, message: error?.message || String(error) };
    }
  }

  return { detect, checkVaultAccess, ensureOllama, warmOllama, releaseOllama, ensureRegistered, applyMode, ensureAgentConnection, applyBatch, runOllamaAgentTurn, runClaudeAgentTurn, runCursorAgentTurn, runCodexAgentTurn, runAgentTurn };
}

// ---------- IPC ----------

function registerAgentHost(deps = {}) {
  const { ipcMain, app } = require("electron");
  const host = createAgentHost({ userDataDir: app.getPath("userData"), ...deps });
  const running = new Map();
  let idleTimer = null;
  const bumpIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!running.size) host.releaseOllama();
      else bumpIdle();
    }, deps.idleReleaseMs || IDLE_RELEASE_MS);
    idleTimer.unref?.();
  };
  ipcMain.handle("agent-warm-ollama", async (event, payload = {}) => {
    const sender = event.sender;
    const res = await host.warmOllama({
      model: payload.model,
      numCtx: payload.numCtx,
      emit: (p) => {
        if (!sender.isDestroyed()) sender.send("agent-warm-progress", p);
      },
    });
    if (res.ok) bumpIdle();
    return res;
  });
  ipcMain.handle("agent-release-ollama", () => host.releaseOllama());
  ipcMain.handle("agent-detect", () => host.detect());
  ipcMain.handle("agent-check-vault", () => host.checkVaultAccess());
  ipcMain.handle("agent-ensure-ollama", () => host.ensureOllama());
  ipcMain.handle("agent-register", async (_e, payload = {}) => {
    const target = String(payload.target || "");
    if (!Object.values(ENGINE_TARGET).includes(target)) return { ok: false, message: `Unknown setup "${target}".` };
    try {
      return await host.ensureRegistered(target, { force: Boolean(payload.force) });
    } catch (error) {
      return { ok: false, message: error?.message || String(error) };
    }
  });
  ipcMain.handle("agent-run", async (event, payload = {}) => {
    const requestId = String(payload.requestId || newId());
    const engine = ENGINES.includes(payload.engine) ? payload.engine : "ollama";
    const sender = event.sender;
    const controller = new AbortController();
    running.set(requestId, controller);
    bumpIdle();
    const onGone = () => controller.abort();
    sender.once("destroyed", onGone);
    try {
      const result = await host.runAgentTurn({
        ...payload,
        engine,
        signal: controller.signal,
        onEvent: (ev) => {
          if (ev?.type === "session" && ev.sessionId && typeof deps.onSession === "function") {
            try {
              deps.onSession(ev.sessionId);
            } catch {
              /* ignore */
            }
          }
          if (!sender.isDestroyed()) sender.send("agent-event", { requestId, engine, ...ev });
        },
      });
      return { ok: true, engine, requestId, ...result };
    } catch (error) {
      if (error?.name === "AbortError") return { ok: false, aborted: true, engine, requestId };
      return { ok: false, engine, requestId, error: error?.message || String(error), ...(error?.code ? { code: error.code } : {}) };
    } finally {
      running.delete(requestId);
      bumpIdle();
      sender.removeListener("destroyed", onGone);
    }
  });
  ipcMain.handle("agent-claude-signin", async () => {
    try {
      return await require("./claudeSignIn.cjs").openClaudeSignIn({ file: claudeHost.findClaude() });
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
  ipcMain.handle("agent-cancel", (_e, requestId) => {
    running.get(String(requestId || ""))?.abort();
    return true;
  });
  ipcMain.handle("agent-apply-batch", (_e, payload = {}) => host.applyBatch(payload));
  return host;
}

module.exports = {
  ENGINES,
  MODE_PERMISSIONS,
  createAgentHost,
  registerAgentHost,
  createHostTools,
  findCursorAgent,
  findCodex,
  findCursorApp,
  parseClaudeAgentLine,
  parseCursorAgentLine,
  parseCodexLine,
  planFromToolResultText,
  runProcess,
  isChatModel,
  pickChatModel,
  slimToolList,
  parseToolCallText,
  invalidPathArg,
};
