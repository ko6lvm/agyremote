# AgyRemote

Local Claude-inspired web workspace and `agy acp` bridge for Google Antigravity CLI, built on zero-dependency Node.js 22 ESM, Python stdlib PTY workers, and vanilla HTML/CSS/ES modules styled with Google Sans & Google Sans Code.

## Key Capabilities

- **Streaming Chat & Plan Mode Lifecycle**: Connects to `agy acp --stdio` over JSON-RPC with incremental in-place block patching (`patchAssistantMessageEl()`), coalesced 65 ms tail updates (`TAIL_PATCH_MIN_INTERVAL_MS`), and standalone `.plan-mode-banner` cards separating `enter_plan_mode` / `exit_plan_mode` transitions (plus lazy-hydrated plan/handoff markdown) from compact `"Explored N files"` style activity rows.
- **Orchestrator & Model Routing**: Supports single models, effort tiers (`Low` / `Medium` / `High` / `Extra`), native Orchestrator presets, and two-phase Planner → Executor switching via ACP `session/set_config_option`.
- **Project-Grouped Conversations & Draft Workspace Launch**: Resolves Antigravity workspace assignments (read-only SQLite + project JSON catalogs), maintains stable project folder order when archiving, and creates sessions on first prompt inside a chosen project folder.
- **6-Tab Workspace Inspector**:
  - **Environment**: ACP connection status, active model/sandbox/policy info, context window token/dollar breakdown, and QuotaTracker quota buckets.
  - **Changes**: Responsive Git status/diff panel with narrow-pane General Diff Summary List (`+N -M`), Unified All-Diffs (`all`), and Single-File (`file`) views.
  - **Swarm**: Live read-only Swarm Board roster, state dots (`working`, `waiting`, `stopped`, `killed`), `@mention` highlighting, and message filters over `board.jsonl`.
  - **Terminal**: Interactive VT100/xterm emulator (`public/terminal_emulator.js`) backed by persistent `python3 lib/pty_helper.py` pseudo-terminals over `/ws/terminal`.
  - **Files**: Workspace & session artifact tree browser and read-only source previewer.
  - **Browser**: Loopback dev-server discovery (`/proc/net/tcp*`) and authenticated iframe proxy (`/api/proxy/:port/`).

## Architecture Overview

```mermaid
flowchart LR
  Browser["Browser SPA (public/*)"] -->|"HTTP/JSON + Cookies"| Server["Node 22 Server (server.js)"]
  Browser -->|"/ws/acp (events, cancel, perms)"| Server
  Browser -->|"/ws/terminal (VT100 I/O)"| Server

  Server -->|"JSON-RPC stdio"| Acp["agy acp --stdio (lib/acp_bridge.js)"]
  Server -->|"JSON lines + base64"| Pty["python3 lib/pty_helper.py (lib/terminal.js)"]
  Server -->|"Read-only fs.watch + poll"| Gemini["Antigravity Store (~/.gemini/antigravity-cli)"]
  Server -->|"HTTP Bearer API"| Quota["QuotaTracker (127.0.0.1:5001)"]
  Server -->|"Localhost proxy"| LocalSvc["Local Dev Servers (127.0.0.1:*)"]
```

For full module maps, storage boundaries, wire protocols, and frontend internals, see [ARCHITECTURE.md](ARCHITECTURE.md). For contributor and AI agent conventions, see [AGENTS.md](AGENTS.md).

## Requirements

- **Node.js `v22+`** (zero external `npm` dependencies; uses built-in `node:http`, `node:crypto`, `node:sqlite`, `node:test`)
- **Python `3.10+`** (stdlib `pty`, `termios`, `fcntl`, `select` only, for `lib/pty_helper.py`)
- **Official unmodified `agy` CLI** (`agy acp --stdio`)
- **Optional**: local QuotaTracker running on `http://127.0.0.1:5001`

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
| `AGYREMOTE_CONFIG_DIR` | `~/.config/agyremote` | Directory storing `config.json`, `auth.json`, `chat_meta.json`, and `chat_models.json` |
| `AGYREMOTE_GEMINI_ROOT` | `~/.gemini/antigravity-cli` | Root directory for Antigravity CLI state (read-only) |
| `AGYREMOTE_AGY_BIN` | resolved from `PATH` | Explicit path override for the `agy` executable |
| `QUOTATRACKER_PASSWORD` | `""` | Fallback Bearer token if not saved in Settings → ACP & Quota |
| `AGYREMOTE_SECURE_COOKIE` | unset | Set to `1` to force the `Secure` attribute on `agyremote_session` cookies |

## QuotaTracker Integration

AgyRemote reads model quota buckets and triggers manual **Sync `/quota`** strictly via QuotaTracker's HTTP API (`GET /api/live-quota?refresh=0` and `POST /api/live-quota/refresh`). If QuotaTracker authentication is enabled, open **Settings → ACP & Quota** and enter your QuotaTracker access password.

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
npm test
```
