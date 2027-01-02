/**
 * 14 · Weight charges. Parcels Shiprocket charged at a higher weight, each beside what the same piece usually weighed.
 * It questions nothing: the shop does that in Shiprocket.
 */
import { count, money, type Row, type View } from "@/lib/connection-agents/lines";
import { orderNumber, type StoredLine } from "@/lib/threadflo/online-orders";
import { allOrderLines, allParcels, panel, parcelTitle, readContext, type OrderLines } from "../courier-lines";
import type { AgentContext, AgentModule } from "../module";
import { orderHref, orderRefs, type Parcel } from "../parcels";

/** At least this many other parcels of the same piece before the word "usually" is used. */
const ENOUGH = 3;
export type Difference = { parcel_ref: string; waybill: string | null; order_ref: string | null; charged_grams: number; entered_grams: number | null; extra: number | null; raised_at: string | null; state: string | null; observed_at: string };
export type Weighed = { title: string; order: string | null; charged: number; entered: number | null; usual: number | null; extra: number | null; settled: string | null };
export const kilos = (grams: number) => `${Number((grams / 1000).toFixed(3))} kg`;

/** An order that holds one piece of one item says what that piece weighs. Any other does not. */
function onePiece(order: OrderLines): StoredLine | null {
  const lines = order.lines.filter(line => line.quantity > 0);
  return order.lines_complete && lines.length === 1 && lines[0].quantity === 1 ? lines[0] : null;
}
const nameOf = (line: StoredLine) => [line.title, line.option === "Default Title" ? "" : line.option].filter(Boolean).join(" · ");
/** Already answered, in whatever words Shiprocket uses for it. Anything else is still open. */
const settled = (state: string | null) => state && !/\bnot\b|un(?:settled|resolved)/i.test(state) && /accept|clos|resolv|settl|credit|disputed|dispute raised/i.test(state) ? state : null;

export function compare(differences: Difference[], parcels: Pick<Parcel, "parcel_ref" | "order_ref" | "charged_grams" | "state">[], orders: OrderLines[]): Weighed[] {
  const byRef = new Map<string, OrderLines>();
  for (const order of orders) for (const ref of orderRefs({ id: orderNumber(order.external_order_id) ?? "", name: order.order_name })) byRef.set(ref, order);
  const orderFor = (ref: string | null) => byRef.get(ref?.trim() ?? "") ?? null, parcelsPerOrder = new Map<OrderLines, number>();
  for (const one of parcels) { const order = one.state === "cancelled" ? null : orderFor(one.order_ref); if (order) parcelsPerOrder.set(order, (parcelsPerOrder.get(order) ?? 0) + 1); }
  // The size and colour Shopify sells. An order sent in two parcels says nothing of one piece's weight.
  const pieceOf = (order: OrderLines | null) => { const line = order && (parcelsPerOrder.get(order) ?? 0) <= 1 ? onePiece(order) : null; return line?.variant ?? null; };
  const weights = new Map<string, { ref: string; grams: number }[]>();
  for (const one of parcels) {
    const piece = pieceOf(orderFor(one.order_ref));
    if (piece && one.charged_grams && one.state !== "cancelled") weights.set(piece, [...(weights.get(piece) ?? []), { ref: one.parcel_ref, grams: one.charged_grams }]);
  }
  return differences.map(one => {
    const order = orderFor(one.order_ref), piece = pieceOf(order), others = (piece ? weights.get(piece) ?? [] : []).filter(each => each.ref !== one.parcel_ref).map(each => each.grams).sort((a, b) => a - b);
    const lines = order?.lines.filter(line => line.quantity > 0) ?? [], pieces = lines.reduce((sum, line) => sum + line.quantity, 0);
    const what = !order ? "" : order.lines_complete && lines.length === 1 ? nameOf(lines[0]) + (pieces > 1 ? ` · ${pieces} pcs` : "") : pieces ? count(pieces, "piece") : "";
    return { title: [parcelTitle(one, order ? { name: order.order_name } : null), what].filter(Boolean).join(" · "), order: order ? orderNumber(order.external_order_id) : null, charged: one.charged_grams, entered: one.entered_grams,
      usual: others.length >= ENOUGH ? others[Math.floor((others.length - 1) / 2)] : null, extra: one.extra, settled: settled(one.state) };
  });
}
/** Charged above what the piece usually weighs, or above what the shop entered when that is all there is to go by. */
const toQuestion = (one: Weighed) => !one.settled && one.charged > (one.usual ?? one.entered ?? 0);

async function read(ctx: AgentContext) {
  const { data, error } = await ctx.db.from("courier_weight_differences").select("parcel_ref,waybill,order_ref,charged_grams,entered_grams,extra,raised_at,state,observed_at").eq("business_id", ctx.actor.businessId)
    .eq("provider", "shiprocket").eq("provider_account_id", ctx.connected.get("shiprocket") ?? "").order("raised_at", { ascending: false }).limit(1000);
  if (error) throw Error("Weight charges could not be read.");
  const rows = ((data ?? []) as unknown as Difference[]).map(row => ({ ...row, extra: row.extra === null || row.extra === undefined ? null : Number(row.extra) }));
  if (!rows.length) return { rows, weighed: [] };
  // What a piece usually weighs is an extra. Without it the weight the shop entered is shown.
  const [parcels, orders] = await Promise.all([allParcels(ctx, { couriers: ["shiprocket"] }).catch(() => []), allOrderLines(ctx).catch(() => [])]);
  return { rows, weighed: compare(rows, parcels, orders) };
}

const row = (one: Weighed): Row => ({ title: one.title, value: one.extra && Math.round(one.extra) > 0 ? `${money(one.extra)} extra` : undefined, href: one.order ? orderHref(one.order) : undefined,
  detail: [`Charged ${kilos(one.charged)}`, one.usual !== null ? `usually ${kilos(one.usual)}` : one.entered !== null ? `you entered ${kilos(one.entered)}` : "", one.settled ? `Shiprocket says: ${one.settled}` : ""].filter(Boolean).join(" · ") });

export const agent: AgentModule = {
  async count(ctx) {
    const n = (await read(ctx)).weighed.filter(toQuestion).length;
    return n ? `${n} to question` : null;
  },
  views: {
    async list(ctx): Promise<View> {
      const { rows, weighed } = await read(ctx), open = weighed.filter(toQuestion), usual = weighed.filter(one => !one.settled && !toQuestion(one)), done = weighed.filter(one => one.settled);
      return { title: "Weight charges", context: readContext(rows, ctx.now), top: open.length ? "Parcels charged at more than the same piece usually weighs, or more than you entered." : "No weight charge to question.", sections: [
        ...(open.length ? [{ heading: `${open.length} to question`, rows: open.map(row) }] : []),
        ...(usual.length ? [{ heading: "Charged at the usual weight", rows: usual.map(row) }] : []),
        ...(done.length ? [{ heading: "Already answered", rows: done.map(row) }] : []),
      ], bottom: "Question these in Shiprocket. Threadflo cannot do it for you.", actions: [{ kind: "link", label: "Open Shiprocket", href: panel("shiprocket"), external: true }] };
    },
  },
};
