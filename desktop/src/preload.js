"use strict";

const { contextBridge, ipcRenderer } = require("electron");

if (window.location.protocol === "file:") {
  contextBridge.exposeInMainWorld("agyDesktop", {
    getState: () => ipcRenderer.invoke("agy:get-state"),
    saveProfile: (payload) => ipcRenderer.invoke("agy:save-profile", payload),
    deleteProfile: (id) => ipcRenderer.invoke("agy:delete-profile", id),
    connectProfile: (id) => ipcRenderer.invoke("agy:connect-profile", id),
    testConnection: (payload) => ipcRenderer.invoke("agy:test-connection", payload),
    retryActiveProfile: () => ipcRenderer.invoke("agy:retry-active"),
    openConnectScreen: () => ipcRenderer.invoke("agy:open-connect"),
    getAppInfo: () => ipcRenderer.invoke("agy:get-app-info"),
  });
}
