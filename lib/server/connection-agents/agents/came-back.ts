/**
 * 12 · Parcels that came back, and the ones on the way back, as the courier tells it. It never adds stock.
 * Nothing in Threadflo ties a returned piece to an online order, so whether a parcel was checked in is not known and is not
 * said: each one stays listed for `keepDays` after the courier's date.
 */
import { shortDay } from "@/lib/connection-agents/lines";
import { allParcels, daysAgo, orderOf, orderValue, ordersFor, parcelNeed, parcelsOnOrder, parcelTitle, RETURNS, stillNews } from "../courier-lines";
import type { AgentContext, AgentModule } from "../module";
import { orderHref, type Parcel } from "../parcels";

const WHAT: [string, string] = ["parcel that came back", "parcels that came back"];
/** The courier's date, or the nearest thing to one for how long to list it. */
const since = (one: Parcel) => one.returned_at ?? one.state_at ?? one.observed_at;
const reached = (one: Parcel, now: Date) => one.returned_at ? `Reached you ${shortDay(one.returned_at, now)}, says the courier` : "Back with you, says the courier";
const leaving = (one: Parcel, now: Date) => one.return_started_at ? `Coming back since ${shortDay(one.return_started_at, now)}` : "Coming back, says the courier";

async function back(ctx: AgentContext) {
  const all = await allParcels(ctx, { states: ["returned", "returning"] });
  const here = all.filter(one => one.state === "returned" && daysAgo(since(one), ctx.now) <= ctx.settings.keepDays).sort((a, b) => Date.parse(since(b)) - Date.parse(since(a)));
  const coming = all.filter(one => one.state === "returning" && stillNews(one, ctx.now)).sort((a, b) => Date.parse(b.return_started_at ?? since(b)) - Date.parse(a.return_started_at ?? since(a)));
  return { here, coming };
}

export const agent: AgentModule = {
  async count(ctx) {
    const n = (await back(ctx)).here.length;
    return n ? String(n) : null;
  },
  lines: {
    async online_orders(ctx, params) {
      if (params.get("view") !== "done") return [];
      const { here, coming } = await back(ctx), orders = await ordersFor(ctx, [...here, ...coming]);
      return [
        ...(here.length ? [{ kind: "group" as const, view: "done" as const, heading: `${here.length} came back`, rows: here.map(one => {
          const order = orderOf(orders, one);
          return { title: parcelTitle(one, order), detail: reached(one, ctx.now), value: "Check in", href: order ? orderHref(order.id) : RETURNS };
        }) }] : []),
        ...(coming.length ? [{ kind: "group" as const, view: "done" as const, heading: "On the way back", rows: coming.map(one => {
          const order = orderOf(orders, one);
          return { title: parcelTitle(one, order), detail: leaving(one, ctx.now), value: orderValue(order), href: order ? orderHref(order.id) : undefined };
        }) }] : []),
      ];
    },
    async online_order(ctx, params) {
      const parcels = (await parcelsOnOrder(ctx, params))?.parcels ?? [], here = parcels.find(one => one.state === "returned");
      if (here) return [{ kind: "values", heading: "Came back", values: [["Reached you", here.returned_at ? `${shortDay(here.returned_at, ctx.now)}, says the courier` : "Says the courier"]], note: "Stock changes only when you check each piece in." },
        { kind: "action", label: "Check the pieces in", href: RETURNS }];
      const coming = parcels.find(one => one.state === "returning" && stillNews(one, ctx.now));
      return coming ? [{ kind: "values", heading: "On the way back", values: [["Left", coming.return_started_at ? `${shortDay(coming.return_started_at, ctx.now)}, says the courier` : "Says the courier"]], note: "Stock changes only when you check each piece in." }] : [];
    },
  },
  async needs(ctx) {
    const { here } = await back(ctx), orders = await ordersFor(ctx, here);
    return here.map(one => parcelNeed(one, orderOf(orders, one), one.returned_at ? `Came back ${shortDay(one.returned_at, ctx.now)}, says the courier` : "Came back, says the courier", WHAT, 12));
  },
};
