import assert from "node:assert/strict";
import { DINO_CHECKPOINT_SHA256, DINO_MODEL, DINO_PREPROCESS, DINO_VERSION } from "../lib/visual-decomposition/pretrained";
import { BASELINE_PIN, EMPIRICAL_GAP, assignSplits, compareModels, datasetManifest, evaluateRetrieval, evaluationEnabled, labelsFromAssociations, promotionGate, type DatasetItem, type EvalQuery, type ModelCard } from "../lib/vision/evaluation";

delete process.env.THREADFLO_VISION_EVALUATION;
const gallery = { snapshotId: "gallery-fixed", checksum: "a".repeat(64) };

function item(patch: Partial<DatasetItem> & Pick<DatasetItem, "id" | "sourceAssetId" | "designFamilyId">): DatasetItem {
  return { referenceId: patch.id, observationId: patch.id, evidenceClass: "authorized", authorized: true, humanReviewed: true, condition: "colour", expectedId: "motif-a", novel: false, cannotAssess: false, ...patch };
}

function card(role: ModelCard["role"], checksum: string, patch: Partial<ModelCard> = {}): ModelCard {
  return { id: role, role, modelId: BASELINE_PIN.modelId, modelVersion: BASELINE_PIN.modelVersion, checkpointSha256: BASELINE_PIN.checkpointSha256, checkpointVerified: true, preprocessing: BASELINE_PIN.preprocessing, recipe: BASELINE_PIN.recipe, dimension: 384, datasetChecksum: checksum, gallerySnapshotId: gallery.snapshotId, galleryChecksum: gallery.checksum, threshold: null, ...patch };
}

const shared = [
  item({ id: "a1", sourceAssetId: "photo-1", designFamilyId: "family-a" }),
  item({ id: "a2", sourceAssetId: "photo-2", designFamilyId: "family-a" }),
  item({ id: "b1", sourceAssetId: "photo-1", designFamilyId: "family-b" }),
  item({ id: "draft", sourceAssetId: "photo-9", designFamilyId: "family-z", authorized: false }),
];
const assigned = assignSplits(shared);
const familyA = new Set(assigned.filter(row => row.designFamilyId === "family-a").map(row => row.split));
assert.equal(familyA.size, 1);
assert.equal(assigned.find(row => row.id === "b1")?.split, assigned.find(row => row.id === "a1")?.split);
assert.equal(assigned.find(row => row.id === "draft")?.split, "excluded");
assert.deepEqual(assignSplits(shared).map(row => [row.id, row.split]), assigned.map(row => [row.id, row.split]));
const manifest = datasetManifest(shared, gallery);
assert.equal(datasetManifest(shared, gallery).checksum, manifest.checksum);
assert.throws(() => datasetManifest([item({ id: "k", sourceAssetId: "photo-k", designFamilyId: "family-k", evidenceClass: "keyless" }), item({ id: "r", sourceAssetId: "photo-r", designFamilyId: "family-r" })], gallery), /mixed_evidence/);
console.log("PASS splits keep a family and a photograph together");

const labeled = labelsFromAssociations([
  item({ id: "crop-1", sourceAssetId: "photo-1", designFamilyId: "family-a", referenceId: "ref-1", expectedId: null }),
  item({ id: "crop-2", sourceAssetId: "photo-2", designFamilyId: "family-b", referenceId: "ref-2", expectedId: null }),
], [
  { identityId: "identity-1", referenceId: "ref-1", referenceRevision: 1, vectorSha256: "abc", state: "accepted", confirmedBy: "reviewer-1" },
  { identityId: "identity-2", referenceId: "ref-2", referenceRevision: 1, vectorSha256: "def", state: "proposed", confirmedBy: null },
  { identityId: "identity-3", referenceId: "ref-1", referenceRevision: 1, vectorSha256: "abc", state: "accepted", confirmedBy: "reviewer-2" },
]);
assert.equal(labeled[0].expectedId, null);
assert.equal(labeled[1].expectedId, null);
console.log("PASS only an uncontested accepted association can label a crop");

const keylessQueries: EvalQuery[] = [
  { id: "q1", split: "holdout", familyId: "family-a", condition: "colour", expectedId: "reference-2", novel: false, cannotAssess: false, rankedIds: ["reference-2"], latencyMs: 12 },
  { id: "q2", split: "holdout", familyId: "family-b", condition: "blur", expectedId: null, novel: true, cannotAssess: false, rankedIds: [], latencyMs: 40 },
  { id: "q3", split: "holdout", familyId: "family-c", condition: "lighting", expectedId: null, novel: false, cannotAssess: false, rankedIds: ["wrong"], latencyMs: 18 },
  { id: "q4", split: "development", familyId: "family-a", condition: "scale", expectedId: "reference-2", novel: false, cannotAssess: true, rankedIds: [], latencyMs: 9 },
];
const report = evaluateRetrieval(keylessQueries, "keyless");
assert.equal(report.sareeAccuracy, EMPIRICAL_GAP);
assert.equal(report.engineeringOnly, true);
assert.equal(report.holdout.recallAt1.hit, 1);
assert.equal(report.holdout.falseMatches.count, 1);
assert.equal(report.holdout.novelAbstention.abstained, 1);
assert.equal(report.holdout.coverage.answered, 3);
assert.equal(report.holdout.robustness.blur.total, 0);
assert.equal(report.holdout.latencyMs.p95, 40);
console.log(`EXAMPLE ${JSON.stringify({ sareeAccuracy: report.sareeAccuracy, engineeringOnly: report.engineeringOnly, holdout: report.holdout.recallAt1, falseMatches: report.holdout.falseMatches, novelAbstention: report.holdout.novelAbstention, latencyMs: report.holdout.latencyMs })}`);
console.log("PASS keyless retrieval metrics stay separate from saree accuracy");

const comparison = compareModels(card("baseline", manifest.checksum), card("candidate", manifest.checksum, { checkpointSha256: "c".repeat(64) }));
assert.equal(comparison.comparable, true);
assert.equal(compareModels(card("baseline", manifest.checksum), card("candidate", manifest.checksum, { gallerySnapshotId: "other" })).comparable, false);
assert.equal(compareModels(card("baseline", manifest.checksum), card("candidate", manifest.checksum, { checkpointVerified: false })).comparable, false);
const refused = promotionGate({ evidenceClass: "keyless", holdoutAnswered: 30, holdoutFamilies: 5, comparison, approval: { actorId: "reviewer", decision: "approve" }, rollbackModelCardId: "baseline" });
assert.equal(refused.decision, "refused");
assert.equal(refused.sareeAccuracy, EMPIRICAL_GAP);
assert.equal(refused.attributesAccepted, false);
const opened = promotionGate({ evidenceClass: "authorized", holdoutAnswered: 30, holdoutFamilies: 5, comparison, approval: { actorId: "reviewer", decision: "approve" }, rollbackModelCardId: "baseline" });
assert.equal(opened.decision, "research_approved");
assert.equal(opened.researchOnly, true);
assert.equal(opened.activatesProduction, false);
assert.equal(opened.sareeAccuracy, EMPIRICAL_GAP);
assert.equal(evaluationEnabled(), false);
assert.equal(BASELINE_PIN.modelId, DINO_MODEL);
assert.equal(BASELINE_PIN.modelVersion, DINO_VERSION);
assert.equal(BASELINE_PIN.preprocessing, DINO_PREPROCESS);
assert.equal(BASELINE_PIN.checkpointSha256, DINO_CHECKPOINT_SHA256);
console.log("PASS a research gate can open on declared evidence and still cannot change production");
