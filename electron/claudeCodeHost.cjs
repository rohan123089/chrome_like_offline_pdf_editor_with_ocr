/**
 * "Claude (Claude Code)" AI engine, main-process side: runs the Claude Code CLI headless
 * (`claude -p`) with the user's own Claude sign-in, so no API key is involved.
 * - The prompt goes in on stdin; the system prompt through a temp file. Tools and MCP servers are
 *   turned off and it runs in an empty temp folder, so it only answers — it can't touch files.
 * - Replies stream back to the page as text deltas (`ai-claude-event`).
 * Electron-free core (`findClaude`, `runClaude`, `parseStreamLine`) so tests can use a fake CLI.
 */

const { spawn, execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MODELS = new Set(["", "sonnet", "opus", "haiku"]);
const IDLE_MS = 180000;

function candidates() {
  const out = [];
  if (process.env.OPE_CLAUDE_BIN) out.push(process.env.OPE_CLAUDE_BIN);
  const exe = process.platform === "win32" ? "claude.exe" : "claude";
  out.push(path.join(os.homedir(), ".local", "bin", exe));
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    out.push(path.join(appData, "npm", "claude.cmd"));
  } else {
    out.push("/usr/local/bin/claude", "/opt/homebrew/bin/claude");
  }
  for (const dir of String(process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
    out.push(path.join(dir, exe));
    if (process.platform === "win32") out.push(path.join(dir, "claude.cmd"));
  }
  return out;
}

/** Path of the Claude Code CLI, or "". */
function findClaude() {
  for (const file of candidates()) {
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch {
      /* next */
    }
  }
  return "";
}

/** How to start `file`: .cjs/.js test fakes run under this Node/Electron, .cmd through cmd. */
function launcher(file, args) {
  if (/\.(c?js|mjs)$/i.test(file)) return { cmd: process.execPath, args: [file, ...args], env: { ELECTRON_RUN_AS_NODE: "1" } };
  if (/\.cmd$/i.test(file)) return { cmd: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", file, ...args], env: {} };
  return { cmd: file, args, env: {} };
}

async function detectClaude() {
  const file = findClaude();
  if (!file) return { found: false, version: "" };
  const l = launcher(file, ["--version"]);
  const version = await new Promise((resolve) => {
    execFile(l.cmd, l.args, { timeout: 20000, windowsHide: true, env: { ...process.env, ...l.env } }, (err, stdout) => resolve(err ? "" : String(stdout || "").trim()));
  });
  return { found: true, version, path: file };
}

/**
 * One line of `--output-format stream-json` → { delta?, final?, error? }.
 * Text arrives as stream_event content_block_delta (with --include-partial-messages); the
 * closing `result` line carries the whole reply or the error.
 */
function parseStreamLine(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return {};
  }
  if (msg?.type === "stream_event") {
    const ev = msg.event || {};
    if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) return { delta: ev.delta.text };
    return {};
  }
  if (msg?.type === "assistant") {
    const text = (msg.message?.content || []).filter((c) => c?.type === "text").map((c) => c.text).join("");
    return text ? { message: text } : {};
  }
  if (msg?.type === "result") {
    if (msg.is_error || (msg.subtype && msg.subtype !== "success")) return { error: String(msg.result || msg.error || msg.subtype || "Claude Code failed.") };
    return { final: String(msg.result ?? "") };
  }
  return {};
}

/** Claude's sign-in is missing, expired or revoked. */
function isAuthProblem(text) {
  return /not logged in|please run \/login|invalid api key|authenticat|claude auth login|setup-token|oauth|token (has )?expired|time limit and cannot be renewed|\b401\b/i.test(String(text || ""));
}

function friendlyError(text) {
  const t = String(text || "").trim();
  if (isAuthProblem(t)) return /expired|time limit|cannot be renewed|revoked/i.test(t) ? "Claude's sign-in has expired. Press “Sign in again” (next to Test in AI settings, or in the chat), finish signing in in the window that opens, then try again. Or run `claude auth login` in a terminal." : "Claude Code isn't signed in. Press “Sign in again” (next to Test in AI settings, or in the chat), finish signing in in the window that opens, then try again. Or run `claude auth login` in a terminal.";
  if (/usage limit|rate limit|limit reached/i.test(t)) return `Claude usage limit reached: ${t.slice(0, 200)}`;
  return t.slice(0, 400) || "Claude Code stopped without an answer.";
}

/**
 * Run one prompt. `onDelta(text)` gets reply text as it streams. Resolves with the full reply;
 * rejects with a readable error. `signal` aborts (kills the process).
 */
async function runClaude({ system = "", user = "", model = "", signal, onDelta, file = findClaude(), idleMs = IDLE_MS } = {}) {
  if (!file) throw new Error("Claude Code isn't installed on this computer.");
  const m = MODELS.has(String(model || "")) ? String(model || "") : "";
  const work = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ope-claude-"));
  const sysFile = path.join(work, "system.txt");
  await fs.promises.writeFile(sysFile, String(system || ""), "utf8");
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--tools",
    "",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--system-prompt-file",
    sysFile,
    ...(m ? ["--model", m] : []),
  ];
  const l = launcher(file, args);
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(l.cmd, l.args, { cwd: work, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...l.env } });
      let buf = "";
      let streamed = "";
      let message = "";
      let final = null;
      let failure = "";
      let stderr = "";
      let done = false;
      let idle = null;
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
          child.kill();
          finish(() => reject(new Error(`Claude Code stopped responding (nothing for ${Math.round(idleMs / 1000)}s).`)));
        }, idleMs);
      };
      const onAbort = () => {
        child.kill();
        const err = new Error("Stopped.");
        err.name = "AbortError";
        finish(() => reject(err));
      };
      if (signal?.aborted) return onAbort();
      signal?.addEventListener?.("abort", onAbort, { once: true });
      touch();
      const handle = (line) => {
        if (!line.trim()) return;
        const r = parseStreamLine(line);
        if (r.delta) {
          streamed += r.delta;
          onDelta?.(r.delta);
        }
        if (r.message) message += r.message;
        if (r.error) failure = r.error;
        if (r.final != null) final = r.final;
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
      child.stderr.on("data", (c) => {
        stderr += c;
        if (stderr.length > 8000) stderr = stderr.slice(-8000);
      });
      child.on("error", (err) => finish(() => reject(new Error(`Couldn't start Claude Code: ${err.message}`))));
      child.on("close", (code) => {
        handle(buf);
        finish(() => {
          if (failure) return reject(new Error(friendlyError(failure)));
          const text = final != null && final !== "" ? final : streamed || message;
          if (!text.trim()) return reject(new Error(friendlyError(stderr || `Claude Code exited with code ${code}.`)));
          if (!streamed && text) onDelta?.(text);
          resolve(text);
        });
      });
      child.stdin.on("error", () => {});
      child.stdin.end(String(user || ""), "utf8");
    });
  } finally {
    fs.promises.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

function registerClaudeCode() {
  const { ipcMain } = require("electron");
  const running = new Map();
  ipcMain.handle("ai-claude-detect", () => detectClaude());
  ipcMain.handle("ai-claude-run", async (event, payload = {}) => {
    const requestId = String(payload.requestId || crypto.randomBytes(6).toString("hex"));
    const sender = event.sender;
    const controller = new AbortController();
    running.set(requestId, controller);
    const onGone = () => controller.abort();
    sender.once("destroyed", onGone);
    try {
      const text = await runClaude({
        system: payload.system,
        user: payload.user,
        model: payload.model,
        signal: controller.signal,
        onDelta: (delta) => {
          if (!sender.isDestroyed()) sender.send("ai-claude-event", { requestId, type: "delta", text: delta });
        },
      });
      return { ok: true, text };
    } catch (err) {
      if (err?.name === "AbortError") return { ok: false, aborted: true };
      return { ok: false, error: err?.message || String(err) };
    } finally {
      running.delete(requestId);
      sender.removeListener("destroyed", onGone);
    }
  });
  ipcMain.handle("ai-claude-cancel", (_e, requestId) => {
    running.get(String(requestId || ""))?.abort();
    return true;
  });
}

module.exports = { registerClaudeCode, findClaude, detectClaude, runClaude, parseStreamLine, friendlyError, isAuthProblem };
