/**
 * The editor's side of the shared Syncthing engine (electron/syncEngine.cjs): where its bundled
 * syncthing.exe is, and restarting sync on launch if Rohan left it on.
 */
const fs = require("node:fs");
const path = require("node:path");
const { app, ipcMain } = require("electron");
const { registerSyncEngineIpc, ensureEngine, readEngineInfo, health } = require("./syncEngine.cjs");

function bundledSyncthing() {
  const dir = app.isPackaged ? path.join(process.resourcesPath, "syncthing") : path.join(__dirname, "..", "vendor", "syncthing");
  const exe = path.join(dir, "syncthing.exe");
  let version = "";
  try {
    version = fs.readFileSync(path.join(dir, "VERSION"), "utf8").trim();
  } catch {}
  return fs.existsSync(exe) && version ? { exe, version } : {};
}

const settingsPath = () => path.join(app.getPath("userData"), "sync.json");

function wanted() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), "utf8")).wanted === true;
  } catch {
    return false;
  }
}

function setWanted(value) {
  try {
    fs.writeFileSync(settingsPath(), JSON.stringify({ wanted: Boolean(value) }));
  } catch {}
}

function registerSyncHost() {
  registerSyncEngineIpc(ipcMain, { getBundled: bundledSyncthing, startedBy: "editor", onChange: setWanted });
}

/** Call once the app is ready. Starts the engine only if sync was on when the editor last ran. */
async function startSyncIfWanted() {
  if (process.platform !== "win32" || !wanted()) return;
  const info = readEngineInfo();
  if (info && (await health(info.gui))) return;
  const bundled = bundledSyncthing();
  const result = await ensureEngine({ bundledExe: bundled.exe, version: bundled.version, startedBy: "editor" }).catch(() => null);
  if (result && !result.ok) console.warn("Sync didn't start:", result.message);
}

module.exports = { registerSyncHost, startSyncIfWanted, bundledSyncthing };
