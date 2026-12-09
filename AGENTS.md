# Agent Handbook & Knowledge Board (`AGENTS.md`)

Compact master index and hard invariants for AI agents maintaining **AgyRemote** (`/home/ryankim/Projects/agyremote`). Kept intentionally compact (< 18 KiB) so rule loaders never truncate it; detailed subsystems live in `docs/*.md` (each single-read `< 38 KiB`). [README.md](README.md) is intentionally blank (`0` bytes).

---

## 1. Repository At-a-Glance

- **Versions**: Hub/Backend & Web SPA **`v0.4.9`** ([package.json](package.json)) · Electron Desktop **`v0.5.0`** ([desktop/package.json](desktop/package.json)) · Native Android **`v0.5.0` (`versionCode 16`)** ([native/androidApp/build.gradle.kts](native/androidApp/build.gradle.kts)).
- **Stack**: Zero external `npm` deps in root (Node.js 22+ ESM with explicit `.js` imports, Python 3 stdlib PTY/ConPTY + Windows inbox PowerShell, vanilla browser HTML/CSS/ESM). Isolated devDeps in `desktop/` (`electron ^45.6.1`, `electron-builder ^26.18.0`); isolated KMP Gradle deps in [native/gradle/libs.versions.toml](native/gradle/libs.versions.toml).
- **Verified Test Totals**: Root `npm test` = **31 files / 185 cases** · KMP `:shared:desktopTest` = **16 suites / 84 `@Test` cases** · Desktop `npm test` = **1 file / 8 cases**.

---

## 2. Knowledge Board Index (`docs/`)

| Document | Read When Touching... | Contents |
| --- | --- | --- |
| [docs/OVERVIEW_AND_OPS.md](docs/OVERVIEW_AND_OPS.md) | Features, CLI flags, env vars, setup, systemd, tunnels | Full capability inventory, requirements, quick start, all `--*` CLI flags, env vars, pairing & autostart, SSH/Tailscale, systemd unit |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | [server.js](server.js), core `lib/*`, SQLite `state.sqlite`, auth, security | Runtime Mermaid topology, backend module inventory & exported symbols, `~/.config/agyremote/` vs read-only stores, 6 security & folderless isolation rules |
| [docs/API_AND_PROTOCOLS.md](docs/API_AND_PROTOCOLS.md) | HTTP routes, query/header contracts, `/ws/acp`, `/ws/terminal` | Complete HTTP endpoint map, MultiNode gating, status codes, `/ws/acp` events, `/ws/terminal` close codes (`4401`–`4504`), `/ws/node` summary |
| [docs/FEDERATION.md](docs/FEDERATION.md) | `node_registry.js`, `node_tunnel.js`, `spoke_agent.js`, `spoke_updater.js`, `customizations_sync.js`, `autostart.js` | 3-lane `PriorityWsSender`, `AgyNode` auth/rate-limiter isolation, ID scoping, offline cache, `--lock-machine-config`, Hub auto-update, global rules/skills sync, autostart builders |
| [docs/USAGE_QUOTA_AND_STORAGE.md](docs/USAGE_QUOTA_AND_STORAGE.md) | `usage.js`, `composite_usage.js`, `pricing.js`, `quota.js`, `storage_retention.js`, `usage_ui.js` | Dedup, Safety Monitors (`S2`/`S3`), `8` `RATE_SPECS`, `agy usage` calibration & expiry, `state.sqlite` WAL ledger & tombstones, symlink/ledger cleanup safety |
| [docs/WEB_UI.md](docs/WEB_UI.md) | `public/*` (`index.html`, `app.js`, `styles.css`, `usage_ui.js`, `math_renderer.js`, `terminal_emulator.js`, `login.html`) | Hot reload, CSS restraint bans, file/13-section maps, palette/appearance/Claude tokens, primitives, Option A draft picker, `MockEl` VM recipes, sync hooks |
| [docs/NATIVE_AND_DESKTOP.md](docs/NATIVE_AND_DESKTOP.md) | `native/*`, `desktop/*`, `.github/workflows/native.yml` | Gradle `-PenableAndroid`, KMP/Android/Electron file maps, `AgyTheme` tokens, Universal Back, `AgyAppStore`, Web `v0.4.6` vs Android `v0.5.0` parity delta, Android/CI pitfalls |
| [docs/TESTING.md](docs/TESTING.md) | Writing/running any tests or CI checks | Complete catalog of all 31 JS, 16 KMP, and 1 Electron test files + exact check/restraint commands |

---

## 3. Complete Repository File Map

- **Root**: [server.js](server.js), [package.json](package.json), [AGENTS.md](AGENTS.md), [README.md](README.md) (blank), [.github/workflows/native.yml](.github/workflows/native.yml).
- **Backend (`lib/`)**: `acp_bridge.js`, `auth.js`, `autostart.js`, `chat_meta.js`, `composite_usage.js`, `config.js`, `customizations_sync.js`, `event_normalizer.js`, `handoff.js`, `model_state.js`, `node_registry.js`, `node_tunnel.js`, `pricing.js`, `projects.js`, `provider_registry.js`, `quota.js`, `spoke_agent.js`, `spoke_updater.js`, `state_store.js`, `storage_retention.js`, `swarm.js`, `terminal.js`, `threads.js`, `transcript_reader.js`, `transcript_watcher.js`, `usage.js`, `workspace.js`, `ws.js`, `ws_client.js`, plus `pty_helper.py`, `win_conpty_helper.py`, `win_conpty_helper.ps1`.
- **Web SPA (`public/`)**: `index.html`, `app.js`, `styles.css`, `usage_ui.js`, `math_renderer.js`, `terminal_emulator.js`, `login.html`.
- **Electron (`desktop/`)**: `package.json`, `src/{config.js,connect.html,connect.js,main.js,offline.html,offline.js,preload.js,styles.css}`, `test/config.test.js`, `assets/icon.{icns,ico,png}`.
- **Native KMP (`native/`)**: `settings.gradle.kts`, `gradle/libs.versions.toml`, `androidApp/src/androidMain/kotlin/.../{MainActivity.kt,AcpForegroundService.kt,PermissionActionReceiver.kt}`, `shared/src/androidMain/kotlin/.../Platform.android.kt`, `shared/src/desktopMain/kotlin/.../Platform.desktop.kt`, `shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/` (`Platform.kt`, `model/{AttachmentClassifier,AuthModels,InspectorModels,ModelCatalog,NodeModels,SessionModels,UsageAndSettingsModels}.kt`, `net/{AcpSocketClient,AgyApiClient,TerminalSocketClient}.kt`, `state/AgyAppStore.kt`, `markdown/{MarkdownParser,MathParser}.kt`, `terminal/TerminalBuffer.kt`, `ui/{AgyRemoteApp,BackNavigation,BlockRenderers,ChatPane,CommandPaletteDialog,ComposerAndDialogs,InspectorPanel,MarkdownView,MathView,SettingsScreen,SidebarContent,SwarmGraphModel,UsageScreen}.kt`, `ui/components/{AgyIcons,AgyPrimitives}.kt`, `ui/theme/AgyTheme.kt`), plus 16 test suites in `shared/src/commonTest/...`.
- **Tests (`test/`)**: 31 zero-dep `.test.js` files (`acp_bridge`, `auth`, `autostart`, `chat_meta`, `customizations_sync`, `event_normalizer`, `frontend_syntax`, `handoff`, `math_renderer`, `model_state`, `node_federation`, `node_tunnel`, `pricing`, `projects`, `projects_api`, `provider_registry`, `quota`, `spoke_updater`, `state_store`, `storage_retention`, `swarm`, `terminal`, `terminal_emulator`, `threads`, `transcript_reader`, `transcript_watcher`, `usage`, `usage_ui`, `workspace`, `ws`, `ws_client`).

---

## 4. Non-Negotiable Rules & Hard Invariants

### A. Process Ancestry, Daemon Safety & Version Bumps

- Agents running in an AgyRemote ACP turn live **inside the `agyremote.service` process tree**.
- **NEVER** run `systemctl --user restart agyremote.service`, `systemctl --user stop agyremote.service`, or `kill` on the live server from an agent turn — it terminates your parent process.
- **`public/*`**, **`docs/*`**, **`native/`-only**, and **`desktop/`-only** edits do **not** need a root `package.json` version bump or daemon restart (`public/*` serves `Cache-Control: no-store`).
- **Any edit to [server.js](server.js) or `lib/*.js`** requires incrementing `"version"` in [package.json](package.json) (rendered in `#server-version-text`), verifying all tests first, and then giving the user this **top-level** code block (never inside a quote/alert):

```bash
systemctl --user restart agyremote.service
```

### B. Strictly Read-Only `~/.gemini/*` & QuotaTracker Boundaries

- **NEVER** write to, mutate, or lock `~/.config/quotatracker/*`, `~/.gemini/GEMINI.md`, `~/.gemini/antigravity-cli/*`, or `~/.gemini/config/*` outside the **two opt-in unlocked exceptions**:
  1. `syncCliSettingsFile()` into `~/.gemini/antigravity-cli/settings.json` only when `cliToolPermission` is non-empty and not on a `--lock-machine-config` spoke (atomic `0600`, preserves unknown keys, keeps `artifactReviewPolicy: "asks-for-review"`, refuses malformed JSON).
  2. One-way Hub → Spoke sync via [lib/customizations_sync.js](lib/customizations_sync.js) into spoke `~/.gemini/config/{GEMINI.md,rules/*.md,skills/**}` when `syncGlobalCustomizations` is enabled and unlocked (backs up unmanaged `GEMINI.md` once to `GEMINI.md.pre-sync.bak`, preserves extra spoke skills, rejects symlinks/traversal, never touches `config.json`/`mcp_config.json`/`skills.json`/`plugins/`/`projects/`).
- Persist AgyRemote state strictly under `getConfigDir()` (`~/.config/agyremote/` or `$AGYREMOTE_CONFIG_DIR`) using `atomicWriteFileSync()`.
- **Storage Cleanup Safety**: Never follow symlinks scanning/pruning `brain/<cid>/scratch/`, never run raw `rm` on `brain/<cid>` or `conversations/<cid>.db` (use chunked `agy conversations clean --yes` / OpenCode `session/delete`), never bypass `StateStore.hasCommittedTranscript` (or Hub `getUsageManifest()`), and never delete user code directories on `DELETE /api/projects/:id`.

### C. Backend, Security, Federation & Folderless SQL Invariants

- **Startup & Auth Isolation**: Initialize `rawUsageStore` and `registry` **before** `new NodeRegistry(...)`; keep `isLocalSessionId()` excluding `__safety_monitors__` while checking `TranscriptUsageStore.hasLocalTranscript()`; verify `AgyNode <id>.<secret>` on `/ws/node` before user `auth.verifyRequest()` using isolated `nodeRateLimiter`; track both `acpClients` & `terminalClients` in `closeClientsForSession()` (`4401`); validate `nodeId` via `NODE_ID_RE`; guard HTTP `catch` handlers against `res.headersSent || res.writableEnded`; truncate WS close reasons to `<= 123` UTF-8 bytes.
- **Federation & Tunnel**: Normalize `reqPath` (`new URL(..., "http://127.0.0.1").pathname`) before `isAllowedSpokeHttpRoute()`, sanitize headers, keep `http_res_end` on `lane1`, `term_*` control on `lane0`, and `TUNNEL_BIN_TERM_OUT = 3` + `sendTermJson()` FIFO on `laneTerm` (1:1 interleaved with `lane1` under `256 KiB` backpressure). Scope both top-level `requestId` and nested `request.requestId` + `?nodeId=` fallbacks; preserve `_pinnedSessions` + `bridge.loadedSessions` + `thread_switched` `activeSessionId`; keep spoke `_termAdapters` non-destructively detaching (`terminalMux` `<0.3.33` → `4403`, `10_000 ms` `term_open` → `4504`). Enforce `--lock-machine-config` (`403` pushes, disabled `--auto-update` & customization sync); treat `machineConfig.opencodeDetected`/CLI flags as read-only telemetry; diff-guard `dangerouslySkipPermissions`/`disableTelemetry` on `settings_sync` with `deferIfBusy: true`; keep `X-AgyRemote-MultiNode: 1` / `?nodes=1` gating.
- **Usage, Quota & Folderless SQL**: Never clear `_rawTranscripts`/`_monitorLogs` or send `deletedCids` on transient `readdirSync` errors; namespace remote `__safety_monitors__:<nodeId>` & `<nodeId>:<monitor_id>`; preserve losing-side `SAFETY_MONITOR` steps on shared-CID dedup; propagate `skippedTranscriptCount` to `calibration_partial`; bound `queryUsage()`/`queryWindowSummary()` to `fetchedAtMs`, guard `!windowExpired`, clamp remote timestamps (`+5 s`), filter `device` before `collapsed_projects`. Keep folderless SQL projects (`primaryCwd === ""`, `workspacePaths === []`, e.g. `general`) free of leaked `~`/`defaultCwd`/`projectCwd` across `projects.js`, `node_registry.js`, `server.js` (while moved chats keep real repo `cwd`s); enforce strict `resolveSqlProjectForNode()` validation (`400` on invalid `projectId`) and `homeDir`/`"~"` ACP spawns on folderless sessions/forks.
- **Streaming Performance & Disclosure Stability**: `AcpBridge` coalesces rapid `thinking`/`prose` bursts (`DEFAULT_STREAM_COALESCE_MS = 50`, leading edge + transitions + immediate non-text flush, cleared on exit/evict/turn end) and `server.js` pre-serializes WS broadcasts via `broadcastJsonToAcpClients()`. In `public/app.js`, `patchAssistantMessageEl()` updates `.activity-group` and nested cards in place (`patchActivityGroupEl()`, `patchActivityBlockNodeInPlace()`, `fastTextFingerprint()`), `.cmd-item` carries `dataset.detailKey`, `copyDetailsOpenState()` skips `.is-closing` elements across up to 5 hydration passes, `wireAnimatedDetails()` skips WAAPI height animations when delta `> 1200 px` (`MAX_ANIMATED_DETAILS_DELTA_PX`) and exposes `_cancelAnimation()`, `beginBottomScrollAnchor()` stops on detachment (`!safeNodeContains(...)`) or `500 ms`, `flushTailPatch()` skips sticky bottom snapping during `.is-animating-disclosure`, and re-renders restore `scrollTop`/`scrollLeft` strictly **post-mount** across `#chat-list`, scrolled-up `#message-scroll`, `#settings-body`, Inspector panes, and Usage `#usage-scroll` (using `focus({ preventScroll: true })` and avoiding redundant `renderWorkspacePanel()`/`renderTerminalPane()`/`"Loading file..."` teardowns).

### D. Web SPA, CSS & Native Kotlin Restraint Rules

- **Web CSS (`public/styles.css` Bans)**: Zero `color-mix(...)`, zero `--*-soft` tokens, zero `text-transform: uppercase`, zero `font-weight: 600` or `700` (only `400`/`500`), zero `blur(...)`/`backdrop-filter`, zero shorthand `transition: ... allow-discrete`, zero centered hero empty states / `mask-image` fades / `caret-blink` / `**[Switched to ...]**` banners / `.plan-mode-banner.is-enter` overrides / per-message enter animations.
- **Web & Native Parity Rules**:
  - `.plan-mode-banner` (`PLAN_MODE_TOOL_RE` matching `name` & `title`): standalone outside `.activity-group`, green/amber/red dot + `3px`/`3.dp` stripe, major-title-only (`"Entered plan mode"` / `"Entered execution mode"`, zero `"Exited plan mode"` sub-caption), primary text color.
  - Per-device Accent & Background presets + `#RRGGBB` custom colors stay local (`--accent-fg` / `palette.onAccent`, `<head>` pre-paint restore), while Claude UI stays fixed on `--claude` / `--usage-tint-claude` (`#brand-agyremote` stays on `--accent`).
  - Universal Google Sans (`--font-sans` + `tnum` on numerals; `--font-mono` strictly for code/diffs/terminals/CLI/raw paths), `button { cursor: default; }`, `cursor: pointer;` only on links with zero underline, WAAPI `wireAnimatedDetails()` + `_setExpanded()` + `beginBottomScrollAnchor()`, `MockEl` limits (`Array.from(querySelectorAll())`, no complex attribute selectors, no `innerHTML`→`querySelector`).
  - **Native Kotlin (`native/.../ui/`)**: Only `FontWeight.Normal`/`Medium`, no `.uppercase()`, no `"Sync /quota"`, hide multi-node UI when `state.nodes.isEmpty()`, `fillWidth = false` on compact inline `AgySegmentedControl`s, `systemBarsPadding()` inside full-bleed `bgCanvas`, explicit `androidx.compose.animation.AnimatedVisibility` inside nested `Box`es. Note: `v0.4.6` Web Option A composer project picker, `"mode": "folderless"` UI, fixed `--claude` in Usage, dual Gemini+Claude row icons, and `.ctx-consumers`/Changes transitions are not yet ported to Android `v0.5.0`.

### E. Mandatory Documentation Sync & Git Rules

- **Document Every Change Fully Before Finishing (Non-Negotiable)**: **After every change** (features, bugfixes, refactors, security, config, tests, or UI/native updates), **fully document all modifications** in the matching `docs/*.md` files before replying or committing — including new/changed files, symbols, HTTP/WS endpoints, CLI flags, env vars, config/storage fields, UI controls/tokens, hard invariants, Web↔Native parity deltas, and verified test counts checked directly against disk/test output. Update this `AGENTS.md`'s Knowledge Board index, file map, invariants, and test totals whenever affected, while keeping [README.md](README.md) **empty (`0` bytes)**, `AGENTS.md` **under `18 KiB`**, and each `docs/*.md` **under `38 KiB`** (always use `../` relative links from `docs/*.md` to repo-root code files, with zero broken links).
- **Git Commits**: Preserve author/signing config, include `Co-Authored-By:` per user rules, and append `[skip ci]` when neither `native/` nor `desktop/` builds need CI. For spoke/shared-backend changes (`spoke_agent.js`, `node_tunnel.js`, `node_registry.js`, spoke `server.js`, cross-OS `lib/*`), stage, commit, and `git push` automatically unless the user explicitly asks not to push.

---

## 5. Verification Commands (Run After Final Edits)

*(Run `npm test` and `:shared:desktopTest` sequentially, never concurrently on low-RAM hosts.)*

```bash
# 1. JS syntax + Python syntax + Root Node & Mock-DOM suite (31 files, 184 cases)
for f in server.js lib/*.js public/*.js test/*.js; do node --check "$f" || exit 1; done
python3 -m py_compile lib/pty_helper.py lib/win_conpty_helper.py
npm test

# 2. CSS restraint check on public/styles.css
! grep -rnE "color-mix\(|--[a-z0-9-]+-soft\b|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|backdrop-filter|transition:[^;]*allow-discrete|\.plan-mode-banner\.is-enter" public/styles.css

# 3. Electron desktop checks (when modifying desktop/)
cd desktop && npm run check && npm test && cd ..
! grep -nE "color-mix\(|--[a-z0-9-]+-soft|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|backdrop-filter" desktop/src/styles.css

# 4. Native KMP shared tests (16 suites, 84 cases) & Kotlin restraint check (when modifying native/)
cd native && ./gradlew -PenableAndroid=false :shared:desktopTest --rerun-tasks --no-daemon --max-workers=2 --console=plain && cd ..
! grep -rnE "FontWeight\.(Bold|SemiBold|ExtraBold)|\"[^\"]*\bSync /quota\b|\.uppercase\(\)\)" native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/
```
