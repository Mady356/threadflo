/**
 * What the switched-on agents of one business need from Shopify beyond its orders, products and stock.
 * While nothing is released for the business this asks the database nothing and answers "nothing", so the reading stays as it was.
 */
import type { OperationalActor } from "@/lib/server/operational/authz";
import { releasedAgents } from "@/lib/connection-agents/release";
import type { Extra } from "@/lib/integrations/shopify/commerce-extras";
import { agentStates } from "./state";

/** Shopify's name for the permission to read returns. Threadflo does not ask for it yet. */
export const RETURNS_PERMISSION = "read_returns";
const OURS = ["custom-orders", "not-on-website", "listing-check", "return-reasons"];
export type Wanted = { orders: Set<Extra>; listings: boolean; /** Where each product's page is. */ pages: boolean; /** Custom orders is not even released here any more, so what it kept can go. */ customGone: boolean };

export async function wantedFromShopify(business: string, scopes: string[]): Promise<Wanted> {
  const released = releasedAgents(business), orders = new Set<Extra>(), customGone = !released.has("custom-orders");
  if (!released.size) return { orders, listings: false, pages: false, customGone };
  // The timer has no person behind it. What is on is asked as the owner would see it, and only the keys are used.
  const { states } = await agentStates({ businessId: business, role: "owner" } as OperationalActor);
  const on = states.filter(state => state.on), has = (key: string) => on.some(state => state.info.key === key);
  // Delhivery cannot list a shop's parcels. A sent order is where Threadflo learns their numbers.
  if (on.some(state => OURS.includes(state.info.key) || state.info.homes.includes("delhivery"))) orders.add("tracking");
  if (has("custom-orders")) orders.add("custom");
  if (has("return-reasons") && scopes.includes(RETURNS_PERMISSION)) orders.add("returns");
  return { orders, listings: has("listing-check"), pages: has("adverts-sold-out") || has("listing-check"), customGone };
}
