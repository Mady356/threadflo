import { canAccessModule } from "@/lib/auth-access";
import type { AppRole } from "@/lib/auth-types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { connectionScope } from "./connection-scope";
import { friendlyError } from "./messages";
import { automationGate, released, type AutomationMode } from "./review-gate";
import { BridgeError } from "./service";
import { getBridgeStore } from "./store";
import type { BridgeContext, ErpConnectionRow, SyncJobRow } from "./types";

type AutomationRow = { connection_id: string; connection_scope: string; enabled: boolean; mode?: string | null; released_through?: string | null };
type OutboxRow = { id: string; status: string; snapshot: any; created_at: string; error?: string | null; visit_id?: string; purchase_id?: string; kind?: string; record_id?: string };

const KIND_LABEL: Record<string, string> = {
  sale: "Sale", purchase: "Purchase", receipt: "Customer payment", refund: "Refund", supplier_payment: "Supplier payment",
  sales_return: "Customer return", purchase_return: "Return to supplier", purchase_adjustment: "Purchase price change",
};
const ENTRY_LIMIT = 50;
const PAGE = 500;
export const TALLY_WRITES = ["create_sale", "create_purchase", "create_return", "create_settlement"];

export type ReviewEntry = { id: string; kind: string; kindLabel: string; reference: string | null; amount: number | null; date: string | null; recordedAt: string };
export type TallyReview = {
  canManage: boolean;
  connections: {
    id: string;
    name: string;
    company: string | null;
    mode: AutomationMode;
    waiting: {
      count: number;
      entries: ReviewEntry[];
      more: number;
      /** Pass back when releasing: covers the entries counted here and nothing recorded later. */
      through: string | null;
    };
    needsReview: { count: number; entries: (ReviewEntry & { problem: string })[] };
    today: { accepted: number; failed: number; uncertain: number; onTheWay: number; problems: { title: string; count: number }[] };
  }[];
};

const money = (v: unknown) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : null);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : null);

function entry(kind: string, row: OutboxRow, invoices: Map<string, string>): ReviewEntry {
  const snap = row.snapshot ?? {};
  let reference: string | null = null, amount: number | null = null, date: string | null = null;
  if (kind === "sale") {
    reference = invoices.get(String(row.visit_id)) ?? null;
    amount = money(snap.total);
    date = text(snap.document?.document?.h?.date);
  } else if (kind === "purchase") {
    const h = snap.h ?? {};
    reference = (text(h.vchr) !== "Auto on confirmation" ? text(h.vchr) : null) ?? text(h.bill_no);
    amount = money(snap.sourceTotal);
    date = text(h.date);
  } else {
    const record = snap.record ?? snap.resolution ?? {};
    amount = money(record.amount ?? record.total_amount ?? record.refund_amount);
    date = text(snap.date);
  }
  return { id: row.id, kind, kindLabel: KIND_LABEL[kind] ?? "Entry", reference, amount, date, recordedAt: row.created_at };
}

function startOfTodayIST(now: number) {
  const ist = new Date(now + 330 * 60_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 330 * 60_000).toISOString();
}

async function automationFor(ctx: BridgeContext, connectionId: string) {
  const s = getBridgeStore();
  const [c] = await s.select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, id: connectionId, provider: "tally", disconnected_at: null }, { limit: 1 });
  if (!c) throw new BridgeError("That Tally connection wasn't found.", 404, "not_found");
  const [automation] = await s.select<AutomationRow>("bridge_automation", { business_id: ctx.businessId, connection_id: c.id, connection_scope: connectionScope(c), enabled: true });
  if (!automation) throw new BridgeError("Automatic Tally entries are not switched on for this connection.", 409, "automation_off");
  return { c, automation };
}

/** Supplier payments and sale totals follow the app's existing finance access. */
export function canSeeTallyReview(ctx: Pick<BridgeContext, "role">) {
  return canAccessModule(ctx.role as AppRole, "finance");
}

/** What would go to Tally, what went today, and what needs a person. */
export async function getTallyReview(
  ctx: BridgeContext,
  now = Date.now(),
  invoiceNumbers: (visitIds: string[]) => Promise<Map<string, string>> = defaultInvoiceNumbers,
): Promise<TallyReview> {
  if (!canSeeTallyReview(ctx)) throw new BridgeError("Only an owner or admin can see entries for Tally.", 403, "forbidden");
  const s = getBridgeStore();
  const [connections, automations] = await Promise.all([
    s.select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, provider: "tally", disconnected_at: null }, { order: [{ column: "created_at" }] }),
    s.select<AutomationRow>("bridge_automation", { business_id: ctx.businessId, enabled: true }),
  ]);
  const out: TallyReview["connections"] = [];
  for (const c of connections) {
    const scope = connectionScope(c);
    const automation = automations.find((a) => a.connection_id === c.id && a.connection_scope === scope);
    if (!automation) continue;
    const gate = automationGate(automation);
    const base = { business_id: ctx.businessId, connection_id: c.id, connection_scope: scope };
    const page = { order: [{ column: "created_at" }], limit: PAGE };
    const [sales, purchases, financial, writes] = await Promise.all([
      s.select<OutboxRow>("bridge_sale_outbox", { ...base, status: ["pending", "blocked"] }, page),
      s.select<OutboxRow>("bridge_purchase_outbox", { ...base, status: ["pending", "blocked"] }, page),
      s.select<OutboxRow>("bridge_financial_outbox", { ...base, status: ["pending", "blocked"] }, page),
      s.select<SyncJobRow>("sync_jobs", { business_id: ctx.businessId, connection_id: c.id, operation: TALLY_WRITES, created_at: { gte: startOfTodayIST(now) } }, { columns: "id,operation,status,error_code,created_at", order: [{ column: "created_at", ascending: false }], limit: 1000 }),
    ]);
    const all = [
      ...sales.map((row) => ({ kind: "sale", row })),
      ...purchases.map((row) => ({ kind: "purchase", row })),
      ...financial.map((row) => ({ kind: String(row.kind), row })),
    ].sort((a, b) => Date.parse(a.row.created_at) - Date.parse(b.row.created_at));
    const held = all.filter(({ row }) => row.status === "pending" && !released(gate, row.created_at));
    // A full page may hide newer rows of that kind, so release no further than what was loaded.
    const loadedTo = Math.min(...[sales, purchases, financial].map((rows) => (rows.length >= PAGE ? Date.parse(rows[rows.length - 1].created_at) : Infinity)));
    const lastHeld = held.length ? Date.parse(held[held.length - 1].row.created_at) + 1 : null;
    const through = lastHeld === null ? null : new Date(Math.min(lastHeld, loadedTo)).toISOString();
    const blocked = all.filter(({ row }) => row.status === "blocked");
    const shown = [...held.slice(0, ENTRY_LIMIT), ...blocked.slice(0, ENTRY_LIMIT)];
    const invoices = await invoiceNumbers(shown.filter((e) => e.kind === "sale" && e.row.visit_id).map((e) => String(e.row.visit_id)));
    const problems = new Map<string, number>();
    for (const job of writes) if (job.status === "failed" && job.error_code !== "write_uncertain") {
      const title = friendlyError(job.error_code, { system: "Tally" }).title;
      problems.set(title, (problems.get(title) || 0) + 1);
    }
    out.push({
      id: c.id,
      name: c.display_name,
      company: typeof c.config.company === "string" ? c.config.company : null,
      mode: gate.hold ? "review" : "live",
      waiting: { count: held.length, entries: held.slice(0, ENTRY_LIMIT).map(({ kind, row }) => entry(kind, row, invoices)), more: Math.max(0, held.length - ENTRY_LIMIT), through },
      needsReview: { count: blocked.length, entries: blocked.slice(0, ENTRY_LIMIT).map(({ kind, row }) => ({ ...entry(kind, row, invoices), problem: text(row.error) ?? "This entry needs a person to check it." })) },
      today: {
        accepted: writes.filter((job) => job.status === "completed").length,
        failed: writes.filter((job) => job.status === "failed" && job.error_code !== "write_uncertain").length,
        uncertain: writes.filter((job) => job.status === "failed" && job.error_code === "write_uncertain").length,
        onTheWay: writes.filter((job) => ["queued", "running", "paused"].includes(job.status)).length,
        problems: [...problems].map(([title, count]) => ({ title, count })).sort((a, b) => b.count - a.count).slice(0, 3),
      },
    });
  }
  return { canManage: ctx.canManage, connections: out };
}

async function defaultInvoiceNumbers(visitIds: string[]) {
  const map = new Map<string, string>();
  if (!visitIds.length || getBridgeStore().kind !== "supabase") return map;
  const { data } = await createSupabaseAdminClient().from("sale_entries").select("sales_visit_id,invoice_number").in("sales_visit_id", visitIds);
  for (const row of data ?? []) if (row.invoice_number) map.set(String(row.sales_visit_id), String(row.invoice_number));
  return map;
}

/** 'review' holds every entry not yet sent. 'live' sends them as they are recorded, as before. */
export async function setTallyReviewMode(ctx: BridgeContext, connectionId: unknown, mode: unknown) {
  if (!ctx.canManage) throw new BridgeError("Only an owner or admin can change how entries are sent to Tally.", 403, "forbidden");
  if (typeof connectionId !== "string" || (mode !== "live" && mode !== "review")) throw new BridgeError("Choose a supported option.", 400);
  const { c } = await automationFor(ctx, connectionId);
  const s = getBridgeStore();
  await s.update("bridge_automation", { business_id: ctx.businessId, connection_id: c.id }, { mode, released_through: null, released_by: null });
  await s.insert("bridge_events", {
    business_id: ctx.businessId, kind: "tally_review_mode", audit: true, actor_user_id: ctx.userId || null, ref_type: "erp_connection", ref_id: c.id,
    title: mode === "review" ? "Tally entries now wait for a check before sending" : "Tally entries now send automatically",
  });
}

/** Sends the entries the owner has just looked at. Anything recorded after `through` keeps waiting. */
export async function releaseTallyReview(ctx: BridgeContext, connectionId: unknown, upTo: unknown, now = Date.now()) {
  if (!ctx.canManage) throw new BridgeError("Only an owner or admin can send entries to Tally.", 403, "forbidden");
  const seen = typeof upTo === "string" ? Date.parse(upTo) : NaN;
  if (typeof connectionId !== "string" || !Number.isFinite(seen) || seen > now + 5_000) throw new BridgeError("Open the list again, then send.", 400, "stale_review");
  const { c, automation } = await automationFor(ctx, connectionId);
  if (automation.mode !== "review") throw new BridgeError("Entries already send automatically for this connection.", 409, "not_in_review");
  const prior = automation.released_through ? Date.parse(automation.released_through) : 0;
  const through = new Date(Math.max(prior, Math.min(seen, now))).toISOString();
  const s = getBridgeStore();
  await s.update("bridge_automation", { business_id: ctx.businessId, connection_id: c.id }, { released_through: through, released_by: ctx.userId || null });
  await s.insert("bridge_events", { business_id: ctx.businessId, kind: "tally_review_released", audit: true, actor_user_id: ctx.userId || null, ref_type: "erp_connection", ref_id: c.id, title: "Checked entries released to Tally", detail: { through } });
  return { through };
}
