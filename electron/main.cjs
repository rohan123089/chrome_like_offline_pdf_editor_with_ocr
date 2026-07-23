const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { registerPdfFileAssociation, openWindowsDefaultAppsSettings } = require("./registerPdfAssociation.cjs");

let mainWindow = null;
let pendingOpenPath = null;
let rendererReady = false;

function isPdfPath(filePath) {
  return typeof filePath === "string" && /\.pdf$/i.test(filePath);
}

function sendOpenPdfPath(filePath) {
  if (!filePath || !isPdfPath(filePath)) return;
  if (mainWindow?.webContents && rendererReady) {
    mainWindow.webContents.send("open-pdf-path", filePath);
    return;
  }
  pendingOpenPath = filePath;
}

function createWindow() {
  const iconPath = fs.existsSync(path.join(__dirname, "icon.ico"))
    ? path.join(__dirname, "icon.ico")
    : path.join(__dirname, "..", "build", "icon.ico");
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 980,
    minWidth: 1100,
    minHeight: 760,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "..", "chrome_like_offline_pdf_editor.html"));

  mainWindow.on("closed", () => {
    mainWindow = null;
    rendererReady = false;
  });
}

function extractPdfArg(argv = []) {
  const candidate = [...argv].reverse().find((arg) => isPdfPath(arg) && !arg.includes("electron"));
  return candidate || null;
}

const singleLock = app.requestSingleInstanceLock();
if (!singleLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const filePath = extractPdfArg(argv);
    if (filePath) sendOpenPdfPath(filePath);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(() => {
  const fromArgv = extractPdfArg(process.argv);
  if (fromArgv && !pendingOpenPath) pendingOpenPath = fromArgv;
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("open-file", (event, filePath) => {
  event.preventDefault();
  if (!isPdfPath(filePath)) return;
  sendOpenPdfPath(filePath);
});

ipcMain.handle("renderer-ready", () => {
  rendererReady = true;
  if (pendingOpenPath) {
    const filePath = pendingOpenPath;
    pendingOpenPath = null;
    if (mainWindow?.webContents) mainWindow.webContents.send("open-pdf-path", filePath);
  }
  return true;
});

ipcMain.handle("read-pdf-file", async (_event, filePath) => {
  if (!isPdfPath(filePath)) throw new Error("Only .pdf files are supported.");
  const abs = path.resolve(filePath);
  const bytes = await fs.promises.readFile(abs);
  return { fileName: path.basename(abs), buffer: bytes };
});

ipcMain.handle("pick-pdf-file", async () => {
  const result = await dialog.showOpenDialog({
    title: "Open PDF",
    properties: ["openFile"],
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (result.canceled || !result.filePaths?.length) return null;
  return result.filePaths[0];
});

ipcMain.handle("register-as-default-pdf", async () => {
  const exePath = process.execPath;
  const result = registerPdfFileAssociation(exePath);
  openWindowsDefaultAppsSettings();
  return result;
});

ipcMain.handle("open-default-apps-settings", async () => {
  openWindowsDefaultAppsSettings();
  return true;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
