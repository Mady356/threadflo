/**
 * The search on "Orders that need you": the same box as on Online orders, so the same rule. An order is found by its number, by the name,
 * choice or code of an item on it, or by a Threadflo code that stands for one of its items (channel_orders_page in the database, and
 * variantsForCode). Reads the store only.
 */
import { variantsForCode } from "@/lib/server/online-orders";
import { orderGid, type StoredLine } from "@/lib/threadflo/online-orders";
import type { AgentContext } from "./module";
import { numberOf, ordersById } from "./shopify-orders";

/** As much as Online orders itself takes of what was typed. */
export const searched = (params: URLSearchParams) => (params.get("q") || "").trim().slice(0, 100);
/** Which of these orders, by the number in a Threadflo address, the search finds. */
export async function ordersFound(ctx: AgentContext, numbers: string[], query: string): Promise<Set<string>> {
  const account = ctx.connected.get("shopify"), gids = numbers.flatMap(number => orderGid(number) ?? []);
  if (!account || !gids.length) return new Set();
  const [orders, codes] = await Promise.all([ordersById(ctx, gids), variantsForCode(ctx.db, ctx.actor, ctx.entity, account, query)]), variants = new Set(codes), wanted = query.toLowerCase(), has = (text: string | null) => (text ?? "").toLowerCase().includes(wanted);
  const onIt = (line: StoredLine) => has(`${line.title ?? ""} ${line.option ?? ""}`) || has(line.sku) || (line.variant !== null && variants.has(line.variant));
  return new Set(orders.filter(order => has(order.order_name) || order.lines.some(onIt)).map(numberOf));
}
