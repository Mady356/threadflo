/**
 * What is kept of Shiprocket's answers. Every field is picked by name; the buyer's name, phone number, e-mail, address
 * and PIN code are in the same answers and are never picked. Pure: no network, no database.
 *
 * Field names and status lists: https://apidocs.shiprocket.in/llms-full.txt and https://apidocs.shiprocket.in/api/v1/openapi.yaml
 * (tags "Orders" and "Shipments"), read 1 January 2027. Not checked against a real account.
 *
 * A parcel's own id here (ParcelNews.ref) is Shiprocket's order number, because every one of its answers and its push carry
 * that, and not all carry the shipment's. An order sent in several parcels: the first has the order's number, the others
 * "<order>/<shipment>".
 */
import type { ParcelNews, ParcelState } from "../parcels";

type Obj = Record<string, unknown>;
export const obj = (value: unknown): Obj | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : null);

// ---- One value at a time. Empty always means "not known", never "no". ----
const text = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : "");
const known = (value: string, max: number) => (value && value.length <= max ? value : undefined);
export const orderNumber = (value: unknown) => (/^\d{1,20}$/.test(text(value)) && Number(text(value)) > 0 ? text(value) : undefined);
export const waybillOf = (value: unknown) => (/^[A-Za-z0-9-]{4,60}$/.test(text(value)) ? text(value) : undefined);
/** The courier's own words, short, with anything that could be a phone number, a PIN code or an e-mail address taken out. */
export function words(value: unknown, max = 120): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.replace(/\S+@\S+/g, " ").replace(/\+?\d(?:[\s().-]?\d){5,}/g, " ").replace(/[\s\p{C}]+/gu, " ").trim().slice(0, max).trim();
  return clean && !/^(n\/?a|null|-)$/i.test(clean) ? clean : undefined;
}
export function rupees(value: unknown): number | undefined {
  const plain = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim().replace(/,/g, "") : "";
  return /^-?\d{1,11}(\.\d+)?$/.test(plain) ? Math.round(Number(plain) * 100) / 100 : undefined;
}
/** A price of nothing for carrying a parcel means it is not worked out yet. */
const cost = (value: unknown) => { const sum = rupees(value); return sum !== undefined && sum > 0 ? sum : undefined; };
/** Shiprocket writes kilograms. */
export function grams(kilograms: unknown): number | undefined {
  const value = Math.round((plainNumber(kilograms) ?? 0) * 1000);
  return value > 0 && value <= 1_000_000 ? value : undefined;
}
const plainNumber = (value: unknown) => { const plain = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : ""; return /^\d{1,6}(\.\d+)?$/.test(plain) ? Number(plain) : undefined; };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const INDIA_MS = 330 * 60_000;
/** Shiprocket's times are India's, with no offset, in several forms. One that cannot be read, or has no year, is not known. */
export function indiaTime(value: unknown): string | undefined {
  const given = text(value);
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(given)) return Number.isFinite(Date.parse(given)) ? new Date(given).toISOString() : undefined;
  let year = 0, month = 0, date = 0, hour = 0, minute = 0, second = 0, half = "";
  let found = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(given);
  if (found) [year, month, date, hour, minute, second] = found.slice(1).map(part => Number(part ?? 0));
  else if ((found = /^(\d{2}) (\d{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(given))) [date, month, year, hour, minute, second] = found.slice(1).map(Number);
  else if ((found = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3})[a-z]*\.?,? (\d{4})(?:,? (\d{1,2}):(\d{2})(?::(\d{2}))? ?([ap]m)?)?$/i.exec(given))) {
    [date, year, hour, minute, second] = [found[1], found[3], found[4], found[5], found[6]].map(part => Number(part ?? 0));
    month = MONTHS.indexOf(found[2].toLowerCase()) + 1; half = (found[7] ?? "").toLowerCase();
  } else return undefined;
  if (half) { if (hour < 1 || hour > 12) return undefined; hour = (hour % 12) + (half === "pm" ? 12 : 0); }
  const at = new Date(Date.UTC(year, month - 1, date, hour, minute, second));
  if (year < 2012 || year > 2100 || hour > 23 || minute > 59 || second > 59 || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== date) return undefined;
  return new Date(at.getTime() - INDIA_MS).toISOString();
}
/** A moment that has happened. A date still to come is an estimate, and holding one would keep newer news out. */
const past = (value: unknown, now: Date) => { const at = indiaTime(value); return at && Date.parse(at) <= now.getTime() + 5 * 60_000 ? at : undefined; };
const latest = (...times: (string | undefined)[]) => times.filter(Boolean).sort().at(-1);
/** India's date, as Shiprocket wants it in a question. */
export const indiaDay = (at: Date, days = 0) => new Date(at.getTime() + INDIA_MS + days * 86_400_000).toISOString().slice(0, 10);

// ---- Where a parcel is. Shiprocket has two lists of numbers, one for orders and one for shipments; they are not the same. ----
const states = (lists: Partial<Record<ParcelState, number[]>>) => new Map(Object.entries(lists).flatMap(([state, codes]) => codes!.map(code => [code, state as ParcelState] as const)));
/**
 * Order status (status_code in the order lists). Left as not known, with Shiprocket's words kept: not booked yet (1 New, 2 Invoiced,
 * 8 ePayment Failed, 10 Unmapped, 11 Unfulfillable), 42 Archived, 52 Self Fulfilled, and a customer's return nobody has collected
 * (21 to 24, 28, 31, 47, 49, 57): it is not on its way to the shop, and not a parcel the courier failed to collect from the shop.
 */
const ORDER_STATES = states({
  booked: [3, 4, 12, 13, 14, 34, 35, 62, 69, 70, 71, 72, 73, 74, 75, 76, 80, 81, 82, 83], picked_up: [51, 61], moving: [6, 20, 37, 43, 44, 58, 59, 60, 64, 65, 66, 67], out_for_delivery: [19],
  delivered: [7, 38, 41], failed: [36, 89], returning: [15, 25, 32, 45, 46, 48, 50, 55, 87, 90], returned: [9, 16, 17, 26, 68], lost: [33, 88], damaged: [39, 40, 53], cancelled: [5, 18, 27, 29, 30, 54],
});
/** Shipment status (shipment_status_id and sr-status in the push). Not known: 11, 43, 47, 73, 91, 94, 95, which Shiprocket does not explain or which are not about carrying a parcel. */
const SHIPMENT_STATES = states({
  booked: [1, 2, 3, 4, 5, 13, 15, 19, 20, 27, 52, 59, 60, 61, 62, 63, 67, 68, 71, 72, 79, 80, 81, 83, 88, 89], picked_up: [42, 51], moving: [6, 18, 22, 38, 39, 48, 49, 50, 54, 55, 56, 57, 84, 85, 86, 90], out_for_delivery: [17, 82],
  delivered: [7, 23, 26, 96], failed: [21, 77], returning: [9, 40, 41, 46, 74, 75, 78], returned: [10, 14], lost: [12, 76, 93], damaged: [24, 25, 44, 87], cancelled: [8, 16, 45],
});
const code = (value: unknown) => (/^\d{1,4}$/.test(text(value)) ? Number(text(value)) : -1);
/** On a customer's return the shop is the one it is brought to, so "delivered" there means it came back. */
const forReturn = (state: ParcelState): ParcelState => state === "delivered" ? "returned" : state === "booked" ? "unknown" : ["picked_up", "moving", "out_for_delivery", "failed"].includes(state) ? "returning" : state;
export const orderState = (value: unknown, isReturn = false): ParcelState => { const state = ORDER_STATES.get(code(value)) ?? "unknown"; return isReturn ? forReturn(state) : state; };
export const shipmentState = (value: unknown, isReturn = false): ParcelState => { const state = SHIPMENT_STATES.get(code(value)) ?? "unknown"; return isReturn ? forReturn(state) : state; };

// ---- Whole answers ----
const WENT_WRONG = new Set<ParcelState>(["failed", "returning", "returned"]);
/** True for a parcel whose reason is worth keeping: the courier could not deliver it, or it is on its way back for that reason. */
export const hasReason = (state: ParcelState | undefined) => state !== undefined && WENT_WRONG.has(state);
const tries = (value: unknown) => { const n = code(value); return n > 0 && n <= 20 ? n : undefined; };
const cash = (row: Obj): boolean | undefined => { const method = text(row.payment_method).toLowerCase(); return method === "cod" || code(row.cod) === 1 ? true : method === "prepaid" || (code(row.cod) === 0 && method) ? false : undefined; };
const list = (value: unknown): Obj[] => (Array.isArray(value) ? value : [value]).map(obj).filter((one): one is Obj => one !== null);

/** Words that say the money has not gone out. "Not applicable", "unknown" or "processed" say no such thing, so they are not known. */
const NOT_PAID = /\bnot (?:yet |been )*(?:paid|remitted|settled|received|transferred|completed?|processed)\b|\bun(?:paid|remitted|settled)\b|\b(?:under|in) process\b|\b(?:pending|due|processing|initiated|upcoming|hold|failed)\b/;
/** Only what Shiprocket states. remittance_status is free text whose values its pages do not give; anything unfamiliar stays not known. */
function payout(row: Obj, now: Date): Pick<ParcelNews, "payoutState" | "payoutAt" | "payoutReference"> {
  const says = text(row.remittance_status).toLowerCase(), reference = text(row.remittance_utr), received = /received\b.*?\bon (.+)$/i.exec(text(row.cod_recieved_hover_text));
  if (NOT_PAID.test(says)) return { payoutState: "due" };
  if (!received && !/[A-Za-z0-9]{6,}/.test(reference) && !/^(remitted|paid|success\w*|completed?|settled|received)$/.test(says)) return {};
  return { payoutState: "paid", payoutAt: past(row.remittance_date, now) ?? past(received?.[1].replace(/[\s.]+$/, ""), now), payoutReference: /^[A-Za-z0-9/_-]{6,80}$/.test(reference) ? reference : undefined };
}

/** The failed delivery's own list: the reason and the number of tries, which the order list does not carry. */
export type Failed = { ref: string; waybill?: string; reason?: string; tries?: number; raisedAt?: string; news: ParcelNews };
export function failedDelivery(row: Obj, now: Date): Failed | null {
  const ref = orderNumber(row.id);
  if (!ref) return null;
  const waybill = waybillOf(row.awb_code), reason = words(row.reason), raisedAt = past(row.ndr_raised_at, now), cod = cash(row), count = tries(row.attempts), failed = orderState(row.status_code) === "failed";
  return { ref, waybill, reason, tries: count, raisedAt, news: { ref, waybill, courier: words(row.courier, 80), orderRef: known(text(row.channel_order_id), 100), cashOnDelivery: cod, collect: cod ? cost(row.product_price) : undefined, tries: count, lastScanAt: raisedAt,
    ...(failed ? { state: "failed" as const, stateWords: words(row.status), stateAt: raisedAt, failureReason: reason } : {}) } };
}

/** Every parcel of one order, from the order list or from the one-order answer: the two use the same names. */
export function orderParcels(row: Obj, now: Date, failed: Map<string, Failed> = new Map()): ParcelNews[] {
  const order = orderNumber(row.id);
  if (!order) return [];
  const isReturn = code(row.is_return) === 1, state = orderState(row.status_code, isReturn), cod = isReturn ? undefined : cash(row);
  // The lowest number first, so that a parcel added to the order later does not take the first one's place.
  const shipments = list(row.shipments).sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0)), awb = obj(row.awb_data), charges = obj(awb?.charges);
  const changedAt = past(row.updated_at, now) ?? past(row.updated_on, now);
  return (shipments.length ? shipments : [{} as Obj]).flatMap((shipment, i): ParcelNews[] => {
    const own = i > 0 ? orderNumber(shipment.id) : undefined;
    if (i > 0 && !own) return [];
    const alone = shipments.length <= 1, waybill = waybillOf(shipment.awb) ?? (alone ? waybillOf(awb?.awb) : undefined);
    const date = (name: string) => past(shipment[name], now) ?? (alone ? past(row[name], now) : undefined);
    const arrived = date("delivered_date"), back = date("rto_delivered_date"), turned = date("rto_initiated_date"), picked = date("picked_up_date") ?? date("shipped_date"), out = date("out_for_delivery_date");
    const problem = failed.get(order), failure = problem && (!problem.waybill || !waybill || problem.waybill === waybill) ? problem : undefined;
    const goingBack = state === "returning" || state === "returned", moved = !["booked", "unknown", "cancelled"].includes(state);
    const backCost = cost(charges?.charged_weight_amount_rto) ?? cost(charges?.applied_weight_amount_rto), sent = cost(charges?.freight_charges) ?? cost(charges?.charged_weight_amount) ?? cost(charges?.applied_weight_amount);
    return [{
      ref: own ? `${order}/${own}` : order, waybill, courier: words(shipment.courier, 80), orderRef: known(text(row.channel_order_id), 100),
      cashOnDelivery: cod, collect: cod && alone ? cost(row.total) : undefined, risk: words(row.rto_risk, 40),
      state, stateWords: words(row.status), stateAt: changedAt,
      bookedAt: waybill ? date("awb_assign_date") : undefined, pickedUpAt: isReturn ? undefined : picked,
      deliveredAt: state === "delivered" ? arrived : undefined, returnStartedAt: goingBack && !isReturn ? turned : undefined, returnedAt: state === "returned" ? (isReturn ? arrived : back) : undefined,
      // The list has no scans. The newest thing known to have happened is used, and Shiprocket's own last change to the order, so
      // that a parcel is not called still because a scan was not told. The push has the real ones.
      lastScanAt: moved ? latest(picked, out, arrived, back, turned, failure?.raisedAt, changedAt) : undefined,
      tries: failure?.tries, failureReason: hasReason(state) ? failure?.reason ?? (goingBack ? words(row.rto_reason) : undefined) : undefined,
      ...(alone ? { chargedGrams: grams(awb?.charged_weight) ?? grams(charges?.charged_weight), enteredGrams: grams(awb?.applied_weight) ?? grams(charges?.applied_weight) ?? grams(shipment.weight),
        freight: isReturn ? undefined : sent, returnFreight: isReturn ? sent : backCost, cashFee: cod ? cost(charges?.cod_charges) : undefined, ...(cod ? payout(row, now) : {}) } : { enteredGrams: grams(shipment.weight) }),
    }];
  });
}
/** What the one-order answer adds: money and dates. Where the parcel is, is left to the lists and the push, which also know why. */
export function orderMoney(data: Obj, now: Date): ParcelNews[] {
  return orderParcels(data, now).map(({ state, stateWords, stateAt, failureReason, tries: _tries, lastScanAt, ...rest }) => { void [state, stateWords, stateAt, failureReason, _tries, lastScanAt]; return rest; });
}

export type WeightNews = { ref: string; waybill?: string; orderRef?: string; chargedGrams: number; enteredGrams?: number; extra?: number; raisedAt?: string; state?: string };
/** Rows of the weight differences, one for each parcel. One that does not say what was charged is not a difference. */
export function weightDifferences(rows: Obj[], now: Date): WeightNews[] {
  const found = new Map<string, WeightNews>();
  for (const row of rows) {
    const order = orderNumber(row.order_id), waybill = waybillOf(row.awb_code), chargedGrams = grams(row.charged_weight);
    if (!order || !chargedGrams) continue;
    const charged = rupees(row.total_charged_amount), applied = rupees(row.total_applied_amount), held = found.get(order), ref = !held || held.waybill === waybill ? order : `${order}/${waybill ?? "other"}`;
    found.set(ref, { ref, waybill, orderRef: known(text(row.channel_order_id), 100), chargedGrams, enteredGrams: grams(row.applied_weight),
      extra: charged !== undefined && applied !== undefined && charged >= applied ? Math.round((charged - applied) * 100) / 100 : undefined, raisedAt: past(row.weight_discrepancy_date, now) });
  }
  return [...found.values()];
}

/** The waybill in the test Shiprocket sends when its page is saved. It is nobody's parcel. */
const TEST_WAYBILL = "123456";
/** One push. Null: nothing in it to keep. `waybill` and `order` say which stored parcel it is about. */
export function pushedParcel(body: Obj, now: Date): { order: string; waybill: string; news: Omit<ParcelNews, "ref"> } | null {
  const order = orderNumber(body.sr_order_id), waybill = waybillOf(body.awb);
  if (!order || !waybill || waybill === TEST_WAYBILL) return null;
  const isReturn = code(body.is_return) === 1, state = shipmentState(body.shipment_status_id, isReturn);
  const scans = (Array.isArray(body.scans) ? body.scans : []).map(obj).filter((one): one is Obj => one !== null).map(scan => ({ at: past(scan.date, now), code: code(scan["sr-status"]) })).filter(scan => scan.at);
  const first = (...codes: number[]) => scans.filter(scan => codes.includes(scan.code)).map(scan => scan.at!).sort()[0], newest = latest(...scans.map(scan => scan.at));
  const happened = past(body.date, now) ?? latest(...scans.filter(scan => scan.code === code(body.shipment_status_id)).map(scan => scan.at)) ?? past(body.current_timestamp, now);
  const arrived = past(body.delivered_date, now) ?? (state === "delivered" || (isReturn && state === "returned") ? happened : undefined), goingBack = state === "returning" || state === "returned";
  return { order, waybill, news: {
    waybill, courier: words(body.courier_name, 80), orderRef: known(text(body.order_id), 100), state, stateWords: words(body.shipment_status), stateAt: happened,
    bookedAt: past(body.awb_assigned_date, now), pickedUpAt: isReturn ? undefined : first(42, 6), deliveredAt: state === "delivered" ? arrived : undefined,
    returnStartedAt: goingBack && !isReturn ? first(9) ?? (code(body.shipment_status_id) === 9 ? happened : undefined) : undefined, returnedAt: state === "returned" ? (isReturn ? arrived : first(10) ?? happened) : undefined,
    lastScanAt: newest, tries: tries(body.delivery_attempt_count), failureReason: hasReason(state) ? words(body.undelivered_reason) : undefined,
  } };
}
