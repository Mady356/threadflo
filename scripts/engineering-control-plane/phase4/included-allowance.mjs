const subscription = new Set(["plus", "pro", "prolite", "promax", "team", "business", "self_serve_business_prolite", "edu", "edu_plus", "edu_pro"]);

export const codexQuota = limits => limits?.rateLimitsByLimitId?.codex ?? limits?.rateLimits;
export function includedAllowance(account, limits, now = Date.now()) {
  const identity = account?.account;
  if (identity?.type !== "chatgpt" || !subscription.has(identity.planType)) {
    const reason = identity?.type === "apiKey" ? "api_key_session"
      : identity?.type === "chatgpt" ? "plan_unverified"
      : account?.account === null ? "signed_out" : "account_metadata_unavailable";
    return { state: "subscription_unverified", reason };
  }
  const quota = codexQuota(limits);
  if (!quota) return { state: "included_quota_unverified", reason: "usage_metadata_unavailable" };
  if ((quota.limitId && quota.limitId !== "codex") || quota.planType !== identity.planType ||
      quota.credits?.hasCredits !== false || quota.credits.unlimited !== false ||
      (quota.credits.balance != null && !/^0(?:\.0+)?$/.test(quota.credits.balance)) ||
      quota.rateLimitReachedType || quota.spendControlReached === true) return { state: "included_quota_unverified", reason: "included_quota_unconfirmed" };
  const valid = window => typeof window?.usedPercent === "number" && window.usedPercent >= 0 && window.usedPercent < 100 &&
    Number.isSafeInteger(window.resetsAt) && window.resetsAt > now / 1000;
  if (!valid(quota.primary) || (quota.secondary && !valid(quota.secondary))) return { state: "included_quota_unavailable", reason: "active_window_unavailable" };
  return { state: "included", checkedAt: new Date(now).toISOString(),
    primaryUsedPercent: quota.primary.usedPercent, secondaryUsedPercent: quota.secondary?.usedPercent ?? null };
}
