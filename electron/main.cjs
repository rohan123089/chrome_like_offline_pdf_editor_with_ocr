const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { URL } = require("node:url");
const { registerPdfFileAssociation, openWindowsDefaultAppsSettings } = require("./registerPdfAssociation.cjs");
const { registerAiBridge } = require("./aiBridge.cjs");
const { registerAiModelScheme, registerAiModels } = require("./aiModels.cjs");
const { registerAiHost } = require("./aiHost.cjs");

registerAiModelScheme();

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
        sessionId: "0c8a90",
        runId: "post-fix",
        hypothesisId: "boot",
        location: "electron/main.cjs:did-finish-load",
        message: "Electron window loaded (logging alive)",
        data: { pid: process.pid },
        timestamp: Date.now(),
      })}\n`;
      for (const file of [
        path.join(__dirname, "..", "..", ".cursor", "debug-0c8a90.log"),
        path.join(__dirname, "..", "..", "debug-0c8a90.log"),
        path.join(__dirname, "..", "debug-0c8a90.log"),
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

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

function googleAuthStorePath() {
  return path.join(app.getPath("userData"), "google-drive-auth.json");
}

function readGoogleRefreshToken(clientId) {
  try {
    const data = JSON.parse(fs.readFileSync(googleAuthStorePath(), "utf8"));
    if (!data?.refreshToken || data.clientId !== clientId) return null;
    const buf = Buffer.from(data.refreshToken, "base64");
    return data.encrypted ? safeStorage.decryptString(buf) : buf.toString("utf8");
  } catch {
    return null;
  }
}

function writeGoogleRefreshToken(clientId, refreshToken) {
  const encrypted = safeStorage.isEncryptionAvailable();
  const payload = encrypted ? safeStorage.encryptString(refreshToken) : Buffer.from(refreshToken, "utf8");
  const file = googleAuthStorePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ clientId, encrypted, refreshToken: payload.toString("base64") }),
    { encoding: "utf8", mode: 0o600 },
  );
}

function clearGoogleRefreshToken() {
  try {
    fs.rmSync(googleAuthStorePath(), { force: true });
  } catch {
    /* ignore */
  }
}

async function postGoogleToken(params) {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const err = new Error(data.error_description || data.error || `Google token request failed (${res.status}).`);
    err.code = data.error || "";
    throw err;
  }
  return data;
}

function base64Url(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * With a client secret: authorization-code + PKCE, which yields a refresh token so
 * later renewals are silent. Without one: implicit flow (1h token, no silent renew).
 */
async function getGoogleAccessToken({ clientId, clientSecret, scope, interactive = true, forceConsent = false }) {
  if (!clientId) throw new Error("googleClientId is not configured.");
  const refreshToken = clientSecret ? readGoogleRefreshToken(clientId) : null;
  if (refreshToken && !forceConsent) {
    try {
      const data = await postGoogleToken({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      });
      return { access_token: data.access_token, expires_in: data.expires_in || 3600, scope: data.scope || scope };
    } catch (err) {
      // invalid_grant = revoked, expired (7-day limit while the consent screen is in Testing), or password change.
      if (err.code === "invalid_grant") clearGoogleRefreshToken();
      else if (!interactive) throw err;
    }
  }
  if (!interactive) {
    throw new Error(
      clientSecret
        ? "Google Drive sign-in expired. Click Connect Google Drive to sign in again."
        : "Google Drive access expired. Add your OAuth Client secret in Account so the app can stay signed in, then click Connect Google Drive.",
    );
  }
  return startGoogleOAuthLoopback({ clientId, clientSecret, scope, forceConsent });
}

function startGoogleOAuthLoopback({ clientId, clientSecret, scope, forceConsent = false }) {
  return new Promise((resolve, reject) => {
    const useCodeFlow = Boolean(clientSecret);
    const codeVerifier = base64Url(crypto.randomBytes(32));
    const oauthState = base64Url(crypto.randomBytes(16));
    let redirectUri = "";
    let codeReceived = false;

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        if (reqUrl.pathname === "/oauth/callback" && useCodeFlow) {
          const code = reqUrl.searchParams.get("code");
          const error = reqUrl.searchParams.get("error");
          if ((!code && !error) || codeReceived) {
            res.writeHead(404);
            res.end("Not found");
            return;
          }
          codeReceived = true;
          const finish = (outcome, message) => {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end(`<!doctype html><html><body style="font-family:system-ui;padding:24px"><p>${message}</p></body></html>`);
            cleanup();
            if (outcome instanceof Error) reject(outcome);
            else resolve(outcome);
          };
          if (error || reqUrl.searchParams.get("state") !== oauthState) {
            finish(new Error(error || "Google sign-in state mismatch. Try Connect again."), "Sign-in failed. You can close this tab.");
            return;
          }
          try {
            const data = await postGoogleToken({
              client_id: clientId,
              client_secret: clientSecret,
              code,
              code_verifier: codeVerifier,
              redirect_uri: redirectUri,
              grant_type: "authorization_code",
            });
            if (data.refresh_token) writeGoogleRefreshToken(clientId, data.refresh_token);
            finish(
              { access_token: data.access_token, expires_in: data.expires_in || 3600, scope: data.scope || scope },
              "Signed in. You can close this tab and return to Offline PDF Editor.",
            );
          } catch (err) {
            finish(err, "Sign-in failed. You can close this tab.");
          }
          return;
        }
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
    let timeoutTimer = null;
    function cleanup() {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      try {
        server.close();
      } catch {
        /* ignore */
      }
    }

    const onListening = () => {
      const { port } = server.address();
      redirectUri = `http://127.0.0.1:${port}/oauth/callback`;
      const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      auth.searchParams.set("client_id", clientId);
      auth.searchParams.set("redirect_uri", redirectUri);
      auth.searchParams.set("scope", scope);
      auth.searchParams.set("include_granted_scopes", "true");
      if (useCodeFlow) {
        auth.searchParams.set("response_type", "code");
        auth.searchParams.set("access_type", "offline");
        auth.searchParams.set("code_challenge", base64Url(crypto.createHash("sha256").update(codeVerifier).digest()));
        auth.searchParams.set("code_challenge_method", "S256");
        auth.searchParams.set("state", oauthState);
        // Google only returns a refresh token on a consent screen once access was already granted.
        auth.searchParams.set("prompt", "consent");
      } else {
        auth.searchParams.set("response_type", "token");
        if (forceConsent) auth.searchParams.set("prompt", "consent");
      }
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

    timeoutTimer = setTimeout(() => {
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
  registerAiModels();
  registerAiHost();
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

registerAiBridge();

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

const SCAN_SKIP_DIRS = new Set(["node_modules", "$recycle.bin", "system volume information"]);
const SCAN_MAX_FILES = 20000;

function isSyncthingTempName(name) {
  return /^~syncthing~.*\.tmp$/i.test(name) || /^\.syncthing\..*\.tmp$/i.test(name);
}

function isHomeDocName(name) {
  return /\.(pdf|md)$/i.test(name) && !isSyncthingTempName(name);
}

function shouldSkipScanDir(name) {
  return name.startsWith(".") || SCAN_SKIP_DIRS.has(name.toLowerCase());
}

async function scanDocFolder(rootPath) {
  const root = path.resolve(rootPath);
  const budget = { count: 0, truncated: false, unreadable: 0 };

  async function walk(abs, rel) {
    const node = { name: rel ? path.basename(abs) : path.basename(root) || root, rel, dirs: [], files: [] };
    let entries;
    try {
      entries = await fs.promises.readdir(abs, { withFileTypes: true });
    } catch {
      budget.unreadable += 1;
      return node;
    }
    const subdirs = [];
    const docs = [];
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        if (!shouldSkipScanDir(ent.name)) subdirs.push(ent.name);
      } else if (ent.isFile() && isHomeDocName(ent.name)) {
        docs.push(ent.name);
      }
    }
    const stats = await Promise.all(
      docs.map((name) => fs.promises.stat(path.join(abs, name)).catch(() => null)),
    );
    docs.forEach((name, i) => {
      const st = stats[i];
      if (!st || budget.truncated) return;
      node.files.push({
        name,
        rel: rel ? `${rel}/${name}` : name,
        size: st.size,
        mtime: Math.round(st.mtimeMs),
      });
      budget.count += 1;
      if (budget.count >= SCAN_MAX_FILES) budget.truncated = true;
    });
    for (const name of subdirs) {
      if (budget.truncated) break;
      node.dirs.push(await walk(path.join(abs, name), rel ? `${rel}/${name}` : name));
    }
    return node;
  }

  const stat = await fs.promises.stat(root);
  if (!stat.isDirectory()) throw new Error("That path is not a folder.");
  const tree = await walk(root, "");
  return { tree, fileCount: budget.count, truncated: budget.truncated, unreadable: budget.unreadable };
}

const folderWatchers = new Map();

function stopFolderWatch(root) {
  const entry = folderWatchers.get(root);
  if (!entry) return;
  clearTimeout(entry.timer);
  try {
    entry.watcher.close();
  } catch {
    /* ignore */
  }
  folderWatchers.delete(root);
}

ipcMain.handle("pick-folder", async () => {
  const result = await dialog.showOpenDialog({
    title: "Choose a folder to show on Home",
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths?.length) return null;
  return result.filePaths[0];
});

ipcMain.handle("scan-doc-folder", async (_event, rootPath) => {
  if (!rootPath || typeof rootPath !== "string") throw new Error("Missing folder path.");
  return scanDocFolder(rootPath);
});

ipcMain.handle("watch-folder", (_event, rootPath) => {
  if (!rootPath || typeof rootPath !== "string") return false;
  const root = path.resolve(rootPath);
  if (folderWatchers.has(root)) return true;
  try {
    const entry = { watcher: null, timer: null };
    // Wait for writes to settle so half-synced files (Syncthing, copies in progress) aren't reported mid-transfer.
    const notify = () => {
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        mainWindow?.webContents?.send("folder-changed", root);
      }, 1500);
    };
    entry.watcher = fs.watch(root, { recursive: true }, (_type, filename) => {
      const rel = String(filename || "");
      const base = path.basename(rel);
      if (base && isSyncthingTempName(base)) return;
      const ext = path.extname(base).toLowerCase();
      if (ext && ext !== ".pdf" && ext !== ".md") return;
      notify();
    });
    entry.watcher.on("error", () => stopFolderWatch(root));
    folderWatchers.set(root, entry);
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle("unwatch-folder", (_event, rootPath) => {
  if (!rootPath || typeof rootPath !== "string") return false;
  stopFolderWatch(path.resolve(rootPath));
  return true;
});

ipcMain.handle("show-in-folder", (_event, filePath) => {
  if (!filePath || typeof filePath !== "string") return false;
  shell.showItemInFolder(path.resolve(filePath));
  return true;
});

const TEXT_READ_MAX_BYTES = 2 * 1024 * 1024;

function isMarkdownPath(filePath) {
  return typeof filePath === "string" && /\.md$/i.test(filePath);
}

ipcMain.handle("read-text-file", async (_event, { filePath, maxBytes } = {}) => {
  if (!isMarkdownPath(filePath)) throw new Error("Only Markdown files can be read as text.");
  const limit = Math.max(1, Math.min(TEXT_READ_MAX_BYTES, Number(maxBytes) || TEXT_READ_MAX_BYTES));
  const handle = await fs.promises.open(path.resolve(filePath), "r");
  try {
    const { size } = await handle.stat();
    const buf = Buffer.alloc(Math.min(size, limit));
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return { text: buf.subarray(0, bytesRead).toString("utf8"), truncated: size > limit, size };
  } finally {
    await handle.close();
  }
});

ipcMain.handle("open-in-obsidian", async (_event, filePath) => {
  if (!isMarkdownPath(filePath)) throw new Error("Only Markdown files open in Obsidian.");
  const abs = path.resolve(filePath);
  await fs.promises.access(abs);
  if (app.getApplicationNameForProtocol("obsidian://")) {
    await shell.openExternal(`obsidian://open?path=${encodeURIComponent(abs)}`);
    return { app: "obsidian" };
  }
  const failure = await shell.openPath(abs);
  if (failure) throw new Error(failure);
  return { app: "default" };
});

ipcMain.handle("open-external-url", async (_event, url) => {
  let parsed;
  try {
    parsed = new URL(String(url || ""));
  } catch {
    return false;
  }
  if (!["http:", "https:", "mailto:"].includes(parsed.protocol)) return false;
  await shell.openExternal(parsed.toString());
  return true;
});

/**
 * Save a Drive download into a pinned folder at rootPath/rel. Refuses paths
 * that leave the folder and never overwrites ({ exists: true } instead).
 */
ipcMain.handle("write-new-file-in-folder", async (_event, { rootPath, rel, buffer } = {}) => {
  if (!rootPath || typeof rootPath !== "string" || typeof rel !== "string") throw new Error("Missing folder or path.");
  const parts = rel.split(/[\\/]/);
  if (!/\.pdf$/i.test(rel) || parts.some((p) => !p || p === "." || p === "..")) throw new Error("Only PDFs can be saved into a folder.");
  const base = path.resolve(rootPath);
  const abs = path.resolve(base, ...parts);
  if (!abs.toLowerCase().startsWith(`${base.toLowerCase()}${path.sep}`)) throw new Error("That path is outside the folder.");
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  try {
    await fs.promises.writeFile(abs, Buffer.from(buffer), { flag: "wx" });
  } catch (error) {
    if (error?.code === "EEXIST") return { exists: true, path: abs };
    throw error;
  }
  return { exists: false, path: abs };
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
        "Default PDF only works with the built Offline PDF Editor.exe — not bare electron.exe. Launch with Open PDF Editor.bat (it builds the exe), then More → Set as Default PDF again.",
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
        ? "Default PDF only works with the built Offline PDF Editor.exe — not the Electron fallback. Reopen Offline PDF Editor via Open PDF Editor.bat (it builds the exe), then try Set as Default PDF again."
        : "Could not register as the default PDF app."),
  };
});

ipcMain.handle("open-default-apps-settings", async () => {
  openWindowsDefaultAppsSettings();
  return true;
});

ipcMain.handle("start-google-oauth", async (_event, { clientId, clientSecret, scope, interactive, forceConsent } = {}) => {
  return getGoogleAccessToken({
    clientId,
    clientSecret: typeof clientSecret === "string" ? clientSecret.trim() : "",
    scope:
      scope ||
      "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email",
    interactive: interactive !== false,
    forceConsent: Boolean(forceConsent),
  });
});

ipcMain.handle("clear-google-oauth", async (_event, { clientId } = {}) => {
  const refreshToken = clientId ? readGoogleRefreshToken(clientId) : null;
  clearGoogleRefreshToken();
  if (refreshToken) {
    fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(refreshToken)}`, { method: "POST" }).catch(() => {});
  }
  return true;
});

ipcMain.handle("confirm-close-answer", (_event, allow) => {
  if (typeof dirtyCloseResolver === "function") {
    dirtyCloseResolver(Boolean(allow));
  }
  return true;
});

/** Debug-session NDJSON logger (session 0c8a90). */
ipcMain.handle("agent-debug-log", (_event, payload) => {
  try {
    const line = `${JSON.stringify(payload && typeof payload === "object" ? payload : { payload })}\n`;
    const targets = [
      path.join(__dirname, "..", "..", ".cursor", "debug-0c8a90.log"),
      path.join(__dirname, "..", "..", "debug-0c8a90.log"),
      path.join(__dirname, "..", "debug-0c8a90.log"),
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
