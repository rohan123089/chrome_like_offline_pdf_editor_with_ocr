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
