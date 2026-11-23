import assert from "node:assert/strict";
import { evaluationEnabled, type DatasetItem } from "../lib/vision/evaluation";
import { motifIdentitiesEnabled } from "../lib/vision/motif-identities";
import { assertEvaluationEnabled } from "../lib/server/verified-evaluation";
import { attestWorkerExecution, mapRankedReferences, preparePublication, publicationDocument, registryChecksum, requireStoredRegistry, runVerifiedEvaluation, verifyStoredLabel, type StoredAssociation, type StoredIdentity, type StoredManifest, type StoredReference } from "../lib/vision/verified-evaluation";

delete process.env.THREADFLO_VISION_EVALUATION;
delete process.env.THREADFLO_MOTIF_IDENTITIES;
assert.equal(evaluationEnabled(), false);
assert.equal(motifIdentitiesEnabled(), false);
assert.throws(() => assertEvaluationEnabled(), /not enabled/);

const business = "00000000-0000-4000-8000-000000000001";
const entity = "00000000-0000-4000-8000-000000000020";
const gallery = { snapshotId: "gallery-fixed", checksum: "a".repeat(64) };
const pin = "b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9";

function item(id: string, family: string, asset: string): DatasetItem {
  return { id, sourceAssetId: asset, observationId: id, designFamilyId: family, referenceId: id, referenceRevision: 1, vectorSha256: "abc", labelSource: null, labelRevision: 1, evidenceClass: "declared", humanReviewed: true, condition: "colour", expectedId: null, novel: false, cannotAssess: false };
}
function stored(manifest: ReturnType<typeof preparePublication>["manifest"], entityId = entity): StoredManifest {
  return { id: manifest.id, businessId: business, entityId, checksum: manifest.checksum, evidenceClass: manifest.evidenceClass, document: publicationDocument({ entityId, priorId: null, manifest }) };
}

const family = [item("a1", "family-a", "photo-1"), item("a2", "family-a", "photo-2")];
const first = preparePublication({ businessId: business, entityId: entity, items: family, gallery, prior: null });
assert.throws(() => preparePublication({ businessId: business, entityId: entity, items: family, gallery, prior: null, callerRegistry: first.registry }), /registry_refused/);
const prior = stored(first.manifest);
const withCrop = preparePublication({ businessId: business, entityId: entity, items: [...family, item("a3", "family-a", "photo-3")], gallery, prior });
assert.equal(withCrop.registry.families["family-a"], first.registry.families["family-a"]);
const replay = preparePublication({ businessId: business, entityId: entity, items: family, gallery, prior });
assert.equal(replay.manifest.checksum, first.manifest.checksum);
const tampered = structuredClone(prior);
tampered.document.registry = { version: 1, families: { "family-a": first.registry.families["family-a"] === "holdout" ? "development" : "holdout" } };
assert.throws(() => requireStoredRegistry(tampered.document), /registry_refused/);
assert.throws(() => preparePublication({ businessId: business, entityId: entity, items: family, gallery, prior: { ...prior, document: {} } }), /registry_refused/);
const other = preparePublication({ businessId: business, entityId: entity, items: [item("d1", "family-d", "photo-4")], gallery, prior: null });
const mergedPrior = stored(first.manifest);
const mergedFamilies = { ...first.registry.families, ...other.registry.families };
mergedPrior.document.registry = { version: 1, families: mergedFamilies };
mergedPrior.document.registryChecksum = registryChecksum({ version: 1, families: mergedFamilies });
const merged = preparePublication({ businessId: business, entityId: entity, items: [...family, item("d1", "family-d", "photo-1")], gallery, prior: mergedPrior });
assert.equal(merged.registry.families["family-a"], first.registry.families["family-a"]);
if (first.registry.families["family-a"] === "holdout") assert.equal(merged.registry.families["family-d"], undefined);
console.log("PASS a published registry reloads, and a missing or rewritten registry is refused");

const identity = "00000000-0000-4000-8000-0000000000aa";
const survivor = "00000000-0000-4000-8000-0000000000bb";
function reference(patch: Partial<StoredReference> = {}): StoredReference {
  return { id: "ref-1", businessId: business, entityId: entity, removedAt: null, revision: 1, vectorSha256: "abc", sessionAbandoned: false, linkActive: true, photoCurrent: true, regionCurrent: true, source: "dinov2-worker", checkpointVerified: false, checkpointSha256: null, ...patch };
}
function association(patch: Partial<StoredAssociation> = {}): StoredAssociation {
  return { businessId: business, entityId: entity, identityId: identity, referenceId: "ref-1", state: "accepted", supersededAt: null, referenceRevision: 1, vectorSha256: "abc", decidedBy: "reviewer", evidenceEligible: true, ...patch };
}
function identities(extra: StoredIdentity[] = []): StoredIdentity[] {
  return [{ id: identity, businessId: business, entityId: entity, status: "confirmed", canonicalId: null, confirmedBy: "reviewer" }, ...extra];
}
const independent = { labelIndependence: "independent" as const, acceptedSuggestion: false };
const confirmed = verifyStoredLabel({ businessId: business, entityId: entity, reference: reference(), identities: identities(), associations: [association()], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } });
assert.equal(confirmed.expectedId, identity);
assert.equal(confirmed.empiricalEligible, true);
for (const itemPins of [{ referenceRevision: null, vectorSha256: "abc" }, { referenceRevision: 1, vectorSha256: null }, { referenceRevision: 2, vectorSha256: "abc" }, { referenceRevision: 1, vectorSha256: "nope" }]) {
  const row = verifyStoredLabel({ businessId: business, entityId: entity, reference: reference(), identities: identities(), associations: [association()], review: independent, item: itemPins });
  assert.equal(row.expectedId, null);
}
for (const state of ["proposed", "uncertain", "rejected", "removed"] as const) {
  assert.equal(verifyStoredLabel({ businessId: business, entityId: entity, reference: reference(), identities: identities(), associations: [association({ state })], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } }).expectedId, null);
}
assert.equal(verifyStoredLabel({ businessId: business, entityId: entity, reference: reference(), identities: identities(), associations: [association({ supersededAt: "2026-01-01" })], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } }).expectedId, null);
assert.equal(verifyStoredLabel({ businessId: business, entityId: entity, reference: reference({ removedAt: "2026-01-01" }), identities: identities(), associations: [association()], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } }).reasons.includes("source_stale"), true);
assert.equal(verifyStoredLabel({ businessId: business, entityId: entity, reference: reference({ sessionAbandoned: true }), identities: identities(), associations: [association()], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } }).expectedId, null);
assert.equal(verifyStoredLabel({ businessId: business, entityId: entity, reference: reference({ photoCurrent: false }), identities: identities(), associations: [association()], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } }).expectedId, null);
assert.equal(verifyStoredLabel({ businessId: business, entityId: entity, reference: reference({ regionCurrent: false }), identities: identities(), associations: [association()], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } }).expectedId, null);
const mergedLabel = verifyStoredLabel({ businessId: business, entityId: entity, reference: reference(), identities: [{ id: identity, businessId: business, entityId: entity, status: "merged", canonicalId: survivor, confirmedBy: "reviewer" }, { id: survivor, businessId: business, entityId: entity, status: "confirmed", canonicalId: null, confirmedBy: "reviewer" }], associations: [association()], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } });
assert.equal(mergedLabel.expectedId, survivor);
const reversed = verifyStoredLabel({ businessId: business, entityId: entity, reference: reference(), identities: identities(), associations: [association({ identityId: survivor, supersededAt: "2026-01-02" }), association()], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } });
assert.equal(reversed.expectedId, identity);
assert.equal(verifyStoredLabel({ businessId: business, entityId: entity, reference: reference(), identities: identities([{ id: survivor, businessId: business, entityId: entity, status: "confirmed", canonicalId: null, confirmedBy: "reviewer" }]), associations: [association(), association({ identityId: survivor })], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } }).reasons.includes("contradictory_label"), true);
const influenced = verifyStoredLabel({ businessId: business, entityId: entity, reference: reference(), identities: identities(), associations: [association()], review: { labelIndependence: "model-influenced", acceptedSuggestion: true }, item: { referenceRevision: 1, vectorSha256: "abc" } });
assert.equal(influenced.eligible, true);
assert.equal(influenced.empiricalEligible, false);
console.log("PASS a label is kept only when the stored evidence, pins, and identity are current");

const links = [
  { referenceId: "ref-1", canonicalIdentityId: identity, eligible: true, businessId: business, entityId: entity },
  { referenceId: "ref-2", canonicalIdentityId: identity, eligible: true, businessId: business, entityId: entity },
  { referenceId: "ref-3", canonicalIdentityId: survivor, eligible: false, businessId: business, entityId: entity },
  { referenceId: "ref-4", canonicalIdentityId: survivor, eligible: true, businessId: "00000000-0000-4000-8000-000000000002", entityId: entity },
];
const mapped = mapRankedReferences([{ referenceId: "ref-1", cosine: 0.9 }, { referenceId: "ref-2", cosine: 0.8 }, { referenceId: "ref-3", cosine: 0.7 }, { referenceId: "ref-9", cosine: 0.1 }], links, business, entity);
assert.deepEqual(mapped.rankedIdentityIds, [identity]);
assert.equal(mapped.collapsed.length, 1);
assert.equal(mapped.unmapped.length, 2);
assert.equal(mapRankedReferences([], links, business, entity).abstained, true);
const manifest = stored(first.manifest);
const execution = attestWorkerExecution({ id: "job-1", businessId: business, output: { status: "extracted", checkpointVerified: true, checkpointSha256: pin } }, reference({ checkpointVerified: true, checkpointSha256: pin }));
assert.equal(execution.available, true);
assert.equal(execution.latency, "unavailable");
assert.equal(attestWorkerExecution({ id: "job-2", businessId: business, output: { status: "extracted", checkpointVerified: true, checkpointSha256: "f".repeat(64) } }, reference({ checkpointVerified: true, checkpointSha256: "f".repeat(64) })).available, false);
const report = runVerifiedEvaluation({
  manifest, snapshot: { id: gallery.snapshotId, checksum: gallery.checksum, modelId: "threadflo.dinov2-vits14-384", modelVersion: "1.0.0", preprocessing: "imagenet-resize-224-bicubic@1.0.0", recipe: "bbox-crop-v1", dimension: 384 },
  links, execution,
  queries: [
    { id: "q1", split: "holdout", familyId: "family-a", condition: "colour", novel: false, cannotAssess: false, expectedId: identity, candidates: [{ referenceId: "ref-1", cosine: 0.9 }, { referenceId: "ref-2", cosine: 0.8 }], latencyMs: 12, latencySource: "fixture" },
    { id: "q2", split: "holdout", familyId: "family-b", condition: "novel", novel: true, cannotAssess: false, expectedId: identity, candidates: [{ referenceId: "ref-1", cosine: 0.2 }], latencyMs: 20, latencySource: "fixture" },
    { id: "q3", split: "holdout", familyId: "family-c", condition: "blur", novel: true, cannotAssess: false, expectedId: identity, candidates: [], latencyMs: 4, latencySource: "fixture" },
    { id: "q4", split: "holdout", familyId: "family-d", condition: "lighting", novel: false, cannotAssess: false, expectedId: identity, candidates: [{ referenceId: "ref-9", cosine: 0.4 }], latencyMs: 8, latencySource: "fixture" },
    { id: "q5", split: "development", familyId: "family-a", condition: "colour", novel: false, cannotAssess: true, expectedId: identity, candidates: [], latencyMs: 1, latencySource: "fixture" },
  ],
});
assert.equal(report.sareeAccuracy, "NOT_EVALUATED — insufficient independently reviewed real-garment evidence");
assert.equal(report.empiricalTesting, "NOT_RUN");
assert.equal(report.researchApproval.decision, "refused");
assert.equal(report.researchApproval.reasons.includes("verification_unavailable"), true);
assert.equal(report.researchApproval.activatesProduction, false);
assert.equal(report.metrics.holdout.recallAt1.hit, 1);
assert.equal(report.metrics.holdout.falseMatches.count, 1);
assert.equal(report.metrics.holdout.novelAbstention.abstained, 1);
assert.equal(report.exclusions.some(row => row.id === "q4" && row.reason === "unmapped_candidates"), true);
assert.equal(report.metrics.holdout.latencyMs.workerP95, null);
assert.equal(report.metrics.holdout.latencyMs.fixtureP95, 20);
const again = runVerifiedEvaluation({ manifest, snapshot: { id: gallery.snapshotId, checksum: gallery.checksum, modelId: "threadflo.dinov2-vits14-384", modelVersion: "1.0.0", preprocessing: "imagenet-resize-224-bicubic@1.0.0", recipe: "bbox-crop-v1", dimension: 384 }, links, execution, queries: report.metrics ? [
  { id: "q1", split: "holdout", familyId: "family-a", condition: "colour", novel: false, cannotAssess: false, expectedId: identity, candidates: [{ referenceId: "ref-1", cosine: 0.9 }, { referenceId: "ref-2", cosine: 0.8 }], latencyMs: 12, latencySource: "fixture" },
] : [] });
assert.equal(again.dataset.checksum, report.dataset.checksum);
assert.throws(() => runVerifiedEvaluation({ manifest, snapshot: { id: "other", checksum: gallery.checksum, modelId: "threadflo.dinov2-vits14-384", modelVersion: "1.0.0", preprocessing: "imagenet-resize-224-bicubic@1.0.0", recipe: "bbox-crop-v1", dimension: 384 }, links, execution, queries: [] }), /snapshot_refused/);
console.log("PASS gallery references resolve to one identity, and research approval stays refused");
console.log(`EXAMPLE ${JSON.stringify({ sareeAccuracy: report.sareeAccuracy, empiricalTesting: report.empiricalTesting, researchApproval: report.researchApproval.decision, recallAt1: report.metrics.holdout.recallAt1, falseMatches: report.metrics.holdout.falseMatches, exclusions: report.exclusions.map(row => row.reason), workerLatency: execution.latency })}`);
