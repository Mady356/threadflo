import assert from "node:assert/strict";
import { planVisionSpecialist, visionSpecialistPlan, VISION_SPECIALISTS } from "../lib/intelligence/improvement/specialist-plan";

const blocked = { canonicalGatePassed: false, localizedEmbeddingAvailable: false, trainingRightsVerified: false };
const verified = { canonicalGatePassed: true, localizedEmbeddingAvailable: true, trainingRightsVerified: true };

assert.equal(planVisionSpecialist("colour.primary", blocked).status, "measurement_baseline_only");
assert.equal(planVisionSpecialist("category", blocked).status, "blocked_unverified_dataset");
assert.equal(planVisionSpecialist("category", verified).status, "offline_candidate_only");
assert.equal(planVisionSpecialist("neckline.shape", { ...verified, localizedEmbeddingAvailable: false }).status, "blocked_localization");
assert.equal(planVisionSpecialist("motif.family", verified).status, "blocked_multilabel_training");
assert.equal(planVisionSpecialist("motif.layout", verified).status, "blocked_multilabel_training");
assert.equal(planVisionSpecialist("work.appearance", verified).status, "blocked_multilabel_training");
assert.equal(planVisionSpecialist("pattern.family", { ...verified, trainingRightsVerified: false }).status, "blocked_unverified_dataset");
assert.deepEqual(
  new Set(visionSpecialistPlan().map((p) => p.id)),
  new Set(Object.keys(VISION_SPECIALISTS)),
);
for (const plan of visionSpecialistPlan(
  Object.fromEntries(Object.keys(VISION_SPECIALISTS).map((id) => [id, verified])),
)) {
  assert.equal(plan.productionEnabled, false, "readiness cannot self-authorize production");
}
assert.throws(() => planVisionSpecialist("unknown-model" as never), /Unknown Vision specialist/);
console.log("Vision specialist readiness policy: all checks passed");
