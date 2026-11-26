import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { BASELINE_PIN, EMPIRICAL_GAP, binomialUncertainty, evaluateRetrieval, type EvalQuery } from "../lib/vision/evaluation";
import { attestWorkerExecution, type StoredReference, type StoredWorkerJob } from "../lib/vision/verified-evaluation";
import { MODEL_EXECUTION_SCHEMA, verifiedModelExecution, type ModelExecution } from "../lib/vision/worker-execution";
import { runMotifFeatureJob } from "../lib/server/motif-feature-job";
import { embedPinnedRegion, PinnedRegionExecutionFailure } from "../lib/visual-decomposition/pretrained";
import type { GarmentJob } from "../lib/server/garment-queue";

// Contract fixtures only. The optional --actual-worker path below records a separate genuine model pass.
const B = randomUUID(), jobId = randomUUID();
const measurement: ModelExecution = { schema: MODEL_EXECUTION_SCHEMA, executionId: randomUUID(), jobId, jobAttempt: 1, ...BASELINE_PIN,
  measurement: "synchronized-forward-pass", timer: "perf_counter_ns", device: "cpu", startedAt: "2026-11-23T12:00:00.000Z", endedAt: "2026-11-23T12:00:00.020Z", elapsedMs: 20, status: "succeeded", error: null };
const reference: StoredReference = { id: "ref", businessId: B, entityId: "entity", observationId: "observation", originalSha256: "photo-sha", revision: 1, vectorSha256: "vector-sha", removedAt: null, sessionAbandoned: false, linkActive: true, photoCurrent: true, regionCurrent: true, source: "dinov2-worker", checkpointVerified: true, checkpointSha256: BASELINE_PIN.checkpointSha256 };
const job: StoredWorkerJob = { id: jobId, businessId: B, attempt: 1, status: "needs_review", observationId: "observation", revision: 1, assetSha256: "photo-sha", vectorSha256: "vector-sha", output: { status: "extracted", checkpointVerified: true, checkpointSha256: BASELINE_PIN.checkpointSha256, latencyMs: 9999, modelExecution: measurement }, modelExecutionEvidence: measurement };

async function main() {
  const attested = attestWorkerExecution(job, reference);
  assert.equal(attested.latency, "measured");
  if (attested.latency === "measured") assert.equal(attested.modelOnlyElapsedMs, 20);
  assert.equal(attestWorkerExecution({ ...job, modelExecutionEvidence: null }, reference).latency, "unavailable", "output alone is not immutable measurement evidence");
  assert.equal(attestWorkerExecution({ ...job, status: "failed" }, reference).available, false);
  assert.equal(attestWorkerExecution({ ...job, output: { ...job.output, modelExecution: { ...measurement, status: "failed", error: "model_forward_failed" } } }, reference).available, false);
  assert.equal(attestWorkerExecution({ ...job, attempt: 2 }, reference).latency, "unavailable");
  for (const patch of [{ jobId: "other-job" }, { checkpointSha256: "bad" }, { elapsedMs: NaN }, { startedAt: null }, { status: "failed" }, { timer: "Date.now" }]) {
    assert.equal(verifiedModelExecution({ ...measurement, ...patch }, { id: jobId, attempt: 1 }), null);
  }
  const unit = Array.from({ length: 384 }, (_, i) => i === 0 ? 1 : 0);
  const workerJob: GarmentJob = {
    id: jobId, business_id: B, image_id: null, capture_run_id: null,
    job_key: `motif-feature:observation:1:${BASELINE_PIN.modelId}@${BASELINE_PIN.modelVersion}:${BASELINE_PIN.preprocessing}:${BASELINE_PIN.recipe}`,
    job_input: {
      kind: "motif_feature", businessId: B, userId: randomUUID(), role: "owner", businessGroupId: randomUUID(), isDemo: true,
      sessionId: randomUUID(), observationId: "observation", revision: 1, assetId: randomUUID(), sha256: "photo-sha",
      box: { x: 0, y: 0, width: 224, height: 224 },
    },
    output: null, status: "processing", stages: [], attempts: 1, claim_token: randomUUID(), worker_id: "phase7-fixture-worker",
    lease_until: "2026-11-23T12:01:00.000Z", started_at: "2026-11-23T12:00:00.000Z", created_at: "2026-11-23T12:00:00.000Z",
    completed_at: null, error: null, attempt_history: [{ event: "claimed", attempt: 1, worker: "phase7-fixture-worker", at: "2026-11-23T12:00:00.000Z" }],
  };
  let published: any[] = [];
  const context = { signal: new AbortController().signal, publish: async (_: string, value: unknown) => { published.push(value); } };
  await runMotifFeatureJob(workerJob, context, async () => null, async () => Buffer.from("fixture"));
  assert.equal(published[0].output.status, "not_run");
  assert.equal(published[0].output.modelExecution.elapsedMs, null);
  published = [];
  await runMotifFeatureJob(workerJob, context, async () => { throw new PinnedRegionExecutionFailure({ ...measurement, status: "failed", error: "model_forward_failed" }); }, async () => Buffer.from("fixture"));
  assert.equal(published[0].output.status, "not_run");
  assert.equal(published[0].output.vector, null);
  assert.equal(published[0].output.modelExecution.status, "failed");
  published = [];
  await runMotifFeatureJob(workerJob, context, async () => ({ vector: unit, ...BASELINE_PIN, source: "dinov2-worker", device: "cpu", checkpointVerified: true, modelExecution: { ...measurement, status: "failed", error: "model_forward_failed" } }), async () => Buffer.from("fixture"));
  assert.equal(published[0].output.status, "not_run", "a failed execution cannot smuggle an otherwise valid vector into successful evidence");
  const q = (id: string, patch: Partial<EvalQuery> = {}): EvalQuery => ({ id, split: "holdout", familyId: "family-a", condition: "lighting", expectedId: "identity-a", expectedIdSpace: "motif-identity", novel: false, cannotAssess: false, rankedIds: ["identity-a"], rankedIdSpace: "motif-identity", latencyMs: null, latencySource: "unavailable", ...patch });
  const metrics = evaluateRetrieval([q("hit"), q("rank2", { rankedIds: ["wrong", "identity-a"], familyId: "family-b", condition: "blur" }), q("unresolved", { unresolved: true, rankedIds: ["unresolved-ranking"] }), q("novel", { novel: true, expectedId: null, rankedIds: [] }), q("novel-false", { novel: true, expectedId: null, rankedIds: ["wrong"] }), q("excluded", { cannotAssess: true, exclusionReason: "source_removed" })], "declared", 2);
  assert.deepEqual(metrics.holdout.recallAt1, { hit: 1, total: 3 });
  assert.deepEqual(metrics.holdout.recallAtK, { k: 2, hit: 2, total: 3 });
  assert.deepEqual(metrics.holdout.falseMatches, { count: 2, total: 5 });
  assert.deepEqual(metrics.holdout.novelAbstention, { abstained: 1, total: 2 });
  assert.deepEqual(metrics.holdout.unresolvedCandidateRate, { unresolved: 1, total: 5 });
  assert.deepEqual(metrics.holdout.exclusionRate, { excluded: 1, total: 6 });
  assert.deepEqual(metrics.holdout.assessableCoverage, { assessable: 5, total: 6 });
  assert.equal(metrics.holdout.byDesignFamily["family-b"].recallAtK.hit, 1);
  assert.equal(metrics.holdout.byPhotographicCondition.blur.recallAt1.hit, 0);
  assert.equal(metrics.holdout.latencyMs.workerP95, null);
  assert.equal(metrics.holdout.uncertainty.recallAt1.total, 3);
  assert.ok(metrics.holdout.uncertainty.recallAt1.upper! > metrics.holdout.uncertainty.recallAt1.lower!);
  assert.equal(binomialUncertainty(0, 0).rate, null);
  assert.equal(metrics.sareeAccuracy, EMPIRICAL_GAP);
  assert.equal(metrics.scoreInterpretation, "uncalibrated_ranking");
  console.log("PASS Phase7 worker failures, exact job/attempt lineage, immutable measurement requirement, real roster denominators, recall@K, false matches, novel abstention, unresolved rankings, family/condition metrics and uncertainty (engineering fixtures)");

  if (process.argv.includes("--actual-worker")) {
    const filename = "fixtures/visual-decomposition/kurta_front.png";
    const bytes = await readFile(filename), started = performance.now();
    const actual = await embedPinnedRegion(bytes, { x: 0, y: 0, width: 224, height: 224 }, { executionId: randomUUID(), jobId, jobAttempt: 1 });
    assert.ok(actual?.checkpointVerified && actual.modelExecution, "the genuine pinned worker must return verified timing");
    assert.equal(actual.modelExecution.status, "succeeded");
    assert.equal(actual.modelExecution.jobId, jobId);
    assert.ok(actual.modelExecution.elapsedMs! > 0);
    const evidence = { evidenceClass: "engineering-fixture", empiricalTesting: "NOT_RUN", realSareeAccuracy: EMPIRICAL_GAP,
      photograph: { filename, sha256: createHash("sha256").update(bytes).digest("hex"), authorization: "checked-in engineering fixture" },
      measuredAt: new Date().toISOString(), subprocessIncludingStartupMs: performance.now() - started, modelExecution: actual.modelExecution,
      note: "Actual pinned DINOv2 forward pass on the checked-in kurta fixture. Not a real-saree evaluation, camera test, employee journey or production benchmark." };
    const outputPath = process.argv.find(arg => arg.startsWith("--output="))?.slice("--output=".length) || "docs/vision/phase7-worker-fixture-measurement.json";
    await writeFile(outputPath, JSON.stringify(evidence, null, 2) + "\n");
    console.log(`PASS actual pinned worker fixture: ${actual.modelExecution.elapsedMs!.toFixed(3)} ms model-only on ${actual.modelExecution.device}; empirical evaluation NOT RUN`);
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
