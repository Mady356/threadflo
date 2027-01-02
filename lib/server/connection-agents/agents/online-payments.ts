/**
 * 20 · Online payments. What Razorpay sent to the shop's bank, for which payments, less which fees, and what it has not
 * sent yet. Owners and admins only. The amount is Razorpay's own for each sending, so money it took for another reason
 * is shown as a difference and never hidden in the fees. "Sent" is Razorpay's word: only the bank can say it arrived.
 */
import { bankMoney, count, money, shortDay, viewHref, type Row, type View } from "@/lib/connection-agents/lines";
import { updatedTime } from "@/lib/threadflo/online-orders";
import { feesOf, gatewayLines, type GatewayLine } from "../gateway";
import { OPEN_RAZORPAY, ending, everyLine, linesBy, readAgain, readState, readWords } from "../gateway-links";
import type { AgentContext, AgentModule } from "../module";

const SHOWN = 20, paise = (value: number | null) => Math.round((value ?? 0) * 100), total = (lines: GatewayLine[], of: (line: GatewayLine) => number | null) => lines.reduce((sum, line) => sum + paise(of(line)), 0);
/** Orders are counted only when every payment names its order. Otherwise payments are. */
const howMany = (payments: GatewayLine[]) => payments.every(one => one.order_ref) ? count(new Set(payments.map(one => one.order_ref!.replace(/^#/, ""))).size, "order") : count(payments.length, "payment");

/** One amount sent to the bank, in a row. */
export function sentRow(sent: GatewayLine, payments: GatewayLine[], refunds: GatewayLine[], now: Date): Row {
  const taken = total(payments, one => one.amount), fees = paise(feesOf([...payments, ...refunds]).total), back = total(refunds, one => one.amount), other = paise(sent.amount) - (taken - fees - back);
  const less = [`${bankMoney(fees / 100)} fees`, back ? `${bankMoney(back / 100)} refunds` : ""].filter(Boolean).join(" and ");
  return {
    title: `${shortDay(sent.happened_at, now)} · ${bankMoney(sent.amount)}`, value: sent.bank_reference ? `Ref ${ending(sent.bank_reference)}` : undefined,
    detail: !payments.length && !refunds.length ? "Threadflo has not read which payments these were"
      : [howMany(payments), `${bankMoney(taken / 100)} less ${less}`, other ? `${bankMoney(Math.abs(other) / 100)} ${other > 0 ? "more" : "less"} for other reasons, see Razorpay` : ""].filter(Boolean).join(" · "),
  };
}
const notSent = (ctx: AgentContext) => everyLine(ctx, query => query.eq("kind", "payment").eq("state", "captured").is("settlement_ref", null));

async function list(ctx: AgentContext): Promise<View> {
  const [settlements, waiting, state] = await Promise.all([gatewayLines(ctx, "settlement", { limit: SHOWN }), notSent(ctx), readState(ctx)]);
  const refs = settlements.map(one => one.line_ref), [payments, refunds] = await Promise.all([linesBy(ctx, "payment", "settlement_ref", refs), linesBy(ctx, "refund", "settlement_ref", refs)]);
  const row = (one: GatewayLine) => sentRow(one, payments.filter(line => line.settlement_ref === one.line_ref), refunds.filter(line => line.settlement_ref === one.line_ref), ctx.now);
  const sent = settlements.filter(one => one.state === "processed"), going = settlements.filter(one => one.state === "created"), failed = settlements.filter(one => one.state === "failed");
  return {
    title: "Online payments", context: state.at ? `Razorpay · updated ${updatedTime(state.at, ctx.now)}` : "Razorpay",
    top: waiting.length ? `${money(total(waiting, one => one.amount) / 100)} from ${count(waiting.length, "payment")} has not been sent to your bank yet, before fees.` : state.at && !state.more ? "Razorpay has sent every payment to your bank." : undefined,
    sections: [
      ...(failed.length ? [{ heading: "Razorpay says these did not go", rows: failed.map(row) }] : []),
      ...(going.length ? [{ heading: "On the way to your bank", rows: going.map(row) }] : []),
      { heading: sent.length ? "Sent to your bank" : "Nothing sent to your bank in what was read", rows: sent.map(row) },
    ],
    bottom: ["Fees include GST. The reference is the one on your bank statement.", settlements.length === SHOWN ? `The latest ${SHOWN} are shown.` : "", !state.at || state.more ? readWords(state, ctx.now) : ""].filter(Boolean).join(" "),
    actions: [OPEN_RAZORPAY, ...readAgain(ctx, viewHref("online-payments", "list"))],
  };
}

export const agent: AgentModule = {
  async count(ctx) {
    const waiting = await notSent(ctx);
    return waiting.length ? `${money(total(waiting, one => one.amount) / 100)} not sent yet` : null;
  },
  views: { list },
};
