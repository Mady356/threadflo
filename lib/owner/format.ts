/** Compact INR for Owner insights (lakhs / crores when useful). */
export function formatOwnerInr(amount: number, opts?: { compact?: boolean }): string {
  const n = Math.round(Number(amount) || 0);
  if (opts?.compact !== false) {
    if (Math.abs(n) >= 10_000_000) {
      const cr = n / 10_000_000;
      return `₹${cr % 1 === 0 ? cr.toFixed(0) : cr.toFixed(1)}Cr`;
    }
    if (Math.abs(n) >= 100_000) {
      const lakh = n / 100_000;
      return `₹${lakh % 1 === 0 ? lakh.toFixed(0) : lakh.toFixed(1)}L`;
    }
  }
  return `₹${n.toLocaleString("en-IN")}`;
}

export function formatOwnerPct(value: number, digits = 0) {
  return `${(Number(value) || 0).toFixed(digits)}%`;
}

export function daysBetween(fromIso: string | null | undefined, to = new Date()) {
  if (!fromIso) return null;
  const from = Date.parse(fromIso);
  if (!Number.isFinite(from)) return null;
  return Math.max(0, Math.floor((to.getTime() - from) / 86_400_000));
}

export function greetingForNow(date = new Date()) {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}
