# AgyRemote Backend Architecture, Storage & Security

AgyRemote is a zero-dependency Node.js 22 ESM HTTP + RFC 6455 WebSocket server ([server.js](../server.js)), Multi-ACP orchestrator (`agy acp --stdio` + optional `opencode acp`), SQLite project/usage ledger ([lib/state_store.js](../lib/state_store.js)), optional outbound Hub/Spoke multi-device mesh ([FEDERATION.md](FEDERATION.md)), Web SPA ([WEB_UI.md](WEB_UI.md)), Electron Desktop shell (`desktop/`), and thin Android WebView shell (`native/`).

---

## 1. Runtime Process Topology

```mermaid
flowchart TB
  subgraph Client["Web, Desktop & Android Clients"]
    UI["public/index.html + app.js + usage_ui.js + math_renderer.js"]
    TermUI["TerminalView / TerminalBuffer (public/terminal_emulator.js)"]
    ElectronDesktop["desktop/ (Electron 45 Shell loading live Web SPA)"]
    AndroidShell["native/ (Android WebView Shell + Background AcpForegroundService)"]
  end

  subgraph Spokes["Optional Remote Spokes (node server.js --spoke)"]
    SpokeAgent["SpokeAgent + WsClient (lib/spoke_agent.js + lib/ws_client.js)"]
    SpokeLoop["Ephemeral 127.0.0.1:0 Internal Server (X-Spoke-Internal)"]
    SpokeAgent -->|"Loopback HTTP + /ws/acp extraSubs"| SpokeLoop
  end

  subgraph NodeProc["server.js (HTTP + RFC 6455 WS Hub, default 127.0.0.1:5003)"]
    HTTP["HTTP Router + Static Server (gzip + ETag / no-cache)"]
    WSACP["/ws/acp Tiered Fan-out (?nodes=1&deltas=1 / mode=notifications)"]
    WSTerm["/ws/terminal Multiplexer"]
    WSNode["/ws/node Spoke Federation (AgyNode + PriorityWsSender)"]
    NodeReg["NodeRegistry + CompositeUsageStore + Tunnel"]
    Watchers["TranscriptWatcher + SwarmWatcher + GlobalCustomizationsWatcher"]
  end

  subgraph Children["Managed Child Processes"]
    Agy["agy acp --stdio [--dangerously-skip-permissions] [--disable-telemetry]"]
    OpenCode["opencode acp (optional secondary provider)"]
    AgyQuota["agy usage --json (fallback: agy -p /quota)"]
    PtyPy["PTY / Windows ConPTY / Pipe Shell (max 8, 30m idle reap)"]
  end

  subgraph Disk["Disk & Local Services"]
    Cfg["~/.config/agyremote/* (rw, 0600)"]
    Gemini["~/.gemini/antigravity-cli/* + ~/.gemini/config/projects/*.json (ro*)"]
    QTCfg["~/.config/quotatracker/* (ro passive/seed only)"]
  end

  UI <-->|"/api/* (Cookies, X-AgyRemote-MultiNode: 1)"| HTTP
  UI <-->|"/ws/acp"| WSACP
  TermUI <-->|"/ws/terminal"| WSTerm
  SpokeAgent <-->|"Outbound wss://<hub>/ws/node (AgyNode)"| WSNode
  WSNode <--> NodeReg
  HTTP <--> NodeReg

  ElectronDesktop -->|"Loads live Web SPA + Origin-Scoped Headers"| HTTP
  SharedKmp <-->|"/api/* + /api/auth/refresh (Bearer)"| HTTP
  SharedKmp <-->|"/ws/acp (Bearer)"| WSACP
  SharedKmp <-->|"/ws/terminal (Bearer)"| WSTerm
  AndroidApp --> SharedKmp

  HTTP --> Cfg
  HTTP --> QTCfg
  HTTP --> Gemini
  HTTP --> AgyQuota
  WSACP <--> Reg["ProviderRegistry (lib/provider_registry.js)"]
  Reg <--> Acp["AcpBridge 'agy' (lib/acp_bridge.js)"]
  Reg <--> Oc["AcpBridge 'opencode' (lib/acp_bridge.js)"]
  Acp <-->|"JSON-RPC 2.0 NDJSON"| Agy
  Oc <-->|"JSON-RPC 2.0 NDJSON"| OpenCode
  Watchers -->|"fs.watch + 2.5s poll"| Gemini
  WSTerm <--> TermMgr["TerminalManager (lib/terminal.js)"]
  TermMgr <-->|"JSON lines (base64 output)"| PtyPy
```

- **HTTP & WebSocket Server ([server.js](../server.js))**: Single `node:http` server (`127.0.0.1:5003` default). Reads `"version"` from [package.json](../package.json) at boot and publishes `serverInfo = { version, startedAt, pid }` via `/api/health`, `/api/bootstrap`, `/ws/acp` `acp_status`, and `/api/workspace/environment`. `servePublicFile()` caches `public/*` in `publicAssetCache` (invalidated by `mtimeMs`/`ctimeMs`/`size`) and serves `Cache-Control: no-cache`, SHA-1 `ETag` (`304 Not Modified`), and `gzip` (`> 1,024 B`); large JSON responses (`> 4,096 B`, incl. bootstrap, sessions, usage, quota, nodes, auth sessions, and workspace routes) compress via `gzip` when accepted. Guard HTTP `catch` handlers against `res.headersSent || res.writableEnded`.
- **Provider Registry & ACP Bridges ([lib/provider_registry.js](../lib/provider_registry.js), [lib/acp_bridge.js](../lib/acp_bridge.js))**: Coordinates `agy` and optional `opencode` bridges with partial-failure isolation, merged `session/list` views, provider routing (`sessionProviders` + `ses_*`), LRU window (`DEFAULT_MAX_LOADED_SESSIONS = 2`), `DEFAULT_IDLE_SESSION_TTL_MS = 10 minutes`, sliding `DEFAULT_PROMPT_IDLE_TIMEOUT_MS = 30 minutes` watchdog (paused on pending approvals/questions, sending `session/cancel` on timeout), `busyStartedAt` wall-clock durations (`applyLiveTurnDurations()`), FIFO busy prompt queues, neutral `os.homedir()` subprocess `cwd` (`resolveNeutralSpawnCwd()`), and idle-safe `restartIfNeeded(..., { force, deferIfBusy })` restarts.
- **Cross-Platform Terminal Pool ([lib/terminal.js](../lib/terminal.js))**: Up to `MAX_TERMINALS = 8` pooled shells reaped after `IDLE_TIMEOUT_MS = 30 minutes` with zero clients, keeping `64 KiB` UTF-8 scrollback (`StringDecoder`) and `os.homedir()` fallback. `resolveTerminalBackend()` selects POSIX PTY ([lib/pty_helper.py](../lib/pty_helper.py) with `\x03` SIGINT queuing, `BlockingIOError` guard, non-blocking write buffer), Windows `ctypes` ConPTY ([lib/win_conpty_helper.py](../lib/win_conpty_helper.py) with 64-bit argtypes + Job objects) or PowerShell ([lib/win_conpty_helper.ps1](../lib/win_conpty_helper.ps1) with `FullLanguage` check + `<configDir>/cache` DLL hashing), or `pipe`.

---

## 2. Core Backend Module Inventory

*(For Hub/Spoke modules `node_registry.js`, `node_tunnel.js`, `spoke_agent.js`, `spoke_updater.js`, `customizations_sync.js`, and `autostart.js`, see [FEDERATION.md](FEDERATION.md). For usage/quota/storage modules `usage.js`, `composite_usage.js`, `pricing.js`, `quota.js`, and `storage_retention.js`, see [USAGE_QUOTA_AND_STORAGE.md](USAGE_QUOTA_AND_STORAGE.md).)*

| File | Responsibility | Key Symbols |
| --- | --- | --- |
| [server.js](../server.js) | HTTP/WS router, static `no-cache` + `ETag`/`gzip` server (`publicAssetCache`), auth (`cookie`, `Bearer`, `/ws/node` `AgyNode`), `/mcp/up/<name>` gateway mount (pre-auth), Hub `GET /mcp/oauth/callback` (strict CSP `postMessage` + spoke relay) & `/api/mcp/*` routes (`--lock-machine-config` `403`, Hub→Spoke forwarding, `disableNative` takeover on `POST`, `PATCH /api/mcp/native/:name` CLI disable/enable, `nativeShadow` state enrichment, `mcp_sign_in_required` WS event excluded from `?mode=notifications`), tiered pre-serialized `/ws/acp` fan-out (`broadcastSessionEvent()`, `broadcastJsonToAcpClients()`, `?mode=notifications` stripped notifications via `buildNotificationOnlyEvent()`, `?deltas=1` `tailPatch` / `set_options`, unsubscribed metadata filtering via `buildUnsubscribedMetadataEvent()` + `lastBroadcastBusy`, per-client SHA-1 `buildDiffedDiskUpdateForClient()`, `agy_cli_update_status` excluded from `?mode=notifications`), `mcpStore`/`mcpOAuth`/`mcpGateway` + `agyCliUpdater` init before `createDefaultProviderRegistry` & Hub `NodeRegistry` (`getLatestAgyVersionFn`) + `/api/acp/agy-update` + `/api/nodes/:id/agy-update` + `CompositeUsageStore` + `/api/nodes*` + `GlobalCustomizationsWatcher`, `rawUsageStore` & `registry` init before `NodeRegistry`, `isLocalSessionId()` (`TranscriptUsageStore.hasLocalTranscript()`), `X-AgyRemote-MultiNode: 1`/`?nodes=1` gating (`compareSessionsByUpdatedAtDesc()`), `PATCH /api/sessions/:id/meta` `{ archived: true }` cancelling/closing active local or online-spoke ACP threads (`closeSession(..., { cancelIfBusy: true })`, offline-safe), `POST /api/sessions/:id/close` `{ cancelIfBusy }`, strict `resolveSqlProjectForNode()` (`POST /api/sessions` `400` validation, `homeDir`/`"~"` folderless spawn without leaking `~`/`defaultCwd`, `chatMetaStore`/`stateStore` override, `POST /api/projects` `mode: "folderless"`, `resolveActionCwd()` `homeDir` folderless spawn + SQL fork pinning, remote `/api/workspace/environment` override enrichment), `/ws/terminal` mux, `ThreadStore` handoffs & `/fork`, CLI flags (`isEntrypoint()`), spoke ephemeral loopback | `createAppServer()`, `broadcastSessionEvent()`, `broadcastJsonToAcpClients()`, `readPackageVersion()`, `isEntrypoint()` |
| [lib/provider_registry.js](../lib/provider_registry.js) | Multi-ACP coordinator for `agy` + `opencode` (`opts.spawnCwd \|\| opts.homeDir`, forwarding `mcpResolver`), `getCachedCatalogsMap()`, merged session list sorting, targeted `restartIfNeeded(..., { provider })`, `closeSession(sid, provider, opts)`, `getSessionPendingCounts()`, catalog lookup, `canProviderFork()` / `forkSession()`, queue/permission/question dispatch | `ProviderRegistry`, `createDefaultProviderRegistry()` |
| [lib/acp_bridge.js](../lib/acp_bridge.js) | JSON-RPC ACP subprocess lifecycle (`--dangerously-skip-permissions`, `--disable-telemetry`, `detached: true` process group + `killProcessTree()`, failed `initialize` cleanup, failed create/resume/load `session/close` rollback, `closeSession(sid, { cancelIfBusy })` + `_cancelPendingSessionInteractions()`), per-device `mcpResolver` session injection across `session/{new,resume,load,fork}` (`getCatalog()` probe keeps `mcpServers: []`), provisional key rebind/cleanup, stdio-bridge fallback (`mcp_stdio_bridge.js`) when `mcpCapabilities.http` is false, `touchSession` on prompt & revocation on close/delete/eviction/exit/`shutdown`, paginated `listSessions()`, sliding `session/prompt` watchdog, `DEFAULT_STREAM_COALESCE_MS = 50` leading+trailing `thinking`/`prose` burst coalescing with incremental `tailPatch` (`set_block`/`append_text`, `_mergeCoalescedTailPatch()`, `_flushPendingStreamEvent()` before transitions/tools, `_clearStreamCoalesce()`, omitting `liveChecklist` from non-checklist `session_update`s), live `ttftMs` & `turnMetrics`, `syncLiveDiskProgress()` `diskToolSyncLagMs` missed disk tool-call backfill + `isDiskTurnMatchingLive()` turn-identity guards in `sendPrompt()`/`_postTurnReconcileTimer` protecting ephemeral `/usage` and empty-text image-only turns from stale disk merges (`mergeLiveTextTail()` + `reconcileDiskSyncedBlocks()`), lightweight `displayMedia` + `queueDisplayAttachments` + `_pendingUserEchoImageCount` suppression without sending base64 over WS, `swarmTool` tagging, `matchesAllowlist()`, `isPlanApprovalRequest()` + `"mode(turbo)"` blocking plan reviews & Plan-mode workspace writes, `<configDir>/attachments/` `0600` persistence (`<= 6 MiB`, `256 KiB` inline text cap, `16 KiB` excerpt), `elicitation/create` + `extractElicitationToolContext()` (`toolName`, `toolArgsText`, omitting single-key `{ questions }` on `ask_question`), zero-ghost `agy models` catalog (`provider_catalogs.json` incl. `modelDefaultEfforts`), `deleteSession()`, per-chat `ModelState` recall + `_applyEffectiveModelState(..., { preferServerDefaultEffort })` | `AcpBridge`, `matchesAllowlist()`, `isPlanApprovalRequest()` |
| [lib/mcp_store.js](../lib/mcp_store.js) | Per-device MCP definitions & secrets (`mcp_servers.json` + `mcp_secrets.json` `0600`), secret redaction/materialization/rename migration & URL-change OAuth invalidation, `${VAR}`/`${VAR:-default}`/`${env:VAR}` expansion + missing-env omission, `~/` & `PATH` binary lookup, per-project overrides (`projectId` / `pathLookupKey(cwd)`), SHA-256 effective fingerprint, `agy` profile dedupe (`readAntigravityProfileMcpNames()`), native scan (`discoverNativeMcpServers()`, covering `mcp_config.json` `canToggleNative`, plugins/`plugin.json` `displayName`, `~/.gemini/antigravity-cli/mcp/*` `readOnlyNative` + `toolCount`, and OpenCode JSONC while stripping only sensitive vars/headers via `isLikelySensitiveVar()`), native shadow detection (`getNativeShadowMap()`, `readAntigravityUserMcpStatuses()`), and user-triggered CLI takeover (`setNativeAntigravityMcpEnabled()` calling `agy mcp disable\|enable <name>`) | `McpStore`, `validateMcpServerName()`, `suggestMcpServerName()`, `validateMcpServerUrl()`, `expandMcpEnvironmentReferences()`, `readAntigravityProfileMcpNames()`, `readAntigravityUserMcpStatuses()`, `setNativeAntigravityMcpEnabled()`, `discoverNativeMcpServers()` |
| [lib/mcp_oauth.js](../lib/mcp_oauth.js) | OAuth 2.1 PKCE `S256` manager: `validateOAuthUrl()` SSRF guard, RFC 9728 PRM (`WWW-Authenticate` + `.well-known`), RFC 8414/OIDC AS metadata, RFC 7591 DCR (with caching or custom `clientId`/`clientSecret`), `startSignIn()`/`completeSignIn()`, coalesced refresh & rotated-token `refusedToken` guard in `getAccessToken()`, terminal error cleanup | `McpOAuthManager`, `validateOAuthUrl()` |
| [lib/mcp_gateway.js](../lib/mcp_gateway.js) | Local loopback `/mcp/up/<name>` streaming HTTP/SSE relay: ephemeral per-session SHA-256 Bearer tokens (`24h` dual wall/monotonic idle TTL), `rebindSessionKey()`/`touchSession()`/`revokeSession()`/`policyChanged()`/`serverChanged()`, `Origin` `403` block, `mcp-session-id` tracking, `redirect: "manual"` `502`, verbatim SSE piping + immediate abort, selective non-handshake `sign_in_required` emission, Antigravity native-profile dedupe & non-HTTP stdio bridge preparation | `McpGateway` |
| [lib/mcp_stdio_bridge.js](../lib/mcp_stdio_bridge.js) | Zero-dep Streamable-HTTP-to-stdio MCP adapter spawned by ACP clients lacking `mcpCapabilities.http: true` (`AGYREMOTE_MCP_ENDPOINT`, `AGYREMOTE_MCP_HEADERS_JSON`, `mcp-session-id`/`mcp-protocol-version` tracking, JSON & SSE parsing, best-effort `DELETE` on stdin close) | `runStdioBridge()` |
| [lib/agy_cli_updater.js](../lib/agy_cli_updater.js) | Cross-platform idle-safe `agy` CLI updater: checks release manifest (`linux_*`/`darwin_*`/`windows_*`) with GitHub `HEAD /releases/latest` redirect fallback, invokes official `agy update` cleanly (never mutating `~/.gemini/*` or downloading binaries manually), detects external disk updates (`diskVersion > runningVersion`) for restart-only, handles busy ACP turn deferral (`pending_idle` / `pending_restart` resumed via `turn_done`/`turn_error`/`session_detached`), Windows locked-`.exe` `shutdown({ keepAlive: true })` → retry → `ensureStarted()`, `30 min` auto failure cooldown (`agy_cli_update.json` `0600`), and respects `--lock-machine-config` (`403`) & env disable vars | `AgyCliUpdater`, `AGY_CLI_UPDATE_COOLDOWN_MS`, `DEFAULT_AGY_AUTO_UPDATE_HOURS`, `fetchLatestAgyVersion()`, `getDiskAgyVersion()`, `runAgyCliUpdate()`, `resolveAgyManifestPlatform()`, `isEnvAutoUpdateDisabled()`, `isWindowsBusyBinaryError()`, `readAgyCliUpdateState()`, `writeAgyCliUpdateState()` |
| [lib/event_normalizer.js](../lib/event_normalizer.js) | Converts ACP/OpenCode updates into normalized blocks (returning `{ delta, prevLen, blockIndex, blockCount, isNewBlock, block, messageId }` for `tailPatch` generation) with collision-free `makeLiveMessageId()`, handles `args.Edits` multi-edit diffs & `rawOutput` `(+N/-M lines)` stats, preserves multi-image `media`/`attachments` and suppresses live `_pendingUserEchoImageCount` echoes in `appendUserContentChunk()`, strips `<agyremote_handoff>`, computes compact multi-hunk diffs via Patience unique-line anchors + bounded Myers (`DIFF_MAX_MYERS_D`) + LCS DP (`DIFF_MAX_DP_CELLS`), formats model labels, and rebinds/claims disk-synced tool slots (`reconcileDiskSyncedBlocks()`, `_unclaimedDiskTools`) across live/disk races | `createTurnTranscript()`, `makeLiveMessageId()`, `applySessionUpdate()`, `reconcileDiskSyncedBlocks()`, `appendUserContentChunk()`, `computeLineDiff()`, `formatModelIdLabel()` |
| [lib/transcript_reader.js](../lib/transcript_reader.js) | Byte-indexed `transcript_full.jsonl`/`transcript.jsonl` pagination (`DEFAULT_PAGE_LIMIT = 20`, `MAX_PAGE_LIMIT = 50`, LRU `16`), `row.media` & `<ADDITIONAL_METADATA>` uploaded-image parsing (`artifacts/.user_uploaded/*`) + media-only turn emission, `durationMs` + `turnMetrics` extraction, `<agyremote_handoff>` stripping, multi-model hint detection | `readTranscriptPageFromDisk()`, `parseUserInput()`, `cloneTranscriptForLive()` |
| [lib/transcript_watcher.js](../lib/transcript_watcher.js) | Reference-counted `fs.watch` + `2500 ms` fallback poller emitting `600 ms`-debounced `disk_update` pages | `TranscriptWatcher` |
| [lib/model_state.js](../lib/model_state.js) | Canonicalizes per-chat model/effort/mode (`default`/`accept-edits`/`plan`/`turbo`, mapping `"turbo"` → `"accept-edits"` in `computeEffectiveAcpTarget()`) & native Orchestrator presets (migrating legacy `kind: "orchestrator"` entries), resolves per-family default reasoning efforts via `MODEL_DEFAULT_EFFORT_MAP` & `getDefaultEffortForModel()`, plus `parseAgyModelsOutput()` (`modelDefaultEfforts`) | `ChatModelStore`, `MODEL_DEFAULT_EFFORT_MAP`, `getDefaultEffortForModel()`, `computeEffectiveAcpTarget()`, `inferModelStateFromDisk()`, `parseAgyModelsOutput()` |
| [lib/handoff.js](../lib/handoff.js) | Bidirectional cross-backend handoff & fork brief generator (`compact`/`balanced`/`deep`), artifact discovery, OpenCode `$0.00`/pricing estimates, `<agyremote_handoff>` envelope helpers | `HANDOFF_MODES`, `buildHandoffBrief()`, `wrapHandoffEnvelope()`, `stripHandoffEnvelope()`, `estimateHandoffTokens()`, `estimateHandoffCost()`, `discoverSessionArtifacts()` |
| [lib/threads.js](../lib/threads.js) | Persistent unified thread segments & forks (`threads.json`, `handoffs/seg_*.json`, `handoffs/fork_<id>.md`, `handoffs/fork_snap_<id>.json`) with persisted parent project metadata, `segmentPrefix` ID isolation, snapshot prefixing, and cost reconciliation | `ThreadStore` |
| [lib/projects.js](../lib/projects.js) | Resolves Antigravity `~/.gemini/config/projects/*.json`, read-only `conversation_summaries.db`, and SQLite registry/merges (`normalizeFolderlessCwd()`, `extractSqlProjectFolders()`, `syncExternalProjects()`, `resolveForSession()` preserving real `cwd` on moved chats while stripping `homeDir` on folderless chats, `listProjects()` with `updatedAt`/`source`/`cwdExists`), cross-OS URI/path helpers (`uriToFsPath()` normalizing legacy two-slash `file://C:/` & `file://C:` URIs and escaping `#`/`?`/bare `%`, `fsPathToFileUri()` encoding `#`/`?`) | `AntigravityProjectStore`, `pathLookupKey()`, `isWithinDir()`, `isEphemeralTempPath()`, `isGenericSessionTitle()`, `normalizeFsPath()`, `uriToFsPath()`, `fsPathToFileUri()`, `uriBasename()`, `extractProjectFolderUris()` |
| [lib/state_store.js](../lib/state_store.js) | Hub WAL `state.sqlite` (`0600`) with transaction-safe `_readCache` (`_inTx` bypass/invalidation): explicit per-device `projects` & `project_aliases` (`outside-of-project` hiding, `stripProjectLookupPrefixes()`, node-scoped `resolveCanonicalProjectId()`/`resolveProjectForLookup()`, folderless `registerProject()` deduplication, transitive merges, cross-device restriction on live vs retired projects), `chat_overrides` (migration from `chat_meta.json`, custom titles, archives, `project_override_id`, `updateChatOverride()` `nodeId`), and step usage ledger + tombstones | `StateStore`, `migrateLegacyChatMeta()`, `mergeProjects()`, `moveChatsToProject()`, `upsertUsageBatch()`, `promoteSpokeUsageToHub()`, `purgeDeletedUsage()` |
| [lib/workspace.js](../lib/workspace.js) | Explicit SQL/config/session `listWorkspaces()` (no `~/Projects` auto-scan, `/tmp` filtered), home-contained `listSubdirectories()` (excl. `~/.gemini`), `createWorkspaceFolder()`, `resolveContained()`, `getGitChanges()`, `getFileTree()`, `readWorkspaceFile()` / `resolveWorkspaceFileTarget()` (handles `#`/`?`/literal `%20`/`#L` lines/`#heading` anchor fallbacks safely under containment), `readWorkspaceImageRaw()`, read-only rule & skill discovery (`workspace > global > plugin`), `getEnvironmentInfo()` | `listWorkspaces()`, `listSubdirectories()`, `resolveContained()`, `discoverRuleFiles()`, `parseSkillFrontmatter()`, `discoverSkillCommands()`, `createWorkspaceFolder()`, `getGitChanges()`, `getFileTree()`, `readWorkspaceFile()`, `readWorkspaceImageRaw()`, `getEnvironmentInfo()`, `IMAGE_MIME_BY_EXT`, `MAX_RAW_IMAGE_BYTES` |
| [lib/swarm.js](../lib/swarm.js) | Read-only reader/watcher (`100 ms` debounce, `2500 ms` fallback, parent-dir `fs.watch`, `checkNow()`/`scheduleCheck()`) for `swarm.json`, `members.json`, `board.jsonl` | `readSwarmState()`, `SwarmWatcher`, `extractMentions()` |
| [lib/terminal.js](../lib/terminal.js) | Pooled PTY/ConPTY/pipe terminal manager + Python/PowerShell helpers ([pty_helper.py](../lib/pty_helper.py), [win_conpty_helper.py](../lib/win_conpty_helper.py), [win_conpty_helper.ps1](../lib/win_conpty_helper.ps1)) | `TerminalManager`, `resolveTerminalBackend()`, `MAX_TERMINALS` |
| [lib/auth.js](../lib/auth.js) | `scrypt` (`N=16384`) passwords, HMAC-SHA256 cookies (`7 days`) & Bearer tokens (`30 days`), refresh, `AGYREMOTE_TRUST_PROXY=1` loopback + `CF-Connecting-IP` (`net.isIP()`), `LoginRateLimiter` (`4096` FIFO), CSRF `Origin` check | `AuthStore`, `LoginRateLimiter`, `getClientIp()`, `extractBearerToken()`, `isOriginAllowed()`, `SESSION_TTL_SECONDS`, `NATIVE_SESSION_TTL_SECONDS` |
| [lib/chat_meta.js](../lib/chat_meta.js) | Legacy `chat_meta.json` store or Hub `StateStore` delegation for custom titles, archives, and `projectOverrideId` moves | `ChatMetaStore` |
| [lib/config.js](../lib/config.js) | Atomic `0600` `config.json` persistence, `SHARED_SETTINGS_KEYS`, opt-in sparse `syncCliSettingsFile()` (preserving unknown keys, enforcing `artifactReviewPolicy: "asks-for-review"`, opt-in `useG1Credits`, refusing malformed JSON), `EPERM`/`EACCES`/`EBUSY`-retrying `atomicWriteFileSync()`, cross-platform `findExecutableBinary()`, `buildSpawnCommand()`, `killProcessTree()`, `contractHome()` | `loadConfig()`, `saveConfig()`, `resetConfig()`, `CLI_TOOL_PERMISSIONS`, `readCliSettingsSnapshot()`, `syncCliSettingsFile()`, `SHARED_SETTINGS_KEYS`, `extractSharedSettings()`, `findExecutableBinary()`, `buildSpawnCommand()`, `killProcessTree()`, `resolveAgyBinary()`, `resolveOpenCodeBinary()`, `atomicWriteFileSync()` |
| [lib/ws.js](../lib/ws.js) | Zero-dep RFC 6455 WS server (fragmentation, `writableLength`/`onceDrain()`, `sendBinary()`, `30 s` ping/pong, `16 MiB` max frame, `<= 123`-byte UTF-8 close reasons) | `attachWebSocketServer()`, `WsConnection` |
| [lib/ws_client.js](../lib/ws_client.js) | Zero-dep RFC 6455 WS client (`AgyNode` + Cloudflare Access headers, masking, `25 s` ping/pong, `>15 s` sleep-wake check, jittered `1 s → 30 s` backoff, terminal `401`/`403`/`4401`/`4403` stop) | `WsClient`, `connectWebSocket()` |

---

## 3. Storage & State Boundaries

### AgyRemote-Owned State (`~/.config/agyremote/` or `$AGYREMOTE_CONFIG_DIR`)

All mutable files write atomically via `atomicWriteFileSync()` (temp file + `chmod 0600` + `rename`):

- `config.js` · `config.json`: Server & UI settings (`defaultCwd`, `defaultProjectsDir`, retention thresholds, `density`, model/effort/mode defaults, `allowlist`, `disableTelemetry`, `useG1Credits`, `syncGlobalCustomizations`, `agyBin`, `agyAutoUpdateIntervalHours`, `opencode*`, `quotaTtl`, pricing/caps, collapsed project rules).
- `agy_cli_update.json` (`0600`): `agy` CLI updater state (`diskVersion`, `latestVersion`, `checkedAt`, `updatedAt`, `updatedFrom`, `updatedTo`, `error`, `lastFailedVersion`, `lastFailedAt` for `30 min` auto cooldown).
- `mcp_servers.json` & `mcp_secrets.json` (`0600`): Per-device self-managed MCP definitions (`gatewayEnabled`, stdio/HTTP server configs, `projectOverrides`, redacted markers) and isolated secret variables, DCR client registrations, and OAuth 2.1 tokens.
- `live_quota.json`: Cached `agy usage --json` (fallback `agy -p /quota --output-format json`) bucket percentages & reset timestamps.
- `auth.json`: 32-byte `hmacSecret`, `scrypt` password hash, active cookie (`7d`) + native Bearer (`30d`) sessions (capped at `MAX_STORED_SESSIONS = 50`).
- `state.sqlite` (`0600`, WAL mode) & legacy `chat_meta.json`: Explicit `projects`, `project_aliases`, `chat_overrides`, and step-level `usage_transcripts` / `usage_meta` / `usage_monitor_events` (preserving deleted history via `deleted_on_disk_at` tombstones without modifying `~/.gemini/`).
- `chat_models.json`: Per-session model/preset/mode state (capped at `500` most recent sessions).
- `provider_catalogs.json`: Discovered `agy` `configOptions`, `modelEfforts`, and `modelDefaultEfforts` (`0600`, loaded synchronously on cold boot).
- `threads.json` & `handoffs/`: Multi-segment threads, fork records + context-seeded snapshots (`seg_*.json`, `fork_*.md`, `fork_snap_*.json`).
- `attachments/<sessionId>/`: Non-workspace uploads (`<= 6 MiB`, `<uuid8>-<safeName>`, `0600`).
- `nodes.json` & `nodes/<nodeId>/usage.sqlite` (Hub): Paired spoke registry (HMAC-SHA256 tokens, sanitized `machineConfig`) + per-node SQLite (`inventory_json`, `transcript_cache` capped at `40` × `20` msgs, pre-dedup transcripts, `meta_entries`).
- `spoke.json`, `spoke_update.json`, `synced_customizations.json` (Spoke): Hub URL, `nodeId`, token, SHA-256 `lastPairCodeHash`, CF Access headers, 15-min update failure cooldowns, and Hub-synced customization manifest.

### Client Local State
- **Android**: Private `SharedPreferences` (`agyremote_host_state`) encrypted with hardware-backed `AndroidKeyStore` AES-256-GCM (`KEY_ALIAS = "agyremote_host_aes_v1"`), storing host profile + local `PersistedAppPreferences` (incl. Accent/Background appearance colors).
- **Electron Desktop**: `ProfileStore` JSON in Electron userData with OS `safeStorage` encryption (`basic_text` plaintext warning surfaced on Linux) + `0600` atomic writes.
- **Web SPA**: Device-local `localStorage` (`agyremote-accent-preset`, `agyremote-bg-preset`, `agyremote-custom-theme-vars`, `agyremote-custom-color-scheme`, `agyremote.lastDraftProject`, `color-scheme`, pane widths) + per-tab `sessionStorage` (`agyremote.composerDrafts`, `agyremote.activeChatId`).

### Strictly Read-Only External Stores (`~/.gemini/*`, `~/.config/quotatracker/*`)

AgyRemote **never directly mutates** `~/.gemini/*` files or `~/.config/quotatracker/*` outside two direct-file opt-in unlocked exceptions (`syncCliSettingsFile()` into `~/.gemini/antigravity-cli/settings.json` when `cliToolPermission` is non-empty, and one-way Hub → Spoke `customizations_sync.js` into `~/.gemini/config/{GEMINI.md,rules/*.md,skills/**}` when unlocked & enabled). Operations affecting native CLI state delegate strictly to official `agy` subcommands — `AgyCliUpdater` ([lib/agy_cli_updater.js](../lib/agy_cli_updater.js)) uses `agy update`, storage retention uses `agy conversations clean|compact`, and user-triggered MCP takeover/restore uses `setNativeAntigravityMcpEnabled()` (`agy mcp disable|enable <name>`, blocked `403` when `--lock-machine-config`):

- `settings.json`: Read for `enableTerminalSandbox`, `toolPermission`, `allowNonWorkspaceAccess`, and `orchestrator.{planner,executor}` (used for read-only `plan_execute` native-preset inference).
- `conversation_summaries.db`: Opened `readOnly: true` (`DatabaseSync`, mtime+size+`-wal` change signature) for URIs, `project_id`, `parent_conversation_id`, `conversations_fts` titles.
- `~/.gemini/config/mcp_config.json`, `~/.gemini/config/plugins/*/plugin.json`, `~/.gemini/antigravity-cli/mcp/*`, & `~/.config/opencode/{opencode,config}.json`: Scanned read-only (`readAntigravityProfileMcpNames()`, `discoverNativeMcpServers()`, `readAntigravityUserMcpStatuses()`, `getNativeShadowMap()`), with only user-triggered `agy mcp disable|enable <name>` changing enabled state in `~/.gemini/config/mcp_config.json`.
- `~/.gemini/config/projects/*.json`, rule files, `SKILL.md` skills, `annotations/<cid>.pbtxt` (`plan_execute: true`), `brain/<cid>/.system_generated/{logs/transcript*.jsonl,swarm/*}`, `~/.gemini/antigravity-cli/log/*.log`: Strictly read-only.

---

## 4. Security & Folderless Isolation Invariants

1. **Loopback Isolation**: Binds `HOST=127.0.0.1` (or `127.0.0.1:0` in `--spoke` mode, requiring `X-Spoke-Internal` and blocking `/api/auth/*` and `/api/nodes*`); expose remotely only over SSH, Tailscale Serve, or Cloudflare Tunnel.
2. **Auth, Token Separation & Rate Limiting**: `scrypt` (`N=16384`) passwords + `timingSafeEqual`; HMAC-SHA256 cookies (`7d`, `HttpOnly; SameSite=Lax`) & native Bearer tokens (`30d`); `AgyNode <id>.<secret>` credentials verified on `/ws/node` **before** user `auth.verifyRequest()` with separate `nodeRateLimiter` (`10` fails / `15 min`, `4096` FIFO cap); `closeClientsForSession()` tracks both `acpClients` & `terminalClients` (`4401` on logout/rotation/revocation).
3. **CSRF & Origin Checks**: Mutating `/api/*` and user WS upgrades validate `Origin` against `Host` / `X-Forwarded-Host` (and `/ws/node` validates `isOriginAllowed()` when `Origin` is supplied).
4. **Filesystem Containment, Cleanup & Shell Safety**: `resolveContained()` calls `fs.realpathSync()` on root & target for trees/diffs/workspaces/default Markdown `/api/workspace/raw` loads (explicit authenticated `/api/workspace/file` & `source=external` image reads tag `external: true` / `External` badge). `matchesAllowlist()` blocks `SHELL_META_RE` before command auto-approval; `isPlanApprovalRequest()` blocks plan/artifact review auto-approval and Plan-mode mutating workspace tools under Turbo or allowlists; Storage Cleanup never follows symlinks, never uses raw `rm` on conversations, and always verifies `StateStore.hasCommittedTranscript` (or Hub `getUsageManifest()`).
5. **Filtered Images & DOM-Only Markdown**: `GET /api/workspace/raw` enforces `IMAGE_MIME_BY_EXT`, `MAX_RAW_IMAGE_BYTES = 20 MiB`, `Cache-Control: no-store`, `nosniff`, and `Content-Security-Policy: default-src 'none'; sandbox` on SVGs. Frontend renders purely via DOM/MathML APIs (`zero innerHTML`).
6. **Folderless SQL Project & Unassigned Chat Isolation**: `primaryCwd === ""` / `workspacePaths === []` SQL projects (e.g. `general`) never leak `~`/`defaultCwd`/`projectCwd` in listings, `resolveForSession()`, `listRemoteInventory()`, or `getCachedTranscript()`. Folderless ACP spawns/resumes/forks use `homeDir` (or `"~"` on spokes) without writing fake folder paths onto project metadata, while chats moved into folderless projects keep their real non-home repo `cwd`. `POST /api/sessions` & `PATCH /api/sessions/:id/meta` validate `projectId` via `resolveSqlProjectForNode()` (`400` on unknown/hidden/wrong-node).
