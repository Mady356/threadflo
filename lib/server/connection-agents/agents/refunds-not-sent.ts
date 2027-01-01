/**
 * 22 · Refunds not sent. Shopify shows an online order as refunded, and Razorpay says its refund failed or is still
 * waiting. Shown on the order, and gathered by "Orders that need you". It never sends a refund, and says to check first:
 * a refund sent twice is money lost.
 */
import { count, daysBetween, money, shortDay, type Line } from "@/lib/connection-agents/lines";
import { urgency } from "@/lib/connection-agents/registry";
import { orderGid, paymentWords } from "@/lib/threadflo/online-orders";
import { GatewayUnavailable, gatewayOfOrders, type GatewayLine } from "../gateway";
import { OPEN_RAZORPAY, everyLine, linesBy, ordersByRef, type OnlineOrderRow } from "../gateway-links";
import type { AgentContext, AgentModule, Need } from "../module";
import { orderHref } from "../parcels";

const REFUNDED = ["REFUNDED", "PARTIALLY_REFUNDED"], LOOK_BACK_DAYS = 180;
export type Trouble = { refund: GatewayLine; why: "failed" | "waiting" };
/** Refunds whose money has not gone. A failed one is settled by a later refund of at least as much on the same payment that did not fail; each later one counts once. */
export function troubles(refunds: GatewayLine[], days: number, now: Date): Trouble[] {
  const sorted = [...refunds].sort((a, b) => Date.parse(a.happened_at) - Date.parse(b.happened_at)), used = new Set<GatewayLine>(), found: Trouble[] = [];
  for (const refund of sorted) {
    if (refund.state === "pending" && daysBetween(refund.happened_at, now) >= days) found.push({ refund, why: "waiting" });
    if (refund.state !== "failed") continue;
    const later = sorted.find(one => one !== refund && !used.has(one) && one.state !== "failed" && Boolean(one.payment_ref) && one.payment_ref === refund.payment_ref && Date.parse(one.happened_at) > Date.parse(refund.happened_at) && one.amount >= refund.amount);
    if (later) used.add(later); else found.push({ refund, why: "failed" });
  }
  return found;
}
const says = ({ refund, why }: Trouble, now: Date) => why === "failed" ? `Refund of ${shortDay(refund.happened_at, now)} failed · not sent again`
  : `Waiting since ${shortDay(refund.happened_at, now)} · ${count(daysBetween(refund.happened_at, now), "day")}`;

async function onOrder(ctx: AgentContext, params: URLSearchParams): Promise<Line[]> {
  const id = params.get("id") || "", gid = orderGid(id), account = ctx.connected.get("shopify");
  if (!gid || !account) return [];
  const { data, error } = await ctx.db.from("channel_orders").select("order_name,financial_status").eq("business_id", ctx.actor.businessId).eq("provider", "shopify").eq("provider_account_id", account).eq("external_order_id", gid).maybeSingle();
  if (error) throw new GatewayUnavailable();
  const order = data as { order_name: string; financial_status: string | null } | null;
  if (!order || !REFUNDED.includes(order.financial_status ?? "")) return [];
  const lines = (await gatewayOfOrders(ctx, [{ id, name: order.order_name }])).get(id) ?? [];
  // A refund may be stored before its payment's order number was known, so it is looked for through the payment too.
  const through = await linesBy(ctx, "refund", "payment_ref", lines.flatMap(one => one.kind === "payment" ? one.line_ref : one.kind === "refund" ? one.payment_ref ?? "" : ""));
  const refunds = [...new Map([...lines.filter(one => one.kind === "refund"), ...through].map(one => [one.line_ref, one])).values()], found = troubles(refunds, ctx.settings.waitDays, ctx.now);
  if (!found.length) return [];
  const failed = found.some(one => one.why === "failed");
  return [
    { kind: "values", heading: "Refund", values: [["Shopify says", paymentWords(order.financial_status)], ...found.map((one): [string, string] => [found.length > 1 ? `Razorpay says, ${money(one.refund.amount)}` : "Razorpay says", says(one, ctx.now)])],
      note: failed ? "The customer has not had the money back. Send the refund again in Razorpay or Shopify." : "The customer may not have had the money back yet. Look in Razorpay before you send it again." },
    { ...OPEN_RAZORPAY, kind: "action" },
  ];
}

/** Every refunded online order whose refund did not go. */
async function found(ctx: AgentContext): Promise<{ order: OnlineOrderRow; trouble: Trouble }[]> {
  if (!ctx.connected.has("shopify")) return [];
  const since = new Date(ctx.now.getTime() - LOOK_BACK_DAYS * 86_400_000).toISOString();
  const open = await everyLine(ctx, query => query.eq("kind", "refund").in("state", ["failed", "pending"]).gte("happened_at", since));
  if (!open.length) return [];
  const refs = open.flatMap(one => one.payment_ref ?? []), [siblings, payments] = await Promise.all([linesBy(ctx, "refund", "payment_ref", refs), linesBy(ctx, "payment", "line_ref", refs)]);
  const all = [...new Map([...open, ...siblings].map(one => [one.line_ref, one])).values()], orderOf = new Map(payments.map(one => [one.line_ref, one.order_ref]));
  const wrong = troubles(all, ctx.settings.waitDays, ctx.now), ref = (one: Trouble) => one.refund.order_ref ?? orderOf.get(one.refund.payment_ref ?? "") ?? "", orders = await ordersByRef(ctx, wrong.map(ref));
  return wrong.flatMap(trouble => { const order = orders.get(ref(trouble)); return order && REFUNDED.includes(order.payment ?? "") ? [{ order, trouble }] : []; });
}

export const agent: AgentModule = {
  async count(ctx) {
    const n = new Set((await found(ctx)).map(one => one.order.id)).size;
    return n ? `${n} not sent` : null;
  },
  lines: { online_order: onOrder },
  async needs(ctx): Promise<Need[]> {
    return (await found(ctx)).map(({ order, trouble }) => ({ order: order.id, title: order.name, value: money(trouble.refund.amount), href: orderHref(order.id), what: ["refund not sent", "refunds not sent"], rank: urgency("refunds-not-sent"),
      text: trouble.why === "failed" ? `Refund of ${shortDay(trouble.refund.happened_at, ctx.now)} failed` : `Refund waiting since ${shortDay(trouble.refund.happened_at, ctx.now)}` }));
  },
};
