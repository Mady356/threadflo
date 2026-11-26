import { AuthError } from "./auth";
import { captureDB, captureScope } from "./smart-capture";
import type { OperationalActor } from "./operational/authz";
import { motifIdentitiesEnabled } from "@/lib/vision/motif-identities";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuid(value: unknown) {
  if (typeof value !== "string" || !UUID.test(value)) throw new AuthError("Invalid review request.", 400);
  return value;
}
function text(value: unknown, max = 500) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new AuthError("Add the required review details.", 400);
  return value.trim();
}
function failure(error: { message?: string } | null) {
  if (!error) return;
  const message = error.message || "";
  if (/review_denied|eval_denied|review_adjudicator_conflict/.test(message)) throw new AuthError("Your role cannot make this review decision. Adjudication requires a different authorized reviewer.", 403);
  if (/evidence_ineligible|review_roster_conflict|idempotency_conflict/.test(message)) throw new AuthError("The evidence or reviewer decisions changed. Reload and review again.", 409);
  if (/review_identity_unknown/.test(message)) throw new AuthError("That name does not identify one confirmed motif. Record an uncertain judgment or have the catalogue reviewed separately.", 400);
  if (/review_input|eval_source_input|check constraint/.test(message)) throw new AuthError("Add valid review and source details.", 400);
  if (/eval_source_scope/.test(message)) throw new AuthError("This evidence is outside your branch.", 404);
  throw new AuthError("The review evidence could not be saved.", 503);
}
export function assertIndependentReviewEnabled() {
  if (!motifIdentitiesEnabled()) throw new AuthError("Motif identities are not enabled.", 404);
}
export async function reviewScope(actor: OperationalActor, entity: unknown) {
  assertIndependentReviewEnabled();
  const entityId = uuid(entity);
  await captureScope(actor, entityId, "product");
  return entityId;
}
export async function listBlindedReferences(actor: OperationalActor, entity: unknown) {
  const entityId = await reviewScope(actor, entity);
  const { data, error } = await captureDB().rpc("list_blinded_motif_references", { p_business: actor.businessId, p_entity: entityId, p_actor: actor.userId, p_role: actor.role });
  failure(error); return data;
}
export async function readIndependentReview(actor: OperationalActor, entity: unknown, reference: unknown) {
  const entityId = await reviewScope(actor, entity);
  const { data, error } = await captureDB().rpc("read_motif_review_for_reviewer", { p_business: actor.businessId, p_entity: entityId, p_actor: actor.userId, p_role: actor.role, p_reference: uuid(reference) });
  failure(error); return data;
}
export async function independentReviewAction(actor: OperationalActor, body: Record<string, unknown>) {
  const entityId = await reviewScope(actor, body.entityId);
  const args = { p_business: actor.businessId, p_entity: entityId, p_actor: actor.userId, p_role: actor.role };
  // No caller independence, visibility, reviewer, timestamps, revisions or identity IDs reach the evidence functions.
  if (body.action === "begin") {
    const { data, error } = await captureDB().rpc("begin_blinded_motif_review", { ...args, p_reference: uuid(body.referenceId), p_key: text(body.idempotencyKey, 160) });
    failure(error); return data;
  }
  if (body.action === "decide") {
    if (!["identity", "novel", "cannot_assess", "uncertain"].includes(String(body.decision))) throw new AuthError("Choose a review decision.", 400);
    const { data, error } = await captureDB().rpc("decide_blinded_motif_review", { ...args, p_session: uuid(body.sessionId), p_input: { decision: body.decision, description: text(body.description), identityName: body.decision === "identity" ? text(body.identityName, 80) : "" } });
    failure(error); return data;
  }
  if (body.action === "adjudicate") {
    if (!Array.isArray(body.decisionIds) || !body.decisionIds.length || body.decisionIds.length > 1000) throw new AuthError("Reload the review disagreement.", 400);
    const { data, error } = await captureDB().rpc("adjudicate_motif_review", { ...args, p_reference: uuid(body.referenceId), p_selected: uuid(body.selectedDecisionId), p_expected: body.decisionIds.map(uuid), p_reason: text(body.rationale), p_key: text(body.idempotencyKey, 160) });
    failure(error); return data;
  }
  throw new AuthError("Invalid review action.", 400);
}
