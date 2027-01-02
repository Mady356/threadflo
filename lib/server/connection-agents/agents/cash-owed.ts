/**
 * 13 · Cash on delivery owed. Delivered cash-on-delivery parcels: paid out, due and late, as Shiprocket tells it.
 * It never marks an order paid. An empty payout state means Shiprocket has not said, which is not the same as unpaid.
 */
import { bankMoney, count, money, shortDay, viewHref, type Row, type View } from "@/lib/connection-agents/lines";
import { urgency } from "@/lib/connection-agents/registry";
import { allParcels, daysKnown, orderOf, ordersFor, panel, parcelNeed, parcelTitle, readContext, SENT, withLastRead, type Known } from "../courier-lines";
import type { AgentContext, AgentModule } from "../module";
import { orderHref, type Parcel } from "../parcels";

const WHAT: [string, string] = ["late cash payout", "late cash payouts"], PAYOUTS = 10;
type Cash = { paid: Known[]; due: Known[]; late: Known[]; unsaid: Known[]; all: Known[] };
/** Late is more than `lateDays` after delivery, when Shiprocket was last asked. Without a delivery date nobody can say. */
export function cash(parcels: Known[], lateDays: number, now: Date): Cash {
  const all = parcels.filter(one => one.state === "delivered" && one.cash_on_delivery === true).sort((a, b) => (Date.parse(b.delivered_at ?? "") || 0) - (Date.parse(a.delivered_at ?? "") || 0));
  const late = (one: Known) => Boolean(one.delivered_at) && daysKnown(one.delivered_at!, one, now) > lateDays, due = all.filter(one => one.payout_state === "due");
  return { all, paid: all.filter(one => one.payout_state === "paid"), due: due.filter(one => !late(one)), late: due.filter(late), unsaid: all.filter(one => one.payout_state === null || one.payout_state === undefined) };
}
const read = async (ctx: AgentContext) => cash(await withLastRead(ctx, await allParcels(ctx, { couriers: ["shiprocket"], states: ["delivered"], equals: { cash_on_delivery: "true" } })), ctx.settings.lateDays, ctx.now);

/** What is known of a sum, and how many parcels came without an amount. */
const sum = (parcels: Parcel[], of: (one: Parcel) => number | null) => parcels.reduce((all, one) => { const value = of(one); return value === null ? { ...all, without: all.without + 1 } : { ...all, value: all.value + value }; }, { value: 0, without: 0 });
const less = (without: number) => without ? `, ${without} without an amount` : "";

/** One row for each payout, newest first. Only the end of the bank's reference is shown. */
export function payouts(paid: Parcel[], now: Date): Row[] {
  const groups = new Map<string, Parcel[]>();
  for (const one of paid) {
    const key = one.payout_reference?.trim() || "day " + (one.payout_at ? shortDay(one.payout_at, now) : "");
    groups.set(key, [...(groups.get(key) ?? []), one]);
  }
  const at = (parcels: Parcel[]) => parcels.reduce((last, one) => Math.max(last, Date.parse(one.payout_at ?? "") || 0), 0);
  return [...groups.values()].sort((a, b) => at(b) - at(a)).map(parcels => {
    const total = sum(parcels, one => one.payout_amount ?? one.collect), reference = parcels[0].payout_reference?.trim();
    return { title: at(parcels) ? shortDay(new Date(at(parcels)).toISOString(), now) : "Date not given", value: total.without === parcels.length ? undefined : bankMoney(total.value),
      detail: `${count(parcels.length, "parcel")}${less(total.without)} · ${reference ? `bank reference ending ${reference.slice(-4)}` : "no bank reference given"}` };
  });
}

async function list(ctx: AgentContext): Promise<View> {
  const found = await read(ctx), orders = await ordersFor(ctx, [...found.late, ...found.due, ...found.unsaid]), told = found.paid.length + found.due.length + found.late.length > 0;
  const row = (one: Known): Row => {
    const order = orderOf(orders, one), days = one.delivered_at ? Math.max(daysKnown(one.delivered_at, one, ctx.now), 0) : null;
    return { title: parcelTitle(one, order), detail: one.delivered_at ? `Delivered ${shortDay(one.delivered_at, ctx.now)}${days ? ` · ${count(days, "day")}` : ""}` : "Delivery date not given", value: one.collect === null ? undefined : money(one.collect), href: order ? orderHref(order.id) : undefined };
  };
  const owed = [...found.late, ...found.due], total = sum(owed, one => one.collect), rows = payouts(found.paid, ctx.now), { lateDays } = ctx.settings;
  const top = !found.all.length ? "Shiprocket has told Threadflo of no delivered cash-on-delivery parcels."
    : !told ? `Shiprocket has not told Threadflo about payouts, so it cannot say which of ${found.all.length === 1 ? "this parcel" : `these ${found.all.length} parcels`} was paid out. Look in Shiprocket.`
    : owed.length ? `${money(total.value)} from ${count(owed.length, "delivered parcel")} has not been paid out, says Shiprocket.${total.without ? ` It gave no amount for ${total.without}.` : ""} Late means more than ${count(lateDays, "day")} after delivery.`
    : "Shiprocket says nothing is waiting to be paid out.";
  return { title: "Cash on delivery owed", context: readContext(found.all, ctx.now), back: SENT, top, sections: [
    ...(found.late.length ? [{ heading: `${found.late.length} late`, rows: found.late.map(row) }] : []),
    ...(found.due.length ? [{ heading: `${found.due.length} due`, rows: found.due.map(row) }] : []),
    ...(found.unsaid.length ? [{ heading: told ? `${found.unsaid.length} not known` : `${found.unsaid.length} delivered`, rows: found.unsaid.map(row) }] : []),
    ...(rows.length ? [{ heading: rows.length > PAYOUTS ? `Paid out, the last ${PAYOUTS}` : "Paid out", rows: rows.slice(0, PAYOUTS) }] : []),
  ], bottom: `${told && found.unsaid.length ? "Not known: Shiprocket has not said whether it was paid out. " : ""}Threadflo never marks an order paid.${found.late.length ? " Ask Shiprocket about the late ones." : ""}`, actions: [{ kind: "link", label: "Open Shiprocket", href: panel("shiprocket"), external: true }] };
}

export const agent: AgentModule = {
  async count(ctx) {
    const n = (await read(ctx)).late.length;
    return n ? `${n} late` : null;
  },
  lines: {
    async online_orders(ctx, params) {
      if (params.get("view") !== "done") return [];
      const { late } = await read(ctx), total = sum(late, one => one.collect);
      // Under a heading of its own, so that it keeps its place among the other groups.
      return late.length ? [{ kind: "group", view: "done", heading: "Cash on delivery", rows: [{ title: `${count(late.length, "cash payout")} ${late.length === 1 ? "is" : "are"} late`, detail: "Cash on delivery not paid out, says Shiprocket", value: total.without === late.length ? undefined : money(total.value), href: viewHref("cash-owed", "list") }] }] : [];
    },
  },
  views: { list },
  async needs(ctx) {
    const { late } = await read(ctx), orders = await ordersFor(ctx, late);
    return late.map(one => parcelNeed(one, orderOf(orders, one), `Cash not paid out · ${count(daysKnown(one.delivered_at!, one, ctx.now), "day")}`, WHAT, urgency("cash-owed"), one.collect === null ? undefined : money(one.collect)));
  },
};
