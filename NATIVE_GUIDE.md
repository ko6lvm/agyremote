# AgyRemote Native (Android & Desktop) Editing Guide (`NATIVE_GUIDE.md`)

Fast navigation map, Android shell invariants, design tokens, reusable Compose primitives, state/wire-protocol sync hooks, Firebase release checklist, and KMP testing recipes for editing the **AgyRemote** native client (`native/*`).

Read [AGENTS.md](AGENTS.md) alongside this guide for repository-wide constraints, doc-sync rules, and verification commands, and [UI_GUIDE.md](UI_GUIDE.md) when mirroring web SPA (`public/*`) parity.

---

## 1. Edit, Build & Release Workflow

- **No backend restart or `package.json` bump needed**: `native/`-only edits (and `.github/workflows/native.yml` edits) never require bumping root [package.json](package.json) or running `systemctl --user restart agyremote.service`.
- **Separate Gradle dependency graph**: Root `package.json` stays zero-dependency; Kotlin/Compose Multiplatform dependencies are managed exclusively in [native/gradle/libs.versions.toml](native/gradle/libs.versions.toml) (`Kotlin 2.4.21`, `Compose Multiplatform 1.11.1`, `Ktor 3.6.2`, `kotlinx.serialization 1.13.0`, `kotlinx.coroutines 1.11.0`, `AGP 8.13.2`).
- **Android SDK auto-detection (`-PenableAndroid`)**: [native/settings.gradle.kts](native/settings.gradle.kts) includes `:androidApp` (and applies `com.android.library` to `:shared`) only when `-PenableAndroid=true` or an Android SDK is detected via `ANDROID_HOME` / `ANDROID_SDK_ROOT` / `native/local.properties`. On machines without the Android SDK, pass `-PenableAndroid=false` to run shared KMP unit tests and compile the Desktop app cleanly.
- **4-File Native Version Bump Checklist** (required for every shipped Android/Desktop release so Firebase App Tester can deliver 1-tap in-place APK upgrades):
  1. [native/androidApp/build.gradle.kts](native/androidApp/build.gradle.kts): increment `versionCode` (fallback integer) and `versionName` (fallback string)
  2. [native/desktopApp/build.gradle.kts](native/desktopApp/build.gradle.kts): update `packageVersion`
  3. [native/shared/src/androidMain/kotlin/org/ko6lvm/agyremote/shared/Platform.android.kt](native/shared/src/androidMain/kotlin/org/ko6lvm/agyremote/shared/Platform.android.kt): update `AgyRemote-Android/<version>` in `platformUserAgent()`
  4. [native/shared/src/desktopMain/kotlin/org/ko6lvm/agyremote/shared/Platform.desktop.kt](native/shared/src/desktopMain/kotlin/org/ko6lvm/agyremote/shared/Platform.desktop.kt): update `AgyRemote-Desktop/<version>` in `platformUserAgent()`
- **CI & Firebase App Distribution ([.github/workflows/native.yml](.github/workflows/native.yml))**:
  - Triggers on `push` / `pull_request` to `main` and `beta` (plus `workflow_dispatch`) with 3 jobs: `node-backend-and-web`, `native-desktop-and-tests`, and `native-android`.
  - `native-android` installs Android API `36` (`build-tools;36.0.0`), builds Debug APK/AAB, decodes optional release signing secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) to build signed Release APK/AAB, uploads artifacts, and distributes the signed Release APK (falling back to Debug) to **Firebase App Distribution** (group `main-beta` via `FIREBASE_GROUPS`, credentials via `FIREBASE_SERVICE_ACCOUNT_KEY` + `FIREBASE_APP_ID`).
  - Keep `native/` commits scoped cleanly if unrelated uncommitted root/web edits exist in the working tree; verify pushed CI runs with `gh run watch <run-id> --exit-status`.

---

## 2. Native File & Subsystem Map

### Module Overview

| Path | Target / Role |
| --- | --- |
| [native/settings.gradle.kts](native/settings.gradle.kts) | Multi-module wiring (`:shared`, `:desktopApp`, conditional `:androidApp` via `hasAndroidSdk()`) |
| [native/gradle/libs.versions.toml](native/gradle/libs.versions.toml) | Centralized versions (`Kotlin 2.4.21`, `CMP 1.11.1`, `Ktor 3.6.2`, `AGP 8.13.2`, `minSdk 26`, `targetSdk 35`, `compileSdk 36`) |
| [native/shared/build.gradle.kts](native/shared/build.gradle.kts) | Shared KMP library (`jvm("desktop")` + optional `androidTarget` with `androidx.activity.compose`), `compose.resources` (`org.ko6lvm.agyremote.shared.resources`), bundled Google Sans `.ttf` fonts, and 8 `commonTest` suites |
| [native/androidApp/build.gradle.kts](native/androidApp/build.gradle.kts) | Android app shell (`applicationId = "org.ko6lvm.agyremote"`, `minSdk 26`, `targetSdk 35`, `compileSdk 36`, optional env-driven `release` signing config) |
| [native/desktopApp/build.gradle.kts](native/desktopApp/build.gradle.kts) | Compose Desktop JVM 17 shell (`Dmg`/`Msi`/`Deb` + `desktopJar`, entry `org.ko6lvm.agyremote.desktop.MainKt`) |
| [.github/workflows/native.yml](.github/workflows/native.yml) | 3-job CI workflow + signed Firebase App Distribution upload |

### Shared Core (`native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/`)

| File | Responsibility & Key Entry Points |
| --- | --- |
| [Platform.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/Platform.kt) | Cross-platform `expect` contracts: `createPlatformHttpClient()`, `platformUserAgent()`, `defaultDeviceName()`, `currentEpochMillis()`, `HostStateStorage`, `copyToClipboard()`, `openExternalUrl()`, `pickAttachmentFile()`, `PlatformNotifier` (`NativeNotificationEvent`), `BiometricAuthHelper`, `BackgroundKeepAliveController`, `SharedIncomingBridge`, `BackSwipeEdge`, `BrowserBackController`, `PlatformPredictiveBackHandler`, `PlatformBrowserView` |
| [model/AuthModels.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/AuthModels.kt) | Host URL normalization (`UrlNormalizer`), `PersistedHostState`, `PersistedHostProfile`, `PersistedAppPreferences`, login/refresh payloads |
| [model/SessionModels.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/SessionModels.kt) | Sessions, projects, workspaces, `buildNewChatChoices()` (merges projects + uncovered workspaces, filters missing/`/tmp` paths, deduplicates multi-folder projects), `isGenericSessionTitle()`, `NormalizedBlock`, `TurnMetrics`, `TurnMessage`, `QueuedMessage` (`createdAt: JsonPrimitive?`), `PromptSendResult`, `SessionHistoryResponse`, `PendingPermission`, `PendingQuestion`, `WsEnvelope`, non-null list serializers |
| [model/ModelCatalog.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/ModelCatalog.kt) | Antigravity model/effort/mode/orchestrator preset catalog (`agyModels` active models + `legacyAgyModels` preserving display labels for historical transcripts) |
| [model/InspectorModels.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/InspectorModels.kt) | Environment, Changes, Files, Swarm, Terminal WS events, Browser listener models |
| [model/UsageAndSettingsModels.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/UsageAndSettingsModels.kt) | Usage overview/buckets/models/chats/detail/calibration, quota, slash commands, server config models |
| [net/AgyApiClient.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/net/AgyApiClient.kt) | Ktor REST client (`AgyJson` lenient serializer with `coerceInputValues`, Bearer auth + custom extra headers, typed `ApiException`) covering auth, bootstrap, sessions, prompt/resume/load/cancel/queue/proceed, handoff, permissions/questions, inspector, usage, quota, and settings |
| [net/AcpSocketClient.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/net/AcpSocketClient.kt) | Auto-reconnecting `/ws/acp` WebSocket client with session subscription management and exponential backoff |
| [net/TerminalSocketClient.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/net/TerminalSocketClient.kt) | `/ws/terminal` WebSocket client (`input`, `resize`, `signal`, `clear`, `restart`) |
| [state/AgyAppStore.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/state/AgyAppStore.kt) | Single `StateFlow<AgyAppState>` store (`AppView`, `ProviderFilter`, `InspectorTab`, `InspectorState`, `UsageUiState`, `SettingsUiState`), session lifecycle (`selectSession()`, `sendPrompt()`, `resumeOrAttachActiveSession()`, `reconcileActiveSession()`, `upsertUserMessage()`), coalesced tail patching (`scheduleTailPatch()`, `flushPendingTailPatch()`), handoff staging, inspector & usage/settings controllers |
| [markdown/MarkdownParser.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/markdown/MarkdownParser.kt) | Linear-time O(N) GFM Markdown parser (headings, nested lists, task checkboxes, code fences, pipe tables with escaped pipes/inline code, inline formatting, clickable workspace file links, safe unclosed-delimiter handling) |
| [terminal/TerminalBuffer.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/terminal/TerminalBuffer.kt) | VT100/xterm parser & screen buffer (primary/alt screens, scrollback, CSI/ESC/OSC title, SGR 16/256/truecolor, erase/scroll) |
| [ui/theme/AgyTheme.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/theme/AgyTheme.kt) | `AgyPalette`, `AgyLightPalette`, `AgyDarkPalette` (1:1 with `public/styles.css`), `LocalAgyPalette`, `LocalAgyFonts` (Google Sans & Google Sans Code `400`/`500`), `ThemeMode`, `DensityMode` |
| [ui/components/AgyPrimitives.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/components/AgyPrimitives.kt) | Flat Claude-inspired Compose controls (`AgyIconButton`, `AgySurfaceButton`, `AgyPillTrigger`, `AgySearchInput`, `AgyFlatInput`, `AgySegmentedControl`, `AgySendButton`, `AgyStopButton`, `AgyScrollBottomFab`, `AgyFooterButton`) |
| [ui/components/AgyIcons.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/components/AgyIcons.kt) | Custom vector icon set (`AgyIcons`, zero `material-icons-extended` bloat) |
| [ui/AgyRemoteApp.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/AgyRemoteApp.kt) | Root `AgyRemoteApp(onDarkThemeChanged)` shell, `BiometricUnlockScreen`, `ConnectScreen`, responsive `WorkspaceShell` (mobile `ModalNavigationDrawer` + `ModalDrawerSheet(drawerState)` predictive back, centralized `PlatformPredictiveBackHandler` coordinator & flat `predictiveBackShift()` feedback, desktop 3-pane split), `SidebarContent` (`BusyPulseDot`, collapsed project indicators, `SessionRow`), `ChatPane` (message `LazyColumn`, `StreamingStatusRow`, smooth user-send scroll, pending permission/question banners, floating scroll-to-bottom FAB) |
| [ui/BackNavigation.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/BackNavigation.kt) | Pure-Kotlin deterministic universal Back resolver (`BackNavigationSnapshot`, `BackAction`, `resolveBackAction()`) and Back-dismissible `computeSlashMatches()` helper |
| [ui/BlockRenderers.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/BlockRenderers.kt) | `isActivityBlock()`, `groupMessageBlocks()`, `summarizeActivityRunDetails()` (`ActivityRunSummary`), `extractTurnFlowAndChecklist()`, `resolveFallbackChecklist()`, `getUserCollapseInfo()` / `buildUserPreviewMarkdown()`, `buildTurnMetricsView()`, `MessageItemView`, `ActivityGroupView`, `NormalizedBlockView`, `DiffLinesCard`, `PermissionBannerView`, `QuestionCardView`, `TurnChecklistCard`, `deriveWorkingPhase()`, `StreamingStatusRow` |
| [ui/ComposerAndDialogs.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/ComposerAndDialogs.kt) | `ComposerArea` (attachments, queued messages bar, Orchestrator proceed bar, staged handoff bar, slash autocomplete, send/stop/queue morph), `ModelPickerDialog` (unified `OrchestratorRoleTab` + `Next: Plan` / `Next: Execute` pill, OpenCode search/pin picker), `HandoffPreviewDialog`, `NewChatDialog`, `NewFolderDialog`, `RenameSessionDialog`, `WorkspaceFilePickerDialog` |
| [ui/InspectorPanel.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/InspectorPanel.kt) | 6-tab right inspector (with Swarm tab status dot & message count): `EnvironmentTabView`, `ChangesTabView` (`ChangedFileItem`), `FilesTabView` (with `External` badge when `WorkspaceFileResponse.external` or `source == "external"`), `SwarmTabView` (`Board` \| `Graph` switcher, Option A `--bg-surface` cards on `--bg-canvas` + collapsible full-width Roster on `bgSidebar` with 28dp jump button and muted `killed` dots, `AgySearchInput`, `MarkdownView` board messages with Copy + border-top autocollapse, interactive Compose `Canvas` Mention Graph & chronological Playback scrubber), `TerminalTabView` (with mobile extra-key bar), `BrowserTabView` |
| [ui/SwarmGraphModel.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/SwarmGraphModel.kt) | Pure KMP Swarm graph & playback engine (`buildSwarmGraphSnapshot()`, `stepSwarmSeq()`, `swarmAgentColorSlot()`, `getSwarmCollapseInfo()`, `buildSwarmPreviewMarkdown()`, `formatSwarmShortTime()`) mirroring Web 1:1 |
| [ui/MarkdownView.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/MarkdownView.kt) | Compose renderer for `MarkdownParser` AST (`CodeFenceCard` with copy, horizontally scrollable `MarkdownTable`, clickable workspace file links) |
| [ui/UsageScreen.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/UsageScreen.kt) | Usage & Quota dashboard (`KpiCard`, `BurnHistogramCard`, per-chat table, `UsageChatDetailDialog`, `UsageCalibrationDialog`, clipboard CSV/JSON export) |
| [ui/SettingsScreen.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/SettingsScreen.kt) | 5-section Settings screen (General, Models & Agent, Permissions & Sandbox, ACP & Quota, Security + host profiles) |

### Android Shell (`native/androidApp/` & `native/shared/src/androidMain/`)

| File | Responsibility |
| --- | --- |
| [MainActivity.kt](native/androidApp/src/androidMain/kotlin/org/ko6lvm/agyremote/android/MainActivity.kt) | `ComponentActivity`: wires `AndroidAppContext`, requests `POST_NOTIFICATIONS` on Android 13+, handles `ACTION_SEND` share intents (`text/plain`, `image/*`, 10 MiB cap), launches `OpenDocument` file picker, enables transparent edge-to-edge system bars synced via `AgyRemoteApp(onDarkThemeChanged = ...)` |
| [AcpForegroundService.kt](native/androidApp/src/androidMain/kotlin/org/ko6lvm/agyremote/android/AcpForegroundService.kt) | `FOREGROUND_SERVICE_TYPE_DATA_SYNC` service (`CHANNEL_ID = "agyremote_keepalive"`, ID `4101`) keeping `/ws/acp` alive during active turns or when background keep-alive is enabled; uses `org.ko6lvm.agyremote.shared.R.drawable.ic_stat_agyremote` + `#D97757` tint |
| [PermissionActionReceiver.kt](native/androidApp/src/androidMain/kotlin/org/ko6lvm/agyremote/android/PermissionActionReceiver.kt) | `BroadcastReceiver` handling inline Allow / Deny notification actions via `goAsync()` + background `POST /api/permissions/:id` using decrypted Bearer token from `HostStateStorage` |
| [Platform.android.kt](native/shared/src/androidMain/kotlin/org/ko6lvm/agyremote/shared/Platform.android.kt) | `AndroidAppContext` hook holder, Ktor `CIO` (`requestTimeout = 120_000L`), `AndroidKeystoreCrypto` (`AndroidKeyStore` AES-256-GCM `KEY_ALIAS = "agyremote_host_aes_v1"`), `AndroidHostStateStorage`, `AndroidPlatformNotifier` (`agyremote_approvals` & `agyremote_turns` channels), `AndroidBiometricAuthHelper`, `PlatformPredictiveBackHandler` (`androidx.activity.compose.PredictiveBackHandler`), authenticated `PlatformBrowserView` (`WebView` setting `agyremote_session` cookie, `BrowserBackController` history sync via `onPageStarted`/`onPageFinished`/`doUpdateVisitedHistory`, `lastLoadedUrl` recomposition guard, and same-origin GET interception when extra headers exist) |
| [AndroidManifest.xml](native/androidApp/src/androidMain/AndroidManifest.xml) | Permissions (`INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `USE_BIOMETRIC`), `allowBackup="false"`, `enableOnBackInvokedCallback="true"` (`tools:targetApi="33"`), `usesCleartextTraffic="true"`, `windowSoftInputMode="adjustResize"`, `singleTop`, `ACTION_SEND` intent filters, `Theme.AgyRemote`, adaptive icons |
| `androidApp/src/androidMain/res/` & `shared/src/androidMain/res/` | Hollowed-out 4-point sparkle adaptive launcher icons (`mipmap-anydpi-v26/ic_launcher*.xml`, `drawable/ic_launcher_{background,foreground,monochrome}.xml` — `#1E1D1B` bg, `#D97757` fg, `#FFFFFF` Material You monochrome), monochrome status-bar icon (`shared/.../drawable/ic_stat_agyremote.xml`), and edge-to-edge launch window themes (`values/styles.xml` `#FAF9F5` & `values-night/styles.xml` `#191918`) |

### Desktop Shell (`native/desktopApp/` & `native/shared/src/desktopMain/`)

- [Main.kt](native/desktopApp/src/desktopMain/kotlin/org/ko6lvm/agyremote/desktop/Main.kt): Single-window Compose Desktop app persisting `WindowGeometry` under `~/.config/agyremote-native/` with debounced saves and custom `AgyBrandIconPainter` window icon (matching the hollowed-out 4-point sparkle).
- [Platform.desktop.kt](native/shared/src/desktopMain/kotlin/org/ko6lvm/agyremote/shared/Platform.desktop.kt): Ktor `CIO` (`requestTimeout = 120_000L`), atomic `0600` XDG persistence (`host_state.json`, `preferences.json`), AWT `FileDialog` attachment picker (`10 MiB` cap), and OS notifications (`notify-send` / `osascript`).

---

## 3. Design Tokens, Edge-to-Edge & Compose Restraint Rules

- **1:1 Palette & Typography ([AgyTheme.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/theme/AgyTheme.kt))**: Always pull colors from `LocalAgyPalette.current` (`bgCanvas`, `bgSidebar`, `bgSurface`, `bgSurfaceHover`, `bgUserBubble`, `bgCode`, `bgPopover`, `bgInput`, `border`, `borderSubtle`, `borderStrong`, `textPrimary`, `textSecondary`, `textMuted`, `accent`, `accentHover`, `green`, `amber`, `red`, `blue`, `purple`, `diffAddBg`, `diffDelBg`, `usageTint*`) and fonts from `LocalAgyFonts.current` (`sans`, `mono`). Stick to `FontWeight.Normal` (`400`) and `FontWeight.Medium` (`500`) — never `SemiBold`/`Bold`, glassmorphism/blur, heavy drop shadows, or uppercase shouting.
- **Android Edge-to-Edge & Transparent System Bars (No Gray Bars)**:
  - Keep `MainActivity` calling `enableEdgeToEdge(...)` with transparent `SystemBarStyle` AND syncing icon contrast dynamically via `AgyRemoteApp(onDarkThemeChanged = { isDark -> ... })`, setting `window.isNavigationBarContrastEnforced = false` on API 29+.
  - Apply `Modifier.systemBarsPadding()` **inside** `AgyRemoteApp`'s full-bleed `Surface(color = palette.bgCanvas)` — never outside it, or the status/navigation bar insets will expose gray Android defaults.
  - Keep `values/styles.xml` (`#FAF9F5`) and `values-night/styles.xml` (`#191918`) aligned with `AgyLightPalette.bgCanvas` / `AgyDarkPalette.bgCanvas` so cold launch frames match seamlessly.
- **Full-Width Disclosure Tap Targets**: Every collapsible header `Row` inside `BlockRenderers.kt` (`ActivityGroupView`, `"thinking"`, `"reads"`, `"commands"`, `"edit"`, `"plan_mode"`, `"subagents"`, `"tool"`, `CommandRow`, `ProviderSwitchDivider`, `TurnChecklistCard`) and `InspectorPanel.kt` (`ChangedFileItem`) **must** apply `Modifier.fillMaxWidth().clickable { ... }` (and `vertical = 3.dp` padding on nested rows) so tapping anywhere across the right side of a line expands/collapses it reliably on touchscreens.
- **Universal Back & Predictive Back Invariants ([BackNavigation.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/BackNavigation.kt))**:
  - Keep `android:enableOnBackInvokedCallback="true"` in `AndroidManifest.xml` and keep `ModalDrawerSheet(drawerState = drawerState, ...)` wired so Material 3's `DrawerPredictiveBackHandler` natively handles open drawer back swipes (while `resolveBackAction()` yields `DelegateToSystemOrDrawer` whenever `drawerOpen` is true or at root Chat, preserving OS predictive back-to-home animations).
  - Route all non-modal in-app back navigation through the single `WorkspaceShell` `PlatformPredictiveBackHandler` + `resolveBackAction()` priority ladder (`Usage`/`Settings` → `Browser WebView.canGoBack()` → Inspector `Files` open file → close `InspectorPanel` → dismiss slash autocomplete without clearing draft → OS default), keeping `PlatformBrowserView` wrapped in `key(selectedPort)` and guarded by `lastLoadedUrl` so recompositions never clobber WebView history.
  - Keep `PlatformPredictiveBackHandler` a no-op on Desktop (`Platform.desktop.kt`) so Terminal `Escape` keys continue reaching the PTY untouched, and never auto-cancel staged handoffs, pending permissions, or pending questions on Back.

---

## 4. State Architecture (`AgyAppStore`) & Web Parity Invariants

### Global vs. Per-Session State (`AgyAppState` in [AgyAppStore.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/state/AgyAppStore.kt))

- **Global state**: `host`, `savedProfiles`, `authenticated`, `biometricLocked`, `activeView`, `sessions`, `projects`, `workspaces`, `providerFilter`, `projectFilter`, `searchQuery`, `showArchived`, `providerCatalogs`, `pinnedOpenCodeModels`, `acpStatus`, `serverVersion`, `themeMode`, `densityMode`, `verbosity`, `expandThinking`, `enterToSend`, `usage`, `settings`.
- **Per-session state (MUST be reset via `withClearedActiveSession()` on chat switch/creation/deletion)**: `activeSessionId`, `activeMessages`, `activeHistoryHasMore`, `activeHistoryNextCursor`, `activeAcpAttached`, `activeHasDiskHistory`, `activeCompacting`, `activeAwaitingProceed`, `activeChecklist`, `activeModelState`, `activeConfigOptions`, `activeUsage`, `activeQueuedMessages`, `activeAvailableCommands`, `activeSkillCommands`, `activeThread`, `stagedHandoff`, plus `inspector.clearedForSessionSwitch()`.

### Hard Lifecycle & Rendering Invariants

1. **Attach-Before-Send & 404 Self-Healing**: `POST /api/sessions/:id/prompt` returns HTTP 404 (`"Session is not loaded"`) on disk-only sessions until attached. `sendPrompt()` must track `activeAcpAttached` / `activeHasDiskHistory` from `GET /history`, call `POST /resume` (falling back to `POST /load` when `!hasDiskHistory`) before `POST /prompt`, retry once on 404 if idle-evicted, revert `busy` / `busyStartedAt` on send failure, and reconcile via 450ms fallback if WS drops.
2. **Optimistic Send, Dedup & Coalesced Tail Patching**: `sendPrompt()` inserts an optimistic user message immediately and smooth-scrolls to the bottom (`animateScrollToItem()`). `upsertUserMessage()` deduplicates against HTTP `202` `userMessage` and WS `user_message`. `scheduleTailPatch()` must flush any pending patch immediately whenever incoming message IDs change so `user_message` is never overwritten by a trailing assistant patch.
3. **Wire Schema Flexibility**:
   - `QueuedMessage.createdAt` must stay `JsonPrimitive?` (backend sends ISO-8601 strings, not epoch longs).
   - Keep `NonNullPendingPermissionListSerializer` / `NonNullPendingQuestionListSerializer` and `coerceInputValues = true` in `AgyJson` so explicit JSON `null`s never crash deserialization.
   - Guard all title merges with `isGenericSessionTitle()` so generic `"Conversation"` / `"New conversation"` placeholders never clobber real titles.
4. **Low-Verbosity Grouping, Checklists, Streaming Status & Turn Metrics ([BlockRenderers.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/BlockRenderers.kt))**:
   - `isActivityBlock()` **must** include `"edit"` alongside `"thinking"`, `"reads"`, `"commands"`, `"subagents"`, `"tool"` (while excluding `plan_mode` and `enter_plan_mode`/`exit_plan_mode`), and `summarizeActivityRunDetails()` mirrors `public/app.js` (status dot, thought/read/command/edit/tool/subagent counts, right-aligned `+add` / `-del` totals).
   - Never render a sticky checklist bar above the composer; use `extractTurnFlowAndChecklist()` + `resolveFallbackChecklist()` to attach `TurnChecklistCard` to the bottom of its assistant turn right above the footer.
   - Render `StreamingStatusRow` (14dp 2dp rotating terracotta arc every 850ms, amber wait dot for pending permissions/questions, `deriveWorkingPhase()`, truncated monospace detail, live elapsed timer) as `item(key = "streaming-status-row")` at the tail of `ChatPane`'s `LazyColumn` while `active.busy` is true.
   - Auto-collapse long user messages (`>= 12` lines or `>= 700` chars) via `getUserCollapseInfo()` / `buildUserPreviewMarkdown()` while keeping Copy copying full text; render inline `buildTurnMetricsView()` (duration, TTFT, tokens, `tok/s`, expandable breakdown) opposite the right-aligned assistant Copy button when `!isStreaming`.
5. **Clean New Chat Picker & Unassigned Isolation**: Use `buildNewChatChoices()` (`SessionModels.kt`) so New Chat merges configured projects with uncovered `workspaces`, excludes missing (`cwdExists == false`) or ephemeral `/tmp` directories, deduplicates multi-folder projects, and isolates Unassigned (`cwd == ""`) sessions without falling back to `defaultCwd`.
6. **Unified Orchestrator Picker ([ComposerAndDialogs.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/ComposerAndDialogs.kt))**: Keep Native presets (`Orchestrator (Neon/Carbon/Argon)`), the single 2-tab `OrchestratorRoleTab` switcher editing one shared model + capitalized `Low / Medium / High / Extra` effort picker, and the compact `Next: Plan` / `Next: Execute` pill.

---

## 5. Web → Native Parity Backlog (Pending in Native)

Native Android & Desktop parity was last synced around commit `bb9c7c3` (Native `v0.4.8` / Server `v0.3.19`). The following **verified** Web (`public/*`) capabilities have since shipped (through backend `v0.3.36` plus the desktop-ergonomics & floating-Settings passes) and are **not yet implemented** in `native/`:

- **Multi-Device Hub/Spoke Federation (v0.3.19–v0.3.36)**:
  - `X-AgyRemote-MultiNode: 1` HTTP header and `/ws/acp?nodes=1` / `/ws/terminal?nodes=1` opt-in (`AgyApiClient`, `AcpSocketClient`, `TerminalSocketClient`).
  - `node_status`, `inventory_updated`, and `customizations_sync_status` WebSocket event handling plus offline spoke state clearing.
  - Sidebar `#nodes-status-list` live spoke ACP status pills, sidebar/usage/draft device filters, inline `.project-node-tag` labels, remote `nodeId` query/body routing (`chat`, scoped `permissions`/`questions` `node:<nodeId>:<requestId>` + `?nodeId=`, inspector, remote `/ws/terminal`), offline cached transcript reads + read-only composer lock banner, New Chat / Create Folder device selectors, **Settings → Devices** management tab (pairing command generator `#pair-device-dialog`, per-spoke `machineConfig`, **Restart ACP**, spoke **Update**, Hub → Spoke global rules & skills sync), and cross-device `updatedAt` merged session sorting.
- **Execution Modes, CLI Sync & Live ACP Controls (v0.3.28–v0.3.34)**:
  - Synced **Turbo** (`"turbo"`) execution mode option and dynamic `Default` mode description resolution reflecting `cliSettings` / `dangerouslySkipPermissions` across Hub & Spokes.
  - Native CLI `cliToolPermission` sync (`~/.gemini/antigravity-cli/settings.json` with `artifactReviewPolicy: "asks-for-review"` enforcement) and `--dangerously-skip-permissions` (`dangerouslySkipPermissions`) Settings controls.
  - Local **Restart ACP** button (`POST /api/acp/restart`), per-host OpenCode availability gating (disabling unavailable host selections), and sidebar pending-approval dots (`pendingPermissionCount` / `pendingQuestionCount` + `permission_resolved` cleanup).
- **Usage & Quota Analytics Enhancements (v0.3.19–v0.3.36)**:
  - Multi-device `device` filter (`all | local | <nodeId>`), spend/freshness sync strip, partial-calibration warning banner, and spoke device badges on Per-Chat Usage rows.
  - **Safety Monitors Burn** category card (`Stage 2 · Pre-check` / `Stage 3 · Full review`), `Pool: Safety Monitors` filter, histogram Safety Monitors slice, per-chat `Monitor`/`Mon` badges & monitor cost sublines, and step-timeline monitor rows.
  - Context-aware filter toolbar (`#usage-active-window-chip`, custom-since popover, tab-scoped visibility of Search/Group/Filters) and `% used` quota card layout.
- **Conversation Actions & Media**:
  - `/fork` action (`POST /api/sessions/:id/fork`, chat context menu + `/fork` slash trigger) — Native currently renders existing `fork_banner` dividers in [BlockRenderers.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/BlockRenderers.kt) when viewing sessions forked elsewhere, but lacks the client trigger/API method.
  - Inline Markdown image rendering and Inspector `Files` image previews via `GET /api/workspace/raw`.
  - Zero-dependency LaTeX MathML rendering ([public/math_renderer.js](public/math_renderer.js): inline `$...$` / `\(...\)` and display `$$...$$` / `\[...\]` / closed ```` ```math ```` / environments with currency/shell false-positive guards and hover/focus Copy LaTeX button).
- **Inspector & Layout Divergence**:
  - Removal of the legacy **Browser** inspector tab (Web removed Browser preview in `v0.3.33`, leaving 5 tabs: Environment, Changes, Swarm, Terminal, Files; Native [InspectorPanel.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/InspectorPanel.kt) still includes `BrowserTabView`).
  - Compact single-column New Chat project rows and isolated per-chat unsent composer drafts (`state.composerDrafts`).
- **Desktop Web Ergonomics & Floating Settings Modal**:
  - `Cmd/Ctrl+K` fuzzy Command Palette (`#command-palette-dialog`), floating desktop hover/keyboard tooltips (`#ui-tooltip`, `popover="hint"`), global desktop shortcut suite (`Cmd/Ctrl+K`, `Cmd/Ctrl+B`, `Cmd/Ctrl+I`/`\`, `Cmd/Ctrl+,`, `Alt+N`/`S`/`1..5`/`ArrowUp`/`ArrowDown`, `/`, `Escape`), native arrow cursors & unfocused-window dimming, draggable pane resizers, bounded per-chat scroll memory, and `120 ms` read-only hover-prefetching (`GET /history`).
  - Centered floating Settings modal popup (`#settings-dialog` + top-layer `#toast-region` `popover="manual"`) with Material SVG navigation icons and redesigned **Devices** tab (Hub summary card, OS device avatars, inline rename, `⋮` `#device-item-menu` overflow menu, two-step revoke confirmation, persistent Machine Config `.ui-switch` disclosure, and universal Google Sans chrome typography) preserving the active Chat/Usage screen behind the backdrop (Native still uses a full-screen [SettingsScreen.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/SettingsScreen.kt)).

---

## 6. Android & CI Pitfalls (Don't Re-Introduce These)

- **AGP 8 `nonTransitiveRClass`**: `:androidApp` cannot resolve `:shared` resources through its own `R` class. Always import or fully qualify `:shared` drawables as `org.ko6lvm.agyremote.shared.R.drawable.ic_stat_agyremote` (see [AcpForegroundService.kt](native/androidApp/src/androidMain/kotlin/org/ko6lvm/agyremote/android/AcpForegroundService.kt#L43)).
- **Explicit KMP Android `res.srcDirs`**: Both [native/androidApp/build.gradle.kts](native/androidApp/build.gradle.kts#L36) and [native/shared/build.gradle.kts](native/shared/build.gradle.kts#L85) must explicitly declare `sourceSets.getByName("main").res.srcDirs("src/androidMain/res")` or Android resources in `src/androidMain/res` won't be packaged.
- **Compose `Color.Transparent` Import**: If `Color` isn't imported in a UI file (e.g. `BlockRenderers.kt`), qualify `androidx.compose.ui.graphics.Color.Transparent` (or add the import) and compile `:desktopApp:compileKotlinDesktop` to verify.
- **Ktor `MockEngine` Async Timing in `AgyAppStoreTest`**: Never use `StandardTestDispatcher` + `advanceUntilIdle()` for tests invoking Ktor `MockEngine` — `advanceUntilIdle()` returns before `MockEngine` resumes on `Dispatchers.Default`. Use `runBlocking` + `CoroutineScope(SupervisorJob() + Dispatchers.Default)` + `awaitUntil { ... }`, cancelling the scope in `finally`.
- **GitHub Actions CI (`.github/workflows/native.yml`)**:
  - Never reference `${{ secrets.* }}` inside a step-level `if:` expression (workflow parse error) — pass secrets via `env:` and check `[ -z "$VAR" ]` inside `run:`.
  - Never assign a bash variable named `GROUPS` — bash treats `GROUPS` as a readonly array of Unix GIDs and silently ignores assignments even under `set -euo pipefail`. Always use `TARGET_GROUPS`.
  - Strip whitespace (`tr -d '\r\n '`) before `base64 -d` when decoding `ANDROID_KEYSTORE_BASE64` and `chmod 600` temp credential files.

---

## 7. KMP Test Suites & Verification Commands

`native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/` contains **8** suites (**47** `@Test` cases):

| Suite | Tests | Coverage |
| --- | --- | --- |
| [MarkdownParserTest.kt](native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/markdown/MarkdownParserTest.kt) | 4 | Headings, nested lists, checkboxes, code fences, escaped-pipe tables, file links, unclosed-delimiter O(N) safety |
| [UrlNormalizerTest.kt](native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/model/UrlNormalizerTest.kt) | 4 | Bare-domain HTTPS normalization, localhost HTTP defaults, WS URL derivation, malformed URL rejection |
| [AgyApiClientTest.kt](native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/net/AgyApiClientTest.kt) | 7 | Bearer auth, API errors, REST paths/params, usage/settings endpoints, JSON null coercion, attachment/model/handoff/question contracts |
| [AgyAppStoreTest.kt](native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/state/AgyAppStoreTest.kt) | 13 | Filtering, WS permissions/questions/turn reconciliation, streaming tail patches, prefs, attach-before-prompt + 404/error rollback, `/load` fallback, `buildNewChatChoices()`, optimistic dedup + generic title protection + turn metrics merge, session transition cleanup, `/swarm board`/`/swarm graph` local intercept, `openSwarmBoard()` toggle, and live `WsEnvelope.swarmTool` immediate swarm refresh |
| [TerminalBufferTest.kt](native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/terminal/TerminalBufferTest.kt) | 3 | SGR colors, cursor moves, scrollback, alt screen, OSC title & erase line |
| [BackNavigationTest.kt](native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/BackNavigationTest.kt) | 6 | Unauthenticated/biometric OS pass-through, M3 drawer handoff, full priority ladder & predictive shift flags, multi-step Step Timeline & Open File journeys, `BrowserBackController` lifecycle, `computeSlashMatches()` Back-dismissal |
| [BlockGroupingTest.kt](native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/BlockGroupingTest.kt) | 6 | Low-verbosity activity grouping (including `edit` runs + diff stats/status, standalone `plan_mode`), turn-bottom checklist extraction + `resolveFallbackChecklist()`, `deriveWorkingPhase()`, long-prompt autocollapse & inline turn metrics, `truncatePathTail()` & `parseUnifiedDiffFallback()` |
| [SwarmGraphTest.kt](native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/SwarmGraphTest.kt) | 4 | Hub-and-spoke layout determinism, non-member `@token` filtering, `@all` broadcast expansion, reverse-edge flags, chronological playback scrubbing (`stepSwarmSeq()`), coordinator accent slot, and fence-safe preview truncation |

### Verification Commands

```bash
# 1. Shared KMP unit tests + Desktop compile & runnable JAR (no Android SDK needed)
cd native && ./gradlew -PenableAndroid=false :shared:desktopTest --rerun-tasks :desktopApp:compileKotlinDesktop :desktopApp:desktopJar

# 2. Android Debug APK & Bundle (requires JDK 21 + Android SDK API 36)
cd native && ./gradlew -PenableAndroid=true :androidApp:assembleDebug :androidApp:bundleDebug
```
