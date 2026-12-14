"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { normalizeUpdateChannel } = require("../src/config");
const { parseSemver, validateSafeFilename } = require("../src/updater");

const DEFAULT_DOWNLOAD_PAGE_PATH = path.join(__dirname, "download_page.html");

function normalizeArchToken(rawArch) {
  const lower = String(rawArch || "").trim().toLowerCase();
  if (lower === "arm64" || lower === "aarch64") return "arm64";
  if (lower === "x64" || lower === "x86_64" || lower === "amd64") return "x64";
  if (lower === "universal") return "universal";
  return lower;
}

/**
 * Classifies a built desktop installer file by platform, arch, and packageType.
 * Returns null for auxiliary files (.blockmap, .yml, manifests, etc.).
 */
function classifyArtifact(filePath) {
  const filename = path.basename(String(filePath || ""));
  if (!filename) return null;

  if (/^AgyRemote-Setup-.*\.exe$/i.test(filename)) {
    return { platform: "win32", arch: "x64", packageType: "nsis", filename };
  }
  if (/^AgyRemote-.*-portable\.exe$/i.test(filename)) {
    return { platform: "win32", arch: "x64", packageType: "portable", filename };
  }

  const macMatch = filename.match(/^AgyRemote-.*-macos-(arm64|aarch64|x64|x86_64|universal)\.dmg$/i);
  if (macMatch) {
    return { platform: "darwin", arch: normalizeArchToken(macMatch[1]), packageType: "dmg", filename };
  }

  const appImageMatch = filename.match(/^AgyRemote-.*-linux-(x64|x86_64|amd64|arm64|aarch64)\.AppImage$/i);
  if (appImageMatch) {
    return { platform: "linux", arch: normalizeArchToken(appImageMatch[1]), packageType: "appimage", filename };
  }

  if (/\.deb$/i.test(filename)) {
    const lower = filename.toLowerCase();
    const arch = lower.includes("arm64") || lower.includes("aarch64") ? "arm64" : "x64";
    return { platform: "linux", arch, packageType: "deb", filename };
  }

  return null;
}

function collectFilesRecursively(rootDir) {
  const results = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  }
  return results.sort();
}

function sha256AndSizeFile(filePath) {
  const stat = fs.statSync(filePath);
  const hash = crypto.createHash("sha256");
  const chunk = Buffer.allocUnsafe(64 * 1024);
  const fd = fs.openSync(filePath, "r");
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      hash.update(chunk.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return {
    sha256: hash.digest("hex"),
    size: stat.size,
  };
}

/**
 * Stages desktop installers, generates `<channel>/latest.json`, and writes `index.html`.
 */
function buildUpdateBundle({
  distDir,
  outDir,
  version,
  channel = "stable",
  commitSha = "",
  notes = "",
  publishedAt = new Date().toISOString(),
  downloadPagePath = DEFAULT_DOWNLOAD_PAGE_PATH,
}) {
  if (!distDir || !fs.existsSync(distDir)) {
    throw new Error(`Input artifact directory does not exist: ${distDir}`);
  }
  if (!outDir) {
    throw new Error("Output bundle directory is required.");
  }
  const cleanVersion = String(version || "").trim().replace(/^[vV]/, "");
  parseSemver(cleanVersion);
  const effChannel = normalizeUpdateChannel(channel) || "stable";
  const cleanCommit = String(commitSha || "").trim().toLowerCase();
  if (cleanCommit && !/^[0-9a-f]{7,64}$/.test(cleanCommit)) {
    throw new Error(`Invalid commitSha: "${commitSha}"`);
  }

  const allFiles = collectFilesRecursively(distDir);
  const matched = [];
  const seenFilenames = new Set();

  for (const filePath of allFiles) {
    const meta = classifyArtifact(filePath);
    if (!meta) continue;
    validateSafeFilename(meta.filename);
    if (seenFilenames.has(meta.filename)) {
      throw new Error(`Duplicate artifact filename encountered: ${meta.filename}`);
    }
    seenFilenames.add(meta.filename);
    matched.push({ ...meta, sourcePath: filePath });
  }

  if (matched.length === 0) {
    throw new Error(`No desktop installer artifacts found under ${distDir}`);
  }

  const channelDir = path.join(outDir, effChannel);
  const releaseRelDir = `releases/v${cleanVersion}`;
  const releaseDestDir = path.join(channelDir, releaseRelDir);
  fs.mkdirSync(releaseDestDir, { recursive: true });

  const assets = [];
  for (const item of matched) {
    const destPath = path.join(releaseDestDir, item.filename);
    fs.copyFileSync(item.sourcePath, destPath);
    const { sha256, size } = sha256AndSizeFile(destPath);
    if (size <= 0) {
      throw new Error(`Installer artifact is empty: ${item.filename}`);
    }
    assets.push({
      platform: item.platform,
      arch: item.arch,
      packageType: item.packageType,
      filename: item.filename,
      url: `${releaseRelDir}/${item.filename}`,
      sha256,
      size,
    });
  }

  assets.sort((a, b) =>
    `${a.platform}:${a.packageType}:${a.arch}:${a.filename}`.localeCompare(
      `${b.platform}:${b.packageType}:${b.arch}:${b.filename}`,
    ),
  );

  const manifest = {
    schemaVersion: 1,
    version: cleanVersion,
    channel: effChannel,
    commitSha: cleanCommit,
    publishedAt: String(publishedAt || new Date().toISOString()),
    notes: String(notes || "").replace(/\r\n/g, "\n").slice(0, 4000).trim(),
    assets,
  };

  const manifestPath = path.join(channelDir, "latest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  let indexPath = null;
  if (downloadPagePath && fs.existsSync(downloadPagePath)) {
    indexPath = path.join(outDir, "index.html");
    fs.copyFileSync(downloadPagePath, indexPath);
  }

  return {
    channelDir,
    releaseDestDir,
    manifestPath,
    indexPath,
    manifest,
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next == null || next.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    args[key] = next;
    i++;
  }
  return args;
}

if (require.main === module) {
  const args = parseCliArgs(process.argv.slice(2));
  const pkgPath = path.join(__dirname, "..", "package.json");
  const pkgVersion = JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
  const notes = args["notes-file"] && fs.existsSync(args["notes-file"])
    ? fs.readFileSync(args["notes-file"], "utf8")
    : args.notes || "";

  const result = buildUpdateBundle({
    distDir: args["dist-dir"],
    outDir: args["out-dir"],
    version: args.version || pkgVersion,
    channel: args.channel || "stable",
    commitSha: args.commit || "",
    notes,
    publishedAt: args["published-at"] || new Date().toISOString(),
  });

  console.log(
    `Built ${result.manifest.channel}/latest.json for v${result.manifest.version} (${result.manifest.assets.length} asset(s)).`,
  );
}

module.exports = {
  DEFAULT_DOWNLOAD_PAGE_PATH,
  buildUpdateBundle,
  classifyArtifact,
};
