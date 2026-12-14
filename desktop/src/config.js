"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const UNSAFE_HEADER_NAMES = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "upgrade",
  "origin",
  "cookie",
]);

const HEADER_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const VALID_UPDATE_CHANNELS = new Set(["stable", "beta"]);

const DEFAULT_WINDOW_BOUNDS = Object.freeze({
  width: 1220,
  height: 800,
  minWidth: 640,
  minHeight: 480,
});

const MAC_TRAFFIC_LIGHT_POSITION = Object.freeze({ x: 16, y: 19 });
const WIN_TITLEBAR_OVERLAY_HEIGHT = 40;
const TITLEBAR_THEME_PALETTE = Object.freeze({
  light: Object.freeze({ color: "#ffffff", symbolColor: "#161616" }),
  dark: Object.freeze({ color: "#0b0b0c", symbolColor: "#f0f0f2" }),
});
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Returns default Windows titleBarOverlay configuration for light or dark theme.
 */
function getWindowsTitleBarOverlay(isDark = false) {
  const palette = isDark ? TITLEBAR_THEME_PALETTE.dark : TITLEBAR_THEME_PALETTE.light;
  return {
    color: palette.color,
    symbolColor: palette.symbolColor,
    height: WIN_TITLEBAR_OVERLAY_HEIGHT,
  };
}

/**
 * Validates and normalizes opaque 6-digit hex colors for setTitleBarOverlay().
 */
function sanitizeTitleBarOverlayColors(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (typeof payload.color !== "string" || typeof payload.symbolColor !== "string") return null;
  if (/[\r\n\0]/.test(payload.color) || /[\r\n\0]/.test(payload.symbolColor)) return null;
  const color = payload.color.trim();
  const symbolColor = payload.symbolColor.trim();
  if (!HEX_COLOR_RE.test(color) || !HEX_COLOR_RE.test(symbolColor)) return null;
  return {
    color: color.toLowerCase(),
    symbolColor: symbolColor.toLowerCase(),
    height: WIN_TITLEBAR_OVERLAY_HEIGHT,
  };
}

/**
 * Returns BrowserWindow title-bar configuration for the given platform.
 */
function getWindowFrameOptions(platform = process.platform, options = {}) {
  if (platform === "darwin") {
    return {
      titleBarStyle: "hidden",
      trafficLightPosition: {
        x: MAC_TRAFFIC_LIGHT_POSITION.x,
        y: MAC_TRAFFIC_LIGHT_POSITION.y,
      },
    };
  }
  if (platform === "win32") {
    return {
      titleBarStyle: "hidden",
      titleBarOverlay: getWindowsTitleBarOverlay(Boolean(options?.isDark)),
      autoHideMenuBar: true,
    };
  }
  return { titleBarStyle: "default" };
}

function isLocalHostname(hostPart) {
  const lower = String(hostPart || "").toLowerCase();
  return (
    lower === "localhost" ||
    lower.startsWith("localhost:") ||
    lower === "127.0.0.1" ||
    lower.startsWith("127.0.0.1:") ||
    lower === "[::1]" ||
    lower.startsWith("[::1]:")
  );
}

/**
 * Normalizes and validates a user-provided AgyRemote server URL.
 * Accepts http:// or https:// (defaulting to http:// for loopback, https:// otherwise).
 * Rejects embedded credentials, non-HTTP schemes, and invalid URLs.
 */
function normalizeServerUrl(raw) {
  const rawStr = String(raw || "");
  if (/[\r\n\0]/.test(rawStr)) {
    throw new Error("Server URL contains invalid control characters.");
  }
  const trimmed = rawStr.trim();
  if (!trimmed) {
    throw new Error("Server URL is required.");
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    // Reject scheme-like prefixes such as javascript:foo or file:///path before prepending.
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate) && !/^[^/]+:\d+(\/|$)/.test(candidate)) {
      throw new Error("Only http:// and https:// server URLs are supported.");
    }
    const hostToken = candidate.split("/")[0];
    candidate = `${isLocalHostname(hostToken) ? "http" : "https"}://${candidate}`;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("Invalid server URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// server URLs are supported.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Embedded username/password credentials in server URL are not allowed.");
  }
  if (!parsed.hostname) {
    throw new Error("Server URL must include a hostname.");
  }

  parsed.hash = "";
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = cleanPath || "/";
  const formatted = parsed.toString();
  return parsed.pathname === "/" && !parsed.search ? formatted.replace(/\/$/, "") : formatted;
}

/**
 * Normalizes and validates an update feed URL.
 * Empty input returns "". Non-loopback URLs strictly require https://.
 */
function normalizeUpdateFeedUrl(raw) {
  const rawStr = String(raw ?? "");
  if (/[\r\n\0]/.test(rawStr)) {
    throw new Error("Update feed URL contains invalid control characters.");
  }
  const trimmed = rawStr.trim();
  if (!trimmed) {
    return "";
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate) && !/^[^/]+:\d+(\/|$)/.test(candidate)) {
      throw new Error("Only https:// (or loopback http://) update feed URLs are supported.");
    }
    const hostToken = candidate.split("/")[0];
    candidate = `${isLocalHostname(hostToken) ? "http" : "https"}://${candidate}`;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("Invalid update feed URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only https:// (or loopback http://) update feed URLs are supported.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Embedded username/password credentials in update feed URL are not allowed.");
  }
  if (!parsed.hostname) {
    throw new Error("Update feed URL must include a hostname.");
  }
  if (parsed.protocol === "http:" && !isLocalHostname(parsed.hostname)) {
    throw new Error("Update feed URL must use https:// for non-loopback hosts.");
  }

  parsed.hash = "";
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = cleanPath || "/";
  const formatted = parsed.toString();
  return parsed.pathname === "/" && !parsed.search ? formatted.replace(/\/$/, "") : formatted;
}

/**
 * Normalizes an update channel override ("stable", "beta", or null for default).
 */
function normalizeUpdateChannel(raw) {
  if (raw == null || raw === "") {
    return null;
  }
  const trimmed = String(raw).trim().toLowerCase();
  if (!trimmed) {
    return null;
  }
  if (!VALID_UPDATE_CHANNELS.has(trimmed)) {
    throw new Error(`Invalid update channel "${raw}". Expected "stable" or "beta".`);
  }
  return trimmed;
}

function validateHeaderEntry(rawName, rawValue) {
  const name = String(rawName ?? "").trim();
  const value = String(rawValue ?? "").trim();

  if (/[\r\n\0]/.test(String(rawName ?? "")) || /[\r\n\0]/.test(String(rawValue ?? ""))) {
    throw new Error("Custom headers cannot contain CR, LF, or NUL characters.");
  }
  if (!name) {
    throw new Error("Header name cannot be empty.");
  }
  if (!HEADER_TOKEN_RE.test(name)) {
    throw new Error(`Invalid HTTP header name: ${name}`);
  }
  if (UNSAFE_HEADER_NAMES.has(name.toLowerCase())) {
    throw new Error(`Header "${name}" is restricted for transport safety.`);
  }
  return { name, value };
}

/**
 * Parses custom headers from multiline text ("Name: value"), an array of {name, value},
 * or a plain object map. Rejects CR/LF/NUL and unsafe transport headers.
 */
function parseCustomHeaders(input) {
  const entries = [];

  if (input == null || input === "") {
    return [];
  }

  if (typeof input === "string") {
    const lines = input.split(/\r?\n/);
    for (const rawLine of lines) {
      if (/[\r\n\0]/.test(rawLine)) {
        throw new Error("Custom headers cannot contain CR, LF, or NUL characters.");
      }
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const sep = line.indexOf(":");
      if (sep <= 0) {
        throw new Error(`Invalid header line "${line}". Expected "Header-Name: value".`);
      }
      const name = line.slice(0, sep);
      const value = line.slice(sep + 1);
      entries.push(validateHeaderEntry(name, value));
    }
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (!item || typeof item !== "object") {
        throw new Error("Invalid custom header entry.");
      }
      entries.push(validateHeaderEntry(item.name, item.value));
    }
  } else if (typeof input === "object") {
    for (const [name, value] of Object.entries(input)) {
      entries.push(validateHeaderEntry(name, value));
    }
  } else {
    throw new Error("Unsupported custom headers format.");
  }

  const deduped = new Map();
  for (const entry of entries) {
    deduped.set(entry.name.toLowerCase(), entry);
  }
  return Array.from(deduped.values());
}

function formatHeadersText(headers) {
  if (!Array.isArray(headers) || headers.length === 0) return "";
  return headers.map((h) => `${h.name}: ${h.value}`).join("\n");
}

function effectivePort(parsedUrl) {
  if (parsedUrl.port) return parsedUrl.port;
  if (parsedUrl.protocol === "https:" || parsedUrl.protocol === "wss:") return "443";
  if (parsedUrl.protocol === "http:" || parsedUrl.protocol === "ws:") return "80";
  return "";
}

function schemeFamily(protocol) {
  if (protocol === "https:" || protocol === "wss:") return "https";
  if (protocol === "http:" || protocol === "ws:") return "http";
  return "";
}

/**
 * Checks whether a request URL matches the active server origin across both
 * http(s) and ws(s) transports without permitting scheme downgrades.
 */
function isMatchingServerOrigin(requestUrl, serverUrl) {
  if (!requestUrl || !serverUrl) return false;
  let req;
  let srv;
  try {
    req = new URL(String(requestUrl));
    srv = new URL(String(serverUrl));
  } catch {
    return false;
  }

  const srvFamily = schemeFamily(srv.protocol);
  const reqFamily = schemeFamily(req.protocol);
  if (!srvFamily || !reqFamily || srvFamily !== reqFamily) {
    return false;
  }
  if (srv.protocol !== "http:" && srv.protocol !== "https:") {
    return false;
  }
  return (
    req.hostname.toLowerCase() === srv.hostname.toLowerCase() &&
    effectivePort(req) === effectivePort(srv)
  );
}

/**
 * Clamps persisted window bounds against the active display work area.
 */
function clampWindowBounds(bounds, workArea, defaults = DEFAULT_WINDOW_BOUNDS) {
  const minWidth = Number.isFinite(defaults?.minWidth) ? defaults.minWidth : 640;
  const minHeight = Number.isFinite(defaults?.minHeight) ? defaults.minHeight : 480;
  const defWidth = Number.isFinite(defaults?.width) ? defaults.width : 1220;
  const defHeight = Number.isFinite(defaults?.height) ? defaults.height : 800;

  const areaX = Number.isFinite(workArea?.x) ? Math.round(workArea.x) : 0;
  const areaY = Number.isFinite(workArea?.y) ? Math.round(workArea.y) : 0;
  const areaW = Number.isFinite(workArea?.width) && workArea.width > 0 ? Math.round(workArea.width) : 1920;
  const areaH = Number.isFinite(workArea?.height) && workArea.height > 0 ? Math.round(workArea.height) : 1080;

  const effMinW = Math.min(minWidth, areaW);
  const effMinH = Math.min(minHeight, areaH);

  const rawW = Number.isFinite(bounds?.width) ? Math.round(bounds.width) : defWidth;
  const rawH = Number.isFinite(bounds?.height) ? Math.round(bounds.height) : defHeight;

  const width = Math.max(effMinW, Math.min(rawW, areaW));
  const height = Math.max(effMinH, Math.min(rawH, areaH));

  const out = { width, height };
  if (Number.isFinite(bounds?.x) && Number.isFinite(bounds?.y)) {
    const maxX = areaX + Math.max(0, areaW - width);
    const maxY = areaY + Math.max(0, areaH - height);
    out.x = Math.max(areaX, Math.min(Math.round(bounds.x), maxX));
    out.y = Math.max(areaY, Math.min(Math.round(bounds.y), maxY));
  }
  if (typeof bounds?.isMaximized === "boolean") {
    out.isMaximized = bounds.isMaximized;
  }
  return out;
}

/**
 * Evaluates Electron safeStorage capability, explicitly catching Linux
 * `basic_text` plaintext fallback so the UI never over-claims encryption.
 */
function getSafeStorageStatus(safeStorageAdapter, platform = process.platform) {
  if (!safeStorageAdapter || typeof safeStorageAdapter.isEncryptionAvailable !== "function") {
    return {
      encrypted: false,
      backend: "unavailable",
      warning: "OS keyring encryption is unavailable; custom headers are saved with 0600 file permissions only.",
    };
  }

  let available = false;
  try {
    available = Boolean(safeStorageAdapter.isEncryptionAvailable());
  } catch {
    available = false;
  }

  let backend = "";
  if (typeof safeStorageAdapter.getSelectedStorageBackend === "function") {
    try {
      backend = String(safeStorageAdapter.getSelectedStorageBackend() || "");
    } catch {
      backend = "";
    }
  }

  if (!available) {
    return {
      encrypted: false,
      backend: backend || "unavailable",
      warning: "OS keyring encryption is unavailable; custom headers are saved in plaintext (0600).",
    };
  }

  if (platform === "linux" && (!backend || backend === "basic_text")) {
    return {
      encrypted: false,
      backend: backend || "basic_text",
      warning:
        "Linux keyring fell back to basic_text plaintext storage; custom headers are stored unencrypted (0600).",
    };
  }

  return {
    encrypted: true,
    backend: backend || (platform === "darwin" ? "keychain" : platform === "win32" ? "dpapi" : "keyring"),
    warning: null,
  };
}

function atomicWriteJson0600(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  const json = JSON.stringify(data, null, 2) + "\n";
  fs.writeFileSync(tmpPath, json, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Ignore on platforms where POSIX chmod is a no-op
  }
}

class ProfileStore {
  constructor(options = {}) {
    if (!options.configPath && !options.userDataDir) {
      throw new Error("ProfileStore requires configPath or userDataDir.");
    }
    this.configPath = options.configPath || path.join(options.userDataDir, "desktop_config.json");
    this.safeStorage = options.safeStorage || null;
    this.platform = options.platform || process.platform;
    this.data = this._defaultData();
    this.load();
  }

  _defaultData() {
    return {
      version: 1,
      activeProfileId: null,
      profiles: [],
      windowBounds: {
        width: DEFAULT_WINDOW_BOUNDS.width,
        height: DEFAULT_WINDOW_BOUNDS.height,
        isMaximized: false,
      },
      updateSettings: {
        feedUrlOverride: "",
        channel: null,
        autoCheckOnStartup: false,
        skippedVersion: "",
      },
    };
  }

  _hydrateUpdateSettings(raw) {
    const def = this._defaultData().updateSettings;
    if (!raw || typeof raw !== "object") {
      return def;
    }
    let feedUrlOverride = "";
    if (typeof raw.feedUrlOverride === "string" && raw.feedUrlOverride.trim()) {
      try {
        feedUrlOverride = normalizeUpdateFeedUrl(raw.feedUrlOverride);
      } catch {
        feedUrlOverride = "";
      }
    }
    let channel = null;
    if (typeof raw.channel === "string" && raw.channel.trim()) {
      try {
        channel = normalizeUpdateChannel(raw.channel);
      } catch {
        channel = null;
      }
    }
    let skippedVersion = "";
    if (typeof raw.skippedVersion === "string" && !/[\r\n\0]/.test(raw.skippedVersion)) {
      skippedVersion = raw.skippedVersion.trim().slice(0, 128);
    }
    return {
      feedUrlOverride,
      channel,
      autoCheckOnStartup: Boolean(raw.autoCheckOnStartup),
      skippedVersion,
    };
  }

  getEncryptionStatus() {
    return getSafeStorageStatus(this.safeStorage, this.platform);
  }

  load() {
    if (!fs.existsSync(this.configPath)) {
      this.data = this._defaultData();
      return;
    }
    try {
      const raw = fs.readFileSync(this.configPath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") {
        this.data = this._defaultData();
        return;
      }
      const profiles = Array.isArray(parsed.profiles)
        ? parsed.profiles.filter((p) => p && typeof p.id === "string" && typeof p.url === "string")
        : [];
      const activeId =
        typeof parsed.activeProfileId === "string" && profiles.some((p) => p.id === parsed.activeProfileId)
          ? parsed.activeProfileId
          : profiles[0]?.id || null;
      this.data = {
        version: 1,
        activeProfileId: activeId,
        profiles,
        windowBounds:
          parsed.windowBounds && typeof parsed.windowBounds === "object"
            ? {
                width: Number.isFinite(parsed.windowBounds.width)
                  ? parsed.windowBounds.width
                  : DEFAULT_WINDOW_BOUNDS.width,
                height: Number.isFinite(parsed.windowBounds.height)
                  ? parsed.windowBounds.height
                  : DEFAULT_WINDOW_BOUNDS.height,
                ...(Number.isFinite(parsed.windowBounds.x) ? { x: parsed.windowBounds.x } : {}),
                ...(Number.isFinite(parsed.windowBounds.y) ? { y: parsed.windowBounds.y } : {}),
                isMaximized: Boolean(parsed.windowBounds.isMaximized),
              }
            : this._defaultData().windowBounds,
        updateSettings: this._hydrateUpdateSettings(parsed.updateSettings),
      };
    } catch {
      this.data = this._defaultData();
    }
  }

  save() {
    atomicWriteJson0600(this.configPath, this.data);
  }

  _decodeProfileHeaders(record) {
    if (typeof record.headersEncrypted === "string" && record.headersEncrypted.length > 0) {
      if (!this.safeStorage || typeof this.safeStorage.decryptString !== "function") {
        return { headers: [], encryptedOnDisk: true, decryptError: "OS keyring decryptor unavailable." };
      }
      try {
        const plainJson = this.safeStorage.decryptString(Buffer.from(record.headersEncrypted, "base64"));
        const parsed = JSON.parse(plainJson);
        return {
          headers: parseCustomHeaders(parsed),
          encryptedOnDisk: true,
          decryptError: null,
        };
      } catch {
        return { headers: [], encryptedOnDisk: true, decryptError: "Failed to decrypt saved headers." };
      }
    }

    if (Array.isArray(record.headersPlain) && record.headersPlain.length > 0) {
      try {
        return {
          headers: parseCustomHeaders(record.headersPlain),
          encryptedOnDisk: false,
          decryptError: null,
        };
      } catch {
        return { headers: [], encryptedOnDisk: false, decryptError: "Invalid saved plaintext headers." };
      }
    }

    return { headers: [], encryptedOnDisk: false, decryptError: null };
  }

  _hydrateProfile(record) {
    const decoded = this._decodeProfileHeaders(record);
    return {
      id: record.id,
      name: record.name || record.url,
      url: record.url,
      headers: decoded.headers,
      headerCount: decoded.headers.length,
      headersEncryptedOnDisk: decoded.encryptedOnDisk,
      headerDecryptError: decoded.decryptError,
      createdAt: record.createdAt || null,
      updatedAt: record.updatedAt || null,
    };
  }

  listProfiles() {
    return this.data.profiles.map((p) => this._hydrateProfile(p));
  }

  getActiveProfile() {
    if (!this.data.activeProfileId) return null;
    const found = this.data.profiles.find((p) => p.id === this.data.activeProfileId);
    return found ? this._hydrateProfile(found) : null;
  }

  setActiveProfile(id) {
    if (id == null) {
      this.data.activeProfileId = null;
      this.save();
      return null;
    }
    const found = this.data.profiles.find((p) => p.id === id);
    if (!found) {
      throw new Error("Server profile not found.");
    }
    this.data.activeProfileId = found.id;
    this.save();
    return this._hydrateProfile(found);
  }

  upsertProfile({ id, name, url, headers }) {
    const normalizedUrl = normalizeServerUrl(url);
    const parsedHeaders = parseCustomHeaders(headers);
    const displayName = String(name || "").trim() || new URL(normalizedUrl).host;
    const now = new Date().toISOString();

    const existingIdx = id ? this.data.profiles.findIndex((p) => p.id === id) : -1;
    const profileId = existingIdx >= 0 ? this.data.profiles[existingIdx].id : crypto.randomUUID();
    const createdAt = existingIdx >= 0 ? this.data.profiles[existingIdx].createdAt || now : now;

    const record = {
      id: profileId,
      name: displayName,
      url: normalizedUrl,
      createdAt,
      updatedAt: now,
    };

    if (parsedHeaders.length > 0) {
      const encStatus = this.getEncryptionStatus();
      if (encStatus.encrypted && typeof this.safeStorage?.encryptString === "function") {
        const cipher = this.safeStorage.encryptString(JSON.stringify(parsedHeaders));
        record.headersEncrypted = Buffer.from(cipher).toString("base64");
      } else {
        record.headersPlain = parsedHeaders;
      }
    }

    if (existingIdx >= 0) {
      this.data.profiles[existingIdx] = record;
    } else {
      this.data.profiles.push(record);
    }

    if (!this.data.activeProfileId) {
      this.data.activeProfileId = profileId;
    }

    this.save();
    return this._hydrateProfile(record);
  }

  deleteProfile(id) {
    const next = this.data.profiles.filter((p) => p.id !== id);
    if (next.length === this.data.profiles.length) {
      return false;
    }
    this.data.profiles = next;
    if (this.data.activeProfileId === id) {
      this.data.activeProfileId = next[0]?.id || null;
    }
    this.save();
    return true;
  }

  getWindowBounds() {
    return { ...this.data.windowBounds };
  }

  setWindowBounds(bounds) {
    this.data.windowBounds = {
      width: Number.isFinite(bounds?.width) ? Math.round(bounds.width) : DEFAULT_WINDOW_BOUNDS.width,
      height: Number.isFinite(bounds?.height) ? Math.round(bounds.height) : DEFAULT_WINDOW_BOUNDS.height,
      ...(Number.isFinite(bounds?.x) ? { x: Math.round(bounds.x) } : {}),
      ...(Number.isFinite(bounds?.y) ? { y: Math.round(bounds.y) } : {}),
      isMaximized: Boolean(bounds?.isMaximized),
    };
    this.save();
    return this.getWindowBounds();
  }

  getUpdateSettings() {
    const s = this.data.updateSettings || this._defaultData().updateSettings;
    return { ...s };
  }

  setUpdateSettings(patch = {}) {
    if (!patch || typeof patch !== "object") {
      throw new Error("Update settings patch must be an object.");
    }
    const current = this.getUpdateSettings();
    const next = { ...current };
    if (Object.prototype.hasOwnProperty.call(patch, "feedUrlOverride")) {
      next.feedUrlOverride = normalizeUpdateFeedUrl(patch.feedUrlOverride);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "channel")) {
      next.channel = normalizeUpdateChannel(patch.channel);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "autoCheckOnStartup")) {
      next.autoCheckOnStartup = Boolean(patch.autoCheckOnStartup);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "skippedVersion")) {
      const rawSkip = String(patch.skippedVersion ?? "");
      if (/[\r\n\0]/.test(rawSkip)) {
        throw new Error("Skipped version contains invalid control characters.");
      }
      next.skippedVersion = rawSkip.trim().slice(0, 128);
    }
    this.data.updateSettings = next;
    this.save();
    return this.getUpdateSettings();
  }
}

module.exports = {
  DEFAULT_WINDOW_BOUNDS,
  MAC_TRAFFIC_LIGHT_POSITION,
  TITLEBAR_THEME_PALETTE,
  UNSAFE_HEADER_NAMES,
  VALID_UPDATE_CHANNELS,
  WIN_TITLEBAR_OVERLAY_HEIGHT,
  clampWindowBounds,
  formatHeadersText,
  getSafeStorageStatus,
  getWindowFrameOptions,
  getWindowsTitleBarOverlay,
  isMatchingServerOrigin,
  normalizeServerUrl,
  normalizeUpdateChannel,
  normalizeUpdateFeedUrl,
  parseCustomHeaders,
  ProfileStore,
  sanitizeTitleBarOverlayColors,
};
