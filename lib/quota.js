function formatResetSeconds(secondsUntilReset) {
  const sec = Number(secondsUntilReset);
  if (!Number.isFinite(sec) || sec <= 0) return "Resets soon";
  const totalMins = Math.round(sec / 60);
  const days = Math.floor(totalMins / (24 * 60));
  const hours = Math.floor((totalMins % (24 * 60)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return `Resets in ${days}d ${hours}h`;
  if (hours > 0) return `Resets in ${hours}h ${mins}m`;
  return `Resets in ${Math.max(1, mins)}m`;
}

function formatBucketLabel(b) {
  const poolLabel = b.pool === "gemini" ? "Gemini" : "Claude / 3P";
  const winLabel = b.window === "5h" ? "5h" : b.window === "weekly" ? "Weekly" : b.window || "";
  return winLabel ? `${poolLabel} ${winLabel}` : b.name || b.id;
}

function formatBurnLabel(b) {
  if (!b.window_active) return "Idle";
  const burned = Number(b.burned_usd || 0);
  const cap = b.implied_cap_usd != null ? Number(b.implied_cap_usd) : null;
  if (cap && cap > 0) {
    return `$${burned.toFixed(2)} / ~$${cap.toFixed(0)}`;
  }
  return `$${burned.toFixed(2)} burned`;
}

export function normalizeQuotaPayload(raw) {
  if (!raw || typeof raw !== "object") {
    return { available: false, buckets: [] };
  }
  const buckets = Array.isArray(raw.buckets)
    ? raw.buckets.map((b) => ({
        id: b.id,
        label: formatBucketLabel(b),
        pool: b.pool,
        window: b.window,
        remainingPct: Math.max(0, Math.min(100, Math.round(Number(b.remaining_pct ?? 100)))),
        resetTime: b.reset_time || null,
        resetLabel: formatResetSeconds(b.seconds_until_reset),
        burnLabel: formatBurnLabel(b),
        burnedUsd: Number(b.burned_usd || 0),
        impliedCapUsd: b.implied_cap_usd != null ? Number(b.implied_cap_usd) : null,
        windowActive: Boolean(b.window_active),
      }))
    : [];

  return {
    available: Boolean(raw.available && buckets.length > 0),
    agyInstalled: Boolean(raw.agy_installed),
    stale: Boolean(raw.stale),
    refreshing: Boolean(raw.refreshing),
    fetchedAt: raw.fetched_at || null,
    source: raw.source || null,
    ttlSeconds: raw.ttl_seconds ?? null,
    lastError: raw.last_error || null,
    buckets,
  };
}

function buildHeaders(cfg, extra = {}) {
  const headers = { Accept: "application/json", ...extra };
  const pw = cfg?.quotatrackerPassword || process.env.QUOTATRACKER_PASSWORD || "";
  if (pw) {
    headers.Authorization = `Bearer ${pw}`;
  }
  return headers;
}

function resolveBaseUrl(cfg) {
  const raw = cfg?.quotatrackerUrl || "http://127.0.0.1:5001";
  return raw.replace(/\/+$/, "");
}

async function requestQuotaTracker(cfg, urlPath, { method = "GET", timeoutMs = 5000 } = {}) {
  const baseUrl = resolveBaseUrl(cfg);
  const fullUrl = `${baseUrl}${urlPath}`;
  let res;
  try {
    res = await fetch(fullUrl, {
      method,
      headers: buildHeaders(cfg),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    return {
      available: false,
      unreachable: true,
      authRequired: false,
      url: baseUrl,
      error: `QuotaTracker unreachable at ${baseUrl} (${err?.name === "TimeoutError" ? "timeout" : err?.message || "connection failed"})`,
      buckets: [],
    };
  }

  if (res.status === 401 || res.status === 403) {
    return {
      available: false,
      unreachable: false,
      authRequired: true,
      url: baseUrl,
      error: "QuotaTracker requires authentication. Enter your QuotaTracker password in Settings → ACP & Quota.",
      buckets: [],
    };
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (res.status >= 500) {
    const snap = body?.snapshot ? normalizeQuotaPayload(body.snapshot) : { available: false, buckets: [] };
    return {
      ...snap,
      unreachable: false,
      authRequired: false,
      url: baseUrl,
      error: body?.error || `QuotaTracker returned HTTP ${res.status}`,
    };
  }

  if (!res.ok || !body) {
    return {
      available: false,
      unreachable: false,
      authRequired: false,
      url: baseUrl,
      error: body?.error || `QuotaTracker returned HTTP ${res.status}`,
      buckets: [],
    };
  }

  return {
    ...normalizeQuotaPayload(body),
    unreachable: false,
    authRequired: false,
    url: baseUrl,
    error: body.last_error || null,
  };
}

export async function getQuotaSnapshot(cfg) {
  return requestQuotaTracker(cfg, "/api/live-quota?refresh=0", {
    method: "GET",
    timeoutMs: 5000,
  });
}

export async function syncQuotaSnapshot(cfg) {
  return requestQuotaTracker(cfg, "/api/live-quota/refresh", {
    method: "POST",
    timeoutMs: 25000,
  });
}
