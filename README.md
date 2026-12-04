# AgyRemote

Local Claude-inspired workspace, Multi-ACP bridge (`agy acp` + optional `opencode acp`), and optional native Android & Desktop clients for Google Antigravity CLI and OpenCode/OpenRouter/xAI models, built on a zero-dependency Node.js 22 ESM backend, Python stdlib PTY workers, vanilla HTML/CSS/ES modules, and Kotlin/Compose Multiplatform (`native/`) styled with Google Sans & Google Sans Code.

## Key Capabilities

- **Multi-ACP Backend Orchestration & Unified Bidirectional Handoff (`Antigravity ↔ OpenCode`)**: `ProviderRegistry` (`lib/provider_registry.js`) runs `agy acp --stdio` as the primary backend and optionally co-manages `opencode acp` with partial-failure isolation, a per-host-aware composer backend selector (`#provider-trigger`, switchable on drafts and idle chats, locked while busy, and automatically grayed out as `.is-unavailable` when the target Hub or Spoke host does not have `opencode acp` installed/enabled), pre-targeted sidebar `+` project drafts, mixed project-grouped sidebar lists with `.chat-provider-tag` (`opencode`) and `All` / `Agy` / `OpenCode` filtering, a searchable/pinnable OpenCode model picker (`opencodePinnedModels`, `opencodeRecentModels`, provider filter chips), native OpenCode `session/delete`, dual footer health status (`#opencode-status-meta`), and **OpenCode ACP** Settings. Switching backends mid-conversation keeps a single unified chat in the sidebar and stream (`lib/threads.js`, `lib/handoff.js`): switching stages on the next prompt via `#handoff-stage-bar` (with an editable `Compact` / `Balanced` / `Deep` brief in `#handoff-context-dialog`), lazily creates or reuses the destination segment, injects a stripped `<agyremote_handoff>` wire envelope, and renders flat inline `.provider-switch-banner` dividers (`Switched <From> → <To> · ~NK tok · added +$cost`) with live post-turn cost reconciliation.
- **Streaming Chat, Execution Timing, Turn Metrics, Long-Prompt Autocollapse & Busy Queueing**: Connects over JSON-RPC with optimistic user-bubble display + HTTP `202` / WebSocket idempotent deduplication (preventing missed messages or double-created drafts), smooth scroll to newly sent user prompts (preserving sticky follow during streaming and zero send/message-enter animations), multi-message `flushTailPatch()` + incremental in-place block patching (`patchAssistantMessageEl()`), coalesced 65 ms tail updates (`TAIL_PATCH_MIN_INTERVAL_MS`), backend-anchored turn elapsed timers (`busyStartedAt`), live sidebar green pulsing `.chat-busy-dot` & auto-updating conversation titles (watching Antigravity's read-only `conversation_summaries.db` and `session_info_update` without generic `"Conversation"`/`"New conversation"` overwrites), green `.plan-mode-banner` transitions (`enter_plan_mode` / `exit_plan_mode`, amber while pending, red on failure, with lazy-hydrated plan/handoff markdown) separated from compact `"Explored N files"` activity rows, trimmed `.thinking-body` blocks, and mobile-safe (`<= 780px`) viewport/codeblock overflow containment.
  - **Autocollapsing Long Prompts, Copy Actions & Inline Turn Metrics (TTFT & Tokens)**: Long human prompts (`>= 12` lines or `>= 700` chars, such as pasted logdumps) automatically collapse to a fast 8-line / 480-char preview with a flat `"Show all · N lines"` / `"Show less"` toggle while keeping full-text Copy inside `.msg-user` (`.msg-user-body` + `.msg-actions-user`). Completed assistant replies render inline `.msg-duration` total execution time alongside live-measured **TTFT**, per-turn **total/output tokens**, and single-step non-tool **tok/s** inside `.msg-actions-assistant` (hover tooltip + tap-to-toggle breakdown for Input, Cached %, Context, Steps, and Est. Cost) paired with a right-aligned copy response button (revealed once streaming finishes).
  - **Interactive Elicitations & FIFO Busy Prompt Queueing**: Renders inline `ask_question` single/multi-select and freeform elicitation cards (`POST /api/questions/:requestId`), and queues prompts submitted during an active turn with auto-drain on `end_turn`, pause on cancel, and send-now / remove / clear controls (`POST /api/sessions/:id/queue/:itemId/send`, `DELETE /api/sessions/:id/queue*`).
  - **Dynamic Antigravity `/` Skill Discovery**: Read-only scan of workspace (`.agents`/`.agent`/`_agents`/`_agent/skills/*/SKILL.md` walking ancestors up to `.git`), global (`~/.gemini/{config,antigravity-cli,}/skills`), and plugin (`~/.gemini/config/plugins/*/skills`) skill directories by precedence (`workspace > global > plugin`), surfaced into the `/` slash command menu and user bubble highlighting for `agy` sessions.
- **Conversation Forking (`/fork` & Sidebar Menu)**: Branch conversations via `/fork`, `/fork <optional prompt>`, or `#chat-menu-fork` (**Fork** in the sidebar `⋮` menu) across both backends — invoking native ACP `session/fork` on OpenCode (`opencode acp`) and synthetic context-seeded forking on Antigravity (`agy acp`) and stitched multi-provider threads (inheriting `cwd`/`modelState` and parent project bindings via `resolveSessionProject()` + `threads.json` with legacy parent fallback and folderless isolation, preserving parent snapshot messages + an expandable green `.fork-banner`, and injecting `<agyremote_handoff>` context lazily on the first prompt in the fork, while spawning ACP servers in a neutral `os.homedir()` directory).
- **Safe Filtered Markdown Images**: Renders Markdown image embeds (`![alt](src)`), clickable image badges (`[![alt](img)](url)`), and strictly allowlisted HTML `<img src alt title width>` tags through pure DOM builders (`zero innerHTML`) with `no-referrer` remote fetches, base64 raster `data:image/{png,jpeg,jpg,gif,webp,avif}` support, `.md-image-fallback` load-error placeholders, relative Markdown image resolution, and authenticated local workspace/artifact serving via `GET /api/workspace/raw` (`X-Content-Type-Options: nosniff`, `20 MiB` cap, `Content-Security-Policy: default-src 'none'; sandbox` on SVGs); blocks `javascript:`, `blob:`, `data:image/svg+xml`, non-image local files, and `..` traversal.
- **Orchestrator & Model Routing**: Dynamically surfaces models from `agy acp` `configOptions` into **Orchestrator**, **Gemini**, and **Third Party** sections, uses compact Orchestrator labels (`"native"` presets and `"<Planner> > <Executor>"` custom routing), supports two-phase Planner → Executor switching via ACP `session/set_config_option`, execution modes (**Default** — dynamically displaying the active Hub/Spoke `settings.json` / `--dangerously-skip-permissions` resolution in both Settings and the composer menu, **Accept edits**, **Plan**, and AgyRemote-synced **Turbo** auto-approval that excludes implementation-plan reviews and pauses for approval during planning), and effort tiers (`Low` / `Medium` / `High` / `Extra`).
- **Project-Grouped Conversations, Workspace Creation & Client-Side Metadata**: Resolves Antigravity workspace assignments (read-only SQLite + project JSON catalogs), preserves stable project folder order when archiving, creates new workspace directories on disk with optional `git init` (`GET/POST /api/workspaces`), merges configured projects with uncovered workspace folders in the Web and Native New Chat pickers (forwarding multi-folder `additionalDirectories` while excluding missing or ephemeral `/tmp` directories and isolating ad-hoc `ws:*` paths), and creates sessions on first prompt inside a chosen project folder. Because `~/.gemini/` is strictly read-only, custom chat titles and archive flags are persisted client/AgyRemote-side in `~/.config/agyremote/chat_meta.json`. The chat topbar displays the project name (e.g., `agyremote`, `general`, or `Unassigned`) with the full workspace path in its hover tooltip, Unassigned / folderless chats never leak `defaultCwd` into the topbar or inspector panes, and popover action menus (`#attach-menu`, `#chat-item-menu`) pair inline SVG icons with text while radio dropdowns reserve a checkmark column.
- **5-Tab Workspace Inspector**:
  - **Environment**: ACP connection status, live backend server version & PID (`AgyRemote v<version> (pid <pid>)`), `Project`, `Workspace` (`None` for Unassigned/folderless chats), and `Forked from` rows, active model/sandbox/policy, read-only Global (`~/.gemini/config/GEMINI.md`, `~/.gemini/GEMINI.md`) and Workspace (`AGENTS.md`, `GEMINI.md`, `.agents/rules/*.md`) rule inspection (`discoverRuleFiles()`), MCPs/skills/artifacts, context window token breakdown, native all-turn `env.usageSummary` (`Cache excl. API`, switch/auto-switch/rewind counts, and **Step timeline** modal button), **Usage** link, and native `agy /quota` buckets with implied caps & **Sync `/quota`**.
  - **Changes**: Responsive Git status/diff panel with narrow-pane General Diff Summary List (`+N -M`), Unified All-Diffs (`all`), and Single-File (`file`) views, or `"No workspace folder assigned to this chat."` for Unassigned/folderless chats without scanning `defaultCwd`.
  - **Swarm**: Live read-only Swarm Inspector with **`Board` | `Graph`** views over `swarm.json` / `members.json` / `board.jsonl` on both Web and Native (opened via the Workspace inspector tab, `/swarm board`, `/swarm graph`, or `Alt+S`) — collapsible Roster (`working`, `waiting`, `stopped`, muted `killed`), flat `--bg-surface` message cards with rendered Markdown, `@mention` highlighting, search/filter chips, fence-safe autocollapse, interactive hub-and-spoke Mention Graph (weighted curved arrows, `@all` broadcasts, non-member `@token` filtering), and Chronological Playback (`⏮` / `▶`/`⏸` / `⏭` / `1×`/`2×` / `Live` + scrubber synced across Graph & Board).
  - **Terminal**: Interactive VT100/xterm emulator (`public/terminal_emulator.js`) backed by persistent `python3 lib/pty_helper.py` pseudo-terminals on Linux/macOS, zero-dep Windows ConPTY (`lib/win_conpty_helper.py` / `lib/win_conpty_helper.ps1`) or piped fallback (`pipe`), up to `MAX_TERMINALS = 8` pooled sessions defaulting to `os.homedir()`, and multiplexed remote shells across Hub↔Spoke `/ws/node` (`?nodes=1&nodeId=`, `--no-terminal` aware).
  - **Files**: Workspace & session artifact tree browser, read-only source previewer, inline `.file-image-preview` rendering for raster/vector images (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`, `.svg`, `.bmp`, `.ico`), SVG Preview/Raw toggle, and relative `.md` image resolution; workspace files, top-level session image artifacts, and external files outside the workspace root (tagged with a subtle `External` badge in the Files header and `"Explored N files"` rows instead of failing with a root-escape error) are all inspectable, even on unassigned/folderless chats.
- **Native Usage & Quota Analytics (`Usage & Quota`)**: Built-in analytics view (`public/usage_ui.js`, accessible from the sidebar footer, Environment panel, or `?view=usage`) replacing standalone QuotaTracker:
  - Rolling windows (`30m`, `1h`, `5h`, `24h`, `7d`), live quota window filters (`G 5h`, `G Wk`, `C 5h`, `C Wk`), custom timestamp/since filters, search/project/pool filters (including `Pool: Safety Monitors`), and Grouped vs Flat subagent views.
  - Per-pool Gemini & Claude/3P quota cards with interactive `Cache: y/n` toggles, implied dollar caps from live remaining fractions + transcript & background safety monitor spend, a dedicated **Safety Monitors Burn** category card (Stage 2 `sir_flash_lite` + Stage 3 `severe_internal_risks_agy` / `gemini-4-hydrogen-sonar`, parsed read-only from `~/.gemini/antigravity-cli/log/*.log` on both Hub and Spokes), fallback cap configuration, and a stacked SVG burn histogram with a distinct Safety Monitors slice and collapsible active-bucket table.
  - Sortable **Per-Chat Usage** table with expandable model/effort rows, `SWITCH`/`AUTOSW`/`REWIND`/`MON` indicators and per-chat monitor cost sublines, project filter chips, **Open in chat** navigation, `Models & Rates` effort tiers & 8 date-aware rate cards, `API & Export` (`CSV`/`JSON` downloads + active-window `curl` snippet), **Chat Step Timeline** modal (`#usage-chat-dialog`, highlighting individual Stage 3 `MON S3` and grouped Stage 2 `MON S2` safety monitor calls), and **Config & Collapse** modal (`#usage-calibrate-dialog`) for collapsed projects and custom title match rules.
- **Native Android & Desktop Clients (`native/`, v0.4.8)**: Kotlin Multiplatform / Compose Multiplatform applications (`native/shared`, `native/androidApp`, `native/desktopApp`) sharing models, Ktor CIO HTTP/WebSocket clients, store, Markdown parser, VT100 terminal buffer, and 1:1 Claude-inspired Google Sans UI (`AgyRemoteApp`, 6-tab `InspectorPanel`, `UsageScreen`, `SettingsScreen`). Authenticates via 30-day HMAC-SHA256 `Authorization: Bearer` tokens (`POST /api/login` with `returnToken: true`, `POST /api/auth/refresh`), adding Android hardware-backed `AndroidKeyStore` AES-256-GCM credential encryption, `BiometricPrompt` lock, `AcpForegroundService` (`dataSync`) WebSocket keep-alive, inline notification Allow/Deny actions (`PermissionActionReceiver`), edge-to-edge transparent system bars, adaptive/monochrome icons, authenticated Android `WebView` proxy, automated signed Firebase App Distribution releases, and Compose Desktop (`Dmg`/`Msi`/`Deb` + `desktopJar`) with `0600` XDG config storage and native OS notifications (`notify-send` / `osascript`).
- **Live Backend Version & Restart Indicator**: The sidebar footer renders `#server-version-text` (`server v<version> · up <HH:MM:SS>`) directly beneath `#acp-status-text` using `version` from [package.json](package.json) and `startedAt` / `pid` reported by `server.js`, making `systemctl --user restart agyremote.service` reloads verifiable at a glance.

## Architecture Overview

```mermaid
flowchart LR
  Browser["Browser SPA (public/* + usage_ui.js)"] -->|"HTTP/JSON + Cookies"| Server["Node 22 Server (server.js)"]
  Browser -->|"/ws/acp (events, cancel, perms)"| Server
  Browser -->|"/ws/terminal (VT100 I/O)"| Server

  Native["Native Android & Desktop Apps (native/)"] -->|"HTTP/JSON + Bearer Token"| Server
  Native -->|"/ws/acp (Bearer)"| Server
  Native -->|"/ws/terminal (Bearer)"| Server

  Server -->|"Multi-ACP"| Reg["ProviderRegistry (lib/provider_registry.js)"]
  Reg -->|"JSON-RPC stdio"| Acp["agy acp --stdio (lib/acp_bridge.js)"]
  Reg -->|"JSON-RPC stdio (optional)"| Oc["opencode acp (lib/acp_bridge.js)"]
  Server -->|"agy -p /quota --output-format json"| QuotaCli["Native Live Quota (lib/quota.js)"]
  Server -->|"JSON lines + base64"| Pty["PTY / Windows ConPTY / Pipe (lib/terminal.js)"]
  Server -->|"Read-only fs.watch + scan"| Gemini["Antigravity Store (~/.gemini/antigravity-cli)"]
  Server -->|"Read-only passive feed"| Statusline["statusline_quota.json"]
```

For full module maps, storage boundaries, wire protocols, security invariants, and native/frontend internals, see [ARCHITECTURE.md](ARCHITECTURE.md). For contributor and AI agent workspace rules, see [AGENTS.md](AGENTS.md); for editing maps, tokens, sync hooks, and test recipes, see [UI_GUIDE.md](UI_GUIDE.md) (web SPA) and [NATIVE_GUIDE.md](NATIVE_GUIDE.md) (Android & Desktop KMP).

## Requirements

- **Node.js `v22+`** (zero external `npm` dependencies; uses built-in `node:http`, `node:crypto`, `node:sqlite`, `node:test`)
- **Python `3.10+`** (stdlib `pty`, `termios`, `fcntl`, `select` for `lib/pty_helper.py`; optional on Windows via `lib/win_conpty_helper.py`, with automatic PowerShell `lib/win_conpty_helper.ps1` ConPTY & piped fallback)
- **Official unmodified `agy` CLI** (`agy acp --stdio`, plus `agy -p /quota --output-format json` for live quota sync)
- **Optional `opencode` CLI** (`opencode acp` for OpenCode free models, OpenRouter, xAI, and custom providers)
- **Optional JDK `21`** (plus **Android SDK API `36`** for Android builds) when compiling or testing the native Kotlin/Compose Multiplatform clients in `native/`

## Quick Start

```bash
# Set a dedicated access password before exposing beyond localhost (interactive or stdin)
node server.js --set-password

# Start the server (default bind: http://127.0.0.1:5003, bootstrap password if unset: "admin")
npm start
```

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address for HTTP & WebSocket server |
| `PORT` | `5003` | Listen port for HTTP & WebSocket server |
| `AGYREMOTE_PASSWORD` | `""` | Fallback login password when `~/.config/agyremote/auth.json` has no rotated `scrypt` hash |
| `AGYREMOTE_CONFIG_DIR` | `~/.config/agyremote` | Directory storing `config.json`, `auth.json`, `chat_meta.json`, `chat_models.json`, `live_quota.json`, `threads.json`, and `handoffs/` |
| `AGYREMOTE_GEMINI_ROOT` | `~/.gemini/antigravity-cli` | Optional override for Antigravity data root (read-only: `brain/*/transcript.jsonl`, `conversation_summaries.db`), also settable via `--gemini-root` on `--spoke` |
| `AGYREMOTE_AGY_BIN` | resolved from `PATH` | Explicit path override for the `agy` executable |
| `AGYREMOTE_OPENCODE_BIN` | auto-detected (`PATH`, `~/.opencode/bin/opencode`, `~/.local/bin/opencode`) | Explicit path override for the optional `opencode` executable |
| `AGYREMOTE_SECURE_COOKIE` | unset | Set to `1` to force the `Secure` attribute on `agyremote_session` cookies |
| `AGYREMOTE_TRUST_PROXY` | unset | Set to `1` on loopback Hub hosts to trust `net.isIP()`-validated `CF-Connecting-IP` headers from a local Cloudflare Tunnel |

## Native Usage & Quota Analytics

AgyRemote natively scans Antigravity transcripts (`lib/usage.js`, `lib/composite_usage.js`, `lib/pricing.js`) and executes `agy -p /quota --output-format json` (`lib/quota.js`), caching snapshots atomically in `~/.config/agyremote/live_quota.json` and optionally ingesting passive updates from `statusline_quota.json` (read-only). When spoke machines are linked, the Hub combines pre-dedup transcripts and quota pushes across `Linux + spokes`, displays a `#usage-device-filter` + per-device sync/spend strip with partial-calibration warnings when spokes sleep, and supports per-device or account-wide drill-downs without any external QuotaTracker daemon.

## Multi-Device Hub & Spoke Federation

Keep a single always-on Hub URL (such as a Cloudflare Tunnel pointing to `127.0.0.1:5003`), then pair macOS or native Windows spokes outbound over `/ws/node` for unified multi-device usage analytics, live remote chats, workspace inspection, remote terminals, Hub-driven opt-in spoke updates, and offline transcript browsing:

1. In Hub **Settings → Devices**, click **Add device**, select **macOS / Linux** or **Windows**, and click **Generate code** to mint a 10-minute single-use pairing code (the modal tracks live pairing and closes automatically once connected, plus previews the step-2 autostart + auto-update command).
2. Run the copied one-step command on your Mac or Windows machine (reads `AGYREMOTE_PAIR_CODE` from env/stdin — never persistent secrets in CLI arguments — pairs `spoke.json`, and immediately starts `--spoke`). Subsequent starts can just run `node server.js --spoke` (and re-running the original paired command via shell Up-Arrow also reconnects with saved `spoke.json` credentials automatically; pass `--re-pair` with a new code to replace credentials). To run a spoke automatically in the background across logins (optionally with Hub-driven `--auto-update` fast-forward pulls), register a macOS LaunchAgent / Windows Scheduled Task (with HKCU Run fallback) / Linux systemd unit via `node server.js --install-autostart --auto-update` (and remove with `--uninstall-autostart`; `--autostart-service` exits `0` cleanly when unpaired, and `--log-file` keeps a bounded `2 MiB` rotating log):

```bash
# macOS / Linux (first run pairs spoke.json & starts outbound WS; afterwards just `node server.js --spoke`, or `--re-pair` with a new code)
AGYREMOTE_PAIR_CODE="agy_pair_..." node server.js --spoke --hub "https://agy.ko6lvm.org" --label "Mac"

# Optional Cloudflare Access service token headers when Access protects /api/nodes/pair and /ws/node:
# AGYREMOTE_CF_ACCESS_CLIENT_ID=... AGYREMOTE_CF_ACCESS_CLIENT_SECRET=... AGYREMOTE_PAIR_CODE=... node server.js --spoke --hub "https://agy.ko6lvm.org"

# Standalone pair-only (`--pair`), spoke guards (`--no-terminal`, `--lock-machine-config`), opt-in Hub-driven auto-update (`--auto-update`), and background autostart registration:
# node server.js --install-autostart --auto-update
# node server.js --uninstall-autostart
```

When paired spokes are present, the Hub merges remote sessions, projects, workspaces, skills, live ACP events, and interactive terminals seamlessly alongside Hub-local sessions (`X-AgyRemote-MultiNode: 1` / `?nodes=1` keeps pre-M4 clients cleanly isolated):

- **Unified Sidebar & Inline Spoke Tags**: Shows compact `All · Linux · PC · ...` device filter pills when spokes exist, amber `.chat-approval-dot` badges on active or collapsed background permission/question requests across local and spoke chats, and subtle inline tags (`· PC`, `· Mac`) on remote project headers while keeping local projects untagged.
- **New Conversation & Create Folder Device Selectors**: Includes `.draft-device-filter` above the New Chat grid (deduplicating identically named repos by `(nodeId, path)`), an inline device dropdown beside the custom path input (adapting Windows `\` vs POSIX `/` placeholders and attachment paths), and a **Device** selector inside **Create project folder** switching default parent directory (`C:\Users\...\Projects` vs `~/Projects`) and path separator preview.
- **Live Chat, Permissions, Remote Terminal & Inspector Forwarding**: Streams `node_event` updates (with `makeLiveMessageId()` + live `syncLiveDiskProgress()` tool-call backfill protecting against missing live ACP tool events or colliding message IDs), scoped permission/question approvals (`node:<nodeId>:<requestId>` on both `outEvt.requestId` and nested `outEvt.request.requestId`, with `?nodeId=` POST fallback), remote intra-device `/fork` retaining spoke ownership, Git diffs, file trees/previews, raw/SVG images (`Content-Security-Policy: default-src 'none'; sandbox`, `64 KiB` binary chunking), and remote interactive `/ws/terminal` shells (`--no-terminal` aware, POSIX PTY / Windows ConPTY / piped shells, `TUNNEL_BIN_TERM_OUT` on `priority` `laneTerm`) across `/ws/node`.
- **Offline Cache, Sync, Global Rules/Skills & Opt-In Spoke Auto-Update**: Caches up to 40 spoke transcripts (20 messages each) per node in SQLite for offline reading (`#offline-spoke-banner` + locked composer while offline, returning `503` on offline prompt writes), broadcasts shared settings (`SHARED_SETTINGS_KEYS`, including opt-in native CLI `~/.gemini/antigravity-cli/settings.json` `toolPermission`/`allowNonWorkspaceAccess` sync keeping `artifactReviewPolicy` at `asks-for-review`, plus optional `--dangerously-skip-permissions`) with idle-safe `agy acp` reloads (skipping locked settings on `--lock-machine-config` spokes), supports opt-in one-way Hub → Spoke sync of `~/.gemini/config/{GEMINI.md,rules/*.md,skills/**}` (`Sync global rules & skills` + **Sync now** in **Settings → Devices**, rewriting Hub `~/.gemini/config` `.md` URIs/paths per spoke, backing up unmanaged spoke `GEMINI.md` once, preserving extra spoke-local skills, refreshing `skillCommandsByNode`, and skipping `--lock-machine-config` spokes), silently prunes `permission_auto_approved` requests without per-task toasts, supports targeted ACP restarts (`POST /api/acp/restart`, `POST /api/nodes/:nodeId/acp/restart`), surfaces both `agy` and `opencode` health, `gitSha`, capability badges, and **Update** controls in **Settings → Devices** (running fast-forward `git pull --ff-only` with `node --check` rollback, 15-min cooldown in `spoke_update.json`, and idle-safe `exit(75)` restarts on Hub mismatch or manual triggers when `--auto-update` is enabled and unlocked), and supports per-spoke Machine Config overrides in **Settings → Devices** (returning `403` when `--lock-machine-config` is set).

## Remote Access (Tailscale Serve / SSH Tunnel / Cloudflare Tunnel)

Always keep `HOST=127.0.0.1` and expose AgyRemote over an encrypted tunnel:

```bash
# Option A: SSH local port forward
ssh -L 5003:127.0.0.1:5003 <host>

# Option B: Tailscale Serve HTTPS proxy (automatic TLS + WebSockets)
tailscale serve --bg http://127.0.0.1:5003
```

## Optional `systemd --user` Unit

```ini
# ~/.config/systemd/user/agyremote.service
[Unit]
Description=AgyRemote Web UI for Antigravity ACP
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/path/to/agyremote
ExecStart=/usr/bin/node /path/to/agyremote/server.js
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
```

## Native Clients (Android & Desktop)

The optional `native/` workspace builds Kotlin Multiplatform (`Kotlin 2.4.21`, `Compose Multiplatform 1.11.1`, `Ktor 3.6.2`) clients for JVM Desktop (`Dmg`/`Msi`/`Deb` + runnable JAR) and Android (`minSdk 26`, `targetSdk 35`, `compileSdk 36`, with full universal Back button & Android predictive back-swipe navigation across drawers, Usage/Settings, Workspace Inspector, file previews, localhost `WebView` history, and slash-command menus). See [NATIVE_GUIDE.md](NATIVE_GUIDE.md) for the Android/Desktop editing map, version-bump checklist, and platform gotchas, and [.github/workflows/native.yml](.github/workflows/native.yml) for the 3-job CI workflow (`node-backend-and-web`, `native-desktop-and-tests`, `native-android`, including signed Firebase App Distribution uploads).

```bash
# Run shared KMP unit tests and build the Desktop JAR (Android SDK not required)
cd native && ./gradlew -PenableAndroid=false :shared:desktopTest :desktopApp:compileKotlinDesktop :desktopApp:desktopJar

# Build Android Debug APK & App Bundle (requires Android SDK API 36 / ANDROID_HOME)
cd native && ./gradlew -PenableAndroid=true :androidApp:assembleDebug :androidApp:bundleDebug
```

Optional release signing and version overrides supported by [native/androidApp/build.gradle.kts](native/androidApp/build.gradle.kts): `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `ANDROID_VERSION_CODE`, and `ANDROID_VERSION_NAME`.

## Tests

```bash
# Runs 27 zero-dependency JS test files (143 test cases across syntax, backend modules, ACP worker error/timeout cleanup, Turbo mode auto-approval & Plan/implementation-plan guards, native --dangerously-skip-permissions & idle-safe restarts, live missed tool-call disk backfill & unique live IDs, opt-in CLI settings.json sparse sync, opt-in Hub-to-Spoke global rules & skills sync with cross-OS path rewriting and manifest deletion/backup, cross-platform Windows/macOS helpers, WebSocket client/server, Hub/Spoke 3-lane /ws/node binary & HTTP tunneling, Hub-driven spoke --auto-update with node --check rollback/cooldown/busy deferral, remote & local ACP restart APIs, idempotent Up-Arrow restarts, persisted inventory cold restarts & pinned new sessions, live remote chats/background approval dots/permissions/inspectors/terminals, Windows ConPTY & pipe backends, cross-platform autostart installers, offline cache, settings sync, safety monitor log tracking & quota calibration across Hub + Spokes, Multi-ACP routing & per-host OpenCode availability gating/switching, conversation forking & project inheritance, neutral ACP spawn cwd, unified thread handoffs, live title/busy/TTFT/token metrics, instant swarm watcher & stitched-thread updates, multi-hunk Patience/Myers line diffs & multi-edit args.Edits diffs, HTTP/WS APIs, safe image serving/rendering, silent auto-approval pruning, and mock-DOM UI behavior)
npm test

# Runs 8 Kotlin Multiplatform commonTest suites (47 @Test cases across API client, store, Markdown parser, URL normalizer, terminal buffer, universal back navigation, block grouping/diffs/autocollapse/metrics, and Swarm graph/playback)
cd native && ./gradlew -PenableAndroid=false :shared:desktopTest
```
