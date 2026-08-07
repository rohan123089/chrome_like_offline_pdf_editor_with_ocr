const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { URL } = require("node:url");
const { registerPdfFileAssociation, openWindowsDefaultAppsSettings } = require("./registerPdfAssociation.cjs");

let mainWindow = null;
let pendingOpenPath = null;
let rendererReady = false;
let dirtyCloseResolver = null;

function isOpenableDocPath(filePath) {
  return typeof filePath === "string" && /\.(pdf|html?)$/i.test(filePath);
}

function isPdfPath(filePath) {
  return typeof filePath === "string" && /\.pdf$/i.test(filePath);
}

function isHtmlPath(filePath) {
  return typeof filePath === "string" && /\.html?$/i.test(filePath);
}

function sendOpenPdfPath(filePath) {
  if (!filePath || !isOpenableDocPath(filePath)) return;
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
    minWidth: 900,
    minHeight: 600,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "..", "chrome_like_offline_pdf_editor.html"));

  // Lock Chromium page zoom so Ctrl+wheel / pinch never scales the whole app chrome.
  mainWindow.webContents.on("did-finish-load", () => {
    try {
      mainWindow.webContents.setZoomFactor(1);
      mainWindow.webContents.setVisualZoomLevelLimits(1, 1);
    } catch {
      /* older Electron */
    }
  });
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (!(input.control || input.meta)) return;
    if (input.type !== "keyDown") return;
    const k = String(input.key || "");
    if (k === "+" || k === "=" || k === "-" || k === "_" || k === "Add" || k === "Subtract") {
      event.preventDefault();
    }
  });

  mainWindow.on("close", (event) => {
    if (!rendererReady || dirtyCloseResolver) return;
    event.preventDefault();
    const askId = `dirty-${Date.now()}`;
    dirtyCloseResolver = null;
    const resultPromise = new Promise((resolve) => {
      dirtyCloseResolver = resolve;
    });
    mainWindow.webContents.send("confirm-close-if-dirty", askId);
    resultPromise.then((allow) => {
      dirtyCloseResolver = null;
      if (allow) {
        mainWindow.destroy();
      }
    });
    // If renderer never answers, allow close after timeout
    setTimeout(() => {
      if (dirtyCloseResolver) {
        dirtyCloseResolver(true);
      }
    }, 4000);
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
    rendererReady = false;
  });
}

function extractPdfArg(argv = []) {
  const candidate = [...argv].reverse().find((arg) => isOpenableDocPath(arg) && !arg.includes("electron"));
  return candidate || null;
}

function startGoogleOAuthLoopback({ clientId, scope, interactive = true }) {
  return new Promise((resolve, reject) => {
    if (!clientId) {
      reject(new Error("googleClientId is not configured."));
      return;
    }
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        if (reqUrl.pathname === "/oauth/callback") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(`<!doctype html><html><body style="font-family:system-ui;padding:24px">
            <p>Finishing Google sign-in…</p>
            <script>
              (function () {
                var hash = location.hash ? location.hash.slice(1) : "";
                var params = new URLSearchParams(hash);
                var q = new URLSearchParams(location.search);
                var access_token = params.get("access_token") || q.get("access_token");
                var expires_in = params.get("expires_in") || q.get("expires_in") || "3600";
                var error = params.get("error") || q.get("error");
                var target = "/oauth/done?" + (error
                  ? ("error=" + encodeURIComponent(error))
                  : ("access_token=" + encodeURIComponent(access_token || "") + "&expires_in=" + encodeURIComponent(expires_in)));
                location.replace(target);
              })();
            </script>
          </body></html>`);
          return;
        }
        if (reqUrl.pathname === "/oauth/done") {
          const access_token = reqUrl.searchParams.get("access_token");
          const expires_in = reqUrl.searchParams.get("expires_in") || "3600";
          const error = reqUrl.searchParams.get("error");
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          if (error || !access_token) {
            res.end(`<!doctype html><html><body style="font-family:system-ui;padding:24px"><p>Sign-in failed. You can close this tab.</p></body></html>`);
            cleanup();
            reject(new Error(error || "Google Drive authorization returned no access token."));
            return;
          }
          res.end(`<!doctype html><html><body style="font-family:system-ui;padding:24px"><p>Signed in. You can close this tab and return to Offline PDF Editor.</p></body></html>`);
          cleanup();
          resolve({ access_token, expires_in, scope });
          return;
        }
        res.writeHead(404);
        res.end("Not found");
      } catch (err) {
        cleanup();
        reject(err);
      }
    });

    let settled = false;
    function cleanup() {
      if (settled) return;
      settled = true;
      try {
        server.close();
      } catch {
        /* ignore */
      }
    }

    const onListening = () => {
      const { port } = server.address();
      const redirectUri = `http://127.0.0.1:${port}/oauth/callback`;
      const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      auth.searchParams.set("client_id", clientId);
      auth.searchParams.set("redirect_uri", redirectUri);
      auth.searchParams.set("response_type", "token");
      auth.searchParams.set("scope", scope);
      auth.searchParams.set("include_granted_scopes", "true");
      // Silent renew when possible; full consent only for interactive Connect.
      auth.searchParams.set("prompt", interactive ? "consent" : "none");
      shell.openExternal(auth.toString()).catch((err) => {
        cleanup();
        reject(err);
      });
    };

    server.once("error", (err) => {
      if (err?.code === "EADDRINUSE") {
        server.listen(0, "127.0.0.1", onListening);
        return;
      }
      cleanup();
      reject(err);
    });

    server.listen(17345, "127.0.0.1", onListening);

    setTimeout(() => {
      if (!settled) {
        cleanup();
        reject(new Error("Google Drive sign-in timed out."));
      }
    }, 5 * 60 * 1000);
  });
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
  if (!isOpenableDocPath(filePath)) return;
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
  if (!isOpenableDocPath(filePath)) throw new Error("Only PDF or HTML files are supported.");
  const abs = path.resolve(filePath);
  const bytes = await fs.promises.readFile(abs);
  const fileName = path.basename(abs);
  return {
    fileName,
    buffer: bytes,
    kind: isHtmlPath(abs) ? "html" : "pdf",
  };
});

ipcMain.handle("pick-pdf-file", async () => {
  const result = await dialog.showOpenDialog({
    title: "Open document",
    properties: ["openFile"],
    filters: [
      { name: "PDF or HTML", extensions: ["pdf", "html", "htm"] },
      { name: "PDF", extensions: ["pdf"] },
      { name: "HTML", extensions: ["html", "htm"] },
    ],
  });
  if (result.canceled || !result.filePaths?.length) return null;
  return result.filePaths[0];
});

ipcMain.handle("save-pdf-file", async (_event, { defaultPath, buffer } = {}) => {
  const result = await dialog.showSaveDialog({
    title: "Save annotated PDF",
    defaultPath: defaultPath || "annotated.pdf",
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (result.canceled || !result.filePath) return null;
  const data = Buffer.from(buffer);
  await fs.promises.writeFile(result.filePath, data);
  return result.filePath;
});

ipcMain.handle("register-as-default-pdf", async () => {
  // Prefer packaged Offline PDF Editor.exe (not electron.exe from npm start).
  const preferred = app.isPackaged
    ? process.execPath
    : path.join(__dirname, "..", "dist", "win-unpacked", "Offline PDF Editor.exe");
  const result = registerPdfFileAssociation(preferred);
  if (result?.ok) openWindowsDefaultAppsSettings();
  return result;
});

ipcMain.handle("open-default-apps-settings", async () => {
  openWindowsDefaultAppsSettings();
  return true;
});

ipcMain.handle("start-google-oauth", async (_event, { clientId, scope, interactive } = {}) => {
  return startGoogleOAuthLoopback({
    clientId,
    scope:
      scope ||
      "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email",
    interactive: interactive !== false,
  });
});

ipcMain.handle("confirm-close-answer", (_event, allow) => {
  if (typeof dirtyCloseResolver === "function") {
    dirtyCloseResolver(Boolean(allow));
  }
  return true;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
