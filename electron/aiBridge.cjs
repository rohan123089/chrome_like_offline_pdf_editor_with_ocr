const { app, ipcMain, safeStorage } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

/**
 * Main-process side of the AI engines. The page is loaded from disk, so its requests carry
 * `Origin: null`, which Ollama rejects; online API keys also stay here instead of in the page.
 */

const OLLAMA_LOCAL = "http://127.0.0.1:11434";
const OLLAMA_PATHS = new Set(["/api/tags", "/api/version", "/api/ps", "/api/chat", "/api/pull", "/api/show"]);
const ALLOWED_HEADERS = new Set(["content-type", "accept", "anthropic-version", "anthropic-beta"]);
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const KEY_PROVIDERS = new Set(["gemini", "openai", "anthropic", "openrouter", "custom"]);

function isLoopbackHost(host) {
  const h = String(host || "").replace(/^\[|\]$/g, "").toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

function isPrivateLanHost(host) {
  const h = String(host || "").toLowerCase();
  if (isLoopbackHost(h) || h.endsWith(".local")) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** Only Ollama's own API on this PC or the home network, and only HTTPS for online providers. */
function validateTarget(target, rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || ""));
  } catch {
    throw new Error("Invalid address.");
  }
  if (target === "ollama") {
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Ollama address must start with http://");
    if (!isPrivateLanHost(url.hostname)) throw new Error("Ollama must be on this PC or your home network.");
    if (!OLLAMA_PATHS.has(url.pathname)) throw new Error("That Ollama request is not allowed.");
    return url;
  }
  if (target === "online") {
    if (url.protocol === "https:") return url;
    if (url.protocol === "http:" && isLoopbackHost(url.hostname)) return url;
    throw new Error("Online AI addresses must use https://");
  }
  throw new Error("Unknown AI request type.");
}

function keyStorePath() {
  return path.join(app.getPath("userData"), "ai-keys.json");
}

function readKeyStore() {
  try {
    const data = JSON.parse(fs.readFileSync(keyStorePath(), "utf8"));
    return data && typeof data === "object" && data.keys ? data : { keys: {} };
  } catch {
    return { keys: {} };
  }
}

function readKey(provider) {
  const store = readKeyStore();
  const entry = store.keys[provider];
  if (!entry?.value) return "";
  try {
    const buf = Buffer.from(entry.value, "base64");
    return entry.encrypted ? safeStorage.decryptString(buf) : buf.toString("utf8");
  } catch {
    return "";
  }
}

function writeKeyStore(store) {
  const file = keyStorePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(store), { encoding: "utf8", mode: 0o600 });
}

function buildHeaders({ target, provider, token, headers, hasBody }) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (ALLOWED_HEADERS.has(String(k).toLowerCase())) out[k] = String(v);
  }
  if (hasBody && !Object.keys(out).some((k) => k.toLowerCase() === "content-type")) {
    out["Content-Type"] = "application/json";
  }
  if (target !== "online") return out;
  const stored = KEY_PROVIDERS.has(provider) ? readKey(provider) : "";
  const key = stored || (provider === "custom" ? String(token || "") : "");
  if (!key) return out;
  if (provider === "anthropic") {
    out["x-api-key"] = key;
    if (!out["anthropic-version"]) out["anthropic-version"] = "2023-06-01";
  } else {
    out.Authorization = `Bearer ${key}`;
  }
  return out;
}

function prepareRequest(payload = {}) {
  const url = validateTarget(payload.target, payload.url);
  const hasBody = payload.body !== undefined && payload.body !== null;
  return {
    url: url.toString(),
    init: {
      method: String(payload.method || (hasBody ? "POST" : "GET")).toUpperCase(),
      headers: buildHeaders({ ...payload, hasBody }),
      body: hasBody ? JSON.stringify(payload.body) : undefined,
    },
  };
}

async function aiHttp(payload) {
  let req;
  try {
    req = prepareRequest(payload);
  } catch (err) {
    return { ok: false, status: 0, error: err.message };
  }
  const timeoutMs = Math.min(Math.max(Number(payload?.timeoutMs) || 60000, 500), 10 * 60 * 1000);
  try {
    const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(timeoutMs) });
    const text = (await res.text()).slice(0, MAX_JSON_BYTES);
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON body */
    }
    return { ok: res.ok, status: res.status, json: res.ok ? json : null, text: res.ok ? "" : text.slice(0, 2000) };
  } catch (err) {
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    return { ok: false, status: 0, error: timedOut ? "timed out" : err?.message || String(err) };
  }
}

const activeStreams = new Map();

async function aiStreamStart(event, payload) {
  const requestId = String(payload?.requestId || "");
  const sender = event.sender;
  const send = (msg) => {
    if (!sender.isDestroyed()) sender.send("ai-stream-event", { requestId, ...msg });
  };
  let req;
  try {
    req = prepareRequest(payload);
  } catch (err) {
    return { ok: false, status: 0, errorText: err.message };
  }
  const controller = new AbortController();
  activeStreams.set(requestId, controller);
  const onGone = () => controller.abort();
  sender.once("destroyed", onGone);
  try {
    const res = await fetch(req.url, { ...req.init, signal: controller.signal });
    if (!res.ok) {
      const errorText = (await res.text().catch(() => "")).slice(0, 2000);
      return { ok: false, status: res.status, errorText };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      if (text) send({ type: "chunk", text });
    }
    const tail = decoder.decode();
    if (tail) send({ type: "chunk", text: tail });
    return { ok: true, status: res.status };
  } catch (err) {
    if (controller.signal.aborted) return { ok: false, aborted: true };
    return { ok: false, status: 0, errorText: err?.message || String(err) };
  } finally {
    activeStreams.delete(requestId);
    sender.removeListener("destroyed", onGone);
  }
}

function ollamaCandidates() {
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return [
      { file: path.join(local, "Programs", "Ollama", "ollama app.exe"), args: ["--hide", "--fast-startup"] },
      { file: path.join(local, "Programs", "Ollama", "ollama.exe"), args: ["serve"] },
    ];
  }
  if (process.platform === "darwin") {
    return [{ file: "/Applications/Ollama.app", args: [], mac: true }];
  }
  return [
    { file: "/usr/local/bin/ollama", args: ["serve"] },
    { file: "/usr/bin/ollama", args: ["serve"] },
  ];
}

function findOllama() {
  return ollamaCandidates().find((c) => {
    try {
      return fs.existsSync(c.file);
    } catch {
      return false;
    }
  });
}

async function ollamaResponds() {
  try {
    const res = await fetch(`${OLLAMA_LOCAL}/api/version`, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

let ensurePromise = null;

async function ensureOllamaRunning() {
  if (await ollamaResponds()) return { running: true, started: false, installed: true };
  const found = findOllama();
  if (!found) return { running: false, started: false, installed: false };
  try {
    const child = found.mac
      ? spawn("/usr/bin/open", ["-g", "-j", "-a", found.file], { detached: true, stdio: "ignore" })
      : spawn(found.file, found.args, { detached: true, stdio: "ignore", windowsHide: true, shell: false });
    child.on("error", () => {});
    child.unref();
  } catch (err) {
    return { running: false, started: false, installed: true, error: err?.message || String(err) };
  }
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
    if (await ollamaResponds()) return { running: true, started: true, installed: true };
  }
  return { running: false, started: true, installed: true, error: "Ollama did not start within 15 seconds." };
}

function registerAiBridge() {
  ipcMain.handle("ai-http", (_event, payload) => aiHttp(payload));
  ipcMain.handle("ai-stream-start", (event, payload) => aiStreamStart(event, payload));
  ipcMain.handle("ai-stream-abort", (_event, requestId) => {
    activeStreams.get(String(requestId || ""))?.abort();
    return true;
  });

  ipcMain.handle("ollama-installed", () => Boolean(findOllama()));
  ipcMain.handle("ollama-ensure-running", async () => {
    if (!ensurePromise) {
      ensurePromise = ensureOllamaRunning().finally(() => {
        ensurePromise = null;
      });
    }
    return ensurePromise;
  });

  ipcMain.handle("ai-key-set", (_event, { provider, key } = {}) => {
    if (!KEY_PROVIDERS.has(provider)) throw new Error("Unknown provider.");
    const value = String(key || "").trim();
    const store = readKeyStore();
    if (!value) {
      delete store.keys[provider];
    } else {
      const encrypted = safeStorage.isEncryptionAvailable();
      const buf = encrypted ? safeStorage.encryptString(value) : Buffer.from(value, "utf8");
      store.keys[provider] = { encrypted, value: buf.toString("base64") };
    }
    writeKeyStore(store);
    return true;
  });
  ipcMain.handle("ai-key-status", () => {
    const store = readKeyStore();
    const out = {};
    for (const provider of KEY_PROVIDERS) out[provider] = Boolean(store.keys[provider]?.value);
    return out;
  });
  ipcMain.handle("ai-key-clear", (_event, provider) => {
    const store = readKeyStore();
    if (provider) delete store.keys[provider];
    else store.keys = {};
    writeKeyStore(store);
    return true;
  });

  ipcMain.handle("ai-system-info", async () => {
    let gpu = null;
    try {
      gpu = await app.getGPUInfo("basic");
    } catch {
      /* not available */
    }
    return {
      platform: process.platform,
      totalMemBytes: os.totalmem(),
      freeMemBytes: os.freemem(),
      cpuCount: os.cpus().length,
      gpuDevices: (gpu?.gpuDevice || []).map((d) => ({
        vendorId: d.vendorId,
        deviceId: d.deviceId,
        active: Boolean(d.active),
        driverVendor: d.driverVendor || "",
      })),
    };
  });
}

module.exports = { registerAiBridge, validateTarget, isPrivateLanHost };
