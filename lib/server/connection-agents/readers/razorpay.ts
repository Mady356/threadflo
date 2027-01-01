/**
 * Reads one business's Razorpay account into the store (gateway_lines), for the lines about payments (19 to 22),
 * sending costs (26) and bank lines (24). It asks only what lib/integrations/providers/razorpay.ts can build, and nothing at
 * all unless one of those is released for the business, and an owner or admin switched it on (readersOf in released-on.ts).
 *
 * Razorpay's answers carry the payer's e-mail, phone number, UPI address, card and free-form notes. The functions below
 * pick named values out of each answer, so nothing else can reach the store. Money comes in paise and is kept in rupees.
 *
 * Field names are from Razorpay's own pages, not from a real account (read 1 January 2027):
 *   https://razorpay.com/docs/api/payments/fetch-all-payments/   https://razorpay.com/docs/api/refunds/fetch-all/
 *   https://razorpay.com/docs/api/disputes/entity/               https://razorpay.com/docs/api/settlements/fetch-all/
 *   https://razorpay.com/docs/api/settlements/fetch-recon/
 */
import { CONNECT_AGAIN, paymentsReader, razorpayConfig, type RazorpayRead } from "@/lib/integrations/providers/razorpay";
import { ProviderError } from "@/lib/integrations/providers/store";
import { salesDatabase } from "@/lib/server/sales-database";
import { recordGatewayLines, type GatewayNews } from "../gateway";
import type { Db } from "../module";
import { inTurn, neededOn, noTurns, quietFor } from "./turns";

type Raw = Record<string, unknown>;
const DAY = 86_400, FIRST_DAYS = 30, OVERLAP_DAYS = 2;
/** How far back something not finished yet is looked at again. A refund fails for a payment older than six months, and a bank can take as long. */
const AGAIN_DAYS = { payment: 30, refund: 90, dispute: 180, settlement: 30 } as const;
/** Razorpay is asked at most this many times in one run. The next run goes on from there. */
export const MOST_CALLS = 60;
/** And for about this long. */
const RUN_MS = 60_000;

const ID = { payment: /^pay_[A-Za-z0-9]{1,40}$/, refund: /^rfnd_[A-Za-z0-9]{1,40}$/, dispute: /^disp_[A-Za-z0-9]{1,40}$/, settlement: /^setl_[A-Za-z0-9]{1,40}$/ };
const id = (kind: keyof typeof ID, value: unknown) => typeof value === "string" && ID[kind].test(value) ? value : undefined;
/** Paise to rupees. Anything but a whole number of paise is not an amount. */
export const rupees = (paise: unknown) => typeof paise === "number" && Number.isSafeInteger(paise) && paise >= 0 ? paise / 100 : undefined;
const when = (seconds: unknown) => typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds > 0 && seconds < 4_765_046_400 ? new Date(seconds * 1000).toISOString() : undefined;
/** One of Razorpay's own short words: "captured", "netbanking". Never a sentence. */
const word = (value: unknown) => typeof value === "string" && /^[a-z_]{2,30}$/.test(value) ? value : undefined;
/** An Indian mobile number, with or without 0 or 91 in front. It is never kept, whatever it was called. */
const mobile = /^(?:0|91)?[6-9]\d{9}$/;
const reference = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9-]{4,60}$/.test(value) && !mobile.test(value) ? value : undefined;
/**
 * A value that is plainly an order number: "#1042", "#CAP1042", "1042", Shopify's long number, or its long id. Nothing else.
 * How a Shopify order is written at Razorpay is not known until a real account is read.
 */
export function plainOrder(value: unknown): string | undefined {
  const text = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : typeof value === "string" ? value.trim() : "";
  const number = /^gid:\/\/shopify\/Order\/(\d{1,20})$/.exec(text)?.[1] ?? (/^#?\d{1,9}$|^\d{11,16}$/.test(text) || /^#[A-Z]{1,6}-?\d{1,9}$/.test(text) ? text : undefined);
  return number && !mobile.test(number.replace(/^#/, "")) ? number : undefined;
}
/** The names under which a shop's own order number is likely. Every other note is left unread. */
const ORDER_NOTES = ["shopify_order_name", "shopify_order_number", "shopify_order_id", "shopify_order", "order_name", "order_number", "order_no", "order_id", "merchant_order_id", "merchant_order_number"];
function orderOf(raw: Raw): string | undefined {
  const notes = raw.notes && typeof raw.notes === "object" && !Array.isArray(raw.notes) ? raw.notes as Raw : {};
  const named = new Map(Object.entries(notes).map(([key, value]) => [key.trim().toLowerCase().replace(/[\s-]+/g, "_"), value]));
  for (const name of ORDER_NOTES) { const found = plainOrder(named.get(name)); if (found) return found; }
  return plainOrder(raw.order_receipt);
}
/** The bank's reason in at most 200 characters, with anything that could be an address, a phone or a card number taken out. */
export const reasonWords = (value: unknown) => typeof value !== "string" ? undefined
  : value.replace(/\S+@\S+/g, "").replace(/\+?\d(?:[\s().-]?\d){5,}/g, "").replace(/\s+/g, " ").trim().slice(0, 200) || undefined;

// Each picks what it names and nothing else. Undefined: not a line Threadflo can keep. Only rupees are: paise of another currency are not paise.
const inRupees = (raw: Raw) => raw.currency === "INR";
function payment(raw: Raw): GatewayNews | undefined {
  const ref = id("payment", raw.id), amount = rupees(raw.amount), state = word(raw.status), happenedAt = when(raw.created_at);
  return ref && amount !== undefined && state && happenedAt && inRupees(raw) ? { ref, kind: "payment", orderRef: orderOf(raw), amount, fee: rupees(raw.fee), tax: rupees(raw.tax), method: word(raw.method), state, happenedAt } : undefined;
}
function refund(raw: Raw): GatewayNews | undefined {
  const ref = id("refund", raw.id), amount = rupees(raw.amount), state = word(raw.status), happenedAt = when(raw.created_at);
  return ref && amount !== undefined && state && happenedAt && inRupees(raw) ? { ref, kind: "refund", paymentRef: id("payment", raw.payment_id), orderRef: orderOf(raw), amount, state, happenedAt } : undefined;
}
function dispute(raw: Raw): GatewayNews | undefined {
  const ref = id("dispute", raw.id), amount = rupees(raw.amount), state = word(raw.status), happenedAt = when(raw.created_at);
  return ref && amount !== undefined && state && happenedAt && inRupees(raw) ? { ref, kind: "dispute", paymentRef: id("payment", raw.payment_id), amount, state, happenedAt, answerBy: when(raw.respond_by), reason: reasonWords(raw.reason_description) ?? reasonWords(raw.reason_code) } : undefined;
}
function settlement(raw: Raw): GatewayNews | undefined {
  const ref = id("settlement", raw.id), amount = rupees(raw.amount), state = word(raw.status), happenedAt = when(raw.created_at);
  return ref && amount !== undefined && state && happenedAt && (raw.currency === undefined || inRupees(raw)) ? { ref, kind: "settlement", amount, fee: rupees(raw.fees), tax: rupees(raw.tax), state, happenedAt, settlementRef: ref, bankReference: reference(raw.utr) } : undefined;
}
/** One line of what was sent to the bank: a payment or a refund. Transfers and corrections have no customer's order behind them, and are left to the settlement's own amount. */
function settledLine(raw: Raw, since: number): GatewayNews | undefined {
  const kind = raw.type === "payment" || raw.type === "refund" ? raw.type : undefined, ref = kind && id(kind, raw.entity_id), amount = rupees(raw.amount), happenedAt = when(raw.created_at), settledAt = when(raw.settled_at), settlementRef = id("settlement", raw.settlement_id);
  if (!kind || !ref || amount === undefined || !happenedAt || !settledAt || !settlementRef || raw.settled !== true || !inRupees(raw) || (raw.settled_at as number) < since) return undefined;
  // A settlement line has no word for how the payment or refund stands. `settled` stands in until the payment's own line says.
  return { ref, kind, paymentRef: kind === "refund" ? id("payment", raw.payment_id) : undefined, orderRef: orderOf(raw), amount, fee: rupees(raw.fee), tax: rupees(raw.tax), method: word(raw.method), state: kind === "payment" ? "captured" : "settled", happenedAt,
    settlementRef, settledAt, bankReference: reference(raw.settlement_utr) };
}

type Listed = "payments" | "refunds" | "disputes" | "settlements";
/** What one whole reading covers. It is fixed when the reading begins, so a run that stopped half way goes on with the same pages. */
type Plan = { from: Record<Listed, number>; settledFrom: number; to: number; step: number; skip: number };
type Step = { list: Listed } | { year: number; month: number };
const indiaMonth = (seconds: number) => { const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date(seconds * 1000)).split("-").map(Number); return { year, month }; };
/** Payments first, so that a refund or a questioned payment finds the order its payment was for. */
function stepsOf(plan: Plan): Step[] {
  const months: Step[] = [], last = indiaMonth(plan.to);
  for (let { year, month } = indiaMonth(plan.settledFrom); year < last.year || (year === last.year && month <= last.month); month === 12 ? (year += 1, month = 1) : month += 1) months.push({ year, month });
  return [{ list: "payments" }, ...months, { list: "settlements" }, { list: "refunds" }, { list: "disputes" }];
}
function savedPlan(value: unknown): Plan | null {
  const plan = value as Plan | null, numbers = plan && typeof plan === "object" && plan.from ? [plan.to, plan.step, plan.skip, plan.settledFrom, plan.from.payments, plan.from.refunds, plan.from.disputes, plan.from.settlements] : [];
  return numbers.length && numbers.every(n => Number.isSafeInteger(n) && n >= 0) && plan!.settledFrom <= plan!.to ? plan : null;
}

const broken = () => new ProviderError("What Razorpay answered could not be saved. Try again.", "storage_error", 500);
/** When the oldest thing that is not finished yet happened, so it is looked at again until it is. */
async function oldest(db: Db, business: string, kind: keyof typeof AGAIN_DAYS, states: string[], now: number, unsettled = false) {
  let query = db.from("gateway_lines").select("happened_at").eq("business_id", business).eq("kind", kind).in("state", states).gte("happened_at", new Date((now - AGAIN_DAYS[kind] * DAY) * 1000).toISOString());
  if (unsettled) query = query.is("settlement_ref", null);
  const { data, error } = await query.order("happened_at").limit(1);
  if (error) throw broken();
  const at = (data as { happened_at: string }[])[0]?.happened_at;
  return at ? Math.floor(Date.parse(at) / 1000) : Infinity;
}
async function planFrom(db: Db, business: string, readAt: string | null | undefined, now: number): Promise<Plan> {
  const last = readAt ? Math.floor(Date.parse(readAt) / 1000) : NaN;
  if (!Number.isFinite(last) || last > now) { const from = now - FIRST_DAYS * DAY; return { from: { payments: from, refunds: from, disputes: from, settlements: from }, settledFrom: from, to: now, step: 0, skip: 0 }; }
  const from = last - OVERLAP_DAYS * DAY;
  const [payments, refunds, disputes, settlements] = await Promise.all([oldest(db, business, "payment", ["captured", "authorized"], now, true), oldest(db, business, "refund", ["pending", "settled"], now),
    oldest(db, business, "dispute", ["open", "under_review"], now), oldest(db, business, "settlement", ["created"], now)]);
  return { from: { payments: Math.min(from, payments), refunds: Math.min(from, refunds), disputes: Math.min(from, disputes), settlements: Math.min(from, settlements) }, settledFrom: from, to: now, step: 0, skip: 0 };
}

/** What is already held of these payments and refunds. */
async function held(db: Db, business: string, refs: string[]) {
  const found = new Map<string, { state: string; order: string | null }>();
  for (let at = 0; at < refs.length; at += 100) {
    const { data, error } = await db.from("gateway_lines").select("line_ref,state,order_ref").eq("business_id", business).in("line_ref", refs.slice(at, at + 100));
    if (error) throw broken();
    for (const row of data as { line_ref: string; state: string; order_ref: string | null }[]) found.set(row.line_ref, { state: row.state, order: row.order_ref });
  }
  return found;
}

export type RazorpayRun = { ran: false } | { ran: true; complete: boolean; calls: number; stored: number };
/**
 * One run for one business: after "Read again now", or a timer. Safe to repeat, and safe to stop half way: what a run did
 * not reach, the next one goes on with. Only a run that got through everything moves the date of the last read.
 */
export async function readRazorpayPayments(business: string, options: { http?: typeof fetch; now?: Date; most?: number; until?: number } = {}): Promise<RazorpayRun> {
  const db = salesDatabase();
  if (!(await neededOn(business, "razorpay", db))) return { ran: false };
  const reader = await paymentsReader(business, options.http), now = options.now ?? new Date(), most = options.most ?? MOST_CALLS, until = options.until ?? Date.now() + RUN_MS;
  let calls = 0, stored = 0, plan: Plan | null = null;
  const spent = () => calls >= most || Date.now() >= until;
  const ask = <T>(read: RazorpayRead) => { calls += 1; return reader.ask<T>(read); };
  const save = async (lines: (GatewayNews | undefined)[]) => {
    const once = [...new Map(lines.flatMap(one => one ? [[one.ref, one] as const] : [])).values()];
    try { stored += await recordGatewayLines(db, { business, account: reader.account, lines: once, at: now }); } catch { throw broken(); }
    return once;
  };
  /** A refund or questioned payment is joined to an order through its payment, which is asked for by itself when it is older than what was read. False: the run's calls or its time are used up. */
  const withOrders = async (lines: GatewayNews[]): Promise<boolean> => {
    const payments = [...new Set(lines.flatMap(one => one.paymentRef ?? []))], known = await held(db, business, payments);
    let all = true;
    for (const ref of payments) {
      if (known.has(ref)) continue;
      if (spent()) { all = false; break; }
      try {
        const raw = await ask<Raw>({ read: "payment", id: ref }), [line] = await save([payment(raw)]);
        if (line) known.set(ref, { state: line.state, order: line.orderRef ?? null });
      } catch (error) { if (!(error instanceof ProviderError && error.code === "not_there")) throw error; }
    }
    await save(lines.map(one => ({ ...one, orderRef: one.orderRef ?? known.get(one.paymentRef ?? "")?.order ?? undefined })));
    return all;
  };
  try {
    plan = savedPlan(reader.place.linesLeft) ?? await planFrom(db, business, reader.place.linesReadAt, Math.floor(now.getTime() / 1000));
    const steps = stepsOf(plan);
    while (plan.step < steps.length && !spent()) {
      const step: Step = steps[plan.step], count: number = "list" in step ? 100 : 500;
      const answer: { items?: unknown } = await ask("list" in step ? { read: step.list, from: plan.from[step.list], to: plan.to, count, skip: plan.skip } : { read: "settled", ...step, count, skip: plan.skip });
      if (!Array.isArray(answer.items)) throw new ProviderError("Razorpay could not be read", "read_failed", 502);
      const items = answer.items.filter((one): one is Raw => Boolean(one) && typeof one === "object"), from = plan.settledFrom;
      if (!("list" in step)) {
        const lines = items.flatMap(raw => settledLine(raw, from) ?? []), known = await held(db, business, lines.map(one => one.ref));
        await save(lines.map(one => { const before = known.get(one.ref)?.state; return before && (one.kind === "refund" || before === "refunded") ? { ...one, state: before } : one; }));
      } else if (step.list === "payments") await save(items.map(payment));
      else if (step.list === "settlements") await save(items.map(settlement));
      // Short of calls: this page is asked for again next time, with the payments found so far already held.
      else if (!(await withOrders(items.flatMap(raw => (step.list === "refunds" ? refund(raw) : dispute(raw)) ?? [])))) break;
      plan = answer.items.length < count ? { ...plan, step: plan.step + 1, skip: 0 } : { ...plan, skip: plan.skip + count };
    }
    const complete = plan.step >= steps.length, done = new Date(plan.to * 1000).toISOString();
    await reader.keep(complete ? { linesReadAt: done, linesLeft: null } : { linesLeft: plan }, { error: null, ...(complete && { done }) });
    return { ran: true, complete, calls, stored };
  } catch (error) {
    // Our own words only. Whatever else went wrong may repeat what Razorpay sent.
    const known = error instanceof ProviderError ? error : new ProviderError("Razorpay could not be read", "read_failed", 502);
    await reader.keep(plan ? { linesLeft: plan } : {}, { error: known.message });
    throw known;
  }
}

/** The timer's work for Razorpay. A shop Razorpay refused is left alone: its page already asks the owner to connect again. */
export async function readRazorpayDue(until: number, http: typeof fetch = fetch) {
  if (!razorpayConfig().configured) return noTurns();
  return inTurn((await quietFor("razorpay")).filter(row => row.last_error !== CONNECT_AGAIN).map(row => row.business_id), until, async business => (await readRazorpayPayments(business, { http })).ran);
}
