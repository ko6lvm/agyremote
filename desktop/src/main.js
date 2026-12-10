"use strict";

const path = require("node:path");
const { fileURLToPath } = require("node:url");
const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  nativeTheme,
  safeStorage,
  screen,
  session,
  shell,
} = require("electron");
const {
  clampWindowBounds,
  formatHeadersText,
  getWindowFrameOptions,
  getWindowsTitleBarOverlay,
  isMatchingServerOrigin,
  normalizeServerUrl,
  parseCustomHeaders,
  ProfileStore,
  sanitizeTitleBarOverlayColors,
} = require("./config");

const PARTITION_NAME = "persist:agyremote";
const ALLOWED_PERMISSIONS = new Set([
  "notifications",
  "clipboard-read",
  "clipboard-sanitized-write",
]);

const CONNECT_HTML = path.join(__dirname, "connect.html");
const OFFLINE_HTML = path.join(__dirname, "offline.html");
const ICON_PNG = path.join(__dirname, "..", "assets", "icon.png");

const ALLOWED_LOCAL_FILES = new Set([
  path.resolve(CONNECT_HTML),
  path.resolve(OFFLINE_HTML),
]);

let mainWindow = null;
let profileStore = null;
let lastLoadError = null;
let boundsSaveTimer = null;
let lastWindowsOverlay = null;

function stripElectronUaToken() {
  const cleaned = String(app.userAgentFallback || "")
    .replace(/\s*Electron\/[^\s]+/gi, "")
    .replace(/\s*AgyRemote\/[^\s]+/gi, "")
    .replace(/\s*agyremote-desktop\/[^\s]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (cleaned) {
    app.userAgentFallback = cleaned;
  }
}

function getStartupBackgroundColor() {
  return nativeTheme.shouldUseDarkColors ? "#0b0b0c" : "#ffffff";
}

function applyWindowsTitleBarOverlay(overlay) {
  if (
    process.platform !== "win32" ||
    !mainWindow ||
    mainWindow.isDestroyed() ||
    typeof mainWindow.setTitleBarOverlay !== "function"
  ) {
    return;
  }
  const target = overlay || lastWindowsOverlay || getWindowsTitleBarOverlay(nativeTheme.shouldUseDarkColors);
  lastWindowsOverlay = target;
  try {
    mainWindow.setTitleBarOverlay(target);
  } catch {
    // Ignore transient frame states
  }
}

function isTrustedLocalUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.startsWith("file://")) {
    return false;
  }
  try {
    const resolved = path.resolve(fileURLToPath(rawUrl));
    return ALLOWED_LOCAL_FILES.has(resolved);
  } catch {
    return false;
  }
}

function assertLocalFileSender(event) {
  const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
  if (!isTrustedLocalUrl(senderUrl)) {
    throw new Error("Unauthorized IPC sender: local desktop view required.");
  }
}

function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl));
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

function isAllowedInWindowNavigation(rawUrl) {
  if (isTrustedLocalUrl(rawUrl)) return true;
  try {
    const parsed = new URL(String(rawUrl));
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function persistCurrentBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || !profileStore) return;
  const isMaximized = mainWindow.isMaximized();
  const bounds = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
  profileStore.setWindowBounds({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    isMaximized,
  });
}

function scheduleBoundsSave() {
  if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
  boundsSaveTimer = setTimeout(() => {
    boundsSaveTimer = null;
    persistCurrentBounds();
  }, 450);
}

function loadConnectScreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  lastLoadError = null;
  mainWindow.loadFile(CONNECT_HTML);
}

function loadOfflineScreen(errorInfo) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  lastLoadError = errorInfo || null;
  mainWindow.loadFile(OFFLINE_HTML);
}

function connectToProfile(profile) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!profile || !profile.url) {
    loadConnectScreen();
    return;
  }
  lastLoadError = null;
  mainWindow.loadURL(profile.url);
}

function configurePartitionSession() {
  const ses = session.fromPartition(PARTITION_NAME);
  ses.setUserAgent(app.userAgentFallback);

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const active = profileStore ? profileStore.getActiveProfile() : null;
    if (
      active &&
      Array.isArray(active.headers) &&
      active.headers.length > 0 &&
      isMatchingServerOrigin(details.url, active.url)
    ) {
      const requestHeaders = { ...details.requestHeaders };
      const existingByLower = new Map(
        Object.keys(requestHeaders).map((k) => [k.toLowerCase(), k]),
      );
      for (const h of active.headers) {
        const lower = h.name.toLowerCase();
        const existingKey = existingByLower.get(lower);
        if (existingKey && existingKey !== h.name) {
          delete requestHeaders[existingKey];
        }
        requestHeaders[h.name] = h.value;
        existingByLower.set(lower, h.name);
      }
      callback({ requestHeaders });
      return;
    }
    callback({ requestHeaders: details.requestHeaders });
  });

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (!ALLOWED_PERMISSIONS.has(permission)) {
      callback(false);
      return;
    }
    const active = profileStore ? profileStore.getActiveProfile() : null;
    const reqUrl = details?.requestingUrl || webContents?.getURL?.() || "";
    callback(Boolean(active && isMatchingServerOrigin(reqUrl, active.url)));
  });

  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    if (!ALLOWED_PERMISSIONS.has(permission)) {
      return false;
    }
    const active = profileStore ? profileStore.getActiveProfile() : null;
    const reqUrl = requestingOrigin || webContents?.getURL?.() || "";
    return Boolean(active && isMatchingServerOrigin(reqUrl, active.url));
  });
}

function buildApplicationMenu() {
  const isMac = process.platform === "darwin";

  const switchServerItem = {
    label: "Switch Server…",
    accelerator: "CmdOrCtrl+Shift+H",
    click: () => loadConnectScreen(),
  };

  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              switchServerItem,
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : [
          {
            label: "File",
            submenu: [
              switchServerItem,
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Reload",
          accelerator: "CmdOrCtrl+R",
          click: (_item, focusedWindow) => {
            const currentUrl = focusedWindow?.webContents?.getURL?.() || "";
            if (currentUrl && isTrustedLocalUrl(currentUrl) && path.resolve(fileURLToPath(currentUrl)) === path.resolve(OFFLINE_HTML)) {
              const active = profileStore?.getActiveProfile();
              if (active) {
                connectToProfile(active);
                return;
              }
            }
            focusedWindow?.webContents?.reload();
          },
        },
        {
          label: "Force Reload",
          accelerator: "CmdOrCtrl+Shift+R",
          click: (_item, focusedWindow) => {
            const currentUrl = focusedWindow?.webContents?.getURL?.() || "";
            if (currentUrl && isTrustedLocalUrl(currentUrl) && path.resolve(fileURLToPath(currentUrl)) === path.resolve(OFFLINE_HTML)) {
              const active = profileStore?.getActiveProfile();
              if (active) {
                connectToProfile(active);
                return;
              }
            }
            focusedWindow?.webContents?.reloadIgnoringCache();
          },
        },
        {
          label: "Toggle Developer Tools",
          accelerator: isMac ? "Alt+Command+I" : "Ctrl+Shift+I",
          click: (_item, focusedWindow) => {
            focusedWindow?.webContents?.toggleDevTools();
          },
        },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        ...(isMac ? [{ role: "zoom" }, { type: "separator" }, { role: "front" }] : [{ role: "close" }]),
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow() {
  const saved = profileStore.getWindowBounds();
  const display =
    Number.isFinite(saved.x) && Number.isFinite(saved.y)
      ? screen.getDisplayMatching({
          x: saved.x,
          y: saved.y,
          width: saved.width || 1220,
          height: saved.height || 800,
        })
      : screen.getPrimaryDisplay();

  const bounds = clampWindowBounds(saved, display?.workArea);
  const frameOptions = getWindowFrameOptions(process.platform, {
    isDark: nativeTheme.shouldUseDarkColors,
  });

  const winOptions = {
    title: "AgyRemote",
    width: bounds.width,
    height: bounds.height,
    minWidth: 640,
    minHeight: 480,
    show: false,
    ...frameOptions,
    backgroundColor: getStartupBackgroundColor(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: PARTITION_NAME,
      spellcheck: true,
    },
  };

  if (Number.isFinite(bounds.x) && Number.isFinite(bounds.y)) {
    winOptions.x = bounds.x;
    winOptions.y = bounds.y;
  }
  if (process.platform !== "darwin") {
    winOptions.icon = ICON_PNG;
  }

  mainWindow = new BrowserWindow(winOptions);

  mainWindow.on("page-title-updated", (event) => {
    event.preventDefault();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitle("AgyRemote");
    }
  });

  if (process.platform === "win32") {
    lastWindowsOverlay = frameOptions.titleBarOverlay || getWindowsTitleBarOverlay(nativeTheme.shouldUseDarkColors);
    if (typeof mainWindow.setMenuBarVisibility === "function") {
      mainWindow.setMenuBarVisibility(false);
    }
  }

  if (process.platform === "darwin" || process.platform === "win32") {
    const syncFullscreenState = (flag) => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send("agy:fullscreen-changed", Boolean(flag));
      }
    };
    const syncTrafficLights = () => {
      if (
        process.platform === "darwin" &&
        mainWindow &&
        !mainWindow.isDestroyed() &&
        frameOptions.trafficLightPosition &&
        typeof mainWindow.setWindowButtonPosition === "function"
      ) {
        mainWindow.setWindowButtonPosition(frameOptions.trafficLightPosition);
      }
    };
    mainWindow.on("enter-full-screen", () => syncFullscreenState(true));
    mainWindow.on("leave-full-screen", () => {
      syncFullscreenState(false);
      if (process.platform === "darwin") {
        syncTrafficLights();
      } else {
        applyWindowsTitleBarOverlay();
      }
    });
    mainWindow.on("restore", () => {
      if (process.platform === "darwin") {
        syncTrafficLights();
      } else {
        applyWindowsTitleBarOverlay();
      }
    });
    mainWindow.webContents.on("dom-ready", () => syncFullscreenState(mainWindow.isFullScreen()));
    mainWindow.webContents.on("did-finish-load", () => syncFullscreenState(mainWindow.isFullScreen()));
  }

  mainWindow.once("ready-to-show", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (bounds.isMaximized) {
      mainWindow.maximize();
    }
    mainWindow.show();
  });

  mainWindow.on("resize", scheduleBoundsSave);
  mainWindow.on("move", scheduleBoundsSave);
  mainWindow.on("maximize", scheduleBoundsSave);
  mainWindow.on("unmaximize", scheduleBoundsSave);
  mainWindow.on("close", () => {
    if (boundsSaveTimer) {
      clearTimeout(boundsSaveTimer);
      boundsSaveTimer = null;
    }
    persistCurrentBounds();
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
    lastWindowsOverlay = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedInWindowNavigation(url)) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    if (errorCode === -3) return; // ERR_ABORTED (e.g. redirect or user navigation)
    if (isTrustedLocalUrl(validatedURL)) return;
    loadOfflineScreen({
      url: validatedURL || profileStore.getActiveProfile()?.url || "",
      errorCode,
      errorDescription: errorDescription || "Network connection failed.",
    });
  });

  const active = profileStore.getActiveProfile();
  if (active && active.url) {
    connectToProfile(active);
  } else {
    loadConnectScreen();
  }
}

function serializeStateForView() {
  const active = profileStore.getActiveProfile();
  const profiles = profileStore.listProfiles().map((p) => ({
    id: p.id,
    name: p.name,
    url: p.url,
    headersText: formatHeadersText(p.headers),
    headerCount: p.headerCount,
    headersEncryptedOnDisk: p.headersEncryptedOnDisk,
    headerDecryptError: p.headerDecryptError,
    updatedAt: p.updatedAt,
  }));
  return {
    appVersion: app.getVersion(),
    platform: process.platform,
    activeProfileId: active?.id || null,
    profiles,
    encryption: profileStore.getEncryptionStatus(),
    lastLoadError,
  };
}

function registerIpcHandlers() {
  ipcMain.handle("agy:get-state", (event) => {
    assertLocalFileSender(event);
    return serializeStateForView();
  });

  ipcMain.handle("agy:get-app-info", (event) => {
    assertLocalFileSender(event);
    return {
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      electronVersion: process.versions.electron,
    };
  });

  ipcMain.handle("agy:save-profile", (event, payload) => {
    assertLocalFileSender(event);
    const saved = profileStore.upsertProfile({
      id: payload?.id || undefined,
      name: payload?.name,
      url: payload?.url,
      headers: payload?.headersText ?? payload?.headers ?? "",
    });
    if (payload?.connect !== false) {
      profileStore.setActiveProfile(saved.id);
      connectToProfile(saved);
    }
    return serializeStateForView();
  });

  ipcMain.handle("agy:delete-profile", (event, id) => {
    assertLocalFileSender(event);
    profileStore.deleteProfile(String(id || ""));
    return serializeStateForView();
  });

  ipcMain.handle("agy:connect-profile", (event, id) => {
    assertLocalFileSender(event);
    const active = profileStore.setActiveProfile(String(id || ""));
    connectToProfile(active);
    return { ok: true };
  });

  ipcMain.handle("agy:retry-active", (event) => {
    assertLocalFileSender(event);
    const active = profileStore.getActiveProfile();
    if (active) {
      connectToProfile(active);
    } else {
      loadConnectScreen();
    }
    return { ok: true };
  });

  ipcMain.handle("agy:open-connect", (event) => {
    assertLocalFileSender(event);
    loadConnectScreen();
    return { ok: true };
  });

  ipcMain.handle("agy:test-connection", async (event, payload) => {
    assertLocalFileSender(event);
    let normalizedUrl;
    let headers;
    try {
      normalizedUrl = normalizeServerUrl(payload?.url);
      headers = parseCustomHeaders(payload?.headersText ?? payload?.headers ?? "");
    } catch (err) {
      return { ok: false, message: err?.message || "Invalid configuration." };
    }

    const reqHeaders = {};
    for (const h of headers) {
      reqHeaders[h.name] = h.value;
    }

    const target = `${normalizedUrl.replace(/\/$/, "")}/api/health`;
    try {
      const resp = await fetch(target, {
        method: "GET",
        headers: reqHeaders,
        redirect: "manual",
        signal: AbortSignal.timeout(7000),
      });

      if (resp.status >= 200 && resp.status < 300) {
        let versionHint = "";
        try {
          const data = await resp.json();
          if (data?.version) versionHint = ` (server v${data.version})`;
        } catch {
          // Non-JSON 2xx response
        }
        return {
          ok: true,
          status: resp.status,
          message: `Reachable${versionHint} — HTTP ${resp.status}.`,
        };
      }

      if (resp.status >= 300 && resp.status < 400) {
        return {
          ok: true,
          status: resp.status,
          message: `Reachable (HTTP ${resp.status} redirect — interactive SSO login will open in window).`,
        };
      }

      if (resp.status === 401 || resp.status === 403) {
        return {
          ok: true,
          status: resp.status,
          message: `Server responded HTTP ${resp.status} (authentication required when connecting).`,
        };
      }

      return {
        ok: false,
        status: resp.status,
        message: `Server returned HTTP ${resp.status}.`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err?.message || "Failed to reach server.",
      };
    }
  });

  ipcMain.on("agy:titlebar-overlay-theme", (event, payload) => {
    if (process.platform !== "win32" || !mainWindow || mainWindow.isDestroyed()) return;
    if (event.sender !== mainWindow.webContents) return;
    if (mainWindow.webContents.mainFrame && event.senderFrame !== mainWindow.webContents.mainFrame) {
      return;
    }
    const overlay = sanitizeTitleBarOverlayColors(payload);
    if (!overlay) return;
    if (
      lastWindowsOverlay &&
      lastWindowsOverlay.color === overlay.color &&
      lastWindowsOverlay.symbolColor === overlay.symbolColor &&
      lastWindowsOverlay.height === overlay.height
    ) {
      return;
    }
    applyWindowsTitleBarOverlay(overlay);
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.setName("AgyRemote");
  stripElectronUaToken();

  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    profileStore = new ProfileStore({
      userDataDir: app.getPath("userData"),
      safeStorage,
    });
    configurePartitionSession();
    buildApplicationMenu();
    registerIpcHandlers();
    createMainWindow();

    nativeTheme.on("updated", () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      try {
        mainWindow.setBackgroundColor(getStartupBackgroundColor());
      } catch {
        // Ignore unsupported state
      }
      if (process.platform === "win32") {
        applyWindowsTitleBarOverlay(getWindowsTitleBarOverlay(nativeTheme.shouldUseDarkColors));
      }
    });

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
