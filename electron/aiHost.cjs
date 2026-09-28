const { BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");

/**
 * Runs the built-in model (js/workers/aiWorker.js) in a hidden window with its own renderer
 * process. Loading a model can exhaust memory; if that happens only this window dies, not the
 * editor with the user's unsaved work. Job ids are renamed here so several editor windows can
 * share one host.
 */

let host = null;
let hostReady = null;
let nextHostId = 1;
const jobs = new Map(); // hostId -> { sender, id }
const byOwner = new Map(); // `${senderId}:${id}` -> hostId

function crashMessage(reason) {
  if (reason === "oom") {
    return "the computer ran out of memory while loading the built-in model. Close some programs and try again";
  }
  return `the built-in model stopped unexpectedly (${reason || "unknown"})`;
}

function failAll(message) {
  for (const [hostId, job] of jobs) {
    if (!job.sender.isDestroyed()) job.sender.send("ai-builtin-msg", { type: "error", id: job.id, message });
    jobs.delete(hostId);
  }
  byOwner.clear();
}

function disposeHost() {
  const win = host;
  host = null;
  hostReady = null;
  failAll("the built-in model was closed");
  if (win && !win.isDestroyed()) win.destroy();
}

function ensureHost(owner) {
  if (host && !host.isDestroyed()) return hostReady;
  host = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "aiHostPreload.cjs"),
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  const win = host;
  win.webContents.on("render-process-gone", (_event, details) => {
    failAll(crashMessage(details?.reason));
    if (host === win) {
      host = null;
      hostReady = null;
    }
    if (!win.isDestroyed()) win.destroy();
  });
  // The hidden window must not keep the app alive after the editor closes.
  const ownerWin = BrowserWindow.fromWebContents(owner);
  ownerWin?.once("closed", () => {
    const others = BrowserWindow.getAllWindows().filter((w) => w !== win && !w.isDestroyed());
    if (!others.length && host === win) disposeHost();
  });
  hostReady = win.loadFile(path.join(__dirname, "aiHost.html"));
  return hostReady;
}

function registerAiHost() {
  ipcMain.handle("ai-builtin-post", async (event, msg = {}) => {
    const sender = event.sender;
    const ownerKey = `${sender.id}:${msg.id}`;
    if (msg.type === "interrupt") {
      const hostId = byOwner.get(ownerKey);
      if (hostId && host && !host.isDestroyed()) host.webContents.send("ai-builtin-to-worker", { type: "interrupt", id: hostId });
      return true;
    }
    if (msg.type !== "generate") return false;
    await ensureHost(sender);
    const hostId = nextHostId++;
    jobs.set(hostId, { sender, id: msg.id });
    byOwner.set(ownerKey, hostId);
    host.webContents.send("ai-builtin-to-worker", { ...msg, id: hostId });
    return true;
  });

  ipcMain.on("ai-builtin-from-worker", (event, msg = {}) => {
    if (!host || event.sender !== host.webContents) return;
    if (msg.type === "fatal") {
      failAll(msg.message);
      disposeHost();
      return;
    }
    const job = jobs.get(msg.id);
    if (!job) return;
    if (msg.type === "done" || msg.type === "error") {
      jobs.delete(msg.id);
      byOwner.delete(`${job.sender.id}:${job.id}`);
    }
    if (!job.sender.isDestroyed()) job.sender.send("ai-builtin-msg", { ...msg, id: job.id });
  });

  ipcMain.handle("ai-builtin-dispose", () => {
    disposeHost();
    return true;
  });
}

module.exports = { registerAiHost, disposeHost };
