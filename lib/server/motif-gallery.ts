import { randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import { captureDB, captureScope, captureTarget } from "./smart-capture";
import type { OperationalActor } from "./operational/authz";
import { motifGalleryEnabled } from "@/lib/vision/motif-gallery";

function enabled() {
  if (!motifGalleryEnabled()) throw new AuthError("Motif reference review is not enabled.", 404);
}

function fail(error: { message?: string } | null) {
  const message = error?.message || "";
  if (!error) return;
  if (/reference_denied|review_denied|snapshot_denied/.test(message)) throw new AuthError("This motif reference is outside your branch.", 403);
  if (/reference_source|sources_changed|model_rejected|session_not_found/.test(message)) throw new AuthError("This motif evidence does not match the saved photograph.", 409);
  if (/idempotency_conflict/.test(message)) throw new AuthError("This motif request was already saved with different evidence.", 409);
  throw new AuthError("The motif gallery could not be saved.", 503);
}

export async function listMotifGallery(actor: OperationalActor, entityId: string) {
  enabled();
  if (!entityId) throw new AuthError("Open a branch before reviewing motif crops.", 400);
  await captureScope(actor, entityId, "product");
  const { data, error } = await captureDB().rpc("list_motif_gallery", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_entity: entityId });
  fail(error);
  return data;
}

export async function saveMotifReference(actor: OperationalActor, body: { sessionId: string; observationId: string; idempotencyKey: string; description?: string }) {
  enabled();
  const { data: session, error: sessionError } = await captureDB().from("vision_capture_sessions").select("id,entity_id,target_type,target_id,line_id").eq("id", body.sessionId).eq("business_id", actor.businessId).maybeSingle();
  fail(sessionError);
  if (!session) throw new AuthError("This motif evidence does not match the saved photograph.", 409);
  await captureTarget(actor, { entity: session.entity_id, mode: "product", targetType: session.target_type, targetId: session.target_id, lineId: session.line_id || undefined });
  const { data, error } = await captureDB().rpc("save_motif_reference", {
    p_id: randomUUID(), p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: body.sessionId, p_key: body.idempotencyKey, p_observation: body.observationId, p_description: body.description || null,
  });
  fail(error);
  return data;
}

export async function reviewMotif(actor: OperationalActor, body: { referenceId: string; kind: string; decision: string; otherReferenceId?: string; groupId?: string }) {
  enabled();
  const { data: reference, error: referenceError } = await captureDB().from("vision_motif_references").select("id,entity_id").eq("id", body.referenceId).eq("business_id", actor.businessId).maybeSingle();
  fail(referenceError);
  if (!reference) throw new AuthError("This motif reference is outside your branch.", 403);
  await captureScope(actor, reference.entity_id, "product");
  const { data, error } = await captureDB().rpc("append_motif_review", {
    p_id: randomUUID(), p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_reference: body.referenceId, p_kind: body.kind, p_decision: body.decision, p_other: body.otherReferenceId || null, p_group: body.groupId || null,
  });
  fail(error);
  return data;
}

/** Integration audit P1-4: a reviewer withdraws a crop. 109's trigger closes its identity associations; a promotion from it reads needs_review. */
export async function revokeMotifReference(actor: OperationalActor, body: { referenceId: string }) {
  enabled();
  const { data: reference, error: referenceError } = await captureDB().from("vision_motif_references").select("id,entity_id").eq("id", body.referenceId).eq("business_id", actor.businessId).maybeSingle();
  fail(referenceError);
  if (!reference) throw new AuthError("This motif reference is outside your branch.", 403);
  await captureScope(actor, reference.entity_id, "product");
  const { data, error } = await captureDB().rpc("revoke_motif_reference", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_reference: body.referenceId });
  fail(error);
  return data;
}

export async function publishMotifSnapshot(actor: OperationalActor, entityId: string) {
  enabled();
  await captureScope(actor, entityId, "product");
  const { data, error } = await captureDB().rpc("publish_motif_gallery_snapshot", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_entity: entityId });
  fail(error);
  return data;
}

export async function retrieveMotifSnapshot(actor: OperationalActor, body: { entityId: string; snapshotId: string; sessionId: string; observationId: string }) {
  enabled();
  const { data: session, error: sessionError } = await captureDB().from("vision_capture_sessions").select("id,user_id,entity_id,target_type,target_id,line_id").eq("id", body.sessionId).eq("business_id", actor.businessId).maybeSingle();
  fail(sessionError);
  if (!session || session.entity_id !== body.entityId || (session.target_type === "draft" && session.user_id !== actor.userId)) throw new AuthError("This motif evidence does not match the saved photograph.", 409);
  if (session.target_type === "product") await captureTarget(actor, { entity: session.entity_id, mode: "product", targetType: "product", targetId: session.target_id, lineId: session.line_id || undefined });
  else await captureScope(actor, body.entityId, "product");
  const { data, error } = await captureDB().rpc("retrieve_motif_snapshot", {
    p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_entity: body.entityId, p_snapshot: body.snapshotId, p_session: body.sessionId, p_observation: body.observationId,
  });
  fail(error);
  return data;
}
