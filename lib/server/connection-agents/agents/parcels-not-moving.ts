/**
 * 11 · Parcels not moving. Booked and never picked up, on the way with no news for days, or marked lost or damaged.
 * "News", not "scan": without the courier's own push the newest date known may not be a scan.
 * Days are counted to when the courier was last asked: a parcel Threadflo has not asked about is not called stuck.
 */
import { count, shortDay } from "@/lib/connection-agents/lines";
import { urgency } from "@/lib/connection-agents/registry";
import { allParcels, daysAgo, daysKnown, NEWS_DAYS, orderOf, orderValue, ordersFor, parcelNeed, parcelsOnOrder, parcelTitle, stillNews, withLastRead, type Known } from "../courier-lines";
import type { AgentContext, AgentModule } from "../module";
import { orderHref, parcelKey } from "../parcels";

const WHAT: [string, string] = ["parcel not moving", "parcels not moving"];
/** `group`: the order the drawing lists them in. `text` is the row; `short` leaves out the days. */
export type Stuck = { group: 0 | 1 | 2; days: number; text: string; short: string };
export function stuck(one: Known, settings: Record<string, number>, now: Date): Stuck | null {
  if (one.state === "lost" || one.state === "damaged") {
    const days = daysAgo(one.state_at ?? one.observed_at, now), text = `Marked ${one.state} by the courier`;
    return days <= NEWS_DAYS ? { group: 2, days, text, short: text } : null;
  }
  if (!stillNews(one, now)) return null;
  if (one.state === "booked") {
    const days = one.booked_at ? daysKnown(one.booked_at, one, now) : 0;
    return one.booked_at && days >= settings.pickupDays ? { group: 1, days, text: `Not picked up · ${count(days, "day")}`, short: "Not picked up" } : null;
  }
  if (!["picked_up", "moving", "out_for_delivery"].includes(one.state)) return null;
  // Being picked up is news too. Without either, the last change of state is the last that was heard.
  const heard = [one.last_scan_at, one.picked_up_at].filter((at): at is string => Boolean(at)).sort((a, b) => Date.parse(b) - Date.parse(a)), last = heard[0] ?? one.state_at;
  if (!last) return null;
  const days = daysKnown(last, one, now), short = `No news since ${shortDay(last, now)}`;
  return days >= settings.scanDays ? { group: 0, days, text: `${short} · ${count(days, "day")}`, short } : null;
}

async function found(ctx: AgentContext) {
  const parcels = (await withLastRead(ctx, await allParcels(ctx, { states: ["booked", "picked_up", "moving", "out_for_delivery", "lost", "damaged"] }))).flatMap(one => {
    const why = stuck(one, ctx.settings, ctx.now);
    return why ? [{ one, why }] : [];
  }).sort((a, b) => a.why.group - b.why.group || b.why.days - a.why.days);
  const orders = await ordersFor(ctx, parcels.map(({ one }) => one));
  return parcels.map(each => ({ ...each, order: orderOf(orders, each.one) }));
}

export const agent: AgentModule = {
  async count(ctx) {
    const n = (await found(ctx)).length;
    return n ? String(n) : null;
  },
  lines: {
    async online_orders(ctx, params) {
      if (params.get("view") !== "done") return [];
      const all = await found(ctx);
      return all.length ? [{ kind: "group", view: "done", heading: "not moving", counted: true,
        rows: all.map(({ one, why, order }) => ({ title: parcelTitle(one, order), detail: why.text, value: orderValue(order), href: order ? orderHref(order.id) : undefined, order: order?.id })) }] : [];
    },
    async online_order(ctx, params) {
      const found = (await withLastRead(ctx, (await parcelsOnOrder(ctx, params))?.parcels ?? [])).flatMap(one => { const why = stuck(one, ctx.settings, ctx.now); return why ? [{ one, why }] : []; })[0];
      return found ? [{ kind: "values", heading: "Parcel", values: [["Not moving", found.why.text]], parcel: { of: parcelKey(found.one) }, note: "From the courier’s own tracking. Threadflo does not contact the courier." }] : [];
    },
  },
  needs: async ctx => (await found(ctx)).map(({ one, why, order }) => parcelNeed(one, order, why.short, WHAT, urgency("parcels-not-moving"))),
};
