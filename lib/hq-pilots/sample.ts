import { SIGNAL_NAMES, SNAPSHOT_SCHEMA_VERSION, PULSE_TIMEZONE, type PulseRow, type PulseSignal, type PulseSnapshot, type SignalName } from "@/lib/intelligence/pilot-pulse/types";
import { fallbackLabel } from "@/lib/intelligence/pilot-pulse/snapshot";
import { indiaDay, type Shop } from "./view";
import { linkOf, NOT_SENT, pilotsView, type Counts } from "./rules";

/**
 * Three invented shops, for the local design preview and for tests. Nothing here came from a real shop. The counts are
 * put through the same rules as real ones, so the preview shows what the page would really say about them.
 */

const FIRST = "5a3d0000-0000-4000-8000-000000000001", SECOND = "5a3d0000-0000-4000-8000-000000000002", THIRD = "5a3d0000-0000-4000-8000-000000000003";
const DAY_MS = 86_400_000;

export function sampleShops(now: string): Shop[] {
  const ago = (days: number) => indiaDay(Date.parse(now) - days * DAY_MS);
  const shop = (id: string, name: string, business: string, started: number): Shop =>
    ({ id, version: 1, name, business, kind: "real", startedOn: ago(started), agreedOn: ago(started + 2), lastActiveOn: null });
  return [
    shop("5a3d0000-0000-4000-8000-0000000000a1", "First shop", FIRST, 11),
    shop("5a3d0000-0000-4000-8000-0000000000a2", "Second shop", SECOND, 8),
    shop("5a3d0000-0000-4000-8000-0000000000a3", "Third shop", THIRD, 4),
  ];
}

export function sampleCounts(now: string): Counts {
  const at = Date.parse(now), ago = (days: number) => indiaDay(at - days * DAY_MS);
  const rows: Partial<Record<SignalName, PulseRow[]>> = {};
  const add = (name: SignalName, org: string, day: string | null, dims: Record<string, string>, n: Record<string, number | null>) => { (rows[name] ??= []).push({ org, day, dims, n }); };

  // First shop: busy, two things failing, purchases left half done.
  add("organisations", FIRST, ago(40), {}, { created_in_window: 0, is_demo: 0, members: 3 });
  add("people_active", FIRST, ago(0), { span: "window" }, { people: 3, active_days: 6 });
  for (const [days, count] of [[0, 3], [1, 4], [2, 2], [4, 5]]) add("purchase_receipts", FIRST, ago(days), { step: "posted" }, { purchases: count });
  add("saved_drafts", FIRST, ago(1), { form: "pe" }, { drafts: 16 });
  add("invoice_uploads", FIRST, ago(1), { status: "ready" }, { uploads: 12, pages: 15, timed: 12, ready_seconds_avg: 4 });
  add("invoice_extractions", FIRST, ago(1), { status: "ready" }, { extractions: 12, attempts: 12, timed: 12, seconds_avg: 18, seconds_p50: 16, seconds_p90: 27 });
  for (const [days, count] of [[0, 6], [1, 9], [3, 7]]) add("sales_visits", FIRST, ago(days), { status: "confirmed" }, { visits: count, with_invoice: count, paid_in_full: count, part_paid: 0, unpaid: 0, fulfilled: count });
  add("print_jobs", FIRST, ago(3), { kind: "labels", status: "completed", reason: "none", outcome: "none" }, { jobs: 5, labels_asked: 120, labels_printed: 120 });
  add("print_jobs", FIRST, ago(0), { kind: "labels", status: "failed", reason: "printer_offline", outcome: "none" }, { jobs: 2, labels_asked: 40, labels_printed: 0 });
  add("print_jobs", FIRST, ago(1), { kind: "labels", status: "failed", reason: "printer_offline", outcome: "none" }, { jobs: 1, labels_asked: 24, labels_printed: 0 });
  add("print_jobs", FIRST, ago(2), { kind: "labels", status: "failed", reason: "interrupted", outcome: "none" }, { jobs: 1, labels_asked: 30, labels_printed: 12 });
  add("connections", FIRST, ago(2), { source: "shop_or_payments", provider: "shopify", status: "error", reason: "none" }, { connections: 1, created_in_window: 0, quiet_over_7d: 0 });
  add("connections", FIRST, ago(0), { source: "bridge_device", provider: "windows", status: "paired", reason: "none" }, { connections: 1, created_in_window: 0, quiet_over_7d: 0 });
  add("open_drafts", FIRST, ago(9), { form: "pe" }, { open: 8, idle_over_7d: 6, idle_over_30d: 0, touched_in_window: 2 });
  for (const [milestone, days] of [["first_invoice_read", 11], ["first_purchase_posted", 11], ["first_sale", 10], ["first_label_printed", 9]] as const) add("milestones", FIRST, ago(days), { milestone }, { reached_in_window: 0 });

  // Second shop: selling and sending work out, entries held up on the way to the books, searches that find nothing.
  add("organisations", SECOND, ago(30), {}, { created_in_window: 0, is_demo: 0, members: 2 });
  add("people_active", SECOND, ago(0), { span: "window" }, { people: 2, active_days: 7 });
  for (const [days, count] of [[0, 8], [1, 11], [2, 12]]) add("sales_visits", SECOND, ago(days), { status: "confirmed" }, { visits: count, with_invoice: count, paid_in_full: count, part_paid: 0, unpaid: 0, fulfilled: count });
  add("job_work", SECOND, ago(2), { step: "issued" }, { records: 5 });
  add("job_work", SECOND, ago(0), { step: "received" }, { records: 3 });
  add("sync_outboxes", SECOND, ago(4), { outbox: "sale", status: "blocked" }, { entries: 3, created_in_window: 3, waiting_over_1d: 3 });
  add("connections", SECOND, ago(0), { source: "books_bridge", provider: "tally_prime", status: "connected", reason: "none" }, { connections: 1, created_in_window: 0, quiet_over_7d: 0 });
  add("search_results", SECOND, ago(0), {}, { searches: 30, zero_results: 11 });
  add("open_drafts", SECOND, ago(8), { form: "pe" }, { open: 5, idle_over_7d: 5, idle_over_30d: 0, touched_in_window: 0 });
  for (const [milestone, days] of [["first_invoice_read", 8], ["first_purchase_posted", 8], ["first_sale", 7], ["first_job_issued", 6], ["first_books_sync", 6]] as const) add("milestones", SECOND, ago(days), { milestone }, { reached_in_window: Number(days <= 6) });

  // Third shop: saved two purchases, then nothing for three days.
  add("organisations", THIRD, ago(6), {}, { created_in_window: 1, is_demo: 0, members: 1 });
  add("people_active", THIRD, ago(3), { span: "window" }, { people: 1, active_days: 2 });
  add("purchase_receipts", THIRD, ago(4), { step: "posted" }, { purchases: 1 });
  add("purchase_receipts", THIRD, ago(3), { step: "posted" }, { purchases: 1 });
  add("saved_drafts", THIRD, ago(4), { form: "pe" }, { drafts: 2 });
  add("milestones", THIRD, ago(4), { milestone: "first_purchase_posted" }, { reached_in_window: 1 });

  const signals: Partial<Record<SignalName, PulseSignal>> = {};
  for (const name of SIGNAL_NAMES) signals[name] = NOT_SENT.includes(name) ? { status: "missing", rows: [] } : { status: "ok", rows: rows[name] ?? [] };
  const from = new Date(Date.parse(ago(6) + "T00:00:00Z") - 330 * 60_000).toISOString();
  const snapshot: PulseSnapshot = { schemaVersion: SNAPSHOT_SCHEMA_VERSION, synthetic: true, generatedAt: new Date(at - 25 * 60_000).toISOString(), window: { from, to: new Date(at - 25 * 60_000).toISOString(), timezone: PULSE_TIMEZONE },
    organisations: [FIRST, SECOND, THIRD].map(id => ({ id, label: fallbackLabel(id), kind: "unknown" as const })), signals };
  return { snapshot, unread: {} };
}

/** The page over the invented shops. */
export function sampleView(now: string) {
  const at = Date.parse(now), earlier = (minutes: number) => new Date(at - minutes * 60_000).toISOString();
  const link = linkOf({ keyMadeAt: earlier(12 * 24 * 60), askedAt: earlier(25), reportedAt: earlier(25), failedAt: null, failedCode: null }, now);
  return pilotsView({ shops: sampleShops(now), counts: sampleCounts(now), seen: {}, link, now, sample: true });
}
