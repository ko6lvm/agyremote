# Agent Handbook & Knowledge Board (`AGENTS.md`)

Master index & invariants for **AgyRemote** (`< 18 KiB`; subsystems in `docs/*.md` `< 38 KiB`; overview in [README.md](README.md)).

---

## 1. Repository At-a-Glance

- **Versions**: Hub/Backend & Web SPA **`v0.4.14.e`** ([package.json](package.json)) · Electron Desktop **`v0.5.3`** ([desktop/package.json](desktop/package.json)) · Android WebView Shell **`v0.6.6` (`versionCode 23`)** ([native/androidApp/build.gradle.kts](native/androidApp/build.gradle.kts)).
- **Stack**: Zero external `npm` deps in root (Node.js 22+ ESM, Python 3 stdlib PTY/ConPTY + PowerShell, vanilla browser HTML/CSS/ESM); devDeps only in `desktop/` (`electron ^45.6.1`, `electron-builder ^26.18.0`) and [native/gradle/libs.versions.toml](native/gradle/libs.versions.toml).
- **Verified Test Totals**: Root `npm test` = **34 files / 220 cases** · Android `:core:test` = **4 suites / 11 `@Test` cases** · Desktop `npm test` = **2 files / 17 cases**.

---

## 2. Knowledge Board Index (`docs/`)

| Document | Read When Touching... | Contents |
| --- | --- | --- |
| [docs/OVERVIEW_AND_OPS.md](docs/OVERVIEW_AND_OPS.md) | Features, CLI flags, env vars, setup, systemd | Capabilities, requirements, quick start, `--*` CLI flags, env, pairing, autostart, systemd |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | [server.js](server.js), `lib/*`, `state.sqlite`, auth | Mermaid topology, backend modules/symbols, state boundaries, security & folderless isolation |
| [docs/API_AND_PROTOCOLS.md](docs/API_AND_PROTOCOLS.md) | HTTP routes, headers, `/ws/*`, `/mcp/*` | HTTP endpoints, MultiNode gating, `/ws/acp`, `/ws/terminal` (`4401`–`4504`), `/ws/node`, `/mcp/*` |
| [docs/FEDERATION.md](docs/FEDERATION.md) | `node_*`, `spoke_*`, `customizations_sync`, `autostart` | 3-lane `PriorityWsSender`, `AgyNode` auth/rate limits, ID scoping, offline cache, lock/sync/auto-update |
| [docs/USAGE_QUOTA_AND_STORAGE.md](docs/USAGE_QUOTA_AND_STORAGE.md) | `usage*`, `composite_usage`, `pricing`, `quota`, `storage_*` | Dedup, Safety Monitors, `8` `RATE_SPECS`, quota calibration & expiry, `state.sqlite` WAL, cleanup |
| [docs/WEB_UI.md](docs/WEB_UI.md) | `public/*` (`index.html`, `app.js`, `styles.css`, etc.) | Hot reload, CSS bans, 13-section map, tokens, Option A picker, `MockEl` recipes, sync hooks |
| [docs/NATIVE_AND_DESKTOP.md](docs/NATIVE_AND_DESKTOP.md) | `native/*`, `desktop/*`, `.github/workflows/*.yml` | Gradle `-PenableAndroid`, Android (`v0.6.6`) & Electron (`v0.5.3` + R2), bridges, CI pitfalls |
| [docs/TESTING.md](docs/TESTING.md) | Tests or CI checks | All 34 JS, 4 Android Core, and 2 Electron test suites + syntax/CSS check commands |

---

## 3. Complete Repository File Map

- **Root**: [server.js](server.js), [package.json](package.json), [LICENSE](LICENSE), [AGENTS.md](AGENTS.md), [README.md](README.md), `.github/workflows/{server-web,desktop,android}.yml`.
- **Backend (`lib/`)**: `acp_bridge.js`, `agy_cli_updater.js`, `auth.js`, `autostart.js`, `chat_meta.js`, `composite_usage.js`, `config.js`, `customizations_sync.js`, `event_normalizer.js`, `handoff.js`, `mcp_gateway.js`, `mcp_oauth.js`, `mcp_stdio_bridge.js`, `mcp_store.js`, `model_state.js`, `node_registry.js`, `node_tunnel.js`, `pricing.js`, `projects.js`, `provider_registry.js`, `quota.js`, `spoke_agent.js`, `spoke_updater.js`, `state_store.js`, `storage_retention.js`, `swarm.js`, `terminal.js`, `threads.js`, `transcript_reader.js`, `transcript_watcher.js`, `usage.js`, `workspace.js`, `ws.js`, `ws_client.js`, plus `pty_helper.py`, `win_conpty_helper.py`, `win_conpty_helper.ps1`.
- **Web SPA (`public/`)**: `index.html`, `app.js`, `styles.css`, `usage_ui.js`, `math_renderer.js`, `terminal_emulator.js`, `login.html`, `manifest.json`, `icon.svg`.
- **Electron (`desktop/`)**: `package.json`, `src/{config.js,connect.html,connect.js,main.js,offline.html,offline.js,preload.js,styles.css,update_defaults.json,updater.js}`, `scripts/{build_update_manifest.js,download_page.html}`, `test/{config,updater}.test.js`, `assets/icon.{icns,ico,png}`.
- **Android WebView Shell (`native/`)**: `settings.gradle.kts`, `build.gradle.kts`, `gradle/libs.versions.toml`, `core/src/main/kotlin/org/ko6lvm/agyremote/core/{UrlNormalizer,HostProfileModels,AcpNotificationEvent,HapticKind}.kt` + 4 test suites in `core/src/test/...`, `androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/{MainActivity,AgyAndroidBridge,AndroidHostStorage,AcpForegroundService,BackgroundAcpWatcher,NotificationHelper,PermissionActionReceiver,BiometricGate}.kt`, plus `androidApp/src/main/assets/{connect.html,connect.js,offline.html,offline.js,styles.css}` & `res/`.
- **Tests (`test/`)**: 34 zero-dep `.test.js` files (`acp_bridge`, `agy_cli_updater`, `auth`, `autostart`, `chat_meta`, `customizations_sync`, `event_normalizer`, `frontend_syntax`, `handoff`, `math_renderer`, `mcp_oauth_gateway`, `mcp_store`, `model_state`, `node_federation`, `node_tunnel`, `pricing`, `projects`, `projects_api`, `provider_registry`, `quota`, `spoke_updater`, `state_store`, `storage_retention`, `swarm`, `terminal`, `terminal_emulator`, `threads`, `transcript_reader`, `transcript_watcher`, `usage`, `usage_ui`, `workspace`, `ws`, `ws_client`).

---

## 4. Non-Negotiable Rules & Hard Invariants

### A. Process Ancestry, Daemon Safety & Version Bumps

- AgyRemote ACP turns run **inside the `agyremote.service` tree**. **NEVER** run `systemctl --user restart agyremote.service`, `systemctl --user stop agyremote.service`, or `kill` on the live server from an agent turn (terminates parent).
- **`public/*`**, **`docs/*`**, **`native/`-only**, and **`desktop/`-only** edits need no root `package.json` version bump or restart (`public/*` serves `Cache-Control: no-cache` + `ETag`/`304` + `gzip`).
- Editing [server.js](server.js) or `lib/*.js` requires bumping `"version"` in [package.json](package.json) (`#server-version-text`), passing all tests first, and giving the user this **top-level** block (never inside a quote/alert):

```bash
systemctl --user restart agyremote.service
```

### B. Strictly Read-Only `~/.gemini/*` & QuotaTracker Boundaries

- **NEVER** mutate `~/.config/quotatracker/*` or `~/.gemini/*` outside **three opt-in unlocked exceptions**:
  1. `syncCliSettingsFile()` into `~/.gemini/antigravity-cli/settings.json` when `cliToolPermission` is non-empty & unlocked (atomic `0600`, keeps unknown keys & `artifactReviewPolicy: "asks-for-review"`, refuses bad JSON).
  2. One-way Hub→Spoke [lib/customizations_sync.js](lib/customizations_sync.js) into `~/.gemini/config/{GEMINI.md,rules/*.md,skills/**}` when `syncGlobalCustomizations` is enabled & unlocked (backs up `GEMINI.md.pre-sync.bak` once, keeps extra skills, blocks symlinks/traversal, never touches `config.json`/`mcp_config.json`/`plugins/`/`projects/`).
  3. User-triggered `setNativeAntigravityMcpEnabled()` delegating strictly to `agy mcp disable|enable <name>` (`PATCH /api/mcp/native/:name`, Import `disableNative`, Delete re-enable; never edits `~/.gemini/*` directly, `403` when locked).
- Persist AgyRemote state strictly under `getConfigDir()` (`~/.config/agyremote/` or `$AGYREMOTE_CONFIG_DIR`) using `atomicWriteFileSync()`.
- **Storage Cleanup Safety**: Never follow symlinks scanning/pruning `brain/<cid>/scratch/`, never run raw `rm` on `brain/<cid>` or `conversations/<cid>.db` (use chunked `agy conversations clean --yes` / OpenCode `session/delete`), never bypass `StateStore.hasCommittedTranscript` (or Hub `getUsageManifest()`), and never delete user code directories on `DELETE /api/projects/:id`.

### C. Backend, Security, Federation & Folderless SQL Invariants

- **Startup & Auth Isolation**: Initialize `rawUsageStore`, `registry`, and `agyCliUpdater` **before** `new NodeRegistry(...)`; keep `isLocalSessionId()` excluding `__safety_monitors__` while checking `TranscriptUsageStore.hasLocalTranscript()`; verify `AgyNode <id>.<secret>` on `/ws/node` before user `auth.verifyRequest()` using isolated `nodeRateLimiter`; track both `acpClients` & `terminalClients` in `closeClientsForSession()` (`4401`); validate `nodeId` via `NODE_ID_RE`; guard HTTP `catch` handlers against `res.headersSent || res.writableEnded`; truncate WS close reasons to `<= 123` UTF-8 bytes.
- **Federation & Tunnel**: Normalize `reqPath` (`new URL(..., "http://127.0.0.1").pathname`) before `isAllowedSpokeHttpRoute()`; sanitize headers; keep `http_res_end` on `lane1`, `term_*` control on `lane0`, and `TUNNEL_BIN_TERM_OUT = 3` + `sendTermJson()` FIFO on `laneTerm` (1:1 interleaved with `lane1` under `256 KiB` backpressure). Scope `requestId` & `request.requestId` + `?nodeId=`; preserve `_pinnedSessions`, `bridge.loadedSessions`, & `thread_switched` `activeSessionId`; detach spoke `_termAdapters` non-destructively (`terminalMux` `<0.3.33` → `4403`, `10s` `term_open` → `4504`). Enforce `--lock-machine-config` (`403` pushes, no auto-update/`agy` auto-update/customization sync/MCP edits); `machineConfig.opencodeDetected`/CLI flags are read-only; diff-guard `dangerouslySkipPermissions`/`disableTelemetry` on `settings_sync` (`deferIfBusy: true`); gate with `X-AgyRemote-MultiNode: 1` / `?nodes=1`.
- **Usage, Quota & Folderless/Shared SQL**: Never clear `_rawTranscripts`/`_monitorLogs` or emit `deletedCids` on transient `readdirSync` errors; namespace remote `__safety_monitors__:<nodeId>` & `<nodeId>:<monitor_id>`; keep losing `SAFETY_MONITOR` steps on shared-CID dedup; propagate `skippedTranscriptCount` to `calibration_partial`; bound `queryUsage()`/`queryWindowSummary()` to `fetchedAtMs`, guard `!windowExpired`, clamp remote timestamps (`+5s`), filter `device` before `collapsed_projects`. Keep folderless SQL projects (`primaryCwd === ""`, `workspacePaths === []`) free of leaked `~`/`defaultCwd`/`projectCwd` (moved chats keep real repo `cwd`s); enforce `resolveSqlProjectForNode()` (`400`) & `homeDir`/`"~"` folderless spawns/forks; allow non-exclusive shared-folder SQLite projects (`registerProject`/`syncExternalProjects`, ambiguous-path `null` fallback, active-path `getHiddenWorkspacePaths`) and pin `chat_overrides.project_override_id` on `POST /api/sessions` & `/fork`.
- **ACP, Lifecycle, URI & Bandwidth**: Preserve ACP per-family default efforts (`modelDefaultEfforts` + `preferServerDefaultEffort`); guard `sendPrompt()`/`_postTurnReconcileTimer` disk merges with `isDiskTurnMatchingLive()` (`/usage` & image-only empty-text turn safety); parse `row.media` (`artifacts/.user_uploaded/*`) in `transcript_reader.js` & `event_normalizer.js` without emitting base64 over WS; close loaded local/online-spoke sessions on archive (`closeSession({ cancelIfBusy: true })`, offline-safe); normalize `file://C:/` & `#`/`?`/`%` URIs in `uriToFsPath()` / `resolveWorkspaceFileTarget()`. `AcpBridge` coalesces `thinking`/`prose` (`50ms`, flushing before tools) into `tailPatch`; `server.js` fans out tiered `/ws/acp` (`?mode=notifications` stripped, `?deltas=1` `tailPatch` + SHA-1 `disk_update`, unsubscribed `lastBroadcastBusy`), `TranscriptWatcher` debounces `600ms`, `servePublicFile()` uses `no-cache`+`ETag`/`304`+`gzip`. `app.js` runs `applyTailPatchToSession()`, patches `.activity-group`/`.cmd-item` (`detailKey`), skips WAAPI `>1200px`/`.is-closing`, anchors scroll (`<=500ms`, skipping `.is-animating-disclosure`), and restores scroll/`focus({ preventScroll: true })`.
- **Per-Device MCP, OAuth & `/mcp/up/<name>`**: Each machine stores its own `mcp_servers.json` + `mcp_secrets.json` (`0600`, no auto-sync; `--lock-machine-config` returns `403`); native scan (`mcp_config.json`, plugins + `plugin.json` `displayName`, `antigravity-cli/mcp/*` runtime caches, OpenCode JSONC) strips only sensitive vars/headers, while `getNativeShadowMap()` + Import takeover/Delete re-enable (`agy mcp disable|enable`) prevent native shadowing. Init `mcpStore`/`mcpOAuth`/`mcpGateway` before `createDefaultProviderRegistry` & `NodeRegistry`. Inject MCPs on `session/{new,resume,load,fork}` (`getCatalog()` keeps `mcpServers: []`), deduping `agy` profile names and falling back to `mcp_stdio_bridge.js` when `mcpCapabilities.http` is absent. OAuth (`validateOAuthUrl` SSRF check, RFC 9728/8414/7591 + PKCE `S256`, coalesced refresh, Hub `/mcp/oauth/callback` → Spoke relay keeping tokens on spoke) proxies via `/mcp/up/<name>` (`403` `Origin`, ephemeral `Bearer` `24h` TTL, verbatim SSE, instant revoke/policy abort, `mcp_sign_in_required` excluded from `?mode=notifications`).
- **`agy` CLI Auto-Update (`AgyCliUpdater`)**: Manifest + GitHub redirect fallback, delegates installs strictly to `agy update` (Windows locked `.exe` `shutdown({ keepAlive: true })` → retry → `ensureStarted()`), reloads ACP idle-only (`pending_idle`/`pending_restart`), persists `agy_cli_update.json` (`0600`, `30m` cooldown), honors `--lock-machine-config` (`403`) & env disables, excludes `agy_cli_update_status` from `?mode=notifications`.

### D. Web SPA, CSS & Android Shell Restraint Rules

- **Web & Shell CSS (`public/styles.css` & `native/androidApp/src/main/assets/styles.css` Bans)**: Zero `color-mix(...)`, zero `--*-soft` tokens, zero `text-transform: uppercase`, zero `font-weight: 600` or `700` (only `400`/`500`), zero `blur(...)`/`backdrop-filter`, zero shorthand `transition: ... allow-discrete`, zero centered hero empty states / `mask-image` fades / `caret-blink` / `**[Switched to ...]**` banners / `.plan-mode-banner.is-enter` overrides / per-message enter animations.
- **Web & Shell Conventions**:
  - `.plan-mode-banner` (`PLAN_MODE_TOOL_RE` matching `name` & `title`): standalone outside `.activity-group`, green/amber/red dot + `3px` stripe, major-title-only (`"Entered plan mode"` / `"Entered execution mode"`, zero `"Exited plan mode"` sub-caption), primary text color.
  - Per-device Accent & Background presets default to **Iris** (`violet`: `#6d4eb3` / `#a78bfa`, `--accent-fg: light-dark(#ffffff, #1a1917)`) + **Pure** (`neutral`: `#ffffff` / `#0b0b0c`) while preserving Terracotta (`terracotta`), Warm (`warm`), other presets, and `#RRGGBB` custom colors locally (`<head>` pre-paint restore), keeping Claude UI fixed on `--claude` / `--usage-tint-claude` (`#brand-agyremote` stays on `--accent`).
  - Universal Google Sans (`--font-sans` + `tnum` on numerals; `--font-mono` strictly for code/diffs/terminals/CLI/raw paths/tool args), `button { cursor: default; }`, `cursor: pointer;` only on links (zero underline), WAAPI `wireAnimatedDetails()`, `.msg-user-media` inline image gallery (omitting empty prose/Copy/`(Attached context)`), `.question-tool-args` (`"Show tool arguments"`), multi-tool `deriveWorkingPhase()`, `parseFileHref()` `#`/`?`/`%`, `applyChatMetaEvent()` archive cleanup, and `MockEl` limits (no complex selectors or `innerHTML`→`querySelector`).
  - **Mobile & Android (`public/*` + `native/*`)**: `html, body` locks `overflow: clip; overscroll-behavior: none;` + `body { touch-action: manipulation; }`, `.sidebar`/`.inspector` set `touch-action: pan-y;`, `.drawer-backdrop` sets `touch-action: none;`; `MainActivity.kt` disables WebView zoom (`setSupportZoom(false)`/`builtInZoomControls = false`/`loadWithOverviewMode = false`/`OVER_SCROLL_NEVER`) & skips `Accept-Encoding` in `proxyGetWithCustomHeaders()`. Swipe drawers (`SWIPE_EDGE_GUARD_PX = 28`) track single-finger `touchId`, yield to horizontal scrollers/dialogs/terminals, anchor erratic reverse starts, and clear inline styles on multi-touch/`blur`/`toggleSidebar` via `clearDrawerInlineStyles()` + `resetViewportScrollOffset()`. Coarse-pointer bare `Enter` inserts newline (`Ctrl/Cmd+Enter` sends); `BackgroundAcpWatcher` uses `/ws/acp?nodes=1&mode=notifications` while `MainActivity` `onStop()`/`onResume()` + Android `visibilitychange` suspend/resume WebView `acpWs` via `window.__agySetAppBackgrounded` (hidden polls skip in `app.js`/`usage_ui.js`); `AgyAndroid`/`AgyAndroidShell` verify `@Volatile currentMainFrameUrl` origin (never `webView.url` on `JavaBridge`) and expose `haptic(kind)` (`View.performHapticFeedback()`, no `VIBRATE`, `#haptics-setting-row` `Off | Standard | Full`); `native/core` keeps `compileOnly(libs.org.json)` API-26 methods; bump Android `versionCode` + `versionName` on every Android release.

### E. Mandatory Documentation Sync & Git Rules

- **Document Changes Before Finishing (Non-Negotiable)**: After every code/UI/config change, sync matching `docs/*.md` + `AGENTS.md` (files, symbols, routes, flags, env, config, UI, invariants, verified test totals) before replying/committing, keeping `AGENTS.md` **`< 18 KiB`** and `docs/*.md` **`< 38 KiB`** (`../` links from `docs/*.md`, zero broken links).
- **Git Commits**: Keep author/signing config, add `Co-Authored-By:` per user rules, use `[skip ci]` only when skipping `server-web.yml` too (`desktop.yml`/`android.yml` are path-filtered). For spoke/shared-backend changes (`spoke_agent.js`, `node_tunnel.js`, `node_registry.js`, spoke `server.js`, cross-OS `lib/*`), commit & `git push` automatically unless asked not to.

---

## 5. Verification Commands (Run After Final Edits)

*(Run `npm test` and `:core:test` sequentially, never concurrently on low-RAM hosts.)*

```bash
# 1. JS syntax + Python syntax + Root Node & Mock-DOM suite (34 files, 220 cases)
for f in server.js lib/*.js public/*.js test/*.js native/androidApp/src/main/assets/*.js; do node --check "$f" || exit 1; done
python3 -m py_compile lib/pty_helper.py lib/win_conpty_helper.py
npm test

# 2. CSS restraint check on public/styles.css & Android shell assets/styles.css
! grep -rnE "color-mix\(|--[a-z0-9-]+-soft\b|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|backdrop-filter|transition:[^;]*allow-discrete|\.plan-mode-banner\.is-enter" public/styles.css
! grep -rnE "color-mix\(|--[a-z0-9-]+-soft\b|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|backdrop-filter|transition:[^;]*allow-discrete" native/androidApp/src/main/assets/styles.css

# 3. Electron desktop checks (when modifying desktop/)
cd desktop && npm run check && npm test && cd ..
! grep -nE "color-mix\(|--[a-z0-9-]+-soft|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|backdrop-filter" desktop/src/styles.css desktop/scripts/download_page.html

# 4. Android Core pure-JVM tests (4 suites, 11 cases, when modifying native/)
cd native && ./gradlew -PenableAndroid=false :core:test --rerun-tasks --no-daemon --max-workers=2 --console=plain && cd ..
```
