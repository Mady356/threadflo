import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
/** A blank external reference must not reach an older authoritative hook.
 * It is distinct from the immutable operation identity and sent attestation. */
export async function requireOptionalRefundReference(
  rpc: () => PromiseLike<{ data: unknown; error: unknown }>,
) {
  const result = await rpc();
  if (result.error || result.data !== 1)
    throw new AuthError(
      "Refunds without an external reference need the reviewed database update. The original request is retained; nothing new was submitted.",
      503,
    );
}
/** Do not send versioned returns to a pre-103 RPC: it would ignore the flag
 * and falsely record an inline paid refund. No fallback to legacy posting. */
export async function requireDeferredRefundLedger(
  rpc: (
    parameters: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: unknown }>,
  actor: OperationalActor,
  visit: { id: string; company_entity_id: string },
) {
  const result = await rpc({
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_entity: visit.company_entity_id,
    p_actor: actor.userId,
    p_visit: visit.id,
    p_offset: 0,
  });
  if (
    result.error ||
    !result.data ||
    (result.data as { ledgerVersion?: unknown }).ledgerVersion !== 1
  )
    throw new AuthError(
      "Deferred refund recording is unavailable. Apply migration 103 before confirming this return; no return or payment was recorded.",
      503,
    );
}
