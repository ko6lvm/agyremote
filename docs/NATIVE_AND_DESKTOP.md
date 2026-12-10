# AgyRemote Android WebView Shell (`native/*`) & Electron Desktop (`desktop/*`) Guide

Editing map, build/CI release rules, Android WebView & origin-gated JS bridge invariants, `v0.5.0` migration, Electron hardening invariants, platform gotchas, and `:core:test` / Electron checks.

---

## 1. Edit, Build & Release Workflow

- **No Backend Restart**: `native/`-only, `desktop/`-only, and `.github/workflows/native.yml` edits do not require bumping root [package.json](../package.json) or running `systemctl --user restart agyremote.service`.
- **Isolated Dependency Graphs**: Root `package.json` stays zero-dependency. Android Gradle dependencies live strictly in [native/gradle/libs.versions.toml](../native/gradle/libs.versions.toml) (`AGP 8.13.2`, `Kotlin 2.4.21`, `androidx.activity:activity-ktx 1.12.4`, `androidx.core:core-ktx 1.16.0`, `androidx.webkit 1.14.0`, `OkHttp 4.12.0`, `org.json 20240303` `compileOnly`/`testImplementation`). Electron devDependencies (`electron ^45.6.1`, `electron-builder ^26.18.0`, zero runtime deps) live strictly in [desktop/package.json](../desktop/package.json).
- **Single Canonical UI**: Both Electron Desktop (`desktop/`) and Android (`native/`) render [public/index.html](../public/index.html) (`public/*`), eliminating client UI duplication and feature drift.
- **Release Version Bump Checklist**:
  1. **Android**: Always bump `versionCode` (currently `20`) and `versionName` (currently `"0.6.3"`) in [native/androidApp/build.gradle.kts](../native/androidApp/build.gradle.kts), `SHELL_VERSION_NAME`/`SHELL_VERSION_CODE` in [AgyAndroidBridge.kt](../native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/AgyAndroidBridge.kt), `BackgroundAcpWatcher.shellUserAgent()`, and the default pill in [connect.html](../native/androidApp/src/main/assets/connect.html) / [offline.html](../native/androidApp/src/main/assets/offline.html).
  2. **Electron Desktop**: [desktop/package.json](../desktop/package.json) (`"version"` `"0.5.1"` + refreshed `desktop/package-lock.json`).
- **CI & Firebase App Distribution ([.github/workflows/native.yml](../.github/workflows/native.yml))**:
  - Triggers on `push` / `pull_request` to `main` & `beta` (+ `workflow_dispatch`): `node-backend-and-web`, `desktop-electron` (`ubuntu-latest` AppImage/deb + CSS restraint check, `windows-latest` NSIS/portable, `macos-latest` arm64 DMG with ad-hoc signing `identity: "-"` verified via `codesign --verify --deep --strict`), `native-android-tests` (`:core:test` + shell JS/CSS checks), and `native-android` (API `36`, optional keystore signing, Debug/Release APK/AAB, Firebase App Distribution group `main-beta`).

---

## 2. File & Subsystem Map

### Pure-JVM Android Core (`native/core/`)

| File | Responsibility & Key Symbols |
| --- | --- |
| [core/build.gradle.kts](../native/core/build.gradle.kts) | Pure-JVM (`kotlinJvm`, Java 17) library testable without Android SDK (`-PenableAndroid=false :core:test`). Uses `compileOnly(libs.org.json)` so Android DEX never gets duplicate `org.json` classes. |
| [UrlNormalizer.kt](../native/core/src/main/kotlin/org/ko6lvm/agyremote/core/UrlNormalizer.kt) | `normalizeBaseUrl()` (default port `80`/`443` stripping, loopback `http://`), `toWebSocketUrl()`, `extractOriginHeader()`, `isMatchingServerOrigin()`, `parseCustomHeaders()` / `sanitizeHeadersMap()` (blocks `host`, `cookie`, `origin`, `content-length`, `transfer-encoding`, `connection`, `upgrade`, `sec-websocket-*`, `proxy-*` & CRLF). |
| [HostProfileModels.kt](../native/core/src/main/kotlin/org/ko6lvm/agyremote/core/HostProfileModels.kt) | `HostProfile`, `AndroidShellState`, `HostProfileCodec` (`encodeShellStateJson`, `decodeShellStateJson`, `migrateFromLegacyV05State()` reading v0.5.0 `state_json` + `prefs_json`). |
| [AcpNotificationEvent.kt](../native/core/src/main/kotlin/org/ko6lvm/agyremote/core/AcpNotificationEvent.kt) | Sealed `AcpNotificationEvent` + `AcpNotificationParser.parse()` (`permission_request`, `permission_resolved`, `question_request`, `question_resolved`, `turn_done`, `turn_error`, incl. `node:<id>:<req>`). |

### Android WebView Shell (`native/androidApp/src/main/`)

- [AndroidManifest.xml](../native/androidApp/src/main/AndroidManifest.xml): `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `USE_BIOMETRIC`, `enableOnBackInvokedCallback="true"`, `configChanges="orientation|screenSize|screenLayout|smallestScreenSize|keyboard|keyboardHidden|uiMode"` (prevents WebView reload on rotation/dark-mode), `ACTION_SEND` + `ACTION_SEND_MULTIPLE` (`*/*`), `adjustResize`.
- [MainActivity.kt](../native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/MainActivity.kt): Full-bleed edge-to-edge `WebView` + biometric lock overlay, canvas-matched root/WebView background color, zoom & overscroll disabled (`setSupportZoom(false)`, `builtInZoomControls = false`, `displayZoomControls = false`, `loadWithOverviewMode = false`, `View.OVER_SCROLL_NEVER`, scrollbars off so erratic swipes cannot zoom/pan the viewport), `; wv` stripped UA (SSO/OAuth compatible), `WebViewAssetLoader` (`https://appassets.androidplatform.net/assets/`), `CookieManager` legacy v0.5.0 Bearer cookie seeding (`agyremote_session`), `WindowInsetsCompat` → CSS `--android-inset-{top,bottom,left,right}` (collapsing bottom inset when IME opens), `shouldInterceptRequest` (local assets + same-origin `GET`/`HEAD` custom headers copying `Set-Cookie`), `onCreateWindow` external `ACTION_VIEW` links, `OpenMultipleDocuments` chooser, `OnBackPressedCallback` → `window.__agyHandleBack()`, Share Sheet intake, notification tap deep-link (`?chat=`), and foreground/background handoff.
- [AgyAndroidBridge.kt](../native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/AgyAndroidBridge.kt): Origin-verified `@JavascriptInterface` bridges (`AgyWebAppBridge` as `window.AgyAndroid` gated to active server origin — exposes `syncSystemBars()`, `setCanGoBack()`, `onWebAppReady()`, `openHostSwitcher()`, `setBiometricEnabled()`, `getShellInfo()`, `notifyEvent()`, `cancelNotification()`; `AgyLocalShellBridge` as `window.AgyAndroidShell` gated to local assets) reading `@Volatile currentMainFrameUrl` (never `webView.url` on `JavaBridge` thread).
- [AndroidHostStorage.kt](../native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/AndroidHostStorage.kt): `SharedPreferences("agyremote_host_state")` encrypted via `AndroidKeyStore` AES-256-GCM (`"agyremote_host_aes_v1"`), automatically migrating Compose `v0.5.0` profiles, headers, tokens, and biometric preferences on first launch.
- [AcpForegroundService.kt](../native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/AcpForegroundService.kt) & [BackgroundAcpWatcher.kt](../native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/BackgroundAcpWatcher.kt): Always-on `dataSync` foreground service running `OkHttp` `/ws/acp?nodes=1` (via `CookieManager` cookies + `extraHeaders` + legacy Bearer fallback) strictly while backgrounded with an active profile; stops on `onResume()` so WebView owns the live socket.
- [NotificationHelper.kt](../native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/NotificationHelper.kt), [PermissionActionReceiver.kt](../native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/PermissionActionReceiver.kt), [BiometricGate.kt](../native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/BiometricGate.kt): `IMPORTANCE_HIGH` approval notifications with inline **Allow / Deny** actions (`OkHttp` `POST /api/permissions/:id`), tap-to-open session, and `BiometricPrompt` lock (toggled in Web **Settings → Security**).
- **Local Assets (`native/androidApp/src/main/assets/`)**: `connect.html`, `connect.js`, `offline.html`, `offline.js`, `styles.css` (Pure `#ffffff`/`#0b0b0c` + Iris `#6d4eb3`/`#a78bfa` palette matching `values/` & `MainActivity.kt` startup canvas, flat styling, top-aligned scrollable `.page-shell`, streamlined Server URL form, collapsed `<details>` custom headers, saved servers list, async connection test).

### Electron Desktop (`desktop/`)

- [main.js](../desktop/src/main.js) (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, origin-scoped headers/permissions, Chrome-UA SSO fallback, `file://`-scoped `agyDesktop` IPC, `app.setName("AgyRemote")` + `page-title-updated` lock to `"AgyRemote"`, Pure `#ffffff`/`#0b0b0c` startup background, `getWindowFrameOptions()` — macOS `titleBarStyle: "hidden"` + `trafficLightPosition: { x: 16, y: 19 }`, Windows `titleBarStyle: "hidden"` + `titleBarOverlay` (`WIN_TITLEBAR_OVERLAY_HEIGHT = 40`, `autoHideMenuBar: true`) + `agy:titlebar-overlay-theme` IPC, Linux `"default"`, `agy:fullscreen-changed` sync), [preload.js](../desktop/src/preload.js) (`data-desktop-titlebar` / `data-desktop-fullscreen`, Windows top-right computed surface color observer with Pure `#ffffff`/`#0b0b0c` fallbacks, `file://`-gated `agyDesktop`), [config.js](../desktop/src/config.js) (`ProfileStore` `0600`, Linux `safeStorage` `basic_text` check, Pure `TITLEBAR_THEME_PALETTE`), [connect.html](../desktop/src/connect.html) / [connect.js](../desktop/src/connect.js), [offline.html](../desktop/src/offline.html) / [offline.js](../desktop/src/offline.js), [styles.css](../desktop/src/styles.css) (Iris + Pure defaults), [test/config.test.js](../desktop/test/config.test.js) (8 tests).

---

## 3. Android, Electron & CI Pitfalls

1. **Android `org.json` DEX & API-26 Compatibility**: Keep `compileOnly(libs.org.json)` (never `implementation`) in [native/core/build.gradle.kts](../native/core/build.gradle.kts) and stick to Android API-26-standard `org.json` methods (`optString`, `optBoolean`, `optLong`, `optJSONObject`, `optJSONArray`, `keys()`, `length()`).
2. **`@JavascriptInterface` Threading**: WebView bridges run on `JavaBridge`, not the UI thread — always read `@Volatile currentMainFrameUrl` instead of `webView.url`, and dispatch UI/WebView methods via `runOnUiThread`.
3. **Android SSO & Custom Headers**: Stripping `; wv` from `WebSettings.userAgentString` and enabling `setAcceptThirdPartyCookies()` keeps Google/Cloudflare/Authelia SSO working. Custom headers in `shouldInterceptRequest` apply only to `GET`/`HEAD` (copying `Set-Cookie` back to `CookieManager`); `POST` bodies and JS `WebSocket` upgrades rely on `CookieManager` SSO/session cookies.
4. **Electron macOS Signing & Auto-Publish Disable**: Keep `"publish": null` inside `build` in [desktop/package.json](../desktop/package.json) (prevents `GH_TOKEN` publish-config auto-detection crashes), `mac.identity: "-"`, `hardenedRuntime: false`, `gatekeeperAssess: false`, `CSC_IDENTITY_AUTO_DISCOVERY=false`, CI `codesign --verify --deep --strict`, and `--publish never`.
5. **GitHub Actions YAML**: Never put `${{ secrets.* }}` inside step `if:` conditions, never name a bash variable `GROUPS` (use `TARGET_GROUPS`), and strip whitespace before `base64 -d`.

Verification commands & test inventories live in [TESTING.md](TESTING.md).
