/** 26 · Sending costs. What one month's Shiprocket parcels cost to send and be paid for. Costs only, added up from what is stored. */
import { count, money, viewHref, type Row, type View, type ViewAction } from "@/lib/connection-agents/lines";
import { allParcels, paymentFees } from "../courier-lines";
import type { AgentContext, AgentModule } from "../module";
import type { Parcel } from "../parcels";

const india = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(now).slice(0, 7);
const move = (month: string, by: number) => { const [year, at] = month.split("-").map(Number); return new Date(Date.UTC(year, at - 1 + by, 1)).toISOString().slice(0, 7); };
const start = (month: string) => new Date(month + "-01T00:00:00+05:30").toISOString();
export const monthName = (month: string, now: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", ...(month.slice(0, 4) !== india(now).slice(0, 4) && { year: "numeric" }) }).format(new Date(month + "-01T00:00:00Z"));

export type Costs = { total: number; each: number | null; rows: Row[]; unpriced: number; back: number; backOnCash: number };
/**
 * A parcel that came back is counted once, in its own row with both of its ways, and not under Freight as well.
 * `fees`: what the payment gateway took, when it is connected.
 */
export function costs(parcels: Parcel[], fees: { fees: number; payments: number; unknown: number } | null): Costs {
  const back = parcels.filter(one => one.state === "returned" || one.state === "returning"), out = parcels.filter(one => !back.includes(one));
  const add = (list: Parcel[], of: (one: Parcel) => number | null) => list.reduce((sum, one) => sum + (of(one) ?? 0), 0);
  const freight = add(out, one => one.freight), cash = parcels.filter(one => (one.cash_fee ?? 0) > 0), cashFees = add(cash, one => one.cash_fee), ways = add(back, one => one.freight) + add(back, one => one.return_freight);
  const noFreight = out.filter(one => one.freight === null).length, notBothWays = back.filter(one => one.freight === null || one.return_freight === null).length;
  const rows: Row[] = [];
  if (out.length) rows.push({ title: "Freight", value: noFreight < out.length ? money(freight) : "Not given", detail: count(out.length, "parcel") + (noFreight && noFreight < out.length ? ` · cost not given for ${noFreight}` : "") });
  if (cash.length) rows.push({ title: "Cash-on-delivery fees", value: money(cashFees), detail: count(cash.length, "parcel") });
  if (back.length) rows.push({ title: "Parcels that came back", value: money(ways), detail: `${count(back.length, "parcel")}, both ways` + (notBothWays ? ` · cost not given in full for ${notBothWays}` : "") });
  if (fees) rows.push({ title: "Payment fees", value: money(fees.fees), detail: `Razorpay, with GST · ${count(fees.payments, "payment")}` + (fees.unknown ? ` · fee not given for ${fees.unknown}` : "") });
  // Each row shows whole rupees. The sum is of what the rows show, so that it adds up for whoever checks it.
  const total = [freight, cashFees, ways, fees?.fees ?? 0].reduce((sum, one) => sum + Math.round(one), 0), unpriced = noFreight + notBothWays;
  return { total, each: parcels.length && !unpriced && !fees?.unknown ? total / parcels.length : null, rows, unpriced, back: back.length, backOnCash: back.filter(one => one.cash_on_delivery).length };
}

/** A parcel belongs to the month it was booked in, or picked up in when no booking date is given. A cancelled one was not sent. */
async function sent(ctx: AgentContext, month: string): Promise<Parcel[]> {
  const from = start(month), to = start(move(month, 1)), ask = { couriers: ["shiprocket" as const] };
  const [booked, picked] = await Promise.all([allParcels(ctx, { ...ask, between: { column: "booked_at", from, to } }), allParcels(ctx, { ...ask, between: { column: "picked_up_at", from, to }, empty: "booked_at" })]);
  return [...booked, ...picked].filter(one => one.state !== "cancelled");
}

export const agent: AgentModule = {
  views: {
    async month(ctx, params): Promise<View> {
      const current = india(ctx.now), asked = params.get("month") || "", month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(asked) && asked <= current ? asked : current;
      const parcels = await sent(ctx, month), other = (to: string): ViewAction => ({ kind: "link", label: monthName(to, ctx.now), href: viewHref("sending-costs", "month", { month: to }) });
      const more = [other(move(month, -1)), ...(month < current ? [other(move(month, 1))] : [])], title = "Sending costs", context = `${monthName(month, ctx.now)} · ${count(parcels.length, "parcel")}`;
      if (!parcels.length) return { title, context, top: "Shiprocket has told Threadflo of no parcels booked in this month.", sections: [], more };
      // Payment fees are an extra. When they cannot be read the page says so, and the parcels still show.
      const fees = await paymentFees(ctx, start(month), start(move(month, 1))).catch(() => undefined), found = costs(parcels, fees ?? null);
      return { title, context, top: "What it cost to send these parcels and be paid for them, from what Shiprocket says. Costs only. This is not profit.",
        sections: [{ heading: found.each !== null ? `${money(found.total)} in all · ${money(Math.round(found.each))} a parcel` : `${money(found.total)} known so far`, rows: found.rows }],
        bottom: [found.backOnCash ? `${found.backOnCash} of the ${found.back} that came back ${found.backOnCash === 1 ? "was" : "were"} cash on delivery.` : "", fees === undefined ? "Payment fees could not be read, so they are not in this sum." : ""].filter(Boolean).join(" ") || undefined, more };
    },
  },
};
