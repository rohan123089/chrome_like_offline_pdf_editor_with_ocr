const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  onOpenPdfPath(callback) {
    const handler = (_event, filePath) => callback(filePath);
    ipcRenderer.on("open-pdf-path", handler);
    return () => ipcRenderer.removeListener("open-pdf-path", handler);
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
  registerAsDefaultPdf() {
    return ipcRenderer.invoke("register-as-default-pdf");
  },
  openDefaultAppsSettings() {
    return ipcRenderer.invoke("open-default-apps-settings");
  },
});
