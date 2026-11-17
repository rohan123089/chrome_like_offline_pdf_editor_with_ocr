/**
 * Print a note's printable HTML (js/core/printLayout.js) for real: Chromium's own PDF output
 * (vector text you can select and search) or the system print dialog. The page loads in a
 * hidden window with scripts off; the page size and margins come from its CSS @page rule.
 */

const { BrowserWindow, dialog, ipcMain } = require("electron");
const fs = require("node:fs");

const MAX_HTML = 20 * 1024 * 1024;

const FOOTER = `<div style="width:100%;font-size:8px;font-family:Arial,sans-serif;color:rgb(110,110,116);text-align:center;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`;

async function loadHidden(html) {
  if (typeof html !== "string" || !html || html.length > MAX_HTML) throw new Error("Nothing to print.");
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  // Links in the page never navigate this window anywhere.
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  await win.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, "utf8").toString("base64")}`);
  // Give web fonts and images a moment to settle.
  await new Promise((r) => setTimeout(r, 150));
  return win;
}

/** @returns {Promise<Uint8Array>} */
async function printHtmlToPdf({ html, pageNumbers = true } = {}) {
  const win = await loadHidden(html);
  try {
    const data = await win.webContents.printToPDF({
      preferCSSPageSize: true,
      printBackground: true,
      displayHeaderFooter: Boolean(pageNumbers),
      headerTemplate: "<div></div>",
      footerTemplate: FOOTER,
      generateDocumentOutline: true,
    });
    return new Uint8Array(data);
  } finally {
    win.destroy();
  }
}

/** Opens the system print dialog. @returns {Promise<{ ok: boolean, reason?: string }>} */
async function printHtml({ html } = {}) {
  const win = await loadHidden(html);
  return new Promise((resolve) => {
    win.webContents.print({ silent: false, printBackground: true }, (ok, reason) => {
      win.destroy();
      resolve({ ok: Boolean(ok), reason: ok ? "" : String(reason || "") });
    });
  });
}

function registerNotePrint() {
  ipcMain.handle("note-print-pdf", async (_event, payload = {}) => {
    try {
      return { ok: true, bytes: await printHtmlToPdf(payload) };
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
  // Save an exported note (Word, Markdown, text, HTML) where the user picks; nothing else.
  const KINDS = { docx: "Word document", md: "Markdown", txt: "Text", html: "Web page" };
  ipcMain.handle("save-export-file", async (_event, { defaultPath = "", bytes, ext = "" } = {}) => {
    try {
      const kind = String(ext).toLowerCase();
      if (!KINDS[kind]) throw new Error("That file type can't be exported here.");
      if (!bytes || !(bytes.length || bytes.byteLength)) throw new Error("Nothing to save.");
      const res = await dialog.showSaveDialog({ title: `Save ${KINDS[kind]}`, defaultPath: defaultPath || `document.${kind}`, filters: [{ name: KINDS[kind], extensions: [kind] }] });
      if (res.canceled || !res.filePath) return { ok: true, path: null };
      const target = res.filePath.toLowerCase().endsWith(`.${kind}`) ? res.filePath : `${res.filePath}.${kind}`;
      await fs.promises.writeFile(target, Buffer.from(bytes));
      return { ok: true, path: target };
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
  ipcMain.handle("note-print", async (_event, payload = {}) => {
    try {
      return await printHtml(payload);
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
}

module.exports = { registerNotePrint, printHtmlToPdf };
