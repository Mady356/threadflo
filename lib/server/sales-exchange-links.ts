import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { salesDatabase } from "./sales-database";
import { validSalesExchangeLink } from "../threadflo/sales-exchange-links";
/** Authorise the original requested visit before calling this bounded read. */
export async function salesExchangeLinks(
  actor: OperationalActor,
  source: { id: string; company_entity_id: string; status: string },
  offset = 0,
) {
  if (!Number.isSafeInteger(offset) || offset < 0)
    throw new AuthError("Check the exchange-history page.", 400);
  if (source.status !== "confirmed")
    return { available: false, links: [], next: null };
  const result = await salesDatabase().rpc("sales_v2_exchange_links", {
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_entity: source.company_entity_id,
    p_actor: actor.userId,
    p_visit: source.id,
    p_offset: offset,
  });
  if (result.error) {
    if (/42883|PGRST202/.test(result.error.code || ""))
      return { available: false, links: [], next: null };
    throw new AuthError("Original exchange links could not be verified.", 503);
  }
  const body = result.data;
  if (
    body?.version !== 1 ||
    body.entity !== source.company_entity_id ||
    body.visit !== source.id ||
    !Array.isArray(body.links) ||
    body.links.length > 31 ||
    body.links.some((row: unknown) => !validSalesExchangeLink(row, source.id))
  )
    throw new AuthError(
      "The original exchange documents could not be verified. No linkage or payment is inferred.",
      503,
    );
  return {
    available: true,
    links: body.links.slice(0, 30),
    next: body.links.length > 30 ? offset + 30 : null,
  };
}
