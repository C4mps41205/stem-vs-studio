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
    beginStream: (name) => ipcRenderer.invoke("file:begin-stream", name),
    writeStream: (id, chunk) => ipcRenderer.invoke("file:write-stream", id, chunk),
    endStream: (id) => ipcRenderer.invoke("file:end-stream", id),
    abortStream: (id) => ipcRenderer.invoke("file:abort-stream", id),
  },
  externalLinks: {
    open: (url) => ipcRenderer.invoke("link:open", url),
  },
});
