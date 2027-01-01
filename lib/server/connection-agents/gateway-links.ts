/**
 * What the four Razorpay lines (19 to 22) share: looking payments up by their own references, joining them to online
 * orders, and when Razorpay was last read. Reading the store only.
 */
import { dayTime, orderNumber } from "@/lib/threadflo/online-orders";
import type { ViewAction } from "@/lib/connection-agents/lines";
import { COLUMNS, GatewayUnavailable, line, type GatewayKind, type GatewayLine } from "./gateway";
import type { AgentContext } from "./module";
import { orderRefs } from "./parcels";
import { manages } from "./state";

const PAGE = 500, MOST_PAGES = 40;
type Query = ReturnType<ReturnType<AgentContext["db"]["from"]>["select"]>;
/** Every matching line, newest first, in pages below the data API's cap. */
export async function everyLine(ctx: AgentContext, narrow: (query: Query) => Query): Promise<GatewayLine[]> {
  const rows: Record<string, unknown>[] = [];
  for (let page = 0; page < MOST_PAGES; page += 1) {
    const { data, error } = await narrow(ctx.db.from("gateway_lines").select(COLUMNS).eq("business_id", ctx.actor.businessId) as unknown as Query)
      .order("happened_at", { ascending: false }).order("line_ref").range(page * PAGE, (page + 1) * PAGE - 1);
    if (error) throw new GatewayUnavailable();
    rows.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if ((data ?? []).length < PAGE) return rows.map(line);
  }
  // Part of a list is never added up as if it were all of it.
  throw new GatewayUnavailable();
}
export async function linesBy(ctx: AgentContext, kind: GatewayKind, column: "line_ref" | "payment_ref" | "settlement_ref", values: string[]): Promise<GatewayLine[]> {
  const wanted = [...new Set(values.filter(Boolean))], parts: string[][] = [];
  for (let at = 0; at < wanted.length; at += 100) parts.push(wanted.slice(at, at + 100));
  return (await Promise.all(parts.map(part => everyLine(ctx, query => query.eq("kind", kind).in(column, part))))).flat();
}

export type OnlineOrderRow = { id: string; name: string; placedAt: string; payment: string | null; sent: boolean; tracking: { number?: string; company?: string; at?: string }[] };
/** The online order behind each reference, as written. One Threadflo has not read has no entry: it is not guessed. */
export async function ordersByRef(ctx: AgentContext, references: (string | null | undefined)[]): Promise<Map<string, OnlineOrderRow>> {
  const found = new Map<string, OnlineOrderRow>(), account = ctx.connected.get("shopify"), refs = [...new Set(references.map(ref => (ref ?? "").trim()).filter(Boolean))];
  if (!account) return found;
  for (let at = 0; at < refs.length; at += 100) {
    const part = refs.slice(at, at + 100), names = [...new Set(part.flatMap(ref => ref.startsWith("#") ? [ref, ref.slice(1)] : [ref, "#" + ref]))], ids = part.filter(ref => /^\d{1,20}$/.test(ref)).map(ref => "gid://shopify/Order/" + ref);
    const base = () => ctx.db.from("channel_orders").select("external_order_id,order_name,placed_at,financial_status,fulfilment_status,tracking").eq("business_id", ctx.actor.businessId).eq("provider", "shopify").eq("provider_account_id", account);
    const answers = await Promise.all([base().in("order_name", names).limit(1000), ...(ids.length ? [base().in("external_order_id", ids).limit(1000)] : [])]);
    if (answers.some(answer => answer.error)) throw new GatewayUnavailable();
    for (const row of answers.flatMap(answer => answer.data ?? []) as { external_order_id: string; order_name: string; placed_at: string; financial_status: string | null; fulfilment_status: string; tracking?: OnlineOrderRow["tracking"] | null }[]) {
      const id = orderNumber(row.external_order_id);
      if (!id) continue;
      const order = { id, name: row.order_name, placedAt: row.placed_at, payment: row.financial_status, sent: row.fulfilment_status === "FULFILLED", tracking: Array.isArray(row.tracking) ? row.tracking : [] };
      for (const ref of orderRefs(order)) if (part.includes(ref) && !found.has(ref)) found.set(ref, order);
    }
  }
  return found;
}

export type ReadState = { at: string | null; more: boolean };
/** When payments were last read through to the end, and whether a reading is waiting to go on. */
export async function readState(ctx: AgentContext): Promise<ReadState> {
  const { data, error } = await ctx.db.from("provider_connections").select("last_read_summary").eq("business_id", ctx.actor.businessId).eq("provider", "razorpay").maybeSingle();
  if (error) throw new GatewayUnavailable();
  const summary = (data as { last_read_summary: { linesReadAt?: unknown; linesLeft?: unknown } | null } | null)?.last_read_summary;
  return { at: typeof summary?.linesReadAt === "string" ? summary.linesReadAt : null, more: Boolean(summary?.linesLeft) };
}
export const readWords = (state: ReadState, now: Date) => [state.at ? `Razorpay last read: ${dayTime(state.at, now).replace(/^(?:Today|Yesterday)/, word => word.toLowerCase())}.` : "Razorpay’s payments have not been read to the end yet.",
  state.more ? "There is more to read. Read again to get the rest." : ""].filter(Boolean).join(" ");

/** Where the page that reads Razorpay again is, and the page it goes back to. */
export const readAgainHref = (back: string) => "/more/integrations/razorpay/again?" + new URLSearchParams({ back });
/** Only an owner or admin can read a connection again, as on its own screen. */
export const readAgain = (ctx: AgentContext, back: string): ViewAction[] => manages(ctx.actor) ? [{ kind: "link", label: "Read Razorpay again", href: readAgainHref(back) }] : [];
export const OPEN_RAZORPAY = { kind: "link", label: "Open Razorpay", href: "https://dashboard.razorpay.com/", external: true } as const;

const METHODS: Record<string, string> = { upi: "UPI", card: "Card", netbanking: "Net banking", wallet: "Wallet", emi: "EMI" };
export const methodName = (method: string | null) => METHODS[method ?? ""] ?? "";
export const ending = (ref: string | null) => (ref ?? "").slice(-4);
