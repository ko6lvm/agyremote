# AgyRemote

Local Claude-inspired web workspace and `agy acp` bridge for Google Antigravity CLI, styled with Google Sans & Google Sans Code.

## Requirements

- Node.js `v22+` (zero external `npm` dependencies)
- Python `3.10+` (used only for the stdlib workspace PTY helper)
- Official unmodified `agy` CLI (`agy acp --stdio`)
- Optional: local QuotaTracker running on `http://127.0.0.1:5001`

## Quick Start

```bash
# Set a dedicated access password before exposing beyond localhost (optional interactive/stdin prompt)
node server.js --set-password

# Start the server (default bind: http://127.0.0.1:5003, bootstrap password if unset: "admin")
npm start
```

Environment overrides:
- `HOST` (default `127.0.0.1`)
- `PORT` (default `5003`)
- `AGYREMOTE_PASSWORD` (fallback password when `~/.config/agyremote/auth.json` has no rotated hash)
- `AGYREMOTE_CONFIG_DIR` (default `~/.config/agyremote`)
- `QUOTATRACKER_PASSWORD` (fallback Bearer token if not entered in Settings → ACP & Quota)
- `AGYREMOTE_SECURE_COOKIE=1` (always mark session cookies `Secure`)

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
