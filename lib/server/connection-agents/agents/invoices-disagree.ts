/**
 * 23 · Invoices that disagree. On an invoice: where Zoho Books and Threadflo say different things about it. It reads what
 * books-reader.ts stored, and it marks nothing paid, here or in Zoho Books.
 */
import { apart, money, shortDay, type Line } from "@/lib/connection-agents/lines";
import { salesFinancialState } from "@/lib/server/sales-finance";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import { documentsOf, paidThere, same, stands, type BooksDocument } from "../books";
import type { AgentContext, AgentModule } from "../module";

/** `due`: what the invoice screen shows as outstanding. `changedAt`: when anything about the sale last changed here. */
export type OurInvoice = { id: string; total: number; due: number; settledOtherwise: number[]; changedAt: string };
export function invoiceRows(ours: OurInvoice, theirs: BooksDocument | undefined, now: Date): Line[] {
  if (!stands(theirs)) return [];
  const rows: Line[] = [], day = theirs.paidOn ? shortDay(theirs.paidOn, now) : "";
  if (paidThere(theirs) && ours.due > 0) {
    const paid = theirs.paidAmount !== null && day ? `${money(theirs.paidAmount)} on ${day}` : day ? `Last paid ${day}` : "";
    rows.push({ kind: "row", title: "Zoho Books says paid", detail: paid ? `${paid} · still open here` : "Still open here", value: "Check", href: `/sales?${new URLSearchParams({ visit: ours.id, action: "payment" })}`, instead: "payment-reminder" });
  }
  // A payment recorded here after Zoho Books was last read may be there by now, so nothing is said until it is read again.
  else if (ours.due === 0 && theirs.due > 0 && Date.parse(ours.changedAt) < Date.parse(theirs.readAt))
    rows.push({ kind: "row", title: "Still open in Zoho Books", detail: `${apart(theirs.due, 0)[0]} to pay there · nothing to pay here` });
  // A return or a correction can be one document there and two here. Only a total that fits neither is a difference.
  if (![ours.total, ...ours.settledOtherwise].some(total => same(total, theirs.total))) {
    const [there, here] = apart(theirs.total, ours.total);
    rows.push({ kind: "row", title: "Totals differ", detail: `${there} in Zoho Books, ${here} here` });
  }
  return rows;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
async function invoice(ctx: AgentContext, params: URLSearchParams): Promise<Line[]> {
  const id = params.get("invoice") || "";
  if (!UUID.test(id)) return [];
  const { data, error } = await ctx.db.from("sales_visits").select("id,company_entity_id,sale_id,total,paid,returned,updated_at").eq("business_id", ctx.actor.businessId).eq("company_entity_id", ctx.entity).eq("status", "confirmed").eq("id", id).maybeSingle();
  const visit = data as { id: string; company_entity_id: string; sale_id: string | null; total: string | number; paid: string | number; returned: string | number; updated_at: string } | null;
  if (error || !visit?.sale_id) return [];
  const theirs = (await documentsOf(ctx, "invoice", [visit.sale_id])).get(visit.sale_id);
  if (!stands(theirs)) return [];
  // The same balance as the invoice screen's own. If it cannot be had, this throws and the screen shows nothing of this.
  const finance = await salesFinancialState(ctx.actor, visit), total = Number(visit.total), returned = Number(visit.returned), adjusted = Number(finance?.adjusted ?? 0);
  const due = invoiceBalance({ total, paid: Number(visit.paid), returned, ...(finance ? { adjusted, balance_due: finance.balanceDue } : {}) });
  return invoiceRows({ id: visit.id, total, due, settledOtherwise: [total - returned, total - adjusted, total - returned - adjusted], changedAt: visit.updated_at }, theirs, ctx.now);
}

export const agent: AgentModule = { lines: { invoice } };
