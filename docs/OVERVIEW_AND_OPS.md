# AgyRemote — Overview, Capabilities & Operations

Local Claude-inspired workspace, Multi-ACP bridge (`agy acp` + optional `opencode acp`), multi-device Hub/Spoke federation, **Electron desktop wrapper** ([desktop/](../desktop/package.json)), and **Android WebView shell** ([native/](../native/androidApp/build.gradle.kts)) for Google Antigravity CLI and OpenCode/OpenRouter/xAI models.

- **Root Backend & Web SPA**: `v0.4.14.e` (zero external `npm` dependencies; Node.js 22+ ESM + Python stdlib PTY + Windows ConPTY/PS helpers + vanilla HTML/CSS/ESM)
- **Electron Desktop**: `v0.5.3` (`electron ^45.6.1`, `electron-builder ^26.18.0`, zero runtime deps, custom HTTPS `latest.json` + Cloudflare R2 updater)
- **Android Shell**: `v0.6.6` (`versionCode 23`, `minSdk 26`, `targetSdk 35`, `compileSdk 36`)
- **Documentation & Governance**: [AGENTS.md](../AGENTS.md) is the master index; [README.md](../README.md) is the public overview. See [ARCHITECTURE.md](ARCHITECTURE.md), [API_AND_PROTOCOLS.md](API_AND_PROTOCOLS.md), [FEDERATION.md](FEDERATION.md), [USAGE_QUOTA_AND_STORAGE.md](USAGE_QUOTA_AND_STORAGE.md), [WEB_UI.md](WEB_UI.md), [NATIVE_AND_DESKTOP.md](NATIVE_AND_DESKTOP.md), and [TESTING.md](TESTING.md).

---

## Key Capabilities

- **Multi-ACP Backend Orchestration & Unified Bidirectional Handoff (`Antigravity ↔ OpenCode`)**: `ProviderRegistry` ([lib/provider_registry.js](../lib/provider_registry.js)) runs `agy acp --stdio` as primary and optionally co-manages `opencode acp` with partial-failure isolation, per-host composer backend selector (`#provider-trigger`, `.is-unavailable` gray-out when missing/disabled on the active Hub/Spoke), mixed project-grouped sidebar (`All` / `Agy` / `OpenCode` filters + `.chat-provider-tag`), searchable/pinnable OpenCode models, native `session/delete`, dual footer health (`#opencode-status-meta`), and **OpenCode ACP** settings. Mid-chat backend switches use a single unified chat in [lib/threads.js](../lib/threads.js) & [lib/handoff.js](../lib/handoff.js): staging via `#handoff-stage-bar` (`Compact`/`Balanced`/`Deep` in `#handoff-context-dialog`), lazy destination segment reuse/creation, `<agyremote_handoff>` wire envelope stripping, flat inline `.provider-switch-banner` dividers, and post-turn cost reconciliation.
- **Streaming Chat, Execution Timing, Turn Metrics, Arbitrary File Uploads, Reload Persistence & Queueing**:
  - Optimistic user-bubble display + idempotent HTTP `202` / WS deduplication; active-chat reload persistence (`?chat=` via `history.replaceState` preserving `?view=usage` → per-tab `sessionStorage` → `localStorage` → newest active chat) + isolated per-chat composer drafts (`state.composerDrafts` + bounded `sessionStorage` backup flushed on `pagehide`).
  - Arbitrary multi-file uploads up to `6 MiB` per file (picker, drag/drop, paste) persisted under `<configDir>/attachments/<sessionId>/` (`0600`) with `256 KiB` inline text cap (`16 KiB` excerpt for huge logs) and `16 MiB` prompt body limit.
  - Coalesced `65 ms` `scheduleTailPatch()` / `patchAssistantMessageEl()` updates backed by incremental `tailPatch` (`?deltas=1`) WebSocket deltas, session-scoped WS fan-out, SHA-1 diffed `disk_update`, gzip + `ETag`/`304` asset caching, `busyStartedAt` elapsed timers, pulsing `.chat-busy-dot` & upward-compressing sidebar archive transitions, read-only title watching (`conversation_summaries.db` / `session_info_update` guarded against generic placeholders), major-title-only `.plan-mode-banner` transitions (`Entered plan mode` / `Entered execution mode` without sub-captions, green/amber/red status, lazy-hydrated plan/handoff body), Turn Plan checklist cards, bottom-scroll disclosure anchoring, trimmed `.thinking-body`, and mobile (`<= 780px`) overflow containment.
  - Long prompts (`>= 12` lines or `>= 700` chars) autocollapse to an 8-line/480-char preview (`Show all · N lines`) while Copy copies full text; completed assistant turns show `.msg-duration`, live **TTFT**, per-turn **total/output tokens**, single-step **tok/s**, expandable breakdown drawer, and right-aligned Copy button once streaming finishes.
  - Inline `ask_question` single/multi-select + freeform elicitations (`POST /api/questions/:requestId`, with collapsible `"Show tool arguments"` `.question-tool-args` disclosure for MCP/tool prompts), multi-tool queued/active working indicators (`Preparing tool calls · N queued`, `Running tools · N active`), `/usage` slash command parity (protected against prior disk turns), archive-triggered cancellation & close of loaded local/online-spoke sessions, and FIFO busy prompt queue (`send-now`, remove, clear).
- **Dynamic Antigravity `/` Skill Discovery**: Read-only scan by precedence (`workspace > global > plugin`) across workspace `.agents`/`.agent`/`_agents`/`_agent/skills/*/SKILL.md` (walking ancestors up to `.git`), global (`~/.gemini/{config,antigravity-cli,}/skills`), and plugin (`~/.gemini/config/plugins/*/skills`) directories, surfaced in `/` slash autocomplete and user bubble highlighting for `agy`, with `file://` links supporting `#`, `?`, `%`, legacy two-slash `file://C:/` URIs, and `#L` line ranges.
- **Conversation Forking (`/fork` & Sidebar Menu)**: Branch via `/fork [prompt]` or `#chat-menu-fork` (**Fork**) across `opencode` (native ACP `session/fork`), `agy`, and stitched multi-provider threads (`resolveSessionProject()` + `threads.json` `forks` + `chat_overrides` pinning for folderless SQL forks), inheriting `cwd`/`modelState`/project metadata, prepending snapshot messages + `.fork-banner`, and injecting `<agyremote_handoff>` lazily on the first prompt while spawning ACP subprocesses in neutral `os.homedir()`.
- **Safe Filtered Markdown Images & Native LaTeX Math (`MathML Core`)**: Pure-DOM Markdown/HTML `<img>` rendering (`zero innerHTML`, `no-referrer` remote fetches, base64 raster `data:image/*`, `/api/workspace/raw` local/artifact images with SVG sandbox CSP, `.md-image-fallback`) and [public/math_renderer.js](../public/math_renderer.js) (`globalThis.AgyMath`) compiling inline (`$...$`, `\(...\)`) and display (`$$...$$`, `\[...\]`, ```` ```math ````, `\begin{...}`) TeX directly into MathML Core with currency/shell false-positive guards, unclosed-stream safety, depth/node budgets, and Copy LaTeX buttons.
- **Per-Device Self-Managed MCP Servers, OAuth 2.1 & Local `/mcp/up/<name>` Gateway ([lib/mcp_store.js](../lib/mcp_store.js), [lib/mcp_oauth.js](../lib/mcp_oauth.js), [lib/mcp_gateway.js](../lib/mcp_gateway.js))**: Each machine maintains its own stdio/HTTP MCP servers & `0600` secrets/tokens (`mcp_servers.json`/`mcp_secrets.json`, per-project overrides, `${VAR}`/`${env:VAR:-default}` expansion, Antigravity/plugin/OpenCode import with opt-in `agy mcp disable <name>` native takeover on Import + shadow mitigation via **Disable native** + optional re-enable on Delete, optional non-secret **Copy to…** across unlocked devices) injected directly into `session/{new,resume,load,fork}` (`agy` profile dedupe + automatic `mcp_stdio_bridge.js` fallback for non-HTTP ACP providers), backed by RFC 9728/8414/7591 PKCE `S256` OAuth, Hub→Spoke callback relay, and a loopback streaming SSE proxy with ephemeral per-session Bearer credentials.
- **Orchestrator & Model Routing**: Surfaces live `agy acp` `configOptions` + disk-cached zero-side-effect `agy models` (`provider_catalogs.json` preloaded on cold boot with per-family default reasoning efforts via `modelDefaultEfforts`) across **Orchestrator** (`Orchestrator (Neon / Carbon / Argon)` native presets), **Gemini**, and **Third Party** without retired fallbacks; preserves `agy acp` family defaults on model-only switches (`gemini-4-carbon` `medium`, `claude-*-5-5` `low`); renders Gemini and Claude (`var(--claude)`) `.model-brand-icon` SVG marks; supports modes (`Default` resolved per Hub/Spoke, `Accept edits`, `Plan`, AgyRemote-synced `Turbo` excluding implementation-plan reviews), sparse opt-in `useG1Credits` & `--disable-telemetry`, and effort tiers (`Low`/`Medium`/`High`/`Extra`).
- **Idle-Safe `agy` CLI Auto-Updating ([lib/agy_cli_updater.js](../lib/agy_cli_updater.js))**: Checks official platform release manifests (`linux_*`/`darwin_*`/`windows_*`) with GitHub `releases/latest` `HEAD` redirect fallback every `agyAutoUpdateIntervalHours` hours (default `6`, `0 | 1 | 6 | 12 | 24`h in **Settings → ACP & Quota**, synced across unlocked spokes via `SHARED_SETTINGS_KEYS`), invokes official `agy update` (never modifying `~/.gemini/*` or downloading binaries manually), defers updates/reloads across active turns (`pending_idle` / `pending_restart`), detects external disk updates (`diskVersion > runningVersion`) for restart-only reloads, recovers Windows locked `.exe` updates via `shutdown({ keepAlive: true })` → retry → `ensureStarted()`, enforces a `30 min` auto failure cooldown (`agy_cli_update.json` `0600`), supports Hub-to-spoke triggers (`Update agy` + `hub_welcome.latestAgyVersion` + `update_available` broadcast), and honors `--lock-machine-config` (`403`) & env disable flags.
- **SQLite Project Registry, Pickers & Storage Retention (`lib/state_store.js`, `lib/storage_retention.js`)**: Explicit SQLite-backed non-exclusive project registration (`state.sqlite` WAL `0600`) replacing hardcoded `~/Projects` scanning (`outside-of-project` sentinel hiding, folder browsing via `/api/fs/browse`, folder creation + `mode: "folderless"` via `POST /api/projects`, allowing multiple distinct named projects to share a workspace folder with `chat_overrides.project_override_id` pinning on chat create/fork). Sidebar project `⋯` menus support Rename, searchable Merge, and non-destructive Remove; chat `⋮` supports searchable Move (`PATCH /api/sessions/:id/meta`, `"No folder"` subtitle for folderless projects); New Chat uses the Option A composer-first `#draft-project-dropdown-wrap` popover showing all SQL projects + uncovered workspaces (including folderless `general`) with last-chosen / online Linux-first default and deferred spawn. Step usage + monitor logs survive deletions (`Deleted` badge in Usage) and `?preserveUsage=1` spoke revocations; **Settings → Storage & Retention** surfaces disk stats, symlink-safe scratch pruning, ledger-guarded `agy conversations clean --yes` / OpenCode deletion, opt-in auto-archive, and `agy conversations compact`.
- **5-Tab Workspace Inspector**:
  1. **Environment**: ACP status, `server v<version> (pid <pid>)`, `Project`, `Workspace` (`None` if unassigned/folderless), `Forked from`, active model/sandbox/policy, read-only Global & Workspace rules, MCPs/skills/artifacts, animated context breakdown (`.ctx-consumers`), all-turn `env.usageSummary` (`Cache excl. API`, **Step timeline** `.sync-btn`), **Usage** `.sync-btn`, and `agy usage` `% used` quota bars (`Sync quota`).
  2. **Changes**: Git status/diff summary (`+N -M`), Unified All-Diffs (`all`, animated in place), and Single-File (`file`) views with enter/exit/swap transitions; clean empty message for unassigned/folderless chats.
  3. **Swarm**: Live read-only `Board | Graph` viewer over `swarm.json`/`members.json`/`board.jsonl` (`/swarm board`, `/swarm graph`, `Alt+S`) with collapsible Roster, flat `--bg-surface` Markdown cards, fence-safe long-post autocollapse, hub-and-spoke Mention Graph, and Chronological Playback scrubber.
  4. **Terminal**: Pooled VT100/xterm sessions ([public/terminal_emulator.js](../public/terminal_emulator.js)), `MAX_TERMINALS = 8`, POSIX PTY / Windows ConPTY (`win_conpty_helper.py`/`.ps1`) / `pipe` fallback, and Hub↔Spoke multiplexing (`?nodes=1&nodeId=`, `--no-terminal` aware).
  5. **Files**: Workspace-first tree (preferring root files such as `README.md` ahead of session `artifacts/`), `.pane-rail-cwd` header, `"Back to workspace"` jump, inline raster/SVG previews (Preview/Raw toggle), relative `.md` images, and authenticated external file reads (`External` badge).
- **Native Usage & Quota Analytics (`Usage & Quota`)**: Built-in Material One UI ([public/usage_ui.js](../public/usage_ui.js)) replacing QuotaTracker — `Overview | Models & Rates | API & Export`, rolling windows + `Custom…` popover, `#usage-device-filter` with inline live device spend, context-aware filters calling single-endpoint `loadUsageOnly()`, leading Gemini & Claude/3P **Quota Hero Cards** (fixed `--claude`/`--usage-tint-claude`, `Include cache` switch, `fetched_at` implied caps, `"Rolled over (stale)"` expired labels, partial-calibration badge), 3 KPI tiles, dedicated **Safety Monitors Burn** card (`Stage 2` `sir_flash_lite` + `Stage 3` `severe_internal_risks_agy`/`gemini-4-hydrogen-sonar`), **Burn Timeline** (`Chart | Table` toggle, `--claude`/`--green` bars), aligned Per-Chat & Models tables (multi-provider `.usage-chat-brand-icons` via `getChatModelBrands()`, `Switch`/`Auto`/`Rewind`/`Mon` pills, cost split bars, zero raw UUIDs, spoke tags, `Deleted` badges + Retired History Merge/Purge), `CSV`/`JSON`/`curl` export, and Chat Step Timeline modal. See [USAGE_QUOTA_AND_STORAGE.md](USAGE_QUOTA_AND_STORAGE.md).
- **Android & Electron Desktop Clients**: Both Electron (`desktop/`, `v0.5.3`) and Android (`native/`, `v0.6.6`, `versionCode 23`) render the single canonical Web SPA (`public/*`) so every UI feature and fix lands everywhere with zero client parity drift. Electron adds hardened Chromium origin-scoped headers, Linux `safeStorage` plaintext warnings, Chrome-UA SSO, native titlebars (`Windows` NSIS/portable, `macOS arm64` ad-hoc DMG, `Linux` AppImage/deb), and a zero-dependency custom-URL updater (`stable`/`beta` `latest.json` + SHA-256 verification across all three OSes, auto-published via GitHub Actions to Cloudflare R2 with a static `index.html` download page). Android adds `AndroidKeyStore` AES-256-GCM host storage (with automatic `v0.5.0` migration), `BiometricGate` (managed in Settings → Security), always-on `AcpForegroundService` background `/ws/acp?nodes=1&mode=notifications` monitoring (with WebView socket suspension via `__agySetAppBackgrounded` + inline notification Allow/Deny actions), `ACTION_SEND`/`ACTION_SEND_MULTIPLE` Share Sheet intake, native `performHapticFeedback()` haptics (`Off | Standard | Full` in Settings → General, incl. drawer threshold detents and throttled streaming micro-ticks), edge-to-edge dynamic bar sync, zoom/overscroll locking, and Predictive Back integration. See [NATIVE_AND_DESKTOP.md](NATIVE_AND_DESKTOP.md).
- **Desktop-Grade Web Ergonomics & Live Version Indicator**: Universal `Google Sans` (`--font-sans`) across UI chrome/counters (`Google Sans Code` strictly for code/diffs/terminals/CLI/paths), fuzzy `Cmd/Ctrl+K` Command Palette, desktop tooltips, `Cmd/Ctrl+,` floating Settings modal (`General` defaults to **Iris** + **Pure** with **Terracotta**, **Warm**, Slate, Sepia & custom `#RRGGBB` hex/picker + `--accent-fg` contrast), draggable/resettable pane resizers, read-only hover-prefetching, and sidebar footer `#server-version-text` (`server v<version> · up <HH:MM:SS>`).

---

## Requirements

- **Node.js `v22+`** (uses built-in `node:http`, `node:crypto`, `node:sqlite`, `node:test`)
- **Python `3.10+`** (stdlib `pty`, `termios`, `fcntl`, `select` for `lib/pty_helper.py`; optional on Windows via `lib/win_conpty_helper.py`, with PowerShell `lib/win_conpty_helper.ps1` & piped fallback)
- **Official `agy` CLI** (`agy acp --stdio`, plus `agy usage --json` / `agy -p /quota --output-format json`, `agy models`, `agy conversations clean|compact`)
- **Optional `opencode` CLI** (`opencode acp`)
- **Optional JDK `21`** + **Android SDK API `36`** for Android builds under `native/`

---

## Quick Start, CLI Flags & Environment Variables

```bash
# Set a dedicated access password before exposing beyond localhost (interactive or stdin)
node server.js --set-password

# Start Hub HTTP + WebSocket server (default: http://127.0.0.1:5003, bootstrap password: "admin")
npm start
```

### CLI Flags ([server.js](../server.js) & [lib/spoke_agent.js](../lib/spoke_agent.js))

| Flag | Scope | Purpose |
| --- | --- | --- |
| `--set-password` | Server | Interactive/stdin scrypt password setup in `auth.json` |
| `--no-terminal` | Hub / Spoke | Disable interactive PTY/ConPTY terminal creation (`4403`) |
| `--pair` | Spoke CLI | Redeem `AGYREMOTE_PAIR_CODE` via `/api/nodes/pair` and write `spoke.json` (`0600`) |
| `--spoke` | Spoke daemon | Start persistent spoke agent connecting outbound over `/ws/node` |
| `--hub <url>` | `--pair` / `--spoke` | Hub base URL (`AGYREMOTE_HUB_URL` fallback or saved `spoke.json`) |
| `--label <name>` | `--pair` / `--spoke` | Human-readable spoke device label |
| `--config-dir <dir>` | `--pair` / `--spoke` / autostart | Override config directory (`~/.config/agyremote` default) |
| `--re-pair` / `--force-pair` | `--spoke` | Force re-pairing when `AGYREMOTE_PAIR_CODE` + `--hub` match existing `spoke.json` |
| `--gemini-root <dir>` | `--spoke` | Override Antigravity CLI root (`AGYREMOTE_GEMINI_ROOT` fallback) |
| `--lock-machine-config` | `--spoke` | Reject Hub `machineConfig`/`agyAutoUpdateIntervalHours` pushes (`403`), block `agy` CLI auto-updates, and strip `--auto-update` |
| `--auto-update` | `--spoke` / autostart | Enable opt-in Hub-driven fast-forward `git pull --ff-only` updates (`exit(75)` respawn) |
| `--install-autostart` | Autostart CLI | Register macOS LaunchAgent / Windows Task (+ HKCU fallback) / Linux systemd spoke unit |
| `--uninstall-autostart` | Autostart CLI | Remove spoke autostart unit/task/plist |
| `--autostart-service` | `--spoke` | Clean `0` exit when `spoke.json` & `AGYREMOTE_PAIR_CODE` are both absent |
| `--log-file <path>` | `--spoke` | Write stdout/stderr to a `2 MiB` rotating log file (`AGYREMOTE_LOG_FILE` fallback) |

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address for HTTP & WebSocket server |
| `PORT` | `5003` | Listen port for HTTP & WebSocket server |
| `AGYREMOTE_PASSWORD` | `""` | Fallback login password when `auth.json` has no rotated `scrypt` hash |
| `AGYREMOTE_CONFIG_DIR` | `~/.config/agyremote` | Directory storing `config.json`, `auth.json`, `state.sqlite`, `spoke.json`, `nodes/`, etc. |
| `AGYREMOTE_GEMINI_ROOT` | `~/.gemini/antigravity-cli` | Optional override for read-only Antigravity data root (`--gemini-root` on `--spoke`) |
| `AGYREMOTE_AGY_BIN` | resolved from `PATH` | Explicit path override for the `agy` executable |
| `AGY_CLI_DISABLE_AUTO_UPDATE` / `AGYREMOTE_DISABLE_AGY_AUTO_UPDATE` | unset | Set to `1` / `true` / `yes` to disable background `agy` CLI auto-update checks |
| `AGYREMOTE_OPENCODE_BIN` | auto (`PATH`, `~/.opencode/bin`, `~/.local/bin`) | Explicit path override for optional `opencode` executable |
| `AGYREMOTE_SECURE_COOKIE` | unset | Set to `1` to force `Secure` on `agyremote_session` cookies |
| `AGYREMOTE_TRUST_PROXY` | unset | Set to `1` on loopback Hub hosts to trust `net.isIP()`-validated `CF-Connecting-IP` headers |
| `AGYREMOTE_PAIR_CODE` | unset | Single-use 10-minute pairing code read from env (never passed in CLI `argv`) |
| `AGYREMOTE_HUB_URL` | unset | Hub URL fallback for `--pair` / `--spoke` |
| `AGYREMOTE_LOG_FILE` | unset | Log file path fallback for `--spoke` |
| `AGYREMOTE_SUPERVISED` | unset (`"1"` internal) | Indicates spoke is running under `runSupervisedSpokeLoop()` (`exit(75)` respawn) |
| `AGYREMOTE_CF_ACCESS_CLIENT_ID` / `_SECRET` | unset | Optional Cloudflare Access service token headers for `/api/nodes/pair` & `/ws/node` |
| `ANDROID_KEYSTORE_PATH`, `_PASSWORD`, `_ALIAS`, `_KEY_PASSWORD`, `ANDROID_VERSION_CODE`, `ANDROID_VERSION_NAME` | unset / `23` / `0.6.6` | Optional Android release signing & version overrides in [native/androidApp/build.gradle.kts](../native/androidApp/build.gradle.kts) |

---

## Multi-Device Pairing, Remote Access & Systemd Service

1. In Hub **Settings → Devices**, click **Add device**, select **macOS / Linux** or **Windows**, and click **Generate code** (tracks live pairing and previews step-2 autostart/auto-update command).
2. Run the generated command on your Mac or Windows machine (reads `AGYREMOTE_PAIR_CODE` from env/stdin, writes `spoke.json`, starts `--spoke`; re-running with saved credentials reconnects idempotently unless `--re-pair` is passed):

```bash
# First-time pair + start (subsequent starts: `node server.js --spoke`)
AGYREMOTE_PAIR_CODE="agy_pair_..." node server.js --spoke --hub "https://agy.example.com" --label "Mac"

# Register background autostart (with opt-in Hub-driven auto-update)
node server.js --install-autostart --auto-update
node server.js --uninstall-autostart
```

Keep `HOST=127.0.0.1` and expose over SSH tunnel, Tailscale Serve, or Cloudflare Tunnel:

```bash
ssh -L 5003:127.0.0.1:5003 <host>
tailscale serve --bg http://127.0.0.1:5003
```

Optional `~/.config/systemd/user/agyremote.service`:

```ini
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

For Desktop/Android build & test commands, see [TESTING.md](TESTING.md) and [NATIVE_AND_DESKTOP.md](NATIVE_AND_DESKTOP.md).
