#!/usr/bin/env node
/**
 * Kula — stdio bridge for AI Access.
 *
 * AI apps that start an MCP server as a command (Claude Desktop, Codex, ChatGPT's tunnel-client,
 * Cursor) run this script. It finds the editor's local AI Access server, starting the editor
 * minimized if it isn't running, and passes MCP messages between stdin/stdout and that server.
 *
 * Run it with the editor's own program (no Node install needed):
 *   set ELECTRON_RUN_AS_NODE=1 && "Kula.exe" stdio-bridge.cjs
 * or with any Node 18+. Credentials come from OPE_CLIENT_ID / OPE_SECRET (or --client-id /
 * --secret). No dependencies, so it also runs from a copied folder (the Claude Desktop bundle).
 */

"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const APP_NAME = "Kula";
const LAUNCH_WAIT_MS = 45000;
const HEALTH_TIMEOUT_MS = 1500;
// The server starts at DEFAULT_PORT and moves up when a port is taken, so look through the range.
const DEFAULT_PORT = 47821;
const PORT_SCAN = 60;

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] || "" : "";
}

const CLIENT_ID = arg("--client-id") || process.env.OPE_CLIENT_ID || "";
const SECRET = arg("--secret") || process.env.OPE_SECRET || "";

function log(...parts) {
  process.stderr.write(`[kula bridge] ${parts.join(" ")}\n`);
}

function userDataDir() {
  if (process.env.OPE_USER_DATA) return process.env.OPE_USER_DATA;
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), APP_NAME);
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", APP_NAME);
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), APP_NAME);
}

function readDiscovery() {
  try {
    return JSON.parse(fs.readFileSync(path.join(userDataDir(), "mcp.json"), "utf8"));
  } catch {
    return null;
  }
}

function quoteCmd(value) {
  return `"${String(value).replace(/"/g, '\\"')}"`;
}

/** Drop Electron's "run as node" flag so a relaunch is the real editor, in every spelling Windows keeps. */
function editorEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === "electron_run_as_node") delete env[key];
  }
  env.OPE_BACKGROUND = "1";
  return env;
}

function launchArgs() {
  const args = ["--background"];
  const dataDir = process.env.OPE_E2E_USER_DATA || process.env.OPE_USER_DATA || "";
  if (dataDir) args.push(`--user-data-dir=${dataDir}`);
  return args;
}

/**
 * Claude Desktop is a Store app. It runs this bridge inside a job, and a normal
 * spawn stays in that job, so the editor quits before it can listen. Windows
 * Management Instrumentation starts the process outside the job.
 */
function launchViaWmi(exe) {
  const commandLine = [exe, ...launchArgs()].map(quoteCmd).join(" ");
  const script = [
    `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${commandLine.replace(/'/g, "''")}' }`,
    "if ($r.ReturnValue -ne 0) { Write-Output \"ERR $($r.ReturnValue)\"; exit 1 }",
    "Write-Output $r.ProcessId",
  ].join("; ");
  return new Promise((resolve) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
    let out = "";
    child.stdout.on("data", (c) => {
      out += c;
    });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => {
      const pid = Number(String(out).trim());
      if (code === 0 && pid) {
        log("started pid", pid);
        resolve(true);
      } else {
        log("windows start failed", String(out).trim() || `exit ${code}`);
        resolve(false);
      }
    });
  });
}

async function launchEditor(exe) {
  log("starting", exe);
  if (process.platform === "win32" && (await launchViaWmi(exe))) return;
  const child = spawn(exe, launchArgs(), { detached: true, stdio: "ignore", env: editorEnv(), windowsHide: true });
  child.on("error", (e) => log("launch failed:", e.message));
  child.unref();
}

/** Where the editor's program is: this program, OPE_EXE, the discovery file, beside this script, or the usual install folder. */
function exeCandidates(discovery) {
  const out = [];
  if (process.env.OPE_EXE) out.push(process.env.OPE_EXE);
  const self = process.execPath;
  const base = path.basename(self).toLowerCase();
  if (base !== "node" && base !== "node.exe" && base !== "nodejs" && base !== "nodejs.exe") out.push(self);
  if (discovery?.exePath) out.push(discovery.exePath);
  // Packaged: <app>/resources/app.asar.unpacked/mcp/stdio-bridge.cjs
  out.push(path.resolve(__dirname, "..", "..", "..", `${APP_NAME}.exe`));
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    out.push(path.join(process.env.LOCALAPPDATA, "Programs", APP_NAME, `${APP_NAME}.exe`));
  }
  return out.filter((p, i) => p && out.indexOf(p) === i);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function health(port) {
  if (!port) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const body = await res.json();
    return body && body.app === APP_NAME ? body : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

class BridgeError extends Error {}

/**
 * The running Kula server, wherever it really is. mcp.json can be stale (a second copy of the app
 * that quit, a crash), so try its port first, then scan the range the server uses.
 * Returns { port, health } or null.
 */
async function findServer(d) {
  const first = d?.port ? await health(d.port) : null;
  if (first) return { port: d.port, health: first };
  const ports = [];
  for (let i = 0; i < PORT_SCAN; i++) if (DEFAULT_PORT + i !== d?.port) ports.push(DEFAULT_PORT + i);
  const results = await Promise.all(ports.map(async (port) => ({ port, health: await health(port) })));
  return results.find((r) => r.health) || null;
}

function launchLockPath() {
  return path.join(userDataDir(), "mcp-launch.lock");
}

/** Only one bridge starts the app. Claude Desktop runs several bridges at once (chat, Cowork, Code). */
function takeLaunchLock() {
  const file = launchLockPath();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  } catch {
    /* best effort */
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: "wx" });
      return file;
    } catch {
      try {
        if (Date.now() - fs.statSync(file).mtimeMs <= LAUNCH_WAIT_MS + 15000) return "";
        fs.unlinkSync(file); // left behind by a bridge that died
      } catch {
        return "";
      }
    }
  }
  return "";
}

function ready(found) {
  if (!found.health.enabled) throw new BridgeError("AI Access is turned off in Kula. Turn it on in Settings → AI Access.");
  return `http://127.0.0.1:${found.port}/mcp`;
}

let launching = null;

/** The server's URL, starting the editor if it isn't running. */
async function ensureServer() {
  let d = readDiscovery();
  let found = await findServer(d);
  if (found) return ready(found);
  launching ||= (async () => {
    const lock = takeLaunchLock();
    try {
      if (lock) {
        const exe = exeCandidates(d).find((p) => fs.existsSync(p));
        if (!exe) throw new BridgeError("Couldn't find the Kula program. Open it once, then try again.");
        await launchEditor(exe);
      } else {
        log("another bridge is starting Kula; waiting");
      }
      const until = Date.now() + LAUNCH_WAIT_MS;
      while (Date.now() < until) {
        await sleep(500);
        d = readDiscovery();
        found = await findServer(d);
        if (found) return;
        // Running, with AI Access off: the discovery file says so and nothing listens.
        if (d && d.enabled === false && d.pid && Date.parse(d.updatedAt || 0) > Date.now() - LAUNCH_WAIT_MS) {
          throw new BridgeError("AI Access is turned off in Kula. Turn it on in Settings → AI Access.");
        }
      }
      throw new BridgeError("Kula didn't start in time. Open Kula once, then try again.");
    } finally {
      if (lock) {
        try {
          fs.unlinkSync(lock);
        } catch {
          /* already gone */
        }
      }
    }
  })().finally(() => {
    launching = null;
  });
  await launching;
  found = await findServer(readDiscovery());
  if (!found) throw new BridgeError("Kula started, but AI Access isn't answering.");
  return ready(found);
}

// ---------- relay ----------

let serverUrl = "";
let sessionId = "";
let protocolVersion = "";
/** The client's initialize request, replayed when the app restarts and the session is gone. */
let initMessage = null;
let initialized = null;

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function replyError(msg, text, code = -32000) {
  if (msg && msg.id !== undefined && msg.method) send({ jsonrpc: "2.0", id: msg.id, error: { code, message: text } });
}

function headers() {
  const h = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (SECRET) h.authorization = `Bearer ${SECRET}`;
  if (CLIENT_ID) h["x-ope-client-id"] = CLIENT_ID;
  if (sessionId) h["mcp-session-id"] = sessionId;
  if (protocolVersion) h["mcp-protocol-version"] = protocolVersion;
  return h;
}

/** Messages in a response body: JSON (one or a batch) or an SSE stream of `data:` lines. */
async function messagesFrom(res) {
  const type = String(res.headers.get("content-type") || "");
  const body = await res.text();
  if (!body.trim()) return [];
  if (type.includes("text/event-stream")) {
    const out = [];
    for (const event of body.split(/\r?\n\r?\n/)) {
      const data = event
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).replace(/^ /, ""))
        .join("\n");
      if (data.trim()) {
        try {
          out.push(JSON.parse(data));
        } catch {
          /* keep-alive or partial */
        }
      }
    }
    return out;
  }
  const parsed = JSON.parse(body);
  return Array.isArray(parsed) ? parsed : [parsed];
}

async function post(message) {
  return fetch(serverUrl, { method: "POST", headers: headers(), body: JSON.stringify(message) });
}

async function openSession() {
  serverUrl = await ensureServer();
  sessionId = "";
  const res = await post(initMessage);
  const msgs = res.ok ? await messagesFrom(res) : [];
  if (!res.ok) {
    const err = await errorText(res, msgs);
    throw new BridgeError(err);
  }
  sessionId = res.headers.get("mcp-session-id") || "";
  const result = msgs.find((m) => m.id === initMessage.id);
  protocolVersion = result?.result?.protocolVersion || protocolVersion;
  return { msgs, result };
}

async function errorText(res, msgs) {
  const fromBody = msgs?.find?.((m) => m.error)?.error?.message;
  if (fromBody) return fromBody;
  if (res.status === 401) return "Kula refused the key. Check the Client ID and secret in Settings → AI Access.";
  return `Kula answered ${res.status}.`;
}

async function handleInitialize(msg) {
  initMessage = msg;
  initialized = (async () => {
    const { msgs } = await openSession();
    for (const m of msgs) send(m);
  })();
  try {
    await initialized;
  } catch (error) {
    initialized = null;
    replyError(msg, error instanceof BridgeError ? error.message : `Couldn't reach Kula: ${error?.message || error}`);
  }
}

/** After the app restarted: a fresh session, initialized again behind the client's back. */
async function reconnect() {
  const { result } = await openSession();
  if (!result || result.error) throw new BridgeError(result?.error?.message || "Couldn't reconnect to Kula.");
  await post({ jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => {});
}

async function forward(msg, retried = false) {
  if (initialized) {
    try {
      await initialized;
    } catch {
      /* answered already */
    }
  }
  if (!initMessage) {
    replyError(msg, "Not initialized.");
    return;
  }
  let res;
  try {
    if (!serverUrl) throw new Error("no server");
    res = await post(msg);
  } catch {
    if (retried) return replyError(msg, "Kula closed and couldn't be restarted.");
    try {
      await reconnect();
    } catch (error) {
      return replyError(msg, error instanceof BridgeError ? error.message : `Couldn't reach Kula: ${error?.message || error}`);
    }
    return forward(msg, true);
  }
  if (res.status === 404 && !retried) {
    await res.text().catch(() => "");
    try {
      await reconnect();
    } catch (error) {
      return replyError(msg, error instanceof BridgeError ? error.message : String(error?.message || error));
    }
    return forward(msg, true);
  }
  let msgs = [];
  try {
    msgs = await messagesFrom(res);
  } catch {
    msgs = [];
  }
  if (!res.ok && res.status !== 202) {
    replyError(msg, await errorText(res, msgs));
    return;
  }
  for (const m of msgs) send(m);
}

function onLine(line) {
  const text = line.trim();
  if (!text) return;
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  const job = (msg.method === "initialize" ? handleInitialize(msg) : forward(msg)).catch((error) => {
    replyError(msg, `Bridge error: ${error?.message || error}`);
  });
  pending.add(job);
  job.finally(() => pending.delete(job));
}

const pending = new Set();

async function shutdown() {
  await Promise.race([Promise.allSettled([...pending]), sleep(10000)]);
  if (serverUrl && sessionId) {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 1000).unref?.();
    await fetch(serverUrl, { method: "DELETE", headers: headers(), signal: ctrl.signal }).catch(() => {});
  }
  process.exit(0);
}

if (require.main === module) {
  if (!SECRET) log("no OPE_SECRET set; Kula will refuse requests. Copy it from Settings → AI Access.");
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      onLine(line);
    }
  });
  process.stdin.on("end", () => {
    if (buffer.trim()) onLine(buffer);
    shutdown();
  });
}

module.exports = { messagesFrom, exeCandidates, userDataDir };
