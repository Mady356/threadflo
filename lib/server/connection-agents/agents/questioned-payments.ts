/**
 * 21 · Questioned payments. A bank is questioning a payment: the amount, the order, the date to answer by, and the facts
 * Threadflo already holds that could answer it. Owners and admins only. The shop answers in Razorpay; Threadflo cannot.
 * Razorpay's own word for this, "dispute", never reaches a screen.
 */
import { bankMoney, count, money, shortDay, viewHref, type Row, type View } from "@/lib/connection-agents/lines";
import { urgency } from "@/lib/connection-agents/registry";
import { dayTime } from "@/lib/threadflo/online-orders";
import { billOfOrder, type OrderBill } from "../books-step";
import { type GatewayLine } from "../gateway";
import { OPEN_RAZORPAY, ending, everyLine, linesBy, methodName, ordersByRef, type OnlineOrderRow } from "../gateway-links";
import type { AgentContext, AgentModule } from "../module";
import { oneReasonEach } from "./orders-need-you";
import { ParcelsUnavailable, carrier, orderHref, parcelsOfOrders, type Parcel } from "../parcels";

type Question = { line: GatewayLine; payment: GatewayLine | null; order: OnlineOrderRow | null };
/** Still to be answered: Razorpay says it is open, and the time to answer by has not passed. Without a date it stays. */
export const toAnswer = (line: Pick<GatewayLine, "state" | "answer_by">, now: Date) => line.state === "open" && (line.answer_by === null || Date.parse(line.answer_by) >= now.getTime());
const byDate = (a: Question, b: Question) => (a.line.answer_by ? Date.parse(a.line.answer_by) : Infinity) - (b.line.answer_by ? Date.parse(b.line.answer_by) : Infinity);

async function questions(ctx: AgentContext, lines: GatewayLine[]): Promise<Question[]> {
  const payments = new Map((await linesBy(ctx, "payment", "line_ref", lines.map(one => one.payment_ref ?? ""))).map(one => [one.line_ref, one])), ref = (one: GatewayLine) => one.order_ref ?? payments.get(one.payment_ref ?? "")?.order_ref ?? "";
  const orders = await ordersByRef(ctx, lines.map(ref));
  return lines.map(one => ({ line: one, payment: payments.get(one.payment_ref ?? "") ?? null, order: orders.get(ref(one)) ?? null })).sort(byDate);
}
const open = async (ctx: AgentContext) => questions(ctx, await everyLine(ctx, query => query.eq("kind", "dispute").in("state", ["open", "under_review"])));
const waiting = async (ctx: AgentContext) => questions(ctx, (await everyLine(ctx, query => query.eq("kind", "dispute").eq("state", "open"))).filter(one => toAnswer(one, ctx.now)));

const named = (one: Question) => one.order ? `Order ${one.order.name}` : `Payment ending ${ending(one.line.payment_ref ?? one.line.line_ref)}`;
const answerBy = (one: Question, now: Date) => one.line.answer_by ? `answer by ${shortDay(one.line.answer_by, now)}` : "answer soon, Razorpay gave no date";
const pageOf = (one: Question) => viewHref("questioned-payments", "one", { ref: one.line.line_ref });
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The facts already stored that could answer the bank. Each courier fact is the courier's word. */
export function proofOf(one: Question, parcels: Parcel[], refunds: GatewayLine[], now: Date, bill: Pick<OrderBill, "number" | "day"> | null = null, sum = money): [string, string][] {
  const facts: [string, string][] = [], { order, payment } = one;
  if (payment) facts.push(["Paid", [dayTime(payment.happened_at, now), methodName(payment.method), sum(payment.amount)].filter(Boolean).join(" · ")]);
  if (order) {
    facts.push(["Order placed", dayTime(order.placedAt, now)]);
    if (bill) facts.push(["Bill", `${bill.number} · ${shortDay(bill.day, now)}`]);
    const parcel = parcels.find(item => item.state === "delivered") ?? parcels[0], tracked = order.tracking.find(item => item.at);
    if (parcel?.picked_up_at) facts.push(["Sent", `${shortDay(parcel.picked_up_at, now)} · ${carrier(parcel)}`]);
    else if (tracked?.at) facts.push(["Sent", `${shortDay(tracked.at, now)}, says Shopify`]);
    else if (order.sent) facts.push(["Sent", "Marked sent in Shopify"]);
    if (parcel?.waybill) facts.push(["Waybill number", parcel.waybill]);
    if (parcel?.state === "delivered") facts.push(["Delivered", parcel.delivered_at ? `${dayTime(parcel.delivered_at, now)}, says the courier` : "Yes, says the courier"]);
    else if (parcel?.state === "returned") facts.push(["Came back", parcel.returned_at ? `${shortDay(parcel.returned_at, now)}, says the courier` : "Yes, says the courier"]);
    else if (parcel) facts.push(["Delivered", "Not yet, says the courier"]);
  }
  for (const refund of refunds.filter(item => item.state === "processed")) facts.push(["Refunded", `${sum(refund.amount)}, asked for ${shortDay(refund.happened_at, now)}, says Razorpay`]);
  return facts;
}

async function page(ctx: AgentContext, params: URLSearchParams): Promise<View | null> {
  const ref = params.get("ref") || "";
  if (!/^disp_[A-Za-z0-9]{1,40}$/.test(ref)) return null;
  const [one] = await questions(ctx, await linesBy(ctx, "dispute", "line_ref", [ref]));
  if (!one) return null;
  const { line, order } = one, now = ctx.now, answer = toAnswer(line, now), by = line.answer_by ? shortDay(line.answer_by, now) : "";
  const [refunds, bill, couriers] = await Promise.all([linesBy(ctx, "refund", "payment_ref", [line.payment_ref ?? ""]),
    // Only a sale recorded from the order. Without one, or when it cannot be looked up, the line is left out.
    order ? billOfOrder(ctx, order.id).catch(() => null) : null,
    order ? parcelsOfOrders(ctx, [order]).then(found => ({ parcels: found.get(order.id) ?? [], known: true }), error => { if (error instanceof ParcelsUnavailable) return { parcels: [], known: false }; throw error; }) : { parcels: [], known: true }]);
  // What goes to the bank has to match its own statement, so there the amounts are to the paisa.
  const facts = proofOf(one, couriers.parcels, refunds, now, bill), full = proofOf(one, couriers.parcels, refunds, now, bill, bankMoney).map(([label, value]) => `${label}: ${value}`);
  const ended: Record<string, string> = { won: "Settled for you, says Razorpay", lost: "The money was taken back, says Razorpay", closed: "Closed, says Razorpay", under_review: "The bank is looking at your answer, says Razorpay" };
  const says: [string, string][] = [["Reason", line.reason ?? "Razorpay gave none"], ["Amount", money(line.amount)], ["Raised", `${shortDay(line.happened_at, now)} by the customer’s bank`], ...(line.answer_by ? [["Answer by", dayTime(line.answer_by, now)] as [string, string]] : [])];
  const text = [`${named(one)} · ${bankMoney(line.amount)}`, `Razorpay payment: ${line.payment_ref ?? "not given"}`, `Razorpay’s reference for the question: ${line.line_ref}`, `The bank’s reason: ${line.reason ?? "not given"}`, "", ...full].join("\n");
  return {
    title: "Questioned payment", context: `${named(one)} · ${money(line.amount)}`, back: viewHref("questioned-payments", "list"),
    status: answer ? capital(answerBy(one, now)) : line.state === "open" ? `The date to answer was ${by}` : ended[line.state] ?? "No longer open, says Razorpay",
    open: answer,
    sections: [
      { heading: "What the bank says", values: says },
      { heading: "Proof gathered", values: facts, ...(order && { rows: [{ title: named(one), detail: "Open the order", href: orderHref(order.id) }] }) },
    ],
    bottom: [order ? "" : "Threadflo could not tell which online order this was. Find the payment in Razorpay.", couriers.known ? "" : "What the courier says could not be read just now.",
      answer ? line.answer_by ? `If nobody answers by ${by}, ${money(line.amount)} is taken back. Send the proof in Razorpay. Threadflo cannot.` : `If nobody answers, ${money(line.amount)} is taken back. Send the proof in Razorpay. Threadflo cannot.`
        : line.state === "open" ? "Look in Razorpay for what happened. Threadflo cannot answer the bank." : ""].filter(Boolean).join(" ") || undefined,
    actions: [...(facts.length ? [{ kind: "copy", label: "Copy the proof", text } as const] : []), OPEN_RAZORPAY],
  };
}

/**
 * "Orders that need you" (1) has its own row on Sales Orders, and its list holds every one of these questions. A question on an order
 * that list gives a more urgent reason for is not in it, so then the row here stays: a date to answer by must not go unseen.
 */
async function inNeedYou(ctx: AgentContext, found: Question[]): Promise<boolean> {
  if (!(await ctx.says("orders-need-you")).length) return false;
  const listed = oneReasonEach(await ctx.needs()).filter(need => need.rank === urgency("questioned-payments"));
  return found.every(one => listed.some(need => one.order ? need.order === one.order.id : need.href === pageOf(one)));
}

export const agent: AgentModule = {
  async count(ctx) {
    const n = (await waiting(ctx)).length;
    return n ? `${n} to answer` : null;
  },
  lines: {
    async sales_orders(ctx) {
      const found = await waiting(ctx), [first] = found;
      if (!first || await inNeedYou(ctx, found)) return [];
      if (found.length === 1) return [{ kind: "row", title: `A bank is questioning ${money(first.line.amount)}`, detail: `${named(first)} · ${answerBy(first, ctx.now)}`, href: pageOf(first) }];
      const all = found.reduce((sum, one) => sum + Math.round(one.line.amount * 100), 0) / 100;
      return [{ kind: "row", title: `Banks are questioning ${count(found.length, "payment")}`, detail: `${money(all)} in all · first: ${answerBy(first, ctx.now)}`, href: viewHref("questioned-payments", "list") }];
    },
  },
  views: {
    one: page,
    async list(ctx): Promise<View> {
      const all = await open(ctx), row = (detail: (one: Question) => string) => (one: Question): Row => ({ title: named(one), detail: detail(one), value: money(one.line.amount), href: pageOf(one) });
      const now = all.filter(one => toAnswer(one.line, ctx.now)), passed = all.filter(one => one.line.state === "open" && !now.includes(one)), looking = all.filter(one => one.line.state === "under_review");
      return { title: "Questioned payments", context: "Razorpay", back: "/sales/orders",
        sections: [
          { heading: now.length ? `${now.length} to answer` : "Nothing to answer", rows: now.map(row(one => capital(answerBy(one, ctx.now)))) },
          ...(passed.length ? [{ heading: "The date to answer has passed", rows: passed.map(row(one => `It was ${shortDay(one.line.answer_by!, ctx.now)} · look in Razorpay`)) }] : []),
          ...(looking.length ? [{ heading: "With the bank now", rows: looking.map(row(() => "The bank is looking at your answer, says Razorpay")) }] : []),
        ],
        bottom: "The customer’s bank decides. Send the proof in Razorpay. Threadflo cannot.", actions: [OPEN_RAZORPAY] };
    },
  },
  async needs(ctx) {
    return (await waiting(ctx)).map(one => ({ order: one.order?.id ?? null, title: one.order?.name ?? money(one.line.amount), text: `A bank is questioning it · ${answerBy(one, ctx.now)}`, value: money(one.line.amount), href: pageOf(one),
      what: ["questioned payment", "questioned payments"], rank: urgency("questioned-payments") }));
  },
};
