import { AuthError } from "./auth";
import { captureDB, captureScope } from "./smart-capture";
import type { OperationalActor } from "./operational/authz";
import { evaluationEnabled, type DatasetItem } from "@/lib/vision/evaluation";
import { motifIdentitiesEnabled } from "@/lib/vision/motif-identities";
import { preparePublication, publicationDocument, type StoredManifest } from "@/lib/vision/verified-evaluation";

export function assertEvaluationEnabled() {
  if (!evaluationEnabled()) throw new AuthError("Visual evaluation is not enabled.", 404);
  if (!motifIdentitiesEnabled()) throw new AuthError("Motif identities are not enabled.", 404);
}

function refused(error: { message?: string } | null, fallback: string) {
  if (!error) return;
  if (/registry_refused|registry_required|snapshot_refused/.test(error.message || "")) throw new AuthError("The published evaluation registry does not match this dataset.", 409);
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
