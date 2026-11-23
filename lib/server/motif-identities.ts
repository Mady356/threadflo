import { AuthError } from "./auth";
import { captureDB, captureScope } from "./smart-capture";
import type { OperationalActor } from "./operational/authz";
import { retrieveMotifSnapshot } from "./motif-gallery";
import { motifGalleryEnabled } from "@/lib/vision/motif-gallery";
import { IDENTITY_ACTIONS, motifIdentitiesEnabled, suggestIdentities, type IdentityAction, type IdentityCatalogue } from "@/lib/vision/motif-identities";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_FIELDS = ["identityId", "referenceId", "targetIdentityId", "otherIdentityId", "expectedAssociationId", "splitEventId"] as const;
const TEXT_FIELDS = ["name", "description", "alias", "rationale", "state", "relation"] as const;
const NUMBER_FIELDS = ["expectedRevision", "targetExpectedRevision"] as const;

function enabled() {
  if (!motifIdentitiesEnabled()) throw new AuthError("Motif identities are not enabled.", 404);
}

function fail(error: { message?: string } | null) {
  if (!error) return;
  const message = error.message || "";
  if (/identity_denied/.test(message)) throw new AuthError("Your role cannot make this motif identity decision.", 403);
  if (/identity_not_found/.test(message)) throw new AuthError("This motif identity is outside your branch.", 404);
  if (/evidence_ineligible/.test(message)) throw new AuthError("This crop is not reviewed, shared, and current, so it cannot support an identity.", 409);
  if (/revision_conflict|association_conflict|split_conflict|duplicate key/.test(message)) throw new AuthError("Someone changed this identity after you opened it. Reload and review again.", 409);
  if (/association_contradiction/.test(message)) throw new AuthError("This crop is already accepted under another identity. Remove that association first.", 409);
  if (/reversal_conflict/.test(message)) throw new AuthError("One of these identities changed after the merge or split, so it cannot be reversed automatically. Correct it with a new decision.", 409);
  if (/relation_conflict/.test(message)) throw new AuthError("These identities were confirmed as distinct motifs.", 409);
  if (/identity_state|identity_in_use|alias_exists|relation_exists/.test(message)) throw new AuthError("This identity cannot take that change in its current state.", 409);
  if (/idempotency_conflict/.test(message)) throw new AuthError("This identity request was already saved with different details.", 409);
  if (/rationale_required|identity_input/.test(message)) throw new AuthError("Add the missing details and a reason for this change.", 400);
  throw new AuthError("The identity decision could not be saved.", 503);
}

// Only known fields reach SQL, with UUIDs and revisions checked here so a bad cast never surfaces as a server error.
function decisionInput(body: Record<string, unknown>) {
  const input: Record<string, unknown> = {};
  for (const field of UUID_FIELDS) {
    const value = body[field];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || !UUID.test(value)) throw new AuthError("Invalid motif identity request.", 400);
    input[field] = value;
  }
  for (const field of TEXT_FIELDS) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string" || value.length > 280) throw new AuthError("Invalid motif identity request.", 400);
    input[field] = value;
  }
  for (const field of NUMBER_FIELDS) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (!Number.isInteger(value)) throw new AuthError("Invalid motif identity request.", 400);
    input[field] = value;
  }
  if (body.associationIds !== undefined) {
    if (!Array.isArray(body.associationIds) || !body.associationIds.length || body.associationIds.length > 200 || body.associationIds.some(value => typeof value !== "string" || !UUID.test(value))) throw new AuthError("Invalid motif identity request.", 400);
    input.associationIds = body.associationIds;
  }
  return input;
}

export async function readMotifIdentities(actor: OperationalActor, entityId: string) {
  enabled();
  if (!UUID.test(entityId)) throw new AuthError("Open a branch before reviewing motif identities.", 400);
  await captureScope(actor, entityId, "product");
  const { data, error } = await captureDB().rpc("read_motif_identities", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_entity: entityId });
  fail(error);
  return data as IdentityCatalogue;
}

export async function decideMotifIdentity(actor: OperationalActor, body: Record<string, unknown>) {
  enabled();
  const entityId = String(body.entityId || "");
  const key = String(body.idempotencyKey || "");
  if (!UUID.test(entityId)) throw new AuthError("Open a branch before reviewing motif identities.", 400);
  if (!IDENTITY_ACTIONS.includes(body.action as IdentityAction) || key.length < 8 || key.length > 160) throw new AuthError("Invalid motif identity request.", 400);
  await captureScope(actor, entityId, "product");
  const { data, error } = await captureDB().rpc("decide_motif_identity", {
    p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_entity: entityId, p_key: key, p_action: body.action, p_input: decisionInput(body),
  });
  fail(error);
  return data;
}

// Read-only: goes through the Phase 3B retrieval so its draft-owner and product-target checks apply here too.
export async function suggestMotifIdentities(actor: OperationalActor, entityId: string, referenceId: string) {
  const catalogue = await readMotifIdentities(actor, entityId);
  const reference = catalogue.references.find(item => item.id === referenceId);
  if (!reference) throw new AuthError("This motif reference is outside your branch.", 404);
  if (!motifGalleryEnabled()) return { status: "not_run", reason: "Gallery search is off, so no similar identity can be suggested.", suggestions: [], identityAccepted: false };
  const { data: snapshot, error: snapshotError } = await captureDB().from("vision_motif_gallery_snapshots").select("id").eq("business_id", actor.businessId).eq("document->>entityId", entityId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  fail(snapshotError);
  if (!snapshot) return { status: "not_run", reason: "No gallery snapshot has been published for this branch.", suggestions: [], identityAccepted: false };
  const result = await retrieveMotifSnapshot(actor, { entityId, snapshotId: snapshot.id, sessionId: reference.session_id, observationId: reference.observation_id });
  return { status: result?.status || "not_run", reason: result?.reason || "", snapshotId: snapshot.id, suggestions: suggestIdentities(catalogue, result?.candidates || []), identityAccepted: false };
}
