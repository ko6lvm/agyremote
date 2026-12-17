# AgyRemote HTTP & WebSocket API Reference

Reference for all HTTP endpoints and WebSocket protocols implemented in [server.js](../server.js). Unless noted otherwise, endpoints require authentication via `agyremote_session` cookie, `Authorization: Bearer <token>`, or API key (`X-API-Key: agyk_...` or `Authorization: Bearer agyk_...`), and mutating `/api/*` requests enforce CSRF `Origin` checks. API keys cannot access `/api/auth/*` (`403`), and `run`-scoped keys are restricted to `/api/run`, `/api/runs*`, `/api/providers/:id/catalog`, `/api/nodes`, `/api/projects`, and owned `/api/permissions|questions/:id` (`403` elsewhere and on WS upgrades). Multi-node responses/routing require `X-AgyRemote-MultiNode: 1` (or `?nodes=1` on bootstrap/sessions/workspaces/WS upgrades).

---

## 1. HTTP Endpoints

### Auth, Sessions & Multi-Node Devices

| Endpoint | Auth | Behavior |
| --- | --- | --- |
| `GET /api/health` | Unauth | Liveness, ACP status, `server: { version, startedAt, pid }` |
| `GET /login`, `POST /api/login`, `POST /api/logout` | Unauth / Cookie | Login page & auth; `{ password, returnToken: true, deviceName }` returns 30-day Bearer `{ ok, usingDefaultPassword, token, sid, expiresAt, authType: "bearer" }` without setting a cookie |
| `POST /api/auth/refresh` | Cookie / Bearer | Extends active cookie (`7d`) or Bearer (`30d`) session and returns refreshed token/cookie |
| `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:sid` | Cookie / Bearer | List or revoke active sessions (closes both `acpClients` and `terminalClients` with `4401`) |
| `GET \| POST /api/auth/api-keys`, `DELETE /api/auth/api-keys/:id` | Cookie / Bearer (`403` for API keys) | List redacted API keys, mint one-time `agyk_<id>_<secret>` key (`{ name, scope: "run" \| "full", expiresInDays? }`), or revoke key (closes matching `/ws/acp` + `/ws/terminal` sockets with `4401`) |
| `POST /api/auth/password` | Cookie / Bearer | Rotates `scrypt` hash + `hmacSecret`, revokes other `/ws/acp` + `/ws/terminal` sockets (`4401`), refreshes caller session |
| `POST /api/nodes/pair` | Unauth (rate-limited) | Redeems single-use `10 min` pairing code via `nodeRateLimiter` → revocable `AgyNode` `<nodeId>.<secret>` credential; emits `node_status` `{ paired: true }` |
| `GET /api/nodes` | Auth | Returns `localNodeLabel` + paired spoke summaries (`hasInventory`, `sessionCount`, `capabilities`, `gitSha`, `updateStatus`, `customizationsStatus`, sanitized read-only `machineConfig`, online state) |
| `POST /api/nodes/pair-code` | Auth | Generates single-use `10 min` pairing code |
| `POST /api/nodes/sync-customizations` | Auth | Triggers manual Hub → Spoke `customizations_sync` (`lane1`) bundle push across unlocked spokes |
| `PATCH /api/nodes/:nodeId` | Auth | Updates node `label` or pushes `machineConfig` (`403` when spoke sets `--lock-machine-config`) |
| `POST /api/nodes/:nodeId/rotate` | Auth | Rotates spoke secret, closing `/ws/node` with `4401` |
| `DELETE /api/nodes/:nodeId[?preserveUsage=1]` | Auth | Revokes spoke (`4401` close + stream abort); `?preserveUsage=1` promotes spoke usage history to Hub SQLite via `promoteSpokeUsageToHub()` |
| `POST /api/nodes/:nodeId/update` | Auth | Hub-triggered `node_update_check` on `--auto-update` unlocked spokes |
| `POST /api/nodes/:nodeId/acp/restart` | Auth | Sends `node_acp_restart` to target spoke (`deferIfBusy: true` / `force`) |
| `POST /api/nodes/:nodeId/agy-update` | Auth | Triggers `node_agy_update` (`manual: true`, `{ forceRestart }`) on target spoke (`202` `{ ok, nodeId }`; `400` if spoke lacks `agyCliUpdate`, `403` on `--lock-machine-config`, `503` offline, `404` unknown) |
| `GET \| POST /api/acp/agy-update` | Auth | `GET` returns `{ ok, agyCliUpdate, acp }`; `POST` (`{ apply, forceRestart, wait }`) runs idle-safe local/spoke `agy update` check & ACP reload (`202` async or `200` when `wait: true`; `403` on `--lock-machine-config` spokes) |
| `POST /api/acp/restart` | Auth | Triggers idle-safe (`deferIfBusy: true`, or `force: true`) restart of `agy`, `opencode`, or `all` local Hub bridges |

### Bootstrap, Providers, Chat Lifecycle, Fork, Queue & Approvals

| Endpoint | Behavior |
| --- | --- |
| `GET /api/bootstrap` | Version, `server: { version, startedAt, pid }`, bind address, `acp`, `agyCliUpdate`, `providers`, cached `providerCatalogs`, auth status, public settings (`opencodeDetected`, `agyAutoUpdateIntervalHours`), workspaces, projects, `skillCommands`, merged `sessions` (sorted desc via `compareSessionsByUpdatedAtDesc()`), plus remote `sessions`/`projects`/`workspaces`/`localNodeLabel`/`nodes`/`nodeDefaults`/`skillCommandsByNode` with `X-AgyRemote-MultiNode: 1` or `?nodes=1` |
| `GET /api/providers/:id/catalog[?nodeId=]` | Returns cached or freshly probed `configOptions` & `capabilities` (`agy models` / temporary probe cleanup; forwards to spoke on `nodeId`) |
| `GET /api/sessions` | Refreshes merged `{ sessions, projects }` across providers + collapsed `ThreadStore` roots (and spokes when `X-AgyRemote-MultiNode: 1` / `?nodes=1`) |
| `POST /api/sessions` | Creates ACP session (`provider`, `cwd`, optional strict SQL `projectId` → `400` if unknown/hidden/wrong-node, `additionalDirectories`, `model`, `effort`, `mode`, `modelState`, or forwarded to `body.nodeId`). Spawns folderless SQL projects in `homeDir` (`"~"` on spokes) without leaking `~`/`defaultCwd`, unconditionally pins `chat_overrides.projectOverrideId` on both local and spoke creates when `projectId` is given, broadcasts `projects_updated`, and records OpenCode recents |
| `DELETE /api/sessions/:id[?nodeId=]` | Deletes single-provider session when `sessionCapabilities.delete` is supported (`opencode`), forwards to spoke + cache cleanup, rejects mixed stitched threads (`400`), prunes `ChatMetaStore` / `ThreadStore` (`deleteFork()`) |
| `PATCH /api/sessions/:id/meta[?nodeId=]` | Updates `customTitle`, `archived`, and/or explicit `projectId` (`null` clears; validated via `resolveSqlProjectForNode()`, preserves real `cwd` on moved chats) in Hub `ChatMetaStore`/`StateStore` (works offline), clears title watches and cancels/closes active local or online-spoke ACP thread sessions (`closeSession(..., { cancelIfBusy: true })`, offline-safe) when `archived: true`, and broadcasts `session_meta_updated` + `projects_updated` |
| `POST /api/sessions/:id/handoff/preview` | Builds `compact` / `balanced` / `deep` cross-backend handoff brief + token/cost estimates (`503` if target provider disabled on host) |
| `GET /api/sessions/:id/history` | Resolves segment & `proj.cwd` (`resolveSessionProject()`), adds `durationMs`/`turnMetrics`, prepends `fork:*` + `fork_banner` (`prependForkHistoryIfAny()`), interleaves `provider_switch` banners (`segmentPrefix`); forwards online spoke or serves `offline_cache` (`hasMore: false`, `offline: true`) |
| `GET /api/sessions/:id/swarm` | Returns parsed swarm roster, counts, and messages (spoke-forwarded or offline fallback) |
| `POST /api/sessions/:id/{resume,load,config,model-state,prompt,cancel,close,fork}` | Provider/node-routed control (`503` `{ offline: true, nodeId }` when spoke offline; `resolveActionCwd()` spawns folderless/unassigned in `homeDir`/`"~"`; `close` accepts optional `{ cancelIfBusy: true }` to abort busy turns & interactions before `session/close`; `prompt` accepts `16 MiB` JSON incl. `<= 6 MiB` `attachments`, optional `permissionPolicy`, `pendingSwitch` with `503` guard & `segmentPrefix`, lazy `<agyremote_handoff>` consumption; `fork` runs native `session/fork` or synthetic seeded fork preserving parent project metadata & pinning `chat_overrides.projectOverrideId` across both local and spoke forks) |
| `POST /api/run` | Programmatic turn execution locally or on an online spoke (`nodeId`). Requires explicit `permissions` (`"deny" \| "allowlist" \| "allow" \| "ask"`; optional `questions` `"deny" \| "ask"` defaulting to `"ask"` when `permissions === "ask"` else `"deny"`). Supports blocking JSON (`200` / `409` / `502` / `504`, `res.on("close")` cancels), SSE (`stream: true` or `Accept: text/event-stream`, emitting `start`, `delta`, `tool`, `permission`, `question`, `permission_request`, `question_request`, `done`, `error`, `: ping`), or `async: true` (`202`). Accepts `folder` (auto-creates/reuses folderless SQL project while keeping real `cwd`) or `projectId`, `sessionId` reuse, `keepSession` (default `Boolean(sessionId)`), `archive` (default `!keepSession`), and `timeoutMs` (`1_000..1_800_000`, default `300_000`). Closes & auto-archives fresh one-shot runs while suppressing `?mode=notifications` `turn_done`/`turn_error` pushes |
| `GET /api/runs`, `GET /api/runs/:runId`, `POST /api/runs/:runId/cancel`, `POST /api/runs/:runId/{permissions,questions}/:requestId` | List, inspect, cancel, or resolve pending interactions for programmatic runs (scoped per `ownerKeyId` for `run`-scoped API keys) |
| `POST /api/sessions/:id/queue/:itemId/send`, `DELETE /api/sessions/:id/queue[:itemId]` | Send-now, remove item, or clear busy queue (spoke-forwarded) |
| `POST /api/permissions/:requestId`, `POST /api/questions/:requestId` | Dispatches approvals/elicitations across providers or via `node:<nodeId>:<innerId>` + `?nodeId=` / `body.nodeId` fallback |

### Projects, Directory Browsing, Storage & Inspector Workspaces

| Endpoint | Behavior |
| --- | --- |
| `GET\|POST /api/projects`, `POST /api/projects/merge`, `PATCH\|DELETE /api/projects/:id` | SQLite explicit project CRUD (`mode: "existing"` / `"create"` / `"folderless"`: allows multiple distinct named projects to share a folder while deduplicating same-name+path and folderless name matches and restoring lone hidden projects, rename, live same-device or retired cross-device merge, non-destructive hide + optional ledger-checked cleanup) + broadcasts `projects_updated` |
| `GET /api/fs/browse[?path=&nodeId=]` | Home-contained directory listing (excluding `~/.gemini`, flagging `hasGit`) locally or on spoke |
| `GET /api/storage/stats[?nodeId=]`, `POST /api/storage/cleanup`, `POST /api/storage/compact` | Disk footprint stats, symlink-safe / ledger-verified cleanup preview & run (Hub verifies `getUsageManifest()` before forwarding live spoke cleanup), and `agy conversations compact` |
| `GET /api/workspaces`, `POST /api/workspaces` | Lists SQL-registered & active workspaces (no `~/Projects` auto-scan, `/tmp` excluded), creates directory on disk, registers in `StateStore`, broadcasts `projects_updated` |
| `GET /api/workspace/environment` | Runtime, `Server`, `Project`, `Workspace` (`None` if folderless/unassigned), `Forked from`, `Git branch`, `Sandbox`/`Session cost`, `Tier`, `Permissions`, context breakdown, `loaded` rules/MCPs/skills/plugins/artifacts, `skillCommands`, all-turn `usageSummary`; remote requests enrich Hub `projectOverrideId` |
| `GET /api/workspace/changes` | Git branch, summary, per-file diffs (empty `{ isGitRepo: false, noWorkspace: true, files: [] }` for empty `?cwd=`) |
| `GET /api/workspace/tree` | Depth-limited workspace tree + `.system_generated` session artifacts (`kind: "image"` on images; artifacts-only when empty `?cwd=`) |
| `GET /api/workspace/file` | Reads workspace file, `brainDir` artifact, or authenticated external file (`source: "external"`, `external: true`, contracted path); raster images return `binary: true`, `.svg` UTF-8 text; relative workspace paths return `404` when `?cwd=` empty |
| `GET /api/workspace/raw` | Serves raw images (`IMAGE_MIME_BY_EXT`, `MAX_RAW_IMAGE_BYTES = 20 MiB`, `415`/`413`/`403`, `Cache-Control: no-store`, `nosniff`, and `Content-Security-Policy: default-src 'none'; sandbox` on SVGs); default/Markdown loads strictly contained, `source=external` explicitly tagged |

### Usage Analytics, Live Quota & Settings

| Endpoint | Behavior |
| --- | --- |
| `GET /api/quota?refresh=0\|1`, `POST /api/quota/sync` | Cached/passive `statusline_quota.json` + spoke slots + `agy usage --json` (`/quota` fallback), calibrated via `queryWindowSummary()` at `device = "all"` (`calibrationPartial`, `staleNodes`, `.raw` buckets) |
| `GET /api/usage/overview[?group=&device=]` | Rolling windows (`30m`, `1h`, `5h`, `24h`, `7d`) pre-filtered by `device` (`all \| local \| <nodeId>`) |
| `GET /api/usage[?since=&until=&group=&pool=&device=&project=&q=&sort=&dir=]` | Window KPIs, per-chat rows, model breakdown, burn histogram, `nodes` sync/spend, projects, rate cards |
| `GET /api/usage/chats/:cid[?device=]` | Window vs all-time chat drill-down & newest-first step timeline (`<= 400` steps) |
| `GET /api/usage/export?format=csv\|json&device=...` | Formula-safe RFC-4180 CSV or full JSON report |
| `GET\|PUT\|POST /api/usage/config` | Read/update `pricing_mode`, fallback caps, `collapsed_projects`, `collapsed_nicknames` in `config.json` |
| `POST /api/usage/snapshot`, `DELETE /api/usage/ledger` | Commit scanned transcripts/logs to `state.sqlite`, or (`confirm: true`) purge deleted-on-disk ledger rows (never live chats) |
| `GET\|PUT /api/settings`, `POST /api/settings/reset` | Read/update/reset AgyRemote settings (returns `agyCliUpdate` and syncs `agyCliUpdater.syncSchedule()`; `--lock-machine-config` spokes strip `agyAutoUpdateIntervalHours`), optional `syncCliSettingsFile()` when `cliToolPermission` is set (`deferIfBusy: true` ACP reload), broadcast `SHARED_SETTINGS_KEYS` (`settings_sync`, incl. `agyAutoUpdateIntervalHours`) to unlocked spokes |

### Per-Device Self-Managed MCPs & Local OAuth Gateway

| Endpoint | Behavior |
| --- | --- |
| `GET /api/mcp[?nodeId=]`, `GET /api/mcp/discover[?nodeId=]` | Returns target device's redacted MCP snapshot (`gatewayEnabled`, `servers` with OAuth state, `signInRequired`, and `nativeShadow`, `projectOverrides`, `locked`) or read-only native config scan (`discoverNativeMcpServers()`, tagging primary `mcp_config.json` with `canToggleNative: true`); forwards to online spoke (`400` if spoke lacks `mcpManagement`) |
| `PUT /api/mcp/settings[?nodeId=]` | Toggle local `/mcp/up/<name>` OAuth gateway (`gatewayEnabled`) and call `mcpGateway.policyChanged()`; `403` on `--lock-machine-config` |
| `POST\|PUT\|DELETE /api/mcp/servers/:name[?nodeId=]` | Create (`201`, `409` on duplicate; optional `disableNative: { provider: "agy", name }` runs `agy mcp disable` cleanly without failing the save and returns `nativeAction`), update/rename (`renameFrom`), or delete per-device stdio/HTTP server (`0600` in `mcp_servers.json`/`mcp_secrets.json`), revoking active gateway streams and returning updated `state` + `discovered` (`403` if locked) |
| `PATCH /api/mcp/servers/:name/enabled[?nodeId=]` | Toggle global enablement and abort/rotate affected gateway streams (`403` if locked) |
| `PATCH /api/mcp/native/:name[?nodeId=]` | Enable or disable a native user Antigravity MCP server (`{ provider: "agy", enabled }`) via `agy mcp enable\|disable <name>`, invalidating gateway policy and returning `{ ok, native, state, discovered }` (`400` non-`agy`/bad name, `404` unknown native entry, `403` if locked, `502` on CLI failure) |
| `PUT /api/mcp/projects/:projectKey/servers/:name[?nodeId=]` | Set or reset (`enabled: null`) per-project override for `projectKey` (`403` if locked) |
| `GET /api/mcp/servers/:name/oauth/status[?probe=1&nodeId=]`, `POST .../oauth/{start,complete,sign-out}[?nodeId=]` | Inspect OAuth/DCR discovery status, start PKCE `S256` sign-in (`state` registered on Hub for spoke relay), complete code exchange (token stored strictly on target device), or clear tokens (`403` mutations if locked) |
| `POST\|GET\|DELETE /mcp/up/:name` | Loopback streaming MCP proxy (mounted pre-auth/CSRF): rejects any `Origin` (`403`), requires session ephemeral `Authorization: Bearer` (`401`, `24h` dual TTL), validates `mcp-session-id` & live config (`404`), blocks `3xx` redirects (`502`), refreshes expired upstream OAuth tokens transparently, streams SSE verbatim, and emits `mcp_sign_in_required` on non-handshake `401` |
| `GET /mcp/oauth/callback` | Hub-hosted OAuth callback page: completes local flows or relays `code`/`state`/`callbackUrl` over `/ws/node` to the initiating spoke (`401` unauth page offers manual copy-URL fallback; strict CSP `postMessage` auto-closes opener popup) |

---

## 2. WebSocket & Static Asset Protocols

- **Static Assets (`servePublicFile()`)**: Serves `public/*` with `Cache-Control: no-cache`, SHA-1 `ETag` + `304 Not Modified` revalidation (`If-None-Match`), `Vary: Accept-Encoding`, `X-Content-Type-Options: nosniff`, and cached `gzip` (`> 1,024 B`, invalidated by `mtimeMs`/`ctimeMs`/`size`). Large JSON endpoints (`/api/bootstrap`, `/api/sessions*`, `/api/usage*`, `/api/quota*`, `/api/nodes`, `/api/auth/sessions`, `/api/workspace/{environment,changes,tree,file}`, `/api/workspaces`, `/api/projects`) compress via `gzip` (`> 4,096 B`) when accepted.

### `/ws/acp[?nodes=1&deltas=1&mode=notifications]`

- **Auth & Modes**: Cookie (`agyremote_session`), `Authorization: Bearer <token>`, `full`-scoped API key (`403` for `run`-scoped keys), or internal `X-Spoke-Internal` (spoke adds `subscribe_add`/`subscribe_remove`). `closeClientsForSession()` closes with `4401` on revocation/rotation.
  - `?mode=notifications` (Android `BackgroundAcpWatcher`): Sends minimal `acp_status` (`{ type: "acp_status", mode: "notifications", status: { connected } }`, no `providerCatalogs`), ignores `subscribe`, and delivers **only** stripped `permission_request`, `permission_resolved`, `question_request`, `question_resolved`, `turn_done`, and `turn_error` payloads (`buildNotificationOnlyEvent()`, zero `tailMessage`/`tailPatch`/`reconciledMessages`/`liveChecklist` and zero `session_update`/`disk_update`/`projects_updated`/`node_status`/`agy_cli_update_status` frames; suppresses `turn_done`/`turn_error` for silent headless `archive: true` `/api/run` sessions).
  - `?deltas=1` (Web SPA, or `{ type: "set_options", deltas: true }` from `SpokeAgent`): Sends incremental `tailPatch` (`set_block` / `append_text`) on subscribed streaming `session_update` (`thinking`/`prose`/`tool`) without `tailMessage`, drops `tailMessage` on `usage`/`session_info`/`commands_list`/`config`, converges with full `tailMessage` on `turn_done`/`turn_error`/`messagesReconciled`/`disk_sync`/`compaction`, and sends per-client SHA-1 message-diffed `disk_update` pages (`buildDiffedDiskUpdateForClient()`, suppressing unchanged no-ops).
  - **Session-Scoped Tiering**: Unsubscribed Hub UI clients receive only lightweight metadata (`buildUnsubscribedMetadataEvent()` — `user_message` without `tailMessage`, `session_info`, busy-flip `status`, stripped `turn_done`/`turn_error`, and lifecycle/approval events) and zero streaming `thinking`/`prose`/`tool`/`disk_update`/`swarm_update` payloads.
- **Client → Server**: `{ type: "subscribe", sessionId, cwd, provider, nodeId }`, `{ type: "set_options", deltas }`, `{ type: "subscribe_add" | "subscribe_remove", ... }` (spoke internal), `{ type: "cancel", sessionId, provider, nodeId }`, `{ type: "permission", requestId, optionId, cancelled }`.
- **Server → Client**: `acp_status` (`status`, `agyCliUpdate`, `providers`, `providerCatalogs`, `server: { version, startedAt, pid }`), `agy_cli_update_status` (`agyCliUpdate`, excluded from `?mode=notifications`), `mcp_sign_in_required` (`sessionId`, `provider`, `serverName`, excluded from `?mode=notifications`), `node_status` (`capabilities`, `agyCliUpdateStatus`, independent of `acp_status`), `inventory_updated`, `projects_updated`, `customizations_sync_status`, `session_update` (`tailPatch` or `tailMessage`, `swarmTool: true`, `segmentPrefix`), `turn_done`, `turn_error`, `turn_cancelling`, `queue_updated`, `permission_request`, `permission_resolved`, `permission_auto_approved`, `question_request` (optionally carrying `toolName` and `<= 8 KiB` `toolArgsText` on tool-linked elicitations), `question_resolved`, `session_detached`, `session_deleted`, `thread_switched`, `thread_updated`, `disk_update` (resolved project metadata, `durationMs`, `segmentPrefix`), `swarm_update` (root `threadId`), `session_meta_updated` (`projectUpdated`, `busyStartedAt`).

### `/ws/terminal?cwd=...&cols=...&rows=...[&nodes=1&nodeId=...]`

- **Client → Server**: `input`, `resize`, `signal`, `clear`, `restart`.
- **Server → Client**: `ready` (`cwd`, `cols`, `rows`, `scrollback`, `exited`, `exitCode`, `backend`), `output` (UTF-8), `exit`, `error` (`{ code, error }`).
- **Close Codes**: `4401` (auth/session revoked), `4403` (`--no-terminal` or spoke `< 0.3.33` lacks `terminalMux`), `4404` (unknown `nodeId`), `4429` (`MAX_TERMINALS = 8` exceeded), `4500` (startup/runtime failure), `4502` (tunnel replaced), `4503` (spoke offline), `4504` (`10_000 ms` `term_open` timeout). Reason strings truncated to `<= 123` UTF-8 bytes in `lib/ws.js`/`lib/ws_client.js`.

### `/ws/node` (Hub ↔ Spoke Tunnel)

- Authenticated strictly with `Authorization: AgyNode <nodeId>.<secret>` **before** user `auth.verifyRequest()`.
- Carries JSON control/events + 5-byte binary chunks over 3-lane `PriorityWsSender` (`node_hello`, `hub_welcome` [incl. `hubCapabilities: { tailPatch: true }`, `latestAgyVersion`], `node_status_update` [incl. `agyCliUpdateStatus`], `node_update_check`, `node_acp_restart`, `node_agy_update`, `customizations_sync`, `inventory_update`, `transcript_cache_push`, `node_event`, `node_subscribe`, `settings_sync`, `machine_config_update`, `term_*` + `TUNNEL_BIN_TERM_OUT = 3`, `http_req_*`/`http_res_*`/`http_abort` + binary chunks, `usage_sync`, `quota_push`). Full protocol invariants in [FEDERATION.md](FEDERATION.md).
