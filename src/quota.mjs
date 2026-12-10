export function normalizeUsage(event = {}) {
  return {
    inputTokens: Number.isFinite(event.inputTokens) ? event.inputTokens : null,
    outputTokens: Number.isFinite(event.outputTokens) ? event.outputTokens : null,
    cacheReadTokens: Number.isFinite(event.cacheReadTokens) ? event.cacheReadTokens : null,
    cacheWriteTokens: Number.isFinite(event.cacheWriteTokens) ? event.cacheWriteTokens : null,
    reasoningTokens: Number.isFinite(event.reasoningTokens) ? event.reasoningTokens : null,
    totalTokens: null,
    source: event.source || "provider",
  };
}

export function decideFallback({ role, quota, candidates = [], installedProviders = [] }) {
  if (!quota || quota.status !== "exhausted") return { action: quota?.status === "auth_required" || quota?.status === "permission_denied" ? "NEEDS_USER" : "WAITING_QUOTA", reason: "quota_not_confirmed_exhausted" };
  for (const candidate of candidates) {
    const provider = installedProviders.find((item) => item.id === candidate.provider && item.installed && item.authenticated);
    if (provider) return { action: "FALLBACK", role, provider: candidate.provider, model: candidate.model || null, effort: candidate.effort || null, reason: "quota_exhausted" };
  }
  return { action: "WAITING_QUOTA", role, reason: "no_verified_fallback" };
}

export function retryPlan({ resetAt = null, attempt = 0, baseMs = 30000, maxMs = 3600000, jitterMs = 0, graceMs = 60000, now = Date.now() }) {
  if (!resetAt) return { status: "NEEDS_USER", dueAt: null, attempt };
  const reset = Date.parse(resetAt);
  if (!Number.isFinite(reset)) return { status: "NEEDS_USER", dueAt: null, attempt };
  const backoff = Math.min(maxMs, baseMs * (2 ** Math.max(0, attempt)));
  const due = Math.max(reset + Math.max(0, graceMs), now + backoff + Math.max(0, jitterMs));
  return { status: "SCHEDULED", dueAt: new Date(due).toISOString(), attempt: attempt + 1 };
}
