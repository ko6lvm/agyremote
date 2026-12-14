"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const titlebarMode =
  process.platform === "darwin"
    ? "macos-inset"
    : process.platform === "win32"
      ? "windows-overlay"
      : "";

if (titlebarMode) {
  let isFullscreen = false;
  let onLeaveFullscreenSync = null;

  const applyTitlebarDataset = () => {
    const root = document.documentElement;
    if (!root) return false;
    root.dataset.desktopTitlebar = titlebarMode;
    root.dataset.desktopFullscreen = isFullscreen ? "true" : "false";
    return true;
  };

  if (!applyTitlebarDataset()) {
    let observer = null;
    if (typeof MutationObserver === "function") {
      observer = new MutationObserver(() => {
        if (applyTitlebarDataset()) {
          observer.disconnect();
        }
      });
      observer.observe(document, { childList: true });
    }
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        if (applyTitlebarDataset() && observer) {
          observer.disconnect();
        }
      },
      { once: true },
    );
  }

  ipcRenderer.on("agy:fullscreen-changed", (_event, nextFullscreen) => {
    isFullscreen = Boolean(nextFullscreen);
    applyTitlebarDataset();
    if (!isFullscreen && typeof onLeaveFullscreenSync === "function") {
      onLeaveFullscreenSync();
    }
  });

  if (process.platform === "win32") {
    const parseOpaqueCssRgbToHex = (cssColor) => {
      if (typeof cssColor !== "string") return null;
      const match = cssColor
        .trim()
        .match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
      if (!match) return null;
      if (match[4] !== undefined) {
        const rawAlpha = match[4];
        const alpha = rawAlpha.endsWith("%") ? Number.parseFloat(rawAlpha) / 100 : Number.parseFloat(rawAlpha);
        if (!Number.isFinite(alpha) || alpha < 0.99) return null;
      }
      const toHex = (val) => {
        const n = Math.max(0, Math.min(255, Math.round(Number.parseFloat(val))));
        if (!Number.isFinite(n)) return null;
        return n.toString(16).padStart(2, "0");
      };
      const r = toHex(match[1]);
      const g = toHex(match[2]);
      const b = toHex(match[3]);
      if (r === null || g === null || b === null) return null;
      return `#${r}${g}${b}`;
    };

    const resolveTopRightOverlayColors = () => {
      const root = document.documentElement;
      const body = document.body;
      const candidates = [];

      if (body) {
        const inspector = document.getElementById("inspector");
        const inspectorActive = Boolean(
          inspector && !body.classList.contains("inspector-collapsed") && !body.classList.contains("in-usage"),
        );
        if (inspectorActive) {
          candidates.push(inspector.querySelector(".inspector-header"), inspector);
        } else if (body.classList.contains("in-usage")) {
          candidates.push(document.querySelector(".usage-header"));
        } else {
          candidates.push(document.querySelector(".topbar"));
        }
        candidates.push(body);
      }
      if (root) {
        candidates.push(root);
      }

      let color = null;
      for (const el of candidates) {
        if (!el) continue;
        try {
          const parsed = parseOpaqueCssRgbToHex(window.getComputedStyle(el).backgroundColor);
          if (parsed) {
            color = parsed;
            break;
          }
        } catch {
          // Ignore detached elements
        }
      }

      let symbolColor = null;
      for (const el of [body, root]) {
        if (!el) continue;
        try {
          const parsed = parseOpaqueCssRgbToHex(window.getComputedStyle(el).color);
          if (parsed) {
            symbolColor = parsed;
            break;
          }
        } catch {
          // Ignore
        }
      }

      const sysDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
      return {
        color: color || (sysDark ? "#0b0b0c" : "#ffffff"),
        symbolColor: symbolColor || (sysDark ? "#f0f0f2" : "#161616"),
      };
    };

    let overlaySyncScheduled = false;
    let lastSentKey = "";
    const syncOverlayColors = () => {
      overlaySyncScheduled = false;
      if (isFullscreen) return;
      const next = resolveTopRightOverlayColors();
      const key = `${next.color}|${next.symbolColor}`;
      if (key === lastSentKey) return;
      lastSentKey = key;
      ipcRenderer.send("agy:titlebar-overlay-theme", next);
    };

    const scheduleOverlaySync = () => {
      if (overlaySyncScheduled) return;
      overlaySyncScheduled = true;
      if (typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(syncOverlayColors);
      } else {
        syncOverlayColors();
      }
    };
    onLeaveFullscreenSync = scheduleOverlaySync;

    const setupOverlayObservers = () => {
      if (typeof MutationObserver === "function") {
        if (document.documentElement) {
          new MutationObserver(scheduleOverlaySync).observe(document.documentElement, {
            attributes: true,
            attributeFilter: ["style", "data-bg-theme", "data-accent", "class", "data-desktop-fullscreen"],
          });
        }
        if (document.body) {
          new MutationObserver(scheduleOverlaySync).observe(document.body, {
            attributes: true,
            attributeFilter: ["class", "style"],
          });
        }
        let observedMeta = null;
        const attachMetaObserver = () => {
          const meta = document.querySelector?.('meta[name="color-scheme"]');
          if (meta && meta !== observedMeta) {
            observedMeta = meta;
            new MutationObserver(scheduleOverlaySync).observe(meta, {
              attributes: true,
              attributeFilter: ["content"],
            });
          }
        };
        attachMetaObserver();
        if (document.head) {
          new MutationObserver(() => {
            attachMetaObserver();
            scheduleOverlaySync();
          }).observe(document.head, { childList: true });
        }
      }
      window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", scheduleOverlaySync);
      window.addEventListener("load", scheduleOverlaySync);
      window.addEventListener("resize", scheduleOverlaySync);
      scheduleOverlaySync();
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", setupOverlayObservers, { once: true });
    } else {
      setupOverlayObservers();
    }
  }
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
    saveUpdateSettings: (payload) => ipcRenderer.invoke("agy:save-update-settings", payload),
    checkForUpdates: () => ipcRenderer.invoke("agy:check-updates"),
    installUpdate: () => ipcRenderer.invoke("agy:install-update"),
    openExternalUrl: (url) => ipcRenderer.invoke("agy:open-external", url),
    onUpdateState: (callback) => {
      if (typeof callback !== "function") return () => {};
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("agy:update-state", listener);
      return () => ipcRenderer.removeListener("agy:update-state", listener);
    },
  });
}
