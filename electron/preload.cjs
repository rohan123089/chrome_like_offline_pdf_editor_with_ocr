const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  onOpenPdfPath(callback) {
    const handler = (_event, filePath) => callback(filePath);
    ipcRenderer.on("open-pdf-path", handler);
    return () => ipcRenderer.removeListener("open-pdf-path", handler);
  },
  onConfirmCloseIfDirty(callback) {
    const handler = (_event, askId) => callback(askId);
    ipcRenderer.on("confirm-close-if-dirty", handler);
    return () => ipcRenderer.removeListener("confirm-close-if-dirty", handler);
  },
  answerConfirmClose(allow) {
    return ipcRenderer.invoke("confirm-close-answer", Boolean(allow));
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
    const handler = (_event, rootPath) => callback(rootPath);
    ipcRenderer.on("folder-changed", handler);
    return () => ipcRenderer.removeListener("folder-changed", handler);
  },
  showInFolder(filePath) {
    return ipcRenderer.invoke("show-in-folder", filePath);
  },
  readTextFile(filePath, maxBytes) {
    return ipcRenderer.invoke("read-text-file", { filePath, maxBytes });
  },
  openInObsidian(filePath) {
    return ipcRenderer.invoke("open-in-obsidian", filePath);
  },
  openExternalUrl(url) {
    return ipcRenderer.invoke("open-external-url", url);
  },
  writeNewFileInFolder(rootPath, rel, buffer) {
    return ipcRenderer.invoke("write-new-file-in-folder", { rootPath, rel, buffer });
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
  agentDebugLog(payload) {
    return ipcRenderer.invoke("agent-debug-log", payload);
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
});
