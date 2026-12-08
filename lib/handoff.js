import fs from "node:fs";
import path from "node:path";
import { pickModelRates } from "./pricing.js";
import { contractHome } from "./config.js";
import { getBrainSessionDir } from "./workspace.js";

export const HANDOFF_MODES = {
  compact: { maxChars: 12_000, recentTurns: 3, label: "Compact (~3K tok)" },
  balanced: { maxChars: 32_000, recentTurns: 6, label: "Balanced (~8K tok)" },
  deep: { maxChars: 80_000, recentTurns: 14, label: "Deep (~20K tok)" },
};

const HANDOFF_ENVELOPE_RE = /<agyremote_handoff\b[^>]*>[\s\S]*?<\/agyremote_handoff>\s*/gi;
const PRIORITY_ARTIFACTS = ["implementation_plan.md", "task.md", "walkthrough.md"];
const MAX_ARTIFACTS = 6;
const MAX_ARTIFACT_BYTES = 24 * 1024;

export function wrapHandoffEnvelope(markdown, { fromProvider = "agy", toProvider = "opencode" } = {}) {
  const clean = String(markdown || "").trim();
  if (!clean) return "";
  const from = String(fromProvider || "agy").replace(/[^a-zA-Z0-9_-]/g, "") || "agy";
  const to = String(toProvider || "opencode").replace(/[^a-zA-Z0-9_-]/g, "") || "opencode";
  return `<agyremote_handoff from="${from}" to="${to}">\n${clean}\n</agyremote_handoff>`;
}

export function stripHandoffEnvelope(text) {
  const raw = String(text || "");
  if (!raw.includes("<agyremote_handoff")) return raw;
  return raw.replace(HANDOFF_ENVELOPE_RE, "").trimStart();
}

export function estimateHandoffTokens(markdown) {
  const clean = String(markdown || "").trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

export function estimateHandoffCost({ targetProvider = "agy", targetModel = "", estTokens = 0 } = {}) {
  const tokens = Number(estTokens || 0);
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return { estCostUsd: 0, costKind: "free" };
  }
  const prov = targetProvider || "agy";
  if (prov === "opencode") {
    const modelStr = String(targetModel || "").trim().toLowerCase();
    if (
      !modelStr ||
      /:free$|-free$/i.test(modelStr) ||
      (modelStr.startsWith("opencode/") && modelStr.includes("free"))
    ) {
      return { estCostUsd: 0, costKind: "free" };
    }
    return { estCostUsd: null, costKind: "pending_live" };
  }
  const rates = pickModelRates(targetModel || "gemini-4-neon") || pickModelRates("gemini-4-neon");
  if (!rates || !Number.isFinite(rates.input)) {
    return { estCostUsd: null, costKind: "pending_live" };
  }
  return {
    estCostUsd: (tokens / 1_000_000) * rates.input,
    costKind: "estimated_api",
  };
}

export function discoverSessionArtifacts(sessionId, { geminiRoot } = {}) {
  const brainDir = getBrainSessionDir(sessionId, { geminiRoot });
  if (!brainDir) return [];
  let entries;
  try {
    entries = fs.readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith(".md") || ent.name.startsWith(".")) continue;
    try {
      const st = fs.statSync(path.join(brainDir, ent.name));
      files.push({
        name: ent.name,
        bytes: st.size,
        defaultSelected: ent.name === "implementation_plan.md" || ent.name === "task.md",
      });
    } catch {
      // Ignore unreadable file
    }
  }
  files.sort((a, b) => {
    const ia = PRIORITY_ARTIFACTS.indexOf(a.name);
    const ib = PRIORITY_ARTIFACTS.indexOf(b.name);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.name.localeCompare(b.name);
  });
  return files.slice(0, MAX_ARTIFACTS);
}

export function readSessionArtifactsContent(sessionId, artifactNames = [], { geminiRoot } = {}) {
  const brainDir = getBrainSessionDir(sessionId, { geminiRoot });
  if (!brainDir || !Array.isArray(artifactNames) || !artifactNames.length) return [];
  const out = [];
  const seen = new Set();
  for (const rawName of artifactNames) {
    const name = String(rawName || "").trim();
    if (!name || seen.has(name) || name.includes("/") || name.includes("\\") || name.includes("\0") || !name.endsWith(".md")) {
      continue;
    }
    seen.add(name);
    try {
      const fullPath = path.join(brainDir, name);
      const st = fs.statSync(fullPath);
      if (!st.isFile()) continue;
      let content = fs.readFileSync(fullPath, "utf8");
      let truncated = false;
      if (content.length > MAX_ARTIFACT_BYTES) {
        content = content.slice(0, MAX_ARTIFACT_BYTES) + "\n...[truncated]";
        truncated = true;
      }
      out.push({ name, content: content.trim(), truncated });
    } catch {
      // Ignore missing artifact
    }
    if (out.length >= MAX_ARTIFACTS) break;
  }
  return out;
}

function providerDisplayLabel(provider) {
  return provider === "opencode" ? "OpenCode" : "Antigravity";
}

function clampText(text, maxLen) {
  const s = String(text || "").trim();
  if (!s) return "";
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 16)).trimEnd()}\n...[truncated]`;
}

function groupMessagesIntoTurns(messages) {
  const turns = [];
  let current = null;
  let visibleCount = 0;
  for (const m of messages || []) {
    if (!m || typeof m !== "object") continue;
    if (m.role === "provider_switch" || m.role === "compaction") continue;
    visibleCount += 1;
    if (m.role === "user") {
      if (current) turns.push(current);
      current = {
        userText: stripHandoffEnvelope(m.text || "").trim(),
        attachments: Array.isArray(m.attachments) ? m.attachments : [],
        blocks: [],
      };
    } else if (m.role === "assistant") {
      if (!current) {
        current = { userText: "", attachments: [], blocks: [] };
      }
      if (Array.isArray(m.blocks)) {
        current.blocks.push(...m.blocks);
      }
    }
  }
  if (current) turns.push(current);
  return { turns, visibleCount };
}

function collectTurnFacts(turn, editedFilesSet) {
  const reads = [];
  const edits = [];
  const cmds = [];
  const proseParts = [];

  for (const blk of turn.blocks || []) {
    if (!blk || blk.type === "thinking") continue;
    if (blk.type === "reads") {
      for (const it of blk.items || []) {
        const f = it.file || it.path || "";
        if (f && !reads.includes(f)) reads.push(f);
      }
    } else if (blk.type === "edit") {
      const f = blk.file || blk.path || "";
      if (f) {
        edits.push(`${f}${blk.addCount || blk.delCount ? ` (+${blk.addCount || 0}/-${blk.delCount || 0})` : ""}`);
        editedFilesSet.add(f);
      }
    } else if (blk.type === "commands") {
      for (const it of blk.items || []) {
        if (it.command) {
          const code = it.exitCode !== null && it.exitCode !== undefined ? ` [exit ${it.exitCode}]` : "";
          cmds.push(`${it.command}${code}`);
        }
      }
    } else if (blk.type === "prose" && blk.markdown) {
      proseParts.push(String(blk.markdown).trim());
    }
  }

  return {
    reads,
    edits,
    cmds,
    prose: proseParts.join("\n\n").trim(),
  };
}

function formatCondensedTurn(turn, idx, editedFilesSet) {
  const facts = collectTurnFacts(turn, editedFilesSet);
  const lines = [`- **Turn ${idx + 1}**`];
  if (turn.userText) {
    lines.push(`  - User: ${clampText(turn.userText.replace(/\s+/g, " "), 240)}`);
  }
  if (facts.reads.length) {
    lines.push(`  - Read: ${facts.reads.slice(0, 10).join(", ")}${facts.reads.length > 10 ? ", ..." : ""}`);
  }
  if (facts.edits.length) {
    lines.push(`  - Edited: ${facts.edits.slice(0, 10).join(", ")}${facts.edits.length > 10 ? ", ..." : ""}`);
  }
  if (facts.cmds.length) {
    lines.push(`  - Commands: ${facts.cmds.slice(0, 6).map((c) => `\`${clampText(c, 90)}\``).join("; ")}`);
  }
  if (facts.prose) {
    lines.push(`  - Conclusion: ${clampText(facts.prose.replace(/\s+/g, " "), 400)}`);
  }
  return lines.join("\n");
}

function formatVerbatimTurn(turn, idx, editedFilesSet) {
  const facts = collectTurnFacts(turn, editedFilesSet);
  const lines = [`### Turn ${idx + 1}`];
  if (turn.userText) {
    lines.push(`**User:** ${clampText(turn.userText, 2400)}`);
  }
  const actions = [];
  if (facts.reads.length) actions.push(`Read: ${facts.reads.slice(0, 12).join(", ")}`);
  if (facts.edits.length) actions.push(`Edited: ${facts.edits.slice(0, 12).join(", ")}`);
  if (facts.cmds.length) actions.push(`Commands: ${facts.cmds.slice(0, 8).map((c) => `\`${clampText(c, 100)}\``).join("; ")}`);
  if (actions.length) {
    lines.push(`**Actions:** ${actions.join(" | ")}`);
  }
  if (facts.prose) {
    lines.push(`**Assistant:**\n${clampText(facts.prose, 4000)}`);
  }
  return lines.join("\n\n");
}

export function buildHandoffBrief({
  fromProvider = "agy",
  toProvider = "opencode",
  fromModelLabel = "",
  toModelLabel = "",
  cwd = "",
  additionalDirectories = [],
  gitSummary = null,
  messages = [],
  artifacts = [],
  mode = "balanced",
  maxChars = null,
  isDelta = false,
  isFork = false,
  sourceTitle = "",
} = {}) {
  const modeSpec = HANDOFF_MODES[mode] || HANDOFF_MODES.balanced;
  const budget =
    Number.isFinite(Number(maxChars)) && Number(maxChars) >= 500
      ? Number(maxChars)
      : modeSpec.maxChars;

  const { turns, visibleCount } = groupMessagesIntoTurns(messages);
  const editedFilesSet = new Set();
  for (const t of turns) collectTurnFacts(t, editedFilesSet);

  // Extract latest plan & checklist across messages
  let latestPlan = "";
  let latestChecklist = null;
  for (const m of messages || []) {
    if (!m || !Array.isArray(m.blocks)) continue;
    for (const blk of m.blocks) {
      if (blk?.type === "plan_mode" && blk.body && String(blk.body).trim()) {
        latestPlan = String(blk.body).trim();
      } else if (blk?.type === "checklist" && Array.isArray(blk.steps) && blk.steps.length) {
        latestChecklist = blk.steps;
      }
    }
  }

  // 1. Header
  const headerLines = isFork
    ? [
        "# Conversation Fork Context",
        `- **Forked from:** ${sourceTitle || "Previous conversation"}`,
        `- **Provider:** ${providerDisplayLabel(toProvider)}${fromModelLabel ? ` (${fromModelLabel})` : ""}`,
        `- **Workspace:** ${cwd ? contractHome(cwd) : "(none)"}`,
        "- **Note:** Continue from this branched state without repeating already-completed work unless requested.",
      ]
    : [
        isDelta ? "# Conversation Handoff Brief (Delta Update)" : "# Conversation Handoff Brief",
        `- **From:** ${providerDisplayLabel(fromProvider)}${fromModelLabel ? ` (${fromModelLabel})` : ""}`,
        `- **To:** ${providerDisplayLabel(toProvider)}${toModelLabel ? ` (${toModelLabel})` : ""}`,
        `- **Workspace:** ${cwd ? contractHome(cwd) : "(none)"}`,
      ];
  if (!isFork && isDelta) {
    headerLines.push(
      `- **Scope:** Resuming existing ${providerDisplayLabel(toProvider)} session — covers only turns since you last left this session.`,
    );
  }
  if (Array.isArray(additionalDirectories) && additionalDirectories.length) {
    headerLines.push(`- **Additional directories:** ${additionalDirectories.map(contractHome).join(", ")}`);
  }
  if (gitSummary?.isGitRepo) {
    const modArr = gitSummary.modifiedFiles ? [...gitSummary.modifiedFiles] : [];
    const modPreview = modArr.length
      ? `; modified (${modArr.length}): ${modArr.slice(0, 12).join(", ")}${modArr.length > 12 ? ", ..." : ""}`
      : " (clean)";
    headerLines.push(`- **Git:** \`${gitSummary.branch || "HEAD"}\`${modPreview}`);
  }
  const headerSection = headerLines.join("\n");

  // 2. Plan & Checklist (capped at 25% of budget so turns retain priority)
  let planSection = "";
  const planParts = [];
  if (latestChecklist?.length) {
    const stepLines = latestChecklist.map((s) => `- [${s.status === "done" ? "x" : " "}] ${s.title || ""} (${s.status || "pending"})`);
    planParts.push(`### Active Checklist\n${stepLines.join("\n")}`);
  }
  if (latestPlan) {
    planParts.push(`### Active Plan\n${clampText(latestPlan, Math.max(800, Math.floor(budget * 0.25)))}`);
  }
  if (planParts.length) {
    planSection = `## Plan & Progress\n${planParts.join("\n\n")}`;
  }

  // Reserve >= 45% of remaining budget for turns before packing artifacts
  const fixedLen = headerSection.length + (planSection ? planSection.length + 2 : 0);
  const turnReserve = Math.floor(Math.max(0, budget - fixedLen) * 0.45);
  const maxArtifactsBudget = Math.max(0, budget - fixedLen - turnReserve);

  let artifactsSection = "";
  const artifactsIncluded = [];
  if (Array.isArray(artifacts) && artifacts.length && maxArtifactsBudget > 120) {
    const artChunks = ["## Selected Artifacts"];
    let usedArtChars = artChunks[0].length;
    for (const art of artifacts) {
      if (!art?.name || !art.content) continue;
      const avail = maxArtifactsBudget - usedArtChars - 32;
      if (avail < 120) break;
      const body = clampText(art.content, Math.min(8000, avail));
      const chunk = `### ${art.name}\n${body}`;
      artChunks.push(chunk);
      usedArtChars += chunk.length + 2;
      artifactsIncluded.push(art.name);
    }
    if (artifactsIncluded.length) {
      artifactsSection = artChunks.join("\n\n");
    }
  }

  const recentStartIdx = Math.max(0, turns.length - modeSpec.recentTurns);
  const earlierTurns = turns.slice(0, recentStartIdx);
  const recentTurns = turns.slice(recentStartIdx);

  const prefixParts = [headerSection];
  if (planSection) prefixParts.push(planSection);
  if (artifactsSection) prefixParts.push(artifactsSection);
  const prefixText = prefixParts.join("\n\n");

  let remainingForTurns = Math.max(0, budget - prefixText.length - 4);
  const chosenRecent = [];
  for (let i = recentTurns.length - 1; i >= 0; i--) {
    const formatted = formatVerbatimTurn(recentTurns[i], recentStartIdx + i, editedFilesSet);
    const needed = formatted.length + (chosenRecent.length ? 2 : 24);
    if (needed <= remainingForTurns || !chosenRecent.length) {
      chosenRecent.unshift(formatted);
      remainingForTurns = Math.max(0, remainingForTurns - needed);
    } else {
      break;
    }
  }

  const chosenEarlier = [];
  for (let i = earlierTurns.length - 1; i >= 0; i--) {
    const formatted = formatCondensedTurn(earlierTurns[i], i, editedFilesSet);
    const needed = formatted.length + (chosenEarlier.length ? 1 : 32);
    if (needed <= remainingForTurns) {
      chosenEarlier.unshift(formatted);
      remainingForTurns = Math.max(0, remainingForTurns - needed);
    } else {
      break;
    }
  }

  const sections = [...prefixParts];
  if (chosenEarlier.length) {
    sections.push(`## Earlier Turns (Condensed)\n${chosenEarlier.join("\n")}`);
  }
  if (chosenRecent.length) {
    sections.push(`## Recent Turns\n${chosenRecent.join("\n\n")}`);
  }

  let markdown = sections.join("\n\n").trim();
  if (markdown.length > budget) {
    markdown = `${markdown.slice(0, Math.max(0, budget - 16)).trimEnd()}\n...[truncated]`;
  }

  const includedTurns = chosenEarlier.length + chosenRecent.length;
  const omittedTurns = Math.max(0, turns.length - includedTurns);
  const includedMessages = turns.length > 0
    ? Math.max(0, Math.round((includedTurns / turns.length) * visibleCount))
    : 0;

  return {
    markdown,
    stats: {
      totalMessages: visibleCount,
      includedMessages,
      omittedMessages: Math.max(0, visibleCount - includedMessages),
      omittedTurns,
      charCount: markdown.length,
      estTokens: estimateHandoffTokens(markdown),
      filesEdited: [...editedFilesSet],
      artifactsIncluded,
      isDelta: Boolean(isDelta),
    },
  };
}
