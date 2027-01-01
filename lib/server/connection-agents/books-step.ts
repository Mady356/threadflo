import { orderGid } from "@/lib/threadflo/online-orders";
import { booksOfSale } from "./books";
import type { AgentContext } from "./module";
import { salesOf } from "./shopify-orders";

/** The bill of the sale staff recorded from an online order. `sale` is the id Zoho's records are tied to. */
export type OrderBill = { sale: string; number: string; day: string };
/** Null: no sale was recorded from this order, or the bill is of a store this person may not see. Nothing is matched by guessing. */
export async function billOfOrder(ctx: AgentContext, order: string): Promise<OrderBill | null> {
  const gid = orderGid(order), tied = gid ? (await salesOf(ctx, [gid])).get(gid) : undefined;
  if (!tied || !ctx.entities.length) return null;
  const visit = await ctx.db.from("sales_visits").select("sale_id").eq("business_id", ctx.actor.businessId).eq("id", tied.visit).eq("status", "confirmed").in("company_entity_id", ctx.entities).maybeSingle();
  const sale = (visit.data as { sale_id: string | null } | null)?.sale_id;
  if (visit.error || !sale) return null;
  const { data, error } = await ctx.db.from("sale_entries").select("invoice_number,sale_date").eq("business_group_id", ctx.actor.businessGroupId).eq("id", sale).maybeSingle();
  const bill = data as { invoice_number: string | null; sale_date: string } | null;
  return error || !bill?.invoice_number ? null : { sale, number: bill.invoice_number, day: bill.sale_date };
}

/**
 * What the books say of one online order, for the last line of "Where it is": "Invoice INV-204, paid 28 Dec".
 * Null, and the line is left out: no sale was recorded from the order, Zoho Books is not connected, "Invoices that disagree"
 * (23, the only one that has invoices read) is off, or Zoho's invoice for it is not known.
 */
export async function booksStep(ctx: AgentContext, order: { id: string; name: string }): Promise<string | null> {
  if (!ctx.connected.has("zoho_books") || !ctx.on.has("invoices-disagree")) return null;
  // The other lines of "Where it is" do not depend on the books.
  try { const bill = await billOfOrder(ctx, order.id); return bill ? await booksOfSale(ctx, bill.sale) : null; } catch { return null; }
}
