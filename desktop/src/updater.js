"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  isMatchingServerOrigin,
  normalizeUpdateChannel,
  normalizeUpdateFeedUrl,
} = require("./config");

const MAX_UPDATE_BYTES = 1024 * 1024 * 1024; // 1 GiB upper bound
const MAX_MANIFEST_BYTES = 1024 * 1024; // 1 MiB upper bound
const MAX_NOTES_LENGTH = 4000;
const STALE_TMP_MAX_AGE_MS = 60 * 60 * 1000;
const PROGRESS_THROTTLE_MS = 100;

const VALID_PLATFORMS = new Set(["win32", "darwin", "linux"]);
const VALID_ARCHES = new Set(["x64", "arm64", "universal"]);
const VALID_PACKAGE_TYPES = new Set(["nsis", "portable", "dmg", "appimage", "deb"]);
const SAFE_FILENAME_RE = /^[A-Za-z0-9._-]+$/;
const HEX_SHA256_RE = /^[0-9a-fA-F]{64}$/;
const HEX_COMMIT_RE = /^[0-9a-fA-F]{7,64}$/;
const SEMVER_PART_RE = /^(0|[1-9]\d*)$/;
const SEMVER_PRE_RE = /^[0-9A-Za-z-]+$/;

function isLoopbackHostname(hostname) {
  const lower = String(hostname || "").toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "[::1]" || lower === "::1";
}

function assertAllowedUpdateTransportUrl(rawUrl, context = "URL") {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    throw new Error(`Invalid ${context}.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${context} cannot contain embedded credentials.`);
  }
  if (parsed.protocol === "https:") {
    return parsed;
  }
  if (parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname)) {
    return parsed;
  }
  throw new Error(`${context} must use https:// (or loopback http://).`);
}

/**
 * Loads build-time update defaults (injected during CI builds or empty in dev).
 */
function loadBuildUpdateDefaults(filePath = path.join(__dirname, "update_defaults.json")) {
  const fallback = {
    feedUrl: "",
    channel: "stable",
    commitSha: "",
    builtAt: "",
  };
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return fallback;

    let feedUrl = "";
    if (typeof parsed.feedUrl === "string" && parsed.feedUrl.trim()) {
      try {
        feedUrl = normalizeUpdateFeedUrl(parsed.feedUrl);
      } catch {
        feedUrl = "";
      }
    }

    let channel = "stable";
    if (typeof parsed.channel === "string" && parsed.channel.trim()) {
      try {
        channel = normalizeUpdateChannel(parsed.channel) || "stable";
      } catch {
        channel = "stable";
      }
    }

    let commitSha = "";
    if (typeof parsed.commitSha === "string" && HEX_COMMIT_RE.test(parsed.commitSha.trim())) {
      commitSha = parsed.commitSha.trim().toLowerCase();
    }

    let builtAt = "";
    if (typeof parsed.builtAt === "string" && parsed.builtAt.trim()) {
      const ts = Date.parse(parsed.builtAt.trim());
      if (Number.isFinite(ts)) {
        builtAt = parsed.builtAt.trim();
      }
    }

    return { feedUrl, channel, commitSha, builtAt };
  } catch {
    return fallback;
  }
}

/**
 * Parses a SemVer 2.0.0 string (optional leading "v", ignoring "+build" metadata).
 */
function parseSemver(raw) {
  if (typeof raw !== "string") {
    throw new Error("Version must be a string.");
  }
  const trimmed = raw.trim().replace(/^[vV]/, "");
  if (!trimmed) {
    throw new Error("Version cannot be empty.");
  }

  const plusIdx = trimmed.indexOf("+");
  const withoutBuild = plusIdx >= 0 ? trimmed.slice(0, plusIdx) : trimmed;
  const dashIdx = withoutBuild.indexOf("-");
  const corePart = dashIdx >= 0 ? withoutBuild.slice(0, dashIdx) : withoutBuild;
  const prePart = dashIdx >= 0 ? withoutBuild.slice(dashIdx + 1) : "";

  const coreSegments = corePart.split(".");
  if (coreSegments.length !== 3 || !coreSegments.every((s) => SEMVER_PART_RE.test(s))) {
    throw new Error(`Invalid SemVer version: "${raw}"`);
  }

  const major = Number.parseInt(coreSegments[0], 10);
  const minor = Number.parseInt(coreSegments[1], 10);
  const patch = Number.parseInt(coreSegments[2], 10);

  let pre = [];
  if (dashIdx >= 0) {
    if (!prePart) {
      throw new Error(`Invalid SemVer prerelease: "${raw}"`);
    }
    pre = prePart.split(".");
    for (const id of pre) {
      if (!id || !SEMVER_PRE_RE.test(id)) {
        throw new Error(`Invalid SemVer prerelease identifier "${id}" in "${raw}"`);
      }
      if (/^\d+$/.test(id) && id.length > 1 && id.startsWith("0")) {
        throw new Error(`Numeric SemVer prerelease identifier "${id}" cannot have leading zeros.`);
      }
    }
  }

  return { major, minor, patch, pre };
}

/**
 * Compares two SemVer 2.0.0 strings: returns 1 if a > b, -1 if a < b, 0 if equal.
 */
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;

  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    if (i >= pa.pre.length) return -1;
    if (i >= pb.pre.length) return 1;

    const ia = pa.pre[i];
    const ib = pb.pre[i];
    if (ia === ib) continue;

    const na = /^\d+$/.test(ia);
    const nb = /^\d+$/.test(ib);
    if (na && nb) {
      const diff = BigInt(ia) - BigInt(ib);
      return diff > 0n ? 1 : -1;
    }
    if (na && !nb) return -1;
    if (!na && nb) return 1;
    return ia < ib ? -1 : 1;
  }
  return 0;
}

/**
 * Resolves the channel manifest URL from a user/build feed URL.
 * Base URLs append `/<channel>/latest.json`; explicit `.json` URLs are kept verbatim.
 */
function resolveManifestUrl(feedUrl, channel = "stable") {
  const normalized = normalizeUpdateFeedUrl(feedUrl);
  if (!normalized) {
    throw new Error("Update feed URL is not configured.");
  }
  const effChannel = normalizeUpdateChannel(channel) || "stable";
  const parsed = new URL(normalized);
  parsed.hash = "";
  if (parsed.pathname.toLowerCase().endsWith(".json")) {
    return parsed.toString();
  }
  const basePath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = `${basePath}/${effChannel}/latest.json`;
  return parsed.toString();
}

/**
 * Resolves the browser download page URL from a feed URL.
 */
function resolveDownloadPageUrl(feedUrl) {
  const normalized = normalizeUpdateFeedUrl(feedUrl);
  if (!normalized) {
    return "";
  }
  const parsed = new URL(normalized);
  parsed.hash = "";
  if (parsed.pathname.toLowerCase().endsWith(".json")) {
    parsed.search = "";
    parsed.pathname = parsed.pathname.replace(/\/[^/]*$/, "/") || "/";
    return parsed.toString();
  }
  const basePath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = `${basePath}/index.html`;
  return parsed.toString();
}

/**
 * Validates that an installer filename is a plain safe basename (no path traversal).
 */
function validateSafeFilename(filename) {
  if (typeof filename !== "string") {
    throw new Error("Manifest asset filename must be a string.");
  }
  if (!filename || filename === "." || filename === "..") {
    throw new Error("Manifest asset filename is invalid.");
  }
  if (/[\r\n\0/\\]/.test(filename) || filename.includes("..") || filename.length > 255) {
    throw new Error(`Unsafe manifest asset filename: "${filename}"`);
  }
  if (!SAFE_FILENAME_RE.test(filename)) {
    throw new Error(`Unsupported characters in manifest asset filename: "${filename}"`);
  }
  return filename;
}

/**
 * Resolves and verifies that an asset download URL shares the exact origin of the manifest URL.
 */
function resolveAssetDownloadUrl(assetUrl, manifestUrl) {
  if (typeof assetUrl !== "string" || !assetUrl.trim() || /[\r\n\0]/.test(assetUrl)) {
    throw new Error("Manifest asset URL is invalid.");
  }
  const manifestParsed = assertAllowedUpdateTransportUrl(manifestUrl, "Manifest URL");
  let resolved;
  try {
    resolved = new URL(assetUrl.trim(), manifestParsed);
  } catch {
    throw new Error("Manifest asset URL could not be resolved.");
  }
  assertAllowedUpdateTransportUrl(resolved.toString(), "Manifest asset URL");
  if (!isMatchingServerOrigin(resolved.toString(), manifestParsed.toString())) {
    throw new Error("Manifest asset URL must share the same origin as the update manifest.");
  }
  return resolved.toString();
}

/**
 * Parses and strictly validates an update manifest (`latest.json`).
 */
function parseUpdateManifest(raw, manifestUrl) {
  let obj = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      throw new Error("Update manifest is not valid JSON.");
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error("Update manifest must be a JSON object.");
  }
  if (obj.schemaVersion !== 1) {
    throw new Error(`Unsupported update manifest schemaVersion: ${obj.schemaVersion}`);
  }
  if (typeof obj.version !== "string") {
    throw new Error("Update manifest version must be a string.");
  }
  const version = obj.version.trim().replace(/^[vV]/, "");
  parseSemver(version);

  let channel = null;
  if (obj.channel != null && obj.channel !== "") {
    channel = normalizeUpdateChannel(obj.channel);
  }

  let commitSha = "";
  if (typeof obj.commitSha === "string" && obj.commitSha.trim()) {
    const cleaned = obj.commitSha.trim();
    if (!HEX_COMMIT_RE.test(cleaned)) {
      throw new Error("Update manifest commitSha is invalid.");
    }
    commitSha = cleaned.toLowerCase();
  }

  let publishedAt = "";
  if (typeof obj.publishedAt === "string" && obj.publishedAt.trim()) {
    const ts = Date.parse(obj.publishedAt.trim());
    if (!Number.isFinite(ts)) {
      throw new Error("Update manifest publishedAt is invalid.");
    }
    publishedAt = obj.publishedAt.trim();
  }

  let notes = "";
  if (typeof obj.notes === "string") {
    notes = obj.notes.replace(/\r\n/g, "\n").replace(/\0/g, "").slice(0, MAX_NOTES_LENGTH).trim();
  }

  if (!Array.isArray(obj.assets) || obj.assets.length === 0) {
    throw new Error("Update manifest does not contain any installer assets.");
  }

  const assets = obj.assets.map((item) => {
    if (!item || typeof item !== "object") {
      throw new Error("Manifest asset entry must be an object.");
    }
    if (!VALID_PLATFORMS.has(item.platform)) {
      throw new Error(`Invalid manifest asset platform: "${item.platform}"`);
    }
    if (!VALID_ARCHES.has(item.arch)) {
      throw new Error(`Invalid manifest asset arch: "${item.arch}"`);
    }
    if (!VALID_PACKAGE_TYPES.has(item.packageType)) {
      throw new Error(`Invalid manifest asset packageType: "${item.packageType}"`);
    }
    const filename = validateSafeFilename(item.filename);
    if (typeof item.sha256 !== "string" || !HEX_SHA256_RE.test(item.sha256.trim())) {
      throw new Error(`Invalid sha256 digest for "${filename}"`);
    }
    const sha256 = item.sha256.trim().toLowerCase();
    if (!Number.isInteger(item.size) || item.size <= 0 || item.size > MAX_UPDATE_BYTES) {
      throw new Error(`Invalid byte size for "${filename}"`);
    }
    const rawAssetUrl = item.url ?? item.downloadUrl;
    const downloadUrl = resolveAssetDownloadUrl(rawAssetUrl, manifestUrl);
    return {
      platform: item.platform,
      arch: item.arch,
      packageType: item.packageType,
      filename,
      sha256,
      size: item.size,
      url: downloadUrl,
      downloadUrl,
    };
  });

  return {
    schemaVersion: 1,
    version,
    channel,
    commitSha,
    publishedAt,
    notes,
    assets,
  };
}

/**
 * Selects the best matching installer asset for the current OS, arch, and packaging mode.
 */
function selectUpdateAsset(
  manifest,
  { platform = process.platform, arch = process.arch, env = process.env } = {},
) {
  const assets = Array.isArray(manifest?.assets) ? manifest.assets : [];
  const archMatches = assets.filter(
    (a) => a.platform === platform && (a.arch === arch || a.arch === "universal"),
  );
  if (archMatches.length === 0) return null;

  let preferredOrder;
  if (platform === "win32") {
    preferredOrder = env?.PORTABLE_EXECUTABLE_FILE ? ["portable", "nsis"] : ["nsis", "portable"];
  } else if (platform === "darwin") {
    preferredOrder = ["dmg"];
  } else if (platform === "linux") {
    preferredOrder = env?.APPIMAGE ? ["appimage", "deb"] : ["deb", "appimage"];
  } else {
    return null;
  }

  for (const pkgType of preferredOrder) {
    const exactArch = archMatches.find((a) => a.packageType === pkgType && a.arch === arch);
    if (exactArch) return exactArch;
    const universal = archMatches.find((a) => a.packageType === pkgType && a.arch === "universal");
    if (universal) return universal;
  }

  return null;
}

/**
 * Stable identifier for a specific release build (used for Skip This Version).
 */
function computeUpdateKey(manifest) {
  if (!manifest || !manifest.version) return "";
  return manifest.commitSha ? `${manifest.version}+${manifest.commitSha.slice(0, 7)}` : manifest.version;
}

/**
 * Evaluates whether a manifest represents an update over the running build.
 */
function isUpdateAvailable({
  currentVersion,
  currentCommitSha = "",
  currentBuiltAt = "",
  channel = "stable",
  manifest,
}) {
  const cmp = compareSemver(manifest.version, currentVersion);
  if (cmp > 0) {
    return { available: true, reason: "newer_version" };
  }
  if (cmp < 0) {
    return { available: false, reason: "up_to_date" };
  }

  if (
    channel === "beta" &&
    typeof currentCommitSha === "string" &&
    HEX_COMMIT_RE.test(currentCommitSha.trim()) &&
    typeof manifest.commitSha === "string" &&
    HEX_COMMIT_RE.test(manifest.commitSha.trim()) &&
    typeof currentBuiltAt === "string" &&
    typeof manifest.publishedAt === "string"
  ) {
    const localSha = currentCommitSha.trim().toLowerCase();
    const remoteSha = manifest.commitSha.trim().toLowerCase();
    const sameCommit = localSha.startsWith(remoteSha) || remoteSha.startsWith(localSha);
    const localTime = Date.parse(currentBuiltAt);
    const remoteTime = Date.parse(manifest.publishedAt);
    if (!sameCommit && Number.isFinite(localTime) && Number.isFinite(remoteTime) && remoteTime > localTime) {
      return { available: true, reason: "newer_beta_build" };
    }
  }

  return { available: false, reason: "up_to_date" };
}

async function readBoundedTextResponse(resp, maxBytes) {
  if (resp.body && typeof resp.body.getReader === "function") {
    const reader = resp.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      total += buf.length;
      if (total > maxBytes) {
        await reader.cancel("Response exceeded maximum manifest size").catch(() => {});
        throw new Error(`Update manifest exceeded maximum allowed size (${maxBytes} bytes).`);
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  const text = await resp.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new Error(`Update manifest exceeded maximum allowed size (${maxBytes} bytes).`);
  }
  return text;
}

/**
 * Fetches and validates the update manifest and determines update availability.
 */
async function checkForUpdates({
  currentVersion,
  currentCommitSha = "",
  currentBuiltAt = "",
  feedUrl,
  channel = "stable",
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is unavailable.");
  }
  const effChannel = normalizeUpdateChannel(channel) || "stable";
  const manifestUrl = resolveManifestUrl(feedUrl, effChannel);
  assertAllowedUpdateTransportUrl(manifestUrl, "Manifest URL");

  const resp = await fetchImpl(manifestUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });

  if (resp.url) {
    assertAllowedUpdateTransportUrl(resp.url, "Manifest URL");
  }

  if (!resp.ok) {
    if (resp.status === 404) {
      throw new Error(`No update manifest published yet for the "${effChannel}" channel (HTTP 404).`);
    }
    throw new Error(`Update check failed with HTTP ${resp.status}.`);
  }

  const rawText = await readBoundedTextResponse(resp, MAX_MANIFEST_BYTES);
  const manifest = parseUpdateManifest(rawText, resp.url || manifestUrl);
  const asset = selectUpdateAsset(manifest, { platform, arch, env });
  const evalResult = isUpdateAvailable({
    currentVersion,
    currentCommitSha,
    currentBuiltAt,
    channel: effChannel,
    manifest,
  });

  const available = Boolean(evalResult.available && asset);
  const reason = evalResult.available && !asset ? "no_matching_asset" : evalResult.reason;

  return {
    manifestUrl,
    manifest,
    asset,
    available,
    reason,
    updateKey: computeUpdateKey(manifest),
  };
}

function cleanupStaleTmpFiles(destDir) {
  try {
    const now = Date.now();
    for (const entry of fs.readdirSync(destDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".tmp")) continue;
      const full = path.join(destDir, entry.name);
      try {
        const st = fs.statSync(full);
        if (now - st.mtimeMs > STALE_TMP_MAX_AGE_MS) {
          fs.unlinkSync(full);
        }
      } catch {
        // Ignore individual cleanup errors
      }
    }
  } catch {
    // Ignore directory scan errors
  }
}

async function writeAllToHandle(handle, buf) {
  let offset = 0;
  while (offset < buf.length) {
    const { bytesWritten } = await handle.write(buf, offset, buf.length - offset);
    if (bytesWritten <= 0) {
      throw new Error("Short write while saving update download.");
    }
    offset += bytesWritten;
  }
}

/**
 * Streams an installer asset to disk while verifying SHA-256 and enforcing byte bounds.
 */
async function downloadAndVerifyAsset(
  asset,
  { destDir, fetchImpl = globalThis.fetch, signal, onProgress } = {},
) {
  if (!asset || typeof asset !== "object") {
    throw new Error("Update asset is required.");
  }
  if (!destDir) {
    throw new Error("Download destination directory is required.");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is unavailable.");
  }

  const filename = validateSafeFilename(asset.filename);
  if (typeof asset.sha256 !== "string" || !HEX_SHA256_RE.test(asset.sha256)) {
    throw new Error("Update asset SHA-256 digest is invalid.");
  }
  const expectedSha = asset.sha256.toLowerCase();
  if (!Number.isInteger(asset.size) || asset.size <= 0 || asset.size > MAX_UPDATE_BYTES) {
    throw new Error("Update asset size is invalid.");
  }
  assertAllowedUpdateTransportUrl(asset.downloadUrl, "Asset download URL");

  fs.mkdirSync(destDir, { recursive: true, mode: 0o700 });
  cleanupStaleTmpFiles(destDir);

  const finalPath = path.join(destDir, filename);
  const tmpPath = path.join(
    destDir,
    `${filename}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`,
  );

  const timeoutSignal = AbortSignal.timeout(10 * 60 * 1000);
  const reqSignal =
    signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([signal, timeoutSignal])
      : signal || timeoutSignal;

  const maxAllowedBytes = Math.min(
    MAX_UPDATE_BYTES,
    Math.max(asset.size + 4 * 1024 * 1024, Math.ceil(asset.size * 1.05)),
  );

  let fileHandle = null;
  let downloadedBytes = 0;
  let lastProgressAt = 0;

  const emitProgress = (force = false) => {
    if (typeof onProgress !== "function") return;
    const now = Date.now();
    if (!force && now - lastProgressAt < PROGRESS_THROTTLE_MS) return;
    lastProgressAt = now;
    onProgress({
      downloadedBytes,
      totalBytes: asset.size,
      ratio: Math.max(0, Math.min(1, downloadedBytes / asset.size)),
    });
  };

  try {
    const resp = await fetchImpl(asset.downloadUrl, {
      method: "GET",
      cache: "no-store",
      signal: reqSignal,
    });
    if (resp.url) {
      assertAllowedUpdateTransportUrl(resp.url, "Asset download URL");
    }
    if (!resp.ok) {
      throw new Error(`Asset download failed with HTTP ${resp.status}.`);
    }

    const hash = crypto.createHash("sha256");
    fileHandle = await fs.promises.open(tmpPath, "wx", 0o600);

    if (resp.body && typeof resp.body.getReader === "function") {
      const reader = resp.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        downloadedBytes += chunk.length;
        if (downloadedBytes > maxAllowedBytes) {
          await reader.cancel("Downloaded payload exceeded size bound").catch(() => {});
          throw new Error(`Download aborted: payload exceeded size limit (${maxAllowedBytes} bytes).`);
        }
        hash.update(chunk);
        await writeAllToHandle(fileHandle, chunk);
        emitProgress(false);
      }
    } else {
      const arr = await resp.arrayBuffer();
      const buf = Buffer.from(arr);
      downloadedBytes = buf.length;
      if (downloadedBytes > maxAllowedBytes) {
        throw new Error(`Download aborted: payload exceeded size limit (${maxAllowedBytes} bytes).`);
      }
      hash.update(buf);
      await writeAllToHandle(fileHandle, buf);
    }

    await fileHandle.close();
    fileHandle = null;
    emitProgress(true);

    const actualHex = hash.digest("hex");
    const actualBuf = Buffer.from(actualHex, "hex");
    const expectedBuf = Buffer.from(expectedSha, "hex");
    if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
      throw new Error(`SHA-256 verification failed for ${filename} (expected ${expectedSha}, got ${actualHex}).`);
    }

    try {
      fs.renameSync(tmpPath, finalPath);
    } catch (renameErr) {
      if (renameErr && (renameErr.code === "EEXIST" || renameErr.code === "EPERM")) {
        fs.rmSync(finalPath, { force: true });
        fs.renameSync(tmpPath, finalPath);
      } else {
        throw renameErr;
      }
    }

    return {
      filePath: finalPath,
      sha256: actualHex,
      bytes: downloadedBytes,
    };
  } catch (err) {
    if (fileHandle) {
      await fileHandle.close().catch(() => {});
      fileHandle = null;
    }
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

/**
 * Atomically replaces a running Linux AppImage with a verified downloaded AppImage.
 */
function replaceLinuxAppImage(downloadedFilePath, targetAppImagePath) {
  if (!downloadedFilePath || !fs.existsSync(downloadedFilePath)) {
    throw new Error("Downloaded AppImage file does not exist.");
  }
  const resolvedSource = path.resolve(downloadedFilePath);
  if (!fs.statSync(resolvedSource).isFile()) {
    throw new Error("Downloaded AppImage path is not a regular file.");
  }
  if (!targetAppImagePath) {
    throw new Error("Target AppImage path is required.");
  }

  const target = path.resolve(String(targetAppImagePath));
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw new Error(`Running AppImage not found at ${target}.`);
  }
  fs.accessSync(path.dirname(target), fs.constants.W_OK);

  const stagedPath = `${target}.agyupdate.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.copyFileSync(resolvedSource, stagedPath);
    fs.chmodSync(stagedPath, 0o755);
    fs.renameSync(stagedPath, target);
  } catch (err) {
    try {
      fs.rmSync(stagedPath, { force: true });
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }

  try {
    fs.rmSync(resolvedSource, { force: true });
  } catch {
    // Best-effort cleanup of downloaded cache copy
  }

  return { targetPath: target };
}

module.exports = {
  MAX_MANIFEST_BYTES,
  MAX_NOTES_LENGTH,
  MAX_UPDATE_BYTES,
  VALID_ARCHES,
  VALID_PACKAGE_TYPES,
  VALID_PLATFORMS,
  checkForUpdates,
  compareSemver,
  computeUpdateKey,
  downloadAndVerifyAsset,
  isUpdateAvailable,
  loadBuildUpdateDefaults,
  parseSemver,
  parseUpdateManifest,
  replaceLinuxAppImage,
  resolveAssetDownloadUrl,
  resolveDownloadPageUrl,
  resolveManifestUrl,
  selectUpdateAsset,
  validateSafeFilename,
};
