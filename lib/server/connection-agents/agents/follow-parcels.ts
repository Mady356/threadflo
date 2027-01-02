/**
 * 17 · Follow parcels. On a sent online order: where its Delhivery parcel is, or the one line that asks for its waybill.
 * It reads what the reader stored (../readers/delhivery.ts). It never calls Delhivery.
 */
import type { Line } from "@/lib/connection-agents/lines";
import { dayTime } from "@/lib/threadflo/online-orders";
import type { AgentContext, AgentModule } from "../module";
import { parcelsOfOrders, type Parcel } from "../parcels";
import { UNFINISHED } from "../readers/delhivery";
import { delhiveryNumbers, otherCourier, sentOrder } from "../waybills";

/** Four digits at a time, as people read one aloud. */
const spaced = (waybill: string) => waybill.replace(/(\d{4})(?=\d)/g, "$1 ");
const SAYS: Partial<Record<Parcel["state"], string>> = { booked: "Waiting to be picked up", picked_up: "Picked up", moving: "In transit", out_for_delivery: "Out for delivery", delivered: "Delivered", failed: "Could not be delivered",
  returning: "Coming back to you", returned: "Came back to you", lost: "Lost", damaged: "Damaged", cancelled: "Cancelled" };
/** Read, and Delhivery had nothing to say of this number. */
const notKnown = (one: Parcel) => one.state === "unknown" && one.source === "read" && !one.state_words;
function says(one: Parcel) {
  const [word, place] = (one.state_words ?? "").split(" · ");
  if (one.state === "unknown") return one.state_words || (notKnown(one) ? "It does not know this number" : "Not read yet");
  const reason = one.state === "failed" ? one.failure_reason : ["moving", "returning", "picked_up"].includes(one.state) ? place : "";
  return [SAYS[one.state] ?? word, reason].filter(Boolean).join(" · ");
}

/**
 * What the other lines on this order already say of its one parcel, so that it is not said again here. An order with several
 * parcels is spelled out whole: which of them the others speak of could not be told.
 */
async function saidElsewhere(ctx: AgentContext, one: Parcel): Promise<{ state: boolean; tries: boolean; scan: boolean }> {
  const [where, failed, stuck, back] = await Promise.all(["orders-need-you", "failed-deliveries", "parcels-not-moving", "came-back"].map(key => ctx.says(key)));
  const first = where.some(line => line.kind === "values" && line.values.some(([label]) => ["Delivered", "Delivery", "Now", "Coming back", "Came back"].includes(label)));
  const state = one.state !== "unknown" && (first || failed.length > 0 || back.length > 0 || (stuck.length > 0 && ["booked", "lost", "damaged"].includes(one.state)));
  // The last try, the last news and the day it arrived are each the last scan as well, where another line gives them.
  const tried = failed.length > 0 && Date.parse(one.last_scan_at ?? "") === Date.parse(one.state_at ?? ""), quiet = stuck.length > 0 && ["picked_up", "moving", "out_for_delivery"].includes(one.state), arrived = state && Boolean(one.state === "delivered" ? one.delivered_at : one.state === "returned" && one.returned_at);
  return { state, tries: failed.length > 0, scan: tried || quiet || arrived };
}

async function onOrder(ctx: AgentContext, params: URLSearchParams): Promise<Line[]> {
  const order = await sentOrder(ctx.db, ctx.actor.businessId, ctx.connected.get("shopify"), params.get("id") || "");
  if (!order || !ctx.connected.has("delhivery")) return [];
  const all = (await parcelsOfOrders(ctx, [order])).get(order.id) ?? [], parcels = all.filter(one => one.provider === "delhivery" && one.waybill);
  const page = "/sales/orders/online/waybill?" + new URLSearchParams({ id: order.id });
  // A parcel booked through Shiprocket belongs to Shiprocket's account, so Delhivery would not know its number here.
  if (!parcels.length && (all.length || otherCourier(order.tracking))) return [];
  const unread = delhiveryNumbers(order.tracking).filter(number => !parcels.some(one => one.waybill === number));
  if (!parcels.length && !unread.length) return [
    { kind: "values", heading: "Parcel", parcel: {}, values: [["Courier", "Delhivery"]], note: "Delhivery cannot list a shop’s parcels, so Threadflo needs each waybill number once." },
    { kind: "row", title: "Waybill", detail: "Not added yet", value: "Add", href: page },
  ];
  // A number that was typed wrong gives way to one Delhivery knows.
  const told = parcels.some(one => !notKnown(one)) ? parcels.filter(one => !notKnown(one)) : parcels;
  const said = all.length === 1 && told.length === 1 && !unread.length ? await saidElsewhere(ctx, told[0]) : { state: false, tries: false, scan: false };
  const place = (one: Parcel) => ["moving", "returning", "picked_up"].includes(one.state) ? one.state_words?.split(" · ")[1] : undefined;
  const shown: [string, string][][] = [
    ...told.map(one => [["Waybill", spaced(one.waybill!)], ...(!said.state ? [["Delhivery says", says(one)]] : place(one) ? [["Last at", place(one)!]] : []), ...(one.state === "failed" && one.tries && !said.tries ? [["Tries", String(one.tries)]] : []), ...(one.last_scan_at && one.state !== "unknown" && !said.scan ? [["Last scan", dayTime(one.last_scan_at, ctx.now)]] : [])] as [string, string][]),
    ...unread.map(number => [["Waybill", spaced(number)], ["Delhivery says", "Not read yet"]] as [string, string][]),
  ].slice(0, 4);
  const lines: Line[] = shown.map((values, i) => ({ kind: "values", heading: shown.length > 1 ? `Parcel ${i + 1}` : "Parcel", values, parcel: {}, ...(i === shown.length - 1 && { note: "Read from Delhivery. Threadflo only reads tracking." }) }));
  if (told.length && told.every(notKnown) && !unread.length) lines.push({ kind: "row", title: "Waybill", detail: "Delhivery does not know this number. Check it.", value: "Change", href: page });
  return lines;
}

export const agent: AgentModule = {
  async count(ctx) {
    const { data, error } = await ctx.db.from("courier_parcels").select("parcel_ref").eq("business_id", ctx.actor.businessId).eq("provider", "delhivery").in("state", UNFINISHED).limit(1000);
    const n = error ? 0 : data?.length ?? 0;
    return n ? `${n === 1000 ? "1,000 or more" : n} followed` : null;
  },
  lines: { online_order: onOrder },
};
