"use strict";
const { contextBridge, ipcRenderer } = require("electron");
const call = (ch) => (p) => ipcRenderer.invoke(ch, p || {});
contextBridge.exposeInMainWorld("electronAPI", {
  todoScan: () => ipcRenderer.invoke("todo-scan"),
  todoEdit: call("todo-edit"),
  todoListsLoad: () => ipcRenderer.invoke("todo-lists-load"),
  todoListsSave: call("todo-lists-save"),
  todoAdd: call("todo-add"),
});
