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
      { value: "gemini-4-argon", name: "Gemini 4 Argon" },
      { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
      { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
      { value: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
      { value: "gemini-pro-orchestrator-argon", name: "Orchestrator (Argon)" },
      { value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
      { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
      { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
      { value: "gpt-oss-120b-medium", name: "GPT-OSS 120B (Medium)" },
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
      { value: "default", name: "Default", description: "Ask before edits and commands" },
      { value: "accept-edits", name: "Accept edits", description: "Approve workspace file edits" },
      { value: "plan", name: "Plan", description: "Plan carefully before executing" },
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

const EFFORT_ORDER = ["low", "medium", "high", "xhigh"];
const EFFORT_DISPLAY = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra",
};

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

const state = {
  acpStatus: { connected: false, version: null, lastError: null },
  sessions: [],
  workspaces: [],
  knownAvailableModels: [],
  loadedCache: new Map(), // sessionId -> transcript state
  activeChatId: null,
  activeSession: null,
  historyAbortController: null,
  activeResumePromise: null,
  activeResumeSessionId: null,
  attachingSessionId: null,
  loadingOlder: false,
  workspaceFilter: "all",
  searchQuery: "",
  attachments: [],
  pendingExtraDirs: [],
  activeInspectorTab: "environment",
  activeChangeId: null,
  activeFilePath: null,
  fileHighlightRange: null,
  fileViewMode: "preview",
  expandedFolders: new Set(),
  treeCache: new Map(), // cwd -> { sessionId, nodes, dirNodes: Map }
  fileContentCache: new Map(), // key -> filePayload
  changesState: { cwd: null, isGitRepo: true, branch: null, files: [], loading: false, error: null },
  envState: { key: null, data: null, loading: false, error: null },
  quotaState: { data: null, loading: false, syncing: false, lastAutoSyncAt: 0 },
  terminalsByCwd: new Map(), // cwd -> { ws, chunks: [], outputText: "", exited, exitCode, history: [], histIdx }
  listeners: [],
  browserUrl: "http://127.0.0.1:5001",
  browserMobile: false,
  browserConsoleOpen: false,
  browserLogs: [],
  activeSettingsPanel: "general",
  inSettings: false,
  slashIndex: 0,
  usingDefaultPassword: false,
  bindAddr: "127.0.0.1:5003",
  clearQtPasswordPending: false,
  pendingNewChatModelState: null,
  orchEditorRole: "planner",
  checklistExpanded: new Map(),
  authSessions: [],
  settings: {
    theme: "system",
    verbosity: "low",
    defaultCwd: "",
    density: "comfortable",
    expandThinking: false,
    enterToSend: true,
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    defaultOrchestrator: {
      planner: { model: "gemini-4-neon", effort: "high" },
      executor: { model: "gemini-4-hydrogen", effort: "high" },
    },
    cliOrchestratorDefaults: null,
    compactThreshold: 80,
    sandbox: true,
    nonWorkspaceFiles: "ask",
    internetPolicy: "allow",
    allowlist: [],
    agyBin: "agy",
    processPerSession: true,
    quotatrackerUrl: "http://127.0.0.1:5001",
    hasQuotatrackerPassword: false,
    quotaTtl: "600",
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
const INSPECTOR_TAB_ORDER = ["environment", "changes", "terminal", "files", "browser"];
const SETTINGS_PANEL_ORDER = ["general", "models", "permissions", "acp", "security"];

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

// DOM Elements
const drawerBackdrop = document.getElementById("drawer-backdrop");
const chatListEl = document.getElementById("chat-list");
const chatSearchEl = document.getElementById("chat-search");
const activeChatTitleEl = document.getElementById("active-chat-title");
const activeChatCwdEl = document.getElementById("active-chat-cwd");
const topbarChangesCountEl = document.getElementById("topbar-changes-count");
const tabChangesCountEl = document.getElementById("tab-changes-count");
const dockedChecklistEl = document.getElementById("docked-checklist");
const messageScrollEl = document.getElementById("message-scroll");
const messageListEl = document.getElementById("message-list");
const btnScrollBottomEl = document.getElementById("btn-scroll-bottom");
const promptInputEl = document.getElementById("prompt-input");
const slashMenuEl = document.getElementById("slash-menu");
const attachmentChipsEl = document.getElementById("attachment-chips");
const attachImageInputEl = document.getElementById("attach-image-input");
const btnSendEl = document.getElementById("btn-send");
const composerFootnoteEl = document.getElementById("composer-footnote");

const acpStatusDotEl = document.getElementById("acp-status-dot");
const acpStatusTextEl = document.getElementById("acp-status-text");
const workspaceTriggerLabel = document.getElementById("workspace-trigger-label");
const workspaceMenuGroup = document.getElementById("workspace-menu-group");
const modeTriggerLabel = document.getElementById("mode-trigger-label");
const modeMenuContainer = document.getElementById("mode-menu-container");
const modelTriggerLabel = document.getElementById("model-trigger-label");
const modelMenuContainer = document.getElementById("model-menu-container");
const effortTriggerLabel = document.getElementById("effort-trigger-label");
const effortMenuGroup = document.getElementById("effort-menu-group");
const orchConfigWrapEl = document.getElementById("orch-config-wrap");
const orchConfigTriggerEl = document.getElementById("orch-config-trigger");
const orchConfigLabelEl = document.getElementById("orch-config-label");
const orchConfigMenuEl = document.getElementById("orch-config-menu");
const orchProceedBarEl = document.getElementById("orchestrator-proceed-bar");

const viewChatEl = document.getElementById("view-chat");
const viewSettingsEl = document.getElementById("view-settings");
const inspectorContentEl = document.getElementById("inspector-content");
const toastRegionEl = document.getElementById("toast-region");

if (drawerBackdrop) drawerBackdrop.dataset.animTarget = "closed";
if (btnScrollBottomEl) btnScrollBottomEl.dataset.animTarget = "closed";

// API helper
async function apiFetch(url, { method = "GET", body, headers = {}, signal, redirectOn401 = true } = {}) {
  const init = {
    method,
    headers: { ...headers },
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

function mergeSessionMeta(target, meta) {
  if (!target || !meta) return;
  if (Array.isArray(meta.configOptions)) target.configOptions = meta.configOptions;
  if (meta.modelState && typeof meta.modelState === "object") target.modelState = meta.modelState;
  if (typeof meta.awaitingProceed === "boolean") target.awaitingProceed = meta.awaitingProceed;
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
  if (typeof meta.title === "string" && meta.title.trim()) target.title = meta.title.trim();
  if (typeof meta.busy === "boolean") target.busy = meta.busy;
  if (typeof meta.acpAttached === "boolean") target.acpAttached = meta.acpAttached;
  if (Array.isArray(meta.pendingPermissions)) target.pendingPermissions = meta.pendingPermissions;
  if (Array.isArray(meta.additionalDirectories)) target.additionalDirectories = meta.additionalDirectories;
}

function showToast(message) {
  const el = document.createElement("div");
  el.className = "toast";
  el.dataset.animTarget = "open";
  el.textContent = message;
  toastRegionEl.appendChild(el);
  window.setTimeout(() => {
    hideAnimatedEl(el, { remove: true });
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

function contractPath(p) {
  const hit = state.workspaces.find((w) => w.path === p);
  if (hit) return hit.label;
  return String(p || "").replace(/^\/home\/[^/]+/, "~");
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

function getActiveCwd() {
  return state.activeSession?.cwd || state.settings.defaultCwd || "";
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
  if (composerFootnoteEl) {
    if (state.activeSession?.busy) {
      composerFootnoteEl.textContent = "Agent turn running — click Stop to cancel";
    } else if (state.attachingSessionId && state.attachingSessionId === state.activeChatId) {
      composerFootnoteEl.textContent = "Attaching agy acp worker...";
    } else if (state.activeSession && !state.activeSession.acpAttached) {
      composerFootnoteEl.textContent = "Watching transcript · attaches agy acp when you send";
    } else if (st.connected) {
      composerFootnoteEl.textContent = `Connected to ${st.name || "Antigravity ACP"} ${st.version || ""} (worker attached)`.trim();
    } else {
      composerFootnoteEl.textContent = st.lastError || "Waiting for local agy acp daemon...";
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
    expandChk.disabled = v !== "normal";
    expandChk.title =
      v === "normal"
        ? ""
        : "Applies in Normal verbosity (Low collapses all thinking; Verbose expands all thinking).";
  }
}

window.addEventListener("storage", (e) => {
  if (e.key === "color-scheme") {
    state.settings.theme = getStoredTheme();
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = state.settings.theme === "system" ? "light dark" : state.settings.theme;
    syncThemeControlUI();
  } else if (e.key === "agyremote-verbosity") {
    state.settings.verbosity = getStoredVerbosity();
    syncVerbosityControlUI();
    renderMessages({ preserveScroll: true });
  }
});

// Responsive sidebar/inspector drawers
function updateBackdrop() {
  const narrow = window.innerWidth <= 1060;
  const veryNarrow = window.innerWidth <= 780;
  const sidebarOpen = !document.body.classList.contains("sidebar-collapsed");
  const inspectorOpen = !document.body.classList.contains("inspector-collapsed") && !state.inSettings;
  const show = (veryNarrow && sidebarOpen) || (narrow && inspectorOpen);
  setAnimatedVisible(drawerBackdrop, show);
}

if (window.innerWidth <= 1060) {
  document.body.classList.add("inspector-collapsed");
}
if (window.innerWidth <= 780) {
  document.body.classList.add("sidebar-collapsed");
}

document.getElementById("btn-sidebar-toggle").addEventListener("click", () => {
  document.body.classList.toggle("sidebar-collapsed");
  updateBackdrop();
});

document.getElementById("btn-sidebar-close").addEventListener("click", () => {
  document.body.classList.add("sidebar-collapsed");
  updateBackdrop();
});

document.getElementById("btn-inspector-toggle").addEventListener("click", () => {
  document.body.classList.toggle("inspector-collapsed");
  const expanded = !document.body.classList.contains("inspector-collapsed");
  document.getElementById("btn-inspector-toggle").setAttribute("aria-expanded", String(expanded));
  updateBackdrop();
});

document.getElementById("btn-inspector-close").addEventListener("click", () => {
  document.body.classList.add("inspector-collapsed");
  document.getElementById("btn-inspector-toggle").setAttribute("aria-expanded", "false");
  updateBackdrop();
});

drawerBackdrop.addEventListener("click", () => {
  if (window.innerWidth <= 780) document.body.classList.add("sidebar-collapsed");
  if (window.innerWidth <= 1060) document.body.classList.add("inspector-collapsed");
  updateBackdrop();
});

window.addEventListener("resize", updateBackdrop);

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
        positionPopoverFallback(popover, trigger);
        const shouldEnter = enterOnOpen.has(popover);
        enterOnOpen.delete(popover);
        if (shouldEnter) {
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
      if (!btn || !popover.contains(btn)) return;
      handleMenuSelection(popover, btn);
      popover.hidePopover();
    });
  }
}

function isNativePresetModel(id) {
  return NATIVE_PRESET_IDS.has(String(id || "").trim());
}

function clampEffortClient(modelId, effort) {
  const valid = getValidEffortsForModel(modelId);
  if (!valid.length) return null;
  if (effort && valid.includes(effort)) return effort;
  if (effort === "xhigh" && valid.includes("high")) return "high";
  return valid.includes("high") ? "high" : valid[0];
}

function getEffectiveModelState() {
  if (state.activeSession?.modelState) {
    return state.activeSession.modelState;
  }
  if (!state.activeSession && state.pendingNewChatModelState) {
    return state.pendingNewChatModelState;
  }
  const defOrch = state.settings.defaultOrchestrator || {
    planner: { model: "gemini-4-neon", effort: "high" },
    executor: { model: "gemini-4-hydrogen", effort: "high" },
  };
  if (state.activeSession?.lastModelId) {
    const parsedFromDisk = splitModelId(state.activeSession.lastModelId);
    const m = parsedFromDisk.model || state.settings.defaultModel;
    if (isNativePresetModel(m)) {
      return {
        kind: "preset",
        model: m,
        effort: null,
        userMode: state.settings.defaultMode || "default",
        orchestrator: null,
      };
    }
    return {
      kind: "single",
      model: m,
      effort: clampEffortClient(m, parsedFromDisk.effort || state.settings.defaultEffort),
      userMode: state.settings.defaultMode || "default",
      orchestrator: null,
    };
  }
  const dm = state.settings.defaultModel || "gemini-4-neon";
  if (dm === "orchestrator") {
    return {
      kind: "orchestrator",
      model: "orchestrator",
      effort: null,
      userMode: state.settings.defaultMode || "default",
      orchestrator: {
        planner: { ...defOrch.planner },
        executor: { ...defOrch.executor },
        phase: "plan",
      },
    };
  }
  if (isNativePresetModel(dm)) {
    return {
      kind: "preset",
      model: dm,
      effort: null,
      userMode: state.settings.defaultMode || "default",
      orchestrator: null,
    };
  }
  return {
    kind: "single",
    model: dm,
    effort: clampEffortClient(dm, state.settings.defaultEffort),
    userMode: state.settings.defaultMode || "default",
    orchestrator: null,
  };
}

function getAvailableSingleModels(modelOpt) {
  return (modelOpt?.options || []).filter(
    (o) => o.value !== "orchestrator" && !isNativePresetModel(o.value),
  );
}

function formatModelShortName(modelId, modelOpt = null) {
  if (!modelId) return "Model";
  const hit = modelOpt?.options?.find((o) => o.value === modelId);
  if (hit?.name) return hit.name;
  const fall = FALLBACK_CONFIG_OPTIONS[0].options.find((o) => o.value === modelId);
  return fall?.name || modelId;
}

function formatRoleLabel(role, modelOpt = null) {
  if (!role?.model) return "Unknown";
  const mName = formatModelShortName(role.model, modelOpt);
  if (!role.effort) return mName;
  return `${mName} · ${EFFORT_DISPLAY[role.effort] || role.effort}`;
}

function mergePendingModelPatch(current, patch) {
  const defOrch = state.settings.defaultOrchestrator || {
    planner: { model: "gemini-4-neon", effort: "high" },
    executor: { model: "gemini-4-hydrogen", effort: "high" },
  };
  if (patch.kind === "orchestrator" || patch.model === "orchestrator") {
    const prevOrch = current.orchestrator || defOrch;
    return {
      kind: "orchestrator",
      model: "orchestrator",
      effort: null,
      userMode: patch.userMode ?? current.userMode ?? state.settings.defaultMode,
      orchestrator: {
        planner: patch.orchestrator?.planner || prevOrch.planner,
        executor: patch.orchestrator?.executor || prevOrch.executor,
        phase: patch.orchestrator?.phase || prevOrch.phase || "plan",
      },
    };
  }
  if (patch.kind === "preset" || (typeof patch.model === "string" && isNativePresetModel(patch.model))) {
    return {
      kind: "preset",
      model: patch.model || current.model,
      effort: null,
      userMode: patch.userMode ?? current.userMode ?? state.settings.defaultMode,
      orchestrator: null,
    };
  }
  if (patch.kind === "single" || (typeof patch.model === "string" && patch.model)) {
    const nextModel = patch.model || current.model;
    return {
      kind: "single",
      model: nextModel,
      effort: clampEffortClient(nextModel, patch.effort ?? current.effort ?? state.settings.defaultEffort),
      userMode: patch.userMode ?? current.userMode ?? state.settings.defaultMode,
      orchestrator: null,
    };
  }
  return {
    ...current,
    userMode: patch.userMode ?? current.userMode,
    effort: current.kind === "single"
      ? clampEffortClient(current.model, patch.effort ?? current.effort)
      : current.effort,
    orchestrator: current.kind === "orchestrator"
      ? {
          ...(current.orchestrator || defOrch),
          ...(patch.orchestrator || {}),
        }
      : current.orchestrator,
  };
}

async function updateActiveModelState(patch, toastMsg = "") {
  const sess = state.activeSession;
  if (!sess) {
    state.pendingNewChatModelState = mergePendingModelPatch(getEffectiveModelState(), patch);
    syncComposerControls();
    if (toastMsg) showToast(toastMsg);
    return;
  }

  try {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(sess.sessionId)}/model-state`, {
      method: "POST",
      body: { ...patch, cwd: sess.cwd },
    });
    if (res.meta) {
      mergeSessionMeta(sess, res.meta);
    } else {
      if (res.modelState) sess.modelState = res.modelState;
      if (Array.isArray(res.configOptions)) sess.configOptions = res.configOptions;
      if (sess.modelState?.kind !== "orchestrator" || sess.modelState?.orchestrator?.phase !== "plan") {
        sess.awaitingProceed = false;
      }
    }
    syncComposerControls();
    if (state.activeInspectorTab === "environment") refreshEnvironment({ force: true });
    if (toastMsg) showToast(toastMsg);
  } catch (err) {
    showToast(err.message);
  }
}

const EFFORT_PILL_SHORT = {
  low: "Low",
  medium: "Med",
  high: "High",
  xhigh: "XH",
};

function formatCompactModelName(modelId, modelOpt = null) {
  const full = formatModelShortName(modelId, modelOpt);
  return full
    .replace(/^Gemini\s+[\d.]+\s+/i, "")
    .replace(/^Claude\s+/i, "")
    .replace(/\s*\(Medium\)$/i, "");
}

function formatCompactRole(role, modelOpt = null) {
  if (!role?.model) return "Unknown";
  const shortModel = formatCompactModelName(role.model, modelOpt);
  if (!role.effort) return shortModel;
  return `${shortModel} ${EFFORT_PILL_SHORT[role.effort] || role.effort}`;
}

async function handleMenuSelection(popover, btn) {
  const container = popover.querySelector("[data-menu-kind]");
  const kind = container?.dataset.menuKind;

  if (kind === "workspace") {
    state.workspaceFilter = btn.dataset.value || "all";
    workspaceTriggerLabel.textContent =
      state.workspaceFilter === "all" ? "All workspaces" : contractPath(state.workspaceFilter);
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
  const prevKind = getEffectiveModelState().kind;
  const labelText = btn.querySelector(".menu-item-title")?.textContent || btn.textContent;
  const patch =
    kind === "mode"
      ? { userMode: val }
      : kind === "model"
        ? { model: val }
        : { effort: val };
  if (kind === "model" && val === "orchestrator" && prevKind === "orchestrator" && orchConfigMenuEl && orchConfigTriggerEl) {
    queueMicrotask(() => {
      try {
        if (!orchConfigMenuEl.matches(":popover-open")) {
          orchConfigMenuEl.showPopover({ source: orchConfigTriggerEl });
        }
      } catch {
        // Ignore unsupported environments
      }
    });
    return;
  }
  await updateActiveModelState(patch, `Updated ${kind} to ${labelText}`);
}

function getValidEffortsForModel(modelId) {
  if (!modelId) return ["low", "medium", "high"];
  if (modelId === "orchestrator" || isNativePresetModel(modelId)) return [];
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

function getEffectiveConfigOptions() {
  if (state.activeSession?.configOptions?.length) {
    return state.activeSession.configOptions;
  }
  const ms = getEffectiveModelState();
  const effModel =
    ms.kind === "orchestrator"
      ? ms.orchestrator?.phase === "execute"
        ? ms.orchestrator.executor.model
        : ms.orchestrator.planner.model
      : ms.model;
  const effLevel =
    ms.kind === "orchestrator"
      ? ms.orchestrator?.phase === "execute"
        ? ms.orchestrator.executor.effort
        : ms.orchestrator.planner.effort
      : ms.effort;
  const validEffs = getValidEffortsForModel(effModel);
  const opts = [
    structuredClone(FALLBACK_CONFIG_OPTIONS[0]),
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
    structuredClone(FALLBACK_CONFIG_OPTIONS[2]),
  ];
  opts[0].currentValue = effModel;
  opts[opts.length - 1].currentValue = ms.userMode || state.settings.defaultMode;
  return opts;
}

function renderOrchestratorComposerBars(sess, ms, modelOpt) {
  if (!orchConfigWrapEl || !orchConfigMenuEl || !orchConfigLabelEl || !orchProceedBarEl) return;

  if (ms.kind !== "orchestrator" || !ms.orchestrator) {
    orchConfigWrapEl.hidden = true;
    try {
      if (orchConfigMenuEl.matches(":popover-open")) orchConfigMenuEl.hidePopover();
    } catch {
      // Ignore
    }
    orchConfigMenuEl.replaceChildren();
    orchProceedBarEl.hidden = true;
    orchProceedBarEl.replaceChildren();
    return;
  }

  orchConfigWrapEl.hidden = false;
  const { planner, executor, phase } = ms.orchestrator;
  const singleModels = getAvailableSingleModels(modelOpt);
  const sameRole =
    planner.model === executor.model && (planner.effort || null) === (executor.effort || null);

  // Compact trigger pill label
  orchConfigLabelEl.replaceChildren();
  if (sameRole) {
    const singleSpan = document.createElement("span");
    singleSpan.className = "orch-pill-pair";
    singleSpan.textContent = `${formatCompactRole(planner, modelOpt)} (same)`;
    orchConfigLabelEl.appendChild(singleSpan);
  } else {
    const phaseSpan = document.createElement("span");
    phaseSpan.className = "orch-pill-phase";
    phaseSpan.textContent = phase === "execute" ? "Exec" : "Plan";
    const pairSpan = document.createElement("span");
    pairSpan.className = "orch-pill-pair";
    pairSpan.textContent = `${formatCompactRole(planner, modelOpt)} → ${formatCompactRole(executor, modelOpt)}`;
    orchConfigLabelEl.append(phaseSpan, pairSpan);
  }

  const popFrag = document.createDocumentFragment();

  if (!sameRole) {
    const head = document.createElement("div");
    head.className = "orch-pop-head";
    const headLbl = document.createElement("span");
    headLbl.className = "orch-pop-head-label";
    headLbl.textContent = "Active phase";

    const phaseWrap = document.createElement("div");
    phaseWrap.className = "orch-phase-toggle";
    phaseWrap.setAttribute("role", "group");
    phaseWrap.setAttribute("aria-label", "Active Orchestrator phase");

    const planBtn = document.createElement("button");
    planBtn.type = "button";
    planBtn.className = "orch-phase-btn";
    planBtn.textContent = "Planner";
    planBtn.setAttribute("aria-pressed", String(phase !== "execute"));
    planBtn.addEventListener("click", () => {
      if (phase !== "plan") {
        updateActiveModelState({ kind: "orchestrator", orchestrator: { phase: "plan" } });
      }
    });

    const execBtn = document.createElement("button");
    execBtn.type = "button";
    execBtn.className = "orch-phase-btn";
    execBtn.textContent = "Executor";
    execBtn.setAttribute("aria-pressed", String(phase === "execute"));
    execBtn.addEventListener("click", () => {
      if (phase !== "execute") {
        updateActiveModelState({ kind: "orchestrator", orchestrator: { phase: "execute" } });
      }
    });

    phaseWrap.append(planBtn, execBtn);
    head.append(headLbl, phaseWrap);
    popFrag.appendChild(head);
  }

  // Planner / Executor role editor tabs
  const editRole = state.orchEditorRole === "executor" ? "executor" : "planner";
  const tabsWrap = document.createElement("div");
  tabsWrap.className = "orch-pop-tabs";
  tabsWrap.setAttribute("role", "group");
  tabsWrap.setAttribute("aria-label", "Select role to configure");

  for (const [roleKey, titleText, roleData] of [
    ["planner", "Planner", planner],
    ["executor", "Executor", executor],
  ]) {
    const tabBtn = document.createElement("button");
    tabBtn.type = "button";
    tabBtn.className = "orch-pop-tab";
    tabBtn.setAttribute("aria-pressed", String(editRole === roleKey));
    const tName = document.createElement("span");
    tName.className = "orch-pop-tab-title";
    tName.textContent = titleText;
    const tVal = document.createElement("span");
    tVal.className = "orch-pop-tab-sub truncate";
    tVal.textContent = formatCompactRole(roleData, modelOpt);
    tabBtn.append(tName, tVal);
    tabBtn.addEventListener("click", () => {
      if (state.orchEditorRole !== roleKey) {
        state.orchEditorRole = roleKey;
        renderOrchestratorComposerBars(sess, ms, modelOpt);
      }
    });
    tabsWrap.appendChild(tabBtn);
  }
  popFrag.appendChild(tabsWrap);

  // Flat model selector for active role tab
  const activeRoleVal = editRole === "executor" ? executor : planner;
  const modelsList = document.createElement("div");
  modelsList.className = "orch-pop-models";
  modelsList.setAttribute("role", "group");
  modelsList.setAttribute("aria-label", `${editRole === "executor" ? "Executor" : "Planner"} model`);

  for (const o of singleModels) {
    const mBtn = document.createElement("button");
    mBtn.type = "button";
    mBtn.className = "orch-pop-model-btn";
    mBtn.setAttribute("aria-pressed", String(o.value === activeRoleVal.model));
    mBtn.textContent = o.name;
    mBtn.addEventListener("click", () => {
      if (o.value === activeRoleVal.model) return;
      const nextEffort = clampEffortClient(o.value, activeRoleVal.effort || "high");
      updateActiveModelState({
        kind: "orchestrator",
        orchestrator: { [editRole]: { model: o.value, effort: nextEffort } },
      });
    });
    modelsList.appendChild(mBtn);
  }
  popFrag.appendChild(modelsList);

  // Segmented thinking effort selector for active role tab
  const effRow = document.createElement("div");
  effRow.className = "orch-pop-effort-row";
  const effLbl = document.createElement("span");
  effLbl.className = "orch-pop-head-label";
  effLbl.textContent = "Thinking";

  const effs = getValidEffortsForModel(activeRoleVal.model);
  if (effs.length) {
    const seg = document.createElement("div");
    seg.className = "orch-pop-seg";
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "Thinking level");
    const activeEff = clampEffortClient(activeRoleVal.model, activeRoleVal.effort);
    for (const v of effs) {
      const eb = document.createElement("button");
      eb.type = "button";
      eb.className = "orch-pop-seg-btn";
      eb.setAttribute("aria-pressed", String(v === activeEff));
      eb.textContent = EFFORT_PILL_SHORT[v] || EFFORT_DISPLAY[v] || v;
      eb.addEventListener("click", () => {
        if (v !== activeEff) {
          updateActiveModelState({
            kind: "orchestrator",
            orchestrator: { [editRole]: { model: activeRoleVal.model, effort: v } },
          });
        }
      });
      seg.appendChild(eb);
    }
    effRow.append(effLbl, seg);
  } else {
    const fixedNote = document.createElement("span");
    fixedNote.className = "orch-pop-fixed";
    fixedNote.textContent = "Fixed by model";
    effRow.append(effLbl, fixedNote);
  }
  popFrag.appendChild(effRow);

  const note = document.createElement("div");
  note.className = "orch-pop-note";
  note.textContent = sameRole
    ? "Single-agent execution (identical Planner & Executor)"
    : "Two-phase ACP — CLI custom roles aren't exposed by agy acp 1.5.19";
  popFrag.appendChild(note);

  orchConfigMenuEl.replaceChildren(popFrag);

  if (sess && sess.awaitingProceed && !sess.busy && !sameRole) {
    const info = document.createElement("div");
    info.className = "orch-proceed-info";
    info.textContent = `Plan ready · Next uses ${formatRoleLabel(executor, modelOpt)}`;

    const actions = document.createElement("div");
    actions.className = "orch-proceed-actions";

    const goBtn = document.createElement("button");
    goBtn.type = "button";
    goBtn.className = "orch-proceed-btn";
    goBtn.textContent = `Proceed with ${formatCompactRole(executor, modelOpt)}`;
    goBtn.addEventListener("click", async () => {
      goBtn.disabled = true;
      try {
        await apiFetch(`/api/sessions/${encodeURIComponent(sess.sessionId)}/proceed`, {
          method: "POST",
          body: { cwd: sess.cwd },
        });
        sess.awaitingProceed = false;
        if (sess.modelState?.orchestrator) {
          sess.modelState.orchestrator.phase = "execute";
        }
        renderOrchestratorComposerBars(sess, getEffectiveModelState(), modelOpt);
      } catch (err) {
        goBtn.disabled = false;
        showToast(err.message);
      }
    });

    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.className = "orch-dismiss-btn";
    dismissBtn.setAttribute("aria-label", "Dismiss proceed bar");
    dismissBtn.textContent = "×";
    dismissBtn.addEventListener("click", () => {
      sess.awaitingProceed = false;
      renderOrchestratorComposerBars(sess, getEffectiveModelState(), modelOpt);
    });

    actions.append(goBtn, dismissBtn);
    orchProceedBarEl.replaceChildren(info, actions);
    orchProceedBarEl.hidden = false;
  } else {
    orchProceedBarEl.hidden = true;
    orchProceedBarEl.replaceChildren();
  }
}

function syncComposerControls() {
  const opts = getEffectiveConfigOptions();
  const ms = getEffectiveModelState();
  const modeOpt = opts.find((o) => o.id === "mode") || FALLBACK_CONFIG_OPTIONS[2];
  const modelOpt = opts.find((o) => o.id === "model") || FALLBACK_CONFIG_OPTIONS[0];
  const defOrch = state.settings.defaultOrchestrator || {
    planner: { model: "gemini-4-neon", effort: "high" },
    executor: { model: "gemini-4-hydrogen", effort: "high" },
  };

  const activeUserMode = ms.userMode || state.settings.defaultMode || "default";
  const curMode = modeOpt.options?.find((x) => x.value === activeUserMode);
  modeTriggerLabel.textContent = curMode?.name || activeUserMode || "Default";

  if (ms.kind === "orchestrator") {
    modelTriggerLabel.textContent = "Orchestrator (Custom)";
  } else {
    modelTriggerLabel.textContent = formatModelShortName(ms.model, modelOpt);
  }

  // Build Mode menu (showing userMode, independent of temporary plan-phase forcing)
  const modeGrp = document.createElement("div");
  modeGrp.setAttribute("role", "group");
  modeGrp.setAttribute("aria-label", "Execution mode");
  for (const o of modeOpt.options || []) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(o.value === activeUserMode));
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

  // Build Model menu: Orchestrator (Neon, Carbon, Argon, Custom) | Gemini | Third-party
  const orchGrp = document.createElement("div");
  orchGrp.setAttribute("role", "group");
  orchGrp.setAttribute("aria-label", "Orchestrator");

  const gemGrp = document.createElement("div");
  gemGrp.setAttribute("role", "group");
  gemGrp.setAttribute("aria-label", "Gemini models");
  const thirdGrp = document.createElement("div");
  thirdGrp.setAttribute("role", "group");
  thirdGrp.setAttribute("aria-label", "Third-party models");

  for (const o of modelOpt.options || []) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitemradio");
    b.dataset.value = o.value;
    if (isNativePresetModel(o.value)) {
      b.setAttribute("aria-checked", String(ms.kind === "preset" && ms.model === o.value));
      const col = document.createElement("span");
      col.className = "menu-item-col";
      const t = document.createElement("span");
      t.className = "menu-item-title";
      t.textContent = o.name;
      const d = document.createElement("span");
      d.className = "menu-item-desc";
      d.textContent = "Native plan-execute preset";
      col.append(t, d);
      b.appendChild(col);
      orchGrp.appendChild(b);
    } else if (String(o.value).startsWith("gemini")) {
      b.setAttribute("aria-checked", String(ms.kind === "single" && ms.model === o.value));
      b.textContent = o.name;
      gemGrp.appendChild(b);
    } else {
      b.setAttribute("aria-checked", String(ms.kind === "single" && ms.model === o.value));
      b.textContent = o.name;
      thirdGrp.appendChild(b);
    }
  }

  const customBtn = document.createElement("button");
  customBtn.type = "button";
  customBtn.setAttribute("role", "menuitemradio");
  customBtn.setAttribute("aria-checked", String(ms.kind === "orchestrator"));
  customBtn.dataset.value = "orchestrator";
  const cCol = document.createElement("span");
  cCol.className = "menu-item-col";
  const cTitle = document.createElement("span");
  cTitle.className = "menu-item-title";
  cTitle.textContent = "Orchestrator (Custom)";
  const cDesc = document.createElement("span");
  cDesc.className = "menu-item-desc";
  const showOrch = ms.orchestrator || defOrch;
  cDesc.textContent = `Two-phase · ${formatCompactRole(showOrch.planner, modelOpt)} → ${formatCompactRole(showOrch.executor, modelOpt)}`;
  cCol.append(cTitle, cDesc);
  customBtn.appendChild(cCol);
  orchGrp.appendChild(customBtn);

  const orchHdr = document.createElement("div");
  orchHdr.className = "menu-group-label";
  orchHdr.textContent = "Orchestrator";

  const menuParts = [orchHdr, orchGrp, document.createElement("hr"), gemGrp];
  if (thirdGrp.childElementCount) {
    menuParts.push(document.createElement("hr"), thirdGrp);
  }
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

  renderOrchestratorComposerBars(state.activeSession, ms, modelOpt);
  syncSendButtonState();
}

function syncSendButtonState() {
  const isBusy = Boolean(state.activeSession?.busy);
  btnSendEl.classList.toggle("is-stop", isBusy);
  btnSendEl.setAttribute("aria-label", isBusy ? "Cancel current turn" : "Send message");
  if (isBusy) {
    btnSendEl.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
  } else {
    btnSendEl.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`;
  }
  renderAcpStatus();
}

function renderWorkspaceFilterMenu() {
  if (!workspaceMenuGroup) return;
  const frag = document.createDocumentFragment();
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.setAttribute("role", "menuitemradio");
  allBtn.setAttribute("aria-checked", String(state.workspaceFilter === "all"));
  allBtn.dataset.value = "all";
  allBtn.textContent = "All workspaces";
  frag.appendChild(allBtn);

  if (state.workspaces.length) {
    frag.appendChild(document.createElement("hr"));
    for (const w of state.workspaces) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(state.workspaceFilter === w.path));
      b.dataset.value = w.path;
      b.textContent = w.label;
      frag.appendChild(b);
    }
  }
  workspaceMenuGroup.replaceChildren(frag);

  const datalist = document.getElementById("workspace-datalist");
  if (datalist) {
    datalist.replaceChildren(
      ...state.workspaces.map((w) => {
        const opt = document.createElement("option");
        opt.value = w.label;
        return opt;
      }),
    );
  }
}

// Rendering Sidebar Conversations
function renderChatList() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.sessions.filter((s) => {
    if (state.workspaceFilter !== "all" && s.cwd !== state.workspaceFilter) return false;
    const title = String(s.title || "Untitled").toLowerCase();
    const cwd = String(s.cwd || "").toLowerCase();
    if (q && !title.includes(q) && !cwd.includes(q)) return false;
    return true;
  });

  if (!filtered.length) {
    chatListEl.innerHTML = `<div class="chat-empty">No matching conversations</div>`;
    return;
  }

  const groups = new Map();
  for (const s of filtered) {
    const label = getDateGroupLabel(s.updatedAt);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(s);
  }

  const frag = document.createDocumentFragment();
  for (const [label, items] of groups) {
    const hdr = document.createElement("div");
    hdr.className = "chat-group-label";
    hdr.textContent = label;
    frag.appendChild(hdr);

    for (const s of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chat-item";
      btn.setAttribute("aria-current", String(s.sessionId === state.activeChatId && !state.inSettings));

      const row = document.createElement("div");
      row.className = "chat-item-row";

      const title = document.createElement("span");
      title.className = "chat-item-title truncate";
      title.textContent = s.title || "Untitled conversation";
      row.appendChild(title);

      const loaded = state.loadedCache.get(s.sessionId);
      if (loaded?.busy) {
        const dot = document.createElement("span");
        dot.className = "pulse-dot";
        dot.title = "Turn running";
        row.appendChild(dot);
      }

      const sub = document.createElement("div");
      sub.className = "chat-item-sub";
      const cwdSpan = document.createElement("span");
      cwdSpan.className = "truncate";
      cwdSpan.textContent = contractPath(s.cwd).replace(/^~\/Projects\//, "");
      const timeSpan = document.createElement("span");
      timeSpan.textContent = `· ${formatRelativeTime(s.updatedAt)}`;
      sub.append(cwdSpan, timeSpan);

      btn.append(row, sub);
      btn.addEventListener("click", () => {
        const changedChat = state.activeChatId !== s.sessionId;
        if (state.inSettings) setView("chat");
        selectSession(s.sessionId, s.cwd, { animate: changedChat });
        if (window.innerWidth <= 780) {
          document.body.classList.add("sidebar-collapsed");
          updateBackdrop();
        }
      });
      frag.appendChild(btn);
    }
  }
  chatListEl.replaceChildren(frag);
}

const ACTIVITY_BLOCK_TYPES = new Set(["thinking", "reads", "commands", "edit", "tool", "subagents"]);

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
        : verbosity === "low"
          ? false
          : Boolean(state.settings.expandThinking);
    if (defaultOpen) det.open = true;
    const sum = document.createElement("summary");
    sum.textContent = "Thought";
    det.appendChild(sum);
    let hydrated = false;
    const hydrate = () => {
      if (hydrated) return;
      hydrated = true;
      const body = document.createElement("div");
      body.className = "thinking-body";
      body.textContent = blk.text;
      det.appendChild(body);
    };
    det._hydrate = hydrate;
    if (det.open) hydrate();
    else {
      det.addEventListener("toggle", () => {
        if (det.open) hydrate();
      });
    }
    return det;
  }
  if (blk.type === "reads") return renderReadsBlock(blk, { verbosity, detailKey });
  if (blk.type === "commands") return renderCommandsBlock(blk, { verbosity, detailKey });
  if (blk.type === "edit") return renderInlineEdit(blk, { verbosity, detailKey });
  if (blk.type === "subagents") return renderSubagentGroup(blk, { verbosity, detailKey });
  return renderGenericToolCard(blk, { verbosity, detailKey });
}

function renderActivityGroup(items, { runKey = "", verbosity = "low" } = {}) {
  const blocks = items.map((x) => x.blk);
  const summary = summarizeActivityRun(blocks);
  const det = document.createElement("details");
  det.className = "activity-group";
  if (runKey) det.dataset.detailKey = runKey;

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
  if (summary.editFiles > 0) {
    const stats = document.createElement("span");
    stats.className = "activity-group-stats tabular";
    const addPill = document.createElement("span");
    addPill.className = "stat-add";
    addPill.textContent = `+${summary.addTotal}`;
    const delPill = document.createElement("span");
    delPill.className = "stat-del";
    delPill.textContent = `-${summary.delTotal}`;
    stats.append(addPill, delPill);
    sum.appendChild(stats);
  }
  det.appendChild(sum);

  let hydrated = false;
  const hydrate = () => {
    if (hydrated) return;
    hydrated = true;
    const body = document.createElement("div");
    body.className = "activity-group-body";
    for (const entry of items) {
      body.appendChild(renderActivityBlockNode(entry.blk, { verbosity, detailKey: entry.detailKey }));
    }
    det.appendChild(body);
  };
  det._hydrate = hydrate;
  det.addEventListener("toggle", () => {
    if (det.open) hydrate();
  });
  return det;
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

// Rendering Message Feed (Chronological Live ACP Blocks + Lazy Disclosure Hydration)
function buildMessageEl(msg, { sessionId = "", isLastAssistant = false, fallbackChecklist = null } = {}) {
  if (msg.role === "user") {
    const div = document.createElement("div");
    div.className = "msg-user";
    if (msg.id) div.dataset.msgId = msg.id;
    if (msg.chips?.length || msg.attachments?.length) {
      const chipsWrap = document.createElement("div");
      chipsWrap.className = "msg-user-chips";
      for (const ch of msg.chips || []) {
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
      div.appendChild(chipsWrap);
    }
    const txt = document.createElement("div");
    txt.className = "prose msg-user-prose";
    txt.appendChild(
      renderMarkdownToFragment(msg.text, {
        preserveLineBreaks: true,
        highlightSlash: true,
        allowedSlashCommands: getKnownSlashCommandSet(msg.chips),
      }),
    );
    div.appendChild(txt);
    return div;
  }

  const wrap = document.createElement("article");
  wrap.className = "msg-assistant";
  if (msg.id) wrap.dataset.msgId = msg.id;

  if (msg.modelLabel) {
    const meta = document.createElement("div");
    meta.className = "msg-meta";
    const label = document.createElement("span");
    label.className = "msg-model-label";
    label.textContent = msg.modelLabel;
    meta.appendChild(label);
    wrap.appendChild(meta);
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

  if (verbosity === "low") {
    let fi = 0;
    while (fi < flowBlocks.length) {
      const cur = flowBlocks[fi];
      if (ACTIVITY_BLOCK_TYPES.has(cur.blk.type)) {
        const startIdx = cur.idx;
        const run = [];
        while (fi < flowBlocks.length && ACTIVITY_BLOCK_TYPES.has(flowBlocks[fi].blk.type)) {
          run.push(flowBlocks[fi]);
          fi += 1;
        }
        if (run.length >= 2) {
          wrap.appendChild(
            renderActivityGroup(run, { runKey: `${msgKey}:act:${startIdx}`, verbosity }),
          );
        } else {
          wrap.appendChild(
            renderActivityBlockNode(run[0].blk, { verbosity, detailKey: run[0].detailKey }),
          );
        }
        continue;
      }
      if (cur.blk.type === "prose") {
        const prose = document.createElement("div");
        prose.className = "prose";
        prose.appendChild(renderMarkdownToFragment(cur.blk.markdown));
        wrap.appendChild(prose);
      } else if (cur.blk.type === "question") {
        wrap.appendChild(renderQuestionCard(cur.blk));
      }
      fi += 1;
    }
  } else {
    for (const entry of flowBlocks) {
      const { blk, detailKey } = entry;
      if (ACTIVITY_BLOCK_TYPES.has(blk.type)) {
        wrap.appendChild(renderActivityBlockNode(blk, { verbosity, detailKey }));
      } else if (blk.type === "prose") {
        const prose = document.createElement("div");
        prose.className = "prose";
        prose.appendChild(renderMarkdownToFragment(blk.markdown));
        wrap.appendChild(prose);
      } else if (blk.type === "question") {
        wrap.appendChild(renderQuestionCard(blk));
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
    wrap.appendChild(renderChecklistCard(finalChecklist, { key: clKey, defaultExpanded }));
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
      `/api/sessions/${encodeURIComponent(sid)}/history?cwd=${encodeURIComponent(sess.cwd)}&limit=${PAGE_LIMIT}&before=${encodeURIComponent(beforeCursor)}`,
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

function syncTailStreamingElements(sess) {
  messageListEl.querySelectorAll(".permission-card, .streaming-row").forEach((el) => el.remove());
  if (sess.pendingPermissions?.length) {
    for (const perm of sess.pendingPermissions) {
      messageListEl.appendChild(renderPermissionCard(perm));
    }
  }
  if (sess.busy) {
    const streamRow = document.createElement("div");
    streamRow.className = "streaming-row";
    const dot = document.createElement("span");
    dot.className = "pulse-dot";
    const txt = document.createElement("span");
    txt.textContent = "Streaming response...";
    streamRow.append(dot, txt);
    messageListEl.appendChild(streamRow);
  }
}

let tailRafPending = false;
function scheduleTailPatch() {
  if (tailRafPending) return;
  tailRafPending = true;
  requestAnimationFrame(() => {
    tailRafPending = false;
    const sess = state.activeSession;
    if (!sess) return;
    if (!sess.messages.length || messageListEl.querySelector(".chat-welcome")) {
      renderMessages({ preserveScroll: true });
      return;
    }

    const dist = messageScrollEl.scrollHeight - messageScrollEl.scrollTop - messageScrollEl.clientHeight;
    const wasNearBottom = dist < 90;
    const tailMsg = sess.messages[sess.messages.length - 1];
    const clCtx = getMessageChecklistContext(sess);
    const newEl = buildMessageEl(tailMsg, {
      sessionId: sess.sessionId,
      isLastAssistant: tailMsg.role === "assistant",
      fallbackChecklist: clCtx.fallbackChecklist,
    });

    const existingEl = tailMsg.id
      ? messageListEl.querySelector(`[data-msg-id="${CSS.escape(tailMsg.id)}"]`)
      : null;
    if (existingEl) {
      // Preserve user-toggled <details open> state inside the streaming message (keyed + nested)
      const prevOpenByKey = new Map();
      existingEl.querySelectorAll("details[data-detail-key]").forEach((d) => {
        prevOpenByKey.set(d.dataset.detailKey, d.open);
      });
      const applyKeyedOpenState = (root) => {
        let hydratedAny = false;
        root.querySelectorAll("details[data-detail-key]").forEach((d) => {
          const key = d.dataset.detailKey;
          if (prevOpenByKey.has(key)) {
            const wantOpen = prevOpenByKey.get(key);
            d.open = wantOpen;
            if (wantOpen && typeof d._hydrate === "function") {
              d._hydrate();
              hydratedAny = true;
            }
          }
        });
        return hydratedAny;
      };
      if (applyKeyedOpenState(newEl)) {
        applyKeyedOpenState(newEl);
      }
      const oldAnon = [...existingEl.querySelectorAll("details:not([data-detail-key])")];
      const newAnon = [...newEl.querySelectorAll("details:not([data-detail-key])")];
      oldAnon.forEach((d, i) => {
        if (newAnon[i] && d.open) newAnon[i].open = true;
      });
      existingEl.replaceWith(newEl);
    } else {
      const insertBeforeEl = messageListEl.querySelector(".permission-card, .streaming-row");
      if (insertBeforeEl) messageListEl.insertBefore(newEl, insertBeforeEl);
      else messageListEl.appendChild(newEl);
    }

    syncTailStreamingElements(sess);
    activeChatTitleEl.textContent = sess.title || "Conversation";
    if (wasNearBottom) {
      messageScrollEl.scrollTop = messageScrollEl.scrollHeight;
    }
    updateScrollBottomButton();
  });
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

function renderMessages({ preserveScroll = true } = {}) {
  const sess = state.activeSession;
  if (!sess) {
    activeChatTitleEl.textContent = "AgyRemote";
    activeChatCwdEl.textContent = contractPath(getActiveCwd());
    messageListEl.replaceChildren(renderWelcomeEmptyState());
    requestAnimationFrame(updateScrollBottomButton);
    return;
  }

  const distFromBottom =
    messageScrollEl.scrollHeight - messageScrollEl.scrollTop - messageScrollEl.clientHeight;
  const wasNearBottom = !preserveScroll || distFromBottom < 90;

  activeChatTitleEl.textContent = sess.title || "Conversation";
  activeChatCwdEl.textContent = contractPath(sess.cwd);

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
    empty.innerHTML = `<h2>New conversation</h2><p>Workspace: <span class="mono"></span></p>`;
    empty.querySelector(".mono").textContent = contractPath(sess.cwd);
    frag.appendChild(empty);
  }

  const clCtx = getMessageChecklistContext(sess);
  (sess.messages || []).forEach((msg, idx) => {
    frag.appendChild(
      buildMessageEl(msg, {
        sessionId: sess.sessionId,
        isLastAssistant: idx === clCtx.lastAssistantIdx,
        fallbackChecklist: clCtx.fallbackChecklist,
      }),
    );
  });

  messageListEl.replaceChildren(frag);
  syncTailStreamingElements(sess);
  if (!preserveScroll) {
    scrollChatToBottom({ smooth: false, pinMs: 650 });
  } else if (wasNearBottom) {
    scrollChatToBottom({ smooth: false, pinMs: 200 });
  } else {
    requestAnimationFrame(updateScrollBottomButton);
  }
}

function renderWelcomeEmptyState() {
  const div = document.createElement("div");
  div.className = "chat-welcome";
  const h2 = document.createElement("h2");
  h2.textContent = "Antigravity Web Workspace";
  const p = document.createElement("p");
  p.textContent = "Select a session from the sidebar or start a new chat to run agy acp.";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "primary-btn";
  btn.textContent = "New chat";
  btn.addEventListener("click", () => createAndOpenNewChat());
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
    expanded = Boolean(next);
    if (key) state.checklistExpanded.set(key, expanded);
    toggleBtn.setAttribute("aria-expanded", String(expanded));
    toggleBtn.textContent = expanded ? "Collapse" : "Expand";
    if (expanded) {
      if (!itemsEl) itemsEl = buildChecklistItemsEl(steps);
      if (!itemsEl.isConnected) card.appendChild(itemsEl);
    } else if (itemsEl?.isConnected) {
      itemsEl.remove();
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

  let hydrated = false;
  const hydrate = () => {
    if (hydrated) return;
    hydrated = true;
    const list = document.createElement("div");
    list.className = "tool-group-list";
    for (const item of blk.items) {
      const row = document.createElement("div");
      row.className = "file-read-row";
      const fileBtn = document.createElement("button");
      fileBtn.type = "button";
      fileBtn.className = "file-read-btn truncate";
      fileBtn.textContent = truncatePathTail(item.file, 48);
      fileBtn.title = item.path || item.file;
      fileBtn.addEventListener("click", () => {
        openWorkspaceFileInInspector(item.path || item.file);
      });
      const fRight = document.createElement("span");
      fRight.className = "tool-stat tabular";
      fRight.textContent = [item.range, item.duration].filter(Boolean).join(" · ");
      row.append(fileBtn, fRight);
      list.appendChild(row);
    }
    det.appendChild(list);
  };
  det._hydrate = hydrate;
  if (det.open) hydrate();
  else {
    det.addEventListener("toggle", () => {
      if (det.open) hydrate();
    });
  }
  return det;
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
  if (failed > 0) {
    const failSpan = document.createElement("span");
    failSpan.className = "text-danger tabular";
    failSpan.textContent = `${failed} failed`;
    left.appendChild(failSpan);
  }

  sum.appendChild(left);
  det.appendChild(sum);

  let hydrated = false;
  const hydrate = () => {
    if (hydrated) return;
    hydrated = true;
    const list = document.createElement("div");
    list.className = "tool-group-list";
    for (const item of blk.items) {
      const cmdDet = document.createElement("details");
      cmdDet.className = "cmd-item";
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
      if (item.exitCode !== null) {
        const exitText = document.createElement("span");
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
      let outHydrated = false;
      cmdDet.addEventListener("toggle", () => {
        if (cmdDet.open && !outHydrated) {
          outHydrated = true;
          const out = document.createElement("pre");
          out.className = "cmd-output";
          out.textContent = item.output || "(no output)";
          cmdDet.appendChild(out);
        }
      });
      list.appendChild(cmdDet);
    }
    det.appendChild(list);
  };
  det._hydrate = hydrate;
  if (det.open) hydrate();
  else {
    det.addEventListener("toggle", () => {
      if (det.open) hydrate();
    });
  }
  return det;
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

  let hydrated = false;
  const hydrate = () => {
    if (hydrated) return;
    hydrated = true;
    const body = document.createElement("div");
    body.className = "tool-body";
    body.textContent = tool.output || "";
    det.appendChild(body);
  };
  det._hydrate = hydrate;
  if (det.open) hydrate();
  else {
    det.addEventListener("toggle", () => {
      if (det.open) hydrate();
    });
  }
  return det;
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
  const caret = document.createElement("span");
  caret.className = "edit-caret";
  caret.setAttribute("aria-hidden", "true");
  caret.textContent = "▸";
  const fileEl = document.createElement("span");
  fileEl.className = "edit-file truncate";
  fileEl.textContent = truncatePathTail(edit.file, 44);
  fileEl.title = edit.path || edit.file;
  const rangeEl = document.createElement("span");
  rangeEl.className = "edit-range tabular";
  rangeEl.textContent = edit.range || "";
  left.append(caret, fileEl, rangeEl);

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
  openBtn.textContent = "Open in Changes";
  openBtn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const wasCollapsed = document.body.classList.contains("inspector-collapsed");
    state.activeChangeId = edit.file;
    document.body.classList.remove("inspector-collapsed");
    document.getElementById("btn-inspector-toggle")?.setAttribute("aria-expanded", "true");
    updateBackdrop();
    switchInspectorTab("changes", { animate: !wasCollapsed });
    refreshChanges({ force: true });
  });
  right.append(stats, openBtn);

  sum.append(left, right);
  det.appendChild(sum);
  let hydrated = false;
  const hydrate = () => {
    if (hydrated) return;
    hydrated = true;
    const tableWrap = document.createElement("div");
    tableWrap.className = "diff-table-wrap";
    tableWrap.appendChild(buildDiffTable(edit.lines));
    det.appendChild(tableWrap);
  };
  det._hydrate = hydrate;
  if (det.open) hydrate();
  else {
    det.addEventListener("toggle", () => {
      if (det.open) hydrate();
    });
  }
  return det;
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
  return det;
}

function renderQuestionCard(q) {
  const card = document.createElement("div");
  card.className = "question-card";

  const head = document.createElement("div");
  head.className = "question-head";
  head.textContent = "Agent question";
  const promptEl = document.createElement("div");
  promptEl.className = "question-prompt";
  promptEl.textContent = q.prompt || "Question";
  card.append(head, promptEl);

  if (q.resolved) {
    const res = document.createElement("div");
    res.className = "perm-resolved";
    res.textContent = q.answerText ? `Answered: ${q.answerText}` : "Completed";
    card.appendChild(res);
    return card;
  }

  const optsWrap = document.createElement("div");
  optsWrap.className = "question-options";
  let selectedIdx = 0;
  let customText = "";

  (q.options || []).forEach((opt, idx) => {
    const label = document.createElement("label");
    label.className = "question-opt";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = `q-${q.toolCallId || "item"}`;
    radio.checked = idx === 0;
    radio.addEventListener("change", () => {
      selectedIdx = idx;
      customText = "";
    });
    const text = document.createElement("span");
    text.textContent = opt;
    label.append(radio, text);
    optsWrap.appendChild(label);
  });

  const otherInput = document.createElement("input");
  otherInput.type = "text";
  otherInput.className = "question-other";
  otherInput.placeholder = "Or type a custom answer...";
  otherInput.addEventListener("input", () => {
    customText = otherInput.value;
    if (customText.trim()) {
      optsWrap.querySelectorAll('input[type="radio"]').forEach((r) => {
        r.checked = false;
      });
    }
  });

  const actions = document.createElement("div");
  actions.className = "question-actions";
  const submitBtn = document.createElement("button");
  submitBtn.type = "button";
  submitBtn.className = "perm-btn primary";
  submitBtn.textContent = "Submit answer";
  submitBtn.addEventListener("click", async () => {
    const answer = customText.trim() || (q.options || [])[selectedIdx] || "";
    if (!answer) return;
    q.resolved = true;
    q.answerText = answer;
    renderMessages();
    if (q.requestId) {
      await apiFetch(`/api/questions/${encodeURIComponent(q.requestId)}`, {
        method: "POST",
        body: { answers: [answer] },
      }).catch((err) => showToast(err.message));
    } else if (state.activeSession && !state.activeSession.busy) {
      await sendPromptText(answer);
    }
  });
  actions.appendChild(submitBtn);

  card.append(optsWrap, otherInput, actions);
  return card;
}

function renderPermissionCard(perm) {
  const pCard = document.createElement("div");
  pCard.className = "permission-card";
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
      try {
        await apiFetch(`/api/permissions/${encodeURIComponent(perm.requestId)}`, {
          method: "POST",
          body: { optionId: opt.optionId, cancelled: false },
        });
        if (state.activeSession) {
          state.activeSession.pendingPermissions = (state.activeSession.pendingPermissions || []).filter(
            (x) => x.requestId !== perm.requestId,
          );
          renderMessages();
        }
      } catch (err) {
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

function buildLinkNode(labelText, rawHref, depth) {
  const href = String(rawHref || "").trim();
  const relFileRe = /^[^:\s]+\.(?:md|js|mjs|cjs|ts|tsx|jsx|py|css|html|json|yml|yaml|sh|txt)(?:#L\d+(?:-L?\d+)?)?$/i;

  if (/^https?:\/\//i.test(href)) {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    appendInlineText(a, labelText, depth + 1);
    return a;
  }

  if (href.startsWith("file://") || relFileRe.test(href)) {
    const { fileTarget, startLine, endLine } = parseFileHref(href);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "md-file-link";
    btn.title = href.replace(/^file:\/\//, "");
    appendInlineText(btn, labelText, depth + 1);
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

function getKnownSlashCommandSet(extraChips = null) {
  const set = new Set();
  for (const c of FALLBACK_SLASH_COMMANDS) {
    if (c?.name) set.add(String(c.name).toLowerCase());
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

function appendInlineText(parent, text, depth = 0, opts = null) {
  const src = String(text || "");
  if (!src) return;
  if (depth > 4) {
    parent.appendChild(document.createTextNode(src));
    return;
  }

  let plainStart = 0;
  let i = 0;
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

    // 2. Markdown link [label](url)
    if (ch === "[") {
      const parsed = tryReadBalancedLink(src, i);
      if (parsed) {
        const node = buildLinkNode(parsed.labelText, parsed.href, depth);
        if (node) {
          flushPlain(i);
          parent.appendChild(node);
          i = parsed.nextIdx;
          plainStart = i;
          continue;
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
    if (ch === "*" && src[i + 1] !== "*") {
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
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function isTableSeparatorRow(line) {
  const cells = parseTableCells(line);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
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
    return { tag: "ul", indent: ulM[1].length, text: ulM[2] };
  }
  const olM = /^(\s*)\d+\.\s+(.+)$/.exec(expanded);
  if (olM) {
    return { tag: "ol", indent: olM[1].length, text: olM[2] };
  }
  return null;
}

function renderMarkdownToFragment(
  md,
  { preserveLineBreaks = false, highlightSlash = false, allowedSlashCommands = null } = {},
) {
  const frag = document.createDocumentFragment();
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  const inlineOpts = highlightSlash ? { highlightSlash: true, allowedSlashCommands } : null;
  let i = 0;

  while (i < lines.length) {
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

    // Fenced code block (single-line ```...``` or multi-line ```lang ... ```)
    if (trimmed.startsWith("```")) {
      const singleLineMatch = /^```(.+)```\s*$/.exec(trimmed);
      if (singleLineMatch && !singleLineMatch[1].includes("```")) {
        frag.appendChild(buildMarkdownCodeBlock(singleLineMatch[1].trim(), "code"));
        i += 1;
        continue;
      }
      const langLabel = trimmed.slice(3).trim() || "text";
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      frag.appendChild(buildMarkdownCodeBlock(codeLines.join("\n"), langLabel));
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
    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      lines[i + 1].trim().startsWith("|") &&
      isTableSeparatorRow(lines[i + 1])
    ) {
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
        for (const cellText of row) {
          const td = document.createElement("td");
          appendInlineText(td, cellText, 0, inlineOpts);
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

    // Bullet / Ordered lists (supporting nested indentation)
    const firstList = parseListLine(line);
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
      if (
        !t ||
        t.startsWith("```") ||
        t.startsWith(">") ||
        /^(#{1,4})\s+/.test(t) ||
        /^[-*+]\s+/.test(t) ||
        /^\d+\.\s+/.test(t) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(t) ||
        t.startsWith("|")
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
  }

  return frag;
}

// Right Draggable Workspace Panel (Environment, Changes, Terminal, Files, Browser)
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

function copyTextWithFeedback(btn, text) {
  navigator.clipboard.writeText(text).then(
    () => {
      btn.textContent = "Copied";
      window.setTimeout(() => {
        btn.textContent = "Copy";
      }, 1400);
    },
    () => showToast("Clipboard unavailable"),
  );
}

// 1. Live Environment & Quota Pane
async function refreshEnvironment({ force = false } = {}) {
  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  const key = `${sid}:${cwd}`;
  if (!force && state.envState.key === key && state.envState.data) return;

  state.envState.loading = true;
  state.envState.key = key;
  try {
    const [envData, quotaData] = await Promise.all([
      apiFetch(`/api/workspace/environment?sessionId=${encodeURIComponent(sid)}&cwd=${encodeURIComponent(cwd)}`),
      !state.quotaState.syncing && (force || !state.quotaState.data)
        ? apiFetch("/api/quota")
        : Promise.resolve(state.quotaState.data),
    ]);
    state.envState.data = envData;
    state.envState.error = null;
    if (!state.quotaState.syncing && quotaData !== undefined) {
      state.quotaState.data = quotaData;
    }
  } catch (err) {
    state.envState.error = err.message;
  } finally {
    state.envState.loading = false;
    if (state.activeInspectorTab === "environment") renderEnvironmentPane();
  }
}

function renderEnvironmentPane() {
  const pane = document.createElement("div");
  pane.className = "context-pane";

  const envData = state.envState.data;
  const opts = getEffectiveConfigOptions();
  const modelOpt = opts.find((o) => o.id === "model");
  const ms = getEffectiveModelState();
  let activeModelDisplay = "Not set";
  if (ms.kind === "orchestrator" && ms.orchestrator) {
    activeModelDisplay = `Orchestrator (Custom) · ${formatCompactRole(ms.orchestrator.planner, modelOpt)} → ${formatCompactRole(ms.orchestrator.executor, modelOpt)}`;
  } else {
    activeModelDisplay = formatRoleLabel({ model: ms.model, effort: ms.effort }, modelOpt);
  }

  // Environment summary
  const envSec = document.createElement("section");
  envSec.className = "context-section";
  const envH = document.createElement("h3");
  envH.textContent = "Environment";
  const envRows = document.createElement("div");
  envRows.className = "context-rows";

  const rows = [
    ...(envData?.environment || [["Workspace", contractPath(getActiveCwd())]]),
    ["Active model", activeModelDisplay],
  ];
  for (const [k, v] of rows) {
    const row = document.createElement("div");
    row.className = "context-row";
    const lbl = document.createElement("span");
    lbl.className = "context-row-label";
    lbl.textContent = k;
    const val = document.createElement("span");
    val.className = "context-row-val truncate";
    val.textContent = v;
    row.append(lbl, val);
    envRows.appendChild(row);
  }
  envSec.append(envH, envRows);

  // Context window & tokens
  const ctxSec = document.createElement("section");
  ctxSec.className = "context-section";
  const ctx = envData?.context || { used: 0, size: 1048576, usedPct: 0, inputTokens: 0, cacheReadTokens: 0, uncachedInputTokens: 0, outputTokens: 0, estCostUsd: 0, calls: 0 };
  const ctxH = document.createElement("h3");
  ctxH.textContent = `Context window · ${formatNum(ctx.used)} / ${formatNum(ctx.size)} (${ctx.usedPct}%)`;

  const track = document.createElement("div");
  track.className = "progress-track";
  const fill = document.createElement("div");
  fill.className = "progress-fill";
  fill.style.width = `${Math.max(ctx.usedPct > 0 ? 2 : 0, Math.min(100, ctx.usedPct))}%`;
  if (ctx.usedPct >= state.settings.compactThreshold) {
    fill.style.background = "var(--amber)";
  }
  track.appendChild(fill);

  const tokenSub = document.createElement("dl");
  tokenSub.className = "kv-grid";
  const tokenRows = [
    ["Input tokens", formatNum(ctx.uncachedInputTokens)],
    ["Cache read", formatNum(ctx.cacheReadTokens)],
    ["Output tokens", formatNum(ctx.outputTokens)],
    ["LLM calls", String(ctx.calls || 0)],
    ["Est. API equiv.", `$${Number(ctx.estCostUsd || 0).toFixed(2)}`],
  ];
  for (const [k, v] of tokenRows) {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    tokenSub.append(dt, dd);
  }
  ctxSec.append(ctxH, track, tokenSub);

  // Model quotas (via QuotaTracker HTTP API)
  const quotaSec = document.createElement("section");
  quotaSec.className = "context-section";
  const quotaHead = document.createElement("div");
  quotaHead.className = "context-section-head";
  const quotaH = document.createElement("h3");
  quotaH.textContent = "Model quotas";

  const syncBtn = document.createElement("button");
  syncBtn.type = "button";
  syncBtn.className = `sync-btn${state.quotaState.syncing ? " spinning" : ""}`;
  syncBtn.disabled = state.quotaState.syncing;
  syncBtn.innerHTML = `
    <svg class="sync-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>
    </svg>
    <span>${state.quotaState.syncing ? "Syncing..." : "Sync /quota"}</span>`;
  syncBtn.addEventListener("click", syncQuotaNow);
  quotaHead.append(quotaH, syncBtn);
  quotaSec.appendChild(quotaHead);

  const q = state.quotaState.data;
  if (!q) {
    const p = document.createElement("p");
    p.className = "card-sub muted";
    p.textContent = "Loading quota from QuotaTracker...";
    quotaSec.appendChild(p);
  } else if (q.available && q.buckets?.length) {
    const list = document.createElement("div");
    list.className = "quota-list";
    for (const b of q.buckets) {
      const row = document.createElement("div");
      row.className = "quota-row";
      const top = document.createElement("div");
      top.className = "quota-row-top";
      const lbl = document.createElement("span");
      lbl.textContent = b.label;
      const pct = document.createElement("span");
      pct.className = "tabular";
      pct.textContent = `${b.remainingPct}% left`;
      top.append(lbl, pct);

      const pTrack = document.createElement("div");
      pTrack.className = "progress-track";
      const pFill = document.createElement("div");
      pFill.className = "progress-fill";
      pFill.style.width = `${b.remainingPct}%`;
      pTrack.appendChild(pFill);

      const meta = document.createElement("div");
      meta.className = "quota-row-meta";
      const reset = document.createElement("span");
      reset.textContent = b.resetLabel;
      const burn = document.createElement("span");
      burn.className = "tabular";
      burn.textContent = b.burnLabel;
      meta.append(reset, burn);

      row.append(top, pTrack, meta);
      list.appendChild(row);
    }
    quotaSec.appendChild(list);
    const qMeta = document.createElement("p");
    qMeta.className = "card-sub muted";
    const src = q.source || "quotatracker";
    const stamp = q.fetchedAt ? formatRelativeTime(q.fetchedAt) : "cached";
    qMeta.textContent = `Source: ${src} · updated ${stamp}`;
    quotaSec.appendChild(qMeta);
  } else {
    const msg = document.createElement("p");
    msg.className = "card-sub muted";
    msg.textContent = q.error || "Quota snapshot unavailable.";
    if (q.authRequired) {
      msg.appendChild(document.createTextNode(" "));
      const linkBtn = document.createElement("button");
      linkBtn.type = "button";
      linkBtn.className = "inline-link-btn";
      linkBtn.textContent = "Open Settings";
      linkBtn.addEventListener("click", () => {
        state.activeSettingsPanel = "acp";
        syncSettingsUIFromState();
        setView("settings");
        activateSettingsPanel("acp");
      });
      msg.appendChild(linkBtn);
    }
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
    empty.innerHTML = `<span class="context-row-label">No artifacts or rules detected</span>`;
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
}

async function syncQuotaNow() {
  if (state.quotaState.syncing) return;
  state.quotaState.syncing = true;
  if (state.activeInspectorTab === "environment") renderEnvironmentPane();
  try {
    const res = await apiFetch("/api/quota/sync", { method: "POST" });
    state.quotaState.data = res;
    if (res.error) showToast(res.error);
    else showToast("Synced /quota via QuotaTracker");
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
  if (state.quotaState.syncing || state.quotaState.data?.authRequired) return;
  const now = Date.now();
  if (now - (state.quotaState.lastAutoSyncAt || 0) < AUTO_QUOTA_SYNC_COOLDOWN_MS) return;

  state.quotaState.lastAutoSyncAt = now;
  state.quotaState.syncing = true;
  if (state.activeInspectorTab === "environment") renderEnvironmentPane();
  try {
    const res = await apiFetch("/api/quota/sync", { method: "POST" });
    if (res && (res.available || res.authRequired || !state.quotaState.data)) {
      state.quotaState.data = res;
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
  const cwd = getActiveCwd();
  if (!force && state.changesState.cwd === cwd && !state.changesState.loading) return;
  state.changesState.cwd = cwd;
  state.changesState.loading = true;
  try {
    const res = await apiFetch(`/api/workspace/changes?cwd=${encodeURIComponent(cwd)}`);
    state.changesState = {
      cwd,
      isGitRepo: Boolean(res.isGitRepo),
      branch: res.branch || null,
      files: Array.isArray(res.files) ? res.files : [],
      loading: false,
      error: null,
    };
  } catch (err) {
    state.changesState = {
      cwd,
      isGitRepo: true,
      branch: null,
      files: [],
      loading: false,
      error: err.message,
    };
  }
  const countStr = String(state.changesState.files.length);
  if (topbarChangesCountEl) topbarChangesCountEl.textContent = countStr;
  if (tabChangesCountEl) tabChangesCountEl.textContent = countStr;
  if (state.activeInspectorTab === "changes") renderChangesPane();
}

function renderChangesPane() {
  const st = state.changesState;
  if (st.loading && !st.files.length) {
    inspectorContentEl.innerHTML = `<div class="pane-empty">Loading git diff...</div>`;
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
    wrap.textContent = `${contractPath(st.cwd || getActiveCwd())} is not a git repository.`;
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

  const activeChange = st.files.find((c) => c.id === state.activeChangeId) || st.files[0];
  state.activeChangeId = activeChange.id;

  const split = document.createElement("div");
  split.className = "pane-split";

  const rail = document.createElement("div");
  rail.className = "pane-rail";
  for (const ch of st.files) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pane-rail-btn";
    b.title = ch.name;
    b.setAttribute("aria-current", String(ch.id === activeChange.id));
    const name = document.createElement("span");
    name.className = "truncate";
    name.textContent = truncatePathTail(ch.name, 26);
    const stats = document.createElement("span");
    stats.className = "edit-stats tabular";
    stats.innerHTML = `<span class="stat-add">+${ch.addCount}</span><span class="stat-del">-${ch.delCount}</span>`;
    b.append(name, stats);
    b.addEventListener("click", () => {
      state.activeChangeId = ch.id;
      renderChangesPane();
    });
    rail.appendChild(b);
  }

  const main = document.createElement("div");
  main.className = "pane-main";

  const subbar = document.createElement("div");
  subbar.className = "pane-subbar";

  const left = document.createElement("div");
  left.className = "pane-subbar-left";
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
    renderChangesPane();
  });
  const metaSpan = document.createElement("span");
  metaSpan.className = "tabular truncate";
  metaSpan.textContent = `${truncatePathTail(activeChange.name, 38)} · ${activeChange.status || activeChange.updated}`;
  metaSpan.title = activeChange.name;
  left.append(select, metaSpan);

  const right = document.createElement("div");
  right.className = "pane-subbar-right";
  const stats = document.createElement("span");
  stats.className = "edit-stats tabular";
  stats.innerHTML = `<span class="stat-add">+${activeChange.addCount}</span><span class="stat-del">-${activeChange.delCount}</span>`;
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
  right.append(stats, refreshBtn, copyBtn);

  subbar.append(left, right);

  const scroll = document.createElement("div");
  scroll.className = "pane-scroll artifact-diff-wrap";
  scroll.appendChild(buildDiffTable(activeChange.lines));

  main.append(subbar, scroll);
  split.append(rail, main);
  inspectorContentEl.replaceChildren(split);
}

// 3. Live Files & Artifacts Pane
async function refreshFileTree({ force = false } = {}) {
  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  const existing = state.treeCache.get(cwd);
  if (!force && existing && existing.sessionId === sid) return;
  if (force) {
    const prefix = `${sid}:${cwd}:`;
    for (const k of state.fileContentCache.keys()) {
      if (k.startsWith(prefix)) state.fileContentCache.delete(k);
    }
  }

  try {
    const res = await apiFetch(
      `/api/workspace/tree?cwd=${encodeURIComponent(cwd)}&sessionId=${encodeURIComponent(sid)}`,
    );
    const entry = { sessionId: sid, nodes: res.nodes || [], dirNodes: new Map() };
    state.treeCache.set(cwd, entry);

    // Auto-select first artifact or first file if none selected
    if (!state.activeFilePath && entry.nodes.length) {
      const artFolder = entry.nodes.find((n) => n.path === "artifacts" && n.children?.length);
      if (artFolder) {
        state.expandedFolders.add("artifacts");
        const firstArt = artFolder.children.find((c) => c.type === "file");
        if (firstArt) state.activeFilePath = firstArt.path;
      }
      if (!state.activeFilePath) {
        const firstFile = entry.nodes.find((n) => n.type === "file");
        if (firstFile) state.activeFilePath = firstFile.path;
      }
    }
    if (state.activeFilePath && !state.fileContentCache.has(`${sid}:${cwd}:${state.activeFilePath}`)) {
      loadWorkspaceFile(state.activeFilePath).catch(() => {});
    }
  } catch (err) {
    showToast(err.message);
  }
  if (state.activeInspectorTab === "files") renderFilesPane();
}

async function expandTreeFolder(cwd, sid, folderNode) {
  state.expandedFolders.add(folderNode.path);
  if (folderNode.children === null) {
    try {
      const res = await apiFetch(
        `/api/workspace/tree?cwd=${encodeURIComponent(cwd)}&sessionId=${encodeURIComponent(sid)}&path=${encodeURIComponent(folderNode.path)}`,
      );
      folderNode.children = res.nodes || [];
    } catch (err) {
      folderNode.children = [];
      showToast(err.message);
    }
  }
  if (state.activeInspectorTab === "files") renderFilesPane();
}

async function loadWorkspaceFile(relPath, source = "workspace") {
  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  const effectiveSource = relPath.startsWith("artifacts/") ? "artifacts" : source;
  const data = await apiFetch(
    `/api/workspace/file?cwd=${encodeURIComponent(cwd)}&sessionId=${encodeURIComponent(sid)}&path=${encodeURIComponent(relPath)}&source=${encodeURIComponent(effectiveSource)}`,
  );
  const resolvedPath = data.path || relPath;
  state.fileContentCache.set(`${sid}:${cwd}:${relPath}`, data);
  state.fileContentCache.set(`${sid}:${cwd}:${resolvedPath}`, data);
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

function buildTreeNodes(nodes, cwd, sid, onSelect) {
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
          expandTreeFolder(cwd, sid, node);
        }
      });
      frag.appendChild(folderBtn);
      if (isOpen && Array.isArray(node.children)) {
        const children = document.createElement("div");
        children.className = "tree-children";
        children.appendChild(buildTreeNodes(node.children, cwd, sid, onSelect));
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
  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  const treeEntry = state.treeCache.get(cwd);
  if (!treeEntry) {
    inspectorContentEl.innerHTML = `<div class="pane-empty">Loading workspace files...</div>`;
    refreshFileTree();
    return;
  }

  const split = document.createElement("div");
  split.className = "pane-split";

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

  const rail = document.createElement("div");
  rail.className = "pane-rail";
  rail.appendChild(buildTreeNodes(treeEntry.nodes, cwd, sid, onSelectFile));

  const main = document.createElement("div");
  main.className = "pane-main";

  const narrowCollapse = document.createElement("details");
  narrowCollapse.className = "pane-tree-collapse";
  const narrowSum = document.createElement("summary");
  const nPath = document.createElement("span");
  nPath.className = "truncate";
  nPath.textContent = state.activeFilePath || "Select file";
  const nTag = document.createElement("span");
  nTag.className = "muted";
  nTag.textContent = "Tree ▾";
  narrowSum.append(nPath, nTag);
  const narrowBody = document.createElement("div");
  narrowBody.className = "pane-tree-body";
  narrowBody.appendChild(buildTreeNodes(treeEntry.nodes, cwd, sid, onSelectFile));
  narrowCollapse.append(narrowSum, narrowBody);

  const fileData = state.activeFilePath
    ? state.fileContentCache.get(`${sid}:${cwd}:${state.activeFilePath}`)
    : null;

  const subbar = document.createElement("div");
  subbar.className = "pane-subbar";
  const left = document.createElement("div");
  left.className = "pane-subbar-left";
  const pathSpan = document.createElement("span");
  pathSpan.className = "truncate";
  pathSpan.textContent = state.activeFilePath || "No file selected";
  left.appendChild(pathSpan);

  const right = document.createElement("div");
  right.className = "pane-subbar-right";
  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "inspector-action-btn";
  refreshBtn.textContent = "Refresh";
  refreshBtn.addEventListener("click", () => refreshFileTree({ force: true }));
  right.appendChild(refreshBtn);

  if (fileData?.kind === "markdown" && !fileData.binary) {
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
  } else if (fileData.binary) {
    scroll.innerHTML = `<div class="pane-empty">Binary file (${fileData.size} bytes) — inline preview unavailable.</div>`;
  } else if (fileData.kind === "markdown" && state.fileViewMode === "preview") {
    const doc = document.createElement("article");
    doc.className = "artifact-doc";
    doc.appendChild(renderMarkdownToFragment(fileData.content));
    scroll.appendChild(doc);
  } else {
    scroll.appendChild(buildCodeLinesTable(fileData.content, state.fileHighlightRange));
  }

  main.append(narrowCollapse, subbar, scroll);
  split.append(rail, main);
  inspectorContentEl.replaceChildren(split);
}

// 4. Live PTY Terminal Pane (safe ANSI SGR parser -> DOM textContent)
function sanitizeTerminalRawText(chunk) {
  return String(chunk || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "") // Strip OSC titles
    .replace(/\x1b\[[0-9;?]*[A-LN-Za-ln-z]/g, ""); // Strip cursor movement etc. keep 'm'
}

function appendAnsiFragment(container, text) {
  const clean = sanitizeTerminalRawText(text);
  const sgrRe = /\x1b\[([0-9;]*)m/g;
  let activeClasses = [];
  let lastIdx = 0;
  let m;

  const pushSegment = (segment) => {
    if (!segment) return;
    if (!activeClasses.length) {
      container.appendChild(document.createTextNode(segment));
    } else {
      const span = document.createElement("span");
      span.className = activeClasses.join(" ");
      span.textContent = segment;
      container.appendChild(span);
    }
  };

  while ((m = sgrRe.exec(clean)) !== null) {
    if (m.index > lastIdx) {
      pushSegment(clean.slice(lastIdx, m.index));
    }
    const codes = m[1] ? m[1].split(";").map(Number) : [0];
    for (const c of codes) {
      if (c === 0) activeClasses = [];
      else if (c === 1 && !activeClasses.includes("ansi-bold")) activeClasses.push("ansi-bold");
      else if (c === 2 && !activeClasses.includes("ansi-dim")) activeClasses.push("ansi-dim");
      else if (ANSI_FG_CLASSES[c]) {
        activeClasses = activeClasses.filter((cls) => cls === "ansi-bold");
        activeClasses.push(ANSI_FG_CLASSES[c]);
      }
    }
    lastIdx = sgrRe.lastIndex;
  }
  if (lastIdx < clean.length) {
    pushSegment(clean.slice(lastIdx));
  }
}

function ensureTerminalSession(cwd) {
  const key = cwd || getActiveCwd();
  let term = state.terminalsByCwd.get(key);
  if (term && term.ws && term.ws.readyState <= WebSocket.OPEN) {
    return term;
  }
  if (!term) {
    term = {
      cwd: key,
      ws: null,
      buffer: "",
      exited: false,
      exitCode: null,
      history: [],
      histIdx: 0,
      outputEl: null,
    };
    state.terminalsByCwd.set(key, term);
  }

  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${window.location.host}/ws/terminal?cwd=${encodeURIComponent(key)}&cols=100&rows=30`);
  term.ws = ws;

  ws.addEventListener("message", (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === "ready") {
      term.buffer = msg.scrollback || "";
      term.exited = Boolean(msg.exited);
      term.exitCode = msg.exitCode ?? null;
      if (state.activeInspectorTab === "terminal" && getActiveCwd() === key) {
        renderTerminalPane();
      }
    } else if (msg.type === "output") {
      term.buffer += msg.data || "";
      if (term.buffer.length > 64 * 1024) {
        term.buffer = term.buffer.slice(-64 * 1024);
      }
      if (term.outputEl && term.outputEl.isConnected) {
        appendAnsiFragment(term.outputEl, msg.data || "");
        term.outputEl.scrollTop = term.outputEl.scrollHeight;
      }
    } else if (msg.type === "exit") {
      term.exited = true;
      term.exitCode = msg.code ?? 0;
      if (term.outputEl && term.outputEl.isConnected) {
        const line = document.createElement("div");
        line.className = "term-err";
        line.textContent = `\n[Process exited with code ${term.exitCode}]`;
        term.outputEl.appendChild(line);
        term.outputEl.scrollTop = term.outputEl.scrollHeight;
      }
    }
  });

  ws.addEventListener("close", () => {
    if (term.ws === ws) term.ws = null;
  });

  return term;
}

function renderTerminalPane() {
  const cwd = getActiveCwd();
  const term = ensureTerminalSession(cwd);

  const pane = document.createElement("div");
  pane.className = "term-pane";

  const subbar = document.createElement("div");
  subbar.className = "pane-subbar";
  const label = document.createElement("span");
  label.className = "truncate";
  label.textContent = `pty · ${contractPath(cwd)}`;

  const actions = document.createElement("div");
  actions.className = "term-actions";

  const sigBtn = document.createElement("button");
  sigBtn.type = "button";
  sigBtn.className = "inspector-action-btn";
  sigBtn.textContent = "Ctrl+C";
  sigBtn.addEventListener("click", () => {
    if (term.ws?.readyState === WebSocket.OPEN) {
      term.ws.send(JSON.stringify({ type: "signal", sig: "SIGINT" }));
    }
  });

  const restartBtn = document.createElement("button");
  restartBtn.type = "button";
  restartBtn.className = "inspector-action-btn";
  restartBtn.textContent = "Restart";
  restartBtn.addEventListener("click", () => {
    term.buffer = "";
    if (term.ws?.readyState === WebSocket.OPEN) {
      term.ws.send(JSON.stringify({ type: "restart" }));
    } else {
      ensureTerminalSession(cwd);
    }
  });

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "inspector-action-btn";
  clearBtn.textContent = "Clear";
  clearBtn.addEventListener("click", () => {
    term.buffer = "";
    if (term.ws?.readyState === WebSocket.OPEN) {
      term.ws.send(JSON.stringify({ type: "clear" }));
    }
    if (term.outputEl) term.outputEl.replaceChildren();
  });

  actions.append(sigBtn, restartBtn, clearBtn);
  subbar.append(label, actions);

  const output = document.createElement("div");
  output.className = "term-output";
  appendAnsiFragment(output, term.buffer);
  term.outputEl = output;

  const form = document.createElement("form");
  form.className = "term-input-row";
  const prefix = document.createElement("span");
  prefix.className = "term-prompt";
  prefix.textContent = "$";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "term-input";
  input.placeholder = "Type shell command and press Enter...";
  input.setAttribute("aria-label", "Terminal command input");

  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp" && term.history.length) {
      e.preventDefault();
      term.histIdx = Math.max(0, term.histIdx - 1);
      input.value = term.history[term.histIdx] || "";
    } else if (e.key === "ArrowDown" && term.history.length) {
      e.preventDefault();
      term.histIdx = Math.min(term.history.length, term.histIdx + 1);
      input.value = term.history[term.histIdx] || "";
    } else if (e.key === "c" && e.ctrlKey && !input.value) {
      e.preventDefault();
      if (term.ws?.readyState === WebSocket.OPEN) {
        term.ws.send(JSON.stringify({ type: "signal", sig: "SIGINT" }));
      }
    }
  });

  form.append(prefix, input);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const cmd = input.value;
    input.value = "";
    if (cmd.trim()) {
      term.history.push(cmd);
      term.histIdx = term.history.length;
    }
    const activeTerm = ensureTerminalSession(cwd);
    if (activeTerm.ws?.readyState === WebSocket.OPEN) {
      activeTerm.ws.send(JSON.stringify({ type: "input", data: `${cmd}\r` }));
    } else {
      showToast("Terminal reconnecting...");
    }
  });

  pane.append(subbar, output, form);
  inspectorContentEl.replaceChildren(pane);
  output.scrollTop = output.scrollHeight;
}

// 5. Live Localhost Reverse-Proxy Browser Pane
function resolveProxySrc(rawUrl) {
  const input = String(rawUrl || "").trim();
  if (/^:\d+/.test(input)) {
    const rest = input.slice(1);
    const slash = rest.indexOf("/");
    const port = slash === -1 ? rest : rest.slice(0, slash);
    const tail = slash === -1 ? "/" : rest.slice(slash);
    return `/api/proxy/${port}${tail}`;
  }
  try {
    const u = new URL(input);
    if (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "::1") {
      const port = u.port || (u.protocol === "https:" ? "443" : "80");
      return `/api/proxy/${port}${u.pathname || "/"}${u.search || ""}`;
    }
  } catch {
    // Fall through
  }
  return null;
}

async function refreshListeners() {
  try {
    const res = await apiFetch("/api/browser/listeners");
    state.listeners = Array.isArray(res.listeners) ? res.listeners : [];
    if (state.listeners.length && !state.listeners.some((l) => l.url === state.browserUrl)) {
      if (!state.browserUrl) state.browserUrl = state.listeners[0].url;
    }
  } catch {
    state.listeners = [];
  }
  if (state.activeInspectorTab === "browser") renderBrowserPane();
}

function logBrowserEvent(text) {
  const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  state.browserLogs.push(`[${stamp}] ${text}`);
  if (state.browserLogs.length > 50) state.browserLogs.shift();
}

function renderBrowserPane() {
  const pane = document.createElement("div");
  pane.className = "browser-pane";

  const bar = document.createElement("div");
  bar.className = "browser-bar";

  const reloadBtn = document.createElement("button");
  reloadBtn.type = "button";
  reloadBtn.className = "inspector-action-btn";
  reloadBtn.textContent = "↻";
  reloadBtn.setAttribute("aria-label", "Reload preview");

  const urlInput = document.createElement("input");
  urlInput.type = "text";
  urlInput.className = "browser-url";
  urlInput.value = state.browserUrl;
  urlInput.placeholder = "http://127.0.0.1:5001 or :3000";
  urlInput.setAttribute("aria-label", "Preview URL");
  urlInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      state.browserUrl = urlInput.value.trim() || "http://127.0.0.1:5001";
      logBrowserEvent(`Navigate -> ${state.browserUrl}`);
      renderBrowserPane();
    }
  });

  const presetSel = document.createElement("select");
  presetSel.className = "pane-select";
  presetSel.style.display = "inline-block";
  presetSel.setAttribute("aria-label", "Active local listeners");
  if (!state.listeners.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No listeners";
    presetSel.appendChild(opt);
  } else {
    for (const l of state.listeners) {
      const opt = document.createElement("option");
      opt.value = l.url;
      opt.textContent = l.label;
      opt.selected = l.url === state.browserUrl;
      presetSel.appendChild(opt);
    }
  }
  presetSel.addEventListener("change", () => {
    if (!presetSel.value) return;
    state.browserUrl = presetSel.value;
    logBrowserEvent(`Select listener -> ${state.browserUrl}`);
    renderBrowserPane();
  });

  const vpBtn = document.createElement("button");
  vpBtn.type = "button";
  vpBtn.className = "inspector-action-btn";
  vpBtn.textContent = state.browserMobile ? "Mobile" : "Desktop";
  vpBtn.addEventListener("click", () => {
    state.browserMobile = !state.browserMobile;
    renderBrowserPane();
  });

  bar.append(reloadBtn, urlInput, presetSel, vpBtn);

  const viewport = document.createElement("div");
  viewport.className = `browser-viewport ${state.browserMobile ? "is-mobile" : ""}`;
  const frame = document.createElement("div");
  frame.className = "browser-frame";

  const proxySrc = resolveProxySrc(state.browserUrl);
  if (!proxySrc) {
    const errDiv = document.createElement("div");
    errDiv.className = "pane-empty";
    errDiv.textContent = "Only loopback URLs (http://127.0.0.1:<port> or :<port>) can be previewed through AgyRemote's local proxy.";
    frame.appendChild(errDiv);
  } else {
    const iframe = document.createElement("iframe");
    iframe.className = "browser-iframe";
    iframe.title = "Localhost preview";
    iframe.src = proxySrc;
    iframe.addEventListener("load", () => {
      logBrowserEvent(`Loaded ${proxySrc}`);
      if (state.browserConsoleOpen && consoleLogsEl) {
        consoleLogsEl.textContent = state.browserLogs.join("\n") || "Ready";
      }
    });
    reloadBtn.addEventListener("click", () => {
      refreshListeners();
      iframe.src = proxySrc;
    });
    frame.appendChild(iframe);
  }
  if (!proxySrc) {
    reloadBtn.addEventListener("click", () => refreshListeners());
  }

  viewport.appendChild(frame);

  const consoleWrap = document.createElement("div");
  consoleWrap.className = "browser-console";
  const cBar = document.createElement("div");
  cBar.className = "browser-console-bar";
  const cMeta = document.createElement("span");
  cMeta.className = "tabular";
  cMeta.textContent = `Proxy log · ${state.browserLogs.length} events · ${state.listeners.length} active ports`;
  const cToggle = document.createElement("button");
  cToggle.type = "button";
  cToggle.className = "inspector-action-btn";
  cToggle.textContent = state.browserConsoleOpen ? "Hide" : "Show";
  cToggle.addEventListener("click", () => {
    state.browserConsoleOpen = !state.browserConsoleOpen;
    renderBrowserPane();
  });
  cBar.append(cMeta, cToggle);
  consoleWrap.appendChild(cBar);

  let consoleLogsEl = null;
  if (state.browserConsoleOpen) {
    consoleLogsEl = document.createElement("div");
    consoleLogsEl.className = "browser-console-logs";
    consoleLogsEl.textContent = state.browserLogs.join("\n") || "Waiting for proxy navigation...";
    consoleWrap.appendChild(consoleLogsEl);
  }

  pane.append(bar, viewport, consoleWrap);
  inspectorContentEl.replaceChildren(pane);
}

function renderWorkspacePanel() {
  document.querySelectorAll(".inspector-tab[data-inspector-tab]").forEach((btn) => {
    const selected = btn.dataset.inspectorTab === state.activeInspectorTab;
    btn.setAttribute("aria-selected", String(selected));
    if (selected && typeof btn.scrollIntoView === "function") {
      btn.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  });

  if (!inspectorContentEl) return;
  if (state.activeInspectorTab === "environment") {
    renderEnvironmentPane();
    refreshEnvironment();
  } else if (state.activeInspectorTab === "changes") {
    renderChangesPane();
    refreshChanges();
  } else if (state.activeInspectorTab === "terminal") {
    renderTerminalPane();
  } else if (state.activeInspectorTab === "files") {
    renderFilesPane();
    refreshFileTree();
  } else {
    renderBrowserPane();
    refreshListeners();
  }
}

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
    document.body.classList.contains("inspector-collapsed") || state.inSettings;
  if (!animate || prefersReducedMotion() || inspectorHidden) {
    renderWorkspacePanel();
    return;
  }

  if (supportsTypedViewTransition) {
    const vt = document.startViewTransition({
      update: () => renderWorkspacePanel(),
      types: [dir],
    });
    vt?.finished?.catch?.(() => {});
    return;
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
    switchInspectorTab(btn.dataset.inspectorTab);
  });
});

// Draggable Right Sidebar Resizer
const INSPECTOR_MIN = 300;
const INSPECTOR_DEFAULT = 460;
const INSPECTOR_STORAGE_KEY = "agyremote_inspector_width";

function clampInspectorWidth(px) {
  const sidebarOpen = !document.body.classList.contains("sidebar-collapsed") && window.innerWidth > 780;
  const sidebarW = sidebarOpen ? 264 : 0;
  const maxW = Math.max(INSPECTOR_MIN, Math.min(880, window.innerWidth - sidebarW - 300));
  return Math.round(Math.max(INSPECTOR_MIN, Math.min(px, maxW)));
}

function applyInspectorWidth(px, persist = false) {
  const clamped = clampInspectorWidth(px);
  document.documentElement.style.setProperty("--inspector-width", `${clamped}px`);
  if (persist) {
    try {
      localStorage.setItem(INSPECTOR_STORAGE_KEY, String(clamped));
    } catch {}
  }
  return clamped;
}

function setupInspectorResize() {
  const resizer = document.getElementById("inspector-resizer");
  if (!resizer) return;

  let savedWidth = INSPECTOR_DEFAULT;
  try {
    const raw = Number(localStorage.getItem(INSPECTOR_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= INSPECTOR_MIN) savedWidth = raw;
  } catch {}
  applyInspectorWidth(savedWidth, false);

  let activePointerId = null;
  let lastWidth = savedWidth;

  resizer.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    activePointerId = e.pointerId;
    resizer.setPointerCapture(e.pointerId);
    document.body.classList.add("is-resizing");
    lastWidth = applyInspectorWidth(window.innerWidth - e.clientX, false);
  });

  resizer.addEventListener("pointermove", (e) => {
    if (activePointerId !== e.pointerId) return;
    lastWidth = applyInspectorWidth(window.innerWidth - e.clientX, false);
  });

  const finishResize = (e) => {
    if (activePointerId !== e.pointerId) return;
    activePointerId = null;
    if (resizer.hasPointerCapture(e.pointerId)) {
      resizer.releasePointerCapture(e.pointerId);
    }
    document.body.classList.remove("is-resizing");
    applyInspectorWidth(lastWidth, true);
  };

  resizer.addEventListener("pointerup", finishResize);
  resizer.addEventListener("pointercancel", finishResize);

  resizer.addEventListener("dblclick", () => {
    lastWidth = applyInspectorWidth(INSPECTOR_DEFAULT, true);
    showToast(`Workspace panel reset to ${INSPECTOR_DEFAULT}px`);
  });

  resizer.addEventListener("keydown", (e) => {
    const current =
      Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--inspector-width"), 10) ||
      INSPECTOR_DEFAULT;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      lastWidth = applyInspectorWidth(current + 24, true);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      lastWidth = applyInspectorWidth(current - 24, true);
    } else if (e.key === "Home") {
      e.preventDefault();
      lastWidth = applyInspectorWidth(INSPECTOR_DEFAULT, true);
    }
  });

  window.addEventListener("resize", () => {
    const current =
      Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--inspector-width"), 10) ||
      INSPECTOR_DEFAULT;
    applyInspectorWidth(current, false);
  });
}

// Attachments & Dialogs
function renderAttachmentChips() {
  const hasAny = state.attachments.length > 0 || state.pendingExtraDirs.length > 0;
  if (!hasAny) {
    attachmentChipsEl.hidden = true;
    attachmentChipsEl.replaceChildren();
    return;
  }
  attachmentChipsEl.hidden = false;
  const frag = document.createDocumentFragment();

  for (const att of state.attachments) {
    const chip = document.createElement("span");
    chip.className = "chip";
    if (att.name) chip.title = att.name;
    if (att.kind === "image" && att.previewUrl) {
      const thumb = document.createElement("img");
      thumb.className = "chip-thumb";
      thumb.src = att.previewUrl;
      thumb.alt = "";
      chip.appendChild(thumb);
    }
    const name = document.createElement("span");
    name.textContent = att.name;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "chip-remove";
    rm.setAttribute("aria-label", `Remove ${att.name}`);
    rm.textContent = "×";
    rm.addEventListener("click", () => {
      state.attachments = state.attachments.filter((x) => x !== att);
      renderAttachmentChips();
    });
    chip.append(name, rm);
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
}

function extractImageFilesFromDataTransfer(dt) {
  const files = [];
  if (!dt) return files;
  if (dt.items?.length) {
    for (const item of dt.items) {
      if (item.kind === "file" && item.type?.startsWith("image/")) {
        const f = item.getAsFile?.();
        if (f) files.push(f);
      }
    }
  }
  if (!files.length && dt.files?.length) {
    for (const f of dt.files) {
      if (f?.type?.startsWith("image/")) files.push(f);
    }
  }
  return files;
}

function nextAttachedImageName(file) {
  const rawName = String(file?.name || "").trim();
  const extMap = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
  };
  const ext = extMap[file?.type] || "png";
  const hasDup = rawName && state.attachments.some((a) => a.name === rawName);
  if (!rawName || (rawName === "image.png" && hasDup)) {
    let idx = 1;
    while (state.attachments.some((a) => a.name === `pasted-image-${idx}.${ext}`)) {
      idx += 1;
    }
    return `pasted-image-${idx}.${ext}`;
  }
  return rawName;
}

function attachImageFile(file) {
  if (!file) return;
  if (file.size > 6 * 1024 * 1024) {
    showToast("Image must be under 6 MB");
    return;
  }
  const attName = nextAttachedImageName(file);
  const reader = new FileReader();
  reader.onload = () => {
    const result = String(reader.result || "");
    const comma = result.indexOf(",");
    const base64 = comma >= 0 ? result.slice(comma + 1) : result;
    state.attachments.push({
      kind: "image",
      name: attName,
      mimeType: file.type || "image/png",
      data: base64,
      previewUrl: result,
    });
    renderAttachmentChips();
  };
  reader.readAsDataURL(file);
}

attachImageInputEl?.addEventListener("change", () => {
  const files = [...(attachImageInputEl.files || [])];
  attachImageInputEl.value = "";
  for (const file of files) {
    attachImageFile(file);
  }
});

async function openFilePickerDialog() {
  const dlg = document.getElementById("file-picker-dialog");
  const searchEl = document.getElementById("file-picker-search");
  const listEl = document.getElementById("file-picker-list");
  if (!dlg || !listEl) return;

  const cwd = getActiveCwd();
  const sid = state.activeChatId || "";
  if (!state.treeCache.has(cwd)) {
    await refreshFileTree();
  }
  const flatFiles = [];
  const collect = (nodes) => {
    for (const n of nodes || []) {
      if (n.type === "file") flatFiles.push(n);
      else if (n.type === "folder" && Array.isArray(n.children)) collect(n.children);
    }
  };
  collect(state.treeCache.get(cwd)?.nodes || []);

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
          state.attachments.push({
            kind: "file",
            name: f.path,
            path: `${cwd}/${f.path}`.replace(/\/+/g, "/"),
            mimeType: "text/plain",
            text: data.content || "",
          });
          renderAttachmentChips();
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
      div.textContent = "No matching files loaded in workspace tree";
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

document.querySelectorAll("[data-dialog-close]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.getElementById(btn.dataset.dialogClose)?.close();
  });
});

// Slash commands & Prompt Send / Cancel
function getAvailableSlashCommands() {
  return state.activeSession?.availableCommands?.length
    ? state.activeSession.availableCommands
    : FALLBACK_SLASH_COMMANDS;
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

    if (trimmed.startsWith("```")) {
      const singleLineMatch = /^```(.+)```\s*$/.exec(trimmed);
      if (singleLineMatch && !singleLineMatch[1].includes("```")) {
        frag.appendChild(buildComposerCodeBlockEl(singleLineMatch[1].trim(), ""));
        i += 1;
        continue;
      }
      const lang = trimmed.slice(3).trim();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      frag.appendChild(buildComposerCodeBlockEl(codeLines.join("\n"), lang));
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
}

function getComposerSelectionRange() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!promptInputEl.contains(range.commonAncestorContainer)) return null;
  return { sel, range };
}

function setComposerCaret(node, offset) {
  const sel = window.getSelection();
  if (!sel) return;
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
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let lastText = null;
  let cur;
  while ((cur = walker.nextNode())) {
    lastText = cur;
  }
  if (lastText) {
    setComposerCaret(lastText, lastText.data.length);
  } else {
    setComposerCaret(el, el.childNodes.length);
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

function clearComposer() {
  promptInputEl.replaceChildren();
  syncComposerEmptyState();
  slashMenuEl.hidden = true;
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
}

function updateSlashMenu() {
  const tok = getActiveSlashToken();
  if (!tok) {
    activeSlashToken = null;
    slashMenuEl.hidden = true;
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
}

async function sendPromptText(textOverride = null) {
  const text = textOverride !== null ? textOverride : getComposerMarkdown().trim();
  const attachments = textOverride !== null ? [] : [...state.attachments];
  if (!text && !attachments.length) return;

  if (!state.activeSession) {
    await createAndOpenNewChat();
  }
  const sess = state.activeSession;
  if (!sess) return;
  const attached = await ensureSessionAttached(sess);
  if (!attached || sess.busy) return;

  if (textOverride === null) {
    clearComposer();
    state.attachments = [];
    renderAttachmentChips();
  }

  const cleanAttachments = attachments.map((att) => {
    if (!att || typeof att !== "object") return att;
    const copy = { ...att };
    delete copy.previewUrl;
    return copy;
  });

  try {
    await apiFetch(`/api/sessions/${encodeURIComponent(sess.sessionId)}/prompt`, {
      method: "POST",
      body: { text, attachments: cleanAttachments },
    });
  } catch (err) {
    showToast(err.message);
  }
}

async function handleSendOrCancelClick() {
  const sess = state.activeSession;
  if (sess?.busy) {
    try {
      await apiFetch(`/api/sessions/${encodeURIComponent(sess.sessionId)}/cancel`, { method: "POST" });
      showToast("Cancellation requested");
    } catch (err) {
      showToast(err.message);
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
  return hit && promptInputEl.contains(hit) && hit !== promptInputEl ? hit : null;
}

function composerContainsNode(root, target) {
  if (!root || !target) return false;
  if (root === target) return true;
  if (typeof root.contains === "function") return root.contains(target);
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

function getCurrentTopLineInfo(range) {
  if (!range?.collapsed) return null;
  if (
    closestInsideComposer(range.startContainer, "pre, code.composer-inline-code, li")
  ) {
    return null;
  }

  let directChild = range.startContainer;
  while (directChild && directChild !== promptInputEl && directChild.parentNode !== promptInputEl) {
    directChild = directChild.parentNode;
  }

  // Case A: Caret inside direct <div> or <p> line
  if (directChild && directChild !== promptInputEl && (directChild.tagName === "DIV" || directChild.tagName === "P")) {
    const r = document.createRange();
    r.setStart(directChild, 0);
    r.setEnd(range.startContainer, range.startOffset);
    const hasInlineCodeBefore = Array.from(r.cloneContents().querySelectorAll?.("code") || []).length > 0;
    if (hasInlineCodeBefore) return null;
    return {
      mode: "block",
      blockEl: directChild,
      textBeforeCaret: r.toString().replace(/\u200B/g, ""),
      convertToElement: (targetEl, contentTargetEl = targetEl) => {
        const afterR = document.createRange();
        afterR.setStart(range.startContainer, range.startOffset);
        afterR.setEnd(directChild, directChild.childNodes.length);
        const tailFrag = afterR.extractContents();
        contentTargetEl.appendChild(tailFrag);
        ensureComposerBlockNotEmpty(contentTargetEl);
        directChild.replaceWith(targetEl);
      },
    };
  }

  // Case B: Direct inline children under #prompt-input
  const children = Array.from(promptInputEl.childNodes);
  if (!children.length) return null;

  const isInlineTop = (n) =>
    n && (n.nodeType === 3 || (n.nodeType === 1 && n.tagName !== "BR" && n.tagName !== "DIV" && n.tagName !== "P" && n.tagName !== "UL" && n.tagName !== "OL" && n.tagName !== "PRE"));

  let curIdx = -1;
  if (range.startContainer === promptInputEl) {
    curIdx = Math.min(range.startOffset, children.length - 1);
  } else if (directChild && directChild.parentNode === promptInputEl) {
    curIdx = children.indexOf(directChild);
  }
  if (curIdx < 0 || !isInlineTop(children[curIdx])) return null;

  let startIdx = curIdx;
  while (startIdx > 0 && isInlineTop(children[startIdx - 1])) startIdx -= 1;
  let endIdx = curIdx;
  while (endIdx + 1 < children.length && isInlineTop(children[endIdx + 1])) endIdx += 1;

  const r = document.createRange();
  r.setStartBefore(children[startIdx]);
  r.setEnd(range.startContainer, range.startOffset);
  const hasInlineCodeBefore = Array.from(r.cloneContents().querySelectorAll?.("code") || []).length > 0;
  if (hasInlineCodeBefore) return null;

  return {
    mode: "inline",
    startNode: children[startIdx],
    endNode: children[endIdx],
    textBeforeCaret: r.toString().replace(/\u200B/g, ""),
    convertToElement: (targetEl, contentTargetEl = targetEl) => {
      const afterR = document.createRange();
      afterR.setStart(range.startContainer, range.startOffset);
      afterR.setEndAfter(children[endIdx]);
      const tailFrag = afterR.extractContents();
      contentTargetEl.appendChild(tailFrag);

      const lineRange = document.createRange();
      lineRange.setStartBefore(children[startIdx]);
      lineRange.setEndAfter(children[endIdx]);
      const trailingNode = children[endIdx].nextSibling;
      if (trailingNode?.nodeType === 1 && trailingNode.tagName === "BR") {
        lineRange.setEndAfter(trailingNode);
      }
      lineRange.deleteContents();
      lineRange.insertNode(targetEl);
      ensureComposerBlockNotEmpty(contentTargetEl);
    },
  };
}

function insertListFromLineInfo(lineInfo, listTag, startNum = 1) {
  const li = document.createElement("li");
  const prevEl =
    lineInfo.mode === "block"
      ? lineInfo.blockEl.previousElementSibling
      : lineInfo.startNode.previousElementSibling;
  const nextEl =
    lineInfo.mode === "block"
      ? lineInfo.blockEl.nextElementSibling
      : lineInfo.endNode.nextElementSibling;
  const canMergePrev =
    prevEl &&
    prevEl.tagName === listTag.toUpperCase() &&
    (lineInfo.mode === "block" || lineInfo.startNode.previousSibling === prevEl);

  if (canMergePrev) {
    const afterR = document.createRange();
    if (lineInfo.mode === "block") {
      lineInfo.convertToElement(li, li);
    } else {
      lineInfo.convertToElement(li, li);
    }
    void afterR;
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
    if (/^[-*+][ \u00A0]$/.test(prefix)) {
      insertListFromLineInfo(lineInfo, "ul", 1);
      syncComposerEmptyState();
      updateSlashMenu();
      return;
    }
    const olM = /^(\d+)\.[ \u00A0]$/.exec(prefix);
    if (olM) {
      insertListFromLineInfo(lineInfo, "ol", Number(olM[1]) || 1);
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

promptInputEl.addEventListener("input", (e) => {
  sanitizeComposerDom({ fromDelete: Boolean(e?.inputType?.startsWith("delete")) });
  tryApplyComposerInputRules(e);
  if (!e?.isComposing) {
    syncComposerSlashHighlights();
  }
  syncComposerEmptyState();
  updateSlashMenu();
});

promptInputEl.addEventListener("keyup", (e) => {
  if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
    updateSlashMenu();
  }
});

promptInputEl.addEventListener("click", () => {
  updateSlashMenu();
});

promptInputEl.addEventListener("blur", (e) => {
  const nextFocus = e.relatedTarget;
  if (nextFocus && slashMenuEl.contains(nextFocus)) return;
  slashMenuEl.hidden = true;
});

promptInputEl.addEventListener("paste", (e) => {
  const imageFiles = extractImageFilesFromDataTransfer(e.clipboardData);
  if (imageFiles.length > 0) {
    e.preventDefault();
    for (const file of imageFiles) {
      attachImageFile(file);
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
  const imageFiles = extractImageFilesFromDataTransfer(e.dataTransfer);
  if (!imageFiles.length) return;
  e.preventDefault();
  for (const file of imageFiles) {
    attachImageFile(file);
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

  // Cmd/Ctrl + Enter always sends
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    handleSendOrCancelClick();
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

    if (!e.shiftKey && state.settings.enterToSend) {
      e.preventDefault();
      handleSendOrCancelClick();
    }
  }
});

btnSendEl.addEventListener("click", handleSendOrCancelClick);

// Live Session Lifecycle & WebSocket Subscription
let acpWs = null;
let acpReconnectTimer = null;

function subscribeWsToActive() {
  if (acpWs?.readyState === WebSocket.OPEN) {
    acpWs.send(
      JSON.stringify({
        type: "subscribe",
        sessionId: state.activeChatId,
        cwd: getActiveCwd(),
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

function mergeDiskPageIntoSession(sess, page) {
  if (!sess || !page || sess.busy) return { assistantUpdated: false };
  const incoming = Array.isArray(page.messages) ? page.messages : [];
  let assistantUpdated = false;
  if (incoming.length) {
    const byId = new Map();
    sess.messages.forEach((m, idx) => byId.set(m.id, idx));
    for (const m of incoming) {
      const hitIdx = byId.get(m.id);
      if (hitIdx !== undefined) {
        const prev = sess.messages[hitIdx];
        if (m.role === "assistant") {
          const prevBlocks = prev?.blocks || [];
          const nextBlocks = m.blocks || [];
          if (
            prevBlocks.length !== nextBlocks.length ||
            (nextBlocks.length > 0 &&
              nextBlocks[nextBlocks.length - 1]?.markdown !== prevBlocks[prevBlocks.length - 1]?.markdown)
          ) {
            assistantUpdated = true;
          }
        }
        sess.messages[hitIdx] = m;
      } else {
        if (m.role === "assistant") assistantUpdated = true;
        byId.set(m.id, sess.messages.length);
        sess.messages.push(m);
      }
    }
  }
  if (page.liveChecklist !== undefined) sess.liveChecklist = page.liveChecklist;
  if (page.usage !== undefined && page.usage !== null) sess.usage = page.usage;
  if (page.lastModelId) sess.lastModelId = page.lastModelId;
  if (page.modelState && typeof page.modelState === "object") sess.modelState = page.modelState;
  return { assistantUpdated };
}

let acpReconnectAttempts = 0;

function connectAcpWebSocket() {
  if (acpWs && acpWs.readyState <= WebSocket.OPEN) return;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const sidParam = state.activeChatId
    ? `?sessionId=${encodeURIComponent(state.activeChatId)}&cwd=${encodeURIComponent(getActiveCwd())}`
    : "";
  const ws = new WebSocket(`${proto}//${window.location.host}/ws/acp${sidParam}`);
  acpWs = ws;

  ws.addEventListener("open", () => {
    acpReconnectAttempts = 0;
    subscribeWsToActive();
  });

  ws.addEventListener("message", (ev) => {
    let evt;
    try {
      evt = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (evt.type === "acp_status") {
      state.acpStatus = evt.status;
      renderAcpStatus();
      return;
    }

    const cachedSess = evt.sessionId ? state.loadedCache.get(evt.sessionId) : null;

    if (evt.type === "disk_update") {
      if (cachedSess && !cachedSess.busy && evt.page) {
        const mergeRes = mergeDiskPageIntoSession(cachedSess, evt.page);
        if (mergeRes.assistantUpdated) scheduleDiskQuotaSync();
        const listItem = state.sessions.find((s) => s.sessionId === evt.sessionId);
        if (listItem) listItem.updatedAt = new Date().toISOString();
        if (evt.sessionId === state.activeChatId && state.activeSession) {
          state.activeSession = cachedSess;
          renderDockedChecklist();
          syncComposerControls();
          renderMessages({ preserveScroll: true });
          renderChatList();
          if (state.activeInspectorTab === "environment") refreshEnvironment({ force: true });
          if (state.activeInspectorTab === "changes") scheduleChangesRefresh();
        } else {
          renderChatList();
        }
      }
      return;
    }

    if (evt.type === "session_detached") {
      if (cachedSess) {
        cachedSess.acpAttached = false;
        cachedSess.busy = false;
        cachedSess.pendingPermissions = [];
      }
      if (evt.sessionId === state.activeChatId) {
        renderAcpStatus();
      }
      return;
    }

    if (cachedSess) {
      if (typeof evt.busy === "boolean") cachedSess.busy = evt.busy;
      if (evt.liveChecklist !== undefined && evt.liveChecklist !== null) {
        cachedSess.liveChecklist = evt.liveChecklist;
      }
      if (evt.usage !== undefined && evt.usage !== null) cachedSess.usage = evt.usage;
      if (typeof evt.title === "string" && evt.title.trim()) cachedSess.title = evt.title.trim();
      if (Array.isArray(evt.configOptions)) cachedSess.configOptions = evt.configOptions;
      if (evt.modelState && typeof evt.modelState === "object") cachedSess.modelState = evt.modelState;
      if (typeof evt.awaitingProceed === "boolean") cachedSess.awaitingProceed = evt.awaitingProceed;
      if (Array.isArray(evt.availableCommands)) cachedSess.availableCommands = evt.availableCommands;
      if (evt.models?.availableModels?.length) {
        cachedSess.models = evt.models;
        state.knownAvailableModels = evt.models.availableModels;
      }

      if (evt.tailMessage) {
        const idx = cachedSess.messages.findIndex((m) => m.id === evt.tailMessage.id);
        if (idx >= 0) {
          cachedSess.messages[idx] = evt.tailMessage;
        } else {
          cachedSess.messages.push(evt.tailMessage);
          if (typeof evt.messageCount === "number") {
            cachedSess.totalMessages = evt.messageCount;
          }
        }
      }

      const listItem = state.sessions.find((s) => s.sessionId === evt.sessionId);
      if (listItem) {
        if (cachedSess.title) listItem.title = cachedSess.title;
        listItem.updatedAt = new Date().toISOString();
      }
    }

    if (evt.type === "config_updated" && evt.sessionId === state.activeChatId) {
      syncComposerControls();
      return;
    }

    if (evt.sessionId === state.activeChatId && state.activeSession) {
      if (evt.type === "session_update" || evt.type === "turn_done" || evt.type === "turn_error" || evt.type === "turn_cancelling") {
        if (evt.type === "session_update" && evt.updateKind === "commands_list") {
          syncComposerSlashHighlights();
          if (!slashMenuEl.hidden) updateSlashMenu();
          return;
        }
        if (evt.type === "session_update" && evt.updateKind === "usage") {
          if (state.activeInspectorTab === "environment") renderEnvironmentPane();
          return;
        }
        scheduleTailPatch();
        renderDockedChecklist();
        syncSendButtonState();
        if (evt.type === "turn_done" || evt.type === "turn_error" || evt.updateKind === "user_message") {
          syncComposerControls();
          renderChatList();
        }
      }
    } else if (evt.type === "turn_done" || evt.type === "turn_error" || evt.updateKind === "user_message") {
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
    } else if (evt.type === "permission_auto_approved" && evt.sessionId === state.activeChatId) {
      showToast(`Auto-approved (${evt.rule})`);
    } else if (evt.type === "permission_request" && evt.sessionId === state.activeChatId && state.activeSession) {
      const existing = state.activeSession.pendingPermissions || [];
      if (!existing.some((p) => p.requestId === evt.request.requestId)) {
        state.activeSession.pendingPermissions = [...existing, evt.request];
        scheduleTailPatch();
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
  const p = apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/resume`, {
    method: "POST",
    body: { cwd },
  })
    .then((meta) => {
      mergeSessionMeta(targetSess, meta);
      state.loadedCache.set(sessionId, targetSess);
      if (state.activeChatId === sessionId) {
        state.activeSession = targetSess;
        syncComposerControls();
        renderDockedChecklist();
        if (state.activeInspectorTab === "environment") renderEnvironmentPane();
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
  if (sess.acpAttached) return true;
  if (state.activeResumeSessionId === sess.sessionId && state.activeResumePromise) {
    await state.activeResumePromise;
    return Boolean(sess.acpAttached);
  }
  await resumeSessionInBackground(sess.sessionId, sess.cwd, sess);
  return Boolean(sess.acpAttached);
}

async function selectSession(sessionId, cwd, { animate = false } = {}) {
  const prevId = state.activeChatId;
  const prevCwd = state.activeSession?.cwd;
  state.activeChatId = sessionId;

  if (state.historyAbortController) {
    state.historyAbortController.abort();
  }
  const ac = new AbortController();
  state.historyAbortController = ac;

  const cached = state.loadedCache.get(sessionId);
  if (cached) {
    state.activeSession = cached;
    state.activeFilePath = null;
    state.activeChangeId = null;
    subscribeWsToActive();
    renderAllChatViews({ preserveScroll: false });
    if (animate && prevId !== sessionId) {
      replayAnimClass(messageListEl, "chat-enter", ["chat-enter"]);
    }
    if (prevCwd !== cwd) {
      refreshChanges({ force: true });
      refreshFileTree({ force: true });
    }
    refreshEnvironment({ force: true });
    return;
  }

  state.activeSession = {
    sessionId,
    cwd,
    title: state.sessions.find((s) => s.sessionId === sessionId)?.title || "Loading...",
    configOptions: [],
    availableCommands: [],
    messages: [],
    liveChecklist: null,
    lastModelId: null,
    modelState: null,
    awaitingProceed: false,
    busy: false,
    acpAttached: false,
    hasMore: false,
    startIndex: 0,
    pendingPermissions: [],
  };
  subscribeWsToActive();
  renderChatList();
  activeChatTitleEl.textContent = state.activeSession.title;
  activeChatCwdEl.textContent = contractPath(cwd);
  messageListEl.innerHTML = `<div class="pane-empty">Loading session history...</div>`;

  try {
    const hist = await apiFetch(
      `/api/sessions/${encodeURIComponent(sessionId)}/history?cwd=${encodeURIComponent(cwd)}&limit=${PAGE_LIMIT}`,
      { signal: ac.signal },
    );
    if (state.activeChatId !== sessionId) return;

    if (hist.hasDiskHistory) {
      const sessObj = {
        ...state.activeSession,
        ...hist,
        acpAttached: Boolean(hist.acpAttached),
        awaitingProceed: Boolean(hist.awaitingProceed),
      };
      state.loadedCache.set(sessionId, sessObj);
      state.activeSession = sessObj;
      state.activeFilePath = null;
      state.activeChangeId = null;
      renderAllChatViews({ preserveScroll: false });
      if (animate && prevId !== sessionId) {
        replayAnimClass(messageListEl, "chat-enter", ["chat-enter"]);
      }

      if (prevCwd !== cwd || !state.changesState.cwd) {
        refreshChanges({ force: true });
        refreshFileTree({ force: true });
      }
      refreshEnvironment({ force: true });
      return;
    }

    // Fallback: no transcript on disk, run paginated session/load
    const loaded = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/load`, {
      method: "POST",
      body: { cwd, limit: PAGE_LIMIT },
      signal: ac.signal,
    });
    if (state.activeChatId !== sessionId) return;
    mergeSessionMeta(loaded, loaded);
    state.loadedCache.set(sessionId, loaded);
    state.activeSession = loaded;
    state.activeFilePath = null;
    state.activeChangeId = null;
    renderAllChatViews({ preserveScroll: false });
    if (animate && prevId !== sessionId) {
      replayAnimClass(messageListEl, "chat-enter", ["chat-enter"]);
    }
    refreshChanges({ force: true });
    refreshEnvironment({ force: true });
    refreshFileTree({ force: true });
  } catch (err) {
    if (err.name === "AbortError") return;
    if (state.activeChatId === sessionId) {
      showToast(err.message);
      messageListEl.innerHTML = `<div class="pane-error">Failed to load session: ${err.message}</div>`;
    }
  }
}

async function createAndOpenNewChat() {
  const cwd =
    state.workspaceFilter !== "all" ? state.workspaceFilter : state.settings.defaultCwd;
  const additionalDirectories = [...state.pendingExtraDirs];
  state.pendingExtraDirs = [];
  renderAttachmentChips();

  try {
    const createBody = { cwd, additionalDirectories };
    if (state.pendingNewChatModelState) {
      createBody.modelState = state.pendingNewChatModelState;
    }
    const created = await apiFetch("/api/sessions", {
      method: "POST",
      body: createBody,
    });
    state.pendingNewChatModelState = null;
    mergeSessionMeta(created, created);
    state.sessions.unshift({
      sessionId: created.sessionId,
      cwd: created.cwd,
      title: created.title || "New conversation",
      updatedAt: new Date().toISOString(),
    });
    state.loadedCache.set(created.sessionId, created);
    state.activeChatId = created.sessionId;
    state.activeSession = created;
    state.activeFilePath = null;
    state.activeChangeId = null;
    if (state.inSettings) setView("chat");
    subscribeWsToActive();
    renderAllChatViews({ preserveScroll: false });
    refreshChanges({ force: true });
    refreshEnvironment({ force: true });
    refreshFileTree({ force: true });
    promptInputEl.focus();
  } catch (err) {
    showToast(err.message);
  }
}

document.getElementById("btn-new-chat").addEventListener("click", () => {
  createAndOpenNewChat();
});

chatSearchEl.addEventListener("input", () => {
  state.searchQuery = chatSearchEl.value;
  renderChatList();
});

// Settings View (Persisted via REST API)
function setView(view) {
  const nextInSettings = view === "settings";
  const changed = nextInSettings !== state.inSettings;
  state.inSettings = nextInSettings;
  viewChatEl.hidden = state.inSettings;
  viewSettingsEl.hidden = !state.inSettings;
  document.body.classList.toggle("in-settings", state.inSettings);
  if (state.inSettings && window.innerWidth <= 780) {
    document.body.classList.add("sidebar-collapsed");
  }
  renderChatList();
  updateBackdrop();
  if (changed) {
    replayAnimClass(state.inSettings ? viewSettingsEl : viewChatEl, "view-enter", ["view-enter"]);
    if (state.inSettings) {
      viewSettingsEl.querySelector("h1")?.focus({ preventScroll: true });
      loadSecurityPanelData();
    }
  }
}

function activateSettingsPanel(nextPanel) {
  const prevIdx = SETTINGS_PANEL_ORDER.indexOf(state.activeSettingsPanel);
  const nextIdx = SETTINGS_PANEL_ORDER.indexOf(nextPanel);
  state.activeSettingsPanel = nextPanel;
  document.querySelectorAll("#settings-nav [data-panel]").forEach((b) => {
    b.setAttribute("aria-current", String(b.dataset.panel === state.activeSettingsPanel));
  });
  let activePanelEl = null;
  document.querySelectorAll(".settings-panel").forEach((panel) => {
    const isMatch = panel.dataset.panel === state.activeSettingsPanel;
    panel.hidden = !isMatch;
    if (isMatch) activePanelEl = panel;
  });
  if (activePanelEl && prevIdx !== nextIdx) {
    replayAnimClass(
      activePanelEl,
      nextIdx >= prevIdx ? "panel-enter-down" : "panel-enter-up",
      ["panel-enter-down", "panel-enter-up"],
    );
  }
}

document.getElementById("btn-open-settings").addEventListener("click", async () => {
  try {
    const fresh = await apiFetch("/api/settings");
    applySettingsPayload(fresh);
  } catch {
    // Keep existing cached settings
  }
  syncSettingsUIFromState();
  setView("settings");
});

document.getElementById("btn-settings-back").addEventListener("click", () => {
  setView("chat");
});

document.getElementById("settings-nav").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-panel]");
  if (!btn) return;
  const nextPanel = btn.dataset.panel;
  if (nextPanel === state.activeSettingsPanel) return;
  activateSettingsPanel(nextPanel);
  if (nextPanel === "security") loadSecurityPanelData();
});

document.querySelectorAll(".seg-btn[data-theme]").forEach((btn) => {
  btn.addEventListener("click", () => {
    applyTheme(btn.dataset.theme);
  });
});

document.querySelectorAll(".seg-btn[data-verbosity]").forEach((btn) => {
  btn.addEventListener("click", () => {
    applyVerbosity(btn.dataset.verbosity);
  });
});

function syncSettingsModelAndEffortOptions() {
  const modelSel = document.getElementById("set-default-model");
  const effSel = document.getElementById("set-default-effort");
  const orchBlock = document.getElementById("settings-orchestrator-block");
  const cliHintEl = document.getElementById("settings-orch-cli-hint");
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
  const customOrchOpt = document.createElement("option");
  customOrchOpt.value = "orchestrator";
  customOrchOpt.textContent = "Orchestrator (Custom)";
  orchGrp.appendChild(customOrchOpt);

  const singleGrp = document.createElement("optgroup");
  singleGrp.label = "Individual models";
  for (const o of singleModels) {
    const el = document.createElement("option");
    el.value = o.value;
    el.textContent = o.name;
    singleGrp.appendChild(el);
  }

  modelSel.replaceChildren(orchGrp, singleGrp);
  modelSel.value = state.settings.defaultModel;

  const isOrch = state.settings.defaultModel === "orchestrator";
  if (orchBlock) orchBlock.hidden = !isOrch;

  if (isOrch) {
    effSel.disabled = true;
    effSel.innerHTML = `<option value="">Configured per role below</option>`;
    effSel.value = "";

    const defOrch = state.settings.defaultOrchestrator || {
      planner: { model: "gemini-4-neon", effort: "high" },
      executor: { model: "gemini-4-hydrogen", effort: "high" },
    };
    state.settings.defaultOrchestrator = defOrch;

    for (const roleKey of ["planner", "executor"]) {
      const mEl = document.getElementById(`set-orch-${roleKey}-model`);
      const eContainer = document.getElementById(`set-orch-${roleKey}-effort`);
      if (!mEl || !eContainer) continue;
      mEl.replaceChildren(
        ...singleModels.map((o) => {
          const el = document.createElement("option");
          el.value = o.value;
          el.textContent = o.name;
          return el;
        }),
      );
      const roleObj = defOrch[roleKey] || { model: "gemini-4-neon", effort: "high" };
      mEl.value = roleObj.model;

      const rEffs = getValidEffortsForModel(roleObj.model);
      if (!rEffs.length) {
        roleObj.effort = null;
        const fixed = document.createElement("span");
        fixed.className = "orch-pop-fixed";
        fixed.textContent = "Fixed by model";
        eContainer.replaceChildren(fixed);
      } else {
        roleObj.effort = clampEffortClient(roleObj.model, roleObj.effort);
        eContainer.replaceChildren(
          ...rEffs.map((v) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "orch-pop-seg-btn";
            btn.setAttribute("aria-pressed", String(v === roleObj.effort));
            btn.textContent = EFFORT_PILL_SHORT[v] || EFFORT_DISPLAY[v] || v;
            btn.addEventListener("click", () => {
              defOrch[roleKey] = { model: roleObj.model, effort: v };
              state.settings.defaultOrchestrator = defOrch;
              syncSettingsModelAndEffortOptions();
            });
            return btn;
          }),
        );
      }
    }

    if (cliHintEl) {
      const cliDef = state.settings.cliOrchestratorDefaults;
      cliHintEl.textContent = cliDef
        ? `CLI ~/.gemini/antigravity-cli/settings.json (read-only seed): ${formatRoleLabel(cliDef.planner, modelOpt)} → ${formatRoleLabel(cliDef.executor, modelOpt)}`
        : "Saved in AgyRemote config; ~/.gemini/antigravity-cli/settings.json is never modified.";
    }
    return;
  }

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
}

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
  state.clearQtPasswordPending = false;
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
  document.getElementById("set-default-mode").value = s.defaultMode;
  document.getElementById("set-compact-threshold").value = String(s.compactThreshold);
  document.getElementById("compact-threshold-readout").textContent = `${s.compactThreshold}%`;
  document.getElementById("set-sandbox").checked = s.sandbox;
  document.getElementById("set-nonworkspace-files").value = s.nonWorkspaceFiles;
  document.getElementById("set-internet-policy").value = s.internetPolicy;
  document.getElementById("set-agy-bin").value = s.agyBin;
  document.getElementById("set-per-session").checked = s.processPerSession;
  document.getElementById("set-quotatracker-url").value = s.quotatrackerUrl;
  document.getElementById("set-quota-ttl").value = String(s.quotaTtl);
  document.getElementById("set-bind-addr").value = state.bindAddr;

  const qtPwInp = document.getElementById("set-quotatracker-password");
  const qtPwClear = document.getElementById("btn-clear-qt-pw");
  const qtPwStatus = document.getElementById("qt-pw-status");
  if (qtPwInp) {
    qtPwInp.value = "";
    qtPwInp.placeholder = s.hasQuotatrackerPassword
      ? "Configured (enter new password to replace)"
      : "Enter QuotaTracker password";
  }
  if (qtPwClear) qtPwClear.hidden = !s.hasQuotatrackerPassword;
  if (qtPwStatus) {
    qtPwStatus.textContent = s.hasQuotatrackerPassword
      ? "Password saved on host · sent as Bearer token to QuotaTracker."
      : "Optional Bearer token sent to QuotaTracker when auth is enabled.";
  }

  const defPwBanner = document.getElementById("default-pw-banner");
  if (defPwBanner) defPwBanner.hidden = !state.usingDefaultPassword;

  renderAllowlistChips();
  renderActiveSessions();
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
for (const roleKey of ["planner", "executor"]) {
  document.getElementById(`set-orch-${roleKey}-model`)?.addEventListener("change", (e) => {
    const defOrch = state.settings.defaultOrchestrator || {
      planner: { model: "gemini-4-neon", effort: "high" },
      executor: { model: "gemini-4-hydrogen", effort: "high" },
    };
    const nextModel = e.target.value;
    const prevEff = defOrch[roleKey]?.effort || "high";
    defOrch[roleKey] = {
      model: nextModel,
      effort: clampEffortClient(nextModel, prevEff),
    };
    state.settings.defaultOrchestrator = defOrch;
    syncSettingsModelAndEffortOptions();
  });
}
document.getElementById("set-compact-threshold").addEventListener("input", (e) => {
  state.settings.compactThreshold = Number(e.target.value);
  document.getElementById("compact-threshold-readout").textContent = `${e.target.value}%`;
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
document.getElementById("set-quotatracker-url").addEventListener("input", (e) => {
  state.settings.quotatrackerUrl = e.target.value;
});
document.getElementById("set-quota-ttl").addEventListener("change", (e) => {
  state.settings.quotaTtl = e.target.value;
});

document.getElementById("btn-clear-qt-pw")?.addEventListener("click", () => {
  state.clearQtPasswordPending = true;
  document.getElementById("set-quotatracker-password").value = "";
  document.getElementById("btn-clear-qt-pw").hidden = true;
  document.getElementById("qt-pw-status").textContent = "QuotaTracker password will be cleared when you save.";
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

document.getElementById("btn-settings-reset").addEventListener("click", async () => {
  try {
    const reset = await apiFetch("/api/settings/reset", { method: "POST" });
    applyTheme("system");
    applyVerbosity("low", { rerender: false });
    applySettingsPayload(reset);
    if (reset.acp) {
      state.acpStatus = reset.acp;
      renderAcpStatus();
    }
    syncSettingsUIFromState();
    renderMessages();
    showToast("Settings reset to defaults");
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById("btn-settings-save").addEventListener("click", async () => {
  const s = state.settings;
  const payload = {
    defaultCwd: document.getElementById("set-default-cwd").value.trim() || s.defaultCwd,
    density: s.density,
    expandThinking: s.expandThinking,
    enterToSend: s.enterToSend,
    defaultModel: s.defaultModel,
    defaultEffort: s.defaultEffort,
    defaultMode: s.defaultMode,
    defaultOrchestrator: s.defaultOrchestrator,
    compactThreshold: s.compactThreshold,
    sandbox: s.sandbox,
    nonWorkspaceFiles: s.nonWorkspaceFiles,
    internetPolicy: s.internetPolicy,
    allowlist: s.allowlist,
    agyBin: s.agyBin,
    processPerSession: s.processPerSession,
    quotatrackerUrl: s.quotatrackerUrl,
    quotaTtl: s.quotaTtl,
  };
  const newQtPw = document.getElementById("set-quotatracker-password")?.value || "";
  if (newQtPw) {
    payload.quotatrackerPassword = newQtPw;
  } else if (state.clearQtPasswordPending) {
    payload.clearQuotatrackerPassword = true;
  }

  try {
    const saved = await apiFetch("/api/settings", {
      method: "PUT",
      body: payload,
    });
    applySettingsPayload(saved);
    if (saved.acp) {
      state.acpStatus = saved.acp;
      renderAcpStatus();
    }
    state.quotaState.data = null;
    syncSettingsUIFromState();
    showToast("Settings saved");
    if (state.activeInspectorTab === "environment") refreshEnvironment({ force: true });
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById("btn-logout").addEventListener("click", async () => {
  await fetch("/api/logout", { method: "POST" });
  window.location.replace("/login");
});

function renderAllChatViews({ preserveScroll = true } = {}) {
  renderChatList();
  syncComposerControls();
  renderDockedChecklist();
  renderMessages({ preserveScroll });
  renderWorkspacePanel();
}

// Background passive quota poll respecting Settings TTL
window.setInterval(() => {
  const ttlSec = Number(state.settings.quotaTtl || 0);
  if (!ttlSec || state.inSettings) return;
  if (state.activeInspectorTab === "environment") {
    apiFetch("/api/quota")
      .then((q) => {
        state.quotaState.data = q;
        if (state.activeInspectorTab === "environment") renderEnvironmentPane();
      })
      .catch(() => {});
  }
}, 60_000);

// Boot
async function initApp() {
  state.settings.theme = getStoredTheme();
  state.settings.verbosity = getStoredVerbosity();
  setupMenuPopovers();
  setupInspectorResize();
  syncThemeControlUI();
  syncVerbosityControlUI();
  updateBackdrop();

  try {
    const boot = await apiFetch("/api/bootstrap");
    state.acpStatus = boot.acp || state.acpStatus;
    state.sessions = Array.isArray(boot.sessions) ? boot.sessions : [];
    state.workspaces = Array.isArray(boot.workspaces) ? boot.workspaces : [];
    applySettingsPayload({
      ...boot.settings,
      usingDefaultPassword: boot.usingDefaultPassword,
      bindAddr: boot.bindAddr,
    });

    renderWorkspaceFilterMenu();
    syncSettingsUIFromState();
    renderAcpStatus();
    connectAcpWebSocket();

    if (state.sessions.length) {
      await selectSession(state.sessions[0].sessionId, state.sessions[0].cwd);
    } else {
      renderAllChatViews({ preserveScroll: false });
      refreshChanges({ force: true });
      refreshEnvironment({ force: true });
      refreshFileTree({ force: true });
    }
  } catch (err) {
    renderAcpStatus();
    renderAllChatViews({ preserveScroll: false });
    if (err.message !== "Session expired") {
      showToast(err.message);
    }
  } finally {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.body.classList.remove("preload");
      });
    });
  }
}

initApp();
