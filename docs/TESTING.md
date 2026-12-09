# AgyRemote Test Catalog & Verification Commands

Complete test inventory across Root Node/Web (**31** files, **185** cases as of `v0.4.9`), Kotlin Multiplatform (**16** suites, **84** `@Test` cases as of `v0.5.0`), and Electron Desktop (**1** file, **8** cases as of `v0.5.0`).

> [!IMPORTANT]
> Run `npm test` and Gradle `:shared:desktopTest` **sequentially** (never concurrently on low-RAM hosts) so Gradle JVM workers do not starve timing-sensitive Node integration tests.

---

## 1. Root Verification Commands

```bash
# 1. Per-file JS syntax check
for f in server.js lib/*.js public/*.js test/*.js; do node --check "$f" || exit 1; done

# 2. Python PTY/ConPTY helper syntax + full zero-dep Node/UI test suite (31 files, 185 tests)
python3 -m py_compile lib/pty_helper.py lib/win_conpty_helper.py
npm test

# 3. CSS restraint audit on public/styles.css
! grep -rnE "color-mix\(|--[a-z0-9-]+-soft\b|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|backdrop-filter|transition:[^;]*allow-discrete|\.plan-mode-banner\.is-enter" public/styles.css

# 4. Electron desktop wrapper syntax, unit tests (8 tests), & CSS restraint audit
cd desktop && npm run check && npm test && cd ..
! grep -nE "color-mix\(|--[a-z0-9-]+-soft|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|backdrop-filter" desktop/src/styles.css

# 5. Native KMP shared unit tests (16 suites, 84 tests, no Android SDK needed) & Kotlin restraint audit
cd native && ./gradlew -PenableAndroid=false :shared:desktopTest --rerun-tasks --no-daemon --max-workers=2 --console=plain && cd ..
! grep -rnE "FontWeight\.(Bold|SemiBold|ExtraBold)|\"[^\"]*\bSync /quota\b|\.uppercase\(\)\)" native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/

# 6. Full Android Debug APK & App Bundle (requires JDK 21 + Android SDK API 36 / ANDROID_HOME)
cd native && ./gradlew -PenableAndroid=true :androidApp:assembleDebug :androidApp:bundleDebug
```

---

## 2. Node.js & Web SPA Test Catalog (`npm test` — 31 Files, 185 Cases)

| File | Cases | Coverage Summary |
| --- | --- | --- |
| [test/acp_bridge.test.js](../test/acp_bridge.test.js) | 26 | `matchesAllowlist` shell-meta guard, `session/new`/`resume`/`fork`/delete, idle LRU eviction, sliding `session/prompt` watchdog + pending approval/question pause, Turbo & Plan mode workspace/implementation-plan approval guards, `--dangerously-skip-permissions`/`--disable-telemetry` idle-safe restarts, live `syncLiveDiskProgress()` backfill & anti-duplicate thought/`plan_mode` reconciliation + `makeLiveMessageId()`, `6 MiB` attachment persistence, cold-boot `agy models` catalog, `streamCoalesceMs` leading/trailing `thinking`/`prose` coalescing & timer cleanup |
| [test/auth.test.js](../test/auth.test.js) | 4 | Bootstrap password, `scrypt` rotation, 30-day Bearer login/refresh, rate limiter & CSRF Origin check, `/ws/acp` Bearer upgrade |
| [test/autostart.test.js](../test/autostart.test.js) | 3 | macOS plist, UTF-16LE BOM Windows XML + HKCU Run fallback, Linux systemd unit, `--auto-update` / `--lock-machine-config`, cross-OS path guards |
| [test/chat_meta.test.js](../test/chat_meta.test.js) | 3 | Custom titles, archives, project ID overrides/resets, `/api/bootstrap` & `PATCH /api/sessions/:id/meta`, `StateStore` delegation |
| [test/customizations_sync.test.js](../test/customizations_sync.test.js) | 5 | Hub bundle snapshot, `.md` cross-OS path rewriting, symlink/traversal rejection, spoke backup (`GEMINI.md.pre-sync.bak`) & manifest deletes |
| [test/event_normalizer.test.js](../test/event_normalizer.test.js) | 9 | ACP/OpenCode event normalization, Patience/Myers/LCS 5000-line multi-hunk diffs, `args.Edits` multi-edit + `rawOutput` stat fallback, `plan_mode` & `ask_question` blocks, `reconcileDiskSyncedBlocks()` rebinding & late ACP claiming |
| [test/frontend_syntax.test.js](../test/frontend_syntax.test.js) | 8 | Per-file syntax, CSS restraint regexes, `<title>AgyRemote</title>` & HTML ID boot contract, VM mock-DOM SPA checks (Option A composer project picker, Move/Merge folderless pickers, native Orchestrator presets & `.composer-bar` layout, WAAPI `.ctx-consumers` & Changes transitions, positional rainbow context breakdown `.ctx-seg-0`..`.ctx-seg-7` & `.seg-free` checks, code/output-block vertical scroll-chaining CSS guard, CommonMark variable-length backtick/tilde fence parsing, toggle/select `Escape` & `/` shortcut focus checks, major-title Plan banners, Accent/Bg presets & custom hex vars/color-scheme, Command Palette, desktop physics, Electron macOS & Windows integrated titlebar CSS & `login.html` drag bar, Swarm Graph/Playback, in-place long `.activity-group`/`.cmd-item` streaming patching, `.is-closing`-aware 3-level `copyDetailsOpenState()`, `>1200px` disclosure animation guard, `_cancelAnimation()`, detached scroll-anchor cleanup, post-mount scroll preservation across sidebar/chat/inspector/Settings/inventory updates, and macOS pane-resizer (`#inspector-resizer`/`#sidebar-resizer`) capture-loss, missed-`pointerup`, and titlebar-drag recovery) |
| [test/handoff.test.js](../test/handoff.test.js) | 4 | Compact/balanced/deep briefs, fork briefs, `<agyremote_handoff>` wrap/strip, OpenCode `$0.00` estimates |
| [test/math_renderer.test.js](../test/math_renderer.test.js) | 4 | Delimiter scanning, currency/shell false-positive rejection, mid-stream unclosed blocks (incl. ```` ``` ```` & `~~~` fence breaks), MathML Core DOM + depth/node budget fallback |
| [test/model_state.test.js](../test/model_state.test.js) | 4 | Model/effort/mode & native preset canonicalization, legacy `kind: "orchestrator"` / `defaultModel: "orchestrator"` migration, `"turbo"` → `"accept-edits"`, CLI `settings.json` resolution, `parseAgyModelsOutput()` |
| [test/node_federation.test.js](../test/node_federation.test.js) | 13 | Hub↔Spoke pairing, idempotent Up-Arrow restarts, Hub-triggered `--auto-update`, `POST /api/acp/restart` & spoke updates, remote terminal mux & close codes, folderless `!inv` inventory, `offline_cache` + `503` write guards, `settings_sync` & `--lock-machine-config` `403`, remote safety monitors & `calibration_partial` |
| [test/node_tunnel.test.js](../test/node_tunnel.test.js) | 6 | 5-byte binary chunks, `node:<id>:<inner>` scoping, route allowlist, header sanitization, 3-lane `PriorityWsSender` interleaving & backpressure |
| [test/pricing.test.js](../test/pricing.test.js) | 1 | 8 `RATE_SPECS` (incl. `gemini-flash-lite` monitor rates), intro/standard cutoffs, `gpt`/`openai` → `claude` pool, switch/rewind penalties |
| [test/projects.test.js](../test/projects.test.js) | 13 | `AntigravityProjectStore` SQLite title/folder resolution, `outside-of-project`/`/tmp` filtering, `POST /api/sessions` `{ projectId }` folderless `homeDir` spawn & `400` guard, folderless move/merge/`mode: "folderless"`/resume/fork |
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
| [test/workspace.test.js](../test/workspace.test.js) | 17 | Path containment, diffs, `getEnvironmentInfo()`, workspace CRUD/browsing, precedence skills/rules discovery, image/SVG serving, synthetic fork project inheritance, `syncCliSettingsFile()` |
| [test/ws.test.js](../test/ws.test.js) | 2 | RFC 6455 server handshake, fragmentation, `<= 123`-byte UTF-8 close reasons, auth rejection |
| [test/ws_client.test.js](../test/ws_client.test.js) | 1 | Client masking, custom headers, fragmentation, `awaitingPong` reset |

---

## 3. Kotlin Multiplatform (`16` Suites, `84` Tests) & Electron (`1` File, `8` Tests)

| Suite | Tests | Coverage |
| --- | --- | --- |
| [MarkdownParserTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/markdown/MarkdownParserTest.kt) | 6 | Headings, nested & loose `<ol>`, checkboxes, CommonMark variable-length backtick/tilde & nested code fences, math, images, pipe tables, unclosed O(N) safety |
| [MathParserTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/markdown/MathParserTest.kt) | 3 | TeX delimiters, currency/shell guards, fractions/roots/matrices, unclosed-stream guards |
| [AttachmentClassifierTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/model/AttachmentClassifierTest.kt) | 2 | `6 MiB` limit, UTF-8 text vs base64 image vs binary classification |
| [UrlNormalizerTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/model/UrlNormalizerTest.kt) | 4 | HTTPS/HTTP defaults, WS derivation, malformed URL rejection |
| [AgyApiClientTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/net/AgyApiClientTest.kt) | 8 | Bearer auth, MultiNode/`?nodeId=` routing, native preset `ModelState` serialization, project CRUD, node/usage/settings endpoints, null coercion |
| [AgyAppStoreTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/state/AgyAppStoreTest.kt) | 19 | Filtering, WS reconciliation, attach-before-send, `/fork`, offline cache, `composerDrafts`, OpenCode gating, `/swarm` |
| [TerminalBufferTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/terminal/TerminalBufferTest.kt) | 3 | SGR colors, cursor moves, scrollback, alt screen, OSC title |
| [BackNavigationTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/BackNavigationTest.kt) | 6 | OS/M3 drawer handoff, full priority ladder, predictive flags, slash dismissal |
| [BlockGroupingTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/BlockGroupingTest.kt) | 8 | Low-verbosity grouping (`edit` + diff stats, standalone `plan_mode` & `PLAN_MODE_TOOL_RE` `name`/`title`), `resolvePlanModeBannerCopy()`, Turn Plan checklist, `deriveWorkingPhase()`, autocollapse & inline metrics |
| [ChatMotionAndStateTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/ChatMotionAndStateTest.kt) | 4 | Deterministic message keys, 48dp/16dp bottom-scroll math, 24-session `SessionDisclosureCache` |
| [CommandPaletteTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/CommandPaletteTest.kt) | 3 | Fuzzy ranking, category/order preservation, no-match filtering |
| [InspectorUiPolishTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/InspectorUiPolishTest.kt) | 2 | Directional `inspectorTabSlideSpec()`, stale-`/quota`-free copy |
| [ShellPrimitivesAndFooterTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/ShellPrimitivesAndFooterTest.kt) | 4 | Predictive-back enter skip, `resolvePrimaryAcpStatus()`, `formatNodeAcpSummary()` |
| [SwarmGraphTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/SwarmGraphTest.kt) | 4 | Layout determinism, `@mention`/`@all` filtering, playback scrubber, fence-safe previews |
| [ThemePaletteTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/ThemePaletteTest.kt) | 4 | `normalizeHexColor()`, `contrastingOnColor()`, `resolveEffectiveDarkTheme()`, `resolveAgyPalette()`, `AgyAppStore` appearance persistence/reset |
| [UsageUiPolishTest.kt](../native/shared/src/commonTest/kotlin/org/ko6lvm/agyremote/shared/ui/UsageUiPolishTest.kt) | 4 | Preset windows, 5 pools (`Untagged`), project dropdown dedup, `buildUsageApiPath()` |
| [desktop/test/config.test.js](../desktop/test/config.test.js) | 8 | `normalizeServerUrl()`, `parseCustomHeaders()` safety, `isMatchingServerOrigin()`, `clampWindowBounds()`, `getWindowFrameOptions()` (macOS inset, Windows `titleBarOverlay` + `autoHideMenuBar`, Linux default), `getWindowsTitleBarOverlay()` & `sanitizeTitleBarOverlayColors()`, `AgyRemote` HTML/window title lock, Linux `basic_text` detection, `0600` `ProfileStore` |
