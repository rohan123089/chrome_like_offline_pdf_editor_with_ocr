const { app, BrowserWindow, WebContentsView, ipcMain, dialog, shell, safeStorage, session, desktopCapturer } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { URL } = require("node:url");
const { registerPdfFileAssociation, openWindowsDefaultAppsSettings } = require("./registerPdfAssociation.cjs");
const { registerAiBridge } = require("./aiBridge.cjs");
const { registerClaudeCode } = require("./claudeCodeHost.cjs");
const { registerAiModelScheme, registerAiModels } = require("./aiModels.cjs");
const { registerFolderAppScheme, registerFolderApps } = require("./folderApps.cjs");
const { registerAiHost } = require("./aiHost.cjs");
const { registerStudyFiles } = require("./studyFiles.cjs");
const { registerFileSave, allowPath, isSelfWrite, statFile, writePdfAtomic } = require("./fileSave.cjs");
const { registerSyncHost, startSyncIfWanted } = require("./syncHost.cjs");
const { registerNoteFiles } = require("./noteFiles.cjs");
const { registerTextFiles, isTextDocPath } = require("./textFiles.cjs");
const { registerBinaryWrite } = require("./binaryWrite.cjs");
const { registerHomeFileOps, registerHomeRoot, trashIntoFolder } = require("./homeFileOps.cjs");
const { registerLinkRewrite } = require("./linkRewrite.cjs");
const { registerNotePrint } = require("./notePrint.cjs");
const { registerBrokenLinks } = require("./brokenLinks.cjs");
const { registerBacklinks } = require("./backlinks.cjs");
const { windowChromeOptions, applyWindowChrome, registerWindowChrome } = require("./windowChrome.cjs");
const { registerWhisperModels } = require("./whisperModels.cjs");
const { registerWhisperHost } = require("./whisperHost.cjs");
const { registerWhisperGpu } = require("./whisperGpu.cjs");
const { registerTranscribeJob } = require("./transcribeJob.cjs");
const { registerTranscriptFiles } = require("./transcriptFiles.cjs");
const { registerRecorderBridge } = require("./recorderBridge.cjs");
const { registerSharedOcrCache } = require("./sharedOcrCache.cjs");
const { registerVocabIndex } = require("./vocabIndex.cjs");
const { registerAiAccess } = require("./aiAccessHost.cjs");
const { registerAgentHost } = require("./agentHost.cjs");
const { registerExportBundle } = require("./exportBundle.cjs");
const { registerImportBundle } = require("./importBundle.cjs");
const { registerNookBundle } = require("./nookBundle.cjs");
const { registerWorkspaces } = require("./workspaces.cjs");
const { registerSyncKit } = require("./syncKitHost.cjs");
const { journalVaultWrite } = require("./vaultWrite.cjs");
const { shouldSkipDirName, findVaultRootSync, isIgnored } = require("./kulaIgnore.cjs");

registerAiModelScheme();
registerFolderAppScheme();

const APP_ID = "com.rohanw.kula";
const APP_TITLE = "Kula";
const LEGACY_USER_DATA_NAME = "Offline PDF Editor";

// Must run before ready — otherwise Windows taskbar / Jump Lists show "Electron".
app.setName(APP_TITLE);
if (process.platform === "win32") {
  app.setAppUserModelId(APP_ID);
}

// Automated end-to-end runs use their own profile (and therefore their own single-instance
// lock, which is keyed on userData) so they never collide with a copy Rohan has open.
const E2E_PROFILE = process.env.OPE_E2E_USER_DATA || "";
if (E2E_PROFILE) app.setPath("userData", E2E_PROFILE);

// Wave 1 rename: copy %APPDATA%\Offline PDF Editor → %APPDATA%\Kula once if the new profile is empty.
function migrateLegacyUserData() {
  if (E2E_PROFILE) return;
  try {
    const dest = app.getPath("userData");
    const marker = path.join(dest, ".migrated-from-ope");
    if (fs.existsSync(marker)) return;
    const legacy = path.join(path.dirname(dest), LEGACY_USER_DATA_NAME);
    if (!fs.existsSync(legacy)) {
      fs.mkdirSync(dest, { recursive: true });
      fs.writeFileSync(marker, `no-legacy\n${new Date().toISOString()}\n`, "utf8");
      return;
    }
    fs.mkdirSync(dest, { recursive: true });
    const destEntries = fs.readdirSync(dest).filter((n) => n !== ".migrated-from-ope");
    if (destEntries.length === 0) {
      fs.cpSync(legacy, dest, { recursive: true, force: false, errorOnExist: false });
    }
    fs.writeFileSync(marker, `from:${legacy}\n${new Date().toISOString()}\n`, "utf8");
  } catch (err) {
    console.warn("[kula] userData migrate skipped", err?.message || err);
  }
}
migrateLegacyUserData();
// A never-shown window gets about one animation frame a second, which makes scroll timing
// meaningless; the perf bench asks for a real, unfocused window parked off-screen instead.
const E2E_OFFSCREEN = Boolean(E2E_PROFILE) && process.env.OPE_E2E_OFFSCREEN === "1";
if (E2E_OFFSCREEN) {
  for (const flag of ["disable-renderer-backgrounding", "disable-background-timer-throttling", "disable-backgrounding-occluded-windows"]) {
    app.commandLine.appendSwitch(flag);
  }
}

const editorWindows = new Set();
const windowMeta = new WeakMap();
/** Last focused editor window — file-open, dialogs, and AI still talk to this one. */
let mainWindow = null;
let pendingOpenPath = null;
let pendingOpenOpts = {};

function metaFor(win) {
  if (!win || win.isDestroyed()) return { ready: false, dirtyCloseResolver: null, closeTimeoutTimer: null };
  let m = windowMeta.get(win);
  if (!m) {
    m = { ready: false, dirtyCloseResolver: null, closeTimeoutTimer: null };
    windowMeta.set(win, m);
  }
  return m;
}

function getEditorWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && editorWindows.has(focused) && !focused.isDestroyed()) return focused;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  for (const win of editorWindows) {
    if (!win.isDestroyed()) return win;
  }
  return null;
}

function isWindowReady(win) {
  return Boolean(win && !win.isDestroyed() && windowMeta.get(win)?.ready);
}

function sendToEditorWindows(channel, ...args) {
  for (const win of editorWindows) {
    if (!win.isDestroyed()) win.webContents.send(channel, ...args);
  }
}

function isOpenableDocPath(filePath) {
  return (
    typeof filePath === "string" &&
    /\.(pdf|html?|md|markdown|txt|json|ya?ml|toml|csv|docx|pptx|xlsx|xls|ods|png|jpe?g|webp|gif|svg|bmp|ico|mp3|mp4|m4a|wav|webm|ogg|oga|aac|flac|mov)$/i.test(
      filePath,
    )
  );
}

function isDocxPath(filePath) {
  return typeof filePath === "string" && /\.docx$/i.test(filePath);
}

function isViewerBinaryPath(filePath) {
  return (
    typeof filePath === "string" &&
    /\.(pptx|xlsx|xls|ods|png|jpe?g|webp|gif|svg|bmp|ico|mp3|mp4|m4a|wav|webm|ogg|oga|aac|flac|mov)$/i.test(filePath)
  );
}

function viewerKindForPath(filePath) {
  if (/\.pptx$/i.test(filePath)) return "pptx";
  if (/\.(xlsx|xls|ods)$/i.test(filePath)) return "sheet";
  if (/\.(png|jpe?g|webp|gif|svg|bmp|ico)$/i.test(filePath)) return "image";
  if (/\.(mp3|mp4|m4a|wav|webm|ogg|oga|aac|flac|mov)$/i.test(filePath)) return "media";
  return "";
}

function isKulaSharePath(filePath) {
  return typeof filePath === "string" && /\.kula-share$/i.test(filePath);
}

function isKulaInviteUrl(value) {
  const s = String(value || "").trim();
  return /^kula:\/\//i.test(s) || /^kula:join\//i.test(s);
}

let pendingInviteUrl = "";
let pendingPackPath = "";

function sendSyncKitInvite(invite) {
  const raw = String(invite || "").trim();
  if (!raw) return;
  const win = getEditorWindow();
  if (win?.webContents && isWindowReady(win)) {
    win.webContents.send("sync-kit-open-invite", raw);
    return;
  }
  pendingInviteUrl = raw;
}

function sendSyncKitPack(packPath) {
  const raw = String(packPath || "").trim();
  if (!raw || !isKulaSharePath(raw)) return;
  const win = getEditorWindow();
  if (win?.webContents && isWindowReady(win)) {
    win.webContents.send("sync-kit-open-pack", raw);
    return;
  }
  pendingPackPath = raw;
}

function extractKulaInviteArg(argv) {
  return [...(argv || [])].reverse().find((arg) => isKulaInviteUrl(arg)) || "";
}

function extractKulaShareArg(argv) {
  return [...(argv || [])].reverse().find((arg) => isKulaSharePath(arg) && !arg.includes("electron")) || "";
}

function isPdfPath(filePath) {
  return typeof filePath === "string" && /\.pdf$/i.test(filePath);
}

function isHtmlPath(filePath) {
  return typeof filePath === "string" && /\.html?$/i.test(filePath);
}

function sendOpenPdfPath(filePath, opts = {}) {
  if (!filePath || !isOpenableDocPath(filePath)) return;
  const win = getEditorWindow();
  if (win?.webContents && isWindowReady(win)) {
    win.webContents.send("open-pdf-path", filePath, opts);
    return;
  }
  pendingOpenPath = filePath;
  pendingOpenOpts = opts;
}

/** A file opened from outside the app (file association, second launch): it gets its own window. */
function openInNewWindow(filePath) {
  if (!filePath || !isOpenableDocPath(filePath)) return;
  pendingOpenPath = filePath;
  pendingOpenOpts = {};
  warmRead(filePath);
  createWindow();
}

function focusMainWindow() {
  const win = getEditorWindow();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** `background`: started by an AI app (stdio bridge) — minimized, without taking focus. */
function createWindow({ background = false } = {}) {
  const iconPath = fs.existsSync(path.join(__dirname, "icon.ico"))
    ? path.join(__dirname, "icon.ico")
    : path.join(__dirname, "..", "build", "icon.ico");
  const win = new BrowserWindow({
    width: 1500,
    height: 980,
    minWidth: 900,
    minHeight: 600,
    title: APP_TITLE,
    icon: iconPath,
    show: !E2E_PROFILE && !background,
    ...windowChromeOptions(),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: !E2E_PROFILE,
    },
  });
  editorWindows.add(win);
  metaFor(win);
  if (!background || !mainWindow || mainWindow.isDestroyed()) mainWindow = win;
  win.on("focus", () => {
    if (!win.isDestroyed()) mainWindow = win;
  });
  win.setTitle(APP_TITLE);
  applyWindowChrome(win);
  if (E2E_OFFSCREEN) {
    win.setPosition(-20000, -20000);
    win.showInactive();
  }
  // Minimize only after the page is ready. Doing it before that closes the window on
  // Windows, and closing the last window quits the app before AI Access can listen.
  if (background && !E2E_PROFILE) {
    win.once("ready-to-show", () => {
      if (win.isDestroyed()) return;
      win.showInactive();
      win.minimize();
    });
  }

  win.loadFile(path.join(__dirname, "..", "chrome_like_offline_pdf_editor.html"));

  // Lock Chromium page zoom so Ctrl+wheel / pinch never scales the whole app chrome.
  win.webContents.on("did-finish-load", () => {
    try {
      win.webContents.setZoomFactor(1);
      win.webContents.setVisualZoomLevelLimits(1, 1);
    } catch {
      /* older Electron */
    }
  });
  win.webContents.on("before-input-event", (event, input) => {
    if (!(input.control || input.meta) || input.alt) return;
    if (input.type !== "keyDown") return;
    const k = String(input.key || "");
    if (k === "+" || k === "=" || k === "-" || k === "_" || k === "Add" || k === "Subtract") {
      event.preventDefault();
      return;
    }
    if (input.shift || input.isAutoRepeat) return;
    // Intercept here so a focused note/editor cannot swallow Chrome-like shortcuts.
    if (k === "n" || k === "N") {
      event.preventDefault();
      createWindow();
      return;
    }
    if (k === "t" || k === "T") {
      event.preventDefault();
      win.webContents.send("chrome-new-tab");
    }
  });

  win.on("close", (event) => {
    const m = metaFor(win);
    if (!m.ready) {
      if (background) event.preventDefault();
      return;
    }
    event.preventDefault();
    // A second X / Alt+F4 while the renderer is still saving must not skip the handshake.
    if (m.dirtyCloseResolver) return;
    const askId = `dirty-${Date.now()}`;
    const resultPromise = new Promise((resolve) => {
      m.dirtyCloseResolver = resolve;
    });
    win.webContents.send("confirm-close-if-dirty", askId);
    resultPromise.then((allow) => {
      m.dirtyCloseResolver = null;
      clearTimeout(m.closeTimeoutTimer);
      if (allow && !win.isDestroyed()) win.destroy();
    });
    armCloseTimeout(win, 4000);
  });

  win.webContents.on("render-process-gone", (_event, details) => {
    logCrash("render-process-gone", details);
    if (details?.reason === "clean-exit") return;
    const m = windowMeta.get(win);
    if (m) m.ready = false;
    setTimeout(() => {
      if (!win.isDestroyed()) win.reload();
    }, 500);
  });
  win.on("unresponsive", () => {
    logCrash("unresponsive", {});
  });

  win.on("closed", () => {
    editorWindows.delete(win);
    if (mainWindow === win) {
      mainWindow = [...editorWindows].find((w) => !w.isDestroyed()) || null;
    }
  });
  return win;
}

/** If the renderer never answers (hung), allow close; each "saving" heartbeat extends this by 15s. */
function armCloseTimeout(win, ms) {
  const m = windowMeta.get(win);
  if (!m) return;
  clearTimeout(m.closeTimeoutTimer);
  m.closeTimeoutTimer = setTimeout(() => {
    if (typeof m.dirtyCloseResolver === "function") m.dirtyCloseResolver(true);
  }, ms);
}

function logCrash(kind, details) {
  try {
    const dir = path.join(app.getPath("userData"), "logs");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, "crash.log"),
      `${new Date().toISOString()} ${kind} ${JSON.stringify(details || {})}\n`,
      "utf8",
    );
  } catch {
    /* ignore */
  }
}

function extractPdfArg(argv = []) {
  const candidate = [...argv].reverse().find((arg) => isOpenableDocPath(arg) && !arg.includes("electron"));
  return candidate || null;
}

// Test runs (own profile) talk to a fake Google and a fake claude.ai on this computer.
const ONLINE_TEST = E2E_PROFILE && process.env.KULA_ONLINE_TEST ? JSON.parse(process.env.KULA_ONLINE_TEST) : null;
const GOOGLE_TOKEN_URL = ONLINE_TEST ? `${ONLINE_TEST.googleBase}/token` : "https://oauth2.googleapis.com/token";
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

/** `chooseAccount` / `onRefreshToken`: Home's Online accounts, which keep one sign-in each (onlineHost.cjs). */
function startGoogleOAuthLoopback({ clientId, clientSecret, scope, forceConsent = false, chooseAccount = false, onRefreshToken = null }) {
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
            if (data.refresh_token) (onRefreshToken || ((t) => writeGoogleRefreshToken(clientId, t)))(data.refresh_token);
            finish(
              { access_token: data.access_token, expires_in: data.expires_in || 3600, scope: data.scope || scope },
              "Signed in. You can close this tab and return to Kula.",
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
          res.end(`<!doctype html><html><body style="font-family:system-ui;padding:24px"><p>Signed in. You can close this tab and return to Kula.</p></body></html>`);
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
      if (!chooseAccount) auth.searchParams.set("include_granted_scopes", "true");
      if (useCodeFlow) {
        auth.searchParams.set("response_type", "code");
        auth.searchParams.set("access_type", "offline");
        auth.searchParams.set("code_challenge", base64Url(crypto.createHash("sha256").update(codeVerifier).digest()));
        auth.searchParams.set("code_challenge_method", "S256");
        auth.searchParams.set("state", oauthState);
        // Google only returns a refresh token on a consent screen once access was already granted.
        auth.searchParams.set("prompt", chooseAccount ? "select_account consent" : "consent");
      } else {
        auth.searchParams.set("response_type", "token");
        if (forceConsent) auth.searchParams.set("prompt", "consent");
      }
      (ONLINE_TEST ? fetch(`${ONLINE_TEST.googleBase}/auth${auth.search}`) : shell.openExternal(auth.toString())).catch((err) => {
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
    // An AI app's bridge starting the editor: it's already running, so leave the user's window be.
    if (argv.includes("--background") || process.env.OPE_BACKGROUND === "1") {
      if (!mainWindow) createWindow({ background: true });
      return;
    }
    const invite = extractKulaInviteArg(argv);
    if (invite) sendSyncKitInvite(invite);
    const pack = extractKulaShareArg(argv);
    if (pack) sendSyncKitPack(pack);
    const filePath = extractPdfArg(argv);
    if (filePath) {
      openInNewWindow(filePath);
      return;
    }
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// macOS: kula:// links (also registered after ready via setDefaultProtocolClient).
app.on("open-url", (event, url) => {
  event.preventDefault();
  if (isKulaInviteUrl(url)) sendSyncKitInvite(url);
});

/**
 * The recorder's "computer audio": getDisplayMedia is answered with the primary screen plus
 * Windows loopback audio, without a picker. The renderer drops the video track at once.
 */
function registerLoopbackCapture() {
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ["screen"] })
        .then((sources) => (sources[0] ? callback({ video: sources[0], audio: "loopback" }) : callback({})))
        .catch(() => callback({}));
    },
    { useSystemPicker: false },
  );
}

app.whenReady().then(() => {
  // A second copy (e.g. an AI app's bridge starting the editor) has already asked to quit.
  // It must not start AI Access: that would grab another port and overwrite mcp.json with a
  // pid that is about to exit, leaving the bridge pointed at a dead server.
  if (!singleLock) return;
  try {
    if (app.isPackaged) app.setDefaultProtocolClient("kula");
    else if (process.defaultApp && process.argv.length >= 2) {
      app.setDefaultProtocolClient("kula", process.execPath, [path.resolve(process.argv[1])]);
    } else {
      app.setDefaultProtocolClient("kula");
    }
  } catch {
    /* protocol registration best-effort */
  }
  registerAiModels();
  registerFolderApps();
  registerAiHost();
  registerLoopbackCapture();
  const fromArgv = extractPdfArg(process.argv);
  if (fromArgv && !pendingOpenPath) pendingOpenPath = fromArgv;
  if (pendingOpenPath) warmRead(pendingOpenPath);
  const inviteArg = extractKulaInviteArg(process.argv);
  if (inviteArg) pendingInviteUrl = inviteArg;
  const packArg = extractKulaShareArg(process.argv);
  if (packArg) pendingPackPath = packArg;
  createWindow({
    background:
      (process.argv.includes("--background") || process.env.OPE_BACKGROUND === "1") &&
      !fromArgv &&
      !inviteArg &&
      !packArg,
  });
  setTimeout(() => startSyncIfWanted().catch(() => {}), 3000);
  startAiAccess();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("open-file", (event, filePath) => {
  event.preventDefault();
  if (isKulaSharePath(filePath)) {
    sendSyncKitPack(filePath);
    return;
  }
  if (!isOpenableDocPath(filePath)) return;
  if (!app.isReady() || editorWindows.size === 0) sendOpenPdfPath(filePath);
  else openInNewWindow(filePath);
});

registerAiBridge();
registerClaudeCode();
registerWindowChrome();
registerStudyFiles();
require("./practiceIndex.cjs").registerPracticeIpc();
registerTextFiles();
registerBinaryWrite();
registerFileSave(() => getEditorWindow());
registerSyncHost({
  getVaultRoots: () => {
    const s = aiAccess?.host?.settings || {};
    return [...(s.homeRoots || []), ...(s.extraRoots || [])].filter(Boolean);
  },
});
registerWhisperModels();
registerWhisperHost();
registerWhisperGpu();
registerTranscribeJob();
registerTranscriptFiles(() => getEditorWindow());
registerSharedOcrCache();
registerVocabIndex({ getWindow: () => getEditorWindow() });
registerExportBundle({ getWindow: () => getEditorWindow() });
registerImportBundle({ getWindow: () => getEditorWindow() });
registerNookBundle({ getWindow: () => getEditorWindow() });
const { api: syncApi, readEngineInfo, health: syncHealth } = require("./syncEngine.cjs");
const workspaceApi = registerWorkspaces({
  app,
  ipcMain,
  // Lazy: aiAccess is created below; Home pushes roots into its settings via mcpSetHomeRoots.
  getPinnedRoots: () => {
    const s = aiAccess?.host?.settings || {};
    return [...(s.homeRoots || []), ...(s.extraRoots || [])].filter(Boolean);
  },
  getSyncthingPaths: async () => {
    try {
      const info = readEngineInfo();
      if (!info || !(await syncHealth(info.gui))) return [];
      const folders = await syncApi("GET", "/rest/config/folders", undefined, info);
      return (Array.isArray(folders) ? folders : []).map((f) => f?.path).filter(Boolean);
    } catch {
      return [];
    }
  },
});
const syncKitHost = registerSyncKit({
  app,
  ipcMain,
  workspaceApi,
  safeStorage,
  getPinnedRoots: () => {
    const s = aiAccess?.host?.settings || {};
    return [...(s.homeRoots || []), ...(s.extraRoots || [])].filter(Boolean);
  },
});
const cloudVault = require("./cloudVaultHost.cjs").registerCloudVault({
  app, ipcMain, safeStorage, BrowserWindow, openBrowser: (url) => shell.openExternal(url), clipboard: require("electron").clipboard,
  live: { // the live-editing relay, which also tells devices about changes at once
    ready: () => { return Boolean(syncKitHost.getSettings().relayUrl); },
    use: ({ url, token }) => { syncKitHost.setRelayUrl(url); syncKitHost.setRelayToken(token); },
    pairing: async () => { const p = await syncKitHost.personalLivePairingPayload(); return typeof p === "string" ? p : p?.payload || ""; },
    accept: (text) => syncKitHost.acceptLivePairingPayload(text),
  },
  getVaultRoots: () => {
    const s = aiAccess?.host?.settings || {};
    return [...(s.homeRoots || []), ...(s.extraRoots || [])];
  },
});
// E2E runs delete into their own profile so test files never land in the real Recycle Bin.
registerLinkRewrite();
registerNotePrint();
registerBrokenLinks();
registerBacklinks();
registerHomeFileOps({ trash: E2E_PROFILE ? trashIntoFolder(path.join(E2E_PROFILE, "e2e-trash")) : (p) => shell.trashItem(p) });
const noteFiles = registerNoteFiles({
  getMainWindow: () => getEditorWindow(),
  openPdfInMain: (filePath, opts) => {
    if (!mainWindow) {
      pendingOpenPath = filePath;
      pendingOpenOpts = opts;
      createWindow();
      return;
    }
    sendOpenPdfPath(filePath, opts);
    focusMainWindow();
  },
  preload: path.join(__dirname, "preload.cjs"),
  htmlDir: path.join(__dirname, ".."),
  iconPath: fs.existsSync(path.join(__dirname, "icon.ico")) ? path.join(__dirname, "icon.ico") : path.join(__dirname, "..", "build", "icon.ico"),
  show: !E2E_PROFILE,
  backgroundThrottling: !E2E_PROFILE,
});
const { registerClipboardHost } = require("./clipboardHost.cjs");
const clipboardHost = registerClipboardHost({ getMainWindow: () => getEditorWindow() });
const clipboardSync = require("./clipboardSync.cjs").registerClipboardSync({
  app,
  ipcMain,
  clipboardHost,
  getCreds: () => syncKitHost.personalCreds(),
  onCards: () => { cloudVault.cardsSoon(50); cloudVault.notesSoon(500); },
});
cloudVault.onCardsPublished(() => clipboardSync.channel.nudgeCards());
registerRecorderBridge({ getMainWindow: () => getEditorWindow(), getNoteWindows: () => noteFiles.windows });

const { createSnipStage } = require("./snipStage.cjs");
const snipStage = createSnipStage({ userDataDir: app.getPath("userData") });
snipStage.registerIpc(ipcMain);

const agentSessions = require("./agentSessionHost.cjs");
agentSessions.registerAgentSessionIpc(ipcMain, {
  getVaultRoot: () => {
    const s = aiAccess?.host?.settings || {};
    return (s.homeRoots && s.homeRoots[0]) || (s.extraRoots && s.extraRoots[0]) || "";
  },
});

const aiAccess = registerAiAccess({
  getMainWindow: () => getEditorWindow(),
  isRendererReady: () => isWindowReady(getEditorWindow()),
  createBackgroundWindow: () => {
    if (!mainWindow) createWindow({ background: true });
  },
  snipStage,
  getAgentTask: () => agentSessions.getActiveAgentTask(),
  ensureAgentSession: (opts) => agentSessions.ensureSession(opts || {}),
});

require("./appUpdate.cjs").registerAppUpdate({ app, ipcMain, shell });
require("./onlineHost.cjs").registerOnline({
  app, ipcMain, dialog, shell, safeStorage, session, WebContentsView,
  getMainWindow: () => getEditorWindow(),
  insideHomeRoot: require("./homeFileOps.cjs").insideHomeRoot,
  googleSignIn: startGoogleOAuthLoopback,
  postGoogleToken,
  test: ONLINE_TEST,
});
require("./terminalHost.cjs").registerTerminal({ ipcMain, insideHomeRoot: require("./homeFileOps.cjs").insideHomeRoot });
require("./todoHost.cjs").registerTodo({ ipcMain, getFiles: () => aiAccess.host?.files });
// P3c Keep wall (js/keep): cards, previews, Google Takeout import.
require("../js/keep/keepHost.cjs").registerKeep({
  ipcMain,
  dialog,
  getFiles: () => aiAccess.host?.files,
  getRoots: () => {
    const st = aiAccess.host?.settings || {};
    return [...(st.homeRoots || []), ...(st.extraRoots || [])];
  },
});

registerAgentHost({
  getHost: () => aiAccess.host,
  onSession: (sessionId) => agentSessions.setCliSessionId(sessionId),
});

// S2 journal: history, changes feed, durable batch undo (vaults from Home pinned + AI Access folders).
require("./journalHost.cjs").registerJournalIpc(ipcMain, {
  getVaultRoots: () => {
    const s = aiAccess.host?.settings || {};
    return [...(s.homeRoots || []), ...(s.extraRoots || [])];
  },
  getLiveNote: () => aiAccess.liveNote,
  getApprovalPolicy: () => aiAccess.getApprovalPolicy(),
  setApprovalPolicy: (p) => aiAccess.setApprovalPolicy(p),
});

// Inbox: link previews are fetched here (the renderer cannot read other sites), and a file that has
// sat in _Quarantine/ for more than 30 days is removed (once a day, a minute after start).
require("./linkFetch.cjs").registerLinkFetch(ipcMain);
{
  const { purgeAll } = require("./quarantinePurge.cjs");
  const runQuarantinePurge = () => {
    const s = aiAccess.host?.settings || {};
    purgeAll([...(s.homeRoots || []), ...(s.extraRoots || [])], { readMerged: require("./journal.cjs").readMerged }).catch(() => {});
  };
  setTimeout(runQuarantinePurge, 60 * 1000).unref?.();
  setInterval(runQuarantinePurge, 24 * 60 * 60 * 1000).unref?.();
}

function startAiAccess() {
  try {
    aiAccess.start();
  } catch (error) {
    logCrash("ai-access-start", { message: error?.message || String(error) });
  }
}

ipcMain.handle("renderer-ready", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && editorWindows.has(win)) metaFor(win).ready = true;
  if (pendingOpenPath && win?.webContents) {
    const filePath = pendingOpenPath;
    const opts = pendingOpenOpts;
    pendingOpenPath = null;
    pendingOpenOpts = {};
    win.webContents.send("open-pdf-path", filePath, opts);
  }
  const study = win && pendingStudyNotes.get(win);
  if (study && win.webContents) {
    pendingStudyNotes.delete(win);
    win.webContents.send("open-study-notes", study.paths, study.replace);
  }
  if (pendingInviteUrl && win?.webContents) {
    const invite = pendingInviteUrl;
    pendingInviteUrl = "";
    win.webContents.send("sync-kit-open-invite", invite);
  }
  if (pendingPackPath && win?.webContents) {
    const pack = pendingPackPath;
    pendingPackPath = "";
    win.webContents.send("sync-kit-open-pack", pack);
  }
  return true;
});

ipcMain.handle("open-file-in-new-window", (_event, filePath) => {
  if (!isOpenableDocPath(filePath)) return false;
  openInNewWindow(filePath);
  return true;
});

ipcMain.handle("new-editor-window", () => {
  createWindow();
  return true;
});

/** Practice Map "Study": open the sets in a fresh window so the map stays open in this one. */
const pendingStudyNotes = new WeakMap();
ipcMain.handle("study-in-new-window", (_event, payload) => {
  const paths = (Array.isArray(payload?.paths) ? payload.paths : []).filter((p) => typeof p === "string" && p.endsWith(".md")).slice(0, 200);
  if (!paths.length) return false;
  const win = createWindow();
  pendingStudyNotes.set(win, { paths, replace: Boolean(payload?.replace) });
  return true;
});

async function readDocFile(filePath) {
  if (!isOpenableDocPath(filePath)) throw new Error("That file type isn't opened in Kula. Use Home → Open with the default app, or pick a supported type.");
  const abs = path.resolve(filePath);
  const st = await statFile(abs);
  const fileName = path.basename(abs);
  // Text files are read (and size-capped) by read-text-file; don't pull a huge log through here.
  const bytes = isTextDocPath(abs) ? Buffer.alloc(0) : await fs.promises.readFile(abs);
  if (isPdfPath(abs) || isDocxPath(abs) || isViewerBinaryPath(abs)) allowPath(abs);
  const viewerKind = viewerKindForPath(abs);
  const kind = isDocxPath(abs)
    ? "docx"
    : viewerKind
      ? viewerKind
      : isHtmlPath(abs)
        ? "html"
        : isTextDocPath(abs)
          ? (/\.(txt|json|ya?ml|toml|csv)$/i.test(abs) ? "txt" : "md")
          : "pdf";
  return {
    fileName,
    path: abs,
    buffer: bytes,
    kind,
    mtimeMs: st.mtimeMs,
    size: st.size,
    readOnly: st.readOnly,
  };
}

/**
 * A file opened from outside (Explorer, "Open with") starts reading now, while the window is
 * still loading its page; the renderer's read-pdf-file then takes the finished read.
 */
const warmReads = new Map();
const WARM_READ_MS = 30000;
function warmRead(filePath) {
  if (!isOpenableDocPath(filePath) || isTextDocPath(filePath)) return;
  const abs = path.resolve(filePath);
  const promise = readDocFile(abs);
  promise.catch(() => {});
  const entry = { promise, at: Date.now() };
  warmReads.set(abs, entry);
  setTimeout(() => {
    if (warmReads.get(abs) === entry) warmReads.delete(abs);
  }, WARM_READ_MS);
}

ipcMain.handle("read-pdf-file", async (_event, filePath) => {
  if (!isOpenableDocPath(filePath)) throw new Error("Only PDF, HTML, Markdown, text, JSON, YAML or TOML files are supported.");
  const abs = path.resolve(filePath);
  const warm = warmReads.get(abs);
  if (warm) {
    warmReads.delete(abs);
    const read = await warm.promise.catch(() => null);
    const st = read ? await statFile(abs).catch(() => null) : null;
    if (read && st && Math.abs(read.mtimeMs - st.mtimeMs) <= 1 && read.size === st.size) return read;
  }
  return readDocFile(abs);
});

ipcMain.handle("pick-pdf-file", async () => {
  const result = await dialog.showOpenDialog({
    title: "Open document",
    properties: ["openFile"],
    filters: [
      {
        name: "Documents",
        extensions: [
          "pdf",
          "md",
          "markdown",
          "txt",
          "json",
          "yaml",
          "yml",
          "toml",
          "csv",
          "html",
          "htm",
          "docx",
          "pptx",
          "xlsx",
          "xls",
          "png",
          "jpg",
          "jpeg",
          "webp",
          "gif",
          "mp3",
          "mp4",
          "wav",
          "webm",
          "m4a",
        ],
      },
      { name: "PDF", extensions: ["pdf"] },
      { name: "Word", extensions: ["docx"] },
      { name: "PowerPoint", extensions: ["pptx"] },
      { name: "Excel", extensions: ["xlsx", "xls"] },
      { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp"] },
      { name: "Audio / video", extensions: ["mp3", "mp4", "m4a", "wav", "webm", "ogg", "mov"] },
      { name: "Markdown note", extensions: ["md", "markdown"] },
      { name: "Text / data", extensions: ["txt", "json", "yaml", "yml", "toml", "csv"] },
      { name: "HTML", extensions: ["html", "htm"] },
    ],
  });
  if (result.canceled || !result.filePaths?.length) return null;
  allowPath(result.filePaths[0]);
  return result.filePaths[0];
});

const SCAN_MAX_FILES = 60000;

function isSyncthingTempName(name) {
  return /^~syncthing~.*\.tmp$/i.test(name) || /^\.syncthing\..*\.tmp$/i.test(name);
}

function isHomeDocName(name) {
  return /\.(pdf|md|txt|json|ya?ml|toml|csv|html?)$/i.test(name) && !isSyncthingTempName(name);
}

/** Home shows every file in a pinned folder except hidden/system/temp ones. */
function isJunkFileName(name) {
  return (
    name.startsWith(".") ||
    /^(desktop\.ini|thumbs\.db)$/i.test(name) ||
    name.startsWith("~$") ||
    /\.(tmp|crdownload|part|ope-tmp|swp)$/i.test(name) ||
    isSyncthingTempName(name)
  );
}

function isScanFileName(name) {
  return !isJunkFileName(name);
}

function shouldSkipScanDir(name, vaultRoot = "") {
  return shouldSkipDirName(name, vaultRoot);
}

async function scanDocFolder(rootPath) {
  const root = path.resolve(rootPath);
  const vaultRoot = findVaultRootSync(root);
  const budget = { count: 0, truncated: false, unreadable: 0 };

  async function walk(abs, rel) {
    const node = { name: rel ? path.basename(abs) : path.basename(root) || root, rel, dirs: [], files: [] };
    // Let the main process handle other work (window events, IPC) between folders.
    await new Promise((resolve) => setImmediate(resolve));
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
        const child = path.join(abs, ent.name);
        if (!shouldSkipScanDir(ent.name, vaultRoot) && !isIgnored(child, vaultRoot, { isDir: true })) subdirs.push(ent.name);
      } else if (ent.isFile() && isScanFileName(ent.name)) {
        const child = path.join(abs, ent.name);
        if (!isIgnored(child, vaultRoot, { isDir: false })) docs.push(ent.name);
      }
    }
    const stats = await Promise.all(
      docs.map((name) => fs.promises.stat(path.join(abs, name)).catch(() => null)),
    );
    docs.forEach((name, i) => {
      const st = stats[i];
      if (!st || budget.truncated) return;
      const entry = {
        name,
        rel: rel ? `${rel}/${name}` : name,
        size: st.size,
        mtime: Math.round(st.mtimeMs),
      };
      // File identity for outside-move detection (inode/dev when the OS exposes them).
      if (st.ino != null) entry.ino = Number(st.ino);
      if (st.dev != null) entry.dev = Number(st.dev);
      node.files.push(entry);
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
  registerHomeRoot(rootPath);
  return scanDocFolder(rootPath);
});

/** Same-folder PDF/md/txt siblings of a file (for next/prev file nav). */
ipcMain.handle("list-sibling-docs", async (_event, filePath) => {
  if (!filePath || typeof filePath !== "string") return [];
  const abs = path.resolve(filePath);
  const dir = path.dirname(abs);
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const ent of entries) {
    if (!ent.isFile() || !isHomeDocName(ent.name)) continue;
    out.push({ name: ent.name, path: path.join(dir, ent.name) });
  }
  return out;
});

ipcMain.handle("watch-folder", (_event, rootPath) => {
  if (!rootPath || typeof rootPath !== "string") return false;
  const root = path.resolve(rootPath);
  registerHomeRoot(root);
  if (folderWatchers.has(root)) return true;
  try {
    const entry = { watcher: null, timer: null, changed: new Set(), structural: false, maybeDirs: new Set() };
    // Wait for writes to settle so half-synced files (Syncthing, copies in progress) aren't reported mid-transfer.
    const notify = () => {
      clearTimeout(entry.timer);
      entry.timer = setTimeout(async () => {
        // An extension-less name that appeared, vanished or was renamed: only a folder matters.
        for (const rel of entry.maybeDirs) {
          const st = await fs.promises.stat(path.join(root, rel)).catch(() => null);
          if (!st || st.isDirectory()) entry.structural = true;
        }
        entry.maybeDirs.clear();
        const changed = [...entry.changed];
        const structural = entry.structural;
        entry.changed.clear();
        entry.structural = false;
        if (!changed.length && !structural) return;
        sendToEditorWindows("folder-changed", root, { changed, structural });
      }, 1500);
    };
    entry.watcher = fs.watch(root, { recursive: true }, (type, filename) => {
      const rel = String(filename || "");
      const base = path.basename(rel);
      if (base && isSyncthingTempName(base)) return;
      if (/\.ope-tmp$/i.test(base)) return;
      // Syncthing conflict copies on recently Live paths → quarantine (keep Live flush).
      if (base.includes(".sync-conflict-")) {
        try {
          const vaultRoot = findVaultRootSync(root);
          if (vaultRoot) {
            const abs = path.join(root, rel);
            const { quarantineLiveConflicts } = require("./liveLocks.cjs");
            const { markSelfWrite } = require("./fileSave.cjs");
            const { moved } = quarantineLiveConflicts(vaultRoot, abs);
            for (const m of moved || []) markSelfWrite(path.join(vaultRoot, m));
            markSelfWrite(abs);
          }
        } catch {
          /* */
        }
        return;
      }
      const ext = path.extname(base).toLowerCase();
      // Hidden / skipped folders and junk files never change what Home shows.
      if (rel.split(/[\\/]/).some((seg) => seg && shouldSkipScanDir(seg) && seg !== base)) return;
      if (ext && isJunkFileName(base)) return;
      if (rel && isSelfWrite(path.join(root, rel))) return;
      if (!ext) {
        // A folder's "change" is just its contents changing; those files report themselves.
        if (type !== "rename") return;
        if (rel) entry.maybeDirs.add(rel);
        else entry.structural = true;
      } else if (rel) {
        // Added/removed/renamed documents included: Home rescans when one isn't in its tree.
        entry.changed.add(rel.split(path.sep).join("/"));
      }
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

const UNSAFE_OPEN_EXT = /\.(exe|bat|cmd|com|msi|msp|scr|pif|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|lnk|reg|jar|dll|sys|appx|msix|application|gadget|inf|url)$/i;

/** Open any file from Home in its default app. Programs and scripts are refused: use Show in Explorer for those. */
ipcMain.handle("open-path-default", async (_event, filePath) => {
  if (!filePath || typeof filePath !== "string") throw new Error("Missing file path.");
  const abs = path.resolve(filePath);
  if (UNSAFE_OPEN_EXT.test(abs)) throw new Error("Programs and scripts are not opened from Home. Use Show in Explorer.");
  const st = await fs.promises.stat(abs);
  if (!st.isFile()) throw new Error("That is not a file.");
  const failure = await shell.openPath(abs);
  if (failure) throw new Error(failure);
  return true;
});

ipcMain.handle("show-in-folder", (_event, filePath) => {
  if (!filePath || typeof filePath !== "string") return false;
  shell.showItemInFolder(path.resolve(filePath));
  return true;
});

function isMarkdownPath(filePath) {
  return typeof filePath === "string" && /\.md$/i.test(filePath);
}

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
  if (!/\.(pdf|md)$/i.test(rel) || parts.some((p) => !p || p === "." || p === "..")) throw new Error("Only PDFs and Markdown notes can be saved into a folder.");
  const base = path.resolve(rootPath);
  const abs = path.resolve(base, ...parts);
  if (!abs.toLowerCase().startsWith(`${base.toLowerCase()}${path.sep}`)) throw new Error("That path is outside the folder.");
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  const bytes = Buffer.from(buffer);
  try {
    await fs.promises.writeFile(abs, bytes, { flag: "wx" });
  } catch (error) {
    if (error?.code === "EEXIST") return { exists: true, path: abs };
    throw error;
  }
  if (/\.md$/i.test(abs)) {
    await journalVaultWrite({
      absPath: abs,
      before: null,
      after: bytes.toString("utf8"),
      created: true,
      client: "app-ui",
      tool: "home_new_note",
      op: "create",
    });
  }
  return { exists: false, path: abs };
});

ipcMain.handle("write-pdf-file", async (_event, { filePath, buffer } = {}) => {
  const result = await writePdfAtomic({ filePath, buffer, force: true });
  return result.path;
});

ipcMain.handle("save-pdf-file", async (_event, { defaultPath, buffer, filePath } = {}) => {
  if (filePath && typeof filePath === "string" && /\.pdf$/i.test(filePath)) {
    const result = await writePdfAtomic({ filePath, buffer, force: true });
    return result.path;
  }
  const result = await dialog.showSaveDialog({
    title: "Save PDF",
    defaultPath: defaultPath || "document.pdf",
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (result.canceled || !result.filePath) return null;
  allowPath(result.filePath);
  const written = await writePdfAtomic({ filePath: result.filePath, buffer, force: true });
  return written.path;
});

ipcMain.handle("register-as-default-pdf", async () => {
  if (process.platform !== "win32") {
    openWindowsDefaultAppsSettings();
    return {
      ok: false,
      needsManual: true,
      message:
        "On Mac, choose Kula in Finder (Get Info → Open with) or System Settings → Desktop & Dock → Default web browser / File associations. The Windows registry helper does not run here.",
    };
  }
  // Prefer packaged Kula.exe (not electron.exe from npm start).
  const runningBareElectron =
    !app.isPackaged && /electron\.exe$/i.test(process.execPath || "");
  const preferred = app.isPackaged
    ? process.execPath
    : path.join(__dirname, "..", "dist", "win-unpacked", "Kula.exe");

  // Never hand bare electron.exe to the registrar as a preferred target.
  if (runningBareElectron && /electron\.exe$/i.test(preferred || "")) {
    return {
      ok: false,
      needsBuild: true,
      usingElectron: true,
      wouldUseBareElectron: true,
      message:
        "Default PDF only works with the built Kula.exe — not bare electron.exe. Launch with Open Kula.bat (it builds the exe), then More → Set as Default PDF again.",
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
          `${result.message} You are still on the Electron fallback (npm start) — reopen Kula via Open Kula.bat so the default sticks with the packaged exe.`,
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
        ? "Default PDF only works with the built Kula.exe — not the Electron fallback. Reopen Kula via Open Kula.bat (it builds the exe), then try Set as Default PDF again."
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

ipcMain.handle("confirm-close-answer", (event, allow) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const m = win && !win.isDestroyed() ? windowMeta.get(win) : null;
  if (!m) return true;
  if (allow === "saving") {
    if (typeof m.dirtyCloseResolver === "function") armCloseTimeout(win, 15000);
    return true;
  }
  if (allow === "asking") {
    // The user is looking at a confirm dialog; never auto-close underneath it.
    clearTimeout(m.closeTimeoutTimer);
    return true;
  }
  if (typeof m.dirtyCloseResolver === "function") {
    m.dirtyCloseResolver(Boolean(allow));
  }
  return true;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
