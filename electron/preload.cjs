const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  writePdfAtomic(payload) {
    return ipcRenderer.invoke("write-pdf-atomic", payload);
  },
  savePdfAs(payload) {
    return ipcRenderer.invoke("save-pdf-as", payload);
  },
  statFile(filePath) {
    return ipcRenderer.invoke("stat-file", filePath);
  },
  getPathForFile(file) {
    try {
      return webUtils?.getPathForFile ? webUtils.getPathForFile(file) || "" : "";
    } catch {
      return "";
    }
  },
  onOpenPdfPath(callback) {
    const handler = (_event, filePath, opts) => callback(filePath, opts || {});
    ipcRenderer.on("open-pdf-path", handler);
    return () => ipcRenderer.removeListener("open-pdf-path", handler);
  },
  onConfirmCloseIfDirty(callback) {
    const handler = (_event, askId) => callback(askId);
    ipcRenderer.on("confirm-close-if-dirty", handler);
    return () => ipcRenderer.removeListener("confirm-close-if-dirty", handler);
  },
  /** true = close, false = stay, "saving" = still writing (main extends its timeout), "asking" = dialog open. */
  answerConfirmClose(allow) {
    const value = allow === "saving" || allow === "asking" ? allow : Boolean(allow);
    return ipcRenderer.invoke("confirm-close-answer", value);
  },
  notifyReady() {
    return ipcRenderer.invoke("renderer-ready");
  },
  readPdfFile(filePath) {
    return ipcRenderer.invoke("read-pdf-file", filePath);
  },
  pickPdfFile() {
    return ipcRenderer.invoke("pick-pdf-file");
  },
  savePdfFile(payload) {
    return ipcRenderer.invoke("save-pdf-file", payload);
  },
  writePdfFile(payload) {
    return ipcRenderer.invoke("write-pdf-file", payload);
  },
  pickFolder() {
    return ipcRenderer.invoke("pick-folder");
  },
  scanDocFolder(rootPath) {
    return ipcRenderer.invoke("scan-doc-folder", rootPath);
  },
  watchFolder(rootPath) {
    return ipcRenderer.invoke("watch-folder", rootPath);
  },
  unwatchFolder(rootPath) {
    return ipcRenderer.invoke("unwatch-folder", rootPath);
  },
  onFolderChanged(callback) {
    const handler = (_event, rootPath, detail) => callback(rootPath, detail || null);
    ipcRenderer.on("folder-changed", handler);
    return () => ipcRenderer.removeListener("folder-changed", handler);
  },
  showInFolder(filePath) {
    return ipcRenderer.invoke("show-in-folder", filePath);
  },
  readTextFile(filePath, maxBytes) {
    return ipcRenderer.invoke("read-text-file", { filePath, maxBytes });
  },
  writeTextFile(filePath, text, expectMtime) {
    return ipcRenderer.invoke("write-text-file", { filePath, text, expectMtime });
  },
  openInObsidian(filePath) {
    return ipcRenderer.invoke("open-in-obsidian", filePath);
  },
  openExternalUrl(url) {
    return ipcRenderer.invoke("open-external-url", url);
  },
  studyNoteRead(pdfPath) {
    return ipcRenderer.invoke("study-note-read", { pdfPath });
  },
  studyNoteWrite(pdfPath, text, expectMtime) {
    return ipcRenderer.invoke("study-note-write", { pdfPath, text, expectMtime });
  },
  vaultInfo(pdfPath) {
    return ipcRenderer.invoke("vault-info", { pdfPath });
  },
  vaultNotes(pdfPath) {
    return ipcRenderer.invoke("vault-notes", { pdfPath });
  },
  readNoteImage(notePath, src) {
    return ipcRenderer.invoke("read-note-image", { notePath, src });
  },
  openNoteWindow(path, subpath = "") {
    return ipcRenderer.invoke("open-note-window", { path, subpath });
  },
  /** Pop-out note window: the user is closing it; answer with answerNoteWindowClose. */
  onNoteWindowCloseRequest(callback) {
    const handler = () => callback();
    ipcRenderer.on("note-window-close-request", handler);
    ipcRenderer.invoke("note-window-ready").catch(() => {});
    return () => ipcRenderer.removeListener("note-window-close-request", handler);
  },
  /** true = close, false = stay, "saving" = still writing, "asking" = dialog open. */
  answerNoteWindowClose(allow) {
    const value = allow === "saving" || allow === "asking" ? allow : Boolean(allow);
    return ipcRenderer.invoke("note-window-close-answer", value);
  },
  resolveNoteLink(fromPath, target) {
    return ipcRenderer.invoke("resolve-note-link", { fromPath, target });
  },
  noteStat(filePath) {
    return ipcRenderer.invoke("note-stat", filePath);
  },
  openPdfInMain(path, page = 0) {
    return ipcRenderer.invoke("open-pdf-in-main", { path, page });
  },
  writeBesidePdf(payload) {
    return ipcRenderer.invoke("write-beside-pdf", payload);
  },
  clipboardWriteImage(buffer) {
    return ipcRenderer.invoke("clipboard-write-image", buffer);
  },
  writeNewFileInFolder(rootPath, rel, buffer) {
    return ipcRenderer.invoke("write-new-file-in-folder", { rootPath, rel, buffer });
  },
  /** Home: move items of a pinned folder; onConflict "ask" reports taken names, "rename" numbers them. */
  homeMoveEntries(payload) {
    return ipcRenderer.invoke("home-move-entries", payload);
  },
  /** Home: send items of a pinned folder to the Recycle Bin. */
  homeTrashEntries(payload) {
    return ipcRenderer.invoke("home-trash-entries", payload);
  },
  homeEntryInfo(payload) {
    return ipcRenderer.invoke("home-entry-info", payload);
  },
  registerAsDefaultPdf() {
    return ipcRenderer.invoke("register-as-default-pdf");
  },
  openDefaultAppsSettings() {
    return ipcRenderer.invoke("open-default-apps-settings");
  },
  startGoogleOAuth(payload) {
    return ipcRenderer.invoke("start-google-oauth", payload);
  },
  clearGoogleOAuth(payload) {
    return ipcRenderer.invoke("clear-google-oauth", payload);
  },
  preferPdfiumViewer() {
    // Opt-in hint for renderer; app also auto-enables when electronAPI exists.
    return true;
  },
  aiHttp(payload) {
    return ipcRenderer.invoke("ai-http", payload);
  },
  async aiStream(payload, onChunk) {
    const requestId = String(payload?.requestId || "");
    const handler = (_event, msg) => {
      if (msg?.requestId === requestId && msg.type === "chunk") onChunk(msg.text);
    };
    ipcRenderer.on("ai-stream-event", handler);
    try {
      return await ipcRenderer.invoke("ai-stream-start", payload);
    } finally {
      ipcRenderer.removeListener("ai-stream-event", handler);
    }
  },
  aiStreamAbort(requestId) {
    return ipcRenderer.invoke("ai-stream-abort", requestId);
  },
  ollamaEnsureRunning() {
    return ipcRenderer.invoke("ollama-ensure-running");
  },
  ollamaInstalled() {
    return ipcRenderer.invoke("ollama-installed");
  },
  aiKeySet(provider, key) {
    return ipcRenderer.invoke("ai-key-set", { provider, key });
  },
  aiKeyStatus() {
    return ipcRenderer.invoke("ai-key-status");
  },
  aiKeyClear(provider) {
    return ipcRenderer.invoke("ai-key-clear", provider);
  },
  aiSystemInfo() {
    return ipcRenderer.invoke("ai-system-info");
  },
  aiModelStatus(payload) {
    return ipcRenderer.invoke("ai-model-status", payload);
  },
  async aiModelDownload(payload, onProgress) {
    const requestId = String(payload?.requestId || "");
    const handler = (_event, msg) => {
      if (msg?.requestId === requestId) onProgress?.({ loaded: msg.loaded, total: msg.total, file: msg.file });
    };
    ipcRenderer.on("ai-model-event", handler);
    try {
      return await ipcRenderer.invoke("ai-model-download", payload);
    } finally {
      ipcRenderer.removeListener("ai-model-event", handler);
    }
  },
  aiModelCancel(requestId) {
    return ipcRenderer.invoke("ai-model-cancel", requestId);
  },
  aiModelDelete(payload) {
    return ipcRenderer.invoke("ai-model-delete", payload);
  },
  aiBuiltinPost(msg) {
    return ipcRenderer.invoke("ai-builtin-post", msg);
  },
  aiBuiltinDispose() {
    return ipcRenderer.invoke("ai-builtin-dispose");
  },
  onAiBuiltinMessage(cb) {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on("ai-builtin-msg", handler);
    return () => ipcRenderer.removeListener("ai-builtin-msg", handler);
  },
  syncEngineEnsure() {
    return ipcRenderer.invoke("sync-engine-ensure");
  },
  syncEngineStatus() {
    return ipcRenderer.invoke("sync-engine-status");
  },
  syncEngineStop() {
    return ipcRenderer.invoke("sync-engine-stop");
  },
  syncApi(payload) {
    return ipcRenderer.invoke("sync-api", payload);
  },
  syncLoginGet() {
    return ipcRenderer.invoke("sync-login-get");
  },
  syncLoginSet(enabled) {
    return ipcRenderer.invoke("sync-login-set", enabled);
  },
  syncDefaultPaths() {
    return ipcRenderer.invoke("sync-default-paths");
  },
  syncPrepareFolder(dir) {
    return ipcRenderer.invoke("sync-prepare-folder", dir);
  },
  syncTopFolders(root) {
    return ipcRenderer.invoke("sync-top-folders", root);
  },
  /** Recolor the window's min/max/close buttons; resolves false when the window has native chrome. */
  setTitleBarColors(colors) {
    return ipcRenderer.invoke("window-chrome-colors", colors);
  },
});
