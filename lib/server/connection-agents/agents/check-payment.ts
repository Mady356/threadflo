/**
 * 19 · Check a payment. On an invoice with money outstanding, one row opens a page that looks in the store for Razorpay
 * payments of that amount. A matching amount is not proof of whose payment it is, so the page never says so, and it
 * never marks the invoice paid: staff record the payment on Threadflo's own screen.
 */
import { count, daysBetween, money, viewHref, type Row, type View } from "@/lib/connection-agents/lines";
import { salesFinancialState } from "@/lib/server/sales-finance";
import { dayTime } from "@/lib/threadflo/online-orders";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import { GatewayUnavailable, type GatewayLine } from "../gateway";
import { ending, everyLine, methodName, ordersByRef, readAgain, readState, readWords } from "../gateway-links";
import type { AgentContext, AgentModule } from "../module";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Invoice = { id: string; entity: string; number: string; owed: number };
/** The invoice, only if it is issued, in a store this person may see, and has money outstanding: the same balance its own screen shows. */
async function invoiceOwed(ctx: AgentContext, id: string): Promise<Invoice | null> {
  if (!UUID.test(id) || !ctx.entities.length) return null;
  const { data, error } = await ctx.db.from("sales_visits").select("id,company_entity_id,status,total,returned,paid,document").eq("business_id", ctx.actor.businessId).eq("id", id).in("company_entity_id", ctx.entities).maybeSingle();
  if (error) throw new GatewayUnavailable();
  const row = data as unknown as { id: string; company_entity_id: string; status: string; total: number; returned: number; paid: number; document: { document?: { h?: { issued_invoice_number?: unknown } } } | null } | null;
  if (!row || row.status !== "confirmed") return null;
  const finance = await salesFinancialState(ctx.actor, row), owed = Math.round(invoiceBalance({ ...row, ...(finance ? { adjusted: finance.adjusted, balance_due: finance.balanceDue } : {}) }) * 100) / 100;
  return owed > 0 ? { id: row.id, entity: row.company_entity_id, number: String(row.document?.document?.h?.issued_invoice_number || ""), owed } : null;
}

/** Payments of exactly this amount, on this day or up to `days` before it, that Razorpay holds for the shop. Failed, unfinished and refunded ones are not "found". */
export const matching = (lines: GatewayLine[], owed: number, days: number, now: Date) =>
  lines.filter(one => one.kind === "payment" && ["captured", "authorized"].includes(one.state) && Math.round(one.amount * 100) === Math.round(owed * 100) && Date.parse(one.happened_at) <= now.getTime() && daysBetween(one.happened_at, now) <= days);

async function look(ctx: AgentContext, params: URLSearchParams): Promise<View | null> {
  const invoice = await invoiceOwed(ctx, params.get("invoice") || "");
  if (!invoice) return null;
  const days = ctx.settings.lookDays, since = new Date(ctx.now.getTime() - (days + 1) * 86_400_000).toISOString(), record = "/sales/record-sale?" + new URLSearchParams({ visit: invoice.id });
  const [lines, state] = await Promise.all([everyLine(ctx, query => query.eq("kind", "payment").eq("amount", invoice.owed).gte("happened_at", since)), readState(ctx)]);
  const found = matching(lines, invoice.owed, days, ctx.now), orders = await ordersByRef(ctx, found.map(one => one.order_ref)), within = count(days, "day");
  const row = (one: GatewayLine): Row => {
    const order = orders.get(one.order_ref ?? "");
    return { title: [money(one.amount), methodName(one.method)].filter(Boolean).join(" · "), value: one.state === "captured" ? "Paid" : "Not finished",
      detail: [dayTime(one.happened_at, ctx.now), `reference ending ${ending(one.line_ref)}`, order && `for online order ${order.name}`, one.state === "authorized" && "Razorpay has not taken the money yet"].filter(Boolean).join(" · ") };
  };
  const here = viewHref("check-payment", "look", { invoice: invoice.id, entity: invoice.entity }), again = readAgain(ctx, here), pay = { kind: "link", label: "Record payment", href: record + "&action=payment" } as const;
  return {
    title: "Look in Razorpay", context: invoice.number || undefined, back: record,
    status: found.length ? `Found · ${count(found.length, "payment")} of this amount` : state.at || state.more ? `Nothing for ${money(invoice.owed)} in the last ${within}` : "Razorpay has not been read yet", open: found.length > 0,
    sections: [
      ...(found.length ? [{ rows: found.map(row) }] : []),
      { heading: "Payment", values: [["Outstanding", money(invoice.owed)], ["Recorded here", "Not yet"]] },
    ],
    bottom: [readWords(state, ctx.now), again.length ? "" : "An owner or admin can read it again.",
      found.length ? "The same amount is not proof that it is for this invoice. Threadflo does not mark the invoice paid. Record the payment if this one is the customer’s."
        : "The customer may have paid another way, in two parts, or after Razorpay was last read. Threadflo does not mark the invoice paid."].filter(Boolean).join(" "),
    actions: found.length ? [pay, ...again] : [...again, pay],
  };
}

export const agent: AgentModule = {
  lines: {
    async invoice(ctx, params) {
      const invoice = await invoiceOwed(ctx, params.get("invoice") || "");
      return invoice ? [{ kind: "row", title: "Says it is paid?", detail: "Look for the payment in Razorpay", value: "Look", href: viewHref("check-payment", "look", { invoice: invoice.id, entity: invoice.entity }) }] : [];
    },
  },
  views: { look },
};
