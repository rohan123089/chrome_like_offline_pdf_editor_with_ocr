/**
 * AI Access in the main process: starts the MCP server (mcpServer.cjs), carries its requests to
 * the editor window (starting it minimized if needed), and answers the Settings → AI Access page.
 */

const { app, BrowserWindow, clipboard, ipcMain, safeStorage, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { createMcpHost } = require("./mcpServer.cjs");
const { buildMcpb } = require("./mcpBundle.cjs");
const { registerAgent } = require("./mcpCli.cjs");
const { McpFileError } = require("./mcpFiles.cjs");

const INVOKE_TIMEOUT_MS = 90000;
const READY_WAIT_MS = 45000;
const LIVE_TIMEOUT_MS = 2500;
const THROTTLE_RESTORE_MS = 20000;

/**
 * @param {{
 *   getMainWindow: () => Electron.BrowserWindow | null,
 *   isRendererReady: () => boolean,
 *   createBackgroundWindow: () => void,
 * }} deps
 */
function registerAiAccess(deps) {
  let nextId = 1;
  /** id → { resolve, reject, timer, wc } */
  const pending = new Map();
  let throttleTimer = null;
  let host = null;

  ipcMain.on("mcp-reply", (event, msg) => {
    const entry = pending.get(msg?.id);
    if (!entry || entry.wc !== event.sender) return;
    entry.done();
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(Object.assign(new Error(msg.error || "The editor couldn't do that."), { code: msg.code || "" }));
  });

  function invokeWebContents(wc, method, params, timeoutMs = INVOKE_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      if (!wc || wc.isDestroyed()) {
        reject(new Error("The editor window is closed."));
        return;
      }
      const id = nextId++;
      const onGone = () => {
        done();
        reject(new Error("The editor window closed."));
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error("The editor took too long to answer."));
      }, timeoutMs);
      function done() {
        pending.delete(id);
        clearTimeout(timer);
        wc.removeListener("destroyed", onGone);
        wc.removeListener("render-process-gone", onGone);
      }
      pending.set(id, { resolve, reject, wc, done });
      wc.once("destroyed", onGone);
      wc.once("render-process-gone", onGone);
      wc.send("mcp-invoke", { id, method, params });
    });
  }

  async function waitForRenderer() {
    if (!deps.getMainWindow()) deps.createBackgroundWindow();
    const until = Date.now() + READY_WAIT_MS;
    while (!(deps.getMainWindow() && deps.isRendererReady())) {
      if (Date.now() > until) throw new Error("The editor window didn't start in time.");
      await new Promise((r) => setTimeout(r, 100));
    }
    return deps.getMainWindow();
  }

  /** A minimized window gets few animation frames; keep it running while an AI works in it. */
  function keepAwake(win) {
    try {
      win.webContents.setBackgroundThrottling(false);
    } catch {
      return;
    }
    clearTimeout(throttleTimer);
    throttleTimer = setTimeout(() => {
      const w = deps.getMainWindow();
      if (w && !w.isDestroyed()) w.webContents.setBackgroundThrottling(true);
    }, THROTTLE_RESTORE_MS);
  }

  async function renderer(method, params = {}) {
    const win = await waitForRenderer();
    keepAwake(win);
    return invokeWebContents(win.webContents, method, params);
  }

  /** Windows that might have the note open: the main window (if loaded) and pop-out note windows. */
  function noteWindows() {
    const main = deps.getMainWindow();
    return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && !w.webContents.isLoading() && (w !== main || deps.isRendererReady()));
  }

  const liveNote = {
    async get(abs) {
      for (const w of noteWindows()) {
        const text = await invokeWebContents(w.webContents, "note.getLive", { path: abs }, LIVE_TIMEOUT_MS).catch(() => null);
        if (typeof text === "string") return text;
      }
      return null;
    },
    async set(abs, text) {
      for (const w of noteWindows()) {
        const has = await invokeWebContents(w.webContents, "note.getLive", { path: abs }, LIVE_TIMEOUT_MS).catch(() => null);
        if (typeof has === "string") return invokeWebContents(w.webContents, "note.setLive", { path: abs, text });
      }
      throw new McpFileError("The note was closed in the editor while the AI was changing it. Try again.");
    },
  };

  function notify(event) {
    const win = deps.getMainWindow();
    if (!win || win.isDestroyed() || !deps.isRendererReady() || !host) return;
    win.webContents.send("mcp-event", { ...event, status: host.status() });
  }

  function bridgePaths() {
    const script = app.isPackaged
      ? path.join(process.resourcesPath, "app.asar.unpacked", "mcp", "stdio-bridge.cjs")
      : path.join(__dirname, "..", "mcp", "stdio-bridge.cjs");
    return { script, exe: process.execPath, source: path.join(__dirname, "..", "mcp", "stdio-bridge.cjs") };
  }

  function start() {
    const bridge = bridgePaths();
    host = createMcpHost({
      userDataDir: app.getPath("userData"),
      exePath: app.isPackaged ? process.execPath : "",
      version: app.getVersion(),
      bridgeScript: bridge.script,
      bridgeExe: bridge.exe,
      renderer,
      liveNote,
      notify,
      snipStage: deps.snipStage || null,
      getAgentTask: typeof deps.getAgentTask === "function" ? deps.getAgentTask : () => ({}),
      ensureAgentSession: typeof deps.ensureAgentSession === "function" ? deps.ensureAgentSession : null,
      getPrivacyZones: typeof deps.getPrivacyZones === "function" ? deps.getPrivacyZones : null,
      encrypt: (s) => safeStorage.encryptString(s),
      decrypt: (b) => safeStorage.decryptString(b),
      canEncrypt: () => {
        try {
          return safeStorage.isEncryptionAvailable();
        } catch {
          return false;
        }
      },
    });
    host.start().catch(() => {});
    return host;
  }

  function need() {
    if (!host) throw new Error("AI Access hasn't started yet.");
    return host;
  }

  function settingsView() {
    const h = need();
    const s = h.settings;
    return {
      ...h.status(),
      extraRoots: s.extraRoots,
      homeRoots: s.homeRoots,
      excludedFolders: s.excludedFolders || [],
      privacyZones: s.privacyZones || null,
      approvalPolicy: s.approvalPolicy || "risky",
      connections: h.store.list(),
      packaged: app.isPackaged,
    };
  }

  ipcMain.handle("mcp-settings-get", () => settingsView());

  ipcMain.handle("mcp-reach", () => need().files.reachView());

  ipcMain.handle("mcp-settings-set", async (_e, patch) => {
    await need().update(patch || {});
    return settingsView();
  });

  ipcMain.handle("mcp-home-roots", (_e, roots) => {
    need().setHomeRoots(roots);
    return true;
  });

  ipcMain.handle("mcp-connection", async (_e, payload = {}) => {
    const h = need();
    const { action, id } = payload;
    let result;
    if (action === "create") {
      result = h.store.create(payload);
      // The first connection is the moment someone wants this on.
      if (!h.status().enabled) await h.update({ enabled: true });
    } else if (action === "update") result = h.store.update(id, payload.patch || {});
    else if (action === "regenerate") result = h.store.regenerate(id);
    else if (action === "reveal") result = { secret: h.store.reveal(id) };
    else if (action === "revoke") result = { revoked: h.store.revoke(id) };
    else throw new Error(`Unknown action "${action}".`);
    notify({ type: "status" });
    return result;
  });

  ipcMain.handle("mcp-activity", (_e, { id = "" } = {}) => need().store.activity({ id, limit: 150 }));

  ipcMain.handle("mcp-test", (_e, { id }) => need().test(id));

  ipcMain.handle("mcp-setup", async (_e, { id, target }) => {
    const h = need();
    const info = h.setup(id);
    if (target === "mcpb") {
      const dir = path.join(app.getPath("userData"), "AI Access");
      await fs.promises.mkdir(dir, { recursive: true });
      const file = path.join(dir, "Kula.mcpb");
      const bridge = bridgePaths();
      // Prefer unpacked bridge when packaged; always run via Kula/Electron as Node (Store Node dies on Windows).
      const bridgePath = fs.existsSync(bridge.script) ? bridge.script : bridge.source;
      const bytes = buildMcpb({
        bridgePath,
        version: app.getVersion(),
        clientId: info.clientId,
        exePath: process.execPath,
      });
      await fs.promises.writeFile(file, bytes);
      clipboard.writeText(info.secret);
      const err = await shell.openPath(file);
      return { ...info, mcpbPath: file, opened: !err, openError: err || "", exePath: process.execPath };
    }
    if (target === "cursor") {
      await shell.openExternal(info.cursorDeepLink).catch(() => {});
      return { ...info, opened: true };
    }
    if (target === "showBundle") {
      shell.showItemInFolder(path.join(app.getPath("userData"), "AI Access", "Kula.mcpb"));
      return info;
    }
    if (target === "claude-cli" || target === "codex-cli" || target === "cursor-file" || target === "antigravity-file") {
      try {
        const result = await registerAgent(target, info.stdio);
        return { ...info, ...result };
      } catch (error) {
        return { ...info, ok: false, message: error?.message || String(error) };
      }
    }
    return info;
  });

  ipcMain.handle("mcp-copy", (_e, textValue) => {
    clipboard.writeText(String(textValue || ""));
    return true;
  });

  ipcMain.handle("mcp-undo-note", async (_e, backupId) => need().files.undo(String(backupId || "")));

  ipcMain.handle("write-note-attachment", async (_e, { notePath, stem, buffer } = {}) => {
    if (typeof notePath !== "string" || !/\.(md|markdown)$/i.test(notePath) || !path.isAbsolute(notePath)) {
      throw new Error("Images can be pasted into notes that are saved as files.");
    }
    const st = await fs.promises.stat(notePath).catch(() => null);
    if (!st?.isFile()) throw new Error("Save the note first, then paste the image.");
    return need().files.saveAttachment(path.resolve(notePath), stem || "Pasted image", Buffer.from(buffer || []), null, { trusted: true });
  });

  app.on("before-quit", () => {
    try {
      host?.store.flush();
    } catch {
      /* best effort */
    }
    host?.stop().catch(() => {});
  });

  /** Before AI Access starts, the policy is read from / written to mcp-settings.json directly. */
  const settingsFile = () => path.join(app.getPath("userData"), "mcp-settings.json");
  const { normalizePolicy } = require("./approvalTiers.cjs");

  function getApprovalPolicy() {
    if (host) return host.getApprovalPolicy();
    try {
      return normalizePolicy(JSON.parse(fs.readFileSync(settingsFile(), "utf8")).approvalPolicy);
    } catch {
      return normalizePolicy("");
    }
  }

  function setApprovalPolicy(policy) {
    if (host) return host.setApprovalPolicy(policy);
    const next = normalizePolicy(policy);
    let cur = {};
    try {
      cur = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
    } catch {
      /* no settings yet */
    }
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify({ ...cur, approvalPolicy: next }, null, 2), "utf8");
    return next;
  }

  return {
    start,
    get host() {
      return host;
    },
    /** The editor hooks (note.getLive / note.setLive) so undo and approvals change open notes in place. */
    get liveNote() {
      return liveNote;
    },
    getApprovalPolicy,
    setApprovalPolicy,
  };
}

module.exports = { registerAiAccess };
