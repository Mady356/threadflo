import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { ZohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import type { AccountingConnection } from "@/lib/integrations/accounting/types";
import { AccountingError } from "@/lib/integrations/accounting/errors";
import { cloudPlans } from "./source";
import { verifyRemote, zohoRecord } from "./transport";
import { CloudReview, CloudWait, type CloudJob, type CloudPlan } from "./types";
type DB = ReturnType<typeof createSupabaseAdminClient>;

/**
 * ready: would be created. matches: already in Zoho and identical. differs: in Zoho but not the same.
 * review: Threadflo could not prepare it, so posting would stop here too.
 */
export type PreviewResult = "ready" | "matches" | "differs" | "review";
export type PreviewRow = {
  id: string; kind: "sale" | "purchase"; number: string | null; date: string | null; total: number | null;
  lines: number | null; result: PreviewResult; detail: string | null;
};
export const PREVIEW_LIMIT = 5;

/** GET-only, whatever the write lock says. Repeated reads (accounts, taxes, items) are answered once. */
export function readOnlyApi(api: ZohoApi): ZohoApi {
  const seen = new Map<string, Promise<Record<string, any>>>();
  return {
    get: (path, query) => {
      const key = JSON.stringify([path, query ?? null]);
      if (!seen.has(key)) seen.set(key, api.get(path, query));
      return seen.get(key)!;
    },
    list: (path, key, query) => api.list(path, key, query),
    post: async () => { throw new CloudReview("A posting check never writes to Zoho"); },
  };
}

/** Compares one prepared document with Zoho the way the worker would, without creating anything. */
export async function comparePlan(api: ZohoApi, plan: CloudPlan): Promise<{ result: PreviewResult; detail: string | null }> {
  let id = plan.knownRemoteId || "";
  if (!id) {
    const matches = (await api.list(plan.path, plan.listKey, { reference_number: plan.expected.reference }))
      .filter((row) => row.reference_number === plan.expected.reference);
    if (matches.length > 1) return { result: "differs", detail: "More than one Zoho record uses this reference" };
    if (!matches.length) return { result: "ready", detail: null };
    id = String(matches[0][plan.idKey] || "");
  }
  try {
    const remote = zohoRecord(await api.get(`${plan.path}/${id}`), plan, id);
    if (["draft", "void", "cancelled"].includes(String(remote.status)))
      return { result: "differs", detail: `The Zoho record is ${remote.status}` };
    verifyRemote(plan, remote);
    return { result: "matches", detail: null };
  } catch (error) {
    if (error instanceof CloudReview) return { result: "differs", detail: error.message };
    throw error;
  }
}

/** A Zoho outage or expired sign-in stops the whole check; it says nothing about one document. */
const stopsCheck = (error: unknown) => error instanceof AccountingError && error.code !== "validation_error";
function reason(error: unknown) {
  if (error instanceof CloudReview || error instanceof CloudWait)
    return error.message.includes("accounting_entity_links")
      ? "A customer, supplier or item on this document is not linked to Zoho yet"
      : error.message;
  return error instanceof Error ? error.message : "This document could not be prepared";
}

/**
 * Prepares the newest confirmed sales invoices and purchase bills exactly as posting would and compares
 * each with Zoho. Payments, refunds and returns are not covered: they depend on invoices already in Zoho.
 */
export async function previewPosting(db: DB, c: AccountingConnection, businessId: string, groupId: string, entity: string, rawApi: ZohoApi) {
  const api = readOnlyApi(rawApi);
  const [sales, purchases, links] = await Promise.all([
    db.from("sales_visits").select("*").eq("business_id", businessId).eq("company_entity_id", entity)
      .eq("status", "confirmed").order("created_at", { ascending: false }).limit(PREVIEW_LIMIT),
    db.from("purchase_entries").select("*").eq("business_group_id", groupId).eq("company_entity_id", entity)
      .eq("status", "confirmed").order("created_at", { ascending: false }).limit(PREVIEW_LIMIT),
    db.from("accounting_entity_links").select("local_entity_type,local_entity_id,remote_entity_id,remote_reference")
      .eq("business_id", businessId).eq("connection_id", c.id).in("local_entity_type", ["sales_invoice", "purchase_entry"]),
  ]);
  if (sales.error || purchases.error || links.error) throw new CloudReview("Threadflo records could not be read for the check");
  const records = [
    ...(sales.data ?? []).map((row: any) => ({ kind: "sale" as const, row, snapshot: row, total: row.total })),
    ...(purchases.data ?? []).map((row: any) => ({ kind: "purchase" as const, row, snapshot: row.raw_ocr_payload?.voucher_document, total: row.total })),
  ];
  const rows: PreviewRow[] = [];
  for (const { kind, row, snapshot, total } of records) {
    const base: PreviewRow = { id: row.id, kind, number: row.invoice_number ?? null, date: row.invoice_date ?? null,
      total: total == null ? null : Number(total), lines: null, result: "review", detail: null };
    try {
      const [plan] = await cloudPlans({ id: "preview", business_id: businessId, connection_id: c.id, company_entity_id: entity,
        organization_id: c.provider_organization_id!, kind, record_id: row.id, snapshot, claim_token: "", status: "review" } as CloudJob, db, api);
      const link = (links.data ?? []).find((l: any) => l.local_entity_type === plan.localType && l.local_entity_id === plan.localId);
      if (link) {
        plan.knownRemoteId = link.remote_entity_id;
        if (link.remote_reference !== null && link.remote_reference !== undefined) plan.expected.reference = link.remote_reference;
      }
      rows.push({ ...base, number: String(plan.body.notes ?? "").replace(/^Threadflo /, "") || base.number, date: plan.expected.date,
        total: plan.expected.total, lines: plan.expected.lines?.length ?? null, ...(await comparePlan(api, plan)) });
    } catch (error) {
      if (stopsCheck(error)) throw error;
      rows.push({ ...base, detail: reason(error) });
    }
  }
  return { checkedAt: new Date().toISOString(), limit: PREVIEW_LIMIT, rows };
}
