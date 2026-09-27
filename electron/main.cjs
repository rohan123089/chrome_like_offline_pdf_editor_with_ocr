const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { URL } = require("node:url");
const { registerPdfFileAssociation, openWindowsDefaultAppsSettings } = require("./registerPdfAssociation.cjs");

const APP_ID = "com.rohanw.chromepdfeditor";
const APP_TITLE = "Offline PDF Editor";

// Must run before ready — otherwise Windows taskbar / Jump Lists show "Electron".
app.setName(APP_TITLE);
if (process.platform === "win32") {
  app.setAppUserModelId(APP_ID);
}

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
    title: APP_TITLE,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.setTitle(APP_TITLE);

  mainWindow.loadFile(path.join(__dirname, "..", "chrome_like_offline_pdf_editor.html"));

  // Lock Chromium page zoom so Ctrl+wheel / pinch never scales the whole app chrome.
  mainWindow.webContents.on("did-finish-load", () => {
    try {
      mainWindow.webContents.setZoomFactor(1);
      mainWindow.webContents.setVisualZoomLevelLimits(1, 1);
    } catch {
      /* older Electron */
    }
    // #region agent log
    try {
      const line = `${JSON.stringify({
        sessionId: "57557a",
        runId: "post-fix",
        hypothesisId: "boot",
        location: "electron/main.cjs:did-finish-load",
        message: "Electron window loaded (logging alive)",
        data: { pid: process.pid },
        timestamp: Date.now(),
      })}\n`;
      for (const file of [
        path.join(__dirname, "..", "..", ".cursor", "debug-57557a.log"),
        path.join(__dirname, "..", "..", "debug-57557a.log"),
        path.join(__dirname, "..", "debug-57557a.log"),
      ]) {
        try {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.appendFileSync(file, line, "utf8");
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    // #endregion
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

function startGoogleOAuthLoopback({ clientId, scope, interactive = true, forceConsent = false }) {
  return new Promise((resolve, reject) => {
    if (!clientId) {
      reject(new Error("googleClientId is not configured."));
      return;
    }
    // Implicit OAuth cannot silently refresh without opening a browser. Callers that
    // need a token on boot must not request interactive:false via openExternal.
    if (!interactive) {
      reject(new Error("Silent Google token renew is unavailable. Click Connect Google Drive to sign in again."));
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
      // First Connect uses consent; later reconnects reuse the granted session.
      if (forceConsent) auth.searchParams.set("prompt", "consent");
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

ipcMain.handle("write-pdf-file", async (_event, { filePath, buffer } = {}) => {
  if (!filePath || typeof filePath !== "string") throw new Error("Missing file path.");
  const abs = path.resolve(filePath);
  if (!/\.pdf$/i.test(abs)) throw new Error("Can only overwrite PDF files.");
  const data = Buffer.from(buffer);
  await fs.promises.writeFile(abs, data);
  return abs;
});

ipcMain.handle("save-pdf-file", async (_event, { defaultPath, buffer, filePath } = {}) => {
  // Prefer in-place overwrite when a known path is provided.
  if (filePath && typeof filePath === "string" && /\.pdf$/i.test(filePath)) {
    const abs = path.resolve(filePath);
    const data = Buffer.from(buffer);
    await fs.promises.writeFile(abs, data);
    return abs;
  }
  const result = await dialog.showSaveDialog({
    title: "Save annotated PDF",
    defaultPath: defaultPath || "document.pdf",
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (result.canceled || !result.filePath) return null;
  const data = Buffer.from(buffer);
  await fs.promises.writeFile(result.filePath, data);
  return result.filePath;
});

ipcMain.handle("register-as-default-pdf", async () => {
  // Prefer packaged Offline PDF Editor.exe (not electron.exe from npm start).
  const runningBareElectron =
    !app.isPackaged && /electron\.exe$/i.test(process.execPath || "");
  const preferred = app.isPackaged
    ? process.execPath
    : path.join(__dirname, "..", "dist", "win-unpacked", "Offline PDF Editor.exe");

  // Never hand bare electron.exe to the registrar as a preferred target.
  if (runningBareElectron && /electron\.exe$/i.test(preferred || "")) {
    return {
      ok: false,
      needsBuild: true,
      usingElectron: true,
      wouldUseBareElectron: true,
      message:
        "Default PDF only works with the built Offline PDF Editor.exe — not bare electron.exe. Run “npm run dist:dir”, then launch with Open PDF Editor.bat, then More → Set as Default PDF again.",
    };
  }

  const result = registerPdfFileAssociation(preferred);
  if (result?.ok) {
    openWindowsDefaultAppsSettings();
    if (runningBareElectron) {
      return {
        ...result,
        warnBareElectron: true,
        usingElectron: true,
        message:
          `${result.message} You are still on the Electron fallback (npm start) — reopen Offline PDF Editor via Open PDF Editor.bat so the default sticks with the packaged exe.`,
      };
    }
    return result;
  }
  // Running via electron.exe / no build: explain clearly why it did not stick.
  return {
    ok: false,
    needsBuild: true,
    usingElectron: runningBareElectron,
    wouldUseBareElectron: runningBareElectron,
    message:
      result?.message ||
      (runningBareElectron
        ? "Default PDF only works with the built Offline PDF Editor.exe — not the Electron fallback. Run “npm run dist:dir” (or Install Desktop App), reopen Offline PDF Editor via Open PDF Editor.bat, then try Set as Default PDF again."
        : "Could not register as the default PDF app."),
  };
});

ipcMain.handle("open-default-apps-settings", async () => {
  openWindowsDefaultAppsSettings();
  return true;
});

ipcMain.handle("start-google-oauth", async (_event, { clientId, scope, interactive, forceConsent } = {}) => {
  return startGoogleOAuthLoopback({
    clientId,
    scope:
      scope ||
      "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email",
    interactive: interactive !== false,
    forceConsent: Boolean(forceConsent),
  });
});

ipcMain.handle("confirm-close-answer", (_event, allow) => {
  if (typeof dirtyCloseResolver === "function") {
    dirtyCloseResolver(Boolean(allow));
  }
  return true;
});

/** Debug-session NDJSON logger (session 57557a). */
ipcMain.handle("agent-debug-log", (_event, payload) => {
  try {
    const line = `${JSON.stringify(payload && typeof payload === "object" ? payload : { payload })}\n`;
    const targets = [
      path.join(__dirname, "..", "..", ".cursor", "debug-57557a.log"),
      path.join(__dirname, "..", "..", "debug-57557a.log"),
      path.join(__dirname, "..", "debug-57557a.log"),
    ];
    for (const file of targets) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, line, "utf8");
      } catch {
        /* ignore per-path failures */
      }
    }
  } catch {
    /* ignore */
  }
  return true;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
