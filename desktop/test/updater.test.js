"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const {
  checkForUpdates,
  compareSemver,
  computeUpdateKey,
  downloadAndVerifyAsset,
  isUpdateAvailable,
  loadBuildUpdateDefaults,
  parseUpdateManifest,
  replaceLinuxAppImage,
  resolveAssetDownloadUrl,
  resolveDownloadPageUrl,
  resolveManifestUrl,
  selectUpdateAsset,
  validateSafeFilename,
} = require("../src/updater");
const { buildUpdateBundle, classifyArtifact } = require("../scripts/build_update_manifest");

test("compareSemver and isUpdateAvailable evaluate versions and beta commit updates accurately", () => {
  assert.equal(compareSemver("0.5.3", "0.5.2"), 1);
  assert.equal(compareSemver("v1.0.0", "0.9.9"), 1);
  assert.equal(compareSemver("1.0.0", "1.0.0-beta.1"), 1);
  assert.equal(compareSemver("1.0.0-beta.2", "1.0.0-beta.10"), -1);
  assert.equal(compareSemver("1.0.0-alpha.1", "1.0.0-beta"), -1);
  assert.equal(compareSemver("0.5.3+build1", "0.5.3+build2"), 0);

  // Newer version
  assert.deepEqual(
    isUpdateAvailable({
      currentVersion: "0.5.2",
      channel: "stable",
      manifest: { version: "0.5.3", commitSha: "aaaa111", publishedAt: "2026-12-14T10:00:00Z" },
    }),
    { available: true, reason: "newer_version" },
  );

  // Equal semver on stable never triggers commit-based re-update
  assert.deepEqual(
    isUpdateAvailable({
      currentVersion: "0.5.3",
      currentCommitSha: "1111111",
      currentBuiltAt: "2026-12-14T09:00:00Z",
      channel: "stable",
      manifest: { version: "0.5.3", commitSha: "2222222", publishedAt: "2026-12-14T11:00:00Z" },
    }),
    { available: false, reason: "up_to_date" },
  );

  // Equal semver on beta triggers update when commit differs and publishedAt is newer
  assert.deepEqual(
    isUpdateAvailable({
      currentVersion: "0.5.3",
      currentCommitSha: "1111111abcdef",
      currentBuiltAt: "2026-12-14T09:00:00Z",
      channel: "beta",
      manifest: { version: "0.5.3", commitSha: "2222222fedcba", publishedAt: "2026-12-14T11:00:00Z" },
    }),
    { available: true, reason: "newer_beta_build" },
  );

  // Equal semver on beta with same commit does NOT trigger loop
  assert.deepEqual(
    isUpdateAvailable({
      currentVersion: "0.5.3",
      currentCommitSha: "1111111abcdef",
      currentBuiltAt: "2026-12-14T09:00:00Z",
      channel: "beta",
      manifest: { version: "0.5.3", commitSha: "1111111", publishedAt: "2026-12-14T11:00:00Z" },
    }),
    { available: false, reason: "up_to_date" },
  );

  // Local dev build (empty commitSha/builtAt) does NOT false-positive on same version
  assert.deepEqual(
    isUpdateAvailable({
      currentVersion: "0.5.3",
      currentCommitSha: "",
      currentBuiltAt: "",
      channel: "beta",
      manifest: { version: "0.5.3", commitSha: "2222222", publishedAt: "2026-12-14T11:00:00Z" },
    }),
    { available: false, reason: "up_to_date" },
  );

  assert.equal(computeUpdateKey({ version: "0.5.4", commitSha: "abcdef123456" }), "0.5.4+abcdef1");
  assert.equal(computeUpdateKey({ version: "0.5.4", commitSha: "" }), "0.5.4");
});

test("resolveManifestUrl, resolveDownloadPageUrl, resolveAssetDownloadUrl, and validateSafeFilename enforce strict boundaries", () => {
  assert.equal(
    resolveManifestUrl("https://updates.example.com/agy", "beta"),
    "https://updates.example.com/agy/beta/latest.json",
  );
  assert.equal(
    resolveManifestUrl("https://updates.example.com/custom.json", "beta"),
    "https://updates.example.com/custom.json",
  );
  assert.equal(
    resolveDownloadPageUrl("https://updates.example.com/agy/"),
    "https://updates.example.com/agy/index.html",
  );
  assert.equal(
    resolveDownloadPageUrl("https://updates.example.com/agy/stable/latest.json"),
    "https://updates.example.com/agy/stable/",
  );

  // Same-origin asset resolution
  assert.equal(
    resolveAssetDownloadUrl(
      "releases/v0.5.3/AgyRemote-0.5.3-macos-arm64.dmg",
      "https://updates.example.com/stable/latest.json",
    ),
    "https://updates.example.com/stable/releases/v0.5.3/AgyRemote-0.5.3-macos-arm64.dmg",
  );

  // Rejects cross-origin asset URLs and scheme downgrades
  assert.throws(
    () =>
      resolveAssetDownloadUrl(
        "https://evil.example.com/payload.exe",
        "https://updates.example.com/stable/latest.json",
      ),
    /same origin/i,
  );
  assert.throws(
    () =>
      resolveAssetDownloadUrl(
        "http://updates.example.com/payload.exe",
        "https://updates.example.com/stable/latest.json",
      ),
    /https:\/\//i,
  );

  // Rejects path traversal filenames
  assert.equal(validateSafeFilename("AgyRemote-Setup-0.5.3.exe"), "AgyRemote-Setup-0.5.3.exe");
  assert.throws(() => validateSafeFilename("../evil.exe"), /unsafe/i);
  assert.throws(() => validateSafeFilename("sub/dir.exe"), /unsafe/i);
  assert.throws(() => validateSafeFilename("bad\\name.exe"), /unsafe/i);
});

test("selectUpdateAsset matches OS, architecture, and portable/AppImage runtime modes", () => {
  const manifest = parseUpdateManifest(
    {
      schemaVersion: 1,
      version: "0.5.3",
      channel: "stable",
      assets: [
        {
          platform: "win32",
          arch: "x64",
          packageType: "nsis",
          filename: "AgyRemote-Setup-0.5.3.exe",
          url: "releases/v0.5.3/AgyRemote-Setup-0.5.3.exe",
          sha256: "a".repeat(64),
          size: 1000,
        },
        {
          platform: "win32",
          arch: "x64",
          packageType: "portable",
          filename: "AgyRemote-0.5.3-portable.exe",
          url: "releases/v0.5.3/AgyRemote-0.5.3-portable.exe",
          sha256: "b".repeat(64),
          size: 1000,
        },
        {
          platform: "darwin",
          arch: "arm64",
          packageType: "dmg",
          filename: "AgyRemote-0.5.3-macos-arm64.dmg",
          url: "releases/v0.5.3/AgyRemote-0.5.3-macos-arm64.dmg",
          sha256: "c".repeat(64),
          size: 1000,
        },
        {
          platform: "linux",
          arch: "x64",
          packageType: "appimage",
          filename: "AgyRemote-0.5.3-linux-x64.AppImage",
          url: "releases/v0.5.3/AgyRemote-0.5.3-linux-x64.AppImage",
          sha256: "d".repeat(64),
          size: 1000,
        },
        {
          platform: "linux",
          arch: "x64",
          packageType: "deb",
          filename: "agyremote-desktop_0.5.3_amd64.deb",
          url: "releases/v0.5.3/agyremote-desktop_0.5.3_amd64.deb",
          sha256: "e".repeat(64),
          size: 1000,
        },
      ],
    },
    "https://updates.example.com/stable/latest.json",
  );

  assert.equal(selectUpdateAsset(manifest, { platform: "win32", arch: "x64", env: {} }).packageType, "nsis");
  assert.equal(
    selectUpdateAsset(manifest, {
      platform: "win32",
      arch: "x64",
      env: { PORTABLE_EXECUTABLE_FILE: "C:\\AgyRemote.exe" },
    }).packageType,
    "portable",
  );
  assert.equal(selectUpdateAsset(manifest, { platform: "darwin", arch: "arm64", env: {} }).packageType, "dmg");
  assert.equal(selectUpdateAsset(manifest, { platform: "darwin", arch: "x64", env: {} }), null);
  assert.equal(
    selectUpdateAsset(manifest, {
      platform: "linux",
      arch: "x64",
      env: { APPIMAGE: "/home/user/AgyRemote.AppImage" },
    }).packageType,
    "appimage",
  );
  assert.equal(selectUpdateAsset(manifest, { platform: "linux", arch: "x64", env: {} }).packageType, "deb");
});

test("checkForUpdates and downloadAndVerifyAsset verify SHA-256 end-to-end and reject tampered payloads", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-upd-e2e-"));
  const payloadBytes = Buffer.from("fake-installer-binary-content-v0.5.4\n", "utf8");
  const goodSha = crypto.createHash("sha256").update(payloadBytes).digest("hex");

  let serveTampered = false;
  const server = http.createServer((req, res) => {
    if (req.url === "/stable/latest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          schemaVersion: 1,
          version: "0.5.4",
          channel: "stable",
          commitSha: "abcdef123456",
          publishedAt: "2026-12-14T12:00:00Z",
          notes: "Bug fixes and custom R2 updater.",
          assets: [
            {
              platform: "darwin",
              arch: "arm64",
              packageType: "dmg",
              filename: "AgyRemote-0.5.4-macos-arm64.dmg",
              url: "releases/v0.5.4/AgyRemote-0.5.4-macos-arm64.dmg",
              sha256: goodSha,
              size: payloadBytes.length,
            },
          ],
        }),
      );
      return;
    }
    if (req.url === "/stable/releases/v0.5.4/AgyRemote-0.5.4-macos-arm64.dmg") {
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(serveTampered ? Buffer.from("tampered-payload-content-mismatch", "utf8") : payloadBytes);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const checkRes = await checkForUpdates({
      currentVersion: "0.5.3",
      feedUrl: baseUrl,
      channel: "stable",
      platform: "darwin",
      arch: "arm64",
    });
    assert.equal(checkRes.available, true);
    assert.equal(checkRes.reason, "newer_version");
    assert.equal(checkRes.asset.filename, "AgyRemote-0.5.4-macos-arm64.dmg");

    const progressEvents = [];
    const dlDir = path.join(tmpDir, "downloads");
    const dlRes = await downloadAndVerifyAsset(checkRes.asset, {
      destDir: dlDir,
      onProgress: (p) => progressEvents.push(p),
    });
    assert.equal(dlRes.sha256, goodSha);
    assert.equal(dlRes.bytes, payloadBytes.length);
    assert.equal(fs.readFileSync(dlRes.filePath).equals(payloadBytes), true);
    assert.ok(progressEvents.length >= 1);

    // Tampered payload fails SHA-256 verification and leaves no leftover .tmp files
    serveTampered = true;
    const dlDirTampered = path.join(tmpDir, "tampered");
    await assert.rejects(
      () => downloadAndVerifyAsset(checkRes.asset, { destDir: dlDirTampered }),
      /SHA-256 verification failed/i,
    );
    const leftoverFiles = fs.existsSync(dlDirTampered) ? fs.readdirSync(dlDirTampered) : [];
    assert.deepEqual(leftoverFiles, []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("replaceLinuxAppImage atomically stages, chmods 0755, and swaps the target file", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-appimage-test-"));
  try {
    const targetAppImage = path.join(tmpDir, "AgyRemote.AppImage");
    const downloadedAppImage = path.join(tmpDir, "updates", "AgyRemote-0.5.4-linux-x64.AppImage");
    fs.mkdirSync(path.dirname(downloadedAppImage), { recursive: true });
    fs.writeFileSync(targetAppImage, "old-appimage-bytes", "utf8");
    fs.writeFileSync(downloadedAppImage, "new-appimage-bytes", "utf8");

    const res = replaceLinuxAppImage(downloadedAppImage, targetAppImage);
    assert.equal(res.targetPath, path.resolve(targetAppImage));
    assert.equal(fs.readFileSync(targetAppImage, "utf8"), "new-appimage-bytes");
    assert.equal(fs.existsSync(downloadedAppImage), false);

    if (process.platform !== "win32") {
      const mode = fs.statSync(targetAppImage).mode & 0o777;
      assert.equal(mode & 0o100, 0o100);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("buildUpdateBundle stages all 5 desktop installer types, emits latest.json and index.html, and rejects empty dirs", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bundle-test-"));
  try {
    const emptyDir = path.join(tmpDir, "empty");
    fs.mkdirSync(emptyDir);
    assert.throws(
      () =>
        buildUpdateBundle({
          distDir: emptyDir,
          outDir: path.join(tmpDir, "out-empty"),
          version: "0.5.3",
          channel: "stable",
        }),
      /No desktop installer artifacts found/i,
    );

    const distDir = path.join(tmpDir, "staged");
    fs.mkdirSync(path.join(distDir, "agyremote-desktop-windows"), { recursive: true });
    fs.mkdirSync(path.join(distDir, "agyremote-desktop-macos"), { recursive: true });
    fs.mkdirSync(path.join(distDir, "agyremote-desktop-linux"), { recursive: true });

    const files = [
      ["agyremote-desktop-windows/AgyRemote-Setup-0.5.3.exe", "win-nsis"],
      ["agyremote-desktop-windows/AgyRemote-0.5.3-portable.exe", "win-portable"],
      ["agyremote-desktop-windows/AgyRemote-Setup-0.5.3.exe.blockmap", "ignored-blockmap"],
      ["agyremote-desktop-macos/AgyRemote-0.5.3-macos-arm64.dmg", "mac-dmg"],
      ["agyremote-desktop-linux/AgyRemote-0.5.3-linux-x86_64.AppImage", "linux-appimage"],
      ["agyremote-desktop-linux/agyremote-desktop_0.5.3_amd64.deb", "linux-deb"],
    ];

    for (const [rel, content] of files) {
      fs.writeFileSync(path.join(distDir, rel), content, "utf8");
    }

    assert.equal(classifyArtifact("AgyRemote-Setup-0.5.3.exe.blockmap"), null);
    assert.deepEqual(classifyArtifact("AgyRemote-0.5.3-linux-x86_64.AppImage"), {
      platform: "linux",
      arch: "x64",
      packageType: "appimage",
      filename: "AgyRemote-0.5.3-linux-x86_64.AppImage",
    });
    assert.deepEqual(classifyArtifact("AgyRemote-0.5.3-linux-x64.AppImage"), {
      platform: "linux",
      arch: "x64",
      packageType: "appimage",
      filename: "AgyRemote-0.5.3-linux-x64.AppImage",
    });
    assert.deepEqual(classifyArtifact("AgyRemote-0.5.3-linux-aarch64.AppImage"), {
      platform: "linux",
      arch: "arm64",
      packageType: "appimage",
      filename: "AgyRemote-0.5.3-linux-aarch64.AppImage",
    });

    const outDir = path.join(tmpDir, "r2-out");
    const built = buildUpdateBundle({
      distDir,
      outDir,
      version: "0.5.3",
      channel: "beta",
      commitSha: "DeadBeef1234567",
      notes: "Test beta release notes",
      publishedAt: "2026-12-14T15:00:00.000Z",
    });

    assert.equal(built.manifest.version, "0.5.3");
    assert.equal(built.manifest.channel, "beta");
    assert.equal(built.manifest.commitSha, "deadbeef1234567");
    assert.equal(built.manifest.assets.length, 5);
    assert.equal(fs.existsSync(built.manifestPath), true);
    assert.equal(fs.existsSync(built.indexPath), true);

    const parsed = parseUpdateManifest(
      JSON.parse(fs.readFileSync(built.manifestPath, "utf8")),
      "https://updates.example.com/beta/latest.json",
    );
    assert.equal(parsed.assets.length, 5);
    for (const asset of parsed.assets) {
      const stagedAsset = path.join(built.releaseDestDir, asset.filename);
      assert.equal(fs.existsSync(stagedAsset), true);
      assert.ok(asset.downloadUrl.startsWith("https://updates.example.com/beta/releases/v0.5.3/"));
    }

    const defaults = loadBuildUpdateDefaults();
    assert.equal(defaults.channel, "stable");
    assert.equal(typeof defaults.feedUrl, "string");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
