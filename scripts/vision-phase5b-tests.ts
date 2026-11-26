import assert from "node:assert/strict";
import { evaluationEnabled, type DatasetItem } from "../lib/vision/evaluation";
import { motifIdentitiesEnabled } from "../lib/vision/motif-identities";
import { assertEvaluationEnabled } from "../lib/server/verified-evaluation";
import { assembleVerifiedEvaluation, attestWorkerExecution, mapRankedReferences, preparePublication, publicationDocument, registryChecksum, requireStoredRegistry, runVerifiedEvaluation, verifyStoredLabel, type StoredAssociation, type StoredIdentity, type StoredManifest, type StoredReference } from "../lib/vision/verified-evaluation";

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
const independent = { labelIndependence: "independent" as const, acceptedSuggestion: false,
  provenanceSchema: "threadflo.independent-review.v1" as const, eligible: true, decision: "identity" as const,
  identityId: identity, referenceId: "ref-1", referenceRevision: 1, vectorSha256: "abc", decisionIds: ["fixture-independent-review"], decisions: [], disagreement: false };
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
assert.equal(verifyStoredLabel({ businessId: business, entityId: entity, reference: reference({ assetId: "photo-a" }), identities: identities(), associations: [association()], review: independent, item: { referenceRevision: 1, vectorSha256: "abc", sourceAssetId: "photo-b" } }).reasons.includes("photograph_mismatch"), true);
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
const pinned = reference({ assetId: "photo-shared", observationId: "obs-1", originalSha256: "sha-1", revision: 1, vectorSha256: "abc", checkpointVerified: true, checkpointSha256: pin });
const execution = attestWorkerExecution({ id: "job-1", businessId: business, observationId: "obs-1", revision: 1, assetSha256: "sha-1", vectorSha256: "abc", output: { status: "extracted", checkpointVerified: true, checkpointSha256: pin, latencyMs: 18 } }, pinned);
assert.equal(execution.available, true);
assert.equal(execution.latency, "unavailable");
assert.equal(attestWorkerExecution({ id: "job-1", businessId: business, observationId: "obs-1", revision: 1, assetSha256: "sha-1", vectorSha256: "abc", output: { status: "extracted", checkpointVerified: true, checkpointSha256: pin } }, reference({ ...pinned, observationId: "obs-2", originalSha256: "sha-2" })).reason, "lineage_unavailable");
const rosterItems = [
  { ...item("hit", "family-hit", "photo-shared"), expectedId: identity, referenceId: "hit" },
  { ...item("novel-false", "family-false", "photo-shared"), novel: true, expectedId: null, referenceId: "novel-false" },
  { ...item("novel-empty", "family-empty", "photo-shared"), novel: true, expectedId: null, referenceId: "novel-empty" },
  { ...item("unresolved", "family-open", "photo-shared"), expectedId: identity, referenceId: "unresolved" },
  { ...item("skipped", "family-skip", "photo-shared"), cannotAssess: true, expectedId: identity, referenceId: "skipped" },
  { ...item("missing", "family-missing", "photo-shared"), expectedId: identity, referenceId: "missing" },
];
const roster = stored(preparePublication({ businessId: business, entityId: entity, items: rosterItems, gallery, prior: null }).manifest);
const split = roster.document.items?.[0].split || "holdout";
if (split !== "development" && split !== "validation" && split !== "holdout") throw new Error("roster");
const verdict = (expected: string | null) => verifyStoredLabel({ businessId: business, entityId: entity, reference: reference(), identities: identities(), associations: [association({ identityId: expected || identity })], review: independent, item: { referenceRevision: 1, vectorSha256: "abc" } });
const labels = [
  { itemId: "hit", verdict: { ...verdict(identity), expectedId: identity } },
  { itemId: "novel-false", verdict: { ...verdict(null), expectedId: null, eligible: true, empiricalEligible: true, novelVerified: true } },
  { itemId: "novel-empty", verdict: { ...verdict(null), expectedId: null, eligible: true, empiricalEligible: true, novelVerified: true } },
  { itemId: "unresolved", verdict: { ...verdict(identity), expectedId: identity } },
  { itemId: "missing", verdict: { ...verdict(identity), expectedId: identity } },
];
const retrievals = [
  { itemId: "hit", status: "candidates" as const, candidates: [{ referenceId: "ref-1", cosine: 0.9 }, { referenceId: "ref-2", cosine: 0.8 }] },
  { itemId: "novel-false", status: "candidates" as const, candidates: [{ referenceId: "ref-1", cosine: 0.2 }] },
  { itemId: "novel-empty", status: "no_reliable_match" as const, reason: "No compatible reviewed reference is available for this query.", candidates: [] },
  { itemId: "unresolved", status: "candidates" as const, candidates: [{ referenceId: "ref-9", cosine: 0.4 }] },
];
const snapshot = { id: gallery.snapshotId, checksum: gallery.checksum, businessId: business, entityId: entity, modelId: "threadflo.dinov2-vits14-384", modelVersion: "1.0.0", preprocessing: "imagenet-resize-224-bicubic@1.0.0", recipe: "bbox-crop-v1", dimension: 384 };
const report = runVerifiedEvaluation({ manifest: roster, snapshot, retrievals, labels, links, execution });
const scored = report.metrics[split];
assert.equal(report.sareeAccuracy, "NOT_EVALUATED — insufficient independently reviewed real-garment evidence");
assert.equal(report.empiricalTesting, "NOT_RUN");
assert.equal(report.researchApproval.decision, "refused");
assert.equal(report.researchApproval.reasons.includes("verification_unavailable"), true);
assert.equal(report.researchApproval.activatesProduction, false);
assert.equal(scored.recallAt1.hit, 1);
assert.equal(scored.recallAt1.total, 2);
assert.equal(scored.falseMatches.count, 1);
assert.equal(scored.unresolvedCandidateRate.unresolved, 1);
assert.equal(scored.assessableCoverage.total, 6);
assert.equal(scored.exclusionRate.excluded, 2);
assert.equal(scored.novelAbstention.abstained, 1);
assert.equal(scored.novelAbstention.total, 2);
assert.equal(report.unresolved.some(row => row.id === "unresolved"), true);
assert.equal(report.exclusions.some(row => row.id === "skipped" && row.reason === "cannot_assess"), true);
assert.equal(report.exclusions.some(row => row.id === "missing" && row.reason === "retrieval_missing"), true);
assert.equal(scored.latencyMs.workerP95, null);
assert.equal(scored.latencyMs.fixtureP95, null);
const forged = runVerifiedEvaluation({ manifest: roster, snapshot, retrievals, labels: labels.map(row => row.itemId === "hit" ? { ...row, verdict: { ...row.verdict, expectedId: "forged-identity" } } : row), links, execution });
assert.equal(forged.exclusions.some(row => row.id === "hit" && row.reason === "label_stale"), true);
assert.equal(forged.metrics[split].recallAt1.hit, 0);
const again = runVerifiedEvaluation({ manifest: roster, snapshot, retrievals, labels, links, execution });
assert.equal(again.dataset.checksum, report.dataset.checksum);
assert.equal(again.metrics[split].recallAt1.hit, report.metrics[split].recallAt1.hit);
assert.throws(() => runVerifiedEvaluation({ manifest: roster, snapshot, retrievals: [...retrievals, { itemId: "extra", candidates: [] }], labels, links, execution }), /roster_refused/);
const moved = structuredClone(roster);
const movedHit = moved.document.items?.find(row => row.id === "hit");
if (movedHit) movedHit.split = movedHit.split === "holdout" ? "development" : "holdout";
assert.throws(() => runVerifiedEvaluation({ manifest: moved, snapshot, retrievals, labels, links, execution }), /roster_refused/);
const unavailableManifest = stored(preparePublication({ businessId: business, entityId: entity, items: [{ ...item("novel-down", "family-down", "photo-down"), novel: true, expectedId: null }], gallery, prior: null }).manifest);
const unavailableSplit = unavailableManifest.document.items?.[0].split || "holdout";
if (unavailableSplit !== "development" && unavailableSplit !== "validation" && unavailableSplit !== "holdout") throw new Error("roster");
const unavailable = runVerifiedEvaluation({ manifest: unavailableManifest, snapshot, retrievals: [{ itemId: "novel-down", status: "not_run", reason: "The query feature is missing or the saved photograph changed.", candidates: [] }], labels: [{ itemId: "novel-down", verdict: { ...verdict(null), expectedId: null, eligible: true, empiricalEligible: true, novelVerified: true } }], links, execution });
assert.equal(unavailable.exclusions.some(row => row.id === "novel-down" && row.reason === "retrieval_unavailable"), true);
assert.equal(unavailable.metrics[unavailableSplit].novelAbstention.total, 0);
assert.equal(unavailable.metrics[unavailableSplit].novelAbstention.abstained, 0);
const digestManifest = stored(preparePublication({ businessId: business, entityId: entity, items: [{ ...item("q1", "family-digest", "photo-d"), expectedId: identity, referenceId: "ref-1" }], gallery, prior: null }).manifest);
const digestJob = { id: "job-1", businessId: business, observationId: "obs-1", revision: 1, assetSha256: "sha-1", vectorSha256: "abc", output: { status: "extracted", checkpointVerified: true, checkpointSha256: pin } };
function digestInput(patch: Partial<StoredReference> = {}, retrieval: { status: "candidates" | "no_reliable_match" | "not_run"; reason: string; candidates: { referenceId: string; cosine: number }[] } = { status: "candidates", reason: "Uncalibrated ranking. A similar crop is not an accepted motif identity.", candidates: [{ referenceId: "ref-1", cosine: 0.9 }] }, labels: { identities?: StoredIdentity[]; association?: Partial<StoredAssociation> } = {}) {
  const source = reference({ id: "ref-1", assetId: "photo-d", observationId: "obs-1", originalSha256: "sha-1", checkpointVerified: true, checkpointSha256: pin, ...patch });
  const known = labels.identities ?? identities();
  return { published: true as const, manifest: digestManifest, snapshot, evidence: [{ itemId: "q1", reference: source, identities: known, associations: [association(labels.association)], review: independent, job: digestJob }], catalogue: [{ reference: source, identities: known, associations: [association(labels.association)], review: independent }], retrievals: [{ itemId: "q1", ...retrieval }] };
}
const firstDigest = assembleVerifiedEvaluation(digestInput());
const repeatedDigest = assembleVerifiedEvaluation(digestInput());
assert.equal(repeatedDigest.evidenceDigest, firstDigest.evidenceDigest);
assert.equal(repeatedDigest.researchApproval.decision, "refused");
assert.equal(repeatedDigest.sareeAccuracy, "NOT_EVALUATED — insufficient independently reviewed real-garment evidence");
const revokedDigest = assembleVerifiedEvaluation(digestInput({ removedAt: "2026-01-01" }));
assert.notEqual(revokedDigest.evidenceDigest, firstDigest.evidenceDigest);
assert.equal(firstDigest.evidenceDigest, repeatedDigest.evidenceDigest);
const reranked = assembleVerifiedEvaluation(digestInput({}, { status: "candidates", reason: "Uncalibrated ranking. A similar crop is not an accepted motif identity.", candidates: [{ referenceId: "ref-9", cosine: 0.4 }, { referenceId: "ref-1", cosine: 0.9 }] }));
assert.notEqual(reranked.evidenceDigest, firstDigest.evidenceDigest);
const reversedRanking = assembleVerifiedEvaluation(digestInput({}, { status: "candidates", reason: "Uncalibrated ranking. A similar crop is not an accepted motif identity.", candidates: [{ referenceId: "ref-1", cosine: 0.9 }, { referenceId: "ref-9", cosine: 0.4 }] }));
assert.notEqual(reversedRanking.evidenceDigest, reranked.evidenceDigest);
const digestSplit = digestManifest.document.items![0].split;
assert.equal(reranked.metrics[digestSplit].recallAt1.hit, 0, "an unresolved first candidate cannot promote the next confirmed identity into rank 1");
assert.equal(reranked.metrics[digestSplit].recallAtK.hit, 1);
assert.equal(reranked.metrics[digestSplit].falseMatches.count, 0, "unknown identity is unresolved, not an asserted wrong identity");
assert.equal(reranked.metrics[digestSplit].unresolvedCandidateRate.unresolved, 1);
assert.equal(reversedRanking.metrics[digestSplit].recallAt1.hit, 1, "a correct first identity remains a hit when a later candidate is unresolved");
const failedRetrieval = assembleVerifiedEvaluation(digestInput({}, { status: "not_run", reason: "The query feature is missing or the saved photograph changed.", candidates: [] }));
const abstained = assembleVerifiedEvaluation(digestInput({}, { status: "no_reliable_match", reason: "No compatible reviewed reference is available for this query.", candidates: [] }));
assert.notEqual(failedRetrieval.evidenceDigest, abstained.evidenceDigest);
assert.equal(failedRetrieval.exclusions.some(row => row.reason === "retrieval_unavailable"), true);
// Integration audit: every label input that can change scoring is part of the digest, so a changed result never keeps the old digest.
const ranking = { status: "candidates" as const, reason: "Uncalibrated ranking. A similar crop is not an accepted motif identity.", candidates: [{ referenceId: "ref-1", cosine: 0.9 }] };
const labelChanges = {
  deconfirmed: { identities: [{ ...identities()[0], status: "proposed" }] },
  redirected: { identities: [{ ...identities()[0], canonicalId: survivor }, { id: survivor, businessId: business, entityId: entity, status: "confirmed", canonicalId: null, confirmedBy: "reviewer" }] },
  confirmedByOther: { identities: [{ ...identities()[0], confirmedBy: "another-reviewer" }] },
  ineligible: { association: { evidenceEligible: false } },
  decidedByOther: { association: { decidedBy: "another-reviewer" } },
};
const digests = new Set([firstDigest.evidenceDigest]);
for (const [name, change] of Object.entries(labelChanges)) {
  const changed = assembleVerifiedEvaluation(digestInput({}, ranking, change));
  assert.ok(!digests.has(changed.evidenceDigest), `${name} must change the evidence digest`);
  digests.add(changed.evidenceDigest);
}
const scoredDifferently = (change: object) => JSON.stringify(assembleVerifiedEvaluation(digestInput({}, ranking, change)).metrics) !== JSON.stringify(firstDigest.metrics) || JSON.stringify(assembleVerifiedEvaluation(digestInput({}, ranking, change)).exclusions) !== JSON.stringify(firstDigest.exclusions);
assert.ok(scoredDifferently(labelChanges.deconfirmed) && scoredDifferently(labelChanges.redirected) && scoredDifferently(labelChanges.ineligible), "these label changes alter the scored result, which is why the digest must cover them");
console.log("PASS the same inputs keep one evidence digest, and a changed source or retrieval does not");
console.log("PASS identity status, canonical redirect, confirmation and decision provenance, and association eligibility are all in the evidence digest");
console.log("PASS the stored manifest owns the roster, and a novel motif is scored without an identity");
console.log(`EXAMPLE ${JSON.stringify({ sareeAccuracy: report.sareeAccuracy, empiricalTesting: report.empiricalTesting, researchApproval: report.researchApproval.decision, recallAt1: scored.recallAt1, falseMatches: scored.falseMatches, novelAbstention: scored.novelAbstention, exclusions: report.exclusions.map(row => row.reason), unresolved: report.unresolved.length, workerLatency: execution.latency })}`);
