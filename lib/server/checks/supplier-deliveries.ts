import type { CheckReader } from "./index";
import { supplierDeliveries, type DeliveryRows, type SupplierDeliveriesView } from "@/lib/app-checks/supplier-deliveries";
import type { AppRole } from "@/lib/auth-types";
import { addDays } from "@/lib/intelligence/supplier/shared";
import { SCORECARD_DEFAULTS } from "@/lib/intelligence/supplier/scorecard";
import { AuthError } from "@/lib/server/auth";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { assertOperationRole, requireOperationalActor, type OperationalActor } from "@/lib/server/operational/authz";
import { uuidPattern } from "@/lib/server/operational/branch-facts";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { businessDateAt, businessToday } from "@/lib/threadflo/business-calendar";

const BILLS = 200, ROWS = 900, CHUNK = 50;
type Db = ReturnType<typeof createSupabaseAdminClient>;

/** Purchase rates: person-layout gives them to owners, admins and purchase staff, and withholds them from managers. */
export const canSeePurchaseRates = (role: AppRole) => ["owner", "admin", "purchase"].includes(role);

/** A list too long to read whole. Part of it must not look like all of it. */
class TooMany extends Error {}
type Answer = { data: unknown; error: unknown };
async function rows<T>(query: PromiseLike<Answer>, limit = ROWS): Promise<T[]> {
  const { data, error } = await query;
  if (error || !Array.isArray(data)) throw new AuthError("Deliveries are unavailable.", 503);
  if (data.length > limit) throw new TooMany();
  return data as T[];
}
async function byPurchase<T>(ids: string[], query: (ids: string[]) => PromiseLike<Answer>): Promise<T[]> {
  const parts: string[][] = [];
  for (let at = 0; at < ids.length; at += CHUNK) parts.push(ids.slice(at, at + CHUNK));
  return (await Promise.all(parts.map((part) => rows<T>(query(part))))).flat();
}

type Bill = { id: string; invoice_date: string | null; purchase_line_items: { product_id: string | null; unit: string | null; rate: number | string | null }[] | null };
type Receipt = { purchase_id: string; received_at: string | null; lines: unknown; resolution: string | null; replaced: string | null };
type Return = { id: string; purchase_entry_id: string; accounting_date: string | null; created_at: string; quantity: number | string | null; batch: string | null };

/** Access is checked first, with the rules of the supplier's purchase list. Every read is held to this business and branch. */
export async function readSupplierDeliveries(db: Db, actor: OperationalActor, entity: string, party: string, now = new Date()): Promise<SupplierDeliveriesView | null> {
  assertOperationRole(actor.role, "purchase_inward");
  await assertCaptureAccess(db, actor, entity, "invoice");
  if (!uuidPattern.test(party)) throw new AuthError("Invalid supplier.", 400);
  const supplier = await db.from("external_parties").select("id,name").eq("id", party)
    .eq("business_group_id", actor.businessGroupId).in("party_type", ["supplier", "manufacturer"]).maybeSingle();
  if (supplier.error) throw new AuthError("Deliveries are unavailable.", 503);
  if (!supplier.data) throw new AuthError("Supplier not found.", 404);

  const asOf = businessToday(undefined, now), from = addDays(asOf, -SCORECARD_DEFAULTS.windowDays), since = `${from}T00:00:00+05:30`;
  try {
    const [bills, returns, credits] = await Promise.all([
      rows<Bill>(db.from("purchase_entries").select("id,invoice_date,purchase_line_items(product_id,unit,rate)")
        .eq("business_group_id", actor.businessGroupId).eq("company_entity_id", entity).eq("supplier_id", party).eq("status", "confirmed")
        .gte("invoice_date", from).lte("invoice_date", asOf).order("invoice_date", { ascending: false }).order("id").limit(BILLS + 1), BILLS),
      // Returns name no branch of their own; they are matched to this branch's purchases below.
      rows<Return>(db.from("purchase_returns").select("id,purchase_entry_id,accounting_date,created_at,quantity,batch:metadata->>batchId")
        .eq("supplier_id", party).eq("status", "posted").gte("created_at", since).order("created_at").order("id").limit(ROWS + 1)),
      rows<{ return_batch_id: string }>(db.from("purchase_supplier_credit_notes").select("return_batch_id")
        .eq("business_id", actor.businessId).eq("supplier_id", party).not("return_batch_id", "is", null).gte("created_at", since).order("id").limit(ROWS + 1)),
    ]);
    if (!bills.length) return null;
    const ids = bills.map((bill) => bill.id), known = new Set(ids);
    const older = [...new Set(returns.map((row) => row.purchase_entry_id))].filter((id) => !known.has(id));
    const [receipts, later, corrections, branch] = await Promise.all([
      byPurchase<Receipt>(ids, (part) => db.from("purchase_invoice_receipts")
        .select("purchase_id,received_at,lines:document->lines,resolution:document->h->>duplicate_resolution,replaced:document->h->>duplicate_purchase_ids")
        .eq("business_id", actor.businessId).eq("stage", "posted").in("purchase_id", part).limit(ROWS + 1)),
      byPurchase<{ purchase_id: string; created_at: string }>(ids, (part) => db.from("purchase_receiving_events").select("purchase_id,created_at")
        .eq("business_id", actor.businessId).in("purchase_id", part).limit(ROWS + 1)),
      byPurchase<{ purchase_id: string; target: string }>(ids, (part) => db.from("purchase_amount_adjustments").select("purchase_id,target")
        .eq("business_id", actor.businessId).in("purchase_id", part).limit(ROWS + 1)),
      byPurchase<{ id: string }>(older, (part) => db.from("purchase_entries").select("id")
        .eq("business_group_id", actor.businessGroupId).eq("company_entity_id", entity).eq("supplier_id", party).eq("status", "confirmed").in("id", part).limit(ROWS + 1)),
    ]);
    for (const row of branch) known.add(row.id);
    const input: DeliveryRows = {
      asOf,
      supplier: String(supplier.data.name || ""),
      bills: bills.map((bill) => ({ id: bill.id, date: bill.invoice_date, lines: (bill.purchase_line_items || []).map((line) => ({ productId: line.product_id, unit: line.unit, rate: line.rate })) })),
      receipts: receipts.map((row) => ({ purchaseId: row.purchase_id, receivedOn: row.received_at && businessDateAt(row.received_at), lines: row.lines, resolution: row.resolution, replaced: row.replaced })),
      laterReceipts: later.map((row) => ({ purchaseId: row.purchase_id, on: businessDateAt(row.created_at) })),
      returns: returns.filter((row) => known.has(row.purchase_entry_id)).map((row) => ({
        id: row.id, purchaseId: row.purchase_entry_id, on: row.accounting_date || businessDateAt(row.created_at), quantity: row.quantity, batchId: row.batch,
      })),
      creditedBatches: credits.map((row) => row.return_batch_id),
      rateCorrected: corrections.filter((row) => row.target.startsWith("line:")).map((row) => row.purchase_id),
      showRates: canSeePurchaseRates(actor.role),
    };
    return supplierDeliveries(input);
  } catch (error) {
    if (error instanceof TooMany) return null;
    throw error;
  }
}

export const supplierDeliveriesCheck: CheckReader = async ({ entity, params }) => {
  const actor = await requireOperationalActor();
  return readSupplierDeliveries(createSupabaseAdminClient(), actor, entity, params.get("party") || "");
};
