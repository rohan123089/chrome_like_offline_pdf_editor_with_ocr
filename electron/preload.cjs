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
  registerAsDefaultPdf() {
    return ipcRenderer.invoke("register-as-default-pdf");
  },
  openDefaultAppsSettings() {
    return ipcRenderer.invoke("open-default-apps-settings");
  },
  startGoogleOAuth(payload) {
    return ipcRenderer.invoke("start-google-oauth", payload);
  },
  preferPdfiumViewer() {
    // Opt-in hint for renderer; app also auto-enables when electronAPI exists.
    return true;
  },
  agentDebugLog(payload) {
    return ipcRenderer.invoke("agent-debug-log", payload);
  },
});
