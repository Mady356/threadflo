/** Compact status for a confirmed purchase or sale. Never starts a sync. */
export type AccountingLabel = "Queued" | "Synced" | "Needs attention" | "Not connected";

const SYNCED = new Set(["completed", "verified", "already_present"]);
const ATTENTION = new Set(["blocked", "failed", "cancelled", "uncertain", "paused", "unknown"]);
const QUEUED = new Set(["pending", "checking", "queued", "running", "not_queued"]);

export function accountingLabel(input: {
  connected?: boolean;
  status?: string | null;
  automatic?: boolean;
}): AccountingLabel {
  if (input.connected === false) return "Not connected";
  const status = String(input.status || "");
  if (SYNCED.has(status)) return "Synced";
  if (ATTENTION.has(status)) return "Needs attention";
  if (status === "unavailable") return "Not connected";
  if (QUEUED.has(status)) return input.automatic === false && status === "not_queued" ? "Not connected" : "Queued";
  return input.connected ? "Queued" : "Not connected";
}

/** The attention state wins, then queued, then synced. */
export function accountingLabelFor(items: { status?: string | null }[], connected = true): AccountingLabel {
  const labels = items.map((item) => accountingLabel({ connected, status: item.status, automatic: true }));
  if (labels.includes("Needs attention")) return "Needs attention";
  if (labels.includes("Queued")) return "Queued";
  if (labels.includes("Synced")) return "Synced";
  return connected ? "Queued" : "Not connected";
}
