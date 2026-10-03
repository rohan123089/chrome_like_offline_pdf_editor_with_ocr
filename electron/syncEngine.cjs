/**
 * Shared Syncthing engine for Windows: one syncthing.exe per PC, shared by the PDF editor and Organizer.
 *
 * Contract (frozen, keep this file identical in both apps):
 *   Organized/Projects/_Shared/Device-Sync/Shared-Sync-Engine.md
 *
 * - Files live in %LOCALAPPDATA%\SharedSync (bin\, home\, engine.json, engine.lock).
 * - Whichever app needs the engine first starts it; nobody starts a second copy, and quitting an
 *   app never stops it. Only stopEngine() (POST /rest/system/shutdown) does.
 * - The API key stays in the main process; renderers go through the sync-api IPC proxy.
 *
 * Plain Node except registerSyncEngineIpc(), which takes ipcMain from the caller.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");

const ROOT = path.join(process.env.LOCALAPPDATA || path.join(require("node:os").homedir(), "AppData", "Local"), "SharedSync");
const BIN_DIR = path.join(ROOT, "bin");
const HOME_DIR = path.join(ROOT, "home");
const ENGINE_JSON = path.join(ROOT, "engine.json");
const LOCK_FILE = path.join(ROOT, "engine.lock");
const GUI = "127.0.0.1:8384";
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_NAME = "SharedSync";
const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 10_000;
const START_WAIT_MS = 30_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readEngineInfo() {
  try {
    const info = JSON.parse(fs.readFileSync(ENGINE_JSON, "utf8"));
    return info && info.v === 1 && info.apiKey ? info : null;
  } catch {
    return null;
  }
}

function writeEngineInfo(info) {
  fs.mkdirSync(ROOT, { recursive: true });
  const tmp = `${ENGINE_JSON}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(info, null, 2));
  fs.renameSync(tmp, ENGINE_JSON);
}

async function health(gui = GUI) {
  try {
    const res = await fetch(`http://${gui}/rest/noauth/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok && (await res.text()).includes("OK");
  } catch {
    return false;
  }
}

async function api(method, route, body, info = readEngineInfo()) {
  if (!info) throw new Error("Sync engine isn't set up yet.");
  if (!/^\/rest\//.test(route)) throw new Error("Only /rest/ routes are allowed.");
  const res = await fetch(`http://${info.gui || GUI}${route}`, {
    method,
    headers: { "X-API-Key": info.apiKey, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(route.startsWith("/rest/events") ? 75_000 : 15_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Syncthing ${method} ${route} failed (${res.status}): ${text.slice(0, 200)}`);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function compareVersions(a, b) {
  const pa = String(a).replace(/^v/, "").split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/, "").split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

/** Copy our bundled exe into bin\ if it's missing, then return the newest exe there (Organizer may ship a newer one). */
function installBinary(bundledExe, version) {
  fs.mkdirSync(BIN_DIR, { recursive: true });
  if (bundledExe && version && fs.existsSync(bundledExe)) {
    const dest = path.join(BIN_DIR, `syncthing-${version}.exe`);
    if (!fs.existsSync(dest)) {
      const tmp = `${dest}.${process.pid}.tmp`;
      fs.copyFileSync(bundledExe, tmp);
      fs.renameSync(tmp, dest);
    }
  }
  const installed = fs
    .readdirSync(BIN_DIR)
    .map((name) => /^syncthing-(v[\d.]+(?:-[\w.]+)?)\.exe$/.exec(name))
    .filter(Boolean)
    .sort((a, b) => compareVersions(b[1], a[1]));
  if (!installed.length) return null;
  return { exe: path.join(BIN_DIR, installed[0][0]), version: installed[0][1] };
}

function listSyncthingProcesses() {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "Get-Process syncthing -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }"],
      { windowsHide: true, timeout: 10_000 },
      (error, stdout) => resolve(error ? [] : stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)),
    );
  });
}

/** Syncthing processes that aren't ours (e.g. an old console copy). Judged by path; ours runs as two processes. */
async function foreignSyncthing() {
  const ours = path.resolve(BIN_DIR).toLowerCase() + path.sep;
  return (await listSyncthingProcesses()).filter((p) => !path.resolve(p).toLowerCase().startsWith(ours));
}

function tryLock() {
  fs.mkdirSync(ROOT, { recursive: true });
  try {
    fs.closeSync(fs.openSync(LOCK_FILE, "wx"));
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    try {
      if (Date.now() - fs.statSync(LOCK_FILE).mtimeMs > LOCK_STALE_MS) fs.rmSync(LOCK_FILE, { force: true });
    } catch {}
    return false;
  }
}

function releaseLock() {
  fs.rmSync(LOCK_FILE, { force: true });
}

function engineArgs(apiKey) {
  return ["serve", `--home=${HOME_DIR}`, "--no-browser", "--no-console", "--no-upgrade", `--gui-address=http://${GUI}`, `--gui-apikey=${apiKey}`];
}

async function applyFirstRunOptions(info) {
  await api("PATCH", "/rest/config/options", { autoUpgradeIntervalH: 0, urAccepted: -1 }, info);
}

/**
 * Make sure the shared engine is running. Never starts a second copy.
 * @returns {Promise<{ ok: true, info: object, started: boolean } | { ok: false, reason: string, message: string, paths?: string[] }>}
 */
async function ensureEngine({ bundledExe, version, startedBy = "editor" } = {}) {
  const existing = readEngineInfo();
  if (existing && (await health(existing.gui))) return { ok: true, info: existing, started: false };

  const deadline = Date.now() + LOCK_WAIT_MS;
  while (!tryLock()) {
    if (Date.now() > deadline) return { ok: false, reason: "busy", message: "Another app is starting sync. Try again in a moment." };
    await sleep(500);
    const info = readEngineInfo();
    if (info && (await health(info.gui))) return { ok: true, info, started: false };
  }

  try {
    const again = readEngineInfo();
    if (again && (await health(again.gui))) return { ok: true, info: again, started: false };

    const foreign = await foreignSyncthing();
    if (foreign.length) {
      return {
        ok: false,
        reason: "foreign",
        message: "Another Syncthing is already running. Close it first, then try again.",
        paths: foreign,
      };
    }

    const bin = installBinary(bundledExe, version);
    if (!bin) return { ok: false, reason: "missing", message: "The Syncthing program isn't bundled with this build." };

    const apiKey = again?.apiKey || crypto.randomBytes(24).toString("hex");
    fs.mkdirSync(HOME_DIR, { recursive: true });
    const child = spawn(bin.exe, engineArgs(apiKey), { detached: true, windowsHide: true, stdio: "ignore" });
    child.unref();
    const info = { v: 1, pid: child.pid, gui: GUI, apiKey, version: bin.version, startedBy, startedAt: new Date().toISOString() };
    writeEngineInfo(info);

    const until = Date.now() + START_WAIT_MS;
    while (!(await health(GUI))) {
      if (Date.now() > until) return { ok: false, reason: "timeout", message: "Sync didn't start within 30 seconds." };
      await sleep(500);
    }
    await applyFirstRunOptions(info).catch(() => {});
    if (await startsAtLogin()) await setStartAtLogin(true).catch(() => {});
    return { ok: true, info, started: true };
  } finally {
    releaseLock();
  }
}

async function stopEngine() {
  const info = readEngineInfo();
  if (!info || !(await health(info.gui))) return { ok: true, wasRunning: false };
  await api("POST", "/rest/system/shutdown", undefined, info);
  return { ok: true, wasRunning: true };
}

async function engineStatus() {
  const info = readEngineInfo();
  const running = Boolean(info) && (await health(info.gui));
  if (!running) return { running: false, configured: Boolean(info) };
  const [status, version] = await Promise.all([
    api("GET", "/rest/system/status", undefined, info).catch(() => null),
    api("GET", "/rest/system/version", undefined, info).catch(() => null),
  ]);
  return { running: true, configured: true, myID: status?.myID || "", version: version?.version || info.version, startedBy: info.startedBy };
}

function reg(args) {
  return new Promise((resolve) => {
    execFile("reg.exe", args, { windowsHide: true, timeout: 10_000 }, (error, stdout) => resolve({ ok: !error, stdout: stdout || "" }));
  });
}

async function startsAtLogin() {
  if (process.platform !== "win32") return false;
  return (await reg(["query", RUN_KEY, "/v", RUN_NAME])).ok;
}

/** The SharedSync Run entry starts the engine directly at sign-in, with no app involved. */
async function setStartAtLogin(enabled) {
  if (process.platform !== "win32") return false;
  if (!enabled) {
    await reg(["delete", RUN_KEY, "/v", RUN_NAME, "/f"]);
    return false;
  }
  const info = readEngineInfo();
  const bin = installBinary(null, null);
  if (!info || !bin) throw new Error("Start sync once before turning on start at sign-in.");
  const command = [`"${bin.exe}"`, ...engineArgs(info.apiKey).map((a) => (a.includes(" ") ? `"${a}"` : a))].join(" ");
  const res = await reg(["add", RUN_KEY, "/v", RUN_NAME, "/t", "REG_SZ", "/d", command, "/f"]);
  if (!res.ok) throw new Error("Couldn't write the sign-in entry.");
  return true;
}

/** PC paths from the contract's Folders table. */
function defaultFolderPaths() {
  const home = require("node:os").homedir();
  return { organized: path.join(home, "Organized"), inbox: path.join(home, "Device Inbox") };
}

/** Create a folder for Syncthing to use. Only inside the user's profile. */
function prepareFolder(dir) {
  const home = path.resolve(require("node:os").homedir()).toLowerCase() + path.sep;
  const target = path.resolve(String(dir || ""));
  if (!target.toLowerCase().startsWith(home)) throw new Error("Synced folders must be inside your user folder.");
  fs.mkdirSync(target, { recursive: true });
  return target;
}

const SIZE_SKIP = new Set(["node_modules", "dist", "dist-fresh", "dist-verify", "build", ".git", ".stfolder", ".stversions"]);

/**
 * Top-level folders of `root` with their size, skipping what the default ignores skip. Each walk stops
 * after `budgetMs`, so huge folders report `partial: true` (size is then a lower bound).
 */
async function topFolderSizes(root, { budgetMs = 15_000 } = {}) {
  const fsp = fs.promises;
  const deadline = Date.now() + budgetMs;
  const entries = await fsp.readdir(root, { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory() && !SIZE_SKIP.has(e.name));
  async function walk(dir, acc) {
    if (Date.now() > deadline) {
      acc.partial = true;
      return;
    }
    let list;
    try {
      list = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      if (Date.now() > deadline) {
        acc.partial = true;
        return;
      }
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SIZE_SKIP.has(e.name)) await walk(full, acc);
      } else if (e.isFile()) {
        try {
          acc.bytes += (await fsp.stat(full)).size;
        } catch {}
      }
    }
  }
  const results = await Promise.all(
    dirs.map(async (d) => {
      const acc = { name: d.name, bytes: 0, partial: false };
      await walk(path.join(root, d.name), acc);
      return acc;
    }),
  );
  return results.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * IPC for renderers. `getBundled()` returns { exe, version } for this app's bundled copy.
 * `onChange(wanted)` hears explicit starts (true) and stops (false), e.g. to restart sync next launch.
 * sync-api only proxies /rest/ routes; the API key never leaves the main process.
 */
function registerSyncEngineIpc(ipcMain, { getBundled, startedBy = "editor", onChange } = {}) {
  ipcMain.handle("sync-engine-ensure", async () => {
    const bundled = getBundled?.() || {};
    const result = await ensureEngine({ bundledExe: bundled.exe, version: bundled.version, startedBy });
    if (result.ok) onChange?.(true);
    return result;
  });
  ipcMain.handle("sync-engine-status", () => engineStatus());
  ipcMain.handle("sync-engine-stop", async () => {
    const result = await stopEngine();
    onChange?.(false);
    return result;
  });
  ipcMain.handle("sync-api", (_event, { method = "GET", route, body } = {}) => api(String(method).toUpperCase(), String(route || ""), body));
  ipcMain.handle("sync-login-get", () => startsAtLogin());
  ipcMain.handle("sync-login-set", (_event, enabled) => setStartAtLogin(Boolean(enabled)));
  ipcMain.handle("sync-default-paths", () => defaultFolderPaths());
  ipcMain.handle("sync-prepare-folder", (_event, dir) => prepareFolder(dir));
  ipcMain.handle("sync-top-folders", (_event, root) => topFolderSizes(String(root || "")));
}

module.exports = {
  SHARED_SYNC_ROOT: ROOT,
  GUI,
  readEngineInfo,
  health,
  api,
  ensureEngine,
  stopEngine,
  engineStatus,
  startsAtLogin,
  setStartAtLogin,
  foreignSyncthing,
  compareVersions,
  defaultFolderPaths,
  prepareFolder,
  topFolderSizes,
  registerSyncEngineIpc,
};
