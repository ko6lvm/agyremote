# AgyRemote

Local Claude-inspired web workspace and Multi-ACP bridge (`agy acp` + optional `opencode acp`) for Google Antigravity CLI and OpenCode/OpenRouter/xAI models, built on zero-dependency Node.js 22 ESM, Python stdlib PTY workers, and vanilla HTML/CSS/ES modules styled with Google Sans & Google Sans Code.

## Key Capabilities

- **Multi-ACP Backend Orchestration & Unified Bidirectional Handoff (`Antigravity ↔ OpenCode`)**: `ProviderRegistry` (`lib/provider_registry.js`) runs `agy acp --stdio` as the primary backend and optionally co-manages `opencode acp` with partial-failure isolation, a composer backend selector (`#provider-trigger`, switchable on drafts and idle chats, locked only while busy), pre-targeted sidebar `+` project drafts, mixed project-grouped sidebar lists with `.chat-provider-tag` (`opencode`) and `All` / `Agy` / `OpenCode` filtering, a searchable/pinnable OpenCode model picker (`opencodePinnedModels`, `opencodeRecentModels`, provider filter chips), native OpenCode `session/delete`, dual footer health status (`#opencode-status-meta`), and **OpenCode ACP** Settings. Switching backends mid-conversation keeps a single unified chat in the sidebar and stream (`lib/threads.js`, `lib/handoff.js`): switching stages on the next prompt via `#handoff-stage-bar` (with an editable `Compact` / `Balanced` / `Deep` brief in `#handoff-context-dialog`), lazily creates or reuses the destination segment, injects a stripped `<agyremote_handoff>` wire envelope, and renders flat inline `.provider-switch-banner` dividers (`Switched <From> → <To> · ~NK tok · added +$cost`) with live post-turn cost reconciliation.
- **Streaming Chat & Plan Mode Lifecycle**: Connects over JSON-RPC with incremental in-place block patching (`patchAssistantMessageEl()`), coalesced 65 ms tail updates (`TAIL_PATCH_MIN_INTERVAL_MS`), backend-anchored turn elapsed timers (`busyStartedAt`), green `.plan-mode-banner` transitions (`enter_plan_mode` / `exit_plan_mode`, amber while pending, red on failure, with lazy-hydrated plan/handoff markdown) separated from compact `"Explored N files"` activity rows, trimmed `.thinking-body` blocks, and mobile-safe (`<= 780px`) viewport/codeblock overflow containment.
- **Orchestrator & Model Routing**: Dynamically surfaces models from `agy acp` `configOptions` into **Orchestrator**, **Gemini**, and **Third Party** sections, uses compact Orchestrator labels (`"native"` presets and `"<Planner> > <Executor>"` custom routing), supports two-phase Planner → Executor switching via ACP `session/set_config_option`, execution modes (**Default** — shown as `"Default (per settings)"` in Settings, **Accept edits**, **Plan**), and effort tiers (`Low` / `Medium` / `High` / `Extra`).
- **Project-Grouped Conversations, Unassigned Chats & Client-Side Metadata**: Resolves Antigravity workspace assignments (read-only SQLite + project JSON catalogs), preserves stable project folder order when archiving, and creates sessions on first prompt inside a chosen project folder. Because `~/.gemini/` is strictly read-only, custom chat titles and archive flags are persisted client/AgyRemote-side in `~/.config/agyremote/chat_meta.json`. The chat topbar displays the project name (e.g., `agyremote`, `general`, or `Unassigned`) with the full workspace path in its hover tooltip, Unassigned / folderless chats never leak `defaultCwd` into the topbar or inspector panes, and popover action menus (`#attach-menu`, `#chat-item-menu`) pair inline SVG icons with text while radio dropdowns reserve a checkmark column.
- **6-Tab Workspace Inspector**:
  - **Environment**: ACP connection status, live backend server version & PID (`AgyRemote v<version> (pid <pid>)`), `Project` & `Workspace` rows (`None` for Unassigned/folderless chats), active model/sandbox/policy info, context window token breakdown, native all-turn `env.usageSummary` (`Cache excl. API`, switch/auto-switch/rewind counts, and **Step timeline** modal button), **Usage** link, and native `agy /quota` buckets with implied caps & **Sync `/quota`**.
  - **Changes**: Responsive Git status/diff panel with narrow-pane General Diff Summary List (`+N -M`), Unified All-Diffs (`all`), and Single-File (`file`) views, or `"No workspace folder assigned to this chat."` for Unassigned/folderless chats without scanning `defaultCwd`.
  - **Swarm**: Live read-only Swarm Board roster, state dots (`working`, `waiting`, `stopped`, `killed`), `@mention` highlighting, and message filters over `board.jsonl` (accessed from the Workspace inspector tab without a separate topbar Swarm button).
  - **Terminal**: Interactive VT100/xterm emulator (`public/terminal_emulator.js`) backed by persistent `python3 lib/pty_helper.py` pseudo-terminals over `/ws/terminal` (falling back to `defaultCwd` via `getActiveTerminalCwd()` when an unassigned chat has no workspace folder).
  - **Files**: Workspace & session artifact tree browser and read-only source previewer; session artifacts remain browsable even when an unassigned/folderless chat has no workspace folder.
  - **Browser**: Loopback dev-server discovery (`/proc/net/tcp*`) and authenticated iframe proxy (`/api/proxy/:port/`).
- **Native Usage & Quota Analytics (`Usage & Quota`)**: Built-in analytics view (`public/usage_ui.js`, accessible from the sidebar footer, Environment panel, or `?view=usage`) replacing standalone QuotaTracker:
  - Rolling windows (`30m`, `1h`, `5h`, `24h`, `7d`), live quota window filters (`G 5h`, `G Wk`, `C 5h`, `C Wk`), custom timestamp/since filters, search/project/pool filters, and Grouped vs Flat subagent views.
  - Per-pool Gemini & Claude/3P quota cards with interactive `Cache: y/n` toggles, implied dollar caps from live remaining fractions + transcript spend, fallback cap configuration, and a stacked SVG burn histogram with collapsible active-bucket table.
  - Sortable **Per-Chat Usage** table with expandable model/effort rows, `SWITCH`/`AUTOSW`/`REWIND` cold-cache penalty indicators, project filter chips, **Open in chat** navigation, `Models & Rates` effort tiers & 7 date-aware rate cards, `API & Export` (`CSV`/`JSON` downloads + active-window `curl` snippet), **Chat Step Timeline** modal (`#usage-chat-dialog`), and **Config & Collapse** modal (`#usage-calibrate-dialog`) for collapsed projects and custom title match rules.
- **Live Backend Version & Restart Indicator**: The sidebar footer renders `#server-version-text` (`server v<version> · up <HH:MM:SS>`) directly beneath `#acp-status-text` using `version` from [package.json](package.json) and `startedAt` / `pid` reported by `server.js`, making `systemctl --user restart agyremote.service` reloads verifiable at a glance.

## Architecture Overview

```mermaid
flowchart LR
  Browser["Browser SPA (public/* + usage_ui.js)"] -->|"HTTP/JSON + Cookies"| Server["Node 22 Server (server.js)"]
  Browser -->|"/ws/acp (events, cancel, perms)"| Server
  Browser -->|"/ws/terminal (VT100 I/O)"| Server

  Server -->|"Multi-ACP"| Reg["ProviderRegistry (lib/provider_registry.js)"]
  Reg -->|"JSON-RPC stdio"| Acp["agy acp --stdio (lib/acp_bridge.js)"]
  Reg -->|"JSON-RPC stdio (optional)"| Oc["opencode acp (lib/acp_bridge.js)"]
  Server -->|"agy -p /quota --output-format json"| QuotaCli["Native Live Quota (lib/quota.js)"]
  Server -->|"JSON lines + base64"| Pty["python3 lib/pty_helper.py (lib/terminal.js)"]
  Server -->|"Read-only fs.watch + scan"| Gemini["Antigravity Store (~/.gemini/antigravity-cli)"]
  Server -->|"Read-only passive feed"| Statusline["statusline_quota.json"]
  Server -->|"Localhost proxy"| LocalSvc["Local Dev Servers (127.0.0.1:*)"]
```

For full module maps, storage boundaries, wire protocols, and frontend internals, see [ARCHITECTURE.md](ARCHITECTURE.md). For contributor and AI agent conventions, see [AGENTS.md](AGENTS.md).

## Requirements

- **Node.js `v22+`** (zero external `npm` dependencies; uses built-in `node:http`, `node:crypto`, `node:sqlite`, `node:test`)
- **Python `3.10+`** (stdlib `pty`, `termios`, `fcntl`, `select` only, for `lib/pty_helper.py`)
- **Official unmodified `agy` CLI** (`agy acp --stdio`, plus `agy -p /quota --output-format json` for live quota sync)
- **Optional `opencode` CLI** (`opencode acp` for OpenCode free models, OpenRouter, xAI, and custom providers)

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
| `AGYREMOTE_GEMINI_ROOT` | `~/.gemini/antigravity-cli` | Root directory for Antigravity CLI state (read-only) |
| `AGYREMOTE_AGY_BIN` | resolved from `PATH` | Explicit path override for the `agy` executable |
| `AGYREMOTE_OPENCODE_BIN` | auto-detected (`PATH`, `~/.opencode/bin/opencode`, `~/.local/bin/opencode`) | Explicit path override for the optional `opencode` executable |
| `AGYREMOTE_SECURE_COOKIE` | unset | Set to `1` to force the `Secure` attribute on `agyremote_session` cookies |

## Native Usage & Quota Analytics

AgyRemote natively scans Antigravity transcripts (`lib/usage.js`, `lib/pricing.js`) and executes `agy -p /quota --output-format json` (`lib/quota.js`), caching snapshots atomically in `~/.config/agyremote/live_quota.json` and optionally ingesting passive updates from `statusline_quota.json` (read-only). No external QuotaTracker HTTP daemon (`:5001`) or password is needed; once verified in AgyRemote's **Usage & Quota** view, `quotatracker.service` can be stopped and disabled cleanly.

## Remote Access (Tailscale Serve / SSH Tunnel)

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

## Tests

```bash
# Runs 21 zero-dependency test files (75 test cases across syntax, backend modules, Multi-ACP routing, unified thread handoffs, HTTP/WS APIs, and mock-DOM UI behavior)
npm test
```
