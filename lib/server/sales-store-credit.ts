import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { salesDatabase } from "./sales-database";
import { readStoreCreditHistory } from "../threadflo/sales-store-credit";

/** The scoped INVOKER read is the authority. No historical document backfill,
 * fresh cash, or stock writes occur while opening this account. */
export async function salesStoreCreditHistory(
  actor: OperationalActor,
  entity: string,
  customer: string,
  visit: string | null,
  offset = 0,
) {
  const result = await salesDatabase().rpc("sales_v2_store_credit_history", {
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_entity: entity,
    p_actor: actor.userId,
    p_customer: customer,
    p_visit: visit,
    p_offset: offset,
  });
  if (result.error || result.data?.version !== 1) {
    const code = result.error?.code;
    throw new AuthError(
      code === "P0002"
        ? "The original customer credit account is not available in this store."
        : code === "42501"
          ? "This customer credit account is not authorised."
          : "Store credit document history is unavailable. No credit or document number has been inferred.",
      code === "P0002" ? 404 : code === "42501" ? 403 : 503,
    );
  }
  const raw = result.data;
  if (!Array.isArray(raw.documents) || !Array.isArray(raw.allocations))
    throw new AuthError(
      "Original store credit history could not be verified.",
      503,
    );
  try {
    return readStoreCreditHistory(
      {
        ...raw,
        documentVersion: 1,
        documents: raw.documents.slice(0, 30),
        allocations: raw.allocations.slice(0, 30),
        next:
          raw.documents.length > 30 || raw.allocations.length > 30
            ? offset + 30
            : null,
      },
      { entity, customer, visit },
      offset,
    );
  } catch {
    throw new AuthError(
      "Original store credit history could not be verified. Nothing has changed.",
      503,
    );
  }
}
