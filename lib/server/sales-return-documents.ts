import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { salesDatabase } from "./sales-database";
import { validSalesReturnDocument } from "../threadflo/sales-return-documents";
import { databaseCalendarDate } from "./database-date";
/** Caller must first authorise this original visit. No read-side backfill. */
export async function salesReturnDocuments(
  actor: OperationalActor,
  visit: { id: string; company_entity_id: string },
  offset = 0,
  event?: string,
) {
  if (!Number.isSafeInteger(offset) || offset < 0)
    throw new AuthError("Check the return-history page.", 400);
  const query = salesDatabase()
    .from("sales_return_documents")
    .select(
      "event_id,visit_id,reference,accounting_date,amount,outcome,snapshot,created_at",
    )
    .eq("business_id", actor.businessId)
    .eq("company_entity_id", visit.company_entity_id)
    .eq("visit_id", visit.id);
  if (event) query.eq("event_id", event);
  const result = await query
    .order("created_at", { ascending: false })
    .order("event_id", { ascending: false })
    .range(offset, offset + 30);
  if (result.error) {
    if (/42P01|PGRST205/.test(result.error.code || ""))
      return { available: false, documents: [], next: null };
    throw new AuthError("Original return history could not be verified.", 503);
  }
  const rows = (result.data || [])
    .slice(0, 30)
    .map((row) => ({
      ...row,
      amount: Number(row.amount),
      accounting_date: databaseCalendarDate(row.accounting_date),
      created_at:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
    }));
  if (rows.some((row) => !validSalesReturnDocument(row, visit.id)))
    throw new AuthError(
      "Original return documents could not be verified. No details are inferred.",
      503,
    );
  return {
    available: true,
    documents: rows,
    next: (result.data || []).length > 30 ? offset + 30 : null,
  };
}
