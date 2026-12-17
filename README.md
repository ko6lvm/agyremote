  <p align="center">
  <a href="https://github.com/ko6lvm/agyremote">
    <img src="./desktop/assets/icon.png" width="80" height="80" alt="AgyRemote logo" />
  </a>
</p>

<h1 align="center">AgyRemote</h1>

<p align="center">Yet another ACP client for Antigravity and OpenCode.</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#desktop-app">Desktop</a> ·
  <a href="#android">Android</a> ·
  <a href="#pair-another-machine">Multi-device</a> ·
  <a href="#documentation">Docs</a>
</p>

<!-- Optional hero screenshot, matching t3code's layout:
<p align="center">
  <img src="./.github/readme/hero.webp" width="100%" alt="AgyRemote desktop workspace with a live Antigravity thread, Workspace Inspector, and Android client" />
</p>
-->

AgyRemote runs `agy acp` (and optionally `opencode acp`) on your machines and puts them behind one fast interface. Start a conversation at your computer, switch models or providers mid-conversation, and approve the next step from your laptop or phone.

It is built around Google Antigravity CLI, with support for OpenCode and handoffs between them. Pair your macOS, Windows, and Linux machines to one always-on Hub and control all of them from one place.

## What you get

- **Your choice of ACP servers.** AgyRemote by default drives the `agy` and `opencode` [ACP](https://agentcommunicationprotocol.dev/introduction/welcome) servers, and can be easily customized to use any harness that supports ACP.
- **Cross-harness functionality.** Switch between `agy` and `opencode` (and with customization, any harness of your choice).
- **Web, desktop, and Android.** One host server, and every client stays in sync. Use the web app in any browser, the sandboxed Electron app (macOS, Windows, Linux), or the Android WebView shell app.
- **Remote and multi-device ready.** Run the main server over SSH, Tailscale, or Cloudflare Tunnel, then pair laptops and workstations outbound as spokes. Cached threads stay readable and organizable even when a machine is asleep.
- **Built-in workspace inspector.** Review git diffs, browse workspace files and artifacts, open pooled PTY/ConPTY terminals on any host, and watch live Swarm boards and mention graphs right beside your chat.
- **Programmatic automation API.** Mint scoped revocable API keys in **Settings → Security** and trigger one-shot or streaming agent runs via `POST /api/run` (blocking JSON, SSE, or async jobs) with explicit per-run permissions, folder routing, and automatic close/archive cleanup.
- **Honest usage and quota tracking for Antigravity.** Inspect per-step token spend, safety monitor burn, and live `agy usage` quotas across every paired machine in SQLite—history survives deleted chats and revoked spokes.
- **Zero dependencies on the server.** The Hub, Spoke daemon, and Web UI run on plain Node.js 22+, Python 3 stdlib PTY helpers, and vanilla HTML/CSS/ESM. No `node_modules` and no build step in the root package.

## Quick start

### Requirements

- **Node.js 22+** (uses built-in `node:http`, `node:crypto`, `node:sqlite`, `node:test`)
- **Python 3.10+** (for POSIX PTYs; Windows also supports ConPTY via Python/PowerShell or pipe fallback)
- **Antigravity CLI (`agy`)** signed in and available on `PATH` (optional: **`opencode`** for OpenCode ACP)

### Run the Hub

Clone the repository, set an access password, and start the server:

~~~bash
git clone https://github.com/ko6lvm/agyremote.git
cd agyremote
node server.js --set-password
npm start
~~~

Open `http://127.0.0.1:5003`.

By default, AgyRemote binds to `127.0.0.1:5003` only. To reach it from another device, put it behind an SSH tunnel, Tailscale Serve, or Cloudflare Tunnel:

~~~bash
ssh -L 5003:127.0.0.1:5003 <host>
# or
tailscale serve --bg http://127.0.0.1:5003
~~~

### Pair another machine

Open **Settings - Devices** in the Hub, click **Add device**, and generate a single-use 10-minute pairing code. On your macOS, Windows, or Linux machine, run:

~~~bash
AGYREMOTE_PAIR_CODE="agy_pair_..." node server.js --spoke --hub "https://your-hub.example" --label "Mac"
~~~

After pairing, `node server.js --spoke` reconnects automatically using `~/.config/agyremote/spoke.json`. To run it in the background (LaunchAgent, Windows Task Scheduler, or `systemd --user`):

~~~bash
node server.js --install-autostart
~~~

### Desktop app

Standalone sandboxed Electron clients (`v0.5.3`) live in [`desktop/`](./desktop), support self-updates from your own HTTPS link or Cloudflare R2 bucket (`stable` & `beta` channels, SHA-256 verified, with a static download page), and are built in CI for macOS, Windows, and Linux:

| Platform       | Output                    | Build from source                            |
| -------------- | ------------------------- | -------------------------------------------- |
| macOS (arm64)  | `.dmg`                    | `cd desktop && npm ci && npm run dist:mac`   |
| Windows (x64)  | NSIS installer / portable | `cd desktop && npm ci && npm run dist:win`   |
| Linux (x64)    | `.AppImage` / `.deb`      | `cd desktop && npm ci && npm run dist:linux` |

### Android

The thin Android WebView client (`v0.6.6`, Android 8.0+ / API 26+) lives in [`native/`](./native). It renders the live Web UI inside an edge-to-edge `WebView` with zoom/overscroll locked, `AndroidKeyStore` host encryption, Biometric App Lock (configured under **Settings → Security**), native haptic feedback (`Off | Standard | Full` in **Settings → General**, including drawer detents and streaming micro-ticks), always-on `AcpForegroundService` background approval notifications (`mode=notifications` with WebView socket suspension and inline **Allow / Deny** buttons), Android Share Sheet intake, and Predictive Back integration. Build it with JDK 21 and Android SDK API 36, or install builds from CI / Firebase App Distribution, then point it at your Hub URL.

## Documentation

- [Overview, CLI flags & operations](./docs/OVERVIEW_AND_OPS.md)
- [Architecture & security invariants](./docs/ARCHITECTURE.md)
- [HTTP & WebSocket protocols](./docs/API_AND_PROTOCOLS.md)
- [Multi-device Hub/Spoke federation](./docs/FEDERATION.md)
- [Usage, quota & storage retention](./docs/USAGE_QUOTA_AND_STORAGE.md)
- [Web UI guide](./docs/WEB_UI.md)
- [Electron desktop & native Android clients](./docs/NATIVE_AND_DESKTOP.md)
- [Testing & verification](./docs/TESTING.md)

## Development

~~~bash
# Backend + Web SPA tests (zero external dependencies)
npm test

# Electron desktop checks & tests
cd desktop && npm run check && npm test

# Android Core pure-JVM unit tests (no Android SDK required)
cd native && ./gradlew -PenableAndroid=false :core:test
~~~

See [AGENTS.md](./AGENTS.md) for repository invariants and [docs/TESTING.md](./docs/TESTING.md) for more.

## License

Licensed under the [GNU Affero General Public License v3.0](./LICENSE) (`AGPL-3.0-or-later`).
