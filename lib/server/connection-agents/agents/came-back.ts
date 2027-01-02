/**
 * 12 · Parcels that came back, and the ones on the way back, as the courier tells it. It never adds stock.
 * Where the sale was recorded from the online order, Threadflo knows whether its pieces were taken back: then the parcel leaves the
 * list, or the line says "not checked in". For any other order that is not known and not said. Each parcel stays listed for at
 * most `keepDays` after the courier's date.
 */
import { shortDay } from "@/lib/connection-agents/lines";
import { urgency } from "@/lib/connection-agents/registry";
import { allParcels, checkedIn, daysAgo, orderOf, orderValue, ordersFor, parcelNeed, parcelsOnOrder, parcelTitle, RETURNS, stillNews } from "../courier-lines";
import type { AgentContext, AgentModule } from "../module";
import { orderHref, parcelKey, type Parcel } from "../parcels";

const WHAT: [string, string] = ["parcel that came back", "parcels that came back"];
/** The courier's date, or the nearest thing to one for how long to list it. */
const since = (one: Parcel) => one.returned_at ?? one.state_at ?? one.observed_at;
const reached = (one: Parcel, now: Date) => one.returned_at ? `Reached you ${shortDay(one.returned_at, now)}, says the courier` : "Back with you, says the courier";
const leaving = (one: Parcel, now: Date) => one.return_started_at ? `Coming back since ${shortDay(one.return_started_at, now)}` : "Coming back, says the courier";

/** Not being able to look is not the same as "not checked in": nothing is then said of it, and nothing leaves the list. */
const taken = (ctx: AgentContext, orders: string[]) => checkedIn(ctx, orders).catch(() => new Map<string, "yes" | "no" | "part">());

async function back(ctx: AgentContext) {
  const all = await allParcels(ctx, { states: ["returned", "returning"] });
  const returned = all.filter(one => one.state === "returned" && daysAgo(since(one), ctx.now) <= ctx.settings.keepDays).sort((a, b) => Date.parse(since(b)) - Date.parse(since(a)));
  const orders = await ordersFor(ctx, returned), checked = await taken(ctx, returned.flatMap(one => orderOf(orders, one)?.id ?? []));
  const here = returned.map(one => { const order = orderOf(orders, one); return { one, order, checked: order ? checked.get(order.id) ?? null : null }; }).filter(each => each.checked !== "yes");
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
      const { here, coming } = await back(ctx), orders = await ordersFor(ctx, coming);
      return [
        ...(here.length ? [{ kind: "group" as const, view: "done" as const, heading: "came back", counted: true, rows: here.map(({ one, order, checked }) =>
          ({ title: parcelTitle(one, order), detail: reached(one, ctx.now) + (checked === "no" ? " · not checked in" : ""), value: "Check in", href: order ? orderHref(order.id) : RETURNS, order: order?.id })) }] : []),
        ...(coming.length ? [{ kind: "group" as const, view: "done" as const, heading: "On the way back", rows: coming.map(one => {
          const order = orderOf(orders, one);
          return { title: parcelTitle(one, order), detail: leaving(one, ctx.now), value: orderValue(order), href: order ? orderHref(order.id) : undefined, order: order?.id };
        }) }] : []),
      ];
    },
    async online_order(ctx, params) {
      const parcels = (await parcelsOnOrder(ctx, params))?.parcels ?? [], id = params.get("id") || "", here = parcels.find(one => one.state === "returned");
      const checked = here ? (await taken(ctx, [id])).get(id) : undefined;
      const rest: [string, string][] = checked === "no" ? [["Checked in", "Not yet"]] : [];
      if (here && checked !== "yes") return [{ kind: "values", heading: "Came back", values: [["Reached you", here.returned_at ? `${shortDay(here.returned_at, ctx.now)}, says the courier` : "Says the courier"], ...rest], parcel: { of: parcelKey(here), inside: [["Came back", reached(here, ctx.now)], ...rest] }, note: "Stock changes only when you check each piece in." },
        { kind: "action", label: "Check the pieces in", href: RETURNS }];
      const coming = parcels.find(one => one.state === "returning" && stillNews(one, ctx.now));
      return coming ? [{ kind: "values", heading: "On the way back", values: [["Left", coming.return_started_at ? `${shortDay(coming.return_started_at, ctx.now)}, says the courier` : "Says the courier"]],
        parcel: { of: parcelKey(coming), inside: [["Coming back", coming.return_started_at ? `Left ${shortDay(coming.return_started_at, ctx.now)}, says the courier` : "Says the courier"]] }, note: "Stock changes only when you check each piece in." }] : [];
    },
  },
  async needs(ctx) {
    return (await back(ctx)).here.map(({ one, order }) => parcelNeed(one, order, one.returned_at ? `Came back ${shortDay(one.returned_at, ctx.now)}, says the courier` : "Came back, says the courier", WHAT, urgency("came-back")));
  },
};
