/**
 * Where a matched item's pieces are when this shop has too few: the business's other shops, a karigar, or kept aside.
 * Free pieces are counted by the rule Sell and the order screen use (storeStock). Pieces with a karigar are counted as
 * "sold out pieces" counts them (docs/agents/sold-out-pieces.md), with its "not known" for a job typed by hand.
 */
import { storeStock, type Matched } from "@/lib/server/online-orders";
import type { Elsewhere, Karigar } from "@/lib/connection-agents/can-go";
import { pieceFits } from "@/lib/threadflo/shop-choice";
import type { AgentContext } from "./module";

type Answer = { unsaid: number; held: { product: string; pieces: number | string; with: { entity: string | null; name: string | null; due: string | null }[] | null }[] };
type Unit = { product_id: string; location_id: string; status: string; quantity: unknown; metadata: Record<string, unknown> };

/** A piece that left the business: sold, sent back to the supplier, or struck off. */
const GONE = new Set(["sold", "returned", "archived"]);

/** `here`: the free pieces already counted in this shop, so that only the rest can be "kept aside". */
export async function elsewhere(ctx: AgentContext, items: Matched[], here: Map<string, { pieces: number; unsure: number }>): Promise<Map<string, Elsewhere>> {
  const out = new Map<string, Elsewhere>(), products = [...new Set(items.map(item => item.product))];
  if (!products.length) return out;
  // Every shop of the business, also one this person does not work in: "no piece anywhere" must be true of all of them.
  const shops = await ctx.db.from("company_entities").select("id").eq("business_group_id", ctx.actor.businessGroupId);
  if (shops.error) throw Error("The shops could not be read.");
  const others = ((shops.data ?? []) as { id: string }[]).map(row => row.id).filter(id => id !== ctx.entity);
  const [otherShops, units, making] = await Promise.all([
    others.length ? storeStock(ctx.db, ctx.actor, others, items) : Promise.resolve(new Map<string, { pieces: number; unsure: number }>()),
    ctx.db.rpc("sales_catalogue_stock_summary", { p_group: ctx.actor.businessGroupId, p_products: products }),
    ctx.db.rpc("pieces_with_karigars", { p_business: ctx.actor.businessId, p_group: ctx.actor.businessGroupId, p_products: products }),
  ]);
  if (units.error || !Array.isArray(units.data)) throw Error("Stock could not be read.");
  const jobs = !making.error && making.data && typeof making.data === "object" ? making.data as Answer : null;
  for (const item of items) {
    const there = otherShops.get(item.product), held = (jobs?.held ?? []).filter(row => row.product === item.product), pieces = held.reduce((sum, row) => sum + Number(row.pieces), 0);
    // A job names the item, not the size. When the item itself does not say it, nobody knows which size is being made.
    const sizeKnown = pieceFits({}, item, item.options) === "yes", known = jobs && sizeKnown;
    const karigars: Karigar[] = known ? held.flatMap(row => (row.with ?? []).map(one => ({ name: one.entity && ctx.entities.includes(one.entity) ? one.name : null, due: one.due }))) : [];
    const free = [here.get(item.product), there].reduce((sum, one) => sum + (one ? one.pieces + one.unsure : 0), 0);
    const all = (units.data as Unit[]).filter(unit => unit.product_id === item.product && !GONE.has(unit.status) && pieceFits(unit.metadata, item, item.options) !== "no").reduce((sum, unit) => sum + Math.max(Number(unit.quantity), 0), 0);
    out.set(item.product, {
      otherShops: there?.pieces ?? 0, otherUnsure: there?.unsure ?? 0,
      kept: all > free, making: known ? pieces : null, karigars, unsaid: Boolean(jobs && Number(jobs.unsaid) > 0),
    });
  }
  return out;
}
