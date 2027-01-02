/**
 * Payments, refunds and questioned payments as the gateway reports them (gateway_lines). Reading only.
 * No payer's name, phone number or e-mail address is stored, so none can be shown.
 */
import type { AgentContext } from "./module";
import { orderRefs, type OrderKey } from "./parcels";

/** A settlement is one amount sent to the bank. Its kind needs 20270101140000_gateway_reading. */
export type GatewayKind = "payment" | "refund" | "dispute" | "settlement";
export type GatewayLine = {
  line_ref: string; kind: GatewayKind; payment_ref: string | null; order_ref: string | null; amount: number; fee: number | null; tax: number | null; method: string | null; state: string;
  happened_at: string; settlement_ref: string | null; settled_at: string | null; bank_reference: string | null; answer_by: string | null; reason: string | null; observed_at: string;
};
/** One line as a reader hands it to record_gateway_lines. */
export type GatewayNews = { ref: string; kind: GatewayKind; paymentRef?: string; orderRef?: string; amount: number; fee?: number; tax?: number; method?: string; state: string; happenedAt: string;
  settlementRef?: string; settledAt?: string; bankReference?: string; answerBy?: string; reason?: string };

export const COLUMNS = "line_ref,kind,payment_ref,order_ref,amount,fee,tax,method,state,happened_at,settlement_ref,settled_at,bank_reference,answer_by,reason,observed_at";
export const line = (row: Record<string, unknown>): GatewayLine => ({ ...(row as GatewayLine), amount: Number(row.amount), fee: row.fee === null || row.fee === undefined ? null : Number(row.fee), tax: row.tax === null || row.tax === undefined ? null : Number(row.tax) });
/**
 * What `fee` and `tax` mean here, in the one place that settles it. `fee` is everything Razorpay kept of a payment, with the GST
 * on it inside. `tax` is that part of the fee which is GST. So tax is never added to a fee, and never taken off one:
 *   amount − fee = what goes to the bank.
 * "Fee (including tax) charged by Razorpay": https://razorpay.com/docs/api/payments/fetch-all-payments/ for India. The sample on
 * https://razorpay.com/docs/api/settlements/fetch-recon/ agrees: a transfer of 100000 with fee 296 and tax 46 takes 100296, and a
 * payment of 100000 with fee 2900 brings 97100. Both read 1 January 2027; not seen on a real account. The reader stores both as given.
 * `unknown`: how many lines came with no fee. Their fee is not in `total`.
 */
export function feesOf(lines: Pick<GatewayLine, "fee">[]): { total: number; unknown: number } {
  return { total: lines.reduce((sum, one) => sum + Math.round((one.fee ?? 0) * 100), 0) / 100, unknown: lines.filter(one => one.fee === null).length };
}
export class GatewayUnavailable extends Error { constructor() { super("Payments could not be read."); } }

/** The gateway's lines for these online orders, by the order's own number. */
export async function gatewayOfOrders(ctx: AgentContext, orders: OrderKey[]): Promise<Map<string, GatewayLine[]>> {
  const found = new Map<string, GatewayLine[]>(), owner = new Map<string, string>();
  for (const order of orders) for (const ref of orderRefs(order)) owner.set(ref, order.id);
  if (!owner.size || !ctx.connected.has("razorpay")) return found;
  const { data, error } = await ctx.db.from("gateway_lines").select(COLUMNS).eq("business_id", ctx.actor.businessId).in("order_ref", [...owner.keys()]).order("happened_at", { ascending: false }).limit(1000);
  if (error) throw new GatewayUnavailable();
  for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
    const one = line(row), id = owner.get(one.order_ref ?? "");
    if (id) found.set(id, [...(found.get(id) ?? []), one]);
  }
  return found;
}

/** Lines of one kind, newest first. `since` is an ISO time. */
export async function gatewayLines(ctx: AgentContext, kind: GatewayKind, options: { since?: string; limit?: number } = {}): Promise<GatewayLine[]> {
  let query = ctx.db.from("gateway_lines").select(COLUMNS).eq("business_id", ctx.actor.businessId).eq("kind", kind);
  if (options.since) query = query.gte("happened_at", options.since);
  const { data, error } = await query.order("happened_at", { ascending: false }).limit(Math.min(options.limit ?? 200, 1000));
  if (error) throw new GatewayUnavailable();
  return ((data ?? []) as unknown as Record<string, unknown>[]).map(line);
}

export async function recordGatewayLines(db: AgentContext["db"], input: { business: string; account: string; lines: GatewayNews[]; at?: Date }) {
  if (!input.lines.length) return 0;
  const { data, error } = await db.rpc("record_gateway_lines", { p_business: input.business, p_account: input.account, p_observed_at: (input.at ?? new Date()).toISOString(), p_lines: input.lines });
  if (error) throw new GatewayUnavailable();
  return Number(data ?? 0);
}
