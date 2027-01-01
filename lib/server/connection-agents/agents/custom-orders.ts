/**
 * 4 · Custom orders to make. A row on Jobs, a list, and one page for each order with what the customer asked for.
 * A line is custom when it carries something a customer chose or typed (commerce-extras.ts, askedFor). Those words can be a name
 * to print, so they are read and shown on the order's own page only: never in a list, a count, a log or an error.
 * It starts no job. The button opens Threadflo's own screen for a new job, empty, and staff fill it in.
 */
import { AuthError } from "@/lib/server/auth";
import { count, daysBetween, viewHref, type Line, type View } from "@/lib/connection-agents/lines";
import { dayTime, onlineOrder, orderGid, orderMoney, orderNumber, type StoredOrder } from "@/lib/threadflo/online-orders";
import type { AgentContext, AgentModule } from "../module";
import { orderHref } from "../parcels";
import { askShop, shopOfContext } from "../shopify-shop";

type Waiting = { id: string; name: string; placedAt: string; lines: string[] };
async function waiting(ctx: AgentContext): Promise<Waiting[]> {
  const shop = shopOfContext(ctx);
  return shop ? askShop<Waiting[]>(ctx, shop, "channel_custom_orders") : [];
}
const ago = (iso: string, now: Date) => { const days = Math.max(daysBetween(iso, now), 0); return days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`; };
const pageOf = (id: string) => viewHref("custom-orders", "order", { id });

async function onOrder(ctx: AgentContext, params: URLSearchParams): Promise<Line[]> {
  const gid = orderGid(params.get("id") || ""), one = gid ? (await waiting(ctx)).find(order => order.id === gid) : undefined;
  return one ? [{ kind: "row", title: "Made to order", detail: one.lines.length === 1 ? "See what was asked for" : `${one.lines.length} items. See what was asked for`, href: pageOf(params.get("id")!) }] : [];
}

async function order(ctx: AgentContext, params: URLSearchParams): Promise<View | null> {
  const id = params.get("id") || "", gid = orderGid(id), shop = shopOfContext(ctx);
  if (!gid || !shop) return null;
  const mine = (table: string, columns: string) => ctx.db.from(table).select(columns).eq("business_id", ctx.actor.businessId).eq("provider", "shopify").eq("provider_account_id", shop).eq("external_order_id", gid);
  const [stored, asked] = await Promise.all([mine("channel_orders", "external_order_id,order_name,placed_at,cancelled_at,gone_at,is_test,financial_status,fulfilment_status,currency,total,outstanding,payment_methods,lines,lines_complete").limit(1), mine("channel_custom_lines", "line_id,asked,cut")]);
  if (stored.error || asked.error) throw new AuthError("This could not be read. Try again.", 503);
  const row = (stored.data as unknown as StoredOrder[])[0], words = new Map((asked.data as unknown as { line_id: string; asked: { name: string; value: string }[]; cut: boolean }[]).map(one => [one.line_id, one]));
  if (!row || !words.size) return null;
  const shown = onlineOrder(row, new Map(), new Map(), ctx.now), custom = shown.lines.filter(line => words.has(line.id) && line.toSend > 0);
  // Sent or cancelled a moment ago: there is nothing to make, and the words are on their way out.
  if (shown.status !== "to_send" || !custom.length) return null;
  const cut = custom.some(line => words.get(line.id)!.cut);
  const values = (line: string) => { const seen = new Map<string, number>(); return words.get(line)!.asked.map(({ name, value }): [string, string] => { const n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return [n > 1 ? `${name} (${n})` : name, value]; }); };
  return { title: `Order ${shown.name}`, context: `Shopify · ${dayTime(shown.placedAt, ctx.now)}`, status: [shown.waits ?? "To make", shown.payment, shown.test && "Test order"].filter(Boolean).join(" · "), back: viewHref("custom-orders", "list"),
    sections: [{ heading: "Items", rows: custom.map(line => ({ title: `${line.name} · Custom`, detail: count(line.toSend, "pc", "pcs") + (line.toSend < line.quantity ? " still to send" : ""), value: orderMoney(line.total, shown.currency) })) },
      ...custom.map(line => ({ heading: custom.length > 1 ? `What was asked for · ${line.name}` : "What was asked for", values: values(line.id) }))],
    bottom: `${cut ? "Some of it is left out here, where you see “…” or something is missing. Read all of it in Shopify before you start. " : ""}Read from the order in Shopify. Threadflo does not start the job. You do.`,
    actions: [{ kind: "link", label: "Start a job", href: `/production/job-issue?entity=${encodeURIComponent(ctx.entity)}` }, { kind: "link", label: "Open the order", href: orderHref(id) }] };
}

export const agent: AgentModule = {
  async count(ctx) { const n = (await waiting(ctx)).length; return n ? `${n} to make` : null; },
  lines: {
    async jobs(ctx) {
      const orders = await waiting(ctx);
      return orders.length ? [{ kind: "row", title: `${count(orders.length, "custom order")} to make`, detail: `${orders.length === 1 ? "Ordered" : "Oldest ordered"} ${ago(orders[0].placedAt, ctx.now)}`, value: "See", href: viewHref("custom-orders", "list") }] : [];
    },
    online_order: onOrder,
  },
  views: {
    async list(ctx): Promise<View | null> {
      if (!shopOfContext(ctx)) return null;
      const orders = await waiting(ctx);
      return { title: "Custom orders", context: "Shopify · From online orders", back: "/production",
        sections: [{ heading: orders.length ? `${orders.length} to make` : "Nothing custom to make",
          rows: orders.flatMap(one => { const id = orderNumber(one.id); return id ? [{ title: one.name, detail: `${count(one.lines.length, "custom item")} · ordered ${ago(one.placedAt, ctx.now)}`, href: pageOf(id) }] : []; }) }],
        bottom: orders.length ? "An order stays here until Shopify says it was sent. Threadflo does not know which job is for which order." : "An online order with something to print or choose shows here while it waits to be sent." };
    },
    order,
  },
};
