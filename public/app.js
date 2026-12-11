const PAGE_LIMIT = 20;
const NATIVE_PRESET_IDS = new Set([
  "gemini-pro-orchestrator-neon",
  "gemini-pro-orchestrator",
  "gemini-pro-orchestrator-argon",
]);

// Fallback options only while ACP is connecting or before a session is loaded
const FALLBACK_CONFIG_OPTIONS = [
  {
    id: "model",
    name: "Model",
    currentValue: "gemini-4-neon",
    options: [
      { value: "gemini-4-neon", name: "Gemini 4 Neon" },
      { value: "gemini-4-carbon", name: "Gemini 4 Carbon" },
      { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
      { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
      { value: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
      { value: "gemini-pro-orchestrator-argon", name: "Orchestrator (Argon)" },
      { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
      { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
    ],
  },
  {
    id: "thought_level",
    name: "Thinking Level",
    currentValue: "high",
    options: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
      { value: "xhigh", name: "Extra" },
    ],
  },
  {
    id: "mode",
    name: "Mode",
    currentValue: "default",
    options: [
      { value: "default", name: "Default", description: "Follows CLI settings" },
      { value: "accept-edits", name: "Accept edits", description: "Auto-approve workspace file edits" },
      { value: "plan", name: "Plan", description: "Outline a plan before making edits" },
      { value: "turbo", name: "Turbo", description: "Auto-approve tools in this chat (asks on plans)" },
    ],
  },
];

const FALLBACK_MODEL_EFFORTS = {
  "gemini-4-neon": ["low", "medium", "high", "xhigh"],
  "gemini-4-hydrogen": ["low", "medium", "high", "xhigh"],
  "gemini-4-carbon": ["low", "medium", "high"],
  "gemini-4-argon": ["low", "medium", "high"],
  "gemini-3.8-flash": ["low", "medium", "high"],
  "claude-opus-5-5": ["low", "medium", "high"],
  "claude-sonnet-5-5": ["low", "medium", "high"],
  "gemini-pro-orchestrator-neon": [],
  "gemini-pro-orchestrator": [],
  "gemini-pro-orchestrator-argon": [],
  "gpt-oss-120b-medium": [],
};

const LEGACY_MODEL_LABELS = {
  "gemini-4-argon": "Gemini 4 Argon",
  "gemini-3.8-flash": "Gemini 3.8 Flash",
  "gpt-oss-120b-medium": "GPT-OSS 120B (Medium)",
};

const EFFORT_ORDER = ["low", "medium", "high", "xhigh"];
const EFFORT_DISPLAY = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra",
};

const CLIENT_SLASH_COMMANDS = [
  { name: "/fork", desc: "Fork this conversation into a new branch (/fork [optional prompt])" },
];

const AGY_CLIENT_SLASH_COMMANDS = [
  { name: "/swarm board", desc: "Open the live Swarm Board panel (Alt+S)" },
  { name: "/swarm graph", desc: "Open the Swarm Mention Graph & Playback panel" },
];

const FALLBACK_SLASH_COMMANDS = [
  { name: "/plan", desc: "Enter planning mode before editing" },
  { name: "/compact", desc: "Compact conversation history" },
  { name: "/swarm", desc: "Coordinate parallel worker agents" },
  { name: "/goal", desc: "Run until goal is verified" },
  { name: "/boost", desc: "Deep multi-perspective pass" },
  { name: "/schedule", desc: "Run a task on a timer or cron schedule" },
  { name: "/browser", desc: "Browse or inspect a web page" },
  { name: "/grill-me", desc: "Interactive interview to resolve plan choices" },
  { name: "/teamwork", desc: "Coordinate multiple agents on a project" },
  { name: "/learn", desc: "Persist a preference for future tasks" },
  { name: "/subagent-check", desc: "Run adversarial subagent fact-check gate" },
  { name: "/swarm-check", desc: "Run multi-model Swarm peer review" },
];

const ANSI_FG_CLASSES = {
  30: "ansi-dim",
  31: "ansi-red",
  32: "ansi-green",
  33: "ansi-yellow",
  34: "ansi-blue",
  35: "ansi-magenta",
  36: "ansi-cyan",
  90: "ansi-dim",
  91: "ansi-red",
  92: "ansi-green",
  93: "ansi-yellow",
  94: "ansi-blue",
  95: "ansi-magenta",
  96: "ansi-cyan",
};

const COLLAPSED_PROJECTS_KEY = "agyremote.collapsedProjects";
const ACTIVE_CHAT_STORAGE_KEY = "agyremote.activeChatId";
const LAST_DRAFT_PROJECT_STORAGE_KEY = "agyremote.lastDraftProject";
const COMPOSER_DRAFTS_STORAGE_KEY = "agyremote.composerDrafts";
const COMPOSER_DRAFTS_MAX_ENTRIES = 20;
const COMPOSER_DRAFTS_MAX_BYTES = 65536;
const DRAFT_COMPOSER_KEY = "__draft__";

function readPersistedChatId() {
  try {
    const qs = new URLSearchParams(window.location?.search || "");
    const fromUrl = (qs.get("chat") || "").trim();
    if (fromUrl) return fromUrl;
  } catch {
    // Ignore malformed query string
  }
  try {
    if (typeof sessionStorage !== "undefined") {
      const fromTab = (sessionStorage.getItem(ACTIVE_CHAT_STORAGE_KEY) || "").trim();
      if (fromTab) return fromTab;
    }
  } catch {
    // Ignore sessionStorage read errors
  }
  try {
    if (typeof localStorage !== "undefined") {
      const fromGlobal = (localStorage.getItem(ACTIVE_CHAT_STORAGE_KEY) || "").trim();
      if (fromGlobal) return fromGlobal;
    }
  } catch {
    // Ignore localStorage read errors
  }
  return "";
}

function persistActiveChatId(sessionId, { keepLastFallback = false } = {}) {
  const id = typeof sessionId === "string" ? sessionId.trim() : "";
  try {
    if (window.history?.replaceState) {
      const qs = new URLSearchParams(window.location?.search || "");
      const prev = qs.get("chat") || "";
      const needsUpdate = id ? prev !== id : qs.has("chat");
      if (needsUpdate) {
        if (id) qs.set("chat", id);
        else qs.delete("chat");
        const qStr = qs.toString();
        const pathname = window.location?.pathname || "/";
        const hash = window.location?.hash || "";
        window.history.replaceState(null, "", `${pathname}${qStr ? `?${qStr}` : ""}${hash}`);
      }
    }
  } catch {
    // Ignore history replaceState errors
  }
  try {
    if (typeof sessionStorage !== "undefined") {
      if (id) sessionStorage.setItem(ACTIVE_CHAT_STORAGE_KEY, id);
      else sessionStorage.removeItem(ACTIVE_CHAT_STORAGE_KEY);
    }
  } catch {
    // Ignore sessionStorage write errors
  }
  try {
    if (typeof localStorage !== "undefined") {
      if (id) localStorage.setItem(ACTIVE_CHAT_STORAGE_KEY, id);
      else if (!keepLastFallback) localStorage.removeItem(ACTIVE_CHAT_STORAGE_KEY);
    }
  } catch {
    // Ignore localStorage write errors
  }
}

function clearStoredChatIdIfMatches(sessionId) {
  const target = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!target) return;
  try {
    if (typeof sessionStorage !== "undefined" && (sessionStorage.getItem(ACTIVE_CHAT_STORAGE_KEY) || "").trim() === target) {
      sessionStorage.removeItem(ACTIVE_CHAT_STORAGE_KEY);
    }
  } catch {
    // Ignore sessionStorage errors
  }
  try {
    if (typeof localStorage !== "undefined" && (localStorage.getItem(ACTIVE_CHAT_STORAGE_KEY) || "").trim() === target) {
      localStorage.removeItem(ACTIVE_CHAT_STORAGE_KEY);
    }
  } catch {
    // Ignore localStorage errors
  }
}

function loadCollapsedProjects() {
  try {
    const raw = localStorage.getItem(COLLAPSED_PROJECTS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveCollapsedProjects() {
  try {
    localStorage.setItem(COLLAPSED_PROJECTS_KEY, JSON.stringify([...state.collapsedProjects]));
  } catch {
    // Ignore storage write errors
  }
}

const state = {
  acpStatus: { connected: false, version: null, lastError: null },
  providers: {},
  providerFilter: "all",
  draftProvider: "agy",
  providerCatalogs: {},
  providerCatalogErrors: {},
  openCodeDraftModel: "",
  openCodeDraftEffort: "",
  openCodeDraftMode: "",
  openCodeModelQuery: "",
  openCodeProviderChip: "all",
  serverInfo: null,
  localNodeLabel: "",
  nodes: [],
  customizationsSummary: null,
  nodeDefaults: {},
  skillCommandsByNode: {},
  deviceFilter: "all",
  draftDeviceFilter: "all",
  sessions: [],
  workspaces: [],
  projects: [],
  skillCommands: [],
  knownAvailableModels: [],
  loadedCache: new Map(), // sessionId -> transcript state
  scrollPositions: new Map(), // sessionId -> { scrollTop, atBottom }
  prefetchInFlight: new Map(), // sessionId -> Promise
  reconcileInFlight: new Map(), // sessionId -> Promise
  envCache: new Map(), // envKey -> envData
  unreadChats: new Set(),
  collapsedProjects: new Set(loadCollapsedProjects()),
  archivedExpanded: false,
  archivedSearchExpanded: null,
  activeChatMenuSessionId: null,
  activeProjectMenuTarget: null,
  addProjectMode: "existing",
  fsBrowsePath: "~",
  fsBrowseParent: null,
  storageStatsCache: null,
  storageCleanupPreview: null,
  storageTargetNodeId: "local",
  revokePreserveUsage: true,
  activeDeviceMenuNodeId: null,
  openDeviceConfigIds: new Set(),
  editingDeviceLabelId: null,
  editingDeviceLabelDraft: "",
  pendingRevokeDeviceId: null,
  activeChatId: null,
  activeSession: null,
  draftNewChat: false,
  draftProject: null,
  draftProjectSearchQuery: "",
  creatingNewChat: null,
  creatingNewChatPromise: null,
  sendingDraftPrompt: false,
  pendingBackendSwitch: null,
  creatingWorkspaceFolder: false,
  historyAbortController: null,
  historyAbortSessionId: null,
  activeResumePromise: null,
  activeResumeSessionId: null,
  attachingSessionId: null,
  loadingOlder: false,
  workspaceFilter: "all",
  searchQuery: "",
  attachments: [],
  composerDrafts: new Map(), // draftKey (sessionId or "__draft__") -> { text, attachments }
  pendingExtraDirs: [],
  activeInspectorTab: "environment",
  activeChangeId: null,
  changesViewMode: "list",
  changesFilter: "",
  changesAllExpanded: new Set(),
  ctxConsumersExpanded: false,
  activeFilePath: null,
  fileHighlightRange: null,
  fileViewMode: "preview",
  expandedFolders: new Set(),
  treeCache: new Map(), // cwd -> { sessionId, nodes, dirNodes: Map }
  fileContentCache: new Map(), // key -> filePayload
  changesState: { cwd: null, isGitRepo: true, branch: null, files: [], loading: false, error: null },
  envState: { key: null, dataKey: null, data: null, dataRef: null, loading: false, error: null, reqSeq: 0 },
  swarmState: {
    sessionId: null,
    data: null,
    loading: false,
    error: null,
    subView: "board", // "board" | "graph"
    agentFilter: "all",
    onlyBriefs: false,
    query: "",
    autoScroll: true,
    rosterCollapsed: false,
    expandedSeqs: new Set(),
    playbackSeq: null, // null = Live (latest); number = scrubbed to seq <= playbackSeq
    playing: false,
    playSpeed: 1, // 1 | 2
    playTimer: null,
    selectedGraphNode: null,
    selectedGraphEdge: null, // "src->dst" | null
    highlightedSeq: null,
  },
  swarmParentMap: new Map(), // workerSessionId -> coordinatorSessionId
  quotaState: { data: null, loading: false, syncing: false, lastAutoSyncAt: 0 },
  terminalsByCwd: new Map(), // cacheKey -> { cacheKey, nodeId, cwd, resolvedCwd, backend, ws, view, cols, rows, exited, exitCode, lastCloseCode, lastError, lastConnectAttemptAt, title, dimEl, subbarLabelEl }
  activeSettingsPanel: "general",
  activeView: "chat",
  inSettings: false,
  inUsage: false,
  slashIndex: 0,
  usingDefaultPassword: false,
  bindAddr: "127.0.0.1:5003",
  pendingNewChatModelState: null,
  checklistExpanded: new Map(),
  expandedUserMessages: new Map(),
  expandedMetricsMessages: new Map(),
  animatingArchiveIds: new Set(),
  authSessions: [],
  settings: {
    theme: "system",
    accentPreset: "violet",
    accentCustom: "",
    bgPreset: "neutral",
    bgCustom: "",
    verbosity: "low",
    hapticsMode: "full",
    defaultCwd: "",
    density: "comfortable",
    expandThinking: false,
    enterToSend: true,
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    compactThreshold: 80,
    cliToolPermission: "",
    dangerouslySkipPermissions: false,
    syncGlobalCustomizations: false,
    cliSettings: null,
    sandbox: false,
    nonWorkspaceFiles: "ask",
    internetPolicy: "allow",
    allowlist: [],
    agyBin: "agy",
    processPerSession: true,
    opencodeEnabled: false,
    opencodeBin: "opencode",
    opencodeDefaultModel: "",
    opencodeLastModel: "",
    opencodePinnedModels: [],
    opencodeRecentModels: [],
    quotaTtl: "600",
    pricingMode: "auto",
    defaultProjectsDir: "",
    scratchRetentionDays: 0,
    chatCleanRetentionDays: 0,
    protectUnarchivedOnClean: true,
    autoArchiveDays: 0,
  },
};

// Feature detections per modern-web-guidance
const supportsInvoker = "commandForElement" in HTMLButtonElement.prototype;
const supportsAnchor = CSS.supports("position-area", "block-end");
const supportsFocusGroup = "focusGroup" in HTMLElement.prototype;
if (!Object.hasOwn(HTMLElement.prototype, "popover")) {
  document.documentElement.dataset.noPopover = "1";
}

// Animation helpers & capabilities
const INSPECTOR_TAB_ORDER = ["environment", "changes", "swarm", "terminal", "files"];
const SETTINGS_PANEL_ORDER = ["general", "models", "permissions", "acp", "storage", "devices", "security"];

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const supportsTypedViewTransition =
  typeof document.startViewTransition === "function" &&
  Boolean(window.CSS?.supports?.("selector(:active-view-transition-type(pane-forward))"));

let cachedDisplayTransitionSupport;
function canTransitionDisplay() {
  if (cachedDisplayTransitionSupport !== undefined) return cachedDisplayTransitionSupport;
  if (!window.CSS?.supports?.("transition-behavior", "allow-discrete") || !document.body) {
    return false;
  }
  const probe = document.createElement("div");
  probe.style.cssText = "transition: display 1s allow-discrete !important; display: block;";
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = "none";
  cachedDisplayTransitionSupport = getComputedStyle(probe).display === "block";
  probe.remove();
  return cachedDisplayTransitionSupport;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.("overlay", "auto") && canTransitionDisplay());
}

const animListeners = new WeakMap();
function replayAnimClass(el, className, allClasses = []) {
  if (!el) return;
  const prev = animListeners.get(el);
  if (prev) {
    el.removeEventListener("animationend", prev);
    animListeners.delete(el);
  }
  for (const cls of allClasses) el.classList.remove(cls);
  if (prefersReducedMotion()) return;
  void el.offsetWidth;
  el.classList.add(className);
  const onEnd = (e) => {
    if (e.target !== el) return;
    el.classList.remove(className);
    el.removeEventListener("animationend", onEnd);
    animListeners.delete(el);
  };
  animListeners.set(el, onEnd);
  el.addEventListener("animationend", onEnd);
}

async function hideAnimatedEl(el, { remove = false } = {}) {
  if (!el) return;
  if (!remove && el.dataset.animTarget === "closed") return;
  el.dataset.animTarget = "closed";

  if (prefersReducedMotion()) {
    el.removeAttribute("data-closing");
    if (remove) el.remove();
    else el.hidden = true;
    return;
  }

  if (canTransitionDisplay()) {
    el.hidden = true;
  } else {
    el.setAttribute("data-closing", "");
  }

  const animations = typeof el.getAnimations === "function" ? el.getAnimations() : [];
  if (animations.length > 0) {
    await Promise.race([
      Promise.allSettled(animations.map((a) => a.finished)),
      new Promise((r) => window.setTimeout(r, 260)),
    ]);
  }

  if (remove) {
    if (el.dataset.animTarget === "closed") el.remove();
    return;
  }

  if (el.dataset.animTarget === "closed" && el.hasAttribute("data-closing")) {
    el.removeAttribute("data-closing");
    el.hidden = true;
  }
}

function setAnimatedVisible(el, visible) {
  if (!el) return;
  if (visible) {
    if (el.dataset.animTarget === "open" && !el.hidden) return;
    el.dataset.animTarget = "open";
    el.removeAttribute("data-closing");
    el.hidden = false;
  } else {
    hideAnimatedEl(el, { remove: false });
  }
}

function withPreservedScroll(el, fn, { restoreLeft = false } = {}) {
  if (!el) return fn();
  const prevTop = el.scrollTop || 0;
  const prevLeft = restoreLeft ? (el.scrollLeft || 0) : 0;
  const res = fn();
  if (prevTop > 0) el.scrollTop = prevTop;
  if (restoreLeft && prevLeft > 0) el.scrollLeft = prevLeft;
  return res;
}

// DOM Elements
const drawerBackdrop = document.getElementById("drawer-backdrop");
const btnCommandPaletteEl = document.getElementById("btn-command-palette");
const cmdPaletteKbdEl = document.getElementById("cmd-palette-kbd");
const cmdPaletteDialogEl = document.getElementById("command-palette-dialog");
const cmdPaletteInputEl = document.getElementById("cmd-palette-input");
const btnCloseCmdPaletteEl = document.getElementById("btn-close-cmd-palette");
const cmdPaletteListEl = document.getElementById("cmd-palette-list");
const uiTooltipEl = document.getElementById("ui-tooltip");
const btnNewChatEl = document.getElementById("btn-new-chat");
const btnNewFolderEl = document.getElementById("btn-new-folder");
const chatListEl = document.getElementById("chat-list");
const chatSearchEl = document.getElementById("chat-search");
const sidebarDeviceFilterEl = document.getElementById("sidebar-device-filter");
const sidebarProviderFilterEl = document.getElementById("sidebar-provider-filter");
const filterProviderAllEl = document.getElementById("filter-provider-all");
const filterProviderAgyEl = document.getElementById("filter-provider-agy");
const filterProviderOpencodeEl = document.getElementById("filter-provider-opencode");
const activeChatTitleEl = document.getElementById("active-chat-title");
const btnRenameActiveChatEl = document.getElementById("btn-rename-active-chat");
const btnArchiveActiveChatEl = document.getElementById("btn-archive-active-chat");
const activeChatArchivedBadgeEl = document.getElementById("active-chat-archived-badge");
const btnUnarchiveActiveChatEl = document.getElementById("btn-unarchive-active-chat");
const activeChatCwdEl = document.getElementById("active-chat-cwd");
const chatContextAnchorEl = document.getElementById("chat-context-anchor");
const chatItemMenuEl = document.getElementById("chat-item-menu");
const chatMenuRenameEl = document.getElementById("chat-menu-rename");
const chatMenuForkEl = document.getElementById("chat-menu-fork");
const chatMenuMoveProjectEl = document.getElementById("chat-menu-move-project");
const chatMenuArchiveEl = document.getElementById("chat-menu-archive");
const chatMenuArchiveIconEl = document.getElementById("chat-menu-archive-icon");
const chatMenuRestoreIconEl = document.getElementById("chat-menu-restore-icon");
const chatMenuArchiveLabelEl = document.getElementById("chat-menu-archive-label");
const chatMenuDeleteEl = document.getElementById("chat-menu-delete");
const projectItemMenuEl = document.getElementById("project-item-menu");
const projectMenuRenameEl = document.getElementById("project-menu-rename");
const projectMenuMergeEl = document.getElementById("project-menu-merge");
const projectMenuRemoveEl = document.getElementById("project-menu-remove");
const deviceItemMenuEl = document.getElementById("device-item-menu");
const deviceMenuRenameEl = document.getElementById("device-menu-rename");
const deviceMenuRotateEl = document.getElementById("device-menu-rotate");
const deviceMenuRevokeEl = document.getElementById("device-menu-revoke");
const tabChangesCountEl = document.getElementById("tab-changes-count");
const tabSwarmDotEl = document.getElementById("tab-swarm-dot");
const tabSwarmCountEl = document.getElementById("tab-swarm-count");
const dockedChecklistEl = document.getElementById("docked-checklist");
const messageScrollEl = document.getElementById("message-scroll");
const messageListEl = document.getElementById("message-list");
const btnScrollBottomEl = document.getElementById("btn-scroll-bottom");
const promptInputEl = document.getElementById("prompt-input");
const slashMenuEl = document.getElementById("slash-menu");
const attachmentChipsEl = document.getElementById("attachment-chips");
const attachImageInputEl = document.getElementById("attach-image-input");
const btnStopEl = document.getElementById("btn-stop");
const btnSendEl = document.getElementById("btn-send");
const composerFootnoteEl = document.getElementById("composer-footnote");

const acpStatusDotEl = document.getElementById("acp-status-dot");
const acpStatusTextEl = document.getElementById("acp-status-text");
const opencodeStatusMetaEl = document.getElementById("opencode-status-meta");
const opencodeStatusDotEl = document.getElementById("opencode-status-dot");
const opencodeStatusTextEl = document.getElementById("opencode-status-text");
const serverVersionMetaEl = document.getElementById("server-version-meta");
const serverVersionTextEl = document.getElementById("server-version-text");
const nodesStatusListEl = document.getElementById("nodes-status-list");
const workspaceTriggerLabel = document.getElementById("workspace-trigger-label");
const workspaceMenuGroup = document.getElementById("workspace-menu-group");
const draftProjectWrapEl = document.getElementById("draft-project-dropdown-wrap");
const draftProjectTriggerEl = document.getElementById("draft-project-trigger");
const draftProjectTriggerLabelEl = document.getElementById("draft-project-trigger-label");
const draftProjectMenuEl = document.getElementById("draft-project-menu");
const draftProjectMenuContainerEl = document.getElementById("draft-project-menu-container");
const draftProjectSearchEl = document.getElementById("draft-project-search");
const draftProjectDeviceChipsEl = document.getElementById("draft-project-device-chips");
const draftProjectListEl = document.getElementById("draft-project-list");
const draftProjectNewFolderBtnEl = document.getElementById("draft-project-new-folder-btn");
const providerDropdownWrapEl = document.getElementById("provider-dropdown-wrap");
const providerTriggerEl = document.getElementById("provider-trigger");
const providerTriggerLabel = document.getElementById("provider-trigger-label");
const providerMenuEl = document.getElementById("provider-menu");
const providerMenuGroup = document.getElementById("provider-menu-group");
const modeTriggerLabel = document.getElementById("mode-trigger-label");
const modeMenuContainer = document.getElementById("mode-menu-container");
const modelTriggerLabel = document.getElementById("model-trigger-label");
const modelMenuContainer = document.getElementById("model-menu-container");
const effortTriggerLabel = document.getElementById("effort-trigger-label");
const effortMenuGroup = document.getElementById("effort-menu-group");
const handoffStageBarEl = document.getElementById("handoff-stage-bar");
const offlineSpokeBannerEl = document.getElementById("offline-spoke-banner");
const queuedMessagesBarEl = document.getElementById("queued-messages-bar");
const handoffContextDialogEl = document.getElementById("handoff-context-dialog");
const handoffContextFormEl = document.getElementById("handoff-context-form");
const handoffCwdRowEl = document.getElementById("handoff-cwd-row");
const handoffCwdSelectEl = document.getElementById("handoff-cwd-select");
const handoffArtifactsSectionEl = document.getElementById("handoff-artifacts-section");
const handoffArtifactsListEl = document.getElementById("handoff-artifacts-list");
const handoffDialogStatsEl = document.getElementById("handoff-dialog-stats");
const handoffContextTextareaEl = document.getElementById("handoff-context-textarea");
const btnHandoffResetEl = document.getElementById("btn-handoff-reset");
const btnHandoffCancelEl = document.getElementById("btn-handoff-cancel");
const handoffDepthBtns = Array.from(document.querySelectorAll("[data-handoff-depth]"));

const sidebarEl = document.getElementById("sidebar");
const inspectorEl = document.getElementById("inspector");
const viewChatEl = document.getElementById("view-chat");
const viewUsageEl = document.getElementById("view-usage");
const settingsDialogEl = document.getElementById("settings-dialog");
const settingsBodyEl = document.getElementById("settings-body");
const btnOpenSettingsEl = document.getElementById("btn-open-settings");
const btnCloseSettingsEl = document.getElementById("btn-close-settings");
const btnOpenUsageEl = document.getElementById("btn-open-usage");
const btnSwitchHostEl = document.getElementById("btn-switch-host");
const androidBiometricRowEl = document.getElementById("android-biometric-setting-row");
const setAndroidBiometricLockEl = document.getElementById("set-android-biometric-lock");
const androidServerRowEl = document.getElementById("android-server-setting-row");
const androidServerUrlDescEl = document.getElementById("android-server-url-desc");
const hapticsSettingRowEl = document.getElementById("haptics-setting-row");
let usageController = null;
const inspectorContentEl = document.getElementById("inspector-content");
const toastRegionEl = document.getElementById("toast-region");

if (drawerBackdrop) drawerBackdrop.dataset.animTarget = "closed";
if (btnScrollBottomEl) btnScrollBottomEl.dataset.animTarget = "closed";

function isMissingRoute404(err) {
  return err?.status === 404 && /^(?:Unknown API route\b|Not Found$)/i.test(String(err?.message || "").trim());
}

// API helper
async function apiFetch(url, { method = "GET", body, headers = {}, signal, redirectOn401 = true } = {}) {
  const init = {
    method,
    headers: { "X-AgyRemote-MultiNode": "1", ...headers },
    signal,
  };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    if (!init.headers["Content-Type"]) {
      init.headers["Content-Type"] = "application/json";
    }
  }
  const res = await fetch(url, init);
  if (res.status === 401 && redirectOn401) {
    window.location.replace("/login");
    throw new Error("Session expired");
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function isGenericSessionTitle(title) {
  const clean = String(title || "").trim().toLowerCase();
  return (
    !clean ||
    clean === "new conversation" ||
    clean === "conversation" ||
    clean === "untitled" ||
    clean === "untitled conversation" ||
    clean === "untitled chat" ||
    clean === "new chat" ||
    clean === "loading..."
  );
}

function syncBusyStartedAt(target, busy, serverStartedAt) {
  if (!target) return;
  if (busy) {
    target.busyStartedAt =
      typeof serverStartedAt === "number" && serverStartedAt > 0
        ? serverStartedAt
        : target.busyStartedAt || Date.now();
  } else {
    target.busyStartedAt = null;
  }
}

function mergeSessionMeta(target, meta) {
  if (!target || !meta) return;
  const prevProvider = target.provider || "agy";
  if (typeof meta.provider === "string" && meta.provider) target.provider = meta.provider;
  if (typeof meta.activeSessionId === "string" && meta.activeSessionId) target.activeSessionId = meta.activeSessionId;
  if (typeof meta.activeModelId === "string" && meta.activeModelId) target.activeModelId = meta.activeModelId;
  if (Array.isArray(meta.providers)) target.providers = meta.providers;
  if (typeof meta.segmentCount === "number") target.segmentCount = meta.segmentCount;
  if (typeof meta.isStitched === "boolean") target.isStitched = meta.isStitched;
  if (meta.thread && typeof meta.thread === "object") target.thread = meta.thread;
  if (typeof meta.canDelete === "boolean") target.canDelete = meta.canDelete;
  if (Array.isArray(meta.configOptions)) {
    if (meta.configOptions.length > 0) {
      target.configOptions = meta.configOptions;
      if ((target.provider || "agy") === "agy") {
        cacheAgyConfigOptions(meta.configOptions, getSessionNodeId(target));
      }
    } else if (target.provider !== prevProvider) {
      target.configOptions = [];
    }
  }
  if (meta.modelState && typeof meta.modelState === "object") target.modelState = meta.modelState;
  if (meta.models !== undefined) {
    target.models = meta.models;
    if (Array.isArray(meta.models?.availableModels) && meta.models.availableModels.length) {
      state.knownAvailableModels = meta.models.availableModels;
    }
  }
  if (meta.modes !== undefined) target.modes = meta.modes;
  if (meta.tier !== undefined) target.tier = meta.tier;
  if (Array.isArray(meta.availableCommands)) target.availableCommands = meta.availableCommands;
  if (meta.usage !== undefined && meta.usage !== null) target.usage = meta.usage;
  if (meta.liveChecklist !== undefined && meta.liveChecklist !== null) {
    target.liveChecklist = meta.liveChecklist;
  }
  if (typeof meta.acpTitle === "string" && meta.acpTitle.trim()) {
    const nextAcp = meta.acpTitle.trim();
    if (!isGenericSessionTitle(nextAcp) || isGenericSessionTitle(target.acpTitle)) {
      target.acpTitle = nextAcp;
    }
  }
  if (typeof meta.title === "string" && meta.title.trim()) {
    const nextTitle = meta.title.trim();
    const incomingCustom = meta.hasCustomTitle === true;
    const preserveCustom = Boolean(target.hasCustomTitle) && meta.hasCustomTitle !== false;
    if (incomingCustom || (!preserveCustom && (!isGenericSessionTitle(nextTitle) || isGenericSessionTitle(target.title)))) {
      target.title = nextTitle;
    }
  }
  if (typeof meta.hasCustomTitle === "boolean") target.hasCustomTitle = meta.hasCustomTitle;
  if (typeof meta.archived === "boolean") target.archived = meta.archived;
  if (meta.archivedAt !== undefined) target.archivedAt = meta.archivedAt;
  if (
    typeof meta.cwd === "string" &&
    (meta.cwd || meta.projectCwd === "" || meta.projectKey === "__unassigned__")
  ) {
    target.cwd = meta.cwd;
  }
  if (typeof meta.projectId === "string") target.projectId = meta.projectId;
  if (typeof meta.projectName === "string") target.projectName = meta.projectName;
  if (typeof meta.projectKey === "string" && meta.projectKey) target.projectKey = meta.projectKey;
  if (typeof meta.projectCwd === "string") target.projectCwd = meta.projectCwd;
  if (Array.isArray(meta.projectWorkspacePaths)) {
    target.projectWorkspacePaths = meta.projectWorkspacePaths;
  }
  if (typeof meta.busy === "boolean") {
    syncBusyStartedAt(target, meta.busy, meta.busyStartedAt);
    target.busy = meta.busy;
  }
  if (typeof meta.compacting === "boolean") target.compacting = meta.compacting;
  if (typeof meta.acpAttached === "boolean") target.acpAttached = meta.acpAttached;
  if (Array.isArray(meta.pendingPermissions)) target.pendingPermissions = meta.pendingPermissions;
  if (Array.isArray(meta.pendingQuestions)) target.pendingQuestions = meta.pendingQuestions;
  if (typeof meta.pendingPermissionCount === "number") {
    target.pendingPermissionCount = Math.max(0, meta.pendingPermissionCount);
  }
  if (typeof meta.pendingQuestionCount === "number") {
    target.pendingQuestionCount = Math.max(0, meta.pendingQuestionCount);
  }
  if (Array.isArray(meta.queuedMessages)) target.queuedMessages = meta.queuedMessages;
  if (Array.isArray(meta.additionalDirectories)) target.additionalDirectories = meta.additionalDirectories;
  if (typeof meta.nodeId === "string") target.nodeId = meta.nodeId;
  if (typeof meta.nodeLabel === "string") target.nodeLabel = meta.nodeLabel;
  if (typeof meta.nodeOnline === "boolean") target.nodeOnline = meta.nodeOnline;
  if (typeof meta.offline === "boolean") target.offline = meta.offline;
}

function getSessionPendingApprovalCount(s) {
  if (!s || s.offline) return { permissions: 0, questions: 0, total: 0 };
  const cached = s.messages ? s : state.loadedCache.get(s.sessionId);
  const permissions = Array.isArray(cached?.pendingPermissions)
    ? cached.pendingPermissions.length
    : Math.max(0, Number(s.pendingPermissionCount || 0));
  const questions = Array.isArray(cached?.pendingQuestions)
    ? cached.pendingQuestions.length
    : Math.max(0, Number(s.pendingQuestionCount || 0));
  return { permissions, questions, total: permissions + questions };
}

function showToast(message) {
  if (!toastRegionEl) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.dataset.animTarget = "open";
  el.textContent = message;
  toastRegionEl.appendChild(el);
  try {
    if (toastRegionEl.matches?.(":popover-open")) {
      toastRegionEl.hidePopover?.();
    }
    toastRegionEl.showPopover?.();
  } catch {
    // Ignore unsupported Popover API errors
  }
  window.setTimeout(async () => {
    await hideAnimatedEl(el, { remove: true });
    if (toastRegionEl && toastRegionEl.childElementCount === 0) {
      try {
        if (toastRegionEl.matches?.(":popover-open")) {
          toastRegionEl.hidePopover?.();
        }
      } catch {
        // Ignore unsupported Popover API errors
      }
    }
  }, 3000);
}

function formatNum(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(Math.round(num));
}

function formatRelativeTime(isoOrMs) {
  if (!isoOrMs) return "";
  const ts = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days === 1) return "Yesterday";
  return `${days}d ago`;
}

function getDateGroupLabel(isoStr) {
  const ts = Date.parse(isoStr || "");
  if (!Number.isFinite(ts)) return "Recent";
  const now = new Date();
  const d = new Date(ts);
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  const startWeek = startToday - 6 * 86_400_000;
  const t = d.getTime();
  if (t >= startToday) return "Today";
  if (t >= startYesterday) return "Yesterday";
  if (t >= startWeek) return "Previous 7 days";
  return "Older";
}

function contractPath(p, nodeId = getActiveNodeId()) {
  const nid = nodeId || "local";
  const hit = state.workspaces.find((w) => w.path === p && (w.nodeId || "local") === nid);
  if (hit) return hit.label;
  return String(p || "")
    .replace(/^\/home\/[^/]+/, "~")
    .replace(/^\/Users\/[^/]+/, "~")
    .replace(/^[A-Za-z]:\\Users\\[^\\]+/i, "~");
}

function truncatePathTail(rawPath, maxChars = 42) {
  const s = String(rawPath || "");
  if (s.length <= maxChars) return s;
  const keep = Math.max(8, maxChars - 1);
  const tail = s.slice(-keep);
  const slashIdx = tail.indexOf("/");
  if (slashIdx > 0 && slashIdx <= 8 && tail.length - slashIdx >= 12) {
    return `…${tail.slice(slashIdx)}`;
  }
  return `…${tail}`;
}

function getLocalNodeLabel() {
  return state.localNodeLabel || "Linux";
}

function getNodeById(nodeId) {
  if (!nodeId || nodeId === "local") return null;
  return (state.nodes || []).find((n) => n?.id === nodeId) || null;
}

function getNodeLabel(nodeId) {
  if (!nodeId || nodeId === "local") return getLocalNodeLabel();
  return getNodeById(nodeId)?.label || state.nodeDefaults?.[nodeId]?.label || nodeId;
}

function isNodeOnline(nodeId) {
  if (!nodeId || nodeId === "local") return true;
  const n = getNodeById(nodeId);
  if (n) return Boolean(n.online);
  return Boolean(state.nodeDefaults?.[nodeId]?.online);
}

function getSessionNodeId(sess) {
  return sess?.nodeId && sess.nodeId !== "local" ? sess.nodeId : "local";
}

function getActiveNodeId() {
  if (state.draftNewChat) {
    return state.draftProject?.nodeId && state.draftProject.nodeId !== "local"
      ? state.draftProject.nodeId
      : "local";
  }
  if (state.activeSession?.nodeId && state.activeSession.nodeId !== "local") {
    return state.activeSession.nodeId;
  }
  if (state.activeChatId) {
    const li = (state.sessions || []).find((s) => s.sessionId === state.activeChatId);
    if (li?.nodeId && li.nodeId !== "local") return li.nodeId;
  }
  return "local";
}

function isActiveNodeOffline() {
  const nid = getActiveNodeId();
  return nid !== "local" && !isNodeOnline(nid);
}

function isSpokeBelowM2(appVersion) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(appVersion || "").trim());
  if (!m) return false;
  const [, maj, min, pat] = m.map(Number);
  return maj === 0 && (min < 3 || (min === 3 && pat < 22));
}

function getNodeDefaults(nodeId = "local") {
  if (nodeId && nodeId !== "local") {
    const n = getNodeById(nodeId);
    const d = state.nodeDefaults?.[nodeId];
    return {
      label: d?.label || n?.label || nodeId,
      online: n ? Boolean(n.online) : Boolean(d?.online),
      platform: d?.platform || n?.platform || "",
      defaultParentDir: d?.defaultParentDir || "~/Projects",
      pathSep: d?.pathSep || (n?.platform === "win32" ? "\\" : "/"),
    };
  }
  const d = state.nodeDefaults?.local;
  return {
    label: d?.label || getLocalNodeLabel(),
    online: true,
    platform: d?.platform || "",
    defaultParentDir: d?.defaultParentDir || "~/Projects",
    pathSep: d?.pathSep || "/",
  };
}

function appendNodeIdQuery(url, nodeId = getActiveNodeId()) {
  if (!nodeId || nodeId === "local") return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}nodeId=${encodeURIComponent(nodeId)}`;
}

function getActiveCwd() {
  if (state.draftNewChat) {
    return state.draftProject?.cwd || "";
  }
  if (state.activeSession) {
    return state.activeSession.cwd || "";
  }
  return state.settings.defaultCwd || "";
}

function getActiveTerminalCwd() {
  const nid = getActiveNodeId();
  if (state.draftNewChat) {
    if (state.draftProject?.cwd) return state.draftProject.cwd;
    if (nid !== "local") return getNodeById(nid)?.machineConfig?.defaultCwd || "";
    return state.settings.defaultCwd || "";
  }
  if (state.activeSession?.cwd) {
    return state.activeSession.cwd;
  }
  if (nid !== "local") {
    return getNodeById(nid)?.machineConfig?.defaultCwd || "";
  }
  return state.settings.defaultCwd || "";
}

function formatActiveChatSubtitle(sess) {
  if (!sess) return "";
  const nid = getSessionNodeId(sess);
  let base = "";
  if (sess.projectName) base = sess.projectName;
  else if (sess.projectKey === "__unassigned__" || !sess.cwd) base = "Unassigned";
  else base = contractPath(sess.cwd, nid);
  if (nid !== "local") {
    return `${base} · ${sess.nodeLabel || getNodeLabel(nid)}`;
  }
  return base;
}

function formatActiveChatSubtitleTitle(sess) {
  if (!sess) return "";
  const proj = formatActiveChatSubtitle(sess);
  const pathLabel = sess.cwd ? contractPath(sess.cwd, getSessionNodeId(sess)) : "";
  if (proj && pathLabel && pathLabel !== proj) {
    return `${proj} · ${pathLabel}`;
  }
  return pathLabel || proj;
}

function formatServerBootTime(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function isPendingSwitchActiveForSession(sess = state.activeSession) {
  return Boolean(
    state.pendingBackendSwitch &&
      sess &&
      !state.draftNewChat &&
      state.pendingBackendSwitch.sessionId === sess.sessionId,
  );
}

function isSwitchingToProvider(prov) {
  return Boolean(isPendingSwitchActiveForSession() && state.pendingBackendSwitch.toProvider === prov);
}

function getActiveProvider() {
  if (isPendingSwitchActiveForSession()) {
    return state.pendingBackendSwitch.toProvider || "agy";
  }
  if (state.activeSession && !state.draftNewChat) {
    return state.activeSession.provider || "agy";
  }
  if (state.draftNewChat || !state.activeSession) {
    return state.draftProvider || "agy";
  }
  return "agy";
}

function getProviderTargetNodeId() {
  if (state.draftNewChat) {
    if (state.draftProject) return getSessionNodeId(state.draftProject);
    if (state.draftDeviceFilter && state.draftDeviceFilter !== "all") {
      return state.draftDeviceFilter;
    }
    return "all";
  }
  return getActiveNodeId();
}

function getProviderStatusForNode(providerId = "opencode", nodeId = getProviderTargetNodeId()) {
  if (!nodeId || nodeId === "local" || nodeId === "all") {
    if (providerId === "agy") return state.providers?.agy || state.acpStatus || {};
    return state.providers?.opencode || {};
  }
  return getNodeById(nodeId)?.providers?.[providerId] || {};
}

function getOpenCodeAvailabilityForNode(nodeId = getProviderTargetNodeId()) {
  if (nodeId === "all") {
    if (getOpenCodeAvailabilityForNode("local").available) {
      return { available: true, enabled: true, detected: true, connected: true, reason: "", nodeId: "all" };
    }
    for (const n of state.nodes || []) {
      if (n?.online && getOpenCodeAvailabilityForNode(n.id).available) {
        return { available: true, enabled: true, detected: true, connected: true, reason: "", nodeId: "all" };
      }
    }
    return {
      available: false,
      enabled: false,
      detected: false,
      connected: false,
      reason: "opencode acp not available on any online device",
      nodeId: "all",
    };
  }

  if (!nodeId || nodeId === "local") {
    const oc = state.providers?.opencode || {};
    const connected = Boolean(oc.connected);
    const enabled = Boolean(state.settings?.opencodeEnabled || oc.enabled || connected);
    const detected =
      typeof state.settings?.opencodeDetected === "boolean"
        ? state.settings.opencodeDetected
        : typeof oc.detected === "boolean"
          ? oc.detected
          : null;
    const missingErr =
      !connected &&
      typeof oc.lastError === "string" &&
      /ENOENT|not found|not recognized|cannot find/i.test(oc.lastError);
    const hostLabel = getLocalNodeLabel();
    if (connected) {
      return { available: true, enabled: true, detected: true, connected: true, reason: "", nodeId: "local" };
    }
    if (detected === false || missingErr) {
      return {
        available: false,
        enabled,
        detected: false,
        connected: false,
        reason: `opencode acp not installed on ${hostLabel}`,
        nodeId: "local",
      };
    }
    if (!enabled) {
      return {
        available: false,
        enabled: false,
        detected,
        connected: false,
        reason: "Enable OpenCode in Settings -> ACP & Quota",
        nodeId: "local",
      };
    }
    return { available: true, enabled: true, detected, connected: false, reason: "", nodeId: "local" };
  }

  const hostLabel = getNodeLabel(nodeId);
  if (!isNodeOnline(nodeId)) {
    return {
      available: false,
      enabled: false,
      detected: null,
      connected: false,
      reason: `${hostLabel} is offline`,
      nodeId,
    };
  }
  const node = getNodeById(nodeId);
  const oc = node?.providers?.opencode || {};
  const mc = node?.machineConfig || {};
  const connected = Boolean(oc.connected);
  const enabled = Boolean(oc.enabled || connected || mc.opencodeEnabled);
  const detected =
    typeof mc.opencodeDetected === "boolean"
      ? mc.opencodeDetected
      : typeof oc.detected === "boolean"
        ? oc.detected
        : null;
  const missingErr =
    !connected &&
    typeof oc.lastError === "string" &&
    /ENOENT|not found|not recognized|cannot find/i.test(oc.lastError);
  if (connected) {
    return { available: true, enabled: true, detected: true, connected: true, reason: "", nodeId };
  }
  if (detected === false || missingErr) {
    return {
      available: false,
      enabled,
      detected: false,
      connected: false,
      reason: `opencode acp not installed on ${hostLabel}`,
      nodeId,
    };
  }
  if (!enabled) {
    return {
      available: false,
      enabled: false,
      detected,
      connected: false,
      reason: `opencode acp not available on ${hostLabel}`,
      nodeId,
    };
  }
  return { available: true, enabled: true, detected, connected: false, reason: "", nodeId };
}

function isOpenCodeAvailable() {
  if (getOpenCodeAvailabilityForNode("local").available) return true;
  if ((state.nodes || []).some((n) => getOpenCodeAvailabilityForNode(n?.id).available)) return true;
  return state.sessions.some((s) => (s.provider || "agy") === "opencode");
}

function syncProviderFilterUI() {
  const avail = isOpenCodeAvailable();
  const activeDev = state.deviceFilter && state.deviceFilter !== "all" ? state.deviceFilter : null;
  const deviceHasOpenCode = !activeDev
    ? avail
    : getOpenCodeAvailabilityForNode(activeDev).available ||
      state.sessions.some((s) => (s.provider || "agy") === "opencode" && getSessionNodeId(s) === activeDev);
  if ((!avail || !deviceHasOpenCode) && state.providerFilter === "opencode") {
    state.providerFilter = "all";
  }
  if (sidebarProviderFilterEl) {
    sidebarProviderFilterEl.hidden = !avail;
  }
  if (filterProviderOpencodeEl) {
    filterProviderOpencodeEl.disabled = !deviceHasOpenCode;
    filterProviderOpencodeEl.classList?.toggle("is-unavailable", !deviceHasOpenCode);
    if (!deviceHasOpenCode) {
      filterProviderOpencodeEl.setAttribute("aria-disabled", "true");
      filterProviderOpencodeEl.title = activeDev
        ? getOpenCodeAvailabilityForNode(activeDev).reason ||
          `OpenCode is not available on ${getNodeLabel(activeDev)}`
        : "OpenCode is not available";
    } else {
      filterProviderOpencodeEl.removeAttribute?.("aria-disabled");
      filterProviderOpencodeEl.title = "";
    }
  }
  const map = [
    [filterProviderAllEl, "all"],
    [filterProviderAgyEl, "agy"],
    [filterProviderOpencodeEl, "opencode"],
  ];
  for (const [btn, val] of map) {
    if (btn) btn.setAttribute("aria-selected", String(state.providerFilter === val));
  }
}

function getProviderCatalogKey(providerId = "opencode", nodeId = null) {
  const raw = nodeId ?? getProviderTargetNodeId();
  const nid = !raw || raw === "all" ? "local" : raw;
  return nid === "local" ? providerId : `${nid}:${providerId}`;
}

function getAgyCatalogForNode(nodeId = null) {
  const key = getProviderCatalogKey("agy", nodeId);
  const exact = state.providerCatalogs?.[key];
  if (exact && Array.isArray(exact.configOptions) && exact.configOptions.length) {
    return exact;
  }
  const localCat = state.providerCatalogs?.agy;
  if (localCat && Array.isArray(localCat.configOptions) && localCat.configOptions.length) {
    return localCat;
  }
  return null;
}

function cacheAgyConfigOptions(configOptions, nodeId = null, modelEfforts = null) {
  if (!Array.isArray(configOptions) || !configOptions.length) return;
  const key = getProviderCatalogKey("agy", nodeId || "local");
  const prev = state.providerCatalogs?.[key] || {};
  state.providerCatalogs[key] = {
    ...prev,
    provider: "agy",
    enabled: true,
    configOptions,
    ...(modelEfforts && typeof modelEfforts === "object"
      ? { modelEfforts }
      : prev.modelEfforts
        ? { modelEfforts: prev.modelEfforts }
        : {}),
  };
}

const providerCatalogInFlight = new Map();
async function ensureProviderCatalog(providerId = "opencode", { force = false } = {}) {
  if (providerId !== "opencode" && providerId !== "agy") return null;
  const rawNode = getProviderTargetNodeId();
  const nodeId = rawNode === "all" ? "local" : rawNode;
  if (nodeId !== "local" && !isNodeOnline(nodeId)) return null;
  const cacheKey = getProviderCatalogKey(providerId, nodeId);
  if (providerId === "opencode") {
    const ocAvail = getOpenCodeAvailabilityForNode(nodeId);
    if (!ocAvail.available) {
      state.providerCatalogErrors[cacheKey] =
        ocAvail.reason || "OpenCode ACP is not available on this host";
      syncComposerControls();
      return null;
    }
  }
  const cached = state.providerCatalogs[cacheKey];
  if (!force && cached?.configOptions?.length) return cached;
  if (providerCatalogInFlight.has(cacheKey)) return providerCatalogInFlight.get(cacheKey);

  delete state.providerCatalogErrors[cacheKey];
  const reqCwd = nodeId !== "local" && state.draftNewChat && !state.draftProject ? "" : getActiveCwd();
  const url = appendNodeIdQuery(
    `/api/providers/${encodeURIComponent(providerId)}/catalog?cwd=${encodeURIComponent(reqCwd)}`,
    nodeId,
  );
  const p = apiFetch(url)
    .then((cat) => {
      providerCatalogInFlight.delete(cacheKey);
      if (cat && Array.isArray(cat.configOptions) && cat.configOptions.length) {
        state.providerCatalogs[cacheKey] = cat;
        delete state.providerCatalogErrors[cacheKey];
        if (providerId === "opencode") {
          const mOpt = getOpenCodeOptionByKind(cat.configOptions, "model");
          if (!state.openCodeDraftModel) {
            state.openCodeDraftModel =
              state.settings.opencodeDefaultModel ||
              state.settings.opencodeLastModel ||
              mOpt?.currentValue ||
              "";
          }
          const eOpt = getOpenCodeOptionByKind(cat.configOptions, "effort");
          if (!state.openCodeDraftEffort && eOpt?.currentValue) {
            state.openCodeDraftEffort = eOpt.currentValue;
          }
          const mdOpt = getOpenCodeOptionByKind(cat.configOptions, "mode");
          if (!state.openCodeDraftMode && mdOpt?.currentValue) {
            state.openCodeDraftMode = mdOpt.currentValue;
          }
        }
        syncComposerControls();
        if (providerId === "agy") {
          syncSettingsModelAndEffortOptions();
        }
      } else if (providerId === "opencode") {
        const errMsg =
          cat?.error ||
          (cat?.enabled === false ? "OpenCode is disabled in Settings" : "No OpenCode models available");
        state.providerCatalogErrors[cacheKey] = errMsg;
        syncComposerControls();
      }
      return cat;
    })
    .catch((err) => {
      providerCatalogInFlight.delete(cacheKey);
      if (providerId === "opencode") {
        const errMsg = err?.message || "Failed to load OpenCode models";
        state.providerCatalogErrors[cacheKey] = errMsg;
        syncComposerControls();
      }
      return null;
    })
    .finally(() => {
      providerCatalogInFlight.delete(cacheKey);
    });
  providerCatalogInFlight.set(cacheKey, p);
  return p;
}

function getOpenCodeConfigOptions() {
  const catKey = getProviderCatalogKey("opencode");
  if (isSwitchingToProvider("opencode")) {
    return Array.isArray(state.providerCatalogs[catKey]?.configOptions)
      ? state.providerCatalogs[catKey].configOptions
      : [];
  }
  if (
    state.activeSession &&
    !state.draftNewChat &&
    state.activeSession.provider === "opencode" &&
    Array.isArray(state.activeSession.configOptions) &&
    state.activeSession.configOptions.length > 0
  ) {
    return state.activeSession.configOptions;
  }
  return Array.isArray(state.providerCatalogs[catKey]?.configOptions)
    ? state.providerCatalogs[catKey].configOptions
    : [];
}

function getOpenCodeOptionByKind(opts, kind) {
  if (!Array.isArray(opts)) return null;
  if (kind === "model") {
    return opts.find((o) => o.category === "model" || o.id === "model") || null;
  }
  if (kind === "effort") {
    return (
      opts.find((o) => o.category === "thought_level" || o.id === "effort" || o.id === "thought_level") ||
      null
    );
  }
  if (kind === "mode") {
    return opts.find((o) => o.category === "mode" || o.id === "mode") || null;
  }
  return null;
}

function getOpenCodeActiveValues(opts) {
  const modelOpt = getOpenCodeOptionByKind(opts, "model");
  const effortOpt = getOpenCodeOptionByKind(opts, "effort");
  const modeOpt = getOpenCodeOptionByKind(opts, "mode");
  if (
    state.activeSession &&
    state.activeSession.provider === "opencode" &&
    !state.draftNewChat &&
    !isSwitchingToProvider("opencode")
  ) {
    const hasSessionOpts =
      Array.isArray(state.activeSession.configOptions) && state.activeSession.configOptions.length > 0;
    const threadSegs = state.activeSession.thread?.segments;
    const lastSegModel =
      Array.isArray(threadSegs) && threadSegs.length ? threadSegs[threadSegs.length - 1]?.modelId || "" : "";
    const savedSegModel = state.activeSession.activeModelId || lastSegModel || "";
    return {
      model: hasSessionOpts ? (modelOpt?.currentValue || savedSegModel) : (savedSegModel || modelOpt?.currentValue || ""),
      effort: effortOpt?.currentValue || "",
      mode: modeOpt?.currentValue || "build",
    };
  }
  return {
    model:
      state.openCodeDraftModel ||
      state.settings.opencodeDefaultModel ||
      state.settings.opencodeLastModel ||
      modelOpt?.currentValue ||
      "",
    effort: state.openCodeDraftEffort || effortOpt?.currentValue || "default",
    mode: state.openCodeDraftMode || modeOpt?.currentValue || "build",
  };
}

function formatOpenCodeModelDisplay(val, modelOpt = null) {
  if (!val) return "Select model";
  const hit = modelOpt?.options?.find((o) => o.value === val);
  return hit?.name || val;
}

function recordOpenCodeModelLocal(modelId) {
  const clean = String(modelId || "").trim();
  if (!clean) return;
  state.settings.opencodeLastModel = clean;
  const prev = Array.isArray(state.settings.opencodeRecentModels)
    ? state.settings.opencodeRecentModels
    : [];
  state.settings.opencodeRecentModels = [clean, ...prev.filter((m) => m !== clean)].slice(0, 8);
}

async function togglePinnedOpenCodeModel(modelId) {
  const clean = String(modelId || "").trim();
  if (!clean) return;
  const cur = Array.isArray(state.settings.opencodePinnedModels)
    ? [...state.settings.opencodePinnedModels]
    : [];
  const next = cur.includes(clean)
    ? cur.filter((x) => x !== clean)
    : [clean, ...cur].slice(0, 50);
  state.settings.opencodePinnedModels = next;
  try {
    const saved = await apiFetch("/api/settings", {
      method: "PUT",
      body: { opencodePinnedModels: next },
    });
    if (Array.isArray(saved?.opencodePinnedModels)) {
      state.settings.opencodePinnedModels = saved.opencodePinnedModels;
    }
  } catch (err) {
    showToast(err.message);
  }
}

function formatNodeAcpSummary(n) {
  const name = n?.label || n?.id || "Device";
  const count = n?.transcriptCount ?? 0;
  const agy = n?.providers?.agy;
  if (!n?.online) return `${name} · offline`;
  if (agy?.connected) {
    return `${name} · agy ${agy.version || ""} · ${count} chats`.replace(/\s+/g, " ").trim();
  }
  if (agy?.lastError) return `${name} · ACP error`;
  return `${name} · online · ${count} chats`;
}

function renderSidebarNodesStatus() {
  if (!nodesStatusListEl) return;
  const nodes = Array.isArray(state.nodes) ? state.nodes : [];
  if (!nodes.length) {
    nodesStatusListEl.hidden = true;
    nodesStatusListEl.replaceChildren();
    return;
  }
  nodesStatusListEl.hidden = false;
  const frag = document.createDocumentFragment();
  for (const n of nodes) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sidebar-meta sidebar-node-btn";
    const agy = n?.providers?.agy;
    const dot = document.createElement("span");
    const isErr = !n?.online || Boolean(agy?.lastError);
    const isConnecting = Boolean(n?.online && agy && !agy.connected && !agy.lastError);
    dot.className = `status-dot${isErr ? " is-offline" : isConnecting ? " is-connecting" : ""}`;
    dot.setAttribute("aria-hidden", "true");
    const txt = document.createElement("span");
    txt.className = "truncate";
    txt.textContent = formatNodeAcpSummary(n);
    const tipParts = [
      `${n.label || n.id} (${n.platform || "?"}/${n.arch || "?"})`,
      n.online ? (agy?.connected ? `agy acp ${agy.version || "live"}` : agy?.lastError ? `ACP error: ${agy.lastError}` : "Spoke connected") : "Offline",
    ];
    if (n.usageScan?.brainRoot) tipParts.push(n.usageScan.brainRoot);
    btn.title = tipParts.join(" · ");
    btn.addEventListener("click", () => {
      openSettingsView("devices");
    });
    btn.append(dot, txt);
    frag.appendChild(btn);
  }
  nodesStatusListEl.replaceChildren(frag);
}

function renderAcpStatus() {
  const st = state.acpStatus || {};
  if (acpStatusDotEl) {
    acpStatusDotEl.classList.toggle("is-offline", !st.connected && Boolean(st.lastError));
    acpStatusDotEl.classList.toggle("is-connecting", !st.connected && !st.lastError);
  }
  if (acpStatusTextEl) {
    if (st.connected) {
      acpStatusTextEl.textContent = `agy acp ${st.version || ""} · live`;
    } else if (st.lastError) {
      acpStatusTextEl.textContent = `ACP error: ${st.lastError}`;
    } else {
      acpStatusTextEl.textContent = "Connecting to agy acp...";
    }
  }
  const oc = state.providers?.opencode || {};
  const showOc = Boolean(state.settings?.opencodeEnabled || oc.connected || oc.lastError);
  if (opencodeStatusMetaEl && opencodeStatusDotEl && opencodeStatusTextEl) {
    opencodeStatusMetaEl.hidden = !showOc;
    if (showOc) {
      opencodeStatusDotEl.classList.toggle("is-offline", !oc.connected && Boolean(oc.lastError));
      opencodeStatusDotEl.classList.toggle("is-connecting", !oc.connected && !oc.lastError);
      if (oc.connected) {
        opencodeStatusTextEl.textContent = `opencode ${oc.version || ""} · live`.trim();
        opencodeStatusMetaEl.title = `OpenCode ACP ${oc.version || ""} connected`;
      } else if (oc.lastError) {
        opencodeStatusTextEl.textContent = `OpenCode error: ${oc.lastError}`;
        opencodeStatusMetaEl.title = oc.lastError;
      } else {
        opencodeStatusTextEl.textContent = "Connecting to opencode acp...";
        opencodeStatusMetaEl.title = "Starting OpenCode ACP";
      }
    }
  }
  syncProviderFilterUI();

  if (serverVersionMetaEl && serverVersionTextEl) {
    const srv = state.serverInfo;
    if (srv?.version) {
      const bootTime = formatServerBootTime(srv.startedAt);
      serverVersionTextEl.textContent = bootTime
        ? `server v${srv.version} · up ${bootTime}`
        : `server v${srv.version}`;
      const tipParts = [`AgyRemote server v${srv.version}`];
      if (srv.pid) tipParts.push(`PID ${srv.pid}`);
      if (srv.startedAt) tipParts.push(`started ${srv.startedAt}`);
      serverVersionMetaEl.title = tipParts.join(" · ");
      serverVersionMetaEl.hidden = false;
    } else {
      serverVersionTextEl.textContent = "";
      serverVersionMetaEl.title = "";
      serverVersionMetaEl.hidden = true;
    }
  }
  renderSidebarNodesStatus();
  if (composerFootnoteEl) {
    const activeProv = getActiveProvider();
    const targetNodeId = getProviderTargetNodeId();
    const provStatus = getProviderStatusForNode(activeProv, targetNodeId);
    const provBinLabel = activeProv === "opencode" ? "opencode acp" : "agy acp";
    const hostLabel = targetNodeId === "local" || targetNodeId === "all" ? "local" : getNodeLabel(targetNodeId);
    if (state.creatingNewChat) {
      composerFootnoteEl.textContent = `Starting ${activeProv === "opencode" ? "OpenCode" : "Antigravity"} for ${state.creatingNewChat.name || "project"}...`;
    } else if (state.draftNewChat && !state.activeSession) {
      composerFootnoteEl.textContent = state.draftProject
        ? `Starts ${activeProv === "opencode" ? "OpenCode" : "Antigravity"} on your first message`
        : "Choose a project below to start";
    } else if (state.activeSession?.busy && state.activeSession?.compacting) {
      composerFootnoteEl.textContent = "Compacting session into checkpoint...";
    } else if (state.activeSession?.busy) {
      composerFootnoteEl.textContent = "Agent turn running — click Stop to cancel";
    } else if (state.attachingSessionId && state.attachingSessionId === state.activeChatId) {
      composerFootnoteEl.textContent = `Attaching ${provBinLabel} worker...`;
    } else if (state.activeSession && !state.activeSession.acpAttached) {
      composerFootnoteEl.textContent =
        activeProv === "opencode"
          ? "Attaches opencode acp when opened or sent"
          : "Watching transcript · attaches agy acp when you send";
    } else if (provStatus.connected) {
      const fallbackName = activeProv === "opencode" ? "OpenCode" : "Antigravity ACP";
      composerFootnoteEl.textContent = `Connected to ${provStatus.name || fallbackName} ${provStatus.version || ""} (worker attached)`.trim();
    } else {
      composerFootnoteEl.textContent = provStatus.lastError || `Waiting for ${hostLabel} ${provBinLabel} daemon...`;
    }
  }
}

// Theme management (following modern-web-guidance dark-mode-toggle)
function getStoredTheme() {
  try {
    const val = localStorage.getItem("color-scheme");
    return val === "light" || val === "dark" ? val : "system";
  } catch {
    return "system";
  }
}

const DEFAULT_ACCENT_PRESET = "violet";
const DEFAULT_BG_PRESET = "neutral";

const ACCENT_PRESET_COLORS = Object.freeze({
  violet: { light: "#6d4eb3", dark: "#a78bfa" },
  terracotta: { light: "#c96442", dark: "#d97757" },
  blue: { light: "#2b6cb0", dark: "#63a4f5" },
  emerald: { light: "#2c7a4b", dark: "#5bb981" },
  rose: { light: "#be3e5b", dark: "#e8758e" },
  amber: { light: "#a66418", dark: "#e2a84b" },
  mono: { light: "#2f2e2b", dark: "#e6e4de" },
});

const BG_PRESET_COLORS = Object.freeze({
  neutral: { light: "#ffffff", dark: "#0b0b0c" },
  warm: { light: "#faf9f5", dark: "#191918" },
  slate: { light: "#f6f8fb", dark: "#12161e" },
  sepia: { light: "#f5efe4", dark: "#1b1714" },
});

const CUSTOM_THEME_VAR_KEYS = [
  "--accent",
  "--accent-hover",
  "--accent-fg",
  "--selection-bg",
  "--bg-canvas",
  "--bg-sidebar",
  "--bg-surface",
  "--bg-surface-hover",
  "--bg-user-bubble",
  "--bg-code",
  "--bg-popover",
  "--bg-input",
  "--border",
  "--border-subtle",
  "--border-strong",
  "--text-primary",
  "--text-secondary",
  "--text-muted",
  "--scrollbar-thumb",
  "--scrollbar-thumb-hover",
];

function normalizeHexColor(raw) {
  const cleaned = String(raw || "").trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return `#${cleaned.toUpperCase()}`;
}

function parseHexRgb(hex) {
  const norm = normalizeHexColor(hex);
  if (!norm) return null;
  const n = parseInt(norm.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function relativeLuminance(r, g, b) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function getContrastingFg(hex) {
  const rgb = parseHexRgb(hex);
  if (!rgb) return "#ffffff";
  return relativeLuminance(rgb.r, rgb.g, rgb.b) > 0.17913 ? "#1a1917" : "#ffffff";
}

function mixHexColors(hexA, hexB, ratio) {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return normalizeHexColor(hexA) || "#000000";
  const t = Math.max(0, Math.min(1, Number(ratio) || 0));
  const ch = (x, y) => Math.round(x + (y - x) * t).toString(16).padStart(2, "0").toUpperCase();
  return `#${ch(a.r, b.r)}${ch(a.g, b.g)}${ch(a.b, b.b)}`;
}

function computeCustomAccentVars(hex, isDark, canvasHex = "") {
  const norm = normalizeHexColor(hex);
  if (!norm) return {};
  const baseCanvas = normalizeHexColor(canvasHex) || (isDark ? "#0B0B0C" : "#FFFFFF");
  return {
    "--accent": norm,
    "--accent-hover": isDark ? mixHexColors(norm, "#FFFFFF", 0.14) : mixHexColors(norm, "#000000", 0.14),
    "--accent-fg": getContrastingFg(norm),
    "--selection-bg": mixHexColors(baseCanvas, norm, isDark ? 0.34 : 0.22),
  };
}

function computeCustomBgVars(hex) {
  const norm = normalizeHexColor(hex);
  if (!norm) return null;
  const rgb = parseHexRgb(norm);
  const lum = relativeLuminance(rgb.r, rgb.g, rgb.b);
  const isDark = lum < 0.25;
  const vars = isDark
    ? {
        "--bg-canvas": norm,
        "--bg-sidebar": lum < 0.006 ? mixHexColors(norm, "#FFFFFF", 0.03) : mixHexColors(norm, "#000000", 0.22),
        "--bg-surface": mixHexColors(norm, "#FFFFFF", 0.065),
        "--bg-surface-hover": mixHexColors(norm, "#FFFFFF", 0.11),
        "--bg-user-bubble": mixHexColors(norm, "#FFFFFF", 0.095),
        "--bg-code": mixHexColors(norm, "#000000", 0.22),
        "--bg-popover": mixHexColors(norm, "#FFFFFF", 0.085),
        "--bg-input": mixHexColors(norm, "#FFFFFF", 0.03),
        "--border": mixHexColors(norm, "#FFFFFF", 0.14),
        "--border-subtle": mixHexColors(norm, "#FFFFFF", 0.09),
        "--border-strong": mixHexColors(norm, "#FFFFFF", 0.23),
        "--text-primary": "#ECEAE4",
        "--text-secondary": "#A6A39B",
        "--text-muted": "#7D7A72",
        "--scrollbar-thumb": mixHexColors(norm, "#FFFFFF", 0.28),
        "--scrollbar-thumb-hover": mixHexColors(norm, "#FFFFFF", 0.42),
      }
    : {
        "--bg-canvas": norm,
        "--bg-sidebar": mixHexColors(norm, "#000000", 0.045),
        "--bg-surface": mixHexColors(norm, "#FFFFFF", 0.65),
        "--bg-surface-hover": mixHexColors(norm, "#000000", 0.05),
        "--bg-user-bubble": mixHexColors(norm, "#000000", 0.06),
        "--bg-code": mixHexColors(norm, "#000000", 0.035),
        "--bg-popover": mixHexColors(norm, "#FFFFFF", 0.78),
        "--bg-input": mixHexColors(norm, "#000000", 0.02),
        "--border": mixHexColors(norm, "#000000", 0.11),
        "--border-subtle": mixHexColors(norm, "#000000", 0.065),
        "--border-strong": mixHexColors(norm, "#000000", 0.2),
        "--text-primary": "#1A1917",
        "--text-secondary": "#5B5850",
        "--text-muted": "#827E74",
        "--scrollbar-thumb": mixHexColors(norm, "#000000", 0.34),
        "--scrollbar-thumb-hover": mixHexColors(norm, "#000000", 0.5),
      };
  return { isDark, vars };
}

function isEffectiveDarkAppearance() {
  const sysDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
  const bgCustom = normalizeHexColor(state.settings.bgCustom);
  if (bgCustom) {
    const rgb = parseHexRgb(bgCustom);
    if (rgb) return relativeLuminance(rgb.r, rgb.g, rgb.b) < 0.25;
  }
  return state.settings.theme === "dark" || (state.settings.theme === "system" && sysDark);
}

function readStoredAppearanceColors() {
  try {
    const rawAccent = localStorage.getItem("agyremote-accent-preset") || DEFAULT_ACCENT_PRESET;
    const accentPreset = Object.prototype.hasOwnProperty.call(ACCENT_PRESET_COLORS, rawAccent)
      ? rawAccent
      : DEFAULT_ACCENT_PRESET;
    const accentCustom = normalizeHexColor(localStorage.getItem("agyremote-accent-custom")) || "";
    const rawBg = localStorage.getItem("agyremote-bg-preset") || DEFAULT_BG_PRESET;
    const bgPreset = Object.prototype.hasOwnProperty.call(BG_PRESET_COLORS, rawBg)
      ? rawBg
      : DEFAULT_BG_PRESET;
    const bgCustom = normalizeHexColor(localStorage.getItem("agyremote-bg-custom")) || "";
    return { accentPreset, accentCustom, bgPreset, bgCustom };
  } catch {
    return { accentPreset: DEFAULT_ACCENT_PRESET, accentCustom: "", bgPreset: DEFAULT_BG_PRESET, bgCustom: "" };
  }
}

function syncAppearanceColorUI() {
  const s = state.settings;
  const isDark = isEffectiveDarkAppearance();
  const modeKey = isDark ? "dark" : "light";

  for (const btn of Array.from(document.querySelectorAll(".appearance-swatch-btn"))) {
    const ap = btn.dataset?.accentPreset;
    if (ap) {
      btn.setAttribute("aria-checked", String(!s.accentCustom && ap === s.accentPreset));
    }
    const bp = btn.dataset?.bgPreset;
    if (bp) {
      btn.setAttribute("aria-checked", String(!s.bgCustom && bp === s.bgPreset));
    }
  }

  const activeAccentHex =
    normalizeHexColor(s.accentCustom) ||
    normalizeHexColor(
      ACCENT_PRESET_COLORS[s.accentPreset]?.[modeKey] || ACCENT_PRESET_COLORS[DEFAULT_ACCENT_PRESET][modeKey],
    );
  const accentPicker = document.getElementById("set-accent-custom-picker");
  const accentHexInput = document.getElementById("set-accent-custom-hex");
  const accentResetBtn = document.getElementById("btn-accent-reset");
  if (accentPicker && activeAccentHex) accentPicker.value = activeAccentHex.toLowerCase();
  if (accentHexInput) {
    accentHexInput.placeholder = (
      ACCENT_PRESET_COLORS[s.accentPreset]?.[modeKey] || ACCENT_PRESET_COLORS[DEFAULT_ACCENT_PRESET][modeKey]
    ).toLowerCase();
    if (document.activeElement !== accentHexInput) {
      accentHexInput.value = s.accentCustom ? s.accentCustom.toLowerCase() : "";
    }
  }
  if (accentResetBtn) {
    accentResetBtn.hidden = !s.accentCustom && s.accentPreset === DEFAULT_ACCENT_PRESET;
  }

  const activeBgHex =
    normalizeHexColor(s.bgCustom) ||
    normalizeHexColor(BG_PRESET_COLORS[s.bgPreset]?.[modeKey] || BG_PRESET_COLORS[DEFAULT_BG_PRESET][modeKey]);
  const bgPicker = document.getElementById("set-bg-custom-picker");
  const bgHexInput = document.getElementById("set-bg-custom-hex");
  const bgResetBtn = document.getElementById("btn-bg-reset");
  if (bgPicker && activeBgHex) bgPicker.value = activeBgHex.toLowerCase();
  if (bgHexInput) {
    bgHexInput.placeholder = (
      BG_PRESET_COLORS[s.bgPreset]?.[modeKey] || BG_PRESET_COLORS[DEFAULT_BG_PRESET][modeKey]
    ).toLowerCase();
    if (document.activeElement !== bgHexInput) {
      bgHexInput.value = s.bgCustom ? s.bgCustom.toLowerCase() : "";
    }
  }
  if (bgResetBtn) {
    bgResetBtn.hidden = !s.bgCustom && s.bgPreset === DEFAULT_BG_PRESET;
  }
}

function applyAppearanceColors(partial = {}, { persist = true } = {}) {
  const s = state.settings;
  if (Object.prototype.hasOwnProperty.call(partial, "accentPreset")) {
    s.accentPreset = Object.prototype.hasOwnProperty.call(ACCENT_PRESET_COLORS, partial.accentPreset)
      ? partial.accentPreset
      : DEFAULT_ACCENT_PRESET;
    if (!Object.prototype.hasOwnProperty.call(partial, "accentCustom")) {
      s.accentCustom = "";
    }
  }
  if (Object.prototype.hasOwnProperty.call(partial, "accentCustom")) {
    const norm = normalizeHexColor(partial.accentCustom);
    s.accentCustom = norm || "";
  }
  if (Object.prototype.hasOwnProperty.call(partial, "bgPreset")) {
    s.bgPreset = Object.prototype.hasOwnProperty.call(BG_PRESET_COLORS, partial.bgPreset)
      ? partial.bgPreset
      : DEFAULT_BG_PRESET;
    if (!Object.prototype.hasOwnProperty.call(partial, "bgCustom")) {
      s.bgCustom = "";
    }
  }
  if (Object.prototype.hasOwnProperty.call(partial, "bgCustom")) {
    const norm = normalizeHexColor(partial.bgCustom);
    s.bgCustom = norm || "";
  }

  const docEl = document.documentElement;
  if (docEl?.dataset) {
    if (!s.accentCustom && s.accentPreset !== DEFAULT_ACCENT_PRESET) {
      docEl.dataset.accent = s.accentPreset;
    } else {
      delete docEl.dataset.accent;
    }
    if (!s.bgCustom && s.bgPreset !== DEFAULT_BG_PRESET) {
      docEl.dataset.bgTheme = s.bgPreset;
    } else {
      delete docEl.dataset.bgTheme;
    }
  }

  for (const key of CUSTOM_THEME_VAR_KEYS) {
    docEl?.style?.removeProperty?.(key);
  }
  docEl?.style?.removeProperty?.("color-scheme");

  const customVars = {};
  const sysDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
  let effectiveDark = s.theme === "dark" || (s.theme === "system" && sysDark);
  let canvasHex =
    BG_PRESET_COLORS[s.bgPreset]?.[effectiveDark ? "dark" : "light"] ||
    (effectiveDark ? "#0B0B0C" : "#FFFFFF");

  if (s.bgCustom) {
    const bgDerived = computeCustomBgVars(s.bgCustom);
    if (bgDerived) {
      Object.assign(customVars, bgDerived.vars);
      effectiveDark = bgDerived.isDark;
      canvasHex = s.bgCustom;
      docEl?.style?.setProperty?.("color-scheme", bgDerived.isDark ? "dark" : "light");
    }
  }

  if (s.accentCustom) {
    Object.assign(customVars, computeCustomAccentVars(s.accentCustom, effectiveDark, canvasHex));
  } else if (s.bgCustom) {
    // Keep selection background harmonious over custom canvas when using an accent preset
    const baseAccent =
      ACCENT_PRESET_COLORS[s.accentPreset]?.[effectiveDark ? "dark" : "light"] ||
      (effectiveDark ? "#a78bfa" : "#6d4eb3");
    customVars["--selection-bg"] = mixHexColors(canvasHex, baseAccent, effectiveDark ? 0.34 : 0.22);
  }

  for (const [k, v] of Object.entries(customVars)) {
    docEl?.style?.setProperty?.(k, v);
  }

  if (persist) {
    try {
      localStorage.setItem("agyremote-accent-preset", s.accentPreset);
      if (s.accentCustom) localStorage.setItem("agyremote-accent-custom", s.accentCustom);
      else localStorage.removeItem("agyremote-accent-custom");
      localStorage.setItem("agyremote-bg-preset", s.bgPreset);
      if (s.bgCustom) localStorage.setItem("agyremote-bg-custom", s.bgCustom);
      else localStorage.removeItem("agyremote-bg-custom");
      if (Object.keys(customVars).length) {
        localStorage.setItem("agyremote-custom-theme-vars", JSON.stringify(customVars));
      } else {
        localStorage.removeItem("agyremote-custom-theme-vars");
      }
      if (s.bgCustom) {
        localStorage.setItem("agyremote-custom-color-scheme", effectiveDark ? "dark" : "light");
      } else {
        localStorage.removeItem("agyremote-custom-color-scheme");
      }
    } catch {}
  }

  syncAppearanceColorUI();
  syncThemeColorMeta(canvasHex, effectiveDark);
}

function syncThemeColorMeta(canvasHex, isDark) {
  const cleanHex = normalizeHexColor(canvasHex) || (isDark ? "#0B0B0C" : "#FFFFFF");
  document.querySelector?.('meta[name="theme-color"]')?.setAttribute?.("content", cleanHex);
  try {
    window.AgyAndroid?.syncSystemBars?.(cleanHex, Boolean(isDark));
  } catch {
    // Ignore non-Android bridge errors
  }
}

function applyTheme(theme) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  try {
    if (theme === "light" || theme === "dark") {
      localStorage.setItem("color-scheme", theme);
      if (meta) meta.content = theme;
    } else {
      localStorage.removeItem("color-scheme");
      if (meta) meta.content = "light dark";
    }
  } catch {
    if (meta) meta.content = theme === "system" ? "light dark" : theme;
  }
  state.settings.theme = theme;
  syncThemeControlUI();
  applyAppearanceColors({}, { persist: true });
}

function syncThemeControlUI() {
  const sysDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const sysBtn = document.getElementById("theme-system-btn");
  if (sysBtn) {
    sysBtn.textContent = `System (${sysDark ? "Dark" : "Light"})`;
  }
  document.querySelectorAll(".seg-btn[data-theme]").forEach((btn) => {
    btn.setAttribute("aria-checked", String(btn.dataset.theme === state.settings.theme));
  });
}

const IS_MAC_PLATFORM =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad|ipod/i.test(String(navigator.platform || navigator.userAgent || ""));

function formatShortcutLabel(spec) {
  const parts = String(spec || "").split("+").filter(Boolean);
  if (!parts.length) return "";
  if (IS_MAC_PLATFORM) {
    return parts
      .map((p) => (p === "Mod" ? "⌘" : p === "Alt" ? "⌥" : p === "Shift" ? "⇧" : p))
      .join("");
  }
  return parts
    .map((p) => (p === "Mod" ? "Ctrl" : p))
    .join("+");
}

function syncPlatformShortcutHints() {
  if (cmdPaletteKbdEl) {
    cmdPaletteKbdEl.textContent = IS_MAC_PLATFORM ? "⌘K" : "Ctrl K";
  }
  if (btnCommandPaletteEl) {
    btnCommandPaletteEl.setAttribute("aria-label", `Open command palette (${formatShortcutLabel("Mod+K")})`);
  }
  if (btnOpenSettingsEl) {
    btnOpenSettingsEl.setAttribute("aria-label", `Settings (${formatShortcutLabel("Mod+,")})`);
  }
  const sidebarToggleBtn = document.getElementById("btn-sidebar-toggle");
  if (sidebarToggleBtn) {
    sidebarToggleBtn.title = `Toggle conversations sidebar (${formatShortcutLabel("Mod+B")})`;
  }
  const inspectorToggleBtn = document.getElementById("btn-inspector-toggle");
  if (inspectorToggleBtn) {
    inspectorToggleBtn.title = `Toggle Workspace panel (${formatShortcutLabel("Mod+I")})`;
  }
  if (btnNewChatEl) {
    btnNewChatEl.title = `New chat (${formatShortcutLabel("Alt+N")})`;
  }
}

function syncWindowFocusState(focused) {
  document.body?.classList?.toggle("window-unfocused", !focused);
}

function getStoredVerbosity() {
  try {
    const val = localStorage.getItem("agyremote-verbosity");
    return val === "low" || val === "normal" || val === "verbose" ? val : "low";
  } catch {
    return "low";
  }
}

function applyVerbosity(val, { rerender = true } = {}) {
  const normalized = val === "low" || val === "normal" || val === "verbose" ? val : "low";
  try {
    localStorage.setItem("agyremote-verbosity", normalized);
  } catch {
    // Ignore storage write errors
  }
  state.settings.verbosity = normalized;
  syncVerbosityControlUI();
  if (rerender) renderMessages({ preserveScroll: true });
}

function syncVerbosityControlUI() {
  const v = state.settings.verbosity || "low";
  document.querySelectorAll(".seg-btn[data-verbosity]").forEach((btn) => {
    btn.setAttribute("aria-checked", String(btn.dataset.verbosity === v));
  });
  const expandChk = document.getElementById("set-expand-thinking");
  if (expandChk) {
    expandChk.disabled = false;
    expandChk.title = "";
  }
}

const HAPTICS_STORAGE_KEY = "agyremote-haptics-mode";
const DEFAULT_HAPTICS_MODE = "full";
const HAPTIC_COOLDOWN_MS = 45;
const STREAM_HAPTIC_MIN_INTERVAL_MS = 115;
const TURN_DONE_HAPTIC_MIN_DURATION_MS = 1000;
const WEB_VIBRATE_PATTERNS = {
  tap: 8,
  tick: 6,
  toggle_on: 10,
  toggle_off: 6,
  threshold_activate: 10,
  threshold_deactivate: 6,
  gesture_end: 8,
  confirm: [10, 24, 14],
  reject: [16, 28, 22],
  attention: [12, 30, 16],
  milestone: 10,
};
let lastHapticAt = 0;
let lastStreamHapticAt = 0;

function normalizeHapticsMode(val) {
  return val === "off" || val === "standard" || val === "full" ? val : DEFAULT_HAPTICS_MODE;
}

function getStoredHapticsMode() {
  try {
    return normalizeHapticsMode(localStorage.getItem(HAPTICS_STORAGE_KEY));
  } catch {
    return DEFAULT_HAPTICS_MODE;
  }
}

function isHapticsSupported() {
  if (typeof window !== "undefined" && typeof window.AgyAndroid?.haptic === "function") {
    return true;
  }
  return (
    isCoarseTouchDevice() &&
    typeof navigator !== "undefined" &&
    typeof navigator.vibrate === "function"
  );
}

function syncHapticsControlUI() {
  const mode = normalizeHapticsMode(state.settings.hapticsMode);
  if (hapticsSettingRowEl) {
    hapticsSettingRowEl.hidden = !isHapticsSupported();
    for (const btn of Array.from(hapticsSettingRowEl.querySelectorAll?.(".seg-btn") || [])) {
      if (btn?.dataset?.haptics) {
        btn.setAttribute("aria-checked", String(btn.dataset.haptics === mode));
      }
    }
  }
}

function applyHapticsMode(val, { persist = true, preview = false } = {}) {
  const normalized = normalizeHapticsMode(val);
  if (persist) {
    try {
      localStorage.setItem(HAPTICS_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage write errors
    }
  }
  state.settings.hapticsMode = normalized;
  syncHapticsControlUI();
  if (preview && normalized !== "off") {
    triggerHaptic("tick", { bypassCooldown: true });
  }
}

function triggerHaptic(kind, { bypassCooldown = false, allowHidden = false } = {}) {
  if (typeof kind !== "string" || !kind.trim()) return false;
  const mode = normalizeHapticsMode(state.settings.hapticsMode);
  if (mode === "off") return false;
  if (kind === "stream_tick" && mode !== "full") return false;
  if (!allowHidden && typeof document !== "undefined" && document.hidden) return false;

  const now = Date.now();
  if (kind === "stream_tick") {
    if (document.body?.classList?.contains?.("is-swiping-drawer")) return false;
    if (now - lastStreamHapticAt < STREAM_HAPTIC_MIN_INTERVAL_MS || now - lastHapticAt < HAPTIC_COOLDOWN_MS) {
      return false;
    }
  } else if (!bypassCooldown && now - lastHapticAt < HAPTIC_COOLDOWN_MS) {
    return false;
  }

  if (typeof window !== "undefined" && typeof window.AgyAndroid?.haptic === "function") {
    try {
      window.AgyAndroid.haptic(kind);
      lastHapticAt = now;
      if (kind === "stream_tick") lastStreamHapticAt = now;
      return true;
    } catch {
      return false;
    }
  }

  if (
    kind !== "stream_tick" &&
    isCoarseTouchDevice() &&
    typeof navigator !== "undefined" &&
    typeof navigator.vibrate === "function"
  ) {
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
      return false;
    }
    try {
      navigator.vibrate(WEB_VIBRATE_PATTERNS[kind] || 8);
      lastHapticAt = now;
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

window.addEventListener("storage", (e) => {
  if (e.key === "color-scheme") {
    state.settings.theme = getStoredTheme();
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = state.settings.theme === "system" ? "light dark" : state.settings.theme;
    syncThemeControlUI();
    applyAppearanceColors({}, { persist: false });
  } else if (
    e.key === "agyremote-accent-preset" ||
    e.key === "agyremote-accent-custom" ||
    e.key === "agyremote-bg-preset" ||
    e.key === "agyremote-bg-custom"
  ) {
    applyAppearanceColors(readStoredAppearanceColors(), { persist: false });
  } else if (e.key === "agyremote-verbosity") {
    state.settings.verbosity = getStoredVerbosity();
    syncVerbosityControlUI();
    renderMessages({ preserveScroll: true });
  } else if (e.key === HAPTICS_STORAGE_KEY) {
    state.settings.hapticsMode = getStoredHapticsMode();
    syncHapticsControlUI();
  }
});

window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => {
  syncThemeControlUI();
  applyAppearanceColors({}, { persist: true });
});

// Responsive sidebar/inspector drawers, finger-tracking swipes & Universal Back
const SWIPE_EDGE_GUARD_PX = 28;
const SWIPE_LOCK_PX = 14;
const SWIPE_SNAP_PROGRESS = 0.35;
const SWIPE_SNAP_VELOCITY = 0.45;
const SWIPE_YIELD_SCROLLER_CLASSES = [
  "code-block",
  "diff-table-wrap",
  "usage-table-wrap",
  "inspector-tabbar",
  "settings-nav",
  "usage-tabbar",
  "composer-bar",
  "pane-scroll",
  "sidebar-device-filter",
];

function isCoarseTouchDevice() {
  try {
    const coarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
    const hover = Boolean(window.matchMedia?.("(hover: hover)")?.matches);
    return coarse && !hover;
  } catch {
    return false;
  }
}

function getOpenModalDialogs() {
  const open = new Set(
    Array.from(document.querySelectorAll?.("dialog") || []).filter((d) => Boolean(d?.open)),
  );
  if (settingsDialogEl?.open) open.add(settingsDialogEl);
  if (cmdPaletteDialogEl?.open) open.add(cmdPaletteDialogEl);
  return [...open];
}

function hasDismissableMobileLayer() {
  if (getOpenModalDialogs().length > 0) return true;
  if (hasOpenPopover()) return true;
  if (slashMenuEl && !slashMenuEl.hidden) return true;
  if (state.inUsage) return true;
  if (window.innerWidth <= 1060 && !document.body.classList.contains("inspector-collapsed")) return true;
  if (window.innerWidth <= 780 && !document.body.classList.contains("sidebar-collapsed")) return true;
  return false;
}

function syncAndroidBackState() {
  try {
    window.AgyAndroid?.setCanGoBack?.(hasDismissableMobileLayer());
  } catch {
    // Ignore non-Android environments
  }
}

function handleMobileBackNavigation() {
  const openDialogs = getOpenModalDialogs();
  if (openDialogs.length > 0) {
    const top = openDialogs[openDialogs.length - 1];
    if (top === cmdPaletteDialogEl) {
      void closeCommandPalette({ restoreFocus: false });
    } else if (top === settingsDialogEl) {
      closeSettingsModal();
    } else {
      top.close?.();
    }
    syncAndroidBackState();
    return "consumed";
  }

  if (hasOpenPopover()) {
    closeOpenPopovers();
    syncAndroidBackState();
    return "consumed";
  }

  if (slashMenuEl && !slashMenuEl.hidden) {
    slashMenuEl.hidden = true;
    syncAndroidBackState();
    return "consumed";
  }

  if (state.inUsage) {
    setView("chat");
    syncAndroidBackState();
    return "consumed";
  }

  if (window.innerWidth <= 1060 && !document.body.classList.contains("inspector-collapsed")) {
    toggleInspector(false);
    return "consumed";
  }

  if (window.innerWidth <= 780 && !document.body.classList.contains("sidebar-collapsed")) {
    toggleSidebar(false);
    return "consumed";
  }

  syncAndroidBackState();
  return "unhandled";
}

function shouldYieldSwipeToTarget(target, dx = 0) {
  if (getOpenModalDialogs().length > 0 || hasOpenPopover()) return true;
  if (typeof window.getSelection === "function") {
    const selectedText = String(window.getSelection()?.toString?.() || "").trim();
    if (selectedText.length > 0) return true;
  }

  let cur = target;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const tag = String(cur.tagName || "").toUpperCase();
    if (tag === "DIALOG" && cur.open) return true;
    if (tag === "INPUT" && String(cur.type || "").toLowerCase() === "range") return true;
    if (cur.dataset?.swipeIgnore !== undefined || cur.hasAttribute?.("data-swipe-ignore")) {
      return true;
    }
    try {
      if (cur.matches?.(":popover-open")) return true;
    } catch {
      // Ignore unsupported pseudo-classes
    }
    const cl = cur.classList;
    if (
      cl?.contains?.("term-stage") ||
      cl?.contains?.("term-viewport") ||
      cl?.contains?.("swarm-graph-view") ||
      cl?.contains?.("menu-popover")
    ) {
      return true;
    }

    const sw = Number(cur.scrollWidth || 0);
    const cw = Number(cur.clientWidth || 0);
    if (sw > cw + 2) {
      let cs = null;
      try {
        cs = window.getComputedStyle?.(cur);
      } catch {
        cs = null;
      }
      const ox = String(cs?.overflowX || "").toLowerCase();
      const isKnownScroller =
        tag === "PRE" ||
        ox === "auto" ||
        ox === "scroll" ||
        SWIPE_YIELD_SCROLLER_CLASSES.some((cls) => cl?.contains?.(cls));
      if (isKnownScroller) {
        const sl = Number(cur.scrollLeft || 0);
        const canScrollLeft = sl > 1;
        const canScrollRight = sl + cw < sw - 1;
        if (!dx || (dx > 0 && canScrollLeft) || (dx < 0 && canScrollRight)) {
          return true;
        }
      }
    }
    cur = cur.parentElement || cur.parentNode || null;
  }
  return false;
}

function computeSwipeSnapDecision({ progress, velocityPxMs = 0, opening }) {
  const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
  const vel = Number(velocityPxMs) || 0;
  if (opening) {
    return clamped >= SWIPE_SNAP_PROGRESS || vel >= SWIPE_SNAP_VELOCITY;
  }
  const closedProgress = 1 - clamped;
  return !(closedProgress >= SWIPE_SNAP_PROGRESS || -vel >= SWIPE_SNAP_VELOCITY);
}

let activeDrawerSwipeReset = null;

function resetViewportScrollOffset() {
  try {
    const docEl = document?.documentElement;
    if (docEl) {
      if (docEl.scrollLeft) docEl.scrollLeft = 0;
      if (docEl.scrollTop) docEl.scrollTop = 0;
    }
    const body = document?.body;
    if (body) {
      if (body.scrollLeft) body.scrollLeft = 0;
      if (body.scrollTop) body.scrollTop = 0;
    }
    if ((window.scrollX || window.scrollY) && typeof window.scrollTo === "function") {
      window.scrollTo(0, 0);
    }
  } catch {
    // Ignore mock or restricted scroll environments
  }
}

function clearDrawerInlineStyles() {
  document.body?.classList?.remove("is-swiping-drawer");
  for (const el of [sidebarEl, inspectorEl]) {
    if (!el?.style) continue;
    el.style.removeProperty?.("transform");
    el.style.removeProperty?.("opacity");
    el.style.removeProperty?.("visibility");
    el.style.removeProperty?.("pointer-events");
  }
  if (drawerBackdrop?.style) {
    drawerBackdrop.style.removeProperty?.("opacity");
  }
  resetViewportScrollOffset();
}

function initMobileDrawerSwipeGestures() {
  if (typeof document.addEventListener !== "function") return;
  let drag = null;

  const cancelActiveDrag = ({ restoreBackdrop = true } = {}) => {
    const hadMode = Boolean(drag?.mode);
    drag = null;
    clearDrawerInlineStyles();
    if (restoreBackdrop && hadMode) {
      updateBackdrop();
    }
  };

  activeDrawerSwipeReset = () => cancelActiveDrag({ restoreBackdrop: false });

  const getDrawerWidth = (drawerEl, fallback) => {
    const w = Number(drawerEl?.getBoundingClientRect?.()?.width || 0);
    return w > 0 ? w : fallback;
  };

  document.addEventListener(
    "touchstart",
    (e) => {
      if (!e.touches || e.touches.length !== 1) {
        cancelActiveDrag({ restoreBackdrop: true });
        return;
      }
      if (drag) {
        cancelActiveDrag({ restoreBackdrop: true });
      }
      if (document.body.classList.contains("is-resizing")) return;
      if (getOpenModalDialogs().length > 0 || hasOpenPopover()) return;
      const t = e.touches[0];
      const vw = Number(window.innerWidth || 0);
      const sidebarOpen = vw <= 780 && !document.body.classList.contains("sidebar-collapsed");
      const inspectorOpen = vw <= 1060 && !state.inUsage && !document.body.classList.contains("inspector-collapsed");
      if (!sidebarOpen && !inspectorOpen) {
        if (t.clientX < SWIPE_EDGE_GUARD_PX || t.clientX > vw - SWIPE_EDGE_GUARD_PX) {
          return;
        }
      }
      const now = Date.now();
      drag = {
        touchId: t.identifier,
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastTime: now,
        prevX: t.clientX,
        prevTime: now,
        target: e.target,
        vw,
        sidebarOpen,
        inspectorOpen,
        mode: null,
        drawerEl: null,
        width: 280,
        progress: sidebarOpen || inspectorOpen ? 1 : 0,
        thresholdCrossed: false,
        aborted: false,
      };
    },
    { passive: true },
  );

  document.addEventListener(
    "touchmove",
    (e) => {
      if (!drag || drag.aborted) return;
      if (!e.touches || e.touches.length !== 1) {
        cancelActiveDrag({ restoreBackdrop: true });
        return;
      }
      const t = e.touches[0];
      if (drag.touchId !== undefined && t.identifier !== drag.touchId) {
        cancelActiveDrag({ restoreBackdrop: true });
        return;
      }
      const dx = t.clientX - drag.startX;
      const dy = t.clientY - drag.startY;
      const now = Date.now();

      if (!drag.mode) {
        if (Math.abs(dx) < SWIPE_LOCK_PX && Math.abs(dy) < SWIPE_LOCK_PX) return;
        if (Math.abs(dy) * 1.4 >= Math.abs(dx)) {
          drag.aborted = true;
          return;
        }
        if (shouldYieldSwipeToTarget(drag.target, dx)) {
          drag.aborted = true;
          return;
        }

        const startEl = drag.target;
        const onBackdrop = Boolean(startEl && (startEl === drawerBackdrop || startEl.closest?.("#drawer-backdrop")));
        const onSidebar = Boolean(startEl && (startEl === sidebarEl || startEl.closest?.("#sidebar")));
        const onInspector = Boolean(startEl && (startEl === inspectorEl || startEl.closest?.("#inspector")));

        if (drag.sidebarOpen && (onSidebar || onBackdrop)) {
          drag.mode = "sidebar-close";
          drag.drawerEl = sidebarEl;
          drag.width = getDrawerWidth(sidebarEl, Math.min(290, drag.vw * 0.86));
          if (dx > 0) drag.startX = t.clientX;
        } else if (drag.inspectorOpen && (onInspector || onBackdrop)) {
          drag.mode = "inspector-close";
          drag.drawerEl = inspectorEl;
          drag.width = getDrawerWidth(inspectorEl, Math.min(460, drag.vw * 0.92));
          if (dx < 0) drag.startX = t.clientX;
        } else if (!drag.sidebarOpen && !drag.inspectorOpen && dx > 0 && drag.vw <= 780 && sidebarEl) {
          drag.mode = "sidebar-open";
          drag.drawerEl = sidebarEl;
          drag.width = getDrawerWidth(sidebarEl, Math.min(290, drag.vw * 0.86));
        } else if (
          !drag.sidebarOpen &&
          !drag.inspectorOpen &&
          dx < 0 &&
          drag.vw <= 1060 &&
          !state.inUsage &&
          inspectorEl
        ) {
          drag.mode = "inspector-open";
          drag.drawerEl = inspectorEl;
          drag.width = getDrawerWidth(inspectorEl, Math.min(460, drag.vw * 0.92));
        } else {
          drag.aborted = true;
          return;
        }

        document.body.classList.add("is-swiping-drawer");
        if (drawerBackdrop) {
          delete drawerBackdrop.dataset.animTarget;
          drawerBackdrop.removeAttribute?.("data-closing");
          drawerBackdrop.hidden = false;
        }
      }

      if (e.cancelable) e.preventDefault();
      if (drag.mode === "sidebar-close" && t.clientX > drag.startX) {
        drag.startX = t.clientX;
      } else if (drag.mode === "inspector-close" && t.clientX < drag.startX) {
        drag.startX = t.clientX;
      }
      const curDx = t.clientX - drag.startX;
      if (now - drag.lastTime >= 10) {
        drag.prevX = drag.lastX;
        drag.prevTime = drag.lastTime;
      }
      drag.lastX = t.clientX;
      drag.lastTime = now;

      const w = Math.max(120, drag.width);
      let progress = 0;
      let tx = 0;
      if (drag.mode === "sidebar-open") {
        progress = Math.max(0, Math.min(1, curDx / w));
        tx = Math.min(0, Math.max(-w, -(1 - progress) * w));
      } else if (drag.mode === "sidebar-close") {
        progress = Math.max(0, Math.min(1, 1 + curDx / w));
        tx = Math.min(0, Math.max(-w, -(1 - progress) * w));
      } else if (drag.mode === "inspector-open") {
        progress = Math.max(0, Math.min(1, -curDx / w));
        tx = Math.max(0, Math.min(w, (1 - progress) * w));
      } else if (drag.mode === "inspector-close") {
        progress = Math.max(0, Math.min(1, 1 - curDx / w));
        tx = Math.max(0, Math.min(w, (1 - progress) * w));
      }
      drag.progress = progress;
      const openingSwipe = drag.mode.endsWith("-open");
      const willCommit = openingSwipe
        ? progress >= SWIPE_SNAP_PROGRESS
        : 1 - progress >= SWIPE_SNAP_PROGRESS;
      if (willCommit !== drag.thresholdCrossed) {
        drag.thresholdCrossed = willCommit;
        triggerHaptic(willCommit ? "threshold_activate" : "threshold_deactivate", {
          bypassCooldown: true,
        });
      }
      if (drag.drawerEl?.style) {
        drag.drawerEl.style.transform = `translate3d(${tx.toFixed(1)}px, 0, 0)`;
        drag.drawerEl.style.opacity = "1";
        drag.drawerEl.style.visibility = "visible";
        drag.drawerEl.style.pointerEvents = "auto";
      }
      if (drawerBackdrop?.style) {
        drawerBackdrop.style.opacity = progress.toFixed(3);
      }
    },
    { passive: false },
  );

  const finishSwipe = (e, cancelled = false) => {
    if (!drag) return;
    if (
      !cancelled &&
      drag.touchId !== undefined &&
      e?.changedTouches &&
      !Array.from(e.changedTouches).some((ct) => ct.identifier === drag.touchId)
    ) {
      return;
    }
    const activeDrag = drag;
    drag = null;
    if (!activeDrag.mode) return;

    const stale = Date.now() - activeDrag.lastTime > 90;
    const dt = Math.max(12, activeDrag.lastTime - activeDrag.prevTime);
    const rawVel = stale ? 0 : (activeDrag.lastX - activeDrag.prevX) / dt;
    const isSidebar = activeDrag.mode.startsWith("sidebar-");
    const opening = activeDrag.mode.endsWith("-open");
    const directionalVel = isSidebar ? rawVel : -rawVel;
    const nextOpen = cancelled
      ? !opening
      : computeSwipeSnapDecision({
          progress: activeDrag.progress,
          velocityPxMs: directionalVel,
          opening,
        });

    clearDrawerInlineStyles();
    if (!cancelled && nextOpen === opening) {
      triggerHaptic("gesture_end", { bypassCooldown: true });
    }
    if (isSidebar) {
      toggleSidebar(nextOpen);
    } else {
      toggleInspector(nextOpen);
    }
  };

  document.addEventListener("touchend", (e) => finishSwipe(e, false), { passive: true });
  document.addEventListener("touchcancel", (e) => finishSwipe(e, true), { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelActiveDrag({ restoreBackdrop: true });
  });
  if (typeof window.addEventListener === "function") {
    window.addEventListener("blur", () => cancelActiveDrag({ restoreBackdrop: true }));
    window.addEventListener("orientationchange", () => cancelActiveDrag({ restoreBackdrop: true }));
  }
}

function initMobileViewportSync() {
  const vv = window.visualViewport;
  if (!vv || typeof vv.addEventListener !== "function") return;
  let lastHeight = Number(vv.height || 0);
  vv.addEventListener("resize", () => {
    const nextHeight = Number(vv.height || 0);
    const shrank = lastHeight > 0 && nextHeight < lastHeight - 60;
    lastHeight = nextHeight;
    if (
      shrank &&
      window.innerWidth <= 780 &&
      messageScrollEl &&
      document.activeElement &&
      safeNodeContains(promptInputEl, document.activeElement)
    ) {
      const distBottom =
        Number(messageScrollEl.scrollHeight || 0) -
        Number(messageScrollEl.scrollTop || 0) -
        Number(messageScrollEl.clientHeight || 0);
      if (distBottom <= 96) {
        requestAnimationFrame(() => {
          messageScrollEl.scrollTop = messageScrollEl.scrollHeight;
        });
      }
    }
  });
  vv.addEventListener("scroll", () => {
    if (Number(vv.scale || 1) <= 1.01 && (window.scrollX || window.scrollY)) {
      resetViewportScrollOffset();
    }
  });
}

function receiveAndroidSharePayload(payload) {
  if (!payload || typeof payload !== "object") {
    return { addedText: false, addedAttachments: 0 };
  }
  if (state.inUsage) setView("chat");
  if (window.innerWidth <= 780 && !document.body.classList.contains("sidebar-collapsed")) {
    toggleSidebar(false);
  }
  if (window.innerWidth <= 1060 && !document.body.classList.contains("inspector-collapsed")) {
    toggleInspector(false);
  }

  let addedText = false;
  const sharedText = typeof payload.text === "string" ? payload.text.trim() : "";
  if (sharedText) {
    const cur = getComposerMarkdown().trimEnd();
    const combined = cur ? `${cur}\n${sharedText}` : sharedText;
    setComposerMarkdown(combined, { focus: true });
    addedText = true;
  }

  let addedAttachments = 0;
  const rawAtts = Array.isArray(payload.attachments) ? payload.attachments : [];
  for (const raw of rawAtts) {
    if (!raw || typeof raw !== "object") continue;
    const size = Number(raw.size || 0);
    if (size > MAX_ATTACH_FILE_BYTES) {
      showToast(`${raw.name || "File"} exceeds 6 MB limit`);
      continue;
    }
    const mime = String(raw.mimeType || "application/octet-stream").trim() || "application/octet-stream";
    const isRasterImage =
      raw.kind === "image" ||
      RASTER_IMAGE_MIME_RE.test(mime) ||
      RASTER_IMAGE_EXT_RE.test(String(raw.name || ""));
    const attName = nextAttachedFileName({ name: raw.name || "", type: mime }, isRasterImage);
    if (isRasterImage && typeof raw.data === "string" && raw.data) {
      state.attachments.push({
        kind: "image",
        name: attName,
        mimeType: mime,
        size,
        data: raw.data,
        previewUrl: `data:${mime};base64,${raw.data}`,
      });
      addedAttachments += 1;
    } else if (typeof raw.text === "string") {
      state.attachments.push({
        kind: "file",
        name: attName,
        mimeType: mime === "application/octet-stream" ? "text/plain" : mime,
        size,
        text: raw.text,
      });
      addedAttachments += 1;
    } else if (typeof raw.data === "string" && raw.data) {
      state.attachments.push({
        kind: "file",
        name: attName,
        mimeType: mime,
        size,
        data: raw.data,
      });
      addedAttachments += 1;
    }
  }

  if (addedAttachments > 0) {
    renderAttachmentChips();
  }
  if (addedText || addedAttachments > 0) {
    saveComposerDraftForKey(getCurrentComposerDraftKey());
    syncSendButtonState();
    promptInputEl?.focus?.();
  }
  return { addedText, addedAttachments };
}

function syncAndroidSettingsUI() {
  const androidBridge = typeof window !== "undefined" ? window.AgyAndroid : null;
  if (!androidBridge) {
    if (androidBiometricRowEl) androidBiometricRowEl.hidden = true;
    if (androidServerRowEl) androidServerRowEl.hidden = true;
    if (btnSwitchHostEl) btnSwitchHostEl.hidden = true;
    syncHapticsControlUI();
    return;
  }
  let info = {};
  try {
    const raw = androidBridge.getShellInfo?.();
    if (typeof raw === "string" && raw) info = JSON.parse(raw);
    else if (raw && typeof raw === "object") info = raw;
  } catch {
    info = {};
  }
  if (androidServerRowEl) androidServerRowEl.hidden = false;
  if (btnSwitchHostEl) btnSwitchHostEl.hidden = false;
  if (androidServerUrlDescEl) {
    androidServerUrlDescEl.textContent =
      String(info.activeHostUrl || "").trim() || window.location?.origin || "";
  }
  if (androidBiometricRowEl) {
    androidBiometricRowEl.hidden = info.biometricAvailable === false;
  }
  if (setAndroidBiometricLockEl) {
    setAndroidBiometricLockEl.checked = Boolean(info.biometricLockEnabled);
  }
  syncHapticsControlUI();
}

function initAndroidBridge() {
  window.__agyHandleBack = handleMobileBackNavigation;
  window.__agyReceiveShare = receiveAndroidSharePayload;
  window.__agySetAppBackgrounded = (bg) =>
    bg ? suspendAcpWebSocketForBackground() : resumeAcpWebSocketFromBackground();
  window.__agyOpenSession = (sid) => {
    const clean = String(sid || "").trim();
    if (!clean) return;
    if (state.inUsage) setView("chat");
    if (window.innerWidth <= 780) toggleSidebar(false);
    if (window.innerWidth <= 1060) toggleInspector(false);
    const match = state.sessions.find((s) => s.sessionId === clean);
    void selectSession(clean, match?.cwd);
  };

  if (btnSwitchHostEl) {
    btnSwitchHostEl.addEventListener("click", () => {
      try {
        closeSettingsModal();
        window.AgyAndroid?.openHostSwitcher?.();
      } catch {
        // Ignore bridge errors
      }
    });
  }

  if (setAndroidBiometricLockEl) {
    setAndroidBiometricLockEl.addEventListener("change", () => {
      const requested = Boolean(setAndroidBiometricLockEl.checked);
      try {
        const applied = window.AgyAndroid?.setBiometricEnabled?.(requested);
        if (typeof applied === "boolean") {
          setAndroidBiometricLockEl.checked = applied;
        }
        showToast(setAndroidBiometricLockEl.checked ? "Biometric app lock enabled" : "Biometric app lock disabled");
      } catch {
        // Keep current toggle state
      }
    });
  }

  syncAndroidSettingsUI();

  if (typeof document.addEventListener === "function") {
    document.addEventListener("toggle", () => syncAndroidBackState(), true);
    document.addEventListener("close", () => syncAndroidBackState(), true);
  }
  for (const dlg of Array.from(document.querySelectorAll?.("dialog") || [])) {
    dlg?.addEventListener?.("close", () => syncAndroidBackState());
  }
  if (window.AgyAndroid && typeof MutationObserver === "function") {
    const dlgObserver = new MutationObserver(() => syncAndroidBackState());
    for (const dlg of Array.from(document.querySelectorAll?.("dialog") || [])) {
      dlgObserver.observe(dlg, { attributes: true, attributeFilter: ["open"] });
    }
  }
  syncAndroidBackState();
}

function updateBackdrop() {
  const narrow = window.innerWidth <= 1060;
  const veryNarrow = window.innerWidth <= 780;
  const sidebarOpen = !document.body.classList.contains("sidebar-collapsed");
  const inspectorOpen =
    !document.body.classList.contains("inspector-collapsed") && !state.inUsage;
  if (!inspectorOpen && typeof stopSwarmPlayback === "function") {
    stopSwarmPlayback();
  }
  const show = (veryNarrow && sidebarOpen) || (narrow && inspectorOpen);
  setAnimatedVisible(drawerBackdrop, show);
  syncAndroidBackState();
}

if (window.innerWidth <= 1060) {
  document.body.classList.add("inspector-collapsed");
}
if (window.innerWidth <= 780) {
  document.body.classList.add("sidebar-collapsed");
}

function toggleSidebar(forceOpen = null) {
  activeDrawerSwipeReset?.();
  clearDrawerInlineStyles();
  const currentlyCollapsed = document.body.classList.contains("sidebar-collapsed");
  const nextCollapsed = forceOpen === null ? !currentlyCollapsed : !forceOpen;
  document.body.classList.toggle("sidebar-collapsed", nextCollapsed);
  updateBackdrop();
  if (!nextCollapsed && window.innerWidth > 1060 && typeof applyInspectorWidth === "function") {
    applyInspectorWidth(getCurrentInspectorWidthPx(), false);
  }
}

function toggleInspector(forceOpen = null) {
  activeDrawerSwipeReset?.();
  clearDrawerInlineStyles();
  const currentlyCollapsed = document.body.classList.contains("inspector-collapsed");
  const nextCollapsed = forceOpen === null ? !currentlyCollapsed : !forceOpen;
  if (!nextCollapsed && state.inUsage) {
    setView("chat");
  }
  document.body.classList.toggle("inspector-collapsed", nextCollapsed);
  const expanded = !nextCollapsed;
  document.getElementById("btn-inspector-toggle")?.setAttribute("aria-expanded", String(expanded));
  updateBackdrop();
}

document.getElementById("btn-sidebar-toggle").addEventListener("click", () => {
  toggleSidebar();
});

document.getElementById("btn-sidebar-close").addEventListener("click", () => {
  toggleSidebar(false);
});

document.getElementById("btn-inspector-toggle").addEventListener("click", () => {
  toggleInspector();
});

document.getElementById("btn-inspector-close").addEventListener("click", () => {
  toggleInspector(false);
});

drawerBackdrop.addEventListener("click", () => {
  activeDrawerSwipeReset?.();
  clearDrawerInlineStyles();
  if (window.innerWidth <= 780) document.body.classList.add("sidebar-collapsed");
  if (window.innerWidth <= 1060) document.body.classList.add("inspector-collapsed");
  updateBackdrop();
});

window.addEventListener("resize", () => {
  activeDrawerSwipeReset?.();
  clearDrawerInlineStyles();
  hideUiTooltip({ immediate: true });
  updateBackdrop();
});

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function isTextEditableElement(el) {
  if (!el) return false;
  const tag = String(el.tagName || "").toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const inputType = String(el.type || el.getAttribute?.("type") || "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  if (el.isContentEditable || el.getAttribute?.("contenteditable") === "true") return true;
  if (el.closest?.("#prompt-input, [contenteditable='true']")) return true;
  return false;
}

function isEditableElement(el) {
  if (!el) return false;
  return isTextEditableElement(el) || String(el.tagName || "").toUpperCase() === "SELECT";
}

function hasOpenPopover() {
  for (const p of Array.from(document.querySelectorAll?.(".menu-popover") || [])) {
    try {
      if (p?.matches?.(":popover-open")) return true;
    } catch {
      // Ignore unsupported pseudo-classes
    }
  }
  return false;
}

function closeOpenPopovers() {
  for (const p of Array.from(document.querySelectorAll?.(".menu-popover") || [])) {
    try {
      if (p?.matches?.(":popover-open")) p.hidePopover?.();
    } catch {
      // Ignore unsupported pseudo-classes
    }
  }
}

function focusPromptInputAtEnd() {
  if (!promptInputEl) return;
  promptInputEl.focus?.();
  if (typeof setComposerCaretAtEnd === "function") {
    setComposerCaretAtEnd(promptInputEl);
  }
}

// Desktop Hover & Focus Tooltips (popover="hint")
const uiTooltipState = {
  anchorEl: null,
  data: null,
  open: false,
  showTimer: null,
  hideTimer: null,
  boundDescribedBy: null,
};

function clearUiTooltipTimers() {
  if (uiTooltipState.showTimer) {
    window.clearTimeout(uiTooltipState.showTimer);
    uiTooltipState.showTimer = null;
  }
  if (uiTooltipState.hideTimer) {
    window.clearTimeout(uiTooltipState.hideTimer);
    uiTooltipState.hideTimer = null;
  }
}

function clearUiTooltipAria() {
  const prev = uiTooltipState.boundDescribedBy;
  if (prev && prev.getAttribute?.("aria-describedby") === "ui-tooltip") {
    prev.removeAttribute("aria-describedby");
  }
  uiTooltipState.boundDescribedBy = null;
}

function formatTooltipTimestamp(isoOrMs) {
  if (!isoOrMs) return "";
  const ts = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ts)) return "";
  const rel = formatRelativeTime(ts);
  let exact = "";
  try {
    exact = new Date(ts).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    exact = "";
  }
  if (exact && rel) return `Updated ${exact} · ${rel}`;
  return exact ? `Updated ${exact}` : rel ? `Updated ${rel}` : "";
}

function buildUiTooltipContent(data) {
  const frag = document.createDocumentFragment();
  if (data?.title || data?.shortcut) {
    const head = document.createElement("div");
    head.className = "ui-tooltip-head";
    if (data.title) {
      const titleEl = document.createElement("div");
      titleEl.className = "ui-tooltip-title";
      titleEl.textContent = data.title;
      head.appendChild(titleEl);
    }
    if (data.shortcut) {
      const kbdEl = document.createElement("kbd");
      kbdEl.className = "ui-tooltip-kbd";
      kbdEl.textContent = data.shortcut;
      head.appendChild(kbdEl);
    }
    frag.appendChild(head);
  }
  if (data?.body) {
    const bodyEl = document.createElement("div");
    bodyEl.className = "ui-tooltip-body";
    bodyEl.textContent = data.body;
    frag.appendChild(bodyEl);
  }
  if (data?.path) {
    const pathEl = document.createElement("div");
    pathEl.className = "ui-tooltip-path";
    pathEl.textContent = data.path;
    frag.appendChild(pathEl);
  }
  if (data?.meta) {
    const metaEl = document.createElement("div");
    metaEl.className = "ui-tooltip-meta";
    metaEl.textContent = data.meta;
    frag.appendChild(metaEl);
  }
  return frag;
}

function positionUiTooltip(anchorEl, { preferSide = "right", containerEl = null } = {}) {
  if (!uiTooltipEl || !anchorEl) return;
  const anchorRect = anchorEl.getBoundingClientRect?.();
  if (!anchorRect) return;
  const box = containerEl?.getBoundingClientRect?.() || anchorRect;
  const tipRect = uiTooltipEl.getBoundingClientRect?.() || {};
  const tipW = Math.max(tipRect.width || uiTooltipEl.offsetWidth || 220, 40);
  const tipH = Math.max(tipRect.height || uiTooltipEl.offsetHeight || 48, 24);
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  const margin = 10;
  const gap = 10;
  const clamp = (val, lo, hi) => Math.max(lo, Math.min(val, Math.max(lo, hi)));

  let left = margin;
  let top = margin;

  if (preferSide === "right") {
    if (box.right + gap + tipW <= vw - margin) {
      left = box.right + gap;
      top = clamp(anchorRect.top - 4, margin, vh - tipH - margin);
    } else if (box.left - gap - tipW >= margin) {
      left = box.left - gap - tipW;
      top = clamp(anchorRect.top - 4, margin, vh - tipH - margin);
    } else {
      top =
        anchorRect.bottom + 6 + tipH <= vh - margin
          ? anchorRect.bottom + 6
          : Math.max(margin, anchorRect.top - tipH - 6);
      left = clamp(anchorRect.left, margin, vw - tipW - margin);
    }
  } else {
    const bottomTop = anchorRect.bottom + 6;
    const topAbove = anchorRect.top - tipH - 6;
    if (preferSide === "top") {
      top = topAbove >= margin ? topAbove : Math.min(bottomTop, vh - tipH - margin);
    } else {
      top = bottomTop + tipH <= vh - margin ? bottomTop : Math.max(margin, topAbove);
    }
    left = clamp(anchorRect.left, margin, vw - tipW - margin);
  }

  uiTooltipEl.style.left = `${Math.round(left)}px`;
  uiTooltipEl.style.top = `${Math.round(top)}px`;
}

function hideUiTooltip({ immediate = false } = {}) {
  if (uiTooltipState.showTimer) {
    window.clearTimeout(uiTooltipState.showTimer);
    uiTooltipState.showTimer = null;
  }
  if (!immediate) {
    if (!uiTooltipState.open) return;
    if (uiTooltipState.hideTimer) window.clearTimeout(uiTooltipState.hideTimer);
    uiTooltipState.hideTimer = window.setTimeout(() => {
      hideUiTooltip({ immediate: true });
    }, 100);
    return;
  }
  clearUiTooltipTimers();
  clearUiTooltipAria();
  uiTooltipState.open = false;
  uiTooltipState.anchorEl = null;
  uiTooltipState.data = null;
  if (!uiTooltipEl) return;
  uiTooltipEl.classList?.remove("is-open");
  try {
    if (uiTooltipEl.matches?.(":popover-open")) {
      uiTooltipEl.hidePopover?.();
    }
  } catch {
    // Ignore unsupported Popover API errors
  }
}

function showUiTooltip(anchorEl, data, opts = {}) {
  if (!uiTooltipEl || !anchorEl || !data) return;
  if (!data.title && !data.body && !data.path && !data.meta) {
    hideUiTooltip({ immediate: true });
    return;
  }
  clearUiTooltipTimers();
  clearUiTooltipAria();

  uiTooltipState.anchorEl = anchorEl;
  uiTooltipState.data = data;
  uiTooltipState.open = true;
  uiTooltipEl.replaceChildren(buildUiTooltipContent(data));
  uiTooltipEl.classList?.add("is-open");
  try {
    if (!uiTooltipEl.matches?.(":popover-open")) {
      uiTooltipEl.showPopover?.();
    }
  } catch {
    // Fallback to .is-open CSS class when Popover API is unavailable
  }
  if (!anchorEl.hasAttribute?.("aria-describedby")) {
    anchorEl.setAttribute?.("aria-describedby", "ui-tooltip");
    uiTooltipState.boundDescribedBy = anchorEl;
  }
  positionUiTooltip(anchorEl, opts);
}

function scheduleUiTooltip(anchorEl, data, opts = {}) {
  if (!uiTooltipEl || !anchorEl || !data) return;
  if (!data.title && !data.body && !data.path && !data.meta) {
    hideUiTooltip({ immediate: true });
    return;
  }
  clearUiTooltipTimers();
  const delayMs = opts.delayMs ?? 200;
  if (uiTooltipState.open || delayMs <= 0) {
    showUiTooltip(anchorEl, data, opts);
    return;
  }
  uiTooltipState.showTimer = window.setTimeout(() => {
    uiTooltipState.showTimer = null;
    if (anchorEl.isConnected !== false) {
      showUiTooltip(anchorEl, data, opts);
    }
  }, delayMs);
}

function bindUiTooltipTrigger(el, getData, opts = {}) {
  if (!el) return;
  const triggerShow = () => {
    const data = typeof getData === "function" ? getData() : getData;
    if (data) scheduleUiTooltip(el, data, opts);
  };
  el.addEventListener("pointerenter", (e) => {
    if (e?.pointerType === "touch") return;
    triggerShow();
  });
  el.addEventListener("focus", triggerShow);
  el.addEventListener("pointerleave", () => hideUiTooltip());
  el.addEventListener("blur", () => hideUiTooltip({ immediate: true }));
  el.addEventListener("click", () => hideUiTooltip({ immediate: true }));
}

uiTooltipEl?.addEventListener("pointerenter", () => {
  if (uiTooltipState.hideTimer) {
    window.clearTimeout(uiTooltipState.hideTimer);
    uiTooltipState.hideTimer = null;
  }
});
uiTooltipEl?.addEventListener("pointerleave", () => {
  hideUiTooltip();
});

bindUiTooltipTrigger(
  btnCommandPaletteEl,
  () => ({
    title: "Command palette",
    shortcut: formatShortcutLabel("Mod+K"),
    body: "Jump to any conversation or run workspace actions.",
  }),
  { delayMs: 220, preferSide: "bottom" },
);

bindUiTooltipTrigger(
  btnCloseCmdPaletteEl,
  () => ({
    title: "Close command palette",
    shortcut: "Esc",
  }),
  { delayMs: 220, preferSide: "bottom" },
);

bindUiTooltipTrigger(
  btnOpenSettingsEl,
  () => ({
    title: "Settings",
    shortcut: formatShortcutLabel("Mod+,"),
    body: "Models, permissions, paired devices, and security.",
  }),
  { delayMs: 220, preferSide: "top" },
);

bindUiTooltipTrigger(
  btnCloseSettingsEl,
  () => ({
    title: "Close settings",
    shortcut: "Esc",
  }),
  { delayMs: 220, preferSide: "bottom" },
);

// Command Palette (Cmd/Ctrl+K)
const cmdPaletteState = {
  items: [],
  selectedIdx: 0,
  returnFocusEl: null,
  actionFocused: false,
};

function scoreFuzzyMatch(query, text) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return 0;
  const target = String(text || "").toLowerCase();
  if (!target) return -1;
  if (target === q) return 1000;
  if (target.startsWith(q)) return 800 - Math.min(200, target.length - q.length);
  const subIdx = target.indexOf(q);
  if (subIdx >= 0) {
    const atBoundary = subIdx === 0 || /[\s/_.:-]/.test(target[subIdx - 1]);
    return (atBoundary ? 600 : 450) - Math.min(120, subIdx);
  }
  let qi = 0;
  let score = 120;
  let consecutive = 0;
  let firstMatchIdx = -1;
  for (let ti = 0; ti < target.length && qi < q.length; ti++) {
    if (target[ti] === q[qi]) {
      if (firstMatchIdx < 0) firstMatchIdx = ti;
      const atBoundary = ti === 0 || /[\s/_.:-]/.test(target[ti - 1]);
      score += 12 + consecutive * 10 + (atBoundary ? 18 : 0);
      consecutive++;
      qi++;
    } else {
      consecutive = 0;
    }
  }
  if (qi < q.length) return -1;
  return Math.max(1, score - Math.min(80, Math.max(0, firstMatchIdx)) - Math.min(40, target.length - q.length));
}

function getCommandPaletteCommands() {
  const activeSess = state.activeSession && !state.draftNewChat ? state.activeSession : null;
  const activeTheme = state.settings.theme || "system";
  const cmds = [
    {
      id: "cmd:new-chat",
      kind: "command",
      section: "Commands",
      title: "New chat",
      subtitle: "Start a new conversation",
      tooltipBody: "Open the project picker to start a fresh Antigravity or OpenCode session.",
      keywords: "create thread draft session",
      shortcut: formatShortcutLabel("Alt+N"),
      managesFocus: true,
      run: () => openNewChatDraft(),
    },
    {
      id: "cmd:new-folder",
      kind: "command",
      section: "Commands",
      title: "New project folder",
      subtitle: "Create a workspace directory",
      tooltipBody: "Create a new local or remote workspace folder (with optional git init).",
      keywords: "workspace directory mkdir git",
      shortcut: "",
      managesFocus: true,
      run: () => openCreateFolderDialog(),
    },
    {
      id: "cmd:toggle-sidebar",
      kind: "command",
      section: "Commands",
      title: document.body.classList.contains("sidebar-collapsed") ? "Show sidebar" : "Hide sidebar",
      subtitle: "Toggle conversations sidebar",
      tooltipBody: "Show or collapse the left conversations and project folders sidebar.",
      keywords: "left panel conversations drawer",
      shortcut: formatShortcutLabel("Mod+B"),
      managesFocus: false,
      run: () => toggleSidebar(),
    },
    {
      id: "cmd:toggle-inspector",
      kind: "command",
      section: "Commands",
      title: document.body.classList.contains("inspector-collapsed") ? "Show Workspace panel" : "Hide Workspace panel",
      subtitle: "Toggle right inspector panel",
      tooltipBody: "Show or collapse the right Workspace inspector sidepanel.",
      keywords: "right panel inspector workspace",
      shortcut: formatShortcutLabel("Mod+I"),
      managesFocus: false,
      run: () => toggleInspector(),
    },
    {
      id: "cmd:tab-environment",
      kind: "command",
      section: "Commands",
      title: "Workspace: Environment",
      subtitle: "Context usage, quota, rules & skills",
      tooltipBody: "Inspect active model, context window breakdown, rules, skills, and live /quota.",
      keywords: "inspector quota rules environment",
      shortcut: formatShortcutLabel("Alt+1"),
      managesFocus: false,
      run: () => openInspectorToTab("environment"),
    },
    {
      id: "cmd:tab-changes",
      kind: "command",
      section: "Commands",
      title: "Workspace: Changes",
      subtitle: "Inspect git diffs and modified files",
      tooltipBody: "Review uncommitted workspace git changes and inline file diffs.",
      keywords: "inspector git diff review",
      shortcut: formatShortcutLabel("Alt+2"),
      managesFocus: false,
      run: () => openInspectorToTab("changes"),
    },
    {
      id: "cmd:tab-swarm",
      kind: "command",
      section: "Commands",
      title: "Workspace: Swarm",
      subtitle: "Open multi-agent swarm board & graph",
      tooltipBody: "Inspect live multi-agent swarm messages, mention graph, and chronological playback.",
      keywords: "inspector agents graph board",
      shortcut: formatShortcutLabel("Alt+3"),
      managesFocus: false,
      run: () => openInspectorToTab("swarm"),
    },
    {
      id: "cmd:tab-terminal",
      kind: "command",
      section: "Commands",
      title: "Workspace: Terminal",
      subtitle: "Open interactive workspace terminal",
      tooltipBody: "Open or reattach an interactive PTY shell in the active workspace.",
      keywords: "inspector shell pty bash zsh",
      shortcut: formatShortcutLabel("Alt+4"),
      managesFocus: true,
      run: () => openInspectorToTab("terminal"),
    },
    {
      id: "cmd:tab-files",
      kind: "command",
      section: "Commands",
      title: "Workspace: Files",
      subtitle: "Browse workspace files & artifacts",
      tooltipBody: "Browse workspace source files, Markdown previews, images, and session artifacts.",
      keywords: "inspector tree explorer preview",
      shortcut: formatShortcutLabel("Alt+5"),
      managesFocus: false,
      run: () => openInspectorToTab("files"),
    },
    {
      id: "cmd:usage",
      kind: "command",
      section: "Commands",
      title: "Usage & Quota",
      subtitle: "Inspect token spend, histogram & pool burn",
      tooltipBody: "Open token spend analytics, pool quota burn, burn histogram, and step timelines.",
      keywords: "analytics billing tokens cost",
      shortcut: "",
      managesFocus: true,
      run: () => setView("usage"),
    },
    {
      id: "cmd:settings",
      kind: "command",
      section: "Commands",
      title: "Settings",
      subtitle: "Models, permissions, devices & security",
      tooltipBody: "Configure models, execution modes, paired spoke devices, and authentication.",
      keywords: "preferences config devices",
      shortcut: formatShortcutLabel("Mod+,"),
      managesFocus: true,
      run: () => openSettingsView(),
    },
    {
      id: "cmd:focus-composer",
      kind: "command",
      section: "Commands",
      title: "Focus composer",
      subtitle: "Jump cursor to prompt input",
      tooltipBody: "Return to chat and place the caret at the end of the prompt input.",
      keywords: "prompt message input write",
      shortcut: "/",
      managesFocus: true,
      run: () => {
        if (state.inSettings) closeSettingsModal();
        if (state.inUsage) setView("chat");
        focusPromptInputAtEnd();
      },
    },
    {
      id: "cmd:filter-chats",
      kind: "command",
      section: "Commands",
      title: "Filter conversations",
      subtitle: "Focus sidebar conversation search",
      tooltipBody: "Ensure the sidebar is open and focus the conversation filter input.",
      keywords: "search sidebar find chat",
      shortcut: "",
      managesFocus: true,
      run: () => {
        toggleSidebar(true);
        chatSearchEl?.focus?.();
        chatSearchEl?.select?.();
      },
    },
    {
      id: "cmd:cycle-theme",
      kind: "command",
      section: "Commands",
      title: "Cycle theme",
      subtitle: `Current: ${activeTheme}`,
      tooltipBody: "Step through System, Light, and Dark appearance modes.",
      tooltipMeta: `Active theme: ${activeTheme}`,
      keywords: "dark light system appearance color",
      shortcut: "",
      managesFocus: false,
      run: () => {
        const order = ["system", "light", "dark"];
        const idx = order.indexOf(state.settings.theme);
        const next = order[(idx + 1) % order.length];
        applyTheme(next);
        showToast(`Theme: ${next}`);
      },
    },
    {
      id: "cmd:theme-system",
      kind: "command",
      section: "Commands",
      title: "Theme: System",
      subtitle: "Follow OS light/dark appearance",
      tooltipBody: "Match the operating system light or dark color scheme automatically.",
      tooltipMeta: activeTheme === "system" ? "Currently active" : "",
      keywords: "appearance auto",
      shortcut: "",
      managesFocus: false,
      run: () => applyTheme("system"),
    },
    {
      id: "cmd:theme-light",
      kind: "command",
      section: "Commands",
      title: "Theme: Light",
      subtitle: "Warm parchment light mode",
      tooltipBody: "Switch the workspace to the warm parchment light color scheme.",
      tooltipMeta: activeTheme === "light" ? "Currently active" : "",
      keywords: "appearance day",
      shortcut: "",
      managesFocus: false,
      run: () => applyTheme("light"),
    },
    {
      id: "cmd:theme-dark",
      kind: "command",
      section: "Commands",
      title: "Theme: Dark",
      subtitle: "Warm charcoal dark mode",
      tooltipBody: "Switch the workspace to the warm charcoal dark color scheme.",
      tooltipMeta: activeTheme === "dark" ? "Currently active" : "",
      keywords: "appearance night",
      shortcut: "",
      managesFocus: false,
      run: () => applyTheme("dark"),
    },
  ];
  if (activeSess) {
    const activeTitle = activeSess.title || "Conversation";
    cmds.push(
      {
        id: "cmd:rename-chat",
        kind: "command",
        section: "Commands",
        title: "Rename active conversation",
        subtitle: activeTitle,
        tooltipBody: "Set or reset the AgyRemote display title for the open conversation.",
        tooltipMeta: `Conversation: ${activeTitle}`,
        keywords: "title label edit",
        shortcut: "",
        managesFocus: true,
        run: () => openRenameChatDialog(activeSess),
      },
      {
        id: "cmd:archive-chat",
        kind: "command",
        section: "Commands",
        title: activeSess.archived ? "Restore active conversation" : "Archive active conversation",
        subtitle: activeTitle,
        tooltipBody: activeSess.archived
          ? "Move the active conversation out of the Archived section."
          : "Move the active conversation to the collapsible Archived section.",
        tooltipMeta: `Conversation: ${activeTitle}`,
        keywords: "hide unarchive",
        shortcut: "",
        managesFocus: false,
        run: () => toggleArchiveSession(activeSess),
      },
    );
    if (activeSess.messages?.length && !activeSess.busy) {
      cmds.push({
        id: "cmd:fork-chat",
        kind: "command",
        section: "Commands",
        title: "Fork active conversation",
        subtitle: "Branch from current context (/fork)",
        tooltipBody: "Branch a new conversation carrying forward the current thread snapshot and context.",
        tooltipMeta: `Source: ${activeTitle}`,
        keywords: "branch duplicate split",
        shortcut: "/fork",
        managesFocus: true,
        run: () => forkConversation(activeSess),
      });
    }
  }
  return cmds.map((c) => ({
    ...c,
    tooltip: {
      title: c.title,
      shortcut: c.shortcut || "",
      body: c.tooltipBody || c.subtitle || "",
      meta: c.tooltipMeta || "",
    },
  }));
}

function buildCommandPaletteItems(query) {
  const q = String(query || "").trim();
  const allCmds = getCommandPaletteCommands();

  const makeChatItem = (s) => {
    const title = s.title || "Untitled conversation";
    const proj = getSessionProjectInfo(s);
    const nodeId = getSessionNodeId(s);
    const nodeLabel = nodeId !== "local" ? s.nodeLabel || getNodeLabel(nodeId) : "";
    const nodeOnline = nodeId === "local" ? true : (s.nodeOnline ?? isNodeOnline(nodeId));
    const nodeSuffix = nodeId !== "local" ? ` · ${nodeLabel}` : "";
    const archSuffix = s.archived ? " · Archived" : "";
    const loaded = state.loadedCache.get(s.sessionId);
    const pendingAppr = getSessionPendingApprovalCount(s);
    const isBusy = Boolean(loaded ? loaded.busy : s.busy);
    const isUnread = !isBusy && state.unreadChats.has(s.sessionId);
    const statusKind =
      pendingAppr.total > 0
        ? "approval"
        : isBusy
          ? "busy"
          : isUnread
            ? "unread"
            : "";
    const provLabel = (s.provider || "agy") === "opencode" ? "OpenCode" : "Antigravity";
    const hostLabel = nodeId !== "local" ? `${nodeLabel}${nodeOnline ? "" : " (offline)"}` : "";
    const statusLabel =
      pendingAppr.total > 0
        ? "Waiting for approval"
        : isBusy
          ? "Generating response"
          : isUnread
            ? "Unread response"
            : s.archived
              ? "Archived"
              : "";
    const updatedLabel = formatTooltipTimestamp(s.updatedAt);
    const pathText = s.cwd
      ? String(s.cwd)
          .replace(/^\/home\/[^/]+/, "~")
          .replace(/^\/Users\/[^/]+/, "~")
          .replace(/^[A-Za-z]:\\Users\\[^\\]+/i, "~")
      : "Unassigned (no workspace folder)";
    const isActive = s.sessionId === state.activeChatId;
    return {
      id: `chat:${s.sessionId}`,
      kind: "chat",
      section: "Conversations",
      sessionId: s.sessionId,
      title,
      subtitle: `${proj.label || contractPath(s.cwd) || "Conversation"}${nodeSuffix}${archSuffix}`,
      statusKind,
      shortcut: isActive ? "Active" : formatRelativeTime(s.updatedAt),
      tooltip: {
        title,
        shortcut: isActive ? "Active" : "",
        path: pathText,
        meta: [provLabel, hostLabel, statusLabel, updatedLabel].filter(Boolean).join(" · "),
      },
      managesFocus: true,
      run: () => {
        const changedChat = state.activeChatId !== s.sessionId;
        if (state.inSettings) closeSettingsModal();
        if (state.inUsage) setView("chat");
        selectSession(s.sessionId, s.cwd, { animate: changedChat });
        if (window.innerWidth <= 780) {
          document.body.classList.add("sidebar-collapsed");
          updateBackdrop();
        }
      },
    };
  };

  if (!q) {
    const recent = (state.sessions || []).filter((s) => !s.archived).slice(0, 8).map(makeChatItem);
    const featuredIds = new Set([
      "cmd:new-chat",
      "cmd:toggle-sidebar",
      "cmd:toggle-inspector",
      "cmd:tab-terminal",
      "cmd:tab-swarm",
      "cmd:usage",
      "cmd:settings",
      "cmd:cycle-theme",
    ]);
    const featuredCmds = allCmds.filter((c) => featuredIds.has(c.id));
    return [...recent, ...featuredCmds];
  }

  const scoredChats = [];
  for (const s of state.sessions || []) {
    const proj = getSessionProjectInfo(s);
    const nodeId = getSessionNodeId(s);
    const nodeText = nodeId !== "local" ? s.nodeLabel || getNodeLabel(nodeId) : "";
    const titleScore = scoreFuzzyMatch(q, s.title || "Untitled conversation");
    const metaScore = Math.max(
      scoreFuzzyMatch(q, proj.label || ""),
      scoreFuzzyMatch(q, s.cwd || ""),
      scoreFuzzyMatch(q, nodeText),
    );
    const best = Math.max(titleScore, metaScore >= 0 ? Math.round(metaScore * 0.85) : -1);
    if (best >= 0) {
      scoredChats.push({
        item: makeChatItem(s),
        score: best + (s.archived ? -25 : 0),
        ts: Date.parse(s.updatedAt || 0) || 0,
      });
    }
  }
  scoredChats.sort((a, b) => b.score - a.score || b.ts - a.ts);
  const topChats = scoredChats.slice(0, 12);

  const scoredCmds = [];
  for (const c of allCmds) {
    const titleScore = scoreFuzzyMatch(q, c.title);
    const subScore = Math.max(scoreFuzzyMatch(q, c.subtitle), scoreFuzzyMatch(q, c.keywords));
    const best = Math.max(titleScore, subScore >= 0 ? Math.round(subScore * 0.75) : -1);
    if (best >= 0) scoredCmds.push({ item: c, score: best });
  }
  scoredCmds.sort((a, b) => b.score - a.score);
  const topCmds = scoredCmds.slice(0, 10);

  const bestChatScore = topChats[0]?.score ?? -1;
  const bestCmdScore = topCmds[0]?.score ?? -1;
  if (bestCmdScore > bestChatScore) {
    return [...topCmds.map((x) => x.item), ...topChats.map((x) => x.item)];
  }
  return [...topChats.map((x) => x.item), ...topCmds.map((x) => x.item)];
}

function renderCommandPaletteList() {
  if (!cmdPaletteListEl) return;
  const items = cmdPaletteState.items;
  if (!items.length) {
    cmdPaletteInputEl?.removeAttribute("aria-activedescendant");
    const empty = document.createElement("div");
    empty.className = "cmd-palette-empty";
    empty.textContent = "No matching conversations or commands";
    cmdPaletteListEl.replaceChildren(empty);
    return;
  }

  if (cmdPaletteState.selectedIdx < 0 || cmdPaletteState.selectedIdx >= items.length) {
    cmdPaletteState.selectedIdx = 0;
  }

  const frag = document.createDocumentFragment();
  let lastSection = null;
  items.forEach((item, idx) => {
    if (item.section !== lastSection) {
      lastSection = item.section;
      const hdr = document.createElement("div");
      hdr.className = "cmd-palette-section";
      hdr.textContent = item.section;
      frag.appendChild(hdr);
    }

    const row = document.createElement("button");
    row.type = "button";
    const domId = `cmd-palette-opt-${idx}`;
    row.id = domId;
    row.className = `cmd-palette-item${idx === cmdPaletteState.selectedIdx ? " is-selected" : ""}`;
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(idx === cmdPaletteState.selectedIdx));
    row.dataset.index = String(idx);

    const main = document.createElement("span");
    main.className = "cmd-palette-item-main";
    if (item.statusKind) {
      const dot = document.createElement("span");
      dot.className =
        item.statusKind === "approval"
          ? "chat-approval-dot"
          : item.statusKind === "busy"
            ? "chat-busy-dot"
            : "unread-dot";
      dot.setAttribute("aria-hidden", "true");
      main.appendChild(dot);
    }

    const txt = document.createElement("span");
    txt.className = "cmd-palette-item-text";
    const titleEl = document.createElement("span");
    titleEl.className = "cmd-palette-item-title truncate";
    titleEl.textContent = item.title;
    txt.appendChild(titleEl);
    if (item.subtitle) {
      const subEl = document.createElement("span");
      subEl.className = "cmd-palette-item-sub truncate";
      subEl.textContent = item.subtitle;
      txt.appendChild(subEl);
    }
    main.appendChild(txt);
    row.appendChild(main);

    if (item.shortcut) {
      const kbd = document.createElement("kbd");
      kbd.className = "cmd-palette-kbd";
      kbd.textContent = item.shortcut;
      row.appendChild(kbd);
    }

    row.addEventListener("pointerenter", (e) => {
      if (cmdPaletteState.selectedIdx !== idx) {
        cmdPaletteState.selectedIdx = idx;
        syncCommandPaletteSelection();
      }
      if (e?.pointerType !== "touch" && item.tooltip) {
        scheduleUiTooltip(row, item.tooltip, {
          delayMs: 200,
          preferSide: "right",
          containerEl: cmdPaletteDialogEl,
        });
      }
    });
    row.addEventListener("pointerleave", () => {
      hideUiTooltip();
    });
    row.addEventListener("click", () => {
      executeCommandPaletteItem(item);
    });
    frag.appendChild(row);
  });

  cmdPaletteListEl.replaceChildren(frag);
  syncCommandPaletteSelection({ scroll: false });
}

function syncCommandPaletteSelection({ scroll = true, fromKeyboard = false } = {}) {
  if (!cmdPaletteListEl) return;
  const rows = Array.from(cmdPaletteListEl.querySelectorAll?.(".cmd-palette-item") || []);
  rows.forEach((row, idx) => {
    const active = idx === cmdPaletteState.selectedIdx;
    row.classList.toggle("is-selected", active);
    row.setAttribute("aria-selected", String(active));
    if (active) {
      cmdPaletteInputEl?.setAttribute("aria-activedescendant", row.id || "");
      if (scroll) row.scrollIntoView?.({ block: "nearest" });
      if (fromKeyboard) {
        const item = cmdPaletteState.items[idx];
        if (item?.tooltip) {
          scheduleUiTooltip(row, item.tooltip, {
            delayMs: uiTooltipState.open ? 0 : 350,
            preferSide: "right",
            containerEl: cmdPaletteDialogEl,
          });
        }
      }
    }
  });
}

async function closeCommandPalette({ restoreFocus = true } = {}) {
  hideUiTooltip({ immediate: true });
  cmdPaletteState.actionFocused = !restoreFocus;
  if (!restoreFocus) {
    cmdPaletteState.returnFocusEl = null;
    cmdPaletteState.actionFocused = false;
  }
  if (!cmdPaletteDialogEl?.open) return;

  if (
    prefersReducedMotion() ||
    supportsTopLayerExit() ||
    typeof cmdPaletteDialogEl.getAnimations !== "function"
  ) {
    cmdPaletteDialogEl.removeAttribute?.("data-closing");
    cmdPaletteDialogEl.close?.();
    return;
  }

  cmdPaletteDialogEl.setAttribute("data-closing", "");
  const animations = cmdPaletteDialogEl.getAnimations({ subtree: true });
  if (animations.length > 0) {
    await Promise.race([
      Promise.allSettled(animations.map((a) => a.finished)),
      new Promise((r) => window.setTimeout(r, 220)),
    ]);
  }
  if (!cmdPaletteDialogEl.hasAttribute("data-closing")) return;
  cmdPaletteDialogEl.removeAttribute("data-closing");
  if (cmdPaletteDialogEl?.open) {
    cmdPaletteDialogEl.close?.();
  }
  syncAndroidBackState();
}

function executeCommandPaletteItem(item) {
  if (!item) return;
  closeCommandPalette({ restoreFocus: !item.managesFocus });
  item.run?.();
}

function openCommandPalette() {
  if (!cmdPaletteDialogEl) return;
  closeOpenPopovers();
  hideUiTooltip({ immediate: true });
  cmdPaletteDialogEl.removeAttribute?.("data-closing");
  cmdPaletteState.returnFocusEl = document.activeElement || null;
  cmdPaletteState.actionFocused = false;
  if (cmdPaletteInputEl) cmdPaletteInputEl.value = "";
  cmdPaletteState.selectedIdx = 0;
  cmdPaletteState.items = buildCommandPaletteItems("");
  renderCommandPaletteList();
  if (!cmdPaletteDialogEl.open) cmdPaletteDialogEl.showModal?.();
  syncAndroidBackState();
  cmdPaletteInputEl?.focus?.();
  cmdPaletteInputEl?.select?.();
}

cmdPaletteDialogEl?.addEventListener("cancel", (e) => {
  if (
    !prefersReducedMotion() &&
    !supportsTopLayerExit() &&
    typeof cmdPaletteDialogEl.getAnimations === "function"
  ) {
    e.preventDefault();
    void closeCommandPalette();
  }
});

btnCommandPaletteEl?.addEventListener("click", () => {
  openCommandPalette();
});

cmdPaletteListEl?.addEventListener(
  "scroll",
  () => {
    hideUiTooltip({ immediate: true });
  },
  { passive: true },
);

cmdPaletteInputEl?.addEventListener("input", () => {
  hideUiTooltip({ immediate: true });
  cmdPaletteState.selectedIdx = 0;
  cmdPaletteState.items = buildCommandPaletteItems(cmdPaletteInputEl.value);
  renderCommandPaletteList();
});

cmdPaletteInputEl?.addEventListener("keydown", (e) => {
  if (!e || e.isComposing || e.keyCode === 229) return;
  const count = cmdPaletteState.items.length;
  if (e.key === "ArrowDown" || (e.ctrlKey && !e.metaKey && !e.altKey && (e.code === "KeyN" || e.key === "n"))) {
    if (!count) return;
    e.preventDefault();
    cmdPaletteState.selectedIdx = (cmdPaletteState.selectedIdx + 1) % count;
    syncCommandPaletteSelection({ fromKeyboard: true });
  } else if (e.key === "ArrowUp" || (e.ctrlKey && !e.metaKey && !e.altKey && (e.code === "KeyP" || e.key === "p"))) {
    if (!count) return;
    e.preventDefault();
    cmdPaletteState.selectedIdx = (cmdPaletteState.selectedIdx - 1 + count) % count;
    syncCommandPaletteSelection({ fromKeyboard: true });
  } else if (e.key === "Home") {
    if (!count) return;
    e.preventDefault();
    cmdPaletteState.selectedIdx = 0;
    syncCommandPaletteSelection({ fromKeyboard: true });
  } else if (e.key === "End") {
    if (!count) return;
    e.preventDefault();
    cmdPaletteState.selectedIdx = count - 1;
    syncCommandPaletteSelection({ fromKeyboard: true });
  } else if (e.key === "Enter") {
    const picked = cmdPaletteState.items[cmdPaletteState.selectedIdx];
    if (!picked) return;
    e.preventDefault();
    executeCommandPaletteItem(picked);
  }
});

cmdPaletteDialogEl?.addEventListener("close", () => {
  hideUiTooltip({ immediate: true });
  cmdPaletteDialogEl?.removeAttribute?.("data-closing");
  const shouldRestore = !cmdPaletteState.actionFocused;
  const target = cmdPaletteState.returnFocusEl;
  cmdPaletteState.returnFocusEl = null;
  cmdPaletteState.actionFocused = false;
  if (shouldRestore && target && target.isConnected !== false) {
    target.focus?.({ preventScroll: true });
  }
});

const INSPECTOR_TAB_SHORTCUTS = {
  Digit1: "environment",
  1: "environment",
  Digit2: "changes",
  2: "changes",
  Digit3: "swarm",
  3: "swarm",
  Digit4: "terminal",
  4: "terminal",
  Digit5: "files",
  5: "files",
};

function handleGlobalKeydown(e) {
  if (!e || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  const active = document.activeElement;
  if (active?.closest?.(".term-stage, .term-input")) return;

  const keyLower = typeof e.key === "string" ? e.key.toLowerCase() : "";
  const mod = (e.metaKey || e.ctrlKey) && !e.altKey;
  const altOnly = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;

  const openDialogs = new Set(
    Array.from(document.querySelectorAll?.("dialog") || []).filter((d) => Boolean(d?.open)),
  );
  if (cmdPaletteDialogEl?.open) openDialogs.add(cmdPaletteDialogEl);
  if (settingsDialogEl?.open) openDialogs.add(settingsDialogEl);
  const paletteOpen = Boolean(
    cmdPaletteDialogEl?.open && !cmdPaletteDialogEl.hasAttribute?.("data-closing"),
  );

  // Cmd/Ctrl+K toggles the Command Palette (unless a different modal dialog is open)
  if (mod && !e.shiftKey && (e.code === "KeyK" || keyLower === "k")) {
    const otherModalOpen = [...openDialogs].some((d) => d !== cmdPaletteDialogEl);
    if (otherModalOpen) return;
    e.preventDefault();
    if (paletteOpen) closeCommandPalette();
    else openCommandPalette();
    return;
  }

  // Mod+,: toggle Settings modal (unless another modal dialog is stacked on top)
  if (mod && !e.shiftKey && (e.code === "Comma" || e.key === ",")) {
    const otherModalOpen = [...openDialogs].some((d) => d !== settingsDialogEl);
    if (otherModalOpen) return;
    e.preventDefault();
    if (settingsDialogEl?.open || state.inSettings) closeSettingsModal();
    else openSettingsView();
    return;
  }

  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === "Escape" && uiTooltipState.open) {
    hideUiTooltip({ immediate: true });
  }

  if (openDialogs.size > 0) return;

  // Mod+B: toggle left conversations sidebar
  if (mod && !e.shiftKey && (e.code === "KeyB" || keyLower === "b")) {
    if (active?.closest?.("#prompt-input")) {
      const sel = window.getSelection?.();
      if (sel && sel.rangeCount > 0 && !sel.getRangeAt(0)?.collapsed) return;
    }
    e.preventDefault();
    toggleSidebar();
    return;
  }

  // Mod+I or Mod+\: toggle right Workspace inspector
  if (
    mod &&
    !e.shiftKey &&
    (e.code === "KeyI" || keyLower === "i" || e.code === "Backslash" || e.key === "\\")
  ) {
    if ((e.code === "KeyI" || keyLower === "i") && active?.closest?.("#prompt-input")) {
      const sel = window.getSelection?.();
      if (sel && sel.rangeCount > 0 && !sel.getRangeAt(0)?.collapsed) return;
    }
    e.preventDefault();
    toggleInspector();
    return;
  }

  // Alt+S: toggle Swarm board in inspector
  if (altOnly && (e.code === "KeyS" || keyLower === "s")) {
    e.preventDefault();
    openSwarmBoard({ toggle: true });
    return;
  }

  // Alt+N: New chat draft
  if (altOnly && (e.code === "KeyN" || keyLower === "n")) {
    e.preventDefault();
    openNewChatDraft();
    return;
  }

  // Alt+1..5: switch Workspace inspector tab
  if (altOnly) {
    const targetTab = INSPECTOR_TAB_SHORTCUTS[e.code] || INSPECTOR_TAB_SHORTCUTS[e.key];
    if (targetTab) {
      e.preventDefault();
      openInspectorToTab(targetTab);
      return;
    }
  }

  // Alt+ArrowUp / Alt+ArrowDown: step through visible sidebar chats
  if (altOnly && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    stepSidebarSession(e.key === "ArrowUp" ? -1 : 1);
    return;
  }

  // '/' outside editable inputs focuses the composer
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === "/") {
    if (!isEditableElement(active) && !state.inSettings && !state.inUsage && !hasOpenPopover()) {
      e.preventDefault();
      focusPromptInputAtEnd();
      return;
    }
  }

  // Escape peels back search, secondary views, or narrow drawers
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === "Escape") {
    if (hasOpenPopover()) return;
    if (slashMenuEl && !slashMenuEl.hidden) return;
    if (active === chatSearchEl) {
      e.preventDefault();
      if (chatSearchEl.value) {
        chatSearchEl.value = "";
        state.searchQuery = "";
        state.archivedSearchExpanded = null;
        renderChatList();
      } else {
        chatSearchEl.blur?.();
        focusPromptInputAtEnd();
      }
      return;
    }
    if (state.inUsage) {
      if (isTextEditableElement(active) && String(active?.value || "").trim()) {
        const usageSearchEl = document.getElementById("usage-search");
        if (active === usageSearchEl) {
          e.preventDefault();
          usageSearchEl.value = "";
          usageSearchEl.dispatchEvent?.(
            typeof Event === "function" ? new Event("input", { bubbles: true }) : { type: "input" },
          );
        }
        return;
      }
      e.preventDefault();
      setView("chat");
      return;
    }
    if (window.innerWidth <= 780 && !document.body.classList.contains("sidebar-collapsed")) {
      e.preventDefault();
      toggleSidebar(false);
      return;
    }
    if (window.innerWidth <= 1060 && !document.body.classList.contains("inspector-collapsed")) {
      e.preventDefault();
      toggleInspector(false);
    }
  }
}

window.addEventListener("keydown", handleGlobalKeydown);

// Native Popover Dropdown Controller
function positionPopoverFallback(popover, trigger) {
  if (supportsAnchor || !trigger) return;
  const tr = trigger.getBoundingClientRect();
  const rect = popover.getBoundingClientRect();
  const pw = rect.width || popover.offsetWidth || 220;
  const ph = rect.height || popover.offsetHeight || 180;
  const openUp = popover.classList.contains("menu-up");
  const alignEnd = popover.classList.contains("menu-end");

  let top = openUp ? tr.top - ph - 6 : tr.bottom + 6;
  if (openUp && top < 8) top = tr.bottom + 6;
  if (!openUp && top + ph > window.innerHeight - 8) top = Math.max(8, tr.top - ph - 6);
  top = Math.max(8, Math.min(top, window.innerHeight - ph - 8));

  let left = alignEnd ? tr.right - pw : tr.left;
  left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));

  popover.style.top = `${Math.round(top)}px`;
  popover.style.left = `${Math.round(left)}px`;
}

function getMenuButtons(popover) {
  return [...popover.querySelectorAll("button")].filter((b) => !b.disabled);
}

function setupMenuPopovers() {
  const triggers = [...document.querySelectorAll('button[commandfor][command="toggle-popover"]')];
  const enterOnOpen = new WeakSet();
  let pointerTrigger = null;

  for (const trigger of triggers) {
    const menuId = trigger.getAttribute("commandfor");
    const popover = document.getElementById(menuId);
    if (!popover) continue;
    const isMenu = Boolean(popover.querySelector("[data-menu-kind]"));

    trigger.addEventListener("pointerdown", () => {
      pointerTrigger = trigger;
    });

    if (!supportsInvoker) {
      trigger.addEventListener("click", () => {
        if (popover.matches(":popover-open")) popover.hidePopover();
        else popover.showPopover({ source: trigger });
      });
    }

    trigger.addEventListener("keydown", (e) => {
      if (!isMenu) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        enterOnOpen.add(popover);
        if (!popover.matches(":popover-open")) {
          trigger.click();
        } else {
          const items = getMenuButtons(popover);
          if (items.length) items[e.key === "ArrowUp" ? items.length - 1 : 0].focus();
        }
      } else if (e.key === "Enter" || e.key === " ") {
        if (pointerTrigger !== trigger) enterOnOpen.add(popover);
      }
    });

    popover.addEventListener("toggle", (e) => {
      const isOpen = e.newState === "open";
      trigger.setAttribute("aria-expanded", String(isOpen));
      if (isOpen) {
        if (popover.id === "draft-project-menu") {
          renderDraftProjectMenu({ resetQuery: true });
        }
        positionPopoverFallback(popover, trigger);
        const ocCatKey = getProviderCatalogKey("opencode");
        if (
          popover.id === "model-menu" &&
          getActiveProvider() === "opencode" &&
          !getOpenCodeConfigOptions().length
        ) {
          ensureProviderCatalog("opencode", { force: Boolean(state.providerCatalogErrors?.[ocCatKey]) });
          syncComposerControls();
        }
        const searchInp =
          popover.id === "draft-project-menu"
            ? draftProjectSearchEl || popover.querySelector(".draft-project-search")
            : popover.id === "model-menu" && getActiveProvider() === "opencode"
              ? popover.querySelector(".model-picker-search")
              : null;
        if (searchInp && typeof searchInp.focus === "function") {
          searchInp.focus({ preventScroll: true });
        }
        const shouldEnter = enterOnOpen.has(popover);
        enterOnOpen.delete(popover);
        if (shouldEnter && !searchInp) {
          const items = getMenuButtons(popover);
          if (items.length) items[0].focus();
        } else if (pointerTrigger === trigger) {
          pointerTrigger = null;
        }
      } else {
        pointerTrigger = null;
      }
    });

    if (!isMenu) continue;

    const fg = popover.querySelector('[focusgroup~="menu"]');
    if (fg && !supportsFocusGroup) {
      fg.setAttribute("role", "menu");
      fg.querySelectorAll("button:not([role])").forEach((b) => b.setAttribute("role", "menuitem"));
      fg.addEventListener(
        "keydown",
        (ev) => {
          if (ev.target?.tagName === "INPUT") return;
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
          const items = getMenuButtons(popover);
          if (!items.length) return;
          const idx = items.indexOf(document.activeElement);
          const next =
            ev.key === "Home"
              ? 0
              : ev.key === "End"
                ? items.length - 1
                : idx < 0
                  ? 0
                  : (idx + (ev.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
          ev.preventDefault();
          ev.stopImmediatePropagation();
          items[next].focus({ preventScroll: true });
        },
        true,
      );
    }

    popover.addEventListener("keydown", (ev) => {
      if (ev.key === "Tab") popover.hidePopover();
    });

    popover.addEventListener("click", (ev) => {
      const btn = ev.target.closest("button");
      if (!btn || !popover.contains(btn) || btn.disabled) return;
      if (btn.dataset?.keepPopover === "1") return;
      handleMenuSelection(popover, btn);
      if (popover.matches?.(":popover-open")) popover.hidePopover();
    });
  }

  if (draftProjectSearchEl) {
    draftProjectSearchEl.addEventListener("input", () => {
      state.draftProjectSearchQuery = draftProjectSearchEl.value || "";
      renderDraftProjectList();
    });
    draftProjectSearchEl.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        const items = [...(draftProjectListEl?.querySelectorAll(".draft-project-option") || [])].filter(
          (b) => !b.disabled,
        );
        if (items.length) items[0].focus?.({ preventScroll: true });
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        const items = [...(draftProjectListEl?.querySelectorAll(".draft-project-option") || [])].filter(
          (b) => !b.disabled,
        );
        if (items.length) items[items.length - 1].focus?.({ preventScroll: true });
      } else if (ev.key === "Enter") {
        const firstEnabled = [...(draftProjectListEl?.querySelectorAll(".draft-project-option") || [])].find(
          (b) => !b.disabled,
        );
        if (firstEnabled) {
          ev.preventDefault();
          handleMenuSelection(draftProjectMenuEl, firstEnabled);
          if (draftProjectMenuEl?.matches?.(":popover-open")) {
            draftProjectMenuEl.hidePopover();
          }
        }
      }
    });
  }
}

function isNativePresetModel(id) {
  const clean = String(id || "").trim();
  return NATIVE_PRESET_IDS.has(clean) || /^gemini-pro-orchestrator(?:$|-)/.test(clean);
}

function getModelBrand(rawModel, { provider = "agy" } = {}) {
  if (provider === "opencode") return null;
  const s = String(rawModel || "").trim();
  if (!s) return null;
  if (isNativePresetModel(s) || /^orchestrator\s*\((?:neon|carbon|argon)\)$/i.test(s)) return "gemini";
  if (/\bgemini\b|gemini-/i.test(s)) return "gemini";
  if (/\bclaude\b|claude-|\b(?:sonnet|opus|haiku)\b/i.test(s)) return "claude";
  return null;
}

function createModelBrandIconEl(brand) {
  const svg = createSvgEl("svg", {
    class: `model-brand-icon is-${brand}`,
    viewBox: "0 0 24 24",
    "aria-hidden": "true",
  });
  svg.appendChild(createSvgEl("use", { href: `#brand-${brand}` }));
  return svg;
}

function renderModelNameWithBrand(container, labelText, rawModel, { provider = "agy" } = {}) {
  if (!container) return;
  const text = String(labelText || "");
  const brand = getModelBrand(rawModel, { provider }) || getModelBrand(text, { provider });
  if (!brand) {
    container.textContent = text;
    return;
  }
  const wrap = document.createElement("span");
  wrap.className = "model-label-wrap";
  const textSpan = document.createElement("span");
  textSpan.className = "model-label-text";
  textSpan.textContent = text;
  wrap.append(createModelBrandIconEl(brand), textSpan);
  container.replaceChildren(wrap);
}

let activeDisclosureAnchorCount = 0;

function beginBottomScrollAnchor(targetEl) {
  const noop = { track: () => () => {}, snap: () => {} };
  if (!messageScrollEl || !targetEl || !safeNodeContains(messageScrollEl, targetEl)) {
    return noop;
  }
  const distBefore = messageScrollEl.scrollHeight - messageScrollEl.scrollTop - messageScrollEl.clientHeight;
  if (!Number.isFinite(distBefore) || distBefore > 48) {
    return noop;
  }
  const anchorGap = Math.max(0, Math.min(distBefore, 12));
  const startScrollTop = messageScrollEl.scrollTop || 0;
  let targetTopInScroll = null;
  if (
    typeof targetEl.getBoundingClientRect === "function" &&
    typeof messageScrollEl.getBoundingClientRect === "function"
  ) {
    const targetRect = targetEl.getBoundingClientRect();
    const scrollRect = messageScrollEl.getBoundingClientRect();
    if (Number.isFinite(targetRect?.top) && Number.isFinite(scrollRect?.top)) {
      targetTopInScroll = startScrollTop + (targetRect.top - scrollRect.top);
    }
  }

  const applyFrame = (direction) => {
    if (!messageScrollEl) return;
    const maxScroll = Math.max(0, messageScrollEl.scrollHeight - messageScrollEl.clientHeight);
    if (direction === "open") {
      const targetMax = Math.max(0, maxScroll - anchorGap);
      if (targetTopInScroll !== null) {
        messageScrollEl.scrollTop = Math.min(targetMax, Math.max(startScrollTop, targetTopInScroll - 16));
      } else {
        messageScrollEl.scrollTop = targetMax;
      }
    } else {
      messageScrollEl.scrollTop = Math.max(0, maxScroll - distBefore);
    }
  };

  return {
    track(_anim, direction) {
      let stopped = false;
      let rafId = 0;
      const trackStartedAt = Date.now();
      const MAX_ANCHOR_TRACK_MS = 500;
      activeDisclosureAnchorCount += 1;
      messageScrollEl.classList?.add?.("is-animating-disclosure");

      const stop = (snapFinal = false) => {
        if (stopped) return;
        stopped = true;
        if (rafId && typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(rafId);
        }
        activeDisclosureAnchorCount = Math.max(0, activeDisclosureAnchorCount - 1);
        if (activeDisclosureAnchorCount === 0) {
          messageScrollEl.classList?.remove?.("is-animating-disclosure");
        }
        messageScrollEl.removeEventListener?.("wheel", onUserScroll);
        messageScrollEl.removeEventListener?.("touchstart", onUserScroll);
        messageScrollEl.removeEventListener?.("pointerdown", onUserScroll);
        if (snapFinal) applyFrame(direction);
        updateScrollBottomButton();
      };

      const onUserScroll = () => stop(false);
      messageScrollEl.addEventListener?.("wheel", onUserScroll, { passive: true });
      messageScrollEl.addEventListener?.("touchstart", onUserScroll, { passive: true });
      messageScrollEl.addEventListener?.("pointerdown", onUserScroll, { passive: true });

      const step = () => {
        if (stopped) return;
        if (
          !safeNodeContains(messageScrollEl, targetEl) ||
          (messageScrollEl.isConnected && targetEl?.isConnected === false) ||
          Date.now() - trackStartedAt > MAX_ANCHOR_TRACK_MS
        ) {
          stop(false);
          return;
        }
        applyFrame(direction);
        if (typeof window.requestAnimationFrame === "function") {
          rafId = window.requestAnimationFrame(step);
        }
      };
      if (typeof window.requestAnimationFrame === "function") {
        rafId = window.requestAnimationFrame(step);
      } else {
        applyFrame(direction);
      }
      return stop;
    },
    snap(direction) {
      applyFrame(direction);
      updateScrollBottomButton();
    },
  };
}

function animateCollapsiblePanel(hostEl, panelEl, expand, { anchorTarget = hostEl, onDone = null } = {}) {
  if (!hostEl || !panelEl) return;
  const anchor = beginBottomScrollAnchor(anchorTarget || hostEl);
  if (panelEl._panelAnim) {
    try {
      panelEl._panelAnim.cancel();
    } catch {
      // ignore cancel failures on finished animations
    }
    panelEl._panelAnim = null;
  }
  panelEl.style.overflow = "";

  const canAnimate = !prefersReducedMotion() && typeof panelEl.animate === "function";
  if (!canAnimate) {
    panelEl._collapsing = false;
    if (expand) {
      if (panelEl.parentNode !== hostEl) hostEl.appendChild(panelEl);
    } else if (panelEl.parentNode) {
      panelEl.remove();
    }
    anchor.snap(expand ? "open" : "close");
    onDone?.(expand);
    return;
  }

  if (expand) {
    panelEl._collapsing = false;
    const wasAttached = panelEl.parentNode === hostEl;
    const startH = wasAttached ? panelEl.offsetHeight || 0 : 0;
    const startOpacity = wasAttached ? 1 : 0;
    if (!wasAttached) hostEl.appendChild(panelEl);
    const endH = Math.max(panelEl.offsetHeight || 0, panelEl.scrollHeight || 0, startH);
    if (endH <= startH + 1) {
      anchor.snap("open");
      onDone?.(true);
      return;
    }
    const cs = typeof window.getComputedStyle === "function" ? window.getComputedStyle(panelEl) : null;
    panelEl.style.overflow = "hidden";
    const startFrame = wasAttached
      ? { height: `${startH}px`, opacity: startOpacity }
      : {
          height: "0px",
          paddingTop: "0px",
          paddingBottom: "0px",
          marginTop: "0px",
          marginBottom: "0px",
          borderTopWidth: "0px",
          borderBottomWidth: "0px",
          opacity: 0,
        };
    const endFrame = wasAttached
      ? { height: `${endH}px`, opacity: 1 }
      : {
          height: `${endH}px`,
          paddingTop: cs?.paddingTop || "0px",
          paddingBottom: cs?.paddingBottom || "0px",
          marginTop: cs?.marginTop || "0px",
          marginBottom: cs?.marginBottom || "0px",
          borderTopWidth: cs?.borderTopWidth || "0px",
          borderBottomWidth: cs?.borderBottomWidth || "0px",
          opacity: 1,
        };
    const anim = panelEl.animate([startFrame, endFrame], {
      duration: 170,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
    });
    panelEl._panelAnim = anim;
    const stopAnchor = anchor.track(anim, "open");
    const finishOpen = () => {
      if (panelEl._panelAnim === anim) panelEl._panelAnim = null;
      panelEl.style.overflow = "";
      stopAnchor(true);
      onDone?.(true);
    };
    anim.onfinish = finishOpen;
    anim.oncancel = () => {
      if (panelEl._panelAnim === anim) panelEl._panelAnim = null;
      panelEl.style.overflow = "";
      stopAnchor(false);
    };
  } else {
    if (!panelEl.parentNode) {
      onDone?.(false);
      return;
    }
    const startH = Math.max(panelEl.offsetHeight || 0, panelEl.scrollHeight || 0);
    if (startH <= 1) {
      panelEl._collapsing = false;
      panelEl.remove();
      anchor.snap("close");
      onDone?.(false);
      return;
    }
    const cs = typeof window.getComputedStyle === "function" ? window.getComputedStyle(panelEl) : null;
    panelEl._collapsing = true;
    panelEl.style.overflow = "hidden";
    const anim = panelEl.animate(
      [
        {
          height: `${startH}px`,
          paddingTop: cs?.paddingTop || "0px",
          paddingBottom: cs?.paddingBottom || "0px",
          marginTop: cs?.marginTop || "0px",
          marginBottom: cs?.marginBottom || "0px",
          borderTopWidth: cs?.borderTopWidth || "0px",
          borderBottomWidth: cs?.borderBottomWidth || "0px",
          opacity: 1,
        },
        {
          height: "0px",
          paddingTop: "0px",
          paddingBottom: "0px",
          marginTop: "0px",
          marginBottom: "0px",
          borderTopWidth: "0px",
          borderBottomWidth: "0px",
          opacity: 0,
        },
      ],
      { duration: 145, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
    panelEl._panelAnim = anim;
    const stopAnchor = anchor.track(anim, "close");
    anim.onfinish = () => {
      if (panelEl._panelAnim === anim) panelEl._panelAnim = null;
      panelEl.style.overflow = "";
      if (panelEl._collapsing) {
        panelEl._collapsing = false;
        panelEl.remove();
      }
      stopAnchor(true);
      onDone?.(false);
    };
    anim.oncancel = () => {
      if (panelEl._panelAnim === anim) panelEl._panelAnim = null;
      panelEl._collapsing = false;
      panelEl.style.overflow = "";
      stopAnchor(false);
    };
  }
}

const MAX_ANIMATED_DETAILS_DELTA_PX = 1200;

function wireAnimatedDetails(det, { hydrate, onToggle } = {}) {
  if (!det) return det;
  if (typeof hydrate === "function") {
    det._hydrate = hydrate;
    if (det.open) {
      hydrate();
    }
    det.addEventListener("toggle", () => {
      if (det.open) hydrate();
    });
  }
  if (typeof onToggle === "function") {
    det.addEventListener("toggle", () => {
      onToggle(Boolean(det.open));
    });
  }
  let summary = null;
  if (typeof det.querySelector === "function") {
    summary = det.querySelector("summary");
  }
  if (!summary && Array.isArray(det.children)) {
    summary = det.children.find((c) => String(c.tagName || "").toUpperCase() === "SUMMARY") || null;
  }
  if (!summary || typeof summary.addEventListener !== "function") return det;

  const cancelActiveAnimation = () => {
    if (typeof det._stopAnchor === "function") {
      const stopFn = det._stopAnchor;
      det._stopAnchor = null;
      stopFn(false);
    }
    if (det._anim) {
      const oldAnim = det._anim;
      det._anim = null;
      oldAnim.onfinish = null;
      oldAnim.oncancel = null;
      try {
        oldAnim.cancel();
      } catch {
        // ignore cancel failures on finished animations
      }
    }
    det.style.overflow = "";
    det.classList.remove("is-closing");
  };
  det._cancelAnimation = cancelActiveAnimation;

  const setExpanded = (wantOpen) => {
    const targetOpen = Boolean(wantOpen);
    const isCurrentlyOpen = Boolean(det.open) && !det.classList.contains("is-closing");
    if (targetOpen === isCurrentlyOpen) return;

    const anchor = beginBottomScrollAnchor(det);
    const reduceMotion = prefersReducedMotion();
    if (reduceMotion || typeof det.animate !== "function") {
      cancelActiveAnimation();
      if (targetOpen && typeof hydrate === "function") hydrate();
      det.open = targetOpen;
      onToggle?.(det.open);
      if (typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(() => anchor.snap(det.open ? "open" : "close"));
      } else {
        anchor.snap(det.open ? "open" : "close");
      }
      return;
    }

    const cs = typeof window.getComputedStyle === "function" ? window.getComputedStyle(det) : null;
    const borderV = cs
      ? (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)
      : 0;
    const padV = cs
      ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
      : 0;
    const extraV = borderV + padV;
    const midHeight = det._anim ? det.offsetHeight || 0 : 0;

    cancelActiveAnimation();

    if (targetOpen) {
      const startH = midHeight || det.offsetHeight || (summary.offsetHeight || 0) + extraV;
      if (typeof hydrate === "function") hydrate();
      det.open = true;
      onToggle?.(true);
      const naturalOpenH = Math.max(det.offsetHeight || 0, det.scrollHeight ? det.scrollHeight + borderV : 0);
      const endH = Math.max(naturalOpenH, startH);
      if (endH <= startH + 1 || endH - startH > MAX_ANIMATED_DETAILS_DELTA_PX) {
        anchor.snap("open");
        return;
      }
      det.style.overflow = "hidden";
      const anim = det.animate(
        [{ height: `${startH}px` }, { height: `${endH}px` }],
        { duration: 170, easing: "cubic-bezier(0.2, 0, 0, 1)" },
      );
      det._anim = anim;
      const stopAnchor = anchor.track(anim, "open");
      det._stopAnchor = stopAnchor;
      const finishOpen = () => {
        if (det._anim === anim) det._anim = null;
        if (det._stopAnchor === stopAnchor) det._stopAnchor = null;
        det.style.overflow = "";
        stopAnchor(true);
      };
      anim.onfinish = finishOpen;
      anim.oncancel = () => {
        if (det._anim === anim) det._anim = null;
        if (det._stopAnchor === stopAnchor) det._stopAnchor = null;
        det.style.overflow = "";
        stopAnchor(false);
      };
    } else {
      const startH = midHeight || Math.max(det.offsetHeight || 0, det.scrollHeight ? det.scrollHeight + borderV : 0);
      const endH = (summary.offsetHeight || 0) + extraV;
      if (startH <= endH + 1 || startH - endH > MAX_ANIMATED_DETAILS_DELTA_PX) {
        det.open = false;
        onToggle?.(false);
        anchor.snap("close");
        return;
      }
      det.classList.add("is-closing");
      det.style.overflow = "hidden";
      const anim = det.animate(
        [{ height: `${startH}px` }, { height: `${endH}px` }],
        { duration: 145, easing: "cubic-bezier(0.2, 0, 0, 1)" },
      );
      det._anim = anim;
      const stopAnchor = anchor.track(anim, "close");
      det._stopAnchor = stopAnchor;
      anim.onfinish = () => {
        if (det._anim === anim) det._anim = null;
        if (det._stopAnchor === stopAnchor) det._stopAnchor = null;
        det.open = false;
        det.classList.remove("is-closing");
        det.style.overflow = "";
        onToggle?.(false);
        stopAnchor(true);
      };
      anim.oncancel = () => {
        if (det._anim === anim) det._anim = null;
        if (det._stopAnchor === stopAnchor) det._stopAnchor = null;
        det.classList.remove("is-closing");
        det.style.overflow = "";
        stopAnchor(false);
      };
    }
  };

  det._setExpanded = setExpanded;

  summary.addEventListener("click", (ev) => {
    if (ev.target && typeof ev.target.closest === "function") {
      const hitCtrl = ev.target.closest("a, button, input, select, textarea");
      if (hitCtrl) return;
    }
    triggerHaptic("tick");
    if (prefersReducedMotion() || typeof det.animate !== "function") {
      const anchor = beginBottomScrollAnchor(det);
      if (typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(() => anchor.snap(det.open ? "open" : "close"));
      }
      return;
    }
    ev.preventDefault();
    const isCurrentlyOpen = Boolean(det.open) && !det.classList.contains("is-closing");
    setExpanded(!isCurrentlyOpen);
  });
  return det;
}

function clampEffortClient(modelId, effort) {
  const valid = getValidEffortsForModel(modelId);
  if (!valid.length) return null;
  if (effort && valid.includes(effort)) return effort;
  if (effort === "xhigh" && valid.includes("high")) return "high";
  return valid.includes("high") ? "high" : valid[0];
}

function normalizeClientModelState(ms) {
  if (!ms || typeof ms !== "object") return ms;
  if (ms.kind === "orchestrator" || ms.model === "orchestrator") {
    const phase = ms.orchestrator?.phase === "execute" ? "executor" : "planner";
    const role = ms.orchestrator?.[phase] || ms.orchestrator?.planner || ms.orchestrator?.executor;
    if (role?.model && role.model !== "orchestrator" && !isNativePresetModel(role.model)) {
      return {
        kind: "single",
        model: role.model,
        effort: clampEffortClient(role.model, role.effort || state.settings.defaultEffort),
        userMode: ms.userMode || state.settings.defaultMode || "default",
      };
    }
    return {
      kind: "preset",
      model: "gemini-pro-orchestrator-neon",
      effort: null,
      userMode: ms.userMode || state.settings.defaultMode || "default",
    };
  }
  return ms;
}

function getEffectiveModelState() {
  if (isSwitchingToProvider("agy")) {
    if (state.pendingNewChatModelState) return normalizeClientModelState(state.pendingNewChatModelState);
  } else if (state.activeSession?.modelState) {
    return normalizeClientModelState(state.activeSession.modelState);
  } else if (!state.activeSession && state.pendingNewChatModelState) {
    return normalizeClientModelState(state.pendingNewChatModelState);
  }
  if (!isSwitchingToProvider("agy") && state.activeSession?.lastModelId && state.activeSession.lastModelId !== "gemini-flash-worker-agy") {
    const parsedFromDisk = splitModelId(state.activeSession.lastModelId);
    const m = parsedFromDisk.model || state.settings.defaultModel;
    if (isNativePresetModel(m)) {
      return {
        kind: "preset",
        model: m,
        effort: null,
        userMode: state.settings.defaultMode || "default",
      };
    }
    return {
      kind: "single",
      model: m,
      effort: clampEffortClient(m, parsedFromDisk.effort || state.settings.defaultEffort),
      userMode: state.settings.defaultMode || "default",
    };
  }
  const rawDm = state.settings.defaultModel || "gemini-4-neon";
  const dm = rawDm === "orchestrator" ? "gemini-pro-orchestrator-neon" : rawDm;
  if (isNativePresetModel(dm)) {
    return {
      kind: "preset",
      model: dm,
      effort: null,
      userMode: state.settings.defaultMode || "default",
    };
  }
  return {
    kind: "single",
    model: dm,
    effort: clampEffortClient(dm, state.settings.defaultEffort),
    userMode: state.settings.defaultMode || "default",
  };
}

function getAvailableSingleModels(modelOpt) {
  return (modelOpt?.options || []).filter((o) => !isNativePresetModel(o.value));
}

function formatModelShortName(modelId, modelOpt = null) {
  if (!modelId) return "Model";
  const hit = modelOpt?.options?.find((o) => o.value === modelId);
  if (hit?.name) return hit.name;
  const catModelOpt = getAgyCatalogForNode()?.configOptions?.find((o) => o.id === "model");
  const catHit = catModelOpt?.options?.find((o) => o.value === modelId);
  if (catHit?.name) return catHit.name;
  const fall = FALLBACK_CONFIG_OPTIONS[0].options.find((o) => o.value === modelId);
  return fall?.name || LEGACY_MODEL_LABELS[modelId] || modelId;
}

function formatRoleLabel(role, modelOpt = null) {
  if (!role?.model) return "Unknown";
  const mName = formatModelShortName(role.model, modelOpt);
  if (!role.effort) return mName;
  return `${mName} · ${EFFORT_DISPLAY[role.effort] || role.effort}`;
}

function mergePendingModelPatch(current, patch) {
  if (patch.kind === "preset" || (typeof patch.model === "string" && isNativePresetModel(patch.model))) {
    return {
      kind: "preset",
      model: patch.model || current.model,
      effort: null,
      userMode: patch.userMode ?? current.userMode ?? state.settings.defaultMode,
    };
  }
  if (patch.kind === "single" || (typeof patch.model === "string" && patch.model)) {
    const nextModel = patch.model || current.model;
    return {
      kind: "single",
      model: nextModel,
      effort: clampEffortClient(nextModel, patch.effort ?? current.effort ?? state.settings.defaultEffort),
      userMode: patch.userMode ?? current.userMode ?? state.settings.defaultMode,
    };
  }
  return {
    ...current,
    userMode: patch.userMode ?? current.userMode,
    effort: current.kind === "single"
      ? clampEffortClient(current.model, patch.effort ?? current.effort)
      : current.effort,
  };
}

async function updateActiveModelState(patch, toastMsg = "") {
  const sess = state.activeSession;
  if (!sess || isSwitchingToProvider("agy")) {
    state.pendingNewChatModelState = mergePendingModelPatch(getEffectiveModelState(), patch);
    syncComposerControls();
    if (isSwitchingToProvider("agy")) {
      renderHandoffStageBar();
      renderMessages({ preserveScroll: true });
      refreshHandoffPreview();
    }
    triggerHaptic("tick");
    if (toastMsg) showToast(toastMsg);
    return;
  }

  try {
    if (sess.nodeId && sess.nodeId !== "local" && !isNodeOnline(sess.nodeId)) {
      triggerHaptic("reject", { bypassCooldown: true });
      showToast(`${getNodeLabel(sess.nodeId)} is offline`);
      return;
    }
    const res = await apiFetch(
      appendNodeIdQuery(`/api/sessions/${encodeURIComponent(sess.sessionId)}/model-state`, getSessionNodeId(sess)),
      {
        method: "POST",
        body: { ...patch, cwd: sess.cwd },
      },
    );
    if (res.meta) {
      mergeSessionMeta(sess, res.meta);
    } else {
      if (res.modelState) sess.modelState = res.modelState;
      if (Array.isArray(res.configOptions)) {
        sess.configOptions = res.configOptions;
        if ((sess.provider || "agy") === "agy") {
          cacheAgyConfigOptions(res.configOptions, getSessionNodeId(sess));
        }
      }
    }
    syncComposerControls();
    if (state.activeInspectorTab === "environment") refreshEnvironment({ force: true });
    triggerHaptic("tick");
    if (toastMsg) showToast(toastMsg);
  } catch (err) {
    triggerHaptic("reject", { bypassCooldown: true });
    showToast(err.message);
  }
}

async function handleMenuSelection(popover, btn) {
  const container = popover.querySelector("[data-menu-kind]");
  const kind = container?.dataset.menuKind;

  if (kind === "draft-project") {
    if (btn.dataset.action === "new-folder") {
      try {
        if (popover?.matches?.(":popover-open")) popover.hidePopover();
      } catch {
        // Ignore unsupported environments
      }
      const typedPath = looksLikeFsPath(state.draftProjectSearchQuery)
        ? state.draftProjectSearchQuery.trim()
        : "";
      const targetNodeId =
        state.draftDeviceFilter && state.draftDeviceFilter !== "all"
          ? state.draftDeviceFilter
          : state.draftProject
            ? getSessionNodeId(state.draftProject)
            : findPreferredLinuxNodeId();
      openCreateFolderDialog({ initialPath: typedPath, nodeId: targetNodeId });
      return;
    }
    const valKey = btn.dataset.value;
    const proj = valKey ? draftProjectOptionMap.get(valKey) : null;
    if (proj) {
      triggerHaptic("tick");
      selectDraftProject(proj);
    }
    return;
  }

  if (kind === "workspace") {
    const nextWs = btn.dataset.value || "all";
    if (nextWs !== state.workspaceFilter) {
      triggerHaptic("tick");
    }
    state.workspaceFilter = nextWs;
    workspaceTriggerLabel.textContent =
      state.workspaceFilter === "all" ? "All projects" : btn.textContent || state.workspaceFilter;
    renderWorkspaceFilterMenu();
    renderChatList();
    return;
  }

  if (kind === "attach") {
    const action = btn.dataset.attachAction;
    if (action === "image") {
      attachImageInputEl?.click();
    } else if (action === "file") {
      openFilePickerDialog();
    } else if (action === "folder") {
      openFolderDialog();
    }
    return;
  }

  const val = btn.dataset.value;
  if (!val) return;
  const labelText = btn.querySelector(".menu-item-title")?.textContent || btn.textContent;

  if (kind === "provider") {
    const nextProv = val === "opencode" ? "opencode" : "agy";
    const sess = state.activeSession;
    const targetNodeId = sess && !state.draftNewChat ? getSessionNodeId(sess) : getProviderTargetNodeId();
    if (nextProv === "opencode") {
      const ocAvail = getOpenCodeAvailabilityForNode(targetNodeId);
      if (!ocAvail.available) {
        triggerHaptic("reject", { bypassCooldown: true });
        showToast(ocAvail.reason || "OpenCode ACP is not available on this host");
        return;
      }
    }
    if (!sess || state.draftNewChat) {
      if (nextProv !== state.draftProvider) {
        triggerHaptic("tick");
      }
      state.draftProvider = nextProv;
      if (nextProv === "opencode") {
        ensureProviderCatalog("opencode");
      }
      if (state.draftNewChat) {
        renderMessages({ preserveScroll: false });
      }
      syncComposerControls();
      syncSendButtonState();
      return;
    }
    if (sess.busy) {
      triggerHaptic("reject", { bypassCooldown: true });
      showToast("Wait for the active turn to finish before switching backends");
      return;
    }
    const curSessProv = sess.provider || "agy";
    if (nextProv === curSessProv) {
      triggerHaptic("tick");
      cancelPendingBackendSwitch();
      showToast(`Stayed on ${nextProv === "opencode" ? "OpenCode" : "Antigravity"}`);
      return;
    }
    if (!Array.isArray(sess.messages) || sess.messages.length === 0) {
      const oldId = sess.sessionId;
      const oldNodeId = getSessionNodeId(sess);
      const oldCwd = sess.cwd || "";
      const oldExtra = Array.isArray(sess.additionalDirectories) ? [...sess.additionalDirectories] : [];
      if (nextProv === "opencode") {
        await ensureProviderCatalog("opencode");
      }
      const created = await createAndOpenNewChat(oldCwd, oldExtra, {
        nodeId: oldNodeId,
        providerOverride: nextProv,
        projectId: sess.projectId || "",
      });
      if (!created) {
        triggerHaptic("reject", { bypassCooldown: true });
        return;
      }
      triggerHaptic("tick");
      state.pendingBackendSwitch = null;
      state.draftProvider = nextProv;
      if (curSessProv === "opencode") {
        apiFetch(
          appendNodeIdQuery(`/api/sessions/${encodeURIComponent(oldId)}?provider=opencode`, oldNodeId),
          { method: "DELETE" },
        ).catch(() => {});
      } else {
        apiFetch(
          appendNodeIdQuery(`/api/sessions/${encodeURIComponent(oldId)}/close`, oldNodeId),
          { method: "POST", body: {} },
        ).catch(() => {});
      }
      removeDeletedSessionFromState(oldId);
      return;
    }
    triggerHaptic("tick");
    stageBackendSwitch(nextProv);
    return;
  }

  if (getActiveProvider() === "opencode") {
    const opts = getOpenCodeConfigOptions();
    const matchedOpt = getOpenCodeOptionByKind(opts, kind);
    const configId = matchedOpt?.id || (kind === "effort" ? "effort" : kind);
    if (kind === "model") {
      recordOpenCodeModelLocal(val);
    }
    const sess = state.activeSession && !state.draftNewChat ? state.activeSession : null;
    if (!sess || isSwitchingToProvider("opencode")) {
      if (kind === "mode") state.openCodeDraftMode = val;
      else if (kind === "model") state.openCodeDraftModel = val;
      else state.openCodeDraftEffort = val;
      syncComposerControls();
      if (isSwitchingToProvider("opencode")) {
        renderHandoffStageBar();
        renderMessages({ preserveScroll: true });
        refreshHandoffPreview();
      }
      triggerHaptic("tick");
      showToast(`Updated ${kind} to ${labelText}`);
      return;
    }
    try {
      if (sess.nodeId && sess.nodeId !== "local" && !isNodeOnline(sess.nodeId)) {
        triggerHaptic("reject", { bypassCooldown: true });
        showToast(`${getNodeLabel(sess.nodeId)} is offline`);
        return;
      }
      if (!sess.acpAttached) {
        const attached = await ensureSessionAttached(sess);
        if (!attached) {
          triggerHaptic("reject", { bypassCooldown: true });
          return;
        }
      }
      const res = await apiFetch(
        appendNodeIdQuery(`/api/sessions/${encodeURIComponent(sess.sessionId)}/config`, getSessionNodeId(sess)),
        {
          method: "POST",
          body: { configId, value: val, provider: "opencode", cwd: sess.cwd || "" },
        },
      );
      if (Array.isArray(res?.configOptions) && res.configOptions.length > 0) {
        sess.configOptions = res.configOptions;
      }
      if (kind === "model") {
        sess.activeModelId = val;
      }
      if (res?.meta) {
        mergeSessionMeta(sess, res.meta);
      }
      syncComposerControls();
      if (state.activeInspectorTab === "environment") refreshEnvironment({ force: true });
      triggerHaptic("tick");
      showToast(`Updated ${kind} to ${labelText}`);
    } catch (err) {
      triggerHaptic("reject", { bypassCooldown: true });
      showToast(err.message);
    }
    return;
  }

  const patch =
    kind === "mode"
      ? { userMode: val }
      : kind === "model"
        ? { model: val }
        : { effort: val };
  await updateActiveModelState(patch, `Updated ${kind} to ${labelText}`);
}

function getValidEffortsForModel(modelId) {
  if (!modelId) return ["low", "medium", "high"];
  if (isNativePresetModel(modelId)) return [];
  if (state.knownAvailableModels.length) {
    const prefix = `${modelId}-`;
    const matched = [];
    let exactNoSuffix = false;
    for (const m of state.knownAvailableModels) {
      const id = m.modelId || "";
      if (id === modelId) exactNoSuffix = true;
      else if (id.startsWith(prefix)) {
        const eff = id.slice(prefix.length);
        if (EFFORT_ORDER.includes(eff) && !matched.includes(eff)) matched.push(eff);
      }
    }
    if (matched.length) {
      return EFFORT_ORDER.filter((e) => matched.includes(e));
    }
    if (exactNoSuffix) return [];
  }
  const agyCatEfforts = getAgyCatalogForNode()?.modelEfforts;
  if (agyCatEfforts && Object.hasOwn(agyCatEfforts, modelId)) {
    return agyCatEfforts[modelId];
  }
  if (Object.hasOwn(FALLBACK_MODEL_EFFORTS, modelId)) {
    return FALLBACK_MODEL_EFFORTS[modelId];
  }
  return ["low", "medium", "high"];
}

function splitModelId(rawModelId) {
  const m = String(rawModelId || "").trim();
  if (!m) return { model: "", effort: null };
  if (Object.hasOwn(FALLBACK_MODEL_EFFORTS, m)) {
    return { model: m, effort: null };
  }
  const effMatch = /^(.*)-(low|medium|high|xhigh)$/.exec(m);
  if (effMatch) {
    return { model: effMatch[1], effort: effMatch[2] };
  }
  return { model: m, effort: null };
}

const CLI_TOOL_PERMISSION_LABELS = {
  "always-proceed": "Always proceed",
  "proceed-in-sandbox": "Proceed in sandbox",
  "request-review": "Request review",
  strict: "Strict",
};

function formatDefaultModeSummary(targetNodeId = getProviderTargetNodeId()) {
  const isLocal = !targetNodeId || targetNodeId === "local";
  let skipAll = false;
  let perm = "";
  let nonWs = false;

  if (isLocal) {
    skipAll = Boolean(
      state.acpStatus?.dangerouslySkipPermissions ?? state.settings.dangerouslySkipPermissions,
    );
    perm = state.settings.cliSettings?.toolPermission || state.settings.cliToolPermission || "request-review";
    nonWs = Boolean(state.settings.cliSettings?.allowNonWorkspaceAccess);
  } else {
    const node = getNodeById(targetNodeId);
    const locked = Boolean(node?.capabilities?.lockMachineConfig);
    const mc = node?.machineConfig || {};
    skipAll =
      mc.dangerouslySkipPermissions !== undefined
        ? Boolean(mc.dangerouslySkipPermissions)
        : !locked && Boolean(state.settings.dangerouslySkipPermissions);
    perm = mc.cliToolPermission || (!locked && state.settings.cliToolPermission) || "";
    nonWs =
      mc.allowNonWorkspaceAccess !== undefined
        ? Boolean(mc.allowNonWorkspaceAccess)
        : !locked &&
          Boolean(state.settings.cliToolPermission) &&
          state.settings.nonWorkspaceFiles === "allow";
  }

  if (skipAll) {
    return {
      shortLabel: "Skip all permissions",
      detailText: "Follows CLI settings · Skip all permissions",
    };
  }
  if (perm) {
    const label = CLI_TOOL_PERMISSION_LABELS[perm] || perm;
    const suffix = nonWs && perm === "always-proceed" ? " (+ non-workspace)" : "";
    return {
      shortLabel: `${label}${suffix}`,
      detailText: `Follows CLI settings · ${label}${suffix}`,
    };
  }
  return {
    shortLabel: "per CLI settings",
    detailText: `Follows ${getNodeLabel(targetNodeId)} settings.json`,
  };
}

function getAgyModeDescription(modeValue, fallbackDesc = "") {
  if (modeValue === "default") {
    return formatDefaultModeSummary().detailText;
  }
  if (modeValue === "accept-edits") {
    return "Auto-approve workspace file edits";
  }
  if (modeValue === "plan") {
    return "Outline a plan before making edits";
  }
  if (modeValue === "turbo") {
    return "Auto-approve tools in this chat (asks on plans)";
  }
  return fallbackDesc;
}

function ensureTurboModeOption(opts = []) {
  if (!Array.isArray(opts)) return opts;
  const turboOpt = FALLBACK_CONFIG_OPTIONS[2].options.find((o) => o.value === "turbo");
  if (!turboOpt) return opts;
  return opts.map((opt) => {
    if (opt?.id !== "mode" || !Array.isArray(opt.options)) return opt;
    if (opt.options.some((o) => o.value === "turbo")) return opt;
    return { ...opt, options: [...opt.options, turboOpt] };
  });
}

function getEffectiveConfigOptions() {
  if (!isSwitchingToProvider("agy") && state.activeSession?.configOptions?.length) {
    return ensureTurboModeOption(state.activeSession.configOptions);
  }
  const ms = getEffectiveModelState();
  const effModel = ms.model;
  const effLevel = ms.effort;
  const validEffs = getValidEffortsForModel(effModel);
  const catOpts = getAgyCatalogForNode()?.configOptions || [];
  const baseModelOpt = catOpts.find((o) => o.id === "model") || FALLBACK_CONFIG_OPTIONS[0];
  const baseModeOpt = catOpts.find((o) => o.id === "mode") || FALLBACK_CONFIG_OPTIONS[2];
  const normalizedModeOpt = ensureTurboModeOption([structuredClone(baseModeOpt)])[0];
  const opts = [
    structuredClone(baseModelOpt),
    ...(validEffs.length
      ? [
          {
            id: "thought_level",
            name: "Thinking Level",
            currentValue: validEffs.includes(effLevel)
              ? effLevel
              : validEffs.includes("high")
                ? "high"
                : validEffs[0],
            options: validEffs.map((v) => ({ value: v, name: EFFORT_DISPLAY[v] || v })),
          },
        ]
      : []),
    normalizedModeOpt,
  ];
  opts[0].currentValue = effModel;
  opts[opts.length - 1].currentValue = ms.userMode || state.settings.defaultMode;
  return opts;
}

function formatHandoffTokenShort(tokens) {
  const n = Number(tokens || 0);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= 1000) return `~${(n / 1000).toFixed(1)}K tok`;
  return `~${Math.round(n)} tok`;
}

function formatHandoffCostSuffix({
  costRecorded = false,
  actualCostUsd = null,
  estCostUsd = null,
  costKind = "",
  staged = false,
} = {}) {
  const formatUsd = (val) => {
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) return "";
    if (num === 0) return "$0.00";
    if (num < 0.01) return `$${num.toFixed(4)}`;
    return `$${num.toFixed(2)}`;
  };
  if (costRecorded && actualCostUsd !== null && actualCostUsd !== undefined && Number.isFinite(Number(actualCostUsd))) {
    return `added +${formatUsd(actualCostUsd)}`;
  }
  if (costKind === "free") {
    return "added +$0.00";
  }
  if (costKind === "estimated_api" && estCostUsd !== null && estCostUsd !== undefined && Number.isFinite(Number(estCostUsd))) {
    return `added +${formatUsd(estCostUsd)} est.`;
  }
  return staged ? "cost on send" : "cost pending";
}

function getPendingSwitchTargetMeta(sw = state.pendingBackendSwitch) {
  if (!sw) return { model: "", effort: "", userMode: "", modelState: null, toModelLabel: "" };
  if (sw.toProvider === "opencode") {
    const opts = getOpenCodeConfigOptions();
    const vals = getOpenCodeActiveValues(opts);
    const modelOpt = getOpenCodeOptionByKind(opts, "model");
    const effOpt = getOpenCodeOptionByKind(opts, "effort");
    const baseLabel = formatOpenCodeModelDisplay(vals.model, modelOpt);
    const effVal = String(vals.effort || "").trim();
    const effLabel =
      effVal && effVal.toLowerCase() !== "default"
        ? effOpt?.options?.find((x) => x.value === effVal)?.name || effVal
        : "";
    return {
      model: vals.model || "",
      effort: vals.effort || "",
      userMode: vals.mode || "build",
      modelState: null,
      toModelLabel: effLabel ? `${baseLabel} · ${effLabel}` : baseLabel || "OpenCode",
    };
  }
  const ms = getEffectiveModelState();
  const opts = getEffectiveConfigOptions();
  const modelOpt = opts.find((o) => o.id === "model") || FALLBACK_CONFIG_OPTIONS[0];
  const base = formatModelShortName(ms.model, modelOpt);
  const eff = ms.effort ? EFFORT_DISPLAY[ms.effort] || ms.effort : "";
  const toModelLabel = eff ? `${base} · ${eff}` : base;
  return {
    model: ms.model || "",
    effort: ms.effort || "",
    userMode: ms.userMode || state.settings.defaultMode || "default",
    modelState: ms,
    toModelLabel,
  };
}

function getHandoffStageSummaryParts(sw = state.pendingBackendSwitch) {
  if (!sw) return null;
  const targetMeta = getPendingSwitchTargetMeta(sw);
  const toProvName = sw.toProvider === "opencode" ? "OpenCode" : "Antigravity";
  const fromProvName = sw.fromProvider === "opencode" ? "OpenCode" : "Antigravity";
  const tokStr = formatHandoffTokenShort(sw.stats?.estTokens || 0);
  const costStr = sw.costEstimate ? formatHandoffCostSuffix({ ...sw.costEstimate, staged: true }) : "";
  return {
    fromProvName,
    toProvName,
    toModelLabel: targetMeta.toModelLabel,
    tokStr,
    costStr,
  };
}

function renderHandoffStageBar() {
  if (!handoffStageBarEl) return;
  const sw = isPendingSwitchActiveForSession() ? state.pendingBackendSwitch : null;
  if (!sw) {
    handoffStageBarEl.hidden = true;
    handoffStageBarEl.replaceChildren();
    return;
  }
  const parts = getHandoffStageSummaryParts(sw);
  const info = document.createElement("div");
  info.className = "handoff-stage-text truncate";
  if (sw.error) {
    info.textContent = `Switch to ${parts.toProvName}: ${sw.error}`;
  } else if (sw.loading && !sw.markdown) {
    info.textContent = `Preparing handoff to ${parts.toProvName} (${parts.toModelLabel})...`;
  } else {
    const bits = [`Switch to ${parts.toProvName} (${parts.toModelLabel})`];
    if (parts.tokStr) bits.push(parts.tokStr);
    if (parts.costStr) bits.push(parts.costStr);
    info.textContent = bits.join(" · ");
  }

  const actions = document.createElement("div");
  actions.className = "handoff-stage-actions";

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "secondary-btn btn-xs";
  editBtn.textContent = "Edit context";
  editBtn.addEventListener("click", () => {
    openHandoffContextDialog();
  });

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "handoff-dismiss-btn";
  cancelBtn.setAttribute("aria-label", "Cancel backend switch");
  cancelBtn.title = "Cancel backend switch";
  cancelBtn.textContent = "×";
  cancelBtn.addEventListener("click", () => {
    cancelPendingBackendSwitch();
  });

  actions.append(editBtn, cancelBtn);
  handoffStageBarEl.replaceChildren(info, actions);
  handoffStageBarEl.hidden = false;
}

let handoffPreviewSeq = 0;
async function refreshHandoffPreview({ forceRegenerate = false } = {}) {
  const sw = isPendingSwitchActiveForSession() ? state.pendingBackendSwitch : null;
  if (!sw) return null;
  const seq = ++handoffPreviewSeq;
  sw.loading = true;
  sw.error = null;
  renderHandoffStageBar();
  const targetMeta = getPendingSwitchTargetMeta(sw);
  try {
    const swNodeId = getSessionNodeId(
      state.loadedCache.get(sw.sessionId) || state.sessions.find((s) => s.sessionId === sw.sessionId),
    );
    const res = await apiFetch(
      appendNodeIdQuery(`/api/sessions/${encodeURIComponent(sw.sessionId)}/handoff/preview`, swNodeId),
      {
        method: "POST",
        body: {
          fromProvider: sw.fromProvider,
          targetProvider: sw.toProvider,
          targetModel: targetMeta.model,
          targetEffort: targetMeta.effort,
          toModelLabel: targetMeta.toModelLabel,
          mode: sw.mode || "balanced",
          cwd: sw.targetCwd || "",
          artifactNames: sw.selectedArtifacts,
        },
      },
    );
    if (seq !== handoffPreviewSeq || state.pendingBackendSwitch !== sw) return null;
    sw.loading = false;
    sw.stats = res.stats || null;
    sw.costEstimate = res.costEstimate || null;
    sw.artifacts = Array.isArray(res.artifacts) ? res.artifacts : [];
    sw.selectedArtifacts = Array.isArray(res.selectedArtifactNames) ? res.selectedArtifactNames : [];
    sw.fromModelLabel = res.fromModelLabel || sw.fromModelLabel || "";
    sw.needsWorkspacePick = Boolean(res.needsWorkspacePick);
    if (!sw.targetCwd && res.cwd) sw.targetCwd = res.cwd;
    if (!sw.edited || forceRegenerate) {
      sw.markdown = res.markdown || "";
      if (forceRegenerate) sw.edited = false;
    }
    syncHandoffDialogControls();
    renderHandoffStageBar();
    renderMessages({ preserveScroll: true });
    return res;
  } catch (err) {
    if (seq !== handoffPreviewSeq || state.pendingBackendSwitch !== sw) return null;
    sw.loading = false;
    sw.error = err.message || "Preview failed";
    renderHandoffStageBar();
    return null;
  }
}

function stageBackendSwitch(targetProvider) {
  const sess = state.activeSession;
  if (!sess || sess.busy) return;
  const fromProvider = sess.provider || "agy";
  if (targetProvider === fromProvider) {
    cancelPendingBackendSwitch();
    return;
  }
  const sessNodeId = getSessionNodeId(sess);
  if (targetProvider === "opencode") {
    const ocAvail = getOpenCodeAvailabilityForNode(sessNodeId);
    if (!ocAvail.available) {
      showToast(ocAvail.reason || "OpenCode ACP is not available on this host");
      return;
    }
  }
  const fallbackCwd =
    sessNodeId === "local"
      ? state.settings.defaultCwd || ""
      : getNodeById(sessNodeId)?.machineConfig?.defaultCwd || "";
  state.pendingBackendSwitch = {
    sessionId: sess.sessionId,
    fromProvider,
    toProvider: targetProvider,
    fromModelLabel: "",
    mode: "balanced",
    loading: true,
    markdown: "",
    edited: false,
    stats: null,
    costEstimate: null,
    artifacts: [],
    selectedArtifacts: null,
    targetCwd: sess.cwd || fallbackCwd,
    needsWorkspacePick: !sess.cwd && targetProvider === "opencode",
    error: null,
  };
  if (targetProvider === "opencode") {
    ensureProviderCatalog("opencode");
  }
  syncComposerControls();
  renderHandoffStageBar();
  renderMessages({ preserveScroll: true });
  syncSendButtonState();
  if (state.activeInspectorTab === "environment") {
    refreshEnvironment();
    renderEnvironmentPane();
  }
  refreshHandoffPreview();
}

function cancelPendingBackendSwitch({ rerender = true } = {}) {
  const had = Boolean(state.pendingBackendSwitch);
  state.pendingBackendSwitch = null;
  state.openCodeDraftModel = "";
  state.openCodeDraftEffort = "";
  state.openCodeDraftMode = "";
  state.pendingNewChatModelState = null;
  renderHandoffStageBar();
  syncComposerControls();
  syncSendButtonState();
  if (rerender && had) {
    renderMessages({ preserveScroll: true });
  }
  if (had && state.activeInspectorTab === "environment") {
    refreshEnvironment();
    renderEnvironmentPane();
  }
}

function syncHandoffDialogControls() {
  const sw = isPendingSwitchActiveForSession() ? state.pendingBackendSwitch : null;
  if (!sw) return;
  for (const btn of handoffDepthBtns) {
    btn.setAttribute("aria-checked", String(btn.dataset.handoffDepth === (sw.mode || "balanced")));
  }
  if (handoffCwdRowEl && handoffCwdSelectEl) {
    const showCwd = Boolean(sw.toProvider === "opencode" && !state.activeSession?.cwd);
    handoffCwdRowEl.hidden = !showCwd;
    if (showCwd) {
      const sessNodeId = getSessionNodeId(state.activeSession);
      const prevDraftFilter = state.draftDeviceFilter;
      state.draftDeviceFilter = sessNodeId;
      let wsOpts = [];
      try {
        wsOpts = buildDraftProjectOptions();
      } finally {
        state.draftDeviceFilter = prevDraftFilter;
      }
      const optsFrag = document.createDocumentFragment();
      for (const p of wsOpts) {
        const opt = document.createElement("option");
        opt.value = p.cwd;
        opt.textContent = `${p.name} (${contractPath(p.cwd)})`;
        opt.selected = p.cwd === sw.targetCwd;
        optsFrag.appendChild(opt);
      }
      const fallbackCwd =
        sessNodeId === "local"
          ? state.settings.defaultCwd || ""
          : getNodeById(sessNodeId)?.machineConfig?.defaultCwd || "";
      if (!wsOpts.length && fallbackCwd) {
        const opt = document.createElement("option");
        opt.value = fallbackCwd;
        opt.textContent = contractPath(fallbackCwd);
        optsFrag.appendChild(opt);
      }
      handoffCwdSelectEl.replaceChildren(optsFrag);
    }
  }
  if (handoffArtifactsSectionEl && handoffArtifactsListEl) {
    const arts = Array.isArray(sw.artifacts) ? sw.artifacts : [];
    handoffArtifactsSectionEl.hidden = !arts.length;
    if (arts.length) {
      const selSet = new Set(sw.selectedArtifacts || []);
      const frag = document.createDocumentFragment();
      for (const art of arts) {
        const lbl = document.createElement("label");
        lbl.className = "handoff-artifact-item";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = selSet.has(art.name);
        cb.addEventListener("change", () => {
          const next = new Set(sw.selectedArtifacts || []);
          if (cb.checked) next.add(art.name);
          else next.delete(art.name);
          sw.selectedArtifacts = [...next];
          refreshHandoffPreview({ forceRegenerate: true });
        });
        lbl.append(cb, document.createTextNode(art.name));
        frag.appendChild(lbl);
      }
      handoffArtifactsListEl.replaceChildren(frag);
    } else {
      handoffArtifactsListEl.replaceChildren();
    }
  }
  if (handoffDialogStatsEl) {
    const parts = getHandoffStageSummaryParts(sw);
    const statBits = [];
    if (parts?.tokStr) statBits.push(parts.tokStr);
    if (parts?.costStr) statBits.push(parts.costStr);
    if (sw.stats?.omittedTurns) statBits.push(`${sw.stats.omittedTurns} earlier turns omitted`);
    handoffDialogStatsEl.textContent = statBits.join(" · ");
  }
  if (handoffContextTextareaEl && document.activeElement !== handoffContextTextareaEl) {
    handoffContextTextareaEl.value = sw.markdown || "";
  }
}

function openHandoffContextDialog() {
  if (!handoffContextDialogEl || !isPendingSwitchActiveForSession()) return;
  syncHandoffDialogControls();
  try {
    if (typeof handoffContextDialogEl.showModal === "function") handoffContextDialogEl.showModal();
    else handoffContextDialogEl.setAttribute("open", "");
  } catch {
    handoffContextDialogEl.setAttribute("open", "");
  }
}

for (const btn of handoffDepthBtns) {
  btn.addEventListener("click", () => {
    if (!isPendingSwitchActiveForSession()) return;
    state.pendingBackendSwitch.mode = btn.dataset.handoffDepth || "balanced";
    syncHandoffDialogControls();
    refreshHandoffPreview({ forceRegenerate: true });
  });
}

handoffCwdSelectEl?.addEventListener("change", () => {
  if (!isPendingSwitchActiveForSession()) return;
  state.pendingBackendSwitch.targetCwd = handoffCwdSelectEl.value || "";
  refreshHandoffPreview();
});

handoffContextTextareaEl?.addEventListener("input", () => {
  if (!isPendingSwitchActiveForSession()) return;
  const sw = state.pendingBackendSwitch;
  sw.markdown = handoffContextTextareaEl.value;
  sw.edited = true;
  const estTok = sw.markdown.trim() ? Math.max(1, Math.ceil(sw.markdown.trim().length / 4)) : 0;
  sw.stats = { ...(sw.stats || {}), estTokens: estTok, charCount: sw.markdown.length };
  renderHandoffStageBar();
});

btnHandoffResetEl?.addEventListener("click", () => {
  if (!isPendingSwitchActiveForSession()) return;
  refreshHandoffPreview({ forceRegenerate: true });
});

btnHandoffCancelEl?.addEventListener("click", () => {
  try {
    handoffContextDialogEl?.close?.();
  } catch {}
  cancelPendingBackendSwitch();
});

handoffContextFormEl?.addEventListener("submit", (e) => {
  e.preventDefault();
  if (isPendingSwitchActiveForSession() && handoffContextTextareaEl) {
    state.pendingBackendSwitch.markdown = handoffContextTextareaEl.value;
    renderHandoffStageBar();
    renderMessages({ preserveScroll: true });
  }
  try {
    handoffContextDialogEl?.close?.();
  } catch {}
});

function renderProviderDropdown() {
  const activeProvider = getActiveProvider();
  const targetNodeId = getProviderTargetNodeId();
  const ocAvail = getOpenCodeAvailabilityForNode(targetNodeId);
  const showProviderPill =
    isOpenCodeAvailable() ||
    activeProvider === "opencode" ||
    (Array.isArray(state.nodes) && state.nodes.length > 0);
  if (providerDropdownWrapEl) {
    providerDropdownWrapEl.hidden = !showProviderPill;
  }
  if (providerTriggerLabel) {
    providerTriggerLabel.textContent = activeProvider === "opencode" ? "OpenCode" : "Antigravity";
  }
  const sess = state.activeSession && !state.draftNewChat ? state.activeSession : null;
  const busyLocked = Boolean(sess?.busy);
  const ocUnavailableLock = activeProvider === "agy" && !ocAvail.available;
  const triggerDisabled = busyLocked || ocUnavailableLock;
  const hasHistory = Boolean(sess && Array.isArray(sess.messages) && sess.messages.length > 0);
  const curSessProv = sess?.provider || "agy";
  if (providerTriggerEl) {
    providerTriggerEl.disabled = triggerDisabled;
    providerTriggerEl.classList.toggle("is-locked", triggerDisabled);
    providerTriggerEl.classList.toggle("is-unavailable", !busyLocked && ocUnavailableLock);
    providerTriggerEl.title = busyLocked
      ? "Wait for the active turn to finish before switching backends"
      : ocUnavailableLock
        ? ocAvail.reason || "opencode acp not available on this host"
        : sess
          ? "Switch backend for this conversation"
          : "Choose agent backend for new conversation";
  }
  if (triggerDisabled) {
    try {
      if (providerMenuEl?.matches?.(":popover-open")) {
        providerMenuEl.hidePopover();
      }
    } catch {
      // Ignore unsupported environments
    }
  }
  if (!providerMenuGroup) return;
  if (busyLocked) {
    providerMenuGroup.replaceChildren();
    return;
  }
  const grp = document.createElement("div");
  grp.setAttribute("role", "group");
  grp.setAttribute("aria-label", "Backend");
  for (const item of [
    { value: "agy", title: "Antigravity", desc: "agy acp (Gemini, Claude, Orchestrator)" },
    { value: "opencode", title: "OpenCode", desc: "opencode acp (OpenRouter, Grok, Free)" },
  ]) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(activeProvider === item.value));
    b.dataset.value = item.value;
    if (item.value === "opencode" && !ocAvail.available) {
      b.disabled = true;
      b.classList.add("is-disabled");
    }
    const col = document.createElement("span");
    col.className = "menu-item-col";
    const t = document.createElement("span");
    t.className = "menu-item-title";
    t.textContent = item.title;
    const d = document.createElement("span");
    d.className = "menu-item-desc";
    if (item.value === "opencode" && !ocAvail.available) {
      d.textContent = ocAvail.reason || "opencode acp not available on this host";
    } else if (hasHistory && item.value !== curSessProv) {
      d.textContent = "Switch here with context handoff";
    } else {
      d.textContent = item.desc;
    }
    col.append(t, d);
    b.appendChild(col);
    grp.appendChild(b);
  }
  providerMenuGroup.replaceChildren(grp);
}

const OPENCODE_CHIP_LABELS = {
  all: "All",
  opencode: "OpenCode",
  openrouter: "OpenRouter",
  xai: "xAI",
  ollama: "Ollama",
};

function renderOpenCodeModelMenu(modelOpt, activeModelVal) {
  if (!modelMenuContainer) return;
  const prevListTop = modelMenuContainer?.querySelector?.(".model-picker-list")?.scrollTop || 0;
  modelMenuContainer.removeAttribute("focusgroup");
  const allOpts = Array.isArray(modelOpt?.options) ? modelOpt.options : [];
  if (!allOpts.length) {
    const empty = document.createElement("div");
    empty.className = "model-picker-empty";
    const ocCatKey = getProviderCatalogKey("opencode");
    const ocStatus = getProviderStatusForNode("opencode");
    const errMsg = state.providerCatalogErrors?.[ocCatKey] || ocStatus?.lastError || "";
    if (errMsg && !providerCatalogInFlight.has(ocCatKey)) {
      const msgEl = document.createElement("span");
      msgEl.className = "model-picker-empty-msg";
      msgEl.textContent = errMsg;
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "model-picker-retry";
      retryBtn.dataset.keepPopover = "1";
      retryBtn.textContent = "Retry";
      retryBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ensureProviderCatalog("opencode", { force: true });
        syncComposerControls();
      });
      empty.append(msgEl, retryBtn);
    } else {
      empty.textContent = "Loading OpenCode models...";
    }
    modelMenuContainer.replaceChildren(empty);
    return;
  }

  const prefixCounts = new Map();
  for (const o of allOpts) {
    const pref = String(o.value || "").split("/")[0] || "other";
    prefixCounts.set(pref, (prefixCounts.get(pref) || 0) + 1);
  }
  const chipsList = ["all", ...prefixCounts.keys()];
  if (!chipsList.includes(state.openCodeProviderChip)) {
    state.openCodeProviderChip = "all";
  }

  const header = document.createElement("div");
  header.className = "model-picker-header";

  const searchInp = document.createElement("input");
  searchInp.type = "search";
  searchInp.className = "model-picker-search";
  searchInp.placeholder = `Search ${allOpts.length} models...`;
  searchInp.setAttribute("aria-label", "Search OpenCode models");
  searchInp.value = state.openCodeModelQuery || "";

  const chipsWrap = document.createElement("div");
  chipsWrap.className = "model-picker-chips";
  chipsWrap.setAttribute("role", "group");
  chipsWrap.setAttribute("aria-label", "Filter by model provider");

  const chipBtns = [];
  const listEl = document.createElement("div");
  listEl.className = "model-picker-list";
  listEl.setAttribute("focusgroup", "menu nomemory");
  listEl.setAttribute("role", "menu");

  const makeGroupHdr = (label) => {
    const hdr = document.createElement("div");
    hdr.className = "menu-group-label";
    hdr.textContent = label;
    return hdr;
  };

  const optionByValue = new Map(allOpts.map((o) => [o.value, o]));

  const renderList = () => {
    const q = (state.openCodeModelQuery || "").trim().toLowerCase();
    const chip = state.openCodeProviderChip || "all";
    const pinnedSet = new Set(state.settings.opencodePinnedModels || []);
    const recentList = Array.isArray(state.settings.opencodeRecentModels)
      ? state.settings.opencodeRecentModels
      : [];

    const matchesFilter = (o) => {
      const pref = String(o.value || "").split("/")[0] || "other";
      if (chip !== "all" && pref !== chip) return false;
      if (!q) return true;
      const nm = String(o.name || "").toLowerCase();
      const vl = String(o.value || "").toLowerCase();
      return nm.includes(q) || vl.includes(q);
    };

    const makeModelRow = (o) => {
      const row = document.createElement("div");
      row.className = "model-row";

      const selectBtn = document.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "model-select-btn";
      selectBtn.setAttribute("role", "menuitemradio");
      selectBtn.setAttribute("aria-checked", String(o.value === activeModelVal));
      selectBtn.dataset.value = o.value;

      const col = document.createElement("span");
      col.className = "menu-item-col";
      const t = document.createElement("span");
      t.className = "menu-item-title truncate";
      t.textContent = o.name || o.value;
      const d = document.createElement("span");
      d.className = "menu-item-desc model-row-sub truncate";
      d.textContent = o.value;
      col.append(t, d);
      selectBtn.appendChild(col);

      const isPinned = pinnedSet.has(o.value);
      const pinBtn = document.createElement("button");
      pinBtn.type = "button";
      pinBtn.className = `model-pin-btn${isPinned ? " is-pinned" : ""}`;
      pinBtn.dataset.keepPopover = "1";
      pinBtn.setAttribute("aria-pressed", String(isPinned));
      pinBtn.setAttribute("aria-label", `${isPinned ? "Unpin" : "Pin"} ${o.name || o.value}`);
      pinBtn.title = isPinned ? "Unpin favorite" : "Pin favorite";
      pinBtn.textContent = isPinned ? "★" : "☆";
      pinBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        togglePinnedOpenCodeModel(o.value);
        renderList();
      });

      row.append(selectBtn, pinBtn);
      return row;
    };

    const parts = [];
    const pinnedMatches = [];
    for (const pid of pinnedSet) {
      const opt = optionByValue.get(pid);
      if (opt && matchesFilter(opt)) pinnedMatches.push(opt);
    }
    if (pinnedMatches.length) {
      parts.push(makeGroupHdr("Pinned"));
      for (const o of pinnedMatches) parts.push(makeModelRow(o));
    }

    const recentMatches = [];
    if (!q && chip === "all") {
      for (const rid of recentList) {
        if (pinnedSet.has(rid)) continue;
        const opt = optionByValue.get(rid);
        if (opt) recentMatches.push(opt);
      }
      if (recentMatches.length) {
        if (parts.length) parts.push(document.createElement("hr"));
        parts.push(makeGroupHdr("Recent"));
        for (const o of recentMatches) parts.push(makeModelRow(o));
      }
    }

    const skipSet = new Set([
      ...pinnedMatches.map((o) => o.value),
      ...recentMatches.map((o) => o.value),
    ]);
    const restMatches = allOpts.filter((o) => !skipSet.has(o.value) && matchesFilter(o));
    const maxVisible = q ? 150 : 120;
    const shownRest = restMatches.slice(0, maxVisible);

    if (shownRest.length) {
      if (parts.length) parts.push(document.createElement("hr"));
      parts.push(makeGroupHdr(q ? `Matching (${restMatches.length})` : "Models"));
      for (const o of shownRest) parts.push(makeModelRow(o));
      if (restMatches.length > shownRest.length) {
        const more = document.createElement("div");
        more.className = "model-picker-hint";
        more.textContent = `Showing ${shownRest.length} of ${restMatches.length} — type to filter`;
        parts.push(more);
      }
    }

    if (!parts.length) {
      const none = document.createElement("div");
      none.className = "model-picker-empty";
      none.textContent = "No matching models";
      parts.push(none);
    }

    listEl.replaceChildren(...parts);
  };

  for (const key of chipsList) {
    const cBtn = document.createElement("button");
    cBtn.type = "button";
    cBtn.className = "model-chip-btn";
    cBtn.dataset.keepPopover = "1";
    cBtn.setAttribute("aria-pressed", String(state.openCodeProviderChip === key));
    const baseLbl = OPENCODE_CHIP_LABELS[key] || key;
    cBtn.textContent = key === "all" ? baseLbl : `${baseLbl} (${prefixCounts.get(key) || 0})`;
    cBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      state.openCodeProviderChip = key;
      for (const b of chipBtns) {
        b.setAttribute("aria-pressed", String(b === cBtn));
      }
      renderList();
    });
    chipBtns.push(cBtn);
    chipsWrap.appendChild(cBtn);
  }

  searchInp.addEventListener("input", () => {
    state.openCodeModelQuery = searchInp.value;
    renderList();
  });
  searchInp.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      listEl.querySelector(".model-select-btn")?.focus?.({ preventScroll: true });
    }
  });

  header.append(searchInp, chipsWrap);
  renderList();
  modelMenuContainer.replaceChildren(header, listEl);
  if (prevListTop > 0) listEl.scrollTop = prevListTop;
}

function syncOpenCodeComposerControls() {
  const opts = getOpenCodeConfigOptions();
  const vals = getOpenCodeActiveValues(opts);
  const modeOpt = getOpenCodeOptionByKind(opts, "mode") || {
    id: "mode",
    name: "Session Mode",
    options: [
      { value: "build", name: "Build" },
      { value: "plan", name: "Plan" },
    ],
  };
  const modelOpt = getOpenCodeOptionByKind(opts, "model");
  const effortOpt = getOpenCodeOptionByKind(opts, "effort");

  const curMode = modeOpt.options?.find((x) => x.value === vals.mode);
  modeTriggerLabel.textContent = curMode?.name || vals.mode || "Build";

  const modeGrp = document.createElement("div");
  modeGrp.setAttribute("role", "group");
  modeGrp.setAttribute("aria-label", "Session mode");
  for (const o of modeOpt.options || []) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(o.value === vals.mode));
    b.dataset.value = o.value;
    if (o.description) {
      const col = document.createElement("span");
      col.className = "menu-item-col";
      const t = document.createElement("span");
      t.className = "menu-item-title";
      t.textContent = o.name;
      const d = document.createElement("span");
      d.className = "menu-item-desc";
      d.textContent = o.description;
      col.append(t, d);
      b.appendChild(col);
    } else {
      b.textContent = o.name;
    }
    modeGrp.appendChild(b);
  }
  modeMenuContainer.replaceChildren(modeGrp);

  modelTriggerLabel.textContent = formatOpenCodeModelDisplay(vals.model, modelOpt);
  renderOpenCodeModelMenu(modelOpt, vals.model);

  const effortWrap = document.getElementById("effort-trigger")?.closest(".dropdown-wrap");
  const effortPopover = document.getElementById("effort-menu");
  const effOptions = Array.isArray(effortOpt?.options) ? effortOpt.options : [];
  if (!effOptions.length || effOptions.length <= 1) {
    if (effortWrap) effortWrap.hidden = true;
    try {
      if (effortPopover?.matches(":popover-open")) effortPopover.hidePopover();
    } catch {
      // Ignore
    }
    effortMenuGroup.replaceChildren();
  } else {
    if (effortWrap) effortWrap.hidden = false;
    const activeEffObj = effOptions.find((o) => o.value === vals.effort) || effOptions[0];
    const activeEffVal = activeEffObj?.value || vals.effort || "default";
    effortTriggerLabel.textContent = activeEffObj?.name || activeEffVal;
    const effGrp = document.createElement("div");
    effGrp.setAttribute("role", "group");
    effGrp.setAttribute("aria-label", "Reasoning effort");
    for (const o of effOptions) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(o.value === activeEffVal));
      b.dataset.value = o.value;
      b.textContent = o.name || o.value;
      effGrp.appendChild(b);
    }
    effortMenuGroup.replaceChildren(effGrp);
  }

  renderQueuedMessagesBar();
  syncSendButtonState();
}

function syncComposerControls() {
  syncDraftProjectControl();
  renderProviderDropdown();
  if (getActiveProvider() === "opencode") {
    const ocCatKey = getProviderCatalogKey("opencode");
    if (
      !getOpenCodeConfigOptions().length &&
      !state.providerCatalogErrors?.[ocCatKey] &&
      getOpenCodeAvailabilityForNode().available
    ) {
      ensureProviderCatalog("opencode");
    }
    syncOpenCodeComposerControls();
    return;
  }

  if (modelMenuContainer) {
    modelMenuContainer.setAttribute("focusgroup", "menu nomemory");
  }
  const opts = getEffectiveConfigOptions();
  const ms = getEffectiveModelState();
  const modeOpt = opts.find((o) => o.id === "mode") || FALLBACK_CONFIG_OPTIONS[2];
  const modelOpt = opts.find((o) => o.id === "model") || FALLBACK_CONFIG_OPTIONS[0];

  const activeUserMode = ms.userMode || state.settings.defaultMode || "default";
  const curMode = modeOpt.options?.find((x) => x.value === activeUserMode);
  modeTriggerLabel.textContent = curMode?.name || activeUserMode || "Default";
  const modeTriggerEl = document.getElementById("mode-trigger");
  if (modeTriggerEl) {
    modeTriggerEl.title = getAgyModeDescription(activeUserMode, curMode?.description || "");
  }

  renderModelNameWithBrand(modelTriggerLabel, formatModelShortName(ms.model, modelOpt), ms.model, {
    provider: "agy",
  });

  // Build Mode menu (showing userMode)
  const modeGrp = document.createElement("div");
  modeGrp.setAttribute("role", "group");
  modeGrp.setAttribute("aria-label", "Execution mode");
  for (const o of modeOpt.options || []) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(o.value === activeUserMode));
    b.dataset.value = o.value;
    const desc = getAgyModeDescription(o.value, o.description || "");
    if (desc) {
      const col = document.createElement("span");
      col.className = "menu-item-col";
      const t = document.createElement("span");
      t.className = "menu-item-title";
      t.textContent = o.name;
      const d = document.createElement("span");
      d.className = "menu-item-desc";
      d.textContent = desc;
      col.append(t, d);
      b.appendChild(col);
    } else {
      b.textContent = o.name;
    }
    modeGrp.appendChild(b);
  }
  modeMenuContainer.replaceChildren(modeGrp);

  // Build Model menu: Orchestrator (Neon, Carbon, Argon) | Gemini | Third Party
  const orchGrp = document.createElement("div");
  orchGrp.setAttribute("role", "group");
  orchGrp.setAttribute("aria-label", "Orchestrator");

  const gemGrp = document.createElement("div");
  gemGrp.setAttribute("role", "group");
  gemGrp.setAttribute("aria-label", "Gemini");
  const thirdGrp = document.createElement("div");
  thirdGrp.setAttribute("role", "group");
  thirdGrp.setAttribute("aria-label", "Third Party");

  for (const o of modelOpt.options || []) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitemradio");
    b.dataset.value = o.value;
    if (isNativePresetModel(o.value)) {
      b.setAttribute("aria-checked", String(ms.kind === "preset" && ms.model === o.value));
      renderModelNameWithBrand(b, o.name, o.value, { provider: "agy" });
      orchGrp.appendChild(b);
    } else if (String(o.value).startsWith("gemini")) {
      b.setAttribute("aria-checked", String(ms.kind === "single" && ms.model === o.value));
      renderModelNameWithBrand(b, o.name, o.value, { provider: "agy" });
      gemGrp.appendChild(b);
    } else {
      b.setAttribute("aria-checked", String(ms.kind === "single" && ms.model === o.value));
      renderModelNameWithBrand(b, o.name, o.value, { provider: "agy" });
      thirdGrp.appendChild(b);
    }
  }

  const makeGroupHdr = (label) => {
    const hdr = document.createElement("div");
    hdr.className = "menu-group-label";
    hdr.textContent = label;
    return hdr;
  };

  const menuParts = [];
  const pushMenuGroup = (label, grp) => {
    if (!grp.childNodes.length) return;
    if (menuParts.length) menuParts.push(document.createElement("hr"));
    menuParts.push(makeGroupHdr(label), grp);
  };
  pushMenuGroup("Orchestrator", orchGrp);
  pushMenuGroup("Gemini", gemGrp);
  pushMenuGroup("Third Party", thirdGrp);
  modelMenuContainer.replaceChildren(...menuParts);

  // Show Thinking level pill only when in single-model mode with multiple effort options
  const effortWrap = document.getElementById("effort-trigger")?.closest(".dropdown-wrap");
  const effortPopover = document.getElementById("effort-menu");
  const validEffs = ms.kind === "single" ? getValidEffortsForModel(ms.model) : [];
  if (ms.kind !== "single" || !validEffs.length) {
    if (effortWrap) effortWrap.hidden = true;
    try {
      if (effortPopover?.matches(":popover-open")) effortPopover.hidePopover();
    } catch {
      // Ignore
    }
    effortMenuGroup.replaceChildren();
  } else {
    if (effortWrap) effortWrap.hidden = false;
    const activeEff = clampEffortClient(ms.model, ms.effort);
    effortTriggerLabel.textContent = EFFORT_DISPLAY[activeEff] || activeEff || "High";
    const effGrp = document.createElement("div");
    effGrp.setAttribute("role", "group");
    effGrp.setAttribute("aria-label", "Thinking effort");
    for (const v of validEffs) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(v === activeEff));
      b.dataset.value = v;
      b.textContent = EFFORT_DISPLAY[v] || v;
      effGrp.appendChild(b);
    }
    effortMenuGroup.replaceChildren(effGrp);
  }

  renderQueuedMessagesBar();
  syncSendButtonState();
}

function hasComposerDraft() {
  return Boolean(getComposerMarkdown().trim() || state.attachments.length > 0);
}

function renderOfflineSpokeBanner() {
  if (!offlineSpokeBannerEl) return;
  if (state.draftNewChat || !state.activeSession || !isActiveNodeOffline()) {
    offlineSpokeBannerEl.hidden = true;
    offlineSpokeBannerEl.replaceChildren();
    return;
  }
  const label = getNodeLabel(getActiveNodeId());
  const dot = document.createElement("span");
  dot.className = "status-dot is-offline";
  dot.setAttribute("aria-hidden", "true");
  const text = document.createElement("span");
  text.textContent = `${label} is offline — viewing cached history. Sending reconnects automatically when ${label} is awake.`;
  offlineSpokeBannerEl.replaceChildren(dot, text);
  offlineSpokeBannerEl.hidden = false;
}

function syncSendButtonState() {
  const isOffline = Boolean(!state.draftNewChat && state.activeSession && isActiveNodeOffline());
  const isBusy = !isOffline && Boolean(state.activeSession?.busy);
  const canQueue = isBusy && hasComposerDraft();
  syncBusyStartedAt(state.activeSession, isBusy, state.activeSession?.busyStartedAt);
  renderOfflineSpokeBanner();
  if (promptInputEl) {
    promptInputEl.contentEditable = isOffline ? "false" : "true";
    promptInputEl.classList?.toggle?.("is-disabled", isOffline);
  }
  const attachBtn = document.getElementById("attach-trigger");
  if (attachBtn) attachBtn.disabled = isOffline;
  if (btnSendEl) {
    btnSendEl.disabled = isOffline;
    btnSendEl.classList.toggle("is-stop", isBusy && !canQueue);
    btnSendEl.classList.toggle("is-queue", canQueue);
    if (isOffline) {
      btnSendEl.setAttribute("aria-label", "Device offline");
      btnSendEl.title = `${getNodeLabel(getActiveNodeId())} is offline`;
      btnSendEl.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`;
    } else if (canQueue) {
      btnSendEl.setAttribute("aria-label", "Queue message");
      btnSendEl.title = "Queue message (runs after current turn)";
      btnSendEl.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`;
    } else if (isBusy) {
      btnSendEl.setAttribute("aria-label", "Cancel current turn");
      btnSendEl.title = "Cancel current turn";
      btnSendEl.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
    } else {
      btnSendEl.setAttribute("aria-label", "Send message");
      btnSendEl.title = "Send message";
      btnSendEl.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`;
    }
  }
  if (btnStopEl) {
    btnStopEl.hidden = !canQueue;
    btnStopEl.disabled = isOffline;
  }
  if (promptInputEl?.dataset) {
    const activeProv = getActiveProvider();
    promptInputEl.dataset.placeholder = isOffline
      ? `Offline — reconnects when ${getNodeLabel(getActiveNodeId())} is awake`
      : isBusy
        ? "Type a follow-up to queue... (Enter to queue)"
        : activeProv === "opencode"
          ? "Reply to OpenCode... (type / for commands)"
          : "Reply to Antigravity... (type / for commands)";
  }
  renderAcpStatus();
}

function buildProjectFilterOptions() {
  const byKey = new Map();
  for (const p of state.projects || []) {
    if (!p || !p.key) continue;
    byKey.set(p.key, {
      key: p.key,
      name: p.name || (p.key === "__unassigned__" ? "Unassigned" : p.key),
      cwd: p.cwd || "",
      workspacePaths: Array.isArray(p.workspacePaths) ? p.workspacePaths : p.cwd ? [p.cwd] : [],
      explicitLabel: true,
    });
  }
  const fallbackKeys = [];
  for (const s of state.sessions || []) {
    const info = getSessionProjectInfo(s);
    if (!byKey.has(info.key)) {
      byKey.set(info.key, {
        key: info.key,
        name: info.label || info.key,
        cwd: info.cwd,
        workspacePaths: info.workspacePaths,
        explicitLabel: info.explicitLabel,
      });
      if (!info.explicitLabel) fallbackKeys.push(info.key);
    }
  }
  if (fallbackKeys.length) {
    const fallbackLabels = deriveProjectFolderLabels(fallbackKeys);
    for (const k of fallbackKeys) {
      const entry = byKey.get(k);
      if (entry) entry.name = fallbackLabels.get(k) || entry.name;
    }
  }
  return [...byKey.values()];
}

function renderWorkspaceFilterMenu() {
  if (!workspaceMenuGroup) return;
  const frag = document.createDocumentFragment();
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.setAttribute("role", "menuitemradio");
  allBtn.setAttribute("aria-checked", String(state.workspaceFilter === "all"));
  allBtn.dataset.value = "all";
  allBtn.textContent = "All projects";
  frag.appendChild(allBtn);

  const options = buildProjectFilterOptions();
  if (options.length) {
    frag.appendChild(document.createElement("hr"));
    for (const p of options) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(state.workspaceFilter === p.key));
      b.dataset.value = p.key;
      b.textContent = p.name;
      frag.appendChild(b);
    }
  }
  workspaceMenuGroup.replaceChildren(frag);

  if (workspaceTriggerLabel) {
    const selected =
      state.workspaceFilter === "all"
        ? null
        : options.find((p) => p.key === state.workspaceFilter);
    workspaceTriggerLabel.textContent = selected ? selected.name : "All projects";
  }

  const datalist = document.getElementById("workspace-datalist");
  if (datalist) {
    datalist.replaceChildren(
      ...(state.workspaces || [])
        .filter((w) => w?.path && !isEphemeralTempPath(w.path))
        .map((w) => {
          const opt = document.createElement("option");
          opt.value = w.label;
          return opt;
        }),
    );
  }
  updateParentDirDatalist();
}

function updateParentDirDatalist(targetNodeId = "local") {
  const datalist = document.getElementById("parent-dir-datalist");
  if (!datalist) return;
  const defs = getNodeDefaults(targetNodeId);
  const seen = new Set([defs.defaultParentDir || "~/Projects", "~"]);
  for (const w of state.workspaces || []) {
    if (getSessionNodeId(w) !== targetNodeId) continue;
    if (w?.path && isEphemeralTempPath(w.path)) continue;
    const lbl = String(w?.label || w?.path || "").trim();
    const lastSep = Math.max(lbl.lastIndexOf("/"), lbl.lastIndexOf("\\"));
    if (lastSep > 0) {
      seen.add(lbl.slice(0, lastSep));
    }
  }
  datalist.replaceChildren(
    ...[...seen].map((dir) => {
      const opt = document.createElement("option");
      opt.value = dir;
      return opt;
    }),
  );
}

// Sidebar Project Folders, Rename & Archive
function normalizeProjectKey(rawCwd) {
  const s = String(rawCwd || "").trim();
  if (!s) return "__none__";
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

function getSessionProjectInfo(s) {
  const nodeId = getSessionNodeId(s);
  const nodeLabel = s?.nodeLabel || getNodeLabel(nodeId);
  const nodeOnline = nodeId === "local" ? true : (s?.nodeOnline ?? isNodeOnline(nodeId));
  if (s && typeof s.projectKey === "string" && s.projectKey) {
    const key = s.projectKey;
    const label = s.projectName || (key === "__unassigned__" ? "Unassigned" : key);
    const cwd = typeof s.projectCwd === "string" ? s.projectCwd : "";
    const workspacePaths = Array.isArray(s.projectWorkspacePaths)
      ? s.projectWorkspacePaths
      : cwd
        ? [cwd]
        : [];
    return {
      key,
      label,
      explicitLabel: true,
      projectId: s.projectId || "",
      cwd,
      workspacePaths,
      nodeId,
      nodeLabel,
      nodeOnline,
    };
  }
  const normKey = normalizeProjectKey(s?.cwd);
  const key = nodeId === "local" ? normKey : `node:${nodeId}:${normKey}`;
  const cwd = s?.cwd || "";
  return {
    key,
    label: null,
    explicitLabel: false,
    projectId: "",
    cwd,
    workspacePaths: cwd ? [cwd] : [],
    nodeId,
    nodeLabel,
    nodeOnline,
  };
}

function deriveProjectFolderLabels(projectKeys) {
  const labels = new Map();
  const baseCounts = new Map();
  const baseNames = new Map();

  for (const key of projectKeys) {
    if (key === "__none__") {
      baseNames.set(key, "Other workspaces");
      continue;
    }
    const contracted = contractPath(key);
    let base;
    if (contracted === "~") {
      base = "Home (~)";
    } else if (contracted === "~/Projects") {
      base = "Projects";
    } else {
      const parts = contracted.split("/").filter(Boolean);
      base = parts[parts.length - 1] || contracted;
    }
    baseNames.set(key, base);
    baseCounts.set(base, (baseCounts.get(base) || 0) + 1);
  }

  for (const key of projectKeys) {
    const base = baseNames.get(key) || key;
    if (key !== "__none__" && (baseCounts.get(base) || 0) > 1) {
      const parts = contractPath(key).split("/").filter(Boolean);
      labels.set(key, parts.length >= 2 ? `${parts[parts.length - 2]}/${parts[parts.length - 1]}` : contractPath(key));
    } else {
      labels.set(key, base);
    }
  }
  return labels;
}

function syncNewChatButtonState() {
  if (!btnNewChatEl) return;
  btnNewChatEl.setAttribute(
    "aria-current",
    String(Boolean(state.draftNewChat && !state.inUsage)),
  );
}

function syncActiveChatHeaderControls() {
  const sess = state.activeSession;
  const hasSess = Boolean(sess?.sessionId);
  const listItem = hasSess ? state.sessions.find((x) => x.sessionId === sess.sessionId) : null;
  const archived = Boolean(sess?.archived || listItem?.archived);
  if (btnRenameActiveChatEl) {
    btnRenameActiveChatEl.hidden = !hasSess;
  }
  if (btnArchiveActiveChatEl) {
    btnArchiveActiveChatEl.hidden = !hasSess || archived;
  }
  if (activeChatArchivedBadgeEl) {
    activeChatArchivedBadgeEl.hidden = !hasSess || !archived;
  }
  if (btnUnarchiveActiveChatEl) {
    btnUnarchiveActiveChatEl.hidden = !hasSess || !archived;
  }
}

async function updateChatMeta(sessionId, patch = {}) {
  if (!sessionId) return null;
  const res = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/meta`, {
    method: "PATCH",
    body: patch,
  });
  applyChatMetaEvent(sessionId, res?.meta || {}, {
    projectUpdated: Object.hasOwn(patch, "projectId"),
  });
  return res?.meta || null;
}

function applyChatMetaEvent(sessionId, meta, opts = {}) {
  if (!sessionId || !meta || typeof meta !== "object") return;
  const shouldRefreshProjects =
    Object.hasOwn(meta, "projectOverrideId") || Boolean(opts?.projectUpdated);
  const listItem = state.sessions.find((s) => s.sessionId === sessionId);
  if (listItem) {
    if (!listItem.acpTitle && listItem.title) listItem.acpTitle = listItem.title;
    listItem.title = meta.customTitle || listItem.acpTitle || listItem.title;
    listItem.hasCustomTitle = Boolean(meta.customTitle);
    listItem.archived = Boolean(meta.archived);
    listItem.archivedAt = meta.archivedAt || null;
  }
  if (shouldRefreshProjects) {
    scheduleRemoteInventoryRefresh(60);
  }
  const cached = state.loadedCache.get(sessionId);
  if (cached) {
    if (!cached.acpTitle && cached.title) cached.acpTitle = cached.title;
    cached.title = meta.customTitle || cached.acpTitle || cached.title;
    cached.hasCustomTitle = Boolean(meta.customTitle);
    cached.archived = Boolean(meta.archived);
    cached.archivedAt = meta.archivedAt || null;
  }
  if (state.activeChatId === sessionId && state.activeSession) {
    if (!state.activeSession.acpTitle && state.activeSession.title) {
      state.activeSession.acpTitle = state.activeSession.title;
    }
    state.activeSession.title = meta.customTitle || state.activeSession.acpTitle || state.activeSession.title;
    state.activeSession.hasCustomTitle = Boolean(meta.customTitle);
    state.activeSession.archived = Boolean(meta.archived);
    state.activeSession.archivedAt = meta.archivedAt || null;
    activeChatTitleEl.textContent = state.activeSession.title || "Conversation";
    syncActiveChatHeaderControls();
  }
  if (!state.animatingArchiveIds.has(sessionId)) {
    renderChatList();
  }
}

function openRenameChatDialog(session) {
  const s =
    session ||
    state.sessions.find((x) => x.sessionId === state.activeChatId) ||
    state.activeSession;
  if (!s?.sessionId) return;
  const dlg = document.getElementById("rename-chat-dialog");
  const form = document.getElementById("rename-chat-form");
  const inp = document.getElementById("rename-chat-input");
  const resetBtn = document.getElementById("btn-rename-chat-reset");
  if (!dlg || !form || !inp) return;

  inp.value = s.title || "";
  if (resetBtn) {
    resetBtn.hidden = !s.hasCustomTitle;
    resetBtn.onclick = async () => {
      try {
        await updateChatMeta(s.sessionId, { title: "" });
        dlg.close();
        showToast("Restored automatic title");
      } catch (err) {
        showToast(err.message);
      }
    };
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const nextTitle = inp.value.trim();
    if (!nextTitle) return;
    try {
      await updateChatMeta(s.sessionId, { title: nextTitle });
      dlg.close();
      showToast("Conversation renamed");
    } catch (err) {
      showToast(err.message);
    }
  };
  dlg.showModal();
  inp.focus();
  inp.select?.();
}

function positionFixedContextPopover(popover, anchorRect, { alignEnd = false } = {}) {
  if (!popover || !anchorRect) return;
  const pw = popover.offsetWidth || 180;
  const ph = popover.offsetHeight || 88;
  let top = anchorRect.bottom + 4;
  if (top + ph > window.innerHeight - 8) {
    top = Math.max(8, anchorRect.top - ph - 4);
  }
  let left = alignEnd ? (anchorRect.right ?? anchorRect.left) - pw : anchorRect.left;
  if (!alignEnd && left + pw > window.innerWidth - 8) {
    left = Math.max(8, (anchorRect.right ?? anchorRect.left) - pw);
  }
  left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
  popover.style.top = `${Math.round(top)}px`;
  popover.style.left = `${Math.round(left)}px`;
}

function openChatContextMenu(session, triggerBtn = null, pointerEvent = null) {
  if (!chatItemMenuEl || !session?.sessionId) return;
  state.activeChatMenuSessionId = session.sessionId;
  const isArchived = Boolean(session.archived);
  if (chatMenuArchiveLabelEl) {
    chatMenuArchiveLabelEl.textContent = isArchived ? "Restore" : "Archive";
  } else if (chatMenuArchiveEl) {
    chatMenuArchiveEl.textContent = isArchived ? "Restore" : "Archive";
  }
  if (chatMenuArchiveIconEl) chatMenuArchiveIconEl.hidden = isArchived;
  if (chatMenuRestoreIconEl) chatMenuRestoreIconEl.hidden = !isArchived;
  if (chatMenuDeleteEl) {
    chatMenuDeleteEl.hidden = session.isStitched
      ? !session.canDelete
      : (session.provider || "agy") !== "opencode";
  }
  if (triggerBtn) {
    triggerBtn.setAttribute("aria-expanded", "true");
  }

  let anchorEl = triggerBtn;
  let fallbackRect;
  if (!triggerBtn && pointerEvent && chatContextAnchorEl) {
    const x = Math.round(pointerEvent.clientX || 0);
    const y = Math.round(pointerEvent.clientY || 0);
    chatContextAnchorEl.style.left = `${x}px`;
    chatContextAnchorEl.style.top = `${y}px`;
    anchorEl = chatContextAnchorEl;
    fallbackRect = { top: y, bottom: y, left: x, right: x };
  } else if (triggerBtn) {
    fallbackRect = triggerBtn.getBoundingClientRect();
  }

  try {
    if (chatItemMenuEl.matches(":popover-open")) {
      chatItemMenuEl.hidePopover();
    }
    chatItemMenuEl.showPopover(anchorEl ? { source: anchorEl } : undefined);
  } catch {
    // Popover fallback in headless DOM / older browsers
  }

  if (!supportsAnchor && fallbackRect) {
    positionFixedContextPopover(chatItemMenuEl, fallbackRect);
  }
  if (!triggerBtn) {
    chatMenuRenameEl?.focus({ preventScroll: true });
  }
}

if (chatItemMenuEl) {
  chatItemMenuEl.addEventListener("toggle", (e) => {
    if (e.newState !== "open") {
      document.querySelectorAll('.chat-item-more-btn[aria-expanded="true"]').forEach((b) => {
        b.setAttribute("aria-expanded", "false");
      });
    }
  });
}

chatMenuRenameEl?.addEventListener("click", () => {
  const sid = state.activeChatMenuSessionId;
  try {
    chatItemMenuEl?.hidePopover();
  } catch {}
  const target = state.sessions.find((x) => x.sessionId === sid);
  if (target) openRenameChatDialog(target);
});

chatMenuForkEl?.addEventListener("click", async () => {
  const sid = state.activeChatMenuSessionId;
  try {
    chatItemMenuEl?.hidePopover();
  } catch {}
  const target = state.sessions.find((x) => x.sessionId === sid);
  if (target) await forkConversation(target);
});

function normalizeCandidatePathKey(rawPath) {
  const s = String(rawPath || "").trim().replace(/[\\/]+$/, "");
  if (!s) return "";
  return /^[A-Za-z]:/.test(s) ? s.toLowerCase() : s;
}

function isExcludedCandidateProject({
  id = "",
  externalId = "",
  key = "",
  name = "",
  cwd = "",
  isTemp = false,
  hidden = false,
  exists = true,
} = {}) {
  if (hidden || isTemp || exists === false) return true;
  const tokens = [id, externalId, key, name].map((v) => String(v || "").trim().toLowerCase());
  if (
    tokens.some(
      (t) =>
        t === "outside-of-project" ||
        t === "default-cli-project" ||
        t === "__unassigned__",
    )
  ) {
    return true;
  }
  const normPath = String(cwd || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  if (normPath.endsWith("/outside-of-project") || normPath.endsWith("/default-cli-project")) {
    return true;
  }
  return false;
}

function buildProjectCandidatesForNode(targetNodeId = "local", excludeIds = new Set()) {
  const out = [];
  const seen = new Set();
  const seenPaths = new Set();
  for (const p of state.projects || []) {
    if (!p || isExcludedCandidateProject(p)) continue;
    const nid = getSessionNodeId(p);
    if (nid !== targetNodeId) continue;
    if (!p.id && p.cwdExists === false) continue;
    const val = p.id || p.key;
    const cwd = p.cwd || p.workspacePaths?.[0] || "";
    const pathKey = normalizeCandidatePathKey(cwd);
    if (
      !val ||
      excludeIds.has(val) ||
      excludeIds.has(p.key) ||
      seen.has(val) ||
      (pathKey && seenPaths.has(pathKey))
    ) {
      continue;
    }
    seen.add(val);
    if (pathKey) seenPaths.add(pathKey);
    out.push({
      id: p.id || "",
      key: p.key || "",
      value: p.id || `key:${p.key}`,
      name: p.name || p.key,
      cwd,
      nodeId: nid,
    });
  }
  const { sortedFolders } = getFilteredSortedSidebarData();
  for (const f of sortedFolders) {
    if (!f) continue;
    const cwd = f.cwd || f.workspacePaths?.[0] || "";
    if (
      isExcludedCandidateProject({
        id: f.projectId || "",
        key: f.key || "",
        name: f.label || "",
        cwd,
      })
    ) {
      continue;
    }
    const nid = f.nodeId || "local";
    if (nid !== targetNodeId) continue;
    const matchingProj = (state.projects || []).find(
      (p) =>
        getSessionNodeId(p) === nid &&
        ((f.projectId && p.id === f.projectId) || p.key === f.key),
    );
    const resolvedId = matchingProj?.id || f.projectId || "";
    if (!resolvedId && (!cwd || matchingProj?.cwdExists === false)) continue;
    const val = resolvedId || `cwd:${cwd || f.key}`;
    const pathKey = normalizeCandidatePathKey(cwd);
    if (
      excludeIds.has(f.key) ||
      (resolvedId && excludeIds.has(resolvedId)) ||
      seen.has(val) ||
      (resolvedId && seen.has(resolvedId)) ||
      (pathKey && seenPaths.has(pathKey))
    ) {
      continue;
    }
    if (resolvedId && out.some((x) => x.id === resolvedId || x.key === f.key)) continue;
    seen.add(val);
    if (pathKey) seenPaths.add(pathKey);
    out.push({
      id: resolvedId,
      key: f.key,
      value: val,
      name: f.label || f.key,
      cwd,
      nodeId: nid,
    });
  }
  return out;
}

function createSearchableProjectPicker({
  searchEl,
  listEl,
  items = [],
  initialValue = "",
  emptyText = "No matching projects.",
  onSelect = null,
  onCommit = null,
}) {
  let selectedValue = initialValue || items[0]?.value || "";
  if (selectedValue && !items.some((x) => x.value === selectedValue)) {
    selectedValue = items[0]?.value || "";
  }

  const getVisible = () => {
    const q = String(searchEl?.value || "").trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        String(item.name || "").toLowerCase().includes(q) ||
        String(item.pathText || "").toLowerCase().includes(q) ||
        String(item.rawCwd || "").toLowerCase().includes(q),
    );
  };

  const renderList = () => {
    if (!listEl) return;
    const visible = getVisible();
    if (!visible.some((x) => x.value === selectedValue)) {
      selectedValue = visible[0]?.value || "";
      onSelect?.(selectedValue);
    }
    const frag = document.createDocumentFragment();
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "project-picker-empty";
      empty.textContent = emptyText;
      frag.appendChild(empty);
      listEl.replaceChildren(frag);
      return;
    }
    for (const item of visible) {
      const isSelected = item.value === selectedValue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `dialog-list-btn${isSelected ? " is-selected" : ""}`;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(isSelected));
      btn.dataset.value = item.value;

      const main = document.createElement("div");
      main.className = "project-picker-item-main";
      const nameEl = document.createElement("span");
      nameEl.className = "project-picker-item-name";
      nameEl.textContent = item.name;
      main.appendChild(nameEl);
      if (item.pathText) {
        const pathEl = document.createElement("span");
        pathEl.className = "project-picker-item-path";
        pathEl.textContent = item.pathText;
        pathEl.title = item.rawCwd || item.pathText;
        main.appendChild(pathEl);
      }
      btn.appendChild(main);
      btn.addEventListener("click", () => {
        selectedValue = item.value;
        onSelect?.(selectedValue);
        renderList();
      });
      btn.addEventListener("dblclick", () => {
        selectedValue = item.value;
        onSelect?.(selectedValue);
        onCommit?.(selectedValue);
      });
      frag.appendChild(btn);
    }
    listEl.replaceChildren(frag);
  };

  if (searchEl) {
    searchEl.value = "";
    searchEl.oninput = () => renderList();
    searchEl.onkeydown = (e) => {
      const visible = getVisible();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!visible.length) return;
        e.preventDefault();
        const idx = visible.findIndex((x) => x.value === selectedValue);
        const delta = e.key === "ArrowDown" ? 1 : -1;
        const nextIdx =
          idx < 0 ? 0 : (idx + delta + visible.length) % visible.length;
        selectedValue = visible[nextIdx].value;
        onSelect?.(selectedValue);
        renderList();
        const activeBtn = listEl?.querySelector?.('[aria-selected="true"]');
        activeBtn?.scrollIntoView?.({ block: "nearest" });
      } else if (e.key === "Enter" && selectedValue) {
        e.preventDefault();
        onCommit?.(selectedValue);
      }
    };
  }

  renderList();
  return {
    getValue: () => selectedValue,
    refresh: renderList,
  };
}

async function resolveOrRegisterProjectId(candidate, fallbackFolder = null) {
  if (!candidate && !fallbackFolder) {
    throw new Error("Choose a valid target project.");
  }
  if (candidate?.id) return candidate.id;
  const targetNodeId = candidate?.nodeId || fallbackFolder?.nodeId || "local";
  const cwd = candidate?.cwd || fallbackFolder?.cwd || fallbackFolder?.workspacePaths?.[0] || "";
  const name = String(candidate?.name || fallbackFolder?.label || "").trim();
  const rawKey = String(candidate?.key || "").trim();
  const nodePrefix = `node:${targetNodeId}:`;
  let cleanKey = rawKey.startsWith(nodePrefix) ? rawKey.slice(nodePrefix.length) : rawKey;
  if (cleanKey.startsWith("id:")) cleanKey = cleanKey.slice(3);
  try {
    const listed = await apiFetch(`/api/projects?nodeId=${encodeURIComponent(targetNodeId)}`);
    const found = (listed?.projects || []).find(
      (p) =>
        (rawKey && (p.id === rawKey || p.externalId === rawKey)) ||
        (cleanKey && (p.id === cleanKey || p.externalId === cleanKey)) ||
        (cwd && (p.primaryCwd === cwd || (p.workspacePaths || []).includes(cwd))) ||
        (!cwd &&
          !p.primaryCwd &&
          !(p.workspacePaths?.length) &&
          name &&
          String(p.name || "").toLowerCase() === name.toLowerCase()),
    );
    if (found?.id) return found.id;
    if (cwd) {
      const reg = await apiFetch("/api/projects", {
        method: "POST",
        body: {
          mode: "existing",
          path: cwd,
          name,
          nodeId: targetNodeId,
        },
      });
      if (reg?.project?.id) return reg.project.id;
    } else if (name) {
      const reg = await apiFetch("/api/projects", {
        method: "POST",
        body: {
          mode: "folderless",
          name,
          nodeId: targetNodeId,
        },
      });
      if (reg?.project?.id) return reg.project.id;
    }
  } catch (err) {
    if (isMissingRoute404(err)) {
      throw new Error("Restart agyremote.service to enable v0.4.1 project management.");
    }
    throw err;
  }
  throw new Error("Choose a valid target project.");
}

async function openMoveChatProjectDialog(session) {
  const dlg = document.getElementById("move-chat-project-dialog");
  const form = document.getElementById("move-chat-project-form");
  const searchEl = document.getElementById("move-chat-project-search");
  const listEl = document.getElementById("move-chat-project-list");
  const errEl = document.getElementById("move-chat-project-error");
  if (!dlg || !form || !listEl || !session?.sessionId) return;

  if (errEl) {
    errEl.hidden = true;
    errEl.textContent = "";
  }
  const targetNodeId = getSessionNodeId(session);
  const candidates = buildProjectCandidatesForNode(targetNodeId);
  const curMatch = candidates.find(
    (c) => (session.projectId && c.id === session.projectId) || (session.projectKey && c.key === session.projectKey),
  );
  const pickerItems = [
    {
      value: "__auto__",
      name: "Default (from folder path)",
      pathText: "Use project detected from the chat's folder",
      rawCwd: "",
    },
    ...candidates.map((c) => ({
      value: c.value,
      name: c.name,
      pathText: c.cwd ? contractPath(c.cwd, targetNodeId) : "No folder",
      rawCwd: c.cwd || "",
    })),
  ];

  let submitting = false;
  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = false;

  const submitMove = async (pickedValue) => {
    if (!pickedValue || submitting) return;
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = "";
    }
    submitting = true;
    if (submitBtn) submitBtn.disabled = true;
    try {
      let nextProjectId = null;
      if (pickedValue !== "__auto__") {
        const picked = candidates.find((c) => c.value === pickedValue);
        if (!picked) {
          throw new Error("Choose a valid target project.");
        }
        nextProjectId = await resolveOrRegisterProjectId(picked);
      }
      await apiFetch(`/api/sessions/${encodeURIComponent(session.sessionId)}/meta`, {
        method: "PATCH",
        body: { projectId: nextProjectId, nodeId: targetNodeId },
      });
      dlg.close();
      await refreshRemoteInventoryState();
      showToast(nextProjectId ? "Moved chat to project" : "Restored default project grouping");
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || "Failed to move chat";
        errEl.hidden = false;
      } else {
        showToast(err?.message || "Failed to move chat");
      }
    } finally {
      submitting = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  };

  const picker = createSearchableProjectPicker({
    searchEl,
    listEl,
    items: pickerItems,
    initialValue: curMatch ? curMatch.value : "__auto__",
    emptyText: "No matching projects on this device.",
    onCommit: (val) => void submitMove(val),
  });

  form.onsubmit = async (e) => {
    e.preventDefault();
    await submitMove(picker.getValue());
  };
  dlg.showModal?.();
  searchEl?.focus?.();
}

chatMenuMoveProjectEl?.addEventListener("click", () => {
  const sid = state.activeChatMenuSessionId;
  try {
    chatItemMenuEl?.hidePopover();
  } catch {}
  const target = state.sessions.find((x) => x.sessionId === sid);
  if (target) void openMoveChatProjectDialog(target);
});

function openProjectContextMenu(folder, triggerBtn = null, pointerEvent = null) {
  if (!projectItemMenuEl || !folder?.key) return;
  state.activeProjectMenuTarget = folder;
  if (triggerBtn) triggerBtn.setAttribute("aria-expanded", "true");
  const anchorEl = triggerBtn || chatContextAnchorEl;
  const fallbackRect = triggerBtn ? triggerBtn.getBoundingClientRect() : null;
  try {
    if (projectItemMenuEl.matches(":popover-open")) {
      projectItemMenuEl.hidePopover();
    }
    projectItemMenuEl.showPopover(anchorEl ? { source: anchorEl } : undefined);
  } catch {
    // Popover fallback in headless DOM
  }
  if (!supportsAnchor && fallbackRect) {
    positionFixedContextPopover(projectItemMenuEl, fallbackRect);
  }
}

if (projectItemMenuEl) {
  projectItemMenuEl.addEventListener("toggle", (e) => {
    if (e.newState !== "open") {
      document.querySelectorAll('.project-folder-menu-btn[aria-expanded="true"]').forEach((b) => {
        b.setAttribute("aria-expanded", "false");
      });
    }
  });
}

projectMenuRenameEl?.addEventListener("click", async () => {
  const folder = state.activeProjectMenuTarget;
  try {
    projectItemMenuEl?.hidePopover();
  } catch {}
  if (!folder) return;
  const dlg = document.getElementById("rename-project-dialog");
  const form = document.getElementById("rename-project-form");
  const inp = document.getElementById("rename-project-input");
  const errEl = document.getElementById("rename-project-error");
  if (!dlg || !form || !inp) return;
  if (errEl) {
    errEl.hidden = true;
    errEl.textContent = "";
  }
  inp.value = folder.label || "";
  form.onsubmit = async (e) => {
    e.preventDefault();
    const nextName = inp.value.trim();
    if (!nextName) return;
    try {
      const id = await resolveOrRegisterProjectId({ id: folder.projectId, key: folder.key, cwd: folder.cwd, name: folder.label, nodeId: folder.nodeId }, folder);
      await apiFetch(`/api/projects/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { name: nextName },
      });
      dlg.close();
      await refreshRemoteInventoryState();
      showToast(`Renamed project to "${nextName}"`);
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || "Failed to rename project";
        errEl.hidden = false;
      }
    }
  };
  dlg.showModal?.();
  inp.focus?.();
  inp.select?.();
});

projectMenuMergeEl?.addEventListener("click", async () => {
  const folder = state.activeProjectMenuTarget;
  try {
    projectItemMenuEl?.hidePopover();
  } catch {}
  if (!folder) return;
  const dlg = document.getElementById("merge-project-dialog");
  const form = document.getElementById("merge-project-form");
  const descEl = document.getElementById("merge-project-desc");
  const searchEl = document.getElementById("merge-project-search");
  const listEl = document.getElementById("merge-project-list");
  const nameInp = document.getElementById("merge-project-name");
  const errEl = document.getElementById("merge-project-error");
  if (!dlg || !form || !listEl) return;
  if (errEl) {
    errEl.hidden = true;
    errEl.textContent = "";
  }
  if (descEl) {
    descEl.textContent = `Move all active chats and historical Usage rows from "${folder.label}" into another project on the same device.`;
  }
  if (nameInp) nameInp.value = "";
  const srcNodeId = folder.nodeId || "local";
  const excludeSet = new Set([folder.projectId, folder.key].filter(Boolean));
  const targets = buildProjectCandidatesForNode(srcNodeId, excludeSet);
  const pickerItems = targets.map((t) => ({
    value: t.value,
    name: t.name,
    pathText: t.cwd ? contractPath(t.cwd, srcNodeId) : "No folder",
    rawCwd: t.cwd || "",
  }));

  if (!targets.length && errEl) {
    errEl.textContent = "No other active project on this device is available to merge into.";
    errEl.hidden = false;
  }

  const submitMerge = async (targetValue) => {
    if (!targetValue) return;
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = "";
    }
    try {
      const sourceId = await resolveOrRegisterProjectId({ id: folder.projectId, key: folder.key, cwd: folder.cwd, name: folder.label, nodeId: srcNodeId }, folder);
      const pickedTarget = targets.find((t) => t.value === targetValue);
      const targetId = await resolveOrRegisterProjectId(pickedTarget);
      const targetName = nameInp?.value?.trim() || null;
      await apiFetch("/api/projects/merge", {
        method: "POST",
        body: { sourceIds: [sourceId], targetId, ...(targetName ? { targetName } : {}), nodeId: srcNodeId },
      });
      dlg.close();
      await refreshRemoteInventoryState();
      showToast(`Merged "${folder.label}" into "${targetName || pickedTarget?.name || targetId}"`);
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || "Failed to merge projects";
        errEl.hidden = false;
      }
    }
  };

  const picker = createSearchableProjectPicker({
    searchEl,
    listEl,
    items: pickerItems,
    initialValue: pickerItems[0]?.value || "",
    emptyText: targets.length ? "No matching projects on this device." : "No other active project on this device is available to merge into.",
    onCommit: (val) => void submitMerge(val),
  });

  form.onsubmit = async (e) => {
    e.preventDefault();
    await submitMerge(picker.getValue());
  };
  dlg.showModal?.();
  searchEl?.focus?.();
});

projectMenuRemoveEl?.addEventListener("click", () => {
  const folder = state.activeProjectMenuTarget;
  try {
    projectItemMenuEl?.hidePopover();
  } catch {}
  if (!folder) return;
  const dlg = document.getElementById("remove-project-dialog");
  const form = document.getElementById("remove-project-form");
  const descEl = document.getElementById("remove-project-desc");
  const archEl = document.getElementById("remove-project-archive-chats");
  const cleanEl = document.getElementById("remove-project-clean-convs");
  const errEl = document.getElementById("remove-project-error");
  if (!dlg || !form) return;
  if (descEl) {
    descEl.textContent = `Hide "${folder.label}" from your Sidebar and optionally archive or clean its conversations.`;
  }
  if (archEl) archEl.checked = true;
  if (cleanEl) cleanEl.checked = false;
  if (errEl) {
    errEl.hidden = true;
    errEl.textContent = "";
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const id = await resolveOrRegisterProjectId({ id: folder.projectId, key: folder.key, cwd: folder.cwd, name: folder.label, nodeId: folder.nodeId }, folder);
      const archiveChats = archEl ? Boolean(archEl.checked) : true;
      const cleanConversations = cleanEl ? Boolean(cleanEl.checked) : false;
      const res = await apiFetch(`/api/projects/${encodeURIComponent(id)}`, {
        method: "DELETE",
        body: { archiveChats, cleanConversations },
      });
      if (state.workspaceFilter === folder.key) state.workspaceFilter = "all";
      dlg.close();
      await refreshRemoteInventoryState();
      const cleanedCount = (res?.cleanup?.deletedAgy?.length || 0) + (res?.cleanup?.deletedOpencode?.length || 0);
      showToast(
        cleanedCount > 0
          ? `Removed "${folder.label}" & cleaned ${cleanedCount} conversation(s); usage history kept`
          : `Removed "${folder.label}"; token usage history kept`,
      );
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || "Failed to remove project";
        errEl.hidden = false;
      }
    }
  };
  dlg.showModal?.();
});

function animateArchiveChatRow(sessionId) {
  const noop = { promise: Promise.resolve(false), cancel: () => {} };
  if (!sessionId || prefersReducedMotion() || !chatListEl) return noop;
  const rows = Array.from(chatListEl.querySelectorAll(".chat-item-wrap"));
  const rowEl = rows.find((el) => el.dataset?.sessionId === sessionId);
  if (!rowEl || typeof rowEl.animate !== "function") return noop;

  const folderEl = typeof rowEl.closest === "function" ? rowEl.closest(".project-folder") : null;
  const folderRows = folderEl ? folderEl.querySelectorAll(".chat-item-wrap") : null;
  const targetEl = folderEl && folderRows?.length === 1 ? folderEl : rowEl;
  const startH = targetEl.offsetHeight || targetEl.scrollHeight || 0;
  if (startH <= 1 || typeof targetEl.animate !== "function") return noop;

  const cs = typeof window.getComputedStyle === "function" ? window.getComputedStyle(targetEl) : null;
  const origOverflow = targetEl.style.overflow;
  const origPointer = targetEl.style.pointerEvents;
  targetEl.style.overflow = "hidden";
  targetEl.style.pointerEvents = "none";

  const anim = targetEl.animate(
    [
      {
        height: `${startH}px`,
        marginTop: cs?.marginTop || "0px",
        marginBottom: cs?.marginBottom || "0px",
        paddingTop: cs?.paddingTop || "0px",
        paddingBottom: cs?.paddingBottom || "0px",
        opacity: 1,
        transform: "translateY(0)",
      },
      {
        height: "0px",
        marginTop: "0px",
        marginBottom: "0px",
        paddingTop: "0px",
        paddingBottom: "0px",
        opacity: 0,
        transform: "translateY(-4px)",
      },
    ],
    { duration: 190, easing: "cubic-bezier(0.2, 0, 0, 1)", fill: "forwards" },
  );

  let settled = false;
  const cleanupStyles = () => {
    targetEl.style.overflow = origOverflow;
    targetEl.style.pointerEvents = origPointer;
  };
  const promise = new Promise((resolve) => {
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    anim.onfinish = () => finish(true);
    anim.oncancel = () => {
      cleanupStyles();
      finish(false);
    };
    if (anim.finished && typeof anim.finished.then === "function") {
      anim.finished.then(
        () => finish(true),
        () => {
          cleanupStyles();
          finish(false);
        },
      );
    } else {
      window.setTimeout(() => finish(true), 210);
    }
  });

  return {
    promise,
    cancel() {
      try {
        anim.cancel();
      } catch {
        // ignore cancel failures
      }
      cleanupStyles();
    },
  };
}

async function toggleArchiveSession(target, triggerBtn = null) {
  if (!target?.sessionId) return;
  const nextArchived = !Boolean(target.archived);
  if (triggerBtn) triggerBtn.disabled = true;
  state.animatingArchiveIds.add(target.sessionId);
  const animHandle = animateArchiveChatRow(target.sessionId);
  try {
    await Promise.all([
      updateChatMeta(target.sessionId, { archived: nextArchived }),
      animHandle.promise,
    ]);
    triggerHaptic(nextArchived ? "reject" : "confirm", { bypassCooldown: true });
    showToast(nextArchived ? "Conversation archived" : "Conversation restored");
  } catch (err) {
    animHandle.cancel();
    triggerHaptic("reject", { bypassCooldown: true });
    showToast(err.message);
  } finally {
    state.animatingArchiveIds.delete(target.sessionId);
    renderChatList();
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

function removeDeletedSessionFromState(sessionId) {
  if (!sessionId) return;
  clearStoredChatIdIfMatches(sessionId);
  clearComposerDraftForKey(sessionId);
  clearScrollPositionForSession(sessionId);
  cancelScheduledSessionPrefetch(sessionId);
  state.prefetchInFlight.delete(sessionId);
  state.reconcileInFlight.delete(sessionId);
  clearEnvCacheForSession(sessionId);
  state.sessions = state.sessions.filter((s) => s.sessionId !== sessionId);
  state.loadedCache.delete(sessionId);
  state.unreadChats.delete(sessionId);
  if (state.activeChatId === sessionId) {
    state.activeChatId = null;
    state.activeSession = null;
    state.draftNewChat = false;
    clearComposer();
    state.attachments = [];
    renderAttachmentChips();
    const next = state.sessions.find((s) => !s.archived) || state.sessions[0] || null;
    if (next) {
      selectSession(next.sessionId, next.cwd);
    } else {
      openNewChatDraft();
    }
  } else {
    renderWorkspaceFilterMenu();
    renderChatList();
  }
}

chatMenuArchiveEl?.addEventListener("click", async () => {
  const sid = state.activeChatMenuSessionId;
  try {
    chatItemMenuEl?.hidePopover();
  } catch {}
  const target = state.sessions.find((x) => x.sessionId === sid);
  if (target) await toggleArchiveSession(target);
});

chatMenuDeleteEl?.addEventListener("click", async () => {
  const sid = state.activeChatMenuSessionId;
  try {
    chatItemMenuEl?.hidePopover();
  } catch {}
  const target = state.sessions.find((x) => x.sessionId === sid);
  const cannotDelete = !target || (target.isStitched ? !target.canDelete : (target.provider || "agy") !== "opencode");
  if (cannotDelete) return;
  const titleLabel = target.title || "Untitled conversation";
  if (typeof window.confirm === "function" && !window.confirm(`Delete "${titleLabel}" permanently?`)) {
    return;
  }
  try {
    const delNodeId = getSessionNodeId(target);
    await apiFetch(
      appendNodeIdQuery(`/api/sessions/${encodeURIComponent(sid)}?provider=opencode`, delNodeId),
      {
        method: "DELETE",
      },
    );
    triggerHaptic("reject", { bypassCooldown: true });
    removeDeletedSessionFromState(sid);
    showToast("Conversation deleted");
  } catch (err) {
    triggerHaptic("reject", { bypassCooldown: true });
    showToast(err.message);
  }
});

for (const [btn, provVal] of [
  [filterProviderAllEl, "all"],
  [filterProviderAgyEl, "agy"],
  [filterProviderOpencodeEl, "opencode"],
]) {
  btn?.addEventListener("click", () => {
    if (btn.disabled) return;
    if (state.providerFilter === provVal) return;
    triggerHaptic("tick");
    state.providerFilter = provVal;
    syncProviderFilterUI();
    renderChatList();
  });
}

btnRenameActiveChatEl?.addEventListener("click", () => {
  openRenameChatDialog();
});

btnArchiveActiveChatEl?.addEventListener("click", async () => {
  const target =
    state.sessions.find((x) => x.sessionId === state.activeChatId) || state.activeSession;
  if (target) await toggleArchiveSession(target, btnArchiveActiveChatEl);
});

btnUnarchiveActiveChatEl?.addEventListener("click", async () => {
  if (!state.activeChatId) return;
  const sid = state.activeChatId;
  btnUnarchiveActiveChatEl.disabled = true;
  state.animatingArchiveIds.add(sid);
  const animHandle = animateArchiveChatRow(sid);
  try {
    await Promise.all([
      updateChatMeta(sid, { archived: false }),
      animHandle.promise,
    ]);
    triggerHaptic("confirm", { bypassCooldown: true });
    showToast("Conversation restored");
  } catch (err) {
    animHandle.cancel();
    triggerHaptic("reject", { bypassCooldown: true });
    showToast(err.message);
  } finally {
    state.animatingArchiveIds.delete(sid);
    renderChatList();
    btnUnarchiveActiveChatEl.disabled = false;
  }
});

function buildSidebarChatRow(s, { showProjectHint = false } = {}) {
  const isSelectedChat = s.sessionId === state.activeChatId && !state.inUsage;
  const sNodeId = getSessionNodeId(s);
  const sNodeOnline = sNodeId === "local" ? true : (s.nodeOnline ?? isNodeOnline(sNodeId));
  const wrap = document.createElement("div");
  wrap.className = "chat-item-wrap";
  wrap.dataset.sessionId = s.sessionId;
  if (!sNodeOnline) wrap.classList.add("is-offline-node");
  wrap.setAttribute("aria-current", String(isSelectedChat));

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "chat-item";
  btn.setAttribute("aria-current", String(isSelectedChat));

  const main = document.createElement("div");
  main.className = "chat-item-main";

  const row = document.createElement("div");
  row.className = "chat-item-row";

  const title = document.createElement("span");
  title.className = "chat-item-title truncate";
  title.textContent = s.title || "Untitled conversation";
  row.appendChild(title);

  if ((s.provider || "agy") === "opencode") {
    const provTag = document.createElement("span");
    provTag.className = "chat-provider-tag";
    provTag.textContent = "opencode";
    row.appendChild(provTag);
  }

  const sub = document.createElement("div");
  sub.className = "chat-item-sub";
  if (showProjectHint) {
    const cwdSpan = document.createElement("span");
    cwdSpan.className = "truncate";
    cwdSpan.textContent =
      getSessionProjectInfo(s).label || contractPath(s.cwd).replace(/^~\/Projects\//, "");
    const timeSpan = document.createElement("span");
    timeSpan.textContent = `· ${formatRelativeTime(s.updatedAt)}`;
    sub.append(cwdSpan, timeSpan);
  } else {
    const timeSpan = document.createElement("span");
    timeSpan.textContent = formatRelativeTime(s.updatedAt) || "Recent";
    sub.appendChild(timeSpan);
  }

  main.append(row, sub);
  btn.appendChild(main);

  const loaded = state.loadedCache.get(s.sessionId);
  const pendingAppr = getSessionPendingApprovalCount(s);
  if (pendingAppr.total > 0) {
    const apprDot = document.createElement("span");
    apprDot.className = "chat-approval-dot";
    apprDot.title =
      pendingAppr.permissions > 0 && pendingAppr.questions > 0
        ? "Waiting for approval & answer"
        : pendingAppr.questions > 0
          ? "Waiting for your answer"
          : "Waiting for approval";
    btn.appendChild(apprDot);
  }
  const isBusy = Boolean(loaded ? loaded.busy : s.busy);
  if (isBusy) {
    const busyDot = document.createElement("span");
    busyDot.className = "chat-busy-dot";
    busyDot.title = "Generating response...";
    btn.appendChild(busyDot);
  } else if (state.unreadChats.has(s.sessionId)) {
    const unreadDot = document.createElement("span");
    unreadDot.className = "unread-dot";
    unreadDot.title = "Finished response";
    btn.appendChild(unreadDot);
  }
  btn.addEventListener("pointerenter", (e) => {
    if (e?.pointerType === "touch") return;
    scheduleSessionPrefetch(s);
  });
  btn.addEventListener("pointerleave", () => {
    cancelScheduledSessionPrefetch(s.sessionId);
  });
  btn.addEventListener("focus", () => {
    scheduleSessionPrefetch(s);
  });
  btn.addEventListener("blur", () => {
    cancelScheduledSessionPrefetch(s.sessionId);
  });
  btn.addEventListener("click", () => {
    const changedChat = state.activeChatId !== s.sessionId;
    if (state.inSettings) closeSettingsModal();
    if (state.inUsage) setView("chat");
    selectSession(s.sessionId, s.cwd, { animate: changedChat });
    if (window.innerWidth <= 780) {
      document.body.classList.add("sidebar-collapsed");
      updateBackdrop();
    }
  });

  const actions = document.createElement("div");
  actions.className = "chat-item-actions";

  const archiveBtn = document.createElement("button");
  archiveBtn.type = "button";
  archiveBtn.className = "chat-item-action-btn chat-item-archive-btn";
  const archActionLabel = s.archived ? "Restore" : "Archive";
  archiveBtn.setAttribute("aria-label", `${archActionLabel} ${s.title || "conversation"}`);
  archiveBtn.title = archActionLabel;
  archiveBtn.innerHTML = s.archived
    ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><path d="M12 17v-5"/><path d="m9.5 14.5 2.5-2.5 2.5 2.5"/></svg>`
    : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>`;
  archiveBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleArchiveSession(s, archiveBtn);
  });

  const moreBtn = document.createElement("button");
  moreBtn.type = "button";
  moreBtn.className = "chat-item-action-btn chat-item-more-btn";
  moreBtn.setAttribute("aria-haspopup", "menu");
  moreBtn.setAttribute("aria-expanded", "false");
  moreBtn.setAttribute("aria-label", `Actions for ${s.title || "conversation"}`);
  moreBtn.title = "Rename or archive";
  moreBtn.textContent = "⋯";
  moreBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    openChatContextMenu(s, moreBtn, null);
  });

  actions.append(archiveBtn, moreBtn);

  wrap.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openChatContextMenu(s, null, e);
  });

  wrap.append(btn, actions);
  return wrap;
}

// Rendering Sidebar Conversations (Grouped by Agy Project Folder + Archived)
function renderDeviceFilterBar(containerEl, activeValue, onSelect) {
  if (!containerEl) return "all";
  const nodes = Array.isArray(state.nodes) ? state.nodes : [];
  if (!nodes.length) {
    containerEl.hidden = true;
    containerEl.replaceChildren();
    return "all";
  }
  let validValue = activeValue || "all";
  if (validValue !== "all" && validValue !== "local" && !nodes.some((n) => n.id === validValue)) {
    validValue = "all";
  }
  const items = [
    { id: "all", label: "All", online: true, isSpoke: false },
    { id: "local", label: getLocalNodeLabel(), online: true, isSpoke: false },
    ...nodes.map((n) => ({ id: n.id, label: n.label || n.id, online: Boolean(n.online), isSpoke: true })),
  ];
  const frag = document.createDocumentFragment();
  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "provider-filter-btn device-filter-btn";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(validValue === item.id));
    btn.dataset.deviceFilter = item.id;
    if (item.isSpoke) {
      const dot = document.createElement("span");
      dot.className = `status-dot${item.online ? "" : " is-offline"}`;
      dot.setAttribute("aria-hidden", "true");
      btn.appendChild(dot);
    }
    const lbl = document.createElement("span");
    lbl.className = "truncate";
    lbl.textContent = item.label;
    btn.appendChild(lbl);
    btn.addEventListener("click", () => onSelect(item.id));
    frag.appendChild(btn);
  }
  containerEl.replaceChildren(frag);
  containerEl.hidden = false;
  return validValue;
}

function renderSidebarDeviceFilter() {
  state.deviceFilter = renderDeviceFilterBar(sidebarDeviceFilterEl, state.deviceFilter, (nextId) => {
    if (nextId !== state.deviceFilter) {
      triggerHaptic("tick");
    }
    state.deviceFilter = nextId;
    syncProviderFilterUI();
    renderChatList();
  });
  syncProviderFilterUI();
}

function getFilteredSortedSidebarData() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.sessions.filter((s) => {
    const prov = s.provider || "agy";
    if (state.providerFilter !== "all" && prov !== state.providerFilter) return false;
    const sNodeId = getSessionNodeId(s);
    if (state.deviceFilter !== "all" && sNodeId !== state.deviceFilter) return false;
    const proj = getSessionProjectInfo(s);
    if (state.workspaceFilter !== "all" && proj.key !== state.workspaceFilter) return false;
    const title = String(s.title || "Untitled").toLowerCase();
    const cwd = String(s.cwd || "").toLowerCase();
    const projLabel = String(proj.label || "").toLowerCase();
    if (q && !title.includes(q) && !cwd.includes(q) && !projLabel.includes(q)) return false;
    return true;
  });

  const activeItems = filtered.filter((s) => !s.archived);
  const archivedItems = filtered.filter((s) => Boolean(s.archived));

  const latestTsByProject = new Map();
  for (const s of state.sessions) {
    const pKey = getSessionProjectInfo(s).key;
    const ts = Date.parse(s.updatedAt || 0) || 0;
    if (ts > (latestTsByProject.get(pKey) || 0)) {
      latestTsByProject.set(pKey, ts);
    }
  }

  const projectBuckets = new Map();
  for (const s of activeItems) {
    const proj = getSessionProjectInfo(s);
    if (!projectBuckets.has(proj.key)) {
      projectBuckets.set(proj.key, {
        key: proj.key,
        projectId: proj.projectId || "",
        label: proj.label,
        explicitLabel: proj.explicitLabel,
        cwd: proj.cwd,
        workspacePaths: [...proj.workspacePaths],
        nodeId: proj.nodeId,
        nodeLabel: proj.nodeLabel,
        nodeOnline: proj.nodeOnline,
        items: [],
        latestTs: latestTsByProject.get(proj.key) || 0,
      });
    }
    const bucket = projectBuckets.get(proj.key);
    if (!bucket.projectId && proj.projectId) bucket.projectId = proj.projectId;
    if (!bucket.cwd && proj.cwd) bucket.cwd = proj.cwd;
    if (!bucket.workspacePaths.length && proj.workspacePaths.length) {
      bucket.workspacePaths = [...proj.workspacePaths];
    }
    if (!bucket.explicitLabel && proj.explicitLabel) {
      bucket.explicitLabel = true;
      bucket.label = proj.label;
    }
    bucket.items.push(s);
    const ts = Date.parse(s.updatedAt || 0) || 0;
    if (ts > bucket.latestTs) bucket.latestTs = ts;
  }

  const fallbackKeys = [...projectBuckets.values()]
    .filter((b) => !b.explicitLabel)
    .map((b) => b.key);
  const folderLabels = deriveProjectFolderLabels(fallbackKeys);
  const sortedFolders = [...projectBuckets.values()].sort((a, b) => {
    if (b.latestTs !== a.latestTs) return b.latestTs - a.latestTs;
    const aUn = a.key === "__unassigned__" ? 1 : 0;
    const bUn = b.key === "__unassigned__" ? 1 : 0;
    if (aUn !== bUn) return aUn - bUn;
    const aLbl = a.label || folderLabels.get(a.key) || a.key;
    const bLbl = b.label || folderLabels.get(b.key) || b.key;
    return aLbl.localeCompare(bLbl);
  });

  return { q, activeItems, archivedItems, sortedFolders, folderLabels };
}

function getOrderedVisibleSidebarSessions() {
  const { sortedFolders } = getFilteredSortedSidebarData();
  const ordered = [];
  for (const folder of sortedFolders) {
    for (const s of folder.items) ordered.push(s);
  }
  return ordered;
}

function stepSidebarSession(delta) {
  const list = getOrderedVisibleSidebarSessions();
  if (!list.length) return null;
  const idx = state.activeChatId ? list.findIndex((s) => s.sessionId === state.activeChatId) : -1;
  const targetIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  const target = list[targetIdx];
  if (!target) return null;
  if (state.inSettings) closeSettingsModal();
  if (state.inUsage) setView("chat");
  selectSession(target.sessionId, target.cwd, { animate: target.sessionId !== state.activeChatId });
  return target;
}

function renderChatList() {
  const prevScrollTop = chatListEl?.scrollTop || 0;
  syncNewChatButtonState();
  syncProviderFilterUI();
  renderSidebarDeviceFilter();
  const { q, activeItems, archivedItems, sortedFolders, folderLabels } = getFilteredSortedSidebarData();

  if (!activeItems.length && !archivedItems.length) {
    const emptyEl = document.createElement("div");
    emptyEl.className = "chat-empty";
    let emptyText = "No matching conversations";
    if (state.deviceFilter && state.deviceFilter !== "all" && state.deviceFilter !== "local") {
      const node = getNodeById(state.deviceFilter);
      const nLabel = node?.label || state.deviceFilter;
      if (node && !node.hasInventory && isSpokeBelowM2(node.appVersion)) {
        emptyText = `${nLabel} is running v${node.appVersion} — pull latest & restart spoke for live chats`;
      } else if (node && !node.online && !node.hasInventory) {
        emptyText = `${nLabel} is offline — no cached chats yet`;
      } else if (node && node.online && !node.hasInventory) {
        emptyText = `Waiting for ${nLabel} session inventory…`;
      }
    }
    emptyEl.textContent = emptyText;
    chatListEl.replaceChildren(emptyEl);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const folder of sortedFolders) {
    const label = folder.label || folderLabels.get(folder.key) || folder.key;
    const isCollapsed = !q && state.collapsedProjects.has(folder.key);
    const hasHiddenApproval =
      isCollapsed && folder.items.some((s) => getSessionPendingApprovalCount(s).total > 0);
    const hasHiddenBusy =
      isCollapsed &&
      folder.items.some((s) => {
        const cached = state.loadedCache.get(s.sessionId);
        return Boolean(cached ? cached.busy : s.busy);
      });
    const hasHiddenUnread =
      isCollapsed && folder.items.some((s) => state.unreadChats.has(s.sessionId));

    const sec = document.createElement("section");
    sec.className = "project-folder";

    const head = document.createElement("div");
    head.className = "project-folder-head";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "project-folder-toggle";
    toggle.setAttribute("aria-expanded", String(!isCollapsed));
    toggle.title = folder.workspacePaths.length
      ? folder.workspacePaths.map(contractPath).join(", ")
      : label;

    const caret = document.createElement("span");
    caret.className = "project-folder-caret";
    caret.setAttribute("aria-hidden", "true");
    caret.textContent = isCollapsed ? "▸" : "▾";

    const nameEl = document.createElement("span");
    nameEl.className = "project-folder-name truncate";
    nameEl.textContent = label;

    const countEl = document.createElement("span");
    countEl.className = "project-folder-count tabular";
    countEl.textContent = String(folder.items.length);

    toggle.append(caret, nameEl);
    if (folder.nodeId && folder.nodeId !== "local") {
      const nodeTag = document.createElement("span");
      nodeTag.className = `project-node-tag${folder.nodeOnline ? "" : " is-offline"}`;
      nodeTag.textContent = ` · ${folder.nodeLabel || getNodeLabel(folder.nodeId)}`;
      toggle.appendChild(nodeTag);
    }
    toggle.appendChild(countEl);
    if (hasHiddenApproval) {
      const folderAppr = document.createElement("span");
      folderAppr.className = "chat-approval-dot";
      folderAppr.title = "Waiting for approval inside folder";
      toggle.appendChild(folderAppr);
    }
    if (hasHiddenBusy) {
      const folderBusy = document.createElement("span");
      folderBusy.className = "chat-busy-dot";
      folderBusy.title = "Generating response...";
      toggle.appendChild(folderBusy);
    } else if (hasHiddenUnread) {
      const folderDot = document.createElement("span");
      folderDot.className = "unread-dot";
      folderDot.title = "Finished response inside folder";
      toggle.appendChild(folderDot);
    }

    toggle.addEventListener("click", () => {
      if (state.collapsedProjects.has(folder.key)) {
        state.collapsedProjects.delete(folder.key);
      } else {
        state.collapsedProjects.add(folder.key);
      }
      saveCollapsedProjects();
      renderChatList();
    });

    head.appendChild(toggle);

    if (folder.cwd || (folder.projectId && folder.key !== "__unassigned__")) {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "project-folder-new-btn";
      const folderNodeId = folder.nodeId || "local";
      const folderOnline = folderNodeId === "local" ? true : Boolean(folder.nodeOnline);
      addBtn.disabled = !folderOnline;
      addBtn.setAttribute("aria-label", `New chat in ${label}`);
      addBtn.title = folderOnline
        ? `New chat in ${label}`
        : `${folder.nodeLabel || getNodeLabel(folderNodeId)} is offline`;
      addBtn.textContent = "+";
      addBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (window.innerWidth <= 780) {
          document.body.classList.add("sidebar-collapsed");
          updateBackdrop();
        }
        openNewChatDraft({
          project: {
            id: folder.projectId || "",
            key: folder.key,
            name: label,
            cwd: folder.cwd || "",
            nodeId: folderNodeId,
            nodeLabel: folder.nodeLabel || getNodeLabel(folderNodeId),
            nodeOnline: folderOnline,
            isSqlProject: Boolean(folder.projectId),
            workspacePaths: Array.isArray(folder.workspacePaths)
              ? folder.workspacePaths
              : folder.cwd
                ? [folder.cwd]
                : [],
          },
        });
      });
      head.appendChild(addBtn);
    }

    if (folder.key !== "__unassigned__") {
      const moreProjBtn = document.createElement("button");
      moreProjBtn.type = "button";
      moreProjBtn.className = "project-folder-menu-btn";
      moreProjBtn.setAttribute("aria-haspopup", "menu");
      moreProjBtn.setAttribute("aria-expanded", "false");
      moreProjBtn.setAttribute("aria-label", `Actions for ${label}`);
      moreProjBtn.title = `Project actions for ${label}`;
      moreProjBtn.appendChild(createUiIcon("ms-more-vert", { size: 13 }));
      moreProjBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openProjectContextMenu({ ...folder, label }, moreProjBtn, e);
      });
      head.appendChild(moreProjBtn);
    }

    const listWrap = document.createElement("div");
    listWrap.className = "project-folder-items";
    listWrap.hidden = isCollapsed;
    for (const s of folder.items) {
      listWrap.appendChild(buildSidebarChatRow(s, { showProjectHint: false }));
    }

    sec.append(head, listWrap);
    frag.appendChild(sec);
  }

  if (archivedItems.length) {
    const archOpen = q
      ? state.archivedSearchExpanded !== false
      : Boolean(state.archivedExpanded);
    const archSec = document.createElement("section");
    archSec.className = "archived-section";

    const archToggle = document.createElement("button");
    archToggle.type = "button";
    archToggle.className = "project-folder-toggle archived-toggle";
    archToggle.setAttribute("aria-expanded", String(archOpen));

    const archCaret = document.createElement("span");
    archCaret.className = "project-folder-caret";
    archCaret.setAttribute("aria-hidden", "true");
    archCaret.textContent = archOpen ? "▾" : "▸";

    const archLabel = document.createElement("span");
    archLabel.className = "project-folder-name";
    archLabel.textContent = "Archived";

    const archCount = document.createElement("span");
    archCount.className = "project-folder-count tabular";
    archCount.textContent = String(archivedItems.length);

    archToggle.append(archCaret, archLabel, archCount);
    archToggle.addEventListener("click", () => {
      if (q) {
        state.archivedSearchExpanded = !archOpen;
      } else {
        state.archivedExpanded = !archOpen;
      }
      renderChatList();
    });

    const archList = document.createElement("div");
    archList.className = "project-folder-items";
    archList.hidden = !archOpen;
    for (const s of archivedItems) {
      archList.appendChild(buildSidebarChatRow(s, { showProjectHint: true }));
    }

    archSec.append(archToggle, archList);
    frag.appendChild(archSec);
  }

  chatListEl.replaceChildren(frag);
  if (prevScrollTop > 0) chatListEl.scrollTop = prevScrollTop;
}

const ACTIVITY_BLOCK_TYPES = new Set(["thinking", "reads", "commands", "edit", "tool", "subagents"]);

const PLAN_MODE_TOOL_RE = /^(?:exit|enter)[\s_-]*plan[\s_-]*mode$/i;

function getPlanModeBlockInfo(blk) {
  if (!blk) return null;
  if (blk.type === "plan_mode") {
    return {
      action: blk.action === "enter" ? "enter" : "exit",
      status: blk.status || "done",
      body: String(blk.body || ""),
      duration: String(blk.duration || ""),
      toolCallId: blk.toolCallId || "",
    };
  }
  if (
    blk.type === "tool" &&
    (PLAN_MODE_TOOL_RE.test(String(blk.name || "").trim()) || PLAN_MODE_TOOL_RE.test(String(blk.title || "").trim()))
  ) {
    const isEnter = /enter/i.test(`${blk.name || ""} ${blk.title || ""}`);
    return {
      action: isEnter ? "enter" : "exit",
      status: blk.status || "done",
      body: "",
      duration: blk.stat && blk.stat !== "done" ? String(blk.stat) : "",
      toolCallId: blk.toolCallId || "",
    };
  }
  return null;
}

function getTailPlanModeSignature(sess) {
  const msgs = Array.isArray(sess?.messages) ? sess.messages : [];
  if (!msgs.length) return "";
  let tailMsg = null;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (!m) continue;
    if (m.role === "user") break;
    if (m.role === "assistant") {
      tailMsg = m;
      break;
    }
  }
  const blocks = Array.isArray(tailMsg?.blocks) ? tailMsg.blocks : [];
  const parts = [];
  for (let i = 0; i < blocks.length; i++) {
    const info = getPlanModeBlockInfo(blocks[i]);
    if (info) parts.push(`${i}:${info.action}:${info.status}`);
  }
  return parts.join("|");
}

function isActivityBlock(blk) {
  return Boolean(blk && ACTIVITY_BLOCK_TYPES.has(blk.type) && !getPlanModeBlockInfo(blk));
}

function summarizeActivityRun(blocks) {
  let thoughts = 0;
  let readFiles = 0;
  let editFiles = 0;
  let addTotal = 0;
  let delTotal = 0;
  let cmdCount = 0;
  let toolCount = 0;
  let subagentCount = 0;
  let hasFail = false;
  let hasRun = false;

  for (const blk of blocks) {
    if (blk.type === "thinking") {
      thoughts += 1;
    } else if (blk.type === "reads") {
      const items = blk.items || [];
      readFiles += items.length;
      if (items.some((i) => i.status === "failed")) hasFail = true;
      if (items.some((i) => i.status === "in_progress")) hasRun = true;
    } else if (blk.type === "commands") {
      const items = blk.items || [];
      cmdCount += items.length;
      if (items.some((i) => typeof i.exitCode === "number" && i.exitCode !== 0)) hasFail = true;
      if (items.some((i) => i.exitCode === null)) hasRun = true;
    } else if (blk.type === "edit") {
      editFiles += 1;
      addTotal += Number(blk.addCount || 0);
      delTotal += Number(blk.delCount || 0);
      if (blk.status === "failed") hasFail = true;
      else if (blk.status && blk.status !== "completed") hasRun = true;
    } else if (blk.type === "tool") {
      toolCount += 1;
      if (blk.status === "failed") hasFail = true;
      else if (blk.status === "pending") hasRun = true;
    } else if (blk.type === "subagents") {
      const items = blk.items || [];
      subagentCount += items.length;
      if (items.some((i) => i.status === "failed")) hasFail = true;
      if (items.some((i) => i.status === "running")) hasRun = true;
    }
  }

  const parts = [];
  if (thoughts > 0) parts.push(thoughts === 1 ? "Thought" : `${thoughts} thoughts`);
  if (readFiles > 0) parts.push(readFiles === 1 ? "Explored 1 file" : `Explored ${readFiles} files`);
  if (cmdCount > 0) parts.push(cmdCount === 1 ? "Ran 1 command" : `Ran ${cmdCount} commands`);
  if (editFiles > 0) parts.push(editFiles === 1 ? "Edited 1 file" : `Edited ${editFiles} files`);
  if (toolCount > 0) parts.push(toolCount === 1 ? "1 tool" : `${toolCount} tools`);
  if (subagentCount > 0) parts.push(subagentCount === 1 ? "1 subagent" : `${subagentCount} subagents`);

  return {
    label: parts.join(" · ") || "Activity",
    status: hasFail ? "failed" : hasRun ? "pending" : "done",
    editFiles,
    addTotal,
    delTotal,
  };
}

function renderActivityBlockNode(blk, { verbosity = "low", detailKey = "" } = {}) {
  if (blk.type === "thinking") {
    const det = document.createElement("details");
    det.className = "thinking-card";
    if (detailKey) det.dataset.detailKey = detailKey;
    const defaultOpen =
      verbosity === "verbose"
        ? true
        : Boolean(state.settings.expandThinking);
    if (defaultOpen) det.open = true;
    const sum = document.createElement("summary");
    sum.textContent = "Thought";
    det.appendChild(sum);
    det._thinkingText = String(blk.text || "").trim();
    det._thinkingBody = null;
    let hydrated = false;
    const hydrate = () => {
      if (hydrated) return;
      hydrated = true;
      const body = document.createElement("div");
      body.className = "thinking-body";
      body.textContent = det._thinkingText;
      det._thinkingBody = body;
      det.appendChild(body);
    };
    return wireAnimatedDetails(det, { hydrate });
  }
  if (blk.type === "reads") return renderReadsBlock(blk, { verbosity, detailKey });
  if (blk.type === "commands") return renderCommandsBlock(blk, { verbosity, detailKey });
  if (blk.type === "edit") return renderInlineEdit(blk, { verbosity, detailKey });
  if (blk.type === "subagents") return renderSubagentGroup(blk, { verbosity, detailKey });
  return renderGenericToolCard(blk, { verbosity, detailKey });
}

function patchActivityBlockNodeInPlace(node, blk, verbosity = "low") {
  if (!node || !blk) return false;
  if (blk.type === "thinking" && node.classList?.contains?.("thinking-card")) {
    const nextText = String(blk.text || "").trim();
    node._thinkingText = nextText;
    if (node._thinkingBody && node._thinkingBody.textContent !== nextText) {
      node._thinkingBody.textContent = nextText;
    }
    return true;
  }
  if (blk.type === "reads" && node.classList?.contains?.("is-reads")) {
    const items = blk.items || [];
    node._readsBlk = blk;
    if (node._readsDot) {
      const anyFail = items.some((i) => i.status === "failed");
      const anyRun = items.some((i) => i.status === "in_progress");
      const nextDot = `tool-dot ${anyFail ? "failed" : anyRun ? "pending" : "done"}`;
      if (node._readsDot.className !== nextDot) node._readsDot.className = nextDot;
    }
    if (node._readsTitle) {
      const nextTitle = items.length === 1 ? "Explored 1 file" : `Explored ${items.length} files`;
      if (node._readsTitle.textContent !== nextTitle) node._readsTitle.textContent = nextTitle;
    }
    if (node._readsPreview) {
      const nextPreview = items.map((i) => truncatePathTail(i.file, 30)).join(", ");
      if (node._readsPreview.textContent !== nextPreview) node._readsPreview.textContent = nextPreview;
      node._readsPreview.title = items.map((i) => i.path || i.file).join("\n");
    }
    if (node._readsList) {
      populateReadsListEl(node._readsList, items);
    }
    return true;
  }
  if (blk.type === "commands" && node.classList?.contains?.("is-commands")) {
    const items = blk.items || [];
    node._cmdBlk = blk;
    const hasFail = items.some((i) => typeof i.exitCode === "number" && i.exitCode !== 0);
    const hasRun = items.some((i) => i.exitCode === null);
    if (node._cmdDot) {
      const nextDot = `tool-dot ${hasFail ? "failed" : hasRun ? "pending" : "done"}`;
      if (node._cmdDot.className !== nextDot) node._cmdDot.className = nextDot;
    }
    if (node._cmdTitle) {
      const nextTitle = items.length === 1 ? "Ran 1 command" : `Ran ${items.length} commands`;
      if (node._cmdTitle.textContent !== nextTitle) node._cmdTitle.textContent = nextTitle;
    }
    const passed = items.filter((i) => i.exitCode === 0).length;
    const failed = items.filter((i) => typeof i.exitCode === "number" && i.exitCode !== 0).length;
    if (node._cmdMeta) {
      const nextMeta = `· ${passed} passed${failed > 0 ? ", " : ""}`;
      if (node._cmdMeta.textContent !== nextMeta) node._cmdMeta.textContent = nextMeta;
    }
    if (failed > 0) {
      if (!node._cmdFailSpan && node._cmdLeft) {
        const failSpan = document.createElement("span");
        failSpan.className = "text-danger tabular";
        node._cmdLeft.appendChild(failSpan);
        node._cmdFailSpan = failSpan;
      }
      if (node._cmdFailSpan) node._cmdFailSpan.textContent = `${failed} failed`;
    } else if (node._cmdFailSpan) {
      node._cmdFailSpan.remove();
      node._cmdFailSpan = null;
    }
    if (node._cmdList) {
      const list = node._cmdList;
      const baseKey = node._cmdDetailKey || "cmds";
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const cmdKey = `${baseKey}:cmd:${item.toolCallId || i}`;
        const cmdSig = computeCommandItemSig(item);
        const curCmd = list.childNodes[i] || null;
        if (curCmd && curCmd._cmdKey === cmdKey && curCmd._cmdSig === cmdSig) {
          continue;
        }
        if (curCmd && curCmd._cmdKey === cmdKey) {
          patchCommandItemEl(curCmd, item);
          continue;
        }
        const freshCmd = buildCommandItemEl(item, cmdKey);
        if (curCmd) {
          const futureCmdKeys = new Set(
            items.slice(i + 1).map((it, off) => `${baseKey}:cmd:${it.toolCallId || i + 1 + off}`),
          );
          if (futureCmdKeys.has(curCmd._cmdKey)) {
            list.insertBefore(freshCmd, curCmd);
          } else {
            copyDetailsOpenState(curCmd, freshCmd);
            cancelDetailsAnimations(curCmd);
            curCmd.replaceWith(freshCmd);
          }
        } else {
          list.appendChild(freshCmd);
        }
      }
      while (list.childNodes.length > items.length) {
        cancelDetailsAnimations(list.lastChild);
        list.lastChild.remove();
      }
    }
    return true;
  }
  if (blk.type === "tool" && node.classList?.contains?.("tool-card")) {
    node._toolBlk = blk;
    if (node._toolDot) {
      const nextDot = `tool-dot ${blk.status}`;
      if (node._toolDot.className !== nextDot) node._toolDot.className = nextDot;
    }
    if (node._toolName && node._toolName.textContent !== blk.name) {
      node._toolName.textContent = blk.name;
    }
    if (node._toolDetail) {
      const rawDetail = blk.detail || "";
      const nextDetail = rawDetail.includes("/") ? truncatePathTail(rawDetail, 48) : rawDetail;
      if (node._toolDetail.textContent !== nextDetail) node._toolDetail.textContent = nextDetail;
      if (rawDetail) node._toolDetail.title = rawDetail;
      else node._toolDetail.removeAttribute?.("title");
    }
    if (node._toolStat) {
      const nextStat = blk.stat || "";
      if (node._toolStat.textContent !== nextStat) node._toolStat.textContent = nextStat;
    }
    if (node._toolBody) {
      const nextBody = blk.output || "";
      if (node._toolBody.textContent !== nextBody) node._toolBody.textContent = nextBody;
    }
    return true;
  }
  if (blk.type === "edit" && node.classList?.contains?.("inline-edit-card")) {
    node._editBlk = blk;
    if (node._editDot) {
      const editDotState =
        blk.status === "failed" ? "failed" : blk.status && blk.status !== "completed" ? "pending" : "done";
      const nextDot = `tool-dot ${editDotState}`;
      if (node._editDot.className !== nextDot) node._editDot.className = nextDot;
    }
    if (node._editFile) {
      node._editFile.textContent = truncatePathTail(blk.file, 44);
      node._editFile.title = blk.path || blk.file;
    }
    if (node._editRange) node._editRange.textContent = blk.range || "";
    if (node._editAdd) node._editAdd.textContent = `+${blk.addCount || 0}`;
    if (node._editDel) node._editDel.textContent = `-${blk.delCount || 0}`;
    if (node._editHydrated && node._editTableWrap) {
      node._editTableWrap.replaceChildren(buildDiffTable(blk.lines));
    }
    return true;
  }
  return false;
}

function renderActivityGroup(items, { runKey = "", verbosity = "low" } = {}) {
  const blocks = items.map((x) => x.blk);
  const summary = summarizeActivityRun(blocks);
  const det = document.createElement("details");
  det.className = "activity-group";
  if (runKey) det.dataset.detailKey = runKey;
  det._activityItems = items;
  det._activityVerbosity = verbosity;

  const sum = document.createElement("summary");
  const caret = document.createElement("span");
  caret.className = "activity-group-caret";
  caret.setAttribute("aria-hidden", "true");
  caret.textContent = "▸";

  const dot = document.createElement("span");
  dot.className = `tool-dot ${summary.status}`;

  const text = document.createElement("span");
  text.className = "activity-group-summary-text truncate";
  text.textContent = summary.label;

  sum.append(caret, dot, text);
  let stats = null;
  let addPill = null;
  let delPill = null;
  if (summary.editFiles > 0) {
    stats = document.createElement("span");
    stats.className = "activity-group-stats tabular";
    addPill = document.createElement("span");
    addPill.className = "stat-add";
    addPill.textContent = `+${summary.addTotal}`;
    delPill = document.createElement("span");
    delPill.className = "stat-del";
    delPill.textContent = `-${summary.delTotal}`;
    stats.append(addPill, delPill);
    sum.appendChild(stats);
  }
  det.appendChild(sum);
  det._summaryEl = sum;
  det._summaryDot = dot;
  det._summaryText = text;
  det._summaryStats = stats;
  det._summaryAdd = addPill;
  det._summaryDel = delPill;
  det._activityBody = null;
  det._activityHydrated = false;

  const hydrate = () => {
    if (det._activityHydrated) return;
    det._activityHydrated = true;
    const body = document.createElement("div");
    body.className = "activity-group-body";
    const curItems = det._activityItems || [];
    const curVerbosity = det._activityVerbosity || "low";
    for (const entry of curItems) {
      const child = renderActivityBlockNode(entry.blk, {
        verbosity: curVerbosity,
        detailKey: entry.detailKey,
      });
      if (child) {
        child._blockKey = entry.detailKey;
        child._blockSig = `${curVerbosity}:${computeAssistantBlockSig(entry.blk)}`;
        body.appendChild(child);
      }
    }
    det._activityBody = body;
    det.appendChild(body);
  };
  return wireAnimatedDetails(det, { hydrate });
}

function patchActivityGroupEl(det, items, verbosity = "low") {
  det._activityItems = items;
  det._activityVerbosity = verbosity;
  const blocks = items.map((x) => x.blk);
  const summary = summarizeActivityRun(blocks);

  if (det._summaryDot) {
    const nextDotClass = `tool-dot ${summary.status}`;
    if (det._summaryDot.className !== nextDotClass) {
      det._summaryDot.className = nextDotClass;
    }
  }
  if (det._summaryText && det._summaryText.textContent !== summary.label) {
    det._summaryText.textContent = summary.label;
  }
  if (summary.editFiles > 0) {
    if (!det._summaryStats && det._summaryEl) {
      const stats = document.createElement("span");
      stats.className = "activity-group-stats tabular";
      const addPill = document.createElement("span");
      addPill.className = "stat-add";
      const delPill = document.createElement("span");
      delPill.className = "stat-del";
      stats.append(addPill, delPill);
      det._summaryEl.appendChild(stats);
      det._summaryStats = stats;
      det._summaryAdd = addPill;
      det._summaryDel = delPill;
    }
    if (det._summaryAdd) det._summaryAdd.textContent = `+${summary.addTotal}`;
    if (det._summaryDel) det._summaryDel.textContent = `-${summary.delTotal}`;
  } else if (det._summaryStats) {
    det._summaryStats.remove();
    det._summaryStats = null;
    det._summaryAdd = null;
    det._summaryDel = null;
  }

  if (!det._activityHydrated || !det._activityBody) return;

  const body = det._activityBody;
  for (let i = 0; i < items.length; i++) {
    const entry = items[i];
    const childKey = entry.detailKey;
    const childSig = `${verbosity}:${computeAssistantBlockSig(entry.blk)}`;
    const curChild = body.childNodes[i] || null;
    if (curChild && curChild._blockKey === childKey && curChild._blockSig === childSig) {
      continue;
    }
    if (
      curChild &&
      curChild._blockKey === childKey &&
      patchActivityBlockNodeInPlace(curChild, entry.blk, verbosity)
    ) {
      curChild._blockSig = childSig;
      continue;
    }
    const freshChild = renderActivityBlockNode(entry.blk, {
      verbosity,
      detailKey: childKey,
    });
    if (!freshChild) continue;
    freshChild._blockKey = childKey;
    freshChild._blockSig = childSig;
    if (curChild) {
      const futureKeys = new Set(items.slice(i + 1).map((x) => x.detailKey));
      if (futureKeys.has(curChild._blockKey)) {
        body.insertBefore(freshChild, curChild);
      } else {
        copyDetailsOpenState(curChild, freshChild);
        cancelDetailsAnimations(curChild);
        curChild.replaceWith(freshChild);
      }
    } else {
      body.appendChild(freshChild);
    }
  }
  while (body.childNodes.length > items.length) {
    cancelDetailsAnimations(body.lastChild);
    body.lastChild.remove();
  }
}

function getMessageChecklistContext(sess) {
  let lastAssistantIdx = -1;
  let anyMsgHasChecklist = false;
  const msgs = sess?.messages || [];
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].role === "assistant") {
      lastAssistantIdx = i;
      if ((msgs[i].blocks || []).some((b) => b.type === "checklist" && b.steps?.length)) {
        anyMsgHasChecklist = true;
      }
    }
  }
  return {
    lastAssistantIdx,
    fallbackChecklist: anyMsgHasChecklist ? null : sess?.liveChecklist,
  };
}

function formatCompactTokenShort(n) {
  const num = Number(n || 0);
  if (!Number.isFinite(num) || num <= 0) return "";
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 10_000) return `${Math.round(num / 1_000)}K`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(Math.round(num));
}

function buildCompactionMarkerEl({ manual = false, oldTokens = 0, newTokens = 0, newTokensEstimated = false, id = "" } = {}) {
  const div = document.createElement("div");
  div.className = manual ? "compaction-banner is-manual" : "compaction-inline";
  if (id) div.dataset.msgId = id;

  const oldStr = formatCompactTokenShort(oldTokens);
  const newStr = formatCompactTokenShort(newTokens);
  const deltaStr =
    oldStr && newStr ? `(${oldStr} -> ${newTokensEstimated ? "~" : ""}${newStr})` : "";

  const textSpan = document.createElement("span");
  textSpan.className = "compaction-label";
  if (manual) {
    textSpan.textContent = "Session Compacted";
    if (deltaStr) {
      div.title = `Session Compacted ${deltaStr}`;
    }
  } else {
    textSpan.textContent = deltaStr ? `Session Compacted ${deltaStr}` : "Session Compacted";
  }

  if (manual) {
    const leftRule = document.createElement("span");
    leftRule.className = "compaction-rule";
    const rightRule = document.createElement("span");
    rightRule.className = "compaction-rule";
    div.append(leftRule, textSpan, rightRule);
  } else {
    div.appendChild(textSpan);
  }
  return div;
}

function renderFlowLeafBlock(blk) {
  if (blk.type === "prose") {
    const prose = document.createElement("div");
    prose.className = "prose";
    prose.appendChild(renderMarkdownToFragment(blk.markdown));
    return prose;
  }
  if (blk.type === "compaction") {
    return buildCompactionMarkerEl({
      manual: false,
      oldTokens: blk.oldTokens,
      newTokens: blk.newTokens,
      newTokensEstimated: blk.newTokensEstimated,
    });
  }
  if (blk.type === "question") {
    return renderQuestionCard(blk);
  }
  return null;
}

function renderPlanModeBlock(blk, { detailKey = "" } = {}) {
  const info = getPlanModeBlockInfo(blk);
  if (!info) return null;

  const hasBody = Boolean(info.body.trim());
  const el = document.createElement(hasBody ? "details" : "div");
  el.className = `plan-mode-banner is-${info.action}${hasBody ? "" : " is-static"}`;
  if (hasBody && detailKey) el.dataset.detailKey = detailKey;

  const head = document.createElement(hasBody ? "summary" : "div");
  head.className = "plan-mode-head";

  const left = document.createElement("span");
  left.className = "plan-mode-left";

  const dot = document.createElement("span");
  const dotState = info.status === "pending" ? "is-pending" : info.status === "failed" ? "is-failed" : "is-done";
  dot.className = `plan-mode-dot ${dotState}`;
  dot.setAttribute("aria-hidden", "true");

  const title = document.createElement("span");
  title.className = "plan-mode-title";
  if (info.action === "exit") {
    title.textContent = info.status === "pending" ? "Entering execution mode..." : "Entered execution mode";
  } else {
    title.textContent = info.status === "pending" ? "Entering plan mode..." : "Entered plan mode";
  }

  left.append(dot, title);
  head.appendChild(left);

  if (hasBody) {
    const right = document.createElement("span");
    right.className = "plan-mode-right";
    const toggleLbl = document.createElement("span");
    toggleLbl.className = "plan-mode-toggle";
    toggleLbl.textContent = info.action === "exit" ? "Plan" : "Handoff";
    const caret = document.createElement("span");
    caret.className = "plan-mode-caret";
    caret.setAttribute("aria-hidden", "true");
    caret.textContent = "▸";
    right.append(toggleLbl, caret);
    head.appendChild(right);
  }

  el.appendChild(head);

  if (hasBody) {
    let hydrated = false;
    const hydrate = () => {
      if (hydrated) return;
      hydrated = true;
      const body = document.createElement("div");
      body.className = "plan-mode-body prose";
      body.appendChild(renderMarkdownToFragment(info.body));
      el.appendChild(body);
    };
    return wireAnimatedDetails(el, { hydrate });
  }

  return el;
}

function userTextContainsCommand(text, cmdLabel) {
  const esc = String(cmdLabel || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!esc) return false;
  return new RegExp(`(^|[\\s\\u00A0])${esc}(?=$|[\\s\\u00A0.,!?;:)\\]])`, "i").test(
    String(text || ""),
  );
}

function collectDetailsElements(root) {
  if (!root) return [];
  const out = [];
  if (root.nodeType === 1 && root.tagName === "DETAILS") out.push(root);
  if (typeof root.querySelectorAll === "function") {
    for (const d of root.querySelectorAll("details")) out.push(d);
  }
  return out;
}

function cancelDetailsAnimations(root) {
  if (!root) return;
  for (const d of collectDetailsElements(root)) {
    if (typeof d._cancelAnimation === "function") {
      d._cancelAnimation();
    }
  }
}

function copyDetailsOpenState(oldRoot, newRoot) {
  if (!oldRoot || !newRoot) return;
  const oldDetails = collectDetailsElements(oldRoot);
  if (!oldDetails.length) return;

  const prevOpenByKey = new Map();
  const prevAnonOpen = [];
  for (const d of oldDetails) {
    const isOpen = Boolean(d.open) && !d.classList?.contains?.("is-closing");
    const key = d.dataset?.detailKey || "";
    if (key) prevOpenByKey.set(key, isOpen);
    else prevAnonOpen.push(isOpen);
  }

  const appliedKeys = new Set();
  for (let pass = 0; pass < 5; pass++) {
    let hydratedAny = false;
    for (const d of collectDetailsElements(newRoot)) {
      const key = d.dataset?.detailKey || "";
      if (!key || appliedKeys.has(key) || !prevOpenByKey.has(key)) continue;
      appliedKeys.add(key);
      const wantOpen = prevOpenByKey.get(key);
      d.open = wantOpen;
      if (wantOpen && typeof d._hydrate === "function") {
        d._hydrate();
        hydratedAny = true;
      }
    }
    if (!hydratedAny) break;
  }

  const newAnon = collectDetailsElements(newRoot).filter((d) => !d.dataset?.detailKey);
  prevAnonOpen.forEach((wasOpen, i) => {
    if (newAnon[i] && wasOpen) {
      newAnon[i].open = true;
      if (typeof newAnon[i]._hydrate === "function") {
        newAnon[i]._hydrate();
      }
    }
  });
}

function fastTextFingerprint(str) {
  const s = String(str ?? "");
  let h1 = 2166136261;
  let h2 = 1315423911;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619);
    h2 = Math.imul(h2 ^ ch, 2654435761);
  }
  return `${s.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function computeAssistantBlockSig(blk) {
  if (!blk) return "";
  if (blk.type === "prose") return `prose:${fastTextFingerprint(blk.markdown || "")}`;
  if (blk.type === "thinking") return `thinking:${fastTextFingerprint(blk.text || "")}`;
  if (blk.type === "reads") {
    return `reads:${(blk.items || [])
      .map((it) => `${it.toolCallId || ""}:${it.file || ""}:${it.range || ""}:${it.status || ""}:${it.duration || ""}`)
      .join("|")}`;
  }
  if (blk.type === "commands") {
    return `commands:${(blk.items || [])
      .map(
        (it) =>
          `${it.toolCallId || ""}:${fastTextFingerprint(it.command || "")}:${it.exitCode}:${it.duration || ""}:${it.status || ""}:${fastTextFingerprint(it.output || "")}`,
      )
      .join("\u001d")}`;
  }
  if (blk.type === "edit") {
    const lineSig = (blk.lines || [])
      .map((l) => `${l.kind || ""}:${l.oldLn ?? ""}:${l.newLn ?? ""}:${fastTextFingerprint(l.text || "")}`)
      .join("\n");
    return `edit:${blk.toolCallId || ""}:${blk.file || ""}:${blk.status || ""}:${blk.addCount || 0}:${blk.delCount || 0}:${lineSig}`;
  }
  if (blk.type === "subagents") {
    return `subagents:${(blk.items || [])
      .map((it) => `${it.role || ""}:${it.model || ""}:${it.status || ""}:${it.elapsed || ""}`)
      .join("|")}`;
  }
  if (blk.type === "compaction") {
    return `compaction:${blk.oldTokens || 0}:${blk.newTokens || 0}:${Boolean(blk.newTokensEstimated)}`;
  }
  if (blk.type === "question") {
    const qSig = (blk.questions || [])
      .map((qi) => `${qi.prompt || ""}:${Boolean(qi.multiSelect)}:${qi.answerText || ""}`)
      .join("|");
    return `question:${blk.toolCallId || ""}:${blk.prompt || ""}:${blk.status || ""}:${Boolean(blk.resolved)}:${blk.answerText || ""}:${qSig}`;
  }
  if (blk.type === "plan_mode") {
    return `plan_mode:${blk.toolCallId || ""}:${blk.action || ""}:${blk.status || ""}:${blk.duration || ""}:${fastTextFingerprint(blk.body || "")}`;
  }
  return `tool:${blk.toolCallId || ""}:${blk.name || ""}:${blk.detail || ""}:${blk.stat || ""}:${blk.status || ""}:${fastTextFingerprint(blk.output || "")}`;
}

const MSG_COPY_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
const MSG_CHECK_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
const MSG_CLOCK_ICON_SVG = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>`;

const copyIconTimers = new WeakMap();
let copyStatusRegionEl = null;
let lastCopyStatusAnnouncement = "";

function announceCopyStatus(message) {
  if (!message || !document?.body) return;
  if (!copyStatusRegionEl) {
    copyStatusRegionEl = document.createElement("span");
    copyStatusRegionEl.className = "sr-only";
    copyStatusRegionEl.setAttribute("role", "status");
    copyStatusRegionEl.setAttribute("aria-live", "polite");
    document.body.appendChild(copyStatusRegionEl);
  }
  const text = message === lastCopyStatusAnnouncement ? `${message}\u00A0` : message;
  lastCopyStatusAnnouncement = message;
  copyStatusRegionEl.textContent = "";
  requestAnimationFrame(() => {
    if (copyStatusRegionEl) copyStatusRegionEl.textContent = text;
  });
}

function legacyCopyText(text) {
  if (typeof document?.createElement !== "function" || typeof document?.execCommand !== "function") {
    return false;
  }
  const previousFocus = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
  document.body.append(field);
  field.select();
  try {
    return Boolean(document.execCommand("copy"));
  } catch {
    return false;
  } finally {
    field.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
}

async function writeClipboardText(text) {
  const str = String(text ?? "");
  if (!str) return false;
  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch {
      // Fallback below when async clipboard access is denied or unavailable
    }
  }
  return legacyCopyText(str);
}

async function copyIconWithFeedback(btn, text, { defaultLabel = "Copy", copiedLabel = "Copied" } = {}) {
  const prevTimer = copyIconTimers.get(btn);
  if (prevTimer) window.clearTimeout(prevTimer);

  const ok = await writeClipboardText(text);
  if (ok) {
    triggerHaptic("confirm", { bypassCooldown: true });
    btn.removeAttribute("data-failed");
    btn.setAttribute("data-copied", "true");
    btn.innerHTML = MSG_CHECK_ICON_SVG;
    btn.title = copiedLabel;
    btn.setAttribute("aria-label", copiedLabel);
    announceCopyStatus(copiedLabel);
    const tid = window.setTimeout(() => {
      copyIconTimers.delete(btn);
      btn.removeAttribute("data-copied");
      btn.innerHTML = MSG_COPY_ICON_SVG;
      btn.title = defaultLabel;
      btn.setAttribute("aria-label", defaultLabel);
      if (copyStatusRegionEl) copyStatusRegionEl.textContent = "";
    }, 1500);
    copyIconTimers.set(btn, tid);
  } else {
    triggerHaptic("reject", { bypassCooldown: true });
    btn.removeAttribute("data-copied");
    btn.setAttribute("data-failed", "true");
    showToast("Clipboard unavailable");
    announceCopyStatus("Copy failed");
    const tid = window.setTimeout(() => {
      copyIconTimers.delete(btn);
      btn.removeAttribute("data-failed");
      if (copyStatusRegionEl) copyStatusRegionEl.textContent = "";
    }, 1500);
    copyIconTimers.set(btn, tid);
  }
}

function createMessageCopyButton({ text, label = "Copy", copiedLabel = "Copied" } = {}) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "msg-action-btn msg-copy-btn";
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.innerHTML = MSG_COPY_ICON_SVG;
  btn.addEventListener("click", () => {
    copyIconWithFeedback(btn, text, { defaultLabel: label, copiedLabel });
  });
  return btn;
}

function getUserMessageCopyText(msg) {
  const txt = String(msg?.text || "").trim();
  if (txt) return txt;
  return (msg?.chips || [])
    .map((c) => c?.label || "")
    .filter(Boolean)
    .join(" ")
    .trim();
}

function getAssistantMessageCopyText(msg) {
  const blocks = Array.isArray(msg?.blocks) ? msg.blocks : [];
  const proseParts = blocks
    .filter((b) => b?.type === "prose")
    .map((b) => String(b.markdown || "").trim())
    .filter(Boolean);
  if (proseParts.length) return proseParts.join("\n\n");

  const planParts = blocks
    .filter((b) => b?.type === "plan_mode")
    .map((b) => String(b.body || "").trim())
    .filter(Boolean);
  if (planParts.length) return planParts.join("\n\n");

  return String(msg?.text || "").trim();
}

function formatResponseDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  if (ms < 10_000) {
    const secs = Math.max(0.1, Math.round(ms / 100) / 10);
    if (secs >= 10) return "10s";
    return `${Number.isInteger(secs) ? secs : secs.toFixed(1)}s`;
  }
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (totalMin < 60) {
    return secs > 0 ? `${totalMin}m ${secs}s` : `${totalMin}m`;
  }
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function formatTtftDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return formatResponseDuration(ms);
}

function formatTurnTokensCompact(n) {
  const num = Number(n || 0);
  if (!Number.isFinite(num) || num <= 0) return "";
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(Math.round(num));
}

function formatTurnCostCompact(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 0.005) return "<$0.01";
  if (n < 1) return `$${n.toFixed(3).replace(/0$/, "")}`;
  return `$${n.toFixed(2)}`;
}

function buildTurnMetricsView(msg) {
  const durationLabel = formatResponseDuration(msg?.durationMs);
  const tm = msg?.turnMetrics && typeof msg.turnMetrics === "object" ? msg.turnMetrics : null;
  const rawTtft =
    typeof msg?.ttftMs === "number" && msg.ttftMs > 0
      ? msg.ttftMs
      : typeof tm?.ttftMs === "number" && tm.ttftMs > 0
        ? tm.ttftMs
        : null;
  const ttftLabel = formatTtftDuration(rawTtft);
  const totalTokLabel = formatTurnTokensCompact(tm?.totalTokens);
  const outTokLabel = formatTurnTokensCompact(tm?.outputTokens);
  const speedLabel =
    typeof tm?.outputTokPerSec === "number" && tm.outputTokPerSec > 0
      ? `${Math.round(tm.outputTokPerSec)} tok/s`
      : "";

  const inlineExtras = [];
  if (ttftLabel) inlineExtras.push(`TTFT ${ttftLabel}`);
  if (totalTokLabel) inlineExtras.push(`${totalTokLabel} tok`);
  if (outTokLabel) inlineExtras.push(`${outTokLabel} out`);
  if (speedLabel) inlineExtras.push(speedLabel);

  const detailParts = [];
  if (durationLabel) detailParts.push(`Total ${durationLabel}`);
  if (ttftLabel) detailParts.push(`TTFT ${ttftLabel}`);
  if (tm?.inputTokens > 0) detailParts.push(`In ${formatTurnTokensCompact(tm.inputTokens)}`);
  if (tm?.cacheReadTokens > 0) {
    const pct = typeof tm.cacheHitPct === "number" ? ` (${tm.cacheHitPct}%)` : "";
    detailParts.push(`Cache ${formatTurnTokensCompact(tm.cacheReadTokens)}${pct}`);
  }
  if (outTokLabel) detailParts.push(`Out ${outTokLabel}`);
  if (totalTokLabel) detailParts.push(`Total ${totalTokLabel}`);
  if (tm?.contextTokens > 0 && tm.contextTokens !== tm.totalTokens) {
    detailParts.push(`Ctx ${formatTurnTokensCompact(tm.contextTokens)}`);
  }
  if (tm?.steps > 1) detailParts.push(`${tm.steps} steps`);
  if (speedLabel) detailParts.push(speedLabel);
  const costLabel = formatTurnCostCompact(tm?.estCostUsd);
  if (costLabel) detailParts.push(`~${costLabel}`);

  const detailItems = [];
  if (durationLabel) detailItems.push({ label: "Total", value: durationLabel });
  if (ttftLabel) detailItems.push({ label: "TTFT", value: ttftLabel });
  if (tm?.inputTokens > 0) detailItems.push({ label: "In", value: formatTurnTokensCompact(tm.inputTokens) });
  if (tm?.cacheReadTokens > 0) {
    const pct = typeof tm.cacheHitPct === "number" ? ` (${tm.cacheHitPct}%)` : "";
    detailItems.push({ label: "Cache", value: `${formatTurnTokensCompact(tm.cacheReadTokens)}${pct}` });
  }
  if (outTokLabel) detailItems.push({ label: "Out", value: outTokLabel });
  if (totalTokLabel) detailItems.push({ label: "Tokens", value: totalTokLabel });
  if (tm?.contextTokens > 0 && tm.contextTokens !== tm.totalTokens) {
    detailItems.push({ label: "Ctx", value: formatTurnTokensCompact(tm.contextTokens) });
  }
  if (tm?.steps > 1) detailItems.push({ label: "Steps", value: String(tm.steps) });
  if (speedLabel) detailItems.push({ label: "Speed", value: speedLabel });
  if (costLabel) detailItems.push({ label: "Cost", value: `~${costLabel}` });

  const hasDetailToggle = Boolean(tm && detailParts.length > (durationLabel ? 1 : 0));
  const detailText = detailParts.join(" · ");
  const tooltipText = detailText || (durationLabel ? `Total execution time: ${durationLabel}` : "");
  const sig = `${durationLabel}|${inlineExtras.join("|")}|${detailText}`;
  return { durationLabel, inlineExtras, detailItems, detailText, tooltipText, hasDetailToggle, sig };
}

function buildMetricsDetailEl(mv) {
  const detailEl = document.createElement("div");
  detailEl.className = "msg-metrics-detail tabular";
  const items = Array.isArray(mv?.detailItems) && mv.detailItems.length
    ? mv.detailItems
    : [{ label: "", value: mv?.detailText || "" }];
  for (const item of items) {
    if (!item.value) continue;
    const cell = document.createElement("span");
    cell.className = "msg-metric-cell";
    if (item.label) {
      const lbl = document.createElement("span");
      lbl.className = "msg-metric-cell-label";
      lbl.textContent = item.label;
      const val = document.createElement("span");
      val.className = "msg-metric-cell-val";
      val.textContent = item.value;
      cell.append(lbl, document.createTextNode(" "), val);
    } else {
      cell.textContent = item.value;
    }
    detailEl.appendChild(cell);
  }
  return detailEl;
}

function buildAssistantChildSpecs(msg, { sessionId = "", isLastAssistant = false, isStreaming = false, fallbackChecklist = null } = {}) {
  const specs = [];
  if (msg.modelLabel) {
    specs.push({
      key: "meta",
      sig: String(msg.modelLabel),
      kind: "meta",
      build: () => {
        const meta = document.createElement("div");
        meta.className = "msg-meta";
        const label = document.createElement("span");
        label.className = "msg-model-label";
        label.textContent = msg.modelLabel;
        meta.appendChild(label);
        return meta;
      },
    });
  }

  const verbosity = state.settings.verbosity || "low";
  const msgKey = msg.id || "tail";
  const flowBlocks = [];
  let msgChecklist = null;

  (msg.blocks || []).forEach((blk, idx) => {
    if (blk.type === "checklist") {
      if (blk.steps?.length) msgChecklist = blk;
      return;
    }
    const detailKey = `${msgKey}:${blk.toolCallId || `${blk.type}:${idx}`}`;
    flowBlocks.push({ blk, idx, detailKey });
  });

  const pushLeafSpec = (cur) => {
    if (cur.blk.type === "prose") {
      specs.push({
        key: `prose:${cur.idx}`,
        sig: `${verbosity}:${fastTextFingerprint(cur.blk.markdown || "")}`,
        kind: "prose",
        markdown: cur.blk.markdown,
        build: () => renderFlowLeafBlock(cur.blk),
      });
    } else if (cur.blk.type === "compaction") {
      specs.push({
        key: `compaction:${cur.idx}`,
        sig: computeAssistantBlockSig(cur.blk),
        kind: "compaction",
        build: () => renderFlowLeafBlock(cur.blk),
      });
    } else if (cur.blk.type === "question") {
      const liveQs = Array.isArray(state.activeSession?.pendingQuestions)
        ? state.activeSession.pendingQuestions
        : [];
      const suppressedByLive =
        !cur.blk.resolved &&
        liveQs.some(
          (pq) =>
            (pq.toolCallId && cur.blk.toolCallId && pq.toolCallId === cur.blk.toolCallId) ||
            !pq.toolCallId,
        );
      if (!suppressedByLive) {
        specs.push({
          key: `question:${cur.idx}`,
          sig: computeAssistantBlockSig(cur.blk),
          kind: "question",
          build: () => renderFlowLeafBlock(cur.blk),
        });
      }
    } else {
      const pm = getPlanModeBlockInfo(cur.blk);
      if (pm) {
        specs.push({
          key: cur.detailKey,
          sig: computeAssistantBlockSig(cur.blk),
          kind: "plan_mode",
          build: () => renderPlanModeBlock(cur.blk, { detailKey: cur.detailKey }),
        });
      }
    }
  };

  if (verbosity === "low") {
    let fi = 0;
    while (fi < flowBlocks.length) {
      const cur = flowBlocks[fi];
      if (isActivityBlock(cur.blk)) {
        const startIdx = cur.idx;
        const run = [];
        while (fi < flowBlocks.length && isActivityBlock(flowBlocks[fi].blk)) {
          run.push(flowBlocks[fi]);
          fi += 1;
        }
        if (run.length >= 2) {
          const runKey = `${msgKey}:act:${startIdx}`;
          const runSig = `${verbosity}\u001e${run.map((e) => `${e.detailKey}=${computeAssistantBlockSig(e.blk)}`).join("\u001e")}`;
          specs.push({
            key: runKey,
            sig: runSig,
            kind: "activity-group",
            items: run,
            verbosity,
            build: () => renderActivityGroup(run, { runKey, verbosity }),
          });
        } else {
          const blk = run[0].blk;
          const detailKey = run[0].detailKey;
          specs.push({
            key: detailKey,
            sig: `${verbosity}:${computeAssistantBlockSig(blk)}`,
            kind: "activity",
            blk,
            verbosity,
            build: () => renderActivityBlockNode(blk, { verbosity, detailKey }),
          });
        }
        continue;
      }
      pushLeafSpec(cur);
      fi += 1;
    }
  } else {
    for (const entry of flowBlocks) {
      const { blk, detailKey } = entry;
      if (isActivityBlock(blk)) {
        specs.push({
          key: detailKey,
          sig: `${verbosity}:${computeAssistantBlockSig(blk)}`,
          kind: "activity",
          blk,
          verbosity,
          build: () => renderActivityBlockNode(blk, { verbosity, detailKey }),
        });
      } else {
        pushLeafSpec(entry);
      }
    }
  }

  const finalChecklist = msgChecklist?.steps?.length
    ? msgChecklist
    : isLastAssistant && fallbackChecklist?.steps?.length
      ? fallbackChecklist
      : null;
  if (finalChecklist?.steps?.length) {
    const clKey = `${sessionId || "s"}:${msgKey}`;
    const hasInProg = finalChecklist.steps.some((s) => s.status === "in_progress");
    const defaultExpanded = isLastAssistant || hasInProg;
    if (!state.checklistExpanded.has(clKey) && defaultExpanded) {
      state.checklistExpanded.set(clKey, true);
    }
    const clSig = `${finalChecklist.title || ""}|${finalChecklist.steps.map((s) => `${s.status}:${s.title}`).join("|")}`;
    specs.push({
      key: `checklist:${clKey}`,
      sig: clSig,
      kind: "checklist",
      build: () => renderChecklistCard(finalChecklist, { key: clKey, defaultExpanded }),
    });
  }

  if (!isStreaming) {
    const copyText = getAssistantMessageCopyText(msg);
    const mv = buildTurnMetricsView(msg);
    const hasMetrics = Boolean(mv.durationLabel || mv.inlineExtras.length);
    if (copyText || hasMetrics) {
      const metricsKey = `${sessionId || "s"}:${msgKey}`;
      const metricsOpen = Boolean(mv.hasDetailToggle && state.expandedMetricsMessages.get(metricsKey));
      specs.push({
        key: "footer",
        sig: `${mv.sig}\u001e${metricsOpen ? "1" : "0"}\u001e${fastTextFingerprint(copyText)}`,
        kind: "footer",
        build: () => {
          const footer = document.createElement("div");
          footer.className = "msg-actions msg-actions-assistant";
          if (hasMetrics) {
            if (!mv.inlineExtras.length && !mv.hasDetailToggle && mv.durationLabel) {
              const durEl = document.createElement("span");
              durEl.className = "msg-duration tabular";
              durEl.title = mv.tooltipText;
              durEl.setAttribute("aria-label", mv.tooltipText);
              const iconEl = document.createElement("span");
              iconEl.className = "msg-duration-icon";
              iconEl.setAttribute("aria-hidden", "true");
              iconEl.innerHTML = MSG_CLOCK_ICON_SVG;
              const textEl = document.createElement("span");
              textEl.className = "msg-duration-text";
              textEl.textContent = mv.durationLabel;
              durEl.append(iconEl, textEl);
              footer.appendChild(durEl);
              if (copyText) {
                footer.appendChild(
                  createMessageCopyButton({
                    text: copyText,
                    label: "Copy response",
                    copiedLabel: "Response copied",
                  }),
                );
              }
            } else {
              const metricsWrap = document.createElement(mv.hasDetailToggle ? "button" : "span");
              metricsWrap.className = "msg-metrics-inline tabular";
              if (mv.hasDetailToggle) {
                metricsWrap.type = "button";
                metricsWrap.setAttribute("aria-expanded", String(metricsOpen));
              }
              metricsWrap.title = mv.tooltipText;
              metricsWrap.setAttribute("aria-label", mv.tooltipText);

              if (mv.durationLabel) {
                const durEl = document.createElement("span");
                durEl.className = "msg-duration tabular";
                const iconEl = document.createElement("span");
                iconEl.className = "msg-duration-icon";
                iconEl.setAttribute("aria-hidden", "true");
                iconEl.innerHTML = MSG_CLOCK_ICON_SVG;
                const textEl = document.createElement("span");
                textEl.className = "msg-duration-text";
                textEl.textContent = mv.durationLabel;
                durEl.append(iconEl, textEl);
                metricsWrap.appendChild(durEl);
              }

              mv.inlineExtras.forEach((label, extraIdx) => {
                if (mv.durationLabel || extraIdx > 0) {
                  const sep = document.createElement("span");
                  sep.className = "msg-metric-sep";
                  sep.setAttribute("aria-hidden", "true");
                  sep.textContent = "·";
                  metricsWrap.appendChild(sep);
                }
                const itemEl = document.createElement("span");
                itemEl.className = "msg-metric-item tabular";
                itemEl.textContent = label;
                metricsWrap.appendChild(itemEl);
              });

              if (mv.hasDetailToggle) {
                const chev = document.createElement("span");
                chev.className = "msg-metrics-chevron";
                chev.setAttribute("aria-hidden", "true");
                chev.textContent = "▸";
                metricsWrap.appendChild(chev);
              }

              footer.appendChild(metricsWrap);

              if (copyText) {
                footer.appendChild(
                  createMessageCopyButton({
                    text: copyText,
                    label: "Copy response",
                    copiedLabel: "Response copied",
                  }),
                );
              }

              if (mv.hasDetailToggle) {
                let detailEl = null;
                if (metricsOpen) {
                  detailEl = buildMetricsDetailEl(mv);
                  footer.appendChild(detailEl);
                }
                metricsWrap.addEventListener("click", () => {
                  const nextOpen = !Boolean(state.expandedMetricsMessages.get(metricsKey));
                  state.expandedMetricsMessages.set(metricsKey, nextOpen);
                  metricsWrap.setAttribute("aria-expanded", String(nextOpen));
                  if (nextOpen && !detailEl) {
                    detailEl = buildMetricsDetailEl(mv);
                  }
                  if (detailEl) {
                    animateCollapsiblePanel(footer, detailEl, nextOpen, { anchorTarget: footer });
                  }
                });
              }
            }
          } else if (copyText) {
            footer.appendChild(
              createMessageCopyButton({
                text: copyText,
                label: "Copy response",
                copiedLabel: "Response copied",
              }),
            );
          }
          return footer;
        },
      });
    }
  }

  return specs;
}

function patchAssistantMessageEl(existingEl, msg, opts = {}) {
  const specs = buildAssistantChildSpecs(msg, opts);
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const curNode = existingEl.childNodes[i] || null;
    if (curNode && curNode._blockKey === spec.key && curNode._blockSig === spec.sig) {
      continue;
    }
    if (curNode && curNode._blockKey === spec.key && spec.kind === "prose") {
      curNode.replaceChildren(renderMarkdownToFragment(spec.markdown));
      curNode._blockSig = spec.sig;
      continue;
    }
    if (curNode && curNode._blockKey === spec.key && spec.kind === "activity-group") {
      patchActivityGroupEl(curNode, spec.items, spec.verbosity);
      curNode._blockSig = spec.sig;
      continue;
    }
    if (
      curNode &&
      curNode._blockKey === spec.key &&
      spec.kind === "activity" &&
      patchActivityBlockNodeInPlace(curNode, spec.blk, spec.verbosity)
    ) {
      curNode._blockSig = spec.sig;
      continue;
    }
    const freshNode = spec.build();
    if (!freshNode) continue;
    freshNode._blockKey = spec.key;
    freshNode._blockSig = spec.sig;
    if (curNode) {
      const futureKeys = new Set(specs.slice(i + 1).map((s) => s.key));
      if (futureKeys.has(curNode._blockKey)) {
        existingEl.insertBefore(freshNode, curNode);
      } else {
        copyDetailsOpenState(curNode, freshNode);
        cancelDetailsAnimations(curNode);
        curNode.replaceWith(freshNode);
      }
    } else {
      existingEl.appendChild(freshNode);
    }
  }
  while (existingEl.childNodes.length > specs.length) {
    cancelDetailsAnimations(existingEl.lastChild);
    existingEl.lastChild.remove();
  }
}

// Rendering Message Feed (Chronological Live ACP Blocks + Lazy Disclosure Hydration)
function buildProviderSwitchBannerEl(msg, { detailKey = "" } = {}) {
  const fromName = msg.fromProvider === "opencode" ? "OpenCode" : "Antigravity";
  const toName = msg.toProvider === "opencode" ? "OpenCode" : "Antigravity";
  const fromFull = msg.fromModelLabel ? `${fromName} (${msg.fromModelLabel})` : fromName;
  const toFull = msg.toModelLabel ? `${toName} (${msg.toModelLabel})` : toName;
  const brief = String(msg.briefMarkdown || "").trim();
  const hasBody = Boolean(brief);

  const el = document.createElement(hasBody ? "details" : "div");
  el.className = `provider-switch-banner${msg.staged ? " is-staged" : ""}`;
  if (msg.id) el.dataset.msgId = msg.id;
  if (hasBody && detailKey) el.dataset.detailKey = detailKey;

  const head = document.createElement(hasBody ? "summary" : "div");
  head.className = "provider-switch-head";

  const left = document.createElement("span");
  left.className = "provider-switch-left";

  const dot = document.createElement("span");
  dot.className = "provider-switch-dot";
  dot.setAttribute("aria-hidden", "true");

  const title = document.createElement("span");
  title.className = "provider-switch-title";
  title.textContent = `Switched ${fromFull} → ${toFull}`;

  left.append(dot, title);

  const right = document.createElement("span");
  right.className = "provider-switch-right";

  const tokStr = formatHandoffTokenShort(msg.estTokens || 0);
  const costStr = formatHandoffCostSuffix({
    costRecorded: Boolean(msg.costRecorded),
    actualCostUsd: msg.actualCostUsd,
    estCostUsd: msg.estCostUsd,
    costKind: msg.costKind || "",
    staged: Boolean(msg.staged),
  });
  const metaText = [tokStr, msg.staged ? `staged (${costStr})` : costStr].filter(Boolean).join(" · ");
  if (metaText) {
    const metaEl = document.createElement("span");
    metaEl.className = "provider-switch-meta";
    metaEl.textContent = metaText;
    right.appendChild(metaEl);
  }

  if (hasBody) {
    const caret = document.createElement("span");
    caret.className = "provider-switch-caret";
    caret.textContent = "▸";
    right.appendChild(caret);

    const body = document.createElement("div");
    body.className = "provider-switch-body";
    el._hydrated = false;
    const hydrate = () => {
      if (el._hydrated) return;
      el._hydrated = true;
      const pre = document.createElement("pre");
      pre.className = "provider-switch-brief";
      pre.textContent = brief;
      body.replaceChildren(pre);
    };
    head.append(left, right);
    el.append(head, body);
    return wireAnimatedDetails(el, { hydrate });
  } else {
    head.append(left, right);
    el.appendChild(head);
  }
  return el;
}

function buildForkBannerEl(msg, { detailKey = "" } = {}) {
  const brief = String(msg.briefMarkdown || "").trim();
  const hasBody = Boolean(brief);
  const el = document.createElement(hasBody ? "details" : "div");
  el.className = "fork-banner";
  if (msg.id) el.dataset.msgId = msg.id;
  if (hasBody && detailKey) el.dataset.detailKey = detailKey;

  const head = document.createElement(hasBody ? "summary" : "div");
  head.className = "fork-banner-head";

  const left = document.createElement("span");
  left.className = "fork-banner-left";

  const dot = document.createElement("span");
  dot.className = "fork-banner-dot";
  dot.setAttribute("aria-hidden", "true");

  const title = document.createElement("span");
  title.className = "fork-banner-title";
  title.textContent = `Forked from ${msg.parentTitle || "previous conversation"}`;

  left.append(dot, title);

  const right = document.createElement("span");
  right.className = "provider-switch-right";

  const metaLabel =
    msg.forkMode === "native"
      ? "native fork"
      : `${formatHandoffTokenShort(msg.estTokens || 0) || "0"} context`;
  const metaEl = document.createElement("span");
  metaEl.className = "provider-switch-meta";
  metaEl.textContent = metaLabel;
  right.appendChild(metaEl);

  if (hasBody) {
    const caret = document.createElement("span");
    caret.className = "provider-switch-caret";
    caret.textContent = "▸";
    right.appendChild(caret);

    const body = document.createElement("div");
    body.className = "provider-switch-body";
    el._hydrated = false;
    const hydrate = () => {
      if (el._hydrated) return;
      el._hydrated = true;
      const pre = document.createElement("pre");
      pre.className = "provider-switch-brief";
      pre.textContent = brief;
      body.replaceChildren(pre);
    };
    head.append(left, right);
    el.append(head, body);
    return wireAnimatedDetails(el, { hydrate });
  } else {
    head.append(left, right);
    el.appendChild(head);
  }
  return el;
}

const USER_COLLAPSE_MIN_LINES = 12;
const USER_COLLAPSE_MIN_CHARS = 700;
const USER_COLLAPSE_PREVIEW_LINES = 8;
const USER_COLLAPSE_PREVIEW_CHARS = 480;

function getUserCollapseInfo(rawText) {
  const norm = String(rawText || "").replace(/\r\n?/g, "\n").trim();
  const lineCount = norm ? norm.split("\n").length : 0;
  const charCount = norm.length;
  const collapsible = lineCount >= USER_COLLAPSE_MIN_LINES || charCount >= USER_COLLAPSE_MIN_CHARS;
  return { collapsible, lineCount, charCount };
}

function buildUserPreviewMarkdown(rawText) {
  const norm = String(rawText || "").replace(/\r\n?/g, "\n").trim();
  if (!norm) return "";
  const lines = norm.split("\n");
  let preview = lines.slice(0, USER_COLLAPSE_PREVIEW_LINES).join("\n");
  let truncated = lines.length > USER_COLLAPSE_PREVIEW_LINES;
  if (preview.length > USER_COLLAPSE_PREVIEW_CHARS) {
    let cut = preview.slice(0, USER_COLLAPSE_PREVIEW_CHARS);
    const lastSpace = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
    if (lastSpace > Math.floor(USER_COLLAPSE_PREVIEW_CHARS * 0.6)) {
      cut = cut.slice(0, lastSpace);
    }
    preview = cut.trimEnd();
    truncated = true;
  }
  let openFence = null;
  for (const ln of preview.split("\n")) {
    const tln = ln.trim();
    if (!openFence) {
      const fo = parseCodeFenceOpen(tln);
      if (fo && !fo.singleLine) openFence = { char: fo.char, len: fo.len };
    } else if (isCodeFenceClose(tln, openFence.char, openFence.len)) {
      openFence = null;
    }
  }
  if (openFence) {
    return `${preview}\n${openFence.char.repeat(openFence.len)}`;
  }
  return truncated ? `${preview}…` : preview;
}

function buildMessageEl(msg, { sessionId = "", isLastAssistant = false, isStreaming = false, fallbackChecklist = null } = {}) {
  if (msg.role === "fork_banner") {
    return buildForkBannerEl(msg, {
      detailKey: `${sessionId}:${msg.id || "fork"}`,
    });
  }
  if (msg.role === "provider_switch") {
    return buildProviderSwitchBannerEl(msg, {
      detailKey: `${sessionId}:${msg.id || "switch"}`,
    });
  }
  if (msg.role === "compaction") {
    return buildCompactionMarkerEl({
      manual: true,
      oldTokens: msg.oldTokens,
      newTokens: msg.newTokens,
      newTokensEstimated: msg.newTokensEstimated,
      id: msg.id || "",
    });
  }

  if (msg.role === "user") {
    const div = document.createElement("div");
    div.className = "msg-user";
    if (msg.id) div.dataset.msgId = msg.id;
    const body = document.createElement("div");
    body.className = "msg-user-body";
    const visibleChips = (msg.chips || []).filter(
      (ch) => !(ch.kind === "command" && userTextContainsCommand(msg.text, ch.label)),
    );
    if (visibleChips.length || msg.attachments?.length) {
      const chipsWrap = document.createElement("div");
      chipsWrap.className = "msg-user-chips";
      for (const ch of visibleChips) {
        const c = document.createElement("span");
        c.className = ch.kind === "command" ? "chip is-command" : "chip";
        c.textContent = ch.label;
        chipsWrap.appendChild(c);
      }
      for (const a of msg.attachments || []) {
        const c = document.createElement("span");
        c.className = "chip";
        c.textContent = a;
        chipsWrap.appendChild(c);
      }
      body.appendChild(chipsWrap);
    }

    const collapseInfo = getUserCollapseInfo(msg.text);
    const collapseKey = `${sessionId || "s"}:${msg.id || String(msg.text || "").slice(0, 40)}`;
    let isExpanded = !collapseInfo.collapsible || Boolean(state.expandedUserMessages.get(collapseKey));
    const mdOpts = {
      preserveLineBreaks: true,
      highlightSlash: true,
      allowedSlashCommands: getKnownSlashCommandSet(msg.chips),
    };
    const txt = document.createElement("div");
    txt.className = "prose msg-user-prose";
    txt.appendChild(
      renderMarkdownToFragment(
        isExpanded ? msg.text : buildUserPreviewMarkdown(msg.text),
        mdOpts,
      ),
    );
    body.appendChild(txt);

    if (collapseInfo.collapsible) {
      div.classList.add("is-collapsible");
      div.classList.toggle("is-collapsed", !isExpanded);
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "msg-user-collapse-btn";
      const collapsedLabel =
        collapseInfo.lineCount >= USER_COLLAPSE_MIN_LINES
          ? `▾ Show all · ${collapseInfo.lineCount} lines`
          : `▾ Show more · ${formatTurnTokensCompact(collapseInfo.charCount)} chars`;
      toggleBtn.textContent = isExpanded ? "▴ Show less" : collapsedLabel;
      toggleBtn.setAttribute("aria-expanded", String(isExpanded));
      toggleBtn.addEventListener("click", () => {
        const anchor = beginBottomScrollAnchor(div);
        isExpanded = !isExpanded;
        state.expandedUserMessages.set(collapseKey, isExpanded);
        div.classList.toggle("is-collapsed", !isExpanded);
        toggleBtn.setAttribute("aria-expanded", String(isExpanded));
        toggleBtn.textContent = isExpanded ? "▴ Show less" : collapsedLabel;
        txt.replaceChildren(
          renderMarkdownToFragment(
            isExpanded ? msg.text : buildUserPreviewMarkdown(msg.text),
            mdOpts,
          ),
        );
        anchor.snap(isExpanded ? "open" : "close");
      });
      body.appendChild(toggleBtn);
    }

    div.appendChild(body);
    const copyText = getUserMessageCopyText(msg);
    if (copyText) {
      const actions = document.createElement("div");
      actions.className = "msg-actions msg-actions-user";
      actions.appendChild(
        createMessageCopyButton({
          text: copyText,
          label: "Copy prompt",
          copiedLabel: "Prompt copied",
        }),
      );
      div.appendChild(actions);
    }
    return div;
  }

  const wrap = document.createElement("article");
  wrap.className = "msg-assistant";
  if (msg.id) wrap.dataset.msgId = msg.id;

  const specs = buildAssistantChildSpecs(msg, { sessionId, isLastAssistant, isStreaming, fallbackChecklist });
  for (const spec of specs) {
    const node = spec.build();
    if (!node) continue;
    node._blockKey = spec.key;
    node._blockSig = spec.sig;
    wrap.appendChild(node);
  }

  return wrap;
}

async function loadOlderMessages() {
  const sess = state.activeSession;
  if (!sess || !sess.hasMore || state.loadingOlder) return;
  cancelScrollPin();
  state.loadingOlder = true;
  renderMessages({ preserveScroll: true });

  const prevHeight = messageScrollEl.scrollHeight;
  const prevTop = messageScrollEl.scrollTop;
  const sid = sess.sessionId;
  const beforeCursor = sess.nextBefore ?? sess.startIndex;
  try {
    const older = await apiFetch(
      appendNodeIdQuery(
        `/api/sessions/${encodeURIComponent(sid)}/history?cwd=${encodeURIComponent(sess.cwd)}&limit=${PAGE_LIMIT}&before=${encodeURIComponent(beforeCursor)}`,
        getSessionNodeId(sess),
      ),
    );
    if (state.activeChatId !== sid) return;
    const prevIds = new Set(sess.messages.map((m) => m.id));
    const prepended = (older.messages || []).filter((m) => !prevIds.has(m.id));
    sess.messages = [...prepended, ...sess.messages];
    sess.startIndex = older.startIndex ?? Math.max(0, sess.startIndex - prepended.length);
    sess.nextBefore = older.nextBefore ?? sess.startIndex;
    sess.remainingTurns = older.remainingTurns ?? sess.startIndex;
    sess.hasMore = Boolean(older.hasMore);
    sess.totalMessages = older.totalMessages ?? sess.totalMessages;
    state.loadingOlder = false;
    renderMessages({ preserveScroll: true });
    const addedHeight = messageScrollEl.scrollHeight - prevHeight;
    messageScrollEl.scrollTop = prevTop + Math.max(0, addedHeight);
  } catch (err) {
    state.loadingOlder = false;
    renderMessages({ preserveScroll: true });
    showToast(err.message);
  }
}

let workingElapsedTimer = null;

function formatElapsedCompact(ms) {
  const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function deriveWorkingPhase(sess) {
  if (!sess) return { label: "Working", detail: "", kind: "working" };
  if (sess.compacting) {
    return { label: "Compacting context", detail: "", kind: "compacting" };
  }
  if (sess.pendingPermissions?.length) {
    return { label: "Waiting for approval", detail: "", kind: "waiting" };
  }
  if (sess.pendingQuestions?.length) {
    return { label: "Waiting for your answer", detail: "", kind: "waiting" };
  }

  const msgs = sess.messages || [];
  let tailAsst = null;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i]?.role === "assistant") {
      tailAsst = msgs[i];
      break;
    }
  }
  const blocks = tailAsst?.blocks || [];
  for (let i = blocks.length - 1; i >= 0; i--) {
    const blk = blocks[i];
    if (!blk) continue;
    if (blk.type === "question" && !blk.resolved) {
      return { label: "Waiting for your answer", detail: "", kind: "waiting" };
    }
    if (blk.type === "subagents" && blk.items?.some((it) => it.status === "running")) {
      const running = blk.items.filter((it) => it.status === "running");
      const lastRole = running[running.length - 1]?.role || "";
      return {
        label: "Coordinating subagents",
        detail: running.length > 1 ? `${running.length} active` : lastRole,
        kind: "subagents",
      };
    }
    if (blk.type === "commands" && blk.items?.some((it) => it.exitCode === null)) {
      const runningCmd = [...blk.items].reverse().find((it) => it.exitCode === null)?.command || "";
      return {
        label: "Running command",
        detail: runningCmd.length > 44 ? `${runningCmd.slice(0, 43)}…` : runningCmd,
        kind: "command",
      };
    }
    if (blk.type === "reads" && blk.items?.some((it) => it.status === "in_progress")) {
      const curFile = [...blk.items].reverse().find((it) => it.status === "in_progress")?.file || "";
      return {
        label: "Exploring files",
        detail: curFile ? truncatePathTail(curFile, 36) : "",
        kind: "read",
      };
    }
    if (blk.type === "edit" && blk.status && blk.status !== "completed" && blk.status !== "failed") {
      return {
        label: "Editing file",
        detail: blk.file ? truncatePathTail(blk.file, 36) : "",
        kind: "edit",
      };
    }
    if (blk.type === "plan_mode" && blk.status === "pending") {
      return {
        label: blk.action === "enter" ? "Entering plan mode" : "Exiting plan mode",
        detail: "",
        kind: "working",
      };
    }
    if (blk.type === "tool" && (blk.status === "pending" || blk.status === "in_progress")) {
      const name = blk.name || "tool";
      const det = blk.detail ? (blk.detail.includes("/") ? truncatePathTail(blk.detail, 36) : blk.detail) : "";
      return {
        label: `Running ${name}`,
        detail: det,
        kind: "tool",
      };
    }
  }

  const lastBlk = blocks[blocks.length - 1];
  if (lastBlk?.type === "thinking") {
    return { label: "Thinking", detail: "", kind: "thinking" };
  }
  if (lastBlk?.type === "prose") {
    return { label: "Writing response", detail: "", kind: "writing" };
  }
  return { label: "Working", detail: "", kind: "working" };
}

function syncWorkingElapsedTimer(sess) {
  if (workingElapsedTimer) {
    window.clearInterval(workingElapsedTimer);
    workingElapsedTimer = null;
  }
  if (!sess?.busy || !sess.sessionId || sess.sessionId !== state.activeChatId) return;
  if (!sess.busyStartedAt) sess.busyStartedAt = Date.now();
  workingElapsedTimer = window.setInterval(() => {
    const active = state.activeSession;
    if (!active?.busy || active.sessionId !== state.activeChatId) {
      if (workingElapsedTimer) {
        window.clearInterval(workingElapsedTimer);
        workingElapsedTimer = null;
      }
      return;
    }
    const elapsedEl = messageListEl?.querySelector(".working-elapsed");
    if (elapsedEl) {
      elapsedEl.textContent = formatElapsedCompact(Date.now() - (active.busyStartedAt || Date.now()));
    }
  }, 1000);
}

function syncTailStreamingElements(sess) {
  const perms = Array.isArray(sess?.pendingPermissions) ? sess.pendingPermissions : [];
  const nextPermSig = perms.map((p) => p?.requestId || "").join("\u0000");
  const existingPerms = Array.from(messageListEl.querySelectorAll(".permission-card"));
  const prevPermSig = existingPerms.map((el) => el.dataset?.requestId || "").join("\u0000");
  let streamRow = messageListEl.querySelector(".streaming-row");

  if (prevPermSig !== nextPermSig) {
    existingPerms.forEach((el) => el.remove());
    for (const perm of perms) {
      const card = renderPermissionCard(perm);
      if (streamRow) messageListEl.insertBefore(card, streamRow);
      else messageListEl.appendChild(card);
    }
  }

  const liveQs = Array.isArray(sess?.pendingQuestions) ? sess.pendingQuestions : [];
  const existingLiveQs = Array.from(messageListEl.querySelectorAll(".question-card")).filter((el) =>
    el.classList.contains("is-live"),
  );
  const wantedQIds = new Set(liveQs.map((q) => q?.requestId || "").filter(Boolean));
  const existingQById = new Map();
  for (const el of existingLiveQs) {
    const rid = el.dataset?.requestId || "";
    if (!rid || !wantedQIds.has(rid)) {
      el.remove();
    } else {
      existingQById.set(rid, el);
    }
  }
  for (const qReq of liveQs) {
    if (!qReq?.requestId || existingQById.has(qReq.requestId)) continue;
    const card = renderLiveQuestionCard(qReq);
    if (streamRow) messageListEl.insertBefore(card, streamRow);
    else messageListEl.appendChild(card);
  }

  const isBusy = Boolean(sess?.busy);
  const asstEls = messageListEl.querySelectorAll(".msg-assistant");
  const lastAsstEl = isBusy && asstEls.length ? asstEls[asstEls.length - 1] : null;
  for (const el of asstEls) {
    el.classList.toggle("is-streaming", el === lastAsstEl);
  }

  const phase = isBusy ? deriveWorkingPhase(sess) : null;
  const lastThink =
    isBusy && phase?.kind === "thinking" && lastAsstEl
      ? (() => {
          const thinkCards = lastAsstEl.querySelectorAll(".thinking-card");
          return thinkCards.length ? thinkCards[thinkCards.length - 1] : null;
        })()
      : null;
  messageListEl.querySelectorAll(".thinking-card").forEach((el) => {
    el.classList.toggle("is-streaming", el === lastThink);
  });

  if (!isBusy) {
    if (streamRow) streamRow.remove();
    syncWorkingElapsedTimer(sess);
    return;
  }

  if (!sess.busyStartedAt) sess.busyStartedAt = Date.now();
  const wantIndicator = phase.kind === "waiting" ? "wait" : "spin";

  if (!streamRow) {
    streamRow = document.createElement("div");
    streamRow.className = "streaming-row";
  }
  streamRow.dataset.phase = phase.kind;

  if (streamRow.dataset.indicator !== wantIndicator || !streamRow._indicatorEl) {
    let indicatorEl;
    if (wantIndicator === "wait") {
      indicatorEl = document.createElement("span");
      indicatorEl.className = "working-wait-dot";
      indicatorEl.setAttribute("aria-hidden", "true");
    } else {
      indicatorEl = document.createElement("progress");
      indicatorEl.className = "working-spinner";
      indicatorEl.setAttribute("aria-label", "Agent working");
    }
    if (streamRow._indicatorEl?.parentNode === streamRow) {
      streamRow._indicatorEl.replaceWith(indicatorEl);
    } else {
      streamRow.insertBefore(indicatorEl, streamRow.firstChild || null);
    }
    streamRow._indicatorEl = indicatorEl;
    streamRow.dataset.indicator = wantIndicator;
  }

  if (!streamRow._labelEl) {
    streamRow._labelEl = document.createElement("span");
    streamRow._labelEl.className = "working-label";
    if (streamRow._indicatorEl?.nextSibling) {
      streamRow.insertBefore(streamRow._labelEl, streamRow._indicatorEl.nextSibling);
    } else {
      streamRow.appendChild(streamRow._labelEl);
    }
  }
  const nextLabelText = `${phase.label}...`;
  if (streamRow._labelEl.textContent !== nextLabelText) {
    streamRow._labelEl.textContent = nextLabelText;
  }

  if (phase.detail) {
    if (!streamRow._detailEl) {
      streamRow._detailEl = document.createElement("span");
      streamRow._detailEl.className = "working-detail truncate";
      if (streamRow._elapsedEl?.parentNode === streamRow) {
        streamRow.insertBefore(streamRow._detailEl, streamRow._elapsedEl);
      } else {
        streamRow.appendChild(streamRow._detailEl);
      }
    }
    if (streamRow._detailEl.textContent !== phase.detail) {
      streamRow._detailEl.textContent = phase.detail;
      streamRow._detailEl.title = phase.detail;
    }
  } else if (streamRow._detailEl) {
    streamRow._detailEl.remove();
    streamRow._detailEl = null;
  }

  if (!streamRow._elapsedEl) {
    streamRow._elapsedEl = document.createElement("span");
    streamRow._elapsedEl.className = "working-elapsed tabular";
    streamRow.appendChild(streamRow._elapsedEl);
  }
  const elapsedText = formatElapsedCompact(Date.now() - sess.busyStartedAt);
  if (streamRow._elapsedEl.textContent !== elapsedText) {
    streamRow._elapsedEl.textContent = elapsedText;
  }

  if (messageListEl.lastChild !== streamRow) {
    messageListEl.appendChild(streamRow);
  }
  syncWorkingElapsedTimer(sess);
}

const TAIL_PATCH_MIN_INTERVAL_MS = 65;
let tailRafPending = false;
let tailThrottleTimer = null;
let lastTailPatchAt = 0;
let pendingTailScrollMode = "none";

function flushTailPatch() {
  tailRafPending = false;
  lastTailPatchAt = Date.now();
  const scrollMode = pendingTailScrollMode;
  pendingTailScrollMode = "none";
  const sess = state.activeSession;
  if (!sess) return;
  if (
    !sess.messages.length ||
    messageListEl.querySelector(".chat-welcome") ||
    messageListEl.querySelector(".new-chat-draft") ||
    messageListEl.querySelector(".pane-empty")
  ) {
    renderMessages({
      preserveScroll: scrollMode !== "smooth",
      smoothScroll: scrollMode === "smooth",
    });
    return;
  }

  const dist = messageScrollEl.scrollHeight - messageScrollEl.scrollTop - messageScrollEl.clientHeight;
  const wasNearBottom = dist < 90;
  const clCtx = getMessageChecklistContext(sess);
  const existingById = new Map();
  for (const node of Array.from(messageListEl.childNodes || [])) {
    if (node?.dataset?.msgId) existingById.set(node.dataset.msgId, node);
  }

  // Render every trailing message missing from the DOM (not just messages[length - 1]),
  // so a user_message and first assistant chunk arriving in the same animation frame both mount cleanly.
  const msgs = sess.messages;
  let startIdx = msgs.length - 1;
  while (startIdx > 0) {
    const prevMsg = msgs[startIdx - 1];
    if (prevMsg?.id && existingById.has(prevMsg.id)) break;
    startIdx--;
    if (msgs.length - startIdx > 12) {
      renderMessages({
        preserveScroll: scrollMode !== "smooth",
        smoothScroll: scrollMode === "smooth",
      });
      return;
    }
  }

  const findInsertAnchor = () =>
    Array.from(messageListEl.childNodes || []).find(
      (n) =>
        n?.classList?.contains?.("permission-card") ||
        (n?.classList?.contains?.("question-card") && n?.classList?.contains?.("is-live")) ||
        n?.classList?.contains?.("streaming-row"),
    ) || null;

  for (let i = startIdx; i < msgs.length; i++) {
    const curMsg = msgs[i];
    if (!curMsg) continue;
    const isLastMsg = i === msgs.length - 1;
    const isStreaming = Boolean(sess.busy) && curMsg.role === "assistant" && isLastMsg;
    const existingEl = curMsg.id ? existingById.get(curMsg.id) || null : null;
    if (existingEl && curMsg.role === "assistant" && existingEl.classList?.contains("msg-assistant")) {
      patchAssistantMessageEl(existingEl, curMsg, {
        sessionId: sess.sessionId,
        isLastAssistant: i === clCtx.lastAssistantIdx,
        isStreaming,
        fallbackChecklist: clCtx.fallbackChecklist,
      });
    } else if (existingEl && curMsg.role === "user") {
      continue;
    } else {
      const newEl = buildMessageEl(curMsg, {
        sessionId: sess.sessionId,
        isLastAssistant: i === clCtx.lastAssistantIdx,
        isStreaming,
        fallbackChecklist: clCtx.fallbackChecklist,
      });
      if (existingEl) {
        copyDetailsOpenState(existingEl, newEl);
        cancelDetailsAnimations(existingEl);
        existingEl.replaceWith(newEl);
      } else {
        const insertBeforeEl = findInsertAnchor();
        if (insertBeforeEl) messageListEl.insertBefore(newEl, insertBeforeEl);
        else messageListEl.appendChild(newEl);
      }
      if (curMsg.id) existingById.set(curMsg.id, newEl);
    }
  }

  syncTailStreamingElements(sess);
  activeChatTitleEl.textContent = sess.title || "Conversation";
  if (scrollMode === "smooth") {
    scrollChatToBottom({ smooth: true, pinMs: 650 });
  } else if (wasNearBottom && !messageScrollEl.classList?.contains?.("is-animating-disclosure")) {
    messageScrollEl.scrollTop = messageScrollEl.scrollHeight;
  }
  updateScrollBottomButton();
}

function scheduleTailPatch({ immediate = false, scrollMode = "sticky" } = {}) {
  if (scrollMode === "smooth") {
    pendingTailScrollMode = "smooth";
  } else if (pendingTailScrollMode === "none" && scrollMode) {
    pendingTailScrollMode = scrollMode;
  }
  if (immediate) {
    if (tailThrottleTimer) {
      window.clearTimeout(tailThrottleTimer);
      tailThrottleTimer = null;
    }
    if (!tailRafPending) {
      tailRafPending = true;
      requestAnimationFrame(flushTailPatch);
    }
    return;
  }
  if (tailRafPending || tailThrottleTimer) return;
  const wait = TAIL_PATCH_MIN_INTERVAL_MS - (Date.now() - lastTailPatchAt);
  if (wait > 0) {
    tailThrottleTimer = window.setTimeout(() => {
      tailThrottleTimer = null;
      scheduleTailPatch({ immediate: true, scrollMode: pendingTailScrollMode || "sticky" });
    }, wait);
    return;
  }
  tailRafPending = true;
  requestAnimationFrame(flushTailPatch);
}

let activeScrollPinStop = null;

function cancelScrollPin() {
  if (activeScrollPinStop) {
    activeScrollPinStop();
    activeScrollPinStop = null;
  }
}

function scrollChatToBottom({ smooth = false, pinMs = 650 } = {}) {
  if (!messageScrollEl) return;
  cancelScrollPin();

  const snapBottom = () => {
    if (!messageScrollEl) return;
    messageScrollEl.scrollTop = messageScrollEl.scrollHeight;
    updateScrollBottomButton();
  };

  if (smooth) {
    messageScrollEl.scrollTo({ top: messageScrollEl.scrollHeight, behavior: "smooth" });
    updateScrollBottomButton();
  } else {
    snapBottom();
  }

  if (!pinMs || pinMs <= 0) return;

  let active = true;
  let raf1 = 0;
  let raf2 = 0;
  let ro = null;
  let timer = 0;
  let onScrollEnd = null;

  const stop = () => {
    if (!active) return;
    active = false;
    if (raf1) cancelAnimationFrame(raf1);
    if (raf2) cancelAnimationFrame(raf2);
    if (timer) clearTimeout(timer);
    ro?.disconnect();
    messageScrollEl?.removeEventListener("wheel", stop);
    messageScrollEl?.removeEventListener("touchstart", stop);
    messageScrollEl?.removeEventListener("pointerdown", stop);
    if (onScrollEnd) {
      messageScrollEl?.removeEventListener("scrollend", onScrollEnd);
    }
    window.removeEventListener("keydown", onKeyCancel);
    if (activeScrollPinStop === stop) activeScrollPinStop = null;
  };

  const onKeyCancel = (e) => {
    if (e.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || "")) return;
    if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home" || e.key === " ") {
      stop();
    }
  };

  activeScrollPinStop = stop;
  messageScrollEl.addEventListener("wheel", stop, { passive: true });
  messageScrollEl.addEventListener("touchstart", stop, { passive: true });
  messageScrollEl.addEventListener("pointerdown", stop, { passive: true });
  window.addEventListener("keydown", onKeyCancel);

  if (smooth) {
    onScrollEnd = () => {
      if (!active) return;
      snapBottom();
      stop();
    };
    messageScrollEl.addEventListener("scrollend", onScrollEnd, { once: true });
  } else {
    raf1 = requestAnimationFrame(() => {
      if (!active) return;
      snapBottom();
      raf2 = requestAnimationFrame(() => {
        if (active) snapBottom();
      });
    });

    if (typeof ResizeObserver === "function") {
      ro = new ResizeObserver(() => {
        if (active) snapBottom();
      });
      if (messageListEl) ro.observe(messageListEl);
      ro.observe(messageScrollEl);
    }

    document.fonts?.ready
      ?.then(() => {
        if (active) snapBottom();
      })
      .catch(() => {});
  }

  timer = window.setTimeout(() => {
    if (!active) return;
    if (!smooth) snapBottom();
    stop();
  }, pinMs);
}

const SCROLL_MEMORY_LIMIT = 80;

function saveScrollPositionForSession(sessionId) {
  if (!sessionId || !messageScrollEl) return;
  if (state.activeSession?.sessionId !== sessionId) return;
  const kids = Array.from(messageListEl?.childNodes || []);
  if (
    kids.length === 1 &&
    (kids[0]?.classList?.contains?.("pane-empty") || kids[0]?.classList?.contains?.("pane-error"))
  ) {
    return;
  }
  const maxScroll = Math.max(0, messageScrollEl.scrollHeight - messageScrollEl.clientHeight);
  const scrollTop = Math.max(0, Math.min(messageScrollEl.scrollTop, maxScroll));
  const dist = maxScroll - scrollTop;
  const atBottom = maxScroll <= 0 || dist < 90;
  if (state.scrollPositions.has(sessionId)) {
    state.scrollPositions.delete(sessionId);
  }
  state.scrollPositions.set(sessionId, { scrollTop, atBottom });
  while (state.scrollPositions.size > SCROLL_MEMORY_LIMIT) {
    const oldestKey = state.scrollPositions.keys().next().value;
    if (!oldestKey) break;
    state.scrollPositions.delete(oldestKey);
  }
}

function clearScrollPositionForSession(sessionId) {
  if (!sessionId) return;
  state.scrollPositions.delete(sessionId);
}

function restoreScrollPositionForSession(sessionId) {
  if (!sessionId || !messageScrollEl) return false;
  const saved = state.scrollPositions.get(sessionId);
  if (!saved || saved.atBottom) return false;
  cancelScrollPin();
  const apply = () => {
    if (!messageScrollEl || state.activeChatId !== sessionId) return 0;
    const maxScroll = Math.max(0, messageScrollEl.scrollHeight - messageScrollEl.clientHeight);
    const nextTop = Math.max(0, Math.min(saved.scrollTop, maxScroll));
    messageScrollEl.scrollTop = nextTop;
    updateScrollBottomButton();
    return nextTop;
  };
  const appliedTop = apply();
  requestAnimationFrame(() => {
    if (!messageScrollEl || state.activeChatId !== sessionId) return;
    if (Math.abs(messageScrollEl.scrollTop - appliedTop) <= 1) {
      apply();
    }
  });
  return true;
}

function renderMessages({ preserveScroll = true, smoothScroll = false, restoreSessionScroll = false } = {}) {
  if (tailThrottleTimer) {
    window.clearTimeout(tailThrottleTimer);
    tailThrottleTimer = null;
  }
  const sess = state.activeSession;
  syncActiveChatHeaderControls();
  if (!sess) {
    syncWorkingElapsedTimer(null);
    if (state.draftNewChat) {
      activeChatTitleEl.textContent = "New chat";
      if (state.creatingNewChat) {
        activeChatCwdEl.textContent = `Starting ${state.creatingNewChat.name || "project"}...`;
        activeChatCwdEl.title = activeChatCwdEl.textContent;
      } else if (state.draftProject) {
        const dpNodeId = getSessionNodeId(state.draftProject);
        const remoteSuffix =
          dpNodeId !== "local"
            ? ` · ${state.draftProject.nodeLabel || getNodeLabel(dpNodeId)}`
            : "";
        const pathLabel = state.draftProject.cwd
          ? contractPath(state.draftProject.cwd)
          : "No folder";
        const projTitle = state.draftProject.name || pathLabel;
        activeChatCwdEl.textContent = `${projTitle}${remoteSuffix} · ${pathLabel}`;
        activeChatCwdEl.title = state.draftProject.cwd
          ? contractPath(state.draftProject.cwd)
          : "No folder";
      } else {
        activeChatCwdEl.textContent = "Select a project below";
        activeChatCwdEl.title = activeChatCwdEl.textContent;
      }
      messageListEl.replaceChildren(renderNewChatDraftStage());
    } else {
      activeChatTitleEl.textContent = "AgyRemote";
      activeChatCwdEl.textContent = contractPath(getActiveCwd());
      activeChatCwdEl.title = activeChatCwdEl.textContent;
      messageListEl.replaceChildren(renderWelcomeEmptyState());
    }
    requestAnimationFrame(updateScrollBottomButton);
    return;
  }

  const prevScrollTop = messageScrollEl.scrollTop || 0;
  const distFromBottom =
    messageScrollEl.scrollHeight - prevScrollTop - messageScrollEl.clientHeight;
  const wasNearBottom = !preserveScroll || distFromBottom < 90;

  activeChatTitleEl.textContent = sess.title || "Conversation";
  activeChatCwdEl.textContent = formatActiveChatSubtitle(sess);
  activeChatCwdEl.title = formatActiveChatSubtitleTitle(sess);

  const frag = document.createDocumentFragment();
  if (sess.hasMore) {
    const moreWrap = document.createElement("div");
    moreWrap.className = "load-older-wrap";
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "load-older-btn";
    moreBtn.disabled = state.loadingOlder;
    const earlierCount = sess.remainingTurns ?? sess.startIndex ?? 0;
    moreBtn.textContent = state.loadingOlder
      ? "Loading..."
      : earlierCount > 0
        ? `Load older messages (${earlierCount} earlier)`
        : "Load older messages";
    moreBtn.addEventListener("click", loadOlderMessages);
    moreWrap.appendChild(moreBtn);
    frag.appendChild(moreWrap);
  }

  if (!sess.messages.length) {
    const empty = document.createElement("div");
    empty.className = "chat-welcome";
    const h2 = document.createElement("h2");
    h2.textContent = "New conversation";
    const p = document.createElement("p");
    const targetSpan = document.createElement("span");
    targetSpan.textContent = sess.cwd ? contractPath(sess.cwd) : formatActiveChatSubtitle(sess);
    p.append(document.createTextNode(sess.cwd ? "Workspace: " : "Project: "), targetSpan);
    empty.append(h2, p);
    frag.appendChild(empty);
  }

  const msgs = sess.messages || [];
  const clCtx = getMessageChecklistContext(sess);
  msgs.forEach((msg, idx) => {
    const isStreaming = Boolean(sess.busy) && msg.role === "assistant" && idx === msgs.length - 1;
    frag.appendChild(
      buildMessageEl(msg, {
        sessionId: sess.sessionId,
        isLastAssistant: idx === clCtx.lastAssistantIdx,
        isStreaming,
        fallbackChecklist: clCtx.fallbackChecklist,
      }),
    );
  });

  if (isPendingSwitchActiveForSession(sess)) {
    const sw = state.pendingBackendSwitch;
    const targetMeta = getPendingSwitchTargetMeta(sw);
    frag.appendChild(
      buildProviderSwitchBannerEl(
        {
          id: "staged-switch",
          staged: true,
          fromProvider: sw.fromProvider,
          toProvider: sw.toProvider,
          fromModelLabel: sw.fromModelLabel || "",
          toModelLabel: targetMeta.toModelLabel,
          estTokens: sw.stats?.estTokens || 0,
          estCostUsd: sw.costEstimate?.estCostUsd ?? null,
          costKind: sw.costEstimate?.costKind || "",
          costRecorded: false,
          briefMarkdown: sw.markdown || "",
        },
        { detailKey: `${sess.sessionId}:staged-switch` },
      ),
    );
  }

  if (messageListEl) {
    copyDetailsOpenState(messageListEl, frag);
    cancelDetailsAnimations(messageListEl);
  }
  messageListEl.replaceChildren(frag);
  syncTailStreamingElements(sess);
  if (restoreSessionScroll && restoreScrollPositionForSession(sess.sessionId)) {
    return;
  }
  if (!preserveScroll) {
    scrollChatToBottom({ smooth: Boolean(smoothScroll), pinMs: 650 });
  } else if (wasNearBottom) {
    scrollChatToBottom({ smooth: Boolean(smoothScroll), pinMs: smoothScroll ? 650 : 200 });
  } else {
    if (prevScrollTop > 0) {
      messageScrollEl.scrollTop = prevScrollTop;
    }
    requestAnimationFrame(updateScrollBottomButton);
  }
}

function isEphemeralTempPath(rawPath) {
  const norm = normalizeProjectKey(rawPath);
  return (
    norm === "/tmp" ||
    norm.startsWith("/tmp/") ||
    norm === "/private/tmp" ||
    norm.startsWith("/private/tmp/") ||
    norm === "/var/tmp" ||
    norm.startsWith("/var/tmp/") ||
    norm === "/private/var/tmp" ||
    norm.startsWith("/private/var/tmp/")
  );
}

const draftProjectOptionMap = new Map();

function readLastDraftProject() {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(LAST_DRAFT_PROJECT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const key = typeof parsed.key === "string" ? parsed.key.trim() : "";
    const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
    const cwd = typeof parsed.cwd === "string" ? parsed.cwd.trim() : "";
    if (!key && !id && !cwd) return null;
    return {
      key,
      id,
      nodeId:
        typeof parsed.nodeId === "string" && parsed.nodeId.trim()
          ? parsed.nodeId.trim()
          : "local",
      cwd,
      name: typeof parsed.name === "string" ? parsed.name.trim() : "",
    };
  } catch {
    return null;
  }
}

function saveLastDraftProject(proj) {
  if (!proj || typeof proj !== "object") return;
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(
      LAST_DRAFT_PROJECT_STORAGE_KEY,
      JSON.stringify({
        key: proj.key || "",
        id: proj.id || "",
        nodeId: getSessionNodeId(proj),
        cwd: proj.cwd || "",
        name: proj.name || "",
      }),
    );
  } catch {
    // Ignore storage write errors
  }
}

function findPreferredLinuxNodeId() {
  const localLabel = String(getLocalNodeLabel() || "").toLowerCase();
  const localPlatform = String(getNodeDefaults("local").platform || "").toLowerCase();
  if (localLabel.includes("linux") || localPlatform === "linux") {
    return "local";
  }
  const nodes = Array.isArray(state.nodes) ? state.nodes : [];
  const onlineLinux = nodes.find(
    (n) =>
      n?.online &&
      (String(n.label || "").toLowerCase().includes("linux") ||
        String(n.platform || "").toLowerCase() === "linux"),
  );
  if (onlineLinux) return onlineLinux.id;
  const anyLinux = nodes.find(
    (n) =>
      String(n.label || "").toLowerCase().includes("linux") ||
      String(n.platform || "").toLowerCase() === "linux",
  );
  if (anyLinux) return anyLinux.id;
  return "local";
}

function looksLikeFsPath(raw) {
  const s = String(raw || "").trim();
  if (!s) return false;
  return (
    s === "~" ||
    s.startsWith("~/") ||
    s.startsWith("~\\") ||
    s.startsWith("/") ||
    s.startsWith("./") ||
    s.startsWith("../") ||
    s.startsWith("\\\\") ||
    /^[a-zA-Z]:[\\/]/.test(s)
  );
}

function isDraftOptionOnline(opt) {
  if (!opt) return false;
  const nid = opt.nodeId || "local";
  return nid === "local" || Boolean(opt.nodeOnline);
}

function draftPathMatchKey(nid, rawPath) {
  const s = String(rawPath || "").trim();
  if (!s) return "";
  const isWin =
    getNodeDefaults(nid || "local").platform === "win32" ||
    /^[a-zA-Z]:/.test(s) ||
    s.startsWith("\\\\");
  let norm = s;
  if (norm.length > 1 && !/^[a-zA-Z]:[\\/]?$/.test(norm)) {
    norm = norm.replace(/[\\/]+$/, "");
  }
  return isWin ? norm.replace(/\//g, "\\").toLowerCase() : norm;
}

function isSameDraftProject(a, b) {
  if (!a || !b) return false;
  const na = getSessionNodeId(a);
  const nb = getSessionNodeId(b);
  if (na !== nb) return false;
  if (a.id && b.id && a.id === b.id) return true;
  if (a.key && b.key && a.key === b.key) return true;
  if (a.cwd && b.cwd) {
    return draftPathMatchKey(na, a.cwd) === draftPathMatchKey(nb, b.cwd);
  }
  return false;
}

function buildDraftProjectOptions({ deviceFilter = null } = {}) {
  const byKey = new Map();
  const coveredPaths = new Set();
  const pathKey = (nid, rawPath) => `${nid || "local"}:${normalizeProjectKey(rawPath)}`;

  const sessStatsByKey = new Map();
  const sessStatsById = new Map();
  const sessStatsByPath = new Map();
  const bumpStat = (map, k, ts) => {
    if (!k) return;
    const cur = map.get(k) || { count: 0, latestTs: 0 };
    cur.count += 1;
    if (ts > cur.latestTs) cur.latestTs = ts;
    map.set(k, cur);
  };
  for (const s of state.sessions || []) {
    if (!s) continue;
    const sNode = getSessionNodeId(s);
    const ts = Date.parse(s.updatedAt || 0) || 0;
    if (s.projectKey) bumpStat(sessStatsByKey, `${sNode}:${s.projectKey}`, ts);
    if (s.projectId) bumpStat(sessStatsById, `${sNode}:${s.projectId}`, ts);
    const sPath = normalizeProjectKey(s.projectCwd || s.cwd);
    if (sPath && sPath !== "__none__") bumpStat(sessStatsByPath, `${sNode}:${sPath}`, ts);
  }

  for (const p of state.projects || []) {
    if (!p || p.key === "__unassigned__" || p.id === "outside-of-project" || p.isTemp === true) {
      continue;
    }
    const isSqlProject = Boolean(p.id);
    const nodeId = getSessionNodeId(p);
    const nodeLabel = p.nodeLabel || getNodeLabel(nodeId);
    const nodeOnline = nodeId === "local" ? true : (p.nodeOnline ?? isNodeOnline(nodeId));
    const normCwd = p.cwd ? normalizeProjectKey(p.cwd) : "";

    if (!isSqlProject) {
      if (!p.cwd || p.cwdExists === false) continue;
      if (!normCwd || normCwd === "__none__" || isEphemeralTempPath(normCwd)) continue;
    }

    const key =
      p.key ||
      (nodeId === "local" ? p.id || normCwd : `node:${nodeId}:${p.id || normCwd}`);
    if (!key || byKey.has(key)) continue;

    // Only configured SQL/Antigravity projects own multi-folder workspace lists;
    // ad-hoc ws:* entries keep only their primary cwd so leaked extra dirs aren't attached to new chats.
    const rawWsPaths =
      isSqlProject && Array.isArray(p.workspacePaths)
        ? p.workspacePaths.filter((wp) => wp && !isEphemeralTempPath(wp))
        : p.cwd
          ? [p.cwd]
          : [];
    const workspacePaths = rawWsPaths.length ? [...new Set(rawWsPaths)] : p.cwd ? [p.cwd] : [];

    const st =
      sessStatsByKey.get(`${nodeId}:${key}`) ||
      (p.id ? sessStatsById.get(`${nodeId}:${p.id}`) : null) ||
      (normCwd && normCwd !== "__none__" ? sessStatsByPath.get(`${nodeId}:${normCwd}`) : null) ||
      null;
    const count = Math.max(Number(p.count || 0), st?.count || 0);
    const projUpdatedTs = Date.parse(p.updatedAt || 0) || 0;
    const latestTs = st?.latestTs ? st.latestTs : count > 0 ? projUpdatedTs : 0;

    byKey.set(key, {
      id: p.id || "",
      key,
      name: p.name || (p.cwd ? uriBaseLabel(p.cwd) : p.id),
      cwd: p.cwd || "",
      cwdExists: Boolean(p.cwd && p.cwdExists !== false),
      isSqlProject,
      source: p.source || (isSqlProject ? "antigravity" : "session"),
      nodeId,
      nodeLabel,
      nodeOnline,
      workspacePaths,
      count,
      latestTs,
      _projUpdatedTs: projUpdatedTs,
      isFiltered: state.workspaceFilter !== "all" && key === state.workspaceFilter,
    });
    if (normCwd && normCwd !== "__none__") {
      coveredPaths.add(pathKey(nodeId, normCwd));
    }
    if (isSqlProject) {
      for (const wp of workspacePaths) {
        const nw = normalizeProjectKey(wp);
        if (nw && nw !== "__none__") coveredPaths.add(pathKey(nodeId, nw));
      }
    }
  }

  const extraWorkspaces = [];
  for (const w of state.workspaces || []) {
    const rawPath = w?.path;
    if (!rawPath) continue;
    const nodeId = getSessionNodeId(w);
    const normPath = normalizeProjectKey(rawPath);
    if (!normPath || normPath === "__none__" || isEphemeralTempPath(normPath)) continue;
    const pk = pathKey(nodeId, normPath);
    if (coveredPaths.has(pk)) continue;
    coveredPaths.add(pk);
    extraWorkspaces.push({
      path: rawPath,
      nodeId,
      nodeLabel: w.nodeLabel || getNodeLabel(nodeId),
      nodeOnline: nodeId === "local" ? true : (w.nodeOnline ?? isNodeOnline(nodeId)),
      label: w.label || "",
    });
  }
  if (!byKey.size && !extraWorkspaces.length && state.settings.defaultCwd) {
    const defNorm = normalizeProjectKey(state.settings.defaultCwd);
    if (defNorm && defNorm !== "__none__" && !isEphemeralTempPath(defNorm)) {
      extraWorkspaces.push({
        path: state.settings.defaultCwd,
        nodeId: "local",
        nodeLabel: getLocalNodeLabel(),
        nodeOnline: true,
        label: "",
      });
    }
  }

  if (extraWorkspaces.length) {
    const labels = deriveProjectFolderLabels(extraWorkspaces.map((x) => x.path));
    for (const ew of extraWorkspaces) {
      const wsPath = ew.path;
      const wsKey = ew.nodeId === "local" ? `ws:${wsPath}` : `ws:${ew.nodeId}:${wsPath}`;
      if (byKey.has(wsKey)) continue;
      byKey.set(wsKey, {
        id: "",
        key: wsKey,
        name: labels.get(wsPath) || ew.label || uriBaseLabel(wsPath),
        cwd: wsPath,
        cwdExists: true,
        isSqlProject: false,
        source: "workspace",
        nodeId: ew.nodeId,
        nodeLabel: ew.nodeLabel,
        nodeOnline: ew.nodeOnline,
        workspacePaths: [wsPath],
        count: 0,
        latestTs: 0,
        _projUpdatedTs: 0,
        isFiltered: state.workspaceFilter !== "all" && wsKey === state.workspaceFilter,
      });
    }
  }

  let items = [...byKey.values()];
  const effectiveFilter = deviceFilter !== null ? deviceFilter : state.draftDeviceFilter;
  if (effectiveFilter && effectiveFilter !== "all") {
    items = items.filter((item) => item.nodeId === effectiveFilter);
  }
  items.sort((a, b) => {
    const fDiff = Number(Boolean(b.isFiltered)) - Number(Boolean(a.isFiltered));
    if (fDiff !== 0) return fDiff;
    const oDiff = Number(isDraftOptionOnline(b)) - Number(isDraftOptionOnline(a));
    if (oDiff !== 0) return oDiff;
    const sDiff = Number(Boolean(b.isSqlProject)) - Number(Boolean(a.isSqlProject));
    if (sDiff !== 0) return sDiff;
    const tsDiff = (b.latestTs || 0) - (a.latestTs || 0);
    if (tsDiff !== 0) return tsDiff;
    const cDiff = (b.count || 0) - (a.count || 0);
    if (cDiff !== 0) return cDiff;
    const pTsDiff = (b._projUpdatedTs || 0) - (a._projUpdatedTs || 0);
    if (pTsDiff !== 0) return pTsDiff;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
  return items.map(({ _projUpdatedTs, ...rest }) => rest);
}

function resolveDefaultDraftProject(options = null) {
  const allOptions = Array.isArray(options)
    ? options
    : buildDraftProjectOptions({ deviceFilter: "all" });

  // 1. Persisted last chosen project (if still online)
  const saved = readLastDraftProject();
  if (saved) {
    const savedNodeId = saved.nodeId || "local";
    const match =
      allOptions.find((o) => saved.key && o.key === saved.key) ||
      allOptions.find((o) => saved.id && o.nodeId === savedNodeId && o.id === saved.id) ||
      allOptions.find(
        (o) =>
          saved.cwd &&
          o.cwd &&
          o.nodeId === savedNodeId &&
          draftPathMatchKey(savedNodeId, o.cwd) === draftPathMatchKey(savedNodeId, saved.cwd),
      );
    if (match && isDraftOptionOnline(match)) {
      return match;
    }
    if (
      !match &&
      saved.cwd &&
      (savedNodeId === "local" || isNodeOnline(savedNodeId)) &&
      !isEphemeralTempPath(saved.cwd)
    ) {
      return {
        id: saved.id || "",
        key:
          saved.key ||
          (savedNodeId === "local" ? `custom:${saved.cwd}` : `custom:${savedNodeId}:${saved.cwd}`),
        name: saved.name || uriBaseLabel(saved.cwd) || contractPath(saved.cwd),
        cwd: saved.cwd,
        cwdExists: true,
        isSqlProject: Boolean(saved.id),
        source: saved.id ? "sql" : "custom",
        nodeId: savedNodeId,
        nodeLabel: getNodeLabel(savedNodeId),
        nodeOnline: true,
        workspacePaths: [saved.cwd],
        count: 0,
        latestTs: 0,
        isFiltered: false,
      };
    }
  }

  // 2. First-time default: prefer Linux device (if online)
  const linuxNodeId = findPreferredLinuxNodeId();
  const linuxOpts = allOptions.filter(
    (o) => o.nodeId === linuxNodeId && isDraftOptionOnline(o),
  );
  if (linuxOpts.length) {
    const filtered = linuxOpts.find((o) => o.isFiltered);
    if (filtered) return filtered;
    const linuxSql = linuxOpts.filter((o) => o.isSqlProject);
    if (linuxSql.length) {
      const anyActive = linuxSql.some((o) => (o.latestTs || 0) > 0 || (o.count || 0) > 0);
      if (!anyActive && state.settings.defaultCwd) {
        const defKey = draftPathMatchKey(linuxNodeId, state.settings.defaultCwd);
        const defMatch = linuxSql.find(
          (o) => o.cwd && draftPathMatchKey(linuxNodeId, o.cwd) === defKey,
        );
        if (defMatch) return defMatch;
      }
      return linuxSql[0];
    }
    return linuxOpts[0];
  }

  // 3. Fallback across all online devices
  const anyFiltered = allOptions.find((o) => isDraftOptionOnline(o) && o.isFiltered);
  if (anyFiltered) return anyFiltered;
  const anySql = allOptions.find((o) => isDraftOptionOnline(o) && o.isSqlProject);
  if (anySql) return anySql;
  const anyOnline = allOptions.find((o) => isDraftOptionOnline(o));
  if (anyOnline) return anyOnline;
  if (state.settings.defaultCwd) {
    return {
      id: "",
      key: `ws:${state.settings.defaultCwd}`,
      name: uriBaseLabel(state.settings.defaultCwd),
      cwd: state.settings.defaultCwd,
      cwdExists: true,
      isSqlProject: false,
      source: "defaultCwd",
      nodeId: "local",
      nodeLabel: getLocalNodeLabel(),
      nodeOnline: true,
      workspacePaths: [state.settings.defaultCwd],
      count: 0,
      latestTs: 0,
      isFiltered: false,
    };
  }
  return null;
}

function uriBaseLabel(rawPath) {
  const contracted = contractPath(rawPath);
  const parts = contracted.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] || contracted;
}

function syncDraftProjectSearchPlaceholder() {
  if (!draftProjectSearchEl) return;
  const nid =
    state.draftDeviceFilter && state.draftDeviceFilter !== "all"
      ? state.draftDeviceFilter
      : state.draftProject
        ? getSessionNodeId(state.draftProject)
        : findPreferredLinuxNodeId();
  const sep = getNodeDefaults(nid).pathSep;
  draftProjectSearchEl.placeholder =
    sep === "\\"
      ? "Search projects or enter path (e.g. C:\\Users\\...\\app)"
      : "Search projects or enter path (e.g. ~/Projects/app)";
}

function renderDraftProjectDeviceChips() {
  if (!draftProjectDeviceChipsEl) return;
  const nodes = Array.isArray(state.nodes) ? state.nodes : [];
  if (!nodes.length) {
    state.draftDeviceFilter = "all";
    draftProjectDeviceChipsEl.hidden = true;
    draftProjectDeviceChipsEl.replaceChildren();
    return;
  }
  if (
    state.draftDeviceFilter !== "all" &&
    state.draftDeviceFilter !== "local" &&
    !nodes.some((n) => n.id === state.draftDeviceFilter)
  ) {
    state.draftDeviceFilter = "all";
  }
  const items = [
    { id: "all", label: "All", online: true, isSpoke: false },
    { id: "local", label: getLocalNodeLabel(), online: true, isSpoke: false },
    ...nodes.map((n) => ({
      id: n.id,
      label: n.label || n.id,
      online: Boolean(n.online),
      isSpoke: true,
    })),
  ];
  const frag = document.createDocumentFragment();
  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "model-chip-btn";
    btn.dataset.keepPopover = "1";
    btn.dataset.deviceFilter = item.id;
    btn.setAttribute("aria-pressed", String(state.draftDeviceFilter === item.id));
    if (item.isSpoke) {
      const dot = document.createElement("span");
      dot.className = `status-dot${item.online ? "" : " is-offline"}`;
      dot.setAttribute("aria-hidden", "true");
      btn.appendChild(dot);
    }
    const lbl = document.createElement("span");
    lbl.className = "truncate";
    lbl.textContent = item.label;
    btn.appendChild(lbl);
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      state.draftDeviceFilter = item.id;
      if (state.draftProvider === "opencode" && !getOpenCodeAvailabilityForNode(item.id).available) {
        state.draftProvider = "agy";
      }
      syncComposerControls();
      renderAcpStatus();
    });
    frag.appendChild(btn);
  }
  draftProjectDeviceChipsEl.replaceChildren(frag);
  draftProjectDeviceChipsEl.hidden = false;
}

function renderDraftProjectList() {
  if (!draftProjectListEl) return;
  draftProjectOptionMap.clear();
  const options = buildDraftProjectOptions();
  const qRaw = String(state.draftProjectSearchQuery || "").trim();
  const q = qRaw.toLowerCase();

  const makeGroupHdr = (label) => {
    const hdr = document.createElement("div");
    hdr.className = "menu-group-label";
    hdr.textContent = label;
    return hdr;
  };

  const makeOptionRow = (proj, valueKey, { custom = false } = {}) => {
    draftProjectOptionMap.set(valueKey, proj);
    const projNodeId = proj.nodeId || "local";
    const isProjOffline = projNodeId !== "local" && !proj.nodeOnline;
    const projOcAvail =
      state.draftProvider === "opencode" ? getOpenCodeAvailabilityForNode(projNodeId) : null;
    const isProjNoOpenCode = Boolean(!isProjOffline && projOcAvail && !projOcAvail.available);
    const disabled = Boolean(state.creatingNewChat || isProjOffline || isProjNoOpenCode);
    const isChecked = !custom && isSameDraftProject(state.draftProject, proj);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `draft-project-option${custom ? " is-custom-path" : ""}${
      isProjOffline || isProjNoOpenCode ? " is-offline-node" : ""
    }`;
    btn.setAttribute("role", "menuitemradio");
    btn.setAttribute("aria-checked", String(isChecked));
    btn.dataset.value = valueKey;
    if (custom) btn.dataset.customPath = "1";
    btn.disabled = disabled;
    if (isProjOffline || isProjNoOpenCode) {
      btn.title = isProjOffline
        ? `${proj.nodeLabel || getNodeLabel(projNodeId)} is offline — reconnects automatically when awake`
        : projOcAvail.reason || `opencode acp not available on ${proj.nodeLabel || getNodeLabel(projNodeId)}`;
    }

    const col = document.createElement("span");
    col.className = "menu-item-col";

    const top = document.createElement("span");
    top.className = "draft-project-row-top";
    const nameEl = document.createElement("span");
    nameEl.className = "menu-item-title truncate";
    nameEl.textContent = custom ? `Use folder "${proj.cwd}"` : proj.name;
    top.appendChild(nameEl);
    if (projNodeId !== "local") {
      const nodeTag = document.createElement("span");
      nodeTag.className = `project-node-tag${proj.nodeOnline ? "" : " is-offline"}`;
      nodeTag.textContent = ` · ${proj.nodeLabel || getNodeLabel(projNodeId)}`;
      top.appendChild(nodeTag);
    }

    const sub = document.createElement("span");
    sub.className = "draft-project-row-sub truncate";
    if (custom) {
      sub.classList.add("is-folderless");
      sub.textContent = `on ${proj.nodeLabel || getNodeLabel(projNodeId)}`;
    } else if (!proj.cwd) {
      sub.classList.add("is-folderless");
      sub.textContent = "No folder";
    } else {
      const extraCount = Math.max(0, (proj.workspacePaths?.length || 1) - 1);
      const basePath =
        extraCount > 0 ? `${contractPath(proj.cwd)} +${extraCount}` : contractPath(proj.cwd);
      sub.textContent = proj.cwdExists === false ? `${basePath} · folder missing` : basePath;
      sub.title = proj.cwd;
    }

    col.append(top, sub);
    btn.appendChild(col);

    let metaText = "";
    if (isProjOffline) metaText = "Offline";
    else if (isProjNoOpenCode) metaText = "No OpenCode";
    else if (proj.isFiltered) metaText = "Filtered";
    else if (proj.count > 0) metaText = `${proj.count} ${proj.count === 1 ? "chat" : "chats"}`;
    if (metaText) {
      const metaEl = document.createElement("span");
      metaEl.className = "draft-project-row-meta tabular";
      metaEl.textContent = metaText;
      btn.appendChild(metaEl);
    }
    return btn;
  };

  const parts = [];

  // Smart custom path entry when typing a filesystem path
  if (looksLikeFsPath(qRaw)) {
    let customNodeId =
      state.draftDeviceFilter && state.draftDeviceFilter !== "all"
        ? state.draftDeviceFilter
        : "";
    if (!customNodeId) {
      if (/^[a-zA-Z]:[\\/]/.test(qRaw) || qRaw.startsWith("\\\\")) {
        const winNode = (state.nodes || []).find(
          (n) => n?.online && String(n.platform || "").toLowerCase() === "win32",
        );
        if (winNode) customNodeId = winNode.id;
      }
      if (!customNodeId) {
        const curDraftNode = state.draftProject ? getSessionNodeId(state.draftProject) : "";
        if (curDraftNode && (curDraftNode === "local" || isNodeOnline(curDraftNode))) {
          customNodeId = curDraftNode;
        } else {
          customNodeId = findPreferredLinuxNodeId();
        }
      }
    }
    const qPathKey = draftPathMatchKey(customNodeId, qRaw);
    const hasExact = options.some(
      (o) =>
        o.nodeId === customNodeId &&
        o.cwd &&
        (draftPathMatchKey(customNodeId, o.cwd) === qPathKey ||
          draftPathMatchKey(customNodeId, contractPath(o.cwd)) === qPathKey),
    );
    if (!hasExact && !isEphemeralTempPath(qRaw)) {
      const customProj = {
        id: "",
        key: customNodeId === "local" ? `custom:${qRaw}` : `custom:${customNodeId}:${qRaw}`,
        name: uriBaseLabel(qRaw) || contractPath(qRaw),
        cwd: qRaw,
        cwdExists: true,
        isSqlProject: false,
        source: "custom",
        nodeId: customNodeId,
        nodeLabel: getNodeLabel(customNodeId),
        nodeOnline: customNodeId === "local" ? true : isNodeOnline(customNodeId),
        workspacePaths: [qRaw],
        count: 0,
        latestTs: 0,
        isFiltered: false,
      };
      parts.push(makeOptionRow(customProj, "__custom__", { custom: true }));
    }
  }

  if (q) {
    const scored = [];
    options.forEach((proj, idx) => {
      const nameLower = String(proj.name || "").toLowerCase();
      const searchText = `${nameLower} ${String(proj.cwd || "").toLowerCase()} ${contractPath(proj.cwd || "").toLowerCase()} ${String(proj.nodeLabel || "").toLowerCase()}`;
      if (!searchText.includes(q)) return;
      let rank = 3;
      if (nameLower === q) rank = 0;
      else if (nameLower.startsWith(q)) rank = 1;
      else if (nameLower.includes(q)) rank = 2;
      scored.push({ proj, rank, idx });
    });
    scored.sort((a, b) => a.rank - b.rank || a.idx - b.idx);
    for (const { proj } of scored) {
      parts.push(makeOptionRow(proj, proj.key));
    }
  } else {
    const usedKeys = new Set();
    const recent =
      options.length > 5
        ? options
            .filter((o) => isDraftOptionOnline(o) && ((o.latestTs || 0) > 0 || (o.count || 0) > 0))
            .slice(0, 4)
        : [];
    if (recent.length) {
      parts.push(makeGroupHdr("Recent"));
      for (const proj of recent) {
        usedKeys.add(proj.key);
        parts.push(makeOptionRow(proj, proj.key));
      }
    }
    const sqlRest = options.filter((o) => o.isSqlProject && !usedKeys.has(o.key));
    const otherFolders = options.filter((o) => !o.isSqlProject && !usedKeys.has(o.key));
    if (sqlRest.length) {
      if (recent.length || otherFolders.length) {
        parts.push(makeGroupHdr("All projects"));
      }
      for (const proj of sqlRest) {
        usedKeys.add(proj.key);
        parts.push(makeOptionRow(proj, proj.key));
      }
    }
    if (otherFolders.length) {
      if (recent.length || sqlRest.length) {
        parts.push(makeGroupHdr("Other folders"));
      }
      for (const proj of otherFolders) {
        parts.push(makeOptionRow(proj, proj.key));
      }
    }
  }

  if (!parts.length) {
    const empty = document.createElement("div");
    empty.className = "model-picker-empty";
    empty.textContent = "No matching projects found.";
    draftProjectListEl.replaceChildren(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const node of parts) frag.appendChild(node);
  draftProjectListEl.replaceChildren(frag);
}

function renderDraftProjectMenu({ resetQuery = false } = {}) {
  if (resetQuery) {
    state.draftProjectSearchQuery = "";
    if (draftProjectSearchEl) draftProjectSearchEl.value = "";
  }
  renderDraftProjectDeviceChips();
  syncDraftProjectSearchPlaceholder();
  renderDraftProjectList();
}

function syncDraftProjectControl() {
  const show = Boolean(state.draftNewChat && !state.activeSession);
  if (draftProjectWrapEl) {
    draftProjectWrapEl.hidden = !show;
  }
  if (!show) {
    try {
      if (draftProjectMenuEl?.matches?.(":popover-open")) {
        draftProjectMenuEl.hidePopover();
      }
    } catch {
      // Ignore unsupported environments
    }
    return;
  }
  const proj = state.draftProject;
  const pNodeId = proj ? getSessionNodeId(proj) : "local";
  const pRemoteSuffix =
    proj && pNodeId !== "local" ? ` · ${proj.nodeLabel || getNodeLabel(pNodeId)}` : "";
  if (draftProjectTriggerLabelEl) {
    draftProjectTriggerLabelEl.textContent = proj
      ? `${proj.name || contractPath(proj.cwd) || "Project"}${pRemoteSuffix}`
      : "Choose project";
  }
  if (draftProjectTriggerEl) {
    draftProjectTriggerEl.disabled = Boolean(state.creatingNewChat);
    draftProjectTriggerEl.title = proj
      ? proj.cwd
        ? `${proj.name || "Project"}${pRemoteSuffix} (${contractPath(proj.cwd)})`
        : `${proj.name || "Project"}${pRemoteSuffix} (No folder)`
      : "Choose a project for this conversation";
  }
  if (draftProjectNewFolderBtnEl) {
    draftProjectNewFolderBtnEl.disabled = Boolean(state.creatingNewChat);
  }
  renderDraftProjectMenu({ resetQuery: false });
}

function selectDraftProject(proj) {
  if (!proj || state.creatingNewChat) return;
  const targetNodeId = getSessionNodeId(proj);
  if (targetNodeId !== "local" && !isNodeOnline(targetNodeId)) {
    showToast(`${proj.nodeLabel || getNodeLabel(targetNodeId)} is offline`);
    return;
  }
  if (state.draftProvider === "opencode") {
    const ocAvail = getOpenCodeAvailabilityForNode(targetNodeId);
    if (!ocAvail.available) {
      showToast(
        ocAvail.reason ||
          `OpenCode ACP is not available on ${proj.nodeLabel || getNodeLabel(targetNodeId)}`,
      );
      return;
    }
  }
  state.draftProject = proj;
  saveLastDraftProject(proj);
  resetEnvStateForSessionSwitch();
  refreshSwarm({ force: true });
  syncComposerControls();
  renderMessages({ preserveScroll: false });
  renderAcpStatus();
  syncSendButtonState();
  promptInputEl?.focus?.();
}

function reconcileDraftProjectState() {
  if (!state.draftNewChat || state.activeSession) return;
  const allOptions = buildDraftProjectOptions({ deviceFilter: "all" });
  if (!state.draftProject) {
    state.draftProject = resolveDefaultDraftProject(allOptions);
    return;
  }
  const match = allOptions.find((o) => isSameDraftProject(o, state.draftProject));
  if (match) {
    if (isDraftOptionOnline(match)) {
      state.draftProject = match;
    } else {
      state.draftProject = resolveDefaultDraftProject(allOptions) || match;
    }
    return;
  }
  if (state.draftProject.source === "custom") {
    const nid = getSessionNodeId(state.draftProject);
    const online = nid === "local" || isNodeOnline(nid);
    if (online) {
      state.draftProject = {
        ...state.draftProject,
        nodeLabel: getNodeLabel(nid),
        nodeOnline: true,
      };
    } else {
      state.draftProject = resolveDefaultDraftProject(allOptions) || {
        ...state.draftProject,
        nodeOnline: false,
      };
    }
    return;
  }
  state.draftProject = resolveDefaultDraftProject(allOptions) || state.draftProject;
}

async function startDraftChatInProject(project) {
  if ((!project?.cwd && !project?.id) || state.creatingNewChat) return null;
  const targetNodeId = project?.nodeId && project.nodeId !== "local" ? project.nodeId : "local";
  if (targetNodeId !== "local" && !isNodeOnline(targetNodeId)) {
    showToast(`${project.nodeLabel || getNodeLabel(targetNodeId)} is offline`);
    return null;
  }
  if (state.draftProvider === "opencode") {
    const ocAvail = getOpenCodeAvailabilityForNode(targetNodeId);
    if (!ocAvail.available) {
      showToast(ocAvail.reason || `OpenCode ACP is not available on ${project.nodeLabel || getNodeLabel(targetNodeId)}`);
      return null;
    }
  }
  saveLastDraftProject(project);
  state.creatingNewChat = {
    key: project.key || project.id || project.cwd,
    name: project.name || contractPath(project.cwd),
  };
  renderMessages({ preserveScroll: false });
  renderAcpStatus();
  const extraDirs = Array.isArray(project.workspacePaths) ? project.workspacePaths.slice(1) : [];
  const p = createAndOpenNewChat(project.cwd || "", extraDirs, {
    nodeId: targetNodeId,
    projectId: project.id || "",
  });
  state.creatingNewChatPromise = p;
  try {
    return await p;
  } finally {
    if (state.creatingNewChatPromise === p) {
      state.creatingNewChatPromise = null;
    }
  }
}

function openNewChatDraft({ project = null } = {}) {
  if (state.activeChatId && !state.inUsage) {
    saveScrollPositionForSession(state.activeChatId);
  }
  const prevDraftKey = getCurrentComposerDraftKey();
  if (prevDraftKey && prevDraftKey !== DRAFT_COMPOSER_KEY) {
    saveComposerDraftForKey(prevDraftKey);
  }
  cancelScheduledSessionPrefetch();
  cancelBgInspectorRefreshes();
  if (state.historyAbortController) {
    state.historyAbortController.abort();
    state.historyAbortController = null;
  }
  state.historyAbortSessionId = null;
  state.pendingBackendSwitch = null;
  state.draftNewChat = true;
  if (project) {
    state.draftProject = project;
    saveLastDraftProject(project);
  } else {
    state.draftProject = resolveDefaultDraftProject();
  }
  state.draftProjectSearchQuery = "";
  if (draftProjectSearchEl) draftProjectSearchEl.value = "";
  state.creatingNewChat = null;
  state.activeChatId = null;
  state.activeSession = null;
  state.activeFilePath = null;
  state.activeChangeId = null;
  persistActiveChatId(null, { keepLastFallback: true });
  if (prevDraftKey !== DRAFT_COMPOSER_KEY) {
    restoreComposerDraftForKey(DRAFT_COMPOSER_KEY);
  }
  const nodes = Array.isArray(state.nodes) ? state.nodes : [];
  if (
    state.draftDeviceFilter !== "all" &&
    state.draftDeviceFilter !== "local" &&
    !nodes.some((n) => n.id === state.draftDeviceFilter)
  ) {
    state.draftDeviceFilter = "all";
  }
  const targetDraftNode = state.draftProject
    ? getSessionNodeId(state.draftProject)
    : state.draftDeviceFilter || "all";
  if (
    state.draftProvider === "opencode" &&
    !getOpenCodeAvailabilityForNode(targetDraftNode).available
  ) {
    state.draftProvider = "agy";
  }
  renderHandoffStageBar();
  resetEnvStateForSessionSwitch();
  refreshSwarm({ force: true });
  if (state.inSettings) closeSettingsModal();
  if (state.inUsage) setView("chat");
  subscribeWsToActive();
  if (window.innerWidth <= 780) {
    document.body.classList.add("sidebar-collapsed");
    updateBackdrop();
  }
  renderAllChatViews({ preserveScroll: false });
  renderAcpStatus();
  renderQueuedMessagesBar();
  syncSendButtonState();
  promptInputEl?.focus?.();
}

function renderNewChatDraftStage() {
  const wrap = document.createElement("div");
  wrap.className = "new-chat-draft";

  const h2 = document.createElement("h2");
  h2.textContent = "New conversation";
  const lead = document.createElement("p");
  lead.className = "draft-lead";

  if (state.draftProject) {
    const dpNodeId = getSessionNodeId(state.draftProject);
    const remoteSuffix =
      dpNodeId !== "local" ? ` on ${state.draftProject.nodeLabel || getNodeLabel(dpNodeId)}` : "";
    const projName = state.draftProject.name || contractPath(state.draftProject.cwd) || "project";
    const noFolderSuffix = !state.draftProject.cwd ? " (no folder)" : "";
    lead.textContent = `Start typing below to chat in ${projName}${remoteSuffix}${noFolderSuffix}.`;
  } else {
    lead.textContent = "Choose a project below to start.";
  }

  wrap.append(h2, lead);
  return wrap;
}

function renderWelcomeEmptyState() {
  const div = document.createElement("div");
  div.className = "chat-welcome";
  const h2 = document.createElement("h2");
  h2.textContent = "Antigravity Web Workspace";
  const p = document.createElement("p");
  p.textContent = "Select a session from the sidebar or start a new chat.";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "primary-btn";
  btn.textContent = "New chat";
  btn.addEventListener("click", () => openNewChatDraft());
  div.append(h2, p, btn);
  return div;
}

function updateScrollBottomButton() {
  if (!btnScrollBottomEl || !messageScrollEl) return;
  const dist = messageScrollEl.scrollHeight - messageScrollEl.scrollTop - messageScrollEl.clientHeight;
  setAnimatedVisible(btnScrollBottomEl, dist > 80);
}

messageScrollEl?.addEventListener("scroll", updateScrollBottomButton, { passive: true });
window.addEventListener("resize", updateScrollBottomButton);
btnScrollBottomEl?.addEventListener("click", () => {
  triggerHaptic("tap");
  scrollChatToBottom({ smooth: true, pinMs: 700 });
});

function formatChecklistSummary(steps) {
  const doneCount = steps.filter((s) => s.status === "done").length;
  const skippedCount = steps.filter((s) => s.status === "skipped").length;
  const failedCount = steps.filter((s) => s.status === "failed").length;
  const parts = [`${doneCount}/${steps.length} steps`];
  if (skippedCount) parts.push(`${skippedCount} skipped`);
  if (failedCount) parts.push(`${failedCount} failed`);
  return parts.join(" · ");
}

function buildChecklistItemsEl(steps) {
  const itemsEl = document.createElement("div");
  itemsEl.className = "checklist-items";
  for (const s of steps || []) {
    const row = document.createElement("div");
    row.className = `step-row is-${s.status}`;
    const icon = document.createElement("span");
    icon.className = `step-icon ${s.status}`;
    icon.setAttribute("aria-hidden", "true");
    if (s.status === "done") icon.textContent = "✓";
    else if (s.status === "pending") icon.textContent = "○";
    else if (s.status === "skipped") icon.textContent = "–";
    else if (s.status === "failed") icon.textContent = "×";

    const title = document.createElement("span");
    title.className = "step-title";
    title.textContent = s.title;
    row.append(icon, title);
    itemsEl.appendChild(row);
  }
  return itemsEl;
}

function renderChecklistCard(checklist, { key = "", defaultExpanded = false } = {}) {
  const card = document.createElement("div");
  card.className = "checklist-card";
  const steps = checklist.steps || [];

  let expanded =
    key && state.checklistExpanded.has(key)
      ? Boolean(state.checklistExpanded.get(key))
      : Boolean(defaultExpanded);

  const head = document.createElement("div");
  head.className = "checklist-head";

  const left = document.createElement("div");
  left.className = "checklist-head-left";
  const count = document.createElement("span");
  count.className = "checklist-count";
  count.textContent = formatChecklistSummary(steps);

  const meta = document.createElement("span");
  meta.className = "checklist-meta truncate";
  const active = steps.find((s) => s.status === "in_progress");
  meta.textContent = active ? active.title : checklist.title || "Turn Plan";
  left.append(count, meta);

  const actions = document.createElement("div");
  actions.className = "checklist-actions";

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "checklist-mini-btn";
  toggleBtn.setAttribute("aria-expanded", String(expanded));
  toggleBtn.textContent = expanded ? "Collapse" : "Expand";

  let itemsEl = expanded ? buildChecklistItemsEl(steps) : null;
  const setExpanded = (next) => {
    const nextBool = Boolean(next);
    if (nextBool === expanded && !itemsEl?._collapsing) return;
    expanded = nextBool;
    if (key) state.checklistExpanded.set(key, expanded);
    toggleBtn.setAttribute("aria-expanded", String(expanded));
    toggleBtn.textContent = expanded ? "Collapse" : "Expand";
    if (expanded && !itemsEl) {
      itemsEl = buildChecklistItemsEl(steps);
    }
    if (itemsEl) {
      animateCollapsiblePanel(card, itemsEl, expanded, { anchorTarget: card });
    }
  };

  toggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    setExpanded(!expanded);
  });
  head.addEventListener("click", () => {
    setExpanded(!expanded);
  });

  actions.appendChild(toggleBtn);
  head.append(left, actions);
  card.appendChild(head);
  if (itemsEl) card.appendChild(itemsEl);
  return card;
}

function renderDockedChecklist() {
  if (!dockedChecklistEl) return;
  dockedChecklistEl.hidden = true;
  dockedChecklistEl.replaceChildren();
}

function isExternalFilePath(rawPath) {
  let clean = String(rawPath || "").trim();
  if (!clean || clean.startsWith("artifacts/")) return false;
  if (clean.startsWith("file://")) {
    try {
      clean = decodeURIComponent(clean.slice(7));
    } catch {
      clean = clean.slice(7);
    }
  }
  const hashIdx = clean.indexOf("#");
  if (hashIdx !== -1) clean = clean.slice(0, hashIdx);
  if (clean === ".." || clean.startsWith("../")) return true;
  if (clean.includes("/.gemini/antigravity-cli/brain/")) return false;
  const cwd = getActiveCwd().replace(/\/+$/, "");
  if (clean.startsWith("~/")) {
    const contractedCwd = contractPath(cwd).replace(/\/+$/, "");
    if (contractedCwd && (clean === contractedCwd || clean.startsWith(`${contractedCwd}/`))) {
      return false;
    }
    return true;
  }
  if (clean.startsWith("/")) {
    if (cwd && (clean === cwd || clean.startsWith(`${cwd}/`))) {
      return false;
    }
    return true;
  }
  return false;
}

function buildExternalFileBadge() {
  const badge = document.createElement("span");
  badge.className = "file-external-badge";
  badge.textContent = "External";
  badge.title = "File is outside the current workspace root";
  return badge;
}

function populateReadsListEl(list, items) {
  const frag = document.createDocumentFragment();
  for (const item of items || []) {
    const row = document.createElement("div");
    row.className = "file-read-row";
    const fLeft = document.createElement("div");
    fLeft.className = "file-read-left";
    const fileBtn = document.createElement("button");
    fileBtn.type = "button";
    fileBtn.className = "file-read-btn truncate";
    fileBtn.textContent = truncatePathTail(item.file, 48);
    fileBtn.title = item.path || item.file;
    fileBtn.addEventListener("click", () => {
      openWorkspaceFileInInspector(item.path || item.file);
    });
    fLeft.appendChild(fileBtn);
    if (isExternalFilePath(item.path || item.file)) {
      fLeft.appendChild(buildExternalFileBadge());
    }
    const fRight = document.createElement("span");
    fRight.className = "tool-stat tabular";
    fRight.textContent = [item.range, item.duration].filter(Boolean).join(" · ");
    row.append(fLeft, fRight);
    frag.appendChild(row);
  }
  list.replaceChildren(frag);
}

function renderReadsBlock(blk, { verbosity = "low", detailKey = "" } = {}) {
  const det = document.createElement("details");
  det.className = "tool-group is-reads";
  if (detailKey) det.dataset.detailKey = detailKey;
  const defaultOpen = verbosity === "verbose" ? true : verbosity === "low" ? false : Boolean(blk.open);
  if (defaultOpen) det.open = true;

  const sum = document.createElement("summary");
  const left = document.createElement("span");
  left.className = "tool-group-left";

  const dot = document.createElement("span");
  const anyFail = blk.items.some((i) => i.status === "failed");
  const anyRun = blk.items.some((i) => i.status === "in_progress");
  dot.className = `tool-dot ${anyFail ? "failed" : anyRun ? "pending" : "done"}`;

  const title = document.createElement("span");
  title.className = "tool-group-title";
  title.textContent = blk.items.length === 1 ? "Explored 1 file" : `Explored ${blk.items.length} files`;

  const preview = document.createElement("span");
  preview.className = "tool-group-preview truncate";
  preview.textContent = blk.items.map((i) => truncatePathTail(i.file, 30)).join(", ");
  preview.title = blk.items.map((i) => i.path || i.file).join("\n");
  left.append(dot, title, preview);
  sum.appendChild(left);
  det.appendChild(sum);

  det._readsBlk = blk;
  det._readsDot = dot;
  det._readsTitle = title;
  det._readsPreview = preview;
  det._readsList = null;

  let hydrated = false;
  const hydrate = () => {
    if (hydrated) return;
    hydrated = true;
    const list = document.createElement("div");
    list.className = "tool-group-list";
    populateReadsListEl(list, det._readsBlk?.items || []);
    det._readsList = list;
    det.appendChild(list);
  };
  return wireAnimatedDetails(det, { hydrate });
}

function computeCommandItemSig(item) {
  return `${item.toolCallId || ""}:${fastTextFingerprint(item.command || "")}:${item.exitCode}:${item.duration || ""}:${item.status || ""}:${fastTextFingerprint(item.output || "")}`;
}

function patchCommandItemEl(cmdDet, item) {
  cmdDet._cmdItem = item;
  cmdDet._cmdSig = computeCommandItemSig(item);
  if (cmdDet._cmdDot) {
    const nextDot = `tool-dot ${item.exitCode === 0 ? "done" : item.exitCode === null ? "pending" : "failed"}`;
    if (cmdDet._cmdDot.className !== nextDot) cmdDet._cmdDot.className = nextDot;
  }
  if (cmdDet._cmdText && cmdDet._cmdText.textContent !== item.command) {
    cmdDet._cmdText.textContent = item.command;
  }
  if (item.exitCode !== null) {
    if (!cmdDet._cmdExit && cmdDet._cmdRight) {
      const exitText = document.createElement("span");
      if (cmdDet._cmdDur && cmdDet._cmdDur.parentNode === cmdDet._cmdRight) {
        cmdDet._cmdRight.insertBefore(exitText, cmdDet._cmdDur);
      } else {
        cmdDet._cmdRight.appendChild(exitText);
      }
      cmdDet._cmdExit = exitText;
    }
    if (cmdDet._cmdExit) {
      cmdDet._cmdExit.className = `cmd-exit ${item.exitCode === 0 ? "ok" : "fail"} tabular`;
      cmdDet._cmdExit.textContent = `exit ${item.exitCode}`;
    }
  } else if (cmdDet._cmdExit) {
    cmdDet._cmdExit.remove();
    cmdDet._cmdExit = null;
  }
  if (cmdDet._cmdDur) {
    const nextDur = item.duration || "";
    if (cmdDet._cmdDur.textContent !== nextDur) cmdDet._cmdDur.textContent = nextDur;
  }
  if (cmdDet._cmdOutEl) {
    const nextOut = item.output || "(no output)";
    if (cmdDet._cmdOutEl.textContent !== nextOut) cmdDet._cmdOutEl.textContent = nextOut;
  }
}

function buildCommandItemEl(item, cmdKey = "") {
  const cmdDet = document.createElement("details");
  cmdDet.className = "cmd-item";
  if (cmdKey) cmdDet.dataset.detailKey = cmdKey;
  cmdDet._cmdKey = cmdKey;
  cmdDet._cmdItem = item;
  cmdDet._cmdSig = computeCommandItemSig(item);

  const cmdSum = document.createElement("summary");

  const cLeft = document.createElement("span");
  cLeft.className = "cmd-summary-left";
  const cDot = document.createElement("span");
  cDot.className = `tool-dot ${item.exitCode === 0 ? "done" : item.exitCode === null ? "pending" : "failed"}`;
  const cText = document.createElement("span");
  cText.className = "cmd-text truncate";
  cText.textContent = item.command;
  cLeft.append(cDot, cText);

  const cRight = document.createElement("span");
  cRight.className = "cmd-summary-right";
  let exitText = null;
  if (item.exitCode !== null) {
    exitText = document.createElement("span");
    exitText.className = `cmd-exit ${item.exitCode === 0 ? "ok" : "fail"} tabular`;
    exitText.textContent = `exit ${item.exitCode}`;
    cRight.appendChild(exitText);
  }
  const dur = document.createElement("span");
  dur.className = "tool-stat tabular";
  dur.textContent = item.duration || "";
  cRight.appendChild(dur);

  cmdSum.append(cLeft, cRight);
  cmdDet.appendChild(cmdSum);

  cmdDet._cmdDot = cDot;
  cmdDet._cmdText = cText;
  cmdDet._cmdRight = cRight;
  cmdDet._cmdExit = exitText;
  cmdDet._cmdDur = dur;
  cmdDet._cmdOutEl = null;

  let outHydrated = false;
  wireAnimatedDetails(cmdDet, {
    hydrate: () => {
      if (outHydrated) return;
      outHydrated = true;
      const out = document.createElement("pre");
      out.className = "cmd-output";
      out.textContent = cmdDet._cmdItem?.output || "(no output)";
      cmdDet._cmdOutEl = out;
      cmdDet.appendChild(out);
    },
  });
  return cmdDet;
}

function renderCommandsBlock(blk, { verbosity = "low", detailKey = "" } = {}) {
  const det = document.createElement("details");
  det.className = "tool-group is-commands";
  if (detailKey) det.dataset.detailKey = detailKey;
  const defaultOpen = verbosity === "verbose" ? true : verbosity === "low" ? false : Boolean(blk.open);
  if (defaultOpen) det.open = true;

  const sum = document.createElement("summary");
  const left = document.createElement("span");
  left.className = "tool-group-left";

  const hasFail = blk.items.some((i) => typeof i.exitCode === "number" && i.exitCode !== 0);
  const hasRun = blk.items.some((i) => i.exitCode === null);
  const dot = document.createElement("span");
  dot.className = `tool-dot ${hasFail ? "failed" : hasRun ? "pending" : "done"}`;

  const title = document.createElement("span");
  title.className = "tool-group-title";
  title.textContent = blk.items.length === 1 ? "Ran 1 command" : `Ran ${blk.items.length} commands`;
  left.append(dot, title);

  const passed = blk.items.filter((i) => i.exitCode === 0).length;
  const failed = blk.items.filter((i) => typeof i.exitCode === "number" && i.exitCode !== 0).length;
  const meta = document.createElement("span");
  meta.className = "tool-group-meta tabular";
  meta.textContent = `· ${passed} passed${failed > 0 ? ", " : ""}`;
  left.appendChild(meta);
  let failSpan = null;
  if (failed > 0) {
    failSpan = document.createElement("span");
    failSpan.className = "text-danger tabular";
    failSpan.textContent = `${failed} failed`;
    left.appendChild(failSpan);
  }

  sum.appendChild(left);
  det.appendChild(sum);

  det._cmdBlk = blk;
  det._cmdDetailKey = detailKey;
  det._cmdLeft = left;
  det._cmdDot = dot;
  det._cmdTitle = title;
  det._cmdMeta = meta;
  det._cmdFailSpan = failSpan;
  det._cmdList = null;

  let hydrated = false;
  const hydrate = () => {
    if (hydrated) return;
    hydrated = true;
    const list = document.createElement("div");
    list.className = "tool-group-list";
    const items = det._cmdBlk?.items || [];
    items.forEach((item, idx) => {
      const cmdKey = `${det._cmdDetailKey || "cmds"}:cmd:${item.toolCallId || idx}`;
      list.appendChild(buildCommandItemEl(item, cmdKey));
    });
    det._cmdList = list;
    det.appendChild(list);
  };
  return wireAnimatedDetails(det, { hydrate });
}

function renderGenericToolCard(tool, { verbosity = "low", detailKey = "" } = {}) {
  const det = document.createElement("details");
  det.className = "tool-card";
  if (detailKey) det.dataset.detailKey = detailKey;
  if (verbosity === "verbose") det.open = true;

  const sum = document.createElement("summary");
  const left = document.createElement("span");
  left.className = "tool-summary-left";
  const dot = document.createElement("span");
  dot.className = `tool-dot ${tool.status}`;
  const name = document.createElement("span");
  name.className = "tool-name";
  name.textContent = tool.name;
  const detail = document.createElement("span");
  detail.className = "tool-detail-label truncate";
  const rawDetail = tool.detail || "";
  detail.textContent = rawDetail.includes("/") ? truncatePathTail(rawDetail, 48) : rawDetail;
  if (rawDetail) detail.title = rawDetail;
  left.append(dot, name, detail);

  const stat = document.createElement("span");
  stat.className = "tool-stat";
  stat.textContent = tool.stat || "";
  sum.append(left, stat);
  det.appendChild(sum);

  det._toolBlk = tool;
  det._toolDot = dot;
  det._toolName = name;
  det._toolDetail = detail;
  det._toolStat = stat;
  det._toolBody = null;

  let hydrated = false;
  const hydrate = () => {
    if (hydrated) return;
    hydrated = true;
    const body = document.createElement("div");
    body.className = "tool-body";
    body.textContent = det._toolBlk?.output || "";
    det._toolBody = body;
    det.appendChild(body);
  };
  det._hydrate = hydrate;
  return wireAnimatedDetails(det, { hydrate });
}

function buildDiffTable(lines) {
  const table = document.createElement("table");
  table.className = "diff-table";
  const tbody = document.createElement("tbody");

  for (const row of lines || []) {
    const tr = document.createElement("tr");
    if (row.kind === "add") tr.className = "diff-row-add";
    else if (row.kind === "del") tr.className = "diff-row-del";
    else if (row.kind === "hunk") tr.className = "diff-row-hunk";

    const tdOld = document.createElement("td");
    tdOld.className = "diff-ln";
    tdOld.textContent = row.oldLn === "" ? "" : String(row.oldLn);

    const tdNew = document.createElement("td");
    tdNew.className = "diff-ln";
    tdNew.textContent = row.newLn === "" ? "" : String(row.newLn);

    const tdSig = document.createElement("td");
    tdSig.className = "diff-sig";
    tdSig.textContent = row.sig;

    const tdCode = document.createElement("td");
    tdCode.className = "diff-code";
    tdCode.textContent = row.text;

    tr.append(tdOld, tdNew, tdSig, tdCode);
    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  return table;
}

function renderInlineEdit(edit, { verbosity = "low", detailKey = "" } = {}) {
  const det = document.createElement("details");
  det.className = "inline-edit-card";
  if (detailKey) det.dataset.detailKey = detailKey;
  const defaultOpen = verbosity === "verbose" ? true : verbosity === "low" ? false : Boolean(edit.open);
  if (defaultOpen) det.open = true;

  const sum = document.createElement("summary");
  const left = document.createElement("span");
  left.className = "edit-head-left";
  const dot = document.createElement("span");
  const editDotState =
    edit.status === "failed" ? "failed" : edit.status && edit.status !== "completed" ? "pending" : "done";
  dot.className = `tool-dot ${editDotState}`;
  const actionEl = document.createElement("span");
  actionEl.className = "tool-group-title";
  actionEl.textContent = "Edited";
  const fileEl = document.createElement("span");
  fileEl.className = "edit-file tool-group-preview truncate";
  fileEl.textContent = truncatePathTail(edit.file, 44);
  fileEl.title = edit.path || edit.file;
  const rangeEl = document.createElement("span");
  rangeEl.className = "edit-range tabular";
  rangeEl.textContent = edit.range || "";
  left.append(dot, actionEl, fileEl, rangeEl);

  const right = document.createElement("span");
  right.className = "edit-head-right";
  const stats = document.createElement("span");
  stats.className = "edit-stats tabular";
  const addPill = document.createElement("span");
  addPill.className = "stat-add";
  addPill.textContent = `+${edit.addCount || 0}`;
  const delPill = document.createElement("span");
  delPill.className = "stat-del";
  delPill.textContent = `-${edit.delCount || 0}`;
  stats.append(addPill, delPill);

  const openBtn = document.createElement("button");
  openBtn.type = "button";
  openBtn.className = "edit-open-btn";
  openBtn.textContent = "Changes";
  openBtn.title = "Open in Changes";
  openBtn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    state.activeChangeId = det._editBlk?.file || edit.file;
    state.changesViewMode = "file";
    openInspectorToTab("changes");
    refreshChanges({ force: true });
  });
  right.append(stats, openBtn);

  sum.append(left, right);
  det.appendChild(sum);
  det._editBlk = edit;
  det._editDot = dot;
  det._editFile = fileEl;
  det._editRange = rangeEl;
  det._editAdd = addPill;
  det._editDel = delPill;
  det._editTableWrap = null;
  det._editHydrated = false;

  const hydrate = () => {
    if (det._editHydrated) return;
    det._editHydrated = true;
    const tableWrap = document.createElement("div");
    tableWrap.className = "diff-table-wrap";
    tableWrap.appendChild(buildDiffTable(det._editBlk?.lines));
    det._editTableWrap = tableWrap;
    det.appendChild(tableWrap);
  };
  return wireAnimatedDetails(det, { hydrate });
}

function renderSubagentGroup(batch, { verbosity = "low", detailKey = "" } = {}) {
  const det = document.createElement("details");
  det.className = "subagent-group";
  if (detailKey) det.dataset.detailKey = detailKey;
  const defaultOpen = verbosity === "verbose" ? true : verbosity === "low" ? false : Boolean(batch.open);
  if (defaultOpen) det.open = true;

  const doneCnt = batch.items.filter((i) => i.status === "done").length;
  const runCnt = batch.items.filter((i) => i.status === "running").length;

  const sum = document.createElement("summary");
  const left = document.createElement("span");
  left.className = "tool-summary-left";
  const dot = document.createElement("span");
  dot.className = `tool-dot ${runCnt > 0 ? "pending" : "done"}`;
  const title = document.createElement("span");
  title.className = "tool-name";
  title.textContent = `Subagents · ${doneCnt} done${runCnt ? `, ${runCnt} running` : ""}`;
  left.append(dot, title);

  const count = document.createElement("span");
  count.className = "tool-stat tabular";
  count.textContent = `${batch.items.length} workers`;
  sum.append(left, count);

  const hasSwarm =
    (state.swarmState.data?.available && state.swarmState.sessionId === state.activeChatId) ||
    batch.items.some((i) => /swarm/i.test(String(i.role || "")) || i.kind === "swarm");
  if (hasSwarm) {
    const swarmBtn = document.createElement("button");
    swarmBtn.type = "button";
    swarmBtn.className = "edit-open-btn";
    swarmBtn.textContent = "Open Swarm Board";
    swarmBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openInspectorToTab("swarm");
      refreshSwarm({ force: true });
    });
    sum.appendChild(swarmBtn);
  }

  const list = document.createElement("div");
  list.className = "subagent-list";
  for (const item of batch.items) {
    const row = document.createElement("div");
    row.className = "subagent-row";
    const rLeft = document.createElement("span");
    rLeft.className = "subagent-left";
    const role = document.createElement("span");
    role.className = "subagent-role";
    role.textContent = item.role;
    const model = document.createElement("span");
    model.className = "subagent-model";
    model.textContent = `· ${item.model}`;
    rLeft.append(role, model);

    const status = document.createElement("span");
    status.className = `subagent-status ${item.status} tabular`;
    status.textContent = `${item.status} · ${item.elapsed}`;
    row.append(rLeft, status);
    list.appendChild(row);
  }

  det.append(sum, list);
  return wireAnimatedDetails(det);
}

function splitRecommendedLabel(rawLabel) {
  const s = String(rawLabel || "").trim();
  const m = /^\(Recommended\)\s*(.*)$/i.exec(s);
  if (m) {
    return { text: m[1].trim() || s, recommended: true };
  }
  return { text: s, recommended: false };
}

function markInlineQuestionBlocksResolved(sess, toolCallId, answers = [], action = "accept") {
  if (!sess || !Array.isArray(sess.messages)) return;
  const arr = Array.isArray(answers) ? answers.map((a) => String(a ?? "")) : [];
  const summaryText =
    arr.length > 1
      ? arr.map((a, idx) => `Q${idx + 1}: ${a || "Skipped"}`).join(" · ")
      : arr[0] || (action === "accept" ? "Completed" : "Skipped");

  for (let mi = sess.messages.length - 1; mi >= 0; mi--) {
    const msg = sess.messages[mi];
    if (msg?.role !== "assistant" || !Array.isArray(msg.blocks)) continue;
    for (let bi = msg.blocks.length - 1; bi >= 0; bi--) {
      const blk = msg.blocks[bi];
      if (blk?.type !== "question") continue;
      if ((toolCallId && blk.toolCallId === toolCallId) || (!toolCallId && !blk.resolved)) {
        blk.resolved = true;
        blk.status = action === "accept" ? "completed" : "failed";
        blk.answerText = summaryText;
        blk.answers = arr;
        if (Array.isArray(blk.questions)) {
          blk.questions.forEach((qi, idx) => {
            qi.resolved = true;
            qi.answerText = arr[idx] || summaryText;
          });
        }
        return;
      }
    }
  }
}

function renderLiveQuestionCard(req) {
  const questions = Array.isArray(req?.questions) ? req.questions : [];
  const card = document.createElement("div");
  card.className = "question-card is-live";
  card.dataset.requestId = req?.requestId || "";
  card.tabIndex = -1;

  const head = document.createElement("div");
  head.className = "question-head";
  const headLabel = document.createElement("span");
  headLabel.textContent = questions.length > 1 ? "Questions" : "Question";
  const counterEl = document.createElement("span");
  counterEl.className = "question-counter tabular";
  head.append(headLabel, counterEl);
  card.appendChild(head);

  const tabsWrap = document.createElement("div");
  tabsWrap.className = "question-tabs";
  tabsWrap.hidden = questions.length <= 1;
  card.appendChild(tabsWrap);

  const bodyWrap = document.createElement("div");
  bodyWrap.className = "question-body";
  card.appendChild(bodyWrap);

  const actions = document.createElement("div");
  actions.className = "question-actions question-actions-split";
  const leftActions = document.createElement("div");
  leftActions.className = "question-actions-left";
  const rightActions = document.createElement("div");
  rightActions.className = "question-actions-right";

  const skipBtn = document.createElement("button");
  skipBtn.type = "button";
  skipBtn.className = "perm-btn";
  skipBtn.textContent = "Skip";
  leftActions.appendChild(skipBtn);

  const backBtn = document.createElement("button");
  backBtn.type = "button";
  backBtn.className = "perm-btn";
  backBtn.textContent = "Back";

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "perm-btn primary";
  nextBtn.textContent = "Next";

  const submitBtn = document.createElement("button");
  submitBtn.type = "button";
  submitBtn.className = "perm-btn primary";
  submitBtn.textContent = "Submit";

  rightActions.append(backBtn, nextBtn, submitBtn);
  actions.append(leftActions, rightActions);
  card.appendChild(actions);

  let activeIdx = 0;
  let submitting = false;
  let activeOtherInput = null;
  const qStates = questions.map(() => ({
    selectedValues: new Set(),
    customText: "",
    useCustom: false,
    boolVal: null,
  }));

  const isQuestionAnswered = (idx) => {
    const q = questions[idx];
    const st = qStates[idx];
    if (!q || !st) return false;
    if (q.multiSelect) {
      return st.selectedValues.size > 0 || (q.allowOther !== false && Boolean(st.customText.trim()));
    }
    if (q.options?.length) {
      return st.useCustom ? Boolean(st.customText.trim()) : st.selectedValues.size > 0;
    }
    if (q.fieldType === "boolean") {
      return st.boolVal !== null;
    }
    return Boolean(st.customText.trim());
  };

  const buildContentPayload = () => {
    const content = {};
    questions.forEach((q, idx) => {
      const st = qStates[idx];
      if (!q || !st || !q.key) return;
      if (q.multiSelect) {
        const arr = [...st.selectedValues];
        if (arr.length) content[q.key] = arr;
        const custom = st.customText.trim();
        if (custom && q.otherKey) content[q.otherKey] = custom;
      } else if (q.options?.length) {
        const custom = st.customText.trim();
        if (st.useCustom && custom && q.otherKey) {
          content[q.otherKey] = custom;
        } else if (!st.useCustom && st.selectedValues.size > 0) {
          content[q.key] = [...st.selectedValues][0];
        } else if (custom && q.otherKey) {
          content[q.otherKey] = custom;
        }
      } else if (q.fieldType === "boolean") {
        if (st.boolVal !== null) content[q.key] = st.boolVal;
      } else if (q.fieldType === "number") {
        const raw = st.customText.trim();
        const num = Number(raw);
        if (raw && Number.isFinite(num)) content[q.key] = num;
      } else {
        const raw = st.customText.trim();
        if (raw) content[q.key] = raw;
      }
    });
    return content;
  };

  const syncFooterAndTabs = () => {
    const multiCount = questions.length;
    counterEl.textContent = multiCount > 1 ? `${activeIdx + 1} / ${multiCount}` : "";
    counterEl.hidden = multiCount <= 1;

    if (multiCount > 1) {
      const tabBtns = [];
      for (let i = 0; i < multiCount; i++) {
        const answered = isQuestionAnswered(i);
        const tb = document.createElement("button");
        tb.type = "button";
        tb.className = "question-tab";
        if (i === activeIdx) tb.classList.add("is-active");
        if (answered) tb.classList.add("is-answered");
        tb.setAttribute("aria-selected", String(i === activeIdx));
        tb.title = questions[i]?.prompt || `Question ${i + 1}`;
        tb.textContent = answered ? `${i + 1} ✓` : String(i + 1);
        tb.disabled = submitting;
        tb.addEventListener("click", () => {
          if (submitting || activeIdx === i) return;
          triggerHaptic("tick");
          activeIdx = i;
          renderBody();
        });
        tabBtns.push(tb);
      }
      tabsWrap.replaceChildren(...tabBtns);
    }

    const isLast = multiCount === 0 || activeIdx >= multiCount - 1;
    backBtn.hidden = activeIdx <= 0;
    nextBtn.hidden = isLast;
    submitBtn.hidden = !isLast;

    skipBtn.disabled = submitting;
    backBtn.disabled = submitting;
    nextBtn.disabled = submitting;
    submitBtn.disabled = submitting;
  };

  const submitResponse = async (action) => {
    if (submitting) return;
    submitting = true;
    syncFooterAndTabs();
    const isAccept = action === "accept";
    triggerHaptic(isAccept ? "confirm" : "reject", { bypassCooldown: true });
    const payload = isAccept
      ? req.isElicitation
        ? { action: "accept", content: buildContentPayload() }
        : {
            action: "accept",
            answers: questions.map((q, idx) => {
              const st = qStates[idx];
              if (!q || !st) return "";
              const parts = [...st.selectedValues].map(
                (v) => q.options?.find((o) => o.value === v)?.label || v,
              );
              if (st.customText.trim()) parts.push(st.customText.trim());
              return parts.join(", ");
            }),
          }
      : { action: "cancel", cancelled: true };

    try {
      const res = await apiFetch(
        appendNodeIdQuery(
          `/api/questions/${encodeURIComponent(req.requestId)}`,
          getSessionNodeId(state.activeSession),
        ),
        {
          method: "POST",
          body: payload,
        },
      );
      const sess = state.activeSession;
      if (sess) {
        sess.pendingQuestions = (sess.pendingQuestions || []).filter(
          (pq) => pq?.requestId !== req.requestId,
        );
        markInlineQuestionBlocksResolved(
          sess,
          req.toolCallId || "",
          res?.answers || (isAccept ? [] : ["Skipped"]),
          isAccept ? "accept" : "cancel",
        );
        syncSendButtonState();
        renderMessages({ preserveScroll: true });
      }
    } catch (err) {
      submitting = false;
      syncFooterAndTabs();
      triggerHaptic("reject", { bypassCooldown: true });
      showToast(err.message);
    }
  };

  const renderBody = () => {
    activeOtherInput = null;
    if (!questions.length) {
      const fallbackPrompt = document.createElement("div");
      fallbackPrompt.className = "question-prompt";
      fallbackPrompt.textContent = req?.message || "Agent question";
      bodyWrap.replaceChildren(fallbackPrompt);
      syncFooterAndTabs();
      return;
    }

    const q = questions[activeIdx];
    const st = qStates[activeIdx];
    const frag = document.createDocumentFragment();

    const promptEl = document.createElement("div");
    promptEl.className = "question-prompt";
    promptEl.textContent = q.prompt || "Question";
    frag.appendChild(promptEl);

    if (q.multiSelect) {
      const hintEl = document.createElement("div");
      hintEl.className = "question-hint";
      hintEl.textContent = "Select all that apply";
      frag.appendChild(hintEl);
    } else if (q.description && q.description !== q.prompt) {
      const descEl = document.createElement("div");
      descEl.className = "question-hint";
      descEl.textContent = q.description;
      frag.appendChild(descEl);
    }

    if (q.options?.length) {
      const optsWrap = document.createElement("div");
      optsWrap.className = "question-options";
      const radioName = `q-${req.requestId || "live"}-${activeIdx}`;
      const optionRows = [];
      let otherRowRef = null;

      const syncOptionStates = () => {
        for (const row of optionRows) {
          const on = q.multiSelect
            ? st.selectedValues.has(row.value)
            : !st.useCustom && st.selectedValues.has(row.value);
          row.inputEl.checked = on;
          row.labelEl.classList.toggle("is-selected", on);
        }
        if (otherRowRef) {
          const otherOn = q.multiSelect
            ? Boolean(st.customText.trim())
            : st.useCustom;
          otherRowRef.inputEl.checked = otherOn;
          otherRowRef.labelEl.classList.toggle("is-selected", otherOn);
        }
        syncFooterAndTabs();
      };

      (q.options || []).forEach((opt, optIdx) => {
        const optVal = typeof opt === "string" ? opt : String(opt.value ?? opt.label ?? "");
        const optLbl = typeof opt === "string" ? opt : String(opt.label ?? opt.value ?? "");
        const parsedLbl = splitRecommendedLabel(optLbl);

        const label = document.createElement("label");
        label.className = "question-opt";
        const inputEl = document.createElement("input");
        inputEl.type = q.multiSelect ? "checkbox" : "radio";
        if (!q.multiSelect) inputEl.name = radioName;
        inputEl.checked = q.multiSelect
          ? st.selectedValues.has(optVal)
          : !st.useCustom && st.selectedValues.has(optVal);
        if (inputEl.checked) label.classList.add("is-selected");

        inputEl.addEventListener("change", () => {
          triggerHaptic("tick");
          if (q.multiSelect) {
            if (inputEl.checked) st.selectedValues.add(optVal);
            else st.selectedValues.delete(optVal);
          } else {
            st.selectedValues.clear();
            st.selectedValues.add(optVal);
            st.useCustom = false;
          }
          syncOptionStates();
        });

        const numEl = document.createElement("span");
        numEl.className = "question-opt-num tabular";
        numEl.textContent = `${optIdx + 1}.`;

        const textEl = document.createElement("span");
        textEl.className = "question-opt-text";
        textEl.textContent = parsedLbl.text;

        label.append(inputEl, numEl, textEl);
        if (parsedLbl.recommended) {
          const recEl = document.createElement("span");
          recEl.className = "question-rec-badge";
          recEl.textContent = "Recommended";
          label.appendChild(recEl);
        }
        optionRows.push({ labelEl: label, inputEl, value: optVal });
        optsWrap.appendChild(label);
      });

      if (q.allowOther !== false) {
        const otherRow = document.createElement("label");
        otherRow.className = "question-opt question-other-row";
        const otherToggle = document.createElement("input");
        otherToggle.type = q.multiSelect ? "checkbox" : "radio";
        if (!q.multiSelect) otherToggle.name = radioName;
        otherToggle.checked = q.multiSelect ? Boolean(st.customText.trim()) : st.useCustom;
        if (otherToggle.checked) otherRow.classList.add("is-selected");

        const numEl = document.createElement("span");
        numEl.className = "question-opt-num tabular";
        numEl.textContent = `${(q.options || []).length + 1}.`;

        const otherInput = document.createElement("input");
        otherInput.type = "text";
        otherInput.className = "question-other";
        otherInput.value = st.customText;
        otherInput.placeholder = q.otherPlaceholder || "Type your own answer...";
        activeOtherInput = otherInput;

        otherToggle.addEventListener("change", () => {
          triggerHaptic("tick");
          if (q.multiSelect) {
            if (!otherToggle.checked) {
              st.customText = "";
              otherInput.value = "";
            } else {
              otherInput.focus?.();
            }
          } else {
            st.useCustom = otherToggle.checked;
            if (otherToggle.checked) otherInput.focus?.();
          }
          syncOptionStates();
        });

        otherInput.addEventListener("focus", () => {
          if (!q.multiSelect && !st.useCustom) {
            st.useCustom = true;
            syncOptionStates();
          }
        });

        otherInput.addEventListener("input", () => {
          st.customText = otherInput.value;
          if (!q.multiSelect) {
            st.useCustom = Boolean(st.customText.trim()) || st.useCustom;
          }
          syncOptionStates();
        });

        otherInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            if (activeIdx < questions.length - 1) {
              activeIdx += 1;
              renderBody();
            } else {
              submitResponse("accept");
            }
          }
        });

        otherRow.append(otherToggle, numEl, otherInput);
        otherRowRef = { labelEl: otherRow, inputEl: otherToggle };
        optsWrap.appendChild(otherRow);
      }

      frag.appendChild(optsWrap);
    } else if (q.fieldType === "boolean") {
      const optsWrap = document.createElement("div");
      optsWrap.className = "question-options";
      const radioName = `q-${req.requestId || "live"}-${activeIdx}`;
      [
        { val: true, lbl: "Yes" },
        { val: false, lbl: "No" },
      ].forEach((choice, cIdx) => {
        const label = document.createElement("label");
        label.className = "question-opt";
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = radioName;
        radio.checked = st.boolVal === choice.val;
        if (radio.checked) label.classList.add("is-selected");
        radio.addEventListener("change", () => {
          triggerHaptic("tick");
          st.boolVal = choice.val;
          renderBody();
        });
        const numEl = document.createElement("span");
        numEl.className = "question-opt-num tabular";
        numEl.textContent = `${cIdx + 1}.`;
        const textEl = document.createElement("span");
        textEl.className = "question-opt-text";
        textEl.textContent = choice.lbl;
        label.append(radio, numEl, textEl);
        optsWrap.appendChild(label);
      });
      frag.appendChild(optsWrap);
    } else {
      const textInput = document.createElement("input");
      textInput.type = q.fieldType === "number" ? "number" : "text";
      textInput.className = "question-other";
      textInput.value = st.customText;
      textInput.placeholder = q.otherPlaceholder || "Type your answer...";
      activeOtherInput = textInput;
      textInput.addEventListener("input", () => {
        st.customText = textInput.value;
        syncFooterAndTabs();
      });
      textInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          if (activeIdx < questions.length - 1) {
            activeIdx += 1;
            renderBody();
          } else {
            submitResponse("accept");
          }
        }
      });
      frag.appendChild(textInput);
    }

    bodyWrap.replaceChildren(frag);
    syncFooterAndTabs();
  };

  skipBtn.addEventListener("click", () => submitResponse("cancel"));
  backBtn.addEventListener("click", () => {
    if (submitting || activeIdx <= 0) return;
    triggerHaptic("tick");
    activeIdx -= 1;
    renderBody();
  });
  nextBtn.addEventListener("click", () => {
    if (submitting || activeIdx >= questions.length - 1) return;
    triggerHaptic("tick");
    activeIdx += 1;
    renderBody();
  });
  submitBtn.addEventListener("click", () => submitResponse("accept"));

  card.addEventListener("keydown", (e) => {
    if (submitting || questions.length <= 1) return;
    if (activeOtherInput && document.activeElement === activeOtherInput) return;
    if (e.key === "ArrowLeft" && activeIdx > 0) {
      e.preventDefault();
      activeIdx -= 1;
      renderBody();
    } else if (e.key === "ArrowRight" && activeIdx < questions.length - 1) {
      e.preventDefault();
      activeIdx += 1;
      renderBody();
    }
  });

  renderBody();
  return card;
}

function renderQuestionCard(q) {
  const qs = Array.isArray(q?.questions) && q.questions.length ? q.questions : [];
  const card = document.createElement("div");
  card.className = "question-card";

  const head = document.createElement("div");
  head.className = "question-head";
  head.textContent = qs.length > 1 ? "Questions" : "Question";
  card.appendChild(head);

  if (q?.resolved) {
    if (qs.length > 1) {
      const list = document.createElement("div");
      list.className = "question-summary-list";
      qs.forEach((qi, idx) => {
        const item = document.createElement("div");
        item.className = "question-summary-item";
        const qLine = document.createElement("div");
        qLine.className = "question-prompt";
        qLine.textContent = qi.prompt || `Question ${idx + 1}`;
        const ans = qi.answerText || (Array.isArray(q.answers) ? q.answers[idx] : "") || "";
        const aLine = document.createElement("div");
        aLine.className = "perm-resolved";
        aLine.textContent = ans ? `Answered: ${ans}` : "Skipped";
        item.append(qLine, aLine);
        list.appendChild(item);
      });
      card.appendChild(list);
      return card;
    }
    const promptEl = document.createElement("div");
    promptEl.className = "question-prompt";
    promptEl.textContent = q.prompt || qs[0]?.prompt || "Question";
    const res = document.createElement("div");
    res.className = "perm-resolved";
    const cleanAns = q.answerText || qs[0]?.answerText || "";
    res.textContent = cleanAns ? `Answered: ${cleanAns}` : "Completed";
    card.append(promptEl, res);
    return card;
  }

  const promptEl = document.createElement("div");
  promptEl.className = "question-prompt";
  promptEl.textContent = q?.prompt || qs[0]?.prompt || "Question";
  card.appendChild(promptEl);

  const opts = Array.isArray(q?.options) && q.options.length
    ? q.options
    : Array.isArray(qs[0]?.options)
      ? qs[0].options
      : [];
  if (opts.length) {
    const optsWrap = document.createElement("div");
    optsWrap.className = "question-options";
    opts.forEach((opt, idx) => {
      const row = document.createElement("div");
      row.className = "question-opt is-readonly";
      const numEl = document.createElement("span");
      numEl.className = "question-opt-num tabular";
      numEl.textContent = `${idx + 1}.`;
      const lbl = splitRecommendedLabel(typeof opt === "string" ? opt : opt?.label || opt?.value || "");
      const txtEl = document.createElement("span");
      txtEl.className = "question-opt-text";
      txtEl.textContent = lbl.text;
      row.append(numEl, txtEl);
      if (lbl.recommended) {
        const recEl = document.createElement("span");
        recEl.className = "question-rec-badge";
        recEl.textContent = "Recommended";
        row.appendChild(recEl);
      }
      optsWrap.appendChild(row);
    });
    card.appendChild(optsWrap);
  }

  const noteEl = document.createElement("div");
  noteEl.className = "perm-resolved";
  noteEl.textContent = "Awaiting response — reply in chat";
  card.appendChild(noteEl);
  return card;
}

function renderPermissionCard(perm) {
  const pCard = document.createElement("div");
  pCard.className = "permission-card";
  pCard.dataset.requestId = perm?.requestId || "";
  const pHead = document.createElement("div");
  pHead.className = "permission-head";
  pHead.textContent = perm.title || "Allow tool execution?";
  pCard.appendChild(pHead);

  if (perm.command) {
    const pCmd = document.createElement("pre");
    pCmd.className = "permission-cmd";
    pCmd.textContent = perm.command;
    pCard.appendChild(pCmd);
  }

  const actions = document.createElement("div");
  actions.className = "permission-actions";
  const opts = perm.options?.length
    ? perm.options
    : [
        { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
        { optionId: "reject_once", name: "Deny", kind: "reject_once" },
      ];

  for (const opt of opts) {
    const isAllow = String(opt.kind || "").startsWith("allow");
    const isDeny = String(opt.kind || "").startsWith("reject");
    const b = document.createElement("button");
    b.type = "button";
    b.className = `perm-btn${opt.kind === "allow_once" ? " primary" : isDeny ? " deny" : ""}`;
    b.textContent = opt.name || opt.optionId;
    b.addEventListener("click", async () => {
      triggerHaptic(isDeny ? "reject" : "confirm", { bypassCooldown: true });
      try {
        await apiFetch(
          appendNodeIdQuery(
            `/api/permissions/${encodeURIComponent(perm.requestId)}`,
            getSessionNodeId(state.activeSession),
          ),
          {
            method: "POST",
            body: { optionId: opt.optionId, cancelled: false },
          },
        );
        if (state.activeSession) {
          state.activeSession.pendingPermissions = (state.activeSession.pendingPermissions || []).filter(
            (x) => x.requestId !== perm.requestId,
          );
          renderMessages();
        }
      } catch (err) {
        triggerHaptic("reject", { bypassCooldown: true });
        showToast(err.message);
      }
    });
    void isAllow;
    actions.appendChild(b);
  }

  pCard.appendChild(actions);
  return pCard;
}

// Safe DOM-Built GFM Markdown Renderer (recursive inline formatting + working file:// & web links)
function parseFileHref(rawHref) {
  let clean = rawHref;
  let startLine = null;
  let endLine = null;
  const hashMatch = /#L(\d+)(?:-L?(\d+))?$/i.exec(clean);
  if (hashMatch) {
    startLine = Number(hashMatch[1]);
    endLine = hashMatch[2] ? Number(hashMatch[2]) : startLine;
    clean = clean.slice(0, hashMatch.index);
  } else {
    const hashPos = clean.indexOf("#");
    if (hashPos !== -1) clean = clean.slice(0, hashPos);
  }
  return { fileTarget: clean, startLine, endLine };
}

const MD_IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=\s]+$/i;

function resolvePosixRelativePath(baseFilePath, relTarget) {
  const rawTarget = String(relTarget || "").replace(/\\/g, "/");
  const baseClean = String(baseFilePath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const lastSlash = baseClean.lastIndexOf("/");
  const stack = lastSlash > 0 ? baseClean.slice(0, lastSlash).split("/").filter(Boolean) : [];
  for (const seg of rawTarget.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (!stack.length) return null;
      stack.pop();
    } else {
      stack.push(seg);
    }
  }
  return stack.length ? stack.join("/") : null;
}

function buildWorkspaceRawUrl(relPath, source = "workspace") {
  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  const effectiveSource = String(relPath || "").startsWith("artifacts/") ? "artifacts" : source;
  return appendNodeIdQuery(
    `/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&sessionId=${encodeURIComponent(sid)}&path=${encodeURIComponent(relPath)}&source=${encodeURIComponent(effectiveSource)}`,
    getActiveNodeId(),
  );
}

function resolveMarkdownImageSrc(rawSrc, opts = null) {
  let clean = String(rawSrc || "").trim();
  if (clean.startsWith("<") && clean.endsWith(">")) {
    clean = clean.slice(1, -1).trim();
  }
  if (!clean) return null;

  if (/^https?:\/\//i.test(clean)) {
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return { src: parsed.href, openHref: parsed.href, isRemote: true, isData: false };
      }
    } catch {
      return null;
    }
    return null;
  }

  if (/^data:/i.test(clean)) {
    if (!SAFE_DATA_IMAGE_RE.test(clean)) return null;
    return { src: clean.replace(/\s+/g, ""), openHref: "", isRemote: false, isData: true };
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(clean) && !/^file:\/\//i.test(clean)) {
    return null;
  }

  let localPath = clean;
  const hashIdx = localPath.indexOf("#");
  if (hashIdx !== -1) localPath = localPath.slice(0, hashIdx);
  const qIdx = localPath.indexOf("?");
  if (qIdx !== -1) localPath = localPath.slice(0, qIdx);
  localPath = localPath.trim();
  if (!localPath || !MD_IMAGE_EXT_RE.test(localPath)) return null;

  let url;
  if (/^file:\/\//i.test(localPath) || localPath.startsWith("/") || localPath.startsWith("~/")) {
    url = buildWorkspaceRawUrl(localPath, "workspace");
  } else if (localPath.startsWith("artifacts/")) {
    const norm = resolvePosixRelativePath("", localPath);
    if (!norm) return null;
    url = buildWorkspaceRawUrl(norm, "artifacts");
  } else if (opts?.baseFilePath) {
    const baseSource = opts.baseFileSource || "workspace";
    const cleanBase =
      baseSource === "artifacts"
        ? String(opts.baseFilePath).replace(/^artifacts\/?/, "")
        : String(opts.baseFilePath);
    const resolved = resolvePosixRelativePath(cleanBase, localPath);
    if (!resolved) return null;
    const finalPath = baseSource === "artifacts" ? `artifacts/${resolved}` : resolved;
    url = buildWorkspaceRawUrl(finalPath, baseSource);
  } else {
    const norm = resolvePosixRelativePath("", localPath);
    if (!norm) return null;
    url = buildWorkspaceRawUrl(norm, "workspace");
  }

  return { src: url, openHref: url, isRemote: false, isData: false };
}

function tryReadMarkdownImage(src, startIdx) {
  if (src[startIdx] !== "!" || src[startIdx + 1] !== "[") return null;
  let i = startIdx + 2;
  let bracketDepth = 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\n") return null;
    if (ch === "`") {
      const endTick = src.indexOf("`", i + 1);
      if (endTick === -1) return null;
      i = endTick + 1;
      continue;
    }
    if (ch === "[") bracketDepth++;
    else if (ch === "]") {
      bracketDepth--;
      if (bracketDepth === 0) break;
    }
    i++;
  }
  if (bracketDepth !== 0 || i + 1 >= src.length || src[i + 1] !== "(") return null;
  const altText = src.slice(startIdx + 2, i);

  let j = i + 2;
  while (j < src.length && (src[j] === " " || src[j] === "\t")) j++;
  if (j >= src.length || src[j] === "\n") return null;

  let rawSrc = "";
  let title = "";

  if (src[j] === "<") {
    const closeAngle = src.indexOf(">", j + 1);
    if (closeAngle === -1 || src.slice(j + 1, closeAngle).includes("\n")) return null;
    rawSrc = src.slice(j + 1, closeAngle).trim();
    j = closeAngle + 1;
    while (j < src.length && (src[j] === " " || src[j] === "\t")) j++;
  } else {
    const destStart = j;
    let parenDepth = 0;
    while (j < src.length) {
      const ch = src[j];
      if (ch === "\n" || /\s/.test(ch)) break;
      if (ch === "(") parenDepth++;
      else if (ch === ")") {
        if (parenDepth === 0) break;
        parenDepth--;
      }
      j++;
    }
    if (parenDepth !== 0 || j >= src.length || src[j] === "\n") return null;
    rawSrc = src.slice(destStart, j);
    while (j < src.length && (src[j] === " " || src[j] === "\t")) j++;
  }

  if (j < src.length && (src[j] === '"' || src[j] === "'")) {
    const q = src[j];
    let tEnd = j + 1;
    while (tEnd < src.length) {
      if (src[tEnd] === "\n") return null;
      if (src[tEnd] === "\\" && tEnd + 1 < src.length) {
        tEnd += 2;
        continue;
      }
      if (src[tEnd] === q) break;
      tEnd++;
    }
    if (tEnd >= src.length || src[tEnd] !== q) return null;
    title = src.slice(j + 1, tEnd);
    j = tEnd + 1;
    while (j < src.length && (src[j] === " " || src[j] === "\t")) j++;
  }

  if (j >= src.length || src[j] !== ")" || !rawSrc) return null;
  return { altText, rawSrc, title, nextIdx: j + 1 };
}

function tryReadHtmlImgTag(src, startIdx) {
  if (src[startIdx] !== "<") return null;
  if (!/^<img(?=\s|\/?>)/i.test(src.slice(startIdx, startIdx + 6))) return null;
  const maxEnd = Math.min(src.length, startIdx + 600);
  let i = startIdx + 4;
  let quote = "";
  let closeIdx = -1;
  while (i < maxEnd) {
    const ch = src[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      closeIdx = i;
      break;
    }
    i++;
  }
  if (closeIdx === -1) return null;
  const attrStr = src.slice(startIdx + 4, closeIdx);
  const attrs = new Map();
  const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m;
  while ((m = attrRe.exec(attrStr)) !== null) {
    const k = m[1].toLowerCase();
    if (k === "src" || k === "alt" || k === "title" || k === "width") {
      attrs.set(k, m[2] ?? m[3] ?? m[4] ?? "");
    }
  }
  const rawSrc = (attrs.get("src") || "").trim();
  if (!rawSrc) return null;
  const rawW = attrs.get("width");
  let width = null;
  if (rawW && /^\d+$/.test(rawW.trim())) {
    const n = Number(rawW.trim());
    if (n >= 16 && n <= 2000) width = n;
  }
  return {
    altText: attrs.get("alt") || "",
    rawSrc,
    title: attrs.get("title") || "",
    width,
    nextIdx: closeIdx + 1,
  };
}

function buildImageNode({ altText = "", rawSrc = "", title = "", width = null }, depth = 0, opts = null) {
  const resolved = resolveMarkdownImageSrc(rawSrc, opts);
  if (!resolved) return null;

  const wrap = document.createElement("span");
  wrap.className = "md-image-wrap";

  const img = document.createElement("img");
  img.className = "md-image";
  img.src = resolved.src;
  img.alt = String(altText || "");
  if (title) img.title = String(title);
  img.loading = "lazy";
  img.decoding = "async";
  if (resolved.isRemote) {
    img.referrerPolicy = "no-referrer";
  }
  if (width) {
    img.style.maxWidth = `${width}px`;
  }
  img.addEventListener("error", () => {
    wrap.classList.add("is-broken");
    if (!wrap.querySelector(".md-image-fallback")) {
      const fb = document.createElement("span");
      fb.className = "md-image-fallback";
      fb.textContent = altText ? `[Image unavailable: ${altText}]` : "[Image unavailable]";
      wrap.appendChild(fb);
    }
  });

  if (depth === 0 && resolved.openHref) {
    const link = document.createElement("a");
    link.className = "md-image-link";
    link.href = resolved.openHref;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = title || altText || "Open full image";
    link.appendChild(img);
    wrap.appendChild(link);
  } else {
    wrap.appendChild(img);
  }

  return wrap;
}

function buildLinkNode(labelText, rawHref, depth, opts = null) {
  const href = String(rawHref || "").trim();
  const relFileRe =
    /^[^:\s]+\.(?:md|js|mjs|cjs|ts|tsx|jsx|py|css|html|json|yml|yaml|sh|txt|png|jpe?g|gif|webp|avif|svg|bmp|ico)(?:#L\d+(?:-L?\d+)?)?$/i;

  if (/^https?:\/\//i.test(href)) {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    appendInlineText(a, labelText, depth + 1, opts);
    return a;
  }

  if (href.startsWith("file://") || relFileRe.test(href)) {
    const { fileTarget, startLine, endLine } = parseFileHref(href);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "md-file-link";
    btn.title = href.replace(/^file:\/\//, "");
    appendInlineText(btn, labelText, depth + 1, opts);
    if (startLine && !/#L\d+|:\d+/.test(labelText)) {
      const ln = document.createElement("span");
      ln.className = "md-file-link-lines";
      ln.textContent = endLine && endLine !== startLine ? `:${startLine}-${endLine}` : `:${startLine}`;
      btn.appendChild(ln);
    }
    btn.addEventListener("click", () => {
      openWorkspaceFileInInspector(fileTarget, "workspace", { startLine, endLine });
    });
    return btn;
  }

  return null;
}

function tryReadBalancedLink(src, startIdx) {
  if (src[startIdx] !== "[") return null;
  let i = startIdx + 1;
  let bracketDepth = 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\n") return null;
    if (ch === "`") {
      const endTick = src.indexOf("`", i + 1);
      if (endTick === -1) return null;
      i = endTick + 1;
      continue;
    }
    if (ch === "[") bracketDepth++;
    else if (ch === "]") {
      bracketDepth--;
      if (bracketDepth === 0) break;
    }
    i++;
  }
  if (bracketDepth !== 0 || i + 1 >= src.length || src[i + 1] !== "(") return null;
  const labelText = src.slice(startIdx + 1, i);
  let j = i + 2;
  let parenDepth = 1;
  while (j < src.length) {
    const ch = src[j];
    if (ch === "\n" || /\s/.test(ch)) return null;
    if (ch === "(") parenDepth++;
    else if (ch === ")") {
      parenDepth--;
      if (parenDepth === 0) {
        return { labelText, href: src.slice(i + 2, j), nextIdx: j + 1 };
      }
    }
    j++;
  }
  return null;
}

const SLASH_CMD_EXACT_RE = /^\/[a-zA-Z][a-zA-Z0-9_-]*$/;
const SLASH_CMD_PREFIX_RE = /^\/[a-zA-Z][a-zA-Z0-9_-]*/;
const SLASH_CMD_NEXT_BOUNDARY_RE = /^$|^[\s\u00A0,;:!?)\]]/;

function getDiscoveredAgySkillCommands() {
  const out = [];
  const seen = new Set();
  const pushList = (list) => {
    if (!Array.isArray(list)) return;
    for (const c of list) {
      const raw = String(c?.name || "").trim();
      if (!raw) continue;
      const name = raw.startsWith("/") ? raw : `/${raw}`;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, desc: String(c?.desc || c?.description || "") });
    }
  };
  pushList(getMatchingEnvData()?.skillCommands);
  const activeNid = getActiveNodeId();
  if (activeNid === "local") {
    pushList(state.skillCommandsByNode?.local || state.skillCommands);
  } else {
    pushList(state.skillCommandsByNode?.[activeNid]);
  }
  return out;
}

function getKnownSlashCommandSet(extraChips = null) {
  const set = new Set();
  for (const c of CLIENT_SLASH_COMMANDS) {
    if (c?.name) set.add(String(c.name).toLowerCase());
  }
  for (const c of FALLBACK_SLASH_COMMANDS) {
    if (c?.name) set.add(String(c.name).toLowerCase());
  }
  if (getActiveProvider() === "agy") {
    for (const c of getDiscoveredAgySkillCommands()) {
      if (c?.name) set.add(String(c.name).toLowerCase());
    }
  }
  for (const c of state.activeSession?.availableCommands || []) {
    if (c?.name) set.add(String(c.name).toLowerCase());
  }
  if (Array.isArray(extraChips)) {
    for (const ch of extraChips) {
      if (ch?.kind === "command" && ch.label) {
        set.add(String(ch.label).trim().toLowerCase());
      }
    }
  }
  return set;
}

function isKnownSlashCommand(token, allowedSet = null) {
  if (!token || !SLASH_CMD_EXACT_RE.test(token)) return false;
  const set = allowedSet || getKnownSlashCommandSet();
  return set.has(token.toLowerCase());
}

function buildInlineMathNode(tex) {
  const mathApi = globalThis.AgyMath;
  if (!mathApi?.renderLatexToMathML) {
    const code = document.createElement("code");
    code.className = "md-math-fallback";
    code.textContent = tex;
    return code;
  }
  const span = document.createElement("span");
  span.className = "md-math-inline";
  span.dataset.tex = tex;
  const rendered = mathApi.renderLatexToMathML(tex, { display: false, doc: document });
  if (rendered) span.appendChild(rendered);
  return span;
}

function buildDisplayMathNode(tex, { inlineHost = false } = {}) {
  const mathApi = globalThis.AgyMath;
  const rendered = mathApi?.renderLatexToMathML?.(tex, { display: true, doc: document });
  if (inlineHost) {
    const span = document.createElement("span");
    span.className = "md-math-display";
    span.dataset.tex = tex;
    if (rendered) {
      span.appendChild(rendered);
    } else {
      const fb = document.createElement("code");
      fb.className = "md-math-fallback";
      fb.textContent = tex;
      span.appendChild(fb);
    }
    return span;
  }
  const wrap = document.createElement("div");
  wrap.className = "md-math-block";
  wrap.dataset.tex = tex;
  const scroll = document.createElement("div");
  scroll.className = "md-math-scroll";
  if (rendered) {
    scroll.appendChild(rendered);
  } else {
    const fb = document.createElement("code");
    fb.className = "md-math-fallback";
    fb.textContent = tex;
    scroll.appendChild(fb);
  }
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "copy-btn md-math-copy-btn";
  copyBtn.setAttribute("aria-label", "Copy LaTeX");
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", () => copyTextWithFeedback(copyBtn, tex));
  wrap.append(scroll, copyBtn);
  return wrap;
}

function appendInlineText(parent, text, depth = 0, opts = null) {
  const src = String(text || "");
  if (!src) return;
  if (depth > 4) {
    parent.appendChild(document.createTextNode(src));
    return;
  }

  let plainStart = 0;
  let i = 0;
  let noMoreBacktick = false;
  let noMoreLink = false;
  let noMoreImgTag = false;
  let noMoreItalic = false;
  const flushPlain = (endIdx) => {
    if (endIdx > plainStart) {
      parent.appendChild(document.createTextNode(src.slice(plainStart, endIdx)));
    }
  };

  while (i < src.length) {
    const ch = src[i];

    // 1. Inline code (`...`, ``...``, etc.)
    if (ch === "`") {
      let tickLen = 0;
      while (src[i + tickLen] === "`") tickLen++;
      if (noMoreBacktick || src.indexOf("`", i + tickLen) === -1) {
        noMoreBacktick = true;
        i += tickLen;
        continue;
      }
      let searchIdx = i + tickLen;
      let closeIdx = -1;
      while (searchIdx < src.length) {
        if (src[searchIdx] === "\n") break;
        if (src[searchIdx] === "`") {
          let runLen = 0;
          while (src[searchIdx + runLen] === "`") runLen++;
          if (runLen === tickLen) {
            closeIdx = searchIdx;
            break;
          }
          searchIdx += runLen;
          continue;
        }
        searchIdx++;
      }
      if (closeIdx !== -1) {
        let codeText = src.slice(i + tickLen, closeIdx);
        if (
          codeText.length >= 2 &&
          codeText.startsWith(" ") &&
          codeText.endsWith(" ") &&
          /[^ ]/.test(codeText)
        ) {
          codeText = codeText.slice(1, -1);
        }
        flushPlain(i);
        const code = document.createElement("code");
        code.textContent = codeText;
        parent.appendChild(code);
        i = closeIdx + tickLen;
        plainStart = i;
        continue;
      }
      i += tickLen;
      continue;
    }

    // 1a. Escaped dollar sign (\$) & inline/display LaTeX math ($...$, $$...$$, \(...\), \[...\])
    if (ch === "\\" && src[i + 1] === "$") {
      flushPlain(i);
      parent.appendChild(document.createTextNode("$"));
      i += 2;
      plainStart = i;
      continue;
    }
    if (
      globalThis.AgyMath?.tryReadInlineMath &&
      (ch === "$" || (ch === "\\" && (src[i + 1] === "(" || src[i + 1] === "[")))
    ) {
      const parsedMath = globalThis.AgyMath.tryReadInlineMath(src, i);
      if (parsedMath) {
        flushPlain(i);
        parent.appendChild(
          parsedMath.display
            ? buildDisplayMathNode(parsedMath.tex, { inlineHost: true })
            : buildInlineMathNode(parsedMath.tex),
        );
        i = parsedMath.nextIdx;
        plainStart = i;
        continue;
      }
    }

    // 1b. Markdown image ![alt](src)
    if (ch === "!" && src[i + 1] === "[" && !noMoreLink) {
      if (src.indexOf("](", i + 2) === -1) {
        noMoreLink = true;
      } else {
        const parsedImg = tryReadMarkdownImage(src, i);
        if (parsedImg) {
          const imgNode = buildImageNode(parsedImg, depth, opts);
          if (imgNode) {
            flushPlain(i);
            parent.appendChild(imgNode);
            i = parsedImg.nextIdx;
            plainStart = i;
            continue;
          }
        }
      }
    }

    // 1c. Safe inline HTML <img ...>
    if (ch === "<" && !noMoreImgTag && (src[i + 1] === "i" || src[i + 1] === "I")) {
      if (src.indexOf(">", i + 4) === -1) {
        noMoreImgTag = true;
      } else {
        const parsedHtmlImg = tryReadHtmlImgTag(src, i);
        if (parsedHtmlImg) {
          const imgNode = buildImageNode(parsedHtmlImg, depth, opts);
          if (imgNode) {
            flushPlain(i);
            parent.appendChild(imgNode);
            i = parsedHtmlImg.nextIdx;
            plainStart = i;
            continue;
          }
        }
      }
    }

    // 2. Markdown link [label](url)
    if (ch === "[" && !noMoreLink) {
      if (src.indexOf("](", i + 1) === -1) {
        noMoreLink = true;
      } else {
        const parsed = tryReadBalancedLink(src, i);
        if (parsed) {
          const node = buildLinkNode(parsed.labelText, parsed.href, depth, opts);
          if (node) {
            flushPlain(i);
            parent.appendChild(node);
            i = parsed.nextIdx;
            plainStart = i;
            continue;
          }
        }
      }
    }

    // 3. Bold (**...**)
    if (ch === "*" && src[i + 1] === "*") {
      const closeIdx = src.indexOf("**", i + 2);
      if (closeIdx > i + 2 && !/\s/.test(src[i + 2])) {
        flushPlain(i);
        const strong = document.createElement("strong");
        appendInlineText(strong, src.slice(i + 2, closeIdx), depth + 1, opts);
        parent.appendChild(strong);
        i = closeIdx + 2;
        plainStart = i;
        continue;
      }
    }

    // 4. Strikethrough (~~...~~)
    if (ch === "~" && src[i + 1] === "~") {
      const closeIdx = src.indexOf("~~", i + 2);
      if (closeIdx > i + 2 && !/\s/.test(src[i + 2])) {
        flushPlain(i);
        const del = document.createElement("del");
        appendInlineText(del, src.slice(i + 2, closeIdx), depth + 1, opts);
        parent.appendChild(del);
        i = closeIdx + 2;
        plainStart = i;
        continue;
      }
    }

    // 5. Italic (*...*) guarding path globs like lib/*.js
    if (ch === "*" && src[i + 1] !== "*" && !noMoreItalic) {
      if (src.indexOf("*", i + 1) === -1) {
        noMoreItalic = true;
      } else {
        const prevChar = i > 0 ? src[i - 1] : "";
        const nextChar = src[i + 1] || "";
        if (!/[A-Za-z0-9_/]/.test(prevChar) && nextChar && !/\s/.test(nextChar)) {
          let k = i + 1;
          let closeIdx = -1;
          while (k < src.length) {
            if (src[k] === "\n") break;
            if (src[k] === "`") {
              const tickEnd = src.indexOf("`", k + 1);
              if (tickEnd === -1) break;
              k = tickEnd + 1;
              continue;
            }
            if (src[k] === "*" && src[k + 1] !== "*") {
              const beforeEnd = src[k - 1] || "";
              const afterEnd = src[k + 1] || "";
              if (!/\s/.test(beforeEnd) && !/[A-Za-z0-9_/]/.test(afterEnd)) {
                closeIdx = k;
                break;
              }
            }
            k++;
          }
          if (closeIdx > i + 1) {
            flushPlain(i);
            const em = document.createElement("em");
            appendInlineText(em, src.slice(i + 1, closeIdx), depth + 1, opts);
            parent.appendChild(em);
            i = closeIdx + 1;
            plainStart = i;
            continue;
          }
        }
      }
    }

    // 6. Slash commands (/plan, /swarm-check, etc.) in user bubbles
    if (opts?.highlightSlash && ch === "/") {
      const prevOk = i === 0 || /[\s\u00A0]/.test(src[i - 1]);
      if (prevOk) {
        const m = SLASH_CMD_PREFIX_RE.exec(src.slice(i));
        if (m && isKnownSlashCommand(m[0], opts.allowedSlashCommands)) {
          const nextCh = src[i + m[0].length] || "";
          if (SLASH_CMD_NEXT_BOUNDARY_RE.test(nextCh)) {
            flushPlain(i);
            const span = document.createElement("span");
            span.className = "slash-cmd-inline";
            span.textContent = m[0];
            parent.appendChild(span);
            i += m[0].length;
            plainStart = i;
            continue;
          }
        }
      }
    }

    i++;
  }

  flushPlain(src.length);
}

function parseTableCells(line) {
  let s = String(line || "").trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) {
    let bsCount = 0;
    for (let k = s.length - 2; k >= 0 && s[k] === "\\"; k--) bsCount += 1;
    if (bsCount % 2 === 0) s = s.slice(0, -1);
  }

  let lastFencePosByLen = null;
  if (s.includes("`")) {
    lastFencePosByLen = new Map();
    for (let k = 0; k < s.length; ) {
      if (s[k] === "`") {
        const start = k;
        while (k < s.length && s[k] === "`") k += 1;
        lastFencePosByLen.set(k - start, start);
      } else {
        k += 1;
      }
    }
  }

  const cells = [];
  let cur = "";
  let codeFenceLen = 0;
  for (let i = 0; i < s.length; ) {
    const ch = s[i];
    if (ch === "`") {
      const start = i;
      while (i < s.length && s[i] === "`") i += 1;
      const runLen = i - start;
      cur += s.slice(start, i);
      if (codeFenceLen === 0) {
        const lastPos = lastFencePosByLen?.get(runLen);
        if (lastPos !== undefined && lastPos > start) {
          codeFenceLen = runLen;
        }
      } else if (runLen === codeFenceLen) {
        codeFenceLen = 0;
      }
      continue;
    }
    if (codeFenceLen === 0) {
      if (
        globalThis.AgyMath?.tryReadInlineMath &&
        (ch === "$" || (ch === "\\" && (s[i + 1] === "(" || s[i + 1] === "[")))
      ) {
        const mathHit = globalThis.AgyMath.tryReadInlineMath(s, i);
        if (mathHit) {
          cur += s.slice(i, mathHit.nextIdx);
          i = mathHit.nextIdx;
          continue;
        }
      }
      if (ch === "\\" && i + 1 < s.length) {
        const nxt = s[i + 1];
        if (nxt === "|") {
          cur += "|";
          i += 2;
          continue;
        }
        if (nxt === "\\" || nxt === "`") {
          cur += ch + nxt;
          i += 2;
          continue;
        }
      }
      if (ch === "|") {
        cells.push(cur.trim());
        cur = "";
        i += 1;
        continue;
      }
    }
    cur += ch;
    i += 1;
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparatorRow(line) {
  const cells = parseTableCells(line);
  return cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c));
}

function isPipeTableStart(lines, idx) {
  if (idx + 1 >= lines.length) return false;
  const head = lines[idx].trim();
  const sep = lines[idx + 1].trim();
  return head.startsWith("|") && sep.startsWith("|") && isTableSeparatorRow(sep);
}

function parseCodeFenceOpen(trimmedLine) {
  const m = /^(`{3,}|~{3,})(.*)$/.exec(trimmedLine);
  if (!m) return null;
  const marker = m[1];
  const char = marker[0];
  const len = marker.length;
  const rest = m[2];
  if (char === "`") {
    const trimmedRest = rest.trimEnd();
    if (trimmedRest.endsWith(marker) && trimmedRest.length > len) {
      const inner = trimmedRest.slice(0, -len);
      if (!inner.includes(marker)) {
        return { singleLine: true, code: inner.trim(), lang: "code", char, len };
      }
    }
    // CommonMark §4.5: backtick fence info strings cannot contain backticks
    if (rest.includes("`")) return null;
  }
  return { singleLine: false, lang: rest.trim(), char, len };
}

function isCodeFenceClose(trimmedLine, fenceChar, fenceLen) {
  if (trimmedLine.length < fenceLen) return false;
  for (let idx = 0; idx < trimmedLine.length; idx += 1) {
    if (trimmedLine[idx] !== fenceChar) return false;
  }
  return true;
}

function buildMarkdownCodeBlock(codeStr, langLabel = "text") {
  const cb = document.createElement("div");
  cb.className = "code-block";
  const head = document.createElement("div");
  head.className = "code-head";
  const lang = document.createElement("span");
  lang.textContent = langLabel || "text";
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "copy-btn";
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", () => copyTextWithFeedback(copyBtn, codeStr));
  head.append(lang, copyBtn);
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.textContent = codeStr;
  pre.appendChild(code);
  cb.append(head, pre);
  return cb;
}

function isTaskListLine(raw) {
  return /^[-*+]\s+\[[ xX]\]\s+/.test(String(raw || "").trim());
}

function parseListLine(raw) {
  const expanded = String(raw || "").replace(/\t/g, "  ");
  const ulM = /^(\s*)[-*+]\s+(.+)$/.exec(expanded);
  if (ulM && !/^\[[ xX]\]\s+/.test(ulM[2])) {
    return { tag: "ul", indent: ulM[1].length, start: 1, text: ulM[2] };
  }
  const olM = /^(\s*)(\d+)\.\s+(.+)$/.exec(expanded);
  if (olM) {
    return { tag: "ol", indent: olM[1].length, start: Number(olM[2]), text: olM[3] };
  }
  return null;
}

function renderMarkdownToFragment(
  md,
  {
    preserveLineBreaks = false,
    highlightSlash = false,
    allowedSlashCommands = null,
    baseFilePath = "",
    baseFileSource = "workspace",
  } = {},
) {
  const frag = document.createDocumentFragment();
  const lines = String(md || "").replace(/\r\n?|\u2028|\u2029/g, "\n").split("\n");
  const inlineOpts =
    highlightSlash || baseFilePath
      ? { highlightSlash, allowedSlashCommands, baseFilePath, baseFileSource }
      : null;
  let i = 0;

  while (i < lines.length) {
    const loopStartI = i;
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      frag.appendChild(document.createElement("hr"));
      i += 1;
      continue;
    }

    // Fenced code block (single-line ```...``` or multi-line ```/~~~ of length >= 3)
    const fenceOpen = parseCodeFenceOpen(trimmed);
    if (fenceOpen) {
      if (fenceOpen.singleLine) {
        frag.appendChild(buildMarkdownCodeBlock(fenceOpen.code, fenceOpen.lang || "code"));
        i += 1;
        continue;
      }
      const langLabel = fenceOpen.lang || "text";
      const codeLines = [];
      i += 1;
      while (i < lines.length && !isCodeFenceClose(lines[i].trim(), fenceOpen.char, fenceOpen.len)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      const hasClosingFence = i < lines.length;
      if (hasClosingFence) i += 1;
      const bodyStr = codeLines.join("\n");
      if (
        hasClosingFence &&
        langLabel.toLowerCase() === "math" &&
        bodyStr.trim() &&
        globalThis.AgyMath?.renderLatexToMathML
      ) {
        frag.appendChild(buildDisplayMathNode(bodyStr.trim()));
        continue;
      }
      frag.appendChild(buildMarkdownCodeBlock(bodyStr, langLabel));
      continue;
    }

    // Block-level LaTeX display math ($$...$$, \[...\], standalone \begin{...})
    const mathBlock = globalThis.AgyMath?.matchDisplayMathBlock?.(lines, i);
    if (mathBlock) {
      frag.appendChild(buildDisplayMathNode(mathBlock.tex));
      i = mathBlock.nextIdx;
      continue;
    }

    // Headings h1-h4
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      const h = document.createElement(`h${level}`);
      appendInlineText(h, hMatch[2], 0, inlineOpts);
      frag.appendChild(h);
      i += 1;
      continue;
    }

    // Blockquote & GitHub callout alerts
    if (trimmed.startsWith(">")) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const alertMatch = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](.*)$/i.exec(quoteLines[0] || "");
      if (alertMatch) {
        const kind = alertMatch[1].toLowerCase();
        const box = document.createElement("div");
        box.className = `callout ${kind}`;
        const title = document.createElement("div");
        title.className = "callout-title";
        title.textContent = alertMatch[1][0].toUpperCase() + alertMatch[1].slice(1).toLowerCase();
        const body = document.createElement("div");
        const restText = [alertMatch[2].trim(), ...quoteLines.slice(1)].filter(Boolean).join(" ");
        appendInlineText(body, restText, 0, inlineOpts);
        box.append(title, body);
        frag.appendChild(box);
      } else {
        const bq = document.createElement("blockquote");
        appendInlineText(bq, quoteLines.join(" "), 0, inlineOpts);
        frag.appendChild(bq);
      }
      continue;
    }

    // GFM Pipe Table
    if (isPipeTableStart(lines, i)) {
      const headers = parseTableCells(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(parseTableCells(lines[i]));
        i += 1;
      }
      const wrap = document.createElement("div");
      wrap.className = "md-table-wrap";
      const table = document.createElement("table");
      table.className = "md-table";
      const thead = document.createElement("thead");
      const htr = document.createElement("tr");
      for (const hText of headers) {
        const th = document.createElement("th");
        appendInlineText(th, hText, 0, inlineOpts);
        htr.appendChild(th);
      }
      thead.appendChild(htr);
      const tbody = document.createElement("tbody");
      for (const row of rows) {
        const tr = document.createElement("tr");
        for (let col = 0; col < headers.length; col++) {
          const td = document.createElement("td");
          const cellText = col < row.length ? row[col] : "";
          if (cellText) appendInlineText(td, cellText, 0, inlineOpts);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.append(thead, tbody);
      wrap.appendChild(table);
      frag.appendChild(wrap);
      continue;
    }

    // Task checklist items
    if (isTaskListLine(line)) {
      const ul = document.createElement("ul");
      ul.className = "doc-check-list";
      while (i < lines.length) {
        const m = /^[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(lines[i].trim());
        if (!m) break;
        const done = m[1].toLowerCase() === "x";
        const li = document.createElement("li");
        li.className = `doc-check-item ${done ? "is-done" : ""}`;
        const glyph = document.createElement("span");
        glyph.className = `doc-check-glyph ${done ? "done" : "todo"}`;
        glyph.setAttribute("aria-hidden", "true");
        glyph.textContent = done ? "✓" : "○";
        const body = document.createElement("span");
        appendInlineText(body, m[2], 0, inlineOpts);
        li.append(glyph, body);
        ul.appendChild(li);
        i += 1;
      }
      frag.appendChild(ul);
      continue;
    }

    // Bullet / Ordered lists (supporting nested indentation and loose blank-line items)
    const firstList = parseListLine(line);
    if (firstList) {
      const createListEl = (parsed) => {
        const listEl = document.createElement(parsed.tag);
        if (parsed.tag === "ol" && Number.isFinite(parsed.start) && parsed.start !== 1) {
          listEl.start = parsed.start;
        }
        return listEl;
      };
      const rootList = createListEl(firstList);
      const stack = [{ indent: firstList.indent, tag: firstList.tag, el: rootList, lastLi: null }];
      while (i < lines.length) {
        const curRaw = lines[i];
        if (!curRaw.trim()) {
          let k = i;
          while (k < lines.length && !lines[k].trim()) k += 1;
          if (k >= lines.length || isTaskListLine(lines[k])) break;
          const nextList = parseListLine(lines[k]);
          if (!nextList) break;
          const top = stack[stack.length - 1];
          const canContinue =
            nextList.indent > top.indent ||
            stack.some((f) => f.tag === nextList.tag && f.indent === nextList.indent);
          if (!canContinue) break;
          i = k;
          continue;
        }
        if (isTaskListLine(curRaw)) break;
        const parsed = parseListLine(curRaw);
        if (!parsed) break;

        if (parsed.indent > stack[stack.length - 1].indent && stack[stack.length - 1].lastLi) {
          const sub = createListEl(parsed);
          stack[stack.length - 1].lastLi.appendChild(sub);
          stack.push({ indent: parsed.indent, tag: parsed.tag, el: sub, lastLi: null });
        } else {
          while (
            stack.length > 1 &&
            (parsed.indent < stack[stack.length - 1].indent ||
              (parsed.indent === stack[stack.length - 1].indent &&
                parsed.tag !== stack[stack.length - 1].tag))
          ) {
            stack.pop();
          }
          if (parsed.tag !== stack[stack.length - 1].tag) {
            if (stack.length === 1) break;
            if (stack[stack.length - 1].lastLi) {
              const sub = createListEl(parsed);
              stack[stack.length - 1].lastLi.appendChild(sub);
              stack.push({ indent: parsed.indent, tag: parsed.tag, el: sub, lastLi: null });
            }
          }
        }

        const li = document.createElement("li");
        appendInlineText(li, parsed.text, 0, inlineOpts);
        stack[stack.length - 1].el.appendChild(li);
        stack[stack.length - 1].lastLi = li;
        i += 1;
      }
      frag.appendChild(rootList);
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      if (!t) break;
      if (
        paraLines.length > 0 &&
        (Boolean(parseCodeFenceOpen(t)) ||
          t.startsWith(">") ||
          /^(#{1,4})\s+/.test(t) ||
          /^[-*+]\s+/.test(t) ||
          /^\d+\.\s+/.test(t) ||
          /^(-{3,}|\*{3,}|_{3,})$/.test(t) ||
          isPipeTableStart(lines, i) ||
          Boolean(globalThis.AgyMath?.isDisplayMathStartLine?.(lines, i)))
      ) {
        break;
      }
      paraLines.push(preserveLineBreaks ? lines[i].trimEnd() : t);
      i += 1;
    }
    if (paraLines.length) {
      const p = document.createElement("p");
      if (preserveLineBreaks) {
        paraLines.forEach((pLine, idx) => {
          if (idx > 0) p.appendChild(document.createElement("br"));
          appendInlineText(p, pLine, 0, inlineOpts);
        });
      } else {
        appendInlineText(p, paraLines.join(" "), 0, inlineOpts);
      }
      frag.appendChild(p);
    }

    if (i === loopStartI) {
      const p = document.createElement("p");
      appendInlineText(p, lines[i].trim(), 0, inlineOpts);
      frag.appendChild(p);
      i += 1;
    }
  }

  return frag;
}

// Right Draggable Workspace Panel (Environment, Changes, Swarm, Terminal, Files)
function buildCodeLinesTable(text, highlightRange = null) {
  const table = document.createElement("table");
  table.className = "code-table";
  const tbody = document.createElement("tbody");
  const lines = String(text || "").split("\n");
  const capped = lines.slice(0, 3000);
  const hlStart = highlightRange?.startLine || 0;
  const hlEnd = highlightRange?.endLine || hlStart;

  const frag = document.createDocumentFragment();
  capped.forEach((line, idx) => {
    const ln = idx + 1;
    const tr = document.createElement("tr");
    if (hlStart && ln >= hlStart && ln <= hlEnd) {
      tr.className = "code-line-highlight";
      if (ln === hlStart) tr.dataset.scrollTarget = "1";
    }
    const tdLn = document.createElement("td");
    tdLn.className = "diff-ln";
    tdLn.textContent = String(ln);
    const tdCode = document.createElement("td");
    tdCode.className = "diff-code";
    tdCode.textContent = line;
    tr.append(tdLn, tdCode);
    frag.appendChild(tr);
  });
  if (lines.length > capped.length) {
    const tr = document.createElement("tr");
    const tdLn = document.createElement("td");
    tdLn.className = "diff-ln";
    const tdMsg = document.createElement("td");
    tdMsg.className = "diff-code muted";
    tdMsg.textContent = `... (${lines.length - capped.length} more lines omitted for display speed)`;
    tr.append(tdLn, tdMsg);
    frag.appendChild(tr);
  }
  tbody.appendChild(frag);
  table.appendChild(tbody);
  return table;
}

async function copyTextWithFeedback(btn, text) {
  const ok = await writeClipboardText(text);
  if (ok) {
    triggerHaptic("confirm", { bypassCooldown: true });
    btn.textContent = "Copied";
    window.setTimeout(() => {
      btn.textContent = "Copy";
    }, 1400);
  } else {
    triggerHaptic("reject", { bypassCooldown: true });
    showToast("Clipboard unavailable");
  }
}

// 1. Live Environment & Quota Pane
const ENV_CACHE_SOFT_LIMIT = 40;
let envRefreshTimer = null;
function scheduleEnvironmentRefresh({ delayMs = 700 } = {}) {
  if (envRefreshTimer) return;
  envRefreshTimer = window.setTimeout(() => {
    envRefreshTimer = null;
    refreshEnvironment({ force: true });
  }, delayMs);
}

function getCurrentEnvKey(nodeId = getActiveNodeId(), sid = state.activeChatId || "", cwd = getActiveCwd(), provider = getActiveProvider()) {
  const base = `${sid}:${cwd}:${provider}`;
  return !nodeId || nodeId === "local" ? base : `${nodeId}:${base}`;
}

function cacheEnvData(key, data) {
  if (!key || !data || data.offline) return;
  if (state.envCache.has(key)) {
    state.envCache.delete(key);
  }
  state.envCache.set(key, data);
  while (state.envCache.size > ENV_CACHE_SOFT_LIMIT) {
    const oldestKey = state.envCache.keys().next().value;
    if (oldestKey === undefined) break;
    state.envCache.delete(oldestKey);
  }
}

function clearEnvCacheForSession(sessionId) {
  if (!sessionId) return;
  const localPrefix = `${sessionId}:`;
  const nodeNeedle = `:${sessionId}:`;
  for (const key of Array.from(state.envCache.keys())) {
    if (key.startsWith(localPrefix) || key.includes(nodeNeedle)) {
      state.envCache.delete(key);
    }
  }
}

function getMatchingEnvData() {
  if (state.envState.data) {
    if (state.envState.dataRef && state.envState.dataRef !== state.envState.data) {
      return state.envState.data;
    }
    if (!state.envState.dataKey || state.envState.dataKey === getCurrentEnvKey()) {
      return state.envState.data;
    }
  }
  if (!state.envState.error) {
    return state.envCache.get(getCurrentEnvKey()) || null;
  }
  return null;
}

function resetEnvStateForSessionSwitch() {
  if (envRefreshTimer) {
    clearTimeout(envRefreshTimer);
    envRefreshTimer = null;
  }
  state.envState.key = null;
  state.envState.dataKey = null;
  state.envState.data = null;
  state.envState.dataRef = null;
  state.envState.loading = false;
  state.envState.error = null;
  state.envState.reqSeq = (state.envState.reqSeq || 0) + 1;
}

function applyLiveUsageToEnvState(sessionId, usage) {
  const envData = getMatchingEnvData();
  if (
    !usage ||
    typeof usage.used !== "number" ||
    !Number.isFinite(usage.used) ||
    sessionId !== state.activeChatId ||
    !envData?.context
  ) {
    return;
  }
  const ctx = envData.context;
  ctx.used = Math.max(0, usage.used);
  if (typeof usage.size === "number" && Number.isFinite(usage.size) && usage.size > 0) {
    ctx.size = usage.size;
  }
  ctx.usedPct = ctx.size > 0 ? Math.min(100, Math.round((ctx.used / ctx.size) * 100)) : 0;
  ctx.freeTokens = Math.max(0, (ctx.size || 0) - ctx.used);
  if (state.activeInspectorTab === "environment") {
    renderEnvironmentPane();
  }
}

async function refreshEnvironment({ force = false } = {}) {
  const nodeId = getActiveNodeId();
  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  const provider = getActiveProvider();
  const key = getCurrentEnvKey(nodeId, sid, cwd, provider);
  if (!force && state.envState.dataKey === key && state.envState.data && !state.envState.error) return;
  if (!force && state.envState.loading && state.envState.key === key) return;

  if (nodeId !== "local" && !isNodeOnline(nodeId)) {
    state.envState.loading = false;
    state.envState.key = key;
    state.envState.dataKey = key;
    state.envState.error = null;
    const offlinePayload = { offline: true, nodeId, nodeLabel: getNodeLabel(nodeId) };
    state.envState.data = offlinePayload;
    state.envState.dataRef = offlinePayload;
    if (state.activeInspectorTab === "environment") renderEnvironmentPane();
    return;
  }

  const reqId = (state.envState.reqSeq || 0) + 1;
  state.envState.reqSeq = reqId;
  state.envState.loading = true;
  state.envState.key = key;

  // Keep /api/quota independent so slow or failing quota refreshes never block or poison Environment rows.
  if (
    provider === "agy" &&
    !state.quotaState.syncing &&
    !state.quotaState.loading &&
    (force || !state.quotaState.data)
  ) {
    state.quotaState.loading = true;
    apiFetch("/api/quota")
      .then((quotaData) => {
        if (!state.quotaState.syncing && quotaData !== undefined) {
          state.quotaState.data = quotaData;
          if (state.activeInspectorTab === "environment") renderEnvironmentPane();
        }
      })
      .catch(() => {})
      .finally(() => {
        state.quotaState.loading = false;
      });
  }

  let stale = false;
  let envData = null;
  try {
    envData = await apiFetch(
      appendNodeIdQuery(
        `/api/workspace/environment?sessionId=${encodeURIComponent(sid)}&cwd=${encodeURIComponent(cwd)}&provider=${encodeURIComponent(provider)}`,
        nodeId,
      ),
    );
    if (envData && !envData.offline) {
      cacheEnvData(key, envData);
    }
    if (
      reqId !== state.envState.reqSeq ||
      getActiveNodeId() !== nodeId ||
      (state.activeChatId || "") !== sid ||
      getActiveCwd() !== cwd ||
      getActiveProvider() !== provider
    ) {
      stale = true;
      return;
    }
    state.envState.data = envData;
    state.envState.dataKey = key;
    state.envState.dataRef = envData;
    state.envState.error = null;
    if (provider === "agy" && Array.isArray(envData?.skillCommands)) {
      const globalSkills = envData.skillCommands.filter((c) => c && c.scope !== "workspace");
      if (nodeId === "local") {
        state.skillCommands = globalSkills;
        state.skillCommandsByNode.local = globalSkills;
      } else {
        state.skillCommandsByNode[nodeId] = envData.skillCommands;
      }
    }
  } catch (err) {
    if (
      reqId !== state.envState.reqSeq ||
      getActiveNodeId() !== nodeId ||
      (state.activeChatId || "") !== sid ||
      getActiveCwd() !== cwd ||
      getActiveProvider() !== provider
    ) {
      stale = true;
      return;
    }
    state.envCache.delete(key);
    state.envState.data = null;
    state.envState.dataKey = null;
    state.envState.dataRef = null;
    state.envState.error = err.message;
  } finally {
    if (reqId === state.envState.reqSeq) {
      state.envState.loading = false;
      const matchesCurrent =
        getActiveNodeId() === nodeId &&
        (state.activeChatId || "") === sid &&
        getActiveCwd() === cwd &&
        getActiveProvider() === provider;
      if (!stale && matchesCurrent) {
        if (state.activeInspectorTab === "environment") renderEnvironmentPane();
      } else {
        state.envState.key = null;
        if (
          state.activeInspectorTab === "environment" &&
          state.envState.dataKey !== getCurrentEnvKey() &&
          !state.envState.error
        ) {
          void refreshEnvironment();
        }
      }
    }
  }

  if (
    !stale &&
    envData &&
    state.envState.data === envData &&
    provider === "agy" &&
    Array.isArray(envData.skillCommands)
  ) {
    try {
      syncComposerSlashHighlights();
      if (slashMenuEl && !slashMenuEl.hidden) updateSlashMenu();
    } catch {
      // Never let transient composer DOM/selection errors disrupt environment refresh.
    }
  }
}

function renderEnvironmentPane() {
  const envKey = getCurrentEnvKey();
  const prevPane = inspectorContentEl?.querySelector?.(".context-pane") || null;
  const prevScrollTop = prevPane?.dataset?.envKey === envKey ? (prevPane.scrollTop || 0) : 0;
  const pane = document.createElement("div");
  pane.className = "context-pane";
  pane.dataset.envKey = envKey;

  const envData = getMatchingEnvData();
  const isEnvLoading =
    !envData &&
    !isActiveNodeOffline() &&
    !state.envState.error &&
    Boolean(state.envState.loading);
  const activeProv = getActiveProvider();
  let activeModelDisplay = "Not set";
  if (activeProv === "opencode") {
    const ocOpts = getOpenCodeConfigOptions();
    const ocVals = getOpenCodeActiveValues(ocOpts);
    const ocModelOpt = getOpenCodeOptionByKind(ocOpts, "model");
    const ocEffOpt = getOpenCodeOptionByKind(ocOpts, "effort");
    const mLabel = formatOpenCodeModelDisplay(ocVals.model, ocModelOpt);
    const eLabel =
      ocVals.effort && ocVals.effort.toLowerCase() !== "default"
        ? ocEffOpt?.options?.find((x) => x.value === ocVals.effort)?.name || ocVals.effort
        : "";
    activeModelDisplay = eLabel ? `${mLabel} · ${eLabel}` : mLabel;
  } else {
    const opts = getEffectiveConfigOptions();
    const modelOpt = opts.find((o) => o.id === "model");
    const ms = getEffectiveModelState();
    activeModelDisplay = formatRoleLabel({ model: ms.model, effort: ms.effort }, modelOpt);
  }

  // Environment summary
  const envSec = document.createElement("section");
  envSec.className = "context-section";
  const envH = document.createElement("h3");
  envH.textContent = "Environment";
  const envRows = document.createElement("div");
  envRows.className = "context-rows";

  const activeCwd = getActiveCwd();
  const fallbackEnvRows = state.activeSession
    ? [
        ["Project", formatActiveChatSubtitle(state.activeSession)],
        ["Workspace", activeCwd ? contractPath(activeCwd) : "None"],
      ]
    : [["Workspace", contractPath(activeCwd)]];
  const rows = [
    ...(envData?.environment || fallbackEnvRows),
    ["Active model", activeModelDisplay],
  ];
  let rawActiveModelId = "";
  if (activeProv !== "opencode") {
    const ms = getEffectiveModelState();
    rawActiveModelId = ms.model || "";
  }
  for (const [k, v] of rows) {
    const row = document.createElement("div");
    row.className = "context-row";
    const lbl = document.createElement("span");
    lbl.className = "context-row-label";
    lbl.textContent = k;
    const val = document.createElement("span");
    val.className = "context-row-val truncate";
    if (k === "Active model" && activeProv !== "opencode") {
      renderModelNameWithBrand(val, v, rawActiveModelId || v, { provider: activeProv });
    } else {
      val.textContent = v;
    }
    row.append(lbl, val);
    envRows.appendChild(row);
  }
  envSec.append(envH, envRows);
  if (envData?.offline || isActiveNodeOffline()) {
    const offEl = document.createElement("p");
    offEl.className = "card-sub muted";
    offEl.textContent = `${getNodeLabel(getActiveNodeId())} is offline — live environment data resumes when awake.`;
    envSec.appendChild(offEl);
  } else if (!envData && state.envState.error) {
    const errEl = document.createElement("p");
    errEl.className = "card-sub muted";
    errEl.textContent = `Environment refresh failed: ${state.envState.error}`;
    envSec.appendChild(errEl);
  } else if (isEnvLoading) {
    const loadNoteEl = document.createElement("p");
    loadNoteEl.className = "card-sub muted";
    loadNoteEl.textContent = "Loading environment…";
    envSec.appendChild(loadNoteEl);
  }

  // Context window & tokens
  const ctxSec = document.createElement("section");
  ctxSec.className = "context-section";
  const ctx = envData?.context || {
    used: 0,
    size: 1048576,
    usedPct: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    uncachedInputTokens: 0,
    totalPromptTokens: 0,
    outputTokens: 0,
    estCostUsd: 0,
    calls: 0,
    checkpoints: 0,
    freeTokens: 1048576,
    breakdown: [],
    topConsumers: [],
  };
  const ctxH = document.createElement("h3");
  ctxH.textContent = isEnvLoading
    ? "Context window · Loading…"
    : `Context window · ${formatNum(ctx.used)} / ${formatNum(ctx.size)} (${ctx.usedPct}%)`;

  const track = document.createElement("div");
  track.className = `progress-track${ctx.usedPct >= state.settings.compactThreshold ? " is-warn" : ""}`;
  const breakdown = Array.isArray(ctx.breakdown) ? ctx.breakdown : [];
  if (breakdown.length && ctx.size > 0) {
    const segWrap = document.createElement("div");
    segWrap.className = "ctx-stacked-bar";
    for (let i = 0; i < breakdown.length; i++) {
      const seg = breakdown[i];
      const pctWidth = Math.max(0.6, Math.min(100, (seg.tokens / ctx.size) * 100));
      const el = document.createElement("span");
      el.className = `ctx-seg ctx-seg-${i % 8} seg-${seg.id}`;
      el.style.width = `${pctWidth.toFixed(2)}%`;
      el.title = `${seg.label}: ~${formatNum(seg.tokens)} (${seg.pct}%)`;
      segWrap.appendChild(el);
    }
    track.appendChild(segWrap);
  } else {
    const fill = document.createElement("div");
    fill.className = "progress-fill";
    fill.style.width = `${Math.max(ctx.usedPct > 0 ? 2 : 0, Math.min(100, ctx.usedPct))}%`;
    if (ctx.usedPct >= state.settings.compactThreshold) {
      fill.style.background = "var(--amber)";
    }
    track.appendChild(fill);
  }
  ctxSec.append(ctxH, track);

  if (breakdown.length) {
    const bdList = document.createElement("div");
    bdList.className = "ctx-breakdown-list";
    for (let i = 0; i < breakdown.length; i++) {
      const seg = breakdown[i];
      const row = document.createElement("div");
      row.className = "ctx-breakdown-row";
      const left = document.createElement("span");
      left.className = "ctx-breakdown-left truncate";
      const dot = document.createElement("span");
      dot.className = `ctx-seg-dot ctx-seg-${i % 8} seg-${seg.id}`;
      const lbl = document.createElement("span");
      lbl.className = "truncate";
      lbl.textContent = seg.label;
      left.append(dot, lbl);

      const right = document.createElement("span");
      right.className = "ctx-breakdown-val tabular";
      right.textContent = `~${formatNum(seg.tokens)} (${seg.pct}%)`;
      row.append(left, right);
      bdList.appendChild(row);
    }
    const freeRow = document.createElement("div");
    freeRow.className = "ctx-breakdown-row is-free";
    const fLeft = document.createElement("span");
    fLeft.className = "ctx-breakdown-left";
    const fDot = document.createElement("span");
    fDot.className = "ctx-seg-dot seg-free";
    const fLbl = document.createElement("span");
    fLbl.textContent = "Free space";
    fLeft.append(fDot, fLbl);
    const fVal = document.createElement("span");
    fVal.className = "ctx-breakdown-val tabular";
    const freeTok = ctx.freeTokens ?? Math.max(0, (ctx.size || 0) - (ctx.used || 0));
    const freePct = ctx.size > 0 ? Math.max(0, Math.round((freeTok / ctx.size) * 1000) / 10) : 100;
    fVal.textContent = `${formatNum(freeTok)} (${freePct}%)`;
    freeRow.append(fLeft, fVal);
    bdList.appendChild(freeRow);
    ctxSec.appendChild(bdList);

    const bdNote = document.createElement("p");
    bdNote.className = "card-sub muted";
    bdNote.textContent = "Active share estimated from transcript since last checkpoint calibrated to ACP usage.";
    ctxSec.appendChild(bdNote);
  }

  if (Array.isArray(ctx.topConsumers) && ctx.topConsumers.length) {
    const det = document.createElement("details");
    det.className = "ctx-consumers";
    det.open = Boolean(state.ctxConsumersExpanded);
    const sum = document.createElement("summary");
    const sumTitle = document.createElement("span");
    sumTitle.className = "ctx-consumers-title";
    sumTitle.textContent = `Largest items in active context (${ctx.topConsumers.length})`;
    const sumCaret = document.createElement("span");
    sumCaret.className = "ctx-consumers-caret";
    sumCaret.setAttribute("aria-hidden", "true");
    sumCaret.textContent = "▸";
    sum.append(sumTitle, sumCaret);
    det.appendChild(sum);
    const list = document.createElement("div");
    list.className = "ctx-consumers-list";
    for (const c of ctx.topConsumers) {
      const r = document.createElement("div");
      r.className = "ctx-consumer-row";
      const lbl = document.createElement("span");
      lbl.className = "context-row-label truncate";
      lbl.textContent = c.label;
      lbl.title = c.label;
      const val = document.createElement("span");
      val.className = "context-row-val tabular";
      val.textContent = `~${formatNum(c.tokens)}`;
      r.append(lbl, val);
      list.appendChild(r);
    }
    det.appendChild(list);
    wireAnimatedDetails(det, {
      onToggle: (open) => {
        state.ctxConsumersExpanded = Boolean(open);
      },
    });
    ctxSec.appendChild(det);
  }

  if (activeProv === "agy") {
    const totalsH = document.createElement("h4");
    totalsH.className = "context-subhead";
    totalsH.textContent = "Session totals (all turns)";

    const tokenSub = document.createElement("dl");
    tokenSub.className = "kv-grid";
    const uSum = envData?.usageSummary || null;
    const tokenRows = [
      ["Uncached input", formatNum(ctx.uncachedInputTokens)],
      ["Cache read", formatNum(ctx.cacheReadTokens)],
      ["Output tokens", formatNum(ctx.outputTokens)],
      ["LLM calls", String(uSum?.calls ?? ctx.calls ?? 0)],
      ["Checkpoints", String(ctx.checkpoints || 0)],
      [
        "Est. API equiv.",
        `$${Number(uSum?.total_cost_usd ?? ctx.estCostUsd ?? 0).toFixed(2)}`,
        "Cumulative session API-equivalent cost using native date-aware per-model rates (all turns)",
      ],
    ];
    if (uSum) {
      tokenRows.push([
        "Cache excl. API",
        `$${Number(uSum.total_cost_excl_cache_usd || 0).toFixed(2)}`,
        "Uncached input + output only (excludes discounted cache reads)",
      ]);
      if (Number(uSum.monitor_calls || 0) > 0) {
        const s3Note = Number(uSum.monitor_s3_calls || 0) > 0 ? ` (${uSum.monitor_s3_calls} S3)` : "";
        tokenRows.push([
          "Safety monitors",
          `${uSum.monitor_calls}${s3Note} · ~$${Number(uSum.monitor_cost_usd || 0).toFixed(2)}`,
          "Hidden background safety monitor calls (sir_flash_lite + gemini-4-hydrogen-sonar) included in totals",
        ]);
      }
    }
    for (const [k, v, tip] of tokenRows) {
      const dt = document.createElement("dt");
      dt.textContent = k;
      if (tip) dt.title = tip;
      const dd = document.createElement("dd");
      dd.textContent = v;
      if (tip) dd.title = tip;
      tokenSub.append(dt, dd);
    }
    ctxSec.append(totalsH, tokenSub);

    if (state.activeChatId && (uSum?.calls > 0 || ctx.calls > 0)) {
      const subActs = document.createElement("div");
      subActs.className = "context-subactions";
      const metaParts = [];
      if (uSum?.subagent_count > 0) metaParts.push(`+${uSum.subagent_count} sub`);
      if (uSum?.switch_count > 0) metaParts.push(`${uSum.switch_count} sw`);
      if (uSum?.auto_switch_count > 0) metaParts.push(`${uSum.auto_switch_count} autosw`);
      if (uSum?.rewind_count > 0) metaParts.push(`${uSum.rewind_count} rw`);
      if (uSum?.monitor_calls > 0) metaParts.push(`${uSum.monitor_calls} mon`);
      const metaLbl = document.createElement("span");
      metaLbl.className = "muted tabular";
      metaLbl.textContent = metaParts.join(" · ");
      const timelineBtn = document.createElement("button");
      timelineBtn.type = "button";
      timelineBtn.className = "sync-btn";
      timelineBtn.textContent = "Step timeline";
      timelineBtn.addEventListener("click", () => {
        usageController?.openChatDetail(state.activeChatId);
      });
      subActs.append(metaLbl, timelineBtn);
      ctxSec.appendChild(subActs);
    }
  }

  // Model quotas (native agy /quota + statusLine)
  const quotaSec = document.createElement("section");
  quotaSec.className = "context-section";
  const quotaHead = document.createElement("div");
  quotaHead.className = "context-section-head";
  const quotaH = document.createElement("h3");
  quotaH.textContent = "Model quotas";

  const quotaActions = document.createElement("div");
  quotaActions.className = "context-head-actions";
  const openUsageBtn = document.createElement("button");
  openUsageBtn.type = "button";
  openUsageBtn.className = "sync-btn";
  openUsageBtn.textContent = "Usage";
  openUsageBtn.title = "Open Usage & Quota analytics";
  openUsageBtn.addEventListener("click", () => {
    setView("usage");
  });

  const syncBtn = document.createElement("button");
  syncBtn.type = "button";
  syncBtn.className = `sync-btn${state.quotaState.syncing ? " spinning" : ""}`;
  syncBtn.disabled = state.quotaState.syncing;
  syncBtn.innerHTML = `
    <svg class="sync-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>
    </svg>
    <span>${state.quotaState.syncing ? "Syncing..." : "Sync quota"}</span>`;
  syncBtn.addEventListener("click", syncQuotaNow);
  quotaActions.append(openUsageBtn, syncBtn);
  quotaHead.append(quotaH, quotaActions);
  quotaSec.appendChild(quotaHead);

  const q = state.quotaState.data;
  if (!q) {
    const p = document.createElement("p");
    p.className = "card-sub muted";
    p.textContent = "Loading quota via agy usage...";
    quotaSec.appendChild(p);
  } else if (q.available && q.buckets?.length) {
    const appendNumericTokens = (target, text) => {
      const s = String(text ?? "");
      const re = /~?\$\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?%/g;
      let last = 0;
      for (const m of s.matchAll(re)) {
        if (m.index > last) target.appendChild(document.createTextNode(s.slice(last, m.index)));
        const numSpan = document.createElement("span");
        numSpan.className = "usage-num tabular";
        numSpan.textContent = m[0];
        target.appendChild(numSpan);
        last = m.index + m[0].length;
      }
      if (last < s.length) target.appendChild(document.createTextNode(s.slice(last)));
    };
    const list = document.createElement("div");
    list.className = "quota-list";
    for (const b of q.buckets) {
      const row = document.createElement("div");
      row.className = "quota-row";
      const remaining = Math.max(0, Math.min(100, Number(b.remainingPct ?? 100)));
      const usedPct = Math.round((100 - remaining) * 10) / 10;
      const tone = usedPct >= 90 ? "red" : usedPct >= 70 ? "amber" : "green";
      const top = document.createElement("div");
      top.className = "quota-row-top";
      const lbl = document.createElement("span");
      lbl.textContent = b.label;
      const pct = document.createElement("span");
      pct.title = `${remaining}% left`;
      const pctNum = document.createElement("span");
      pctNum.className = "usage-num tabular";
      pctNum.textContent = `${usedPct}%`;
      pct.append(pctNum, document.createTextNode(" used"));
      top.append(lbl, pct);

      const pTrack = document.createElement("div");
      pTrack.className = "progress-track";
      const pFill = document.createElement("div");
      pFill.className = `progress-fill is-${tone}`;
      pFill.style.width = `${usedPct}%`;
      pTrack.appendChild(pFill);

      const meta = document.createElement("div");
      meta.className = "quota-row-meta";
      const reset = document.createElement("span");
      reset.textContent = b.resetLabel;
      const burn = document.createElement("span");
      const burnText =
        b.windowActive && Number(b.monitorBurnedUsd || 0) > 0
          ? `${b.burnLabel} · ~$${Number(b.monitorBurnedUsd).toFixed(2)} mon`
          : b.burnLabel;
      appendNumericTokens(burn, burnText);
      if (Number(b.monitorCalls || 0) > 0) {
        row.title = `Includes ~$${Number(b.monitorBurnedUsd || 0).toFixed(2)} across ${b.monitorCalls} safety monitor call(s) (${b.monitorS3Calls || 0} Stage 3)`;
      }
      meta.append(reset, burn);

      row.append(top, pTrack, meta);
      list.appendChild(row);
    }
    quotaSec.appendChild(list);
    const qMeta = document.createElement("p");
    qMeta.className = "card-sub muted";
    const src = q.source || "agy usage";
    const stamp = q.fetchedAt ? formatRelativeTime(q.fetchedAt) : "cached";
    qMeta.textContent = `Source: ${src} · updated ${stamp}`;
    quotaSec.appendChild(qMeta);
  } else {
    const msg = document.createElement("p");
    msg.className = "card-sub muted";
    msg.textContent = q.error || "Quota snapshot unavailable.";
    quotaSec.appendChild(msg);
  }

  // Loaded rules, MCP, skills & artifacts
  const loadSec = document.createElement("section");
  loadSec.className = "context-section";
  const loadH = document.createElement("h3");
  loadH.textContent = "Loaded files, MCP & artifacts";
  const loadRows = document.createElement("div");
  loadRows.className = "context-rows";
  const loadedItems = envData?.loaded || [];
  if (!loadedItems.length) {
    const empty = document.createElement("div");
    empty.className = "context-row";
    const emptyLbl = document.createElement("span");
    emptyLbl.className = isEnvLoading ? "context-row-label muted" : "context-row-label";
    emptyLbl.textContent = isEnvLoading ? "Loading artifacts and rules…" : "No artifacts or rules detected";
    empty.appendChild(emptyLbl);
    loadRows.appendChild(empty);
  } else {
    for (const item of loadedItems) {
      const row = document.createElement("div");
      row.className = "context-row";
      const left = document.createElement("span");
      left.className = "context-row-label truncate";
      if (item.filePath) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "context-link-btn truncate";
        btn.textContent = item.label;
        btn.addEventListener("click", () => {
          openWorkspaceFileInInspector(item.filePath, item.source || "artifacts");
        });
        left.appendChild(btn);
      } else {
        left.textContent = item.label;
      }
      const right = document.createElement("span");
      right.className = "context-row-val muted tabular";
      right.textContent = item.meta || item.kind;
      row.append(left, right);
      loadRows.appendChild(row);
    }
  }
  loadSec.append(loadH, loadRows);

  pane.append(envSec, ctxSec, quotaSec, loadSec);
  inspectorContentEl.replaceChildren(pane);
  if (prevScrollTop > 0) pane.scrollTop = prevScrollTop;
}

async function syncQuotaNow() {
  if (state.quotaState.syncing) return;
  state.quotaState.syncing = true;
  if (state.activeInspectorTab === "environment") renderEnvironmentPane();
  try {
    const res = await apiFetch("/api/quota/sync", { method: "POST" });
    state.quotaState.data = res;
    usageController?.setExternalLiveQuota(res);
    if (res.error) showToast(res.error);
    else showToast("Synced /quota");
  } catch (err) {
    showToast(err.message);
  } finally {
    state.quotaState.syncing = false;
    if (state.activeInspectorTab === "environment") renderEnvironmentPane();
  }
}

const AUTO_QUOTA_SYNC_COOLDOWN_MS = 3000;
let diskQuotaSyncTimer = null;

async function syncQuotaAfterResponse() {
  if (diskQuotaSyncTimer) {
    clearTimeout(diskQuotaSyncTimer);
    diskQuotaSyncTimer = null;
  }
  if (state.quotaState.syncing) return;
  const now = Date.now();
  if (now - (state.quotaState.lastAutoSyncAt || 0) < AUTO_QUOTA_SYNC_COOLDOWN_MS) return;

  state.quotaState.lastAutoSyncAt = now;
  state.quotaState.syncing = true;
  if (state.activeInspectorTab === "environment") renderEnvironmentPane();
  try {
    const res = await apiFetch("/api/quota/sync", { method: "POST" });
    if (res && (res.available || !state.quotaState.data)) {
      state.quotaState.data = res;
      usageController?.setExternalLiveQuota(res);
    }
  } catch {
    // Silent background auto-sync
  } finally {
    state.quotaState.syncing = false;
    if (state.activeInspectorTab === "environment") renderEnvironmentPane();
  }
}

function scheduleDiskQuotaSync() {
  if (diskQuotaSyncTimer) clearTimeout(diskQuotaSyncTimer);
  diskQuotaSyncTimer = window.setTimeout(() => {
    diskQuotaSyncTimer = null;
    syncQuotaAfterResponse();
  }, 2500);
}

// 2. Live Changes Pane (git status & diff)
async function refreshChanges({ force = false } = {}) {
  const nodeId = getActiveNodeId();
  const cwd = getActiveCwd();
  const cacheKey = `${nodeId}:${cwd}`;
  if (nodeId !== "local" && !isNodeOnline(nodeId)) {
    state.changesState = {
      cwd,
      cacheKey,
      nodeId,
      offline: true,
      noWorkspace: !cwd,
      isGitRepo: false,
      branch: null,
      files: [],
      loading: false,
      error: null,
    };
    if (tabChangesCountEl) tabChangesCountEl.textContent = "0";
    if (state.activeInspectorTab === "changes") renderChangesPane();
    return;
  }
  if ((state.activeSession || state.draftNewChat) && !cwd) {
    state.changesState = {
      cwd: "",
      cacheKey,
      noWorkspace: true,
      isGitRepo: false,
      branch: null,
      files: [],
      loading: false,
      error: null,
    };
    if (tabChangesCountEl) tabChangesCountEl.textContent = "0";
    if (state.activeInspectorTab === "changes") renderChangesPane();
    return;
  }
  if (!force && state.changesState.cacheKey === cacheKey && state.changesState.cwd === cwd && !state.changesState.loading) return;
  state.changesState.cwd = cwd;
  state.changesState.cacheKey = cacheKey;
  state.changesState.offline = false;
  state.changesState.loading = true;
  try {
    const sid = state.activeChatId || "";
    const changesUrl = appendNodeIdQuery(
      `/api/workspace/changes?cwd=${encodeURIComponent(cwd)}${sid ? `&sessionId=${encodeURIComponent(sid)}` : ""}`,
      nodeId,
    );
    const res = await apiFetch(changesUrl);
    if (getActiveCwd() !== cwd || getActiveNodeId() !== nodeId) return;
    state.changesState = {
      cwd,
      cacheKey,
      noWorkspace: Boolean(res.noWorkspace),
      isGitRepo: Boolean(res.isGitRepo),
      branch: res.branch || null,
      files: Array.isArray(res.files) ? res.files : [],
      loading: false,
      error: null,
    };
  } catch (err) {
    if (getActiveCwd() !== cwd || getActiveNodeId() !== nodeId) return;
    state.changesState = {
      cwd,
      cacheKey,
      noWorkspace: false,
      isGitRepo: true,
      branch: null,
      files: [],
      loading: false,
      offline: Boolean(err?.data?.offline || err?.status === 503),
      error: err?.data?.offline ? null : err.message,
    };
  }
  const countStr = String(state.changesState.files.length);
  if (tabChangesCountEl) tabChangesCountEl.textContent = countStr;
  if (state.activeInspectorTab === "changes") renderChangesPane();
}

function openInspectorToTab(tabName, { animate = true } = {}) {
  const wasCollapsed = document.body.classList.contains("inspector-collapsed");
  document.body.classList.remove("inspector-collapsed");
  document.getElementById("btn-inspector-toggle")?.setAttribute("aria-expanded", "true");
  updateBackdrop();
  switchInspectorTab(tabName, { animate: animate && !wasCollapsed });
}

function openSwarmBoard({ subView = null, toggle = false } = {}) {
  if (state.inSettings) closeSettingsModal();
  if (state.inUsage) {
    setView("chat");
  }
  const normalizedSub =
    subView === "graph" ? "graph" : subView === "board" ? "board" : null;
  const inspectorOpen = !document.body.classList.contains("inspector-collapsed");
  if (
    toggle &&
    inspectorOpen &&
    state.activeInspectorTab === "swarm" &&
    (!normalizedSub || state.swarmState.subView === normalizedSub)
  ) {
    document.body.classList.add("inspector-collapsed");
    document.getElementById("btn-inspector-toggle")?.setAttribute("aria-expanded", "false");
    updateBackdrop();
    return;
  }
  if (normalizedSub) {
    state.swarmState.subView = normalizedSub;
  }
  openInspectorToTab("swarm");
  refreshSwarm({ force: true });
}

function buildChangeStatusMeta(ch) {
  const st = String(ch?.status || "modified").toLowerCase();
  if (st === "staged") return { code: "S", cls: "is-staged", title: "Staged" };
  if (st === "untracked") return { code: "U", cls: "is-untracked", title: "Untracked" };
  return { code: "M", cls: "is-modified", title: "Modified" };
}

function buildDiffMeterEl(addCount = 0, delCount = 0) {
  const wrap = document.createElement("span");
  wrap.className = "changes-diff-bars";
  wrap.setAttribute("aria-hidden", "true");
  const add = Math.max(0, Number(addCount || 0));
  const del = Math.max(0, Number(delCount || 0));
  const total = add + del;
  let addBars = 0;
  let delBars = 0;
  if (total > 0) {
    const activeBars = Math.min(5, Math.max(1, Math.ceil(Math.log2(total + 1))));
    addBars = Math.round((add / total) * activeBars);
    if (add > 0 && addBars === 0) addBars = 1;
    delBars = activeBars - addBars;
    if (del > 0 && delBars === 0 && activeBars >= 2) {
      delBars = 1;
      addBars = Math.max(0, addBars - 1);
    }
  }
  for (let i = 0; i < 5; i++) {
    const bar = document.createElement("span");
    bar.className = "changes-diff-bar";
    if (i < addBars) bar.classList.add("is-add");
    else if (i < addBars + delBars) bar.classList.add("is-del");
    wrap.appendChild(bar);
  }
  return wrap;
}

function splitFileDirAndBase(fullPath) {
  const s = String(fullPath || "");
  const slash = s.lastIndexOf("/");
  if (slash === -1) return { dir: "", base: s };
  return { dir: s.slice(0, slash + 1), base: s.slice(slash + 1) };
}

function buildEditStatsEl(addCount = 0, delCount = 0) {
  const stats = document.createElement("span");
  stats.className = "edit-stats tabular";
  const addSpan = document.createElement("span");
  addSpan.className = "stat-add";
  addSpan.textContent = `+${addCount || 0}`;
  const delSpan = document.createElement("span");
  delSpan.className = "stat-del";
  delSpan.textContent = `-${delCount || 0}`;
  stats.append(addSpan, delSpan);
  return stats;
}

function animateChangesTransition(stage, main, prevMain, prevScrollTop, transition) {
  if (!stage || !main || !transition || prefersReducedMotion() || typeof main.animate !== "function") {
    return;
  }
  const easing = "cubic-bezier(0.2, 0, 0, 1)";
  const inFrames =
    transition === "enter"
      ? [
          { opacity: 0, transform: "translateX(18px)" },
          { opacity: 1, transform: "translateX(0)" },
        ]
      : transition === "exit"
        ? [
            { opacity: 0, transform: "translateX(-18px)" },
            { opacity: 1, transform: "translateX(0)" },
          ]
        : [
            { opacity: 0, transform: "translateY(6px)" },
            { opacity: 1, transform: "translateY(0)" },
          ];
  const inDuration = transition === "enter" ? 185 : transition === "exit" ? 175 : 145;
  main.animate(inFrames, { duration: inDuration, easing });

  if (prevMain && typeof prevMain.cloneNode === "function") {
    const ghost = prevMain.cloneNode(true);
    if (ghost) {
      ghost.classList?.add?.("changes-exit-ghost");
      ghost.setAttribute?.("aria-hidden", "true");
      ghost.removeAttribute?.("id");
      if (typeof ghost.querySelectorAll === "function") {
        for (const el of ghost.querySelectorAll("[id]") || []) {
          el.removeAttribute?.("id");
        }
      }
      stage.appendChild(ghost);
      const ghostScroll = typeof ghost.querySelector === "function" ? ghost.querySelector(".pane-scroll") : null;
      if (ghostScroll && Number.isFinite(prevScrollTop)) {
        ghostScroll.scrollTop = prevScrollTop;
      }
      const outFrames =
        transition === "enter"
          ? [
              { opacity: 1, transform: "translateX(0)" },
              { opacity: 0, transform: "translateX(-14px)" },
            ]
          : transition === "exit"
            ? [
                { opacity: 1, transform: "translateX(0)" },
                { opacity: 0, transform: "translateX(18px)" },
              ]
            : [
                { opacity: 1, transform: "translateY(0)" },
                { opacity: 0, transform: "translateY(-4px)" },
              ];
      if (typeof ghost.animate === "function") {
        const outAnim = ghost.animate(outFrames, { duration: 140, easing });
        if (outAnim) {
          outAnim.onfinish = () => ghost.remove?.();
          outAnim.oncancel = () => ghost.remove?.();
        } else {
          ghost.remove?.();
        }
      } else {
        ghost.remove?.();
      }
    }
  }
}

function renderChangesPane({ transition = null } = {}) {
  const st = state.changesState;
  if (st.loading && !st.files.length) {
    inspectorContentEl.innerHTML = `<div class="pane-empty">Loading git diff...</div>`;
    return;
  }
  if (st.offline) {
    const div = document.createElement("div");
    div.className = "pane-empty";
    div.textContent = `Changes unavailable while ${getNodeLabel(getActiveNodeId())} is offline.`;
    inspectorContentEl.replaceChildren(div);
    return;
  }
  if (st.error) {
    const div = document.createElement("div");
    div.className = "pane-error";
    div.textContent = st.error;
    inspectorContentEl.replaceChildren(div);
    return;
  }
  if (!st.isGitRepo) {
    const wrap = document.createElement("div");
    wrap.className = "pane-empty";
    wrap.textContent =
      st.noWorkspace || !st.cwd
        ? "No workspace folder assigned to this chat."
        : `${contractPath(st.cwd)} is not a git repository.`;
    inspectorContentEl.replaceChildren(wrap);
    return;
  }
  if (!st.files.length) {
    const wrap = document.createElement("div");
    wrap.className = "pane-empty";
    const p = document.createElement("p");
    p.textContent = `Working tree clean on ${st.branch || "HEAD"}.`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "secondary-btn";
    btn.textContent = "Refresh";
    btn.addEventListener("click", () => refreshChanges({ force: true }));
    wrap.append(p, btn);
    inspectorContentEl.replaceChildren(wrap);
    return;
  }

  const prevSplit = inspectorContentEl?.querySelector?.(".changes-split") || null;
  const prevCurrentMain = prevSplit
    ? (Array.from(prevSplit.querySelectorAll?.(".pane-main") || []).find(
        (n) => !n.classList?.contains?.("changes-exit-ghost"),
      ) || null)
    : null;
  const prevMain = transition ? prevCurrentMain : null;
  const prevRailEl = prevSplit?.querySelector?.(".pane-rail") || null;
  const prevRailScrollTop = prevRailEl ? (prevRailEl.scrollTop || 0) : 0;
  const prevScrollEl = prevCurrentMain?.querySelector?.(".pane-scroll") || null;
  const prevScrollTop = prevScrollEl ? (prevScrollEl.scrollTop || 0) : 0;
  const prevScrollLeft = prevScrollEl ? (prevScrollEl.scrollLeft || 0) : 0;

  const activeChange = st.files.find((c) => c.id === state.activeChangeId) || st.files[0];
  state.activeChangeId = activeChange.id;
  if (state.changesViewMode !== "list" && state.changesViewMode !== "all" && state.changesViewMode !== "file") {
    state.changesViewMode = "list";
  }
  const viewMode = state.changesViewMode;
  const changesKey = st.cacheKey || `${getActiveNodeId()}:${st.cwd || ""}`;
  const activeChangeKey = viewMode === "file" ? (activeChange?.id || "") : "";
  const sameChangesWorkspace = prevSplit?.dataset?.changesKey === changesKey;
  const sameChangesView =
    !transition &&
    sameChangesWorkspace &&
    prevSplit?.dataset?.viewMode === viewMode &&
    (viewMode !== "file" || prevSplit?.dataset?.activeChangeId === activeChangeKey);

  let totalAdd = 0;
  let totalDel = 0;
  for (const ch of st.files) {
    totalAdd += Number(ch.addCount || 0);
    totalDel += Number(ch.delCount || 0);
  }

  const split = document.createElement("div");
  split.className = "pane-split changes-split";
  split.dataset.changesKey = changesKey;
  split.dataset.viewMode = viewMode;
  split.dataset.activeChangeId = activeChangeKey;

  // Persistent side rail for wide panels (@container inspector >= 640px)
  const rail = document.createElement("div");
  rail.className = "pane-rail changes-rail";

  const railHead = document.createElement("div");
  railHead.className = "changes-rail-head";
  const railTitle = document.createElement("span");
  railTitle.className = "truncate";
  railTitle.textContent = `${st.branch || "HEAD"} · ${st.files.length}`;
  railHead.append(railTitle, buildEditStatsEl(totalAdd, totalDel));
  rail.appendChild(railHead);

  const overviewRailBtn = document.createElement("button");
  overviewRailBtn.type = "button";
  overviewRailBtn.className = "pane-rail-btn";
  overviewRailBtn.textContent = "General summary";
  overviewRailBtn.setAttribute("aria-current", String(viewMode === "list"));
  overviewRailBtn.addEventListener("click", () => {
    const dir = state.changesViewMode !== "list" ? "exit" : null;
    state.changesViewMode = "list";
    renderChangesPane({ transition: dir });
  });

  const allDiffsRailBtn = document.createElement("button");
  allDiffsRailBtn.type = "button";
  allDiffsRailBtn.className = "pane-rail-btn";
  allDiffsRailBtn.textContent = "All diffs inline";
  allDiffsRailBtn.setAttribute("aria-current", String(viewMode === "all"));
  allDiffsRailBtn.addEventListener("click", () => {
    const dir = viewMode === "list" ? "enter" : "swap";
    state.changesViewMode = "all";
    renderChangesPane({ transition: dir });
  });
  rail.append(overviewRailBtn, allDiffsRailBtn);

  for (const ch of st.files) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pane-rail-btn";
    b.title = ch.name;
    b.setAttribute("aria-current", String(viewMode === "file" && ch.id === activeChange.id));
    const sMeta = buildChangeStatusMeta(ch);
    const badge = document.createElement("span");
    badge.className = `changes-status-badge ${sMeta.cls}`;
    badge.textContent = sMeta.code;
    badge.title = sMeta.title;
    const name = document.createElement("span");
    name.className = "truncate";
    name.textContent = truncatePathTail(ch.name, 24);
    b.append(badge, name, buildEditStatsEl(ch.addCount, ch.delCount));
    b.addEventListener("click", () => {
      const dir = viewMode === "list" ? "enter" : "swap";
      state.activeChangeId = ch.id;
      state.changesViewMode = "file";
      renderChangesPane({ transition: dir });
    });
    rail.appendChild(b);
  }

  const stage = document.createElement("div");
  stage.className = "changes-main-stage";

  const main = document.createElement("div");
  main.className = "pane-main";

  if (viewMode === "list") {
    const subbar = document.createElement("div");
    subbar.className = "pane-subbar changes-summary-bar";
    subbar.setAttribute("role", "toolbar");
    subbar.setAttribute("aria-label", "Changes summary");

    const left = document.createElement("div");
    left.className = "pane-subbar-left";
    const branchSpan = document.createElement("span");
    branchSpan.className = "changes-branch-pill truncate";
    branchSpan.textContent = st.branch || "HEAD";
    const countSpan = document.createElement("span");
    countSpan.className = "tabular";
    countSpan.textContent = `${st.files.length} ${st.files.length === 1 ? "file" : "files"}`;
    left.append(branchSpan, countSpan, buildEditStatsEl(totalAdd, totalDel));

    const right = document.createElement("div");
    right.className = "pane-subbar-right";
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "inspector-action-btn";
    allBtn.textContent = "All diffs";
    allBtn.addEventListener("click", () => {
      state.changesViewMode = "all";
      renderChangesPane({ transition: "enter" });
    });
    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "inspector-action-btn";
    refreshBtn.textContent = "Refresh";
    refreshBtn.addEventListener("click", () => refreshChanges({ force: true }));
    right.append(allBtn, refreshBtn);
    subbar.append(left, right);
    main.appendChild(subbar);

    const listEl = document.createElement("div");
    listEl.className = "pane-scroll changes-file-list";

    const populateRows = () => {
      const needle = state.changesFilter.trim().toLowerCase();
      const matched = needle
        ? st.files.filter((c) => c.name.toLowerCase().includes(needle))
        : st.files;
      const frag = document.createDocumentFragment();
      if (!matched.length) {
        const empty = document.createElement("div");
        empty.className = "pane-empty";
        empty.textContent = "No matching modified files.";
        frag.appendChild(empty);
      } else {
        for (const ch of matched) {
          const row = document.createElement("button");
          row.type = "button";
          row.className = "changes-file-row";
          row.title = ch.name;
          if (ch.id === activeChange.id) row.setAttribute("aria-current", "true");

          const sMeta = buildChangeStatusMeta(ch);
          const badge = document.createElement("span");
          badge.className = `changes-status-badge ${sMeta.cls}`;
          badge.textContent = sMeta.code;
          badge.title = sMeta.title;

          const { dir, base } = splitFileDirAndBase(ch.name);
          const info = document.createElement("span");
          info.className = "changes-file-info";
          const baseEl = document.createElement("span");
          baseEl.className = "changes-file-base truncate";
          baseEl.textContent = base;
          info.appendChild(baseEl);
          if (dir) {
            const dirEl = document.createElement("span");
            dirEl.className = "changes-file-dir truncate";
            dirEl.textContent = dir;
            info.appendChild(dirEl);
          }

          const rightMeta = document.createElement("span");
          rightMeta.className = "changes-file-metrics";
          rightMeta.append(buildEditStatsEl(ch.addCount, ch.delCount), buildDiffMeterEl(ch.addCount, ch.delCount));

          row.append(badge, info, rightMeta);
          row.addEventListener("click", () => {
            state.activeChangeId = ch.id;
            state.changesViewMode = "file";
            renderChangesPane({ transition: "enter" });
          });
          frag.appendChild(row);
        }
      }
      listEl.replaceChildren(frag);
    };

    if (st.files.length > 5) {
      const filterWrap = document.createElement("div");
      filterWrap.className = "changes-filter-wrap";
      const filterInput = document.createElement("input");
      filterInput.type = "search";
      filterInput.className = "ui-input changes-filter-input";
      filterInput.placeholder = "Filter changed files...";
      filterInput.setAttribute("aria-label", "Filter changed files");
      filterInput.value = state.changesFilter;
      filterInput.addEventListener("input", () => {
        state.changesFilter = filterInput.value;
        populateRows();
      });
      filterWrap.appendChild(filterInput);
      main.appendChild(filterWrap);
    }

    populateRows();
    main.appendChild(listEl);
  } else if (viewMode === "all") {
    const subbar = document.createElement("div");
    subbar.className = "pane-subbar changes-summary-bar";
    subbar.setAttribute("role", "toolbar");
    subbar.setAttribute("aria-label", "All diffs controls");

    const left = document.createElement("div");
    left.className = "pane-subbar-left";
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "inspector-action-btn changes-back-btn";
    backBtn.textContent = "← List";
    backBtn.addEventListener("click", () => {
      state.changesViewMode = "list";
      renderChangesPane({ transition: "exit" });
    });
    const totLabel = document.createElement("span");
    totLabel.className = "tabular truncate";
    totLabel.textContent = `${st.files.length} files`;
    left.append(backBtn, totLabel, buildEditStatsEl(totalAdd, totalDel));

    const allCardItems = [];
    const computeAnyClosed = () =>
      allCardItems.length > 0
        ? allCardItems.some(({ det }) => !(Boolean(det.open) && !det.classList.contains("is-closing")))
        : st.files.some((c, idx) =>
            state.changesAllExpanded.size ? !state.changesAllExpanded.has(c.id) : idx >= 3,
          );

    const right = document.createElement("div");
    right.className = "pane-subbar-right";
    const expandAllBtn = document.createElement("button");
    expandAllBtn.type = "button";
    expandAllBtn.className = "inspector-action-btn";
    expandAllBtn.textContent = computeAnyClosed() ? "Expand all" : "Collapse all";
    const syncExpandAllLabel = () => {
      expandAllBtn.textContent = computeAnyClosed() ? "Expand all" : "Collapse all";
    };
    expandAllBtn.addEventListener("click", () => {
      const wantOpen = computeAnyClosed();
      if (wantOpen) {
        state.changesAllExpanded.delete("__none__");
        for (const c of st.files) state.changesAllExpanded.add(c.id);
      } else {
        state.changesAllExpanded.clear();
        state.changesAllExpanded.add("__none__");
      }
      expandAllBtn.textContent = wantOpen ? "Collapse all" : "Expand all";
      for (const { det } of allCardItems) {
        det._setExpanded?.(wantOpen);
      }
    });
    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "inspector-action-btn";
    refreshBtn.textContent = "Refresh";
    refreshBtn.addEventListener("click", () => refreshChanges({ force: true }));
    right.append(expandAllBtn, refreshBtn);

    subbar.append(left, right);

    const scroll = document.createElement("div");
    scroll.className = "pane-scroll changes-all-scroll";
    st.files.forEach((ch, idx) => {
      const det = document.createElement("details");
      det.className = "changes-all-card";
      const isOpen = state.changesAllExpanded.size
        ? state.changesAllExpanded.has(ch.id)
        : idx < 3;
      if (isOpen) det.open = true;

      const sum = document.createElement("summary");
      const sLeft = document.createElement("span");
      sLeft.className = "changes-all-left";
      const caret = document.createElement("span");
      caret.className = "changes-all-caret";
      caret.setAttribute("aria-hidden", "true");
      caret.textContent = "▸";
      const sMeta = buildChangeStatusMeta(ch);
      const badge = document.createElement("span");
      badge.className = `changes-status-badge ${sMeta.cls}`;
      badge.textContent = sMeta.code;
      const pathSpan = document.createElement("span");
      pathSpan.className = "changes-all-path truncate";
      pathSpan.textContent = ch.name;
      pathSpan.title = ch.name;
      sLeft.append(caret, badge, pathSpan);

      const sRight = document.createElement("span");
      sRight.className = "changes-all-right";
      const stats = buildEditStatsEl(ch.addCount, ch.delCount);
      const copyOneBtn = document.createElement("button");
      copyOneBtn.type = "button";
      copyOneBtn.className = "inspector-action-btn";
      copyOneBtn.textContent = "Copy";
      copyOneBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        copyTextWithFeedback(copyOneBtn, ch.raw);
      });
      const focusOneBtn = document.createElement("button");
      focusOneBtn.type = "button";
      focusOneBtn.className = "inspector-action-btn";
      focusOneBtn.textContent = "Focus";
      focusOneBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        state.activeChangeId = ch.id;
        state.changesViewMode = "file";
        renderChangesPane({ transition: "enter" });
      });
      sRight.append(stats, copyOneBtn, focusOneBtn);
      sum.append(sLeft, sRight);
      det.appendChild(sum);

      let hydrated = false;
      const hydrate = () => {
        if (hydrated) return;
        hydrated = true;
        const wrap = document.createElement("div");
        wrap.className = "diff-table-wrap";
        wrap.appendChild(buildDiffTable(ch.lines));
        det.appendChild(wrap);
      };
      wireAnimatedDetails(det, {
        hydrate,
        onToggle: (open) => {
          if (open) {
            state.changesAllExpanded.delete("__none__");
            state.changesAllExpanded.add(ch.id);
          } else {
            state.changesAllExpanded.delete(ch.id);
            if (state.changesAllExpanded.size === 0) {
              state.changesAllExpanded.add("__none__");
            }
          }
          syncExpandAllLabel();
        },
      });
      allCardItems.push({ id: ch.id, det });
      scroll.appendChild(det);
    });
    syncExpandAllLabel();

    main.append(subbar, scroll);
  } else {
    const subbar = document.createElement("div");
    subbar.className = "pane-subbar changes-file-subbar";
    subbar.setAttribute("role", "toolbar");
    subbar.setAttribute("aria-label", "File diff toolbar");

    const left = document.createElement("div");
    left.className = "pane-subbar-left";
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "inspector-action-btn changes-back-btn";
    backBtn.textContent = "← List";
    backBtn.title = "All modified files";
    backBtn.addEventListener("click", () => {
      state.changesViewMode = "list";
      renderChangesPane({ transition: "exit" });
    });

    const select = document.createElement("select");
    select.className = "pane-select";
    select.setAttribute("aria-label", "Select modified file");
    for (const ch of st.files) {
      const opt = document.createElement("option");
      opt.value = ch.id;
      opt.textContent = truncatePathTail(ch.name, 38);
      opt.title = ch.name;
      opt.selected = ch.id === activeChange.id;
      select.appendChild(opt);
    }
    select.addEventListener("change", () => {
      state.activeChangeId = select.value;
      renderChangesPane({ transition: "swap" });
    });

    const wideName = document.createElement("span");
    wideName.className = "changes-wide-filename truncate";
    wideName.textContent = activeChange.name;
    wideName.title = activeChange.name;

    left.append(backBtn, select, wideName);

    const right = document.createElement("div");
    right.className = "pane-subbar-right";
    const sMeta = buildChangeStatusMeta(activeChange);
    const statusPill = document.createElement("span");
    statusPill.className = `changes-status-badge ${sMeta.cls}`;
    statusPill.textContent = activeChange.status || activeChange.updated;
    const stats = buildEditStatsEl(activeChange.addCount, activeChange.delCount);
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "inspector-action-btn";
    allBtn.textContent = "All";
    allBtn.title = "View all diffs";
    allBtn.addEventListener("click", () => {
      state.changesViewMode = "all";
      renderChangesPane({ transition: "swap" });
    });
    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "inspector-action-btn";
    refreshBtn.textContent = "Refresh";
    refreshBtn.addEventListener("click", () => refreshChanges({ force: true }));
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "inspector-action-btn";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", () => copyTextWithFeedback(copyBtn, activeChange.raw));
    right.append(statusPill, stats, allBtn, refreshBtn, copyBtn);

    subbar.append(left, right);

    const scroll = document.createElement("div");
    scroll.className = "pane-scroll artifact-diff-wrap";
    scroll.appendChild(buildDiffTable(activeChange.lines));

    main.append(subbar, scroll);
  }

  stage.appendChild(main);
  split.append(rail, stage);
  inspectorContentEl.replaceChildren(split);
  if (sameChangesWorkspace && prevRailScrollTop > 0) {
    rail.scrollTop = prevRailScrollTop;
  }
  if (sameChangesView) {
    const nextScrollEl = main.querySelector?.(".pane-scroll") || null;
    if (nextScrollEl) {
      if (prevScrollTop > 0) nextScrollEl.scrollTop = prevScrollTop;
      if (prevScrollLeft > 0) nextScrollEl.scrollLeft = prevScrollLeft;
    }
  }
  animateChangesTransition(stage, main, prevMain, prevScrollTop, transition);
}

function treeCacheKey(nodeId, cwd) {
  return !nodeId || nodeId === "local" ? (cwd || "") : `${nodeId}:${cwd || ""}`;
}

function fileCacheKey(nodeId, sid, cwd, relPath) {
  const base = `${sid || ""}:${cwd || ""}:${relPath || ""}`;
  return !nodeId || nodeId === "local" ? base : `${nodeId}:${base}`;
}

// 3. Live Files & Artifacts Pane
async function refreshFileTree({ force = false } = {}) {
  const nodeId = getActiveNodeId();
  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  const tKey = treeCacheKey(nodeId, cwd);
  const existing = state.treeCache.get(tKey);
  if (nodeId !== "local" && !isNodeOnline(nodeId)) {
    if (!existing || existing.sessionId !== sid) {
      state.treeCache.set(tKey, { sessionId: sid, nodeId, offline: true, nodes: [], dirNodes: new Map() });
    } else {
      existing.offline = true;
    }
    if (state.activeInspectorTab === "files") renderFilesPane();
    return;
  }
  if (!force && existing && existing.sessionId === sid && !existing.offline) return;
  const activeFileKey = state.activeFilePath
    ? fileCacheKey(nodeId, sid, cwd, state.activeFilePath)
    : null;
  if (force) {
    const prefix = !nodeId || nodeId === "local" ? `${sid}:${cwd}:` : `${nodeId}:${sid}:${cwd}:`;
    for (const k of Array.from(state.fileContentCache.keys())) {
      if (k.startsWith(prefix) && k !== activeFileKey) state.fileContentCache.delete(k);
    }
  }

  try {
    const res = await apiFetch(
      appendNodeIdQuery(
        `/api/workspace/tree?cwd=${encodeURIComponent(cwd)}&sessionId=${encodeURIComponent(sid)}`,
        nodeId,
      ),
    );
    if (getActiveCwd() !== cwd || getActiveNodeId() !== nodeId) return;
    const entry = { sessionId: sid, nodeId, offline: false, nodes: res.nodes || [], dirNodes: new Map() };
    state.treeCache.set(tKey, entry);

    // Auto-select workspace file first (README or first root file); only fall back to artifacts when no workspace nodes exist
    if (!state.activeFilePath && entry.nodes.length) {
      const wsNodes = entry.nodes.filter((n) => n.path !== "artifacts");
      const preferredWsFile =
        wsNodes.find((n) => n.type === "file" && /^readme(?:\.md)?$/i.test(String(n.name || ""))) ||
        wsNodes.find((n) => n.type === "file");
      if (preferredWsFile) {
        state.activeFilePath = preferredWsFile.path;
      } else if (!wsNodes.length) {
        const artFolder = entry.nodes.find((n) => n.path === "artifacts" && n.children?.length);
        if (artFolder) {
          state.expandedFolders.add("artifacts");
          const firstArt = artFolder.children.find((c) => c.type === "file");
          if (firstArt) state.activeFilePath = firstArt.path;
        }
      }
    }
    if (state.activeFilePath) {
      const targetPath = state.activeFilePath;
      const curKey = fileCacheKey(nodeId, sid, cwd, targetPath);
      if (force || !state.fileContentCache.has(curKey)) {
        const initialSource = String(targetPath).startsWith("artifacts/") ? "artifacts" : "workspace";
        loadWorkspaceFile(targetPath, initialSource, nodeId)
          .then(() => {
            if (
              state.activeInspectorTab === "files" &&
              state.activeFilePath === targetPath &&
              getActiveCwd() === cwd &&
              getActiveNodeId() === nodeId
            ) {
              renderFilesPane();
            }
          })
          .catch(() => {});
      }
    }
  } catch (err) {
    if (err?.data?.offline || err?.status === 503) {
      state.treeCache.set(tKey, { sessionId: sid, nodeId, offline: true, nodes: [], dirNodes: new Map() });
    } else {
      showToast(err.message);
    }
  }
  if (state.activeInspectorTab === "files") renderFilesPane();
}

async function expandTreeFolder(cwd, sid, folderNode, nodeId = getActiveNodeId()) {
  state.expandedFolders.add(folderNode.path);
  if (folderNode.children === null) {
    try {
      const res = await apiFetch(
        appendNodeIdQuery(
          `/api/workspace/tree?cwd=${encodeURIComponent(cwd)}&sessionId=${encodeURIComponent(sid)}&path=${encodeURIComponent(folderNode.path)}`,
          nodeId,
        ),
      );
      folderNode.children = res.nodes || [];
    } catch (err) {
      folderNode.children = [];
      showToast(err.message);
    }
  }
  if (state.activeInspectorTab === "files") renderFilesPane();
}

async function loadWorkspaceFile(relPath, source = "workspace", nodeId = getActiveNodeId()) {
  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  const effectiveSource = relPath.startsWith("artifacts/") ? "artifacts" : source;
  const data = await apiFetch(
    appendNodeIdQuery(
      `/api/workspace/file?cwd=${encodeURIComponent(cwd)}&sessionId=${encodeURIComponent(sid)}&path=${encodeURIComponent(relPath)}&source=${encodeURIComponent(effectiveSource)}`,
      nodeId,
    ),
  );
  const resolvedPath = data.path || relPath;
  state.fileContentCache.set(fileCacheKey(nodeId, sid, cwd, relPath), data);
  state.fileContentCache.set(fileCacheKey(nodeId, sid, cwd, resolvedPath), data);
  return data;
}

async function openWorkspaceFileInInspector(
  targetPath,
  source = "workspace",
  { startLine = null, endLine = null } = {},
) {
  const wasCollapsed = document.body.classList.contains("inspector-collapsed");
  state.fileHighlightRange = startLine ? { startLine, endLine: endLine || startLine } : null;
  state.fileViewMode = startLine ? "raw" : "preview";
  if (targetPath.startsWith("artifacts/")) {
    state.expandedFolders.add("artifacts");
  }
  document.body.classList.remove("inspector-collapsed");
  document.getElementById("btn-inspector-toggle")?.setAttribute("aria-expanded", "true");
  updateBackdrop();
  switchInspectorTab("files", { animate: !wasCollapsed });
  await refreshFileTree();
  try {
    const data = await loadWorkspaceFile(targetPath, source);
    state.activeFilePath = data.path || targetPath;
    if (data.path?.startsWith("artifacts/")) {
      state.expandedFolders.add("artifacts");
    }
  } catch (err) {
    state.activeFilePath = targetPath;
    showToast(err.message);
  }
  if (state.activeInspectorTab === "files") {
    renderFilesPane();
    if (startLine) {
      requestAnimationFrame(() => {
        inspectorContentEl
          .querySelector('[data-scroll-target="1"]')
          ?.scrollIntoView({ block: "center" });
      });
    }
  }
}

function buildTreeNodes(nodes, cwd, sid, onSelect, nodeId = getActiveNodeId()) {
  const frag = document.createDocumentFragment();
  for (const node of nodes || []) {
    if (node.type === "folder") {
      const isOpen = state.expandedFolders.has(node.path);
      const folderBtn = document.createElement("button");
      folderBtn.type = "button";
      folderBtn.className = "tree-folder-btn";
      folderBtn.textContent = `${isOpen ? "▾" : "▸"} ${node.name}/`;
      folderBtn.addEventListener("click", () => {
        if (isOpen) {
          state.expandedFolders.delete(node.path);
          renderFilesPane();
        } else {
          expandTreeFolder(cwd, sid, node, nodeId);
        }
      });
      frag.appendChild(folderBtn);
      if (isOpen && Array.isArray(node.children)) {
        const children = document.createElement("div");
        children.className = "tree-children";
        children.appendChild(buildTreeNodes(node.children, cwd, sid, onSelect, nodeId));
        frag.appendChild(children);
      }
      continue;
    }

    const fileBtn = document.createElement("button");
    fileBtn.type = "button";
    fileBtn.className = "tree-file-btn";
    fileBtn.setAttribute("aria-current", String(node.path === state.activeFilePath));
    const nameSpan = document.createElement("span");
    nameSpan.className = "truncate";
    nameSpan.textContent = node.name;
    fileBtn.appendChild(nameSpan);
    if (node.modified) {
      const mod = document.createElement("span");
      mod.className = "tree-mod-flag";
      mod.textContent = "M";
      fileBtn.appendChild(mod);
    }
    fileBtn.addEventListener("click", () => onSelect(node.path, node.source || "workspace"));
    frag.appendChild(fileBtn);
  }
  return frag;
}

function renderFilesPane() {
  const nodeId = getActiveNodeId();
  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  const treeEntry = state.treeCache.get(treeCacheKey(nodeId, cwd));
  if (!treeEntry || treeEntry.sessionId !== sid) {
    if (nodeId !== "local" && !isNodeOnline(nodeId)) {
      const div = document.createElement("div");
      div.className = "pane-empty";
      div.textContent = `Workspace files are unavailable while ${getNodeLabel(nodeId)} is offline.`;
      inspectorContentEl.replaceChildren(div);
      return;
    }
    inspectorContentEl.innerHTML = `<div class="pane-empty">Loading workspace files...</div>`;
    refreshFileTree();
    return;
  }
  const fileData = state.activeFilePath
    ? state.fileContentCache.get(fileCacheKey(nodeId, sid, cwd, state.activeFilePath))
    : null;
  if ((treeEntry.offline || !isNodeOnline(nodeId)) && !treeEntry.nodes.length && !fileData) {
    const div = document.createElement("div");
    div.className = "pane-empty";
    div.textContent = `Workspace files are unavailable while ${getNodeLabel(nodeId)} is offline.`;
    inspectorContentEl.replaceChildren(div);
    return;
  }
  if (!cwd && !treeEntry.nodes.length && !state.activeFilePath && !fileData) {
    inspectorContentEl.innerHTML = `<div class="pane-empty">No workspace folder assigned to this chat.</div>`;
    return;
  }

  const curTreeKey = `${treeCacheKey(nodeId, cwd)}:${sid}`;
  const curFilePath = state.activeFilePath || "";
  const prevSplit = inspectorContentEl?.querySelector?.(".pane-split") || null;
  const sameTree = prevSplit?.dataset?.treeKey === curTreeKey;
  const sameFile = sameTree && prevSplit?.dataset?.filePath === curFilePath;
  const prevRailTop = sameTree ? (prevSplit.querySelector?.(".pane-rail")?.scrollTop || 0) : 0;
  const prevTreeBodyTop = sameTree ? (prevSplit.querySelector?.(".pane-tree-body")?.scrollTop || 0) : 0;
  const prevNarrowOpen = sameTree ? Boolean(prevSplit.querySelector?.(".pane-tree-collapse")?.open) : false;
  const prevFileScrollEl = sameFile ? (prevSplit.querySelector?.(".pane-scroll") || null) : null;
  const prevFileTop = prevFileScrollEl ? (prevFileScrollEl.scrollTop || 0) : 0;
  const prevFileLeft = prevFileScrollEl ? (prevFileScrollEl.scrollLeft || 0) : 0;

  const split = document.createElement("div");
  split.className = "pane-split";
  split.dataset.treeKey = curTreeKey;
  split.dataset.filePath = curFilePath;

  const onSelectFile = async (relPath, source) => {
    state.activeFilePath = relPath;
    state.fileHighlightRange = null;
    state.fileViewMode = "preview";
    renderFilesPane();
    try {
      await loadWorkspaceFile(relPath, source);
      if (state.activeInspectorTab === "files") renderFilesPane();
    } catch (err) {
      showToast(err.message);
    }
  };

  const orderedTreeNodes = [
    ...treeEntry.nodes.filter((n) => n.path !== "artifacts"),
    ...treeEntry.nodes.filter((n) => n.path === "artifacts"),
  ];
  const buildRailTreeContent = () => {
    const frag = document.createDocumentFragment();
    if (cwd) {
      const cwdHdr = document.createElement("div");
      cwdHdr.className = "pane-rail-cwd";
      cwdHdr.textContent = contractPath(cwd);
      cwdHdr.title = cwd;
      frag.appendChild(cwdHdr);
    }
    frag.appendChild(buildTreeNodes(orderedTreeNodes, cwd, sid, onSelectFile, nodeId));
    return frag;
  };

  const rail = document.createElement("div");
  rail.className = "pane-rail";
  rail.appendChild(buildRailTreeContent());

  const main = document.createElement("div");
  main.className = "pane-main";

  const isExternalFile = Boolean(fileData?.external || fileData?.source === "external");
  const isOutsideCwd = Boolean(
    isExternalFile ||
      fileData?.source === "artifacts" ||
      String(state.activeFilePath || "").startsWith("artifacts/"),
  );

  const narrowCollapse = document.createElement("details");
  narrowCollapse.className = "pane-tree-collapse";
  narrowCollapse.open = prevNarrowOpen;
  const narrowSum = document.createElement("summary");
  const nPathWrap = document.createElement("span");
  nPathWrap.className = "pane-tree-summary-path";
  const nPath = document.createElement("span");
  nPath.className = "truncate";
  nPath.textContent = state.activeFilePath || "Select file";
  nPath.title = state.activeFilePath || "";
  nPathWrap.appendChild(nPath);
  if (isExternalFile) {
    nPathWrap.appendChild(buildExternalFileBadge());
  }
  const nTag = document.createElement("span");
  nTag.className = "muted";
  nTag.textContent = "Tree ▾";
  narrowSum.append(nPathWrap, nTag);
  const narrowBody = document.createElement("div");
  narrowBody.className = "pane-tree-body";
  narrowBody.appendChild(buildRailTreeContent());
  narrowCollapse.append(narrowSum, narrowBody);

  const subbar = document.createElement("div");
  subbar.className = "pane-subbar";
  const left = document.createElement("div");
  left.className = "pane-subbar-left";
  const pathSpan = document.createElement("span");
  pathSpan.className = "truncate";
  pathSpan.textContent = state.activeFilePath || "No file selected";
  pathSpan.title = state.activeFilePath || "";
  left.appendChild(pathSpan);
  if (isExternalFile) {
    left.appendChild(buildExternalFileBadge());
  }

  const right = document.createElement("div");
  right.className = "pane-subbar-right";
  if (isOutsideCwd && cwd) {
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "inspector-action-btn";
    backBtn.textContent = "Back to workspace";
    backBtn.addEventListener("click", () => {
      const wsNodes = orderedTreeNodes.filter((n) => n.path !== "artifacts");
      const preferredWsFile =
        wsNodes.find((n) => n.type === "file" && /^readme(?:\.md)?$/i.test(String(n.name || ""))) ||
        wsNodes.find((n) => n.type === "file");
      if (preferredWsFile) {
        void onSelectFile(preferredWsFile.path, preferredWsFile.source || "workspace");
      } else {
        state.activeFilePath = "";
        state.fileHighlightRange = null;
        renderFilesPane();
      }
    });
    right.appendChild(backBtn);
  }
  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "inspector-action-btn";
  refreshBtn.textContent = "Refresh";
  refreshBtn.addEventListener("click", () => refreshFileTree({ force: true }));
  right.appendChild(refreshBtn);

  if ((fileData?.kind === "markdown" || fileData?.kind === "image") && !fileData.binary) {
    const modeBtn = document.createElement("button");
    modeBtn.type = "button";
    modeBtn.className = "inspector-action-btn";
    modeBtn.textContent = state.fileViewMode === "raw" ? "Preview" : "Raw";
    modeBtn.addEventListener("click", () => {
      state.fileViewMode = state.fileViewMode === "raw" ? "preview" : "raw";
      renderFilesPane();
    });
    right.appendChild(modeBtn);
  }
  if (fileData && !fileData.binary) {
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "inspector-action-btn";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", () => copyTextWithFeedback(copyBtn, fileData.content || ""));
    right.appendChild(copyBtn);
  }
  subbar.append(left, right);

  const scroll = document.createElement("div");
  scroll.className = "pane-scroll";
  if (!state.activeFilePath) {
    scroll.innerHTML = `<div class="pane-empty">Select a file or artifact to inspect</div>`;
  } else if (!fileData) {
    scroll.innerHTML = `<div class="pane-empty">Loading file...</div>`;
    loadWorkspaceFile(state.activeFilePath)
      .then(() => {
        if (state.activeInspectorTab === "files") renderFilesPane();
      })
      .catch(() => {});
  } else if (fileData.kind === "image" && (fileData.binary || state.fileViewMode === "preview")) {
    const rawUrl = buildWorkspaceRawUrl(
      fileData.path || state.activeFilePath,
      fileData.source || (String(state.activeFilePath || "").startsWith("artifacts/") ? "artifacts" : "workspace"),
    );
    const wrap = document.createElement("div");
    wrap.className = "file-image-preview";
    const link = document.createElement("a");
    link.className = "md-image-link";
    link.href = rawUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const img = document.createElement("img");
    img.className = "file-preview-img";
    img.src = rawUrl;
    img.alt = fileData.path || state.activeFilePath || "Image preview";
    img.decoding = "async";
    img.addEventListener("error", () => {
      wrap.classList.add("is-broken");
      if (!wrap.querySelector(".md-image-fallback")) {
        const fb = document.createElement("span");
        fb.className = "md-image-fallback";
        fb.textContent = "Failed to load image preview.";
        wrap.appendChild(fb);
      }
    });
    link.appendChild(img);
    wrap.appendChild(link);
    const meta = document.createElement("div");
    meta.className = "file-image-meta";
    meta.textContent = `${fileData.mimeType || "image"} · ${fileData.size} bytes`;
    wrap.appendChild(meta);
    scroll.appendChild(wrap);
  } else if (fileData.binary) {
    scroll.innerHTML = `<div class="pane-empty">Binary file (${fileData.size} bytes) — inline preview unavailable.</div>`;
  } else if (fileData.kind === "markdown" && state.fileViewMode === "preview") {
    const doc = document.createElement("article");
    doc.className = "artifact-doc";
    doc.appendChild(
      renderMarkdownToFragment(fileData.content, {
        baseFilePath: fileData.path || state.activeFilePath || "",
        baseFileSource: fileData.source || "workspace",
      }),
    );
    scroll.appendChild(doc);
  } else {
    scroll.appendChild(buildCodeLinesTable(fileData.content, state.fileHighlightRange));
  }

  main.append(narrowCollapse, subbar, scroll);
  split.append(rail, main);
  inspectorContentEl.replaceChildren(split);
  if (sameTree) {
    if (prevRailTop > 0) rail.scrollTop = prevRailTop;
    if (prevTreeBodyTop > 0) narrowBody.scrollTop = prevTreeBodyTop;
  }
  if (sameFile && fileData) {
    if (prevFileTop > 0) scroll.scrollTop = prevFileTop;
    if (prevFileLeft > 0) scroll.scrollLeft = prevFileLeft;
  }
}

// 4. Live PTY Terminal Pane (Real VT100/xterm Emulator -> Linux PTY)
function makeFallbackTerminalView(cols, rows) {
  let buf = "";
  let hostEl = null;
  const view = {
    write(chunk) {
      buf += String(chunk || "");
      if (hostEl) hostEl.textContent = buf;
    },
    reset() {
      buf = "";
      if (hostEl) hostEl.textContent = "";
    },
    clear() {
      buf = "";
      if (hostEl) hostEl.textContent = "";
    },
    mount(el) {
      hostEl = el;
      const pre = document.createElement("pre");
      pre.className = "term-fallback-pre";
      pre.textContent = buf;
      el.replaceChildren(pre);
    },
    unmount() {
      hostEl = null;
    },
    fit() { return false; },
    focus() {},
    getSize() { return { cols, rows }; },
    scrollToBottom() {},
  };
  return view;
}

function unmountOtherTerminals(activeCacheKey) {
  for (const [key, term] of state.terminalsByCwd.entries()) {
    if (key !== activeCacheKey) term.view?.unmount?.();
  }
}

const TERMINAL_NO_AUTO_RECONNECT_CODES = new Set([4401, 4403, 4404, 4429, 4503, 4504]);

function termCacheKey(nodeId = "local", cwd = "") {
  const nid = nodeId && nodeId !== "local" ? nodeId : "local";
  return nid === "local" ? String(cwd || "") : `${nid}:${String(cwd || "")}`;
}

function formatTermSubbarLabel(term) {
  const pathStr = term.resolvedCwd || term.cwd || "";
  const shortPath = pathStr ? contractPath(pathStr, term.nodeId) : "~";
  const hostPrefix = term.nodeId !== "local" ? `${getNodeLabel(term.nodeId)} · ` : "";
  const modeTag = term.title || (term.backend === "pipe" ? "pipe" : "pty");
  return `${hostPrefix}${modeTag} · ${shortPath}`;
}

function closeNodeTerminalSockets(nodeId) {
  if (!nodeId || nodeId === "local") return;
  for (const term of state.terminalsByCwd.values()) {
    if (term.nodeId !== nodeId) continue;
    const oldWs = term.ws;
    term.ws = null;
    try {
      oldWs?.close?.();
    } catch {
      // Ignore close error
    }
  }
}

function purgeNodeTerminals(nodeId) {
  if (!nodeId || nodeId === "local") return;
  for (const [key, term] of [...state.terminalsByCwd.entries()]) {
    if (term.nodeId !== nodeId) continue;
    const oldWs = term.ws;
    term.ws = null;
    try {
      oldWs?.close?.();
    } catch {
      // Ignore close error
    }
    term.view?.unmount?.();
    state.terminalsByCwd.delete(key);
  }
}

function ensureTerminalSession(cwd, nodeId = getActiveNodeId(), { forceReconnect = false } = {}) {
  const nid = nodeId && nodeId !== "local" ? nodeId : "local";
  const rawCwd = typeof cwd === "string" ? cwd : getActiveTerminalCwd();
  const cacheKey = termCacheKey(nid, rawCwd);
  let term = state.terminalsByCwd.get(cacheKey);
  if (!forceReconnect && term) {
    if (term.ws && term.ws.readyState <= WebSocket.OPEN) {
      return term;
    }
    if (TERMINAL_NO_AUTO_RECONNECT_CODES.has(term.lastCloseCode)) {
      return term;
    }
    if (term.lastCloseCode === 4502 && Date.now() - (term.lastConnectAttemptAt || 0) < 3000) {
      return term;
    }
  }
  if (forceReconnect && term) {
    term.lastCloseCode = null;
    term.lastError = "";
  }
  if (!term) {
    term = {
      cacheKey,
      nodeId: nid,
      cwd: rawCwd,
      resolvedCwd: rawCwd,
      backend: "pty",
      ws: null,
      view: null,
      cols: 80,
      rows: 24,
      exited: false,
      exitCode: null,
      lastCloseCode: null,
      lastError: "",
      lastConnectAttemptAt: 0,
      title: "",
      dimEl: null,
      subbarLabelEl: null,
    };
    const ViewCtor = globalThis.AgyTerminal?.TerminalView;
    const sendInput = (data) => {
      if (!data) return;
      const cur = state.terminalsByCwd.get(cacheKey) || term;
      if (cur.exited) {
        if (cur.ws?.readyState === WebSocket.OPEN) {
          cur.ws.send(JSON.stringify({ type: "restart" }));
        }
        return;
      }
      if (cur.ws?.readyState === WebSocket.OPEN) {
        cur.ws.send(JSON.stringify({ type: "input", data }));
        return;
      }
      if (
        cur.lastCloseCode === 4401 ||
        cur.lastCloseCode === 4403 ||
        cur.lastCloseCode === 4404 ||
        cur.lastCloseCode === 4429 ||
        cur.lastCloseCode === 4504
      ) {
        showToast(cur.lastError || "Terminal is unavailable on this device");
        return;
      }
      if (cur.nodeId !== "local" && !isNodeOnline(cur.nodeId)) {
        showToast(`${getNodeLabel(cur.nodeId)} is offline`);
        return;
      }
      const now = Date.now();
      if (!cur.ws && now - (cur.lastConnectAttemptAt || 0) >= 1500) {
        ensureTerminalSession(rawCwd, nid, { forceReconnect: true });
      }
      showToast("Terminal reconnecting...");
    };
    const handleResize = (cols, rows) => {
      term.cols = cols;
      term.rows = rows;
      if (term.dimEl) term.dimEl.textContent = `${cols}×${rows}`;
      if (term.ws?.readyState === WebSocket.OPEN) {
        term.ws.send(JSON.stringify({ type: "resize", cols, rows }));
      }
    };
    const handleTitle = (title) => {
      term.title = title;
      if (term.subbarLabelEl) {
        term.subbarLabelEl.textContent = formatTermSubbarLabel(term);
      }
    };
    term.view = ViewCtor
      ? new ViewCtor({
          cols: term.cols,
          rows: term.rows,
          onInput: sendInput,
          onResize: handleResize,
          onTitle: handleTitle,
        })
      : makeFallbackTerminalView(term.cols, term.rows);
    state.terminalsByCwd.set(cacheKey, term);
  } else {
    // Refresh LRU order
    state.terminalsByCwd.delete(cacheKey);
    state.terminalsByCwd.set(cacheKey, term);
  }

  // Cap open unmounted terminal sockets to avoid exhausting MAX_TERMINALS on Hub/Spoke
  let openCount = 0;
  for (const t of state.terminalsByCwd.values()) {
    if (t.ws && t.ws.readyState <= WebSocket.OPEN) openCount += 1;
  }
  if (openCount >= 6) {
    for (const t of state.terminalsByCwd.values()) {
      if (t.cacheKey !== cacheKey && t.ws && t.ws.readyState <= WebSocket.OPEN) {
        try {
          t.ws.close();
        } catch {
          // Ignore close error
        }
        t.ws = null;
        break;
      }
    }
  }

  if (term.ws) {
    try {
      term.ws.close();
    } catch {
      // Ignore
    }
    term.ws = null;
  }

  const size = term.view.getSize?.() || { cols: term.cols || 80, rows: term.rows || 24 };
  term.cols = size.cols;
  term.rows = size.rows;
  term.lastConnectAttemptAt = Date.now();

  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const qs = new URLSearchParams({
    cwd: rawCwd,
    cols: String(term.cols),
    rows: String(term.rows),
    nodes: "1",
  });
  if (nid !== "local") {
    qs.set("nodeId", nid);
  }
  const ws = new WebSocket(`${proto}//${window.location.host}/ws/terminal?${qs.toString()}`);
  term.ws = ws;

  ws.addEventListener("message", (ev) => {
    if (term.ws !== ws) return;
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === "ready") {
      term.exited = Boolean(msg.exited);
      term.exitCode = msg.exitCode ?? null;
      term.lastCloseCode = null;
      term.lastError = "";
      if (typeof msg.cwd === "string" && msg.cwd) {
        term.resolvedCwd = msg.cwd;
      }
      if (typeof msg.backend === "string" && msg.backend) {
        term.backend = msg.backend;
      }
      if (term.subbarLabelEl) {
        term.subbarLabelEl.textContent = formatTermSubbarLabel(term);
      }
      term.view.reset();
      if (msg.scrollback) {
        term.view.write(msg.scrollback);
      }
      let resizedByFit = false;
      const activeKey = termCacheKey(getActiveNodeId(), getActiveTerminalCwd());
      if (state.activeInspectorTab === "terminal" && activeKey === cacheKey) {
        resizedByFit = Boolean(term.view.fit());
        term.view.scrollToBottom();
      }
      const curSize = term.view.getSize?.() || { cols: term.cols, rows: term.rows };
      term.cols = curSize.cols;
      term.rows = curSize.rows;
      if (term.dimEl) term.dimEl.textContent = `${curSize.cols}×${curSize.rows}`;
      if (
        !resizedByFit &&
        ws.readyState === WebSocket.OPEN &&
        (!Number.isFinite(Number(msg.cols)) ||
          !Number.isFinite(Number(msg.rows)) ||
          Number(msg.cols) !== curSize.cols ||
          Number(msg.rows) !== curSize.rows)
      ) {
        ws.send(JSON.stringify({ type: "resize", cols: curSize.cols, rows: curSize.rows }));
      }
    } else if (msg.type === "output") {
      term.view.write(msg.data || "");
    } else if (msg.type === "exit") {
      term.exited = true;
      term.exitCode = msg.code ?? 0;
      term.view.write(`\r\n\x1b[31m[Process exited with code ${term.exitCode}]\x1b[0m\r\n`);
    } else if (msg.type === "error") {
      term.lastCloseCode = Number(msg.code || 4500);
      term.lastError = String(msg.error || "Terminal unavailable");
      term.view.write(`\r\n\x1b[31m[${term.lastError}]\x1b[0m\r\n`);
      if (
        term.lastCloseCode === 4403 &&
        state.activeInspectorTab === "terminal" &&
        termCacheKey(getActiveNodeId(), getActiveTerminalCwd()) === cacheKey
      ) {
        renderTerminalPane();
      }
    }
  });

  ws.addEventListener("close", (ev) => {
    if (term.ws !== ws) return;
    term.ws = null;
    if (ev?.code) {
      term.lastCloseCode = ev.code;
    }
    if ((ev?.code === 4502 || ev?.code === 4503 || ev?.code === 4504) && !term.lastError) {
      const reason = ev?.reason || "Connection lost";
      term.lastError = reason;
      term.view.write(`\r\n\x1b[33m[${reason}]\x1b[0m\r\n`);
    }
    if (
      ev?.code === 4403 &&
      state.activeInspectorTab === "terminal" &&
      termCacheKey(getActiveNodeId(), getActiveTerminalCwd()) === cacheKey
    ) {
      if (!term.lastError && ev?.reason) term.lastError = ev.reason;
      renderTerminalPane();
    }
  });

  return term;
}

function renderTerminalPane() {
  const activeNodeId = getActiveNodeId();
  if (activeNodeId !== "local" && !isNodeOnline(activeNodeId)) {
    unmountOtherTerminals(null);
    const wrap = document.createElement("div");
    wrap.className = "pane-empty";
    wrap.textContent = `${getNodeLabel(activeNodeId)} is offline — terminal reconnects automatically when awake.`;
    inspectorContentEl.replaceChildren(wrap);
    return;
  }
  const activeNode = activeNodeId !== "local" ? getNodeById(activeNodeId) : null;
  const cwd = getActiveTerminalCwd();
  const cacheKey = termCacheKey(activeNodeId, cwd);
  const existingTerm = state.terminalsByCwd.get(cacheKey);
  if (activeNode?.capabilities?.noTerminal || existingTerm?.lastCloseCode === 4403) {
    unmountOtherTerminals(null);
    const wrap = document.createElement("div");
    wrap.className = "pane-empty";
    wrap.textContent =
      existingTerm?.lastError ||
      `Interactive terminal is disabled on ${getNodeLabel(activeNodeId)} (--no-terminal).`;
    inspectorContentEl.replaceChildren(wrap);
    return;
  }

  unmountOtherTerminals(cacheKey);
  const term = ensureTerminalSession(cwd, activeNodeId);
  const existingPane = inspectorContentEl?.firstElementChild || inspectorContentEl?.childNodes?.[0] || null;
  if (
    existingPane?.classList?.contains?.("term-pane") &&
    existingPane?.dataset?.termCacheKey === cacheKey
  ) {
    if (term.subbarLabelEl) term.subbarLabelEl.textContent = formatTermSubbarLabel(term);
    if (term.dimEl) term.dimEl.textContent = `${term.cols}×${term.rows}`;
    return;
  }

  const pane = document.createElement("div");
  pane.className = "term-pane";
  pane.dataset.termCacheKey = cacheKey;

  const subbar = document.createElement("div");
  subbar.className = "pane-subbar";
  const label = document.createElement("span");
  label.className = "truncate";
  label.textContent = formatTermSubbarLabel(term);
  term.subbarLabelEl = label;

  const actions = document.createElement("div");
  actions.className = "term-actions";

  const dimBadge = document.createElement("span");
  dimBadge.className = "term-dims tabular";
  dimBadge.textContent = `${term.cols}×${term.rows}`;
  term.dimEl = dimBadge;

  const sigBtn = document.createElement("button");
  sigBtn.type = "button";
  sigBtn.className = "inspector-action-btn";
  sigBtn.textContent = "Ctrl+C";
  sigBtn.addEventListener("click", () => {
    if (term.ws?.readyState === WebSocket.OPEN) {
      term.ws.send(JSON.stringify({ type: "signal", sig: "SIGINT" }));
    }
    term.view.focus();
  });

  const restartBtn = document.createElement("button");
  restartBtn.type = "button";
  restartBtn.className = "inspector-action-btn";
  restartBtn.textContent = "Restart";
  restartBtn.addEventListener("click", () => {
    term.exited = false;
    term.exitCode = null;
    term.lastCloseCode = null;
    term.lastError = "";
    term.view.reset();
    if (term.ws?.readyState === WebSocket.OPEN) {
      term.ws.send(JSON.stringify({ type: "restart" }));
    } else {
      ensureTerminalSession(cwd, activeNodeId, { forceReconnect: true });
    }
    term.view.focus();
  });

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "inspector-action-btn";
  clearBtn.textContent = "Clear";
  clearBtn.addEventListener("click", () => {
    term.view.clear();
    if (term.ws?.readyState === WebSocket.OPEN) {
      term.ws.send(JSON.stringify({ type: "clear" }));
    }
    term.view.focus();
  });

  actions.append(dimBadge, sigBtn, clearBtn, restartBtn);
  subbar.append(label, actions);

  const stage = document.createElement("div");
  stage.className = "term-stage";

  // Touch-only quick key helper bar (hidden on fine pointer desktop via CSS)
  const touchBar = document.createElement("div");
  touchBar.className = "term-touch-bar";
  const quickKeys = [
    { label: "Esc", seq: "\x1b" },
    { label: "Tab", seq: "\t" },
    { label: "Ctrl+C", seq: "\x03" },
    { label: "Ctrl+D", seq: "\x04" },
    { label: "↑", seq: "\x1b[A" },
    { label: "↓", seq: "\x1b[B" },
  ];
  for (const qk of quickKeys) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "inspector-action-btn term-touch-key";
    b.textContent = qk.label;
    b.addEventListener("click", () => {
      if (term.ws?.readyState === WebSocket.OPEN) {
        term.ws.send(JSON.stringify({ type: "input", data: qk.seq }));
      }
      term.view.focus();
    });
    touchBar.appendChild(b);
  }

  pane.append(subbar, stage, touchBar);
  inspectorContentEl.replaceChildren(pane);

  term.view.mount(stage);
  const sz = term.view.getSize();
  term.cols = sz.cols;
  term.rows = sz.rows;
  dimBadge.textContent = `${sz.cols}×${sz.rows}`;
  requestAnimationFrame(() => term.view.focus());
}

// 5. Swarm Board, Interaction Graph & Chronological Playback Pane
const SWARM_MENTION_SPLIT_RE = /(^|[\s([{"'`])(@[a-zA-Z0-9][a-zA-Z0-9_-]{0,31})/g;
const SWARM_COLLAPSE_MIN_LINES = 14;
const SWARM_COLLAPSE_MIN_CHARS = 900;
const SWARM_COLLAPSE_PREVIEW_LINES = 10;
const SWARM_COLLAPSE_PREVIEW_CHARS = 600;

function getSwarmCollapseInfo(rawText) {
  const norm = String(rawText || "").replace(/\r\n?/g, "\n").trim();
  const lineCount = norm ? norm.split("\n").length : 0;
  const charCount = norm.length;
  const collapsible = lineCount >= SWARM_COLLAPSE_MIN_LINES || charCount >= SWARM_COLLAPSE_MIN_CHARS;
  return { collapsible, lineCount, charCount };
}

function buildSwarmPreviewMarkdown(rawText) {
  const norm = String(rawText || "").replace(/\r\n?/g, "\n").trim();
  if (!norm) return "";
  const lines = norm.split("\n");
  let preview = lines.slice(0, SWARM_COLLAPSE_PREVIEW_LINES).join("\n");
  let truncated = lines.length > SWARM_COLLAPSE_PREVIEW_LINES;
  if (preview.length > SWARM_COLLAPSE_PREVIEW_CHARS) {
    let cut = preview.slice(0, SWARM_COLLAPSE_PREVIEW_CHARS);
    const lastSpace = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
    if (lastSpace > Math.floor(SWARM_COLLAPSE_PREVIEW_CHARS * 0.6)) {
      cut = cut.slice(0, lastSpace);
    }
    preview = cut.trimEnd();
    truncated = true;
  }
  let openFence = null;
  for (const ln of preview.split("\n")) {
    const tln = ln.trim();
    if (!openFence) {
      const fo = parseCodeFenceOpen(tln);
      if (fo && !fo.singleLine) openFence = { char: fo.char, len: fo.len };
    } else if (isCodeFenceClose(tln, openFence.char, openFence.len)) {
      openFence = null;
    }
  }
  if (openFence) {
    return `${preview}\n${openFence.char.repeat(openFence.len)}`;
  }
  return truncated ? `${preview}…` : preview;
}

function formatSwarmShortTime(timeStr) {
  const s = String(timeStr || "").trim();
  if (!s) return "";
  const m = /\b(\d{2}:\d{2}(?::\d{2})?)\b/.exec(s);
  return m ? m[1] : s;
}

function highlightSwarmMentionsInNode(root) {
  for (const child of Array.from(root?.childNodes || [])) {
    if (!child) continue;
    if (child.nodeType === 1) {
      if (child.tagName === "CODE" || child.tagName === "PRE" || child.classList?.contains?.("swarm-mention")) {
        continue;
      }
      highlightSwarmMentionsInNode(child);
      continue;
    }
    if (child.nodeType === 3) {
      const text = child.data ?? child.nodeValue ?? "";
      if (!text.includes("@")) continue;
      SWARM_MENTION_SPLIT_RE.lastIndex = 0;
      let m;
      let lastIdx = 0;
      const frag = document.createDocumentFragment();
      let matched = false;
      while ((m = SWARM_MENTION_SPLIT_RE.exec(text)) !== null) {
        matched = true;
        const prefixLen = m[1]?.length || 0;
        const mentionStart = m.index + prefixLen;
        if (mentionStart > lastIdx) {
          frag.appendChild(document.createTextNode(text.slice(lastIdx, mentionStart)));
        }
        const span = document.createElement("span");
        span.className = "swarm-mention";
        span.textContent = m[2];
        frag.appendChild(span);
        lastIdx = mentionStart + m[2].length;
      }
      if (matched) {
        if (lastIdx < text.length) frag.appendChild(document.createTextNode(text.slice(lastIdx)));
        if (child.parentNode) {
          child.parentNode.insertBefore(frag, child);
          child.remove();
        }
      }
    }
  }
}

function recordSwarmParentLinks(coordSessionId, swarmData) {
  if (!coordSessionId || !swarmData?.available) return;
  for (const m of swarmData.members || []) {
    if (m.conversationId && m.conversationId !== coordSessionId) {
      state.swarmParentMap.set(m.conversationId, coordSessionId);
    }
  }
}

function syncSwarmBadges() {
  const sid = state.activeChatId;
  const data = state.swarmState.sessionId === sid ? state.swarmState.data : null;
  const available = Boolean(data?.available);
  const workingCount = Number(data?.workingCount || 0);
  const waitingCount = Number(data?.waitingCount || 0);
  const msgCount = Array.isArray(data?.messages) ? data.messages.length : 0;

  if (tabSwarmDotEl) {
    tabSwarmDotEl.hidden = !available;
    tabSwarmDotEl.classList.toggle("is-working", workingCount > 0);
    tabSwarmDotEl.classList.toggle("is-waiting", workingCount === 0 && waitingCount > 0);
  }
  if (tabSwarmCountEl) {
    tabSwarmCountEl.hidden = !available;
    tabSwarmCountEl.textContent = String(msgCount);
  }
}

function getSortedSwarmMessages(data) {
  const list = Array.isArray(data?.messages) ? [...data.messages] : [];
  list.sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0));
  return list;
}

function stopSwarmPlayback() {
  const st = state.swarmState;
  if (st.playTimer) {
    clearInterval(st.playTimer);
    st.playTimer = null;
  }
  st.playing = false;
}

function startSwarmPlayback() {
  const st = state.swarmState;
  const msgs = getSortedSwarmMessages(st.data);
  if (!msgs.length) return;
  stopSwarmPlayback();
  const lastSeq = msgs[msgs.length - 1].seq;
  if (st.playbackSeq === null || st.playbackSeq >= lastSeq) {
    st.playbackSeq = msgs[0].seq;
  }
  st.playing = true;
  const stepMs = st.playSpeed === 2 ? 650 : 1200;
  st.playTimer = setInterval(() => {
    const curMsgs = getSortedSwarmMessages(state.swarmState.data);
    if (!curMsgs.length) {
      stopSwarmPlayback();
      return;
    }
    const curSeq = state.swarmState.playbackSeq;
    const idx = curMsgs.findIndex((m) => m.seq === curSeq);
    if (idx < 0 || idx + 1 >= curMsgs.length) {
      state.swarmState.playbackSeq = null;
      stopSwarmPlayback();
      if (state.activeInspectorTab === "swarm") renderSwarmPane();
      return;
    }
    state.swarmState.playbackSeq = curMsgs[idx + 1].seq;
    if (state.activeInspectorTab === "swarm") renderSwarmPane();
  }, stepMs);
  if (state.activeInspectorTab === "swarm") renderSwarmPane();
}

function stepSwarmPlayback(delta) {
  const st = state.swarmState;
  const msgs = getSortedSwarmMessages(st.data);
  if (!msgs.length) return;
  stopSwarmPlayback();
  const lastIdx = msgs.length - 1;
  let curIdx = st.playbackSeq === null ? lastIdx : msgs.findIndex((m) => m.seq >= st.playbackSeq);
  if (curIdx < 0) curIdx = lastIdx;
  const nextIdx = Math.max(0, Math.min(lastIdx, curIdx + delta));
  st.playbackSeq = nextIdx >= lastIdx && delta > 0 ? null : msgs[nextIdx].seq;
  if (state.activeInspectorTab === "swarm") renderSwarmPane();
}

function setSwarmPlaybackLive() {
  stopSwarmPlayback();
  state.swarmState.playbackSeq = null;
  if (state.activeInspectorTab === "swarm") renderSwarmPane();
}

async function refreshSwarm({ force = false } = {}) {
  const sid = state.activeChatId;
  if (!sid || getActiveProvider() !== "agy") {
    stopSwarmPlayback();
    state.swarmState.sessionId = null;
    state.swarmState.data = null;
    state.swarmState.loading = false;
    state.swarmState.error = null;
    state.swarmState.playbackSeq = null;
    state.swarmState.selectedGraphNode = null;
    state.swarmState.selectedGraphEdge = null;
    syncSwarmBadges();
    if (state.activeInspectorTab === "swarm") renderSwarmPane();
    return;
  }

  if (!force && state.swarmState.sessionId === sid && state.swarmState.data?.available && !state.swarmState.loading) {
    syncSwarmBadges();
    return;
  }

  const prevSid = state.swarmState.sessionId;
  state.swarmState.sessionId = sid;
  if (prevSid !== sid) {
    stopSwarmPlayback();
    state.swarmState.data = null;
    state.swarmState.subView = "board";
    state.swarmState.agentFilter = "all";
    state.swarmState.onlyBriefs = false;
    state.swarmState.query = "";
    state.swarmState.playbackSeq = null;
    state.swarmState.selectedGraphNode = null;
    state.swarmState.selectedGraphEdge = null;
    state.swarmState.highlightedSeq = null;
    state.swarmState.expandedSeqs.clear();
  }
  state.swarmState.loading = true;
  state.swarmState.error = null;
  syncSwarmBadges();

  try {
    const res = await apiFetch(
      appendNodeIdQuery(`/api/sessions/${encodeURIComponent(sid)}/swarm`, getActiveNodeId()),
    );
    if (state.activeChatId !== sid) return;
    state.swarmState.data = res;
    state.swarmState.loading = false;
    state.swarmState.error = null;
    recordSwarmParentLinks(sid, res);
  } catch (err) {
    if (state.activeChatId !== sid) return;
    state.swarmState.loading = false;
    state.swarmState.error = err.message;
  }
  syncSwarmBadges();
  if (state.activeInspectorTab === "swarm") renderSwarmPane();
}

function getSwarmAgentColorClass(agent, role) {
  if (role === "coordinator" || agent === "coordinator") return "is-coord";
  let h = 0;
  for (let i = 0; i < agent.length; i++) h = (h * 31 + agent.charCodeAt(i)) >>> 0;
  return `is-worker-${h % 4}`;
}

function getSwarmAgentMarkerId(colorClass) {
  if (colorClass === "is-coord") return "swarm-arrow-coord";
  if (colorClass === "is-worker-0") return "swarm-arrow-w0";
  if (colorClass === "is-worker-1") return "swarm-arrow-w1";
  if (colorClass === "is-worker-2") return "swarm-arrow-w2";
  if (colorClass === "is-worker-3") return "swarm-arrow-w3";
  return "swarm-arrow-muted";
}

function buildSwarmGraphSnapshot(data, maxSeq = null) {
  const W = 460;
  const H = 280;
  const cx = W / 2;
  const cy = H / 2;
  const allMessages = getSortedSwarmMessages(data);
  const latestSeq = allMessages.length ? allMessages[allMessages.length - 1].seq : 0;
  const isLive = maxSeq === null || maxSeq === undefined;

  let activeIndex = -1;
  let effectiveSeq = 0;
  if (allMessages.length) {
    if (isLive) {
      activeIndex = allMessages.length - 1;
      effectiveSeq = latestSeq;
    } else {
      for (let i = 0; i < allMessages.length; i++) {
        if (allMessages[i].seq <= maxSeq) activeIndex = i;
      }
      if (activeIndex >= 0) effectiveSeq = allMessages[activeIndex].seq;
    }
  }
  const activeMsg = activeIndex >= 0 ? allMessages[activeIndex] : null;
  const visibleMessages = activeIndex >= 0 ? allMessages.slice(0, activeIndex + 1) : [];

  const memberOrder = [];
  const memberByName = new Map();
  for (const m of data?.members || []) {
    if (!m?.name || memberByName.has(m.name)) continue;
    memberByName.set(m.name, m);
    memberOrder.push(m);
  }
  for (const msg of allMessages) {
    if (!msg.agent || memberByName.has(msg.agent)) continue;
    const synth = {
      name: msg.agent,
      conversationId: "",
      role: msg.role || (msg.agent === "coordinator" ? "coordinator" : "worker"),
      modelLabel: msg.modelLabel || "",
      workspaceMode: "inherit",
      status: "stopped",
      wakeMode: "",
      killed: false,
      lastReadSeq: 0,
      postCount: 0,
    };
    memberByName.set(msg.agent, synth);
    memberOrder.push(synth);
  }

  const coordMember = memberOrder.find((m) => m.role === "coordinator" || m.name === "coordinator") || null;
  const workerMembers = memberOrder.filter((m) => m !== coordMember);
  const nodeH = 28;
  const calcNodeW = (name) => {
    const dispLen = Math.min(name.length, 14) + 1;
    return Math.max(92, Math.min(138, Math.round(42 + dispLen * 6.5)));
  };

  const nodes = [];
  const nodeByName = new Map();
  const pushNode = (m, x, y) => {
    const colorClass = getSwarmAgentColorClass(m.name, m.role);
    const node = {
      name: m.name,
      role: m.role || (m.name === "coordinator" ? "coordinator" : "worker"),
      status: m.status || "stopped",
      wakeMode: m.wakeMode || "",
      killed: Boolean(m.killed || m.status === "killed"),
      modelLabel: m.modelLabel || "",
      workspaceMode: m.workspaceMode || "inherit",
      conversationId: m.conversationId || "",
      lastReadSeq: Number(m.lastReadSeq || 0),
      totalPostCount: Number(m.postCount || 0),
      colorClass,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      w: calcNodeW(m.name),
      h: nodeH,
      seen: isLive || m.role === "coordinator" || m.name === "coordinator",
      postCountUpToSeq: 0,
      isActiveSender: false,
      isActiveTarget: false,
    };
    nodes.push(node);
    nodeByName.set(node.name, node);
  };

  const totalNodes = memberOrder.length;
  if (totalNodes === 1) {
    pushNode(memberOrder[0], cx, cy);
  } else if (totalNodes === 2) {
    const first = coordMember || memberOrder[0];
    const second = memberOrder.find((m) => m !== first);
    pushNode(first, 120, cy);
    if (second) pushNode(second, 340, cy);
  } else if (coordMember) {
    pushNode(coordMember, cx, cy);
    const rx = 156;
    const ry = 98;
    workerMembers.forEach((m, idx) => {
      const angle = -Math.PI / 2 + (idx * Math.PI * 2) / workerMembers.length;
      pushNode(m, cx + rx * Math.cos(angle), cy + ry * Math.sin(angle));
    });
  } else {
    const rx = 156;
    const ry = 98;
    memberOrder.forEach((m, idx) => {
      const angle = -Math.PI / 2 + (idx * Math.PI * 2) / memberOrder.length;
      pushNode(m, cx + rx * Math.cos(angle), cy + ry * Math.sin(angle));
    });
  }

  const edgeMap = new Map();
  for (const msg of visibleMessages) {
    const srcNode = nodeByName.get(msg.agent);
    if (!srcNode) continue;
    srcNode.seen = true;
    srcNode.postCountUpToSeq += 1;
    const isStepActive = activeMsg && msg.seq === activeMsg.seq;
    if (isStepActive) srcNode.isActiveSender = true;

    const rawMentions = Array.isArray(msg.mentions) ? msg.mentions : [];
    const seenTargets = new Set();
    let hasAllBroadcast = false;
    for (const rawTarget of rawMentions) {
      const target = String(rawTarget || "").trim();
      if (!target) continue;
      if (target === "all") {
        hasAllBroadcast = true;
        continue;
      }
      if (target !== msg.agent && nodeByName.has(target)) {
        seenTargets.add(target);
      }
    }

    const targets = [];
    for (const t of seenTargets) {
      targets.push({ name: t, broadcast: false });
    }
    if (hasAllBroadcast) {
      for (const n of nodes) {
        if (n.name !== msg.agent && !seenTargets.has(n.name)) {
          targets.push({ name: n.name, broadcast: true });
        }
      }
    }

    for (const { name: dstName, broadcast } of targets) {
      const dstNode = nodeByName.get(dstName);
      if (!dstNode) continue;
      if (!broadcast) dstNode.seen = true;
      if (isStepActive) dstNode.isActiveTarget = true;

      const key = `${msg.agent}->${dstName}`;
      let edge = edgeMap.get(key);
      if (!edge) {
        edge = {
          key,
          src: msg.agent,
          dst: dstName,
          srcColorClass: srcNode.colorClass,
          count: 0,
          briefCount: 0,
          lastSeq: 0,
          isActive: false,
          isBroadcast: broadcast,
          hasReverse: false,
          seqs: [],
        };
        edgeMap.set(key, edge);
      }
      edge.count += 1;
      if (msg.kind === "brief") edge.briefCount += 1;
      edge.lastSeq = msg.seq;
      if (!broadcast) edge.isBroadcast = false;
      if (isStepActive) {
        edge.isActive = true;
        edge.isBroadcast = broadcast;
      }
      edge.seqs.push(msg.seq);
    }
  }

  const edges = [];
  for (const edge of edgeMap.values()) {
    edge.hasReverse = edgeMap.has(`${edge.dst}->${edge.src}`);
    edges.push(edge);
  }
  edges.sort((a, b) => Number(a.isActive) - Number(b.isActive));

  return {
    width: W,
    height: H,
    isLive,
    latestSeq,
    effectiveSeq,
    activeIndex,
    totalMessages: allMessages.length,
    activeMsg,
    nodes,
    nodeByName,
    edges,
  };
}

function createSvgEl(tag, attrs = {}) {
  const el =
    typeof document.createElementNS === "function"
      ? document.createElementNS("http://www.w3.org/2000/svg", tag)
      : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    if (k === "class") {
      const tokens = String(v).trim().split(/\s+/).filter(Boolean);
      if (tokens.length && el.classList?.add) el.classList.add(...tokens);
      el.setAttribute("class", tokens.join(" "));
    } else {
      el.setAttribute(k, String(v));
    }
  }
  return el;
}

function createUiIcon(symbolId, { size = 16, className = "" } = {}) {
  const cls = className ? `ui-icon ${className}` : "ui-icon";
  const svg = createSvgEl("svg", {
    class: cls,
    width: size,
    height: size,
    "aria-hidden": "true",
  });
  svg.appendChild(createSvgEl("use", { href: `#${symbolId}` }));
  return svg;
}

function getDevicePlatformIconId(platform) {
  const plat = String(platform || "").toLowerCase();
  if (plat === "win32" || plat === "windows") return "ms-desktop";
  if (plat === "darwin" || plat === "macos") return "ms-laptop";
  if (plat === "linux") return "ms-hub";
  return "ms-devices";
}

function clipPointToNodeBox(node, targetX, targetY, pad = 4) {
  const dx = targetX - node.x;
  const dy = targetY - node.y;
  const hw = node.w / 2 + pad;
  const hh = node.h / 2 + pad;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
    return { x: node.x, y: node.y };
  }
  const sx = Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : Infinity;
  const sy = Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(sx, sy, 1);
  return { x: node.x + dx * t, y: node.y + dy * t };
}

function buildSwarmGraphSvg(snapshot, st, { onSelectNode, onSelectEdge }) {
  const svg = createSvgEl("svg", {
    class: "swarm-graph-svg",
    viewBox: `0 0 ${snapshot.width} ${snapshot.height}`,
    preserveAspectRatio: "xMidYMid meet",
    role: "img",
    "aria-label": `Swarm mention graph (${snapshot.nodes.length} agents, ${snapshot.edges.length} connections)`,
  });

  const defs = createSvgEl("defs");
  const markers = [
    { id: "swarm-arrow-muted", color: "var(--border-strong)" },
    { id: "swarm-arrow-coord", color: "var(--accent)" },
    { id: "swarm-arrow-w0", color: "var(--green)" },
    { id: "swarm-arrow-w1", color: "var(--blue)" },
    { id: "swarm-arrow-w2", color: "var(--amber)" },
    { id: "swarm-arrow-w3", color: "var(--purple)" },
  ];
  for (const mk of markers) {
    const marker = createSvgEl("marker", {
      id: mk.id,
      viewBox: "0 0 10 10",
      refX: "8.5",
      refY: "5",
      markerWidth: "6",
      markerHeight: "6",
      orient: "auto-start-reverse",
    });
    const path = createSvgEl("path", { d: "M 1 1.5 L 9 5 L 1 8.5 z", fill: mk.color });
    marker.appendChild(path);
    defs.appendChild(marker);
  }
  svg.appendChild(defs);

  const edgeLayer = createSvgEl("g", { class: "swarm-graph-edges" });
  const labelLayer = createSvgEl("g", { class: "swarm-graph-edge-labels" });
  const nodeLayer = createSvgEl("g", { class: "swarm-graph-nodes" });

  for (const edge of snapshot.edges) {
    const srcNode = snapshot.nodeByName.get(edge.src);
    const dstNode = snapshot.nodeByName.get(edge.dst);
    if (!srcNode || !dstNode) continue;

    const dx = dstNode.x - srcNode.x;
    const dy = dstNode.y - srcNode.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const curveOffset = edge.hasReverse ? 22 : 10;
    const midX = (srcNode.x + dstNode.x) / 2 + nx * curveOffset;
    const midY = (srcNode.y + dstNode.y) / 2 + ny * curveOffset;

    const startPt = clipPointToNodeBox(srcNode, midX, midY, 2);
    const endPt = clipPointToNodeBox(dstNode, midX, midY, 6);

    const isSelected = st.selectedGraphEdge === edge.key;
    const matchesNodeFilter =
      !st.selectedGraphNode || edge.src === st.selectedGraphNode || edge.dst === st.selectedGraphNode;
    const isHighlighted = edge.isActive || isSelected;
    const isMuted = !isHighlighted && !matchesNodeFilter;

    const edgeClasses = ["swarm-graph-edge", edge.srcColorClass];
    if (edge.isActive) edgeClasses.push("is-active");
    if (isSelected) edgeClasses.push("is-selected");
    if (isMuted) edgeClasses.push("is-muted");
    if (edge.isBroadcast) edgeClasses.push("is-broadcast");

    const strokeW = Math.min(3.2, 1.35 + Math.log2(Math.max(1, edge.count)) * 0.72);
    const markerId = isSelected
      ? "swarm-arrow-coord"
      : edge.isActive
        ? getSwarmAgentMarkerId(edge.srcColorClass)
        : "swarm-arrow-muted";

    const pathEl = createSvgEl("path", {
      class: edgeClasses.join(" "),
      d: `M ${startPt.x.toFixed(1)} ${startPt.y.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)} ${endPt.x.toFixed(1)} ${endPt.y.toFixed(1)}`,
      "stroke-width": (isHighlighted ? Math.max(2, strokeW + 0.35) : strokeW).toFixed(2),
      "marker-end": `url(#${markerId})`,
      "data-edge": edge.key,
    });
    pathEl.addEventListener("click", (ev) => {
      ev.stopPropagation?.();
      onSelectEdge(edge.key);
    });
    edgeLayer.appendChild(pathEl);

    if (edge.count > 1 || isHighlighted) {
      const lx = 0.25 * startPt.x + 0.5 * midX + 0.25 * endPt.x;
      const ly = 0.25 * startPt.y + 0.5 * midY + 0.25 * endPt.y;
      const lbl = edge.isBroadcast && edge.count === 1 ? "@all" : String(edge.count);
      const pillW = Math.max(18, lbl.length * 6.5 + 8);
      const pillH = 15;
      const pillRect = createSvgEl("rect", {
        class: `swarm-graph-edge-pill-bg${isHighlighted ? " is-active" : ""}`,
        x: (lx - pillW / 2).toFixed(1),
        y: (ly - pillH / 2).toFixed(1),
        width: pillW.toFixed(1),
        height: String(pillH),
        rx: "5",
      });
      const pillTxt = createSvgEl("text", {
        class: "swarm-graph-edge-pill-text",
        x: lx.toFixed(1),
        y: ly.toFixed(1),
      });
      pillTxt.textContent = lbl;
      labelLayer.append(pillRect, pillTxt);
    }
  }

  for (const node of snapshot.nodes) {
    const isSelected = st.selectedGraphNode === node.name;
    const nodeClasses = ["swarm-graph-node", node.colorClass];
    if (node.isActiveSender || node.isActiveTarget) nodeClasses.push("is-active");
    if (isSelected) nodeClasses.push("is-selected");
    if (!node.seen) nodeClasses.push("is-unseen");
    else if (node.killed && snapshot.isLive) nodeClasses.push("is-killed");

    const g = createSvgEl("g", {
      class: nodeClasses.join(" "),
      tabindex: "0",
      role: "button",
      "aria-label": `@${node.name} (${node.status}, ${node.postCountUpToSeq} posts)`,
      "data-agent": node.name,
    });

    const rx = node.x - node.w / 2;
    const ry = node.y - node.h / 2;
    const rect = createSvgEl("rect", {
      class: "swarm-graph-node-rect",
      x: rx.toFixed(1),
      y: ry.toFixed(1),
      width: String(node.w),
      height: String(node.h),
      rx: "8",
    });

    const dotFill = !node.seen
      ? "var(--border-strong)"
      : node.status === "working"
        ? "var(--green)"
        : node.status === "waiting"
          ? "var(--amber)"
          : "var(--text-muted)";
    const dot = createSvgEl("circle", {
      cx: (rx + 12).toFixed(1),
      cy: node.y.toFixed(1),
      r: "3.2",
      fill: dotFill,
    });

    const maxChars = 13;
    const shortName = node.name.length > maxChars ? `${node.name.slice(0, maxChars - 1)}…` : node.name;
    const label = createSvgEl("text", {
      class: "swarm-graph-node-label",
      x: (rx + 20).toFixed(1),
      y: node.y.toFixed(1),
    });
    label.textContent = `@${shortName}`;

    const countTxt = createSvgEl("text", {
      class: "swarm-graph-node-count",
      x: (rx + node.w - 8).toFixed(1),
      y: node.y.toFixed(1),
    });
    countTxt.textContent = String(node.postCountUpToSeq);

    const handleActivate = (ev) => {
      ev.stopPropagation?.();
      onSelectNode(node.name);
    };
    g.addEventListener("click", handleActivate);
    g.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault?.();
        handleActivate(ev);
      }
    });

    g.append(rect, dot, label, countTxt);
    nodeLayer.appendChild(g);
  }

  svg.addEventListener("click", () => {
    if (st.selectedGraphNode || st.selectedGraphEdge) {
      st.selectedGraphNode = null;
      st.selectedGraphEdge = null;
      renderSwarmPane();
    }
  });

  svg.append(edgeLayer, labelLayer, nodeLayer);
  return svg;
}

function buildSwarmMessageCard(msg, st, { highlighted = false, onViewInBoard = null } = {}) {
  const card = document.createElement("article");
  card.className = `swarm-msg-card${highlighted ? " is-highlighted" : ""}`;
  card.dataset.seq = String(msg.seq);

  const mHead = document.createElement("div");
  mHead.className = "swarm-msg-head";
  const mLeft = document.createElement("span");
  mLeft.className = "swarm-msg-meta-left";
  const seqSpan = document.createElement("span");
  seqSpan.className = "swarm-seq tabular";
  seqSpan.textContent = `#${msg.seq}`;
  const authorPill = document.createElement("span");
  authorPill.className = `swarm-agent-pill ${getSwarmAgentColorClass(msg.agent, msg.role)}`;
  authorPill.textContent = `@${msg.agent}`;
  mLeft.append(seqSpan, authorPill);
  if (msg.kind) {
    const kindTag = document.createElement("span");
    kindTag.className = "swarm-brief-tag";
    kindTag.textContent = msg.kind;
    mLeft.appendChild(kindTag);
  }

  const mRight = document.createElement("span");
  mRight.className = "swarm-msg-meta-right";
  if (msg.time) {
    const timeEl = document.createElement("span");
    timeEl.className = "swarm-msg-time tabular";
    timeEl.textContent = formatSwarmShortTime(msg.time);
    timeEl.title = msg.time;
    mRight.appendChild(timeEl);
  }
  if (typeof onViewInBoard === "function") {
    const boardBtn = document.createElement("button");
    boardBtn.type = "button";
    boardBtn.className = "inspector-action-btn";
    boardBtn.textContent = "Board";
    boardBtn.title = `Jump to #${msg.seq} in Board view`;
    boardBtn.addEventListener("click", () => onViewInBoard(msg.seq));
    mRight.appendChild(boardBtn);
  }
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "inspector-action-btn";
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", () => copyTextWithFeedback(copyBtn, msg.text));
  mRight.appendChild(copyBtn);

  mHead.append(mLeft, mRight);

  const bodyWrap = document.createElement("div");
  bodyWrap.className = "prose swarm-msg-body";

  const collapseInfo = getSwarmCollapseInfo(msg.text || "");
  const renderBody = (expanded) => {
    const srcText = collapseInfo.collapsible && !expanded
      ? buildSwarmPreviewMarkdown(msg.text || "")
      : (msg.text || "");
    const mdFrag = renderMarkdownToFragment(srcText);
    highlightSwarmMentionsInNode(mdFrag);
    bodyWrap.replaceChildren(mdFrag);
  };

  let isExpanded = st.expandedSeqs.has(msg.seq);
  renderBody(isExpanded);
  card.append(mHead, bodyWrap);

  if (collapseInfo.collapsible) {
    const toggleLong = document.createElement("button");
    toggleLong.type = "button";
    toggleLong.className = "swarm-expand-btn";
    const syncToggleLabel = () => {
      toggleLong.textContent = isExpanded
        ? "Show less"
        : `Show all (${collapseInfo.lineCount} lines)`;
      toggleLong.setAttribute("aria-expanded", String(isExpanded));
    };
    syncToggleLabel();
    toggleLong.addEventListener("click", () => {
      isExpanded = !isExpanded;
      if (isExpanded) st.expandedSeqs.add(msg.seq);
      else st.expandedSeqs.delete(msg.seq);
      renderBody(isExpanded);
      syncToggleLabel();
    });
    card.appendChild(toggleLong);
  }

  return card;
}

function buildSwarmPlaybackBar(snapshot, st, { compact = false } = {}) {
  const msgs = getSortedSwarmMessages(st.data);
  const total = msgs.length;
  const hasMsgs = total > 0;
  const activeStepNum = snapshot.activeIndex >= 0 ? snapshot.activeIndex + 1 : 0;
  const timeShort = snapshot.activeMsg?.time ? formatSwarmShortTime(snapshot.activeMsg.time) : "";

  if (compact) {
    const banner = document.createElement("div");
    banner.className = "swarm-playback-banner";
    const lbl = document.createElement("span");
    lbl.className = "swarm-playback-banner-label tabular";
    lbl.textContent = `Playback · #${snapshot.effectiveSeq} (${activeStepNum}/${total})${timeShort ? ` · ${timeShort}` : ""}`;

    const actions = document.createElement("div");
    actions.className = "swarm-playback-banner-actions";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "inspector-action-btn swarm-playback-btn";
    prevBtn.textContent = "⏮";
    prevBtn.setAttribute("aria-label", "Previous swarm post");
    prevBtn.disabled = !hasMsgs || snapshot.activeIndex <= 0;
    prevBtn.addEventListener("click", () => stepSwarmPlayback(-1));

    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "inspector-action-btn swarm-playback-btn";
    playBtn.textContent = st.playing ? "⏸" : "▶";
    playBtn.setAttribute("aria-label", st.playing ? "Pause playback" : "Play swarm timeline");
    playBtn.setAttribute("aria-pressed", String(st.playing));
    playBtn.disabled = !hasMsgs;
    playBtn.addEventListener("click", () => {
      if (st.playing) {
        stopSwarmPlayback();
        renderSwarmPane();
      } else {
        startSwarmPlayback();
      }
    });

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "inspector-action-btn swarm-playback-btn";
    nextBtn.textContent = "⏭";
    nextBtn.setAttribute("aria-label", "Next swarm post");
    nextBtn.disabled = !hasMsgs || snapshot.isLive;
    nextBtn.addEventListener("click", () => stepSwarmPlayback(1));

    const liveBtn = document.createElement("button");
    liveBtn.type = "button";
    liveBtn.className = "inspector-action-btn swarm-playback-btn";
    liveBtn.textContent = "Live";
    liveBtn.addEventListener("click", () => setSwarmPlaybackLive());

    actions.append(prevBtn, playBtn, nextBtn, liveBtn);
    banner.append(lbl, actions);
    return banner;
  }

  const bar = document.createElement("div");
  bar.className = "swarm-playback-bar";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "Swarm timeline playback");

  const row = document.createElement("div");
  row.className = "swarm-playback-row";

  const controls = document.createElement("div");
  controls.className = "swarm-playback-controls";

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "inspector-action-btn swarm-playback-btn";
  prevBtn.textContent = "⏮";
  prevBtn.title = "Previous step";
  prevBtn.setAttribute("aria-label", "Previous swarm post");
  prevBtn.disabled = !hasMsgs || snapshot.activeIndex <= 0;
  prevBtn.addEventListener("click", () => stepSwarmPlayback(-1));

  const playBtn = document.createElement("button");
  playBtn.type = "button";
  playBtn.className = "inspector-action-btn swarm-playback-btn";
  playBtn.textContent = st.playing ? "⏸ Pause" : "▶ Play";
  playBtn.setAttribute("aria-pressed", String(st.playing));
  playBtn.disabled = !hasMsgs;
  playBtn.addEventListener("click", () => {
    if (st.playing) {
      stopSwarmPlayback();
      renderSwarmPane();
    } else {
      startSwarmPlayback();
    }
  });

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "inspector-action-btn swarm-playback-btn";
  nextBtn.textContent = "⏭";
  nextBtn.title = "Next step";
  nextBtn.setAttribute("aria-label", "Next swarm post");
  nextBtn.disabled = !hasMsgs || (snapshot.isLive && snapshot.activeIndex >= total - 1);
  nextBtn.addEventListener("click", () => stepSwarmPlayback(1));

  const speedBtn = document.createElement("button");
  speedBtn.type = "button";
  speedBtn.className = "inspector-action-btn swarm-playback-btn tabular";
  speedBtn.textContent = `${st.playSpeed}×`;
  speedBtn.title = "Toggle playback speed";
  speedBtn.disabled = !hasMsgs;
  speedBtn.addEventListener("click", () => {
    st.playSpeed = st.playSpeed === 1 ? 2 : 1;
    if (st.playing) {
      startSwarmPlayback();
    } else {
      renderSwarmPane();
    }
  });

  const liveBtn = document.createElement("button");
  liveBtn.type = "button";
  liveBtn.className = "inspector-action-btn swarm-playback-btn";
  liveBtn.textContent = "Live";
  liveBtn.setAttribute("aria-pressed", String(snapshot.isLive && !st.playing));
  liveBtn.disabled = !hasMsgs;
  liveBtn.addEventListener("click", () => setSwarmPlaybackLive());

  controls.append(prevBtn, playBtn, nextBtn, speedBtn, liveBtn);

  const statusEl = document.createElement("span");
  statusEl.className = "swarm-playback-status tabular";
  if (!hasMsgs) {
    statusEl.textContent = "No posts yet";
  } else if (snapshot.isLive) {
    statusEl.textContent = `Live · #${snapshot.effectiveSeq} (${total}/${total})${timeShort ? ` · ${timeShort}` : ""}`;
  } else {
    statusEl.textContent = `#${snapshot.effectiveSeq} (${activeStepNum}/${total})${timeShort ? ` · ${timeShort}` : ""}`;
  }

  row.append(controls, statusEl);
  bar.appendChild(row);

  if (hasMsgs) {
    const scrubber = document.createElement("input");
    scrubber.type = "range";
    scrubber.className = "swarm-playback-scrubber";
    scrubber.min = "1";
    scrubber.max = String(total);
    scrubber.step = "1";
    scrubber.value = String(Math.max(1, activeStepNum));
    scrubber.setAttribute("aria-label", "Scrub swarm timeline");
    scrubber.addEventListener("input", () => {
      stopSwarmPlayback();
      const idx = Math.max(0, Math.min(total - 1, Number(scrubber.value) - 1));
      st.playbackSeq = idx >= total - 1 ? null : msgs[idx].seq;
      renderSwarmPane();
    });
    bar.appendChild(scrubber);
  }

  return bar;
}

function renderSwarmPane() {
  const st = state.swarmState;
  const sid = state.activeChatId;
  syncSwarmBadges();

  const prevPane = inspectorContentEl?.querySelector?.(".swarm-pane") || null;
  const sameSwarm = prevPane?.dataset?.swarmSid === (sid || "");
  const prevFeed = sameSwarm ? (prevPane?.querySelector?.(".swarm-feed") || null) : null;
  const prevFeedScrollTop = prevFeed ? prevFeed.scrollTop : null;
  const prevRoster = sameSwarm ? (prevPane?.querySelector?.(".swarm-roster") || null) : null;
  const prevRosterScrollTop = prevRoster ? (prevRoster.scrollTop || 0) : 0;
  const prevGraph = sameSwarm ? (prevPane?.querySelector?.(".swarm-graph-view") || null) : null;
  const prevGraphScrollTop = prevGraph ? (prevGraph.scrollTop || 0) : 0;
  const activeEl = typeof document !== "undefined" ? document.activeElement : null;
  const wasSearchFocused = Boolean(activeEl?.classList?.contains?.("swarm-search-input"));
  const prevSelStart = wasSearchFocused ? activeEl.selectionStart : null;
  const prevSelEnd = wasSearchFocused ? activeEl.selectionEnd : null;

  const pane = document.createElement("div");
  pane.className = "swarm-pane";
  pane.dataset.swarmSid = sid || "";

  if (st.loading && !st.data) {
    pane.innerHTML = `<div class="pane-empty">Loading Swarm Board...</div>`;
    inspectorContentEl.replaceChildren(pane);
    return;
  }
  if (st.error) {
    const errDiv = document.createElement("div");
    errDiv.className = "pane-error";
    errDiv.textContent = st.error;
    pane.appendChild(errDiv);
    inspectorContentEl.replaceChildren(pane);
    return;
  }

  const data = st.data;
  const parentCoordSid = sid ? state.swarmParentMap.get(sid) : null;

  if (!data?.available) {
    const empty = document.createElement("div");
    empty.className = "pane-empty swarm-empty";
    const text = document.createElement("div");
    text.textContent =
      data?.offline || isActiveNodeOffline()
        ? `${getNodeLabel(getActiveNodeId())} is offline — Swarm telemetry resumes when awake.`
        : "No agent swarm for this conversation. Run /swarm or /swarm-check to start one.";
    empty.appendChild(text);
    if (parentCoordSid) {
      const parentBtn = document.createElement("button");
      parentBtn.type = "button";
      parentBtn.className = "inline-link-btn swarm-parent-link";
      parentBtn.textContent = "← Back to parent Swarm Board";
      parentBtn.addEventListener("click", async () => {
        const matchSess = state.sessions.find((s) => s.sessionId === parentCoordSid);
        await selectSession(parentCoordSid, matchSess ? (matchSess.cwd || "") : "", { animate: true });
        openInspectorToTab("swarm");
      });
      empty.appendChild(parentBtn);
    }
    pane.appendChild(empty);
    inspectorContentEl.replaceChildren(pane);
    return;
  }

  const snapshot = buildSwarmGraphSnapshot(data, st.playbackSeq);

  // Header toolbar
  const header = document.createElement("div");
  header.className = "pane-subbar swarm-header";
  header.setAttribute("role", "toolbar");
  header.setAttribute("aria-label", "Swarm Board controls");

  const hLeft = document.createElement("div");
  hLeft.className = "pane-subbar-left";
  const hTitle = document.createElement("span");
  hTitle.className = "swarm-title truncate";
  hTitle.textContent = data.title || "Agent Swarm";
  hTitle.title = data.title || data.swarmId || "Agent Swarm";

  const countsEl = document.createElement("span");
  countsEl.className = "swarm-counts tabular";
  const countParts = [];
  if (data.workingCount) countParts.push(`${data.workingCount} working`);
  if (data.waitingCount) countParts.push(`${data.waitingCount} waiting`);
  if (data.killedCount && !data.workingCount && !data.waitingCount) countParts.push(`${data.killedCount} ended`);
  countParts.push(`${data.messages.length} msgs`);
  countsEl.textContent = countParts.join(" · ");
  hLeft.append(hTitle, countsEl);

  const hRight = document.createElement("div");
  hRight.className = "pane-subbar-right";

  const viewSeg = document.createElement("div");
  viewSeg.className = "swarm-view-seg";
  viewSeg.setAttribute("role", "group");
  viewSeg.setAttribute("aria-label", "Swarm view mode");

  const boardViewBtn = document.createElement("button");
  boardViewBtn.type = "button";
  boardViewBtn.className = "swarm-view-btn";
  boardViewBtn.dataset.swarmView = "board";
  boardViewBtn.textContent = "Board";
  boardViewBtn.setAttribute("aria-pressed", String(st.subView !== "graph"));
  boardViewBtn.addEventListener("click", () => {
    if (st.subView === "board") return;
    st.subView = "board";
    renderSwarmPane();
  });

  const graphViewBtn = document.createElement("button");
  graphViewBtn.type = "button";
  graphViewBtn.className = "swarm-view-btn";
  graphViewBtn.dataset.swarmView = "graph";
  graphViewBtn.textContent = "Graph";
  graphViewBtn.setAttribute("aria-pressed", String(st.subView === "graph"));
  graphViewBtn.addEventListener("click", () => {
    if (st.subView === "graph") return;
    st.subView = "graph";
    renderSwarmPane();
  });
  viewSeg.append(boardViewBtn, graphViewBtn);
  hRight.appendChild(viewSeg);

  let feedElRef = null;
  if (st.subView !== "graph") {
    const autoBtn = document.createElement("button");
    autoBtn.type = "button";
    autoBtn.className = "inspector-action-btn";
    autoBtn.dataset.swarmAction = "auto-scroll";
    autoBtn.setAttribute("aria-pressed", String(st.autoScroll));
    autoBtn.textContent = "Auto-scroll";
    autoBtn.addEventListener("click", () => {
      st.autoScroll = !st.autoScroll;
      autoBtn.setAttribute("aria-pressed", String(st.autoScroll));
      if (st.autoScroll && feedElRef) {
        feedElRef.scrollTop = feedElRef.scrollHeight;
      }
    });
    hRight.appendChild(autoBtn);
  }

  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "inspector-action-btn";
  refreshBtn.textContent = "Refresh";
  refreshBtn.addEventListener("click", () => refreshSwarm({ force: true }));
  hRight.appendChild(refreshBtn);
  header.append(hLeft, hRight);

  if (st.subView === "graph") {
    const graphWrap = document.createElement("div");
    graphWrap.className = "swarm-graph-view";

    const stage = document.createElement("div");
    stage.className = "swarm-graph-stage";

    const stageHead = document.createElement("div");
    stageHead.className = "swarm-graph-stage-head";
    const stageMeta = document.createElement("span");
    stageMeta.className = "tabular";
    stageMeta.textContent = `${snapshot.nodes.length} agents · ${snapshot.edges.length} links`;
    const stageHint = document.createElement("span");
    stageHint.textContent = st.selectedGraphNode
      ? `Selected @${st.selectedGraphNode}`
      : st.selectedGraphEdge
        ? `Edge ${st.selectedGraphEdge.replace("->", " → ")}`
        : "Click a node or arrow to inspect";
    stageHead.append(stageMeta, stageHint);

    const svgEl = buildSwarmGraphSvg(snapshot, st, {
      onSelectNode: (name) => {
        st.selectedGraphEdge = null;
        st.selectedGraphNode = st.selectedGraphNode === name ? null : name;
        renderSwarmPane();
      },
      onSelectEdge: (edgeKey) => {
        st.selectedGraphNode = null;
        st.selectedGraphEdge = st.selectedGraphEdge === edgeKey ? null : edgeKey;
        renderSwarmPane();
      },
    });
    stage.append(stageHead, svgEl);

    const playbackBar = buildSwarmPlaybackBar(snapshot, st, { compact: false });
    graphWrap.append(stage, playbackBar);

    if (st.selectedGraphNode) {
      const selNode = snapshot.nodeByName.get(st.selectedGraphNode);
      if (selNode) {
        const strip = document.createElement("div");
        strip.className = "swarm-graph-selection-strip";
        const info = document.createElement("div");
        info.className = "swarm-graph-selection-info";
        const titleRow = document.createElement("div");
        titleRow.className = "swarm-msg-meta-left";
        const nPill = document.createElement("span");
        nPill.className = `swarm-agent-pill ${selNode.colorClass}`;
        nPill.textContent = `@${selNode.name}`;
        const nBadge = document.createElement("span");
        nBadge.className = `swarm-state-badge is-${selNode.status}`;
        const nDot = document.createElement("span");
        nDot.className = "swarm-state-dot";
        const nSt = document.createElement("span");
        nSt.textContent = selNode.status === "waiting" && selNode.wakeMode
          ? `waiting · ${selNode.wakeMode}`
          : selNode.status;
        nBadge.append(nDot, nSt);
        titleRow.append(nPill, nBadge);

        const mLine = document.createElement("div");
        mLine.className = "swarm-member-meta tabular";
        const mp = [];
        if (selNode.modelLabel) mp.push(selNode.modelLabel);
        if (selNode.workspaceMode && selNode.workspaceMode !== "inherit") mp.push(selNode.workspaceMode);
        mp.push(`${selNode.postCountUpToSeq} ${selNode.postCountUpToSeq === 1 ? "post" : "posts"}`);
        mLine.textContent = mp.join(" · ");
        info.append(titleRow, mLine);

        const acts = document.createElement("div");
        acts.className = "swarm-graph-selection-actions";
        const filterBoardBtn = document.createElement("button");
        filterBoardBtn.type = "button";
        filterBoardBtn.className = "inspector-action-btn";
        filterBoardBtn.textContent = "Filter Board";
        filterBoardBtn.addEventListener("click", () => {
          st.agentFilter = selNode.name;
          st.subView = "board";
          renderSwarmPane();
        });
        acts.appendChild(filterBoardBtn);
        if (selNode.conversationId && selNode.conversationId !== sid) {
          const openChatBtn = document.createElement("button");
          openChatBtn.type = "button";
          openChatBtn.className = "inspector-action-btn";
          openChatBtn.textContent = "Open chat ↗";
          openChatBtn.addEventListener("click", () => {
            state.swarmParentMap.set(selNode.conversationId, sid);
            const matchSess = state.sessions.find((s) => s.sessionId === selNode.conversationId);
            selectSession(selNode.conversationId, matchSess ? (matchSess.cwd || "") : "", { animate: true });
          });
          acts.appendChild(openChatBtn);
        }
        strip.append(info, acts);
        graphWrap.appendChild(strip);
      }
    } else if (st.selectedGraphEdge) {
      const selEdge = snapshot.edges.find((e) => e.key === st.selectedGraphEdge);
      if (selEdge) {
        const strip = document.createElement("div");
        strip.className = "swarm-graph-selection-strip";
        const info = document.createElement("div");
        info.className = "swarm-graph-selection-info";
        const lbl = document.createElement("div");
        lbl.className = "swarm-member-meta tabular";
        lbl.textContent = `@${selEdge.src} → @${selEdge.dst} · ${selEdge.count} ${selEdge.count === 1 ? "mention" : "mentions"} (seq ${selEdge.seqs.map((s) => `#${s}`).join(", ")})`;
        info.appendChild(lbl);
        const acts = document.createElement("div");
        acts.className = "swarm-graph-selection-actions";
        const jumpLast = document.createElement("button");
        jumpLast.type = "button";
        jumpLast.className = "inspector-action-btn";
        jumpLast.textContent = `Jump #${selEdge.lastSeq}`;
        jumpLast.addEventListener("click", () => {
          stopSwarmPlayback();
          st.playbackSeq = selEdge.lastSeq;
          renderSwarmPane();
        });
        acts.appendChild(jumpLast);
        strip.append(info, acts);
        graphWrap.appendChild(strip);
      }
    }

    if (snapshot.activeMsg) {
      graphWrap.appendChild(
        buildSwarmMessageCard(snapshot.activeMsg, st, {
          highlighted: !snapshot.isLive,
          onViewInBoard: (targetSeq) => {
            st.highlightedSeq = targetSeq;
            st.subView = "board";
            renderSwarmPane();
          },
        }),
      );
    } else {
      const emptyGraph = document.createElement("div");
      emptyGraph.className = "pane-empty";
      emptyGraph.textContent = "No board posts yet for this swarm.";
      graphWrap.appendChild(emptyGraph);
    }

    pane.append(header, graphWrap);
    inspectorContentEl.replaceChildren(pane);
    if (prevGraphScrollTop > 0) graphWrap.scrollTop = prevGraphScrollTop;
    return;
  }

  // Board View
  // Collapsible Roster section
  const rosterSection = document.createElement("details");
  rosterSection.className = "swarm-roster-details";
  if (!st.rosterCollapsed) rosterSection.open = true;
  rosterSection.addEventListener("toggle", () => {
    st.rosterCollapsed = !rosterSection.open;
  });

  const rosterSum = document.createElement("summary");
  rosterSum.className = "swarm-roster-summary";
  const rosterLeft = document.createElement("span");
  rosterLeft.className = "swarm-roster-summary-left";
  const rosterCaret = document.createElement("span");
  rosterCaret.className = "swarm-roster-caret";
  rosterCaret.setAttribute("aria-hidden", "true");
  rosterCaret.textContent = "▸";
  const rosterTitle = document.createElement("span");
  rosterTitle.textContent = `Roster (${data.members.length})`;
  rosterLeft.append(rosterCaret, rosterTitle);

  const rosterMeta = document.createElement("span");
  rosterMeta.className = "swarm-roster-summary-meta tabular";
  const rMetaParts = [];
  if (data.workingCount) rMetaParts.push(`${data.workingCount} working`);
  if (data.waitingCount) rMetaParts.push(`${data.waitingCount} waiting`);
  if (!data.workingCount && !data.waitingCount && data.killedCount) rMetaParts.push(`${data.killedCount} ended`);
  rosterMeta.textContent = rMetaParts.join(" · ");
  rosterSum.append(rosterLeft, rosterMeta);
  rosterSection.appendChild(rosterSum);

  const rosterGrid = document.createElement("div");
  rosterGrid.className = "swarm-roster";
  for (const m of data.members) {
    const card = document.createElement("div");
    card.className = `swarm-member-card is-${m.status}`;
    if (st.agentFilter === m.name) card.classList.add("is-filtered");

    const top = document.createElement("div");
    top.className = "swarm-member-top";

    const filterBtn = document.createElement("button");
    filterBtn.type = "button";
    filterBtn.className = "swarm-member-select";
    filterBtn.setAttribute("aria-pressed", String(st.agentFilter === m.name));

    const nameSpan = document.createElement("span");
    nameSpan.className = `swarm-agent-pill ${getSwarmAgentColorClass(m.name, m.role)}`;
    nameSpan.textContent = `@${m.name}`;

    const badge = document.createElement("span");
    badge.className = `swarm-state-badge is-${m.status}`;
    const bDot = document.createElement("span");
    bDot.className = "swarm-state-dot";
    bDot.setAttribute("aria-hidden", "true");
    const bTxt = document.createElement("span");
    bTxt.textContent = m.status === "waiting" && m.wakeMode ? `waiting · ${m.wakeMode}` : m.status;
    badge.append(bDot, bTxt);

    filterBtn.append(nameSpan, badge);
    filterBtn.addEventListener("click", () => {
      st.agentFilter = st.agentFilter === m.name ? "all" : m.name;
      renderSwarmPane();
    });
    top.appendChild(filterBtn);

    if (m.conversationId && m.conversationId !== sid) {
      const jumpBtn = document.createElement("button");
      jumpBtn.type = "button";
      jumpBtn.className = "inspector-action-btn swarm-jump-btn";
      jumpBtn.textContent = "↗";
      jumpBtn.title = `Open ${m.name}'s conversation`;
      jumpBtn.setAttribute("aria-label", `Open ${m.name} transcript`);
      jumpBtn.addEventListener("click", (ev) => {
        ev.stopPropagation?.();
        state.swarmParentMap.set(m.conversationId, sid);
        const matchSess = state.sessions.find((s) => s.sessionId === m.conversationId);
        selectSession(m.conversationId, matchSess ? (matchSess.cwd || "") : "", { animate: true });
      });
      top.appendChild(jumpBtn);
    }

    const meta = document.createElement("div");
    meta.className = "swarm-member-meta tabular";
    const metaParts = [];
    if (m.modelLabel) metaParts.push(m.modelLabel);
    if (m.workspaceMode && m.workspaceMode !== "inherit") metaParts.push(m.workspaceMode);
    metaParts.push(`seq ${m.lastReadSeq}/${data.latestSeq}`);
    metaParts.push(`${m.postCount} ${m.postCount === 1 ? "post" : "posts"}`);
    meta.textContent = metaParts.join(" · ");

    card.append(top, meta);
    rosterGrid.appendChild(card);
  }
  rosterSection.appendChild(rosterGrid);

  // Filter Bar
  const filterBar = document.createElement("div");
  filterBar.className = "swarm-filters";

  const chipRow = document.createElement("div");
  chipRow.className = "swarm-filter-chips";

  const playbackMsgs = st.playbackSeq !== null
    ? data.messages.filter((msg) => msg.seq <= st.playbackSeq)
    : data.messages;

  const allChip = document.createElement("button");
  allChip.type = "button";
  allChip.className = "swarm-filter-chip";
  allChip.textContent = `All (${playbackMsgs.length})`;
  allChip.setAttribute("aria-pressed", String(st.agentFilter === "all" && !st.onlyBriefs));
  allChip.addEventListener("click", () => {
    st.agentFilter = "all";
    st.onlyBriefs = false;
    renderSwarmPane();
  });
  chipRow.appendChild(allChip);

  const briefCount = playbackMsgs.filter((msg) => msg.kind === "brief").length;
  if (briefCount > 0) {
    const briefsChip = document.createElement("button");
    briefsChip.type = "button";
    briefsChip.className = "swarm-filter-chip";
    briefsChip.textContent = `Briefs (${briefCount})`;
    briefsChip.setAttribute("aria-pressed", String(st.onlyBriefs));
    briefsChip.addEventListener("click", () => {
      st.onlyBriefs = !st.onlyBriefs;
      renderSwarmPane();
    });
    chipRow.appendChild(briefsChip);
  }

  for (const m of data.members) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "swarm-filter-chip";
    chip.textContent = `@${m.name} (${m.postCount})`;
    chip.setAttribute("aria-pressed", String(st.agentFilter === m.name));
    chip.addEventListener("click", () => {
      st.agentFilter = st.agentFilter === m.name ? "all" : m.name;
      renderSwarmPane();
    });
    chipRow.appendChild(chip);
  }

  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "ui-input swarm-search-input";
  searchInput.placeholder = "Filter board messages...";
  searchInput.setAttribute("aria-label", "Filter swarm board messages");
  searchInput.value = st.query;

  const feedEl = document.createElement("div");
  feedEl.className = "pane-scroll swarm-feed";
  feedElRef = feedEl;

  const populateFeed = ({ preserveScroll = false } = {}) => {
    const targetScrollTop = preserveScroll ? (feedEl.scrollTop || 0) : prevFeedScrollTop;
    const needle = st.query.trim().toLowerCase();
    const filtered = playbackMsgs.filter((msg) => {
      if (st.onlyBriefs && msg.kind !== "brief") return false;
      if (st.agentFilter !== "all") {
        const matchesAuthor = msg.agent === st.agentFilter;
        const matchesMention = Array.isArray(msg.mentions) && msg.mentions.includes(st.agentFilter);
        if (!matchesAuthor && !matchesMention) return false;
      }
      if (needle) {
        const hay = `${msg.agent} ${msg.text}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    const frag = document.createDocumentFragment();
    let highlightCard = null;
    if (!filtered.length) {
      const none = document.createElement("div");
      none.className = "pane-empty";
      none.textContent = "No matching swarm board messages.";
      frag.appendChild(none);
    } else {
      for (const msg of filtered) {
        const isTarget = st.highlightedSeq !== null && msg.seq === st.highlightedSeq;
        const card = buildSwarmMessageCard(msg, st, { highlighted: isTarget });
        if (isTarget) highlightCard = card;
        frag.appendChild(card);
      }
    }

    feedEl.replaceChildren(frag);
    if (highlightCard) {
      st.highlightedSeq = null;
      highlightCard.scrollIntoView?.({ block: "center" });
    } else if (st.autoScroll && !preserveScroll) {
      feedEl.scrollTop = feedEl.scrollHeight;
    } else if (targetScrollTop !== null) {
      feedEl.scrollTop = targetScrollTop;
    }
  };

  searchInput.addEventListener("input", () => {
    st.query = searchInput.value;
    populateFeed({ preserveScroll: true });
  });

  filterBar.append(chipRow, searchInput);

  pane.appendChild(header);
  if (st.playbackSeq !== null) {
    pane.appendChild(buildSwarmPlaybackBar(snapshot, st, { compact: true }));
  }
  pane.append(rosterSection, filterBar, feedEl);
  inspectorContentEl.replaceChildren(pane);
  if (prevRosterScrollTop > 0) {
    rosterGrid.scrollTop = prevRosterScrollTop;
  }
  populateFeed();

  if (wasSearchFocused && typeof searchInput.focus === "function") {
    searchInput.focus({ preventScroll: true });
    if (typeof searchInput.setSelectionRange === "function" && prevSelStart !== null && prevSelEnd !== null) {
      searchInput.setSelectionRange(prevSelStart, prevSelEnd);
    }
  }
}

function renderWorkspacePanel() {
  if (!INSPECTOR_TAB_ORDER.includes(state.activeInspectorTab)) {
    state.activeInspectorTab = "environment";
  }
  document.querySelectorAll(".inspector-tab[data-inspector-tab]").forEach((btn) => {
    const selected = btn.dataset.inspectorTab === state.activeInspectorTab;
    btn.setAttribute("aria-selected", String(selected));
    if (selected && typeof btn.scrollIntoView === "function") {
      btn.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  });

  if (!inspectorContentEl) return;
  if (state.activeInspectorTab !== "terminal") {
    unmountOtherTerminals(null);
  }
  if (state.activeInspectorTab !== "swarm") {
    stopSwarmPlayback();
  }
  if (state.activeInspectorTab === "changes") {
    renderChangesPane();
    refreshChanges();
  } else if (state.activeInspectorTab === "swarm") {
    renderSwarmPane();
    refreshSwarm();
  } else if (state.activeInspectorTab === "terminal") {
    renderTerminalPane();
  } else if (state.activeInspectorTab === "files") {
    renderFilesPane();
    refreshFileTree();
  } else {
    state.activeInspectorTab = "environment";
    refreshEnvironment();
    renderEnvironmentPane();
  }
}

let activeInspectorTransition = null;

function switchInspectorTab(nextTab, { animate = true } = {}) {
  if (!nextTab) return;
  if (nextTab === state.activeInspectorTab) {
    renderWorkspacePanel();
    return;
  }
  const prevIdx = INSPECTOR_TAB_ORDER.indexOf(state.activeInspectorTab);
  const nextIdx = INSPECTOR_TAB_ORDER.indexOf(nextTab);
  const dir = nextIdx >= prevIdx ? "pane-forward" : "pane-backward";
  state.activeInspectorTab = nextTab;

  const inspectorHidden =
    document.body.classList.contains("inspector-collapsed") || state.inUsage;
  if (!animate || prefersReducedMotion() || inspectorHidden) {
    if (activeInspectorTransition) {
      try {
        activeInspectorTransition.skipTransition?.();
      } catch {}
      activeInspectorTransition = null;
    }
    renderWorkspacePanel();
    return;
  }

  if (supportsTypedViewTransition) {
    if (activeInspectorTransition) {
      try {
        activeInspectorTransition.skipTransition?.();
      } catch {}
      activeInspectorTransition = null;
      renderWorkspacePanel();
      return;
    }
    try {
      const vt = document.startViewTransition({
        update: () => renderWorkspacePanel(),
        types: [dir],
      });
      activeInspectorTransition = vt || null;
      vt?.ready?.catch?.(() => {});
      vt?.updateCallbackDone?.catch?.(() => {});
      vt?.finished
        ?.catch?.(() => {})
        ?.finally?.(() => {
          if (activeInspectorTransition === vt) activeInspectorTransition = null;
        });
      return;
    } catch {
      activeInspectorTransition = null;
      renderWorkspacePanel();
      return;
    }
  }

  renderWorkspacePanel();
  replayAnimClass(
    inspectorContentEl?.firstElementChild,
    dir === "pane-forward" ? "pane-enter-forward" : "pane-enter-backward",
    ["pane-enter-forward", "pane-enter-backward"],
  );
}

document.querySelectorAll(".inspector-tab[data-inspector-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const nextTab = btn.dataset.inspectorTab;
    if (nextTab && nextTab !== state.activeInspectorTab) {
      triggerHaptic("tick");
    }
    switchInspectorTab(nextTab);
  });
});

// Draggable Left Sidebar & Right Workspace Panel Resizers
const SIDEBAR_MIN = 210;
const SIDEBAR_MAX = 420;
const SIDEBAR_DEFAULT = 264;
const SIDEBAR_STORAGE_KEY = "agyremote_sidebar_width";
let currentSidebarWidthPx = SIDEBAR_DEFAULT;

const INSPECTOR_MIN = 300;
const INSPECTOR_DEFAULT = 460;
const INSPECTOR_STORAGE_KEY = "agyremote_inspector_width";
let currentInspectorWidthPx = INSPECTOR_DEFAULT;

function readCssWidthPx(varName, fallback) {
  let raw = "";
  try {
    raw =
      document.documentElement?.style?.getPropertyValue?.(varName) ||
      getComputedStyle?.(document.documentElement)?.getPropertyValue?.(varName) ||
      "";
  } catch {
    raw = "";
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getCurrentSidebarWidthPx() {
  return readCssWidthPx("--sidebar-width", currentSidebarWidthPx || SIDEBAR_DEFAULT);
}

function getCurrentInspectorWidthPx() {
  return readCssWidthPx("--inspector-width", currentInspectorWidthPx || INSPECTOR_DEFAULT);
}

function clampSidebarWidth(px) {
  const inspectorOpen =
    !document.body.classList.contains("inspector-collapsed") &&
    !state.inUsage &&
    window.innerWidth > 1060;
  const inspectorW = inspectorOpen ? getCurrentInspectorWidthPx() : 0;
  const maxByViewport = Math.max(SIDEBAR_MIN, window.innerWidth - inspectorW - 320);
  const maxW = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, maxByViewport));
  return Math.round(Math.max(SIDEBAR_MIN, Math.min(px, maxW)));
}

function clampInspectorWidth(px) {
  const sidebarOpen = !document.body.classList.contains("sidebar-collapsed") && window.innerWidth > 780;
  const sidebarW = sidebarOpen ? getCurrentSidebarWidthPx() : 0;
  const maxW = Math.max(INSPECTOR_MIN, Math.min(880, window.innerWidth - sidebarW - 300));
  return Math.round(Math.max(INSPECTOR_MIN, Math.min(px, maxW)));
}

function applySidebarWidth(px, persist = false) {
  const clamped = clampSidebarWidth(px);
  currentSidebarWidthPx = clamped;
  document.documentElement.style.setProperty("--sidebar-width", `${clamped}px`);
  if (persist) {
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(clamped));
    } catch {}
  }
  if (!document.body.classList.contains("inspector-collapsed") && window.innerWidth > 1060) {
    const inspClamped = clampInspectorWidth(getCurrentInspectorWidthPx());
    if (inspClamped !== getCurrentInspectorWidthPx()) {
      currentInspectorWidthPx = inspClamped;
      document.documentElement.style.setProperty("--inspector-width", `${inspClamped}px`);
    }
  }
  return clamped;
}

function applyInspectorWidth(px, persist = false) {
  const clamped = clampInspectorWidth(px);
  currentInspectorWidthPx = clamped;
  document.documentElement.style.setProperty("--inspector-width", `${clamped}px`);
  if (persist) {
    try {
      localStorage.setItem(INSPECTOR_STORAGE_KEY, String(clamped));
    } catch {}
  }
  return clamped;
}

function attachPaneResizer({
  elementId,
  bodyResizeClass,
  storageKey,
  minPx,
  defaultPx,
  getWidthFromPointer,
  deltaSign,
  applyWidth,
  getCurrentWidth,
  resetLabel,
}) {
  const resizer = document.getElementById(elementId);
  if (!resizer) return;

  let savedWidth = defaultPx;
  try {
    const raw = Number(localStorage.getItem(storageKey));
    if (Number.isFinite(raw) && raw >= minPx) savedWidth = raw;
  } catch {}
  applyWidth(savedWidth, false);

  let activePointerId = null;
  let activePointerType = "mouse";
  let startWidth = savedWidth;
  let lastWidth = savedWidth;
  let lastHandledMoveEvent = null;

  const detachGlobalListeners = () => {
    window.removeEventListener?.("pointermove", onPointerMove, true);
    window.removeEventListener?.("pointerup", onPointerEnd, true);
    window.removeEventListener?.("pointercancel", onPointerEnd, true);
    window.removeEventListener?.("mouseup", onMouseUpFallback, true);
    window.removeEventListener?.("contextmenu", onForcedEnd, true);
    window.removeEventListener?.("keydown", onKeyDownWhileResizing, true);
    window.removeEventListener?.("blur", onForcedEnd);
    document.removeEventListener?.("visibilitychange", onVisibilityChange);
  };

  const attachGlobalListeners = () => {
    detachGlobalListeners();
    window.addEventListener?.("pointermove", onPointerMove, true);
    window.addEventListener?.("pointerup", onPointerEnd, true);
    window.addEventListener?.("pointercancel", onPointerEnd, true);
    window.addEventListener?.("mouseup", onMouseUpFallback, true);
    window.addEventListener?.("contextmenu", onForcedEnd, true);
    window.addEventListener?.("keydown", onKeyDownWhileResizing, true);
    window.addEventListener?.("blur", onForcedEnd);
    document.addEventListener?.("visibilitychange", onVisibilityChange);
  };

  const finishResize = (e = null, { force = false, revert = false } = {}) => {
    if (activePointerId === null) return;
    if (!force && e && typeof e.pointerId === "number" && e.pointerId !== activePointerId) {
      return;
    }
    const pointerId = activePointerId;
    activePointerId = null;
    lastHandledMoveEvent = null;
    detachGlobalListeners();
    try {
      if (resizer.hasPointerCapture?.(pointerId)) {
        resizer.releasePointerCapture?.(pointerId);
      }
    } catch {}
    document.body.classList.remove("is-resizing", bodyResizeClass);
    const targetWidth = revert ? startWidth : lastWidth;
    lastWidth = applyWidth(targetWidth, true);
  };

  const onPointerMove = (e) => {
    if (activePointerId === null) return;
    if (e && e === lastHandledMoveEvent) return;
    lastHandledMoveEvent = e || null;
    if (typeof e?.pointerId === "number" && e.pointerId !== activePointerId) return;
    const pType = e?.pointerType || activePointerType;
    if (pType !== "touch" && typeof e?.buttons === "number" && (e.buttons & 1) === 0) {
      finishResize(e, { force: true });
      return;
    }
    lastWidth = applyWidth(getWidthFromPointer(e), false);
  };

  const onPointerEnd = (e) => {
    finishResize(e);
  };

  const onForcedEnd = (e) => {
    finishResize(e, { force: true });
  };

  const onMouseUpFallback = (e) => {
    if (activePointerId === null || activePointerType === "touch") return;
    if (typeof e?.button === "number" && e.button !== 0 && typeof e?.buttons === "number" && (e.buttons & 1) !== 0) {
      return;
    }
    finishResize(e, { force: true });
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      finishResize(null, { force: true });
    }
  };

  const onKeyDownWhileResizing = (e) => {
    if (e?.key !== "Escape") return;
    e.preventDefault?.();
    e.stopPropagation?.();
    finishResize(null, { force: true, revert: true });
  };

  resizer.addEventListener("dragstart", (e) => {
    e?.preventDefault?.();
  });

  resizer.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.ctrlKey) return;
    e.preventDefault?.();
    if (activePointerId !== null) {
      finishResize(null, { force: true });
    }
    startWidth = getCurrentWidth();
    activePointerId = typeof e.pointerId === "number" ? e.pointerId : 0;
    activePointerType = e.pointerType || "mouse";
    lastHandledMoveEvent = null;
    document.body.classList.add("is-resizing", bodyResizeClass);
    attachGlobalListeners();
    try {
      resizer.setPointerCapture?.(activePointerId);
    } catch {}
    lastWidth = applyWidth(getWidthFromPointer(e), false);
  });

  resizer.addEventListener("pointermove", onPointerMove);
  resizer.addEventListener("pointerup", onPointerEnd);
  resizer.addEventListener("pointercancel", onPointerEnd);
  resizer.addEventListener("lostpointercapture", onPointerEnd);

  resizer.addEventListener("dblclick", () => {
    lastWidth = applyWidth(defaultPx, true);
    showToast(`${resetLabel} reset to ${defaultPx}px`);
  });

  resizer.addEventListener("keydown", (e) => {
    const current = getCurrentWidth();
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      lastWidth = applyWidth(current - 24 * deltaSign, true);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      lastWidth = applyWidth(current + 24 * deltaSign, true);
    } else if (e.key === "Home") {
      e.preventDefault();
      lastWidth = applyWidth(defaultPx, true);
    }
  });

  window.addEventListener("resize", () => {
    applyWidth(getCurrentWidth(), false);
  });
}

function setupSidebarResize() {
  attachPaneResizer({
    elementId: "sidebar-resizer",
    bodyResizeClass: "is-resizing-sidebar",
    storageKey: SIDEBAR_STORAGE_KEY,
    minPx: SIDEBAR_MIN,
    defaultPx: SIDEBAR_DEFAULT,
    getWidthFromPointer: (e) => e.clientX,
    deltaSign: 1,
    applyWidth: applySidebarWidth,
    getCurrentWidth: getCurrentSidebarWidthPx,
    resetLabel: "Conversations sidebar",
  });
}

function setupInspectorResize() {
  attachPaneResizer({
    elementId: "inspector-resizer",
    bodyResizeClass: "is-resizing-inspector",
    storageKey: INSPECTOR_STORAGE_KEY,
    minPx: INSPECTOR_MIN,
    defaultPx: INSPECTOR_DEFAULT,
    getWidthFromPointer: (e) => window.innerWidth - e.clientX,
    deltaSign: -1,
    applyWidth: applyInspectorWidth,
    getCurrentWidth: getCurrentInspectorWidthPx,
    resetLabel: "Workspace panel",
  });
}

// Attachments & Dialogs
const MAX_ATTACH_FILE_BYTES = 6 * 1024 * 1024;
const RASTER_IMAGE_MIME_RE = /^image\/(?:png|jpeg|webp|gif)$/i;
const RASTER_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i;
const TEXT_FILE_EXT_RE =
  /\.(?:log|txt|md|markdown|json|jsonl|ndjson|csv|tsv|xml|yaml|yml|toml|ini|conf|cfg|env|properties|sh|bash|zsh|fish|ps1|bat|cmd|py|rb|js|mjs|cjs|ts|tsx|jsx|java|kt|kts|go|rs|c|cc|cpp|h|hpp|cs|swift|php|html|htm|css|scss|less|sql|graphql|proto|diff|patch|svg|dockerfile|makefile|gitignore)$/i;

function formatAttachmentSize(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n >= 100 * 1024 ? 0 : 1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function inferAttachmentMimeType(name, rawType) {
  const cleanType = String(rawType || "").trim().toLowerCase();
  if (cleanType && cleanType !== "application/octet-stream") return cleanType;
  const lower = String(name || "").toLowerCase();
  const extMatch = /\.([a-z0-9]+)$/.exec(lower);
  const ext = extMatch ? extMatch[1] : "";
  const map = {
    log: "text/plain",
    txt: "text/plain",
    md: "text/markdown",
    markdown: "text/markdown",
    json: "application/json",
    jsonl: "application/x-ndjson",
    ndjson: "application/x-ndjson",
    csv: "text/csv",
    tsv: "text/tab-separated-values",
    xml: "application/xml",
    yaml: "text/yaml",
    yml: "text/yaml",
    html: "text/html",
    htm: "text/html",
    css: "text/css",
    js: "application/javascript",
    mjs: "application/javascript",
    ts: "text/plain",
    py: "text/x-python",
    sh: "text/x-shellscript",
    sql: "application/sql",
    svg: "image/svg+xml",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    pdf: "application/pdf",
    zip: "application/zip",
    gz: "application/gzip",
  };
  if (map[ext]) return map[ext];
  if (TEXT_FILE_EXT_RE.test(lower)) return "text/plain";
  return cleanType || "application/octet-stream";
}

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (!arr.length) return "";
  const chunks = [];
  const chunkSize = 0x8000;
  for (let i = 0; i < arr.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...arr.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(""));
}

function decodeTextAttachmentBytes(bytes, name, rawType) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  const scanLen = Math.min(arr.length, 65536);
  for (let i = 0; i < scanLen; i++) {
    if (arr[i] === 0) return null;
  }
  if (typeof TextDecoder !== "function") return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(arr);
  } catch {
    if (TEXT_FILE_EXT_RE.test(String(name || "")) || String(rawType || "").startsWith("text/")) {
      return new TextDecoder("utf-8", { fatal: false }).decode(arr);
    }
    return null;
  }
}

function readAttachmentArrayBuffer(file) {
  if (typeof file?.arrayBuffer === "function") {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    if (typeof FileReader !== "function") {
      reject(new Error("FileReader unavailable"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Failed to read file"));
    reader.readAsArrayBuffer(file);
  });
}

function renderAttachmentChips() {
  const hasAny = state.attachments.length > 0 || state.pendingExtraDirs.length > 0;
  if (!hasAny) {
    attachmentChipsEl.hidden = true;
    attachmentChipsEl.replaceChildren();
    syncSendButtonState();
    return;
  }
  attachmentChipsEl.hidden = false;
  const frag = document.createDocumentFragment();

  for (const att of state.attachments) {
    const chip = document.createElement("span");
    chip.className = "chip";
    const sizeText = att.size > 0 ? formatAttachmentSize(att.size) : "";
    if (att.name) chip.title = sizeText ? `${att.name} (${sizeText})` : att.name;
    if (att.kind === "image" && att.previewUrl) {
      const thumb = document.createElement("img");
      thumb.className = "chip-thumb";
      thumb.src = att.previewUrl;
      thumb.alt = "";
      chip.appendChild(thumb);
    } else {
      const fileIcon = createSvgEl("svg", {
        class: "chip-icon",
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      });
      fileIcon.appendChild(
        createSvgEl("path", { d: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" }),
      );
      fileIcon.appendChild(createSvgEl("path", { d: "M14 2v4a2 2 0 0 0 2 2h4" }));
      chip.appendChild(fileIcon);
    }
    const name = document.createElement("span");
    name.textContent = att.name;
    chip.appendChild(name);
    if (sizeText) {
      const meta = document.createElement("span");
      meta.className = "chip-meta";
      meta.textContent = sizeText;
      chip.appendChild(meta);
    }
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "chip-remove";
    rm.setAttribute("aria-label", `Remove ${att.name}`);
    rm.textContent = "×";
    rm.addEventListener("click", () => {
      state.attachments = state.attachments.filter((x) => x !== att);
      renderAttachmentChips();
      saveComposerDraftForKey(getCurrentComposerDraftKey());
    });
    chip.appendChild(rm);
    frag.appendChild(chip);
  }

  for (const dir of state.pendingExtraDirs) {
    const chip = document.createElement("span");
    chip.className = "chip";
    const name = document.createElement("span");
    name.textContent = `+dir: ${contractPath(dir)}`;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "chip-remove";
    rm.setAttribute("aria-label", `Remove ${dir}`);
    rm.textContent = "×";
    rm.addEventListener("click", () => {
      state.pendingExtraDirs = state.pendingExtraDirs.filter((d) => d !== dir);
      renderAttachmentChips();
    });
    chip.append(name, rm);
    frag.appendChild(chip);
  }

  attachmentChipsEl.replaceChildren(frag);
  syncSendButtonState();
}

function extractFilesFromDataTransfer(dt) {
  const files = [];
  if (!dt) return files;
  if (dt.items?.length) {
    for (const item of dt.items) {
      if (item.kind === "file") {
        const f = item.getAsFile?.();
        if (f) files.push(f);
      }
    }
  }
  if (!files.length && dt.files?.length) {
    for (const f of dt.files) {
      if (f) files.push(f);
    }
  }
  return files;
}

const extractImageFilesFromDataTransfer = extractFilesFromDataTransfer;

function nextAttachedFileName(file, isRasterImage = false) {
  const rawName = String(file?.name || "").trim();
  const extMap = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
  };
  const fallbackExt = extMap[file?.type] || (isRasterImage ? "png" : "");
  const hasDup = (candidate) => state.attachments.some((a) => a.name === candidate);

  if (!rawName || (isRasterImage && rawName === "image.png" && hasDup(rawName))) {
    let idx = 1;
    const prefix = isRasterImage ? "pasted-image-" : "pasted-file-";
    const suffix = fallbackExt ? `.${fallbackExt}` : "";
    while (hasDup(`${prefix}${idx}${suffix}`)) idx += 1;
    return `${prefix}${idx}${suffix}`;
  }

  if (hasDup(rawName)) {
    const dot = rawName.lastIndexOf(".");
    const stem = dot > 0 ? rawName.slice(0, dot) : rawName;
    const ext = dot > 0 ? rawName.slice(dot) : "";
    let idx = 2;
    while (hasDup(`${stem} (${idx})${ext}`)) idx += 1;
    return `${stem} (${idx})${ext}`;
  }

  return rawName;
}

async function attachLocalFile(file) {
  if (!file) return null;
  if (Number(file.size) > MAX_ATTACH_FILE_BYTES) {
    showToast("File must be under 6 MB");
    return null;
  }
  const isRasterImage =
    RASTER_IMAGE_MIME_RE.test(String(file.type || "")) ||
    RASTER_IMAGE_EXT_RE.test(String(file.name || ""));
  const attName = nextAttachedFileName(file, isRasterImage);
  const mime = inferAttachmentMimeType(attName, file.type);

  if (isRasterImage) {
    if (typeof FileReader === "function") {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || "");
          const comma = result.indexOf(",");
          const base64 = comma >= 0 ? result.slice(comma + 1) : result;
          const entry = {
            kind: "image",
            name: attName,
            mimeType: mime || "image/png",
            size: Number(file.size) || 0,
            data: base64,
            previewUrl: result,
          };
          state.attachments.push(entry);
          renderAttachmentChips();
          saveComposerDraftForKey(getCurrentComposerDraftKey());
          resolve(entry);
        };
        reader.onerror = () => {
          showToast(`Failed to read ${attName}`);
          resolve(null);
        };
        reader.readAsDataURL(file);
      });
    }
    const ab = await readAttachmentArrayBuffer(file);
    const base64 = bytesToBase64(new Uint8Array(ab));
    const dataUrl = `data:${mime || "image/png"};base64,${base64}`;
    const entry = {
      kind: "image",
      name: attName,
      mimeType: mime || "image/png",
      size: Number(file.size) || ab.byteLength,
      data: base64,
      previewUrl: dataUrl,
    };
    state.attachments.push(entry);
    renderAttachmentChips();
    saveComposerDraftForKey(getCurrentComposerDraftKey());
    return entry;
  }

  try {
    const ab = await readAttachmentArrayBuffer(file);
    const bytes = new Uint8Array(ab);
    const decodedText = decodeTextAttachmentBytes(bytes, attName, mime);
    const entry =
      decodedText !== null
        ? {
            kind: "file",
            name: attName,
            mimeType: mime === "application/octet-stream" ? "text/plain" : mime,
            size: bytes.byteLength,
            text: decodedText,
          }
        : {
            kind: "file",
            name: attName,
            mimeType: mime,
            size: bytes.byteLength,
            data: bytesToBase64(bytes),
          };
    state.attachments.push(entry);
    renderAttachmentChips();
    saveComposerDraftForKey(getCurrentComposerDraftKey());
    return entry;
  } catch (err) {
    showToast(err?.message || `Failed to read ${attName}`);
    return null;
  }
}

const attachImageFile = attachLocalFile;

attachImageInputEl?.addEventListener("change", () => {
  const files = [...(attachImageInputEl.files || [])];
  attachImageInputEl.value = "";
  for (const file of files) {
    void attachLocalFile(file);
  }
});

async function openFilePickerDialog() {
  const dlg = document.getElementById("file-picker-dialog");
  const searchEl = document.getElementById("file-picker-search");
  const listEl = document.getElementById("file-picker-list");
  if (!dlg || !listEl) return;

  const nodeId = getActiveNodeId();
  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  const cachedTree = state.treeCache.get(treeCacheKey(nodeId, cwd));
  if (!cachedTree || cachedTree.sessionId !== sid) {
    await refreshFileTree();
  }
  const flatFiles = [];
  const collect = (nodes) => {
    for (const n of nodes || []) {
      if (n.type === "file") flatFiles.push(n);
      else if (n.type === "folder" && Array.isArray(n.children)) collect(n.children);
    }
  };
  collect(state.treeCache.get(treeCacheKey(nodeId, cwd))?.nodes || []);

  const renderList = () => {
    const q = (searchEl?.value || "").trim().toLowerCase();
    const matches = flatFiles.filter((f) => !q || f.path.toLowerCase().includes(q)).slice(0, 60);
    const frag = document.createDocumentFragment();
    for (const f of matches) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dialog-list-btn";
      btn.textContent = f.path;
      btn.addEventListener("click", async () => {
        try {
          const data = await loadWorkspaceFile(f.path, f.source || "workspace");
          if (data.binary) {
            showToast("Cannot attach binary file as text");
            return;
          }
          const sep = getNodeDefaults(nodeId).pathSep || "/";
          const relPath = sep === "\\" ? f.path.replaceAll("/", "\\") : f.path;
          const cleanCwd =
            sep === "\\" ? cwd.replace(/[\\/]+$/, "") : cwd.replace(/\/+$/, "");
          const joinedPath =
            f.source === "artifacts" || !cleanCwd
              ? relPath
              : `${cleanCwd}${sep}${relPath.replace(/^[\\/]+/, "")}`;
          state.attachments.push({
            kind: "file",
            name: f.path,
            path: joinedPath,
            mimeType: "text/plain",
            text: data.content || "",
          });
          renderAttachmentChips();
          saveComposerDraftForKey(getCurrentComposerDraftKey());
          dlg.close();
        } catch (err) {
          showToast(err.message);
        }
      });
      frag.appendChild(btn);
    }
    if (!matches.length) {
      const div = document.createElement("div");
      div.className = "pane-empty";
      div.textContent = flatFiles.length
        ? "No matching files loaded in workspace tree"
        : "No workspace folder or artifacts in this chat";
      frag.appendChild(div);
    }
    listEl.replaceChildren(frag);
  };

  if (searchEl) {
    searchEl.value = "";
    searchEl.oninput = renderList;
  }
  renderList();
  dlg.showModal();
  searchEl?.focus();
}

function openFolderDialog() {
  const dlg = document.getElementById("folder-dialog");
  const inp = document.getElementById("folder-dialog-input");
  const form = document.getElementById("folder-dialog-form");
  if (!dlg || !inp || !form) return;
  const defs = getNodeDefaults(getActiveNodeId());
  inp.placeholder = defs.pathSep === "\\" ? "C:\\Users\\user\\Projects\\repo" : "~/Projects/repo";
  inp.value = "";
  form.onsubmit = (e) => {
    e.preventDefault();
    const val = inp.value.trim();
    if (val && !state.pendingExtraDirs.includes(val)) {
      state.pendingExtraDirs.push(val);
      renderAttachmentChips();
      showToast("Folder queued for next new chat");
    }
    dlg.close();
  };
  dlg.showModal();
  inp.focus();
}

function parseInitialFolderInput(initialPath, defaultParent = "~/Projects") {
  const raw = String(initialPath || "").trim().replace(/[/\\]+$/, "");
  if (!raw) return { parentDir: defaultParent, name: "" };
  const idx = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\"));
  if (idx >= 0) {
    return {
      parentDir: raw.slice(0, idx) || raw.slice(0, 1) || defaultParent,
      name: raw.slice(idx + 1),
    };
  }
  return { parentDir: defaultParent, name: raw };
}

function getSelectedCreateFolderNodeId() {
  const fieldEl = document.getElementById("create-folder-device-field");
  const sel = document.getElementById("create-folder-device");
  if (!fieldEl || fieldEl.hidden || !sel || !sel.value) return "local";
  return sel.value;
}

function syncCreateFolderPreview({ preserveError = false } = {}) {
  const parentInp = document.getElementById("create-folder-parent");
  const nameInp = document.getElementById("create-folder-name");
  const startChatEl = document.getElementById("create-folder-start-chat");
  const previewEl = document.getElementById("create-folder-preview");
  const errEl = document.getElementById("create-folder-error");
  const submitBtn = document.getElementById("create-folder-submit");
  const defs = getNodeDefaults(getSelectedCreateFolderNodeId());
  const sep = defs.pathSep || "/";
  const cleanParent = (parentInp?.value || "").trim().replace(/[/\\]+$/, "") || defs.defaultParentDir || "~/Projects";
  const cleanName = (nameInp?.value || "").trim();
  if (previewEl) {
    previewEl.textContent = `Path: ${cleanParent}${sep}${cleanName || "<folder-name>"}`;
  }
  if (errEl && !preserveError) {
    errEl.textContent = "";
    errEl.hidden = true;
  }
  if (submitBtn && !state.creatingWorkspaceFolder) {
    const startChat = startChatEl?.checked !== false;
    if (state.addProjectMode === "existing") {
      submitBtn.textContent = startChat ? "Add & start chat" : "Add project";
    } else {
      submitBtn.textContent = startChat ? "Create & start chat" : "Create folder";
    }
  }
}

let fsBrowseSeq = 0;

async function loadFsBrowse(rawPath = "", nodeId = "local") {
  const listEl = document.getElementById("fs-browse-list");
  const curEl = document.getElementById("fs-browse-current");
  const upBtn = document.getElementById("btn-fs-browse-up");
  const existingPathEl = document.getElementById("add-project-existing-path");
  if (!listEl) return;

  const seq = ++fsBrowseSeq;
  listEl.replaceChildren(
    (() => {
      const p = document.createElement("div");
      p.className = "setting-desc fs-browse-empty";
      p.textContent = "Loading folders...";
      return p;
    })(),
  );

  try {
    const q = rawPath ? `?path=${encodeURIComponent(rawPath)}` : "";
    const res = await apiFetch(appendNodeIdQuery(`/api/fs/browse${q}`, nodeId));
    if (seq !== fsBrowseSeq) return;

    const dirs = Array.isArray(res?.dirs) ? res.dirs : null;
    if (!dirs) {
      const msg = document.createElement("div");
      msg.className = "setting-desc fs-browse-empty";
      msg.textContent = "Folder browser unavailable — paste a folder path above.";
      listEl.replaceChildren(msg);
      if (upBtn) upBtn.disabled = true;
      return;
    }

    state.fsBrowsePath = res.path || rawPath || "~";
    state.fsBrowseParent = res.parentPath ?? null;
    if (curEl) curEl.textContent = res.displayPath || res.path || "~";
    if (upBtn) upBtn.disabled = !state.fsBrowseParent;
    if (existingPathEl && rawPath) {
      existingPathEl.value = res.displayPath || res.path || "";
    }

    if (!dirs.length) {
      const empty = document.createElement("div");
      empty.className = "setting-desc fs-browse-empty";
      empty.textContent = "No subdirectories inside this folder.";
      listEl.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const d of dirs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fs-browse-row";
      btn.setAttribute("role", "option");

      const nameSpan = document.createElement("span");
      nameSpan.className = "fs-browse-name truncate";
      nameSpan.textContent = d.name || "";
      btn.appendChild(nameSpan);

      if (d.hasGit) {
        const gitTag = document.createElement("span");
        gitTag.className = "fs-browse-git-tag";
        gitTag.textContent = "git";
        btn.appendChild(gitTag);
      }

      btn.addEventListener("click", () => {
        if (existingPathEl) {
          existingPathEl.value = d.displayPath || d.path || "";
        }
        void loadFsBrowse(d.path, getSelectedCreateFolderNodeId());
      });
      frag.appendChild(btn);
    }
    listEl.replaceChildren(frag);
  } catch (err) {
    if (seq !== fsBrowseSeq) return;
    if (upBtn) upBtn.disabled = true;
    const msg = document.createElement("div");
    msg.className = "setting-desc fs-browse-empty";
    msg.textContent =
      isMissingRoute404(err)
        ? "Restart agyremote.service to browse folders (or switch to Create new folder)."
        : err?.message || "Could not list subdirectories";
    listEl.replaceChildren(msg);
  }
}

function setAddProjectMode(mode, { loadBrowser = true } = {}) {
  const nextMode = mode === "create" ? "create" : "existing";
  state.addProjectMode = nextMode;
  const existingBtn = document.getElementById("add-project-mode-existing");
  const createBtn = document.getElementById("add-project-mode-create");
  const existingPanel = document.getElementById("add-project-existing-panel");
  const createPanel = document.getElementById("add-project-create-panel");
  const errEl = document.getElementById("create-folder-error");

  if (existingBtn) existingBtn.setAttribute("aria-checked", String(nextMode === "existing"));
  if (createBtn) createBtn.setAttribute("aria-checked", String(nextMode === "create"));
  if (existingPanel) existingPanel.hidden = nextMode !== "existing";
  if (createPanel) createPanel.hidden = nextMode !== "create";
  if (errEl) {
    errEl.textContent = "";
    errEl.hidden = true;
  }
  syncCreateFolderPreview();
  if (nextMode === "existing" && loadBrowser) {
    void loadFsBrowse("", getSelectedCreateFolderNodeId());
  }
}

function openCreateFolderDialog({ initialPath = "", parentDir = "", name = "", nodeId = null, mode = null } = {}) {
  const dlg = document.getElementById("create-folder-dialog");
  const deviceFieldEl = document.getElementById("create-folder-device-field");
  const deviceSel = document.getElementById("create-folder-device");
  const parentInp = document.getElementById("create-folder-parent");
  const nameInp = document.getElementById("create-folder-name");
  const existingPathEl = document.getElementById("add-project-existing-path");
  const existingNameEl = document.getElementById("add-project-existing-name");
  const initGitEl = document.getElementById("create-folder-init-git");
  const startChatEl = document.getElementById("create-folder-start-chat");
  const errEl = document.getElementById("create-folder-error");
  const submitBtn = document.getElementById("create-folder-submit");
  if (!dlg || !parentInp || !nameInp) return;

  const nodes = Array.isArray(state.nodes) ? state.nodes : [];
  let chosenNodeId = "local";
  if (nodes.length > 0 && deviceFieldEl && deviceSel) {
    deviceFieldEl.hidden = false;
    const optsFrag = document.createDocumentFragment();
    const localOpt = document.createElement("option");
    localOpt.value = "local";
    localOpt.textContent = getLocalNodeLabel();
    optsFrag.appendChild(localOpt);
    for (const n of nodes) {
      const opt = document.createElement("option");
      opt.value = n.id;
      opt.disabled = !n.online;
      opt.textContent = n.online ? (n.label || n.id) : `${n.label || n.id} (offline)`;
      optsFrag.appendChild(opt);
    }
    deviceSel.replaceChildren(optsFrag);
    const candidates = [
      nodeId,
      state.draftNewChat ? state.draftDeviceFilter : null,
      getActiveNodeId(),
      "local",
    ];
    for (const cand of candidates) {
      if (!cand || cand === "all") continue;
      if (cand === "local" || (nodes.some((n) => n.id === cand) && isNodeOnline(cand))) {
        chosenNodeId = cand;
        break;
      }
    }
    deviceSel.value = chosenNodeId;
  } else {
    if (deviceFieldEl) deviceFieldEl.hidden = true;
    if (deviceSel) deviceSel.value = "local";
  }

  const defs = getNodeDefaults(chosenNodeId);
  if (deviceSel) {
    deviceSel.dataset.prevDefaultParent = defs.defaultParentDir || "~/Projects";
  }
  updateParentDirDatalist(chosenNodeId);
  const parsed = parseInitialFolderInput(initialPath, defs.defaultParentDir || "~/Projects");
  parentInp.value = parentDir || parsed.parentDir || defs.defaultParentDir || "~/Projects";
  parentInp.placeholder = defs.defaultParentDir || "~/Projects";
  nameInp.value = name || parsed.name || "";
  if (existingPathEl) existingPathEl.value = initialPath || "";
  if (existingNameEl) existingNameEl.value = "";
  if (initGitEl) initGitEl.checked = false;
  if (startChatEl) startChatEl.checked = true;
  if (errEl) {
    errEl.textContent = "";
    errEl.hidden = true;
  }
  if (submitBtn) submitBtn.disabled = false;

  const startMode = mode === "create" || (!mode && (parentDir || name)) ? "create" : "existing";
  state.fsBrowsePath = "~";
  state.fsBrowseParent = null;
  setAddProjectMode(startMode, { loadBrowser: startMode === "existing" });
  dlg.showModal?.();
  if (startMode === "existing" && existingPathEl) {
    existingPathEl.focus?.();
  } else {
    nameInp.focus?.();
  }
}

(() => {
  const dlg = document.getElementById("create-folder-dialog");
  const form = document.getElementById("create-folder-form");
  const modeExistingBtn = document.getElementById("add-project-mode-existing");
  const modeCreateBtn = document.getElementById("add-project-mode-create");
  const existingPathEl = document.getElementById("add-project-existing-path");
  const existingNameEl = document.getElementById("add-project-existing-name");
  const upBtn = document.getElementById("btn-fs-browse-up");
  const deviceSel = document.getElementById("create-folder-device");
  const parentInp = document.getElementById("create-folder-parent");
  const nameInp = document.getElementById("create-folder-name");
  const initGitEl = document.getElementById("create-folder-init-git");
  const startChatEl = document.getElementById("create-folder-start-chat");
  const errEl = document.getElementById("create-folder-error");
  const submitBtn = document.getElementById("create-folder-submit");

  modeExistingBtn?.addEventListener("click", () => setAddProjectMode("existing"));
  modeCreateBtn?.addEventListener("click", () => setAddProjectMode("create"));
  upBtn?.addEventListener("click", () => {
    if (state.fsBrowseParent) {
      void loadFsBrowse(state.fsBrowseParent, getSelectedCreateFolderNodeId());
    }
  });

  deviceSel?.addEventListener("change", () => {
    const nextNodeId = getSelectedCreateFolderNodeId();
    const nextDefs = getNodeDefaults(nextNodeId);
    const nextDefParent = nextDefs.defaultParentDir || "~/Projects";
    const prevDefParent = deviceSel.dataset.prevDefaultParent || "~/Projects";
    if (parentInp && (!parentInp.value.trim() || parentInp.value.trim() === prevDefParent)) {
      parentInp.value = nextDefParent;
    }
    if (parentInp) parentInp.placeholder = nextDefParent;
    deviceSel.dataset.prevDefaultParent = nextDefParent;
    updateParentDirDatalist(nextNodeId);
    syncCreateFolderPreview();
    if (state.addProjectMode === "existing") {
      if (existingPathEl) existingPathEl.value = "";
      void loadFsBrowse("", nextNodeId);
    }
  });

  parentInp?.addEventListener("input", syncCreateFolderPreview);
  nameInp?.addEventListener("input", syncCreateFolderPreview);
  startChatEl?.addEventListener("change", syncCreateFolderPreview);

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.creatingWorkspaceFolder) return;

    const targetNodeId = getSelectedCreateFolderNodeId();
    const defs = getNodeDefaults(targetNodeId);
    const startChat = startChatEl ? Boolean(startChatEl.checked) : true;
    const isExistingMode = state.addProjectMode === "existing";

    if (targetNodeId !== "local" && !isNodeOnline(targetNodeId)) {
      if (errEl) {
        errEl.textContent = `${getNodeLabel(targetNodeId)} is offline`;
        errEl.hidden = false;
      }
      return;
    }

    if (isExistingMode) {
      const folderPath = (existingPathEl?.value || "").trim() || state.fsBrowsePath || "";
      const customName = (existingNameEl?.value || "").trim();
      if (!folderPath) {
        if (errEl) {
          errEl.textContent = "Choose or enter a project folder path";
          errEl.hidden = false;
        }
        existingPathEl?.focus?.();
        return;
      }
      state.creatingWorkspaceFolder = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Adding...";
      }
      if (errEl) {
        errEl.textContent = "";
        errEl.hidden = true;
      }
      try {
        const res = await apiFetch("/api/projects", {
          method: "POST",
          body: {
            mode: "existing",
            path: folderPath,
            ...(customName ? { name: customName } : {}),
            ...(targetNodeId !== "local" ? { nodeId: targetNodeId } : {}),
          },
        });
        const regProj = res?.project;
        const resolvedPath = res?.workspacePath || regProj?.primaryCwd || regProj?.workspacePaths?.[0] || folderPath;
        await refreshRemoteInventoryState();
        if (regProj && !(state.projects || []).some((p) => p?.id === regProj.id)) {
          state.projects = [
            ...(state.projects || []),
            {
              id: regProj.id,
              key: targetNodeId === "local" ? regProj.id : `node:${targetNodeId}:${regProj.id}`,
              name: regProj.name,
              cwd: resolvedPath,
              nodeId: targetNodeId,
              nodeLabel: getNodeLabel(targetNodeId),
              nodeOnline: true,
              cwdExists: true,
              isTemp: false,
              workspacePaths: regProj.workspacePaths || [resolvedPath],
              count: 0,
            },
          ];
          renderWorkspaceFilterMenu();
        }
        dlg?.close?.();
        showToast(`Added project "${regProj?.name || customName || uriBaseLabel(resolvedPath)}"`);
        if (startChat && resolvedPath) {
          if (window.innerWidth <= 780) {
            document.body.classList.add("sidebar-collapsed");
            updateBackdrop();
          }
          if (state.draftNewChat) {
            await startDraftChatInProject({
              id: regProj?.id || "",
              key: regProj?.id || `ws:${resolvedPath}`,
              projectId: regProj?.id || "",
              name: regProj?.name || uriBaseLabel(resolvedPath),
              cwd: resolvedPath,
              nodeId: targetNodeId,
              nodeLabel: getNodeLabel(targetNodeId),
              nodeOnline: true,
              workspacePaths: [resolvedPath],
            });
          } else {
            await createAndOpenNewChat(resolvedPath, [], {
              nodeId: targetNodeId,
              projectId: regProj?.id || "",
            });
          }
        } else if (state.draftNewChat) {
          reconcileDraftProjectState();
          syncComposerControls();
          renderMessages({ preserveScroll: false });
        }
      } catch (err) {
        if (errEl) {
          errEl.textContent =
            isMissingRoute404(err)
              ? "Restart agyremote.service to enable adding existing folders (or use Create new folder)."
              : err?.message || "Failed to add project";
          errEl.hidden = false;
        }
      } finally {
        state.creatingWorkspaceFolder = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          syncCreateFolderPreview({ preserveError: true });
        }
      }
      return;
    }

    const parentDir = (parentInp?.value || "").trim() || defs.defaultParentDir || "~/Projects";
    const cleanName = (nameInp?.value || "").trim();
    const initGit = Boolean(initGitEl?.checked);

    let validationErr = "";
    if (!cleanName) {
      validationErr = "Folder name is required";
    } else if (cleanName === "." || cleanName === "..") {
      validationErr = "Invalid folder name";
    } else if (cleanName.includes("/") || cleanName.includes("\\") || /[\x00-\x1f\x7f]/.test(cleanName)) {
      validationErr = "Folder name cannot contain path separators or control characters";
    }
    if (validationErr) {
      if (errEl) {
        errEl.textContent = validationErr;
        errEl.hidden = false;
      }
      nameInp?.focus?.();
      return;
    }

    state.creatingWorkspaceFolder = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Creating...";
    }
    if (errEl) {
      errEl.textContent = "";
      errEl.hidden = true;
    }

    try {
      let res = null;
      let usedLegacyWs = false;
      try {
        res = await apiFetch("/api/projects", {
          method: "POST",
          body: {
            mode: "create",
            parentDir,
            name: cleanName,
            initGit,
            ...(targetNodeId !== "local" ? { nodeId: targetNodeId } : {}),
          },
        });
      } catch (projErr) {
        if (isMissingRoute404(projErr)) {
          usedLegacyWs = true;
        } else {
          throw projErr;
        }
      }
      if (usedLegacyWs || (!res?.project && !res?.workspacePath && !res?.workspace)) {
        res = await apiFetch("/api/workspaces", {
          method: "POST",
          body: {
            parentDir,
            name: cleanName,
            initGit,
            ...(targetNodeId !== "local" ? { nodeId: targetNodeId } : {}),
          },
        });
      }
      const created = res?.workspace || (res?.workspacePath ? { path: res.workspacePath, name: cleanName, label: `${parentDir}/${cleanName}` } : null);
      if (Array.isArray(res?.workspaces)) {
        state.workspaces = res.workspaces;
      } else if (
        created?.path &&
        !state.workspaces.some((w) => getSessionNodeId(w) === targetNodeId && w?.path === created.path)
      ) {
        state.workspaces = [
          ...state.workspaces,
          {
            path: created.path,
            label: created.label || created.path,
            nodeId: targetNodeId,
            nodeLabel: getNodeLabel(targetNodeId),
            nodeOnline: true,
          },
        ].sort((a, b) => String(a.label || "").localeCompare(String(b.label || "")));
      }
      const wsKey = res?.project?.id || (targetNodeId === "local" ? `ws:${created?.path || ""}` : `ws:${targetNodeId}:${created?.path || ""}`);
      if (created?.path) {
        const exists = (state.projects || []).some(
          (p) => (p?.cwd === created.path && getSessionNodeId(p) === targetNodeId) || p?.key === wsKey,
        );
        if (!exists) {
          state.projects = [
            ...(state.projects || []),
            {
              id: res?.project?.id || "",
              key: wsKey,
              name: res?.project?.name || created.name || uriBaseLabel(created.path),
              cwd: created.path,
              nodeId: targetNodeId,
              nodeLabel: getNodeLabel(targetNodeId),
              nodeOnline: true,
              cwdExists: true,
              isTemp: false,
              workspacePaths: [created.path],
              count: 0,
            },
          ];
        }
      }
      renderWorkspaceFilterMenu();
      dlg?.close?.();

      const suffix = created?.gitInitialized
        ? " (git initialized)"
        : created?.gitError
          ? ` (git init failed: ${created.gitError})`
          : "";
      showToast(`Created ${created?.label || cleanName}${suffix}`);

      if (startChat && created?.path) {
        if (window.innerWidth <= 780) {
          document.body.classList.add("sidebar-collapsed");
          updateBackdrop();
        }
        if (state.draftNewChat) {
          await startDraftChatInProject({
            id: res?.project?.id || "",
            key: wsKey,
            name: res?.project?.name || created.name || uriBaseLabel(created.path),
            cwd: created.path,
            nodeId: targetNodeId,
            nodeLabel: getNodeLabel(targetNodeId),
            nodeOnline: true,
            workspacePaths: [created.path],
          });
        } else {
          await createAndOpenNewChat(created.path, [], {
            nodeId: targetNodeId,
            projectId: res?.project?.id || "",
          });
        }
      } else if (state.draftNewChat) {
        reconcileDraftProjectState();
        syncComposerControls();
        renderMessages({ preserveScroll: false });
      }
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || "Failed to create folder";
        errEl.hidden = false;
      }
    } finally {
      state.creatingWorkspaceFolder = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        syncCreateFolderPreview({ preserveError: true });
      }
    }
  });
})();

if (typeof HTMLDialogElement !== "undefined" && !("closedBy" in HTMLDialogElement.prototype)) {
  const isOutsideDialog = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of Array.from(document.querySelectorAll('dialog[closedby="any"]'))) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutsideDialog(e, dialog);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutsideDialog(e, dialog)) {
        if (dialog === cmdPaletteDialogEl) void closeCommandPalette();
        else dialog.close();
      }
    });
  }
}

document.querySelectorAll("[data-dialog-close]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const targetId = btn.dataset.dialogClose;
    if (targetId === "command-palette-dialog") {
      void closeCommandPalette();
      return;
    }
    document.getElementById(targetId)?.close();
  });
});

// Slash commands & Prompt Send / Cancel
function mergeClientSlashCommands(list = []) {
  const byKey = new Map();
  for (const c of list || []) {
    const raw = String(c?.name || "").trim();
    if (!raw) continue;
    const name = raw.startsWith("/") ? raw : `/${raw}`;
    const key = name.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, { name, desc: String(c?.desc || c?.description || "") });
    }
  }
  for (const c of CLIENT_SLASH_COMMANDS) {
    const key = c.name.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, c);
    }
  }
  return [...byKey.values()];
}

function getAvailableSlashCommands() {
  if (getActiveProvider() !== "agy") {
    return mergeClientSlashCommands(
      Array.isArray(state.activeSession?.availableCommands) ? state.activeSession.availableCommands : [],
    );
  }
  const liveCmds =
    Array.isArray(state.activeSession?.availableCommands) &&
    state.activeSession.availableCommands.length
      ? state.activeSession.availableCommands
      : null;
  const discovered = getDiscoveredAgySkillCommands();
  const byKey = new Map();

  if (liveCmds) {
    for (const c of liveCmds) {
      const raw = String(c?.name || "").trim();
      if (!raw) continue;
      const name = raw.startsWith("/") ? raw : `/${raw}`;
      const key = name.toLowerCase();
      if (!byKey.has(key)) {
        byKey.set(key, { name, desc: String(c?.desc || c?.description || "") });
      }
    }
    for (const c of discovered) {
      const key = c.name.toLowerCase();
      if (!byKey.has(key)) {
        byKey.set(key, c);
      }
    }
    for (const c of AGY_CLIENT_SLASH_COMMANDS) {
      const key = c.name.toLowerCase();
      if (!byKey.has(key)) {
        byKey.set(key, c);
      }
    }
    return mergeClientSlashCommands([...byKey.values()]);
  }

  const discoveredByKey = new Map(discovered.map((c) => [c.name.toLowerCase(), c]));
  for (const c of FALLBACK_SLASH_COMMANDS) {
    const name = String(c?.name || "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const disc = discoveredByKey.get(key);
    byKey.set(key, {
      name,
      desc: disc?.desc || String(c?.desc || ""),
    });
  }
  for (const c of discovered) {
    const key = c.name.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, c);
    }
  }
  for (const c of AGY_CLIENT_SLASH_COMMANDS) {
    const key = c.name.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, c);
    }
  }
  return mergeClientSlashCommands([...byKey.values()]);
}

function cleanComposerChars(str) {
  return String(str || "").replace(/\u200B/g, "").replace(/\u00A0/g, " ");
}

function serializeComposerInlineNodes(nodes) {
  let out = "";
  for (const node of nodes || []) {
    if (!node) continue;
    if (node.nodeType === 3) {
      out += cleanComposerChars(node.nodeValue ?? node.textContent ?? "");
    } else if (node.nodeType === 1) {
      const tag = node.tagName;
      if (tag === "BR") {
        out += "\n";
      } else if (tag === "CODE") {
        const inner = cleanComposerChars(node.textContent || "");
        if (!inner) continue;
        if (inner.includes("`")) {
          const pad = inner.startsWith("`") || inner.endsWith("`") ? " " : "";
          out += `\`\`${pad}${inner}${pad}\`\``;
        } else {
          out += `\`${inner}\``;
        }
      } else if (tag === "UL" || tag === "OL" || tag === "PRE") {
        // Block nodes handled separately by block serializer
      } else {
        out += serializeComposerInlineNodes(node.childNodes);
      }
    }
  }
  return out;
}

function extractComposerCodeBlockText(preEl) {
  const codeRoot =
    Array.from(preEl.childNodes || []).find((n) => n.nodeType === 1 && n.tagName === "CODE") || preEl;

  let endedWithSentinelBr = false;
  const extractCode = (node) => {
    if (!node) return "";
    if (node.nodeType === 3) {
      endedWithSentinelBr = false;
      return cleanComposerChars(node.nodeValue ?? node.textContent ?? "");
    }
    if (node.nodeType !== 1) return "";
    if (node.tagName === "BR") {
      endedWithSentinelBr = true;
      return "\n";
    }
    if (node.tagName === "DIV" || node.tagName === "P") {
      const children = Array.from(node.childNodes || []);
      let inner = "";
      for (const ch of children) inner += extractCode(ch);
      endedWithSentinelBr = false;
      return inner + "\n";
    }
    let acc = "";
    for (const ch of node.childNodes || []) acc += extractCode(ch);
    return acc;
  };

  let codeText = "";
  for (const ch of codeRoot.childNodes || []) {
    codeText += extractCode(ch);
  }
  if (endedWithSentinelBr && codeText.endsWith("\n")) {
    codeText = codeText.slice(0, -1);
  } else if (codeText.endsWith("\n") && !codeRoot.childNodes?.length) {
    codeText = codeText.slice(0, -1);
  }
  return codeText;
}

function serializeComposerCodeBlockEl(preEl) {
  const lang = (preEl.dataset?.lang || preEl.getAttribute?.("data-lang") || "").trim();
  const codeText = extractComposerCodeBlockText(preEl);
  return `\`\`\`${lang}\n${codeText}\n\`\`\``;
}

function serializeComposerListEl(listEl, depth = 0) {
  const isOl = listEl.tagName === "OL";
  const startAttr = listEl.getAttribute ? Number(listEl.getAttribute("start")) : NaN;
  const startNum = Number.isFinite(startAttr) && startAttr > 0 ? startAttr : 1;
  const indent = "  ".repeat(depth);
  const lines = [];
  let itemIdx = 0;

  for (const child of listEl.childNodes || []) {
    if (child.nodeType !== 1 || child.tagName !== "LI") continue;
    const inlineParts = [];
    const nestedLists = [];
    for (const sub of child.childNodes || []) {
      if (sub.nodeType === 1 && (sub.tagName === "UL" || sub.tagName === "OL")) {
        nestedLists.push(sub);
      } else {
        inlineParts.push(sub);
      }
    }
    const text = serializeComposerInlineNodes(inlineParts).replace(/\n+$/, "");
    const marker = isOl ? `${startNum + itemIdx}. ` : "* ";
    lines.push(`${indent}${marker}${text}`);
    itemIdx += 1;
    for (const nl of nestedLists) {
      lines.push(...serializeComposerListEl(nl, depth + 1));
    }
  }
  return lines;
}

function serializeComposerBlockChildren(parentEl) {
  const blocks = [];
  let inlineBuf = [];

  const flushInline = ({ allowEmpty = false } = {}) => {
    if (!inlineBuf.length) return;
    const onlyBrs = inlineBuf.every((n) => n.nodeType === 1 && n.tagName === "BR");
    if (onlyBrs) {
      for (let k = 0; k < inlineBuf.length - 1; k++) blocks.push("");
      if (allowEmpty && inlineBuf.length === 1 && blocks.length > 0) blocks.push("");
    } else {
      let s = serializeComposerInlineNodes(inlineBuf);
      // Drop a single trailing sentinel <br> when browser puts one at the end of a block
      const last = inlineBuf[inlineBuf.length - 1];
      if (last && last.nodeType === 1 && last.tagName === "BR" && s.endsWith("\n")) {
        s = s.slice(0, -1);
      }
      blocks.push(...s.split("\n"));
    }
    inlineBuf = [];
  };

  for (const node of parentEl?.childNodes || []) {
    if (!node) continue;
    if (node.nodeType === 1) {
      const tag = node.tagName;
      if (tag === "PRE") {
        flushInline();
        blocks.push(serializeComposerCodeBlockEl(node));
        continue;
      }
      if (tag === "UL" || tag === "OL") {
        flushInline();
        blocks.push(...serializeComposerListEl(node, 0));
        continue;
      }
      if (tag === "DIV" || tag === "P") {
        flushInline();
        const children = Array.from(node.childNodes || []);
        const hasBlock = children.some(
          (c) => c.nodeType === 1 && (c.tagName === "UL" || c.tagName === "OL" || c.tagName === "PRE" || c.tagName === "DIV" || c.tagName === "P"),
        );
        if (hasBlock) {
          blocks.push(...serializeComposerBlockChildren(node));
        } else if (children.length === 1 && children[0].nodeType === 1 && children[0].tagName === "BR") {
          blocks.push("");
        } else {
          let lineStr = serializeComposerInlineNodes(children);
          const last = children[children.length - 1];
          if (last && last.nodeType === 1 && last.tagName === "BR" && lineStr.endsWith("\n")) {
            lineStr = lineStr.slice(0, -1);
          }
          blocks.push(lineStr);
        }
        continue;
      }
    }
    inlineBuf.push(node);
  }
  flushInline();
  return blocks;
}

function serializeComposerToMarkdown(rootEl) {
  const lines = serializeComposerBlockChildren(rootEl);
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  while (lines.length && lines[0] === "") lines.shift();
  return lines.join("\n");
}

function buildComposerInlineCodeEl(text) {
  const code = document.createElement("code");
  code.className = "composer-inline-code";
  code.textContent = text;
  return code;
}

function buildComposerCodeBlockEl(text, lang = "") {
  const pre = document.createElement("pre");
  pre.className = "composer-codeblock";
  if (lang) pre.setAttribute("data-lang", lang);
  const code = document.createElement("code");
  if (text) {
    code.appendChild(document.createTextNode(text));
    if (text.endsWith("\n")) code.appendChild(document.createElement("br"));
  } else {
    code.appendChild(document.createElement("br"));
  }
  pre.appendChild(code);
  return pre;
}

function appendComposerInlineLine(parent, text) {
  const src = String(text || "");
  if (!src) return false;
  let hasAny = false;
  let plainStart = 0;
  let i = 0;

  const flush = (endIdx) => {
    if (endIdx > plainStart) {
      parent.appendChild(document.createTextNode(src.slice(plainStart, endIdx)));
      hasAny = true;
    }
  };

  while (i < src.length) {
    if (src[i] === "`") {
      let tickLen = 0;
      while (src[i + tickLen] === "`") tickLen++;
      let searchIdx = i + tickLen;
      let closeIdx = -1;
      while (searchIdx < src.length) {
        if (src[searchIdx] === "\n") break;
        if (src[searchIdx] === "`") {
          let runLen = 0;
          while (src[searchIdx + runLen] === "`") runLen++;
          if (runLen === tickLen) {
            closeIdx = searchIdx;
            break;
          }
          searchIdx += runLen;
          continue;
        }
        searchIdx++;
      }
      if (closeIdx !== -1) {
        let codeStr = src.slice(i + tickLen, closeIdx);
        if (
          codeStr.length >= 2 &&
          codeStr.startsWith(" ") &&
          codeStr.endsWith(" ") &&
          /[^ ]/.test(codeStr)
        ) {
          codeStr = codeStr.slice(1, -1);
        }
        if (codeStr) {
          flush(i);
          parent.appendChild(buildComposerInlineCodeEl(codeStr));
          hasAny = true;
          i = closeIdx + tickLen;
          plainStart = i;
          continue;
        }
      }
      i += tickLen;
      continue;
    }
    i++;
  }
  flush(src.length);
  return hasAny;
}

function parseMarkdownToComposerFragment(md) {
  const frag = document.createDocumentFragment();
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    const fenceOpen = parseCodeFenceOpen(trimmed);
    if (fenceOpen) {
      if (fenceOpen.singleLine) {
        frag.appendChild(buildComposerCodeBlockEl(fenceOpen.code, ""));
        i += 1;
        continue;
      }
      const codeLines = [];
      i += 1;
      while (i < lines.length && !isCodeFenceClose(lines[i].trim(), fenceOpen.char, fenceOpen.len)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      frag.appendChild(buildComposerCodeBlockEl(codeLines.join("\n"), fenceOpen.lang));
      continue;
    }

    const firstList = !isTaskListLine(line) ? parseListLine(line) : null;
    if (firstList) {
      const rootList = document.createElement(firstList.tag);
      const stack = [{ indent: firstList.indent, tag: firstList.tag, el: rootList, lastLi: null }];
      while (i < lines.length) {
        const curRaw = lines[i];
        if (!curRaw.trim() || isTaskListLine(curRaw)) break;
        const parsed = parseListLine(curRaw);
        if (!parsed) break;

        if (parsed.indent > stack[stack.length - 1].indent && stack[stack.length - 1].lastLi) {
          const sub = document.createElement(parsed.tag);
          stack[stack.length - 1].lastLi.appendChild(sub);
          stack.push({ indent: parsed.indent, tag: parsed.tag, el: sub, lastLi: null });
        } else {
          while (
            stack.length > 1 &&
            (parsed.indent < stack[stack.length - 1].indent ||
              (parsed.indent === stack[stack.length - 1].indent &&
                parsed.tag !== stack[stack.length - 1].tag))
          ) {
            stack.pop();
          }
          if (parsed.tag !== stack[stack.length - 1].tag) {
            if (stack.length === 1) break;
            if (stack[stack.length - 1].lastLi) {
              const sub = document.createElement(parsed.tag);
              stack[stack.length - 1].lastLi.appendChild(sub);
              stack.push({ indent: parsed.indent, tag: parsed.tag, el: sub, lastLi: null });
            }
          }
        }

        const li = document.createElement("li");
        if (!appendComposerInlineLine(li, parsed.text)) {
          li.appendChild(document.createElement("br"));
        }
        stack[stack.length - 1].el.appendChild(li);
        stack[stack.length - 1].lastLi = li;
        i += 1;
      }
      frag.appendChild(rootList);
      continue;
    }

    const row = document.createElement("div");
    if (!appendComposerInlineLine(row, line)) {
      row.appendChild(document.createElement("br"));
    }
    frag.appendChild(row);
    i += 1;
  }

  return frag;
}

function getComposerMarkdown() {
  return serializeComposerToMarkdown(promptInputEl);
}

function syncComposerEmptyState() {
  const hasStructured = Boolean(promptInputEl.querySelector("ul, ol, pre, code"));
  const plain = (promptInputEl.textContent || "").replace(/\u200B/g, "").trim();
  promptInputEl.classList.toggle("is-empty", !hasStructured && !plain);
  syncSendButtonState();
}

function safeNodeContains(root, target) {
  if (!root || !target || typeof root.contains !== "function") return false;
  try {
    return Boolean(root.contains(target));
  } catch {
    return false;
  }
}

function getComposerSelectionRange() {
  const sel = window.getSelection?.();
  if (!sel || sel.rangeCount === 0) return null;
  try {
    const range = sel.getRangeAt(0);
    if (!range || !safeNodeContains(promptInputEl, range.commonAncestorContainer)) return null;
    return { sel, range };
  } catch {
    return null;
  }
}

function setComposerCaret(node, offset) {
  const sel = window.getSelection?.();
  if (!sel || typeof document.createRange !== "function") return;
  const r = document.createRange();
  r.setStart(node, offset);
  r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
}

function setComposerCaretAtStart(el) {
  if (!el) return;
  const first = el.firstChild;
  if (first?.nodeType === 3) {
    setComposerCaret(first, 0);
  } else {
    setComposerCaret(el, 0);
  }
}

function setComposerCaretAtEnd(el) {
  if (!el) return;
  let lastText = null;
  if (typeof document.createTreeWalker === "function" && typeof NodeFilter !== "undefined") {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let cur;
    while ((cur = walker.nextNode())) {
      lastText = cur;
    }
  } else {
    const walk = (node) => {
      for (const ch of node?.childNodes || []) {
        if (ch.nodeType === 3) lastText = ch;
        else if (ch.childNodes?.length) walk(ch);
      }
    };
    walk(el);
  }
  if (lastText) {
    setComposerCaret(lastText, (lastText.data ?? lastText.nodeValue ?? "").length);
  } else {
    setComposerCaret(el, (el.childNodes || []).length);
  }
}

function ensureComposerBlockNotEmpty(el) {
  if (!el) return;
  const hasContent =
    Boolean(el.querySelector("code, ul, ol, br")) ||
    (el.textContent || "").replace(/\u200B/g, "").length > 0;
  if (!hasContent) {
    el.appendChild(document.createElement("br"));
  }
}

function setComposerPlainText(text) {
  promptInputEl.focus();
  promptInputEl.replaceChildren();
  if (text) {
    const tn = document.createTextNode(text);
    promptInputEl.appendChild(tn);
    setComposerCaret(tn, tn.data.length);
  } else {
    setComposerCaret(promptInputEl, 0);
  }
  syncComposerSlashHighlights();
  syncComposerEmptyState();
  updateSlashMenu();
}

function setComposerMarkdown(md, { focus = false } = {}) {
  const normalized = String(md || "");
  if (!normalized.trim()) {
    clearComposer();
    if (focus) {
      promptInputEl.focus?.();
      setComposerCaret(promptInputEl, 0);
    }
    return;
  }
  const frag = parseMarkdownToComposerFragment(normalized);
  promptInputEl.replaceChildren(...Array.from(frag.childNodes || []));
  syncComposerSlashHighlights();
  syncComposerEmptyState();
  slashMenuEl.hidden = true;
  if (focus) {
    promptInputEl.focus?.();
    setComposerCaretAtEnd(promptInputEl);
  }
}

function clearComposer() {
  promptInputEl.replaceChildren();
  syncComposerEmptyState();
  slashMenuEl.hidden = true;
  syncAndroidBackState();
}

let composerDraftSaveTimer = null;

function cancelScheduledComposerDraftSave() {
  if (composerDraftSaveTimer) {
    clearTimeout(composerDraftSaveTimer);
    composerDraftSaveTimer = null;
  }
}

function getCurrentComposerDraftKey() {
  return state.activeChatId || (state.draftNewChat ? DRAFT_COMPOSER_KEY : "");
}

function persistComposerDraftsToSessionStorage() {
  try {
    if (typeof sessionStorage === "undefined") return;
    const textEntries = [];
    for (const [k, d] of state.composerDrafts.entries()) {
      const txt = typeof d?.text === "string" ? d.text : "";
      if (k && txt.trim()) {
        textEntries.push([k, txt]);
      }
    }
    const recent = textEntries.slice(-COMPOSER_DRAFTS_MAX_ENTRIES);
    while (recent.length > 0) {
      const obj = {};
      for (const [k, txt] of recent) obj[k] = txt;
      const serialized = JSON.stringify(obj);
      const byteLen =
        typeof TextEncoder === "function"
          ? new TextEncoder().encode(serialized).length
          : serialized.length;
      if (byteLen <= COMPOSER_DRAFTS_MAX_BYTES) {
        sessionStorage.setItem(COMPOSER_DRAFTS_STORAGE_KEY, serialized);
        return;
      }
      recent.shift();
    }
    sessionStorage.removeItem(COMPOSER_DRAFTS_STORAGE_KEY);
  } catch {
    // Ignore storage write errors
  }
}

function loadPersistedComposerDrafts() {
  try {
    if (typeof sessionStorage === "undefined") return;
    const raw = sessionStorage.getItem(COMPOSER_DRAFTS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
    for (const [k, val] of Object.entries(parsed)) {
      if (
        typeof k === "string" &&
        k &&
        typeof val === "string" &&
        val.trim() &&
        !state.composerDrafts.has(k)
      ) {
        state.composerDrafts.set(k, { text: val, attachments: [] });
      }
    }
  } catch {
    // Ignore storage read errors
  }
}

function saveComposerDraftForKey(key) {
  cancelScheduledComposerDraftSave();
  if (!key) return;
  const text = getComposerMarkdown();
  const attachments = [...state.attachments];
  state.composerDrafts.delete(key);
  if (text.trim() || attachments.length > 0) {
    state.composerDrafts.set(key, { text, attachments });
  }
  persistComposerDraftsToSessionStorage();
}

function restoreComposerDraftForKey(key) {
  cancelScheduledComposerDraftSave();
  const draft = key ? state.composerDrafts.get(key) : null;
  setComposerMarkdown(draft?.text || "", { focus: false });
  state.attachments = Array.isArray(draft?.attachments) ? [...draft.attachments] : [];
  renderAttachmentChips();
  syncSendButtonState();
}

function clearComposerDraftForKey(key) {
  cancelScheduledComposerDraftSave();
  if (!key) return;
  if (state.composerDrafts.delete(key)) {
    persistComposerDraftsToSessionStorage();
  }
}

function scheduleActiveComposerDraftSave() {
  const key = getCurrentComposerDraftKey();
  if (!key) return;
  cancelScheduledComposerDraftSave();
  composerDraftSaveTimer = window.setTimeout(() => {
    composerDraftSaveTimer = null;
    if (getCurrentComposerDraftKey() === key) {
      saveComposerDraftForKey(key);
    }
  }, 250);
}

function restoreFailedSendDraft(draftKey, text, attachments = []) {
  if (!draftKey) return;
  const cleanAtts = Array.isArray(attachments) ? [...attachments] : [];
  const rawText = String(text || "");
  if (!rawText.trim() && !cleanAtts.length) return;
  if (getCurrentComposerDraftKey() === draftKey) {
    if (!hasComposerDraft()) {
      setComposerMarkdown(rawText, { focus: true });
      state.attachments = cleanAtts;
      renderAttachmentChips();
      saveComposerDraftForKey(draftKey);
    }
    return;
  }
  if (!state.composerDrafts.has(draftKey)) {
    state.composerDrafts.set(draftKey, { text: rawText, attachments: cleanAtts });
    persistComposerDraftsToSessionStorage();
  }
}

let activeSlashToken = null;

function matchSlashTokenBefore(rawBefore, hasPrevNonWsSibling = false) {
  const cleanBefore = String(rawBefore || "").replace(/\u200B/g, "");
  const m = /(?:^|([\s\u00A0]))(\/[a-zA-Z0-9_-]*)$/.exec(cleanBefore);
  if (!m) return null;
  if (!m[1] && m.index === 0 && hasPrevNonWsSibling) return null;
  return { query: m[2] };
}

function getActiveSlashToken() {
  const selInfo = getComposerSelectionRange();
  if (!selInfo?.range?.collapsed) return null;
  const { range } = selInfo;
  if (closestInsideComposer(range.startContainer, "pre, code.composer-inline-code")) {
    return null;
  }

  let tn = null;
  let offset = 0;
  if (range.startContainer.nodeType === 3) {
    tn = range.startContainer;
    offset = range.startOffset;
  } else if (range.startContainer.nodeType === 1 && range.startOffset > 0) {
    const prevChild = range.startContainer.childNodes[range.startOffset - 1];
    if (prevChild?.nodeType === 3) {
      tn = prevChild;
      offset = (tn.data ?? tn.nodeValue ?? "").length;
    } else if (prevChild?.tagName === "MARK" && prevChild.firstChild?.nodeType === 3) {
      tn = prevChild.firstChild;
      offset = (tn.data ?? tn.nodeValue ?? "").length;
    }
  }
  if (!tn) return null;

  let hasPrevNonWsSibling = false;
  let sib = tn.parentNode?.tagName === "MARK" ? tn.parentNode.previousSibling : tn.previousSibling;
  while (sib) {
    if (sib.nodeType === 1) {
      if (sib.tagName === "BR") break;
      if (sib.tagName === "CODE" || cleanComposerChars(sib.textContent || "").trim()) {
        const sText = cleanComposerChars(sib.textContent || "");
        hasPrevNonWsSibling = !/[\s\u00A0]$/.test(sText);
        break;
      }
    } else if (sib.nodeType === 3) {
      const sText = cleanComposerChars(sib.nodeValue ?? sib.textContent ?? "");
      if (sText) {
        hasPrevNonWsSibling = !/[\s\u00A0]$/.test(sText);
        break;
      }
    }
    sib = sib.previousSibling;
  }

  const raw = tn.data ?? tn.nodeValue ?? "";
  const rawBefore = raw.slice(0, offset);
  const matched = matchSlashTokenBefore(rawBefore, hasPrevNonWsSibling);
  if (!matched) return null;

  const startOffset = rawBefore.lastIndexOf(matched.query);
  if (startOffset === -1) return null;
  return {
    textNode: tn,
    startOffset,
    endOffset: offset,
    query: matched.query,
  };
}

function syncSlashMenuSelection() {
  const items = [...slashMenuEl.querySelectorAll(".slash-item")];
  items.forEach((el, idx) => {
    const selected = idx === state.slashIndex;
    el.setAttribute("aria-selected", String(selected));
    if (selected) {
      el.scrollIntoView?.({ block: "nearest" });
    }
  });
}

function applySlashCommand(cmd) {
  if (!cmd?.name) return;
  promptInputEl.focus();
  const tok = getActiveSlashToken() || activeSlashToken;
  if (tok && tok.textNode?.isConnected) {
    if (tok.textNode.parentNode?.tagName === "MARK") {
      const mark = tok.textNode.parentNode;
      const parent = mark.parentNode;
      mark.textContent = cmd.name;
      const next = mark.nextSibling;
      if (next?.nodeType === 3) {
        const nv = next.nodeValue ?? next.textContent ?? "";
        if (!nv.startsWith(" ") && !nv.startsWith("\u00A0")) {
          if ("nodeValue" in next) next.nodeValue = ` ${nv}`;
          else next.textContent = ` ${nv}`;
        }
        setComposerCaret(next, 1);
      } else {
        const spaceTn = document.createTextNode(" ");
        parent.insertBefore(spaceTn, next);
        setComposerCaret(spaceTn, 1);
      }
    } else {
      const raw = tok.textNode.data ?? tok.textNode.nodeValue ?? "";
      const after = raw.slice(tok.endOffset);
      const addSpace = !after.startsWith(" ") && !after.startsWith("\u00A0");
      const insertStr = addSpace ? `${cmd.name} ` : cmd.name;
      tok.textNode.data = raw.slice(0, tok.startOffset) + insertStr + after;
      setComposerCaret(tok.textNode, tok.startOffset + insertStr.length);
      syncComposerSlashHighlights();
    }
  } else {
    setComposerPlainText(`${cmd.name} `);
  }
  activeSlashToken = null;
  slashMenuEl.hidden = true;
  syncComposerEmptyState();
  scheduleActiveComposerDraftSave();
  syncAndroidBackState();
}

function updateSlashMenu() {
  const tok = getActiveSlashToken();
  if (!tok) {
    activeSlashToken = null;
    slashMenuEl.hidden = true;
    syncAndroidBackState();
    return;
  }
  activeSlashToken = tok;
  const needle = tok.query.toLowerCase();
  const allCmds = getAvailableSlashCommands();
  const prefixMatches = allCmds.filter((c) => c.name.toLowerCase().startsWith(needle));
  const extraMatches =
    needle.length > 1
      ? allCmds.filter(
          (c) =>
            !c.name.toLowerCase().startsWith(needle) &&
            (c.name.toLowerCase().includes(needle.slice(1)) ||
              (c.desc || "").toLowerCase().includes(needle.slice(1))),
        )
      : [];
  const matches = [...prefixMatches, ...extraMatches];
  if (!matches.length) {
    slashMenuEl.hidden = true;
    syncAndroidBackState();
    return;
  }
  if (state.slashIndex < 0 || state.slashIndex >= matches.length) {
    state.slashIndex = 0;
  }

  const frag = document.createDocumentFragment();
  matches.forEach((cmd, idx) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "slash-item";
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", String(idx === state.slashIndex));
    const nSpan = document.createElement("span");
    nSpan.className = "slash-cmd";
    nSpan.textContent = cmd.name;
    const dSpan = document.createElement("span");
    dSpan.className = "slash-desc";
    dSpan.textContent = cmd.desc;
    item.append(nSpan, dSpan);
    item.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    item.addEventListener("mouseenter", () => {
      if (state.slashIndex !== idx) {
        state.slashIndex = idx;
        syncSlashMenuSelection();
      }
    });
    item.addEventListener("click", () => {
      applySlashCommand(cmd);
    });
    frag.appendChild(item);
  });
  slashMenuEl.replaceChildren(frag);
  slashMenuEl.hidden = false;
  syncSlashMenuSelection();
  syncAndroidBackState();
}

function renderQueuedMessagesBar() {
  if (!queuedMessagesBarEl) return;
  const sess = state.activeSession;
  const queue = Array.isArray(sess?.queuedMessages) ? sess.queuedMessages : [];
  if (!sess || state.draftNewChat || state.inUsage || !queue.length) {
    queuedMessagesBarEl.hidden = true;
    queuedMessagesBarEl.replaceChildren();
    return;
  }

  const frag = document.createDocumentFragment();
  const head = document.createElement("div");
  head.className = "queued-bar-head";
  const label = document.createElement("span");
  label.className = "queued-bar-title tabular";
  label.textContent = `Queued · ${queue.length}`;
  head.appendChild(label);

  if (queue.length > 1) {
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "queued-msg-btn";
    clearBtn.textContent = "Clear";
    clearBtn.addEventListener("click", async () => {
      try {
        const res = await apiFetch(
          appendNodeIdQuery(`/api/sessions/${encodeURIComponent(sess.sessionId)}/queue`, getSessionNodeId(sess)),
          {
            method: "DELETE",
          },
        );
        sess.queuedMessages = Array.isArray(res?.queuedMessages) ? res.queuedMessages : [];
        renderQueuedMessagesBar();
        syncSendButtonState();
      } catch (err) {
        showToast(err.message);
      }
    });
    head.appendChild(clearBtn);
  }
  frag.appendChild(head);

  queue.forEach((item, idx) => {
    const row = document.createElement("div");
    row.className = "queued-msg-row";

    const idxEl = document.createElement("span");
    idxEl.className = "queued-msg-idx tabular";
    idxEl.textContent = String(idx + 1);

    const textEl = document.createElement("span");
    textEl.className = "queued-msg-text truncate";
    const attCount = Number(item.attachmentCount || item.displayAttachments?.length || 0);
    const preview = String(item.text || "").replace(/\s+/g, " ").trim() || "(Attached context)";
    textEl.textContent = attCount > 0 ? `${preview} (+${attCount} attached)` : preview;
    textEl.title = item.text || preview;

    const actions = document.createElement("div");
    actions.className = "queued-msg-actions";

    if (!sess.busy && idx === 0) {
      const sendNowBtn = document.createElement("button");
      sendNowBtn.type = "button";
      sendNowBtn.className = "queued-msg-btn is-primary";
      sendNowBtn.textContent = "Send";
      sendNowBtn.addEventListener("click", async () => {
        try {
          await apiFetch(
            appendNodeIdQuery(
              `/api/sessions/${encodeURIComponent(sess.sessionId)}/queue/${encodeURIComponent(item.id)}/send`,
              getSessionNodeId(sess),
            ),
            { method: "POST", body: {} },
          );
        } catch (err) {
          showToast(err.message);
        }
      });
      actions.appendChild(sendNowBtn);
    }

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "queued-msg-btn";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", async () => {
      try {
        const res = await apiFetch(
          appendNodeIdQuery(
            `/api/sessions/${encodeURIComponent(sess.sessionId)}/queue/${encodeURIComponent(item.id)}`,
            getSessionNodeId(sess),
          ),
          { method: "DELETE" },
        );
        sess.queuedMessages = Array.isArray(res?.queuedMessages) ? res.queuedMessages : [];
        const removed = res?.removed;
        if (removed) {
          const cur = getComposerMarkdown().trim();
          const nextText = cur
            ? `${cur}\n${removed.text || ""}`.trim()
            : String(removed.text || "");
          if (nextText) setComposerPlainText(nextText);
          if (Array.isArray(removed.attachments) && removed.attachments.length) {
            state.attachments = [...state.attachments, ...removed.attachments];
            renderAttachmentChips();
          }
          saveComposerDraftForKey(getCurrentComposerDraftKey());
        }
        renderQueuedMessagesBar();
        syncSendButtonState();
        promptInputEl.focus?.();
      } catch (err) {
        showToast(err.message);
      }
    });

    const rmBtn = document.createElement("button");
    rmBtn.type = "button";
    rmBtn.className = "queued-msg-btn";
    rmBtn.setAttribute("aria-label", "Remove queued message");
    rmBtn.title = "Remove";
    rmBtn.textContent = "×";
    rmBtn.addEventListener("click", async () => {
      try {
        const res = await apiFetch(
          appendNodeIdQuery(
            `/api/sessions/${encodeURIComponent(sess.sessionId)}/queue/${encodeURIComponent(item.id)}`,
            getSessionNodeId(sess),
          ),
          { method: "DELETE" },
        );
        sess.queuedMessages = Array.isArray(res?.queuedMessages) ? res.queuedMessages : [];
        renderQueuedMessagesBar();
        syncSendButtonState();
      } catch (err) {
        showToast(err.message);
      }
    });

    actions.append(editBtn, rmBtn);
    row.append(idxEl, textEl, actions);
    frag.appendChild(row);
  });

  queuedMessagesBarEl.replaceChildren(frag);
  queuedMessagesBarEl.hidden = false;
}

async function cancelActiveTurn() {
  const sess = state.activeSession;
  if (!sess?.busy) return;
  triggerHaptic("reject", { bypassCooldown: true });
  try {
    await apiFetch(
      appendNodeIdQuery(`/api/sessions/${encodeURIComponent(sess.sessionId)}/cancel`, getSessionNodeId(sess)),
      { method: "POST" },
    );
    showToast("Cancellation requested");
  } catch (err) {
    showToast(err.message);
  }
}

const EPHEMERAL_LIVE_MSG_ID_RE = /^(?:msg-\d+|optimistic-[a-z0-9-]+)$/i;

function upsertUserMessageOnSession(sess, serverMsg) {
  if (!sess || !serverMsg || serverMsg.role !== "user") return;
  if (!Array.isArray(sess.messages)) sess.messages = [];
  const normText = String(serverMsg.text || "").trim();
  const optIdx = sess.messages.findIndex(
    (m) => m?.role === "user" && m._optimistic && String(m.text || "").trim() === normText,
  );
  if (optIdx >= 0) {
    const oldId = sess.messages[optIdx].id;
    sess.messages[optIdx] = serverMsg;
    if (oldId && serverMsg.id && oldId !== serverMsg.id) {
      const oldExpKey = `${sess.sessionId || "s"}:${oldId}`;
      const nextExpKey = `${sess.sessionId || "s"}:${serverMsg.id}`;
      if (state.expandedUserMessages.has(oldExpKey)) {
        state.expandedUserMessages.set(nextExpKey, state.expandedUserMessages.get(oldExpKey));
        state.expandedUserMessages.delete(oldExpKey);
      }
      if (sess.sessionId === state.activeChatId && messageListEl) {
        const domNode = Array.from(messageListEl.childNodes || []).find((n) => n?.dataset?.msgId === oldId);
        if (domNode?.dataset) domNode.dataset.msgId = serverMsg.id;
      }
    }
    return;
  }
  const exactIdx = serverMsg.id ? sess.messages.findIndex((m) => m?.id === serverMsg.id) : -1;
  if (exactIdx >= 0) {
    sess.messages[exactIdx] = serverMsg;
    return;
  }
  sess.messages.push(serverMsg);
}

function renderOptimisticDraftPending(optimisticMsg, projectName) {
  if (!messageListEl) return;
  const frag = document.createDocumentFragment();
  frag.appendChild(buildMessageEl(optimisticMsg, { sessionId: "draft" }));
  const row = document.createElement("div");
  row.className = "streaming-row";
  row.dataset.phase = "working";
  row.dataset.indicator = "spin";
  const spinner = document.createElement("progress");
  spinner.className = "working-spinner";
  spinner.setAttribute("aria-label", "Starting worker");
  const label = document.createElement("span");
  label.className = "working-label";
  label.textContent = projectName ? `Starting worker for ${projectName}...` : "Starting worker...";
  row.append(spinner, label);
  frag.appendChild(row);
  messageListEl.replaceChildren(frag);
  scrollChatToBottom({ smooth: true, pinMs: 650 });
}

async function sendPromptText(textOverride = null, sendOpts = null) {
  const text = textOverride !== null ? String(textOverride) : getComposerMarkdown().trim();
  const attachments = Array.isArray(sendOpts?.attachmentsOverride)
    ? [...sendOpts.attachmentsOverride]
    : textOverride !== null
      ? []
      : [...state.attachments];
  if (!text.trim() && !attachments.length) return;

  const swarmBoardMatch = /^\/swarm\s+(board|graph)\s*$/i.exec(text.trim());
  if (swarmBoardMatch) {
    if (textOverride === null) {
      clearComposer();
      saveComposerDraftForKey(getCurrentComposerDraftKey());
    }
    triggerHaptic("tick");
    openSwarmBoard({ subView: swarmBoardMatch[1].toLowerCase(), toggle: false });
    return;
  }

  if (state.activeSession && !state.draftNewChat && isActiveNodeOffline()) {
    triggerHaptic("reject", { bypassCooldown: true });
    showToast(`${getNodeLabel(getActiveNodeId())} is offline — waiting for reconnect`);
    return;
  }

  const forkCmdMatch = sendOpts?.skipForkIntercept ? null : /^\/fork(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (forkCmdMatch) {
    if (!state.activeSession || state.draftNewChat) {
      triggerHaptic("reject", { bypassCooldown: true });
      showToast("Open a conversation with at least one message before using /fork");
      return;
    }
    if (state.activeSession.busy) {
      triggerHaptic("reject", { bypassCooldown: true });
      showToast("Wait for the current turn to finish before forking");
      return;
    }
    if (!state.activeSession.messages?.length) {
      triggerHaptic("reject", { bypassCooldown: true });
      showToast("Cannot fork an empty conversation");
      return;
    }
    const followUpPrompt = (forkCmdMatch[1] || "").trim();
    const cleanForkAttachments = attachments.map((att) => {
      if (!att || typeof att !== "object") return att;
      const copy = { ...att };
      delete copy.previewUrl;
      return copy;
    });
    if (textOverride === null) {
      const preForkDraftKey = getCurrentComposerDraftKey();
      clearComposer();
      state.attachments = [];
      renderAttachmentChips();
      clearComposerDraftForKey(preForkDraftKey);
    }
    triggerHaptic("tap", { bypassCooldown: true });
    await forkConversation(state.activeSession, {
      followUpPrompt,
      attachments: cleanForkAttachments,
    });
    return;
  }

  const cleanAttachments = attachments.map((att) => {
    if (!att || typeof att !== "object") return att;
    const copy = { ...att };
    delete copy.previewUrl;
    return copy;
  });
  const displayAttachments = cleanAttachments.map((att) =>
    att?.kind === "image"
      ? att.name || "image.png"
      : att?.name || (att?.path ? uriBaseLabel(att.path) : "attachment"),
  );

  let preSeededOptimistic = null;
  let sentTapFired = false;
  if (!state.activeSession) {
    if (state.sendingDraftPrompt) return;
    if (state.creatingNewChatPromise) {
      await state.creatingNewChatPromise;
    }
  }

  if (!state.activeSession) {
    if (state.draftNewChat && state.draftProject) {
      const draftProj = state.draftProject;
      const draftNodeId = getSessionNodeId(draftProj);
      if (draftNodeId !== "local" && !isNodeOnline(draftNodeId)) {
        triggerHaptic("reject", { bypassCooldown: true });
        showToast(`${draftProj.nodeLabel || getNodeLabel(draftNodeId)} is offline`);
        return;
      }
      saveLastDraftProject(draftProj);
      const extraDirs = Array.isArray(draftProj.workspacePaths)
        ? draftProj.workspacePaths.slice(1)
        : [];
      state.sendingDraftPrompt = true;
      state.creatingNewChat = {
        key: draftProj.key || draftProj.id || draftProj.cwd,
        name: draftProj.name || contractPath(draftProj.cwd),
      };
      preSeededOptimistic = {
        id: `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        _optimistic: true,
        role: "user",
        text: text || "(Attached context)",
        attachments: displayAttachments,
      };
      if (textOverride === null) {
        clearComposer();
        state.attachments = [];
        renderAttachmentChips();
        clearComposerDraftForKey(DRAFT_COMPOSER_KEY);
      }
      sentTapFired = true;
      triggerHaptic("tap", { bypassCooldown: true });
      renderOptimisticDraftPending(preSeededOptimistic, state.creatingNewChat.name);
      renderAcpStatus();
      const createPromise = createAndOpenNewChat(draftProj.cwd || "", extraDirs, {
        initialOptimisticUserMsg: preSeededOptimistic,
        nodeId: draftNodeId,
        projectId: draftProj.id || "",
      });
      state.creatingNewChatPromise = createPromise;
      let createdSess = null;
      try {
        createdSess = await createPromise;
      } finally {
        if (state.creatingNewChatPromise === createPromise) {
          state.creatingNewChatPromise = null;
        }
        state.sendingDraftPrompt = false;
      }
      if (!createdSess) {
        triggerHaptic("reject", { bypassCooldown: true });
        if (textOverride === null) {
          restoreFailedSendDraft(DRAFT_COMPOSER_KEY, text, attachments);
        }
        return;
      }
    } else {
      if (!state.draftNewChat) {
        openNewChatDraft();
      }
      triggerHaptic("reject", { bypassCooldown: true });
      showToast("Choose a project first");
      draftProjectTriggerEl?.focus?.({ preventScroll: true });
      return;
    }
  }
  const sess = state.activeSession;
  if (!sess) return;
  clearScrollPositionForSession(sess.sessionId);

  const isSwitchSend = isPendingSwitchActiveForSession(sess);
  if (!isSwitchSend) {
    const attached = await ensureSessionAttached(sess);
    if (!attached) {
      triggerHaptic("reject", { bypassCooldown: true });
      if (preSeededOptimistic) {
        const idx = sess.messages?.indexOf(preSeededOptimistic) ?? -1;
        if (idx >= 0) sess.messages.splice(idx, 1);
        sess.busy = false;
        syncBusyStartedAt(sess, false, null);
        const li = state.sessions.find((s) => s.sessionId === sess.sessionId);
        if (li) {
          li.busy = false;
          li.busyStartedAt = null;
        }
        if (textOverride === null) {
          restoreFailedSendDraft(sess.sessionId, text, attachments);
        }
        renderMessages({ preserveScroll: true });
        renderChatList();
        syncSendButtonState();
      }
      return;
    }
  }

  const queueIfBusy = !isSwitchSend && !preSeededOptimistic && Boolean(sess.busy);
  if (!queueIfBusy && !preSeededOptimistic && sess._sendingPrompt) return;

  if (!sentTapFired) {
    sentTapFired = true;
    triggerHaptic("tap", { bypassCooldown: true });
  }

  const prevBusy = preSeededOptimistic ? false : Boolean(sess.busy);
  const prevBusyStartedAt = preSeededOptimistic ? null : sess.busyStartedAt || null;
  let optimisticMsg = preSeededOptimistic;
  const listItem = state.sessions.find((s) => s.sessionId === sess.sessionId);

  if (textOverride === null && !queueIfBusy && !preSeededOptimistic) {
    if (state.activeChatId === sess.sessionId && !state.draftNewChat) {
      clearComposer();
      state.attachments = [];
      renderAttachmentChips();
    }
    clearComposerDraftForKey(sess.sessionId);
  }

  if (!queueIfBusy && !isSwitchSend && !preSeededOptimistic) {
    optimisticMsg = {
      id: `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      _optimistic: true,
      role: "user",
      text: text || "(Attached context)",
      attachments: displayAttachments,
    };
    if (!Array.isArray(sess.messages)) sess.messages = [];
    sess.messages.push(optimisticMsg);
    syncBusyStartedAt(sess, true, null);
    sess.busy = true;
    if (listItem) {
      listItem.busy = true;
      listItem.busyStartedAt = sess.busyStartedAt;
      listItem.updatedAt = new Date().toISOString();
    }
    renderChatList();
    syncSendButtonState();
    scheduleTailPatch({ immediate: true, scrollMode: "smooth" });
  }

  const sendWsSeq = sess._wsSeq || 0;
  if (!queueIfBusy) sess._sendingPrompt = true;

  const promptBody = {
    text,
    attachments: cleanAttachments,
    queueIfBusy,
    provider: sess.provider || "agy",
  };
  if (isSwitchSend) {
    const sw = state.pendingBackendSwitch;
    const targetMeta = getPendingSwitchTargetMeta(sw);
    promptBody.pendingSwitch = {
      targetProvider: sw.toProvider,
      cwd: sw.targetCwd || sess.cwd || "",
      mode: sw.mode || "balanced",
      handoffMarkdown: sw.edited ? sw.markdown : "",
      artifactNames: sw.selectedArtifacts,
      model: targetMeta.model,
      effort: targetMeta.effort,
      userMode: targetMeta.userMode,
      modelState: targetMeta.modelState,
      toModelLabel: targetMeta.toModelLabel,
    };
  }

  const sendPromptUrl = appendNodeIdQuery(
    `/api/sessions/${encodeURIComponent(sess.sessionId)}/prompt`,
    getSessionNodeId(sess),
  );
  const sendPromptReq = () =>
    apiFetch(sendPromptUrl, {
      method: "POST",
      body: promptBody,
    });

  try {
    let res;
    try {
      res = await sendPromptReq();
    } catch (firstErr) {
      const msg = String(firstErr?.message || "");
      const isNotLoaded =
        !isSwitchSend && (firstErr?.status === 404 || /session is not loaded/i.test(msg));
      if (!isNotLoaded) throw firstErr;
      sess.acpAttached = false;
      const reattached = await ensureSessionAttached(sess);
      if (!reattached) throw firstErr;
      res = await sendPromptReq();
    }
    if (textOverride === null && queueIfBusy) {
      if (state.activeChatId === sess.sessionId && !state.draftNewChat) {
        clearComposer();
        state.attachments = [];
        renderAttachmentChips();
      }
      clearComposerDraftForKey(sess.sessionId);
    }
    if (res?.switched) {
      applyThreadSwitchedToSession(sess, res);
      if (res?.userMessage) {
        upsertUserMessageOnSession(sess, res.userMessage);
      }
      if (typeof res?.messageCount === "number") {
        sess.totalMessages = Math.max(sess.totalMessages || 0, res.messageCount);
      }
      const nextBusy = typeof res?.busy === "boolean" ? res.busy : true;
      syncBusyStartedAt(sess, nextBusy, res?.busyStartedAt);
      sess.busy = nextBusy;
      if (typeof res?.compacting === "boolean") sess.compacting = res.compacting;
      if (listItem) {
        listItem.busy = nextBusy;
        listItem.busyStartedAt = sess.busyStartedAt;
        listItem.updatedAt = new Date().toISOString();
      }
      if (state.activeChatId === sess.sessionId) {
        syncSendButtonState();
        renderAcpStatus();
        scheduleTailPatch({ immediate: true, scrollMode: "smooth" });
      }
      renderChatList();
      const wsNotOpen = !acpWs || acpWs.readyState !== WebSocket.OPEN;
      if (wsNotOpen) connectAcpWebSocket();
      window.setTimeout(() => {
        if (
          state.loadedCache.get(sess.sessionId) === sess &&
          sess.busy &&
          (sess._wsSeq || 0) === sendWsSeq
        ) {
          reconcileCachedSession(sess.sessionId, sess.cwd);
        }
      }, 600);
    } else if (res?.queued) {
      sess.queuedMessages = Array.isArray(res.queuedMessages) ? res.queuedMessages : [];
      renderQueuedMessagesBar();
      syncSendButtonState();
      showToast("Queued message");
    } else {
      if (res?.userMessage) {
        upsertUserMessageOnSession(sess, res.userMessage);
      }
      if (typeof res?.messageCount === "number") {
        sess.totalMessages = Math.max(sess.totalMessages || 0, res.messageCount);
      }
      const nextBusy = typeof res?.busy === "boolean" ? res.busy : true;
      syncBusyStartedAt(sess, nextBusy, res?.busyStartedAt);
      sess.busy = nextBusy;
      if (typeof res?.compacting === "boolean") sess.compacting = res.compacting;
      if (listItem) {
        listItem.busy = nextBusy;
        listItem.busyStartedAt = sess.busyStartedAt;
        listItem.updatedAt = new Date().toISOString();
      }
      if (state.activeChatId === sess.sessionId) {
        syncSendButtonState();
        scheduleTailPatch({ immediate: true, scrollMode: "smooth" });
      }
      renderChatList();

      // Safety net: if WS was transiently closed/reconnecting and missed user_message, reconcile from memory
      const wsNotOpen = !acpWs || acpWs.readyState !== WebSocket.OPEN;
      if (wsNotOpen) connectAcpWebSocket();
      window.setTimeout(() => {
        if (
          state.loadedCache.get(sess.sessionId) === sess &&
          sess.busy &&
          (sess._wsSeq || 0) === sendWsSeq
        ) {
          reconcileCachedSession(sess.sessionId, sess.cwd);
        }
      }, 600);
    }
  } catch (err) {
    triggerHaptic("reject", { bypassCooldown: true });
    if (optimisticMsg && Array.isArray(sess.messages)) {
      const optIdx = sess.messages.indexOf(optimisticMsg);
      if (optIdx >= 0) sess.messages.splice(optIdx, 1);
      sess.busy = prevBusy;
      syncBusyStartedAt(sess, prevBusy, prevBusyStartedAt);
      if (listItem) {
        listItem.busy = prevBusy;
        listItem.busyStartedAt = sess.busyStartedAt;
      }
      if (state.activeChatId === sess.sessionId) {
        renderMessages({ preserveScroll: true });
        syncSendButtonState();
      }
      renderChatList();
    }
    if (textOverride === null && !queueIfBusy) {
      restoreFailedSendDraft(sess.sessionId, text, attachments);
    }
    showToast(err.message);
  } finally {
    sess._sendingPrompt = false;
  }
}

async function handleSendOrCancelClick({ fromKeyboard = false } = {}) {
  const sess = state.activeSession;
  if (sess?.busy) {
    if (hasComposerDraft()) {
      await sendPromptText();
      return;
    }
    if (!fromKeyboard) {
      await cancelActiveTurn();
    }
    return;
  }
  await sendPromptText();
}

function closestInsideComposer(node, selector) {
  if (!node) return null;
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el) return null;
  const hit = el.closest(selector);
  return hit && safeNodeContains(promptInputEl, hit) && hit !== promptInputEl ? hit : null;
}

function composerContainsNode(root, target) {
  if (!root || !target) return false;
  if (root === target) return true;
  if (typeof root.contains === "function") return safeNodeContains(root, target);
  for (const ch of root.childNodes || []) {
    if (composerContainsNode(ch, target)) return true;
  }
  return false;
}

function collectComposerDescendants(root, out = { elements: [], texts: [] }) {
  for (const ch of Array.from(root?.childNodes || [])) {
    if (ch.nodeType === 1) {
      collectComposerDescendants(ch, out);
      out.elements.push(ch);
    } else if (ch.nodeType === 3) {
      out.texts.push(ch);
    }
  }
  return out;
}

function sanitizeComposerDom({ fromDelete = false } = {}, rootEl = promptInputEl) {
  if (!rootEl) return;
  const canUseSelection =
    rootEl === promptInputEl &&
    typeof window !== "undefined" &&
    typeof window.getSelection === "function";
  const selInfo = canUseSelection ? getComposerSelectionRange() : null;
  let caretNode = selInfo?.range?.startContainer || null;
  let caretOffset = selInfo?.range?.startOffset || 0;
  const wasCollapsed = Boolean(selInfo?.range?.collapsed);
  let caretDirty = false;

  const snap = collectComposerDescendants(rootEl);

  // 1. Strip Blink-synthesized style/wrapper attributes, inline <img>, & unwrap <span>/<font>
  for (const el of snap.elements) {
    if (!el.parentNode) continue;
    if (el.tagName === "IMG") {
      el.parentNode.removeChild(el);
      continue;
    }
    el.removeAttribute?.("style");
    if (el.tagName === "DIV" || el.tagName === "P") {
      if (el.classList) {
        el.classList.remove("composer-codeblock", "composer-inline-code");
      } else if (
        el.className === "composer-codeblock" ||
        el.className === "composer-inline-code"
      ) {
        el.className = "";
      }
      el.removeAttribute?.("data-lang");
    } else if (el.tagName === "SPAN" || el.tagName === "FONT" || (el.tagName === "MARK" && (!cleanComposerChars(el.textContent || "") || el.parentNode?.tagName === "PRE" || el.parentNode?.tagName === "CODE"))) {
      const parent = el.parentNode;
      if (wasCollapsed && caretNode === el) {
        const siblings = Array.from(parent.childNodes || []);
        const idx = siblings.indexOf(el);
        caretNode = parent;
        caretOffset = Math.max(0, idx) + caretOffset;
        caretDirty = true;
      }
      while (el.firstChild) {
        parent.insertBefore(el.firstChild, el);
      }
      parent.removeChild(el);
    }
  }

  // 2. Remove emptied inline <code> pills & emptied <pre> codeblocks left after delete
  const afterWrap = collectComposerDescendants(rootEl);
  for (const el of afterWrap.elements) {
    if (!el.parentNode) continue;
    if (el.tagName === "CODE" && el.parentNode.tagName !== "PRE") {
      const clean = cleanComposerChars(el.textContent || "");
      if (!clean) {
        const parent = el.parentNode;
        const prevSib = el.previousSibling;
        const nextSib = el.nextSibling;
        const idx = Array.from(parent.childNodes || []).indexOf(el);
        if (wasCollapsed && composerContainsNode(el, caretNode)) {
          if (nextSib?.nodeType === 3) {
            caretNode = nextSib;
            caretOffset = 0;
          } else if (prevSib?.nodeType === 3) {
            caretNode = prevSib;
            caretOffset = (prevSib.nodeValue ?? prevSib.textContent ?? "").length;
          } else {
            caretNode = parent;
            caretOffset = Math.max(0, idx);
          }
          caretDirty = true;
        }
        parent.removeChild(el);
        if (parent !== rootEl && (parent.tagName === "DIV" || parent.tagName === "P" || parent.tagName === "LI")) {
          ensureComposerBlockNotEmpty(parent);
        }
      }
    } else if (el.tagName === "PRE" && fromDelete) {
      const hasCodeChild = Array.from(el.childNodes || []).some(
        (c) => c.nodeType === 1 && c.tagName === "CODE",
      );
      const cleanCode = extractComposerCodeBlockText(el).replace(/\n/g, "");
      if (!hasCodeChild || !cleanCode) {
        const parent = el.parentNode;
        const idx = Array.from(parent.childNodes || []).indexOf(el);
        const isOnlyChild = parent === rootEl && Array.from(rootEl.childNodes || []).length === 1;
        const wasCaretHere = wasCollapsed && composerContainsNode(el, caretNode);
        if (isOnlyChild) {
          parent.removeChild(el);
          if (wasCaretHere) {
            caretNode = rootEl;
            caretOffset = 0;
            caretDirty = true;
          }
        } else {
          const div = document.createElement("div");
          div.appendChild(document.createElement("br"));
          parent.replaceChild(div, el);
          if (wasCaretHere) {
            caretNode = div;
            caretOffset = 0;
            caretDirty = true;
          } else if (wasCollapsed && caretNode === parent && caretOffset > idx) {
            caretDirty = true;
          }
        }
      }
    }
  }

  // 3. Strip redundant ZWSP from text nodes that now hold real characters
  const finalSnap = collectComposerDescendants(rootEl);
  for (const tn of finalSnap.texts) {
    const val = tn.nodeValue ?? tn.textContent ?? "";
    if (!val.includes("\u200B")) continue;
    const stripped = val.replace(/\u200B/g, "");
    if (!stripped) continue;
    if (wasCollapsed && caretNode === tn) {
      const removedBefore = (val.slice(0, caretOffset).match(/\u200B/g) || []).length;
      caretOffset = Math.max(0, Math.min(stripped.length, caretOffset - removedBefore));
      caretDirty = true;
    }
    if ("nodeValue" in tn) tn.nodeValue = stripped;
    else tn.textContent = stripped;
  }

  if (caretDirty && canUseSelection && caretNode) {
    setComposerCaret(caretNode, caretOffset);
  }
}

function findSlashMatchesInText(str, hasPrevNonWs = false, allowedSet = null) {
  const s = String(str || "");
  const matches = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === "/") {
      const prevOk = i === 0 ? !hasPrevNonWs : /[\s\u00A0]/.test(s[i - 1]);
      if (prevOk) {
        const m = SLASH_CMD_PREFIX_RE.exec(s.slice(i));
        if (m && isKnownSlashCommand(m[0], allowedSet)) {
          const nextCh = s[i + m[0].length] || "";
          if (SLASH_CMD_NEXT_BOUNDARY_RE.test(nextCh)) {
            matches.push({ start: i, end: i + m[0].length, token: m[0] });
            i += m[0].length;
            continue;
          }
        }
      }
    }
    i += 1;
  }
  return matches;
}

function collectRunTextNodes(nodes, out = []) {
  for (const n of nodes || []) {
    if (!n) continue;
    if (n.nodeType === 3) out.push(n);
    else if (n.nodeType === 1 && n.tagName !== "BR") collectRunTextNodes(n.childNodes, out);
  }
  return out;
}

function isRunBreakNode(node) {
  if (!node || node.nodeType !== 1) return false;
  return (
    node.tagName === "DIV" ||
    node.tagName === "P" ||
    node.tagName === "UL" ||
    node.tagName === "OL" ||
    node.tagName === "PRE" ||
    node.tagName === "BR"
  );
}

function runHasPrevNonWs(runNodes, idx) {
  for (let j = idx - 1; j >= 0; j--) {
    const prev = runNodes[j];
    if (prev.nodeType === 1 && prev.tagName === "CODE") return true;
    const txt = prev.nodeType === 3 ? (prev.nodeValue ?? prev.textContent ?? "") : (prev.textContent || "");
    const clean = txt.replace(/\u200B/g, "");
    if (!clean) continue;
    return !/[\s\u00A0]$/.test(clean);
  }
  return false;
}

function runNeedsSlashReconcile(runNodes, allowedSet = null) {
  for (let idx = 0; idx < runNodes.length; idx++) {
    const node = runNodes[idx];
    if (node.nodeType === 1 && node.tagName === "MARK") {
      const mText = (node.textContent || "").replace(/\u200B/g, "");
      if (!isKnownSlashCommand(mText, allowedSet)) return true;
      if (runHasPrevNonWs(runNodes, idx)) return true;
      for (let j = idx + 1; j < runNodes.length; j++) {
        const nxt = runNodes[j];
        if (nxt.nodeType === 1 && nxt.tagName === "CODE") return true;
        const nTxt = nxt.nodeType === 3 ? (nxt.nodeValue ?? nxt.textContent ?? "") : (nxt.textContent || "");
        const nClean = nTxt.replace(/\u200B/g, "");
        if (!nClean) continue;
        if (!SLASH_CMD_NEXT_BOUNDARY_RE.test(nClean[0])) return true;
        break;
      }
    } else if (node.nodeType === 3) {
      const txt = node.nodeValue ?? node.textContent ?? "";
      if (findSlashMatchesInText(txt, runHasPrevNonWs(runNodes, idx), allowedSet).length > 0) {
        return true;
      }
    }
  }
  return false;
}

function reconcileInlineRunSlashMarks(parent, startIdx, endIdx, selInfo, rootEl, allowedSet = null) {
  const slice = Array.from(parent.childNodes || []).slice(startIdx, endIdx);
  if (!runNeedsSlashReconcile(slice, allowedSet)) return;

  // Measure saved character offset if active selection is collapsed inside this inline run
  let savedCharOffset = null;
  if (selInfo?.range?.collapsed && rootEl === promptInputEl) {
    const { startContainer, startOffset } = selInfo.range;
    const oldTexts = collectRunTextNodes(slice);
    let hit = false;
    let total = 0;
    if (startContainer === parent && startOffset >= startIdx && startOffset <= endIdx) {
      hit = true;
      const beforeTexts = collectRunTextNodes(slice.slice(0, startOffset - startIdx));
      for (const tn of beforeTexts) total += (tn.nodeValue ?? tn.textContent ?? "").length;
    } else {
      for (const tn of oldTexts) {
        if (tn === startContainer) {
          hit = true;
          total += startOffset;
          break;
        }
        total += (tn.nodeValue ?? tn.textContent ?? "").length;
      }
    }
    if (hit) savedCharOffset = total;
  }

  const afterRef = parent.childNodes[endIdx] || null;

  // 1. Unwrap existing <mark> nodes in this run and merge directly adjacent #text nodes
  for (const node of slice) {
    if (node.nodeType === 1 && node.tagName === "MARK") {
      while (node.firstChild) parent.insertBefore(node.firstChild, node);
      parent.removeChild(node);
    }
  }

  const refreshSlice = () => {
    const kids = Array.from(parent.childNodes || []);
    const s = startIdx;
    const e = afterRef ? kids.indexOf(afterRef) : kids.length;
    return kids.slice(s, e === -1 ? kids.length : e);
  };

  let curSlice = refreshSlice();
  for (let i = 0; i < curSlice.length - 1; i++) {
    const a = curSlice[i];
    const b = curSlice[i + 1];
    if (a.nodeType === 3 && b.nodeType === 3) {
      const av = a.nodeValue ?? a.textContent ?? "";
      const bv = b.nodeValue ?? b.textContent ?? "";
      if ("nodeValue" in a) a.nodeValue = av + bv;
      else a.textContent = av + bv;
      parent.removeChild(b);
      curSlice = refreshSlice();
      i -= 1;
    }
  }

  // 2. Wrap matching slash commands in <mark class="composer-slash-cmd">
  curSlice = refreshSlice();
  for (let i = 0; i < curSlice.length; i++) {
    const tn = curSlice[i];
    if (tn.nodeType !== 3) continue;
    const raw = tn.nodeValue ?? tn.textContent ?? "";
    const matches = findSlashMatchesInText(raw, runHasPrevNonWs(curSlice, i), allowedSet);
    if (!matches.length) continue;

    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const m of matches) {
      if (m.start > pos) {
        frag.appendChild(document.createTextNode(raw.slice(pos, m.start)));
      }
      const mark = document.createElement("mark");
      mark.className = "composer-slash-cmd";
      mark.appendChild(document.createTextNode(m.token));
      frag.appendChild(mark);
      pos = m.end;
    }
    if (pos < raw.length) {
      frag.appendChild(document.createTextNode(raw.slice(pos)));
    }
    const insertedCount = frag.childNodes.length;
    parent.replaceChild(frag, tn);
    curSlice = refreshSlice();
    i += Math.max(0, insertedCount - 1);
  }

  // 3. Restore collapsed caret smoothly
  if (savedCharOffset !== null) {
    const finalSlice = refreshSlice();
    const newTexts = collectRunTextNodes(finalSlice);
    let acc = 0;
    for (let i = 0; i < newTexts.length; i++) {
      const tn = newTexts[i];
      const len = (tn.nodeValue ?? tn.textContent ?? "").length;
      if (savedCharOffset <= acc + len) {
        setComposerCaret(tn, Math.max(0, savedCharOffset - acc));
        break;
      }
      acc += len;
    }
  }
}

function syncComposerSlashHighlights(rootEl = promptInputEl, allowedSet = getKnownSlashCommandSet()) {
  if (!rootEl) return;
  const canUseSelection =
    rootEl === promptInputEl &&
    typeof window !== "undefined" &&
    typeof window.getSelection === "function";
  const selInfo = canUseSelection ? getComposerSelectionRange() : null;

  const containers = [rootEl];
  const queue = [...Array.from(rootEl.childNodes || [])];
  while (queue.length) {
    const n = queue.shift();
    if (!n || n.nodeType !== 1) continue;
    if (n.tagName === "PRE" || (n.tagName === "CODE" && n.parentNode?.tagName !== "PRE")) {
      continue;
    }
    if (n.tagName === "DIV" || n.tagName === "P" || n.tagName === "LI") {
      containers.push(n);
    }
    if (n.childNodes?.length) {
      queue.push(...Array.from(n.childNodes));
    }
  }

  for (const container of containers) {
    let idx = 0;
    while (idx < (container.childNodes || []).length) {
      const ch = container.childNodes[idx];
      if (isRunBreakNode(ch)) {
        idx += 1;
        continue;
      }
      const runStart = idx;
      let runEnd = idx + 1;
      while (
        runEnd < container.childNodes.length &&
        !isRunBreakNode(container.childNodes[runEnd])
      ) {
        runEnd += 1;
      }
      reconcileInlineRunSlashMarks(container, runStart, runEnd, selInfo, rootEl, allowedSet);
      let nextIdx = runStart;
      while (
        nextIdx < container.childNodes.length &&
        !isRunBreakNode(container.childNodes[nextIdx])
      ) {
        nextIdx += 1;
      }
      idx = nextIdx;
    }
  }
}

function isComposerBlockTag(tag) {
  return tag === "DIV" || tag === "P" || tag === "UL" || tag === "OL" || tag === "PRE";
}

function getCurrentTopLineInfo(range) {
  if (!range?.collapsed) return null;
  if (closestInsideComposer(range.startContainer, "pre, code.composer-inline-code, li")) {
    return null;
  }

  // Find closest DIV/P wrapper inside #prompt-input (supports nested divs from browser paste/edit)
  let blockEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentNode;
  while (blockEl && blockEl !== promptInputEl && blockEl.tagName !== "DIV" && blockEl.tagName !== "P") {
    blockEl = blockEl.parentNode;
  }
  const isBlockWrapper = Boolean(
    blockEl && blockEl !== promptInputEl && (blockEl.tagName === "DIV" || blockEl.tagName === "P"),
  );
  const container = isBlockWrapper ? blockEl : promptInputEl;

  let topAnchor = container;
  if (isBlockWrapper) {
    while (topAnchor && topAnchor.parentNode && topAnchor.parentNode !== promptInputEl) {
      topAnchor = topAnchor.parentNode;
    }
  }

  const children = Array.from(container.childNodes || []);
  if (!children.length) return null;

  const isInlineRunChild = (n) =>
    Boolean(n && (n.nodeType === 3 || (n.nodeType === 1 && !isComposerBlockTag(n.tagName))));

  // Locate direct child index of caret within container
  let curDirectIdx = -1;
  let caretAfterWholeElement = false;
  if (range.startContainer === container) {
    if (range.startOffset <= 0) return null;
    curDirectIdx = Math.min(range.startOffset - 1, children.length - 1);
    caretAfterWholeElement = true;
  } else {
    let directInContainer = range.startContainer;
    while (directInContainer && directInContainer.parentNode !== container) {
      directInContainer = directInContainer.parentNode;
    }
    curDirectIdx = children.indexOf(directInContainer);
  }
  if (curDirectIdx < 0 || !isInlineRunChild(children[curDirectIdx])) return null;
  if (caretAfterWholeElement && children[curDirectIdx].nodeType === 1 && children[curDirectIdx].tagName === "BR") {
    return null;
  }

  // Expand to contiguous non-block run containing curDirectIdx
  let runStartIdx = curDirectIdx;
  while (runStartIdx > 0 && isInlineRunChild(children[runStartIdx - 1])) runStartIdx -= 1;
  let runEndIdx = curDirectIdx + 1;
  while (runEndIdx < children.length && isInlineRunChild(children[runEndIdx])) runEndIdx += 1;
  const runNodes = children.slice(runStartIdx, runEndIdx);

  // Flatten runNodes into ordered leaves & locate caret point (caretLeafIdx, caretCharOffset)
  const leaves = [];
  let caretLeafIdx = -1;
  let caretCharOffset = 0;

  const markCaretAfterLastLeaf = () => {
    if (leaves.length === 0) {
      caretLeafIdx = -1;
      caretCharOffset = 0;
    } else {
      const last = leaves[leaves.length - 1];
      caretLeafIdx = leaves.length - 1;
      caretCharOffset = last.kind === "text" ? last.text.length : 1;
    }
  };

  const collectLeaves = (node, directChildNode) => {
    if (!node) return;
    if (node.nodeType === 3) {
      const raw = node.data ?? node.nodeValue ?? "";
      const idx = leaves.length;
      leaves.push({ kind: "text", node, text: raw, directChildNode });
      if (range.startContainer === node) {
        caretLeafIdx = idx;
        caretCharOffset = Math.min(raw.length, Math.max(0, range.startOffset));
      }
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === "BR") {
      leaves.push({ kind: "br", node, directChildNode });
      if (range.startContainer === node) markCaretAfterLastLeaf();
      return;
    }
    if (node.tagName === "CODE") {
      leaves.push({ kind: "code", node, directChildNode });
      if (range.startContainer === node) markCaretAfterLastLeaf();
      return;
    }
    const kids = Array.from(node.childNodes || []);
    if (range.startContainer === node && range.startOffset === 0) {
      markCaretAfterLastLeaf();
    }
    for (let k = 0; k < kids.length; k++) {
      collectLeaves(kids[k], directChildNode);
      if (range.startContainer === node && range.startOffset === k + 1) {
        markCaretAfterLastLeaf();
      }
    }
  };

  if (range.startContainer === container && range.startOffset === 0) {
    markCaretAfterLastLeaf();
  }
  for (let k = 0; k < runNodes.length; k++) {
    collectLeaves(runNodes[k], runNodes[k]);
    if (range.startContainer === container && range.startOffset === runStartIdx + k + 1) {
      markCaretAfterLastLeaf();
    }
  }

  if (caretLeafIdx < 0) return null;

  // Walk backwards from (caretLeafIdx, caretCharOffset) to find visual line start
  let startLeafIdx = 0;
  let startCharOffset = 0;
  let prevBreakLeaf = null;
  let hasPrevNl = false;

  for (let i = caretLeafIdx; i >= 0; i--) {
    const lf = leaves[i];
    if (lf.kind === "code") return null;
    if (lf.kind === "br") {
      startLeafIdx = i + 1;
      startCharOffset = 0;
      prevBreakLeaf = lf;
      break;
    }
    const limit = i === caretLeafIdx ? caretCharOffset : lf.text.length;
    const nl = lf.text.slice(0, limit).lastIndexOf("\n");
    if (nl !== -1) {
      startLeafIdx = i;
      startCharOffset = nl + 1;
      hasPrevNl = true;
      break;
    }
  }

  if (startLeafIdx > caretLeafIdx || (startLeafIdx === caretLeafIdx && startCharOffset > caretCharOffset)) {
    return null;
  }

  // Build textBeforeCaret cleanly from (startLeafIdx, startCharOffset) -> (caretLeafIdx, caretCharOffset)
  let textBeforeCaret = "";
  for (let i = startLeafIdx; i <= caretLeafIdx; i++) {
    const lf = leaves[i];
    if (lf.kind !== "text") continue;
    const from = i === startLeafIdx ? startCharOffset : 0;
    const to = i === caretLeafIdx ? caretCharOffset : lf.text.length;
    if (to > from) textBeforeCaret += lf.text.slice(from, to);
  }
  textBeforeCaret = cleanComposerChars(textBeforeCaret);

  const isWholeBlock =
    !hasPrevNl &&
    !prevBreakLeaf &&
    startLeafIdx === 0 &&
    startCharOffset === 0 &&
    (() => {
      for (let i = caretLeafIdx; i < leaves.length; i++) {
        const lf = leaves[i];
        if (lf.kind === "br") return i === leaves.length - 1;
        if (lf.kind === "text") {
          const from = i === caretLeafIdx ? caretCharOffset : 0;
          if (lf.text.slice(from).includes("\n")) return false;
        }
      }
      return true;
    })();

  const topPrevSib = (() => {
    const anchor = isBlockWrapper ? topAnchor : runNodes[0];
    if (!anchor) return null;
    let p = anchor.previousSibling;
    while (p && p.nodeType !== 1) p = p.previousSibling;
    return p || null;
  })();

  const topNextSib = (() => {
    const anchor = isBlockWrapper ? topAnchor : runNodes[runNodes.length - 1];
    if (!anchor) return null;
    let n = anchor.nextSibling;
    while (n && n.nodeType !== 1) n = n.nextSibling;
    return n || null;
  })();

  const isAdjacentToTopPrev = Boolean(
    isBlockWrapper || runStartIdx === 0 || (topPrevSib && children[runStartIdx - 1] === topPrevSib),
  );

  return {
    mode: isWholeBlock ? (isBlockWrapper ? "block" : "inline") : "split",
    allowMergePrev: Boolean(isWholeBlock && isAdjacentToTopPrev),
    blockEl: isBlockWrapper ? topAnchor : null,
    startNode: runNodes[0] || null,
    endNode: runNodes[runNodes.length - 1] || null,
    prevTopEl: isAdjacentToTopPrev ? topPrevSib : null,
    nextTopEl: isWholeBlock ? topNextSib : null,
    textBeforeCaret,
    convertToElement: (targetEl, contentTargetEl = targetEl) => {
      // Find end of visual line from (caretLeafIdx, caretCharOffset)
      let endLeafIdx = leaves.length;
      let endCharOffset = 0;
      let nextBreakLeaf = null;
      let hasNextNl = false;

      for (let i = caretLeafIdx; i < leaves.length; i++) {
        const lf = leaves[i];
        if (lf.kind === "br") {
          endLeafIdx = i;
          endCharOffset = 0;
          nextBreakLeaf = lf;
          break;
        }
        if (lf.kind === "text") {
          const from = i === caretLeafIdx ? caretCharOffset : 0;
          const nl = lf.text.indexOf("\n", from);
          if (nl !== -1) {
            endLeafIdx = i;
            endCharOffset = nl;
            hasNextNl = true;
            break;
          }
        }
      }

      // 1. Move tail of current line into contentTargetEl
      for (let i = caretLeafIdx; i <= Math.min(endLeafIdx, leaves.length - 1); i++) {
        const lf = leaves[i];
        if (lf.kind === "br") break;
        if (i === endLeafIdx && !hasNextNl) break;
        if (lf.kind === "text") {
          const from = i === caretLeafIdx ? caretCharOffset : 0;
          const to = i === endLeafIdx ? endCharOffset : lf.text.length;
          if (to > from) {
            contentTargetEl.appendChild(document.createTextNode(lf.text.slice(from, to)));
          }
        } else if (lf.kind === "code" && i > caretLeafIdx) {
          contentTargetEl.appendChild(lf.node);
        }
      }
      ensureComposerBlockNotEmpty(contentTargetEl);

      // 2. Partition remaining content into beforeNodes and afterNodes (same-text-node & sibling safe)
      const trimTextNode = (tn, keepStr) => {
        if (!keepStr) {
          tn.remove();
          return false;
        }
        if ("data" in tn) tn.data = keepStr;
        else tn.nodeValue = keepStr;
        return true;
      };

      let anchorAfterBefore = null;
      const afterInlineNodes = [];
      let afterHeadText = "";

      if (hasNextNl && endLeafIdx < leaves.length) {
        const endLf = leaves[endLeafIdx];
        afterHeadText = endLf.text.slice(endCharOffset + 1);
      }
      const afterStartLeafIdx = nextBreakLeaf ? endLeafIdx + 1 : endLeafIdx + 1;
      for (let i = afterStartLeafIdx; i < leaves.length; i++) {
        const lf = leaves[i];
        if (lf.directChildNode && !afterInlineNodes.includes(lf.directChildNode)) {
          afterInlineNodes.push(lf.directChildNode);
        }
      }

      // Trim prefix leaf & consumed nodes cleanly
      const keepStartLeafHead = hasPrevNl && startCharOffset > 1 ? leaves[startLeafIdx].text.slice(0, startCharOffset - 1) : "";
      if (prevBreakLeaf) {
        prevBreakLeaf.node.remove();
      }

      // Same text node holds both before-line head and after-line tail
      if (startLeafIdx === endLeafIdx && hasPrevNl && hasNextNl) {
        const sharedLeaf = leaves[startLeafIdx];
        if (keepStartLeafHead) {
          trimTextNode(sharedLeaf.node, keepStartLeafHead);
          anchorAfterBefore = sharedLeaf.directChildNode;
        } else {
          sharedLeaf.node.remove();
        }
        afterInlineNodes.forEach((n) => n.remove());
      } else {
        // Trim start leaf
        if (startLeafIdx < leaves.length && leaves[startLeafIdx].kind === "text") {
          const sLf = leaves[startLeafIdx];
          if (keepStartLeafHead) {
            trimTextNode(sLf.node, keepStartLeafHead);
            anchorAfterBefore = sLf.directChildNode;
          } else {
            sLf.node.remove();
          }
        }
        if (!anchorAfterBefore && startLeafIdx > 0) {
          for (let i = startLeafIdx - 1; i >= 0; i--) {
            if (leaves[i].kind === "br" && prevBreakLeaf && leaves[i].node === prevBreakLeaf.node) continue;
            if (leaves[i].directChildNode?.parentNode === container) {
              anchorAfterBefore = leaves[i].directChildNode;
              break;
            }
          }
        }

        // Remove consumed leaves strictly inside (startLeafIdx .. endLeafIdx)
        const removeLeafAndEmptyMark = (lf) => {
          const p = lf.node.parentNode;
          if (p) lf.node.remove();
          if (p && p !== container && p.tagName === "MARK" && (!p.childNodes || !p.childNodes.length)) {
            p.remove();
          }
        };
        for (let i = startLeafIdx + 1; i < Math.min(endLeafIdx, leaves.length); i++) {
          removeLeafAndEmptyMark(leaves[i]);
        }
        if (endLeafIdx < leaves.length) {
          const endLf = leaves[endLeafIdx];
          if (endLf.kind === "br" && nextBreakLeaf) {
            removeLeafAndEmptyMark(endLf);
          } else if (endLf.kind === "text" && endLeafIdx !== startLeafIdx) {
            removeLeafAndEmptyMark(endLf);
          }
        }
        for (const n of afterInlineNodes) {
          if (n.parentNode) n.remove();
        }
      }

      // Place targetEl cleanly at top level of promptInputEl
      const hasAfterContent = Boolean(afterHeadText || afterInlineNodes.length);
      if (isBlockWrapper) {
        if (container !== topAnchor) {
          const innerEmpty =
            !cleanComposerChars(container.textContent || "") &&
            (!container.childNodes?.length ||
              (container.childNodes.length === 1 && container.firstChild?.tagName === "BR"));
          if (innerEmpty) container.remove();
        }
        const afterBlockRef = topAnchor.nextSibling;
        const containerEmpty =
          !cleanComposerChars(topAnchor.textContent || "") && !topAnchor.querySelector?.("code, br");
        const onlyEmptyTrailingBr =
          !cleanComposerChars(topAnchor.textContent || "") &&
          topAnchor.childNodes.length === 1 &&
          topAnchor.firstChild?.tagName === "BR";
        if (containerEmpty || onlyEmptyTrailingBr) {
          topAnchor.replaceWith(targetEl);
        } else {
          promptInputEl.insertBefore(targetEl, afterBlockRef);
        }
      } else {
        let insertRef = null;
        if (anchorAfterBefore && anchorAfterBefore.parentNode === promptInputEl) {
          insertRef = anchorAfterBefore.nextSibling;
        } else {
          insertRef = children[runStartIdx]?.parentNode === promptInputEl ? children[runStartIdx] : null;
          if (!insertRef) {
            insertRef = runEndIdx < children.length && children[runEndIdx]?.parentNode === promptInputEl
              ? children[runEndIdx]
              : null;
          }
        }
        promptInputEl.insertBefore(targetEl, insertRef);
      }

      if (hasAfterContent) {
        const tailDiv = document.createElement("div");
        if (afterHeadText) tailDiv.appendChild(document.createTextNode(afterHeadText));
        for (const n of afterInlineNodes) tailDiv.appendChild(n);
        ensureComposerBlockNotEmpty(tailDiv);
        promptInputEl.insertBefore(tailDiv, targetEl.nextSibling);
      }
    },
  };
}

function insertListFromLineInfo(lineInfo, listTag, startNum = 1, indentLen = 0) {
  const li = document.createElement("li");
  const prevEl = lineInfo.prevTopEl || null;
  const nextEl = lineInfo.nextTopEl || null;
  const isPrevList = prevEl && (prevEl.tagName === "UL" || prevEl.tagName === "OL");

  if (indentLen >= 2 && lineInfo.allowMergePrev && isPrevList) {
    const prevLis = Array.from(prevEl.childNodes || []).filter(
      (n) => n.nodeType === 1 && n.tagName === "LI",
    );
    const parentLi = prevLis[prevLis.length - 1];
    if (parentLi) {
      lineInfo.convertToElement(li, li);
      let sub = Array.from(parentLi.childNodes || []).find(
        (c) => c.nodeType === 1 && c.tagName === listTag.toUpperCase(),
      );
      if (!sub) {
        sub = document.createElement(listTag);
        parentLi.appendChild(sub);
      }
      sub.appendChild(li);
      setComposerCaretAtStart(li);
      return;
    }
  }

  const canMergePrev =
    lineInfo.allowMergePrev !== false &&
    prevEl &&
    prevEl.tagName === listTag.toUpperCase();

  if (canMergePrev) {
    lineInfo.convertToElement(li, li);
    prevEl.appendChild(li);
    setComposerCaretAtStart(li);
    return;
  }

  const list = document.createElement(listTag);
  if (listTag === "ol" && startNum !== 1) list.setAttribute("start", String(startNum));
  list.appendChild(li);
  lineInfo.convertToElement(list, li);

  if (
    nextEl &&
    nextEl.tagName === listTag.toUpperCase() &&
    nextEl.previousSibling === list &&
    listTag === "ul"
  ) {
    while (nextEl.firstChild) list.appendChild(nextEl.firstChild);
    nextEl.remove();
  }
  setComposerCaretAtStart(li);
}

function tryApplyComposerInputRules(e) {
  if (e?.isComposing) return;
  const inputType = e?.inputType || "";
  if (inputType.startsWith("delete") || inputType.startsWith("history")) return;

  const selInfo = getComposerSelectionRange();
  if (!selInfo?.range?.collapsed) return;
  const { range } = selInfo;

  // Rule 1: Line-start * / - / + / 1. / ```[lang]<space>
  const lineInfo = getCurrentTopLineInfo(range);
  if (lineInfo) {
    const prefix = lineInfo.textBeforeCaret;
    const ulM = /^([ \u00A0]*)[-*\+][ \u00A0\t]$/.exec(prefix);
    if (ulM) {
      insertListFromLineInfo(lineInfo, "ul", 1, ulM[1].length);
      syncComposerEmptyState();
      updateSlashMenu();
      return;
    }
    const olM = /^([ \u00A0]*)(\d+)\.[ \u00A0\t]$/.exec(prefix);
    if (olM) {
      insertListFromLineInfo(lineInfo, "ol", Number(olM[2]) || 1, olM[1].length);
      syncComposerEmptyState();
      updateSlashMenu();
      return;
    }
    const fenceM = /^```([a-zA-Z0-9_+#.-]*)[ \u00A0]$/.exec(prefix);
    if (fenceM) {
      const lang = fenceM[1] || "";
      const pre = document.createElement("pre");
      pre.className = "composer-codeblock";
      if (lang) pre.setAttribute("data-lang", lang);
      const code = document.createElement("code");
      pre.appendChild(code);
      lineInfo.convertToElement(pre, code);
      setComposerCaretAtStart(code);
      syncComposerEmptyState();
      updateSlashMenu();
      return;
    }
  }

  // Rule 2: Live inline code (`...`) outside <pre> and inline <code>
  if (
    range.startContainer.nodeType === 3 &&
    !closestInsideComposer(range.startContainer, "pre, code.composer-inline-code")
  ) {
    const tn = range.startContainer;
    const caret = range.startOffset;
    const raw = tn.data;
    const before = raw.slice(0, caret);
    if (before.endsWith("`") && !before.endsWith("``")) {
      let openIdx = -1;
      for (let k = before.length - 2; k >= 0; k--) {
        if (before[k] === "`") {
          const prevTick = k > 0 && before[k - 1] === "`";
          const nextTick = before[k + 1] === "`";
          if (!prevTick && !nextTick) {
            openIdx = k;
          }
          break;
        }
      }
      if (openIdx !== -1 && openIdx < before.length - 2) {
        const inner = before.slice(openIdx + 1, before.length - 1);
        if (inner && !/^`+$/.test(inner)) {
          const headText = raw.slice(0, openIdx);
          const tailText = raw.slice(caret);
          const parent = tn.parentNode;
          const codeEl = buildComposerInlineCodeEl(inner);
          const frag = document.createDocumentFragment();
          if (headText) frag.appendChild(document.createTextNode(headText));
          frag.appendChild(codeEl);

          let caretNode;
          let caretOffset;
          if (tailText) {
            const afterTn = document.createTextNode(tailText);
            frag.appendChild(afterTn);
            caretNode = afterTn;
            caretOffset = 0;
          } else {
            const zwsp = document.createTextNode("\u200B");
            frag.appendChild(zwsp);
            caretNode = zwsp;
            caretOffset = 1;
          }
          parent.replaceChild(frag, tn);
          setComposerCaret(caretNode, caretOffset);
          syncComposerEmptyState();
          updateSlashMenu();
        }
      }
    }
  }
}

function liftComposerListItem(li) {
  const listEl = li?.parentElement;
  if (!li || !listEl || (listEl.tagName !== "UL" && listEl.tagName !== "OL")) return;

  const listParentLi =
    listEl.parentElement?.tagName === "LI" && promptInputEl.contains(listEl.parentElement)
      ? listEl.parentElement
      : null;

  // Outdent nested <li> one level up
  if (listParentLi && listParentLi.parentElement) {
    const outerList = listParentLi.parentElement;
    const followingSiblings = [];
    let sib = li.nextElementSibling;
    while (sib) {
      followingSiblings.push(sib);
      sib = sib.nextElementSibling;
    }
    if (followingSiblings.length) {
      const subTag = listEl.tagName.toLowerCase();
      let targetSub = Array.from(li.children).find((c) => c.tagName === "UL" || c.tagName === "OL");
      if (!targetSub) {
        targetSub = document.createElement(subTag);
        li.appendChild(targetSub);
      }
      for (const fs of followingSiblings) targetSub.appendChild(fs);
    }
    outerList.insertBefore(li, listParentLi.nextSibling);
    if (!listEl.querySelector("li")) listEl.remove();
    setComposerCaretAtStart(li);
    return;
  }

  // Root-level <li>: split root list and unwrap <li> into <div>
  const tailItems = [];
  let sib = li.nextElementSibling;
  while (sib) {
    tailItems.push(sib);
    sib = sib.nextElementSibling;
  }

  const div = document.createElement("div");
  const subLists = [];
  while (li.firstChild) {
    const ch = li.firstChild;
    if (ch.nodeType === 1 && (ch.tagName === "UL" || ch.tagName === "OL")) {
      subLists.push(ch);
      li.removeChild(ch);
    } else {
      div.appendChild(ch);
    }
  }
  ensureComposerBlockNotEmpty(div);
  li.remove();

  const parentContainer = listEl.parentNode;
  const insertAfterRef = listEl.nextSibling;
  parentContainer.insertBefore(div, insertAfterRef);

  let afterDivRef = div.nextSibling;
  for (const sl of subLists) {
    parentContainer.insertBefore(sl, afterDivRef);
  }
  if (tailItems.length) {
    const restList = document.createElement(listEl.tagName.toLowerCase());
    for (const ti of tailItems) restList.appendChild(ti);
    parentContainer.insertBefore(restList, afterDivRef);
  }
  if (!listEl.querySelector("li")) listEl.remove();
  setComposerCaretAtStart(div);
}

function exitComposerCodeBlock(preEl, { stripTrailingNewline = false } = {}) {
  if (stripTrailingNewline) {
    const codeRoot =
      Array.from(preEl.childNodes || []).find((n) => n.nodeType === 1 && n.tagName === "CODE") || preEl;
    const children = Array.from(codeRoot.childNodes || []);
    const last = children[children.length - 1];
    if (last?.nodeType === 1 && last.tagName === "BR") {
      const prev = children[children.length - 2];
      if (prev?.nodeType === 3 && prev.data.endsWith("\n")) {
        prev.data = prev.data.slice(0, -1);
      }
    } else if (last?.nodeType === 3 && last.data.endsWith("\n")) {
      last.data = last.data.slice(0, -1);
    }
  }
  const div = document.createElement("div");
  div.appendChild(document.createElement("br"));
  preEl.parentNode.insertBefore(div, preEl.nextSibling);
  setComposerCaret(div, 0);
}

function insertPlainTextIntoRange(range, text) {
  const norm = String(text || "").replace(/\r\n/g, "\n");
  range.deleteContents();
  const tn = document.createTextNode(norm);
  range.insertNode(tn);
  setComposerCaret(tn, tn.data.length);
}

function selectionCoversEntireComposer(range) {
  if (!range || range.collapsed) return false;
  const beforeR = document.createRange();
  beforeR.setStart(promptInputEl, 0);
  beforeR.setEnd(range.startContainer, range.startOffset);
  const afterR = document.createRange();
  afterR.setStart(range.endContainer, range.endOffset);
  afterR.setEnd(promptInputEl, promptInputEl.childNodes.length);

  const hasNonEmptyContent = (r) => {
    if (cleanComposerChars(r.toString()).trim()) return true;
    const frag = r.cloneContents();
    return Boolean(
      frag.querySelector?.("ul, ol, pre, code") &&
        cleanComposerChars(frag.textContent || "").trim(),
    );
  };
  return !hasNonEmptyContent(beforeR) && !hasNonEmptyContent(afterR);
}

function unwrapComposerCodeBlock(preEl, { preserveText = true } = {}) {
  const raw = preserveText ? extractComposerCodeBlockText(preEl) : "";
  if (!raw.replace(/\n/g, "")) {
    if (preEl.parentNode === promptInputEl && promptInputEl.childNodes.length === 1) {
      clearComposer();
      setComposerCaret(promptInputEl, 0);
    } else {
      const div = document.createElement("div");
      div.appendChild(document.createElement("br"));
      preEl.replaceWith(div);
      setComposerCaret(div, 0);
    }
    syncComposerEmptyState();
    updateSlashMenu();
    return;
  }

  const lines = raw.split("\n");
  const frag = document.createDocumentFragment();
  let firstDiv = null;
  for (const line of lines) {
    const div = document.createElement("div");
    if (line) div.appendChild(document.createTextNode(line));
    else div.appendChild(document.createElement("br"));
    if (!firstDiv) firstDiv = div;
    frag.appendChild(div);
  }
  preEl.replaceWith(frag);
  if (firstDiv) setComposerCaretAtStart(firstDiv);
  syncComposerEmptyState();
  updateSlashMenu();
}

function insertComposerLineBreak(range) {
  if (!range) return;
  if (!range.collapsed) range.deleteContents();

  let blockEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentNode;
  while (blockEl && blockEl !== promptInputEl && blockEl.tagName !== "DIV" && blockEl.tagName !== "P") {
    blockEl = blockEl.parentNode;
  }
  const isBlockWrapper = Boolean(
    blockEl && blockEl !== promptInputEl && (blockEl.tagName === "DIV" || blockEl.tagName === "P"),
  );

  const newDiv = document.createElement("div");

  if (isBlockWrapper) {
    if (range.startContainer.nodeType === 3) {
      const tn = range.startContainer;
      const raw = tn.data ?? tn.nodeValue ?? "";
      const head = raw.slice(0, range.startOffset);
      const tail = raw.slice(range.startOffset);
      if (tail) newDiv.appendChild(document.createTextNode(tail));
      let curDirect = tn;
      while (curDirect && curDirect.parentNode !== blockEl) curDirect = curDirect.parentNode;
      const kids = Array.from(blockEl.childNodes || []);
      const idx = kids.indexOf(curDirect);
      for (const s of kids.slice(idx + 1)) newDiv.appendChild(s);
      if (head) {
        if ("data" in tn) tn.data = head;
        else tn.nodeValue = head;
      } else {
        tn.remove();
      }
    } else {
      const kids = Array.from(blockEl.childNodes || []);
      const splitAt = range.startContainer === blockEl ? range.startOffset : kids.length;
      for (const s of kids.slice(splitAt)) newDiv.appendChild(s);
    }
    ensureComposerBlockNotEmpty(blockEl);
    ensureComposerBlockNotEmpty(newDiv);
    promptInputEl.insertBefore(newDiv, blockEl.nextSibling);
    setComposerCaretAtStart(newDiv);
  } else {
    const kids = Array.from(promptInputEl.childNodes || []);
    const isBlockNode = (n) => Boolean(n && n.nodeType === 1 && isComposerBlockTag(n.tagName));
    if (!kids.length) {
      const firstDiv = document.createElement("div");
      ensureComposerBlockNotEmpty(firstDiv);
      ensureComposerBlockNotEmpty(newDiv);
      promptInputEl.append(firstDiv, newDiv);
      setComposerCaretAtStart(newDiv);
    } else if (range.startContainer.nodeType === 3) {
      const tn = range.startContainer;
      const raw = tn.data ?? tn.nodeValue ?? "";
      const head = raw.slice(0, range.startOffset);
      const tail = raw.slice(range.startOffset);
      let directTn = tn;
      while (directTn && directTn.parentNode !== promptInputEl) directTn = directTn.parentNode;
      const idx = kids.indexOf(directTn);
      let endIdx = idx;
      while (endIdx + 1 < kids.length && !isBlockNode(kids[endIdx + 1])) endIdx += 1;
      const afterRef = endIdx + 1 < kids.length ? kids[endIdx + 1] : null;
      if (tail) newDiv.appendChild(document.createTextNode(tail));
      for (const s of kids.slice(idx + 1, endIdx + 1)) newDiv.appendChild(s);
      if (head) {
        if ("data" in tn) tn.data = head;
        else tn.nodeValue = head;
        ensureComposerBlockNotEmpty(newDiv);
        promptInputEl.insertBefore(newDiv, afterRef);
      } else {
        const firstDiv = document.createElement("div");
        firstDiv.appendChild(document.createElement("br"));
        tn.replaceWith(firstDiv);
        ensureComposerBlockNotEmpty(newDiv);
        promptInputEl.insertBefore(newDiv, firstDiv.nextSibling);
      }
      setComposerCaretAtStart(newDiv);
    } else {
      const splitAt = range.startContainer === promptInputEl ? range.startOffset : kids.length;
      let endIdx = Math.max(0, splitAt - 1);
      while (endIdx + 1 < kids.length && !isBlockNode(kids[endIdx + 1])) endIdx += 1;
      const afterRef = endIdx + 1 < kids.length ? kids[endIdx + 1] : null;
      for (const s of kids.slice(splitAt, endIdx + 1)) newDiv.appendChild(s);
      ensureComposerBlockNotEmpty(newDiv);
      promptInputEl.insertBefore(newDiv, afterRef);
      setComposerCaretAtStart(newDiv);
    }
  }
  syncComposerEmptyState();
  updateSlashMenu();
}

promptInputEl.addEventListener("input", (e) => {
  sanitizeComposerDom({ fromDelete: Boolean(e?.inputType?.startsWith("delete")) });
  tryApplyComposerInputRules(e);
  if (!e?.isComposing) {
    syncComposerSlashHighlights();
  }
  syncComposerEmptyState();
  updateSlashMenu();
  scheduleActiveComposerDraftSave();
});

promptInputEl.addEventListener("keyup", (e) => {
  if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
    updateSlashMenu();
  } else if (!e.isComposing && (e.key === " " || e.key === "Spacebar" || e.key === "Enter")) {
    tryApplyComposerInputRules({ inputType: "insertText", isComposing: false });
    syncComposerSlashHighlights();
  }
});

promptInputEl.addEventListener("compositionend", () => {
  tryApplyComposerInputRules({ inputType: "insertCompositionText", isComposing: false });
  syncComposerSlashHighlights();
  syncComposerEmptyState();
  scheduleActiveComposerDraftSave();
});

promptInputEl.addEventListener("click", () => {
  updateSlashMenu();
});

promptInputEl.addEventListener("blur", (e) => {
  const nextFocus = e.relatedTarget;
  if (safeNodeContains(slashMenuEl, nextFocus)) return;
  slashMenuEl.hidden = true;
});

promptInputEl.addEventListener("paste", (e) => {
  const pastedFiles = extractFilesFromDataTransfer(e.clipboardData);
  if (pastedFiles.length > 0) {
    e.preventDefault();
    for (const file of pastedFiles) {
      void attachLocalFile(file);
    }
    return;
  }

  e.preventDefault();
  const plain = e.clipboardData?.getData("text/plain") || "";
  if (!plain) return;

  const selInfo = getComposerSelectionRange();
  const range = selInfo?.range || (() => {
    const r = document.createRange();
    r.selectNodeContents(promptInputEl);
    r.collapse(false);
    return r;
  })();

  const inPre = closestInsideComposer(range.startContainer, "pre.composer-codeblock");
  const inInlineCode = closestInsideComposer(range.startContainer, "code.composer-inline-code");
  if (inPre || inInlineCode) {
    const clean = inInlineCode ? plain.replace(/\r?\n/g, " ") : plain;
    insertPlainTextIntoRange(range, clean);
    syncComposerEmptyState();
    updateSlashMenu();
    return;
  }

  const hasMd =
    /^\s*([-*+]|\d+\.)\s+/m.test(plain) ||
    /^```/m.test(plain) ||
    /`[^`\n]+`/.test(plain);

  if (hasMd) {
    range.deleteContents();
    const frag = parseMarkdownToComposerFragment(plain);
    const lastInserted = frag.lastChild;
    range.insertNode(frag);
    if (lastInserted) setComposerCaretAtEnd(lastInserted);
  } else {
    insertPlainTextIntoRange(range, plain);
  }
  syncComposerSlashHighlights();
  syncComposerEmptyState();
  updateSlashMenu();
});

const composerCardDropEl = document.getElementById("composer-card");
composerCardDropEl?.addEventListener("dragover", (e) => {
  if (e.dataTransfer?.types && [...e.dataTransfer.types].includes("Files")) {
    e.preventDefault();
  }
});
composerCardDropEl?.addEventListener("drop", (e) => {
  const droppedFiles = extractFilesFromDataTransfer(e.dataTransfer);
  if (!droppedFiles.length) return;
  e.preventDefault();
  for (const file of droppedFiles) {
    void attachLocalFile(file);
  }
});

promptInputEl.addEventListener("keydown", (e) => {
  if (!slashMenuEl.hidden) {
    const items = [...slashMenuEl.querySelectorAll(".slash-item")];
    if (items.length && e.key === "ArrowDown") {
      e.preventDefault();
      state.slashIndex = (state.slashIndex + 1) % items.length;
      syncSlashMenuSelection();
      return;
    }
    if (items.length && e.key === "ArrowUp") {
      e.preventDefault();
      state.slashIndex = (state.slashIndex - 1 + items.length) % items.length;
      syncSlashMenuSelection();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      slashMenuEl.hidden = true;
      syncAndroidBackState();
      return;
    }
    if (items.length && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey))) {
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229) return;
      items[state.slashIndex]?.click();
      return;
    }
  }

  // IME safety guard per modern-web-guidance (never intercept confirming Enter)
  if (e.key === "Enter" && (e.isComposing || e.keyCode === 229)) {
    return;
  }

  const selInfo = getComposerSelectionRange();
  const range = selInfo?.range || null;

  // Cmd/Ctrl + Enter always sends / queues
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    handleSendOrCancelClick({ fromKeyboard: true });
    return;
  }

  // Escape right out of an inline code chip on ArrowRight at its very end
  if (e.key === "ArrowRight" && range?.collapsed) {
    const inlineCode = closestInsideComposer(range.startContainer, "code.composer-inline-code");
    if (inlineCode) {
      const tailCheck = document.createRange();
      tailCheck.setStart(range.startContainer, range.startOffset);
      tailCheck.setEnd(inlineCode, inlineCode.childNodes.length);
      if (!tailCheck.toString().replace(/\u200B/g, "")) {
        const next = inlineCode.nextSibling;
        if (!next || next.nodeType !== 3) {
          e.preventDefault();
          const zwsp = document.createTextNode("\u200B");
          inlineCode.parentNode.insertBefore(zwsp, next);
          setComposerCaret(zwsp, 1);
          return;
        }
      }
    }
  }

  // Backtick wrap on non-collapsed selection outside code blocks
  if (e.key === "`" && !e.ctrlKey && !e.metaKey && !e.altKey && range && !range.collapsed) {
    if (!closestInsideComposer(range.commonAncestorContainer, "pre, code.composer-inline-code")) {
      const selected = range.toString().replace(/\u200B/g, "");
      if (selected) {
        e.preventDefault();
        range.deleteContents();
        if (selected.includes("\n")) {
          const pre = buildComposerCodeBlockEl(selected, "");
          range.insertNode(pre);
          setComposerCaretAtEnd(pre.firstElementChild || pre);
        } else {
          const codeEl = buildComposerInlineCodeEl(selected);
          const zwsp = document.createTextNode("\u200B");
          const frag = document.createDocumentFragment();
          frag.append(codeEl, zwsp);
          range.insertNode(frag);
          setComposerCaret(zwsp, 1);
        }
        syncComposerEmptyState();
        updateSlashMenu();
        return;
      }
    }
  }

  // Tab / Shift+Tab inside codeblocks and lists
  if (e.key === "Tab" && range) {
    const inPre = closestInsideComposer(range.startContainer, "pre.composer-codeblock");
    if (inPre) {
      e.preventDefault();
      insertPlainTextIntoRange(range, "  ");
      return;
    }
    const li = closestInsideComposer(range.startContainer, "li");
    if (li) {
      e.preventDefault();
      if (e.shiftKey) {
        liftComposerListItem(li);
      } else {
        const prevLi = li.previousElementSibling;
        const parentList = li.parentElement;
        if (prevLi?.tagName === "LI" && parentList) {
          let sub = Array.from(prevLi.children).find((c) => c.tagName === "UL" || c.tagName === "OL");
          if (!sub) {
            sub = document.createElement(parentList.tagName.toLowerCase());
            prevLi.appendChild(sub);
          }
          sub.appendChild(li);
          setComposerCaretAtEnd(li);
        }
      }
      syncComposerEmptyState();
      return;
    }
  }

  // Backspace / Delete cleanup for entire selection, codeblocks, inline code, and list items
  if ((e.key === "Backspace" || e.key === "Delete") && range) {
    if (!range.collapsed) {
      if (selectionCoversEntireComposer(range)) {
        e.preventDefault();
        clearComposer();
        setComposerCaret(promptInputEl, 0);
        return;
      }
      const inPre = closestInsideComposer(range.commonAncestorContainer, "pre.composer-codeblock");
      if (inPre) {
        const beforeR = document.createRange();
        beforeR.setStart(inPre, 0);
        beforeR.setEnd(range.startContainer, range.startOffset);
        const afterR = document.createRange();
        afterR.setStart(range.endContainer, range.endOffset);
        afterR.setEnd(inPre, inPre.childNodes.length);
        const remaining = cleanComposerChars(beforeR.toString() + afterR.toString()).replace(/\n/g, "");
        if (!remaining) {
          e.preventDefault();
          unwrapComposerCodeBlock(inPre, { preserveText: false });
          return;
        }
      }
    } else if (e.key === "Backspace") {
      const inlineCode = closestInsideComposer(range.startContainer, "code.composer-inline-code");
      if (inlineCode && !cleanComposerChars(inlineCode.textContent || "")) {
        e.preventDefault();
        const nextSib = inlineCode.nextSibling;
        const parent = inlineCode.parentNode;
        inlineCode.remove();
        if (nextSib?.nodeType === 3) setComposerCaret(nextSib, 0);
        else if (parent) setComposerCaret(parent, 0);
        sanitizeComposerDom({ fromDelete: true });
        syncComposerEmptyState();
        updateSlashMenu();
        return;
      }

      const inPre = closestInsideComposer(range.startContainer, "pre.composer-codeblock");
      if (inPre) {
        const isEmptyPre = !extractComposerCodeBlockText(inPre).replace(/\n/g, "");
        if (isEmptyPre) {
          e.preventDefault();
          unwrapComposerCodeBlock(inPre, { preserveText: false });
          return;
        }
        const before = document.createRange();
        before.setStart(inPre, 0);
        before.setEnd(range.startContainer, range.startOffset);
        const hasBrBefore = Boolean(before.cloneContents().querySelector?.("br"));
        if (!hasBrBefore && !cleanComposerChars(before.toString())) {
          e.preventDefault();
          unwrapComposerCodeBlock(inPre, { preserveText: true });
          return;
        }
      }

      const li = closestInsideComposer(range.startContainer, "li");
      if (li && !closestInsideComposer(range.startContainer, "code.composer-inline-code")) {
        const before = document.createRange();
        before.setStart(li, 0);
        before.setEnd(range.startContainer, range.startOffset);
        const hasInlineBefore = Array.from(before.cloneContents().querySelectorAll?.("code, br") || []).length > 0;
        if (!hasInlineBefore && !before.toString().replace(/\u200B/g, "")) {
          e.preventDefault();
          liftComposerListItem(li);
          syncComposerEmptyState();
          return;
        }
      }
    }
  }

  if (e.key === "Enter" && range) {
    const inPre = closestInsideComposer(range.startContainer, "pre.composer-codeblock");
    if (inPre) {
      e.preventDefault();
      if (e.shiftKey) {
        exitComposerCodeBlock(inPre);
        syncComposerEmptyState();
        return;
      }
      const codeRoot =
        Array.from(inPre.childNodes || []).find((n) => n.nodeType === 1 && n.tagName === "CODE") || inPre;
      const beforeR = document.createRange();
      beforeR.setStart(codeRoot, 0);
      beforeR.setEnd(range.startContainer, range.startOffset);
      const afterR = document.createRange();
      afterR.setStart(range.startContainer, range.startOffset);
      afterR.setEnd(codeRoot, codeRoot.childNodes.length);

      const beforeText = cleanComposerChars(beforeR.toString());
      const afterText = cleanComposerChars(afterR.toString());
      const trailingBr = Array.from(codeRoot.childNodes || []).pop();
      const atVisualEnd =
        !afterText &&
        (afterR.cloneContents().childNodes.length === 0 ||
          (trailingBr?.tagName === "BR" && afterR.cloneContents().childNodes.length === 1));

      if (atVisualEnd && beforeText.endsWith("\n") && beforeText.length > 1) {
        exitComposerCodeBlock(inPre, { stripTrailingNewline: true });
        syncComposerEmptyState();
        return;
      }

      range.deleteContents();
      const nl = document.createTextNode("\n");
      range.insertNode(nl);
      if (atVisualEnd && !Array.from(codeRoot.childNodes || []).some((n) => n.tagName === "BR" && n === codeRoot.lastChild)) {
        codeRoot.appendChild(document.createElement("br"));
      }
      setComposerCaret(nl, 1);
      syncComposerEmptyState();
      return;
    }

    const li = closestInsideComposer(range.startContainer, "li");
    if (li) {
      e.preventDefault();
      const ownText = Array.from(li.childNodes || [])
        .filter((n) => !(n.nodeType === 1 && (n.tagName === "UL" || n.tagName === "OL")))
        .map((n) => (n.nodeType === 1 && n.tagName === "BR" ? "" : cleanComposerChars(n.textContent || "")))
        .join("");

      if (!ownText) {
        liftComposerListItem(li);
        syncComposerEmptyState();
        return;
      }

      const splitR = document.createRange();
      splitR.setStart(range.startContainer, range.startOffset);
      const firstSub = Array.from(li.childNodes || []).find(
        (n) => n.nodeType === 1 && (n.tagName === "UL" || n.tagName === "OL"),
      );
      if (firstSub) splitR.setEndBefore(firstSub);
      else splitR.setEnd(li, li.childNodes.length);

      const extracted = splitR.extractContents();
      const newLi = document.createElement("li");
      newLi.appendChild(extracted);
      ensureComposerBlockNotEmpty(newLi);
      ensureComposerBlockNotEmpty(li);
      li.parentNode.insertBefore(newLi, li.nextSibling);
      setComposerCaretAtStart(newLi);
      syncComposerEmptyState();
      return;
    }

    // Enter on ```[lang] opens a live codeblock right in place
    if (range.collapsed) {
      const topLine = getCurrentTopLineInfo(range);
      if (topLine) {
        const fenceEnterM = /^```([a-zA-Z0-9_+#.-]*)$/.exec(topLine.textBeforeCaret.trim());
        if (fenceEnterM) {
          e.preventDefault();
          const pre = document.createElement("pre");
          pre.className = "composer-codeblock";
          if (fenceEnterM[1]) pre.setAttribute("data-lang", fenceEnterM[1]);
          const code = document.createElement("code");
          pre.appendChild(code);
          topLine.convertToElement(pre, code);
          setComposerCaretAtStart(code);
          syncComposerEmptyState();
          updateSlashMenu();
          return;
        }
      }
    }

    if (e.shiftKey || !state.settings.enterToSend || isCoarseTouchDevice()) {
      e.preventDefault();
      insertComposerLineBreak(range);
      return;
    }

    e.preventDefault();
    handleSendOrCancelClick({ fromKeyboard: true });
  }
});

btnSendEl.addEventListener("click", () => handleSendOrCancelClick({ fromKeyboard: false }));
btnStopEl?.addEventListener("click", cancelActiveTurn);

// Live Session Lifecycle & WebSocket Subscription
let acpWs = null;
let acpReconnectTimer = null;
let remoteInventoryRefreshTimer = null;

async function refreshRemoteInventoryState() {
  try {
    const boot = await apiFetch("/api/bootstrap");
    if (Array.isArray(boot.nodes)) state.nodes = boot.nodes;
    if (typeof boot.localNodeLabel === "string") state.localNodeLabel = boot.localNodeLabel;
    if (boot.nodeDefaults && typeof boot.nodeDefaults === "object") {
      state.nodeDefaults = boot.nodeDefaults;
    }
    if (boot.skillCommandsByNode && typeof boot.skillCommandsByNode === "object") {
      state.skillCommandsByNode = boot.skillCommandsByNode;
    }
    if (Array.isArray(boot.workspaces)) state.workspaces = boot.workspaces;
    if (Array.isArray(boot.projects)) state.projects = boot.projects;
    const prevActiveProjKey = state.activeSession?.projectKey || "";
    const prevActiveProjName = state.activeSession?.projectName || "";
    const prevActiveCwd = state.activeSession?.cwd || "";
    if (Array.isArray(boot.sessions)) {
      state.sessions = boot.sessions.map((s) => {
        const cached = state.loadedCache.get(s.sessionId);
        if (!cached) return s;
        cached.projectId = s.projectId || "";
        cached.projectName = s.projectName || "";
        cached.projectKey = s.projectKey || "__unassigned__";
        cached.projectCwd = s.projectCwd || "";
        cached.projectWorkspacePaths = Array.isArray(s.projectWorkspacePaths)
          ? [...s.projectWorkspacePaths]
          : [];
        if (s.cwd !== undefined) cached.cwd = s.cwd;
        return {
          ...s,
          ...(typeof cached.busy === "boolean"
            ? { busy: cached.busy, busyStartedAt: cached.busy ? cached.busyStartedAt || null : null }
            : {}),
          ...(cached.hasCustomTitle && cached.title ? { title: cached.title, hasCustomTitle: true } : {}),
        };
      });
    }
    renderSidebarNodesStatus();
    renderSidebarDeviceFilter();
    renderWorkspaceFilterMenu();
    renderChatList();
    if (state.activeChatId && state.activeSession) {
      const updatedActive = state.sessions.find((s) => s.sessionId === state.activeChatId);
      if (updatedActive) {
        state.activeSession.projectId = updatedActive.projectId || "";
        state.activeSession.projectName = updatedActive.projectName || "";
        state.activeSession.projectKey = updatedActive.projectKey || "__unassigned__";
        state.activeSession.projectCwd = updatedActive.projectCwd || "";
        state.activeSession.projectWorkspacePaths = Array.isArray(updatedActive.projectWorkspacePaths)
          ? [...updatedActive.projectWorkspacePaths]
          : [];
        if (updatedActive.cwd !== undefined) state.activeSession.cwd = updatedActive.cwd;
        if (activeChatCwdEl) {
          activeChatCwdEl.textContent = formatActiveChatSubtitle(state.activeSession);
          activeChatCwdEl.title = formatActiveChatSubtitleTitle(state.activeSession);
        }
        syncActiveChatHeaderControls();
        const nextProjKey = state.activeSession.projectKey || "";
        const nextProjName = state.activeSession.projectName || "";
        const nextCwd = state.activeSession.cwd || "";
        const projChanged = nextProjKey !== prevActiveProjKey || nextProjName !== prevActiveProjName;
        const cwdChanged = nextCwd !== prevActiveCwd;
        if (projChanged || cwdChanged) {
          clearEnvCacheForSession(state.activeChatId);
          state.envState.data = null;
          state.envState.dataKey = null;
          state.envState.dataRef = null;
          if (cwdChanged) {
            subscribeWsToActive();
          }
          if (state.activeInspectorTab === "environment") {
            refreshEnvironment({ force: true });
          } else if (cwdChanged && state.activeInspectorTab === "changes") {
            refreshChanges({ force: true });
          } else if (cwdChanged && state.activeInspectorTab === "files") {
            refreshFileTree({ force: true });
          } else if (state.activeInspectorTab === "changes" || state.activeInspectorTab === "files") {
            renderWorkspacePanel();
          }
        }
      }
    }
    syncSendButtonState();
    if (state.draftNewChat) {
      reconcileDraftProjectState();
      syncComposerControls();
      renderMessages({ preserveScroll: false });
      renderAcpStatus();
    }
    if (state.inSettings && state.activeSettingsPanel === "devices") renderDevicesPanel();
  } catch {
    // Ignore transient inventory refresh error
  }
}

function scheduleRemoteInventoryRefresh(delayMs = 250) {
  if (remoteInventoryRefreshTimer) clearTimeout(remoteInventoryRefreshTimer);
  remoteInventoryRefreshTimer = window.setTimeout(() => {
    remoteInventoryRefreshTimer = null;
    void refreshRemoteInventoryState();
  }, delayMs);
}

function subscribeWsToActive() {
  if (acpWs?.readyState === WebSocket.OPEN) {
    acpWs.send(
      JSON.stringify({
        type: "subscribe",
        sessionId: state.activeChatId,
        cwd: getActiveCwd(),
        provider: getActiveProvider(),
        nodeId: getActiveNodeId(),
      }),
    );
  }
}

let changesRefreshDebounce = null;
function scheduleChangesRefresh() {
  if (changesRefreshDebounce) clearTimeout(changesRefreshDebounce);
  changesRefreshDebounce = window.setTimeout(() => {
    refreshChanges({ force: true });
    refreshFileTree({ force: true });
  }, 400);
}

function isViewingSession(sessionId) {
  return Boolean(
    sessionId &&
      sessionId === state.activeChatId &&
      !state.inUsage &&
      !document.hidden,
  );
}

function clearUnreadForActiveSession() {
  if (state.activeChatId && !state.inUsage && !document.hidden) {
    if (state.unreadChats.delete(state.activeChatId)) {
      renderChatList();
    }
  }
}

function applyThreadSwitchedToSession(sess, payload) {
  if (!sess || !payload) return;
  if (typeof payload.provider === "string" && payload.provider) sess.provider = payload.provider;
  if (typeof payload.activeSessionId === "string" && payload.activeSessionId) {
    sess.activeSessionId = payload.activeSessionId;
  }
  if (Array.isArray(payload.configOptions)) {
    sess.configOptions = payload.configOptions;
    if ((sess.provider || "agy") === "agy") {
      cacheAgyConfigOptions(payload.configOptions, getSessionNodeId(sess));
    }
  }
  if (Array.isArray(payload.availableCommands)) sess.availableCommands = payload.availableCommands;
  if (payload.modelState !== undefined) sess.modelState = payload.modelState;
  if (payload.thread && typeof payload.thread === "object") {
    sess.thread = payload.thread;
    sess.providers = payload.thread.providers || sess.providers;
    sess.segmentCount = payload.thread.segmentCount || sess.segmentCount;
    sess.canDelete = Boolean(payload.thread.canDelete);
    sess.isStitched = true;
  }
  sess.acpAttached = true;
  if (payload.banner?.id) {
    if (!Array.isArray(sess.messages)) sess.messages = [];
    if (!sess.messages.some((m) => m.id === payload.banner.id)) {
      sess.messages.push(payload.banner);
    }
  }
  const listItem = state.sessions.find((s) => s.sessionId === sess.sessionId);
  if (listItem) {
    listItem.provider = sess.provider;
    if (sess.activeSessionId) listItem.activeSessionId = sess.activeSessionId;
    if (sess.providers) listItem.providers = sess.providers;
    if (sess.segmentCount) listItem.segmentCount = sess.segmentCount;
    listItem.isStitched = true;
    listItem.canDelete = Boolean(sess.canDelete);
    listItem.updatedAt = new Date().toISOString();
  }
  if (state.pendingBackendSwitch?.sessionId === sess.sessionId) {
    state.pendingBackendSwitch = null;
    state.openCodeDraftModel = "";
    state.openCodeDraftEffort = "";
    state.openCodeDraftMode = "";
    state.pendingNewChatModelState = null;
  }
  if (state.activeChatId === sess.sessionId) {
    renderHandoffStageBar();
    subscribeWsToActive();
    syncComposerControls();
    renderAcpStatus();
    syncSendButtonState();
    renderMessages({ preserveScroll: true });
    renderChatList();
    if (state.activeInspectorTab === "environment") refreshEnvironment({ force: true });
  } else {
    renderChatList();
  }
}

function mergeDiskPageIntoSession(sess, page) {
  if (!sess || !page || sess.busy) return { assistantUpdated: false, changed: false };
  const incoming = Array.isArray(page.messages) ? page.messages : [];
  const segPref = typeof page.segmentPrefix === "string" ? page.segmentPrefix : "";
  const stripPref = (id) => {
    const raw = String(id || "");
    if (!segPref) return raw;
    return raw.startsWith(segPref) ? raw.slice(segPref.length) : "";
  };
  let assistantUpdated = false;
  let changed = false;
  let prevLiveTailDurationMs = 0;
  let prevLiveTailTtftMs = 0;
  let prevLiveTailMetrics = null;

  if (incoming.length) {
    // Strip trailing ephemeral live messages (`msg-*`) once canonical disk `turn-*` messages cover that tail
    const hasCanonicalIncoming = incoming.some((m) => /^turn-\d+-m-\d+$/.test(stripPref(m.id)));
    if (hasCanonicalIncoming && sess.messages.length) {
      let baseBoundary = -1;
      if (segPref) {
        for (let i = 0; i < sess.messages.length; i++) {
          if (!String(sess.messages[i]?.id || "").startsWith(segPref)) {
            baseBoundary = i;
          }
        }
      } else {
        for (let i = 0; i < sess.messages.length; i++) {
          const m = sess.messages[i];
          if (m?.role === "fork_banner" || String(m?.id || "").startsWith("fork:")) {
            baseBoundary = i;
          } else {
            break;
          }
        }
      }
      let lastCanonicalIdx = baseBoundary;
      let maxCanonicalTurn = -1;
      for (let i = Math.max(0, baseBoundary + 1); i < sess.messages.length; i++) {
        const tm = /^turn-(\d+)-m-\d+$/.exec(stripPref(sess.messages[i].id));
        if (tm) {
          lastCanonicalIdx = i;
          maxCanonicalTurn = Math.max(maxCanonicalTurn, Number(tm[1]));
        }
      }
      const trailingStart = lastCanonicalIdx + 1;
      const trailingLive = sess.messages.slice(trailingStart);
      if (trailingLive.length && trailingLive.every((m) => EPHEMERAL_LIVE_MSG_ID_RE.test(stripPref(m.id)))) {
        const incomingMaxTurn = incoming.reduce((mx, m) => {
          const tm = /^turn-(\d+)-m-\d+$/.exec(stripPref(m.id));
          return tm ? Math.max(mx, Number(tm[1])) : mx;
        }, -1);
        const liveUsers = trailingLive.filter((m) => m.role === "user");
        const diskUsers = incoming.filter((m) => m.role === "user");
        const lastLiveUser = liveUsers[liveUsers.length - 1];
        const lastDiskUser = diskUsers[diskUsers.length - 1];
        const liveTxt = (lastLiveUser?.text || "").trim();
        const diskTxt = (lastDiskUser?.text || "").trim();
        const liveUserMatchedOnDisk =
          !lastLiveUser ||
          (Boolean(diskTxt) &&
            (diskTxt === liveTxt ||
              diskTxt.includes(liveTxt) ||
              (liveTxt !== "(Attached context)" && liveTxt.includes(diskTxt))));
        if (incomingMaxTurn > maxCanonicalTurn && liveUserMatchedOnDisk) {
          for (let li = trailingLive.length - 1; li >= 0; li--) {
            const lm = trailingLive[li];
            if (lm?.role === "assistant") {
              if (typeof lm.durationMs === "number" && lm.durationMs > 0) {
                prevLiveTailDurationMs = lm.durationMs;
              }
              if (typeof lm.ttftMs === "number" && lm.ttftMs > 0) {
                prevLiveTailTtftMs = lm.ttftMs;
              } else if (typeof lm.turnMetrics?.ttftMs === "number" && lm.turnMetrics.ttftMs > 0) {
                prevLiveTailTtftMs = lm.turnMetrics.ttftMs;
              }
              if (lm.turnMetrics && typeof lm.turnMetrics === "object") {
                prevLiveTailMetrics = lm.turnMetrics;
              }
              break;
            }
          }
          sess.messages.splice(trailingStart);
          changed = true;
        }
      }
    }

    const byId = new Map();
    sess.messages.forEach((m, idx) => byId.set(m.id, idx));
    for (const rawM of incoming) {
      let m = rawM;
      const hitIdx = byId.get(m.id);
      if (hitIdx !== undefined) {
        const prev = sess.messages[hitIdx];
        if (m.role === "assistant") {
          const prevDur = typeof prev?.durationMs === "number" && prev.durationMs > 0 ? prev.durationMs : 0;
          const nextDur = typeof m.durationMs === "number" && m.durationMs > 0 ? m.durationMs : 0;
          if (prevDur > 0 && !(nextDur >= prevDur)) {
            m = { ...m, durationMs: prevDur };
          }
          const prevTtft = typeof prev?.ttftMs === "number" && prev.ttftMs > 0 ? prev.ttftMs : prev?.turnMetrics?.ttftMs || 0;
          const nextTtft = typeof m.ttftMs === "number" && m.ttftMs > 0 ? m.ttftMs : m.turnMetrics?.ttftMs || 0;
          if (prevTtft > 0 && !(nextTtft > 0)) {
            m = {
              ...m,
              ttftMs: prevTtft,
              ...(m.turnMetrics ? { turnMetrics: { ...m.turnMetrics, ttftMs: prevTtft } } : prev?.turnMetrics ? { turnMetrics: { ...prev.turnMetrics, ttftMs: prevTtft } } : {}),
            };
          } else if (!m.turnMetrics && prev?.turnMetrics) {
            m = { ...m, turnMetrics: prev.turnMetrics };
          }
          const prevBlocks = prev?.blocks || [];
          const nextBlocks = m.blocks || [];
          const resolvedDur = typeof m.durationMs === "number" && m.durationMs > 0 ? m.durationMs : 0;
          if (
            prevBlocks.length !== nextBlocks.length ||
            (nextBlocks.length > 0 &&
              nextBlocks[nextBlocks.length - 1]?.markdown !== prevBlocks[prevBlocks.length - 1]?.markdown) ||
            prevDur !== resolvedDur ||
            JSON.stringify(prev?.turnMetrics || null) !== JSON.stringify(m.turnMetrics || null)
          ) {
            assistantUpdated = true;
            changed = true;
          }
        }
        sess.messages[hitIdx] = m;
      } else {
        if (m.role === "assistant") assistantUpdated = true;
        changed = true;
        byId.set(m.id, sess.messages.length);
        sess.messages.push(m);
      }
    }
    if (prevLiveTailDurationMs > 0 || prevLiveTailTtftMs > 0 || prevLiveTailMetrics) {
      for (let i = sess.messages.length - 1; i >= 0; i--) {
        const tm = sess.messages[i];
        if (!tm) continue;
        if (tm.role === "user") break;
        if (tm.role === "assistant") {
          let nextTm = tm;
          let patched = false;
          if (prevLiveTailDurationMs > 0 && !(Number(nextTm.durationMs) >= prevLiveTailDurationMs)) {
            nextTm = { ...nextTm, durationMs: prevLiveTailDurationMs };
            patched = true;
          }
          if (prevLiveTailTtftMs > 0 && !(Number(nextTm.ttftMs) > 0)) {
            nextTm = { ...nextTm, ttftMs: prevLiveTailTtftMs };
            patched = true;
          }
          if (prevLiveTailMetrics || prevLiveTailTtftMs > 0) {
            const mergedMetrics = nextTm.turnMetrics
              ? {
                  ...nextTm.turnMetrics,
                  ...(prevLiveTailTtftMs > 0 && !(nextTm.turnMetrics.ttftMs > 0)
                    ? { ttftMs: prevLiveTailTtftMs }
                    : {}),
                  ...(prevLiveTailMetrics?.outputTokPerSec > 0 && !(nextTm.turnMetrics.outputTokPerSec > 0) && !nextTm.turnMetrics.hasToolCalls && (nextTm.turnMetrics.steps || 1) <= 1
                    ? { outputTokPerSec: prevLiveTailMetrics.outputTokPerSec }
                    : {}),
                }
              : prevLiveTailMetrics
                ? { ...prevLiveTailMetrics }
                : prevLiveTailTtftMs > 0
                  ? { ttftMs: prevLiveTailTtftMs }
                  : null;
            if (mergedMetrics && JSON.stringify(mergedMetrics) !== JSON.stringify(nextTm.turnMetrics || null)) {
              nextTm = { ...nextTm, turnMetrics: mergedMetrics };
              patched = true;
            }
          }
          if (patched) {
            sess.messages[i] = nextTm;
            assistantUpdated = true;
            changed = true;
          }
          break;
        }
      }
    }
  }
  if (page.liveChecklist !== undefined) sess.liveChecklist = page.liveChecklist;
  if (page.usage !== undefined && page.usage !== null) sess.usage = page.usage;
  if (page.lastModelId) sess.lastModelId = page.lastModelId;
  if (page.modelState && typeof page.modelState === "object") sess.modelState = page.modelState;
  return { assistantUpdated, changed };
}

let acpReconnectAttempts = 0;
let hasOpenedAcpWs = false;
let appBackgrounded = false;

function suspendAcpWebSocketForBackground() {
  appBackgrounded = true;
  if (acpReconnectTimer) {
    window.clearTimeout(acpReconnectTimer);
    acpReconnectTimer = null;
  }
  if (acpWs) {
    const wsToClose = acpWs;
    acpWs = null;
    try {
      wsToClose.close(1000, "backgrounded");
    } catch {
      // Ignore close error
    }
  }
}

function resumeAcpWebSocketFromBackground() {
  const wasBg = appBackgrounded;
  appBackgrounded = false;
  if (acpReconnectTimer) {
    window.clearTimeout(acpReconnectTimer);
    acpReconnectTimer = null;
  }
  acpReconnectAttempts = 0;
  if (!acpWs || acpWs.readyState > WebSocket.OPEN) {
    connectAcpWebSocket();
  } else if (wasBg && state.activeSession?.sessionId && state.loadedCache.has(state.activeSession.sessionId)) {
    void reconcileCachedSession(state.activeSession.sessionId, state.activeSession.cwd || "");
  }
}

function applyTailPatchToSession(sess, tailPatch) {
  if (!sess || !tailPatch || typeof tailPatch !== "object") {
    return { ok: false, applied: false };
  }
  if (!Array.isArray(sess.messages)) sess.messages = [];
  let lastUserIdx = -1;
  for (let mi = sess.messages.length - 1; mi >= 0; mi--) {
    if (sess.messages[mi]?.role === "user") {
      lastUserIdx = mi;
      break;
    }
  }
  const msgId = tailPatch.messageId;
  if (!msgId) return { ok: false, applied: false };
  const targetIdx = sess.messages.findIndex((m, mi) => mi > lastUserIdx && m?.id === msgId);
  const targetMsg = targetIdx >= 0 ? sess.messages[targetIdx] : null;

  if (tailPatch.op === "append_text") {
    if (!targetMsg || !Array.isArray(targetMsg.blocks)) {
      return { ok: false, applied: false };
    }
    if (targetMsg.blocks.length !== tailPatch.blockCount) {
      return { ok: false, applied: false };
    }
    const blk = targetMsg.blocks[tailPatch.blockIndex];
    if (!blk || blk.type !== tailPatch.blockType) {
      return { ok: false, applied: false };
    }
    if (tailPatch.blockType === "thinking") {
      const cur = String(blk.text || "");
      if (cur.length !== tailPatch.prevLen) return { ok: false, applied: false };
      blk.text = cur + String(tailPatch.text || "");
      return { ok: true, applied: true };
    }
    if (tailPatch.blockType === "prose") {
      const cur = String(blk.markdown || "");
      if (cur.length !== tailPatch.prevLen) return { ok: false, applied: false };
      blk.markdown = cur + String(tailPatch.text || "");
      return { ok: true, applied: true };
    }
    return { ok: false, applied: false };
  }

  if (tailPatch.op === "set_block") {
    const nextBlk = tailPatch.block;
    if (!nextBlk || typeof nextBlk !== "object") {
      return { ok: false, applied: false };
    }
    if (!targetMsg) {
      if (tailPatch.blockIndex === 0 && tailPatch.blockCount === 1) {
        sess.messages.push({ id: msgId, role: "assistant", blocks: [nextBlk] });
        return { ok: true, applied: true };
      }
      return { ok: false, applied: false };
    }
    if (!Array.isArray(targetMsg.blocks)) targetMsg.blocks = [];
    if (
      tailPatch.blockIndex >= 0 &&
      tailPatch.blockIndex < targetMsg.blocks.length &&
      targetMsg.blocks.length === tailPatch.blockCount
    ) {
      targetMsg.blocks[tailPatch.blockIndex] = nextBlk;
      return { ok: true, applied: true };
    }
    if (
      tailPatch.blockIndex === targetMsg.blocks.length &&
      tailPatch.blockCount === targetMsg.blocks.length + 1
    ) {
      targetMsg.blocks.push(nextBlk);
      return { ok: true, applied: true };
    }
    return { ok: false, applied: false };
  }

  return { ok: false, applied: false };
}

function connectAcpWebSocket() {
  if (appBackgrounded) return;
  if (acpWs && acpWs.readyState <= WebSocket.OPEN) return;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const qs = new URLSearchParams();
  qs.set("nodes", "1");
  qs.set("deltas", "1");
  if (state.activeChatId) {
    qs.set("sessionId", state.activeChatId);
    qs.set("cwd", getActiveCwd());
    qs.set("provider", getActiveProvider());
    const nid = getActiveNodeId();
    if (nid !== "local") qs.set("nodeId", nid);
  }
  const ws = new WebSocket(`${proto}//${window.location.host}/ws/acp?${qs.toString()}`);
  acpWs = ws;

  ws.addEventListener("open", () => {
    const isReconnect = hasOpenedAcpWs;
    hasOpenedAcpWs = true;
    acpReconnectAttempts = 0;
    subscribeWsToActive();
    const toReconcile = new Map();
    if (
      state.activeSession?.sessionId &&
      state.loadedCache.has(state.activeSession.sessionId) &&
      (isReconnect || state.activeSession.busy)
    ) {
      toReconcile.set(state.activeSession.sessionId, state.activeSession.cwd || "");
    }
    for (const [sid, s] of state.loadedCache.entries()) {
      if (s?.busy && !toReconcile.has(sid)) {
        toReconcile.set(sid, s.cwd || "");
      }
    }
    for (const [sid, sCwd] of toReconcile.entries()) {
      reconcileCachedSession(sid, sCwd);
    }
  });

  ws.addEventListener("message", (ev) => {
    let evt;
    try {
      evt = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (evt.type === "acp_status") {
      const prevProviders = state.providers || {};
      if (evt.providers && typeof evt.providers === "object") {
        state.providers = evt.providers;
      }
      let catalogsUpdated = false;
      if (evt.providerCatalogs && typeof evt.providerCatalogs === "object") {
        for (const [provKey, cat] of Object.entries(evt.providerCatalogs)) {
          if (cat && Array.isArray(cat.configOptions) && cat.configOptions.length) {
            state.providerCatalogs[provKey] = cat;
            catalogsUpdated = true;
          }
        }
      }
      const prevConnected = Boolean(state.acpStatus?.connected);
      state.acpStatus = evt.status;
      if (evt.server && typeof evt.server === "object") {
        state.serverInfo = evt.server;
      }
      const agyDisconnected = Boolean(evt.status && !evt.status.connected);
      const ocDisconnected = Boolean(prevProviders.opencode?.connected && state.providers?.opencode?.connected === false);
      let clearedBusy = false;
      if (agyDisconnected || ocDisconnected) {
        for (const s of state.loadedCache.values()) {
          if (s.nodeId && s.nodeId !== "local") continue;
          const sProv = s.provider || "agy";
          const lost = (sProv === "agy" && agyDisconnected) || (sProv === "opencode" && ocDisconnected);
          if (!lost) continue;
          if (s.busy) clearedBusy = true;
          s.acpAttached = false;
          s.busy = false;
          s.compacting = false;
          s.pendingPermissions = [];
          s.pendingQuestions = [];
          s.queuedMessages = [];
          const li = state.sessions.find((item) => item.sessionId === s.sessionId);
          if (li && (li.busy || li.pendingPermissionCount || li.pendingQuestionCount)) {
            li.busy = false;
            li.busyStartedAt = null;
            li.pendingPermissionCount = 0;
            li.pendingQuestionCount = 0;
            li._seenPermReqIds?.clear?.();
            li._seenQuestReqIds?.clear?.();
          }
        }
        for (const li of state.sessions) {
          if (li.nodeId && li.nodeId !== "local") continue;
          const sProv = li.provider || "agy";
          const lost = (sProv === "agy" && agyDisconnected) || (sProv === "opencode" && ocDisconnected);
          if (lost && (li.busy || li.pendingPermissionCount || li.pendingQuestionCount)) {
            if (li.busy) clearedBusy = true;
            li.busy = false;
            li.busyStartedAt = null;
            li.pendingPermissionCount = 0;
            li.pendingQuestionCount = 0;
            li._seenPermReqIds?.clear?.();
            li._seenQuestReqIds?.clear?.();
          }
        }
      }
      renderAcpStatus();
      if (catalogsUpdated) {
        syncComposerControls();
        syncSettingsModelAndEffortOptions();
      }
      renderQueuedMessagesBar();
      syncSendButtonState();
      if (clearedBusy) renderChatList();
      if (
        prevConnected &&
        agyDisconnected &&
        state.activeSession?.sessionId &&
        getActiveNodeId() === "local" &&
        (state.activeSession.provider || "agy") === "agy"
      ) {
        reconcileCachedSession(state.activeSession.sessionId, state.activeSession.cwd);
      } else if (clearedBusy && state.activeSession && getActiveNodeId() === "local") {
        scheduleTailPatch({ immediate: true });
      }
      return;
    }

    if (evt.type === "inventory_updated") {
      scheduleRemoteInventoryRefresh(200);
      return;
    }

    if (evt.type === "projects_updated") {
      scheduleRemoteInventoryRefresh(100);
      return;
    }

    if (evt.type === "node_status" && evt.nodeId) {
      const prevNode = (state.nodes || []).find((n) => n.id === evt.nodeId) || null;
      const prevOnline = prevNode ? Boolean(prevNode.online) : false;
      if (evt.revoked) {
        state.nodes = (state.nodes || []).filter((n) => n.id !== evt.nodeId);
        state.sessions = (state.sessions || []).filter((s) => s.nodeId !== evt.nodeId);
        state.projects = (state.projects || []).filter((p) => p.nodeId !== evt.nodeId);
        state.workspaces = (state.workspaces || []).filter((w) => w.nodeId !== evt.nodeId);
        if (state.nodeDefaults) delete state.nodeDefaults[evt.nodeId];
        if (state.skillCommandsByNode) delete state.skillCommandsByNode[evt.nodeId];
        for (const [cid, cs] of state.loadedCache.entries()) {
          if (cs?.nodeId === evt.nodeId) state.loadedCache.delete(cid);
        }
        if (state.deviceFilter === evt.nodeId) state.deviceFilter = "all";
        if (state.draftDeviceFilter === evt.nodeId) state.draftDeviceFilter = "all";
        purgeNodeTerminals(evt.nodeId);
      } else {
        const nodes = Array.isArray(state.nodes) ? [...state.nodes] : [];
        const idx = nodes.findIndex((n) => n.id === evt.nodeId);
        const nextEntry = {
          ...(idx >= 0 ? nodes[idx] : {}),
          id: evt.nodeId,
          label: evt.label || evt.nodeId,
          online: Boolean(evt.online),
          platform: evt.platform || "",
          arch: evt.arch || "",
          hostname: evt.hostname || "",
          appVersion: evt.appVersion || "",
          gitSha:
            evt.gitSha !== undefined
              ? evt.gitSha
              : idx >= 0
                ? nodes[idx].gitSha || ""
                : "",
          lastSeenAt: evt.lastSeenAt || null,
          lastUsageSyncAt: evt.lastUsageSyncAt || null,
          transcriptCount:
            evt.transcriptCount !== undefined
              ? evt.transcriptCount
              : idx >= 0
                ? nodes[idx].transcriptCount
                : 0,
          hasInventory:
            evt.hasInventory !== undefined
              ? Boolean(evt.hasInventory)
              : idx >= 0
                ? Boolean(nodes[idx].hasInventory)
                : false,
          sessionCount:
            evt.sessionCount !== undefined
              ? Number(evt.sessionCount || 0)
              : idx >= 0
                ? Number(nodes[idx].sessionCount || 0)
                : 0,
          machineConfig: evt.machineConfig || {},
          capabilities: evt.capabilities || (idx >= 0 ? nodes[idx].capabilities || {} : {}),
          providers:
            evt.providers && typeof evt.providers === "object"
              ? evt.providers
              : idx >= 0
                ? nodes[idx].providers || {}
                : {},
          usageScan:
            evt.usageScan !== undefined
              ? evt.usageScan
              : idx >= 0
                ? nodes[idx].usageScan ?? null
                : null,
          updateStatus:
            evt.updateStatus !== undefined
              ? evt.updateStatus
              : idx >= 0
                ? nodes[idx].updateStatus ?? null
                : null,
          customizationsStatus:
            evt.customizationsStatus !== undefined
              ? evt.customizationsStatus
              : idx >= 0
                ? nodes[idx].customizationsStatus ?? null
                : null,
        };
        if (idx >= 0) nodes[idx] = nextEntry;
        else nodes.push(nextEntry);
        state.nodes = nodes;
        if (state.nodeDefaults?.[evt.nodeId]) {
          state.nodeDefaults[evt.nodeId].online = Boolean(evt.online);
          if (evt.label) state.nodeDefaults[evt.nodeId].label = evt.label;
        }
        const nowOnline = Boolean(evt.online);
        for (const s of state.sessions) {
          if (s.nodeId !== evt.nodeId) continue;
          s.nodeOnline = nowOnline;
          s.offline = !nowOnline;
          if (!nowOnline) {
            s.busy = false;
            s.busyStartedAt = null;
            s.pendingPermissionCount = 0;
            s.pendingQuestionCount = 0;
            s._seenPermReqIds?.clear?.();
            s._seenQuestReqIds?.clear?.();
          }
        }
        for (const p of state.projects) {
          if (p.nodeId === evt.nodeId) p.nodeOnline = nowOnline;
        }
        for (const w of state.workspaces) {
          if (w.nodeId === evt.nodeId) w.nodeOnline = nowOnline;
        }
        for (const cs of state.loadedCache.values()) {
          if (cs?.nodeId !== evt.nodeId) continue;
          cs.nodeOnline = nowOnline;
          cs.offline = !nowOnline;
          if (!nowOnline) {
            cs.acpAttached = false;
            cs.busy = false;
            cs.busyStartedAt = null;
            cs.compacting = false;
            cs.pendingPermissions = [];
            cs.pendingQuestions = [];
            cs.queuedMessages = [];
          }
        }
        if (!nowOnline) {
          closeNodeTerminalSockets(evt.nodeId);
        }
        if (nowOnline && !prevOnline) {
          for (const term of state.terminalsByCwd.values()) {
            if (term.nodeId !== evt.nodeId) continue;
            if (
              term.lastCloseCode === 4502 ||
              term.lastCloseCode === 4503 ||
              term.lastCloseCode === 4504 ||
              (term.lastCloseCode === 4403 &&
                !evt.capabilities?.noTerminal &&
                (!evt.appVersion || evt.capabilities?.terminalMux))
            ) {
              term.lastCloseCode = null;
              term.lastError = "";
            }
          }
          scheduleRemoteInventoryRefresh(100);
          if ((state.activeSession || state.draftNewChat) && getActiveNodeId() === evt.nodeId) {
            if (state.activeSession) {
              reconcileCachedSession(state.activeSession.sessionId, state.activeSession.cwd);
            }
            if (state.activeInspectorTab === "environment") refreshEnvironment({ force: true });
            else if (state.activeInspectorTab === "changes") refreshChanges({ force: true });
            else if (state.activeInspectorTab === "files") refreshFileTree({ force: true });
            else if (state.activeInspectorTab === "swarm") refreshSwarm({ force: true });
            else if (state.activeInspectorTab === "terminal") renderTerminalPane();
          }
        }
      }
      if (activePairPayload && activePairPayload.nodeId && activePairPayload.nodeId === evt.nodeId) {
        const displayLabel = evt.label || activePairPayload.label || evt.nodeId;
        if (evt.online) {
          setPairDialogStatus("online", `${displayLabel} connected!`);
          showToast(`Connected ${displayLabel}`);
          activePairPayload = null;
          document.getElementById("pair-device-dialog")?.close?.();
        } else if (evt.paired) {
          setPairDialogStatus("paired", `Paired ${displayLabel}! Connecting spoke…`);
        }
      }
      renderSidebarNodesStatus();
      renderSidebarDeviceFilter();
      syncProviderFilterUI();
      if (getProviderTargetNodeId() === evt.nodeId || state.draftNewChat) {
        if (state.draftNewChat) reconcileDraftProjectState();
        syncComposerControls();
        renderAcpStatus();
      } else {
        renderProviderDropdown();
      }
      renderChatList();
      renderQueuedMessagesBar();
      syncSendButtonState();
      if (state.activeSession && getSessionNodeId(state.activeSession) === evt.nodeId && !evt.online) {
        scheduleTailPatch({ immediate: true });
        if (state.activeInspectorTab === "environment") renderEnvironmentPane();
        else if (state.activeInspectorTab === "changes") refreshChanges({ force: true });
        else if (state.activeInspectorTab === "files") refreshFileTree({ force: true });
        else if (state.activeInspectorTab === "swarm") refreshSwarm({ force: true });
        else if (state.activeInspectorTab === "terminal") renderTerminalPane();
      }
      if (state.draftNewChat) {
        renderMessages({ preserveScroll: false });
      }
      if (state.inSettings && state.activeSettingsPanel === "devices") {
        renderDevicesPanel();
      }
      return;
    }

    if (evt.type === "session_deleted" && evt.sessionId) {
      removeDeletedSessionFromState(evt.sessionId);
      return;
    }

    if (evt.type === "session_meta_updated" && evt.sessionId && evt.meta) {
      applyChatMetaEvent(evt.sessionId, evt.meta, {
        projectUpdated: Boolean(evt.projectUpdated),
      });
      return;
    }

    if (evt.type === "thread_switched" && evt.sessionId) {
      const targetSess = state.loadedCache.get(evt.sessionId);
      if (targetSess) {
        applyThreadSwitchedToSession(targetSess, evt);
      } else {
        const listItem = state.sessions.find((s) => s.sessionId === evt.sessionId);
        if (listItem) {
          if (evt.provider) listItem.provider = evt.provider;
          if (evt.activeSessionId) listItem.activeSessionId = evt.activeSessionId;
          if (evt.thread?.providers) listItem.providers = evt.thread.providers;
          if (evt.thread?.segmentCount) listItem.segmentCount = evt.thread.segmentCount;
          listItem.isStitched = true;
          listItem.canDelete = Boolean(evt.thread?.canDelete);
          renderChatList();
        }
      }
      return;
    }

    if (evt.type === "thread_updated" && evt.sessionId && evt.banner) {
      const targetSess = state.loadedCache.get(evt.sessionId);
      if (targetSess) {
        if (evt.thread) targetSess.thread = evt.thread;
        if (Array.isArray(targetSess.messages)) {
          const idx = targetSess.messages.findIndex((m) => m.id === evt.banner.id);
          if (idx >= 0) targetSess.messages[idx] = evt.banner;
        }
        if (evt.sessionId === state.activeChatId && messageListEl) {
          const existingEl = Array.from(messageListEl.childNodes || []).find(
            (n) => n?.dataset?.msgId === evt.banner.id,
          );
          if (existingEl) {
            const replacement = buildMessageEl(evt.banner, { sessionId: evt.sessionId });
            copyDetailsOpenState(existingEl, replacement);
            if (typeof existingEl.replaceWith === "function") {
              existingEl.replaceWith(replacement);
            } else if (typeof messageListEl.replaceChild === "function") {
              messageListEl.replaceChild(replacement, existingEl);
            } else {
              renderMessages({ preserveScroll: true });
            }
          } else {
            renderMessages({ preserveScroll: true });
          }
        }
      }
      return;
    }

    if (evt.type === "swarm_update" && evt.sessionId && evt.swarm) {
      recordSwarmParentLinks(evt.sessionId, evt.swarm);
      if (evt.sessionId === state.activeChatId) {
        state.swarmState.sessionId = evt.sessionId;
        state.swarmState.data = evt.swarm;
        state.swarmState.loading = false;
        state.swarmState.error = null;
        syncSwarmBadges();
        if (state.activeInspectorTab === "swarm") {
          renderSwarmPane();
        }
      }
      return;
    }

    const cachedSess = evt.sessionId ? state.loadedCache.get(evt.sessionId) : null;
    const listItem = evt.sessionId ? state.sessions.find((s) => s.sessionId === evt.sessionId) : null;

    if (evt.type === "disk_update") {
      if (evt.page && typeof evt.page.title === "string" && evt.page.title.trim()) {
        const diskTitle = evt.page.title.trim();
        const canApplyTitle = !isGenericSessionTitle(diskTitle);
        if (cachedSess && !cachedSess.hasCustomTitle && (canApplyTitle || isGenericSessionTitle(cachedSess.title))) {
          cachedSess.title = diskTitle;
          cachedSess.acpTitle = diskTitle;
        }
        if (listItem && !listItem.hasCustomTitle && (canApplyTitle || isGenericSessionTitle(listItem.title))) {
          listItem.title = diskTitle;
        }
      }
      if (cachedSess && !cachedSess.busy && evt.page) {
        const mergeRes = mergeDiskPageIntoSession(cachedSess, evt.page);
        if (mergeRes.assistantUpdated) {
          scheduleDiskQuotaSync();
          if (!isViewingSession(evt.sessionId)) {
            state.unreadChats.add(evt.sessionId);
          }
        }
        if (listItem) listItem.updatedAt = new Date().toISOString();
        if (evt.sessionId === state.activeChatId && state.activeSession) {
          state.activeSession = cachedSess;
          if (activeChatTitleEl && cachedSess.title) {
            activeChatTitleEl.textContent = cachedSess.title;
          }
          renderDockedChecklist();
          syncComposerControls();
          renderMessages({ preserveScroll: true });
          renderChatList();
          if (state.activeInspectorTab === "environment") refreshEnvironment({ force: true });
          if (state.activeInspectorTab === "changes") scheduleChangesRefresh();
        } else {
          renderChatList();
        }
      } else if (listItem && evt.page?.title && !isGenericSessionTitle(evt.page.title)) {
        if (evt.sessionId === state.activeChatId && activeChatTitleEl) {
          activeChatTitleEl.textContent = listItem.title;
        }
        renderChatList();
      }
      return;
    }

    if (evt.type === "session_detached") {
      const wasBusy = Boolean(cachedSess ? cachedSess.busy : listItem?.busy);
      if (cachedSess) {
        cachedSess.acpAttached = false;
        cachedSess.busy = false;
        cachedSess.busyStartedAt = null;
        cachedSess.compacting = false;
        cachedSess.pendingPermissions = [];
        cachedSess.pendingQuestions = [];
        cachedSess.queuedMessages = [];
      }
      let hadApproval = false;
      if (listItem) {
        hadApproval =
          Number(listItem.pendingPermissionCount || 0) > 0 ||
          Number(listItem.pendingQuestionCount || 0) > 0;
        listItem.busy = false;
        listItem.busyStartedAt = null;
        listItem.pendingPermissionCount = 0;
        listItem.pendingQuestionCount = 0;
        listItem._seenPermReqIds?.clear?.();
        listItem._seenQuestReqIds?.clear?.();
      }
      if (evt.sessionId === state.activeChatId) {
        renderAcpStatus();
        renderQueuedMessagesBar();
        syncSendButtonState();
        if (wasBusy && cachedSess) {
          scheduleTailPatch({ immediate: true });
          reconcileCachedSession(evt.sessionId, cachedSess.cwd);
        }
      }
      if (wasBusy || hadApproval) {
        renderChatList();
      }
      return;
    }

    const prevBusy = Boolean(cachedSess ? cachedSess.busy : listItem?.busy);
    const prevBusyStartedAt = cachedSess?.busyStartedAt || listItem?.busyStartedAt || null;
    const prevCompacting = Boolean(cachedSess?.compacting);
    const prevTitle = cachedSess?.title || listItem?.title || "";
    const hasTailUpdate = Boolean(evt.tailMessage || evt.tailPatch);
    const prevPlanModeSig =
      evt.type === "session_update" && evt.sessionId === state.activeChatId && hasTailUpdate
        ? getTailPlanModeSignature(cachedSess)
        : "";

    if (cachedSess) {
      cachedSess._wsSeq = (cachedSess._wsSeq || 0) + 1;
      if (typeof evt.busy === "boolean") {
        syncBusyStartedAt(cachedSess, evt.busy, evt.busyStartedAt);
        cachedSess.busy = evt.busy;
      }
      if (typeof evt.compacting === "boolean") cachedSess.compacting = evt.compacting;
      if (evt.liveChecklist !== undefined && evt.liveChecklist !== null) {
        cachedSess.liveChecklist = evt.liveChecklist;
      }
      if (evt.usage && typeof evt.usage.used === "number") cachedSess.usage = evt.usage;
      if (typeof evt.title === "string" && evt.title.trim() && !cachedSess.hasCustomTitle) {
        const nextTitle = evt.title.trim();
        if (!isGenericSessionTitle(nextTitle) || isGenericSessionTitle(cachedSess.title)) {
          cachedSess.title = nextTitle;
          cachedSess.acpTitle = nextTitle;
        }
      }
      if (Array.isArray(evt.configOptions)) {
        cachedSess.configOptions = evt.configOptions;
        if ((cachedSess.provider || "agy") === "agy") {
          cacheAgyConfigOptions(evt.configOptions, getSessionNodeId(cachedSess));
        }
      }
      if (evt.modelState && typeof evt.modelState === "object") cachedSess.modelState = evt.modelState;
      if (Array.isArray(evt.queuedMessages)) cachedSess.queuedMessages = evt.queuedMessages;
      if (evt.type === "turn_done" || evt.type === "turn_error") {
        cachedSess.pendingQuestions = [];
      }
      if (Array.isArray(evt.availableCommands)) cachedSess.availableCommands = evt.availableCommands;
      if (evt.models?.availableModels?.length) {
        cachedSess.models = evt.models;
        state.knownAvailableModels = evt.models.availableModels;
      }

      if (evt.messagesReconciled && Array.isArray(evt.reconciledMessages)) {
        const segPref = typeof evt.segmentPrefix === "string" ? evt.segmentPrefix : "";
        const stripSegPref = (id) => {
          const raw = String(id || "");
          if (!segPref) return raw;
          return raw.startsWith(segPref) ? raw.slice(segPref.length) : "";
        };
        let minReconciledTurn = Infinity;
        for (const m of evt.reconciledMessages) {
          const tm = /^turn-(\d+)-m-\d+$/.exec(stripSegPref(m?.id));
          if (tm) minReconciledTurn = Math.min(minReconciledTurn, Number(tm[1]));
        }
        const kept = [];
        for (const m of Array.isArray(cachedSess.messages) ? cachedSess.messages : []) {
          const rawId = String(m?.id || "");
          if (segPref) {
            if (!rawId.startsWith(segPref)) {
              kept.push(m);
              continue;
            }
          } else if (m?.role === "fork_banner" || rawId.startsWith("fork:")) {
            kept.push(m);
            continue;
          }
          if (Number.isFinite(minReconciledTurn)) {
            const tm = /^turn-(\d+)-m-\d+$/.exec(stripSegPref(rawId));
            if (tm && Number(tm[1]) < minReconciledTurn) {
              kept.push(m);
            }
          }
        }
        const reconciledIds = new Set(evt.reconciledMessages.map((m) => m?.id).filter(Boolean));
        cachedSess.messages = [
          ...kept.filter((m) => !m?.id || !reconciledIds.has(m.id)),
          ...evt.reconciledMessages,
        ];
        cachedSess.totalMessages = cachedSess.messages.length;
      } else if (evt.tailPatch) {
        const patchRes = applyTailPatchToSession(cachedSess, evt.tailPatch);
        if (!patchRes.ok) {
          reconcileCachedSession(evt.sessionId, cachedSess.cwd);
        }
        if (typeof evt.messageCount === "number") {
          cachedSess.totalMessages = Math.max(cachedSess.totalMessages || 0, evt.messageCount);
        }
      } else if (evt.tailMessage) {
        if (evt.tailMessage.role === "user") {
          upsertUserMessageOnSession(cachedSess, evt.tailMessage);
        } else {
          let tail = evt.tailMessage;
          if (evt.type === "turn_done" || evt.type === "turn_error" || evt.updateKind === "metrics") {
            const needDur = !(tail.durationMs > 0) && typeof evt.durationMs === "number" && evt.durationMs > 0;
            const needTtft = !(tail.ttftMs > 0) && typeof evt.ttftMs === "number" && evt.ttftMs > 0;
            const needTm = !tail.turnMetrics && evt.turnMetrics && typeof evt.turnMetrics === "object";
            if (needDur || needTtft || needTm) {
              tail = {
                ...tail,
                ...(needDur ? { durationMs: evt.durationMs } : {}),
                ...(needTtft ? { ttftMs: evt.ttftMs } : {}),
                ...(needTm ? { turnMetrics: evt.turnMetrics } : {}),
              };
            }
          }
          let lastUserIdx = -1;
          for (let mi = cachedSess.messages.length - 1; mi >= 0; mi--) {
            if (cachedSess.messages[mi]?.role === "user") {
              lastUserIdx = mi;
              break;
            }
          }
          const idx = cachedSess.messages.findIndex((m, mi) => mi > lastUserIdx && m.id === tail.id);
          if (idx >= 0) {
            cachedSess.messages[idx] = tail;
          } else {
            cachedSess.messages.push(tail);
          }
        }
        if (typeof evt.messageCount === "number") {
          cachedSess.totalMessages = Math.max(cachedSess.messages.length, evt.messageCount);
        }
      } else if (
        evt.sessionId !== state.activeChatId &&
        (evt.type === "turn_done" || evt.type === "turn_error" || evt.type === "session_update")
      ) {
        cachedSess._loadedAt = 0;
      }
    }

    if (listItem) {
      if (typeof evt.busy === "boolean") {
        syncBusyStartedAt(listItem, evt.busy, evt.busyStartedAt);
        listItem.busy = evt.busy;
      } else if (cachedSess) {
        listItem.busy = Boolean(cachedSess.busy);
        listItem.busyStartedAt = cachedSess.busy ? cachedSess.busyStartedAt || null : null;
      }
      const candidateTitle =
        (cachedSess && !cachedSess.hasCustomTitle ? cachedSess.title : "") ||
        (typeof evt.title === "string" ? evt.title.trim() : "");
      if (
        candidateTitle &&
        !listItem.hasCustomTitle &&
        (!isGenericSessionTitle(candidateTitle) || isGenericSessionTitle(listItem.title))
      ) {
        listItem.title = candidateTitle;
      }
      if (evt.type === "turn_done" || evt.type === "turn_error") {
        listItem.pendingQuestionCount = 0;
        listItem._seenQuestReqIds?.clear?.();
      }
      if (
        evt.type === "session_update" ||
        evt.type === "turn_done" ||
        evt.type === "turn_error" ||
        evt.type === "turn_cancelling"
      ) {
        listItem.updatedAt = new Date().toISOString();
      }
    }

    const nextBusy = Boolean(cachedSess ? cachedSess.busy : listItem?.busy);
    const nextTitle = cachedSess?.title || listItem?.title || "";
    const busyChanged = prevBusy !== nextBusy;
    const titleChanged = Boolean(nextTitle && nextTitle !== prevTitle);

    if (evt.type === "turn_done" && evt.sessionId && !isViewingSession(evt.sessionId)) {
      state.unreadChats.add(evt.sessionId);
    }

    if (evt.type === "config_updated" && evt.sessionId === state.activeChatId) {
      syncComposerControls();
      return;
    }

    if (evt.sessionId === state.activeChatId && state.activeSession) {
      if (titleChanged && activeChatTitleEl) {
        activeChatTitleEl.textContent = nextTitle;
      }
      if (evt.type === "session_update" || evt.type === "turn_done" || evt.type === "turn_error" || evt.type === "turn_cancelling") {
        if (evt.type === "session_update" && evt.updateKind === "commands_list") {
          syncComposerSlashHighlights();
          if (!slashMenuEl.hidden) updateSlashMenu();
          if (busyChanged) syncSendButtonState();
          if (busyChanged || titleChanged) renderChatList();
          return;
        }
        if (evt.type === "session_update" && evt.updateKind === "usage") {
          applyLiveUsageToEnvState(evt.sessionId, evt.usage);
          if (state.activeInspectorTab === "environment") scheduleEnvironmentRefresh({ delayMs: 700 });
          if (busyChanged) syncSendButtonState();
          if (busyChanged || titleChanged) renderChatList();
          return;
        }
        if (evt.type === "session_update" && evt.updateKind === "compaction") {
          applyLiveUsageToEnvState(evt.sessionId, evt.usage);
          refreshEnvironment({ force: true });
        }
        if (evt.type === "session_update" && evt.swarmTool && !state.swarmState.loading) {
          refreshSwarm({ force: true });
        }
        if (evt.type === "turn_done") {
          applyLiveUsageToEnvState(evt.sessionId, evt.usage);
          if (state.activeInspectorTab === "swarm" && !state.swarmState.data?.available && !state.swarmState.loading) {
            refreshSwarm({ force: true });
          }
          if (!state.inUsage && (typeof document === "undefined" || !document.hidden)) {
            const elapsedMs =
              typeof evt.durationMs === "number" && evt.durationMs > 0
                ? evt.durationMs
                : prevBusyStartedAt
                  ? Date.now() - prevBusyStartedAt
                  : Infinity;
            if (elapsedMs >= TURN_DONE_HAPTIC_MIN_DURATION_MS) {
              triggerHaptic("confirm", { bypassCooldown: true });
            }
          }
        } else if (evt.type === "turn_error") {
          if (!state.inUsage && (typeof document === "undefined" || !document.hidden)) {
            triggerHaptic("reject", { bypassCooldown: true });
          }
        } else if (
          evt.type === "session_update" &&
          hasTailUpdate &&
          !state.inUsage &&
          (typeof document === "undefined" || !document.hidden)
        ) {
          const nextPlanModeSig = getTailPlanModeSignature(cachedSess);
          if (nextPlanModeSig && nextPlanModeSig !== prevPlanModeSig) {
            triggerHaptic("milestone", { bypassCooldown: true });
          } else if (
            getOpenModalDialogs().length === 0 &&
            (evt.updateKind === "prose" ||
              evt.updateKind === "assistant_text" ||
              (evt.updateKind === "thinking" && state.settings.expandThinking))
          ) {
            triggerHaptic("stream_tick");
          }
        }
        if (evt.type === "session_update" && evt.updateKind === "metrics") {
          applyLiveUsageToEnvState(evt.sessionId, evt.usage);
        }
        if (evt.messagesReconciled) {
          renderMessages({ preserveScroll: true });
        } else if ((evt.updateKind !== "session_info" && evt.updateKind !== "status") || hasTailUpdate) {
          scheduleTailPatch({
            immediate:
              evt.type !== "session_update" ||
              evt.updateKind === "user_message" ||
              evt.updateKind === "metrics",
            scrollMode: evt.updateKind === "user_message" ? "smooth" : "sticky",
          });
        }
        const stateFlagsChanged =
          busyChanged ||
          prevCompacting !== Boolean(cachedSess?.compacting);
        const isHighFreqChunk =
          evt.type === "session_update" &&
          (evt.updateKind === "prose" || evt.updateKind === "assistant_text" || evt.updateKind === "thinking");
        if (!isHighFreqChunk || stateFlagsChanged) {
          renderDockedChecklist();
          syncSendButtonState();
        }
        if (
          busyChanged ||
          titleChanged ||
          evt.type === "turn_done" ||
          evt.type === "turn_error" ||
          evt.updateKind === "user_message" ||
          evt.updateKind === "session_info"
        ) {
          if (evt.type === "turn_done" || evt.type === "turn_error" || evt.updateKind === "user_message") {
            syncComposerControls();
          }
          renderChatList();
        }
      }
    } else if (
      busyChanged ||
      titleChanged ||
      evt.type === "turn_done" ||
      evt.type === "turn_error" ||
      evt.updateKind === "user_message" ||
      evt.updateKind === "session_info"
    ) {
      renderChatList();
    }

    if (evt.edited || evt.type === "turn_done") {
      scheduleChangesRefresh();
      if (evt.type === "turn_done") {
        syncQuotaAfterResponse();
        if (evt.sessionId === state.activeChatId) {
          refreshEnvironment({ force: true });
        }
      }
    } else if (evt.type === "permission_auto_approved") {
      let approvalChanged = false;
      if (cachedSess && (evt.requestId || evt.toolCallId)) {
        const before = (cachedSess.pendingPermissions || []).length;
        cachedSess.pendingPermissions = (cachedSess.pendingPermissions || []).filter(
          (p) =>
            !(
              (evt.requestId && p?.requestId === evt.requestId) ||
              (evt.toolCallId && p?.toolCallId === evt.toolCallId)
            ),
        );
        if (cachedSess.pendingPermissions.length !== before) {
          approvalChanged = true;
          if (listItem) {
            listItem.pendingPermissionCount = cachedSess.pendingPermissions.length;
          }
          if (evt.sessionId === state.activeChatId && state.activeSession) {
            scheduleTailPatch({ immediate: true });
          }
        }
      } else if (listItem && (evt.requestId || evt.toolCallId)) {
        const seen = listItem._seenPermReqIds;
        let matched = false;
        if (seen) {
          for (const [rid, tcid] of seen.entries()) {
            if ((evt.requestId && rid === evt.requestId) || (evt.toolCallId && tcid === evt.toolCallId)) {
              seen.delete(rid);
              matched = true;
            }
          }
        }
        if (matched || (evt.requestId && Number(listItem.pendingPermissionCount || 0) > 0)) {
          listItem.pendingPermissionCount = Math.max(0, Number(listItem.pendingPermissionCount || 0) - 1);
          approvalChanged = true;
        }
      }
      if (approvalChanged) renderChatList();
    } else if (evt.type === "permission_request" && evt.request?.requestId) {
      let approvalChanged = false;
      const reqId = evt.request.requestId;
      const tcId = evt.request.toolCallId || "";
      if (cachedSess) {
        const existing = cachedSess.pendingPermissions || [];
        if (!existing.some((p) => p.requestId === reqId)) {
          cachedSess.pendingPermissions = [...existing, evt.request];
          approvalChanged = true;
        }
        if (listItem) {
          listItem.pendingPermissionCount = cachedSess.pendingPermissions.length;
        }
        if (evt.sessionId === state.activeChatId && state.activeSession) {
          scheduleTailPatch({ immediate: true });
        }
      } else if (listItem) {
        if (!(listItem._seenPermReqIds instanceof Map)) listItem._seenPermReqIds = new Map();
        if (!listItem._seenPermReqIds.has(reqId)) {
          listItem._seenPermReqIds.set(reqId, tcId);
          listItem.pendingPermissionCount = Math.max(0, Number(listItem.pendingPermissionCount || 0) + 1);
          approvalChanged = true;
        }
      }
      if (approvalChanged) renderChatList();
      if (approvalChanged && (typeof document === "undefined" || !document.hidden)) {
        triggerHaptic("attention", { bypassCooldown: true });
      }
    } else if (evt.type === "permission_resolved" && evt.requestId) {
      let approvalChanged = false;
      if (cachedSess) {
        const before = (cachedSess.pendingPermissions || []).length;
        cachedSess.pendingPermissions = (cachedSess.pendingPermissions || []).filter(
          (p) => p?.requestId !== evt.requestId,
        );
        if (cachedSess.pendingPermissions.length !== before) approvalChanged = true;
        if (listItem) {
          listItem.pendingPermissionCount = cachedSess.pendingPermissions.length;
        }
        if (evt.sessionId === state.activeChatId && state.activeSession) {
          scheduleTailPatch({ immediate: true });
        }
      } else if (listItem) {
        listItem._seenPermReqIds?.delete?.(evt.requestId);
        if (Number(listItem.pendingPermissionCount || 0) > 0) {
          listItem.pendingPermissionCount = Math.max(0, Number(listItem.pendingPermissionCount || 0) - 1);
          approvalChanged = true;
        }
      }
      if (approvalChanged) renderChatList();
      try {
        window.AgyAndroid?.cancelNotification?.(evt.requestId);
      } catch {}
    } else if (evt.type === "question_request" && evt.request?.requestId) {
      let approvalChanged = false;
      const reqId = evt.request.requestId;
      if (cachedSess) {
        const existing = cachedSess.pendingQuestions || [];
        if (!existing.some((q) => q.requestId === reqId)) {
          cachedSess.pendingQuestions = [...existing, evt.request];
          approvalChanged = true;
        }
        if (listItem) {
          listItem.pendingQuestionCount = cachedSess.pendingQuestions.length;
        }
        if (evt.sessionId === state.activeChatId && state.activeSession) {
          scheduleTailPatch({ immediate: true });
          renderAcpStatus();
        }
      } else if (listItem) {
        if (!(listItem._seenQuestReqIds instanceof Set)) listItem._seenQuestReqIds = new Set();
        if (!listItem._seenQuestReqIds.has(reqId)) {
          listItem._seenQuestReqIds.add(reqId);
          listItem.pendingQuestionCount = Math.max(0, Number(listItem.pendingQuestionCount || 0) + 1);
          approvalChanged = true;
        }
      }
      if (approvalChanged) renderChatList();
      if (approvalChanged && (typeof document === "undefined" || !document.hidden)) {
        triggerHaptic("attention", { bypassCooldown: true });
      }
    } else if (evt.type === "question_resolved" && evt.requestId) {
      let approvalChanged = false;
      if (cachedSess) {
        const before = (cachedSess.pendingQuestions || []).length;
        cachedSess.pendingQuestions = (cachedSess.pendingQuestions || []).filter(
          (q) => q.requestId !== evt.requestId,
        );
        if (cachedSess.pendingQuestions.length !== before) approvalChanged = true;
        if (listItem) {
          listItem.pendingQuestionCount = cachedSess.pendingQuestions.length;
        }
        markInlineQuestionBlocksResolved(
          cachedSess,
          evt.toolCallId || "",
          evt.answers || [],
          evt.action || "accept",
        );
        if (evt.sessionId === state.activeChatId && state.activeSession) {
          scheduleTailPatch({ immediate: true });
          renderAcpStatus();
        }
      } else if (listItem) {
        listItem._seenQuestReqIds?.delete?.(evt.requestId);
        if (Number(listItem.pendingQuestionCount || 0) > 0) {
          listItem.pendingQuestionCount = Math.max(0, Number(listItem.pendingQuestionCount || 0) - 1);
          approvalChanged = true;
        }
      }
      if (approvalChanged) renderChatList();
      try {
        window.AgyAndroid?.cancelNotification?.(evt.requestId);
      } catch {}
    } else if (evt.type === "queue_updated" && cachedSess) {
      cachedSess.queuedMessages = Array.isArray(evt.queuedMessages) ? evt.queuedMessages : [];
      if (evt.sessionId === state.activeChatId && state.activeSession) {
        renderQueuedMessagesBar();
        syncSendButtonState();
      }
    } else if (evt.type === "turn_error" && evt.error) {
      showToast(`Turn error: ${evt.error}`);
    }
  });

  ws.addEventListener("close", (ev) => {
    if (acpWs === ws) acpWs = null;
    if (ev.code === 4401) {
      window.location.replace("/login");
      return;
    }
    if (appBackgrounded) return;
    if (!acpReconnectTimer) {
      const delay = Math.min(15_000, Math.round(2000 * Math.pow(1.5, acpReconnectAttempts)));
      acpReconnectAttempts = Math.min(acpReconnectAttempts + 1, 6);
      acpReconnectTimer = window.setTimeout(() => {
        acpReconnectTimer = null;
        connectAcpWebSocket();
      }, delay);
    }
  });
}

function resumeSessionInBackground(sessionId, cwd, targetSess) {
  state.activeResumeSessionId = sessionId;
  state.attachingSessionId = sessionId;
  renderAcpStatus();
  const provider = targetSess?.provider || (typeof sessionId === "string" && sessionId.startsWith("ses_") ? "opencode" : "agy");
  const resNodeId = getSessionNodeId(
    targetSess || state.sessions.find((s) => s.sessionId === sessionId),
  );
  const p = apiFetch(
    appendNodeIdQuery(`/api/sessions/${encodeURIComponent(sessionId)}/resume`, resNodeId),
    {
      method: "POST",
      body: { cwd, provider },
    },
  )
    .then((meta) => {
      const prevCwd = targetSess?.cwd || "";
      const prevProjectKey = targetSess?.projectKey || "";
      const prevProjectName = targetSess?.projectName || "";
      mergeSessionMeta(targetSess, meta);
      const metaChanged =
        (targetSess?.cwd || "") !== prevCwd ||
        (targetSess?.projectKey || "") !== prevProjectKey ||
        (targetSess?.projectName || "") !== prevProjectName;
      state.loadedCache.set(sessionId, targetSess);
      if (state.activeChatId === sessionId) {
        state.activeSession = targetSess;
        syncComposerControls();
        renderDockedChecklist();
        if (metaChanged) {
          if (activeChatCwdEl) {
            activeChatCwdEl.textContent = formatActiveChatSubtitle(targetSess);
            activeChatCwdEl.title = formatActiveChatSubtitleTitle(targetSess);
          }
          resetEnvStateForSessionSwitch();
          if (state.activeInspectorTab === "environment") renderEnvironmentPane();
          refreshEnvironment({ force: true });
        } else if (state.activeInspectorTab === "environment") {
          renderEnvironmentPane();
        }
      }
      return meta;
    })
    .catch((err) => {
      if (state.activeChatId === sessionId) {
        showToast(`Session attach failed: ${err.message}`);
      }
      return null;
    })
    .finally(() => {
      if (state.activeResumeSessionId === sessionId) {
        state.activeResumePromise = null;
      }
      if (state.attachingSessionId === sessionId) {
        state.attachingSessionId = null;
        renderAcpStatus();
      }
    });
  state.activeResumePromise = p;
  return p;
}

async function ensureSessionAttached(sess) {
  if (!sess) return false;
  if (sess.nodeId && sess.nodeId !== "local" && !isNodeOnline(sess.nodeId)) {
    return false;
  }
  if (sess.acpAttached) return true;
  if (state.activeResumeSessionId === sess.sessionId && state.activeResumePromise) {
    await state.activeResumePromise;
    return Boolean(sess.acpAttached);
  }
  await resumeSessionInBackground(sess.sessionId, sess.cwd, sess);
  return Boolean(sess.acpAttached);
}

async function reconcileCachedSession(sessionId, cwd, { signal } = {}) {
  const cached = state.loadedCache.get(sessionId);
  if (!cached) return;
  const cachedNodeId = getSessionNodeId(cached);
  if (cachedNodeId !== "local" && !isNodeOnline(cachedNodeId)) return;
  if (state.reconcileInFlight.has(sessionId)) {
    return state.reconcileInFlight.get(sessionId);
  }
  const targetCwd = typeof cwd === "string" ? cwd : cached.cwd || "";
  const prov = cached.provider || (typeof sessionId === "string" && sessionId.startsWith("ses_") ? "opencode" : "agy");
  const p = (async () => {
    try {
      const hist = await apiFetch(
        appendNodeIdQuery(
          `/api/sessions/${encodeURIComponent(sessionId)}/history?cwd=${encodeURIComponent(targetCwd)}&provider=${encodeURIComponent(prov)}&limit=${PAGE_LIMIT}`,
          cachedNodeId,
        ),
        signal ? { signal } : {},
      );
      if (!hist || state.loadedCache.get(sessionId) !== cached) return;

      const wasBusy = Boolean(cached.busy);
      const wasAttached = Boolean(cached.acpAttached);
      const prevCwd = cached.cwd || "";
      const prevProjectKey = cached.projectKey || "";
      const prevProjectName = cached.projectName || "";
      const prevLast = cached.messages?.[cached.messages.length - 1] || null;
      const prevLastBlk = prevLast?.blocks?.[prevLast.blocks.length - 1] || null;
      const prevSig = `${cached.messages?.length || 0}:${prevLast?.id || ""}:${prevLast?.blocks?.length || 0}:${prevLastBlk?.markdown?.length || prevLastBlk?.text?.length || 0}:${prevLast?.text?.length || 0}:${cached.pendingPermissions?.length || 0}:${cached.pendingQuestions?.length || 0}:${cached.queuedMessages?.length || 0}`;

      let changed = false;
      if (hist.source === "memory") {
        mergeSessionMeta(cached, hist);
        syncBusyStartedAt(cached, Boolean(hist.busy), hist.busyStartedAt);
        cached.busy = Boolean(hist.busy);
        cached.compacting = Boolean(hist.compacting);
        cached.acpAttached = Boolean(hist.acpAttached);
        cached._loadedAt = Date.now();
        if (Array.isArray(hist.pendingPermissions)) {
          cached.pendingPermissions = hist.pendingPermissions;
        }
        if (Array.isArray(hist.pendingQuestions)) {
          cached.pendingQuestions = hist.pendingQuestions;
        }
        if (Array.isArray(hist.queuedMessages)) {
          cached.queuedMessages = hist.queuedMessages;
        }
        if (Array.isArray(hist.messages)) {
          if (!Array.isArray(cached.messages)) cached.messages = [];
          if (cached.messages.length <= hist.messages.length || (!cached.hasMore && !hist.hasMore)) {
            cached.messages = hist.messages;
            cached.totalMessages = hist.totalMessages ?? hist.messages.length;
            cached.hasMore = Boolean(hist.hasMore);
            cached.nextBefore = hist.nextBefore ?? 0;
            cached.remainingTurns = hist.remainingTurns ?? 0;
          } else if (hist.messages.length) {
            const byId = new Map();
            cached.messages.forEach((m, idx) => byId.set(m.id, idx));
            for (const m of hist.messages) {
              const hitIdx = byId.get(m.id);
              if (hitIdx !== undefined) cached.messages[hitIdx] = m;
              else {
                byId.set(m.id, cached.messages.length);
                cached.messages.push(m);
              }
            }
            cached.totalMessages = Math.max(cached.totalMessages || 0, cached.messages.length);
          }
        }
        const nextLast = cached.messages?.[cached.messages.length - 1] || null;
        const nextLastBlk = nextLast?.blocks?.[nextLast.blocks.length - 1] || null;
        const nextSig = `${cached.messages?.length || 0}:${nextLast?.id || ""}:${nextLast?.blocks?.length || 0}:${nextLastBlk?.markdown?.length || nextLastBlk?.text?.length || 0}:${nextLast?.text?.length || 0}:${cached.pendingPermissions?.length || 0}:${cached.pendingQuestions?.length || 0}:${cached.queuedMessages?.length || 0}`;
        if (prevSig !== nextSig || wasBusy !== Boolean(cached.busy) || wasAttached !== Boolean(cached.acpAttached)) {
          changed = true;
        }
      } else if (hist.hasDiskHistory) {
        cached.busy = false;
        cached.compacting = false;
        cached.acpAttached = Boolean(hist.acpAttached);
        cached.pendingPermissions = [];
        cached.pendingQuestions = [];
        cached.queuedMessages = Array.isArray(hist.queuedMessages) ? hist.queuedMessages : [];
        cached._loadedAt = Date.now();
        mergeSessionMeta(cached, hist);
        let mergeRes = mergeDiskPageIntoSession(cached, hist);
        const hasTurnInHist =
          Array.isArray(hist.messages) && hist.messages.some((m) => /^turn-\d+-m-\d+$/.test(m?.id || ""));
        const hasEphemeralMsg =
          Array.isArray(cached.messages) &&
          cached.messages.some((m) => EPHEMERAL_LIVE_MSG_ID_RE.test(m?.id || ""));
        if (hasTurnInHist && hasEphemeralMsg) {
          if (!cached.hasMore) {
            cached.messages = [...hist.messages];
            cached.totalMessages = hist.totalMessages ?? hist.messages.length;
            cached.hasMore = Boolean(hist.hasMore);
            cached.nextBefore = hist.nextBefore ?? 0;
            cached.remainingTurns = hist.remainingTurns ?? 0;
          } else {
            cached.messages = cached.messages.filter((m) => !EPHEMERAL_LIVE_MSG_ID_RE.test(m?.id || ""));
            mergeRes = mergeDiskPageIntoSession(cached, hist);
          }
          changed = true;
        }
        if (mergeRes.changed || wasBusy !== Boolean(cached.busy) || wasAttached !== Boolean(cached.acpAttached)) {
          changed = true;
        }
      }

      const listItem = state.sessions.find((s) => s.sessionId === sessionId);
      let titleChanged = false;
      if (listItem) {
        listItem.busy = Boolean(cached.busy);
        listItem.busyStartedAt = cached.busy ? cached.busyStartedAt || null : null;
        if (
          cached.title &&
          !listItem.hasCustomTitle &&
          (!isGenericSessionTitle(cached.title) || isGenericSessionTitle(listItem.title)) &&
          listItem.title !== cached.title
        ) {
          listItem.title = cached.title;
          titleChanged = true;
        }
      }

      const metaChanged =
        (cached.cwd || "") !== prevCwd ||
        (cached.projectKey || "") !== prevProjectKey ||
        (cached.projectName || "") !== prevProjectName ||
        titleChanged;
      if (metaChanged) changed = true;

      if (state.activeChatId === sessionId && state.activeSession === cached) {
        syncSendButtonState();
        renderAcpStatus();
        if (metaChanged) {
          if (activeChatTitleEl && cached.title) {
            activeChatTitleEl.textContent = cached.title;
          }
          if (activeChatCwdEl) {
            activeChatCwdEl.textContent = formatActiveChatSubtitle(cached);
            activeChatCwdEl.title = formatActiveChatSubtitleTitle(cached);
          }
          resetEnvStateForSessionSwitch();
        }
        if (changed) {
          renderAllChatViews({ preserveScroll: true });
          if ((wasBusy && !cached.busy) || (metaChanged && state.activeInspectorTab !== "environment")) {
            refreshEnvironment({ force: true });
          }
          if (wasBusy && !cached.busy) {
            scheduleChangesRefresh();
          }
        }
      } else if (wasBusy !== Boolean(cached.busy) || titleChanged) {
        renderChatList();
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
    } finally {
      if (state.reconcileInFlight.get(sessionId) === p) {
        state.reconcileInFlight.delete(sessionId);
      }
    }
  })();
  state.reconcileInFlight.set(sessionId, p);
  return p;
}

const PREFETCH_HOVER_DELAY_MS = 120;
const PREFETCH_MAX_CONCURRENT = 2;
const LOADED_CACHE_SOFT_LIMIT = 40;
const RECONCILE_FRESH_MS = 5000;
let activePrefetchTimer = null;
let activePrefetchSessionId = null;
let bgInspectorRefreshTimer = null;

function createPendingSessionStub(sessionId, listItem, provider, nextCwd = "") {
  const activeNodeId = getSessionNodeId(listItem);
  const activeNodeOnline = activeNodeId === "local" ? true : (listItem?.nodeOnline ?? isNodeOnline(activeNodeId));
  return {
    sessionId,
    provider,
    cwd: typeof nextCwd === "string" && nextCwd ? nextCwd : listItem?.cwd || "",
    nodeId: activeNodeId === "local" && listItem?.nodeId ? listItem.nodeId : (listItem?.nodeId || ""),
    nodeLabel: listItem?.nodeLabel || (activeNodeId !== "local" ? getNodeLabel(activeNodeId) : ""),
    nodeOnline: activeNodeOnline,
    offline: !activeNodeOnline,
    projectId: listItem?.projectId || "",
    projectName: listItem?.projectName || "",
    projectKey: listItem?.projectKey || "",
    projectCwd: listItem?.projectCwd || "",
    projectWorkspacePaths: Array.isArray(listItem?.projectWorkspacePaths)
      ? listItem.projectWorkspacePaths
      : [],
    title: listItem?.title || "Loading...",
    configOptions: [],
    availableCommands: [],
    messages: [],
    liveChecklist: null,
    lastModelId: null,
    modelState: null,
    busy: false,
    acpAttached: false,
    hasMore: false,
    startIndex: 0,
    pendingPermissions: [],
    pendingQuestions: [],
    queuedMessages: [],
  };
}

function buildLoadedSessionFromHistory(listItem, hist, provider, activeNodeId, fallbackSession = null) {
  const priorTitle = listItem?.title || fallbackSession?.title || "";
  const histTitle = typeof hist.title === "string" ? hist.title.trim() : "";
  const resolvedTitle =
    hist.hasCustomTitle && histTitle
      ? histTitle
      : !isGenericSessionTitle(histTitle)
        ? histTitle
        : !isGenericSessionTitle(priorTitle)
          ? priorTitle
          : histTitle || priorTitle || "Conversation";
  const sessOffline = Boolean(
    hist.offline ||
      hist.source === "offline_cache" ||
      (activeNodeId !== "local" && !isNodeOnline(activeNodeId)),
  );
  const base = fallbackSession || createPendingSessionStub(listItem?.sessionId || hist.sessionId, listItem, provider);
  const sessObj = {
    ...base,
    ...hist,
    title: resolvedTitle,
    provider: hist.provider || provider,
    offline: sessOffline,
    nodeOnline: !sessOffline,
    acpAttached: sessOffline ? false : Boolean(hist.acpAttached),
    busy: sessOffline ? false : Boolean(hist.busy),
    _loadedAt: Date.now(),
  };
  if (listItem && !listItem.hasCustomTitle && !isGenericSessionTitle(resolvedTitle)) {
    listItem.title = resolvedTitle;
  }
  if (listItem && typeof sessObj.busy === "boolean") {
    listItem.busy = sessObj.busy;
    listItem.busyStartedAt = sessObj.busy ? sessObj.busyStartedAt || null : null;
  }
  return sessObj;
}

function evictOldestCachedSessionIfNeeded(keepSessionId = null) {
  if (state.loadedCache.size < LOADED_CACHE_SOFT_LIMIT) return;
  for (const [cid, entry] of state.loadedCache.entries()) {
    if (cid === state.activeChatId || cid === keepSessionId || entry?.busy) continue;
    state.loadedCache.delete(cid);
    if (state.loadedCache.size < LOADED_CACHE_SOFT_LIMIT) break;
  }
}

function startSessionHistoryFetch(
  sessionId,
  { listItem = null, cwd = "", provider = "agy", activeNodeId = "local", fallbackSession = null } = {},
) {
  if (state.prefetchInFlight.has(sessionId)) {
    return state.prefetchInFlight.get(sessionId);
  }
  const url = appendNodeIdQuery(
    `/api/sessions/${encodeURIComponent(sessionId)}/history?cwd=${encodeURIComponent(cwd)}&provider=${encodeURIComponent(provider)}&limit=${PAGE_LIMIT}`,
    activeNodeId,
  );
  const p = (async () => {
    try {
      const hist = await apiFetch(url);
      if (hist?.hasDiskHistory) {
        let sessObj = state.loadedCache.get(sessionId) || null;
        if (!sessObj) {
          const item = state.sessions.find((x) => x.sessionId === sessionId) || listItem;
          evictOldestCachedSessionIfNeeded(sessionId);
          sessObj = buildLoadedSessionFromHistory(item, hist, provider, activeNodeId, fallbackSession);
          state.loadedCache.set(sessionId, sessObj);
        }
        return { hist, sessObj };
      }
      return { hist, sessObj: null };
    } finally {
      if (state.prefetchInFlight.get(sessionId) === p) {
        state.prefetchInFlight.delete(sessionId);
      }
    }
  })();
  // Prevent unhandled rejections if the caller switched away or prefetch ignores errors
  p.catch(() => {});
  state.prefetchInFlight.set(sessionId, p);
  return p;
}

async function prefetchSessionHistory(session) {
  const sessionId = session?.sessionId;
  if (!sessionId) return null;
  if (sessionId === state.activeChatId) return null;
  if (state.loadedCache.has(sessionId)) return state.loadedCache.get(sessionId);
  if (state.prefetchInFlight.has(sessionId)) {
    return state.prefetchInFlight.get(sessionId).then((res) => res?.sessObj || state.loadedCache.get(sessionId) || null, () => null);
  }
  if (state.prefetchInFlight.size >= PREFETCH_MAX_CONCURRENT) return null;

  const listItem = state.sessions.find((x) => x.sessionId === sessionId) || session;
  const activeNodeId = getSessionNodeId(listItem);
  if (activeNodeId !== "local" && !isNodeOnline(activeNodeId)) return null;
  const provider =
    listItem?.provider || (typeof sessionId === "string" && sessionId.startsWith("ses_") ? "opencode" : "agy");
  const nextCwd = typeof listItem?.cwd === "string" ? listItem.cwd : "";

  return startSessionHistoryFetch(sessionId, {
    listItem,
    cwd: nextCwd,
    provider,
    activeNodeId,
  }).then((res) => res?.sessObj || null, () => null);
}

function cancelBgInspectorRefreshes() {
  if (bgInspectorRefreshTimer) {
    window.clearTimeout(bgInspectorRefreshTimer);
    bgInspectorRefreshTimer = null;
  }
}

function scheduleBackgroundInspectorRefreshes(
  sessionId,
  { prevCwd = "", targetCwd = "", prevId = null } = {},
) {
  cancelBgInspectorRefreshes();
  const activeTab = state.activeInspectorTab;
  if (prevId === sessionId) {
    if (activeTab === "environment") refreshEnvironment({ force: true });
    else if (activeTab === "changes") refreshChanges({ force: true });
    else if (activeTab === "files") refreshFileTree({ force: true });
    else if (activeTab === "swarm") refreshSwarm({ force: true });
  }
  if (activeTab !== "changes" && (prevCwd !== targetCwd || !targetCwd || !state.changesState.cwd)) {
    refreshChanges({ force: true });
  }
  bgInspectorRefreshTimer = window.setTimeout(() => {
    bgInspectorRefreshTimer = null;
    if (state.activeChatId !== sessionId || state.draftNewChat) return;
    if (state.activeInspectorTab !== "swarm") {
      refreshSwarm({ force: true });
    }
    if (state.activeInspectorTab !== "environment") {
      refreshEnvironment();
    }
  }, 150);
}

function cancelScheduledSessionPrefetch(sessionId = null) {
  if (sessionId && activePrefetchSessionId && activePrefetchSessionId !== sessionId) return;
  if (activePrefetchTimer) {
    window.clearTimeout(activePrefetchTimer);
    activePrefetchTimer = null;
  }
  activePrefetchSessionId = null;
}

function scheduleSessionPrefetch(session) {
  const sessionId = session?.sessionId;
  if (!sessionId) return;
  if (sessionId === state.activeChatId || state.loadedCache.has(sessionId) || state.prefetchInFlight.has(sessionId)) {
    return;
  }
  cancelScheduledSessionPrefetch();
  activePrefetchSessionId = sessionId;
  activePrefetchTimer = window.setTimeout(() => {
    activePrefetchTimer = null;
    activePrefetchSessionId = null;
    prefetchSessionHistory(session);
  }, PREFETCH_HOVER_DELAY_MS);
}

async function selectSession(sessionId, cwd, { animate = false } = {}) {
  cancelScheduledSessionPrefetch();
  cancelBgInspectorRefreshes();
  const prevId = state.activeChatId;
  if (prevId && prevId !== sessionId && !state.inUsage) {
    saveScrollPositionForSession(prevId);
  }
  const prevDraftKey = getCurrentComposerDraftKey();
  if (prevDraftKey && prevDraftKey !== sessionId) {
    saveComposerDraftForKey(prevDraftKey);
  }
  const prevCwd = state.activeSession?.cwd || "";
  const nextCwd = typeof cwd === "string" ? cwd : "";
  const listItem = state.sessions.find((x) => x.sessionId === sessionId);
  state.draftNewChat = false;
  state.draftProject = null;
  state.creatingNewChat = null;
  if (prevId !== sessionId) {
    state.pendingBackendSwitch = null;
    renderHandoffStageBar();
  }
  state.activeChatId = sessionId;
  persistActiveChatId(sessionId);
  if (prevDraftKey !== sessionId) {
    restoreComposerDraftForKey(sessionId);
  }
  state.unreadChats.delete(sessionId);
  if (prevId !== sessionId) {
    resetEnvStateForSessionSwitch();
  }
  const projKey = getSessionProjectInfo(listItem || { cwd: nextCwd }).key;
  if (state.collapsedProjects.delete(projKey)) {
    saveCollapsedProjects();
  }

  if (state.historyAbortController && state.historyAbortSessionId !== sessionId) {
    state.historyAbortController.abort();
    state.historyAbortController = null;
    state.historyAbortSessionId = null;
  }

  const activateCachedSession = (cachedObj, { reconcile = true } = {}) => {
    if (listItem) mergeSessionMeta(cachedObj, listItem);
    if (!cachedObj.provider) {
      cachedObj.provider =
        listItem?.provider || (typeof sessionId === "string" && sessionId.startsWith("ses_") ? "opencode" : "agy");
    }
    state.activeSession = cachedObj;
    state.activeFilePath = null;
    state.activeChangeId = null;
    subscribeWsToActive();
    renderAllChatViews({ preserveScroll: false, restoreSessionScroll: true });
    const targetCwd = cachedObj.cwd || "";
    scheduleBackgroundInspectorRefreshes(sessionId, {
      prevCwd,
      targetCwd,
      prevId,
    });
    if (reconcile) {
      reconcileCachedSession(sessionId, targetCwd);
    }
  };

  const cached = state.loadedCache.get(sessionId);
  const provider =
    listItem?.provider ||
    cached?.provider ||
    (typeof sessionId === "string" && sessionId.startsWith("ses_") ? "opencode" : "agy");
  if (cached) {
    const needsReconcile =
      prevId === sessionId ||
      Boolean(cached.busy) ||
      Boolean(listItem?.busy) ||
      Boolean(cached.offline) ||
      cached.source === "offline_cache" ||
      Boolean(listItem?.updatedAt && cached.updatedAt && listItem.updatedAt !== cached.updatedAt) ||
      !cached._loadedAt ||
      Date.now() - cached._loadedAt >= RECONCILE_FRESH_MS;
    activateCachedSession(cached, { reconcile: needsReconcile });
    return;
  }

  const activeNodeId = getSessionNodeId(listItem);
  state.activeSession = createPendingSessionStub(sessionId, listItem, provider, nextCwd);
  subscribeWsToActive();
  renderChatList();
  renderQueuedMessagesBar();
  syncSendButtonState();
  activeChatTitleEl.textContent = state.activeSession.title;
  activeChatCwdEl.textContent = formatActiveChatSubtitle(state.activeSession);
  activeChatCwdEl.title = formatActiveChatSubtitleTitle(state.activeSession);
  if (state.activeInspectorTab === "environment") {
    refreshEnvironment();
    renderEnvironmentPane();
  } else if (state.activeInspectorTab === "terminal") {
    renderTerminalPane();
  }
  messageListEl.innerHTML = `<div class="pane-empty">Loading session history...</div>`;

  try {
    const res = await startSessionHistoryFetch(sessionId, {
      listItem,
      cwd: nextCwd,
      provider,
      activeNodeId,
      fallbackSession: state.activeSession,
    });
    if (state.activeChatId !== sessionId) return;

    if (res?.sessObj) {
      const sessObj = res.sessObj;
      const freshItem = state.sessions.find((x) => x.sessionId === sessionId) || listItem;
      if (freshItem) mergeSessionMeta(sessObj, freshItem);
      state.activeSession = sessObj;
      state.activeFilePath = null;
      state.activeChangeId = null;
      renderAllChatViews({ preserveScroll: false, restoreSessionScroll: true });
      scheduleBackgroundInspectorRefreshes(sessionId, {
        prevCwd,
        targetCwd: sessObj.cwd || "",
        prevId,
      });
      return;
    }

    // Fallback: no transcript on disk, run paginated session/load
    const ac = new AbortController();
    state.historyAbortController = ac;
    state.historyAbortSessionId = sessionId;
    let loaded;
    try {
      loaded = await apiFetch(
        appendNodeIdQuery(`/api/sessions/${encodeURIComponent(sessionId)}/load`, activeNodeId),
        {
          method: "POST",
          body: { cwd: nextCwd, limit: PAGE_LIMIT, provider },
          signal: ac.signal,
        },
      );
    } finally {
      if (state.historyAbortController === ac) {
        state.historyAbortController = null;
        state.historyAbortSessionId = null;
      }
    }
    if (state.activeChatId !== sessionId) return;
    if (!loaded.provider) loaded.provider = provider;
    mergeSessionMeta(loaded, loaded);
    loaded._loadedAt = Date.now();
    evictOldestCachedSessionIfNeeded(sessionId);
    state.loadedCache.set(sessionId, loaded);
    state.activeSession = loaded;
    state.activeFilePath = null;
    state.activeChangeId = null;
    renderAllChatViews({ preserveScroll: false, restoreSessionScroll: true });
    scheduleBackgroundInspectorRefreshes(sessionId, {
      prevCwd,
      targetCwd: loaded.cwd || "",
      prevId,
    });
  } catch (err) {
    if (err.name === "AbortError") return;
    if (state.activeChatId === sessionId) {
      renderWorkspacePanel();
      if (err?.data?.offline || err?.status === 503) {
        const div = document.createElement("div");
        div.className = "pane-empty";
        div.textContent = err.message;
        messageListEl.replaceChildren(div);
      } else {
        showToast(err.message);
        messageListEl.innerHTML = `<div class="pane-error">Failed to load session: ${err.message}</div>`;
      }
    }
  }
}

async function createAndOpenNewChat(
  cwdOverride = null,
  extraDirsOverride = null,
  { initialOptimisticUserMsg = null, nodeId = null, providerOverride = null, projectId = "" } = {},
) {
  const hasExplicitProject = Boolean(projectId);
  let selectedProj = null;
  if (!cwdOverride && !hasExplicitProject && state.workspaceFilter !== "all") {
    selectedProj =
      (state.projects || []).find((p) => p.key === state.workspaceFilter) ||
      (() => {
        const matchSess = state.sessions.find(
          (s) => getSessionProjectInfo(s).key === state.workspaceFilter,
        );
        return matchSess ? getSessionProjectInfo(matchSess) : null;
      })();
  }
  const resolvedNodeId =
    nodeId && nodeId !== "local"
      ? nodeId
      : selectedProj?.nodeId && selectedProj.nodeId !== "local"
        ? selectedProj.nodeId
        : "local";
  const cwd =
    cwdOverride ||
    selectedProj?.cwd ||
    (hasExplicitProject
      ? ""
      : resolvedNodeId === "local"
        ? state.settings.defaultCwd
        : getNodeById(resolvedNodeId)?.machineConfig?.defaultCwd || "");
  const projExtraDirs = Array.isArray(extraDirsOverride)
    ? extraDirsOverride
    : selectedProj && Array.isArray(selectedProj.workspacePaths)
      ? selectedProj.workspacePaths.slice(1)
      : [];
  const additionalDirectories = [...new Set([...projExtraDirs, ...state.pendingExtraDirs])];

  const provider = providerOverride || state.draftProvider || "agy";
  if (provider === "opencode") {
    const ocAvail = getOpenCodeAvailabilityForNode(resolvedNodeId);
    if (!ocAvail.available) {
      state.creatingNewChat = null;
      showToast(ocAvail.reason || "OpenCode ACP is not available on this host");
      return null;
    }
  }

  try {
    const createBody = { ...(cwd ? { cwd } : {}), additionalDirectories };
    if (projectId) {
      createBody.projectId = projectId;
    } else if (selectedProj?.id) {
      createBody.projectId = selectedProj.id;
    }
    if (resolvedNodeId !== "local") createBody.nodeId = resolvedNodeId;
    if (provider !== "agy") createBody.provider = provider;
    if (provider === "opencode") {
      const catKey = getProviderCatalogKey("opencode", resolvedNodeId);
      const catOpts = Array.isArray(state.providerCatalogs[catKey]?.configOptions)
        ? state.providerCatalogs[catKey].configOptions
        : getOpenCodeConfigOptions();
      const vals = getOpenCodeActiveValues(catOpts);
      if (vals.model) {
        createBody.model = vals.model;
        recordOpenCodeModelLocal(vals.model);
      }
      if (vals.effort) createBody.effort = vals.effort;
      if (vals.mode) createBody.mode = vals.mode;
    } else if (state.pendingNewChatModelState) {
      createBody.modelState = state.pendingNewChatModelState;
    }
    const created = await apiFetch("/api/sessions", {
      method: "POST",
      body: createBody,
    });
    const prevDraftKey = getCurrentComposerDraftKey();
    state.pendingExtraDirs = [];
    renderAttachmentChips();
    state.pendingNewChatModelState = null;
    state.openCodeDraftModel = "";
    state.openCodeDraftEffort = "";
    state.openCodeDraftMode = "";
    state.draftNewChat = false;
    state.draftProject = null;
    state.creatingNewChat = null;
    try {
      if (draftProjectMenuEl?.matches?.(":popover-open")) {
        draftProjectMenuEl.hidePopover();
      }
    } catch {
      // Ignore unsupported environments
    }
    renderHandoffStageBar();
    if (!created.provider) created.provider = provider;
    mergeSessionMeta(created, created);
    if (!Array.isArray(created.messages)) created.messages = [];
    if (initialOptimisticUserMsg) {
      created.messages.push(initialOptimisticUserMsg);
      syncBusyStartedAt(created, true, null);
      created.busy = true;
    }
    if (!Array.isArray(created.pendingQuestions)) created.pendingQuestions = [];
    if (!Array.isArray(created.queuedMessages)) created.queuedMessages = [];
    const createdProjKey = getSessionProjectInfo(created).key;
    if (state.collapsedProjects.delete(createdProjKey)) {
      saveCollapsedProjects();
    }
    state.sessions.unshift({
      sessionId: created.sessionId,
      provider: created.provider || provider,
      canDelete: Boolean(created.canDelete),
      cwd: created.cwd,
      ...(resolvedNodeId !== "local"
        ? {
            nodeId: resolvedNodeId,
            nodeLabel: created.nodeLabel || getNodeLabel(resolvedNodeId),
            nodeOnline: created.nodeOnline ?? isNodeOnline(resolvedNodeId),
            offline: Boolean(created.offline),
          }
        : {}),
      projectId: created.projectId || "",
      projectName: created.projectName || "",
      projectKey: created.projectKey || "",
      projectCwd: created.projectCwd || "",
      projectWorkspacePaths: Array.isArray(created.projectWorkspacePaths)
        ? created.projectWorkspacePaths
        : [],
      title: created.title || "New conversation",
      acpTitle: created.acpTitle || created.title || "New conversation",
      hasCustomTitle: Boolean(created.hasCustomTitle),
      archived: Boolean(created.archived),
      archivedAt: created.archivedAt || null,
      busy: Boolean(created.busy),
      busyStartedAt: created.busy ? created.busyStartedAt || null : null,
      updatedAt: new Date().toISOString(),
    });
    created._loadedAt = Date.now();
    state.loadedCache.set(created.sessionId, created);
    if (initialOptimisticUserMsg) {
      clearComposerDraftForKey(DRAFT_COMPOSER_KEY);
      if (prevDraftKey && prevDraftKey !== DRAFT_COMPOSER_KEY && prevDraftKey !== created.sessionId) {
        saveComposerDraftForKey(prevDraftKey);
      }
    } else if (prevDraftKey && prevDraftKey !== created.sessionId) {
      saveComposerDraftForKey(prevDraftKey);
    }
    state.activeChatId = created.sessionId;
    state.activeSession = created;
    persistActiveChatId(created.sessionId);
    if (
      !initialOptimisticUserMsg
        ? prevDraftKey !== created.sessionId
        : prevDraftKey && prevDraftKey !== DRAFT_COMPOSER_KEY && prevDraftKey !== created.sessionId
    ) {
      restoreComposerDraftForKey(created.sessionId);
    }
    state.activeFilePath = null;
    state.activeChangeId = null;
    resetEnvStateForSessionSwitch();
    if (state.inSettings) closeSettingsModal();
    if (state.inUsage) setView("chat");
    if (window.innerWidth <= 780) {
      document.body.classList.add("sidebar-collapsed");
      updateBackdrop();
    }
    subscribeWsToActive();
    renderWorkspaceFilterMenu();
    renderAllChatViews({ preserveScroll: false });
    renderAcpStatus();
    refreshChanges({ force: true });
    if (state.activeInspectorTab !== "environment") {
      refreshEnvironment({ force: true });
    }
    refreshSwarm({ force: true });
    refreshFileTree({ force: true });
    promptInputEl.focus();
    return created;
  } catch (err) {
    state.creatingNewChat = null;
    showToast(err.message);
    if (state.draftNewChat) {
      renderMessages({ preserveScroll: false });
      renderAcpStatus();
    }
    return null;
  }
}

async function forkConversation(targetSession, { followUpPrompt = "", attachments = [] } = {}) {
  if (!targetSession?.sessionId) {
    showToast("Open a conversation with at least one message before forking");
    return null;
  }
  if (targetSession.busy) {
    showToast("Wait for the current turn to finish before forking");
    return null;
  }
  try {
    const prov = targetSession.provider || "agy";
    const forked = await apiFetch(
      appendNodeIdQuery(`/api/sessions/${encodeURIComponent(targetSession.sessionId)}/fork`, getSessionNodeId(targetSession)),
      {
        method: "POST",
        body: {
          provider: prov,
          cwd: targetSession.cwd || "",
          sourceTitle: targetSession.title || "",
        },
      },
    );
    if (!forked?.sessionId) return null;
    if (!forked.provider) forked.provider = prov;
    mergeSessionMeta(forked, forked);
    if (!Array.isArray(forked.pendingPermissions)) forked.pendingPermissions = [];
    if (!Array.isArray(forked.pendingQuestions)) forked.pendingQuestions = [];
    if (!Array.isArray(forked.queuedMessages)) forked.queuedMessages = [];

    const forkedNodeId = forked.nodeId || getSessionNodeId(targetSession) || "local";
    const forkedNode = forkedNodeId !== "local" ? getNodeById(forkedNodeId) : null;
    const forkedNodeOnline =
      forkedNodeId === "local"
        ? true
        : typeof forked.nodeOnline === "boolean"
          ? forked.nodeOnline
          : Boolean(forkedNode?.online ?? targetSession.nodeOnline);
    const forkedOffline =
      forkedNodeId === "local" ? false : Boolean(forked.offline ?? !forkedNodeOnline);
    const forkedNodeLabel =
      forked.nodeLabel || targetSession.nodeLabel || forkedNode?.label || getNodeLabel(forkedNodeId);
    forked.nodeId = forkedNodeId;
    if (forkedNodeId !== "local") {
      forked.nodeLabel = forkedNodeLabel;
      forked.nodeOnline = forkedNodeOnline;
      forked.offline = forkedOffline;
    }

    const forkedProjKey = getSessionProjectInfo(forked).key;
    if (state.collapsedProjects.delete(forkedProjKey)) {
      saveCollapsedProjects();
    }

    state.sessions = state.sessions.filter((s) => s.sessionId !== forked.sessionId);
    state.sessions.unshift({
      sessionId: forked.sessionId,
      provider: forked.provider || prov,
      canDelete: Boolean(forked.canDelete),
      canFork: Boolean(forked.canFork),
      forkMode: forked.forkMode || null,
      forkedFrom: forked.forkedFrom || null,
      cwd: forked.cwd ?? targetSession.cwd ?? "",
      projectId: forked.projectId || "",
      projectName: forked.projectName || "",
      projectKey: forked.projectKey || "",
      projectCwd: forked.projectCwd || "",
      projectWorkspacePaths: Array.isArray(forked.projectWorkspacePaths)
        ? forked.projectWorkspacePaths
        : [],
      ...(forkedNodeId !== "local"
        ? {
            nodeId: forkedNodeId,
            nodeLabel: forkedNodeLabel,
            nodeOnline: forkedNodeOnline,
            offline: forkedOffline,
          }
        : {}),
      title: forked.title || "Forked conversation",
      acpTitle: forked.acpTitle || forked.title || "Forked conversation",
      hasCustomTitle: Boolean(forked.hasCustomTitle),
      archived: Boolean(forked.archived),
      archivedAt: forked.archivedAt || null,
      updatedAt: new Date().toISOString(),
    });
    forked._loadedAt = Date.now();
    state.loadedCache.set(forked.sessionId, forked);

    const prevDraftKey = getCurrentComposerDraftKey();
    if (prevDraftKey && prevDraftKey !== forked.sessionId) {
      saveComposerDraftForKey(prevDraftKey);
    }

    state.pendingBackendSwitch = null;
    state.draftNewChat = false;
    state.draftProject = null;
    state.creatingNewChat = null;
    renderHandoffStageBar();

    state.activeChatId = forked.sessionId;
    state.activeSession = forked;
    persistActiveChatId(forked.sessionId);
    if (prevDraftKey !== forked.sessionId) {
      restoreComposerDraftForKey(forked.sessionId);
    }
    state.activeFilePath = null;
    state.activeChangeId = null;
    resetEnvStateForSessionSwitch();
    if (state.inSettings) closeSettingsModal();
    if (state.inUsage) setView("chat");
    if (window.innerWidth <= 780) {
      document.body.classList.add("sidebar-collapsed");
      updateBackdrop();
    }
    subscribeWsToActive();
    renderWorkspaceFilterMenu();
    renderAllChatViews({ preserveScroll: false });
    renderAcpStatus();
    refreshChanges({ force: true });
    refreshEnvironment({ force: true });
    refreshSwarm({ force: true });
    refreshFileTree({ force: true });
    showToast(forked.forkMode === "native" ? "Forked conversation" : "Forked conversation (context seeded)");

    if (followUpPrompt || attachments.length) {
      await sendPromptText(followUpPrompt, {
        attachmentsOverride: attachments,
        skipForkIntercept: true,
      });
    } else {
      promptInputEl.focus?.();
    }
    return forked;
  } catch (err) {
    showToast(err.message);
    return null;
  }
}

btnNewChatEl?.addEventListener("click", () => {
  openNewChatDraft();
});

btnNewFolderEl?.addEventListener("click", () => {
  openCreateFolderDialog();
});

chatSearchEl.addEventListener("input", () => {
  state.searchQuery = chatSearchEl.value;
  state.archivedSearchExpanded = null;
  if (!state.animatingArchiveIds.has(sessionId)) {
    renderChatList();
  }
});

// Top-level Views (Chat / Usage & Quota) + Floating Settings Modal
let settingsOpenEpoch = 0;
let settingsUserEdited = false;

function closeSettingsModal() {
  hideUiTooltip({ immediate: true });
  settingsOpenEpoch++;
  if (settingsDialogEl?.open) {
    settingsDialogEl.close?.();
  }
  state.inSettings = false;
  btnOpenSettingsEl?.setAttribute?.("aria-expanded", "false");
  syncAndroidBackState();
}

function setView(view) {
  if (view === "settings") {
    openSettingsView();
    return;
  }
  if (state.inSettings || settingsDialogEl?.open) {
    closeSettingsModal();
  }
  const nextView = view === "usage" ? "usage" : "chat";
  const changed = nextView !== state.activeView;
  if (state.activeView === "chat" && nextView !== "chat" && state.activeChatId) {
    saveScrollPositionForSession(state.activeChatId);
  }
  state.activeView = nextView;
  state.inUsage = nextView === "usage";
  if (nextView === "chat" && state.activeChatId) {
    state.unreadChats.delete(state.activeChatId);
  }
  if (viewChatEl) viewChatEl.hidden = nextView !== "chat";
  if (viewUsageEl) viewUsageEl.hidden = nextView !== "usage";
  document.body.classList.toggle("in-usage", state.inUsage);
  if (btnOpenUsageEl) btnOpenUsageEl.setAttribute("aria-current", state.inUsage ? "page" : "false");
  if (state.inUsage && window.innerWidth <= 780) {
    document.body.classList.add("sidebar-collapsed");
  }
  syncNewChatButtonState();
  renderChatList();
  updateBackdrop();
  if (changed) {
    const activeEl = state.inUsage ? viewUsageEl : viewChatEl;
    replayAnimClass(activeEl, "view-enter", ["view-enter"]);
    if (state.inUsage) {
      viewUsageEl?.querySelector("h1")?.focus({ preventScroll: true });
      usageController?.activate();
    } else {
      usageController?.clearUsageUrl();
      if (state.activeChatId) restoreScrollPositionForSession(state.activeChatId);
    }
  } else if (state.inUsage) {
    usageController?.activate();
  }
}

function activateSettingsPanel(nextPanel) {
  const prevIdx = SETTINGS_PANEL_ORDER.indexOf(state.activeSettingsPanel);
  const nextIdx = SETTINGS_PANEL_ORDER.indexOf(nextPanel);
  state.activeSettingsPanel = nextPanel;
  document.querySelectorAll("#settings-nav [data-panel]").forEach((b) => {
    if (b.dataset.panel === state.activeSettingsPanel) {
      b.setAttribute("aria-current", "page");
    } else {
      b.removeAttribute("aria-current");
    }
  });
  let activePanelEl = null;
  document.querySelectorAll(".settings-panel").forEach((panel) => {
    const isMatch = panel.dataset.panel === state.activeSettingsPanel;
    panel.hidden = !isMatch;
    if (isMatch) activePanelEl = panel;
  });
  if (prevIdx !== nextIdx && settingsBodyEl) {
    settingsBodyEl.scrollTop = 0;
  }
  if (activePanelEl && prevIdx !== nextIdx) {
    replayAnimClass(
      activePanelEl,
      nextIdx >= prevIdx ? "panel-enter-down" : "panel-enter-up",
      ["panel-enter-down", "panel-enter-up"],
    );
  }
}

document.getElementById("btn-open-usage")?.addEventListener("click", () => {
  setView(state.inUsage ? "chat" : "usage");
});

document.getElementById("btn-usage-back")?.addEventListener("click", () => {
  setView("chat");
});

document.getElementById("btn-usage-sidebar-toggle")?.addEventListener("click", () => {
  toggleSidebar();
});

function openSettingsView(panel = null) {
  if (!settingsDialogEl) return;
  const epoch = ++settingsOpenEpoch;
  settingsUserEdited = false;
  closeOpenPopovers();
  hideUiTooltip({ immediate: true });
  if (panel && SETTINGS_PANEL_ORDER.includes(panel)) {
    activateSettingsPanel(panel);
  }
  syncSettingsUIFromState();
  state.inSettings = true;
  btnOpenSettingsEl?.setAttribute?.("aria-expanded", "true");
  if (!settingsDialogEl.open) {
    settingsDialogEl.showModal?.();
    settingsDialogEl.querySelector?.("h1")?.focus?.({ preventScroll: true });
  }
  syncAndroidBackState();
  loadSecurityPanelData();
  if (state.activeSettingsPanel === "storage") {
    loadStoragePanelData();
  } else if (state.activeSettingsPanel === "devices") {
    loadDevicesPanelData();
  }
  apiFetch("/api/settings")
    .then((fresh) => {
      if (epoch !== settingsOpenEpoch) return;
      if (!settingsDialogEl.open && !state.inSettings) return;
      if (settingsUserEdited) return;
      applySettingsPayload(fresh);
      syncSettingsUIFromState();
    })
    .catch(() => {
      // Keep existing cached settings
    });
}

btnOpenSettingsEl?.addEventListener("click", () => {
  openSettingsView();
});

settingsDialogEl?.addEventListener("close", () => {
  settingsOpenEpoch++;
  state.inSettings = false;
  state.activeDeviceMenuNodeId = null;
  state.editingDeviceLabelId = null;
  state.editingDeviceLabelDraft = "";
  state.pendingRevokeDeviceId = null;
  try {
    if (deviceItemMenuEl?.matches?.(":popover-open")) deviceItemMenuEl.hidePopover();
  } catch {
    // Ignore unsupported pseudo-classes
  }
  btnOpenSettingsEl?.setAttribute?.("aria-expanded", "false");
  hideUiTooltip({ immediate: true });
});

settingsDialogEl?.addEventListener("cancel", (e) => {
  if (state.editingDeviceLabelId) {
    e.preventDefault();
    state.editingDeviceLabelId = null;
    state.editingDeviceLabelDraft = "";
    renderDevicesPanel();
    return;
  }
  if (state.pendingRevokeDeviceId) {
    e.preventDefault();
    state.pendingRevokeDeviceId = null;
    renderDevicesPanel();
  }
});

settingsDialogEl?.addEventListener("input", () => {
  settingsUserEdited = true;
});

settingsDialogEl?.addEventListener("change", () => {
  settingsUserEdited = true;
});

document.getElementById("settings-nav").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-panel]");
  if (!btn) return;
  const nextPanel = btn.dataset.panel;
  if (nextPanel === state.activeSettingsPanel) return;
  triggerHaptic("tick");
  activateSettingsPanel(nextPanel);
  if (nextPanel === "security") loadSecurityPanelData();
  if (nextPanel === "storage") loadStoragePanelData();
  if (nextPanel === "devices") loadDevicesPanelData();
});

document.querySelectorAll(".seg-btn[data-theme]").forEach((btn) => {
  btn.addEventListener("click", () => {
    settingsUserEdited = true;
    if (btn.dataset.theme !== state.settings.theme) {
      triggerHaptic("tick");
    }
    applyTheme(btn.dataset.theme);
  });
});

for (const btn of Array.from(document.querySelectorAll(".appearance-swatch-btn"))) {
  if (btn.dataset?.accentPreset) {
    btn.addEventListener("click", () => {
      triggerHaptic("tick");
      applyAppearanceColors({ accentPreset: btn.dataset.accentPreset, accentCustom: "" });
    });
  } else if (btn.dataset?.bgPreset) {
    btn.addEventListener("click", () => {
      triggerHaptic("tick");
      applyAppearanceColors({ bgPreset: btn.dataset.bgPreset, bgCustom: "" });
    });
  }
}

document.getElementById("set-accent-custom-picker")?.addEventListener("input", (e) => {
  applyAppearanceColors({ accentCustom: e.target.value });
});

document.getElementById("set-accent-custom-hex")?.addEventListener("input", (e) => {
  const norm = normalizeHexColor(e.target.value);
  if (norm) applyAppearanceColors({ accentCustom: norm });
});

document.getElementById("set-accent-custom-hex")?.addEventListener("change", (e) => {
  const raw = String(e.target.value || "").trim();
  if (!raw) {
    applyAppearanceColors({ accentCustom: "" });
    return;
  }
  const norm = normalizeHexColor(raw);
  if (norm) {
    applyAppearanceColors({ accentCustom: norm });
  } else {
    syncAppearanceColorUI();
  }
});

document.getElementById("btn-accent-reset")?.addEventListener("click", () => {
  triggerHaptic("tick");
  applyAppearanceColors({ accentPreset: DEFAULT_ACCENT_PRESET, accentCustom: "" });
});

document.getElementById("set-bg-custom-picker")?.addEventListener("input", (e) => {
  applyAppearanceColors({ bgCustom: e.target.value });
});

document.getElementById("set-bg-custom-hex")?.addEventListener("input", (e) => {
  const norm = normalizeHexColor(e.target.value);
  if (norm) applyAppearanceColors({ bgCustom: norm });
});

document.getElementById("set-bg-custom-hex")?.addEventListener("change", (e) => {
  const raw = String(e.target.value || "").trim();
  if (!raw) {
    applyAppearanceColors({ bgCustom: "" });
    return;
  }
  const norm = normalizeHexColor(raw);
  if (norm) {
    applyAppearanceColors({ bgCustom: norm });
  } else {
    syncAppearanceColorUI();
  }
});

document.getElementById("btn-bg-reset")?.addEventListener("click", () => {
  triggerHaptic("tick");
  applyAppearanceColors({ bgPreset: DEFAULT_BG_PRESET, bgCustom: "" });
});

document.querySelectorAll(".seg-btn[data-verbosity]").forEach((btn) => {
  btn.addEventListener("click", () => {
    settingsUserEdited = true;
    if (btn.dataset.verbosity !== state.settings.verbosity) {
      triggerHaptic("tick");
    }
    applyVerbosity(btn.dataset.verbosity);
  });
});

hapticsSettingRowEl?.addEventListener("click", (e) => {
  const btn = e.target?.closest?.(".seg-btn");
  if (!btn?.dataset?.haptics) return;
  applyHapticsMode(btn.dataset.haptics, { preview: true });
});

function syncSettingsModelAndEffortOptions() {
  const modelSel = document.getElementById("set-default-model");
  const effSel = document.getElementById("set-default-effort");
  const opts = getEffectiveConfigOptions();
  const modelOpt = opts.find((o) => o.id === "model") || FALLBACK_CONFIG_OPTIONS[0];
  const singleModels = getAvailableSingleModels(modelOpt);
  const presetModels = (modelOpt.options || []).filter((o) => isNativePresetModel(o.value));

  const orchGrp = document.createElement("optgroup");
  orchGrp.label = "Orchestrator";
  for (const o of presetModels) {
    const el = document.createElement("option");
    el.value = o.value;
    el.textContent = o.name;
    orchGrp.appendChild(el);
  }

  const gemGrp = document.createElement("optgroup");
  gemGrp.label = "Gemini";
  const thirdGrp = document.createElement("optgroup");
  thirdGrp.label = "Third Party";
  for (const o of singleModels) {
    const el = document.createElement("option");
    el.value = o.value;
    el.textContent = o.name;
    if (String(o.value).startsWith("gemini")) {
      gemGrp.appendChild(el);
    } else {
      thirdGrp.appendChild(el);
    }
  }

  const selGroups = [];
  if (orchGrp.childNodes.length) selGroups.push(orchGrp);
  if (gemGrp.childNodes.length) selGroups.push(gemGrp);
  if (thirdGrp.childNodes.length) selGroups.push(thirdGrp);
  modelSel.replaceChildren(...selGroups);
  if (state.settings.defaultModel === "orchestrator") {
    state.settings.defaultModel = "gemini-pro-orchestrator-neon";
  }
  modelSel.value = state.settings.defaultModel;

  const validEffs = getValidEffortsForModel(state.settings.defaultModel);
  if (!validEffs.length) {
    effSel.disabled = true;
    effSel.innerHTML = `<option value="">Managed by model</option>`;
    effSel.value = "";
    return;
  }

  effSel.disabled = false;
  if (!validEffs.includes(state.settings.defaultEffort)) {
    state.settings.defaultEffort = validEffs.includes("high") ? "high" : validEffs[0];
  }
  effSel.replaceChildren(
    ...validEffs.map((v) => {
      const el = document.createElement("option");
      el.value = v;
      el.textContent = EFFORT_DISPLAY[v] || v;
      return el;
    }),
  );
  effSel.value = state.settings.defaultEffort;
}

function renderAllowlistChips() {
  const container = document.getElementById("allowlist-chips");
  if (!container) return;
  withPreservedScroll(settingsBodyEl, () => {
    const frag = document.createDocumentFragment();
    for (const rule of state.settings.allowlist) {
      const chip = document.createElement("span");
      chip.className = "chip";
      const text = document.createElement("span");
      text.textContent = rule;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "chip-remove";
      rm.setAttribute("aria-label", `Remove ${rule}`);
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        state.settings.allowlist = state.settings.allowlist.filter((r) => r !== rule);
        renderAllowlistChips();
      });
      chip.append(text, rm);
      frag.appendChild(chip);
    }
    container.replaceChildren(frag);
  });
}

async function loadSecurityPanelData() {
  try {
    const res = await apiFetch("/api/auth/sessions");
    state.authSessions = Array.isArray(res.sessions) ? res.sessions : [];
    renderActiveSessions();
  } catch {
    // Ignore transient failure
  }
}

function renderActiveSessions() {
  const el = document.getElementById("active-sessions-list");
  if (!el) return;
  withPreservedScroll(settingsBodyEl, () => {
    const frag = document.createDocumentFragment();
    for (const s of state.authSessions) {
      const row = document.createElement("div");
      row.className = "session-row";
      const info = document.createElement("div");
      const dev = document.createElement("div");
      dev.textContent = `${s.device}${s.current ? " (this browser)" : ""}`;
      const meta = document.createElement("div");
      meta.className = "muted tabular";
      meta.textContent = `${s.ip} · Active ${formatRelativeTime(s.lastSeenAt)}`;
      info.append(dev, meta);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary-btn";
      btn.textContent = "Revoke";
      btn.addEventListener("click", async () => {
        try {
          const res = await apiFetch(`/api/auth/sessions/${encodeURIComponent(s.sid)}`, {
            method: "DELETE",
          });
          if (res.revokedCurrent) {
            window.location.replace("/login");
            return;
          }
          state.authSessions = state.authSessions.filter((x) => x.sid !== s.sid);
          renderActiveSessions();
          showToast(`Revoked session (${s.device})`);
        } catch (err) {
          showToast(err.message);
        }
      });
      row.append(info, btn);
      frag.appendChild(row);
    }
    if (!state.authSessions.length) {
      const empty = document.createElement("div");
      empty.className = "muted";
      empty.textContent = "No active sessions found.";
      frag.appendChild(empty);
    }
    el.replaceChildren(frag);
  });
}

let activePairPayload = null;
let pairShellMode = /Windows/i.test(window.navigator?.userAgent || "") ? "powershell" : "posix";

function formatPairCommand(pairData, includeCfAccess = false, shellMode = pairShellMode) {
  if (!pairData?.code) return "";
  const origin = window.location?.origin || "https://agy.example.com";
  if (shellMode === "powershell") {
    const prefix = includeCfAccess
      ? '$env:AGYREMOTE_CF_ACCESS_CLIENT_ID="<cf-client-id>"; $env:AGYREMOTE_CF_ACCESS_CLIENT_SECRET="<cf-client-secret>"; '
      : "";
    return `${prefix}$env:AGYREMOTE_PAIR_CODE="${pairData.code}"; try { node server.js --spoke --hub "${origin}" } finally { Remove-Item Env:AGYREMOTE_PAIR_CODE -ErrorAction SilentlyContinue }`;
  }
  const prefix = includeCfAccess
    ? 'AGYREMOTE_CF_ACCESS_CLIENT_ID="<cf-client-id>" AGYREMOTE_CF_ACCESS_CLIENT_SECRET="<cf-client-secret>" '
    : "";
  return `${prefix}AGYREMOTE_PAIR_CODE="${pairData.code}" node server.js --spoke --hub "${origin}"`;
}

function formatAutostartCommand() {
  return "node server.js --install-autostart --auto-update";
}

function setPairDialogStatus(kind, text) {
  const dotEl = document.getElementById("pair-device-status-dot");
  const txtEl = document.getElementById("pair-device-status-text");
  if (dotEl) {
    const isActive = kind === "online" || kind === "paired";
    dotEl.className = `device-status-dot ${isActive ? "is-online" : "is-offline"}`;
  }
  if (txtEl) txtEl.textContent = String(text || "");
}

function renderPairDialogResult(pairData) {
  activePairPayload = pairData || null;
  const resEl = document.getElementById("pair-device-result");
  const codeEl = document.getElementById("pair-device-code");
  const expEl = document.getElementById("pair-device-expiry");
  const cmdEl = document.getElementById("pair-device-cmd");
  const autostartEl = document.getElementById("pair-autostart-cmd");
  const cfEl = document.getElementById("pair-device-cf-access");
  const posixBtn = document.getElementById("pair-shell-posix");
  const psBtn = document.getElementById("pair-shell-powershell");
  const genBtn = document.getElementById("btn-generate-pair-code");
  const cancelBtn = document.getElementById("btn-cancel-pair-device");
  if (posixBtn) posixBtn.setAttribute("aria-pressed", pairShellMode === "posix" ? "true" : "false");
  if (psBtn) psBtn.setAttribute("aria-pressed", pairShellMode === "powershell" ? "true" : "false");
  if (!resEl) return;
  if (!pairData) {
    resEl.hidden = true;
    if (codeEl) codeEl.textContent = "";
    if (expEl) expEl.textContent = "";
    if (cmdEl) cmdEl.textContent = "";
    if (autostartEl) autostartEl.textContent = "";
    if (genBtn) {
      genBtn.className = "primary-btn";
      genBtn.textContent = "Generate code";
    }
    if (cancelBtn) {
      cancelBtn.className = "secondary-btn";
      cancelBtn.textContent = "Cancel";
    }
    setPairDialogStatus("waiting", "Waiting for device to connect…");
    return;
  }
  resEl.hidden = false;
  if (codeEl) codeEl.textContent = pairData.code || "";
  if (expEl) expEl.textContent = pairData.expiresAt ? `Expires ${formatRelativeTime(pairData.expiresAt) || pairData.expiresAt}` : "";
  if (cmdEl) cmdEl.textContent = formatPairCommand(pairData, Boolean(cfEl?.checked), pairShellMode);
  if (autostartEl) autostartEl.textContent = formatAutostartCommand();
  if (genBtn) {
    genBtn.className = "secondary-btn";
    genBtn.textContent = "Regenerate";
  }
  if (cancelBtn) {
    cancelBtn.className = "primary-btn";
    cancelBtn.textContent = "Done";
  }
  setPairDialogStatus("waiting", `Waiting for ${pairData.label || pairData.nodeId || "device"} to connect…`);
}

function openPairDeviceDialog(prefill = null) {
  const dlg = document.getElementById("pair-device-dialog");
  const lblInput = document.getElementById("pair-device-label");
  if (!dlg) return;
  if (lblInput) {
    lblInput.value = prefill?.label || "";
    lblInput.readOnly = Boolean(prefill?.code);
  }
  renderPairDialogResult(prefill?.code ? prefill : null);
  dlg.showModal?.();
}

async function loadDevicesPanelData() {
  try {
    const res = await apiFetch("/api/nodes");
    if (typeof res.localLabel === "string") state.localNodeLabel = res.localLabel;
    if (Array.isArray(res.nodes)) state.nodes = res.nodes;
    if (res.customizationsSummary && typeof res.customizationsSummary === "object") {
      state.customizationsSummary = res.customizationsSummary;
    }
    renderDevicesPanel();
  } catch {
    // Ignore transient failure
  }
}

function formatCustomizationsSummaryText(summary) {
  const counts = summary?.counts;
  if (!counts || typeof counts !== "object") {
    return "Syncs ~/.gemini/config/GEMINI.md, rules/*.md, and skills/* from this Hub to unlocked spokes. Extra spoke-local skills are preserved.";
  }
  const parts = [];
  if (counts.hasGeminiMd) parts.push("GEMINI.md");
  const extraRules = Math.max(0, Number(counts.ruleFiles || 0) - (counts.hasGeminiMd ? 1 : 0));
  if (extraRules > 0) parts.push(`${extraRules} rule${extraRules === 1 ? "" : "s"}`);
  const skillCount = Number(counts.skills || 0);
  parts.push(`${skillCount} skill${skillCount === 1 ? "" : "s"}`);
  const fileCount = Number(counts.files || 0);
  const truncNote = summary?.truncated ? " · size/count cap hit" : "";
  return `Syncs ~/.gemini/config/GEMINI.md, rules/*.md, and skills/* to unlocked spokes (Hub: ${parts.join(" · ")}, ${fileCount} file${fileCount === 1 ? "" : "s"}${truncNote}).`;
}

function openDeviceActionMenu(node, triggerBtn) {
  if (!deviceItemMenuEl || !node?.id) return;
  state.activeDeviceMenuNodeId = node.id;
  document.querySelectorAll('.device-more-btn[aria-expanded="true"]').forEach((b) => {
    if (b !== triggerBtn) b.setAttribute("aria-expanded", "false");
  });
  if (triggerBtn) triggerBtn.setAttribute("aria-expanded", "true");
  const fallbackRect = triggerBtn?.getBoundingClientRect?.();
  try {
    if (deviceItemMenuEl.matches?.(":popover-open")) {
      deviceItemMenuEl.hidePopover();
    }
    deviceItemMenuEl.showPopover(triggerBtn ? { source: triggerBtn } : undefined);
  } catch {
    // Popover fallback in headless DOM / older browsers
  }
  if (!supportsAnchor && fallbackRect) {
    positionFixedContextPopover(deviceItemMenuEl, fallbackRect, { alignEnd: true });
  }
}

if (deviceItemMenuEl) {
  deviceItemMenuEl.addEventListener("toggle", (e) => {
    if (e.newState !== "open") {
      document.querySelectorAll('.device-more-btn[aria-expanded="true"]').forEach((b) => {
        b.setAttribute("aria-expanded", "false");
      });
    }
  });
}

function focusDeviceRenameInput(nodeId) {
  const listEl = document.getElementById("devices-list");
  if (!listEl) return;
  const card = Array.from(listEl.querySelectorAll?.(".device-card") || []).find(
    (c) => c.dataset?.nodeId === nodeId,
  );
  const inp = card?.querySelectorAll?.(".device-label-input")?.[0];
  inp?.focus?.();
  inp?.select?.();
}

async function saveDeviceLabel(nodeId, nextLabel, fallbackLabel = nodeId) {
  const trimmed = String(nextLabel || "").trim();
  if (!trimmed) return false;
  try {
    const res = await apiFetch(`/api/nodes/${encodeURIComponent(nodeId)}`, {
      method: "PATCH",
      body: { label: trimmed },
    });
    if (res.node) {
      const idx = state.nodes.findIndex((x) => x.id === nodeId);
      if (idx >= 0) state.nodes[idx] = { ...state.nodes[idx], ...res.node };
    }
    state.editingDeviceLabelId = null;
    state.editingDeviceLabelDraft = "";
    renderDevicesPanel();
    showToast(`Renamed ${trimmed || fallbackLabel}`);
    return true;
  } catch (err) {
    showToast(err.message);
    return false;
  }
}

async function revokeDeviceNode(node) {
  if (!node?.id) return false;
  const preserveUsage = state.revokePreserveUsage !== false;
  try {
    await apiFetch(
      `/api/nodes/${encodeURIComponent(node.id)}${preserveUsage ? "?preserveUsage=1" : ""}`,
      { method: "DELETE" },
    );
    state.nodes = state.nodes.filter((x) => x.id !== node.id);
    state.openDeviceConfigIds.delete(node.id);
    if (state.pendingRevokeDeviceId === node.id) state.pendingRevokeDeviceId = null;
    if (state.editingDeviceLabelId === node.id) {
      state.editingDeviceLabelId = null;
      state.editingDeviceLabelDraft = "";
    }
    purgeNodeTerminals(node.id);
    renderDevicesPanel();
    if (preserveUsage) scheduleRemoteInventoryRefresh(120);
    triggerHaptic("reject", { bypassCooldown: true });
    showToast(
      preserveUsage
        ? `Revoked ${node.label || node.id} (token usage preserved on Hub)`
        : `Revoked ${node.label || node.id}`,
    );
    return true;
  } catch (err) {
    triggerHaptic("reject", { bypassCooldown: true });
    showToast(err.message);
    return false;
  }
}

deviceMenuRenameEl?.addEventListener("click", () => {
  const nodeId = state.activeDeviceMenuNodeId;
  try {
    deviceItemMenuEl?.hidePopover?.();
  } catch {
    // Ignore
  }
  const node = state.nodes.find((x) => x.id === nodeId);
  if (!node) return;
  state.pendingRevokeDeviceId = null;
  state.editingDeviceLabelId = node.id;
  state.editingDeviceLabelDraft = node.label || node.id;
  renderDevicesPanel();
  focusDeviceRenameInput(node.id);
});

deviceMenuRotateEl?.addEventListener("click", async () => {
  const nodeId = state.activeDeviceMenuNodeId;
  try {
    deviceItemMenuEl?.hidePopover?.();
  } catch {
    // Ignore
  }
  const node = state.nodes.find((x) => x.id === nodeId);
  if (!node) return;
  try {
    const res = await apiFetch(`/api/nodes/${encodeURIComponent(node.id)}/rotate`, { method: "POST" });
    await loadDevicesPanelData();
    openPairDeviceDialog({ ...res, label: node.label || node.id });
    showToast(`Rotated token for ${node.label || node.id}`);
  } catch (err) {
    showToast(err.message);
  }
});

deviceMenuRevokeEl?.addEventListener("click", () => {
  const nodeId = state.activeDeviceMenuNodeId;
  try {
    deviceItemMenuEl?.hidePopover?.();
  } catch {
    // Ignore
  }
  if (!nodeId) return;
  state.editingDeviceLabelId = null;
  state.editingDeviceLabelDraft = "";
  state.pendingRevokeDeviceId = nodeId;
  renderDevicesPanel();
});

function renderDevicesPanel() {
  withPreservedScroll(settingsBodyEl, renderDevicesPanelContent);
}

function renderDevicesPanelContent() {
  const localInput = document.getElementById("set-local-node-label");
  if (localInput && document.activeElement !== localInput) {
    localInput.value = state.localNodeLabel || "Linux";
  }
  const syncSwitch = document.getElementById("set-sync-global-customizations");
  if (syncSwitch) {
    syncSwitch.checked = Boolean(state.settings.syncGlobalCustomizations);
  }
  const syncDesc = document.getElementById("sync-customizations-desc");
  if (syncDesc) {
    syncDesc.textContent = formatCustomizationsSummaryText(state.customizationsSummary);
  }
  const nodes = Array.isArray(state.nodes) ? state.nodes : [];
  const onlineCount = nodes.filter((n) => n.online).length;
  const hubSummaryEl = document.getElementById("devices-hub-summary");
  if (hubSummaryEl) {
    hubSummaryEl.textContent = nodes.length
      ? `${onlineCount} of ${nodes.length} online`
      : "No spokes paired";
  }
  const spokesCountEl = document.getElementById("devices-spokes-count");
  if (spokesCountEl) {
    spokesCountEl.textContent = String(nodes.length);
  }
  const syncNowBtn = document.getElementById("btn-sync-customizations-now");
  if (syncNowBtn) {
    const hasEligibleSpoke = nodes.some(
      (n) => n.online && !n.capabilities?.lockMachineConfig && n.capabilities?.customizationsSync,
    );
    syncNowBtn.disabled = !hasEligibleSpoke;
  }
  const el = document.getElementById("devices-list");
  if (!el) return;
  if (!nodes.length) {
    const empty = document.createElement("div");
    empty.className = "devices-empty-state";
    empty.append(
      createUiIcon("ms-devices", { size: 20 }),
      document.createTextNode("No spokes paired yet. Click Add device to link your Mac or Windows PC."),
    );
    el.replaceChildren(empty);
    renderSidebarNodesStatus();
    return;
  }

  const frag = document.createDocumentFragment();
  for (const n of nodes) {
    const card = document.createElement("article");
    card.className = "device-card";
    card.dataset.nodeId = n.id;

    const head = document.createElement("div");
    head.className = "device-card-head";

    const identity = document.createElement("div");
    identity.className = "device-card-identity";

    const avatar = document.createElement("div");
    avatar.className = `device-avatar${n.online ? " is-online" : ""}`;
    avatar.setAttribute("aria-hidden", "true");
    const dot = document.createElement("span");
    dot.className = `device-status-dot ${n.online ? "is-online" : "is-offline"}`;
    avatar.append(createUiIcon(getDevicePlatformIconId(n.platform), { size: 19 }), dot);

    const titleCol = document.createElement("div");
    titleCol.className = "device-card-title-col";

    if (state.editingDeviceLabelId === n.id) {
      const renameForm = document.createElement("div");
      renameForm.className = "device-rename-form";
      const labelInput = document.createElement("input");
      labelInput.type = "text";
      labelInput.maxLength = 32;
      labelInput.className = "ui-input device-label-input";
      labelInput.value = state.editingDeviceLabelDraft || n.label || n.id;
      labelInput.setAttribute("aria-label", `Device label for ${n.id}`);
      labelInput.addEventListener("input", () => {
        state.editingDeviceLabelDraft = labelInput.value;
      });
      labelInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          saveDeviceLabel(n.id, labelInput.value, n.label || n.id);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          state.editingDeviceLabelId = null;
          state.editingDeviceLabelDraft = "";
          renderDevicesPanel();
        }
      });

      const confirmBtn = document.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.className = "primary-btn btn-xs btn-with-icon device-rename-save";
      confirmBtn.setAttribute("aria-label", "Save device name");
      const confirmLbl = document.createElement("span");
      confirmLbl.textContent = "Save";
      confirmBtn.append(createUiIcon("ms-check", { size: 13 }), confirmLbl);
      confirmBtn.addEventListener("click", () => {
        saveDeviceLabel(n.id, labelInput.value, n.label || n.id);
      });

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "icon-btn device-rename-cancel";
      cancelBtn.setAttribute("aria-label", "Cancel rename");
      cancelBtn.appendChild(createUiIcon("ms-close", { size: 14 }));
      cancelBtn.addEventListener("click", () => {
        state.editingDeviceLabelId = null;
        state.editingDeviceLabelDraft = "";
        renderDevicesPanel();
      });

      renameForm.append(labelInput, confirmBtn, cancelBtn);
      titleCol.appendChild(renameForm);
    } else {
      const nameRow = document.createElement("div");
      nameRow.className = "device-name-row";

      const nameEl = document.createElement("span");
      nameEl.className = "device-name-text";
      nameEl.textContent = n.label || n.id;

      const idSpan = document.createElement("span");
      idSpan.className = "device-id-tag";
      idSpan.textContent = n.id;

      const statusPill = document.createElement("span");
      statusPill.className = `device-status-pill ${n.online ? "is-online" : "is-offline"}`;
      statusPill.textContent = n.online ? "Online" : "Offline";

      const renameTrigger = document.createElement("button");
      renameTrigger.type = "button";
      renameTrigger.className = "icon-btn device-rename-trigger";
      renameTrigger.setAttribute("aria-label", `Rename ${n.label || n.id}`);
      renameTrigger.appendChild(createUiIcon("ms-edit", { size: 13 }));
      renameTrigger.addEventListener("click", () => {
        state.pendingRevokeDeviceId = null;
        state.editingDeviceLabelId = n.id;
        state.editingDeviceLabelDraft = n.label || n.id;
        renderDevicesPanel();
        focusDeviceRenameInput(n.id);
      });
      bindUiTooltipTrigger(renameTrigger, () => ({ title: "Rename device" }));

      nameRow.append(nameEl, idSpan, statusPill, renameTrigger);
      titleCol.appendChild(nameRow);
    }

    identity.append(avatar, titleCol);

    const actions = document.createElement("div");
    actions.className = "device-card-actions";

    const mc = n.machineConfig || {};
    const locked = Boolean(n.capabilities?.lockMachineConfig);
    const upd = n.updateStatus && typeof n.updateStatus === "object" ? n.updateStatus : null;
    const updStatus = upd?.status || "";
    const updBusy = updStatus === "checking" || updStatus === "restarting";
    const canUpdate = Boolean(n.capabilities?.autoUpdate) && !locked;

    const restartAcpBtn = document.createElement("button");
    restartAcpBtn.type = "button";
    restartAcpBtn.className = "secondary-btn btn-xs btn-with-icon";
    const restartAcpLbl = document.createElement("span");
    restartAcpLbl.textContent = "Restart ACP";
    restartAcpBtn.append(createUiIcon("ms-restart", { size: 13 }), restartAcpLbl);
    restartAcpBtn.disabled = !n.online;
    restartAcpBtn.addEventListener("click", async () => {
      restartAcpBtn.disabled = true;
      try {
        await apiFetch(`/api/nodes/${encodeURIComponent(n.id)}/acp/restart`, {
          method: "POST",
          body: { provider: "all" },
        });
        showToast(`ACP restart requested for ${n.label || n.id}`);
      } catch (err) {
        showToast(err.message);
      } finally {
        renderDevicesPanel();
      }
    });
    bindUiTooltipTrigger(restartAcpBtn, () => ({
      title: "Restart ACP",
      body: "Reload agy and opencode bridges cleanly when idle.",
    }));

    const updateBtn = document.createElement("button");
    updateBtn.type = "button";
    updateBtn.className = "secondary-btn btn-xs btn-with-icon";
    const updateLbl = document.createElement("span");
    updateLbl.textContent =
      updStatus === "checking" ? "Checking…" : updStatus === "restarting" ? "Restarting…" : "Update";
    updateBtn.append(createUiIcon("ms-download-update", { size: 13 }), updateLbl);
    updateBtn.disabled = !n.online || updBusy;
    updateBtn.addEventListener("click", async () => {
      updateBtn.disabled = true;
      try {
        await apiFetch(`/api/nodes/${encodeURIComponent(n.id)}/update`, {
          method: "POST",
          body: {},
        });
        const idx = state.nodes.findIndex((x) => x.id === n.id);
        if (idx >= 0) {
          state.nodes[idx] = {
            ...state.nodes[idx],
            updateStatus: {
              ...(state.nodes[idx].updateStatus || {}),
              status: "checking",
              checkedAt: new Date().toISOString(),
              error: null,
            },
          };
        }
        renderDevicesPanel();
        showToast(`Update check triggered for ${n.label || n.id}`);
      } catch (err) {
        showToast(err.message);
        renderDevicesPanel();
      }
    });
    bindUiTooltipTrigger(updateBtn, () => ({
      title: "Check for updates",
      body: "Pull latest fast-forward commits on this spoke when idle.",
    }));

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "icon-btn device-more-btn";
    moreBtn.setAttribute("aria-haspopup", "menu");
    moreBtn.setAttribute("aria-expanded", "false");
    moreBtn.setAttribute("aria-label", `More actions for ${n.label || n.id}`);
    moreBtn.appendChild(createUiIcon("ms-more-vert", { size: 16 }));
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openDeviceActionMenu(n, moreBtn);
    });
    bindUiTooltipTrigger(moreBtn, () => ({ title: "Rename, rotate token, or revoke" }));

    actions.append(restartAcpBtn);
    if (canUpdate) actions.append(updateBtn);
    actions.append(moreBtn);
    head.append(identity, actions);

    const meta = document.createElement("div");
    meta.className = "device-card-meta tabular";
    const plat = [n.platform, n.arch].filter(Boolean).join("/") || "pending pair";
    const agy = n.providers?.agy;
    const agySummary = agy?.connected
      ? `agy ${agy.version || "live"}`.trim()
      : agy?.lastError
        ? `agy error: ${agy.lastError}`
        : null;
    const oc = n.providers?.opencode;
    const showOc = Boolean(oc && (mc.opencodeEnabled || oc.connected || oc.lastError));
    const ocSummary = showOc
      ? oc.connected
        ? `opencode ${oc.version || "live"}`.trim()
        : oc.lastError
          ? `opencode error: ${oc.lastError}`
          : "opencode connecting"
      : null;
    const verSummary = n.appVersion
      ? `v${n.appVersion}${n.gitSha ? ` (${String(n.gitSha).slice(0, 7)})` : ""}`
      : n.gitSha
        ? String(n.gitSha).slice(0, 7)
        : null;
    const seen = !n.online ? (n.lastSeenAt ? `Last seen ${formatRelativeTime(n.lastSeenAt)}` : "Never seen") : null;
    const synced = n.lastUsageSyncAt
      ? `Usage ${formatRelativeTime(n.lastUsageSyncAt)} (${n.transcriptCount ?? 0} chats)`
      : "No usage synced yet";

    const metaItems = [
      { text: plat, icon: getDevicePlatformIconId(n.platform) },
      agySummary ? { text: agySummary, icon: "ms-sparkles", isError: Boolean(agy?.lastError && !agy?.connected) } : null,
      ocSummary ? { text: ocSummary, icon: "ms-terminal", isError: Boolean(oc?.lastError && !oc?.connected) } : null,
      verSummary ? { text: verSummary, icon: "ms-tag" } : null,
      seen ? { text: seen, icon: "ms-clock" } : null,
      { text: synced, icon: "ms-activity" },
    ].filter(Boolean);

    metaItems.forEach((item, idx) => {
      if (idx > 0) {
        const sep = document.createElement("span");
        sep.className = "device-meta-sep";
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "·";
        meta.appendChild(sep);
      }
      const span = document.createElement("span");
      span.className = item.isError ? "device-meta-item is-error" : "device-meta-item";
      const lbl = document.createElement("span");
      lbl.textContent = item.text;
      span.append(createUiIcon(item.icon, { size: 13 }), lbl);
      meta.appendChild(span);
    });

    const badges = document.createElement("div");
    badges.className = "device-card-badges";
    const appendBadge = (labelText, tone = "", iconId = "") => {
      const tag = document.createElement("span");
      tag.className = tone ? `device-cap-tag ${tone}` : "device-cap-tag";
      if (iconId) tag.appendChild(createUiIcon(iconId, { size: 12 }));
      const txt = document.createElement("span");
      txt.textContent = labelText;
      tag.appendChild(txt);
      badges.appendChild(tag);
    };
    if (n.capabilities?.autoUpdate) appendBadge("auto-update", "", "ms-cloud-sync");
    if (n.capabilities?.noTerminal) appendBadge("no-terminal", "", "ms-terminal");
    if (locked) appendBadge("locked", "", "ms-lock");
    const cust = n.customizationsStatus && typeof n.customizationsStatus === "object" ? n.customizationsStatus : null;
    const hubCustHash = state.customizationsSummary?.bundleHash || "";
    if (!locked && (state.settings.syncGlobalCustomizations || cust?.error)) {
      if (!n.capabilities?.customizationsSync) {
        appendBadge("Skills sync needs v0.3.35+", "is-warn", "ms-warning");
      } else if (cust?.error) {
        appendBadge(`Skills sync error: ${cust.error}`, "is-error", "ms-error");
      } else if (hubCustHash && cust?.bundleHash === hubCustHash) {
        appendBadge("Rules & skills synced", "is-good", "ms-check-circle");
      } else if (n.online) {
        appendBadge("Rules & skills out of sync", "is-warn", "ms-warning");
      }
    }
    if (updStatus) {
      const shortSha = (upd.currentSha || "").slice(0, 7);
      if (updStatus === "checking") appendBadge("Checking for update…", "is-warn", "ms-download-update");
      else if (updStatus === "restarting") appendBadge("Restarting for update…", "is-warn", "ms-download-update");
      else if (updStatus === "updated_pending_restart") {
        appendBadge(`Updated -> ${shortSha || "latest"} (restart pending)`, "is-warn", "ms-download-update");
      } else if (updStatus === "up_to_date") {
        appendBadge(`Up to date${shortSha ? ` (${shortSha})` : ""}`, "is-good", "ms-check-circle");
      } else if (updStatus === "rollback" || updStatus === "error") {
        appendBadge(upd.error ? `Update ${updStatus}: ${upd.error}` : `Update ${updStatus}`, "is-error", "ms-error");
      } else {
        appendBadge(upd.error ? `Update ${updStatus}: ${upd.error}` : `Update ${updStatus}`, "is-warn", "ms-warning");
      }
    }

    const diag = document.createElement("div");
    let diagText = "Usage, quota & live sessions synced";
    let diagTone = "";
    let diagIcon = "ms-check-circle";
    const scan = n.usageScan;
    if (scan?.readError) {
      diagText = `Scan error in ${scan.brainRoot || scan.geminiRoot}: ${scan.readError}`;
      diagTone = "is-error";
      diagIcon = "ms-error";
    } else if (isSpokeBelowM2(n.appVersion)) {
      diagText = `Running v${n.appVersion} (usage only) — pull latest & restart spoke for live chats`;
      diagTone = "is-warn";
      diagIcon = "ms-warning";
    } else if ((n.transcriptCount ?? 0) === 0 && scan && scan.brainExists === false) {
      diagText = `0 chats — folder not found: ${scan.brainRoot} (set --gemini-root or AGYREMOTE_GEMINI_ROOT)`;
      diagTone = "is-warn";
      diagIcon = "ms-warning";
    } else if ((n.transcriptCount ?? 0) === 0 && scan) {
      diagText = `0 chats found in ${scan.brainRoot} (${scan.brainEntries ?? 0} folders scanned)`;
      diagTone = "is-warn";
      diagIcon = "ms-warning";
    }
    diag.className = diagTone ? `device-card-diag ${diagTone}` : "device-card-diag";
    const diagSpan = document.createElement("span");
    diagSpan.textContent = diagText;
    diag.append(createUiIcon(diagIcon, { size: 14 }), diagSpan);

    const mcDetails = document.createElement("details");
    mcDetails.className = "device-machine-config";
    mcDetails.open = state.openDeviceConfigIds.has(n.id);
    mcDetails.addEventListener("toggle", () => {
      if (mcDetails.open) state.openDeviceConfigIds.add(n.id);
      else state.openDeviceConfigIds.delete(n.id);
    });

    const mcSummary = document.createElement("summary");
    mcSummary.className = "device-mc-toggle";
    const mcLeft = document.createElement("span");
    mcLeft.className = "device-mc-toggle-left";
    const mcLabel = document.createElement("span");
    mcLabel.textContent = "Machine config";
    mcLeft.append(createUiIcon("ms-tune", { size: 14 }), mcLabel);
    if (locked) {
      const p = document.createElement("span");
      p.className = "device-mc-summary-pill";
      p.textContent = "Read-only";
      mcLeft.appendChild(p);
    } else {
      if (mc.opencodeEnabled) {
        const p = document.createElement("span");
        p.className = "device-mc-summary-pill";
        p.textContent = "OpenCode";
        mcLeft.appendChild(p);
      }
      if (mc.sandbox) {
        const p = document.createElement("span");
        p.className = "device-mc-summary-pill";
        p.textContent = "Sandbox";
        mcLeft.appendChild(p);
      }
    }
    mcSummary.append(mcLeft, createUiIcon("ms-chevron-right", { size: 14, className: "device-mc-chevron" }));
    mcDetails.appendChild(mcSummary);

    const mcGrid = document.createElement("div");
    mcGrid.className = "device-mc-grid";

    const makeMcInput = (lblText, value, placeholder = "") => {
      const wrap = document.createElement("div");
      wrap.className = "device-mc-field";
      const lbl = document.createElement("label");
      lbl.textContent = lblText;
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "ui-input";
      inp.value = value || "";
      inp.placeholder = placeholder;
      inp.disabled = locked;
      wrap.append(lbl, inp);
      return { wrap, inp };
    };

    const agyField = makeMcInput("agy binary", mc.agyBin || "", "agy");
    const ocField = makeMcInput("OpenCode binary", mc.opencodeBin || "", "opencode");
    const cwdField = makeMcInput("Default folder", mc.defaultCwd || "", "~/Projects");
    mcGrid.append(agyField.wrap, ocField.wrap, cwdField.wrap);

    const mcChecks = document.createElement("div");
    mcChecks.className = "device-mc-checks";

    const ocCheckLbl = document.createElement("label");
    ocCheckLbl.className = "device-mc-switch-row";
    const ocCheck = document.createElement("input");
    ocCheck.type = "checkbox";
    ocCheck.className = "ui-switch";
    ocCheck.checked = Boolean(mc.opencodeEnabled);
    ocCheck.disabled = locked;
    const ocTxt = document.createElement("span");
    ocTxt.textContent = "Enable OpenCode";
    ocCheckLbl.append(ocCheck, ocTxt);

    const sbCheckLbl = document.createElement("label");
    sbCheckLbl.className = "device-mc-switch-row";
    const sbCheck = document.createElement("input");
    sbCheck.type = "checkbox";
    sbCheck.className = "ui-switch";
    sbCheck.checked = Boolean(mc.sandbox);
    sbCheck.disabled = locked;
    const sbTxt = document.createElement("span");
    sbTxt.textContent = "Sandbox mode";
    sbCheckLbl.append(sbCheck, sbTxt);

    mcChecks.append(ocCheckLbl, sbCheckLbl);

    const mcActions = document.createElement("div");
    mcActions.className = "device-mc-actions";

    const lockHint = document.createElement("span");
    lockHint.className = "device-mc-lock";
    const lockTxt = document.createElement("span");
    lockTxt.textContent = locked
      ? "Locked by --lock-machine-config on spoke"
      : n.online
        ? "Saves to spoke config when no turn is running"
        : "Spoke offline — save disabled until online";
    lockHint.append(createUiIcon(locked ? "ms-lock" : "ms-cloud-sync", { size: 13 }), lockTxt);

    const mcSaveBtn = document.createElement("button");
    mcSaveBtn.type = "button";
    mcSaveBtn.className = "secondary-btn btn-xs btn-with-icon";
    const mcSaveLbl = document.createElement("span");
    mcSaveLbl.textContent = "Save config";
    mcSaveBtn.append(createUiIcon("ms-check", { size: 13 }), mcSaveLbl);
    mcSaveBtn.disabled = locked || !n.online;
    mcSaveBtn.addEventListener("click", async () => {
      try {
        const res = await apiFetch(`/api/nodes/${encodeURIComponent(n.id)}`, {
          method: "PATCH",
          body: {
            machineConfig: {
              agyBin: agyField.inp.value.trim(),
              opencodeBin: ocField.inp.value.trim(),
              defaultCwd: cwdField.inp.value.trim(),
              opencodeEnabled: Boolean(ocCheck.checked),
              sandbox: Boolean(sbCheck.checked),
            },
          },
        });
        if (res.node) {
          const idx = state.nodes.findIndex((x) => x.id === n.id);
          if (idx >= 0) state.nodes[idx] = { ...state.nodes[idx], ...res.node };
        }
        renderDevicesPanel();
        showToast(`Updated machine config for ${n.label || n.id}`);
      } catch (err) {
        showToast(err.message);
      }
    });

    mcActions.append(lockHint, mcSaveBtn);
    mcDetails.append(mcGrid, mcChecks, mcActions);

    let revokeBar = null;
    if (state.pendingRevokeDeviceId === n.id) {
      revokeBar = document.createElement("div");
      revokeBar.className = "device-revoke-confirm";
      const msg = document.createElement("div");
      msg.className = "device-revoke-confirm-msg";
      const msgTxt = document.createElement("span");
      msgTxt.textContent = `Revoke ${n.label || n.id}? This disconnects the spoke and invalidates its token.`;
      msg.append(createUiIcon("ms-warning", { size: 14 }), msgTxt);

      const keepRow = document.createElement("label");
      keepRow.className = "device-revoke-preserve-row";
      const keepCb = document.createElement("input");
      keepCb.type = "checkbox";
      keepCb.className = "ui-switch";
      keepCb.checked = state.revokePreserveUsage !== false;
      keepCb.addEventListener("change", () => {
        state.revokePreserveUsage = keepCb.checked;
      });
      const keepTxt = document.createElement("span");
      keepTxt.textContent = "Preserve token usage history on Hub";
      keepRow.append(keepCb, keepTxt);

      const barActions = document.createElement("div");
      barActions.className = "device-revoke-confirm-actions";
      const cancelRevokeBtn = document.createElement("button");
      cancelRevokeBtn.type = "button";
      cancelRevokeBtn.className = "secondary-btn btn-xs device-revoke-cancel";
      cancelRevokeBtn.textContent = "Cancel";
      cancelRevokeBtn.addEventListener("click", () => {
        state.pendingRevokeDeviceId = null;
        renderDevicesPanel();
      });

      const confirmRevokeBtn = document.createElement("button");
      confirmRevokeBtn.type = "button";
      confirmRevokeBtn.className = "danger-btn btn-xs device-revoke-confirm-btn";
      confirmRevokeBtn.textContent = "Revoke device";
      confirmRevokeBtn.addEventListener("click", () => {
        revokeDeviceNode(n);
      });

      barActions.append(cancelRevokeBtn, confirmRevokeBtn);
      revokeBar.append(msg, keepRow, barActions);
    }

    const cardChildren = [head];
    if (revokeBar) cardChildren.push(revokeBar);
    cardChildren.push(meta);
    if (badges.childNodes.length) cardChildren.push(badges);
    cardChildren.push(diag, mcDetails);
    card.append(...cardChildren);
    frag.appendChild(card);
  }
  el.replaceChildren(frag);
  renderSidebarNodesStatus();
}

async function saveLocalNodeLabel() {
  const inp = document.getElementById("set-local-node-label");
  const nextLabel = inp?.value?.trim() || "";
  if (!nextLabel) return;
  try {
    const res = await apiFetch("/api/nodes/local", {
      method: "PATCH",
      body: { label: nextLabel },
    });
    state.localNodeLabel = res.localLabel || nextLabel;
    renderDevicesPanel();
    showToast(`Hub label updated to ${state.localNodeLabel}`);
  } catch (err) {
    showToast(err.message);
  }
}

document.getElementById("btn-save-local-node-label")?.addEventListener("click", saveLocalNodeLabel);
document.getElementById("set-local-node-label")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    saveLocalNodeLabel();
  }
});

document.getElementById("set-sync-global-customizations")?.addEventListener("change", async (e) => {
  const checked = Boolean(e.target?.checked);
  const prev = Boolean(state.settings.syncGlobalCustomizations);
  state.settings.syncGlobalCustomizations = checked;
  try {
    const saved = await apiFetch("/api/settings", {
      method: "PUT",
      body: { syncGlobalCustomizations: checked },
    });
    applySettingsPayload(saved);
    await loadDevicesPanelData();
    showToast(checked ? "Global rules & skills sync enabled" : "Global rules & skills sync disabled");
  } catch (err) {
    state.settings.syncGlobalCustomizations = prev;
    if (e.target) e.target.checked = prev;
    showToast(err.message);
  }
});

document.getElementById("btn-sync-customizations-now")?.addEventListener("click", async () => {
  const btn = document.getElementById("btn-sync-customizations-now");
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch("/api/nodes/sync-customizations", {
      method: "POST",
      body: { force: true },
    });
    if (res.customizationsSummary && typeof res.customizationsSummary === "object") {
      state.customizationsSummary = res.customizationsSummary;
    }
    await loadDevicesPanelData();
    const sent = Number(res.sentCount || 0);
    showToast(sent > 0 ? `Synced rules & skills to ${sent} spoke${sent === 1 ? "" : "s"}` : "No eligible online spokes to sync");
  } catch (err) {
    showToast(err.message);
    renderDevicesPanel();
  }
});

document.getElementById("btn-add-device")?.addEventListener("click", () => {
  openPairDeviceDialog(null);
});

document.getElementById("btn-close-pair-device")?.addEventListener("click", () => {
  activePairPayload = null;
  document.getElementById("pair-device-dialog")?.close?.();
});

document.getElementById("btn-cancel-pair-device")?.addEventListener("click", () => {
  activePairPayload = null;
  document.getElementById("pair-device-dialog")?.close?.();
});

document.getElementById("pair-device-dialog")?.addEventListener("close", () => {
  activePairPayload = null;
});

document.getElementById("pair-shell-posix")?.addEventListener("click", () => {
  pairShellMode = "posix";
  renderPairDialogResult(activePairPayload);
});

document.getElementById("pair-shell-powershell")?.addEventListener("click", () => {
  pairShellMode = "powershell";
  renderPairDialogResult(activePairPayload);
});

document.getElementById("pair-device-cf-access")?.addEventListener("change", () => {
  if (activePairPayload) renderPairDialogResult(activePairPayload);
});

document.getElementById("pair-device-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const label = document.getElementById("pair-device-label")?.value?.trim() || "Device";
  try {
    const res = await apiFetch("/api/nodes/pair-code", {
      method: "POST",
      body: { label },
    });
    renderPairDialogResult(res);
    await loadDevicesPanelData();
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById("btn-copy-pair-cmd")?.addEventListener("click", async () => {
  const cmd = document.getElementById("pair-device-cmd")?.textContent || "";
  if (!cmd) return;
  const ok = await writeClipboardText(cmd);
  showToast(ok ? "Pairing command copied" : "Copy failed");
});

document.getElementById("btn-copy-pair-autostart")?.addEventListener("click", async () => {
  const cmd = document.getElementById("pair-autostart-cmd")?.textContent || "";
  if (!cmd) return;
  const ok = await writeClipboardText(cmd);
  showToast(ok ? "Autostart command copied" : "Copy failed");
});

function applySettingsPayload(payload) {
  if (!payload || typeof payload !== "object") return;
  const savedTheme = getStoredTheme();
  const savedVerbosity = getStoredVerbosity();
  state.settings = {
    ...state.settings,
    ...payload,
    theme: savedTheme,
    verbosity: savedVerbosity,
  };
  if (payload.usingDefaultPassword !== undefined) {
    state.usingDefaultPassword = Boolean(payload.usingDefaultPassword);
  }
  if (payload.bindAddr) state.bindAddr = payload.bindAddr;
  document.body.classList.toggle("density-compact", state.settings.density === "compact");
}

function syncSettingsUIFromState() {
  const s = state.settings;
  syncThemeControlUI();
  syncVerbosityControlUI();
  document.getElementById("set-default-cwd").value = s.defaultCwdDisplay || contractPath(s.defaultCwd);
  document.getElementById("set-density").value = s.density;
  document.getElementById("set-expand-thinking").checked = s.expandThinking;
  document.getElementById("set-enter-send").checked = s.enterToSend;
  syncSettingsModelAndEffortOptions();
  const defModeSel = document.getElementById("set-default-mode");
  if (defModeSel) {
    defModeSel.value = s.defaultMode;
    const defOpt = Array.from(defModeSel.options || defModeSel.childNodes || []).find(
      (opt) => (opt?.value ?? opt?.getAttribute?.("value")) === "default",
    );
    if (defOpt) {
      defOpt.textContent = `Default (${formatDefaultModeSummary("local").shortLabel})`;
    }
  }
  document.getElementById("set-compact-threshold").value = String(s.compactThreshold);
  document.getElementById("compact-threshold-readout").textContent = `${s.compactThreshold}%`;
  const cliToolPermEl = document.getElementById("set-cli-tool-permission");
  if (cliToolPermEl) cliToolPermEl.value = s.cliToolPermission || "";
  const cliToolPermDescEl = document.getElementById("cli-tool-permission-desc");
  if (cliToolPermDescEl && s.cliSettings && typeof s.cliSettings === "object") {
    const detected = s.cliSettings.parseError
      ? s.cliSettings.parseError
      : `${s.cliSettings.toolPermission || "request-review"}${s.cliSettings.allowNonWorkspaceAccess ? ", non-workspace allowed" : ""}`;
    cliToolPermDescEl.textContent = `Syncs tool permissions across devices (CLI: ${detected}).`;
  }
  const g1CreditsEl = document.getElementById("set-use-g1-credits");
  if (g1CreditsEl) {
    const effectiveG1 =
      typeof s.useG1Credits === "boolean"
        ? s.useG1Credits
        : Boolean(s.cliSettings?.useG1Credits);
    g1CreditsEl.checked = effectiveG1;
  }
  const disableTelemetryEl = document.getElementById("set-disable-telemetry");
  if (disableTelemetryEl) disableTelemetryEl.checked = Boolean(s.disableTelemetry);
  const skipPermEl = document.getElementById("set-skip-permissions");
  if (skipPermEl) skipPermEl.checked = Boolean(s.dangerouslySkipPermissions);
  const syncCustEl = document.getElementById("set-sync-global-customizations");
  if (syncCustEl) syncCustEl.checked = Boolean(s.syncGlobalCustomizations);
  document.getElementById("set-sandbox").checked = s.sandbox;
  document.getElementById("set-nonworkspace-files").value = s.nonWorkspaceFiles;
  document.getElementById("set-internet-policy").value = s.internetPolicy;
  document.getElementById("set-agy-bin").value = s.agyBin;
  document.getElementById("set-per-session").checked = s.processPerSession;
  const ocEnabledEl = document.getElementById("set-opencode-enabled");
  if (ocEnabledEl) ocEnabledEl.checked = Boolean(s.opencodeEnabled);
  const ocBinEl = document.getElementById("set-opencode-bin");
  if (ocBinEl) ocBinEl.value = s.opencodeBin || "opencode";
  const ocDefModelEl = document.getElementById("set-opencode-default-model");
  if (ocDefModelEl) ocDefModelEl.value = s.opencodeDefaultModel || "";
  document.getElementById("set-quota-ttl").value = String(s.quotaTtl);
  const pricingModeEl = document.getElementById("set-pricing-mode");
  if (pricingModeEl) pricingModeEl.value = s.pricingMode || "auto";
  const defProjDirEl = document.getElementById("set-default-projects-dir");
  if (defProjDirEl) defProjDirEl.value = s.defaultProjectsDir ? contractPath(s.defaultProjectsDir) : "";
  const autoArchEl = document.getElementById("set-auto-archive-days");
  if (autoArchEl) autoArchEl.value = String(Number(s.autoArchiveDays || 0));
  const scratchDaysEl = document.getElementById("set-scratch-retention-days");
  if (scratchDaysEl) scratchDaysEl.value = String(Number(s.scratchRetentionDays || 0));
  const cleanDaysEl = document.getElementById("set-chat-clean-retention-days");
  if (cleanDaysEl) cleanDaysEl.value = String(Number(s.chatCleanRetentionDays || 0));
  const protUnarchEl = document.getElementById("set-protect-unarchived-clean");
  if (protUnarchEl) protUnarchEl.checked = s.protectUnarchivedOnClean !== false;
  document.getElementById("set-bind-addr").value = state.bindAddr;

  const defPwBanner = document.getElementById("default-pw-banner");
  if (defPwBanner) defPwBanner.hidden = !state.usingDefaultPassword;

  renderAllowlistChips();
  renderActiveSessions();
  renderDevicesPanel();
  syncAndroidSettingsUI();
}

document.getElementById("set-default-cwd").addEventListener("input", (e) => {
  state.settings.defaultCwd = e.target.value;
});
document.getElementById("set-density").addEventListener("change", (e) => {
  state.settings.density = e.target.value;
  document.body.classList.toggle("density-compact", e.target.value === "compact");
});
document.getElementById("set-expand-thinking").addEventListener("change", (e) => {
  state.settings.expandThinking = e.target.checked;
  renderMessages();
});
document.getElementById("set-enter-send").addEventListener("change", (e) => {
  state.settings.enterToSend = e.target.checked;
});
document.getElementById("set-default-model").addEventListener("change", (e) => {
  state.settings.defaultModel = e.target.value;
  syncSettingsModelAndEffortOptions();
});
document.getElementById("set-default-effort").addEventListener("change", (e) => {
  state.settings.defaultEffort = e.target.value;
});
document.getElementById("set-default-mode").addEventListener("change", (e) => {
  state.settings.defaultMode = e.target.value;
});
document.getElementById("set-compact-threshold").addEventListener("input", (e) => {
  state.settings.compactThreshold = Number(e.target.value);
  document.getElementById("compact-threshold-readout").textContent = `${e.target.value}%`;
});
document.getElementById("set-cli-tool-permission")?.addEventListener("change", (e) => {
  state.settings.cliToolPermission = e.target.value;
});
document.getElementById("set-skip-permissions")?.addEventListener("change", (e) => {
  state.settings.dangerouslySkipPermissions = e.target.checked;
});
document.getElementById("set-sandbox").addEventListener("change", (e) => {
  state.settings.sandbox = e.target.checked;
});
document.getElementById("set-nonworkspace-files").addEventListener("change", (e) => {
  state.settings.nonWorkspaceFiles = e.target.value;
});
document.getElementById("set-internet-policy").addEventListener("change", (e) => {
  state.settings.internetPolicy = e.target.value;
});
document.getElementById("set-agy-bin").addEventListener("input", (e) => {
  state.settings.agyBin = e.target.value;
});
document.getElementById("set-per-session").addEventListener("change", (e) => {
  state.settings.processPerSession = e.target.checked;
});
document.getElementById("set-use-g1-credits")?.addEventListener("change", (e) => {
  state.settings.useG1Credits = e.target.checked;
});
document.getElementById("set-disable-telemetry")?.addEventListener("change", (e) => {
  state.settings.disableTelemetry = e.target.checked;
});
document.getElementById("set-opencode-enabled")?.addEventListener("change", (e) => {
  state.settings.opencodeEnabled = e.target.checked;
});
document.getElementById("set-opencode-bin")?.addEventListener("input", (e) => {
  state.settings.opencodeBin = e.target.value;
});
document.getElementById("set-opencode-default-model")?.addEventListener("input", (e) => {
  state.settings.opencodeDefaultModel = e.target.value;
});
document.getElementById("set-quota-ttl").addEventListener("change", (e) => {
  state.settings.quotaTtl = e.target.value;
});
document.getElementById("set-pricing-mode")?.addEventListener("change", (e) => {
  state.settings.pricingMode = e.target.value;
});
document.getElementById("set-default-projects-dir")?.addEventListener("input", (e) => {
  state.settings.defaultProjectsDir = e.target.value;
});
document.getElementById("set-auto-archive-days")?.addEventListener("change", (e) => {
  state.settings.autoArchiveDays = Number(e.target.value || 0);
});
document.getElementById("set-scratch-retention-days")?.addEventListener("change", (e) => {
  state.settings.scratchRetentionDays = Number(e.target.value || 0);
});
document.getElementById("set-chat-clean-retention-days")?.addEventListener("change", (e) => {
  state.settings.chatCleanRetentionDays = Number(e.target.value || 0);
});
document.getElementById("set-protect-unarchived-clean")?.addEventListener("change", (e) => {
  state.settings.protectUnarchivedOnClean = e.target.checked;
});

function formatDiskBytes(rawBytes) {
  const n = Number(rawBytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let idx = 0;
  let val = n;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(val >= 100 ? 0 : val >= 10 ? 1 : 2)} ${units[idx]}`;
}

function getStorageTargetNodeId() {
  const sel = document.getElementById("storage-device-select");
  return sel?.value || state.storageTargetNodeId || "local";
}

function renderStorageStatsGrid(stats) {
  const grid = document.getElementById("storage-stats-grid");
  if (!grid) return;
  withPreservedScroll(settingsBodyEl, () => {
    if (!stats || typeof stats !== "object" || stats.totalBytes === undefined) {
      grid.replaceChildren();
      return;
    }
    const cards = [
      {
        label: "Total footprint",
        value: formatDiskBytes(stats.totalBytes),
        sub: `${stats.conversationCount || 0} DBs + brain`,
      },
      {
        label: "Conversations",
        value: formatDiskBytes(stats.conversationsBytes),
        sub: `${stats.conversationCount || 0} SQLite files`,
      },
      {
        label: "Brain scratch",
        value: formatDiskBytes(stats.brainScratchBytes),
        sub: "Safe to prune when idle",
      },
      {
        label: "SQLite ledger",
        value: stats.ledger
          ? `${stats.ledger.liveTranscripts || 0} live`
          : formatDiskBytes(stats.brainLogsBytes),
        sub: stats.ledger
          ? `${stats.ledger.deletedTranscripts || 0} deleted kept · ${formatDiskBytes(stats.stateDbBytes)}`
          : "Brain transcript logs",
      },
    ];
    const frag = document.createDocumentFragment();
    for (const c of cards) {
      const card = document.createElement("div");
      card.className = "storage-stat-card";
      const lbl = document.createElement("div");
      lbl.className = "storage-stat-label";
      lbl.textContent = c.label;
      const val = document.createElement("div");
      val.className = "storage-stat-value tabular";
      val.textContent = c.value;
      const sub = document.createElement("div");
      sub.className = "storage-stat-sub";
      sub.textContent = c.sub;
      card.append(lbl, val, sub);
      frag.appendChild(card);
    }
    grid.replaceChildren(frag);
  });
}

async function loadStoragePanelData() {
  const devField = document.getElementById("storage-device-field");
  const devSel = document.getElementById("storage-device-select");
  const noticeEl = document.getElementById("storage-notice");
  const previewEl = document.getElementById("storage-cleanup-preview");
  const runCleanBtn = document.getElementById("btn-storage-run-clean");

  const nodes = Array.isArray(state.nodes) ? state.nodes : [];
  if (devField && devSel) {
    if (nodes.length > 0) {
      devField.hidden = false;
      const frag = document.createDocumentFragment();
      const loc = document.createElement("option");
      loc.value = "local";
      loc.textContent = getLocalNodeLabel();
      frag.appendChild(loc);
      for (const n of nodes) {
        const opt = document.createElement("option");
        opt.value = n.id;
        opt.disabled = !n.online;
        opt.textContent = n.online ? (n.label || n.id) : `${n.label || n.id} (offline)`;
        frag.appendChild(opt);
      }
      devSel.replaceChildren(frag);
      const validTarget =
        state.storageTargetNodeId === "local" ||
        nodes.some((n) => n.id === state.storageTargetNodeId && n.online);
      devSel.value = validTarget ? state.storageTargetNodeId : "local";
      state.storageTargetNodeId = devSel.value;
    } else {
      devField.hidden = true;
      state.storageTargetNodeId = "local";
    }
  }

  if (previewEl) {
    previewEl.hidden = true;
    previewEl.textContent = "";
  }
  if (runCleanBtn) runCleanBtn.disabled = true;

  const targetNodeId = getStorageTargetNodeId();
  try {
    const stats = await apiFetch(appendNodeIdQuery("/api/storage/stats", targetNodeId));
    state.storageStatsCache = stats;
    if (noticeEl) {
      noticeEl.hidden = true;
      noticeEl.textContent = "";
    }
    renderStorageStatsGrid(stats);
  } catch (err) {
    renderStorageStatsGrid(null);
    if (noticeEl) {
      noticeEl.hidden = false;
      noticeEl.textContent =
        isMissingRoute404(err)
          ? "Restart agyremote.service to enable Storage & Retention endpoints."
          : err?.message || "Failed to load storage statistics";
    }
  }
}

document.getElementById("storage-device-select")?.addEventListener("change", (e) => {
  state.storageTargetNodeId = e.target.value || "local";
  void loadStoragePanelData();
});

document.getElementById("btn-storage-refresh")?.addEventListener("click", () => {
  void loadStoragePanelData();
});

document.getElementById("btn-storage-snapshot")?.addEventListener("click", async () => {
  const btn = document.getElementById("btn-storage-snapshot");
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch("/api/usage/snapshot", { method: "POST" });
    await loadStoragePanelData();
    showToast(
      `Snapshot complete: ${res?.ledger?.totalTranscripts || 0} chat(s) in SQLite ledger`,
    );
  } catch (err) {
    showToast(isMissingRoute404(err) ? "Restart agyremote.service first" : err?.message || "Snapshot failed");
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById("btn-storage-preview-clean")?.addEventListener("click", async () => {
  const previewBtn = document.getElementById("btn-storage-preview-clean");
  const runBtn = document.getElementById("btn-storage-run-clean");
  const box = document.getElementById("storage-cleanup-preview");
  const scratchDays = Number(document.getElementById("set-scratch-retention-days")?.value || 0);
  const cleanDays = Number(document.getElementById("set-chat-clean-retention-days")?.value || 0);
  const protectUnarchived = document.getElementById("set-protect-unarchived-clean")?.checked !== false;
  const targetNodeId = getStorageTargetNodeId();
  if (previewBtn) previewBtn.disabled = true;
  try {
    const res = await apiFetch("/api/storage/cleanup", {
      method: "POST",
      body: {
        dryRun: true,
        scratchRetentionDays: scratchDays,
        chatCleanRetentionDays: cleanDays,
        protectUnarchived,
        ...(targetNodeId !== "local" ? { nodeId: targetNodeId } : {}),
      },
    });
    state.storageCleanupPreview = res;
    const scCount = res?.scratchCandidates?.length || 0;
    const agyCount = res?.agyCandidates?.length || 0;
    const ocCount = res?.opencodeCandidates?.length || 0;
    const totalEligible = scCount + agyCount + ocCount;
    if (box) {
      box.hidden = false;
      box.textContent =
        totalEligible > 0
          ? `Ready to clean: ${scCount} scratch dir(s), ${agyCount} Antigravity chat(s), ${ocCount} OpenCode chat(s) · ~${formatDiskBytes(res?.estimatedReclaimBytes || 0)} reclaimable (${res?.skippedProtected?.length || 0} unarchived protected, ${res?.skippedBusy?.length || 0} active skipped).`
          : `Nothing eligible for cleanup right now (${res?.skippedProtected?.length || 0} unarchived protected, ${res?.skippedBusy?.length || 0} active skipped). Set non-zero retention windows above to preview.`;
    }
    if (runBtn) runBtn.disabled = totalEligible === 0;
  } catch (err) {
    if (box) {
      box.hidden = false;
      box.textContent = isMissingRoute404(err) ? "Restart agyremote.service first." : err?.message || "Preview failed";
    }
    if (runBtn) runBtn.disabled = true;
  } finally {
    if (previewBtn) previewBtn.disabled = false;
  }
});

document.getElementById("btn-storage-run-clean")?.addEventListener("click", async () => {
  const runBtn = document.getElementById("btn-storage-run-clean");
  const box = document.getElementById("storage-cleanup-preview");
  const scratchDays = Number(document.getElementById("set-scratch-retention-days")?.value || 0);
  const cleanDays = Number(document.getElementById("set-chat-clean-retention-days")?.value || 0);
  const protectUnarchived = document.getElementById("set-protect-unarchived-clean")?.checked !== false;
  const targetNodeId = getStorageTargetNodeId();
  if (runBtn) runBtn.disabled = true;
  try {
    const res = await apiFetch("/api/storage/cleanup", {
      method: "POST",
      body: {
        dryRun: false,
        scratchRetentionDays: scratchDays,
        chatCleanRetentionDays: cleanDays,
        protectUnarchived,
        ...(targetNodeId !== "local" ? { nodeId: targetNodeId } : {}),
      },
    });
    const freed = formatDiskBytes(res?.totalFreedBytes || 0);
    const dels = (res?.deletedAgy?.length || 0) + (res?.deletedOpencode?.length || 0);
    if (box) {
      box.hidden = false;
      box.textContent = `Cleaned ${res?.removedScratch?.length || 0} scratch dir(s) and ${dels} conversation(s) (${freed} freed; ${res?.skippedUncommitted?.length || 0} skipped pending ledger commit). Token usage preserved in SQLite.`;
    }
    showToast(`Cleanup complete (${freed} freed)`);
    await loadStoragePanelData();
    await refreshRemoteInventoryState();
  } catch (err) {
    showToast(err?.message || "Cleanup failed");
  }
});

async function runStorageCompactUi(dryRun) {
  const outEl = document.getElementById("storage-compact-output");
  const prevBtn = document.getElementById("btn-storage-compact-preview");
  const runBtn = document.getElementById("btn-storage-compact-run");
  const deleteBackups = Boolean(document.getElementById("set-compact-delete-backups")?.checked);
  const targetNodeId = getStorageTargetNodeId();
  if (prevBtn) prevBtn.disabled = true;
  if (runBtn) runBtn.disabled = true;
  try {
    const res = await apiFetch("/api/storage/compact", {
      method: "POST",
      body: {
        dryRun,
        deleteBackups,
        ...(targetNodeId !== "local" ? { nodeId: targetNodeId } : {}),
      },
    });
    if (outEl) {
      outEl.hidden = false;
      outEl.textContent = (res?.stdout || res?.stderr || "Compaction finished.").trim();
    }
    if (!dryRun) {
      showToast("Database compaction finished");
      await loadStoragePanelData();
    }
  } catch (err) {
    if (outEl) {
      outEl.hidden = false;
      outEl.textContent = isMissingRoute404(err) ? "Restart agyremote.service first." : err?.message || "Compaction failed";
    }
  } finally {
    if (prevBtn) prevBtn.disabled = false;
    if (runBtn) runBtn.disabled = false;
  }
}

document.getElementById("btn-storage-compact-preview")?.addEventListener("click", () => {
  void runStorageCompactUi(true);
});
document.getElementById("btn-storage-compact-run")?.addEventListener("click", () => {
  void runStorageCompactUi(false);
});
document.getElementById("btn-settings-open-usage-config")?.addEventListener("click", () => {
  usageController?.openCalibrationDialog();
});

document.getElementById("allowlist-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const inp = document.getElementById("allowlist-input");
  const rule = inp.value.trim();
  if (!rule) return;
  if (!state.settings.allowlist.includes(rule)) {
    state.settings.allowlist.push(rule);
    renderAllowlistChips();
  }
  inp.value = "";
});

const pwFormEl = document.getElementById("password-form");
const pwStatusEl = document.getElementById("pw-form-status");
for (const id of ["set-pw-current", "set-pw-next"]) {
  document.getElementById(id)?.addEventListener("input", () => {
    if (pwStatusEl) pwStatusEl.hidden = true;
  });
}

pwFormEl.addEventListener("submit", async (e) => {
  e.preventDefault();
  const curEl = document.getElementById("set-pw-current");
  const nextEl = document.getElementById("set-pw-next");
  const submitBtn = pwFormEl.querySelector('button[type="submit"]');
  if (pwStatusEl) pwStatusEl.hidden = true;
  if (submitBtn) submitBtn.disabled = true;
  try {
    const res = await apiFetch("/api/auth/password", {
      method: "POST",
      body: { currentPassword: curEl.value, newPassword: nextEl.value },
      redirectOn401: false,
    });
    curEl.value = "";
    nextEl.value = "";
    state.usingDefaultPassword = Boolean(res.usingDefaultPassword);
    syncSettingsUIFromState();
    loadSecurityPanelData();
    if (pwStatusEl) {
      pwStatusEl.className = "setting-desc";
      pwStatusEl.textContent = "Access password updated; other sessions signed out.";
      pwStatusEl.hidden = false;
    }
    showToast("Access password updated; other sessions signed out");
  } catch (err) {
    if (pwStatusEl) {
      pwStatusEl.className = "setting-desc text-danger";
      pwStatusEl.textContent = err.message || "Could not update password";
      pwStatusEl.hidden = false;
    }
    showToast(err.message || "Could not update password");
    curEl.focus();
    curEl.select();
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

document.getElementById("btn-restart-local-acp")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch("/api/acp/restart", {
      method: "POST",
      body: { provider: "all" },
    });
    if (res?.acp) {
      state.acpStatus = res.acp;
    }
    if (res?.providers && typeof res.providers === "object") {
      state.providers = res.providers;
    }
    state.providerCatalogs = {};
    renderAcpStatus();
    syncComposerControls();
    void ensureProviderCatalog("agy");
    showToast(
      res?.acp?.pendingRestart
        ? "ACP restart queued (will run after active turn)"
        : "ACP processes restarted",
    );
  } catch (err) {
    showToast(err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById("btn-settings-reset").addEventListener("click", async () => {
  settingsOpenEpoch++;
  try {
    const reset = await apiFetch("/api/settings/reset", { method: "POST" });
    applyAppearanceColors(
      { accentPreset: DEFAULT_ACCENT_PRESET, accentCustom: "", bgPreset: DEFAULT_BG_PRESET, bgCustom: "" },
      { persist: true },
    );
    applyTheme("system");
    applyVerbosity("low", { rerender: false });
    applySettingsPayload(reset);
    if (reset.providers && typeof reset.providers === "object") {
      state.providers = reset.providers;
    }
    if (reset.acp) {
      state.acpStatus = reset.acp;
    }
    state.providerCatalogs = {};
    renderAcpStatus();
    syncSettingsUIFromState();
    syncComposerControls();
    void ensureProviderCatalog("agy");
    renderMessages();
    showToast("Settings reset to defaults");
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById("btn-settings-save").addEventListener("click", async () => {
  settingsOpenEpoch++;
  const s = state.settings;
  const payload = {
    defaultCwd: document.getElementById("set-default-cwd").value.trim() || s.defaultCwd,
    density: s.density,
    expandThinking: s.expandThinking,
    enterToSend: s.enterToSend,
    defaultModel: s.defaultModel,
    defaultEffort: s.defaultEffort,
    defaultMode: s.defaultMode,
    compactThreshold: s.compactThreshold,
    cliToolPermission: s.cliToolPermission || "",
    ...(typeof s.useG1Credits === "boolean" ? { useG1Credits: s.useG1Credits } : {}),
    disableTelemetry: Boolean(s.disableTelemetry),
    dangerouslySkipPermissions: Boolean(s.dangerouslySkipPermissions),
    syncGlobalCustomizations: Boolean(s.syncGlobalCustomizations),
    sandbox: s.sandbox,
    nonWorkspaceFiles: s.nonWorkspaceFiles,
    internetPolicy: s.internetPolicy,
    allowlist: s.allowlist,
    agyBin: s.agyBin,
    processPerSession: s.processPerSession,
    opencodeEnabled: Boolean(s.opencodeEnabled),
    opencodeBin: String(s.opencodeBin || "").trim() || "opencode",
    opencodeDefaultModel: String(s.opencodeDefaultModel || "").trim(),
    opencodePinnedModels: Array.isArray(s.opencodePinnedModels) ? s.opencodePinnedModels : [],
    quotaTtl: s.quotaTtl,
    pricingMode: s.pricingMode || "auto",
    defaultProjectsDir: String(s.defaultProjectsDir || "").trim(),
    scratchRetentionDays: Number(s.scratchRetentionDays || 0),
    chatCleanRetentionDays: Number(s.chatCleanRetentionDays || 0),
    protectUnarchivedOnClean: s.protectUnarchivedOnClean !== false,
    autoArchiveDays: Number(s.autoArchiveDays || 0),
  };

  try {
    const saved = await apiFetch("/api/settings", {
      method: "PUT",
      body: payload,
    });
    applySettingsPayload(saved);
    if (saved.providers && typeof saved.providers === "object") {
      state.providers = saved.providers;
    }
    if (saved.acp) {
      state.acpStatus = saved.acp;
    }
    state.providerCatalogs = {};
    renderAcpStatus();
    state.quotaState.data = null;
    syncSettingsUIFromState();
    syncComposerControls();
    void ensureProviderCatalog("agy");
    if (saved.cliSettingsSync?.ok === false && saved.cliSettingsSync?.error) {
      showToast(saved.cliSettingsSync.error);
    } else if (saved.acp?.pendingRestart) {
      showToast("Settings saved (agy acp will reload after current turn)");
    } else {
      showToast("Settings saved");
    }
    if (state.activeInspectorTab === "environment") refreshEnvironment({ force: true });
    closeSettingsModal();
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById("btn-logout").addEventListener("click", async () => {
  await fetch("/api/logout", { method: "POST" });
  window.location.replace("/login");
});

function renderAllChatViews({ preserveScroll = true, restoreSessionScroll = false } = {}) {
  renderChatList();
  syncComposerControls();
  renderDockedChecklist();
  renderMessages({ preserveScroll, restoreSessionScroll });
  renderWorkspacePanel();
}

// Native Usage & Quota UI Controller (defined in /usage_ui.js)
usageController =
  typeof globalThis !== "undefined" && globalThis.AgyUsage?.createUsageController
    ? globalThis.AgyUsage.createUsageController({
        apiFetch,
        showToast,
        onHaptic: triggerHaptic,
        isActiveView: () => state.inUsage,
        onOpenChat: (cid) => {
          const target = state.sessions.find((x) => x.sessionId === cid);
          setView("chat");
          selectSession(cid, target?.cwd, { animate: true });
        },
        onLiveQuotaUpdated: (resp) => {
          state.quotaState.data = resp;
          if (state.activeInspectorTab === "environment") renderEnvironmentPane();
        },
        onConfigSaved: (usageCfg) => {
          if (usageCfg && typeof usageCfg === "object") {
            if (usageCfg.pricing_mode) state.settings.pricingMode = usageCfg.pricing_mode;
            if (usageCfg.gemini_5h_cap_usd !== undefined) {
              state.settings.gemini5hCapUsd = usageCfg.gemini_5h_cap_usd;
            }
            if (usageCfg.gemini_weekly_cap_usd !== undefined) {
              state.settings.geminiWeeklyCapUsd = usageCfg.gemini_weekly_cap_usd;
            }
            if (usageCfg.claude_weekly_cap_usd !== undefined) {
              state.settings.claudeWeeklyCapUsd = usageCfg.claude_weekly_cap_usd;
            }
            if (Array.isArray(usageCfg.collapsed_projects)) {
              state.settings.collapsedProjects = usageCfg.collapsed_projects;
            }
            if (usageCfg.collapsed_nicknames && typeof usageCfg.collapsed_nicknames === "object") {
              state.settings.collapsedNicknames = usageCfg.collapsed_nicknames;
            }
            syncSettingsUIFromState();
          }
        },
      })
    : null;

// Background passive quota poll respecting Settings TTL
window.setInterval(() => {
  if (document.hidden || appBackgrounded) return;
  const ttlSec = Number(state.settings.quotaTtl || 0);
  if (!ttlSec || state.inUsage) return;
  if (state.activeInspectorTab === "environment") {
    apiFetch("/api/quota")
      .then((q) => {
        state.quotaState.data = q;
        usageController?.setExternalLiveQuota(q);
        if (state.activeInspectorTab === "environment") renderEnvironmentPane();
      })
      .catch(() => {});
  }
}, 60_000);

// Boot
async function initApp() {
  state.settings.theme = getStoredTheme();
  state.settings.verbosity = getStoredVerbosity();
  state.settings.hapticsMode = getStoredHapticsMode();
  loadPersistedComposerDrafts();
  syncPlatformShortcutHints();
  syncWindowFocusState(typeof document.hasFocus === "function" ? document.hasFocus() : true);
  setupMenuPopovers();
  setupSidebarResize();
  setupInspectorResize();
  initMobileDrawerSwipeGestures();
  initMobileViewportSync();
  initAndroidBridge();
  if (typeof document.addEventListener === "function") {
    document.addEventListener("change", (ev) => {
      const target = ev?.target;
      if (target?.classList?.contains?.("ui-switch")) {
        triggerHaptic(target.checked ? "toggle_on" : "toggle_off");
      }
    });
  }
  syncThemeControlUI();
  applyAppearanceColors(readStoredAppearanceColors(), { persist: false });
  syncVerbosityControlUI();
  syncHapticsControlUI();
  updateBackdrop();

  try {
    const boot = await apiFetch("/api/bootstrap");
    state.acpStatus = boot.acp || state.acpStatus;
    state.providers = boot.providers && typeof boot.providers === "object" ? boot.providers : {};
    if (boot.providerCatalogs && typeof boot.providerCatalogs === "object") {
      for (const [provKey, cat] of Object.entries(boot.providerCatalogs)) {
        if (cat && Array.isArray(cat.configOptions) && cat.configOptions.length) {
          state.providerCatalogs[provKey] = cat;
        }
      }
    }
    state.serverInfo =
      boot.server && typeof boot.server === "object"
        ? boot.server
        : boot.version
          ? { version: boot.version, startedAt: null, pid: null }
          : state.serverInfo;
    state.sessions = Array.isArray(boot.sessions) ? boot.sessions : [];
    state.workspaces = Array.isArray(boot.workspaces) ? boot.workspaces : [];
    state.projects = Array.isArray(boot.projects) ? boot.projects : [];
    state.skillCommands = Array.isArray(boot.skillCommands) ? boot.skillCommands : [];
    state.nodes = Array.isArray(boot.nodes) ? boot.nodes : [];
    state.localNodeLabel = typeof boot.localNodeLabel === "string" ? boot.localNodeLabel : "";
    state.nodeDefaults = boot.nodeDefaults && typeof boot.nodeDefaults === "object" ? boot.nodeDefaults : {};
    state.skillCommandsByNode =
      boot.skillCommandsByNode && typeof boot.skillCommandsByNode === "object"
        ? boot.skillCommandsByNode
        : { local: state.skillCommands };
    applySettingsPayload({
      ...boot.settings,
      usingDefaultPassword: boot.usingDefaultPassword,
      bindAddr: boot.bindAddr,
    });

    renderSidebarDeviceFilter();
    renderWorkspaceFilterMenu();
    syncSettingsUIFromState();
    renderAcpStatus();
    connectAcpWebSocket();
    if (!state.providerCatalogs.agy?.configOptions?.length) {
      void ensureProviderCatalog("agy");
    }

    const savedChatId = readPersistedChatId();
    const savedMatch = savedChatId ? state.sessions.find((s) => s.sessionId === savedChatId) : null;
    const firstActive = state.sessions.find((s) => !s.archived) || state.sessions[0];
    const initialSession = savedMatch || firstActive;
    if (initialSession) {
      await selectSession(initialSession.sessionId, initialSession.cwd);
    } else {
      persistActiveChatId(null);
      renderAllChatViews({ preserveScroll: false });
      refreshChanges({ force: true });
      refreshEnvironment({ force: true });
      refreshFileTree({ force: true });
    }

    const startQs = new URLSearchParams(window.location.search || "");
    if (startQs.get("view") === "usage") {
      setView("usage");
    }
  } catch (err) {
    renderAcpStatus();
    renderAllChatViews({ preserveScroll: false });
    if (err.message !== "Session expired") {
      showToast(err.message);
    }
  } finally {
    try {
      window.AgyAndroid?.onWebAppReady?.();
    } catch {}
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.body.classList.remove("preload");
      });
    });
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    syncWindowFocusState(false);
    if (window.AgyAndroid) {
      suspendAcpWebSocketForBackground();
    }
  } else {
    if (typeof document.hasFocus === "function") syncWindowFocusState(document.hasFocus());
    if (window.AgyAndroid) {
      resumeAcpWebSocketFromBackground();
    }
  }
  clearUnreadForActiveSession();
});
window.addEventListener("blur", () => {
  hideUiTooltip({ immediate: true });
  syncWindowFocusState(false);
});
window.addEventListener("focus", () => {
  syncWindowFocusState(true);
  clearUnreadForActiveSession();
});
window.addEventListener("pagehide", () => {
  const key = getCurrentComposerDraftKey();
  if (key) saveComposerDraftForKey(key);
});

initApp();
