/**
 * Whether Threadflo's copy of a shop's orders is right: one day's orders as Sales holds them, beside Shopify's answer now. Pure.
 *
 * Payment and how it is paid are compared apart, so two cash on delivery orders, one collected and one not, never look alike.
 * Nothing is corrected here. An update brings what Shopify changed later; anything else is a mistake of ours to find.
 */
import { dayTime, onlineOrder, orderMoney, paymentWords, type OnlineOrder, type OnlineShop, type StoredLine, type StoredOrder } from "./online-orders";

/** An order as Threadflo stores it, with the time Shopify last changed it. */
export type HeldOrder = StoredOrder & { source_updated_at: string };
export type Difference = { about: "Order number" | "Placed" | "Items" | "Total" | "Still to pay" | "Payment" | "Paid by" | "Sending"; threadflo: string; shopify: string };
/** missing: only Shopify has it. extra: only Threadflo has it. later: Shopify changed it after Threadflo last read, which an update brings. */
export type CheckedOrder = { order: OnlineOrder; result: "same" | "differs" | "missing" | "extra"; later: boolean; differences: Difference[] };
export type DayCheck = { orders: CheckedOrder[]; same: number; differ: number };
/** complete: false when Shopify did not send the whole day in time, so an all-clear would be a guess. */
export type DayPage = DayCheck & { day: string; shop: OnlineShop; checkedAt: string; complete: boolean };

const paise = (value: string | number) => Math.round(Number(value) * 100);
const sending: Record<string, string> = { FULFILLED: "Sent", UNFULFILLED: "Not sent", PARTIALLY_FULFILLED: "Partly sent", RESTOCKED: "Restocked", ON_HOLD: "On hold", SCHEDULED: "Scheduled", IN_PROGRESS: "Being sent", PENDING_FULFILLMENT: "Being sent" };
const sendingWords = (order: HeldOrder) => order.gone_at ? "Removed in Shopify" : order.cancelled_at ? "Cancelled" : sending[order.fulfilment_status] ?? order.fulfilment_status;
const sendingState = (order: HeldOrder) => [order.gone_at && "deleted", order.cancelled_at && "cancelled", order.fulfilment_status].filter(Boolean).join(", ");
const methods = (order: HeldOrder) => [...order.payment_methods].sort().join(", ") || "Not said";

const lineWords = (line: StoredLine | undefined, currency: string) => !line || line.quantity < 1 ? null
  : [`${[line.title, line.option === "Default Title" ? "" : line.option].filter(Boolean).join(" · ")}: ${line.quantity} ${line.quantity === 1 ? "pc" : "pcs"}`, line.toSend !== line.quantity && `${line.toSend} to send`, orderMoney(Number(line.total), currency)].filter(Boolean).join(", ");
/** The lines that are not the same on both sides. A line taken off an order stays in Shopify with a quantity of nothing, which is no line. */
function items(ours: HeldOrder, theirs: HeldOrder): Difference[] {
  const mine = new Map(ours.lines.map(line => [line.id, line])), yours = new Map(theirs.lines.map(line => [line.id, line])), left: string[] = [], right: string[] = [];
  for (const id of new Set([...mine.keys(), ...yours.keys()])) {
    const a = lineWords(mine.get(id), ours.currency), b = lineWords(yours.get(id), theirs.currency);
    if (a === b) continue;
    if (a) left.push(a);
    if (b) right.push(b);
  }
  const more = ours.lines_complete !== theirs.lines_complete;
  if (!left.length && !right.length && !more) return [];
  const say = (parts: string[], complete: boolean) => [...parts, more && !complete && "more items than were read"].filter(Boolean).join("; ") || (more ? "every item" : "not there");
  return [{ about: "Items", threadflo: say(left, ours.lines_complete), shopify: say(right, theirs.lines_complete) }];
}

/** Everything that is not the same about one order. */
export function orderDifferences(ours: HeldOrder, theirs: HeldOrder, now = new Date()): Difference[] {
  const found: Difference[] = [], add = (about: Difference["about"], same: boolean, threadflo: string, shopify: string) => { if (!same) found.push({ about, threadflo, shopify }); };
  /** Two of Shopify's states that Sales shows with the same words are told apart by Shopify's own. */
  const state = (about: "Payment" | "Sending", a: string | null, b: string | null, words: [string, string]) => { const own = (raw: string | null) => (raw ?? "nothing said").toLowerCase().replaceAll("_", " "); add(about, a === b, words[0] === words[1] ? own(a) : words[0], words[0] === words[1] ? own(b) : words[1]); };
  const money = (about: "Total" | "Still to pay", a: string | number, b: string | number) => add(about, paise(a) === paise(b) && ours.currency === theirs.currency, orderMoney(Number(a), ours.currency), orderMoney(Number(b), theirs.currency));
  add("Order number", ours.order_name === theirs.order_name, ours.order_name, theirs.order_name);
  add("Placed", Date.parse(ours.placed_at) === Date.parse(theirs.placed_at), dayTime(ours.placed_at, now), dayTime(theirs.placed_at, now));
  found.push(...items(ours, theirs));
  money("Total", ours.total, theirs.total); money("Still to pay", ours.outstanding, theirs.outstanding);
  state("Payment", ours.financial_status, theirs.financial_status, [paymentWords(ours.financial_status), paymentWords(theirs.financial_status)]);
  add("Paid by", methods(ours) === methods(theirs), methods(ours), methods(theirs));
  state("Sending", sendingState(ours), sendingState(theirs), [sendingWords(ours), sendingWords(theirs)]);
  return found;
}

/** `theirs`: the orders placed on one day, from Shopify. `ours`: the same ones and any other of that day, from Threadflo. `readAt`: when Threadflo last read orders. What needs a look comes first, then the newest. */
export function checkDay(ours: HeldOrder[], theirs: HeldOrder[], readAt: string | null, now = new Date()): DayCheck {
  const held = new Map(ours.map(order => [order.external_order_id, order])), there = new Map(theirs.map(order => [order.external_order_id, order])), orders: CheckedOrder[] = [];
  const show = (order: HeldOrder) => onlineOrder(order, new Map(), new Map(), now), after = (a: string, b: string | null) => !b || Date.parse(a) > Date.parse(b);
  for (const order of there.values()) {
    const mine = held.get(order.external_order_id), differences = mine ? orderDifferences(mine, order, now) : [];
    orders.push(!mine ? { order: show(order), result: "missing", later: after(order.source_updated_at, readAt), differences }
      : { order: show(mine), result: differences.length ? "differs" : "same", later: differences.length > 0 && after(order.source_updated_at, mine.source_updated_at), differences });
  }
  // One that Shopify deleted and Threadflo knows of is told as such in Sales. It is not a difference.
  for (const order of held.values()) if (!there.has(order.external_order_id) && !order.gone_at) orders.push({ order: show(order), result: "extra", later: false, differences: [] });
  const same = orders.filter(checked => checked.result === "same").length;
  orders.sort((a, b) => Number(a.result === "same") - Number(b.result === "same") || Date.parse(b.order.placedAt) - Date.parse(a.order.placedAt) || b.order.name.localeCompare(a.order.name));
  return { orders, same, differ: orders.length - same };
}
