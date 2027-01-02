/**
 * 24 · Unexplained bank lines. The lines Zoho Books has not matched, and the courier's payout or the Razorpay settlement
 * each one is, when that adds up to the rupee. Owners and admins only. It reads what was stored; nothing is matched here.
 */
import { bankMoney, count, daysBetween, shortDay, viewHref, type Row, type View, type ViewAction } from "@/lib/connection-agents/lines";
import { bankLines, booksAddress, same, type BankLine } from "../books";
import { feesOf, type GatewayLine } from "../gateway";
import { everyLine } from "../gateway-links";
import type { AgentContext, AgentModule } from "../module";
import { allParcels } from "../courier-lines";
import { orderHref, ordersOfParcels, providerName, type Parcel } from "../parcels";

type Part = { order: string | null; amount: number; note: string };
/** Money that reached the bank in one go, and the orders it is made of. `amount` is worked out from those orders, never asked of anyone. */
export type Payout = { key: string; who: "courier" | "razorpay"; name: string; reference: string; day: string | null; amount: number; fees: number; refunds: number; parts: Part[];
  /** Every parcel in it is one the courier says it delivered for cash. */
  delivered?: boolean };
const round = (value: number) => Math.round(value * 100) / 100;

/** Parcels that share one payout reference. Each counts with what was paid out for it where that is stored (Delhivery's payout file says), and with the amount to collect where it is not (Shiprocket never says). */
export function courierPayouts(parcels: Parcel[], now: Date): Payout[] {
  const groups = new Map<string, Parcel[]>();
  for (const one of parcels) if (one.payout_state === "paid" && one.payout_reference?.trim()) { const key = `${one.provider}:${one.payout_reference.trim()}`; groups.set(key, [...(groups.get(key) ?? []), one]); }
  return [...groups].flatMap(([key, all]) => {
    const amounts = all.map(one => one.payout_amount ?? one.collect);
    // One parcel whose amount is not known makes the whole sum unknown.
    if (amounts.some(amount => amount === null)) return [];
    const days = all.flatMap(one => one.payout_at ?? []).sort();
    return [{ key, who: "courier" as const, name: providerName(all[0].provider), reference: all[0].payout_reference!.trim(), day: days.at(-1) ?? null, amount: round(amounts.reduce<number>((sum, amount) => sum + amount!, 0)), fees: 0, refunds: 0,
      parts: all.map((one, index) => ({ order: one.order_ref, amount: amounts[index]!, note: one.delivered_at ? `Delivered ${shortDay(one.delivered_at, now)}` : one.state === "delivered" ? "Delivered" : "Paid out" })),
      delivered: all.every(one => one.state === "delivered" && one.cash_on_delivery === true) }];
  });
}

/** One settlement: its payments less Razorpay's fees (with the GST in them: feesOf in gateway.ts) and less the refunds taken from it. */
export function settlements(payments: GatewayLine[], refunds: GatewayLine[], now: Date): Payout[] {
  const groups = new Map<string, GatewayLine[]>();
  for (const one of [...payments, ...refunds]) if (one.settlement_ref) groups.set(one.settlement_ref, [...(groups.get(one.settlement_ref) ?? []), one]);
  return [...groups].flatMap(([key, all]) => {
    const paid = all.filter(one => one.kind === "payment"), back = all.filter(one => one.kind === "refund");
    if (!paid.length || feesOf(paid).unknown) return [];
    const fees = feesOf(all).total, refunded = round(back.reduce((sum, one) => sum + Math.abs(one.amount), 0));
    return [{ key: "razorpay:" + key, who: "razorpay" as const, name: "Razorpay", reference: all.find(one => one.bank_reference)?.bank_reference ?? key, day: all.flatMap(one => one.settled_at ?? []).sort().at(-1) ?? null,
      amount: round(paid.reduce((sum, one) => sum + one.amount, 0) - fees - refunded), fees, refunds: refunded,
      parts: [...paid.map(one => ({ order: one.order_ref, amount: one.amount, note: `Paid ${shortDay(one.happened_at, now)}${one.fee ? ` · ${bankMoney(one.fee)} fees` : ""}` })), ...back.map(one => ({ order: one.order_ref, amount: -Math.abs(one.amount), note: `Refund ${shortDay(one.happened_at, now)}${one.fee ? ` · ${bankMoney(one.fee)} fees` : ""}` }))] }];
  });
}

/**
 * Which payout each bank line is. The sum must be the same to the rupee and the paisa. Then either the bank's reference is
 * the payout's own, or the two are at most `days` apart. Where a line fits two payouts, or a payout fits two lines, and no
 * reference settles it, neither is explained.
 */
export function explain(lines: BankLine[], payouts: Payout[], days: number): Map<string, Payout> {
  const found = new Map<string, Payout>(), key = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const sums = lines.filter(line => line.way !== "out").flatMap(line => payouts.filter(payout => same(payout.amount, line.amount)).map(payout => ({ line, payout, named: line.reference !== null && key(line.reference) === key(payout.reference) })));
  const named = sums.filter(one => one.named);
  for (const one of named) if (named.filter(other => other.line === one.line || other.payout === one.payout).length === 1) found.set(one.line.id, one.payout);
  const used = new Set(found.values());
  // A line that carries another payout's reference is not this one, however well the sum fits.
  const near = sums.filter(one => !one.line.reference && !found.has(one.line.id) && !used.has(one.payout) && one.payout.day !== null && Math.abs(daysBetween(one.payout.day, new Date(one.line.day + "T12:00:00+05:30"))) <= days);
  for (const one of near) if (near.filter(other => other.line === one.line || other.payout === one.payout).length === 1) found.set(one.line.id, one.payout);
  return found;
}

/** "9 orders", or "9 payments" when one of them names no order. */
const howMany = (payout: Payout, kind = "order") => {
  const main = payout.parts.filter(part => part.amount > 0), orders = new Set(main.map(part => part.order?.replace(/^#/, "")));
  return orders.has(undefined) ? count(main.length, payout.who === "courier" ? "parcel" : "payment") : count(orders.size, kind);
};
const lessWhat = (payout: Payout) => [payout.fees ? `${bankMoney(payout.fees)} fees` : "", payout.refunds ? `${bankMoney(payout.refunds)} refunds` : ""].filter(Boolean).join(" and ");
export const madeOf = (payout: Payout) => payout.who === "courier" ? `${payout.name}’s payout for ${howMany(payout)}` : `${payout.name} · ${howMany(payout)}${lessWhat(payout) ? " less " + lessWhat(payout) : ""}`;

async function look(ctx: AgentContext) {
  const held = await bankLines(ctx), since = new Date(ctx.now.getTime() - (ctx.settings.lookBackDays + 30) * 86_400_000).toISOString();
  // All of them, or none: a part of a payout would add up to a sum nobody paid.
  // Couriers or Razorpay that cannot be read leave their lines unexplained. The lines themselves still show.
  const [parcels, payments, refunds] = held.lines.length ? await Promise.all([allParcels(ctx, { equals: { payout_state: "paid" } }).catch(() => []), ...(["payment", "refund"] as const).map(kind => everyLine(ctx, query => query.eq("kind", kind).gte("happened_at", since)).catch(() => null))]) : [[], [], []];
  // A refund list that could not be read would leave a settlement looking larger than it was: then none is worked out.
  return { ...held, found: explain(held.lines, [...courierPayouts(parcels as Parcel[], ctx.now), ...(payments && refunds ? settlements(payments as GatewayLine[], refunds as GatewayLine[], ctx.now) : [])], ctx.settings.payoutDays) };
}

const SHOWN = 200, ORDERS = 50, FOOT = "Match them in Zoho Books. Threadflo changes nothing there.";
const openBooks = async (ctx: AgentContext): Promise<ViewAction[]> => { const href = await booksAddress(ctx); return href ? [{ kind: "link", label: "Open Zoho Books", href, external: true }] : []; };

async function list(ctx: AgentContext): Promise<View> {
  const { lines, found, readAt, unfinished } = await look(ctx), read = readAt ? `Read ${shortDay(readAt, ctx.now)}.` : "";
  if (!lines.length) return { title: "Unexplained bank lines", context: "Zoho Books", sections: [{ heading: readAt ? "Nothing to explain" : "Not read yet" }],
    bottom: readAt ? `${read} Zoho Books has matched every bank line it holds for these days.` : "Open Zoho Books under Connections and press Test connection. Threadflo reads the bank lines then.", actions: await openBooks(ctx) };
  const row = (line: BankLine): Row => {
    const payout = found.get(line.id);
    return { title: `${shortDay(line.day, ctx.now)} · ${bankMoney(line.amount)}`, ...(payout ? { detail: madeOf(payout), href: viewHref("bank-lines", "line", { line: line.id }) }
      : { detail: [line.way === "out" ? "Money out" : "", "Threadflo cannot explain this one", line.words].filter(Boolean).join(" · ") }) };
  };
  return { title: "Unexplained bank lines", context: `Zoho Books · ${lines.length} not matched`, top: "Bank lines that Zoho Books has not matched to anything.", sections: [{ heading: count(lines.length, "line"), rows: lines.slice(0, SHOWN).map(row) }],
    bottom: [lines.length > SHOWN ? `The newest ${SHOWN} are shown.` : "", FOOT, read, unfinished ? "The last reading did not finish. Test the connection again to read the rest." : ""].filter(Boolean).join(" "), actions: await openBooks(ctx) };
}

async function one(ctx: AgentContext, params: URLSearchParams): Promise<View | null> {
  const { lines, found } = await look(ctx), line = lines.find(each => each.id === params.get("line")), payout = line && found.get(line.id);
  if (!line || !payout) return null;
  const orders = await ordersOfParcels(ctx, payout.parts.map(part => ({ order_ref: part.order }))).catch(() => new Map<string, { id: string; name: string }>());
  const rows = payout.parts.map(part => { const order = orders.get((part.order ?? "").trim()); return { title: order?.name ?? part.order ?? "No order number", detail: part.note, value: bankMoney(part.amount), ...(order && { href: orderHref(order.id) }) }; });
  const rest = payout.parts.slice(ORDERS), said = `${bankMoney(line.amount)} on ${shortDay(line.day, ctx.now)} · ${payout.name}’s payout`;
  const less: [string, string][] = payout.fees ? [["Razorpay’s fees, with GST", bankMoney(-payout.fees)]] : [];
  return { title: "Bank line", context: said, back: viewHref("bank-lines", "list"),
    top: payout.who === "courier" ? `${howMany(payout, payout.delivered ? "delivered cash-on-delivery order" : "order")} ${payout.parts.length === 1 ? "makes" : "add up to"} this line, to the rupee.` : `${howMany(payout)}${lessWhat(payout) ? `, less ${lessWhat(payout)},` : ""} ${payout.parts.length === 1 ? "makes" : "add up to"} this line, to the rupee.`,
    sections: [{ heading: howMany(payout), rows: rows.slice(0, ORDERS) }, ...(less.length ? [{ values: less }] : [])],
    bottom: [rest.length ? `And ${rest.length} more, ${bankMoney(rest.reduce((sum, part) => sum + part.amount, 0))}. Copy the list for your accountant.` : "", "Match it in Zoho Books. Threadflo changes nothing there."].filter(Boolean).join(" "),
    actions: [{ kind: "copy", label: "Copy the list", text: [said, ...rows.map(row => [row.title, row.value, row.detail].join("\t")), ...less.map(row => row.join("\t")), `Total\t${bankMoney(payout.amount)}`].join("\n") }] };
}

export const agent: AgentModule = {
  async count(ctx) { const { lines } = await bankLines(ctx); return lines.length ? `${lines.length} not matched` : null; },
  views: { list, line: one },
};
