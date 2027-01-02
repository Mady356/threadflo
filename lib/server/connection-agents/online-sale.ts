/** One sent online order, for the screen that opens its sale. Reading only: the sale itself is saved by Sell's own address. */
import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { presentWith, shopFor } from "@/lib/server/online-orders";
import { salesDatabase } from "@/lib/server/sales-database";
import { allowedEntities } from "@/lib/server/sales-workspace";
import { orderGid } from "@/lib/threadflo/online-orders";
import type { OnlineSale } from "@/lib/threadflo/online-sale";
import type { AgentContext } from "./module";
import { isSent, ordersById, salesOf, sentAt } from "./shopify-orders";
import { agentStates } from "./state";

/** Null: the agent is off, or this is not an online order that was sent. */
export async function onlineSale(actor: OperationalActor, entity: string, number: string, stores: (actor: OperationalActor) => Promise<string[]> = allowedEntities): Promise<OnlineSale | null> {
  const db = salesDatabase(), { states, connected } = await agentStates(actor, db), state = states.find(one => one.info.key === "sale-not-recorded" && one.on), gid = orderGid(number), account = connected.get("shopify");
  if (!state || !gid || !account) return null;
  const entities = await stores(actor);
  if (!entities.includes(entity)) throw new AuthError("Store not authorised.", 403);
  const ctx: AgentContext = { actor, db, entity, entities, now: new Date(), settings: state.settings, connected, on: new Set(["sale-not-recorded"]), needs: async () => [], says: async () => [] };
  const [row] = await ordersById(ctx, [gid]);
  if (!row || !isSent(row)) return null;
  const [{ orders: [order], matched }, sales, drafts] = await Promise.all([presentWith(db, actor, entity, account, [row]), salesOf(ctx, [gid]),
    db.from("sales_visits").select("id").eq("business_id", actor.businessId).eq("company_entity_id", entity).eq("created_by", actor.userId).eq("status", "active").eq("document->document->h->>online_order_id", gid).order("updated_at", { ascending: false }).limit(1)]);
  if (drafts.error) throw new AuthError("This order could not be opened. Try again.", 503);
  const sale = sales.get(gid), options = new Map(matched.map(item => [item.product, item.options]));
  return {
    order: { id: order.id, gid, name: order.name, payment: order.payment, sentAt: sentAt(row), total: order.total, currency: order.currency, moreLines: order.moreLines },
    items: order.lines.flatMap(line => line.item ? [{ id: line.id, name: line.name, quantity: line.quantity, total: line.total, item: line.item, options: options.get(line.item) ?? {}, here: line.inStock, unsure: line.unsure }] : []),
    unmatched: order.lines.flatMap(line => line.item ? [] : [{ id: line.id, name: line.name, quantity: line.quantity, total: line.total, matchable: line.matchable }]),
    recorded: sale ? { visit: sale.visit, at: sale.at } : null, draft: ((drafts.data ?? []) as { id: string }[])[0]?.id ?? null, canMatch: shopFor(actor).canMatch,
  };
}
