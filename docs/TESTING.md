# AgyRemote Test Catalog & Verification Commands

Complete test inventory across Root Node/Web (**32** files, **201** cases as of `v0.4.13`), Android Core pure-JVM (**4** suites, **11** `@Test` cases as of `v0.6.6`), and Electron Desktop (**2** files, **17** cases as of `v0.5.3`).

> [!IMPORTANT]
> Run `npm test` and Gradle `:core:test` **sequentially** (never concurrently on low-RAM hosts) so Gradle JVM workers do not starve timing-sensitive Node integration tests.

---

## 1. Root Verification Commands

```bash
# 1. Per-file JS syntax check (incl. Android local shell assets)
for f in server.js lib/*.js public/*.js test/*.js native/androidApp/src/main/assets/*.js; do node --check "$f" || exit 1; done

# 2. Python PTY/ConPTY helper syntax + full zero-dep Node/UI test suite (32 files, 201 tests)
python3 -m py_compile lib/pty_helper.py lib/win_conpty_helper.py
npm test

# 3. CSS restraint audit on public/styles.css & Android shell assets/styles.css
! grep -rnE "color-mix\(|--[a-z0-9-]+-soft\b|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|backdrop-filter|transition:[^;]*allow-discrete|\.plan-mode-banner\.is-enter" public/styles.css
! grep -rnE "color-mix\(|--[a-z0-9-]+-soft\b|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|backdrop-filter|transition:[^;]*allow-discrete" native/androidApp/src/main/assets/styles.css

# 4. Electron desktop wrapper syntax, unit tests (17 tests), & CSS restraint audit
cd desktop && npm run check && npm test && cd ..
! grep -nE "color-mix\(|--[a-z0-9-]+-soft|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|backdrop-filter" desktop/src/styles.css desktop/scripts/download_page.html

# 5. Pure-JVM Android Core unit tests (4 suites, 11 tests, no Android SDK needed)
cd native && ./gradlew -PenableAndroid=false :core:test --rerun-tasks --no-daemon --max-workers=2 --console=plain && cd ..

# 6. Full Android Debug APK & App Bundle (requires JDK 21 + Android SDK API 36 / ANDROID_HOME)
cd native && ./gradlew -PenableAndroid=true :androidApp:assembleDebug :androidApp:bundleDebug
```

---

## 2. Node.js & Web SPA Test Catalog (`npm test` — 32 Files, 201 Cases)

| File | Cases | Coverage Summary |
| --- | --- | --- |
| [test/acp_bridge.test.js](../test/acp_bridge.test.js) | 31 | `matchesAllowlist` shell-meta guard, `session/new`/`resume`/`fork`/delete, idle LRU eviction, sliding `session/prompt` watchdog + pending approval/question pause, Turbo & Plan mode workspace/implementation-plan approval guards, `--dangerously-skip-permissions`/`--disable-telemetry` idle-safe restarts, live `syncLiveDiskProgress()` backfill & anti-duplicate thought/`plan_mode` reconciliation + `makeLiveMessageId()`, `isDiskTurnMatchingLive()` `/usage` ephemeral reply protection, `6 MiB` attachment persistence, cold-boot `agy models` catalog, `preferServerDefaultEffort` model-only switch & explicit effort RPCs, `closeSession(..., { cancelIfBusy: true })` queue/turn/interaction cleanup, `elicitation/create` `toolName`/`toolArgsText` extraction, `streamCoalesceMs` leading/trailing `thinking`/`prose` coalescing & timer cleanup, incremental `tailPatch` (`set_block`/`append_text`) delta reconstruction & non-checklist `liveChecklist` omission |
| [test/agy_cli_updater.test.js](../test/agy_cli_updater.test.js) | 4 | Version parsing/ANSI strip, manifest platform mapping, `fetchLatestAgyVersion()` manifest + GitHub `HEAD` fallback, `runAgyCliUpdate()`, `AgyCliUpdater` idle update + ACP restart, disk-ahead restart, busy `pending_idle` deferral, Windows locked-`.exe` `shutdown`/`retry`/`ensureStarted`, 30m failure cooldown & manual bypass, `--lock-machine-config` `403`, `AGY_CLI_DISABLE_AUTO_UPDATE` / manual-only `0h` skip guards, `createAppServer` `/api/acp/agy-update`, `/api/settings`, `agy_cli_update_status` WS (excluded from `mode=notifications`), and Hub↔Spoke `node_agy_update` / `SHARED_SETTINGS_KEYS` |
| [test/auth.test.js](../test/auth.test.js) | 4 | Bootstrap password, `scrypt` rotation, 30-day Bearer login/refresh, rate limiter & CSRF Origin check, `/ws/acp` Bearer upgrade |
| [test/autostart.test.js](../test/autostart.test.js) | 3 | macOS plist, UTF-16LE BOM Windows XML + HKCU Run fallback, Linux systemd unit, `--auto-update` / `--lock-machine-config`, cross-OS path guards |
| [test/chat_meta.test.js](../test/chat_meta.test.js) | 5 | Custom titles, archives (`PATCH /api/sessions/:id/meta` `archived: true` calling `closeSession({ cancelIfBusy: true })` on loaded sessions + `POST /api/sessions/:id/close`), project ID overrides/resets, `/api/bootstrap`, `StateStore` delegation, `/ws/acp` `?mode=notifications` + unsubscribed metadata filtering + `?deltas=1` `tailPatch`/`disk_update` diffing + static `gzip`/`ETag`/`304` + large JSON `gzip` |
| [test/customizations_sync.test.js](../test/customizations_sync.test.js) | 5 | Hub bundle snapshot, `.md` cross-OS path rewriting, symlink/traversal rejection, spoke backup (`GEMINI.md.pre-sync.bak`) & manifest deletes |
| [test/event_normalizer.test.js](../test/event_normalizer.test.js) | 9 | ACP/OpenCode event normalization, Patience/Myers/LCS 5000-line multi-hunk diffs, `args.Edits` multi-edit + `rawOutput` stat fallback, `plan_mode` & `ask_question` blocks, `reconcileDiskSyncedBlocks()` rebinding & late ACP claiming |
| [test/frontend_syntax.test.js](../test/frontend_syntax.test.js) | 9 | Per-file syntax, CSS restraint regexes, `<title>AgyRemote</title>` & HTML ID boot contract, VM mock-DOM SPA checks (Option A composer project picker, Move/Merge folderless pickers, native Orchestrator presets, `.composer-bar` / `@container composer` single-row flex-shrink, OpenCode pill `"Provider / "` stripping, `#model-trigger` `#ui-tooltip`, & 2-line `.model-row-title`, WAAPI `.ctx-consumers` & Changes transitions, positional rainbow context breakdown `.ctx-seg-0`..`.ctx-seg-7` & `.seg-free` checks, code/output-block vertical scroll-chaining CSS guard, CommonMark variable-length backtick/tilde fence parsing, toggle/select `Escape` & `/` shortcut focus checks, major-title Plan banners, Iris + Pure default palette + Terracotta/Warm presets & custom hex vars/color-scheme, Command Palette & Settings modal `@starting-style`/`[data-closing]` fallback & mid-close re-open, sliding `#settings-nav-indicator`, 11 collapsed `.setting-subpanel` `<details>` + live summary pills (`syncSettingsSubpanelSummaries()` / color pill dots) + WAAPI-wired `.device-machine-config`, block `29b` `#set-agy-auto-update`/`#btn-check-agy-update`/`agy_cli_update_status` WS/Devices `Update agy` & status badges, block `29c` `/usage` command + family default effort + `parseFileHref()` `#`/`#L` + `.question-tool-args` disclosure + multi-tool `deriveWorkingPhase()` + `applyChatMetaEvent()` archive cleanup, desktop physics, Electron macOS & Windows integrated titlebar CSS & `login.html` drag bar, Swarm Graph/Playback, in-place long `.activity-group`/`.cmd-item` streaming patching, `.is-closing`-aware 3-level `copyDetailsOpenState()`, `>1200px` disclosure animation guard, `_cancelAnimation()`, detached scroll-anchor cleanup, post-mount scroll preservation across sidebar/chat/inspector/Settings/inventory updates, macOS pane-resizer (`#inspector-resizer`/`#sidebar-resizer`) capture-loss, missed-`pointerup`, and titlebar-drag recovery, `?deltas=1` `tailPatch` DOM updates & mismatch `/history` reconcile, `__agySetAppBackgrounded` socket suspend/resume & `tailPatch` `stream_tick` haptics, plus mobile PWA manifest/viewport/icon, coarse-pointer newline `Enter`, `handleMobileBackNavigation()` priority stack, `shouldYieldSwipeToTarget()` horizontal-scroller/`.inspector-tabbar`/`.sidebar-device-filter` guards, `computeSwipeSnapDecision()` math, erratic sidebar swipe/multi-touch/`blur`/`toggleSidebar` cleanup + viewport scroll reset & root `overflow: clip`/`touch-action`/Android `MainActivity.kt` zoom-lock checks, mobile `.inspector-tab`/`topbar-title`/full-page Settings CSS checks, `receiveAndroidSharePayload()`, Settings → Security Android biometrics & server-switch bridge hooks, `#haptics-setting-row` `Off\|Standard\|Full` modes/cooldown/`stream_tick` throttling/swipe threshold detents/copy/`.ui-switch` VM checks, and static Android Kotlin/Gradle/asset haptic, `mode=notifications`, `__agySetAppBackgrounded`, `Accept-Encoding` & `v0.6.6` checks) |
| [test/handoff.test.js](../test/handoff.test.js) | 4 | Compact/balanced/deep briefs, fork briefs, `<agyremote_handoff>` wrap/strip, OpenCode `$0.00` estimates |
| [test/math_renderer.test.js](../test/math_renderer.test.js) | 4 | Delimiter scanning, currency/shell false-positive rejection, mid-stream unclosed blocks (incl. ```` ``` ```` & `~~~` fence breaks), MathML Core DOM + depth/node budget fallback |
| [test/model_state.test.js](../test/model_state.test.js) | 5 | Model/effort/mode & native preset canonicalization, legacy `kind: "orchestrator"` / `defaultModel: "orchestrator"` migration, `"turbo"` → `"accept-edits"`, CLI `settings.json` resolution, `parseAgyModelsOutput()` (`modelDefaultEfforts`), `getDefaultEffortForModel()` & family default preservation |
| [test/node_federation.test.js](../test/node_federation.test.js) | 14 | Hub↔Spoke pairing, idempotent Up-Arrow restarts, Hub-triggered `--auto-update`, `POST /api/acp/restart` & spoke updates, remote terminal mux & close codes, folderless `!inv` inventory, `offline_cache` + `503` write guards, `settings_sync` & `--lock-machine-config` `403`, remote safety monitors & `calibration_partial`, `hubCapabilities.tailPatch` internal delta negotiation & Hub remote `node_event` tiering (`deltas=1` / unsubscribed / `mode=notifications`) |
| [test/node_tunnel.test.js](../test/node_tunnel.test.js) | 6 | 5-byte binary chunks, `node:<id>:<inner>` scoping, route allowlist, header sanitization, 3-lane `PriorityWsSender` interleaving & backpressure |
| [test/pricing.test.js](../test/pricing.test.js) | 1 | 8 `RATE_SPECS` (incl. `gemini-flash-lite` monitor rates), intro/standard cutoffs, `gpt`/`openai` → `claude` pool, switch/rewind penalties |
| [test/projects.test.js](../test/projects.test.js) | 14 | `AntigravityProjectStore` SQLite title/folder resolution, `outside-of-project`/`/tmp` filtering, `POST /api/sessions` `{ projectId }` folderless `homeDir` spawn & `400` guard, folderless move/merge/`mode: "folderless"`/resume/fork, `uriToFsPath()` / `fsPathToFileUri()` legacy two-slash Windows URIs & `#`/`?`/`%` preservation |
| [test/projects_api.test.js](../test/projects_api.test.js) | 1 | `/api/projects*`, `/api/fs/browse`, `/api/storage/*`, `/api/usage/snapshot`, `DELETE /api/usage/ledger` |
| [test/provider_registry.test.js](../test/provider_registry.test.js) | 4 | Partial-failure isolation, merged session sorting, targeted restarts, provider-scoped permission/question dispatch |
| [test/quota.test.js](../test/quota.test.js) | 4 | `fetchAgyQuota()` JSON & `/quota` fallback, `parseWindowHours()`, `fetchedAtMs`-bounded calibration, `!windowExpired` rollover, `calibration_partial` |
| [test/spoke_updater.test.js](../test/spoke_updater.test.js) | 1 | Fast-forward pull, dirty/detached refusal, `node --check` reset rollback, 15-min cooldown, exit code `75` |
| [test/state_store.test.js](../test/state_store.test.js) | 4 | WAL `0600`, `_readCache` `_inTx` invalidation, folderless name dedup & prefix-stripped lookup, transitive merges, tombstones, spoke promotion, live-protected purge |
| [test/storage_retention.test.js](../test/storage_retention.test.js) | 4 | Symlink-safe disk inspection, mandatory `hasCommittedTranscript` cleanup guard, scratch pruning, mocked chunked clean/compact & auto-archive |
| [test/swarm.test.js](../test/swarm.test.js) | 5 | `swarm.json`/`members.json`/`board.jsonl` parsing, `@mention` extraction, `SwarmWatcher` parent-dir watching |
| [test/terminal.test.js](../test/terminal.test.js) | 6 | `SIGINT` interrupt, >6 KiB paste, `ENOENT`, `MAX_TERMINALS = 8`, `pipe` fallback, `resolveTerminalBackend()`, Win ConPTY structural checks |
| [test/terminal_emulator.test.js](../test/terminal_emulator.test.js) | 4 | VT100/xterm `TerminalBuffer` SGR colors, cursor/scrollback, alt screen, incremental `TerminalView` diff rendering |
| [test/threads.test.js](../test/threads.test.js) | 3 | Multi-segment collapse, fork preservation, snapshot prefixing, post-turn cost reconciliation |
| [test/transcript_reader.test.js](../test/transcript_reader.test.js) | 7 | Byte-indexed pagination, `durationMs` & `turnMetrics`, `<agyremote_handoff>` stripping |
| [test/transcript_watcher.test.js](../test/transcript_watcher.test.js) | 1 | Reference-counted `fs.watch` + poll `disk_update` emission |
| [test/usage.test.js](../test/usage.test.js) | 7 | Dedup, rewind/switch attribution, `queryWindowSummary()`, CLI/ACP safety monitor parser (`Nov→Jan`, timeout pruning, FIFO `FINISHED`), `pool="monitors"`, collapsed projects |
| [test/usage_ui.test.js](../test/usage_ui.test.js) | 11 | Pure formatters, Burn Histogram `Chart\|Table`, fixed `--claude` brand colors + multi-provider `.usage-chat-brand-icons`, multi-device pills, Safety Monitors, expired rollover labels, Deleted merge/purge, WAAPI row expand, `#usage-scroll`/`.usage-bucket-table-wrap`/`.dialog-body-scroll` preservation, expanded row & Table mode persistence, `preventScroll` focus, toggle-focus keyboard shortcut retention |
| [test/workspace.test.js](../test/workspace.test.js) | 18 | Path containment, diffs, `getEnvironmentInfo()`, workspace CRUD/browsing, precedence skills/rules discovery, image/SVG serving, `#`/`?`/literal `%20`/`#L`/`#heading` `file://` resolution, synthetic fork project inheritance, `syncCliSettingsFile()` |
| [test/ws.test.js](../test/ws.test.js) | 2 | RFC 6455 server handshake, fragmentation, `<= 123`-byte UTF-8 close reasons, auth rejection |
| [test/ws_client.test.js](../test/ws_client.test.js) | 1 | Client masking, custom headers, fragmentation, `awaitingPong` reset |

---

## 3. Android Core (`4` Suites, `11` Tests) & Electron (`2` Files, `17` Tests)

| Suite | Tests | Coverage |
| --- | --- | --- |
| [UrlNormalizerTest.kt](../native/core/src/test/kotlin/org/ko6lvm/agyremote/core/UrlNormalizerTest.kt) | 4 | Domain/loopback URL defaults, port `80`/`443` normalization, invalid URL/credential rejection, WS derivation, origin matching, RFC custom-header parsing & transport-header sanitization |
| [HostProfileModelsTest.kt](../native/core/src/test/kotlin/org/ko6lvm/agyremote/core/HostProfileModelsTest.kt) | 3 | `AndroidShellState` / `HostProfile` `org.json` round-trip, forbidden header filtering, legacy `v0.5.0` `state_json` + `prefs_json` migration & URL deduplication |
| [AcpNotificationEventTest.kt](../native/core/src/test/kotlin/org/ko6lvm/agyremote/core/AcpNotificationEventTest.kt) | 2 | Nested `permission_request` / `permission_resolved`, `question_request` / `question_resolved`, `turn_done`, `turn_error`, node-scoped IDs |
| [HapticKindTest.kt](../native/core/src/test/kotlin/org/ko6lvm/agyremote/core/HapticKindTest.kt) | 2 | Round-trip parsing of all 12 `HapticKind` wire keys, whitespace/case normalization, null/blank/unknown key rejection |
| [desktop/test/config.test.js](../desktop/test/config.test.js) | 11 | `normalizeServerUrl()`, `parseCustomHeaders()` safety, `isMatchingServerOrigin()`, `clampWindowBounds()`, `getWindowFrameOptions()` (macOS inset, Pure Windows `titleBarOverlay` + `autoHideMenuBar`, Linux default), `getWindowsTitleBarOverlay()` & `sanitizeTitleBarOverlayColors()`, `AgyRemote` HTML/window title lock, Linux `basic_text` detection, `0600` `ProfileStore`, `normalizeUpdateFeedUrl()`, `normalizeUpdateChannel()`, `updateSettings` migration/persistence |
| [desktop/test/updater.test.js](../desktop/test/updater.test.js) | 6 | `compareSemver()` & `isUpdateAvailable()` (incl. beta commit updates & local dev build guards), `resolveManifestUrl()` / `resolveDownloadPageUrl()` / `resolveAssetDownloadUrl()` / `validateSafeFilename()`, `selectUpdateAsset()` (NSIS/portable/DMG/AppImage/deb), end-to-end `checkForUpdates()` & streaming SHA-256 `downloadAndVerifyAsset()` (pass & tampered reject), atomic `replaceLinuxAppImage()`, `buildUpdateBundle()` manifest & `index.html` staging |
