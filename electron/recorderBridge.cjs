/**
 * The recorder runs in the main window; pop-out note windows reach it through main:
 * - `recorder-request`: a note window asks to start a recording anchored to its note, or to stop.
 * - `recorder-state`: the main window's recorder phase, rebroadcast to every note window.
 * - `recorder-note-command`: the main window asks whichever note window shows `notePath` to insert
 *   the recording link or hand over its text (typed-note snapshots). Resolves null when no window
 *   has that note open.
 */
const path = require("node:path");
const { app, ipcMain } = require("electron");

const NOTE_REPLY_MS = 3000;
const COMMANDS = new Set(["insert-link", "snapshot"]);

function notePathOf(p) {
  return typeof p === "string" && /\.(md|markdown)$/i.test(p) && path.isAbsolute(p) ? path.resolve(p) : "";
}

function sanitizeState(state) {
  const s = state && typeof state === "object" ? state : {};
  return {
    phase: String(s.phase || "idle").slice(0, 20),
    elapsed: Math.max(0, Number(s.elapsed) || 0),
    anchorPath: notePathOf(s.anchorPath),
    transcriptName: String(s.transcriptName || "").slice(0, 260),
    message: String(s.message || "").slice(0, 400),
  };
}

/**
 * @param {{ getMainWindow: () => import("electron").BrowserWindow|null,
 *   getNoteWindows: () => import("electron").BrowserWindow[] }} opts
 */
function registerRecorderBridge({ getMainWindow, getNoteWindows }) {
  // Ctrl+Shift+R is the default menu's Force Reload, which would throw away a running recording;
  // in every window it becomes the recorder shortcut instead.
  app.on("browser-window-created", (_event, win) => {
    win.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || !(input.control || input.meta) || !input.shift || input.alt) return;
      if (String(input.key || "").toLowerCase() !== "r") return;
      event.preventDefault();
      if (!input.isAutoRepeat) win.webContents.send("recorder-hotkey");
    });
  });

  let lastState = sanitizeState(null);
  let seq = 0;
  /** reqId -> { resolve, timer, left } */
  const pending = new Map();

  const alive = (w) => w && !w.isDestroyed();
  const fromMain = (event) => {
    const win = getMainWindow();
    return alive(win) && event.sender === win.webContents;
  };

  ipcMain.handle("recorder-request", (_event, payload = {}) => {
    const win = getMainWindow();
    if (!alive(win)) return { ok: false, error: "Open the main window to record." };
    win.webContents.send("recorder-request", { notePath: notePathOf(payload.notePath), stop: Boolean(payload.stop) });
    return { ok: true };
  });

  ipcMain.handle("recorder-state", (event, state) => {
    if (!fromMain(event)) return false;
    lastState = sanitizeState(state);
    for (const w of getNoteWindows()) if (alive(w)) w.webContents.send("recorder-state", lastState);
    return true;
  });

  ipcMain.handle("recorder-state-get", () => lastState);

  ipcMain.handle("recorder-note-command", (event, payload = {}) => {
    if (!fromMain(event)) return null;
    const notePath = notePathOf(payload.notePath);
    const kind = String(payload.kind || "");
    if (!notePath || !COMMANDS.has(kind)) return null;
    const wins = getNoteWindows().filter(alive);
    if (!wins.length) return null;
    const reqId = ++seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(reqId);
        resolve(null);
      }, NOTE_REPLY_MS);
      pending.set(reqId, { resolve, timer, left: wins.length });
      const text = typeof payload.text === "string" ? payload.text.slice(0, 2000) : "";
      for (const w of wins) w.webContents.send("recorder-note-command", { reqId, notePath, kind, text });
    });
  });

  ipcMain.handle("recorder-note-reply", (_event, { reqId, handled, result } = {}) => {
    const p = pending.get(reqId);
    if (!p) return false;
    if (handled) {
      clearTimeout(p.timer);
      pending.delete(reqId);
      p.resolve(result ?? { ok: true });
    } else if (--p.left <= 0) {
      clearTimeout(p.timer);
      pending.delete(reqId);
      p.resolve(null);
    }
    return true;
  });
}

module.exports = { registerRecorderBridge, sanitizeState };
