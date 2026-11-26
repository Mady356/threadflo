import assert from "node:assert/strict";
import { DINO_CHECKPOINT_SHA256, DINO_MODEL, DINO_PREPROCESS, DINO_VERSION } from "../lib/visual-decomposition/pretrained";
import { BASELINE_PIN, EMPIRICAL_GAP, adaptPhase4Association, assignSplits, compareModels, datasetManifest, evaluateRetrieval, evaluationEnabled, labelsFromAssociations, promotionGate, splitRegistry, type DatasetItem, type EvalQuery, type ModelCard } from "../lib/vision/evaluation";

delete process.env.THREADFLO_VISION_EVALUATION;
const gallery = { snapshotId: "gallery-fixed", checksum: "a".repeat(64) };
const business = "00000000-0000-4000-8000-000000000001";

function item(patch: Partial<DatasetItem> & Pick<DatasetItem, "id" | "sourceAssetId" | "designFamilyId">): DatasetItem {
  return { observationId: patch.id, referenceId: patch.id, referenceRevision: null, vectorSha256: null, labelSource: "self-declared", labelRevision: 1, evidenceClass: "declared", humanReviewed: true, condition: "colour", expectedId: "motif-a", novel: false, cannotAssess: false, ...patch };
}

function card(role: ModelCard["role"], checksum: string, patch: Partial<ModelCard> = {}): ModelCard {
  return { id: role, role, modelId: BASELINE_PIN.modelId, modelVersion: BASELINE_PIN.modelVersion, checkpointSha256: BASELINE_PIN.checkpointSha256, checkpointVerified: false, checkpointAttestation: "unverified", preprocessing: BASELINE_PIN.preprocessing, recipe: BASELINE_PIN.recipe, dimension: 384, datasetChecksum: checksum, gallerySnapshotId: gallery.snapshotId, galleryChecksum: gallery.checksum, threshold: null, ...patch };
}

const family = [item({ id: "a1", sourceAssetId: "photo-1", designFamilyId: "family-a" }), item({ id: "a2", sourceAssetId: "photo-2", designFamilyId: "family-a" })];
const first = assignSplits(family);
const registry = splitRegistry(first);
const withCrop = assignSplits([...family, item({ id: "a3", sourceAssetId: "photo-3", designFamilyId: "family-a" })], registry);
const withOther = assignSplits([...family, item({ id: "c1", sourceAssetId: "photo-9", designFamilyId: "family-c" })], registry);
const sharedPhoto = assignSplits([...family, item({ id: "b1", sourceAssetId: "photo-1", designFamilyId: "family-b" })], registry);
assert.equal(withCrop.find(row => row.id === "a1")?.split, first[0].split);
assert.equal(withCrop.find(row => row.id === "a3")?.split, first[0].split);
assert.equal(withOther.find(row => row.id === "a1")?.split, first[0].split);
assert.notEqual(withOther.find(row => row.id === "c1")?.split, "excluded");
assert.equal(sharedPhoto.find(row => row.id === "a1")?.split, first[0].split);
assert.equal(sharedPhoto.find(row => row.id === "b1")?.split, "excluded");
const otherRegistry = splitRegistry(assignSplits([item({ id: "d1", sourceAssetId: "photo-4", designFamilyId: "family-d" })]));
const merged = assignSplits([...family, item({ id: "d1", sourceAssetId: "photo-1", designFamilyId: "family-d" })], { version: 1, families: { ...registry.families, ...otherRegistry.families } });
for (const [id, familyId, publishedSplit] of [["a1", "family-a", registry.families["family-a"]], ["d1", "family-d", otherRegistry.families["family-d"]]] as const) {
  const actual = merged.find(row => row.id === id)?.split;
  if (publishedSplit === "holdout") assert.equal(actual, "holdout");
  else assert.notEqual(actual, "holdout");
}
assert.deepEqual(assignSplits(family, registry).map(row => row.split), first.map(row => row.split));
const manifest = datasetManifest(business, family, gallery);
const reviewed = datasetManifest(business, family.map(row => ({ ...row, labelRevision: 2 })), gallery);
assert.notEqual(reviewed.checksum, manifest.checksum);
assert.notEqual(datasetManifest("00000000-0000-4000-8000-000000000002", family, gallery).id, manifest.id);
assert.equal(datasetManifest("00000000-0000-4000-8000-000000000002", family, gallery).checksum, manifest.checksum);
assert.throws(() => datasetManifest(business, [item({ id: "k", sourceAssetId: "photo-k", designFamilyId: "family-k", evidenceClass: "keyless" }), item({ id: "r", sourceAssetId: "photo-r", designFamilyId: "family-r" })], gallery), /mixed_evidence/);
console.log("PASS published splits stay put when a family grows or two groups connect");

const labeled = labelsFromAssociations([
  item({ id: "crop-1", sourceAssetId: "photo-1", designFamilyId: "family-a", referenceId: "ref-1", referenceRevision: 1, vectorSha256: "abc", expectedId: "caller-label" }),
  item({ id: "crop-2", sourceAssetId: "photo-2", designFamilyId: "family-b", referenceId: "ref-2", expectedId: "caller-label" }),
], [
  { identityId: "identity-1", referenceId: "ref-1", referenceRevision: 1, vectorSha256: "abc", state: "accepted", confirmedBy: "reviewer-1", identityConfirmed: true, associationActive: true, evidenceEligible: true },
  { identityId: "identity-9", referenceId: "ref-1", referenceRevision: 1, vectorSha256: "abc", state: "accepted", confirmedBy: "reviewer-2", identityConfirmed: true, associationActive: true, evidenceEligible: true },
  { identityId: "identity-2", referenceId: "ref-2", referenceRevision: 1, vectorSha256: "def", state: "accepted", confirmedBy: "reviewer-1", identityConfirmed: false, associationActive: true, evidenceEligible: true },
]);
assert.equal(labeled[0].expectedId, null);
assert.equal(labeled[1].expectedId, null);
assert.equal(labeled[1].labelSource, null);
const pins = { identityId: "identity-1", referenceId: "ref-1", referenceRevision: 1, vectorSha256: "abc", state: "accepted" as const, confirmedBy: "reviewer-1", identityConfirmed: true, associationActive: true, evidenceEligible: true };
const pinned = item({ id: "crop-ok", sourceAssetId: "photo-1", designFamilyId: "family-a", referenceId: "ref-1", referenceRevision: 1, vectorSha256: "abc", expectedId: "caller-label" });
const [kept] = labelsFromAssociations([pinned], [pins]);
assert.equal(kept.expectedId, "identity-1");
assert.equal(kept.labelSource, "confirmed-association");
for (const patch of [{ referenceRevision: null }, { vectorSha256: null }, { referenceRevision: 2 }, { vectorSha256: "nope" }] as const) {
  const [row] = labelsFromAssociations([item({ ...pinned, ...patch })], [pins]);
  assert.equal(row.expectedId, null);
  assert.equal(row.labelSource, null);
}
for (const link of [{ ...pins, associationActive: false }, { ...pins, identityConfirmed: false }]) {
  const [row] = labelsFromAssociations([pinned], [link]);
  assert.equal(row.expectedId, null);
  assert.equal(row.labelSource, null);
}
assert.equal(adaptPhase4Association({ identityId: "identity-1", identityStatus: "proposed", referenceId: "ref-1", associationState: "accepted", supersededAt: null, referenceRevision: 1, vectorSha256: "abc", evidenceEligible: true, confirmedBy: "reviewer-1" }), null);
assert.equal(adaptPhase4Association({ identityId: "identity-1", identityStatus: "confirmed", referenceId: "ref-1", associationState: "accepted", supersededAt: "2026-01-01T00:00:00Z", referenceRevision: 1, vectorSha256: "abc", evidenceEligible: true, confirmedBy: "reviewer-1" }), null);
console.log("PASS a caller label is cleared unless the association is confirmed and uncontested");

const keylessQueries: EvalQuery[] = [
  { id: "q1", split: "holdout", familyId: "family-a", condition: "colour", expectedId: "reference-2", expectedIdSpace: "gallery-reference", novel: false, cannotAssess: false, rankedIds: ["reference-2"], rankedIdSpace: "gallery-reference", latencyMs: 12, latencySource: "fixture" },
  { id: "q2", split: "holdout", familyId: "family-b", condition: "blur", expectedId: null, expectedIdSpace: "gallery-reference", novel: true, cannotAssess: false, rankedIds: [], rankedIdSpace: "gallery-reference", latencyMs: 40, latencySource: "fixture" },
  { id: "q3", split: "holdout", familyId: "family-c", condition: "lighting", expectedId: null, expectedIdSpace: "gallery-reference", novel: false, cannotAssess: false, rankedIds: ["wrong"], rankedIdSpace: "gallery-reference", latencyMs: 18, latencySource: "worker" },
  { id: "q4", split: "holdout", familyId: "family-d", condition: "scale", expectedId: "identity-1", expectedIdSpace: "motif-identity", novel: false, cannotAssess: false, rankedIds: ["reference-2"], rankedIdSpace: "gallery-reference", latencyMs: 4, latencySource: "fixture" },
];
const report = evaluateRetrieval(keylessQueries, "keyless");
assert.equal(report.sareeAccuracy, EMPIRICAL_GAP);
assert.equal(report.rankedIdSpace, "gallery-reference");
assert.equal(report.holdout.recallAt1.hit, 1);
assert.equal(report.holdout.falseMatches.count, 1);
assert.equal(report.holdout.novelAbstention.abstained, 1);
assert.equal(report.holdout.assessableCoverage.assessable, 4);
assert.equal(report.holdout.answerCoverage.answered, 2);
assert.equal(report.holdout.abstentionRate.abstained, 1);
assert.equal(report.holdout.accuracyOnAnswered.correct, 1);
assert.equal(report.holdout.unmapped, 1);
assert.equal(report.holdout.latencyMs.fixtureP95, 40);
assert.equal(report.holdout.latencyMs.workerP95, 18);
console.log(`EXAMPLE ${JSON.stringify({ sareeAccuracy: report.sareeAccuracy, engineeringOnly: report.engineeringOnly, recallAt1: report.holdout.recallAt1, falseMatches: report.holdout.falseMatches, unmapped: report.holdout.unmapped, latencyMs: report.holdout.latencyMs })}`);
console.log("PASS reference ids are not scored against motif identity ids");

const declared = compareModels(card("baseline", manifest.checksum), card("candidate", manifest.checksum, { checkpointVerified: true }));
assert.equal(declared.comparable, false);
const attested = compareModels(card("baseline", manifest.checksum), card("candidate", manifest.checksum, { checkpointVerified: true, checkpointAttestation: "worker-execution", checkpointSha256: "c".repeat(64) }));
assert.equal(attested.comparable, true);
const refused = promotionGate({ evidenceClass: "declared", holdoutAnswered: 30, holdoutFamilies: 5, comparison: attested, approval: { actorId: "reviewer", decision: "approve", independent: true }, rollbackCompatible: true });
assert.equal(refused.decision, "refused");
assert.equal(refused.reasons.includes("verification_unavailable"), true);
assert.equal(refused.activatesProduction, false);
assert.equal(refused.attributesAccepted, false);
assert.equal(refused.sareeAccuracy, EMPIRICAL_GAP);
assert.equal(evaluationEnabled(), false);
assert.equal(BASELINE_PIN.modelId, DINO_MODEL);
assert.equal(BASELINE_PIN.modelVersion, DINO_VERSION);
assert.equal(BASELINE_PIN.preprocessing, DINO_PREPROCESS);
assert.equal(BASELINE_PIN.checkpointSha256, DINO_CHECKPOINT_SHA256);
console.log("PASS self-declared authorization cannot open research approval");
