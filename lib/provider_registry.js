import { EventEmitter } from "node:events";
import { AcpBridge } from "./acp_bridge.js";

/**
 * Multi-provider orchestrator registry managing ACP bridges (`agy`, `opencode`, ...).
 * Routes session lifecycle, config changes, and permission/question resolutions by provider.
 */
export class ProviderRegistry extends EventEmitter {
  constructor({ primaryId = "agy", providers = [] } = {}) {
    super();
    this.primaryId = primaryId;
    this.providers = new Map();
    this.sessionProviders = new Map();

    for (const entry of providers) {
      if (entry?.id && entry?.bridge) {
        this.registerProvider(entry.id, entry.bridge);
      }
    }
  }

  registerProvider(id, bridge) {
    if (!id || !bridge) return;
    this.providers.set(id, bridge);

    bridge.on("session_event", (evt) => {
      if (evt?.sessionId) {
        if (evt.type === "session_deleted") {
          this.sessionProviders.delete(evt.sessionId);
        } else {
          this.sessionProviders.set(evt.sessionId, evt.provider || id);
        }
      }
      this.emit("session_event", {
        provider: id,
        ...evt,
      });
    });

    bridge.on("status", () => {
      this.emit("status", {
        primary: this.getPrimaryStatus(),
        providers: this.getProvidersStatusMap(),
        changedProvider: id,
      });
    });
  }

  getProvider(id) {
    return this.providers.get(id) || null;
  }

  getPrimary() {
    return this.providers.get(this.primaryId) || this.providers.values().next().value || null;
  }

  getPrimaryStatus() {
    const primary = this.getPrimary();
    if (!primary || typeof primary.getStatus !== "function") {
      return {
        provider: this.primaryId,
        enabled: false,
        connected: false,
        version: null,
        name: "Antigravity ACP Server",
      };
    }
    return {
      provider: this.primaryId,
      ...primary.getStatus(),
    };
  }

  getProvidersStatusMap() {
    const out = {};
    for (const [id, bridge] of this.providers) {
      out[id] =
        typeof bridge.getStatus === "function"
          ? { provider: id, ...bridge.getStatus() }
          : { provider: id, enabled: true, connected: false };
    }
    return out;
  }

  getCachedCatalogsMap() {
    const out = {};
    for (const [id, bridge] of this.providers) {
      const cat = typeof bridge.getCachedCatalog === "function" ? bridge.getCachedCatalog() : null;
      if (cat && Array.isArray(cat.configOptions) && cat.configOptions.length) {
        out[id] = cat;
      }
    }
    return out;
  }

  async ensureStartedAll() {
    const entries = [...this.providers.entries()].filter(([, b]) =>
      typeof b.isEnabled === "function" ? b.isEnabled() : true,
    );
    return Promise.allSettled(
      entries.map(([, b]) => (typeof b.ensureStarted === "function" ? b.ensureStarted() : null)),
    );
  }

  async listSessions() {
    const entries = [...this.providers.entries()].filter(([, b]) =>
      typeof b.isEnabled === "function" ? b.isEnabled() : true,
    );
    const results = await Promise.allSettled(
      entries.map(async ([id, b]) => {
        const list = typeof b.listSessions === "function" ? await b.listSessions() : [];
        return { id, list: Array.isArray(list) ? list : [] };
      }),
    );

    const merged = [];
    let primaryError = null;
    for (let i = 0; i < entries.length; i++) {
      const [id] = entries[i];
      const res = results[i];
      if (res.status === "fulfilled") {
        for (const item of res.value.list) {
          if (!item || typeof item !== "object") continue;
          const itemProvider = item.provider || id;
          if (item.sessionId) {
            this.sessionProviders.set(item.sessionId, itemProvider);
          }
          merged.push({ ...item, provider: itemProvider });
        }
      } else if (id === this.primaryId) {
        primaryError = res.reason;
      }
    }

    if (primaryError && !merged.length) {
      throw primaryError;
    }

    merged.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
    return merged;
  }

  resolveProviderId(sessionId, hintProvider = null) {
    if (hintProvider && this.providers.has(hintProvider)) {
      return hintProvider;
    }
    if (sessionId) {
      for (const [id, bridge] of this.providers) {
        if (bridge.loadedSessions?.has(sessionId) || bridge.getLoadedSession?.(sessionId)) {
          return id;
        }
      }
      const known = this.sessionProviders.get(sessionId);
      if (known && this.providers.has(known)) {
        return known;
      }
      if (typeof sessionId === "string" && sessionId.startsWith("ses_") && this.providers.has("opencode")) {
        return "opencode";
      }
    }
    return this.primaryId;
  }

  _requireBridgeForSession(sessionId, hintProvider = null) {
    const id = this.resolveProviderId(sessionId, hintProvider);
    const bridge = this.providers.get(id);
    if (!bridge) {
      const err = new Error(`Unknown provider: ${id}`);
      err.statusCode = 404;
      throw err;
    }
    return { id, bridge };
  }

  async createSession({ provider = this.primaryId, ...opts } = {}) {
    const id = provider || this.primaryId;
    const bridge = this.providers.get(id);
    if (!bridge) {
      const err = new Error(`Unknown provider: ${id}`);
      err.statusCode = 400;
      throw err;
    }
    const created = await bridge.createSession(opts);
    if (created?.sessionId) {
      this.sessionProviders.set(created.sessionId, id);
    }
    return { ...created, provider: created?.provider || id };
  }

  async resumeSession({ sessionId, cwd, projectId = null, provider = null } = {}) {
    const { id, bridge } = this._requireBridgeForSession(sessionId, provider);
    const meta = await bridge.resumeSession({ sessionId, cwd, projectId });
    this.sessionProviders.set(sessionId, id);
    return { ...meta, provider: meta?.provider || id };
  }

  async loadSession({ sessionId, cwd, projectId = null, force = false, limit, provider = null } = {}) {
    const { id, bridge } = this._requireBridgeForSession(sessionId, provider);
    const page = await bridge.loadSession({ sessionId, cwd, projectId, force, limit });
    this.sessionProviders.set(sessionId, id);
    return { ...page, provider: page?.provider || id };
  }

  getSessionPage(sessionId, { limit, before = null, provider = null } = {}) {
    if (provider && this.providers.has(provider)) {
      const p = this.providers.get(provider).getSessionPage?.(sessionId, { limit, before });
      return p ? { ...p, provider: p.provider || provider } : null;
    }
    for (const [id, bridge] of this.providers) {
      const p = bridge.getSessionPage?.(sessionId, { limit, before });
      if (p) return { ...p, provider: p.provider || id };
    }
    return null;
  }

  getLoadedSession(sessionId, provider = null) {
    if (!sessionId) return null;
    if (provider && this.providers.has(provider)) {
      const s = this.providers.get(provider).getLoadedSession?.(sessionId);
      return s ? { ...s, provider: s.provider || provider } : null;
    }
    for (const [id, bridge] of this.providers) {
      const s = bridge.getLoadedSession?.(sessionId);
      if (s) return { ...s, provider: s.provider || id };
    }
    return null;
  }

  getSessionPendingCounts(sessionId, provider = null) {
    if (!sessionId) return { pendingPermissionCount: 0, pendingQuestionCount: 0 };
    const bridge = provider && this.providers.has(provider)
      ? this.providers.get(provider)
      : this.providers.get(this.resolveProviderId(sessionId, provider));
    if (bridge && typeof bridge.getSessionPendingCounts === "function") {
      return bridge.getSessionPendingCounts(sessionId);
    }
    return { pendingPermissionCount: 0, pendingQuestionCount: 0 };
  }

  setSessionLocalTitle(sessionId, title, provider = null) {
    if (provider && this.providers.has(provider)) {
      return Boolean(this.providers.get(provider).setSessionLocalTitle?.(sessionId, title));
    }
    for (const bridge of this.providers.values()) {
      if (bridge.setSessionLocalTitle?.(sessionId, title)) {
        return true;
      }
    }
    return false;
  }

  async setConfigOption(sessionId, configId, value, provider = null) {
    const { id, bridge } = this._requireBridgeForSession(sessionId, provider);
    const res = await bridge.setConfigOption(sessionId, configId, value);
    return { provider: id, ...res };
  }

  async setSessionModelState(sessionId, patch = {}, provider = null) {
    const { id, bridge } = this._requireBridgeForSession(sessionId, provider);
    if (typeof bridge.setSessionModelState !== "function") {
      const err = new Error(`Model state presets are not supported by ${id}`);
      err.statusCode = 400;
      throw err;
    }
    return bridge.setSessionModelState(sessionId, patch);
  }

  setSessionPermissionPolicy(sessionId, policy, provider = null) {
    const { bridge } = this._requireBridgeForSession(sessionId, provider);
    if (typeof bridge.setSessionPermissionPolicy === "function") {
      return bridge.setSessionPermissionPolicy(sessionId, policy);
    }
    return null;
  }

  async sendPrompt(sessionId, opts = {}, provider = null) {
    const { bridge } = this._requireBridgeForSession(sessionId, provider);
    return bridge.sendPrompt(sessionId, opts);
  }

  async cancelTurn(sessionId, provider = null) {
    const { bridge } = this._requireBridgeForSession(sessionId, provider);
    return bridge.cancelTurn(sessionId);
  }

  async closeSession(sessionId, provider = null, opts = {}) {
    const { bridge } = this._requireBridgeForSession(sessionId, provider);
    return bridge.closeSession(sessionId, opts);
  }

  async deleteSession(sessionId, provider = null) {
    const { id, bridge } = this._requireBridgeForSession(sessionId, provider);
    if (typeof bridge.deleteSession !== "function") {
      const err = new Error(`Delete is not supported by ${id}`);
      err.statusCode = 400;
      throw err;
    }
    const res = await bridge.deleteSession(sessionId);
    this.sessionProviders.delete(sessionId);
    return { provider: id, ...res };
  }

  canProviderFork(providerId) {
    const bridge = this.providers.get(providerId);
    return Boolean(bridge?.agentCapabilities?.sessionCapabilities?.fork !== undefined);
  }

  async forkSession({ sessionId, cwd, projectId = null, provider = null } = {}) {
    const { id, bridge } = this._requireBridgeForSession(sessionId, provider);
    if (typeof bridge.forkSession !== "function") {
      const err = new Error(`Fork is not supported by ${id}`);
      err.statusCode = 400;
      throw err;
    }
    const forked = await bridge.forkSession({ sessionId, cwd, projectId });
    if (forked?.sessionId) {
      this.sessionProviders.set(forked.sessionId, id);
    }
    return { ...forked, provider: forked?.provider || id };
  }

  async sendQueuedMessageNow(sessionId, itemId, provider = null) {
    const { bridge } = this._requireBridgeForSession(sessionId, provider);
    return bridge.sendQueuedMessageNow(sessionId, itemId);
  }

  removeQueuedMessage(sessionId, itemId, provider = null) {
    const { bridge } = this._requireBridgeForSession(sessionId, provider);
    return bridge.removeQueuedMessage(sessionId, itemId);
  }

  clearQueuedMessages(sessionId, provider = null) {
    const { bridge } = this._requireBridgeForSession(sessionId, provider);
    return bridge.clearQueuedMessages(sessionId);
  }

  resolvePermission(requestId, opts = {}) {
    for (const bridge of this.providers.values()) {
      if (bridge.pendingPermissions?.has(requestId)) {
        return bridge.resolvePermission(requestId, opts);
      }
    }
    const primary = this.getPrimary();
    if (primary && !(primary.pendingPermissions instanceof Map) && typeof primary.resolvePermission === "function") {
      return primary.resolvePermission(requestId, opts);
    }
    const err = new Error("Permission request not found or already resolved");
    err.statusCode = 404;
    throw err;
  }

  resolveQuestion(requestId, opts = {}) {
    for (const bridge of this.providers.values()) {
      if (bridge.pendingQuestions?.has(requestId)) {
        return bridge.resolveQuestion(requestId, opts);
      }
    }
    const primary = this.getPrimary();
    if (primary && !(primary.pendingQuestions instanceof Map) && typeof primary.resolveQuestion === "function") {
      return primary.resolveQuestion(requestId, opts);
    }
    const err = new Error("Question request not found");
    err.statusCode = 404;
    throw err;
  }

  async getProviderCatalog(providerId, cwd = null) {
    const bridge = this.providers.get(providerId);
    if (!bridge) {
      const err = new Error(`Unknown provider: ${providerId}`);
      err.statusCode = 404;
      throw err;
    }
    if (typeof bridge.getCatalog === "function") {
      return bridge.getCatalog(cwd);
    }
    const st = typeof bridge.getStatus === "function" ? bridge.getStatus() : {};
    return {
      provider: providerId,
      enabled: Boolean(st.enabled ?? true),
      connected: Boolean(st.connected),
      configOptions: [],
      capabilities: st.capabilities || {},
    };
  }

  async restartIfNeeded(newConfig, opts = {}) {
    const target = typeof opts.provider === "string" && opts.provider !== "all" ? opts.provider : null;
    await Promise.allSettled(
      [...this.providers.entries()]
        .filter(([id]) => !target || id === target)
        .map(([id, b]) =>
          typeof b.restartIfNeeded === "function"
            ? b.restartIfNeeded(newConfig, {
                ...opts,
                force: Boolean(opts.force || (id === "agy" && opts.forceAgyRestart)),
              })
            : null,
        ),
    );
  }

  async shutdownAll(opts) {
    await Promise.allSettled(
      [...this.providers.values()].map((b) =>
        typeof b.shutdown === "function" ? b.shutdown(opts) : null,
      ),
    );
  }
}

export function createDefaultProviderRegistry(getConfigFn, opts = {}) {
  const spawnCwd = opts.spawnCwd || opts.homeDir || null;
  const agyBridge =
    opts.acpBridge ||
    new AcpBridge(getConfigFn, {
      providerId: "agy",
      displayName: "Antigravity ACP Server",
      useDiskTranscripts: true,
      useAntigravityModelState: true,
      configDir: opts.configDir,
      geminiRoot: opts.geminiRoot,
      spawnCwd,
      persistCatalog: opts.persistCatalog,
      fetchCliModelsFn: opts.fetchCliModelsFn,
      mcpResolver: opts.mcpResolver || null,
    });

  // In hermetic unit tests that inject a mock `acpBridge` without an explicit `opencodeBridge`,
  // do not auto-spawn the host machine's `opencode` binary unless opted in.
  const disableOpenCodeInInjectedTest = Boolean(
    opts.acpBridge && !opts.opencodeBridge && opts.enableOpenCodeInTest !== true,
  );

  const opencodeBridge =
    opts.opencodeBridge ||
    new AcpBridge(getConfigFn, {
      providerId: "opencode",
      displayName: "OpenCode",
      useDiskTranscripts: false,
      useAntigravityModelState: false,
      configDir: opts.configDir,
      spawnCwd,
      mcpResolver: opts.mcpResolver || null,
      isEnabledFn: disableOpenCodeInInjectedTest
        ? () => false
        : (cfg) => Boolean(cfg.opencodeEnabled),
      buildLaunchSpecFn: (cfg) => ({
        bin: cfg.opencodeBin || "opencode",
        args: ["acp"],
        fingerprint: `opencode:${cfg.opencodeBin || "opencode"}`,
      }),
    });

  return new ProviderRegistry({
    primaryId: "agy",
    providers: [
      { id: "agy", bridge: agyBridge },
      { id: "opencode", bridge: opencodeBridge },
    ],
  });
}
