"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  MAC_TRAFFIC_LIGHT_POSITION,
  ProfileStore,
  TITLEBAR_THEME_PALETTE,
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
  sanitizeTitleBarOverlayColors,
} = require("../src/config");

test("normalizeServerUrl normalizes valid URLs and prepends appropriate schemes", () => {
  assert.equal(normalizeServerUrl("https://agy.example.com/"), "https://agy.example.com");
  assert.equal(normalizeServerUrl("agy.example.com"), "https://agy.example.com");
  assert.equal(normalizeServerUrl("localhost:3456/"), "http://localhost:3456");
  assert.equal(normalizeServerUrl("127.0.0.1:8080"), "http://127.0.0.1:8080");
  assert.equal(normalizeServerUrl("https://example.com:8443/sub/"), "https://example.com:8443/sub");

  assert.throws(() => normalizeServerUrl(""), /required/i);
  assert.throws(() => normalizeServerUrl("file:///etc/passwd"), /http/i);
  assert.throws(() => normalizeServerUrl("javascript:alert(1)"), /http/i);
  assert.throws(() => normalizeServerUrl("https://user:pass@agy.example.com"), /credentials/i);
  assert.throws(() => normalizeServerUrl("https://agy.example.com\r\n"), /control/i);
  assert.throws(() => normalizeServerUrl("https://agy.example.com/\nfoo"), /control/i);
});

test("parseCustomHeaders parses valid headers and blocks CR/LF and unsafe transport headers", () => {
  const parsed = parseCustomHeaders("CF-Access-Client-Id: abc123\nCF-Access-Client-Secret: xyz:999\n");
  assert.deepEqual(parsed, [
    { name: "CF-Access-Client-Id", value: "abc123" },
    { name: "CF-Access-Client-Secret", value: "xyz:999" },
  ]);
  assert.equal(
    formatHeadersText(parsed),
    "CF-Access-Client-Id: abc123\nCF-Access-Client-Secret: xyz:999",
  );

  // Deduplicates case-insensitively
  const deduped = parseCustomHeaders([
    { name: "X-Custom", value: "one" },
    { name: "x-custom", value: "two" },
  ]);
  assert.deepEqual(deduped, [{ name: "x-custom", value: "two" }]);

  // Rejects CR/LF/NUL injection
  assert.throws(() => parseCustomHeaders([{ name: "X-Test", value: "a\r\nEvil: 1" }]), /CR, LF/i);
  assert.throws(() => parseCustomHeaders([{ name: "X-Test\n", value: "a" }]), /CR, LF/i);

  // Rejects unsafe transport headers
  for (const unsafe of ["Host", "content-length", "Transfer-Encoding", "Connection", "Upgrade", "Origin", "Cookie"]) {
    assert.throws(
      () => parseCustomHeaders(`${unsafe}: bad`),
      /restricted/i,
      `Expected ${unsafe} to be rejected`,
    );
  }
});

test("isMatchingServerOrigin matches http(s) and ws(s) strictly by scheme family, host, and port", () => {
  assert.equal(isMatchingServerOrigin("https://agy.example.com/api/health", "https://agy.example.com"), true);
  assert.equal(isMatchingServerOrigin("wss://agy.example.com:443/ws/acp", "https://agy.example.com"), true);
  assert.equal(isMatchingServerOrigin("ws://localhost:3456/ws/acp", "http://localhost:3456"), true);
  assert.equal(isMatchingServerOrigin("http://127.0.0.1:80/api/health", "http://127.0.0.1"), true);

  // Rejects scheme downgrade, host mismatch, subdomain mismatch, port mismatch
  assert.equal(isMatchingServerOrigin("http://agy.example.com/api/health", "https://agy.example.com"), false);
  assert.equal(isMatchingServerOrigin("ws://agy.example.com/ws/acp", "https://agy.example.com"), false);
  assert.equal(isMatchingServerOrigin("https://evil.example.com/", "https://agy.example.com"), false);
  assert.equal(isMatchingServerOrigin("https://agy.example.com:8443/", "https://agy.example.com"), false);
  assert.equal(isMatchingServerOrigin("file:///tmp/x", "https://agy.example.com"), false);
});

test("clampWindowBounds clamps oversized, undersized, and off-screen bounds", () => {
  const workArea = { x: 0, y: 0, width: 1440, height: 900 };

  assert.deepEqual(clampWindowBounds({ width: 3000, height: 2000, x: 1200, y: 800 }, workArea), {
    width: 1440,
    height: 900,
    x: 0,
    y: 0,
  });

  assert.deepEqual(clampWindowBounds({ width: 200, height: 100, x: -50, y: -20 }, workArea), {
    width: 640,
    height: 480,
    x: 0,
    y: 0,
  });

  assert.deepEqual(clampWindowBounds({ width: 1200, height: 800 }, workArea), {
    width: 1200,
    height: 800,
  });
});

test("getSafeStorageStatus detects Linux basic_text plaintext fallback", () => {
  const linuxBasicText = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "basic_text",
  };
  const basicStatus = getSafeStorageStatus(linuxBasicText, "linux");
  assert.equal(basicStatus.encrypted, false);
  assert.equal(basicStatus.backend, "basic_text");
  assert.match(basicStatus.warning, /basic_text/i);

  const linuxLibsecret = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
  };
  const secretStatus = getSafeStorageStatus(linuxLibsecret, "linux");
  assert.equal(secretStatus.encrypted, true);
  assert.equal(secretStatus.backend, "gnome_libsecret");
  assert.equal(secretStatus.warning, null);

  const unavailable = getSafeStorageStatus({ isEncryptionAvailable: () => false }, "win32");
  assert.equal(unavailable.encrypted, false);
});

test("ProfileStore persists encrypted and plaintext fallback profiles atomically with 0600 mode", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-desktop-test-"));
  try {
    const configPath = path.join(tmpDir, "desktop_config.json");
    const xorKey = 0x5a;
    const mockSafeStorage = {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => "gnome_libsecret",
      encryptString: (text) => Buffer.from(Buffer.from(text, "utf8").map((b) => b ^ xorKey)),
      decryptString: (buf) => Buffer.from(buf.map((b) => b ^ xorKey)).toString("utf8"),
    };

    const store = new ProfileStore({ configPath, safeStorage: mockSafeStorage, platform: "linux" });
    const created = store.upsertProfile({
      name: "Prod",
      url: "https://agy.example.com/",
      headers: "CF-Access-Client-Id: id-1\nCF-Access-Client-Secret: sec-1",
    });

    assert.equal(created.url, "https://agy.example.com");
    assert.equal(created.headersEncryptedOnDisk, true);
    assert.equal(created.headerCount, 2);

    const rawOnDisk = JSON.parse(fs.readFileSync(configPath, "utf8"));
    assert.equal(typeof rawOnDisk.profiles[0].headersEncrypted, "string");
    assert.equal(rawOnDisk.profiles[0].headersPlain, undefined);
    if (process.platform !== "win32") {
      const mode = fs.statSync(configPath).mode & 0o777;
      assert.equal(mode, 0o600);
    }

    // Reload with same decryptor
    const reloaded = new ProfileStore({ configPath, safeStorage: mockSafeStorage, platform: "linux" });
    const active = reloaded.getActiveProfile();
    assert.equal(active.id, created.id);
    assert.deepEqual(active.headers, [
      { name: "CF-Access-Client-Id", value: "id-1" },
      { name: "CF-Access-Client-Secret", value: "sec-1" },
    ]);

    // Window bounds persistence
    reloaded.setWindowBounds({ width: 1100, height: 720, x: 40, y: 50, isMaximized: true });
    const reloaded2 = new ProfileStore({ configPath, safeStorage: mockSafeStorage, platform: "linux" });
    assert.deepEqual(reloaded2.getWindowBounds(), {
      width: 1100,
      height: 720,
      x: 40,
      y: 50,
      isMaximized: true,
    });

    // Plaintext fallback on Linux basic_text stores headersPlain instead of claiming encryption
    const fallbackPath = path.join(tmpDir, "fallback_config.json");
    const basicStorage = {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => "basic_text",
      encryptString: () => {
        throw new Error("Should not encrypt under basic_text");
      },
    };
    const fallbackStore = new ProfileStore({
      configPath: fallbackPath,
      safeStorage: basicStorage,
      platform: "linux",
    });
    const fallbackProfile = fallbackStore.upsertProfile({
      name: "PlaintextFallback",
      url: "http://127.0.0.1:3456",
      headers: "X-Proxy-Token: tok",
    });
    assert.equal(fallbackProfile.headersEncryptedOnDisk, false);
    const fallbackDisk = JSON.parse(fs.readFileSync(fallbackPath, "utf8"));
    assert.deepEqual(fallbackDisk.profiles[0].headersPlain, [{ name: "X-Proxy-Token", value: "tok" }]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("getWindowFrameOptions configures hidden inset on macOS, hidden overlay on Windows, and default on Linux", () => {
  const macFrame = getWindowFrameOptions("darwin");
  assert.equal(macFrame.titleBarStyle, "hidden");
  assert.deepEqual(macFrame.trafficLightPosition, { x: 16, y: 19 });
  assert.notEqual(macFrame.trafficLightPosition, MAC_TRAFFIC_LIGHT_POSITION);
  assert.equal(macFrame.titleBarOverlay, undefined);
  assert.equal(macFrame.autoHideMenuBar, undefined);

  const winLight = getWindowFrameOptions("win32");
  assert.equal(winLight.titleBarStyle, "hidden");
  assert.equal(winLight.autoHideMenuBar, true);
  assert.equal(winLight.trafficLightPosition, undefined);
  assert.deepEqual(winLight.titleBarOverlay, {
    color: "#ffffff",
    symbolColor: "#161616",
    height: 40,
  });

  const winDark = getWindowFrameOptions("win32", { isDark: true });
  assert.equal(winDark.titleBarStyle, "hidden");
  assert.equal(winDark.autoHideMenuBar, true);
  assert.equal(winDark.trafficLightPosition, undefined);
  assert.deepEqual(winDark.titleBarOverlay, {
    color: "#0b0b0c",
    symbolColor: "#f0f0f2",
    height: 40,
  });

  const linuxFrame = getWindowFrameOptions("linux");
  assert.deepEqual(linuxFrame, { titleBarStyle: "default" });
  assert.equal(linuxFrame.trafficLightPosition, undefined);
  assert.equal(linuxFrame.titleBarOverlay, undefined);

  const connectHtml = fs.readFileSync(path.join(__dirname, "../src/connect.html"), "utf8");
  const offlineHtml = fs.readFileSync(path.join(__dirname, "../src/offline.html"), "utf8");
  const mainJs = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  assert.match(connectHtml, /<title>AgyRemote<\/title>/);
  assert.match(connectHtml, /<h1>AgyRemote<\/h1>/);
  assert.match(offlineHtml, /<title>AgyRemote<\/title>/);
  assert.match(mainJs, /title:\s*"AgyRemote"/);
  assert.match(mainJs, /app\.setName\("AgyRemote"\)/);
  assert.match(mainJs, /mainWindow\.on\("page-title-updated"[\s\S]*?mainWindow\.setTitle\("AgyRemote"\)/);
});

test("getWindowsTitleBarOverlay and sanitizeTitleBarOverlayColors validate opaque 6-digit hex colors", () => {
  assert.deepEqual(getWindowsTitleBarOverlay(false), {
    ...TITLEBAR_THEME_PALETTE.light,
    height: WIN_TITLEBAR_OVERLAY_HEIGHT,
  });
  assert.deepEqual(getWindowsTitleBarOverlay(true), {
    ...TITLEBAR_THEME_PALETTE.dark,
    height: WIN_TITLEBAR_OVERLAY_HEIGHT,
  });

  assert.deepEqual(
    sanitizeTitleBarOverlayColors({ color: " #FAF9F5 ", symbolColor: " #1A1917 ", height: 999 }),
    { color: "#faf9f5", symbolColor: "#1a1917", height: 40 },
  );

  for (const invalid of [
    null,
    undefined,
    "not-an-object",
    {},
    { color: "#fff", symbolColor: "#1a1917" },
    { color: "#00000000", symbolColor: "#ffffff" },
    { color: "rgb(0,0,0)", symbolColor: "#ffffff" },
    { color: "red", symbolColor: "#ffffff" },
    { color: "#faf9f5\n", symbolColor: "#1a1917" },
    { color: "#faf9f5", symbolColor: "#1a1917\r" },
  ]) {
    assert.equal(sanitizeTitleBarOverlayColors(invalid), null);
  }
});

test("normalizeUpdateFeedUrl enforces https for non-loopback hosts and normalizes paths", () => {
  assert.equal(normalizeUpdateFeedUrl(""), "");
  assert.equal(normalizeUpdateFeedUrl("   "), "");
  assert.equal(normalizeUpdateFeedUrl(null), "");
  assert.equal(normalizeUpdateFeedUrl("updates.example.com/desktop/"), "https://updates.example.com/desktop");
  assert.equal(normalizeUpdateFeedUrl("https://updates.example.com/"), "https://updates.example.com");
  assert.equal(normalizeUpdateFeedUrl("127.0.0.1:8080/feed/"), "http://127.0.0.1:8080/feed");
  assert.equal(normalizeUpdateFeedUrl("http://localhost:3000/"), "http://localhost:3000");

  assert.throws(() => normalizeUpdateFeedUrl("http://updates.example.com"), /https:\/\//i);
  assert.throws(() => normalizeUpdateFeedUrl("https://user:pass@updates.example.com"), /credentials/i);
  assert.throws(() => normalizeUpdateFeedUrl("file:///tmp/latest.json"), /https/i);
  assert.throws(() => normalizeUpdateFeedUrl("https://updates.example.com\r\n"), /control/i);
});

test("normalizeUpdateChannel validates stable, beta, or default null", () => {
  assert.equal(normalizeUpdateChannel(null), null);
  assert.equal(normalizeUpdateChannel(""), null);
  assert.equal(normalizeUpdateChannel("  "), null);
  assert.equal(normalizeUpdateChannel("Stable"), "stable");
  assert.equal(normalizeUpdateChannel("BETA"), "beta");
  assert.throws(() => normalizeUpdateChannel("nightly"), /invalid update channel/i);
});

test("ProfileStore migrates legacy configs and persists updateSettings atomically", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-desktop-upd-cfg-"));
  try {
    const configPath = path.join(tmpDir, "desktop_config.json");
    // Simulate pre-v0.5.3 desktop_config.json with no updateSettings key
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        version: 1,
        activeProfileId: null,
        profiles: [],
        windowBounds: { width: 1220, height: 800, isMaximized: false },
      }),
      "utf8",
    );

    const store = new ProfileStore({ configPath, platform: "linux" });
    assert.deepEqual(store.getUpdateSettings(), {
      feedUrlOverride: "",
      channel: null,
      autoCheckOnStartup: false,
      skippedVersion: "",
    });

    const updated = store.setUpdateSettings({
      feedUrlOverride: "https://cdn.example.com/agy/",
      channel: "beta",
      autoCheckOnStartup: true,
      skippedVersion: "0.5.4+abc1234",
    });
    assert.deepEqual(updated, {
      feedUrlOverride: "https://cdn.example.com/agy",
      channel: "beta",
      autoCheckOnStartup: true,
      skippedVersion: "0.5.4+abc1234",
    });

    const reloaded = new ProfileStore({ configPath, platform: "linux" });
    assert.deepEqual(reloaded.getUpdateSettings(), updated);

    // Invalid feed URL does not corrupt existing persisted settings
    assert.throws(
      () => reloaded.setUpdateSettings({ feedUrlOverride: "http://insecure.example.com" }),
      /https:\/\//i,
    );
    assert.deepEqual(reloaded.getUpdateSettings(), updated);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
