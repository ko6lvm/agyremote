"use strict";

const { contextBridge, ipcRenderer } = require("electron");

if (process.platform === "darwin") {
  let isFullscreen = false;

  const applyMacTitlebarDataset = () => {
    const root = document.documentElement;
    if (!root) return false;
    root.dataset.desktopTitlebar = "macos-inset";
    root.dataset.desktopFullscreen = isFullscreen ? "true" : "false";
    return true;
  };

  if (!applyMacTitlebarDataset()) {
    let observer = null;
    if (typeof MutationObserver === "function") {
      observer = new MutationObserver(() => {
        if (applyMacTitlebarDataset()) {
          observer.disconnect();
        }
      });
      observer.observe(document, { childList: true });
    }
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        if (applyMacTitlebarDataset() && observer) {
          observer.disconnect();
        }
      },
      { once: true },
    );
  }

  ipcRenderer.on("agy:fullscreen-changed", (_event, nextFullscreen) => {
    isFullscreen = Boolean(nextFullscreen);
    applyMacTitlebarDataset();
  });
}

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
