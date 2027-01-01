/**
 * 1 · Orders that need you. One order, followed to the end: ordered, sent, delivered or back, money in, in the books.
 * It reads nothing new. On Sales it gathers what the other switched-on agents found that needs a person, and on an
 * order it says where the order is, one line for each connection that knows something.
 */
import { count, daysBetween, money, shortDay, viewHref, type Line, type View } from "@/lib/connection-agents/lines";
import { orderGid } from "@/lib/threadflo/online-orders";
import { booksStep } from "../books-step";
import { gatewayOfOrders } from "../gateway";
import type { AgentContext, AgentModule, Need } from "../module";
import { carrier, parcelsOfOrders, type Parcel } from "../parcels";

/** "2 failed deliveries · 1 came back · 3 others": the two commonest kinds by name, the rest counted together. */
export function needsSummary(needs: Need[]): string {
  const kinds = new Map<string, { what: [string, string]; n: number; rank: number }>();
  for (const need of needs) {
    const kind = kinds.get(need.what[0]) ?? { what: need.what, n: 0, rank: need.rank };
    kind.n += 1; kind.rank = Math.min(kind.rank, need.rank);
    kinds.set(need.what[0], kind);
  }
  const sorted = [...kinds.values()].sort((a, b) => b.n - a.n || a.rank - b.rank), named = sorted.length <= 3 ? sorted : sorted.slice(0, 2);
  const rest = sorted.slice(named.length).reduce((sum, kind) => sum + kind.n, 0);
  return [...named.map(kind => `${kind.n} ${kind.what[kind.n === 1 ? 0 : 1]}`), rest ? count(rest, "other") : ""].filter(Boolean).join(" · ");
}
/** How many things need someone: each order once, however many lines speak of it. */
export const needsCount = (needs: Need[]) => new Set(needs.map((need, i) => need.order ?? "other-" + i)).size;

const moving: Partial<Record<Parcel["state"], string>> = { booked: "Waiting to be picked up", picked_up: "Picked up", moving: "On the way", out_for_delivery: "Out for delivery" };
/** The lines of "Where it is" that a parcel can speak for. Every date is the courier's word. */
export function parcelSteps(parcel: Parcel, owed: number, now: Date): [string, string][] {
  const steps: [string, string][] = [], sent = parcel.picked_up_at ?? parcel.booked_at;
  // A parcel that is only booked has not left the shop.
  if (sent) steps.push([parcel.state === "booked" ? "Booked" : "Sent", `${shortDay(sent, now)} · ${carrier(parcel)}`]);
  if (parcel.state === "delivered") steps.push(["Delivered", parcel.delivered_at ? shortDay(parcel.delivered_at, now) : "Says the courier"]);
  else if (parcel.state === "failed") steps.push(["Delivery", ["Could not be delivered", parcel.failure_reason].filter(Boolean).join(" · ")]);
  else if (parcel.state === "returning") steps.push(["Coming back", parcel.return_started_at ? `Since ${shortDay(parcel.return_started_at, now)}` : "On its way back"]);
  else if (parcel.state === "returned") steps.push(["Came back", parcel.returned_at ? `${shortDay(parcel.returned_at, now)}, says the courier` : "Says the courier"]);
  else if (parcel.state === "lost" || parcel.state === "damaged") steps.push(["Parcel", `Marked ${parcel.state} by the courier`]);
  else if (moving[parcel.state]) steps.push(["Now", moving[parcel.state]!]);
  if (parcel.cash_on_delivery && parcel.state === "delivered") {
    if (parcel.payout_state === "paid") steps.push(["Cash on delivery", ["Paid out", parcel.payout_at ? shortDay(parcel.payout_at, now) : ""].filter(Boolean).join(" ")]);
    // No word of a payout is not the same as "not paid out".
    else if (parcel.payout_state === "due" && parcel.delivered_at) steps.push(["Cash on delivery", `${money(parcel.collect ?? owed)} not paid out · ${count(Math.max(daysBetween(parcel.delivered_at, now), 0), "day")}`]);
  }
  return steps;
}

async function whereItIs(ctx: AgentContext, params: URLSearchParams): Promise<Line[]> {
  const id = params.get("id") || "", gid = orderGid(id), account = ctx.connected.get("shopify");
  if (!gid || !account) return [];
  const { data, error } = await ctx.db.from("channel_orders").select("order_name,outstanding").eq("business_id", ctx.actor.businessId).eq("provider", "shopify").eq("provider_account_id", account).eq("external_order_id", gid).maybeSingle();
  if (error || !data) return [];
  const order = { id, name: (data as { order_name: string }).order_name }, owed = Number((data as { outstanding: string | number }).outstanding);
  const [parcels, payments, books] = await Promise.all([parcelsOfOrders(ctx, [order]), gatewayOfOrders(ctx, [order]), booksStep(ctx, order)]);
  const newest = parcels.get(id)?.[0], paid = payments.get(id)?.find(line => line.kind === "payment" && line.state === "captured");
  // Razorpay says it sent the money. Only the bank can say that it arrived.
  const values: [string, string][] = newest ? parcelSteps(newest, owed, ctx.now) : [];
  if (paid) values.push(["Paid online", paid.settled_at ? `Sent to your bank ${shortDay(paid.settled_at, ctx.now)}` : "Not sent to your bank yet"]);
  if (books) values.push(["In the books", books]);
  return values.length ? [{ kind: "values", heading: "Where it is", values, note: "Each line comes from a connection you switched on. Threadflo changes nothing there." }] : [];
}

export const agent: AgentModule = {
  async count(ctx) {
    const n = needsCount(await ctx.needs());
    return n ? `${n} ${n === 1 ? "needs" : "need"} you` : null;
  },
  lines: {
    async sales_orders(ctx) {
      const needs = await ctx.needs(), n = needsCount(needs);
      return n ? [{ kind: "row", title: `${count(n, "online order")} ${n === 1 ? "needs" : "need"} you`, detail: needsSummary(needs), href: viewHref("orders-need-you", "list") }] : [];
    },
    online_order: whereItIs,
  },
  views: {
    async list(ctx): Promise<View> {
      const needs = (await ctx.needs()).sort((a, b) => a.rank - b.rank), n = needsCount(needs), more = needs.length > n ? ` · ${needs.length} things to look at` : "";
      return { title: "Online orders", context: "Need you", back: "/sales/orders",
        sections: [{ heading: n ? `${n} ${n === 1 ? "needs" : "need"} you${more}` : "Nothing needs you", rows: needs.map(need => ({ title: need.title, detail: need.text, value: need.value, href: need.href })) }],
        bottom: n ? undefined : "When a line you switched on finds something, it shows here." };
    },
  },
};
