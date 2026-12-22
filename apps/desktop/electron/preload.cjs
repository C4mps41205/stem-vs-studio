"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("svsDesktop", {
  tokenStorage: {
    get: () => ipcRenderer.invoke("token:get"),
    set: (token) => ipcRenderer.invoke("token:set", token),
    delete: () => ipcRenderer.invoke("token:delete"),
  },
  fileSaver: {
    saveBlob: (name, data) => ipcRenderer.invoke("file:save-blob", name, data),
    saveUrl: (url, name) => ipcRenderer.invoke("file:save-url", url, name),
  },
  externalLinks: {
    open: (url) => ipcRenderer.invoke("link:open", url),
  },
});
