import { plural } from "./format";
import { getBridgeStore } from "./store";
import { TALLY_WRITES } from "./tally-review";
import type { BridgeContext, PrintJobRow } from "./types";

export type WeekSummary = { labels: number; labelsAtLeast: boolean; documents: number; entries: number };

const LIMIT = 1000;

/** What Bridge finished in the last 7 days. Test prints are left out, and nothing is estimated. */
export async function getWeekSummary(ctx: BridgeContext, now = Date.now()): Promise<WeekSummary> {
  const s = getBridgeStore();
  const done = { business_id: ctx.businessId, status: "completed", completed_at: { gte: new Date(now - 7 * 86400_000).toISOString() } };
  const [labelJobs, documents, entries] = await Promise.all([
    s.select<Pick<PrintJobRow, "labels_printed">>("print_jobs", { ...done, kind: "labels" }, { columns: "labels_printed", order: [{ column: "completed_at", ascending: false }], limit: LIMIT }),
    s.count("print_jobs", { ...done, kind: ["document", "receipt"] }),
    s.count("sync_jobs", { ...done, operation: TALLY_WRITES }),
  ]);
  return { labels: labelJobs.reduce((n, job) => n + Number(job.labels_printed || 0), 0), labelsAtLeast: labelJobs.length >= LIMIT, documents, entries };
}

/** "Printed 340 labels and posted 28 accounting entries." Null in a week with nothing to report. */
export function weekSentence(week: WeekSummary): string | null {
  const printed = [
    week.labels ? `${week.labelsAtLeast ? "at least " : ""}${plural(week.labels, "label")}` : "",
    week.documents ? plural(week.documents, "document") : "",
  ].filter(Boolean).join(" and ");
  const parts = [
    printed ? `printed ${printed}` : "",
    week.entries ? `posted ${plural(week.entries, "accounting entry", "accounting entries")}` : "",
  ].filter(Boolean);
  if (!parts.length) return null;
  const text = parts.join(", and ");
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}
