# AgyRemote Architecture

AgyRemote is a zero-dependency Node.js 22 ESM web interface for `agy acp --stdio` (Google Antigravity CLI). It keeps Antigravity's on-disk databases, transcripts, project files, and swarm logs strictly read-only while maintaining lightweight AgyRemote-specific configuration and authentication state under `~/.config/agyremote/`.

---

## 1. Runtime Process Topology

```mermaid
flowchart TB
  subgraph Client["Browser Client"]
    UI["public/index.html + public/app.js"]
    TermUI["TerminalView / TerminalBuffer (public/terminal_emulator.js)"]
  end

  subgraph NodeProc["server.js (HTTP + RFC 6455 WS Hub, default 127.0.0.1:5003)"]
    HTTP["HTTP Router + Static Server (Cache-Control: no-store)"]
    WSACP["/ws/acp Fan-out + Subscribe"]
    WSTerm["/ws/terminal Multiplexer"]
    Watchers["TranscriptWatcher + SwarmWatcher"]
  end

  subgraph Children["Managed Child Processes"]
    Agy["agy acp --stdio [--process-per-session] [--sandbox]"]
    PtyPy["python3 lib/pty_helper.py (max 4, 30m idle reap)"]
  end

  subgraph Disk["Disk & Local Services"]
    Cfg["~/.config/agyremote/*.json (rw, 0600)"]
    Gemini["~/.gemini/antigravity-cli/* (ro)"]
    ProjCfg["~/.gemini/config/projects/*.json (ro)"]
    QT["QuotaTracker :5001"]
    Loopback["Localhost HTTP Servers :*"]
  end

  UI <-->|"/api/* + /api/proxy/*"| HTTP
  UI <-->|"/ws/acp"| WSACP
  TermUI <-->|"/ws/terminal"| WSTerm

  HTTP --> Cfg
  HTTP --> QT
  HTTP --> Loopback
  HTTP --> Gemini
  WSACP <--> Acp["AcpBridge (lib/acp_bridge.js)"]
  Acp <-->|"JSON-RPC 2.0 NDJSON"| Agy
  Watchers -->|"fs.watch + 2.5s poll"| Gemini
  HTTP --> ProjCfg
  WSTerm <--> TermMgr["TerminalManager (lib/terminal.js)"]
  TermMgr <-->|"JSON lines (base64 output)"| PtyPy
```

- **HTTP & WebSocket Server ([server.js](server.js))**: Single `node:http` server listening on `HOST:PORT` (`127.0.0.1:5003` default). Calls `readPackageVersion()` from [package.json](package.json) at boot and publishes `serverInfo = { version, startedAt, pid }` via `/api/health`, `/api/bootstrap`, `/ws/acp` `acp_status`, and `/api/workspace/environment`. Static assets in `public/` are always served with `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. JSON responses over 4,096 bytes support transparent `gzip` when `Accept-Encoding` includes `gzip`.
- **ACP Bridge ([lib/acp_bridge.js](lib/acp_bridge.js))**: Spawns `agy acp --stdio` lazily/at startup, performs JSON-RPC `initialize`, manages loaded session state, bounds memory with an LRU window (`DEFAULT_MAX_LOADED_SESSIONS = 2`) and idle reaper (`DEFAULT_IDLE_SESSION_TTL_MS = 10 minutes`), anchors `session.busyStartedAt = Date.now()` on `session/prompt` start (cleared to `null` on completion, error, or child detach so turn timers remain accurate across reconnects), and streams `session/update` notifications plus permission/question requests.
- **Terminal PTY Pool ([lib/terminal.js](lib/terminal.js) & [lib/pty_helper.py](lib/pty_helper.py))**: Maintains one shell PTY per active working directory (up to `MAX_TERMINALS = 4`, reaped after `IDLE_TIMEOUT_MS = 30 minutes` with zero attached WS clients, retaining a `64 KiB` UTF-8 scrollback tail decoded via `StringDecoder`). Each PTY runs the interactive `$SHELL` (`SHELL` env or `/bin/bash`) inside a new session with `TERM=xterm-256color` and `COLORTERM=truecolor`.

---

## 2. Module Inventory

### Backend (`server.js` & `lib/`)

| File | Responsibility | Key Symbols |
| --- | --- | --- |
| [server.js](server.js) | HTTP router, static file server, WS upgrade routing, `--set-password` CLI, `serverInfo` reporting, `applyChatMetaToSession()` (`cwd: proj.cwd`), and `transcriptWatcher` `disk_update` project enrichment | `createAppServer()`, `readPackageVersion()` |
| [lib/acp_bridge.js](lib/acp_bridge.js) | `agy acp --stdio` process lifecycle, RPC correlation, `busyStartedAt` turn timing, allowlist auto-approval, folderless `session/resume`/`session/load` fallback (`_resolveSessionCwdAndTitle()`), and two-phase Planner → Executor switching | `AcpBridge`, `matchesAllowlist()` |
| [lib/event_normalizer.js](lib/event_normalizer.js) | Converts live/replayed ACP updates into structured message blocks (`prose`, `thinking`, `reads`, `commands`, `edit`, `plan_mode`, `checklist`, `subagents`, `question`, `tool`, `compaction`), LCS line diffs, and model labels | `createTurnTranscript()`, `applySessionUpdate()`, `computeLineDiff()`, `formatModelIdLabel()` |
| [lib/transcript_reader.js](lib/transcript_reader.js) | Reads Antigravity `transcript_full.jsonl` / `transcript.jsonl` into byte-indexed turn boundaries with an LRU parse cache (`INDEX_CACHE_MAX = 16`), turn-based pagination (`DEFAULT_PAGE_LIMIT = 20`, `MAX_PAGE_LIMIT = 50`), and multi-model hint detection | `readTranscriptPageFromDisk()`, `parseUserInput()`, `cloneTranscriptForLive()` |
| [lib/transcript_watcher.js](lib/transcript_watcher.js) | Reference-counted `fs.watch` + `2500 ms` fallback poller emitting debounced (`250 ms`) `disk_update` pages when session logs grow on disk | `TranscriptWatcher` |
| [lib/model_state.js](lib/model_state.js) | Canonicalizes per-chat model/effort/mode/orchestrator state across presets (`gemini-pro-orchestrator-*`), CLI `settings.json` defaults, annotations, and disk transcripts | `ChatModelStore`, `computeEffectiveAcpTarget()`, `inferModelStateFromDisk()` |
| [lib/projects.js](lib/projects.js) | Resolves Antigravity projects from `~/.gemini/config/projects/*.json` and read-only SQLite `conversation_summaries.db` (plus parent inheritance, git child discovery, `_refreshDb()` promoting `default-cli-project` rows whose `workspace_uris` match a configured project — preferring nested child projects over parent containers — and `resolveForSession()` setting `resolvedCwd = ""` for Unassigned/folderless rows so `agy acp` `WorkingDirectory` never leaks) | `AntigravityProjectStore`, `uriToFsPath()`, `extractProjectFolderUris()` |
| [lib/swarm.js](lib/swarm.js) | Read-only reader and watcher (`250 ms` debounce, `2500 ms` poll) for `swarm.json`, `members.json`, and `board.jsonl` | `readSwarmState()`, `SwarmWatcher`, `extractMentions()` |
| [lib/workspace.js](lib/workspace.js) | Workspace discovery, safe path containment, Git summary/diffs (`git status` + `git diff`), directory tree & brain artifact listing (`noWorkspace: true` when `cwd === ""`), context breakdown, and QuotaTracker-aligned date-aware pricing (`MODEL_RATE_SPECS`, `CARBON_STANDARD_AT_MS`, `FLASH_STANDARD_AT_MS`, `step_index` dedup, checkpoint `lastModel` inheritance) | `resolveContained()`, `getGitChanges()`, `getFileTree()`, `readWorkspaceFile()`, `getEnvironmentInfo()`, `pickModelRates()` |
| [lib/terminal.js](lib/terminal.js) & [lib/pty_helper.py](lib/pty_helper.py) | Managed multi-client PTY sessions over JSON-line stdin/stdout pipes | `TerminalManager` |
| [lib/browser_proxy.js](lib/browser_proxy.js) | Enumerates local loopback TCP listeners via `/proc/net/tcp` + `/proc/net/tcp6` and proxies HTTP requests to `127.0.0.1:<port>` | `listLocalListeners()`, `handleProxyRequest()` |
| [lib/auth.js](lib/auth.js) | Password hashing (`crypto.scryptSync` N=16384), HMAC-SHA256 session cookies (`COOKIE_NAME = "agyremote_session"`), IP login throttling, CSRF `Origin` checks | `AuthStore`, `LoginRateLimiter`, `isOriginAllowed()` |
| [lib/chat_meta.js](lib/chat_meta.js) | Persistent per-conversation custom titles and archive state (`chat_meta.json`) | `ChatMetaStore` |
| [lib/config.js](lib/config.js) | Loads/validates/persists AgyRemote settings (`config.json`), resolves `agy` binary, reads CLI sandbox default read-only | `loadConfig()`, `saveConfig()`, `resetConfig()`, `atomicWriteFileSync()` |
| [lib/quota.js](lib/quota.js) | Queries QuotaTracker HTTP endpoints (`/api/live-quota?refresh=0` and `/api/live-quota/refresh`) | `getQuotaSnapshot()`, `syncQuotaSnapshot()` |
| [lib/ws.js](lib/ws.js) | Built-in RFC 6455 WebSocket server with fragmentation, ping/pong (`30 s`), and `16 MiB` max frame limit | `attachWebSocketServer()`, `WsConnection` |

### Frontend (`public/`)

| File | Responsibility |
| --- | --- |
| [public/index.html](public/index.html) | Single-page shell: collapsible project sidebar with `#server-version-meta` / `#server-version-text`, chat topbar (without standalone Swarm button), scrolling message list, floating `contenteditable` composer with `/` and `@` menus + SVG-icon `#attach-menu`, `#chat-item-menu` (`#chat-menu-archive-icon` / `#chat-menu-restore-icon` / `#chat-menu-archive-label`), 6-tab resizable workspace inspector, Settings (`Default (per settings)` mode) & attach dialogs |
| [public/app.js](public/app.js) | Application state store, REST & WebSocket client, incremental `patchAssistantMessageEl()`, O(N) Markdown renderer (`renderMarkdownToFragment()`), live composer bullet conversion, `Orchestrator` / `Gemini` / `Third Party` model picker (`isNativePresetModel()`, `"native"` / `"<Planner> > <Executor>"`), `formatActiveChatSubtitle()` / `formatActiveChatSubtitleTitle()`, `getActiveCwd()` vs `getActiveTerminalCwd()`, `syncBusyStartedAt()`, `openChatContextMenu()`, and inspector tab controllers |
| [public/terminal_emulator.js](public/terminal_emulator.js) | Zero-dependency VT100/xterm parser & renderer (`TerminalBuffer` + `TerminalView`): primary/alt screens, scrollback, CSI/ESC/OSC, SGR 16/256/truecolor, DECCKM cursor keys, incremental scrollback & grid-signature DOM patching |
| [public/styles.css](public/styles.css) | Native `light-dark(...)` warm parchment/charcoal palette, container-query responsive inspector panes, flat activity rows, green `.plan-mode-banner` & `.orch-pill-phase.is-plan`, scoped menu checkmark gutters + `.menu-item-icon` SVGs, `@media (max-width: 780px)` layout & horizontal overflow containment, and strict zero-blur / zero-gradient-hero / zero-caret rules |
| [public/login.html](public/login.html) | Self-contained sign-in page posting credentials to `POST /api/login` |

---

## 3. Storage & State Boundaries

### AgyRemote-Owned Files (`~/.config/agyremote/` or `$AGYREMOTE_CONFIG_DIR`)

All mutable files are written atomically via temp file + `chmod 0600` + `rename`:

- `config.json`: Server & UI defaults (`defaultCwd`, `density`, `defaultModel`, `defaultEffort`, `defaultMode`, `defaultOrchestrator`, `allowlist`, `agyBin`, `quotatrackerUrl`, `quotatrackerPassword`, etc.).
- `auth.json`: 32-byte `hmacSecret`, optional salted `scrypt` password hash, and active session metadata (capped at `MAX_STORED_SESSIONS = 50`, TTL `7 days`).
- `chat_meta.json`: AgyRemote-side only per-session `customTitle` (max 160 chars), `archived`, `archivedAt`, and `updatedAt` (never written back into Antigravity's read-only SQLite DB). Empty/unmodified entries are pruned automatically.
- `chat_models.json`: Per-session persisted model/orchestrator/mode selections (capped at `500` most recently updated sessions).

### Read-Only Antigravity Stores (`~/.gemini/antigravity-cli/` or `$AGYREMOTE_GEMINI_ROOT`)

AgyRemote **never mutates** files under `~/.gemini/`:

- `settings.json`: Read for `enableTerminalSandbox` and default `orchestrator.{planner,executor}`.
- `conversation_summaries.db`: Opened with `DatabaseSync(..., { readOnly: true, timeout: 1000 })` (with mtime+size+`-wal` change signature) for workspace URIs, `project_id`, `parent_conversation_id`, and `conversations_fts` fallback labels.
- `~/.gemini/config/projects/*.json`: Maps workspace `folderUri`s and project IDs to human project names.
- `annotations/<sessionId>.pbtxt`: Checked read-only for `plan_execute: true`.
- `brain/<sessionId>/.system_generated/logs/transcript_full.jsonl` & `transcript.jsonl`: Read and watched for history pagination, usage/compaction sync, and multi-model turn inference.
- `brain/<sessionId>/.system_generated/swarm/{swarm.json,members.json,board.jsonl}`: Read and watched for the **Swarm** tab.

---

## 4. API & WebSocket Protocol

### HTTP Endpoints (authenticated except `/api/health`, `/login`, `/api/login`)

- **Auth & Sessions**:
  - `GET /api/health` — Unauthenticated liveness, ACP status, and `server: { version, startedAt, pid }`.
  - `GET /login`, `POST /api/login`, `POST /api/logout` — Login UI and cookie issue/clear.
  - `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:sid`, `POST /api/auth/password` — Active browser session list/revocation and password rotation.
- **Bootstrap, Chat Meta & ACP Control**:
  - `GET /api/bootstrap` — Version, `server: { version, startedAt, pid }`, bind address, ACP status, auth status, public settings, workspaces, project catalog, and enriched session list.
  - `GET /api/sessions` — Refreshes `{ sessions, projects }`.
  - `POST /api/sessions` — Creates a new ACP session (`cwd`, `additionalDirectories`, `model`, `effort`, `mode`, `modelState`).
  - `PATCH /api/sessions/:id/meta` — Updates custom title and/or archive flag in `ChatMetaStore` and broadcasts `session_meta_updated`.
  - `GET /api/sessions/:id/history` — Resolves `proj.cwd` via `projectStore.resolveForSession()` (no `defaultCwd` fallback) and returns latest in-memory page or paginated disk turns (`before` & `limit <= 50`).
  - `GET /api/sessions/:id/swarm` — Returns parsed swarm roster, counts, and board messages.
  - `POST /api/sessions/:id/{resume,load,config,model-state,proceed,prompt,cancel,close}` — Session attach/control (`proceed` switches a two-phase orchestrator session into executor phase; `prompt` accepts up to `10 MiB` JSON).
  - `POST /api/permissions/:requestId`, `POST /api/questions/:requestId` — Resolves pending tool approval or elicitation prompts.
- **Workspace, Quota, Settings & Proxy**:
  - `GET /api/workspace/environment` — Runtime environment (`Runtime`, `Server`, `Project`, `Workspace`, `Git branch`, `Sandbox`, `Tier`, `Permissions`), ACP stats, and context/cost breakdown; when `?cwd=` is empty or a session resolves to no workspace, omits `Git branch` and shows `Workspace: None` without scanning `defaultCwd`.
  - `GET /api/workspace/changes` — Git branch, status summary, and per-file unified diffs; when `?cwd=` is explicitly empty, returns `{ isGitRepo: false, noWorkspace: true, branch: null, files: [] }`.
  - `GET /api/workspace/tree` — Depth-limited workspace directory tree plus `.system_generated` session artifacts; with explicit empty `?cwd=`, returns `{ path: "", nodes: [artifacts?], noWorkspace: true }`.
  - `GET /api/workspace/file` — Reads a workspace or session artifact file safely via `resolveContained()`; with empty `?cwd=`, still serves session artifacts (`brainDir`) and returns `404` (`"No workspace folder for this chat"`) for workspace paths.
  - `GET /api/quota`, `POST /api/quota/sync` — Fetches/refreshes QuotaTracker snapshot.
  - `GET /api/settings`, `PUT /api/settings`, `POST /api/settings/reset` — Reads/updates AgyRemote config (restarting `acp` if CLI flags changed).
  - `GET /api/browser/listeners` — Lists local loopback TCP ports (`port < 32768`, excluding AgyRemote's own port).
  - `ANY /api/proxy/:port(/*)?` — Proxies HTTP requests to `127.0.0.1:<port>`, strips `agyremote_session` cookies, removes `X-Frame-Options`, relaxes `CSP frame-ancestors 'self'`, rewrites localhost redirects, and injects `<base href="/api/proxy/:port/">` into HTML responses.

### WebSocket Endpoints

- **`/ws/acp`**:
  - Client → Server: `{ type: "subscribe", sessionId, cwd }`, `{ type: "cancel", sessionId }`, `{ type: "permission", requestId, optionId, cancelled }`.
  - Server → Client: `acp_status` (includes `server: { version, startedAt, pid }`), `session_update`, `turn_done`, `turn_error`, `turn_cancelling`, `permission_request`, `permission_resolved`, `permission_auto_approved`, `question_request`, `question_resolved`, `session_detached`, `disk_update` (enriched with resolved project metadata), `swarm_update`, `session_meta_updated` (plus `busyStartedAt` on turn/session state events; `updateClientSubscription()` resolves `proj.cwd` via `projectStore.resolveForSession()`).
- **`/ws/terminal`** (query params `cwd`, `cols`, `rows`):
  - Client → Server: `input`, `resize`, `signal`, `clear`, `restart`.
  - Server → Client: `ready` (includes `cwd`, `cols`, `rows`, `scrollback`, `exited`, `exitCode`), `output` (UTF-8 chunk), `exit`.

---

## 5. Frontend Rendering & Performance Design

- **Coalesced Streaming & In-Place DOM Patching**: High-frequency `session_update` frames batch through `scheduleTailPatch()` (`65 ms` window) and update only the active `<article class="msg-assistant">` via `patchAssistantMessageEl()` using `_blockKey` / `_blockSig` identity checks. Unchanged prior blocks stay untouched in the DOM, open `<details>` state is preserved via `copyDetailsOpenState()`, `.thinking-body` trims whitespace so no trailing blank line renders, and heavy bodies (diffs, command outputs, file lists, `plan-mode-banner` plan markdown) hydrate lazily on expand (`_hydrate()`). Streaming uses no typing caret animation (`caret-blink`) and no orchestrator phase prose banners (`**[Switched to ...]**`).
- **Plan-Mode Separation & Flat Activity Hierarchy**: `getPlanModeBlockInfo()` extracts `plan_mode` blocks (and legacy `exit_plan_mode`/`enter_plan_mode` generic tool blocks) out of adjacent activity runs so `buildAssistantChildSpecs()` renders `[activity-group, .plan-mode-banner, activity-group]` cleanly. Both enter and exit `.plan-mode-banner` cards and `.orch-pill-phase.is-plan` use `var(--green)` (`var(--amber)` while pending, `var(--red)` on failure). All non-banner activity blocks (`.tool-group`, `.tool-card`, `.inline-edit-card`, `.subagent-group`) share borderless `"Explored N files"` geometry.
- **Unassigned Workspace Isolation & Async Guards**: `getActiveCwd()` returns `""` when the active session is Unassigned/folderless (while Terminal falls back via `getActiveTerminalCwd()`), `mergeSessionMeta()` accepts empty `projectCwd` / `projectKey === "__unassigned__"` updates, `refreshEnvironment()` and `refreshChanges()` guard against stale out-of-order responses, and `treeCache` keys entries per session/cwd/path.
- **Mobile Viewport Containment & Action Menu Semantics**: `@media (max-width: 780px)` rules override desktop collapsed/settings `.app-shell` grid combinations and pin `.main-area` with `grid-column: 1 / -1` plus `min-width: 0; max-width: 100%` / `overflow-x: hidden` containment so long codeblocks and tables scroll inside their wrappers instead of pushing the viewport horizontally. Inside `[focusgroup~="menu"]`, `::before` checkmark gutters apply strictly to `:is([role="menuitemradio"], [role="menuitemcheckbox"], [aria-checked])`, while `#attach-menu` and `#chat-item-menu` use `.menu-item-icon` SVGs (`openChatContextMenu()` swaps `#chat-menu-archive-label` + `#chat-menu-archive-icon` / `#chat-menu-restore-icon` without overwriting button children).
- **Linear-Time Markdown Engine**: `renderMarkdownToFragment()` normalizes line breaks (`\r\n?|\u2028|\u2029`), guards paragraph vs block loops with monotonic index checks and `isPipeTableStart()`, and `appendInlineText()` tracks unmatched-delimiter flags (`noMoreBacktick`, `noMoreLink`, `noMoreItalic`) so malformed or partially streamed Markdown never exhibits quadratic backtracking.
- **Incremental Terminal View**: `TerminalView.renderNow()` appends newly scrolled-off rows incrementally instead of rebuilding full scrollback history and diffs active grid rows via `_computeRowSig()`, skipping untouched lines.
- **Verification & Test Suite**: `npm test` executes 14 zero-dependency test files under `test/` (`46` test cases) covering per-file `node --check` syntax validation, backend module unit tests (ACP bridge, auth, chat meta, event normalizer, model state, projects, quota, swarm, transcript reader/watcher, workspace/pricing, WebSocket), and the VM mock-DOM harness in [test/frontend_syntax.test.js](test/frontend_syntax.test.js).

---

## 6. Security Model

1. **Loopback Isolation**: Binds `HOST=127.0.0.1` by default; remote access assumes SSH port forwarding or TLS reverse proxy (e.g. Tailscale Serve).
2. **Authentication & Brute-Force Protection**: Passwords stored via per-user random 16-byte salt + `crypto.scryptSync` (`N=16384, r=8, p=1`), verified with `crypto.timingSafeEqual`. Cookie tokens use HMAC-SHA256 (`HttpOnly; SameSite=Lax`, plus `Secure` when behind `x-forwarded-proto: https` or `AGYREMOTE_SECURE_COOKIE=1`). `LoginRateLimiter` enforces `10` failed attempts per IP in `15 minutes` (HTTP `429` + `Retry-After`).
3. **CSRF & Origin Checks**: Mutating `/api/*` requests and WebSocket upgrades validate `Origin` against `Host` / `X-Forwarded-Host`.
4. **Filesystem Containment & Shell Safety**: `resolveContained()` calls `fs.realpathSync()` on both root and target paths to prevent traversal and symlink escapes. `matchesAllowlist()` rejects shell metacharacters (`SHELL_META_RE`) before auto-approving `command(...)` rules, and permission/tool auto-approval never bypasses two-phase planning mode writes outside the session brain directory.
