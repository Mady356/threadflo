/**
 * 10 · Failed deliveries. Parcels the courier says it could not deliver, with its reason and which try it was.
 * It tells only: nothing here answers the courier or contacts the customer.
 */
import type { Line } from "@/lib/connection-agents/lines";
import { urgency } from "@/lib/connection-agents/registry";
import { allParcels, daysAgo, orderOf, ordersFor, panel, parcelNeed, parcelsOnOrder, parcelTitle, reason, stillNews, when } from "../courier-lines";
import type { AgentContext, AgentModule } from "../module";
import { orderHref, parcelKey, providerName, type Parcel } from "../parcels";

const WHAT: [string, string] = ["failed delivery", "failed deliveries"];
export const nth = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
const newest = (a: Parcel, b: Parcel) => (Date.parse(b.state_at ?? "") || 0) - (Date.parse(a.state_at ?? "") || 0);

async function failed(ctx: AgentContext) {
  const parcels = (await allParcels(ctx, { states: ["failed"] })).filter(one => stillNews(one, ctx.now)).sort(newest), orders = await ordersFor(ctx, parcels);
  return parcels.map(one => ({ one, order: orderOf(orders, one) }));
}
const detail = (one: Parcel) => [reason(one) ?? "No reason given", one.tries ? `${nth(one.tries)} try` : ""].filter(Boolean).join(" · ");

function onOrder(one: Parcel, now: Date): Line[] {
  const values: [string, string][] = [["Courier says", reason(one) ?? "Could not be delivered"]];
  // When a courier gives no time, the store holds the time it was read, which is not when it was tried.
  const last = one.state_at && Date.parse(one.state_at) !== Date.parse(one.observed_at) ? when(one.state_at, now) : null;
  if (one.tries) values.push(["Tries", last ? `${one.tries}, the last ${last}` : String(one.tries)]);
  else if (last) values.push(["Last try", last[0].toUpperCase() + last.slice(1)]);
  // Shiprocket's own guide gives 24 to 48 hours to answer (apidocs.shiprocket.in/guides/ndr-workflow). Delhivery's time is not known, so it is not said.
  if (one.provider === "shiprocket") values.push(["Comes back", one.state_at && daysAgo(one.state_at, now) > 2 ? "Unless answered, soon" : "Unless answered, in a day or two"]);
  const name = providerName(one.provider);
  return [{ kind: "values", heading: "Delivery", values, parcel: { of: parcelKey(one), inside: [["Delivery", "Could not be delivered"], ...(reason(one) ? [["Courier says", reason(one)!] as [string, string]] : []), ...values.slice(1)] }, note: `Ring the customer from ${name}. Threadflo keeps no phone number.` }, { kind: "action", label: `Answer in ${name}`, href: panel(one.provider), external: true }];
}

export const agent: AgentModule = {
  async count(ctx) {
    const n = (await failed(ctx)).length;
    return n ? `${n} to answer` : null;
  },
  lines: {
    async online_orders(ctx, params) {
      if (params.get("view") !== "done") return [];
      const found = await failed(ctx);
      return found.length ? [{ kind: "group", view: "done", heading: "could not be delivered", counted: true,
        rows: found.map(({ one, order }) => ({ title: parcelTitle(one, order), detail: detail(one), value: order ? "Answer" : undefined, href: order ? orderHref(order.id) : undefined, order: order?.id })) }] : [];
    },
    async online_order(ctx, params) {
      const one = (await parcelsOnOrder(ctx, params))?.parcels.find(each => each.state === "failed" && stillNews(each, ctx.now));
      return one ? onOrder(one, ctx.now) : [];
    },
  },
  needs: async ctx => (await failed(ctx)).map(({ one, order }) => parcelNeed(one, order, "Could not be delivered · answer today", WHAT, urgency("failed-deliveries"))),
};
