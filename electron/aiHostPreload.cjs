const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aiHost", {
  onMessage: (cb) => ipcRenderer.on("ai-builtin-to-worker", (_event, msg) => cb(msg)),
  send: (msg) => ipcRenderer.send("ai-builtin-from-worker", msg),
});
