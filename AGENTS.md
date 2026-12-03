# Agent Handbook (`AGENTS.md`)

Practical instructions and hard invariants for AI agents maintaining **AgyRemote** (`/home/ryankim/Projects/agyremote`).

---

## 1. Hard Architectural Constraints

- **Zero External `npm` Dependencies**: `package.json` (the Node.js backend & web SPA) must remain dependency-free — use Node.js 22+ built-ins (`node:http`, `node:crypto`, `node:sqlite`, `node:test`, etc.), vanilla browser ESM, and Python 3 stdlib only (for `lib/pty_helper.py`). The optional native Kotlin/Compose Multiplatform client under `native/` manages its own Gradle dependencies separately in [native/gradle/libs.versions.toml](native/gradle/libs.versions.toml).
- **Node.js 22+ ESM**: The package uses `"type": "module"`. Always use explicit `.js` relative import extensions in backend modules.
- **Strictly Read-Only Antigravity & Legacy QuotaTracker Integration**:
  - **NEVER** write to, mutate, or lock `~/.gemini/antigravity-cli/*`, `~/.gemini/config/projects/*` (`conversation_summaries.db`, `settings.json`, `annotations/`, `brain/*/logs/`, `brain/*/swarm/`), rule/skill directories (`~/.gemini/config/GEMINI.md`, `~/.gemini/GEMINI.md`, `~/.gemini/{config,antigravity-cli,}/skills`, `~/.gemini/config/plugins/*/skills`, workspace `AGENTS.md`/`GEMINI.md`/`.agents`/`.agent`/`_agents`/`_agent/{rules,skills}`), or `~/.config/quotatracker/*`.
  - Do not run ad-hoc shell queries against Antigravity's private SQLite DB or protobuf state files outside read-only logic in [lib/projects.js](lib/projects.js), [lib/model_state.js](lib/model_state.js), [lib/workspace.js](lib/workspace.js), [lib/usage.js](lib/usage.js), [lib/composite_usage.js](lib/composite_usage.js), and [lib/quota.js](lib/quota.js).
  - Persist AgyRemote-only state (`config.json`, `auth.json`, `chat_meta.json`, `chat_models.json`, `live_quota.json`, `threads.json`, `handoffs/`, Hub `nodes.json` + `nodes/<nodeId>/usage.sqlite`, and Spoke `spoke.json`) strictly under `getConfigDir()` (`~/.config/agyremote/` or `$AGYREMOTE_CONFIG_DIR`) using `atomicWriteFileSync()`.
- **Multi-Device Federation & Cross-Platform Invariants**:
  - Keep `AgyNode <nodeId>.<secret>` token auth strictly isolated to `/ws/node` (checked before `auth.verifyRequest()` in [server.js](server.js)), keep `nodeRateLimiter` isolated from user login `rateLimiter`, sanitize spoke `capabilities`/`providers`/`usageScan` in [lib/node_registry.js](lib/node_registry.js), never clear `_rawTranscripts` or send `deletedCids` on transient `readdirSync` errors, guard outbound sync batches by serialized byte budget (`buildUsageSyncBatches()`), validate `nodeId` with `NODE_ID_RE` before constructing disk paths, never accept persistent pairing codes or secrets in CLI `argv` (use stdin/prompt or `AGYREMOTE_PAIR_CODE` env vars), keep spoke internal loopback listeners bound to `127.0.0.1:0` with `X-Spoke-Internal`, emit dedicated `node_status` events on `/ws/acp` without mutating `acp_status`, preserve `X-AgyRemote-MultiNode: 1` / `?nodes=1` gating on `/api/bootstrap`, clamp remote quota timestamps in [lib/quota.js](lib/quota.js), filter `device` in [lib/usage.js](lib/usage.js) before `collapsed_projects` grouping, and preserve cross-platform `win32`/`darwin` path/binary/process helpers (`atomicWriteFileSync()`, `findExecutableBinary()`, `buildSpawnCommand()`, `killProcessTree()`, `pathLookupKey()`, `isWithinDir()`, `uriToFsPath()`, `fsPathToFileUri()`).
- **Keep Documentation Synchronized (Mandatory When Code Changes)**: Whenever completing feature, API, UI/CSS invariant, security, native Android/Desktop, CI, or test changes in AgyRemote, **always update the matching documentation files before finishing**, keeping all routes, symbols, relative links, version numbers, and verified test counts accurate:
  - **Backend (`server.js`, `lib/*`)**: Update [ARCHITECTURE.md](ARCHITECTURE.md), [AGENTS.md](AGENTS.md), and [README.md](README.md) (plus bump `package.json` `"version"`).
  - **Web Frontend (`public/*`)**: Update [UI_GUIDE.md](UI_GUIDE.md), [ARCHITECTURE.md](ARCHITECTURE.md), [AGENTS.md](AGENTS.md), and (for user-facing changes) [README.md](README.md).
  - **Native Android & Desktop (`native/*`, `.github/workflows/native.yml`)**: Update [NATIVE_GUIDE.md](NATIVE_GUIDE.md), [ARCHITECTURE.md](ARCHITECTURE.md), [AGENTS.md](AGENTS.md), and (for user-facing or version/release changes) [README.md](README.md).

---

## 2. Process Ancestry & Service Restart Safety

- Agents launched from an AgyRemote ACP turn run **inside the `agyremote.service` process tree**.
- **NEVER** execute `systemctl --user restart agyremote.service`, `systemctl --user stop agyremote.service`, or `kill` on the running server from inside an agent session — doing so terminates your own parent process and cuts off the live turn.
- **When restart is needed vs not needed**:
  - `public/*` assets (`index.html`, `app.js`, `styles.css`, `terminal_emulator.js`, `usage_ui.js`, `login.html`) are served by `servePublicFile()` in [server.js](server.js) with `Cache-Control: no-store`. Frontend-only edits take effect immediately on browser refresh without restarting the daemon.
  - Documentation-only (`*.md`) and `native/`-only edits also do not require a backend version bump or daemon restart.
  - Edits to [server.js](server.js) or `lib/*` require a daemon restart by the user. Always finish and verify first, then give the command in a **top-level** fenced code block (never inside a blockquote or alert):

```bash
systemctl --user restart agyremote.service
```

- **Bump Backend Server Version on Every Backend Edit**:
  - Whenever modifying [server.js](server.js) or any file in `lib/*`, increment `"version"` in [package.json](package.json) (read at boot by [server.js](server.js) and served via `/api/health`, `/api/bootstrap`, `/ws/acp` `acp_status`, and `/api/workspace/environment` alongside `startedAt` and `pid`).
  - Keep `#server-version-text` rendered directly beneath `#acp-status-text` in the sidebar footer (`server v<version> · up <HH:MM:SS>`) so the user can verify at a glance that `systemctl --user restart agyremote.service` loaded the restarted backend build.
  - Frontend-only (`public/*`), docs-only (`*.md`), and `native/`-only edits do not require a `package.json` version bump or daemon restart.

---

## 3. UI & CSS Restraint Rules

> **Editing `public/*`?** Read [UI_GUIDE.md](UI_GUIDE.md) first for the subsystem/section map, `:root` palette tokens, native popover/dialog primitives, global vs. per-session sync hooks, composer send/stop/queue state machine, and `test/frontend_syntax.test.js` VM test recipes.

[public/styles.css](public/styles.css) enforces a flat, high-legibility Claude-inspired aesthetic (`light-dark(...)` warm parchment / warm charcoal). Do **NOT** introduce any of the following (verified by [test/frontend_syntax.test.js](test/frontend_syntax.test.js)):

- `color-mix(...)`
- `--*-soft` CSS custom properties
- `text-transform: uppercase`
- `font-weight: 600` or `font-weight: 700` (use `400` or `500` matching Google Sans `wght@400..500`)
- `blur(...)` / `backdrop-filter` glassmorphism
- Shorthand `transition: ... allow-discrete` (put `transition-behavior: allow-discrete;` as its own declaration if needed)
- AI-style centered hero empty states, semi-transparent card washes, gradient fade `mask-image` overlays, topbar left-to-right progress sweeps, stop-button ping halos, streaming typing carets (`caret-blink`), Orchestrator phase prose banners (`**[Switched to ...]**`), or per-message drop/reprint animations (`view-rise-in` on `.msg-user`/`.msg-assistant` or `.chat-enter`).

### Activity, Plan Mode, and Swarm Styling Conventions

- **Plan Mode Colors & Transitions (`.plan-mode-banner`)**: `exit_plan_mode` and `enter_plan_mode` normalize to `type: "plan_mode"` blocks in [lib/event_normalizer.js](lib/event_normalizer.js) and render in [public/app.js](public/app.js) (`renderPlanModeBlock`) as larger bordered standalone banners **outside** `.activity-group` runs (`isActivityBlock()`). Keep `getPlanModeBlockInfo()`'s fallback for generic `{ type: "tool", name: "*plan_mode" }` blocks so pre-restart or cached sessions render consistently. Both `Entered plan mode` and `Exited plan mode` banners and `.orch-pill-phase.is-plan` use `var(--green)` (`var(--amber)` only while `.is-pending`, `var(--red)` only when `.is-failed`); do not reintroduce `.plan-mode-banner.is-enter` terracotta overrides.
- **Thinking Blocks**: Trim `.thinking-body` text with `.trim()` so collapsible thinking containers never render a trailing blank line.
- **Tool, Edit, Command & Subagent Rows**: `.tool-group`, `.tool-card`, `.inline-edit-card`, and `.subagent-group` intentionally use borderless, background-free summary rows matching `"Explored N files"`; bordered code/diff/output panes belong only inside their expanded child body.
- **Message Actions, Long-Prompt Autocollapse & Inline Turn Metrics**: Keep the prompt copy button inside the `.msg-user` bubble (`.msg-user-body` + `.msg-actions-user`, always copying the full untruncated text). Auto-collapse long user messages (`>= 12` lines or `>= 700` chars) to a fast 8-line / 480-char preview (`getUserCollapseInfo()`, `buildUserPreviewMarkdown()`) with a flat border-top `.msg-user-collapse-btn` toggle (`state.expandedUserMessages`, zero `mask-image` gradients) mirrored identically in `BlockRenderers.kt`. Keep the assistant copy button right-aligned (`margin-inline-start: auto`) inside `.msg-actions-assistant` opposite the left-aligned `.msg-duration` total execution time + inline `.msg-metrics-inline` metrics (live TTFT, total/output tokens, single-step non-tool `tok/s`, with hover tooltip & click/tap `.msg-metrics-detail` breakdown). Hide `.msg-actions-assistant` while `isStreaming` is `true`, and keep `getAssistantMessageCopyText()` excluding `question` blocks so standalone `ask_question` cards stay free of copy controls.
- **Optimistic Send, Smooth User-Send Scroll & Live Sidebar Sync**: Submitting a prompt locks against duplicate draft/active sends, renders an optimistic user bubble immediately (deduplicated via `upsertUserMessageOnSession()` against both HTTP `202` `userMessage` and WS `user_message`, rolling back cleanly on error), smooth-scrolls to bottom (`scrollChatToBottom({ smooth: true })` / `animateScrollToItem()`), and keeps `flushTailPatch()` mounting all missing trailing messages in order while preserving in-place assistant patching. Keep sidebar `.chat-busy-dot` (web `@keyframes busy-halo` / native `BusyPulseDot`) driven by `loadedCache?.busy ?? s.busy` and re-rendered automatically on every `busy` or title transition (including non-cached sessions), and guard all title merges with `isGenericSessionTitle()` so generic `"Conversation"` / `"New conversation"` placeholders never clobber real titles.
- **Conversation Forking (`role: "fork_banner"`, `.fork-banner`, `/fork`)**: Keep `.fork-banner` (`var(--green)` accent stripe/dot) flat and bordered matching `.provider-switch-banner`, with lazy `_hydrate()` brief rendering (`buildForkBannerEl()`). Merge `CLIENT_SLASH_COMMANDS` (`/fork`) across both `agy` and `opencode` via `mergeClientSlashCommands()`, while keeping `FALLBACK_SLASH_COMMANDS` and Antigravity skills isolated to `agy`. In [server.js](server.js), route session project lookups through `resolveSessionProject()` rather than calling `projectStore.resolveForSession()` directly so both new and legacy forks inherit parent project metadata (`getProjectById()`, `threads.json` `forks`), and keep `AcpBridge` spawning child processes in a neutral `os.homedir()` `cwd` ([lib/acp_bridge.js](lib/acp_bridge.js)) rather than inheriting the daemon's `agyremote` working directory.
- **Safe Filtered Markdown & Files Image Previews**: Construct Markdown/HTML images strictly via DOM APIs (never `innerHTML`), allowlisting only `src`/`alt`/`title`/`width` (`16..2000`) on `<img>`, routing local workspace/artifact image extensions through `GET /api/workspace/raw`, blocking `javascript:`, `blob:`, `data:image/svg+xml`, and `..` path traversal, and preserving `Content-Security-Policy: default-src 'none'; sandbox` + `X-Content-Type-Options: nosniff` on raw SVG responses.
- **Swarm Panel (`Board` | `Graph` & Playback) & Sidebar Dots**:
  - `.swarm-agent-pill` renders as plain monospace colored text (no border, no pill fill, no background); `coordinator` always maps to `var(--accent)` / `palette.accent`, and `killed` workers use muted grey dots/text (never `var(--red)` / `palette.red`).
  - Keep Option A flat surface hierarchy in both Web and Native: `--bg-surface` message cards (`min-width: 0; max-width: 100%`) resting on `--bg-canvas` feed, `--bg-sidebar` collapsible Roster (custom rotating caret, full-card filter hit target, elevated `↗` / `28.dp` jump button), `.inspector-action-btn[aria-pressed="true"]` pressed feedback, fence-safe long-post collapse (`buildSwarmPreviewMarkdown()` + flat border-top `.swarm-expand-btn` toggling in place — never dashed mid-line `max-height` clamping), and pure flat SVG / Compose `Canvas` Mention Graph + Chronological Playback filtering out non-member `@tokens`.
  - Keep Swarm live discovery instant across both Web and Native: `SwarmWatcher` ([lib/swarm.js](lib/swarm.js)) watches existing parent directories before `.system_generated/swarm/` exists (`100 ms` debounce + `checkNow()`/`scheduleCheck()`), [server.js](server.js) pokes `SwarmWatcher` on `agy` `swarmTool`/`turn_done` events and remaps `swarm_update` `sessionId` to root `thread.threadId` on stitched threads, and Web `refreshSwarm()` must never cache-skip `{ available: false }`.
  - Sidebar `.chat-busy-dot` (`var(--green)`) and `.unread-dot` (`var(--accent)` orange) sit directly on `.chat-item` (flex row sibling of `.chat-item-main`) so they stay vertically centered across the two-line row.
- **Topbar, Menus & Icons**:
  - Keep `#btn-inspector-toggle` free of numeric count badges (counts live inside the inspector tabbar, e.g. `#tab-changes-count`), and do not re-add a separate `#btn-topbar-swarm` button (Swarm lives in the Workspace inspector tab).
  - Keep `#active-chat-cwd` showing the project name (`agyremote`, `general`, `Unassigned`) with the workspace path in its `.title` hover tooltip (`formatActiveChatSubtitle()`, `formatActiveChatSubtitleTitle()`).
  - Scope `[focusgroup~="menu"] button::before` strictly to `:is([role="menuitemradio"], [role="menuitemcheckbox"], [aria-checked])`; use `<svg class="menu-item-icon">` inside action menus (`#attach-menu`, `#chat-item-menu`) and update `#chat-menu-archive-label` + `#chat-menu-archive-icon` / `#chat-menu-restore-icon` instead of assigning `chatMenuArchiveEl.textContent`.
- **Mobile & Horizontal Overflow Containment**: Preserve `@media (max-width: 780px)` collapsed/settings `.app-shell` grid selectors, `.main-area { grid-column: 1 / -1; }`, `.md-table td code, .md-table th code` `overflow-wrap: normal; word-break: normal` (so table inline code doesn't collapse mid-word inside horizontal `.md-table-wrap`), and `min-width: 0; max-width: 100%` containment across message, prose, codeblock, and table wrappers so wide code/tables scroll horizontally inside their own containers. Keep `#view-usage` scrolling via unified `.usage-scroll` (wrapping both `.usage-controls` and `#usage-tab-content` `.usage-body` with `display: grid; grid-template-columns: minmax(0, 1fr); container: usage-body / inline-size;` so `overflow: clip`/`hidden` cards never flex-shrink instead of scrolling), preserve `.ui-dialog-{wide,medium}[open] > form` + `.dialog-body-scroll > * { flex-shrink: 0; }` modal scroll containment, and reset `.ui-input`/`.ui-select`'s `min-width: 190px` with `min-width: 0` inside usage toolbars and modal grids.
- **Unassigned / Folderless Chat Isolation & Clean New Chat Picker**: Never silently fall back to `defaultCwd` for sessions resolving to `cwd === ""` (`__unassigned__` or folderless projects) in session metadata, topbar, Environment, Changes, or Files; reserve `defaultCwd` fallback for Terminal (`getActiveTerminalCwd()`) and ACP `session/resume`/`session/load` (`_resolveSessionCwdAndTitle()`). In the New Chat pickers (`buildDraftProjectOptions()` in [public/app.js](public/app.js) and `buildNewChatChoices()` in [SessionModels.kt](native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/model/SessionModels.kt)), merge configured projects with uncovered `workspaces`, exclude missing (`cwdExists === false`) or ephemeral `/tmp` directories (`isEphemeralTempPath()`, `isTemp`), deduplicate multi-folder project paths, and keep ad-hoc `ws:*` entries scoped to their primary `cwd` without forwarding leaked secondary paths.

---

## 4. Frontend & Mock-DOM Gotchas

- **`querySelectorAll()` Returns a `NodeList`, Not an `Array`**: In real browsers, calling `.map()`, `.find()`, or `.filter()` directly on `el.querySelectorAll(...)` throws `TypeError` (whereas mock elements in unit tests often return plain arrays!). Always wrap with `Array.from(el.querySelectorAll(...))` or `[...el.querySelectorAll(...)]` before using Array prototype methods.
- **Clipboard Fallback on Non-HTTPS Contexts**: Never call `navigator.clipboard.writeText(...)` directly without guarding for `navigator.clipboard?.writeText` and falling back to `legacyCopyText()` / `execCommand("copy")`, since HTTP loopback/LAN origins lack `navigator.clipboard` in some browsers; always use `writeClipboardText()` in [public/app.js](public/app.js) and [public/usage_ui.js](public/usage_ui.js).
- **Test Mock-DOM Limitations ([test/frontend_syntax.test.js](test/frontend_syntax.test.js) & [test/usage_ui.test.js](test/usage_ui.test.js))**:
  - `public/usage_ui.js` follows the same zero-dependency browser-global convention as `public/terminal_emulator.js`, wrapping internal helpers in an IIFE and exposing `globalThis.AgyUsage` (`renderBurnHistogram`, `createUsageController`, formatters/groupers) so VM tests can load `/usage_ui.js` before `/app.js` without ES module collisions.
  - The VM `MockEl.querySelectorAll()` supports simple tag or single `.class` selectors — avoid complex attribute selectors (`details[data-key="..."]`) in runtime queries needed during unit tests; filter via `.dataset` in JS instead.
  - **`MockEl` Does Not Parse `innerHTML` Into `childNodes`**: Never follow `el.innerHTML = "..."` with `el.querySelector(...)` in runtime code exercised by [test/frontend_syntax.test.js](test/frontend_syntax.test.js); build queried DOM nodes explicitly with `document.createElement(...)`.
  - Prefer `lastChild` / `firstChild` / `childNodes` over `lastElementChild` unless added cleanly, because DOM text/comment nodes do not appear inside generated container elements where elements are appended directly.
- **Async Inspector Race Guards**: Check active `sessionId` / `cwd` after `await apiFetch(...)` in `refreshEnvironment()` and `refreshChanges()` so slow responses from a previous chat cannot overwrite the newly selected chat's inspector state.
- **Preserve DOM Identity & `<details>` Open State During Streaming**:
  - Never replace whole `<article class="msg-assistant">` elements during token streaming. Update tail messages via `scheduleTailPatch()` → `flushTailPatch()` → `patchAssistantMessageEl()`, tagging every block child with `_blockKey` and `_blockSig` (including the `"footer"` child spec from `buildAssistantChildSpecs()`, revealed once `isStreaming` becomes `false`) and transferring open/hydrated disclosure state with `copyDetailsOpenState()`.
  - Keep disclosure bodies (diffs, read lists, command outputs, `plan-mode-body`) lazily built inside `el._hydrate` on `toggle` so long sessions stay fast to render, and ensure `mergeDiskPageIntoSession()` preserves live `durationMs` as well as leading `fork:*` snapshot and `fork_banner` entries when reconciling canonical `turn-*` disk turns.
- **Markdown Linear-Time Safety**:
  - `renderMarkdownToFragment()`, `parseTableCells()`, and `appendInlineText()` in [public/app.js](public/app.js) must guarantee strict O(N) progress (`i > loopStartI`), preserve `|` inside closed inline code spans (short-circuiting unclosed backtick runs) and unescape `\|` outside code spans in tables, and short-circuit unclosed inline delimiters (`` ` ``, `[`, `*`, and `noMoreImgTag` for `<img`). A stalled `while` loop on streaming partial Markdown (`|`, 1–2 dash table separators, `\u2028`) will freeze the browser main thread.

---

## 5. Native Client (Android & Desktop) Invariants

> **Editing `native/*` (Android / Desktop) or `.github/workflows/native.yml`?** Read [NATIVE_GUIDE.md](NATIVE_GUIDE.md) first for the full module/file map, Android edge-to-edge & icon resources, Compose tokens/primitives, `AgyAppStore` sync invariants, Firebase release checklist, and KMP testing recipes.

- **Scope & No Backend Restart**: `native/`-only edits do not require a root [package.json](package.json) version bump or `systemctl --user restart agyremote.service`. Keep all native Gradle dependencies isolated inside [native/gradle/libs.versions.toml](native/gradle/libs.versions.toml).
- **4-File Native Release Version Bump**: When shipping an Android/Desktop release, bump the version together in [native/androidApp/build.gradle.kts](native/androidApp/build.gradle.kts) (`versionCode` + `versionName`), [native/desktopApp/build.gradle.kts](native/desktopApp/build.gradle.kts) (`packageVersion`), [Platform.android.kt](native/shared/src/androidMain/kotlin/org/ko6lvm/agyremote/shared/Platform.android.kt), and [Platform.desktop.kt](native/shared/src/desktopMain/kotlin/org/ko6lvm/agyremote/shared/Platform.desktop.kt).
- **Android Edge-to-Edge, Universal Back & Disclosure UX**: Keep `MainActivity` syncing transparent `SystemBarStyle` via `AgyRemoteApp(onDarkThemeChanged = ...)` with `window.isNavigationBarContrastEnforced = false`, keep `systemBarsPadding()` inside `AgyRemoteApp`'s full-bleed `bgCanvas` `Surface`, keep `android:enableOnBackInvokedCallback="true"` in `AndroidManifest.xml`, keep `ModalDrawerSheet(drawerState = drawerState, ...)` + `WorkspaceShell`'s single `PlatformPredictiveBackHandler` (`resolveBackAction()` in `BackNavigation.kt` + per-port `BrowserBackController` history, yielding `DelegateToSystemOrDrawer` at root Chat and when the drawer is open), keep `isActivityBlock()` including `"edit"` (matching web low-verbosity grouping), keep `TurnChecklistCard` attached to the bottom of its assistant turn (not sticky above the composer), and keep `.fillMaxWidth().clickable { ... }` on every collapsible disclosure header row (including nested `"thinking"` and `"reads"` rows).
- **AGP 8, KMP Test & CI Gotchas**: Reference `:shared` Android drawables from `:androidApp` via `org.ko6lvm.agyremote.shared.R.drawable.*` (`nonTransitiveRClass`), keep `sourceSets.getByName("main").res.srcDirs("src/androidMain/res")` wired in both Android Gradle files, use `runBlocking` + `CoroutineScope(SupervisorJob() + Dispatchers.Default)` + `awaitUntil` (not `StandardTestDispatcher`) for Ktor `MockEngine` tests in `AgyAppStoreTest`, never put `${{ secrets.* }}` inside GitHub Actions step `if:` expressions, and never name a bash variable `GROUPS` (use `TARGET_GROUPS`).

---

## 6. Verification Checklist Before Committing

Run all checks after your final edit and verify every command passes with zero skipped or relaxed assertions:

```bash
# 1. Per-file JS syntax validation
for f in server.js lib/*.js public/*.js test/*.js; do node --check "$f" || exit 1; done

# 2. Full zero-dependency unit & UI test suite
npm test

# 3. Verify CSS restraint rules against public/styles.css
grep -nE "color-mix\(|--[a-z0-9-]+-soft|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|transition:[^\n;]*allow-discrete" public/styles.css || echo "CSS_RESTRAINT_OK"

# 4. Native KMP shared tests & Desktop JAR build (when modifying native/)
cd native && ./gradlew -PenableAndroid=false :shared:desktopTest --rerun-tasks :desktopApp:compileKotlinDesktop :desktopApp:desktopJar
```

When creating Git commits, preserve the repository's configured author/signing settings and include a `Co-Authored-By:` trailer for contributing AI models if required by user rules.
