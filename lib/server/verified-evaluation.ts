import { AuthError } from "./auth";
import { captureDB, captureScope } from "./smart-capture";
import type { OperationalActor } from "./operational/authz";
import { evaluationEnabled, type DatasetItem } from "@/lib/vision/evaluation";
import { motifIdentitiesEnabled } from "@/lib/vision/motif-identities";
import { randomUUID } from "node:crypto";
import { assembleVerifiedEvaluation, preparePublication, publicationDocument, type StoredManifest } from "@/lib/vision/verified-evaluation";

export function assertEvaluationEnabled() {
  if (!evaluationEnabled()) throw new AuthError("Visual evaluation is not enabled.", 404);
  if (!motifIdentitiesEnabled()) throw new AuthError("Motif identities are not enabled.", 404);
}

function refused(error: { message?: string } | null, fallback: string) {
  if (!error) return;
  if (/registry_refused|registry_required|snapshot_refused|report_refused|research_refused|holdout_membership_frozen|dataset_leakage|eval_source_/.test(error.message || "")) throw new AuthError("The published evaluation registry does not match this dataset.", 409);
  throw new AuthError(fallback, 503);
}

export async function publishVerifiedManifest(actor: OperationalActor, entityId: string, items: DatasetItem[], gallery: { snapshotId: string; checksum: string }, priorManifestId: string | null, callerRegistry?: unknown) {
  assertEvaluationEnabled();
  if (callerRegistry !== undefined) throw new AuthError("A published split registry cannot be replaced.", 409);
  await captureScope(actor, entityId, "product");
  let prior: StoredManifest | null = null;
  if (priorManifestId) {
    const { data, error } = await captureDB().rpc("load_verified_registry", { p_business: actor.businessId, p_manifest: priorManifestId });
    refused(error, "The published dataset could not be loaded.");
    prior = { id: priorManifestId, businessId: actor.businessId, entityId, checksum: data.checksum, evidenceClass: data.evidenceClass, document: data.document };
  }
  const prepared = preparePublication({ businessId: actor.businessId, entityId, items, gallery, prior });
  const { data, error } = await captureDB().rpc("publish_verified_manifest", {
    p_business: actor.businessId, p_entity: entityId, p_actor: actor.userId, p_role: actor.role, p_prior: priorManifestId, p_document: publicationDocument({ entityId, priorId: prepared.priorId, manifest: prepared.manifest }),
  });
  refused(error, "The evaluation dataset could not be published.");
  return data;
}

export async function evaluateVerifiedManifest(actor: OperationalActor, entityId: string, manifestId: string) {
  assertEvaluationEnabled();
  await captureScope(actor, entityId, "product");
  const loaded = await captureDB().rpc("load_verified_registry", { p_business: actor.businessId, p_manifest: manifestId });
  refused(loaded.error, "The published dataset could not be loaded.");
  const sources = await captureDB().rpc("load_verified_evaluation", { p_business: actor.businessId, p_entity: entityId, p_actor: actor.userId, p_role: actor.role, p_manifest: manifestId });
  refused(sources.error, "A required evaluation source could not be read.");
  if (!sources.data || sources.data.blocker) throw new AuthError(sources.data?.blocker || "A required evaluation source could not be read.", 409);
  const report = assembleVerifiedEvaluation({
    manifest: { id: manifestId, businessId: actor.businessId, entityId, checksum: loaded.data.checksum, evidenceClass: loaded.data.evidenceClass, document: loaded.data.document },
    snapshot: sources.data.snapshot, published: true, evidence: sources.data.evidence, catalogue: sources.data.catalogue, retrievals: sources.data.retrievals,
  });
  const stored = await captureDB().rpc("record_eval_report", { p_id: randomUUID(), p_business: actor.businessId, p_entity: entityId, p_actor: actor.userId, p_role: actor.role, p_manifest: manifestId, p_report: report });
  refused(stored.error, "The evaluation report could not be stored.");
  return { report, stored: stored.data };
}
