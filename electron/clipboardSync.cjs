/**
 * Wires the always-on clipboard channel into Electron: watches this machine's clipboard
 * from app start (not only while the Clipboard screen is open), publishes copies, and
 * applies the other device's copies to the live clipboard when auto-apply is on.
 * Works the same on Windows and macOS.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { BrowserWindow } = require("electron");
const { createClipChannel, createRing } = require("./clipChannel.cjs");

function registerClipboardSync({ app, ipcMain, clipboardHost, getCreds, onCards = () => {} }) {
  const dir = path.join(app.getPath("userData"), "clipboard-channel");
  const prefsFile = path.join(dir, "prefs.json");
  fs.mkdirSync(dir, { recursive: true });
  let prefs = { enabled: true, autoApply: true };
  try {
    prefs = { ...prefs, ...JSON.parse(fs.readFileSync(prefsFile, "utf8")) };
  } catch {
    /* defaults */
  }
  const savePrefs = () => fs.writeFileSync(prefsFile, JSON.stringify(prefs));

  const ring = createRing(dir);
  let status = "off";
  let detail = "";
  const device = (os.hostname() || "computer").replace(/\.local$/i, "").slice(0, 40);

  function broadcast(channel, payload) {
    for (const win of BrowserWindow.getAllWindows()) {
      try {
        win.webContents.send(channel, payload);
      } catch {
        /* closed */
      }
    }
  }
  const pushState = () => broadcast("clipsync-changed", { status, detail });

  const channel = createClipChannel({
    ring,
    device,
    getCreds: async () => {
      try {
        return await getCreds();
      } catch {
        return null; // not paired / no relay yet: channel keeps retrying quietly
      }
    },
    onChange: pushState,
    onCards,
    onStatus: (s, d) => {
      if (s === "live") onCards(); // fetch whatever was missed while offline
      status = s;
      detail = d || "";
      pushState();
    },
    onRemote: (item, bytes) => {
      if (!prefs.autoApply) return;
      try {
        if (item.kind === "image" && bytes) clipboardHost.applyRemote({ kind: "image", bytes });
        else if (item.kind === "text") clipboardHost.applyRemote({ kind: "text", text: item.text });
      } catch {
        /* clipboard briefly locked */
      }
    },
  });

  clipboardHost.onLocalCopy((p) => {
    if (!prefs.enabled) return;
    if (p.kind === "image") {
      void channel.publish({ kind: "image", bytes: p.buffer, mime: p.mime, w: p.w, h: p.h, hash: p.hash, t: p.t });
    } else {
      void channel.publish({ kind: "text", text: p.text, t: p.t });
    }
  });

  function start() {
    if (!prefs.enabled) return;
    clipboardHost.startWatch();
    channel.start();
  }
  function stop() {
    channel.stop();
    clipboardHost.stopWatch();
  }
  app.whenReady().then(start);
  app.on("before-quit", () => channel.stop());

  function view(it) {
    const out = { ...it };
    if (it.kind === "image") {
      const buf = ring.readBlob(it.blobId);
      if (buf) out.bytes = buf.toString("base64");
    }
    return out;
  }

  ipcMain.handle("clipsync-state", () => ({
    status,
    detail,
    device,
    enabled: prefs.enabled,
    autoApply: prefs.autoApply,
    items: ring.list().map(view),
  }));
  ipcMain.handle("clipsync-set", (_e, patch = {}) => {
    const wasEnabled = prefs.enabled;
    if (typeof patch.autoApply === "boolean") prefs.autoApply = patch.autoApply;
    if (typeof patch.enabled === "boolean") prefs.enabled = patch.enabled;
    savePrefs();
    if (prefs.enabled && !wasEnabled) start();
    if (!prefs.enabled && wasEnabled) stop();
    pushState();
    return { enabled: prefs.enabled, autoApply: prefs.autoApply };
  });
  ipcMain.handle("clipsync-reconnect", () => {
    channel.reconnect();
    return { ok: true };
  });
  ipcMain.handle("clipsync-remove", (_e, { id } = {}) => {
    channel.remove(String(id || ""));
    pushState();
    return { ok: true };
  });
  ipcMain.handle("clipsync-keep", (_e, { id, kept } = {}) => {
    ring.setKept(String(id || ""), kept !== false);
    pushState();
    return { ok: true };
  });
  /** Put a ring item back on this machine's clipboard (tap-to-copy). */
  ipcMain.handle("clipsync-copy", (_e, { id } = {}) => {
    const it = ring.get(String(id || ""));
    if (!it) return { ok: false };
    if (it.kind === "image") {
      const buf = ring.readBlob(it.blobId);
      if (!buf) return { ok: false, missing: true };
      return { ok: clipboardHost.applyRemote({ kind: "image", bytes: buf }) };
    }
    return { ok: clipboardHost.applyRemote({ kind: "text", text: it.text }) };
  });

  return { channel, ring, start, stop };
}

module.exports = { registerClipboardSync };
