import { createHash } from "node:crypto";
import { independentlyReviewed, type IndependentReviewProvenance } from "./independent-review";
import { BASELINE_PIN, EMPIRICAL_GAP, EVAL_SCHEMA, VERIFICATION_SCHEMA, adaptPhase4Association, compareModels, datasetManifest, evaluateRetrieval, labelsFromAssociations, manifestCanonical, promotionGate, type AssignedItem, type DatasetItem, type EvalQuery, type EvidenceClass, type ModelCard, type SplitRegistry } from "./evaluation";
import { verifiedModelExecution, type ModelExecution } from "./worker-execution";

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
    datasetProtocol?: string;
    items?: AssignedItem[];
  };
};

export type StoredIdentity = { id: string; businessId: string; entityId: string; status: string; canonicalId: string | null; confirmedBy: string | null };
export type StoredAssociation = {
  businessId: string; entityId: string; identityId: string; referenceId: string; state: string;
  supersededAt: string | null; referenceRevision: number; vectorSha256: string; decidedBy: string | null; evidenceEligible: boolean;
};
export type StoredReference = {
  id: string; businessId: string; entityId: string; assetId?: string; observationId?: string; originalSha256?: string;
  removedAt: string | null; revision: number; vectorSha256: string;
  sessionAbandoned: boolean; linkActive: boolean; photoCurrent: boolean; regionCurrent: boolean; source: string;
  checkpointVerified: boolean; checkpointSha256: string | null;
};
export type StoredReview = { labelIndependence: "independent" | "model-influenced" | "unrecorded"; acceptedSuggestion: boolean } & Partial<IndependentReviewProvenance>;
export type RankedReference = { referenceId: string; cosine: number };
export type StoredRetrieval = { itemId: string; status?: "not_run" | "no_reliable_match" | "candidates"; reason?: string | null; candidates: RankedReference[]; identityAccepted?: boolean; scoreInterpretation?: string };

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
  for (const priorItem of input.prior.document.items || []) {
    if (priorItem.split !== "holdout") continue;
    const next = input.items.find(item => item.id === priorItem.id);
    if (!next || next.sourceAssetId !== priorItem.sourceAssetId || next.observationId !== priorItem.observationId || next.designFamilyId !== priorItem.designFamilyId || next.referenceId !== priorItem.referenceId || next.referenceRevision !== priorItem.referenceRevision || next.vectorSha256 !== priorItem.vectorSha256 || next.expectedId !== priorItem.expectedId || next.novel !== priorItem.novel) throw new Error("holdout_membership_frozen");
  }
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
  item: { referenceRevision: number | null; vectorSha256: string | null; sourceAssetId?: string };
}) {
  const reasons: string[] = [];
  if (input.review?.sourceAuthorizationEligible === false) reasons.push(input.review.sourceAuthorizationReason || "source_unauthorized");
  const reference = input.reference;
  if (!reference || reference.businessId !== input.businessId || reference.entityId !== input.entityId) reasons.push("source_scope");
  if (reference?.assetId && input.item.sourceAssetId && reference.assetId !== input.item.sourceAssetId) reasons.push("photograph_mismatch");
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
  const independent = independentlyReviewed(input.review, reference, expectedId);
  const sourceValid = Boolean(reference && !reasons.some(reason => reason === "source_scope" || reason === "source_stale" || reason === "photograph_mismatch" || reason.startsWith("authorization_") || reason === "source_unauthorized"));
  const novelVerified = sourceValid && accepted.length === 0 && independentlyReviewed(input.review, reference, null, true);
  return { schema: VERIFICATION_SCHEMA, eligible: Boolean(expectedId) || novelVerified, empiricalEligible: (Boolean(expectedId) && independent) || novelVerified, novelVerified, expectedId, labelSource: expectedId ? labeled?.labelSource ?? null : null, canonicalIdentityId: expectedId, reasons: novelVerified ? [] : expectedId && !independent ? [...reasons, input.review?.reason || "review_not_independent"] : reasons };
}

export function mapRankedReferences(candidates: RankedReference[], links: { referenceId: string; canonicalIdentityId: string; eligible: boolean; businessId: string; entityId: string }[], businessId: string, entityId: string) {
  const seen = new Set<string>();
  const rankedIdentityIds: string[] = [];
  const rankedEvidenceIds: string[] = [];
  const unmapped: RankedReference[] = [];
  const collapsed: RankedReference[] = [];
  for (const candidate of candidates) {
    const link = links.find(row => row.referenceId === candidate.referenceId && row.eligible && row.businessId === businessId && row.entityId === entityId);
    if (!link) { unmapped.push(candidate); rankedEvidenceIds.push(`unresolved-reference:${candidate.referenceId}`); continue; }
    if (seen.has(link.canonicalIdentityId)) { collapsed.push(candidate); continue; }
    seen.add(link.canonicalIdentityId);
    rankedIdentityIds.push(link.canonicalIdentityId);
    rankedEvidenceIds.push(link.canonicalIdentityId);
  }
  return { rankedIdentityIds, rankedEvidenceIds, unmapped, collapsed, abstained: candidates.length === 0 };
}

export type StoredWorkerJob = {
  id: string; businessId: string; observationId?: string; revision?: number; assetSha256?: string; vectorSha256?: string;
  attempt?: number; status?: string; modelExecutionEvidence?: ModelExecution | null;
  output: { status?: string; checkpointVerified?: boolean; checkpointSha256?: string; latencyMs?: number; modelExecution?: ModelExecution | null } | null;
};

export function attestWorkerExecution(job: StoredWorkerJob | null, reference: Pick<StoredReference, "businessId" | "source" | "checkpointVerified" | "checkpointSha256" | "observationId" | "revision" | "originalSha256" | "vectorSha256">) {
  const linked = Boolean(job && reference.observationId && reference.originalSha256 && job.observationId === reference.observationId && job.revision === reference.revision && job.assetSha256 === reference.originalSha256 && job.vectorSha256 === reference.vectorSha256 && job.businessId === reference.businessId);
  if (!linked) return { available: false, checkpointAttestation: "unavailable" as const, latency: "unavailable" as const, reason: "lineage_unavailable" };
  const hash = job?.output?.checkpointSha256;
  const failed = job?.status === "failed" || job?.output?.modelExecution?.status === "failed";
  const verified = Boolean(!failed && reference.source === "dinov2-worker" && reference.checkpointVerified && job?.output?.status === "extracted" && job.output.checkpointVerified === true && hash === BASELINE_PIN.checkpointSha256 && reference.checkpointSha256 === hash);
  if (!verified) return { available: false, checkpointAttestation: "unavailable" as const, latency: "unavailable" as const, reason: failed ? "worker_execution_failed" : "checkpoint_unverified" };
  const measurement = verifiedModelExecution(job?.output?.modelExecution, { id: job!.id, attempt: job?.attempt });
  const persisted = verifiedModelExecution(job?.modelExecutionEvidence, { id: job!.id, attempt: job?.attempt });
  const sameMeasurement = measurement && persisted && Object.keys(measurement).every(key => JSON.stringify(measurement[key as keyof ModelExecution]) === JSON.stringify(persisted[key as keyof ModelExecution]));
  // Legacy latencyMs and queue timestamps never enter a model-only timing metric.
  if (!sameMeasurement) return { available: true, executionId: job!.id, checkpointSha256: hash, checkpointAttestation: "worker-execution" as const, latency: "unavailable" as const, reason: "worker_latency_not_recorded" };
  return { available: true, executionId: job!.id, checkpointSha256: hash, checkpointAttestation: "worker-execution" as const, latency: "measured" as const, modelExecution: measurement, modelOnlyElapsedMs: measurement.elapsedMs!, reason: null };
}

function sameId(left: string | null | undefined, right: string | null | undefined) {
  return (left || null) === (right || null);
}

export function runVerifiedEvaluation(input: {
  manifest: StoredManifest;
  snapshot: { id: string; checksum: string; businessId: string; entityId: string; modelId: string; modelVersion: string; preprocessing: string; recipe: string; dimension: number };
  retrievals: StoredRetrieval[];
  labels: { itemId: string; verdict: ReturnType<typeof verifyStoredLabel> }[];
  links: { referenceId: string; canonicalIdentityId: string; eligible: boolean; businessId: string; entityId: string }[];
  execution: ReturnType<typeof attestWorkerExecution>;
  itemExecutions?: { itemId: string; execution: ReturnType<typeof attestWorkerExecution> }[];
}) {
  const registry = requireStoredRegistry(input.manifest.document);
  const items = input.manifest.document.items;
  if (!items?.length) throw new Error("roster_refused");
  const canonical = manifestCanonical({ evidenceClass: input.manifest.evidenceClass, gallerySnapshotId: input.manifest.document.gallerySnapshotId || "", galleryChecksum: input.manifest.document.galleryChecksum || "", threshold: null, items });
  if (createHash("sha256").update(canonical).digest("hex") !== input.manifest.checksum) throw new Error("roster_refused");
  if (new Set(items.map(item => item.id)).size !== items.length) throw new Error("roster_refused");
  if (new Set(input.retrievals.map(row => row.itemId)).size !== input.retrievals.length || input.retrievals.some(row => !items.some(item => item.id === row.itemId))) throw new Error("roster_refused");
  if (new Set(input.labels.map(row => row.itemId)).size !== input.labels.length || input.labels.some(row => !items.some(item => item.id === row.itemId))) throw new Error("roster_refused");
  const snapshot = input.snapshot;
  if (snapshot.businessId !== input.manifest.businessId || snapshot.entityId !== input.manifest.entityId || snapshot.id !== input.manifest.document.gallerySnapshotId || snapshot.checksum !== input.manifest.document.galleryChecksum) throw new Error("snapshot_refused");
  if (snapshot.modelId !== BASELINE_PIN.modelId || snapshot.modelVersion !== BASELINE_PIN.modelVersion || snapshot.preprocessing !== BASELINE_PIN.preprocessing || snapshot.recipe !== BASELINE_PIN.recipe || snapshot.dimension !== BASELINE_PIN.dimension) throw new Error("snapshot_refused");
  const exclusions: { id: string; reason: string; detail?: string | null }[] = [];
  const unresolved: { id: string; referenceIds: string[] }[] = [];
  const scored: EvalQuery[] = [];
  for (const item of items) {
    if (item.split === "excluded") { exclusions.push({ id: item.id, reason: "split_excluded" }); continue; }
    if (item.cannotAssess) { exclusions.push({ id: item.id, reason: "cannot_assess" }); continue; }
    const execution = input.itemExecutions?.find(row => row.itemId === item.id)?.execution ?? input.execution;
    if (!execution.available) { exclusions.push({ id: item.id, reason: "worker_execution_unavailable", detail: execution.reason }); continue; }
    const retrieval = input.retrievals.find(row => row.itemId === item.id);
    if (!retrieval) { exclusions.push({ id: item.id, reason: "retrieval_missing" }); continue; }
    if (retrieval.status !== "candidates" && retrieval.status !== "no_reliable_match") { exclusions.push({ id: item.id, reason: "retrieval_unavailable", detail: retrieval.reason ?? null }); continue; }
    const label = input.labels.find(row => row.itemId === item.id);
    if (!label) { exclusions.push({ id: item.id, reason: "evidence_unavailable" }); continue; }
    if (input.manifest.document.datasetProtocol === "threadflo.real-garment-dataset.v1" && !label.verdict.empiricalEligible) {
      exclusions.push({ id: item.id, reason: "independent_label_unavailable", detail: label.verdict.reasons.join(",") }); continue;
    }
    if (item.novel) {
      if (item.expectedId || label.verdict.expectedId) { exclusions.push({ id: item.id, reason: "label_stale" }); continue; }
      if (!label.verdict.novelVerified) { exclusions.push({ id: item.id, reason: "novel_label_unverified" }); continue; }
    } else if (!sameId(label.verdict.expectedId, item.expectedId)) { exclusions.push({ id: item.id, reason: "label_stale" }); continue; }
    else if (!item.expectedId) { exclusions.push({ id: item.id, reason: "label_unavailable" }); continue; }
    const mapped = mapRankedReferences(retrieval.candidates, input.links, input.manifest.businessId, input.manifest.entityId);
    const unresolvedRanking = retrieval.candidates.length > 0 && mapped.rankedIdentityIds.length === 0;
    if (mapped.unmapped.length) unresolved.push({ id: item.id, referenceIds: mapped.unmapped.map(candidate => candidate.referenceId) });
    scored.push({
      id: item.id, split: item.split || "excluded", familyId: item.designFamilyId, condition: item.condition, expectedId: item.novel ? null : item.expectedId, expectedIdSpace: "motif-identity",
      novel: item.novel, cannotAssess: false, unresolved: unresolvedRanking, unresolvedTop1: mapped.rankedEvidenceIds[0]?.startsWith("unresolved-reference:") ?? false, unresolvedCandidateCount: mapped.unmapped.length,
      rankedIds: mapped.rankedEvidenceIds, rankedIdSpace: "motif-identity",
      latencyMs: execution.latency === "measured" ? execution.modelOnlyElapsedMs : null, latencySource: execution.latency === "measured" ? "worker" : "unavailable",
    });
  }
  // Keep the entire frozen roster in coverage/exclusion denominators, including unavailable evidence.
  const rosterQueries: EvalQuery[] = items.map(item => scored.find(query => query.id === item.id) ?? {
    id: item.id, split: item.split, familyId: item.designFamilyId, condition: item.condition, expectedId: item.expectedId,
    expectedIdSpace: "motif-identity", novel: item.novel, cannotAssess: true, rankedIds: [], rankedIdSpace: "motif-identity",
    latencyMs: null, latencySource: "unavailable", exclusionReason: exclusions.find(row => row.id === item.id)?.reason ?? "excluded_split",
  });
  const metrics = evaluateRetrieval(rosterQueries, input.manifest.evidenceClass);
  const card = (role: ModelCard["role"]): ModelCard => ({ id: role, role, modelId: BASELINE_PIN.modelId, modelVersion: BASELINE_PIN.modelVersion, checkpointSha256: "checkpointSha256" in input.execution ? input.execution.checkpointSha256 ?? null : null, checkpointVerified: false, checkpointAttestation: "unverified", preprocessing: BASELINE_PIN.preprocessing, recipe: BASELINE_PIN.recipe, dimension: BASELINE_PIN.dimension, datasetChecksum: input.manifest.checksum, gallerySnapshotId: snapshot.id, galleryChecksum: snapshot.checksum, threshold: null });
  const approval = promotionGate({ evidenceClass: input.manifest.evidenceClass, holdoutAnswered: metrics.holdout.assessableCoverage.assessable, holdoutFamilies: metrics.holdout.families, comparison: compareModels(card("baseline"), card("candidate")), approval: null, rollbackCompatible: false });
  return {
    schema: REPORT_SCHEMA, engineeringOnly: true as const, empiricalTesting: "NOT_RUN" as const,
    sareeAccuracy: EMPIRICAL_GAP, researchApproval: { decision: approval.decision, reasons: approval.reasons, activatesProduction: false, attributesAccepted: false, motifIdentityAccepted: false },
    dataset: { id: input.manifest.id, checksum: input.manifest.checksum, evidenceClass: input.manifest.evidenceClass },
    gallerySnapshot: { id: snapshot.id, checksum: snapshot.checksum }, model: BASELINE_PIN, registry, registryChecksum: registryChecksum(registry),
    execution: input.execution, executions: input.itemExecutions ?? [], exclusions, unresolved, counts: { scored: scored.length, excluded: exclusions.length, unresolved: unresolved.length },
    labelQuality: { independentlyReviewedScored: scored.filter(query => input.labels.find(label => label.itemId === query.id)?.verdict.empiricalEligible).length, engineeringOnlyScored: scored.filter(query => !input.labels.find(label => label.itemId === query.id)?.verdict.empiricalEligible).length },
    metrics, rankedIdSpace: "motif-identity" as const,
    summary: `Engineering fixture only. ${metrics.holdout.recallAt1.hit} of ${metrics.holdout.recallAt1.total} scored holdout queries placed the confirmed identity first. ${exclusions.length} queries were excluded. ${unresolved.length} rankings contained unresolved candidates. Research approval is refused. Real-saree accuracy is not evaluated.`,
  };
}

export function assembleVerifiedEvaluation(input: {
  manifest: StoredManifest;
  snapshot: { id: string; checksum: string; businessId: string; entityId: string; modelId: string; modelVersion: string; preprocessing: string; recipe: string; dimension: number };
  published: boolean;
  evidence: { itemId: string; reference: StoredReference | null; identities: StoredIdentity[]; associations: StoredAssociation[]; review: StoredReview | null; job: Parameters<typeof attestWorkerExecution>[0] }[];
  catalogue: { reference: StoredReference | null; identities: StoredIdentity[]; associations: StoredAssociation[]; review: StoredReview | null }[];
  retrievals: StoredRetrieval[];
}) {
  if (!input.published) throw new Error("registry_refused");
  if (input.evidence.some(row => !input.manifest.document.items?.some(item => item.id === row.itemId))) throw new Error("evidence_unavailable");
  const labels = input.evidence.map(row => {
    const item = input.manifest.document.items?.find(entry => entry.id === row.itemId);
    return { itemId: row.itemId, verdict: verifyStoredLabel({ businessId: input.manifest.businessId, entityId: input.manifest.entityId, reference: row.reference, identities: row.identities, associations: row.associations, review: row.review, item: { referenceRevision: item?.referenceRevision ?? null, vectorSha256: item?.vectorSha256 ?? null, sourceAssetId: item?.sourceAssetId } }) };
  });
  const links = input.catalogue.flatMap(row => {
    const verdict = verifyStoredLabel({ businessId: input.manifest.businessId, entityId: input.manifest.entityId, reference: row.reference, identities: row.identities, associations: row.associations, review: row.review, item: { referenceRevision: row.reference?.revision ?? null, vectorSha256: row.reference?.vectorSha256 ?? null, sourceAssetId: row.reference?.assetId } });
    return verdict.expectedId && row.reference ? [{ referenceId: row.reference.id, canonicalIdentityId: verdict.expectedId, eligible: true, businessId: input.manifest.businessId, entityId: input.manifest.entityId }] : [];
  });
  const executions = input.evidence.map(row => row.reference ? attestWorkerExecution(row.job, row.reference) : { available: false as const, checkpointAttestation: "unavailable" as const, latency: "unavailable" as const, reason: "lineage_unavailable" });
  const execution = executions.length > 0 && executions.every(row => row.available) ? executions[0] : { available: false as const, checkpointAttestation: "unavailable" as const, latency: "unavailable" as const, reason: executions.find(row => !row.available)?.reason ?? "lineage_unavailable" };
  const report = runVerifiedEvaluation({ manifest: input.manifest, snapshot: input.snapshot, retrievals: input.retrievals, labels, links, execution, itemExecutions: input.evidence.map((row, index) => ({ itemId: row.itemId, execution: executions[index] })) });
  return { ...report, evidenceDigest: evaluationEvidenceDigest({ manifest: input.manifest, snapshot: input.snapshot, evidence: input.evidence.map((row, index) => ({ ...row, attested: executions[index] })), catalogue: input.catalogue, retrievals: input.retrievals, exclusions: report.exclusions, unresolved: report.unresolved }) };
}

const DIGEST_SCHEMA = "threadflo.eval-evidence.v2";

function bit(value: boolean | null | undefined) {
  return value === undefined || value === null ? "" : value ? "1" : "0";
}

function associationCanonical(rows: StoredAssociation[]) {
  return rows.slice().sort((left, right) => `${left.referenceId}\0${left.identityId}\0${left.state}\0${left.referenceRevision}`.localeCompare(`${right.referenceId}\0${right.identityId}\0${right.state}\0${right.referenceRevision}`)).map(row => [row.referenceId, row.identityId, row.state, row.referenceRevision, row.vectorSha256, row.supersededAt ?? "", bit(row.evidenceEligible), row.decidedBy ?? ""].join(":")).join(",");
}

// Status and redirects decide the expected label, so they are hashed with it.
function identityCanonical(rows: StoredIdentity[]) {
  return rows.slice().sort((left, right) => left.id.localeCompare(right.id)).map(row => [row.id, row.status, row.canonicalId ?? "", row.confirmedBy ?? ""].join(":")).join(",");
}

function sourceCanonical(reference: StoredReference | null, review: StoredReview | null, job: Parameters<typeof attestWorkerExecution>[0], attested: ReturnType<typeof attestWorkerExecution>, associations: StoredAssociation[], identities: StoredIdentity[]) {
  return [
    reference?.id ?? "", reference?.revision ?? "", reference?.vectorSha256 ?? "", reference?.removedAt ?? "",
    bit(reference?.sessionAbandoned), bit(reference?.linkActive), bit(reference?.photoCurrent), bit(reference?.regionCurrent),
    review?.labelIndependence ?? "", bit(review?.acceptedSuggestion), review?.provenanceSchema ?? "", bit(review?.eligible), review?.decision ?? "", review?.identityId ?? "", review?.identityRevision ?? "", review?.referenceRevision ?? "", review?.vectorSha256 ?? "", bit(review?.disagreement), review?.adjudicationId ?? "", (review?.decisionIds ?? []).slice().sort().join(","), JSON.stringify(review?.decisions ?? []), bit(review?.sourceAuthorizationEligible), review?.sourceAuthorizationEventId ?? "", review?.sourceAuthorizationReason ?? "", review?.sourceEvidenceKind ?? "",
    job?.id ?? "", job?.observationId ?? "", job?.revision ?? "", job?.assetSha256 ?? "", job?.vectorSha256 ?? "", job?.output?.status ?? "", job?.status ?? "", job?.attempt ?? "", JSON.stringify(job?.output?.modelExecution ?? null), JSON.stringify(job?.modelExecutionEvidence ?? null),
    attested.checkpointAttestation, "checkpointSha256" in attested ? attested.checkpointSha256 ?? "" : "", bit(attested.available), attested.reason ?? "",
    associationCanonical(associations), identityCanonical(identities),
  ].join("|");
}

function evaluationEvidenceDigest(input: {
  manifest: StoredManifest;
  snapshot: { id: string; checksum: string; modelId: string; modelVersion: string; preprocessing: string; recipe: string; dimension: number };
  evidence: { itemId: string; reference: StoredReference | null; review: StoredReview | null; job: Parameters<typeof attestWorkerExecution>[0]; associations: StoredAssociation[]; identities: StoredIdentity[]; attested: ReturnType<typeof attestWorkerExecution> }[];
  catalogue: { reference: StoredReference | null; review: StoredReview | null; associations: StoredAssociation[]; identities: StoredIdentity[] }[];
  retrievals: StoredRetrieval[];
  exclusions: { id: string; reason: string; detail?: string | null }[];
  unresolved: { id: string; referenceIds: string[] }[];
}) {
  const lines = [
    DIGEST_SCHEMA,
    ["manifest", input.manifest.id, input.manifest.checksum, input.manifest.evidenceClass].join("|"),
    ["gallery", input.snapshot.id, input.snapshot.checksum, input.snapshot.modelId, input.snapshot.modelVersion, input.snapshot.preprocessing, input.snapshot.recipe, input.snapshot.dimension].join("|"),
    ...input.evidence.slice().sort((left, right) => left.itemId.localeCompare(right.itemId)).map(row => ["query", row.itemId, sourceCanonical(row.reference, row.review, row.job, row.attested, row.associations, row.identities)].join("|")),
    ...input.catalogue.slice().sort((left, right) => (left.reference?.id ?? "").localeCompare(right.reference?.id ?? "")).map(row => ["catalogue", sourceCanonical(row.reference, row.review, null, { available: false, checkpointAttestation: "unavailable", latency: "unavailable", reason: "" }, row.associations, row.identities)].join("|")),
    ...input.retrievals.slice().sort((left, right) => left.itemId.localeCompare(right.itemId)).map(row => ["retrieval", row.itemId, row.status ?? "", row.reason ?? "", row.candidates.map(candidate => `${candidate.referenceId}:${candidate.cosine}`).join(",")].join("|")),
    ...input.exclusions.slice().sort((left, right) => left.id.localeCompare(right.id)).map(row => ["exclusion", row.id, row.reason, row.detail ?? ""].join("|")),
    ...input.unresolved.slice().sort((left, right) => left.id.localeCompare(right.id)).map(row => ["unresolved", row.id, row.referenceIds.join(",")].join("|")),
  ];
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}
