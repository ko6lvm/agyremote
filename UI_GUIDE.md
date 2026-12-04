# AgyRemote UI Editing Guide (`UI_GUIDE.md`)

Fast navigation map, design tokens, reusable HTML/CSS primitives, state sync hooks, and mock-DOM test recipes for editing the **AgyRemote** web UI (`public/*`).

Read [AGENTS.md](AGENTS.md) §3–§4 alongside this guide for hard CSS restraint rules and `MockEl` gotchas.

---

## 1. Edit & Verification Workflow

- **Hot reload on browser refresh**: `servePublicFile()` in [server.js](server.js) serves `public/*` with `Cache-Control: no-store`. Frontend-only edits (`public/*`) take effect immediately on page reload — **do not** bump `package.json` or ask for a `systemctl --user restart agyremote.service` unless `server.js` or `lib/*` also changed.
- **Zero external dependencies**: Vanilla browser JS/ESM, HTML5 native `<dialog>` / `popover="auto"`, and modern CSS (`light-dark(...)`, container queries) only. Do not introduce build steps or npm packages.
- **Web vs. Native (`native/`) scope**: Default to editing the web SPA (`public/*`) unless the user explicitly asks for native Android/Desktop parity. When native parity is requested, read [NATIVE_GUIDE.md](NATIVE_GUIDE.md), mirror UI changes under `native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/`, and run `cd native && ./gradlew -PenableAndroid=false :shared:desktopTest`.
- **Browser compatibility**: Never call `.map()`/`.filter()`/`.find()` directly on `querySelectorAll()` (wrap with `Array.from(...)` or `[...]`), never call `navigator.clipboard.writeText()` directly (always use `writeClipboardText()` in [public/app.js](public/app.js) or the fallback in [public/usage_ui.js](public/usage_ui.js)), and guard `Node.contains(...)` on selection/focus targets (`getSelection()` ranges, `relatedTarget`) with `safeNodeContains()` (so Firefox/Gecko restricted/anonymous wrappers never throw `Node.contains: Argument 1 does not implement interface Node.`).

---

## 2. Frontend File & Subsystem Map

### Overview

| File | Role |
| --- | --- |
| [public/index.html](public/index.html) | Complete SPA shell: 3-pane layout (`#sidebar`, `#main-area`, `#inspector`), top-level views (`#view-chat`, `#view-usage`, `#view-settings`), composer controls & popovers, and native `<dialog>` modals |
| [public/app.js](public/app.js) | Main application state, REST/WS client, sidebar/projects, streaming message feed, Markdown/image renderer, 5 inspector tab controllers, rich-text composer, slash commands, queue, forking, and Settings |
| [public/styles.css](public/styles.css) | Complete light/dark design system (`light-dark(...)`), responsive layouts, mobile (`<= 780px`) drawer & overflow containment, and component styles |
| [public/usage_ui.js](public/usage_ui.js) | Zero-dependency IIFE exposing `globalThis.AgyUsage` (`createUsageController`, `renderBurnHistogram`, pure formatters & timeline/model groupers) loaded before `app.js` |
| [public/terminal_emulator.js](public/terminal_emulator.js) | Zero-dependency VT100/xterm parser & incremental renderer (`TerminalBuffer`, `TerminalView`) |
| [public/login.html](public/login.html) | Self-contained login page posting to `POST /api/login` |

### [public/index.html](public/index.html) Landmarks

- **Left Sidebar (`#sidebar`)**: Workspace filter popover, `#sidebar-device-filter` (`All · Linux · PC · ...`, hidden when `state.nodes.length === 0`), `#sidebar-provider-filter`, `#chat-list` (project folders with inline `.project-node-tag` on remote projects, amber `.chat-approval-dot` / green `.chat-busy-dot` / orange `.unread-dot` indicators + collapsed folder bubbling, + archived section), footer status (`#acp-status-text`, `#server-version-text`, `#opencode-status-meta`, `#nodes-status-list` clickable spoke status rows, `#btn-open-usage`).
- **Center Main Area (`#main-area`)**:
  - **Chat View (`#view-chat`)**: `.topbar` (`#active-chat-title`, `#btn-rename-active-chat`, `#btn-archive-active-chat`, `#active-chat-archived-badge`, `#btn-unarchive-active-chat`, `#active-chat-cwd` showing `Project · Node`, `#btn-inspector-toggle`), `.message-stage` (`#message-scroll` → `#message-list`, including New Chat `.draft-device-filter` & `.draft-custom-device`, `#btn-scroll-bottom`), `.composer-region` (`#docked-checklist`, `#orchestrator-proceed-bar`, `#handoff-stage-bar`, `#offline-spoke-banner`, `#queued-messages-bar`, `#composer-card` → `#slash-menu`, `#attachment-chips`, `#prompt-input`, `.composer-bar` with Attach/Provider/Mode/Model/Effort/Orchestrator dropdowns + `#btn-stop` + `#btn-send`).
  - **Usage View (`#view-usage`, hidden unless active)**: `.usage-header`, `.usage-scroll` wrapping `.usage-controls` (with `#usage-pool-select` including `Pool: Safety Monitors` and `#usage-device-filter` segmented strip hidden when single-node) and `#usage-tab-content` (rendering Safety Monitors Burn category card `.usage-monitor-card`, stacked histogram monitor slice, `.usage-sync-strip`, partial-calibration warnings, per-chat `MON` tags / `mon ~$X` sublines, step timeline `.usage-row-monitor` rows, and spoke row device tags via `public/usage_ui.js`).
  - **Settings View (`#view-settings`, hidden unless active)**: Subpanels `General`, `Models & Agent`, `Permissions & Sandbox` (`#set-cli-tool-permission` + `#cli-tool-permission-desc` showing Hub detected CLI `settings.json` status and `asks-for-review` plan review enforcement, `#set-skip-permissions` for `--dangerously-skip-permissions`, `#set-sandbox`, `#set-nonworkspace-files`, `#set-internet-policy`, `#allowlist-form`), `ACP & Quota` (including `#btn-restart-local-acp` local ACP reload), `Devices` (`#set-local-node-label`, `#set-sync-global-customizations` + `#sync-customizations-desc` + `#btn-sync-customizations-now` opt-in Hub → Spoke rules/skills sync, `#devices-list` with `.device-card-badges`/`.device-cap-tag` for capabilities, `updateStatus`, & `customizationsStatus` badges, both `agy` & `opencode` live status/errors, `gitSha`, **Restart ACP**, **Update**, and `.device-machine-config` per-spoke Machine Config editor, `#btn-add-device`), `Security`. Incoming `permission_auto_approved` WS events silently prune stale pending permission cards without popping toasts.
- **Right Inspector (`#inspector`)**: Tabbar (`environment`, `changes`, `swarm`, `terminal`, `files`; unknown stored tabs fall back to `"environment"`) and content panes.
- **Popovers & Modals (end of `<body>`)**: `#file-picker-dialog` (`pathSep`-aware file path joins), `#folder-dialog` (`pathSep`-aware placeholder), `#create-folder-dialog` (with `#create-folder-device-field` / `#create-folder-device` updating `defaultParentDir` & path preview separator), `#chat-item-menu` (`popover="auto"`), `#rename-chat-dialog`, `#usage-chat-dialog` (`.ui-dialog-wide`), `#usage-calibrate-dialog` (`.ui-dialog-medium`), `#handoff-context-dialog` (`.ui-dialog-medium`), `#pair-device-dialog` (`.ui-dialog-medium`, with `#pair-shell-posix` / `#pair-shell-powershell`, `#pair-autostart-cmd` / `#btn-copy-pair-autostart`, live `#pair-device-status`, and auto-close on `node_status` `online`).

### [public/app.js](public/app.js) Section Order & Entry Points

Sections appear in this order from top to bottom (search by the `// ...` comment header or function name):

1. **Constants, Fallbacks & `state`**: `CLIENT_SLASH_COMMANDS`, `FALLBACK_SLASH_COMMANDS`, `const state = { ... }`, `loadCollapsedProjects()` / `saveCollapsedProjects()`.
2. **Feature Detections, Animations & DOM Cache** (`// Feature detections`, `// DOM Elements`): Cached element references (`btnSendEl`, `btnStopEl`, `promptInputEl`, `messageListEl`, etc.).
3. **API & Session Meta Helpers** (`// API helper`): `apiFetch()`, `syncBusyStartedAt()`, `mergeSessionMeta()` (propagating `nodeId`/`nodeLabel`/`nodeOnline`/`offline` and `pendingPermissionCount`/`pendingQuestionCount`), `getSessionPendingApprovalCount()`, `showToast()`, device helpers (`getLocalNodeLabel()`, `getNodeById()`, `getNodeLabel()`, `isNodeOnline()`, `getSessionNodeId()`, `getActiveNodeId()`, `isActiveNodeOffline()`, `isSpokeBelowM2()`, `getNodeDefaults()`, `appendNodeIdQuery()`), `formatActiveChatSubtitle()`, `renderAcpStatus()`.
4. **Theme, Verbosity & Responsive Drawers** (`// Theme management`, `// Responsive sidebar/inspector drawers`): `applyTheme()`, `applyVerbosity()`, `updateBackdrop()`.
5. **Native Popovers, Model/Orchestrator & Handoff Controls** (`// Native Popover Dropdown Controller`): `getProviderTargetNodeId()`, `getProviderStatusForNode()`, `getOpenCodeAvailabilityForNode()`, `ensureTurboModeOption()` (injecting `Turbo` into live `agy` Mode dropdowns), `handleMenuSelection()`, `updateActiveModelState()`, `renderOrchestratorComposerBars()`, `renderHandoffStageBar()`, `stageBackendSwitch()`, `cancelPendingBackendSwitch()`, `openHandoffContextDialog()`, `renderProviderDropdown()` (grays out `#provider-trigger.is-unavailable` and disables OpenCode menu items when the active host lacks `opencode acp`), `renderOpenCodeModelMenu()`, `syncComposerControls()`, `syncSendButtonState()`.
6. **Sidebar Projects, Rename, Context Menu & Chat List** (`// Sidebar Project Folders`, `// Rendering Sidebar Conversations`): `buildProjectFilterOptions()`, `renderWorkspaceFilterMenu()`, `renderDeviceFilterBar()`, `renderSidebarDeviceFilter()`, `syncActiveChatHeaderControls()`, `openRenameChatDialog()`, `openChatContextMenu()`, `toggleArchiveSession()`, `buildSidebarChatRow()`, `renderChatList()`.
7. **Message Feed & Live Streaming Renderer** (`// Rendering Message Feed`):
   - Activity/leaf blocks: `renderActivityBlockNode()`, `renderActivityGroup()`, `renderPlanModeBlock()`, `buildCompactionMarkerEl()`, `renderReadsBlock()`, `renderCommandsBlock()`, `renderGenericToolCard()`, `buildDiffTable()`, `renderInlineEdit()`, `renderSubagentGroup()`, `renderChecklistCard()`, `renderLiveQuestionCard()`, `renderQuestionCard()`, `renderPermissionCard()`.
   - Banners & messages: `buildProviderSwitchBannerEl()`, `buildForkBannerEl()`, `buildTurnMetricsView()`, `getUserCollapseInfo()`, `buildUserPreviewMarkdown()`, `buildAssistantChildSpecs()`, `patchAssistantMessageEl()`, `buildMessageEl()`, `syncWorkingElapsedTimer()`, `syncTailStreamingElements()`, `scheduleTailPatch()`, `renderMessages()`, `loadOlderMessages()`.
   - Draft stage: `buildDraftProjectOptions()`, `openNewChatDraft()`, `renderNewChatDraftStage()` (compact single-column `.draft-project-card` row layout on desktop / 2-line grid on `<= 640px`), `renderWelcomeEmptyState()`.
   - Clipboard: `writeClipboardText()`, `copyIconWithFeedback()`, `getAssistantMessageCopyText()`.
8. **Markdown & Safe Image Renderer** (`// Safe DOM-Built GFM Markdown Renderer`): `buildWorkspaceRawUrl()`, `resolveMarkdownImageSrc()`, `tryReadMarkdownImage()`, `tryReadHtmlImgTag()`, `buildImageNode()`, `buildLinkNode()`, `parseTableCells()`, `buildMarkdownCodeBlock()`, `renderMarkdownToFragment()`.
9. **Right Workspace Inspector & Resizer** (`// Right Draggable Workspace Panel`, `// Draggable Right Sidebar Resizer`, per-node cache helpers `treeCacheKey()`/`fileCacheKey()`/`getCurrentEnvKey()` + `nodeId` query forwarding + offline placeholders):
   - Environment & Quota: `refreshEnvironment()`, `renderEnvironmentPane()`, `syncQuotaNow()`.
   - Changes: `refreshChanges()`, `renderChangesPane()`, `buildDiffMeterEl()`.
   - Files: `refreshFileTree()`, `loadWorkspaceFile()`, `openWorkspaceFileInInspector()`, `renderFilesPane()` (displays `.file-external-badge` `"External"` in `.pane-subbar-left` and `.pane-tree-summary-path` when `fileData.external || fileData.source === "external"`, plus `isExternalFilePath()` in `renderReadsBlock()`).
   - Terminal: `termCacheKey()`, `getActiveTerminalCwd()`, `ensureTerminalSession()` (`?nodes=1&nodeId=...`, `4401`/`4403`/`4404`/`4429`/`4502`/`4503`/`4504` loop guards, `backend` badge, socket cap 6), `renderTerminalPane()` (offline & local/spoke `4403` `--no-terminal` flat states), `contractPath()` (`/Users/` & `C:\Users\`).
   - Swarm: `syncSwarmBadges()`, `refreshSwarm()` (never cache-skipping `{ available: false }`, triggered immediately on live WS `session_update` `swarmTool: true` and on `turn_done` when viewing Swarm with `!available`), `openSwarmBoard()`, `buildSwarmGraphSnapshot()`, `buildSwarmGraphSvg()`, `buildSwarmMessageCard()`, `buildSwarmPlaybackBar()`, `stopSwarmPlayback()`, `startSwarmPlayback()`, `stepSwarmPlayback()`, `setSwarmPlaybackLive()`, `renderSwarmPane()` (`[Board | Graph]` sub-view switcher, `/swarm board` & `/swarm graph` client-side slash commands + global `Alt+S` toggle shortcut, Option A `--bg-surface` cards on `--bg-canvas` feed + `--bg-sidebar` collapsible Roster with rotating caret and full-card filter click, fence-safe long-post preview with in-place border-top `.swarm-expand-btn` toggle, deterministic hub-and-spoke inline SVG Mention Graph filtering non-member `@tokens` + `@all` broadcasts, and chronological playback scrubber).
   - Orchestration: `renderWorkspacePanel()`, `switchInspectorTab()`, `openInspectorToTab()`, `applyInspectorWidth()`.
10. **Attachments & Dialogs** (`// Attachments & Dialogs`): `renderAttachmentChips()`, `openFilePickerDialog()`, `openFolderDialog()`, `openCreateFolderDialog()`.
11. **Rich-Text Composer, Slash Menu, Queue & Send/Cancel** (`// Slash commands & Prompt Send / Cancel`): `serializeComposerToMarkdown()`, `getComposerMarkdown()`, `syncComposerEmptyState()`, `tryApplyComposerInputRules()`, `renderQueuedMessagesBar()`, `cancelActiveTurn()`, `sendPromptText()`, `handleSendOrCancelClick()`.
12. **Live Session Lifecycle & WebSocket** (`// Live Session Lifecycle & WebSocket Subscription`): `applyThreadSwitchedToSession()`, `refreshRemoteInventoryState()`, `scheduleRemoteInventoryRefresh()`, `connectAcpWebSocket()` (`?nodes=1`), `mergeDiskPageIntoSession()`, `reconcileCachedSession()`, `selectSession()`, `createAndOpenNewChat()`, `forkConversation()` (retaining remote `nodeId`/`nodeLabel`/`nodeOnline`/`offline`). Handles `node_status` (updating `state.nodes` including `gitSha`/`updateStatus`, clearing offline spoke busy/pending state, triggering reconnect inventory reconcile without mutating `state.acpStatus`, and preserving remote session `busy` on local `acp_status` disconnects), `inventory_updated`, background permission/question dot sync, and tail-scoped assistant `tailMessage` upserts (`idx > lastUserIdx` + `EPHEMERAL_LIVE_MSG_ID_RE`).
13. **Top-Level Views, Settings, Devices, Usage Controller & Boot** (`// Top-level Views`, `// Devices & Pairing Dialog`, `// Native Usage & Quota UI Controller`, `// Boot`): `setView()`, `syncSettingsModelAndEffortOptions()`, `applySettingsPayload()`, `syncSettingsUIFromState()`, `formatDefaultModeSummary()`, `getAgyModeDescription()` (rewriting composer `#mode-menu-container` & `#set-default-mode` descriptions dynamically for Hub & Spokes), `renderDevicesPanel()` + `formatCustomizationsSummaryText()` (including opt-in `#set-sync-global-customizations`, `#btn-sync-customizations-now`, both `agy` + `opencode` live status/errors, `gitSha`, capability/update/rules-skills sync badges, **Restart ACP**, **Update**, and per-spoke `.device-machine-config` editor), `renderSidebarNodesStatus()`, `renderOfflineSpokeBanner()`, `openPairDeviceDialog()`, `renderPairDialogResult()` (plus `formatAutostartCommand()` `#pair-autostart-cmd`), `#btn-restart-local-acp`, `renderAllChatViews()`, `initApp()` (`nodeDefaults`, `skillCommandsByNode`). Also keep `apiFetch()` sending `X-AgyRemote-MultiNode: 1` and `usage_ui.js` forwarding the `device` URL/query filter (`all | local | <nodeId>`).

### [public/styles.css](public/styles.css) Section Order

Search by `/* ... */` header:
1. `:root` palette & typography tokens → `/* App Shell 3-Pane Layout */` → `/* Left Sidebar */` → `/* Main Area */` → `/* Message Feed */`
2. Block renderers: `/* Thinking & Tool Disclosure Cards */` → `/* Code Block */` → `/* Step Checklists (Docked & Inline) */` → `/* Line-Numbered Inline File Edits */` → `/* Low-Verbosity Collapsed Activity Group */` → `/* Plan Mode Transition Banner */` → `/* Unified Single-Chat Provider Switch Banner */` → `/* Consolidated Command & File-Read Groups */` → `/* Subagent Batch */` → `/* Agent Elicitation / Question Card */` → `/* GFM Table & Callouts */` → `/* Mock Permission Request Card */`
3. Composer & popovers: `/* Composer */` → `/* Live Rich-Text Markdown Composer */` → `/* Native Popover Menus per modern-web-guidance */`
4. Inspector & views: `/* Right Inspector Sidepanel */` → `/* Changes Overview List */` → `/* File Tree */` → `/* Interactive VT100/xterm Terminal Pane */` → `/* Context & Environment Pane */` → `/* Preview-Only Settings View */` → `/* Toast */` → `/* Responsive Drawers */`
5. Additions & overlays: `/* Live ACP, Terminal, Dialog & Empty State Additions */` (`.send-btn.is-stop`, `.send-btn.is-queue`, `.stop-btn`) → `/* Native Modal Dialogs */` → `/* Orchestrator Bar, Proceed Action Bar & Settings Roles */` → `/* Topbar Title Row, Rename & Archived Badge */` → `/* Project Folders, Archived Section & Context Menu */` → `/* Compaction Dividers */` → `/* Context Window Stacked Bar */` → `/* Workerless New Chat Draft Stage */` → `/* Live Working Activity Motion & Spinner */` → `/* Live Swarm Board UI */` → `/* Native Usage & Quota Analytics View */`

---

## 3. Design Tokens & Reusable UI Primitives

### Palette & Typography Tokens (`:root` in [public/styles.css](public/styles.css))

All colors use native `light-dark(...)` pairs (warm parchment light / warm charcoal dark):

- **Surfaces**: `--bg-canvas`, `--bg-sidebar`, `--bg-surface`, `--bg-surface-hover`, `--bg-user-bubble`, `--bg-code`, `--bg-popover`, `--bg-input`
- **Borders**: `--border`, `--border-subtle`, `--border-strong`
- **Text**: `--text-primary`, `--text-secondary`, `--text-muted`
- **Accents & Status**: `--accent` (terracotta), `--accent-hover`, `--green`, `--amber`, `--red`, `--blue`, `--purple`
- **Semantic Tints (solid, never `color-mix` / `--*-soft`)**: `--diff-add-bg`, `--diff-del-bg`, `--usage-tint-blue`, `--usage-tint-green`, `--usage-tint-amber`, `--usage-tint-red`, `--usage-tint-purple`
- **Elevation, Type & Radii**: `--shadow-sm`, `--shadow-lg`, `--font-sans` (`Google Sans`), `--font-mono` (`Google Sans Code`), `--sidebar-width` (`264px`), `--inspector-width` (`460px`), `--radius-md` (`11px`), `--radius-lg` (`16px`). Use only `font-weight: 400` or `500`.

### Standard Reusable Primitives

- **Native Popover Menus**:
  ```html
  <div class="dropdown-wrap">
    <button id="my-trigger" class="composer-pill-btn" type="button"
      aria-haspopup="menu" aria-expanded="false"
      commandfor="my-menu" command="toggle-popover">...</button>
    <div id="my-menu" class="menu-popover menu-up" popover="auto">
      <div focusgroup="menu nomemory" aria-labelledby="my-trigger" data-menu-kind="my-kind">
        <!-- Radio/selection items use role="menuitemradio" aria-checked="true|false" (gets checkmark gutter) -->
        <!-- Action items omit role="menuitemradio" and use <svg class="menu-item-icon"> + <span>Label</span> -->
      </div>
    </div>
  </div>
  ```
- **Native Modal Dialogs**: Use `<dialog class="ui-dialog">` (or `ui-dialog-medium` / `ui-dialog-wide`, optionally `closedby="any"`). Put scrollable form content inside `.dialog-body-scroll` (children get `flex-shrink: 0` automatically) and set `min-width: 0` on `.ui-input` / `.ui-select` inside CSS grids. `.ui-dialog-wide` / `.ui-dialog-medium` drive form scrolling via `--dialog-max-h` + `:has(> form) { display: block; }` and concrete `max-height: calc(var(--dialog-max-h, 88dvh) - 2px)` on `> form` (never use `max-height: 100%` + `min-height: 0` on `> form` inside a `fit-content` flex `<dialog>`, which collapses `<form>` to 0px height). Also `.settings-panel` uses `max-width: 1040px; width: 100%;` with `white-space: nowrap` on single-action `.setting-row` / Device buttons so Settings rows do not wrap or sit cramped.
- **Buttons & Feedback**: `.icon-btn`, `.icon-btn-xs`, `.topbar-btn`, `.composer-icon-btn`, `.composer-pill-btn`, `.secondary-btn`, `.queued-msg-btn` (`.is-primary`), `.stop-btn`, `.send-btn` (`.is-stop`, `.is-queue`), and transient toasts via `showToast(msg)`.

---

## 4. State Ownership, Composer State Machine & Sync Hooks

### Global vs. Per-Session State (`state` in [public/app.js](public/app.js))

- **Global UI state (persists across chat switches unless explicitly reset)**:
  - `promptInputEl` contenteditable DOM, `state.attachments`, `state.pendingExtraDirs`, `state.pendingBackendSwitch`
  - `state.activeView` (`"chat" | "usage" | "settings"`), `state.inSettings`, `state.inUsage`
  - `state.draftNewChat`, `state.draftProject`, `state.draftProvider`
  - `state.activeInspectorTab`, `state.workspaceFilter`, `state.providerFilter`, `state.deviceFilter`, `state.draftDeviceFilter`, `state.searchQuery`, `state.collapsedProjects`, `state.archivedExpanded`
  - `state.settings`, `state.acpStatus`, `state.providers`, `state.providerCatalogs`, `state.sessions`, `state.projects`, `state.workspaces`, `state.nodes`, `state.localNodeLabel`, `state.nodeDefaults`, `state.skillCommandsByNode`
- **Per-session state (`state.loadedCache.get(sessionId)` / `state.activeSession`)**:
  - `sessionId`, `activeSessionId`, `provider`, `nodeId`, `nodeLabel`, `nodeOnline`, `offline`, `cwd`, `projectId`, `projectName`, `projectKey`, `projectCwd`, `projectWorkspacePaths`
  - `busy`, `busyStartedAt`, `compacting`, `acpAttached`, `awaitingProceed`
  - `messages`, `queuedMessages`, `pendingPermissions`, `pendingQuestions`, `modelState`, `configOptions`, `availableCommands`, `usage`, `liveChecklist`, `forkedFrom`, `thread`

### Required Sync Hooks After Mutations

| When you change... | Call... |
| --- | --- |
| Session fields from HTTP/WS payloads | `mergeSessionMeta(target, payload)` (preserves `cwd: ""` isolation and `busyStartedAt`) |
| `sess.busy`, `sess.queuedMessages`, or composer draft/attachments | `renderQueuedMessagesBar()` + `syncSendButtonState()` (and `renderChatList()` if sidebar busy/unread dots change) |
| Rich-text `#prompt-input` DOM programmatically | `syncComposerEmptyState()` (also triggers `syncSendButtonState()`) |
| Streaming assistant turn updates | `scheduleTailPatch({ immediate, scrollMode })` → `flushTailPatch()` → `patchAssistantMessageEl()` — never replace `<article class="msg-assistant">`; preserve `_blockKey`, `_blockSig`, `copyDetailsOpenState()`, lazy `el._hydrate`, and use `scrollMode: "smooth"` for user sends vs `"sticky"` for streamed assistant chunks |
| User send, backend switch & optimistic dedup | `sendPromptText()` → `upsertUserMessageOnSession()` / `applyThreadSwitchedToSession()` (deduplicates optimistic bubble against HTTP `202` `userMessage` and WS `user_message`, applies immediate `busy` + `userMessage` on `{ switched: true }`, updates `listItem.busy` + `renderChatList()`, rolls back on error; `messagesReconciled` preserves earlier segments/banners via `segmentPrefix`) |
| Active session or draft switch | `selectSession()` / `openNewChatDraft()` → `renderAllChatViews()`, `syncComposerControls()`, `syncActiveChatHeaderControls()`, `renderWorkspacePanel()` |
| Top-level view switch | `setView("chat" \| "usage" \| "settings")` |

### Composer Send / Stop / Queue Button State Machine (`syncSendButtonState()`)

- **Idle (`!sess?.busy`)**: `#btn-stop` is `hidden`; `#btn-send` submits immediately.
- **Busy + empty composer (`sess.busy && !hasComposerDraft()`)**: `#btn-stop` is `hidden`; `#btn-send.is-stop` cancels the active turn (`cancelActiveTurn()`).
- **Busy + non-empty draft or attachment (`sess.busy && hasComposerDraft()`)**: `#btn-stop` is visible (cancels active turn) **and** `#btn-send.is-queue` queues the draft (`POST /api/sessions/:id/prompt` with `queueIfBusy: true`).

---

## 5. Extending the Frontend Mock-DOM Tests

UI behavior is verified without a browser by [test/frontend_syntax.test.js](test/frontend_syntax.test.js) and [test/usage_ui.test.js](test/usage_ui.test.js):

1. **DOM ID boot contract**: Test 2 in [test/frontend_syntax.test.js](test/frontend_syntax.test.js) parses every `id="..."` from [public/index.html](public/index.html) and boots `public/usage_ui.js` + `public/app.js` against them. Whenever you add a `document.getElementById("new-id")` in `app.js`, either add `id="new-id"` to `public/index.html` or guard against `null`.
2. **Adding behavior assertions in `test/frontend_syntax.test.js`**:
   - Test 3 evaluates `public/app.js` via `vm.runInNewContext(js + "\nglobalThis.__testExports = { ... };", win, ...)`, exposing internal helpers on `const ex = win.__testExports`.
   - Add any new internal helper you want to unit-test to that `__testExports` list.
   - Mock HTTP responses inside the test's `fetch` stub (`win.__fetchLog` records every request) and inject live WebSocket events with `fakeWs.emitMessage({ sessionId, type, ... })`.
   - Build any DOM nodes you later query via `document.createElement(...)` (not `innerHTML`), and use simple tag or single `.class` selectors in `querySelectorAll(...)` (filter attributes via `.dataset` in JS).
3. **CSS restraint enforcement**: Test 3 reads `public/styles.css` directly and asserts against all banned patterns (`color-mix(`, `--*-soft`, `text-transform: uppercase`, `font-weight: 600|700`, `blur(`, `transition: ... allow-discrete`, `caret-blink`, `.plan-mode-banner.is-enter`, etc.).

### Verification Commands

```bash
# 1. Syntax check all JS files
for f in server.js lib/*.js public/*.js test/*.js; do node --check "$f" || exit 1; done

# 2. Full zero-dependency unit & UI test suite
npm test

# 3. CSS restraint check
grep -nE "color-mix\(|--[a-z0-9-]+-soft|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|transition:[^\n;]*allow-discrete" public/styles.css || echo "CSS_RESTRAINT_OK"
```
