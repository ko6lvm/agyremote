import { SAFETY_MONITOR_UNATTRIBUTED_CID, attachMonitorEvents, dedupeRawTranscripts } from "./usage.js";
import { fsPathToFileUri } from "./projects.js";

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
  constructor({ localStore, nodeRegistry = null, chatMetaStore = null, stateStore = null, localLabel = "" } = {}) {
    this.localStore = localStore;
    this.nodeRegistry = nodeRegistry;
    this.chatMetaStore = chatMetaStore || localStore?.chatMetaStore || null;
    this.stateStore = stateStore || localStore?.stateStore || null;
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
    const seenIds = new Set(["local"]);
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
        seenIds.add(n.id);
        out.push({
          nodeId: n.id,
          label: n.label || n.id,
          online: Boolean(n.online),
          syncedAt: n.lastUsageSyncAt || null,
          skippedTranscriptCount: Number(n.usageScan?.skippedTranscriptCount || 0),
        });
      }
    }
    if (this.stateStore) {
      const summaries =
        typeof this.stateStore.getRetiredNodeSummaries === "function"
          ? this.stateStore.getRetiredNodeSummaries()
          : Array.from(this.stateStore.loadUsageLedger().transcripts.values());
      for (const tr of summaries) {
        const nid = tr?.nodeId;
        if (!nid || seenIds.has(nid)) continue;
        seenIds.add(nid);
        out.push({
          nodeId: nid,
          label: tr.nodeLabel || nid,
          online: false,
          retired: true,
          syncedAt: tr.deletedOnDiskAt || null,
          skippedTranscriptCount: 0,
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
    const stateVer = Number(this.stateStore?.version || 0);
    const label = this.localLabel;
    const key = `${localRaw.rawVersion}:${usageVer}:${nodesVer}:${stateVer}:${label}`;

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

    const activeRemoteNodes =
      typeof this.nodeRegistry?.getAllCachedNodeUsage === "function"
        ? this.nodeRegistry.getAllCachedNodeUsage()
        : [];
    const activeRemoteIds = new Set(activeRemoteNodes.map((n) => n?.nodeId).filter(Boolean));

    const retiredNodes = [];
    if (this.stateStore) {
      const fullLedger = this.stateStore.loadUsageLedger();
      const byRetiredNode = new Map();
      const ensureBucket = (nid, nLabel = "") => {
        if (!byRetiredNode.has(nid)) {
          byRetiredNode.set(nid, {
            nodeId: nid,
            label: nLabel || nid,
            online: false,
            syncedAt: null,
            projectsById: new Map(),
            rawTranscripts: new Map(),
            meta: new Map(),
            monitorEvents: [],
          });
        } else if (nLabel && byRetiredNode.get(nid).label === nid) {
          byRetiredNode.get(nid).label = nLabel;
        }
        return byRetiredNode.get(nid);
      };

      for (const [cid, tr] of fullLedger.transcripts.entries()) {
        const nid = tr?.nodeId;
        if (!nid || nid === "local" || activeRemoteIds.has(nid)) continue;
        const b = ensureBucket(nid, tr.nodeLabel);
        b.rawTranscripts.set(cid, tr);
      }
      for (const [cid, cm] of fullLedger.meta.entries()) {
        const nid = cm?.node_id;
        if (!nid || nid === "local" || activeRemoteIds.has(nid)) continue;
        const b = ensureBucket(nid, cm.node_label);
        b.meta.set(cid, cm);
      }
      for (const ev of fullLedger.monitorEvents) {
        const nid = ev?.node_id;
        if (!nid || nid === "local" || activeRemoteIds.has(nid)) continue;
        ensureBucket(nid).monitorEvents.push(ev);
      }
      for (const p of fullLedger.projects.values()) {
        if (!p?.nodeId || p.nodeId === "local" || activeRemoteIds.has(p.nodeId)) continue;
        const b = ensureBucket(p.nodeId, p.nodeLabel);
        const rawExtId = p.externalId || p.id;
        b.projectsById.set(rawExtId, {
          id: rawExtId,
          name: p.name,
          workspace_uris: (p.workspacePaths || []).map((wp) => fsPathToFileUri(wp)).filter(Boolean),
          deletedOnDisk: Boolean(p.deletedOnDiskAt),
          deletedOnDiskAt: p.deletedOnDiskAt || null,
          mergedIntoId: p.mergedIntoId || null,
        });
      }
      for (const b of byRetiredNode.values()) {
        if (b.monitorEvents.length) {
          const { combinedTranscripts, combinedMeta } = attachMonitorEvents(
            b.rawTranscripts,
            b.meta,
            b.monitorEvents,
          );
          b.rawTranscripts = combinedTranscripts;
          b.meta = combinedMeta;
        }
        retiredNodes.push(b);
      }
    }

    const remoteNodes = [...activeRemoteNodes, ...retiredNodes];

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
              ...(rp.deletedOnDisk || rp.deleted_on_disk_at || rp.deletedOnDiskAt
                ? {
                    deletedOnDisk: true,
                    deletedOnDiskAt: rp.deleted_on_disk_at || rp.deletedOnDiskAt || null,
                  }
                : {}),
              ...(rp.mergedIntoId ? { mergedIntoId: rp.mergedIntoId } : {}),
            });
          } else {
            const curProj = mergedProjects.get(mappedPid);
            if (curProj && !rp.deletedOnDisk && !rp.deleted_on_disk_at && !rp.deletedOnDiskAt) {
              curProj.deletedOnDisk = false;
              curProj.deletedOnDiskAt = null;
            }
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
          const winner = preferRemote ? normalizedTr : existingTr;
          const loser = preferRemote ? existingTr : normalizedTr;
          const winnerMonIds = new Set(
            (winner.steps || []).filter((s) => s?.monitor_id).map((s) => s.monitor_id),
          );
          const extraMonSteps = (loser.steps || []).filter(
            (s) =>
              (s?.step_type === "SAFETY_MONITOR" || s?.is_monitor) &&
              (!s.monitor_id || !winnerMonIds.has(s.monitor_id)),
          );
          if (!preferRemote && !extraMonSteps.length) continue;
          const mergedDeletedOnDisk = Boolean(existingTr.deletedOnDisk && normalizedTr.deletedOnDisk);
          const mergedTr = extraMonSteps.length
            ? (() => {
                const steps = [...(winner.steps || []), ...extraMonSteps].sort(
                  (a, b) => a.ts_ms - b.ts_ms,
                );
                return {
                  ...winner,
                  deletedOnDisk: mergedDeletedOnDisk,
                  firstTsMs: steps.length ? steps[0].ts_ms : winner.firstTsMs,
                  lastTsMs: steps.length ? steps[steps.length - 1].ts_ms : winner.lastTsMs,
                  steps,
                };
              })()
            : winner.deletedOnDisk === mergedDeletedOnDisk
              ? winner
              : { ...winner, deletedOnDisk: mergedDeletedOnDisk };
          mergedRaw.set(cid, mergedTr);
          if (preferRemote) winningRemoteCids.add(cid);
          continue;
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

    if (this.stateStore) {
      for (const sp of this.stateStore.listProjects({ includeHidden: true, includeMerged: true })) {
        if (!sp || sp.nodeId === "local") continue;
        const rawExt = sp.externalId || sp.id;
        const candidateKeys =
          rawExt === "default-cli-project"
            ? [`node:${sp.nodeId}:default-cli-project`, sp.id]
            : [sp.id, rawExt, `node:${sp.nodeId}:${rawExt}`];
        let matchedKey = candidateKeys.find((k) => mergedProjects.has(k)) || null;
        if (matchedKey) {
          const cur = mergedProjects.get(matchedKey);
          cur.name = sp.name;
          if (sp.mergedIntoId) cur.mergedIntoId = sp.mergedIntoId;
          if (sp.hidden) cur.hidden = true;
          if (sp.deletedOnDiskAt) {
            cur.deletedOnDisk = true;
            cur.deletedOnDiskAt = sp.deletedOnDiskAt;
          }
        } else if (!sp.mergedIntoId) {
          mergedProjects.set(sp.id, {
            id: sp.id,
            name: sp.name,
            workspace_uris: (sp.workspacePaths || []).map((wp) => fsPathToFileUri(wp)).filter(Boolean),
            ...(sp.hidden ? { hidden: true } : {}),
            ...(sp.deletedOnDiskAt ? { deletedOnDisk: true, deletedOnDiskAt: sp.deletedOnDiskAt } : {}),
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
      projectsById: mergedProjects,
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
