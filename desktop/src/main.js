"use strict";

const path = require("node:path");
const { spawn } = require("node:child_process");
const { fileURLToPath } = require("node:url");
const {
  app,
  BrowserWindow,
  Menu,
  dialog,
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
const {
  checkForUpdates,
  downloadAndVerifyAsset,
  loadBuildUpdateDefaults,
  replaceLinuxAppImage,
  resolveDownloadPageUrl,
} = require("./updater");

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
const buildUpdateDefaults = loadBuildUpdateDefaults();
let lastUpdateCheckResult = null;
let updateRuntime = {
  status: "idle",
  busy: false,
  lastCheckedAt: null,
  availableUpdate: null,
  downloadProgress: null,
  error: null,
};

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

  const checkUpdatesItem = {
    label: "Check for Updates…",
    click: () => {
      void runUpdateCheck({ interactive: true, respectSkipped: false });
    },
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
              checkUpdatesItem,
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
              checkUpdatesItem,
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

function getEffectiveUpdateConfig() {
  const settings = profileStore
    ? profileStore.getUpdateSettings()
    : { feedUrlOverride: "", channel: null, autoCheckOnStartup: false, skippedVersion: "" };
  const effectiveFeedUrl = settings.feedUrlOverride || buildUpdateDefaults.feedUrl || "";
  const effectiveChannel = settings.channel || buildUpdateDefaults.channel || "stable";
  let downloadPageUrl = "";
  if (effectiveFeedUrl) {
    try {
      downloadPageUrl = resolveDownloadPageUrl(effectiveFeedUrl);
    } catch {
      downloadPageUrl = "";
    }
  }
  return {
    settings,
    effectiveFeedUrl,
    effectiveChannel,
    downloadPageUrl,
    buildDefaults: buildUpdateDefaults,
  };
}

function serializeUpdateState() {
  const cfg = getEffectiveUpdateConfig();
  return {
    status: updateRuntime.status,
    busy: updateRuntime.busy,
    lastCheckedAt: updateRuntime.lastCheckedAt,
    availableUpdate: updateRuntime.availableUpdate,
    downloadProgress: updateRuntime.downloadProgress,
    error: updateRuntime.error,
    effectiveFeedUrl: cfg.effectiveFeedUrl,
    effectiveChannel: cfg.effectiveChannel,
    downloadPageUrl: cfg.downloadPageUrl,
    buildDefaults: {
      feedUrl: cfg.buildDefaults.feedUrl,
      channel: cfg.buildDefaults.channel,
      commitSha: cfg.buildDefaults.commitSha,
      builtAt: cfg.buildDefaults.builtAt,
    },
    settings: cfg.settings,
  };
}

function broadcastUpdateStateToLocalView() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  const currentUrl = mainWindow.webContents.getURL() || "";
  if (!isTrustedLocalUrl(currentUrl)) return;
  mainWindow.webContents.send("agy:update-state", serializeUpdateState());
}

function setUpdateRuntime(patch) {
  updateRuntime = { ...updateRuntime, ...patch };
  broadcastUpdateStateToLocalView();
}

function getDialogParent() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
}

async function showUpdateDialog(options) {
  const parent = getDialogParent();
  return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
}

function serializeAvailableUpdateInfo(result, fallbackChannel) {
  const { manifest, asset, updateKey } = result;
  return {
    version: manifest.version,
    channel: manifest.channel || fallbackChannel,
    commitSha: manifest.commitSha,
    publishedAt: manifest.publishedAt,
    notes: manifest.notes,
    updateKey,
    filename: asset.filename,
    size: asset.size,
    packageType: asset.packageType,
    sha256: asset.sha256,
  };
}

async function runDownloadAndInstall({ interactive = true } = {}) {
  if (updateRuntime.busy) {
    return serializeUpdateState();
  }
  if (!lastUpdateCheckResult?.available || !lastUpdateCheckResult?.asset) {
    const msg = "No pending desktop update is ready. Check for updates first.";
    setUpdateRuntime({ status: "error", busy: false, error: msg });
    if (interactive) {
      await showUpdateDialog({ type: "error", title: "Update Unavailable", message: msg });
    }
    return serializeUpdateState();
  }

  const { asset, manifest } = lastUpdateCheckResult;
  setUpdateRuntime({
    status: "downloading",
    busy: true,
    downloadProgress: { downloadedBytes: 0, totalBytes: asset.size, ratio: 0 },
    error: null,
  });

  try {
    const destDir = path.join(app.getPath("userData"), "updates");
    const result = await downloadAndVerifyAsset(asset, {
      destDir,
      onProgress: (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setProgressBar(progress.ratio);
        }
        setUpdateRuntime({ downloadProgress: progress });
      },
    });

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setProgressBar(-1);
    }

    if (profileStore && profileStore.getUpdateSettings().skippedVersion) {
      profileStore.setUpdateSettings({ skippedVersion: "" });
    }

    setUpdateRuntime({
      status: "downloaded",
      busy: false,
      downloadProgress: { downloadedBytes: result.bytes, totalBytes: asset.size, ratio: 1 },
      error: null,
    });

    if (process.platform === "linux") {
      if (asset.packageType === "appimage" && process.env.APPIMAGE) {
        const appImageTarget = process.env.APPIMAGE;
        try {
          replaceLinuxAppImage(result.filePath, appImageTarget);
          const choice = await showUpdateDialog({
            type: "info",
            title: "Update Ready",
            message: `AgyRemote v${manifest.version} was downloaded, verified, and installed.`,
            detail: `Replaced ${appImageTarget}. Restart now to run the updated version.`,
            buttons: ["Restart Now", "Later"],
            defaultId: 0,
            cancelId: 1,
          });
          if (choice.response === 0) {
            app.relaunch({ execPath: appImageTarget });
            app.exit(0);
          }
          return serializeUpdateState();
        } catch (replaceErr) {
          shell.showItemInFolder(result.filePath);
          await showUpdateDialog({
            type: "warning",
            title: "Manual AppImage Replacement Required",
            message: `AgyRemote v${manifest.version} was downloaded and verified, but could not replace ${appImageTarget}.`,
            detail: `${replaceErr?.message || "Permission denied."}\n\nVerified file:\n${result.filePath}`,
            buttons: ["OK"],
          });
          return serializeUpdateState();
        }
      }

      shell.showItemInFolder(result.filePath);
      const installHint =
        asset.packageType === "deb"
          ? `Install from terminal with:\nsudo apt install ./${asset.filename}`
          : "Mark it executable if needed and launch the new AppImage.";
      await showUpdateDialog({
        type: "info",
        title: "Update Downloaded & Verified",
        message: `AgyRemote v${manifest.version} passed SHA-256 verification.`,
        detail: `Saved to:\n${result.filePath}\n\n${installHint}`,
        buttons: ["OK"],
      });
      return serializeUpdateState();
    }

    if (process.platform === "win32") {
      if (asset.packageType === "nsis") {
        const choice = await showUpdateDialog({
          type: "info",
          title: "Ready to Install Update",
          message: `AgyRemote v${manifest.version} was downloaded and verified (SHA-256).`,
          detail: "Launch the installer now and quit AgyRemote so files can be updated cleanly?",
          buttons: ["Launch Installer & Quit", "Show in Folder", "Cancel"],
          defaultId: 0,
          cancelId: 2,
        });
        if (choice.response === 0) {
          const child = spawn(result.filePath, [], {
            detached: true,
            stdio: "ignore",
          });
          child.unref();
          app.quit();
        } else if (choice.response === 1) {
          shell.showItemInFolder(result.filePath);
        }
        return serializeUpdateState();
      }

      shell.showItemInFolder(result.filePath);
      await showUpdateDialog({
        type: "info",
        title: "Portable Build Downloaded & Verified",
        message: `AgyRemote v${manifest.version} passed SHA-256 verification.`,
        detail: `Close AgyRemote and replace your current portable executable with:\n${result.filePath}`,
        buttons: ["OK"],
      });
      return serializeUpdateState();
    }

    if (process.platform === "darwin") {
      const openErr = await shell.openPath(result.filePath);
      if (openErr) {
        shell.showItemInFolder(result.filePath);
      }
      const choice = await showUpdateDialog({
        type: "info",
        title: "Update Downloaded & Verified",
        message: `AgyRemote v${manifest.version} opened in Finder.`,
        detail: "Drag AgyRemote into Applications to finish updating, then reopen the app.",
        buttons: ["Quit AgyRemote Now", "Keep Running"],
        defaultId: 0,
        cancelId: 1,
      });
      if (choice.response === 0) {
        app.quit();
      }
      return serializeUpdateState();
    }

    shell.showItemInFolder(result.filePath);
    return serializeUpdateState();
  } catch (err) {
    const msg = err?.message || "Failed to download desktop update.";
    setUpdateRuntime({
      status: "error",
      busy: false,
      downloadProgress: null,
      error: msg,
    });
    if (interactive) {
      await showUpdateDialog({
        type: "error",
        title: "Update Download Failed",
        message: msg,
      });
    }
    return serializeUpdateState();
  } finally {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setProgressBar(-1);
    }
  }
}

async function runUpdateCheck({ interactive = false, respectSkipped = true, promptOnFound = true } = {}) {
  if (updateRuntime.busy) {
    if (interactive) {
      await showUpdateDialog({
        type: "info",
        title: "Update in Progress",
        message: "An update check or download is already in progress.",
      });
    }
    return serializeUpdateState();
  }

  const cfg = getEffectiveUpdateConfig();
  if (!cfg.effectiveFeedUrl) {
    setUpdateRuntime({
      status: "unconfigured",
      busy: false,
      availableUpdate: null,
      downloadProgress: null,
      error: null,
    });
    if (interactive) {
      const choice = await showUpdateDialog({
        type: "info",
        title: "Update Link Not Configured",
        message: "No desktop update feed URL is configured yet.",
        detail: "Open Switch Server (Ctrl/Cmd+Shift+H) and enter your Update Feed URL under Desktop Updates.",
        buttons: ["Open Switch Server", "OK"],
        defaultId: 0,
        cancelId: 1,
      });
      if (choice.response === 0) {
        loadConnectScreen();
      }
    }
    return serializeUpdateState();
  }

  setUpdateRuntime({
    status: "checking",
    busy: true,
    downloadProgress: null,
    error: null,
  });

  try {
    const res = await checkForUpdates({
      currentVersion: app.getVersion(),
      currentCommitSha: buildUpdateDefaults.commitSha,
      currentBuiltAt: buildUpdateDefaults.builtAt,
      feedUrl: cfg.effectiveFeedUrl,
      channel: cfg.effectiveChannel,
    });
    lastUpdateCheckResult = res;
    const checkedAt = new Date().toISOString();
    const isSkipped = Boolean(
      respectSkipped &&
        res.available &&
        cfg.settings.skippedVersion &&
        cfg.settings.skippedVersion === res.updateKey,
    );

    if (res.available) {
      const availableInfo = serializeAvailableUpdateInfo(res, cfg.effectiveChannel);
      setUpdateRuntime({
        status: "available",
        busy: false,
        lastCheckedAt: checkedAt,
        availableUpdate: availableInfo,
        downloadProgress: null,
        error: null,
      });

      if (promptOnFound && !isSkipped) {
        const notesExcerpt = res.manifest.notes
          ? `\n\nRelease notes:\n${res.manifest.notes.slice(0, 500)}`
          : "";
        const buttons = respectSkipped
          ? ["Download & Install", "Later", "Skip This Version"]
          : ["Download & Install", "Later"];
        const choice = await showUpdateDialog({
          type: "info",
          title: "Desktop Update Available",
          message: `AgyRemote v${availableInfo.version} (${availableInfo.channel}) is available.`,
          detail: `Current version: v${app.getVersion()}\nInstaller: ${availableInfo.filename}${notesExcerpt}`,
          buttons,
          defaultId: 0,
          cancelId: 1,
        });
        if (choice.response === 0) {
          await runDownloadAndInstall({ interactive: true });
        } else if (respectSkipped && choice.response === 2 && profileStore) {
          profileStore.setUpdateSettings({ skippedVersion: res.updateKey });
          broadcastUpdateStateToLocalView();
        }
      }
      return serializeUpdateState();
    }

    if (res.reason === "no_matching_asset") {
      const msg = `Manifest v${res.manifest.version} (${cfg.effectiveChannel}) has no installer for ${process.platform}/${process.arch}.`;
      setUpdateRuntime({
        status: "error",
        busy: false,
        lastCheckedAt: checkedAt,
        availableUpdate: null,
        downloadProgress: null,
        error: msg,
      });
      if (interactive) {
        await showUpdateDialog({
          type: "info",
          title: "No Matching Installer",
          message: "No installer available for this platform.",
          detail: msg,
          buttons: ["OK"],
        });
      }
      return serializeUpdateState();
    }

    setUpdateRuntime({
      status: "up_to_date",
      busy: false,
      lastCheckedAt: checkedAt,
      availableUpdate: null,
      downloadProgress: null,
      error: null,
    });

    if (interactive) {
      await showUpdateDialog({
        type: "info",
        title: "You're Up to Date",
        message: "AgyRemote Desktop is up to date.",
        detail: `You are running AgyRemote v${app.getVersion()} (${cfg.effectiveChannel}).`,
        buttons: ["OK"],
      });
    }
    return serializeUpdateState();
  } catch (err) {
    const msg = err?.message || "Failed to check for updates.";
    setUpdateRuntime({
      status: "error",
      busy: false,
      lastCheckedAt: new Date().toISOString(),
      downloadProgress: null,
      error: msg,
    });
    if (interactive) {
      await showUpdateDialog({
        type: "error",
        title: "Update Check Failed",
        message: msg,
      });
    }
    return serializeUpdateState();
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
    update: serializeUpdateState(),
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

  ipcMain.handle("agy:save-update-settings", (event, payload) => {
    assertLocalFileSender(event);
    profileStore.setUpdateSettings({
      feedUrlOverride: payload?.feedUrlOverride,
      channel: payload?.channel,
      autoCheckOnStartup: Boolean(payload?.autoCheckOnStartup),
    });
    lastUpdateCheckResult = null;
    setUpdateRuntime({
      status: "idle",
      availableUpdate: null,
      downloadProgress: null,
      error: null,
    });
    return serializeUpdateState();
  });

  ipcMain.handle("agy:check-updates", async (event) => {
    assertLocalFileSender(event);
    return runUpdateCheck({ interactive: false, respectSkipped: false, promptOnFound: false });
  });

  ipcMain.handle("agy:install-update", async (event) => {
    assertLocalFileSender(event);
    return runDownloadAndInstall({ interactive: true });
  });

  ipcMain.handle("agy:open-external", async (event, rawUrl) => {
    assertLocalFileSender(event);
    if (!isAllowedExternalUrl(rawUrl)) {
      throw new Error("Invalid external URL.");
    }
    const parsed = new URL(String(rawUrl));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Only http:// and https:// URLs can be opened externally.");
    }
    await shell.openExternal(parsed.toString());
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

    const startupCfg = getEffectiveUpdateConfig();
    if (startupCfg.settings.autoCheckOnStartup && startupCfg.effectiveFeedUrl) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          void runUpdateCheck({ interactive: false, respectSkipped: true, promptOnFound: true });
        }
      }, 5000);
    }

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
