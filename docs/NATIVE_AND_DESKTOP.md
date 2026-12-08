# AgyRemote Native Android (`native/*`) & Electron Desktop (`desktop/*`) Guide

Editing map, build/CI release rules, Compose tokens & primitives, Electron hardening invariants, `AgyAppStore` lifecycle rules, Web-vs-Native parity status, platform gotchas, and KMP/Electron tests.

---

## 1. Edit, Build & Release Workflow

- **No Backend Restart**: `native/`-only, `desktop/`-only, and `.github/workflows/native.yml` edits do not require bumping root [package.json](../package.json) or running `systemctl --user restart agyremote.service`.
- **Isolated Dependency Graphs**: Root `package.json` stays zero-dependency. KMP dependencies live strictly in [native/gradle/libs.versions.toml](../native/gradle/libs.versions.toml) (`Kotlin 2.4.21`, `Compose Multiplatform 1.11.1`, `Ktor 3.6.2`, `kotlinx.serialization 1.13.0`, `kotlinx.coroutines 1.11.0`, `AGP 8.13.2`). Electron devDependencies (`electron ^45.6.1`, `electron-builder ^26.18.0`, zero runtime deps) live strictly in [desktop/package.json](../desktop/package.json). `:shared` keeps `jvm("desktop")` ([Platform.desktop.kt](../native/shared/src/desktopMain/kotlin/org/ko6lvm/agyremote/shared/Platform.desktop.kt)) solely to run `:shared:desktopTest` without requiring an Android SDK (`-PenableAndroid=false`).
- **Release Version Bump Checklist**:
  1. **Android**: [native/androidApp/build.gradle.kts](../native/androidApp/build.gradle.kts) (`versionCode` `16`, `versionName` `"0.5.0"`) and [Platform.android.kt](../native/shared/src/androidMain/kotlin/org/ko6lvm/agyremote/shared/Platform.android.kt) (`AgyRemote-Android/<version>` in `platformUserAgent()`).
  2. **Electron Desktop**: [desktop/package.json](../desktop/package.json) (`"version"` `"0.5.0"` + refreshed `desktop/package-lock.json`).
- **CI & Firebase App Distribution ([.github/workflows/native.yml](../.github/workflows/native.yml))**:
  - Triggers on `push` / `pull_request` to `main` & `beta` (+ `workflow_dispatch`): `node-backend-and-web`, `desktop-electron` (`ubuntu-latest` AppImage/deb + CSS restraint check, `windows-latest` NSIS/portable, `macos-latest` arm64 DMG with ad-hoc signing `identity: "-"` verified via `codesign --verify --deep --strict`), `native-android-tests` (`:shared:desktopTest`), and `native-android` (API `36`, optional keystore signing, Debug/Release APK/AAB, Firebase App Distribution group `main-beta`).

---

## 2. File & Subsystem Map

### Shared KMP Core (`native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/`)

| File | Responsibility & Key Symbols |
| --- | --- |
| [Platform.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/Platform.kt) | `expect` contracts (`createPlatformHttpClient()`, `platformUserAgent()`, `HostStateStorage`, `BiometricAuthHelper`, `BackgroundKeepAliveController`, `SharedIncomingBridge`, `PlatformPredictiveBackHandler`, `decodeImageBytes()`, etc.) |
| [model/AttachmentClassifier.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/AttachmentClassifier.kt) | Multi-file attachment classification (`MAX_ATTACHMENT_BYTES = 6 MiB`, text vs base64 image vs binary) |
| [model/AuthModels.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/AuthModels.kt) | `UrlNormalizer`, `PersistedHostState`, `PersistedHostProfile`, `PersistedAppPreferences` (incl. pane widths + local `accentPreset`, `customAccentHex`, `backgroundPreset`, `customBackgroundHex`) |
| [model/NodeModels.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/NodeModels.kt) | `NodeSummary`, `NodeCapabilities`, `NodeMachineConfig`, `CustomizationSyncStatus`, `isSpokeBelowM2` |
| [model/SessionModels.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/SessionModels.kt) | Sessions, projects, workspaces, `buildNewChatChoices()`, `isGenericSessionTitle()`, `NormalizedBlock`, `TurnMetrics`, `TurnMessage`, `QueuedMessage` (`createdAt: JsonPrimitive?`), `PendingPermission`/`Question`, `WsEnvelope`, non-null serializers |
| [model/ModelCatalog.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/ModelCatalog.kt) | Antigravity models/effort/modes (`turbo` + dynamic `Default` + `legacyAgyModels`) |
| [model/InspectorModels.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/InspectorModels.kt) & [UsageAndSettingsModels.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/UsageAndSettingsModels.kt) | Inspector, Usage (incl. Safety Monitors & `retiredProjects`), Quota (`fetchedAt`, `windowExpired`, `calibrationPartial`), Settings |
| [net/AgyApiClient.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/net/AgyApiClient.kt), [AcpSocketClient.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/net/AcpSocketClient.kt), [TerminalSocketClient.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/net/TerminalSocketClient.kt) | Ktor REST (`AgyJson` `coerceInputValues`, Bearer, `X-AgyRemote-MultiNode: 1`, `?nodeId=`) & auto-reconnecting `/ws/acp?nodes=1` & `/ws/terminal?nodes=1&nodeId=` (`4403`/`4429`/`4503`/`4504`) |
| [state/AgyAppStore.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/state/AgyAppStore.kt) | Single `StateFlow<AgyAppState>` store, attach-before-send, optimistic dedup, coalesced tail patching, `composerDrafts`, 6-entry LRU terminal cache, 24-entry LRU image cache, local appearance setters |
| [markdown/MarkdownParser.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/markdown/MarkdownParser.kt) & [MathParser.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/markdown/MathParser.kt) | O(N) GFM Markdown (`ol.start`, tables, file links, image embeds) & LaTeX expression lexer/parser with currency/shell guards |
| [terminal/TerminalBuffer.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/terminal/TerminalBuffer.kt) | VT100/xterm parser & screen buffer |
| [ui/theme/AgyTheme.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/theme/AgyTheme.kt) | `AgyPalette` (`onAccent`), `AccentPreset`, `BackgroundPreset`, `normalizeHexColor()`, `contrastingOnColor()`, `resolveEffectiveDarkTheme()`, `resolveAgyPalette()`, Google Sans / Google Sans Code `400`/`500` |
| [ui/components/AgyPrimitives.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/components/AgyPrimitives.kt) & [AgyIcons.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/components/AgyIcons.kt) | Flat Compose primitives (`AgySegmentedControl(fillWidth)`, `AgyAnimatedDisclosure`, `AgyRotatingChevron`, `Animatable` `pressSqueeze`, `agyViewTransitionSpec`, `AnimatedDialogContent`, custom vector brand marks) |
| [ui/AgyRemoteApp.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/AgyRemoteApp.kt) | Root shell (`onDarkThemeChanged`, `systemBarsPadding()` inside full-bleed `bgCanvas`), `BiometricUnlockScreen`, `ConnectScreen`, `WorkspaceShell` + single `PlatformPredictiveBackHandler`, global shortcuts |
| [ui/SidebarContent.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/SidebarContent.kt) & [ChatPane.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/ChatPane.kt) | Modular sidebar (`animateItem()`, `BusyPulseDot`, footer node status hidden when unpaired) & chat list (`<= 48.dp` bottom anchor, 24-session LRU `SessionDisclosureCache`) |
| [ui/BackNavigation.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/BackNavigation.kt) & [CommandPaletteDialog.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/CommandPaletteDialog.kt) | Universal Back priority resolver (`resolveBackAction()`) & fuzzy `Cmd/Ctrl+K` palette |
| [ui/BlockRenderers.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/BlockRenderers.kt) | `PLAN_MODE_TOOL_RE` (`name`/`title`), `isPlanModeBlock()`, `isActivityBlock()`, major-title-only `resolvePlanModeBannerCopy()`, `3.dp` plan stripe + `palette.textPrimary`, `TurnChecklistCard`, `StreamingStatusRow`, `DiffLinesCard`, autocollapse & inline metrics |
| [ui/ComposerAndDialogs.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/ComposerAndDialogs.kt), [InspectorPanel.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/InspectorPanel.kt), [SwarmGraphModel.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/SwarmGraphModel.kt), [MarkdownView.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/MarkdownView.kt), [MathView.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/MathView.kt) | Unified Orchestrator composer & modals, 5-tab Inspector (`inspectorTabSlideSpec()`, `fillWidth = false` toggles), Swarm graph/playback, workspace image `1x\|2x` lightbox, Canvas TeX renderer |
| [ui/UsageScreen.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/UsageScreen.kt) & [SettingsScreen.kt](../native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/SettingsScreen.kt) | Material One 3-tab Usage & Quota + 7-tab Settings (`General` incl. Accent & Background swatches + `#RRGGBB` custom hex inputs) |

### Android Shell & Electron Desktop

- **Android ([native/androidApp/](../native/androidApp/src/androidMain/kotlin/org/ko6lvm/agyremote/android/))**: [MainActivity.kt](../native/androidApp/src/androidMain/kotlin/org/ko6lvm/agyremote/android/MainActivity.kt) (edge-to-edge bars synced via `onDarkThemeChanged`, `ACTION_SEND`/`ACTION_SEND_MULTIPLE`, `OpenMultipleDocuments`), [AcpForegroundService.kt](../native/androidApp/src/androidMain/kotlin/org/ko6lvm/agyremote/android/AcpForegroundService.kt) (`dataSync` keep-alive, `ic_stat_agyremote`), [PermissionActionReceiver.kt](../native/androidApp/src/androidMain/kotlin/org/ko6lvm/agyremote/android/PermissionActionReceiver.kt) (`Allow`/`Deny` incl. `node:<id>:<req>`), [Platform.android.kt](../native/shared/src/androidMain/kotlin/org/ko6lvm/agyremote/shared/Platform.android.kt) (`AndroidKeyStore` AES-256-GCM, `PredictiveBackHandler`), [AndroidManifest.xml](../native/androidApp/src/androidMain/AndroidManifest.xml) (`enableOnBackInvokedCallback="true"`), and adaptive/monochrome sparkle icon + matching launch window themes (`#FAF9F5` / `#191918`).
- **Electron Desktop ([desktop/](../desktop/src/main.js))**: [main.js](../desktop/src/main.js) (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, origin-scoped headers/permissions, Chrome-UA SSO fallback, `file://`-scoped IPC, native `titleBarStyle: "default"`), [preload.js](../desktop/src/preload.js), [config.js](../desktop/src/config.js) (`ProfileStore` `0600`, Linux `safeStorage` `basic_text` detection), [connect.html](../desktop/src/connect.html) / [connect.js](../desktop/src/connect.js), [offline.html](../desktop/src/offline.html) / [offline.js](../desktop/src/offline.js), [styles.css](../desktop/src/styles.css), [test/config.test.js](../desktop/test/config.test.js).

---

## 3. Restraint Rules, State Invariants & Web-vs-Native Parity Delta

- **Kotlin Restraint & Edge-to-Edge**: Stick strictly to `FontWeight.Normal` (`400`) and `FontWeight.Medium` (`500`), zero `.uppercase()` UI transforms, zero glassmorphism/blur, zero `"Sync /quota"` stale copy, `fontFeatureSettings = "tnum"` on numeric metrics, `palette.onAccent` on accent fills, `fillWidth = false` on compact inline `AgySegmentedControl`s, `systemBarsPadding()` inside full-bleed `bgCanvas` `Surface` (+ `WindowInsets(0)` on `ModalDrawerSheet`), and `.fillMaxWidth().clickable` on all disclosure header rows.
- **`AgyAppState` & Back Invariants**: Always call `withClearedActiveSession()` on session switch/create/delete while preserving `composerDrafts` and LRU terminal cache. Single `PlatformPredictiveBackHandler` routes via `resolveBackAction()` (`Usage`/`Settings` → open File → Inspector → slash menu → OS/drawer), staying a no-op on desktop test host so Terminal `Escape` passes through.
- **Android `v0.5.0` Parity & Known Web `v0.4.6` (`496bbc1`) Deltas**:
  - **In Full Parity (`v0.5.0` + `75f6304`)**: Multi-device federation (`node_status`/`inventory_updated`, offline cache, Devices tab, customization sync), Turbo & CLI sync, 6 MiB multi-file uploads, Material One Usage + Safety Monitors, 5-tab Inspector, pure-Kotlin MathView + inline images, universal Back, `Cmd/Ctrl+K` Command Palette, major-title-only Plan/Execution banners (`isPlanModeBlock()`), and local Accent/Background presets + custom `#RRGGBB` appearance customization.
  - **Web-Only in `v0.4.6` (`496bbc1`, not yet ported to `native/`)**:
    1. Composer-first Option A New Chat project popover & `lastDraftProject` / Linux-first default (Android still uses `buildNewChatChoices()` inside the draft stage).
    2. Frontend `"mode": "folderless"` project creation dialog option (`"No folder"` Move-Chat/Create-Project UI helpers).
    3. Fixed `--claude` (`#C96442`/`#D97757`) separation on Claude Hero/Split/Histogram visuals when user picks a non-default Accent preset (`UsageScreen.kt` still uses `palette.purple` / `palette.accent`).
    4. Dual Gemini + Claude icons on mixed-provider Per-Chat Usage rows (`getChatModelBrands()`).
    5. WAAPI disclosure animations on `.ctx-consumers` (Environment) and enter/exit/expand animations on Changes diff views.

---

## 4. Android, Electron & CI Pitfalls

1. **AGP 8 `nonTransitiveRClass`**: `:androidApp` must reference `:shared` drawables as `org.ko6lvm.agyremote.shared.R.drawable.*`, and both Gradle files must wire `sourceSets.getByName("main").res.srcDirs("src/androidMain/res")`.
2. **Compose `AnimatedVisibility` Scope**: Inside a `Box` nested in a `Column`, write `androidx.compose.animation.AnimatedVisibility(...)` explicitly so Kotlin does not bind `ColumnScope.AnimatedVisibility`.
3. **Ktor `MockEngine` Async Tests**: In `AgyAppStoreTest`, use `runBlocking` + `CoroutineScope(SupervisorJob() + Dispatchers.Default)` + `awaitUntil { ... }`, never `StandardTestDispatcher`.
4. **Electron macOS Signing**: Keep `mac.identity: "-"`, `mac.hardenedRuntime: false`, `mac.gatekeeperAssess: false` with `CSC_IDENTITY_AUTO_DISCOVERY=false` + CI `codesign --verify --deep --strict`, and `--publish never`.
5. **GitHub Actions YAML**: Never put `${{ secrets.* }}` inside step `if:` conditions, never name a bash variable `GROUPS` (use `TARGET_GROUPS`), and strip whitespace before `base64 -d`.

Verification commands & all **16 KMP suites (`83` `@Test` cases)** + **1 Electron test suite (`6` tests)** are listed in [TESTING.md](TESTING.md).
