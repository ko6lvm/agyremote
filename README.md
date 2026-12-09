# AgyRemote
yet another multi-ACP client centered around Antigravity ACP.

## Features

### Chat, Multi-ACP & Agent Control
- **Multi-ACP backends & mid-chat handoff**: Runs `agy acp --stdio` as primary and optionally co-manages `opencode acp`, with per-host backend switching inside a single unified thread (`Compact` / `Balanced` / `Deep` handoff briefs) and provider filters (`All` / `Agy` / `OpenCode`).
- **Orchestrator presets, models & modes**: Surfaces live `agy acp` config options and cached `agy models` catalogs across Orchestrator presets (`Neon`, `Carbon`, `Argon`), Gemini, and Third-Party models, with effort tiers (`Low` / `Medium` / `High` / `Extra`) and `Default`, `Accept edits`, `Plan`, and `Turbo` modes (auto-approving routine tools while blocking plan reviews and Plan-mode workspace writes).
- **Streaming chat, queueing & forking**: Real-time streaming with live elapsed time, TTFT, per-turn token counts, and single-step tok/s; FIFO prompt queue while busy (`send-now`, remove, clear); per-chat draft persistence across reloads; and `/fork` conversation branching.
- **Interactive approvals & elicitations**: Inline tool permission prompts (with shell-metacharacter-safe command allowlists) and `ask_question` single/multi-select + freeform inputs.
- **Attachments, skills & rich rendering**: Multi-file uploads up to `6 MiB` (picker, drag-and-drop, clipboard paste), dynamic `/` `SKILL.md` discovery (`workspace > global > plugin`), pure-DOM GFM Markdown, sandboxed image/SVG embeds, native LaTeX-to-MathML Core rendering, Plan/Execution mode banners, and Turn Plan checklists.

### 5-Tab Workspace Inspector
- **Environment**: ACP/server status, active model/sandbox/policy, read-only Global & Workspace rules, MCPs/skills/artifacts, context-window breakdown, turn spend summary, and live `agy usage` quota bars.
- **Changes**: Git diff summary (`+N -M`), unified all-diffs view, and single-file diff viewer.
- **Swarm**: Live read-only `Board | Graph` viewer (`Alt+S`) over `swarm.json` / `members.json` / `board.jsonl` with collapsible roster, Markdown post cards, mention graph, and chronological playback scrubber.
- **Terminal**: Pooled interactive VT100/xterm terminals (up to 8 per host, 30-minute idle reap) via POSIX PTY, Windows ConPTY (Python/PowerShell), or pipe fallback — multiplexed to remote spokes.
- **Files**: Workspace-first file tree + session `artifacts/`, inline raster/SVG previews (Preview/Raw toggle), and authenticated external file reading.

### Multi-Device Hub/Spoke Federation
- **Outbound spoke mesh**: Pair macOS, Windows, and Linux machines (`--spoke`) outbound over `/ws/node` to one always-on Hub (works behind SSH tunnels, Tailscale Serve, or Cloudflare Tunnel + Cloudflare Access) using single-use 10-minute pairing codes and per-node HMAC-SHA256 `AgyNode` auth.
- **3-lane multiplexed tunnel & offline cache**: Prioritizes terminal I/O and control frames alongside tunneled HTTP, and caches recent spoke transcripts (`40` sessions × `20` messages) in SQLite so chats remain readable, renameable, and organizable when a spoke is offline.
- **Autostart, opt-in updates & customization sync**: Cross-platform background service setup (`--install-autostart` for macOS LaunchAgent, Windows Task Scheduler, Linux `systemd --user`), opt-in Hub-triggered fast-forward spoke updates (`--auto-update` with `node --check` rollback), and opt-in one-way sync of `~/.gemini/config/{GEMINI.md,rules/*.md,skills/**}` — all lockable per machine via `--lock-machine-config`.

### Usage Analytics, Safety Monitors & Storage Retention
- **Built-in Usage & Quota analytics**: Step-level token and cost tracking directly from Antigravity transcripts with cross-device/fork deduplication, rolling and custom date windows, Burn Timeline (`Chart | Table`), Per-Chat & Models breakdowns, Step Timeline inspection, and `CSV` / `JSON` / `curl` export.
- **Live quota calibration & Safety Monitors**: Polls `agy usage --json` (fallback `agy -p /quota`) for Gemini and Claude/3P quota hero cards with implied caps and rollover detection, plus a dedicated **Safety Monitors Burn** breakdown (Stage 2 `sir_flash_lite` and Stage 3 `severe_internal_risks_agy` / `gemini-4-hydrogen-sonar`).
- **SQLite projects & safe retention**: WAL SQLite (`state.sqlite`) registry supporting workspace folders and folderless projects (`general`), rename/merge/move/non-destructive remove, durable tombstones so spend history survives chat deletion or spoke revocation, symlink-safe scratch pruning, ledger-guarded cleanup (`agy conversations clean --yes` / OpenCode `session/delete`), auto-archive, and `agy conversations compact`.

### Clients, Architecture & Security
- **Zero-dependency core**: Node.js 22+ ESM HTTP/RFC 6455 WebSocket server, Python 3 stdlib PTY / Windows ConPTY helpers, and vanilla HTML/CSS/ESM Web SPA — zero external `npm` dependencies in the root package.
- **Web SPA**: Responsive desktop/mobile UI, fuzzy `Cmd/Ctrl+K` Command Palette, `Cmd/Ctrl+,` Settings modal, resizable panes, light/dark/system themes, and per-device Accent & Background presets or custom `#RRGGBB` colors.
- **Electron Desktop (`desktop/`)**: Sandboxed wrapper for macOS (arm64 DMG, integrated inset titlebar), Windows (NSIS/portable, theme-synced Window Controls Overlay), and Linux (AppImage/deb) with OS `safeStorage` host profiles.
- **Native Android (`native/`)**: Kotlin / Compose Multiplatform client with `AndroidKeyStore` AES-256-GCM storage, biometric unlock, foreground service keep-alive, notification `Allow`/`Deny` actions, Android Share intake, predictive Back, Canvas LaTeX math, 5-tab Inspector, and Usage & Quota views.
- **Read-only & loopback-safe by default**: Binds `127.0.0.1:5003`, uses `scrypt` passwords, HMAC-SHA256 cookies/Bearer tokens, rate limiting, and CSRF `Origin` checks; keeps `~/.gemini/*` strictly read-only unless opt-in CLI permission or customization sync is enabled, storing all AgyRemote state atomically (`0600`) under `~/.config/agyremote/`.
