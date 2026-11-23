import { createHash } from "node:crypto";
import { BASELINE_PIN, EMPIRICAL_GAP, EVAL_SCHEMA, VERIFICATION_SCHEMA, adaptPhase4Association, compareModels, datasetManifest, evaluateRetrieval, labelsFromAssociations, promotionGate, type DatasetItem, type EvalQuery, type EvidenceClass, type ModelCard, type SplitRegistry } from "./evaluation";

export const REPORT_SCHEMA = "threadflo.eval-report.v1";
export const REGISTRY_SCHEMA = "threadflo.eval-registry.v1";

export type StoredManifest = {
  id: string;
  businessId: string;
  entityId: string;
  checksum: string;
  evidenceClass: EvidenceClass;
  document: {
    registry?: { version?: number; families?: Record<string, string> };
    registryChecksum?: string;
    gallerySnapshotId?: string;
    galleryChecksum?: string;
    entityId?: string;
    items?: DatasetItem[];
  };
};

export type StoredIdentity = { id: string; businessId: string; entityId: string; status: string; canonicalId: string | null; confirmedBy: string | null };
export type StoredAssociation = {
  businessId: string; entityId: string; identityId: string; referenceId: string; state: string;
  supersededAt: string | null; referenceRevision: number; vectorSha256: string; decidedBy: string | null; evidenceEligible: boolean;
};
export type StoredReference = {
  id: string; businessId: string; entityId: string; removedAt: string | null; revision: number; vectorSha256: string;
  sessionAbandoned: boolean; linkActive: boolean; photoCurrent: boolean; regionCurrent: boolean; source: string;
  checkpointVerified: boolean; checkpointSha256: string | null;
};
export type StoredReview = { labelIndependence: "independent" | "model-influenced" | "unrecorded"; acceptedSuggestion: boolean };
export type RankedReference = { referenceId: string; cosine: number };

export function registryCanonical(registry: SplitRegistry) {
  const body = Object.keys(registry.families).sort().map(family => `${family}:${registry.families[family]}`).join(",");
  return `${REGISTRY_SCHEMA}|${registry.version}|${body}`;
}

export function registryChecksum(registry: SplitRegistry) {
  return createHash("sha256").update(registryCanonical(registry)).digest("hex");
}

export function requireStoredRegistry(document: StoredManifest["document"]): SplitRegistry {
  const registry = document.registry;
  if (!registry || registry.version !== 1 || !registry.families || Array.isArray(registry.families)) throw new Error("registry_refused");
  const families: SplitRegistry["families"] = {};
  for (const [family, split] of Object.entries(registry.families)) {
    if (split !== "development" && split !== "validation" && split !== "holdout") throw new Error("registry_refused");
    if (!family) throw new Error("registry_refused");
    families[family] = split;
  }
  const parsed: SplitRegistry = { version: 1, families };
  if (document.registryChecksum !== registryChecksum(parsed)) throw new Error("registry_refused");
  return parsed;
}

/** The registry argument is the row loaded from storage. A caller-supplied registry is refused even when its shape is valid. */
export function preparePublication(input: {
  businessId: string;
  entityId: string;
  items: DatasetItem[];
  gallery: { snapshotId: string; checksum: string };
  prior: StoredManifest | null;
  callerRegistry?: unknown;
}) {
  if (input.callerRegistry !== undefined) throw new Error("registry_refused");
  if (!input.prior) {
    const manifest = datasetManifest(input.businessId, input.items, input.gallery);
    return { manifest, registry: manifest.registry, priorId: null as string | null };
  }
  if (input.prior.businessId !== input.businessId || input.prior.entityId !== input.entityId) throw new Error("registry_refused");
  const published = requireStoredRegistry(input.prior.document);
  const manifest = datasetManifest(input.businessId, input.items, input.gallery, published);
  for (const [family, split] of Object.entries(published.families)) {
    const next = manifest.registry.families[family];
    if (split === "holdout" && next !== "holdout") throw new Error("registry_refused");
    if (split !== "holdout" && next && next !== split) throw new Error("registry_refused");
  }
  return { manifest, registry: manifest.registry, priorId: input.prior.id };
}

export function publicationDocument(input: { entityId: string; priorId: string | null; manifest: ReturnType<typeof datasetManifest> }) {
  return {
    schema: EVAL_SCHEMA, entityId: input.entityId, gallerySnapshotId: input.manifest.gallerySnapshotId, galleryChecksum: input.manifest.galleryChecksum,
    threshold: input.manifest.threshold, priorManifestId: input.priorId, registry: input.manifest.registry, registryChecksum: registryChecksum(input.manifest.registry), items: input.manifest.items,
  };
}

function canonicalIdentity(identities: StoredIdentity[], id: string, businessId: string, entityId: string) {
  const seen: string[] = [];
  let cursor = identities.find(identity => identity.id === id && identity.businessId === businessId && identity.entityId === entityId);
  while (cursor && !seen.includes(cursor.id)) {
    seen.push(cursor.id);
    if (!cursor.canonicalId) return cursor.status === "confirmed" ? cursor : null;
    cursor = identities.find(identity => identity.id === cursor?.canonicalId && identity.businessId === businessId && identity.entityId === entityId);
  }
  return null;
}

function blankItem(referenceId: string, revision: number | null, vectorSha256: string | null): DatasetItem {
  return { id: referenceId, sourceAssetId: referenceId, observationId: referenceId, designFamilyId: "unassigned", referenceId, referenceRevision: revision, vectorSha256, labelSource: null, labelRevision: revision, evidenceClass: "declared", humanReviewed: true, condition: "colour", expectedId: "caller-supplied", novel: false, cannotAssess: false };
}

export function verifyStoredLabel(input: {
  businessId: string; entityId: string; reference: StoredReference | null; identities: StoredIdentity[]; associations: StoredAssociation[]; review: StoredReview | null;
  item: { referenceRevision: number | null; vectorSha256: string | null };
}) {
  const reasons: string[] = [];
  const reference = input.reference;
  if (!reference || reference.businessId !== input.businessId || reference.entityId !== input.entityId) reasons.push("source_scope");
  if (!reference || reference.removedAt || reference.sessionAbandoned || !reference.linkActive || !reference.photoCurrent || !reference.regionCurrent) reasons.push("source_stale");
  const current = input.associations.filter(row => reference && row.referenceId === reference.id && !row.supersededAt && row.businessId === input.businessId && row.entityId === input.entityId);
  const accepted = current.filter(row => row.state === "accepted");
  if (accepted.length !== 1) reasons.push(accepted.length > 1 ? "contradictory_label" : "label_missing");
  const link = accepted[0];
  const identity = link ? canonicalIdentity(input.identities, link.identityId, input.businessId, input.entityId) : null;
  if (link && !identity) reasons.push("identity_unconfirmed");
  if (link && reference && (link.referenceRevision !== reference.revision || link.vectorSha256 !== reference.vectorSha256 || !link.evidenceEligible)) reasons.push("evidence_ineligible");
  const adapted = link && identity && !reasons.length ? adaptPhase4Association({
    identityId: identity.id, identityStatus: "confirmed", referenceId: link.referenceId, associationState: "accepted", supersededAt: null,
    referenceRevision: link.referenceRevision, vectorSha256: link.vectorSha256, evidenceEligible: true, confirmedBy: link.decidedBy,
  }) : null;
  const labeled = adapted ? labelsFromAssociations([blankItem(adapted.referenceId, input.item.referenceRevision, input.item.vectorSha256)], [adapted])[0] : null;
  const expectedId = labeled?.expectedId ?? null;
  const independent = input.review?.labelIndependence === "independent" && input.review.acceptedSuggestion !== true;
  return { schema: VERIFICATION_SCHEMA, eligible: Boolean(expectedId), empiricalEligible: Boolean(expectedId) && independent, expectedId, labelSource: expectedId ? labeled?.labelSource ?? null : null, canonicalIdentityId: expectedId, reasons: expectedId && !independent ? [...reasons, "review_not_independent"] : reasons };
}

export function mapRankedReferences(candidates: RankedReference[], links: { referenceId: string; canonicalIdentityId: string; eligible: boolean; businessId: string; entityId: string }[], businessId: string, entityId: string) {
  const seen = new Set<string>();
  const rankedIdentityIds: string[] = [];
  const unmapped: RankedReference[] = [];
  const collapsed: RankedReference[] = [];
  for (const candidate of candidates) {
    const link = links.find(row => row.referenceId === candidate.referenceId && row.eligible && row.businessId === businessId && row.entityId === entityId);
    if (!link) { unmapped.push(candidate); continue; }
    if (seen.has(link.canonicalIdentityId)) { collapsed.push(candidate); continue; }
    seen.add(link.canonicalIdentityId);
    rankedIdentityIds.push(link.canonicalIdentityId);
  }
  return { rankedIdentityIds, unmapped, collapsed, abstained: candidates.length === 0 };
}

export function attestWorkerExecution(job: { id: string; businessId: string; output: { status?: string; checkpointVerified?: boolean; checkpointSha256?: string; latencyMs?: number } | null } | null, reference: Pick<StoredReference, "businessId" | "source" | "checkpointVerified" | "checkpointSha256">) {
  const hash = job?.output?.checkpointSha256;
  const verified = Boolean(job && job.businessId === reference.businessId && reference.source === "dinov2-worker" && reference.checkpointVerified && job.output?.status === "extracted" && job.output.checkpointVerified === true && hash === BASELINE_PIN.checkpointSha256 && reference.checkpointSha256 === hash);
  if (!verified) return { available: false, checkpointAttestation: "unavailable" as const, latency: "unavailable" as const, reason: "checkpoint_unverified" };
  // The feature job records the checkpoint digest. It does not record a model-only latency, so queue timestamps are not used.
  return { available: true, executionId: job?.id, checkpointSha256: hash, checkpointAttestation: "worker-execution" as const, latency: "unavailable" as const, reason: "worker_latency_not_recorded" };
}

export function runVerifiedEvaluation(input: {
  manifest: StoredManifest;
  snapshot: { id: string; checksum: string; modelId: string; modelVersion: string; preprocessing: string; recipe: string; dimension: number };
  queries: { id: string; split: EvalQuery["split"]; familyId: string; condition: EvalQuery["condition"]; novel: boolean; cannotAssess: boolean; expectedId: string | null; candidates: RankedReference[]; latencyMs: number | null; latencySource: "worker" | "fixture" | "unavailable" }[];
  links: { referenceId: string; canonicalIdentityId: string; eligible: boolean; businessId: string; entityId: string }[];
  execution: ReturnType<typeof attestWorkerExecution>;
}) {
  const registry = requireStoredRegistry(input.manifest.document);
  const snapshot = input.snapshot;
  if (snapshot.id !== input.manifest.document.gallerySnapshotId || snapshot.checksum !== input.manifest.document.galleryChecksum) throw new Error("snapshot_refused");
  if (snapshot.modelId !== BASELINE_PIN.modelId || snapshot.modelVersion !== BASELINE_PIN.modelVersion || snapshot.preprocessing !== BASELINE_PIN.preprocessing || snapshot.recipe !== BASELINE_PIN.recipe || snapshot.dimension !== BASELINE_PIN.dimension) throw new Error("snapshot_refused");
  const exclusions: { id: string; reason: string }[] = [];
  const scored: EvalQuery[] = [];
  for (const query of input.queries) {
    if (query.cannotAssess) { exclusions.push({ id: query.id, reason: "cannot_assess" }); continue; }
    const mapped = mapRankedReferences(query.candidates, input.links, input.manifest.businessId, input.manifest.entityId);
    if (!mapped.abstained && mapped.rankedIdentityIds.length === 0) { exclusions.push({ id: query.id, reason: "unmapped_candidates" }); continue; }
    if (!query.expectedId) { exclusions.push({ id: query.id, reason: "label_unavailable" }); continue; }
    const workerUnmeasured = query.latencySource !== "fixture" || query.latencyMs === null;
    scored.push({
      id: query.id, split: query.split, familyId: query.familyId, condition: query.condition, expectedId: query.expectedId, expectedIdSpace: "motif-identity",
      novel: query.novel, cannotAssess: false, rankedIds: mapped.rankedIdentityIds, rankedIdSpace: "motif-identity",
      latencyMs: workerUnmeasured ? 0 : query.latencyMs ?? 0, latencySource: workerUnmeasured ? "worker" : "fixture",
    });
  }
  const metrics = evaluateRetrieval(scored, input.manifest.evidenceClass);
  if (input.execution.latency === "unavailable") {
    metrics.holdout.latencyMs.workerP95 = null;
    metrics.development.latencyMs.workerP95 = null;
    metrics.validation.latencyMs.workerP95 = null;
  }
  const card = (role: ModelCard["role"]): ModelCard => ({ id: role, role, modelId: BASELINE_PIN.modelId, modelVersion: BASELINE_PIN.modelVersion, checkpointSha256: "checkpointSha256" in input.execution ? input.execution.checkpointSha256 ?? null : null, checkpointVerified: false, checkpointAttestation: "unverified", preprocessing: BASELINE_PIN.preprocessing, recipe: BASELINE_PIN.recipe, dimension: BASELINE_PIN.dimension, datasetChecksum: input.manifest.checksum, gallerySnapshotId: snapshot.id, galleryChecksum: snapshot.checksum, threshold: null });
  const approval = promotionGate({ evidenceClass: input.manifest.evidenceClass, holdoutAnswered: metrics.holdout.assessableCoverage.assessable, holdoutFamilies: metrics.holdout.families, comparison: compareModels(card("baseline"), card("candidate")), approval: null, rollbackCompatible: false });
  return {
    schema: REPORT_SCHEMA, engineeringOnly: true as const, empiricalTesting: "NOT_RUN" as const,
    sareeAccuracy: EMPIRICAL_GAP, researchApproval: { decision: approval.decision, reasons: approval.reasons, activatesProduction: false, attributesAccepted: false, motifIdentityAccepted: false },
    dataset: { id: input.manifest.id, checksum: input.manifest.checksum, evidenceClass: input.manifest.evidenceClass },
    gallerySnapshot: { id: snapshot.id, checksum: snapshot.checksum }, model: BASELINE_PIN, registry, registryChecksum: registryChecksum(registry),
    execution: input.execution, exclusions, metrics, rankedIdSpace: "motif-identity" as const,
    summary: `Engineering fixture only. ${metrics.holdout.recallAt1.hit} of ${metrics.holdout.recallAt1.total} scored holdout queries placed the confirmed identity first. ${exclusions.length} queries were excluded. Research approval is refused. Real-saree accuracy is not evaluated.`,
  };
}
