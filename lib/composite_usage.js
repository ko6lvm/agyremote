import { SAFETY_MONITOR_UNATTRIBUTED_CID, dedupeRawTranscripts } from "./usage.js";

function toIsoUtc(ms) {
  return new Date(ms).toISOString().replace(/Z$/, "+00:00");
}

function rewriteRemoteProjectId(rawPid, nodeId, remaps) {
  const pid = String(rawPid || "").trim();
  if (!pid) return "";
  if (remaps.has(pid)) return remaps.get(pid);
  if (pid === "default-cli-project") return `node:${nodeId}:default-cli-project`;
  return pid;
}

/**
 * Drop-in usage store combining the local Hub TranscriptUsageStore with cached
 * raw transcripts/meta from paired spoke nodes under NodeRegistry.
 * Exposes `.chatMetaStore`, `.refresh()`, `.getProjects()`, and `.getNodeSyncMetadata()`.
 */
export class CompositeUsageStore {
  constructor({ localStore, nodeRegistry = null, chatMetaStore = null, localLabel = "" } = {}) {
    this.localStore = localStore;
    this.nodeRegistry = nodeRegistry;
    this.chatMetaStore = chatMetaStore || localStore?.chatMetaStore || null;
    this._localLabel = localLabel;

    this._cacheKey = null;
    this._cachedResult = null;
    this._cachedProjects = new Map();
  }

  get localLabel() {
    const regLabel =
      typeof this.nodeRegistry?.getLocalLabel === "function"
        ? this.nodeRegistry.getLocalLabel()
        : "";
    return regLabel || this._localLabel || "Linux";
  }

  getNodeSyncMetadata() {
    const out = [
      {
        nodeId: "local",
        label: this.localLabel,
        online: true,
        syncedAt: new Date().toISOString(),
      },
    ];
    if (typeof this.nodeRegistry?.listNodes === "function") {
      for (const n of this.nodeRegistry.listNodes()) {
        if (!n?.id) continue;
        out.push({
          nodeId: n.id,
          label: n.label || n.id,
          online: Boolean(n.online),
          syncedAt: n.lastUsageSyncAt || null,
        });
      }
    }
    return out;
  }

  _ensureMerged() {
    const t0 = performance.now();
    const localRaw =
      typeof this.localStore?.getRawState === "function"
        ? this.localStore.getRawState()
        : (() => {
            const r = this.localStore.refresh();
            return {
              rawTranscripts: r.transcripts,
              meta: r.meta,
              projectsById: this.localStore.getProjects(),
              rawVersion: 1,
              scanMs: r.scanInfo?.scan_ms || 0,
            };
          })();

    const usageVer = Number(this.nodeRegistry?.usageVersion || 0);
    const nodesVer = Number(this.nodeRegistry?.nodesVersion || 0);
    const label = this.localLabel;
    const key = `${localRaw.rawVersion}:${usageVer}:${nodesVer}:${label}`;

    if (this._cacheKey === key && this._cachedResult) {
      return this._cachedResult;
    }

    const mergedProjects = new Map();
    for (const [pid, pinfo] of localRaw.projectsById.entries()) {
      mergedProjects.set(pid, {
        ...pinfo,
        workspace_uris: [...(pinfo.workspace_uris || [])],
      });
    }

    const mergedMeta = new Map();
    for (const [cid, cm] of localRaw.meta.entries()) {
      mergedMeta.set(cid, {
        ...cm,
        node_id: "local",
        node_label: label,
      });
    }

    const mergedRaw = new Map();
    for (const [cid, tr] of localRaw.rawTranscripts.entries()) {
      mergedRaw.set(cid, tr);
      if (!mergedMeta.has(cid)) {
        mergedMeta.set(cid, {
          cid,
          title: "",
          parent_id: "",
          agent_name: "",
          workspace_uris: "",
          project_id: "",
          project_name: "",
          node_id: "local",
          node_label: label,
        });
      }
    }

    const remoteNodes =
      typeof this.nodeRegistry?.getAllCachedNodeUsage === "function"
        ? this.nodeRegistry.getAllCachedNodeUsage()
        : [];

    for (const rn of remoteNodes) {
      if (!rn?.nodeId) continue;
      const nodeId = rn.nodeId;
      const nodeLabel = rn.label || nodeId;
      const remaps = new Map();

      if (rn.projectsById instanceof Map) {
        for (const [rawPid, rp] of rn.projectsById.entries()) {
          if (!rawPid || !rp) continue;
          let mappedPid = rawPid;
          if (rawPid === "default-cli-project") {
            mappedPid = `node:${nodeId}:default-cli-project`;
          } else {
            const existing = mergedProjects.get(rawPid);
            if (
              existing &&
              String(existing.name || "").toLowerCase() !== String(rp.name || "").toLowerCase()
            ) {
              mappedPid = `node:${nodeId}:${rawPid}`;
            }
          }
          if (mappedPid !== rawPid) remaps.set(rawPid, mappedPid);
          if (!mergedProjects.has(mappedPid)) {
            mergedProjects.set(mappedPid, {
              id: mappedPid,
              name: rp.name || mappedPid,
              workspace_uris: [...(rp.workspace_uris || [])],
            });
          }
        }
      }

      const rnTranscripts = rn.rawTranscripts instanceof Map ? rn.rawTranscripts : new Map();
      const rnMeta = rn.meta instanceof Map ? rn.meta : new Map();
      const winningRemoteCids = new Set();

      for (const [rawCid, tr] of rnTranscripts.entries()) {
        const cid =
          rawCid === SAFETY_MONITOR_UNATTRIBUTED_CID
            ? `${SAFETY_MONITOR_UNATTRIBUTED_CID}:${nodeId}`
            : rawCid;
        const hasRemoteMonitorStep =
          Array.isArray(tr?.steps) && tr.steps.some((s) => s?.monitor_id);
        const normalizedSteps = hasRemoteMonitorStep
          ? tr.steps.map((s) =>
              s?.monitor_id && !String(s.monitor_id).startsWith(`${nodeId}:`)
                ? { ...s, monitor_id: `${nodeId}:${s.monitor_id}` }
                : s,
            )
          : tr?.steps;
        const normalizedTr =
          cid === rawCid && !hasRemoteMonitorStep
            ? tr
            : { ...tr, cid, steps: normalizedSteps };
        const existingTr = mergedRaw.get(cid);
        if (existingTr) {
          const existingSteps = existingTr.steps?.length || 0;
          const nextSteps = normalizedTr.steps?.length || 0;
          const existingLast = existingTr.lastTsMs ?? -1;
          const nextLast = normalizedTr.lastTsMs ?? -1;
          const preferRemote =
            nextSteps > existingSteps || (nextSteps === existingSteps && nextLast > existingLast);
          if (!preferRemote) continue;
        }
        mergedRaw.set(cid, normalizedTr);
        winningRemoteCids.add(cid);
      }

      for (const [rawCid, cm] of rnMeta.entries()) {
        const cid =
          rawCid === SAFETY_MONITOR_UNATTRIBUTED_CID
            ? `${SAFETY_MONITOR_UNATTRIBUTED_CID}:${nodeId}`
            : rawCid;
        if (mergedMeta.has(cid) && !winningRemoteCids.has(cid)) {
          continue;
        }
        const mappedPid = rewriteRemoteProjectId(cm.project_id, nodeId, remaps);
        mergedMeta.set(cid, {
          cid,
          title:
            String(cm.title || "") ||
            (rawCid === SAFETY_MONITOR_UNATTRIBUTED_CID ? "Safety Monitors (Unattributed)" : ""),
          parent_id: String(cm.parent_id || ""),
          agent_name: String(cm.agent_name || ""),
          workspace_uris: String(cm.workspace_uris || ""),
          project_id: mappedPid,
          project_name: String(cm.project_name || ""),
          node_id: nodeId,
          node_label: nodeLabel,
        });
      }

      for (const cid of winningRemoteCids) {
        if (!mergedMeta.has(cid) || mergedMeta.get(cid)?.node_id !== nodeId) {
          mergedMeta.set(cid, {
            cid,
            title: cid.startsWith(`${SAFETY_MONITOR_UNATTRIBUTED_CID}:`)
              ? "Safety Monitors (Unattributed)"
              : "",
            parent_id: "",
            agent_name: "",
            workspace_uris: "",
            project_id: "",
            project_name: "",
            node_id: nodeId,
            node_label: nodeLabel,
          });
        }
      }
    }

    const { deduped, dropped } = dedupeRawTranscripts(mergedRaw, mergedMeta);
    const scanMs = Math.round((performance.now() - t0) * 100) / 100;

    this._cachedProjects = mergedProjects;
    this._cacheKey = key;
    this._cachedResult = {
      transcripts: deduped,
      meta: mergedMeta,
      scanInfo: {
        scan_ms: Math.round(((localRaw.scanMs || 0) + scanMs) * 100) / 100,
        scanned_at: toIsoUtc(Date.now()),
        transcript_count: deduped.size,
        metadata_count: mergedMeta.size,
        deduped_steps: dropped,
      },
    };
    return this._cachedResult;
  }

  getProjects() {
    this._ensureMerged();
    return new Map(this._cachedProjects);
  }

  refresh() {
    return this._ensureMerged();
  }
}
