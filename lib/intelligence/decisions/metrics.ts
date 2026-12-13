/** Reproducible calculations over synthetic merchant records. Pure functions only. */
import { addDays, daysBetween, istDate, type MerchantData, type OrderLine } from "./merchant";

export const today = (m: MerchantData) => istDate(m.as_of);
export const r1 = (x: number) => Math.round(x * 10) / 10;
export const r2 = (x: number) => Math.round(x * 100) / 100;
export const pct = (x: number | null) => (x === null || !Number.isFinite(x) ? "n/a" : `${Math.round(x * 100)}%`);
export const inr = (x: number) => `₹${Math.round(x).toLocaleString("en-IN")}`;

/** Window [from, to] inclusive, as IST dates. `back` days ending today. */
export const window = (m: MerchantData, back: number, skip = 0) => ({ from: addDays(today(m), -(back + skip) + 1), to: addDays(today(m), -skip) });

export function skusOf(m: MerchantData, scope: string) {
  return m.colourways.filter((c) => c.sku === scope || c.design === scope).map((c) => c.sku);
}

export function sales(m: MerchantData, scope: string, w: { from: string; to: string }) {
  const skus = new Set(skusOf(m, scope));
  return m.orders.filter((o) => skus.has(o.sku) && o.date >= w.from && o.date <= w.to);
}

export function units(m: MerchantData, scope: string, w: { from: string; to: string }) {
  return sales(m, scope, w).reduce((s, o) => s + o.qty, 0);
}

/** Days in the window when the colourway opened with stock (or any colourway of a design). */
export function inStockDays(m: MerchantData, scope: string, w: { from: string; to: string }) {
  const skus = new Set(skusOf(m, scope));
  const dates = new Set(m.days.filter((d) => skus.has(d.sku) && d.date >= w.from && d.date <= w.to && d.opening > 0).map((d) => d.date));
  return dates.size;
}

export function stockoutDays(m: MerchantData, sku: string, w: { from: string; to: string }) {
  return m.days.filter((d) => d.sku === sku && d.date >= w.from && d.date <= w.to && d.opening === 0).length;
}

/** Current consecutive stockout run for a colourway, ending today. */
export function currentStockout(m: MerchantData, sku: string) {
  const days = m.days.filter((d) => d.sku === sku).sort((a, b) => b.date.localeCompare(a.date));
  let n = 0;
  for (const d of days) { if (d.opening === 0) n++; else break; }
  return { days: n, since: n ? days[n - 1].date : null };
}

export function onHand(m: MerchantData, scope: string) {
  const skus = new Set(skusOf(m, scope));
  return m.stock.filter((s) => skus.has(s.sku)).reduce((t, s) => t + s.on_hand, 0);
}

export function leadTimes(m: MerchantData, scope: string) {
  const skus = new Set(skusOf(m, scope));
  return m.receipts.filter((r) => skus.has(r.sku) && r.received_on <= today(m)).map((r) => daysBetween(r.ordered_on, r.received_on));
}

/** Variable-cost assumptions used for contribution margin (synthetic, stated in every case that uses them). */
export const COSTS = { shippingPerOnlineOrder: 70, prepaidFeeRate: 0.02, codFee: 35, rtoExtraCost: 140, packaging: 12 } as const;
export const COST_ASSUMPTION = `Contribution = price paid − unit cost − packaging ₹${COSTS.packaging} − (online) shipping ₹${COSTS.shippingPerOnlineOrder} − prepaid fee ${COSTS.prepaidFeeRate * 100}% or COD fee ₹${COSTS.codFee}; a return to origin loses the sale and costs ₹${COSTS.rtoExtraCost} more; customer returns are refunded and restocked.`;

export function contribution(m: MerchantData, o: OrderLine) {
  const cost = m.colourways.find((c) => c.sku === o.sku)!.cost;
  if (o.outcome === "rto") return -(COSTS.shippingPerOnlineOrder + COSTS.rtoExtraCost + COSTS.packaging);
  if (o.returned) return -(o.channel === "online" ? COSTS.shippingPerOnlineOrder * 2 : 0) - COSTS.packaging;
  const fees = o.channel === "online" ? COSTS.shippingPerOnlineOrder + (o.payment === "cod" ? COSTS.codFee : o.paid * COSTS.prepaidFeeRate) : 0;
  return o.paid - cost - COSTS.packaging - fees;
}

export function summary(m: MerchantData, scope: string, w: { from: string; to: string }) {
  const os = sales(m, scope, w);
  const n = os.length;
  const online = os.filter((o) => o.channel === "online");
  const final = online.filter((o) => o.outcome === "delivered" || o.outcome === "rto");
  const paid = os.reduce((s, o) => s + o.paid, 0);
  const list = os.reduce((s, o) => s + o.list_price, 0);
  return {
    units: n,
    inStockDays: inStockDays(m, scope, w),
    perInStockDay: inStockDays(m, scope, w) ? n / inStockDays(m, scope, w) : null,
    avgPaid: n ? paid / n : null,
    avgList: n ? list / n : null,
    discountedShare: n ? os.filter((o) => o.discount_code).length / n : null,
    returnRate: n ? os.filter((o) => o.returned).length / n : null,
    rtoRate: final.length ? final.filter((o) => o.outcome === "rto").length / final.length : null,
    contribution: os.reduce((s, o) => s + contribution(m, o), 0),
    contributionPerUnit: n ? os.reduce((s, o) => s + contribution(m, o), 0) / n : null,
    sessions: m.days.filter((d) => skusOf(m, scope).includes(d.sku) && d.date >= w.from && d.date <= w.to).reduce((s, d) => s + d.sessions, 0),
    addToCarts: m.days.filter((d) => skusOf(m, scope).includes(d.sku) && d.date >= w.from && d.date <= w.to).reduce((s, d) => s + d.add_to_carts, 0),
  };
}

export function priceHistory(m: MerchantData, sku: string) {
  return m.prices.filter((p) => p.sku === sku).sort((a, b) => a.from.localeCompare(b.from));
}

export function quantile(xs: number[], q: number) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}
