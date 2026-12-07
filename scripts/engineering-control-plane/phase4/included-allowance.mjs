const subscription = new Set(["plus", "pro", "prolite", "promax", "team", "business", "edu", "edu_plus", "edu_pro"]);

export function includedAllowance(account, limits, now = Date.now()) {
  const identity = account?.account;
  if (identity?.type !== "chatgpt" || !subscription.has(identity.planType)) return { state: "subscription_unverified" };
  const quota = limits?.rateLimitsByLimitId?.codex ?? limits?.rateLimits;
  if (!quota || (quota.limitId && quota.limitId !== "codex") || quota.planType !== identity.planType ||
      quota.credits?.hasCredits !== false || quota.credits.unlimited !== false ||
      (quota.credits.balance != null && !/^0(?:\.0+)?$/.test(quota.credits.balance)) ||
      quota.rateLimitReachedType || quota.spendControlReached === true) return { state: "included_quota_unverified" };
  const valid = window => typeof window?.usedPercent === "number" && window.usedPercent >= 0 && window.usedPercent < 100 &&
    Number.isSafeInteger(window.resetsAt) && window.resetsAt > now / 1000;
  if (!valid(quota.primary) || (quota.secondary && !valid(quota.secondary))) return { state: "included_quota_unavailable" };
  return { state: "included", checkedAt: new Date(now).toISOString(),
    primaryUsedPercent: quota.primary.usedPercent, secondaryUsedPercent: quota.secondary?.usedPercent ?? null };
}
