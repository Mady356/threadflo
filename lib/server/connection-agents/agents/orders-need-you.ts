/**
 * 1 · Orders that need you. One order, followed to the end: ordered, sent, delivered or back, money in, in the books.
 * It reads nothing new. On Sales it gathers what the other switched-on agents found that needs a person, and on an
 * order it says where the order is, one line for each connection that knows something.
 */
import { count, daysBetween, money, shortDay, type Line, type View } from "@/lib/connection-agents/lines";
import { NEED_YOU } from "@/lib/connection-agents/registry";
import { orderGid } from "@/lib/threadflo/online-orders";
import { booksStep } from "../books-step";
import { gatewayOfOrders } from "../gateway";
import type { AgentContext, AgentModule, Need } from "../module";
import { ordersFound, searched } from "../order-search";
import { carrier, parcelKey, parcelsOfOrders, type Parcel } from "../parcels";
import { manages } from "../state";

/**
 * One reason for each order: its most urgent. Sorted most urgent first. Something that is not about one order stays as it is.
 * Every list, row and count is made from this, so the kinds always add up to the orders.
 */
export function oneReasonEach(needs: Need[]): Need[] {
  const seen = new Set<string>();
  return [...needs].sort((a, b) => a.rank - b.rank).filter(need => { if (need.order === null) return true; const first = !seen.has(need.order); seen.add(need.order); return first; });
}
/** "2 failed deliveries · 1 came back · 3 others": the two most urgent kinds by name, the rest counted together. */
export function needsSummary(needs: Need[]): string {
  const kinds = new Map<string, { what: [string, string]; n: number }>();
  for (const need of oneReasonEach(needs)) { const kind = kinds.get(need.what[0]) ?? { what: need.what, n: 0 }; kind.n += 1; kinds.set(need.what[0], kind); }
  const all = [...kinds.values()], named = all.length <= 3 ? all : all.slice(0, 2), rest = all.slice(named.length).reduce((sum, kind) => sum + kind.n, 0);
  return [...named.map(kind => `${kind.n} ${kind.what[kind.n === 1 ? 0 : 1]}`), rest ? count(rest, "other") : ""].filter(Boolean).join(" · ");
}
/** How many orders need someone, however many lines speak of each. */
export const needsCount = (needs: Need[]) => oneReasonEach(needs).length;

const moving: Partial<Record<Parcel["state"], string>> = { booked: "Waiting to be picked up", picked_up: "Picked up", moving: "On the way", out_for_delivery: "Out for delivery" };
/** What else this order's page shows. `short`: another line gives the reason or the day, so only the state is said. `silent`: it says the state too. `money`: an owner or admin is looking. */
export type Around = { short?: boolean; silent?: boolean; money?: boolean };
/** The labels of the one row that says where the parcel is now. */
const STATE_LABELS = ["Delivered", "Delivery", "Now", "Coming back", "Came back", "Parcel"];
/** The lines of "Where it is" that a parcel can speak for. Every date is the courier's word. */
export function parcelSteps(parcel: Parcel, owed: number, now: Date, { short = false, silent = false, money: seesMoney = true }: Around = {}): [string, string][] {
  const steps: [string, string][] = [], sent = parcel.picked_up_at ?? parcel.booked_at;
  // A parcel that is only booked has not left the shop.
  if (sent) steps.push([parcel.state === "booked" ? "Booked" : "Sent", `${shortDay(sent, now)} · ${carrier(parcel)}`]);
  if (parcel.state === "delivered") steps.push(["Delivered", parcel.delivered_at ? shortDay(parcel.delivered_at, now) : "Says the courier"]);
  else if (parcel.state === "failed") steps.push(["Delivery", short ? "Could not be delivered" : ["Could not be delivered", parcel.failure_reason].filter(Boolean).join(" · ")]);
  else if (short && ["returning", "returned", "lost", "damaged"].includes(parcel.state)) steps.push(["Now", { returning: "Coming back", returned: "Came back", lost: "Lost", damaged: "Damaged" }[parcel.state as string]!]);
  else if (parcel.state === "returning") steps.push(["Coming back", parcel.return_started_at ? `Since ${shortDay(parcel.return_started_at, now)}` : "On its way back"]);
  else if (parcel.state === "returned") steps.push(["Came back", parcel.returned_at ? `${shortDay(parcel.returned_at, now)}, says the courier` : "Says the courier"]);
  else if (parcel.state === "lost" || parcel.state === "damaged") steps.push(["Parcel", `Marked ${parcel.state} by the courier`]);
  else if (moving[parcel.state] && !silent) steps.push(["Now", moving[parcel.state]!]);
  if (seesMoney && parcel.cash_on_delivery && parcel.state === "delivered") {
    if (parcel.payout_state === "paid") steps.push(["Cash on delivery", ["Paid out", parcel.payout_at ? shortDay(parcel.payout_at, now) : ""].filter(Boolean).join(" ")]);
    // No word of a payout is not the same as "not paid out".
    else if (parcel.payout_state === "due" && parcel.delivered_at) steps.push(["Cash on delivery", `${money(parcel.collect ?? owed)} not paid out · ${count(Math.max(daysBetween(parcel.delivered_at, now), 0), "day")}`]);
  }
  return steps;
}

/** Which line on this page already tells the parcel's trouble in full: 10 a failed delivery, 11 one that is stuck, 12 one that came back. */
const TELLS: Partial<Record<Parcel["state"], string>> = { failed: "failed-deliveries", lost: "parcels-not-moving", damaged: "parcels-not-moving", booked: "parcels-not-moving", returning: "came-back", returned: "came-back" };
async function around(ctx: AgentContext, parcel: Parcel): Promise<Around> {
  const key = TELLS[parcel.state], told = key ? (await ctx.says(key)).length > 0 : false;
  // "Waiting to be picked up" beside "Not picked up · 3 days" would be the same thing twice.
  return { short: told, silent: told && parcel.state === "booked" };
}

async function whereItIs(ctx: AgentContext, params: URLSearchParams): Promise<Line[]> {
  const id = params.get("id") || "", gid = orderGid(id), account = ctx.connected.get("shopify");
  if (!gid || !account) return [];
  const { data, error } = await ctx.db.from("channel_orders").select("order_name,outstanding").eq("business_id", ctx.actor.businessId).eq("provider", "shopify").eq("provider_account_id", account).eq("external_order_id", gid).maybeSingle();
  if (error || !data) return [];
  const order = { id, name: (data as { order_name: string }).order_name }, owed = Number((data as { outstanding: string | number }).outstanding);
  const [parcels, payments, books] = await Promise.all([parcelsOfOrders(ctx, [order]), gatewayOfOrders(ctx, [order]), booksStep(ctx, order)]);
  // What was paid out, and what went to the bank, is for an owner or admin, as it is in the lists of 13 and 20.
  const sees = manages(ctx.actor), newest = parcels.get(id)?.find(one => ctx.connected.has(one.provider)), paid = payments.get(id)?.find(line => line.kind === "payment" && line.state === "captured");
  // Razorpay says it sent the money. Only the bank can say that it arrived.
  const values: [string, string][] = newest ? parcelSteps(newest, owed, ctx.now, { money: sees, ...await around(ctx, newest) }) : [];
  if (paid && sees) values.push(["Paid online", paid.settled_at ? `Sent to your bank ${shortDay(paid.settled_at, ctx.now)}` : "Not sent to your bank yet"]);
  if (books) values.push(["In the books", books]);
  return values.length ? [{ kind: "values", heading: "Where it is", values, parcel: newest ? { of: parcelKey(newest), state: values.find(([label]) => STATE_LABELS.includes(label))?.[0] } : {}, note: "Each line comes from a connection you switched on. Threadflo changes nothing there." }] : [];
}

export const agent: AgentModule = {
  async count(ctx) {
    const n = needsCount(await ctx.needs());
    return n ? `${n} ${n === 1 ? "needs" : "need"} you` : null;
  },
  lines: {
    async sales_orders(ctx) {
      const needs = await ctx.needs(), n = needsCount(needs);
      return n ? [{ kind: "row", title: `${count(n, "online order")} ${n === 1 ? "needs" : "need"} you`, detail: needsSummary(needs), href: NEED_YOU }] : [];
    },
    online_order: whereItIs,
  },
  views: {
    // Drawn by Online orders, as a view of it. The search takes one reason for each order first, so that it finds what the list shows.
    async list(ctx, params): Promise<View> {
      const all = oneReasonEach(await ctx.needs()), query = searched(params), found = query ? await ordersFound(ctx, all.flatMap(need => need.order ?? []), query) : null;
      const needs = found ? all.filter(need => need.order ? found.has(need.order) : need.title.toLowerCase().includes(query.toLowerCase())) : all, n = needs.length;
      return { title: "Online orders", context: "Need you", back: "/sales/orders",
        sections: [{ heading: n ? `${n} ${n === 1 ? "needs" : "need"} you` : query ? "No matching orders" : "Nothing needs you", rows: needs.map(need => ({ title: need.title, detail: need.text, value: need.value, href: need.href })) }],
        bottom: n || query ? undefined : "When a line you switched on finds something, it shows here." };
    },
  },
};
