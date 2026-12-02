const { BrowserWindow, ipcMain } = require("electron");

// The editor's own top bar is the title bar; Windows draws min/max/close over its right end.
// Height must match `body.wco #toolbar` in chrome_like_offline_pdf_editor.html.
const BAR_HEIGHT = 48;
const LIGHT = { color: "#f5ead8", symbolColor: "#201e1d" };
const DARK = { color: "#2e2b25", symbolColor: "#f5ead8" };
const HEX = /^#[0-9a-f]{6}$/i;

function supportsOverlay() {
  return process.platform === "win32" || process.platform === "linux";
}

/** BrowserWindow options for a window whose title bar is the page's top bar. */
function windowChromeOptions({ dark = false } = {}) {
  if (process.platform === "darwin") {
    return {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 12, y: 14 },
    };
  }
  if (!supportsOverlay()) return {};
  return { titleBarStyle: "hidden", titleBarOverlay: { ...(dark ? DARK : LIGHT), height: BAR_HEIGHT } };
}

/**
 * Hide the native menu bar but keep the application menu attached, so its accelerators
 * (reload, dev tools, full screen, close window) still work.
 */
function applyWindowChrome(win) {
  win.setMenuBarVisibility(false);
}

function registerWindowChrome() {
  // Script-driven window drag: a fallback for when CSS drag regions don't take (see js/topBar.js).
  const drags = new WeakMap();
  ipcMain.on("window-drag", (event, msg) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    if (msg?.type === "start") {
      if (win.isMaximized() || win.isFullScreen()) return;
      const [x, y] = win.getPosition();
      drags.set(win, { x, y });
    } else if (msg?.type === "move") {
      const from = drags.get(win);
      if (!from) return;
      const dx = Number(msg.dx);
      const dy = Number(msg.dy);
      if (Number.isFinite(dx) && Number.isFinite(dy)) win.setPosition(Math.round(from.x + dx), Math.round(from.y + dy));
    } else if (msg?.type === "end") {
      drags.delete(win);
    } else if (msg?.type === "toggleMaximize") {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    }
  });
  ipcMain.handle("window-chrome-colors", (event, colors) => {
    const color = String(colors?.color || "");
    const symbolColor = String(colors?.symbolColor || "");
    if (!HEX.test(color) || !HEX.test(symbolColor)) return false;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || !supportsOverlay()) return false;
    try {
      win.setTitleBarOverlay({ color, symbolColor, height: BAR_HEIGHT });
      return true;
    } catch {
      return false;
    }
  });
}

module.exports = { windowChromeOptions, applyWindowChrome, registerWindowChrome, BAR_HEIGHT };
