/**
 * 25 · Supplier bills that differ. On a supplier: one row when a bill is not the same in Zoho Books. Owners and admins
 * only. It reads what books-reader.ts stored and changes no bill, here or there.
 */
import { apart, count, shortDay, viewHref, type Line, type View } from "@/lib/connection-agents/lines";
import { enrichPurchaseRecords } from "@/lib/server/purchase-records-summary";
import { documentsOf, paidThere, same, stands, type BooksDocument } from "../books";
import type { AgentContext, AgentModule } from "../module";

export type OurBill = { total: number; paid: number; returned: number; corrections: number };
/** One bill's difference in a few words, or null. A paid bill is told before a total: it is the one that could be paid twice. */
export function billDifference(ours: OurBill, theirs: BooksDocument | undefined, now: Date): string | null {
  if (!stands(theirs)) return null;
  const due = Math.max(Math.round((ours.total - ours.paid - ours.returned) * 100) / 100, 0), said: string[] = [];
  if (paidThere(theirs) && due > 0) said.push(`paid there${theirs.paidOn ? " " + shortDay(theirs.paidOn, now) : ""}, ${apart(due, 0)[0]} due here`);
  // A correction or a return can be its own document there, so a total that fits once either is counted is no difference.
  if (![ours.total, ours.total + ours.corrections, ours.total - ours.returned, ours.total + ours.corrections - ours.returned].some(total => same(total, theirs.total))) said.push(apart(theirs.total, ours.total).map((sum, at) => `${sum} ${at ? "here" : "there"}`).join(", "));
  return said.join(" · ") || null;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, BILLS = 200;
const rows = <T>(answer: { data: unknown; error: unknown }): T[] => { if (answer.error) throw Error("Purchases could not be read."); return (answer.data ?? []) as T[]; };
const sums = (list: { id: string; amount: unknown }[]) => { const out = new Map<string, number>(); for (const one of list) out.set(one.id, (out.get(one.id) ?? 0) + Number(one.amount)); return out; };

async function differences(ctx: AgentContext, party: string): Promise<{ id: string; name: string; text: string }[]> {
  if (!UUID.test(party) || !ctx.entity) return [];
  const bills = rows<{ id: string; invoice_number: string | null; total: string | number | null }>(await ctx.db.from("purchase_entries").select("id,invoice_number,total").eq("business_group_id", ctx.actor.businessGroupId).eq("company_entity_id", ctx.entity)
    .eq("supplier_id", party).eq("status", "confirmed").order("created_at", { ascending: false }).limit(BILLS)).filter(bill => bill.total !== null);
  const books = await documentsOf(ctx, "bill", bills.map(bill => bill.id)), held = bills.filter(bill => stands(books.get(bill.id))), ids = held.map(bill => bill.id);
  if (!ids.length) return [];
  // As the supplier's own account adds them up.
  const [paid, returned, corrected] = await Promise.all([
    ctx.db.from("purchase_payments").select("purchase_id,amount").eq("business_id", ctx.actor.businessId).in("purchase_id", ids).limit(1000),
    ctx.db.from("purchase_returns").select("purchase_entry_id,total_amount").eq("status", "posted").in("purchase_entry_id", ids).limit(1000),
    ctx.db.from("purchase_amount_adjustments").select("purchase_id,total_delta").eq("business_id", ctx.actor.businessId).in("purchase_id", ids).limit(1000),
  ]);
  const payments = sums(rows<{ purchase_id: string; amount: unknown }>(paid).map(row => ({ id: row.purchase_id, amount: row.amount }))), returns = sums(rows<{ purchase_entry_id: string; total_amount: unknown }>(returned).map(row => ({ id: row.purchase_entry_id, amount: row.total_amount }))),
    corrections = sums(rows<{ purchase_id: string; total_delta: unknown }>(corrected).map(row => ({ id: row.purchase_id, amount: row.total_delta })));
  const ours = (bill: typeof held[number]): OurBill => ({ total: Number(bill.total), paid: payments.get(bill.id) ?? 0, returned: returns.get(bill.id) ?? 0, corrections: corrections.get(bill.id) ?? 0 });
  const differing = held.filter(bill => billDifference(ours(bill), books.get(bill.id), ctx.now));
  if (!differing.length) return [];
  // The purchase's own number ("PUR-1042"), as Purchases shows it; the supplier's bill number where it has none.
  const named = new Map((await enrichPurchaseRecords(ctx.db, ctx.actor, ctx.entity, differing.map(bill => ({ purchase_id: bill.id })))).map(row => [row.purchase_id, (row as { summary?: { reference?: string | null } }).summary?.reference]));
  return differing.map(bill => ({ id: bill.id, name: named.get(bill.id) || (bill.invoice_number ? "Bill " + bill.invoice_number : "A bill"), text: billDifference(ours(bill), books.get(bill.id), ctx.now)! }));
}

async function supplier(ctx: AgentContext, params: URLSearchParams): Promise<Line[]> {
  const party = params.get("party") || "", found = await differences(ctx, party);
  if (!found.length) return [];
  const first = `${found[0].name} is ${found[0].text}`;
  return [{ kind: "row", title: "Zoho Books differs", ...(found.length === 1 ? { detail: first, href: purchase(found[0].id, party) }
    : { detail: `${first} · and ${count(found.length - 1, "more bill")}`, href: viewHref("supplier-bills", "bills", { party }) }) }];
}
const home = (party: string) => `/more/parties/${party}`;
/** The purchase's own record, as the supplier's list of purchases opens it. */
const purchase = (id: string, party: string) => `/r/${id}?return=${encodeURIComponent(home(party))}`;

export const agent: AgentModule = {
  lines: { supplier },
  views: {
    async bills(ctx, params): Promise<View | null> {
      const party = params.get("party") || "", found = await differences(ctx, party);
      if (!UUID.test(party)) return null;
      return { title: "Supplier bills that differ", context: "Zoho Books", back: home(party), sections: [{ heading: found.length ? count(found.length, "bill") : "No bill differs", rows: found.map(one => ({ title: one.name, detail: one.text, href: purchase(one.id, party) })) }],
        bottom: "As Zoho Books was last read. Threadflo changes no bill, here or there." };
    },
  },
};
