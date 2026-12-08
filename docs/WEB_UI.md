# AgyRemote Web UI Guide (`public/*`)

Navigation map, CSS restraint rules, `:root` palette tokens, reusable DOM/popover/dialog primitives, state ownership, sync hooks, and `MockEl` test recipes for editing [public/](../public/index.html). Also read [AGENTS.md](../AGENTS.md) before committing.

---

## 1. Workflow, Restraint Rules & Browser Compatibility

- **Instant Hot Reload**: `servePublicFile()` in [server.js](../server.js) serves `public/*` with `Cache-Control: no-store`. Frontend-only edits take effect immediately on browser refresh — **do not** bump root `package.json` or request `systemctl --user restart agyremote.service` unless `server.js` or `lib/*` also changed.
- **Zero External Dependencies**: Vanilla browser ESM, HTML5 `<dialog>` / `popover="auto"`, modern CSS (`light-dark(...)`, container queries) only.
- **CSS & Aesthetic Restraint Rules (enforced by [test/frontend_syntax.test.js](../test/frontend_syntax.test.js))**: [public/styles.css](../public/styles.css) uses a flat, high-legibility Claude-inspired aesthetic. **NEVER introduce**:
  - `color-mix(...)` or `--*-soft` custom properties
  - `text-transform: uppercase` or `font-weight: 600` / `700` (use `400` or `500` matching Google Sans `wght@400..500`)
  - `blur(...)` / `backdrop-filter` glassmorphism or semi-transparent card washes
  - Shorthand `transition: ... allow-discrete` (use separate `transition-behavior: allow-discrete;` declaration)
  - AI-style centered hero empty states, gradient fade `mask-image` overlays, topbar progress sweeps, stop-button ping halos, `.plan-mode-banner.is-enter` terracotta overrides, streaming typing carets (`caret-blink`), Orchestrator phase prose banners (`**[Switched to ...]**`), or per-message enter animations (`view-rise-in` on `.msg-user`/`.msg-assistant` or `.chat-enter`)
- **Browser Compatibility**: Wrap `querySelectorAll(...)` with `Array.from(...)` or `[...]` before Array methods; use `writeClipboardText()` instead of raw `navigator.clipboard.writeText(...)` (HTTP LAN origins); guard `Node.contains()` on selection/focus targets with `safeNodeContains()` (Gecko anonymous/restricted wrappers).

---

## 2. Frontend File & Subsystem Map

### Files Overview

| File | Role |
| --- | --- |
| [public/index.html](../public/index.html) | Single-page shell, pre-paint `<head>` theme/accent/bg/custom-vars restore script, inline `.svg-sprite` (`#ms-*`, `#brand-gemini`, `#brand-claude`, `#brand-agyremote`), sidebar/topbar/composer/inspector/Usage containers, and native `<dialog>` / `popover` overlays |
| [public/app.js](../public/app.js) | State store, REST/WS client, sidebar/projects, Option A composer draft project picker, Move/Merge searchable pickers, streaming message feed, Markdown/image/MathML integration, 5 inspector tab controllers, composer/queue/fork, and Settings |
| [public/styles.css](../public/styles.css) | Complete `light-dark(...)` design system, accent & bg presets, mobile (`<= 780px` / `<= 640px`) drawer/overflow containment, WAAPI keyframes, component rules |
| [public/math_renderer.js](../public/math_renderer.js) | Zero-dep IIFE exposing `globalThis.AgyMath` (`tryReadInlineMath`, `matchDisplayMathBlock`, `isDisplayMathStartLine`, `parseLatexToAst`, `renderLatexToMathML`) to compile LaTeX to native MathML Core |
| [public/usage_ui.js](../public/usage_ui.js) | Zero-dep IIFE exposing `globalThis.AgyUsage` (`createUsageController`, `renderBurnHistogram`, `getModelBrand`, `getChatModelBrands`, `renderModelLabel`, `setUsageChildRowsExpanded`) |
| [public/terminal_emulator.js](../public/terminal_emulator.js) | Zero-dep VT100/xterm parser & incremental renderer (`TerminalBuffer`, `TerminalView`) |
| [public/login.html](../public/login.html) | Self-contained login page posting to `POST /api/login` |

### [public/index.html](../public/index.html) Landmarks

- **Left Sidebar (`#sidebar`)**: Brand + `#btn-command-palette` (`#cmd-palette-kbd`), `#sidebar-resizer`, Workspace filter popover, `#sidebar-device-filter` (hidden when `state.nodes.length === 0`), `#sidebar-provider-filter` (disabling `#filter-provider-opencode.is-unavailable` when the active device lacks OpenCode), `#chat-list` (project folders with `.project-node-tag` on remote projects, amber `.chat-approval-dot` / green `.chat-busy-dot` / orange `.unread-dot` siblings + collapsed folder bubbling, archived section), footer (`#acp-status-text`, `#server-version-text`, `#opencode-status-meta`, `#nodes-status-list`, `#btn-open-usage`).
- **Chat View (`#view-chat`)**: `.topbar` (`#active-chat-title`, `#btn-rename-active-chat`, `#btn-archive-active-chat`, `#active-chat-archived-badge`, `#btn-unarchive-active-chat`, `#active-chat-cwd` showing `Project · Node`, `#btn-inspector-toggle`), `.message-stage` (`#message-scroll` → `#message-list`, calm `.new-chat-draft` prompt lead, `#btn-scroll-bottom`), `.composer-region` (`#docked-checklist`, `#orchestrator-proceed-bar`, `#handoff-stage-bar`, `#offline-spoke-banner`, `#queued-messages-bar`, `#composer-card` → `#slash-menu`, `#attachment-chips`, `#prompt-input`, `.composer-bar` with Attach / `#draft-project-dropdown-wrap` `[#draft-project-trigger, #draft-project-menu, #draft-project-search, #draft-project-device-chips, #draft-project-list, #draft-project-new-folder-btn]` / Provider / Mode / Model / Effort / Orchestrator + `#btn-stop` + `#btn-send`).
- **Usage View (`#view-usage`)**: `.usage-header`, `.usage-scroll` wrapping `.usage-controls-inner` (`.usage-tabbar`, `#usage-active-window-chip`, rolling presets, `#usage-custom-since-popover`, context-aware `#usage-filters-row`, `#usage-device-filter`, `#usage-group-toggle`, `#usage-cutoff-label`) and `#usage-tab-content` (`max-width: 1120px`, Hero `.usage-quota-grid`, 3 `.usage-summary-grid` KPI tiles, `.usage-monitor-card`, `renderBurnHistogram` with `Chart | Table` `.usage-hist-view-btn`, aligned Per-Chat/Models tables with `.usage-disclosure-spacer`, `.usage-chat-title-row`, `.usage-chat-meta`, multi-provider `.usage-chat-brand-icons`, `setUsageChildRowsExpanded()`).
- **Right Inspector (`#inspector`)**: 5 tabs (`environment`, `changes`, `swarm`, `terminal`, `files`; unknown tabs fall back to `"environment"`).
- **Popovers & Modals**: `#file-picker-dialog`, `#folder-dialog`, `#create-folder-dialog` (`Existing folder | Create new folder` + `#fs-browse-list` + `#create-folder-device`), `#chat-item-menu` (`popover="auto"`), `#project-item-menu` (`popover="auto"`), `#move-chat-project-dialog` & `#merge-project-dialog` (`createSearchableProjectPicker()`, `"No folder"` subtitle), `#rename-project-dialog`, `#remove-project-dialog`, `#device-item-menu` (`popover="auto"`, two-step revoke + `?preserveUsage=1`), `#rename-chat-dialog`, `#usage-chat-dialog`, `#usage-calibrate-dialog` (incl. Retired History Merge & Confirm Purge), `#handoff-context-dialog`, `#settings-dialog` (`closedby="any"`, `#settings-nav` `aria-current="page"` across `General` [incl. Accent/Background palette controls], `Models & Agent`, `Permissions & Sandbox`, `ACP & Quota`, `Storage & Retention`, `Devices`, `Security`), `#pair-device-dialog`, `#command-palette-dialog`, `#ui-tooltip` (`popover="hint"`), and `#toast-region` (`popover="manual"`).

### [public/app.js](../public/app.js) Section Order (13 Sections)

1. **Constants, Fallbacks & `state`**: `CLIENT_SLASH_COMMANDS`, `FALLBACK_SLASH_COMMANDS`, `FALLBACK_CONFIG_OPTIONS` (omitting retired models), `LEGACY_MODEL_LABELS`, `MAX_ATTACH_FILE_BYTES`, `readPersistedChatId()`/`persistActiveChatId()`, `state`, `loadCollapsedProjects()`.
2. **Feature Detections, Animations & DOM Cache**: `canTransitionDisplay()`, `supportsTopLayerExit()`, cached DOM refs.
3. **API & Session Meta Helpers**: `isMissingRoute404()`, `apiFetch()` (`X-AgyRemote-MultiNode: 1`), `syncBusyStartedAt()`, `mergeSessionMeta()`, `getSessionPendingApprovalCount()`, `showToast()`, device helpers, `formatActiveChatSubtitle()`, `renderAcpStatus()`.
4. **Theme, Appearance Colors, Verbosity, Drawers, Tooltips, Shortcuts & Command Palette**: `applyTheme()`, `ACCENT_PRESET_COLORS`, `BG_PRESET_COLORS`, `applyAppearanceColors()`, `readStoredAppearanceColors()`, `computeCustomAccentVars()`, `computeCustomBgVars()`, `getContrastingFg()`, `applyVerbosity()`, `updateBackdrop()`, `toggleSidebar()`, `toggleInspector()`, tooltip helpers, `scoreFuzzyMatch()`, `openCommandPalette()`/`closeCommandPalette()` (`@starting-style` + `transition-behavior: allow-discrete;` + `[data-closing]` fallback + mid-close re-open guard), `handleGlobalKeydown()` (skips `.term-stage`/`.term-input`).
5. **Native Popovers, Model/Orchestrator & Handoff Controls**: `getProviderTargetNodeId()`, `getOpenCodeAvailabilityForNode()`, `ensureProviderCatalog()`, `getModelBrand()` (`"gemini"` on Gemini & native orchestrator presets, `"agyremote"` on `Orchestrator (Custom)`, `"claude"` on Claude, `null` on OpenCode), `ensureTurboModeOption()`, `stageBackendSwitch()`, `openHandoffContextDialog()`, `syncComposerControls()`, `syncSendButtonState()`.
6. **Sidebar Projects, Pickers, Menus & Chat List**: `buildProjectFilterOptions()`, `buildProjectCandidatesForNode()`, `resolveOrRegisterProjectId()` (resolving folderless or `mode: "folderless"` fallback), `createSearchableProjectPicker()`, `applyChatMetaEvent()`, `openMoveChatProjectDialog()`, `animateArchiveChatRow()`, `buildSidebarChatRow()` (hover/focus prefetch), `renderChatList()`.
7. **Message Feed & Live Streaming Renderer**:
   - Disclosures & banners: `beginBottomScrollAnchor()`, `animateCollapsiblePanel()`, `wireAnimatedDetails(det, { hydrate, onToggle })` (incl. `_setExpanded()` + `.ctx-consumers` + `.changes-all-card`), `getPlanModeBlockInfo()` & `renderPlanModeBlock()` (`PLAN_MODE_TOOL_RE` on `name` & `title`, major-title-only `"Entered plan mode"` / `"Entered execution mode"` without `.plan-mode-sub`), `renderActivityGroup()`, `buildDiffTable()`, `renderChecklistCard()`, `renderQuestionCard()`, `renderPermissionCard()`.
   - Messages & Draft Stage: `buildTurnMetricsView()`, `getUserCollapseInfo()`, `patchAssistantMessageEl()`, `scheduleTailPatch()`, scroll position memory, Option A Composer Picker (`readLastDraftProject()`, `saveLastDraftProject()`, `findPreferredLinuxNodeId()`, `buildDraftProjectOptions()`, `resolveDefaultDraftProject()`, `syncDraftProjectControl()`, `renderDraftProjectMenu()`, `openNewChatDraft()`), `writeClipboardText()`, `getAssistantMessageCopyText()`.
8. **Markdown, Safe Images & LaTeX MathML Renderer**: Pure-DOM GFM Markdown, `resolveMarkdownImageSrc()`, `buildDisplayMathNode()` (Copy LaTeX), O(N) guarantees, closed ```` ```math ```` / `$$` / `\[` / `\begin{...}`, loose/`start=N` `<ol>`.
9. **Right Workspace Inspector & Pane Resizers**:
   - `Environment`: `refreshEnvironment()` (`state.envCache` + `reqId === reqSeq` loading deadlock recovery), `renderEnvironmentPane()` (`.ctx-consumers` WAAPI disclosure + `state.ctxConsumersExpanded`, `.sync-btn` links, `% used` quota bars).
   - `Changes`: `animateChangesTransition()`, `renderChangesPane({ transition })` (`.changes-main-stage` / `.changes-exit-ghost` WAAPI transitions, `.changes-all-card` + `_setExpanded()`).
   - `Files`: Workspace-first rail ordering, `.pane-rail-cwd`, `"Back to workspace"`, `.file-external-badge`, SVG Preview/Raw toggle.
   - `Terminal`: `termCacheKey()`, `getActiveTerminalCwd()`, `ensureTerminalSession()` (`?nodes=1&nodeId=`, reconnect guards on `4401`/`4403`/`4404`/`4429`/`4502`/`4503`/`4504`), `contractPath()`.
   - `Swarm`: `Board | Graph`, `/swarm board|graph`, `Alt+S`, Option A cards, fence-safe preview collapse, SVG Mention Graph, Playback scrubber.
10. **Attachments & Dialogs**: Multi-file up to `6 MiB` (`attachLocalFile()`), picker/folder/Add-project dialogs.
11. **Rich-Text Composer, Slash Menu, Drafts, Queue & Send/Cancel**: `serializeComposerToMarkdown()`, `state.composerDrafts`, `restoreFailedSendDraft()`, `sendPromptText()`, `cancelActiveTurn()`.
12. **Live Session Lifecycle & WS**: `refreshRemoteInventoryState()` (captures active `projectKey`/`projectName`/`cwd` prior to cache mutation), `mergeDiskPageIntoSession()`, `reconcileCachedSession()`, `startSessionHistoryFetch()`, `prefetchSessionHistory()` (non-aborted `GET /history`), `selectSession()` (`RECONCILE_FRESH_MS = 5000`), `forkConversation()`, `node_status`/`inventory_updated` handlers, tail-scoped `tailMessage` upserts (`EPHEMERAL_LIVE_MSG_ID_RE`).
13. **Top-Level Views, Settings, Storage, Devices, Usage Controller & Boot**: `setView()`, `openSettingsView()`/`closeSettingsModal()`, `loadStoragePanelData()`, `revokeDeviceNode()`, `initApp()`.

### [public/styles.css](../public/styles.css) Section Order

`/* ... */` markers: `:root` palette & typography + `[data-accent]`/`[data-bg-theme]` → `/* App Shell 3-Pane Layout */` → `/* Left Sidebar */` → `/* Main Area */` → `/* Message Feed */` → block renderers (`/* Thinking & Tool Disclosure Cards */` .. `/* Mock Permission Request Card */`) → `/* Composer */` → `/* Live Rich-Text Markdown Composer */` → `/* Native Popover Menus per modern-web-guidance */` → inspector panes → `/* Settings Modal Dialog */` → `/* Toast ... */` → `/* Responsive Drawers */` → additions (`/* Live ACP, Terminal... */`, `/* Orchestrator Bar... */`, `/* Project Folders... */`, `/* Context Window Stacked Bar */`, `/* Live Swarm Board UI */`, `/* Native Usage & Quota Analytics View */`, `/* Unfocused Window Dimming & Command Palette Dialog */`, `/* Desktop Hover & Focus Tooltips (popover="hint") */`, `/* LaTeX MathML Rendering */`, `/* Electron macOS Integrated Titlebar */`: when running in Electron macOS non-fullscreen via `:root[data-desktop-titlebar="macos-inset"]:not([data-desktop-fullscreen="true"])`, shifts `.sidebar-top` `padding-top: 46px`, marks `.sidebar-top`/`.topbar`/`.usage-header`/`.inspector-header` as `-webkit-app-region: drag` with `no-drag` on interactive controls/tabs/resizers, adds animated `84px` `padding-inline-start` traffic-light clearance when sidebar is collapsed or `<= 780px` mobile drawer mode, and keeps `12px` `.usage-header` padding at `<= 780px` while indenting `.usage-header-left` `72px`; [public/login.html](../public/login.html) adds matching `52px` body top padding and a `44px` fixed drag bar).

---

## 3. Design Tokens, Appearance Settings & Styling Conventions

- **Surface/Border/Text Tokens (`light-dark(...)`)**: `--bg-canvas`, `--bg-sidebar`, `--bg-surface`, `--bg-surface-hover`, `--bg-user-bubble`, `--bg-code`, `--bg-popover`, `--bg-input`, `--border`, `--border-subtle`, `--border-strong`, `--text-primary`, `--text-secondary`, `--text-muted`, `--shadow-sm`, `--shadow-lg`, `--sidebar-width` (`264px`), `--inspector-width` (`460px`), `--radius-md` (`11px`), `--radius-lg` (`16px`).
- **Accents, Claude Separation, Custom Appearance & Status**:
  - `--accent` (default terracotta, or `:root[data-accent="blue|emerald|violet|rose|amber|mono"]` / custom hex), `--accent-hover`, `--accent-fg` (auto-contrasting text/icon foreground on `--accent` fills instead of `#ffffff`), `:root[data-bg-theme="neutral|slate|sepia"]` or custom derived canvas/surface tokens + `.setting-row-palette` / `.appearance-swatch-btn` controls in Settings → General, restored pre-paint in `<head>` via `agyremote-accent-preset`, `agyremote-bg-preset`, `agyremote-custom-theme-vars`, and `agyremote-custom-color-scheme`.
  - **Claude Color Separation**: Keep fixed `--claude: light-dark(#c96442, #d97757);` and `--usage-tint-claude: light-dark(#f9eee9, #2e201b);` on `.model-brand-icon.is-claude`, `.usage-pool-icon.is-claude`, `.usage-quota-row.is-pool-claude.is-selected`, `.usage-split-seg.is-claude`, `.usage-legend-swatch.is-claude`, `.usage-badge.is-claude`, and histogram Claude bars (keeping `#brand-agyremote`/`.brand-icon` bound to `var(--accent)`).
  - Status & Tints: `--green`, `--amber`, `--red`, `--blue`, `--purple`, `--diff-add-bg`, `--diff-del-bg`, `--usage-tint-*`, `--selection-bg`, `--scrollbar-thumb*`.
- **Desktop Interaction Physics**: Keep `button { cursor: default; }`, `.ui-select` (`-webkit-appearance: none; appearance: none; cursor: default;` outside `@supports (appearance: base-select)`), `cursor: pointer;` strictly for `a[href]`/`.inline-link-btn`/`.md-file-link` with zero underline, chrome-only `user-select: none` (`input, textarea, [contenteditable] { user-select: text; }`), `:active` press scaling (`0.97` / `0.988`, `scale: 1` for reduced motion), subtle `body.window-unfocused` dimming, and `:focus-visible` outlines reserved for keyboard controls (never text inputs or `tabindex="-1"` headings).
- **Specific Conventions**:
  - `.plan-mode-banner`: Both enter & exit use `var(--green)` (`amber` pending, `red` failed), standalone outside `.activity-group`, major-title-only (`Entered plan mode` / `Entered execution mode`, no sub-caption), lazy `_hydrate()`.
  - `.thinking-body`: Trim whitespace via `.trim()`.
  - Activity rows (`.tool-group`, `.tool-card`, `.inline-edit-card`, `.subagent-group`): Borderless summary rows matching `"Explored N files"`; borders only inside expanded child body.
  - `.swarm-agent-pill`: Plain colored `Google Sans` text (no pill border/background); `coordinator` → `var(--accent)`, `killed` → muted grey (never red). Option A flat cards (`--bg-surface` on `--bg-canvas`, fence-safe `.swarm-expand-btn`).
  - Action menus (`[focusgroup~="menu"]`): `::before` checkmark gutter strictly on `:is([role="menuitemradio"], [role="menuitemcheckbox"], [aria-checked])`; action items use `#ms-*` SVG icons without overwriting children (`#chat-menu-archive-label` + `#chat-menu-archive-icon`/`#chat-menu-restore-icon`).
  - Modal `<dialog>`: `.ui-dialog-{wide,medium}[open]:has(> form) { display: block; }` + `> form { max-height: calc(var(--dialog-max-h, 88dvh) - 2px); }` + `.dialog-body-scroll > * { flex-shrink: 0; }` (never `max-height: 100%` + `min-height: 0` on `> form` inside `fit-content` `<dialog>`).

---

## 4. State Ownership, Sync Hooks & Mock-DOM Testing

### Global vs. Per-Session State & Persistence

- **Global (`state`)**: `pendingExtraDirs`, `pendingBackendSwitch`, `activeView`/`inUsage`, `inSettings`/`activeSettingsPanel`, `draftNewChat`/`draftProject`/`draftProvider`, `activeInspectorTab`, `ctxConsumersExpanded`, sidebar/device/provider filters, `scrollPositions` (80-entry LRU), `prefetchInFlight`, `reconcileInFlight`, `envCache` (40-entry LRU), `settings`, `acpStatus`, `providers`, `providerCatalogs`, `sessions`, `projects`, `workspaces`, `nodes`, `localNodeLabel`, `nodeDefaults`, `skillCommandsByNode`.
- **Per-Chat Drafts & Active Chat**: `state.composerDrafts` + 20-entry/`64 KiB` `sessionStorage["agyremote.composerDrafts"]` (flushed on input/attachments/queue/`pagehide`); `restoreFailedSendDraft()` prevents overwriting a newly selected chat; `localStorage["agyremote.lastDraftProject"]` remembers New Chat project selection; active chat persists via `?chat=` (`history.replaceState` preserving `?view=usage&tab=` and `#hash`) → `sessionStorage["agyremote.activeChatId"]` → `localStorage` → newest active session.
- **Per-Session (`state.loadedCache.get(sessionId)` / `state.activeSession`)**: `sessionId`, `activeSessionId`, `provider`, `nodeId`, `nodeLabel`, `nodeOnline`, `offline`, `cwd`, `projectId`, `projectName`, `projectKey`, `projectCwd`, `projectWorkspacePaths`, `busy`, `busyStartedAt`, `compacting`, `acpAttached`, `awaitingProceed`, `messages`, `queuedMessages`, `pendingPermissions`, `pendingQuestions`, `modelState`, `configOptions`, `availableCommands`, `usage`, `liveChecklist`, `forkedFrom`, `thread`.

### Required Sync Hooks

| When you change... | Call... |
| --- | --- |
| Session fields from HTTP/WS payloads | `mergeSessionMeta(target, payload)` |
| `sess.busy`, `sess.queuedMessages`, or composer draft | `renderQueuedMessagesBar()` + `syncSendButtonState()` (+ `renderChatList()` if dots change) |
| Rich-text `#prompt-input` DOM programmatically | `syncComposerEmptyState()` |
| Streaming assistant turn updates | `scheduleTailPatch({ immediate, scrollMode })` → `flushTailPatch()` → `patchAssistantMessageEl()` (keep DOM identity, `_blockKey`/`_blockSig`, `copyDetailsOpenState()`, `el._hydrate`, `"smooth"` user vs `"sticky"` stream scroll) |
| User send, backend switch & optimistic dedup | `sendPromptText()` → `upsertUserMessageOnSession()` / `applyThreadSwitchedToSession()` |
| Active session or draft switch | `selectSession()` / `openNewChatDraft()` / `forkConversation()` / `removeDeletedSessionFromState()` → save/restore drafts, `persistActiveChatId()`, `renderAllChatViews()`, `syncComposerControls()`, `syncActiveChatHeaderControls()`, `renderWorkspacePanel()` |
| Top-level view / Settings modal | `setView("chat" \| "usage")` or `openSettingsView(panel)` / `closeSettingsModal()` |

- **Composer Button State Machine (`syncSendButtonState()`)**: Idle → `#btn-stop` hidden, `#btn-send` submits. Busy + empty composer → `#btn-stop` hidden, `#btn-send.is-stop` cancels turn. Busy + non-empty draft/attachment → `#btn-stop` visible (cancel) + `#btn-send.is-queue` queues prompt (`queueIfBusy: true`).
- **`MockEl` Test Recipe ([test/frontend_syntax.test.js](../test/frontend_syntax.test.js))**: Test 2 checks every HTML `id` on boot; Test 3 exports helpers via `globalThis.__testExports`. Never use complex CSS attribute selectors in `querySelectorAll()` (use simple tag/single `.class` + filter `.dataset`) and never `innerHTML` followed by `querySelector()` in code exercised by VM tests. Verify with `node --check`, `npm test`, and the CSS restraint grep in [TESTING.md](TESTING.md).
