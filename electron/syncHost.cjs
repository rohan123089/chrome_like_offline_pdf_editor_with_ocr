/**
 * The editor's side of the shared Syncthing engine (electron/syncEngine.cjs): where its bundled
 * syncthing.exe is, and restarting sync on launch if Rohan left it on.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { app, ipcMain } = require("electron");
const { registerSyncEngineIpc, ensureEngine, readEngineInfo, health, api: syncApi } = require("./syncEngine.cjs");
const { writeDeviceRecord, readDeviceRecords, mergeSyncthingDevices, findConflicts, shortId } = require("./deviceRegistry.cjs");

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

let vaultRootsGetter = () => [];

function primaryVaultRoots() {
  try {
    return (vaultRootsGetter() || []).filter((p) => typeof p === "string" && p.trim());
  } catch {
    return [];
  }
}

async function listDevicesAndAnnounce() {
  const roots = primaryVaultRoots();
  let syncthingDevices = [];
  let connections = {};
  let myId = "";
  try {
    const info = readEngineInfo();
    if (info && (await health(info.gui))) {
      const status = await syncApi("GET", "/rest/system/status", undefined, info);
      myId = String(status?.myID || "");
      syncthingDevices = await syncApi("GET", "/rest/config/devices", undefined, info).catch(() => []);
      const connRes = await syncApi("GET", "/rest/system/connections", undefined, info).catch(() => ({}));
      connections = connRes?.connections || {};
    }
  } catch {}

  const selfShort = myId ? shortId(myId) : shortId(os.hostname());
  const selfRec = {
    id: `kula:${selfShort}`,
    name: os.hostname() || "Desktop",
    kind: "desktop",
    app: "kula",
    platform: process.platform,
    lastSeen: new Date().toISOString(),
    channels: myId ? ["syncthing"] : [],
    syncthingId: myId || undefined,
  };
  const allRecords = [];
  const seenIds = new Set();
  for (const root of roots) {
    if (myId) writeDeviceRecord(root, selfRec);
    for (const r of readDeviceRecords(root)) {
      if (seenIds.has(r.id)) continue;
      seenIds.add(r.id);
      allRecords.push(r);
    }
  }
  if (myId && !seenIds.has(selfRec.id)) allRecords.push(selfRec);
  return mergeSyncthingDevices(allRecords, syncthingDevices, connections, myId);
}

function listVaultConflicts() {
  const roots = primaryVaultRoots();
  const out = [];
  for (const root of roots) {
    out.push(...findConflicts(root));
  }
  return out;
}

function registerSyncHost({ getVaultRoots } = {}) {
  if (typeof getVaultRoots === "function") vaultRootsGetter = getVaultRoots;
  registerSyncEngineIpc(ipcMain, { getBundled: bundledSyncthing, startedBy: "editor", onChange: setWanted });
  ipcMain.handle("devices-list", () => listDevicesAndAnnounce());
  ipcMain.handle("conflicts-list", () => listVaultConflicts());
}

/** Call once the app is ready. Starts the engine only if sync was on when the editor last ran. */
async function startSyncIfWanted() {
  if (process.platform !== "win32" || !wanted()) return;
  const info = readEngineInfo();
  if (info && (await health(info.gui))) {
    void listDevicesAndAnnounce().catch(() => {});
    return;
  }
  const bundled = bundledSyncthing();
  const result = await ensureEngine({ bundledExe: bundled.exe, version: bundled.version, startedBy: "editor" }).catch(() => null);
  if (result && !result.ok) console.warn("Sync didn't start:", result.message);
  else void listDevicesAndAnnounce().catch(() => {});
}

module.exports = { registerSyncHost, startSyncIfWanted, bundledSyncthing };
