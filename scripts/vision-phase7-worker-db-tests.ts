import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./vision-real-schema-harness";
import { B, E, OWNER, seedPhase7Fixture, seedPhase7Reference } from "./vision-phase7-db-fixture";
import { BASELINE_PIN, EMPIRICAL_GAP } from "../lib/vision/evaluation";
import { attestWorkerExecution } from "../lib/vision/verified-evaluation";
import { runMotifFeatureJob } from "../lib/server/motif-feature-job";
import { embedPinnedRegion } from "../lib/visual-decomposition/pretrained";
import type { GarmentJob } from "../lib/server/garment-queue";
import { featureJobKey } from "../lib/vision/motif-gallery";

async function main() {
  const cluster = await startCluster("phase7_worker_evidence");
  if (typeof cluster === "string") { console.log(`BLOCKED native PG17 worker evidence: ${cluster}`); process.exitCode = 2; return; }
  const client = cluster.client;
  const q = async (sql: string, values: unknown[] = []) => (await client.query(sql, values)).rows;
  const one = async (sql: string, values: unknown[] = []) => (await q(sql, values))[0];
  try {
    await client.query(PLATFORM);
    for (const file of await migrationFiles(true)) await client.query(await migrationText(file));
    assert.equal((await one("show server_version_num")).server_version_num.slice(0, 2), "17");
    await seedPhase7Fixture(client);
    const bytes = await readFile("fixtures/visual-decomposition/kurta_front.png");
    const photoSha = createHash("sha256").update(bytes).digest("hex");
    const source = await seedPhase7Reference(client, 1100, { photoSha });
    const input = { kind: "motif_feature", businessId: B, userId: OWNER, role: "owner", sessionId: source.session, assetId: source.asset, observationId: source.observation, revision: 1, sha256: photoSha, box: { x: 0, y: 0, width: 224, height: 224 } };
    const key = featureJobKey(source.observation, 1);
    await one("select public.enqueue_motif_feature_job($1,$2,$3,$4,$5::jsonb)", [source.job, B, source.session, key, JSON.stringify(input)]);
    let job = (await one("select public.claim_garment_job('phase7-native-worker',60,$1) j", [source.job])).j as GarmentJob;
    const publish = async (operation: string, values: any) => {
      const saved = await one("select public.publish_garment_job($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,null,null) ok", [job.id, job.claim_token, job.job_key, operation, values.status ?? "processing", JSON.stringify(values.stages ?? []), JSON.stringify(values.output ?? null), values.error ?? null]);
      assert.equal(saved.ok, true);
    };
    // First attempt fails through the genuine worker publication path. Missing timing remains null.
    await runMotifFeatureJob(job, { signal: new AbortController().signal, publish }, async () => null, async () => bytes);
    const failed = await one("select * from visual_pipeline_runs where id=$1", [job.id]);
    assert.equal(failed.status, "failed");
    assert.equal(failed.output.status, "not_run");
    assert.equal(failed.output.modelExecution.elapsedMs, null);
    const history = await q("select * from vision_model_execution_evidence where job_id=$1", [job.id]);
    assert.equal(history.length, 1);
    assert.equal(history[0].status, "unavailable");
    assert.equal((await one("select public.retry_garment_job($1,$2) ok", [B, job.id])).ok, true);
    // Backoff behavior is tested separately; allow this disposable fixture's scheduled retry immediately.
    await q("update visual_pipeline_runs set next_attempt_at=clock_timestamp() where id=$1", [job.id]);
    job = (await one("select public.claim_garment_job('phase7-recovery-worker',60,$1) j", [job.id])).j;
    assert.equal(job.attempts, 2);
    const actual = process.argv.includes("--actual-worker");
    if (actual) {
      await runMotifFeatureJob(job, { signal: new AbortController().signal, publish }, embedPinnedRegion, async sourceInput => {
        assert.equal(sourceInput.sha256, photoSha);
        return bytes;
      });
      const complete = await one("select * from visual_pipeline_runs where id=$1", [job.id]);
      assert.equal(complete.status, "needs_review");
      assert.equal(complete.output.status, "extracted");
      assert.equal(complete.output.modelExecution.status, "succeeded");
      assert.equal(complete.output.modelExecution.jobAttempt, 2);
      assert.ok(complete.output.modelExecution.elapsedMs > 0);
      const ref = (await one("select public.save_motif_reference($1,$2,$3,'owner',$4,'phase7-actual-worker-reference',$5,'Checked-in engineering fixture') r", [randomUUID(), B, OWNER, source.session, source.observation])).r;
      const loaded = (await one("select public.load_reference_evidence($1,$2,$3) e", [B, E, ref.id])).e;
      const attested = attestWorkerExecution(loaded.job, { ...loaded, id: loaded.referenceId });
      assert.equal(attested.available, true);
      assert.equal(attested.latency, "measured");
      assert.equal(loaded.job.modelExecutionEvidence.executionId, complete.output.modelExecution.executionId);
      const outputPath = process.argv.find(arg => arg.startsWith("--output="))?.slice("--output=".length) || "docs/vision/phase7-native-worker-measurement.json";
      await writeFile(outputPath, JSON.stringify({ evidenceClass: "engineering-fixture", empiricalTesting: "NOT_RUN", sareeAccuracy: EMPIRICAL_GAP, measuredAt: new Date().toISOString(), photographSha256: photoSha, model: BASELINE_PIN, jobId: job.id, attempts: 2,
        queueTiming: { createdAt: complete.created_at, firstClaimedAt: failed.started_at, firstQueueWaitMs: new Date(failed.started_at).getTime() - new Date(complete.created_at).getTime(), retryClaimedAt: job.started_at, retryBackoffAdvancedByFixture: true, note: "Observed enqueue-to-first-claim timestamp difference; reported separately from model-only execution. Fixture advances the scheduled retry, so this is not a backoff-latency benchmark." },
        failedMeasurement: history[0].document, modelExecution: complete.output.modelExecution, attestation: attested, note: "Full integrated disposable PostgreSQL 17 schema and leased publication. Source bytes supplied by an authorized checked-in engineering fixture loader, not signed-in storage/camera or merchant evidence." }, null, 2) + "\n");
      console.log(`PASS actual pinned DINOv2 on native PG17: job attempt2, ${complete.output.modelExecution.elapsedMs.toFixed(3)} ms model-only, exact persisted attestation; empirical NOT RUN`);
    } else {
      await runMotifFeatureJob(job, { signal: new AbortController().signal, publish }, async () => null, async () => bytes);
    }
    assert.equal((await q("select * from vision_model_execution_evidence where job_id=$1", [job.id])).length, 2, "retry appends and preserves the first attempt");
    await assert.rejects(q("update vision_model_execution_evidence set status='succeeded' where job_id=$1", [job.id]), /model_execution_immutable/);
    await assert.rejects(q("delete from vision_model_execution_evidence where job_id=$1", [job.id]), /model_execution_immutable/);
    await assert.rejects(q("truncate vision_model_execution_evidence"), /model_execution_immutable/);
    for (const role of ["anon", "authenticated", "service_role"]) {
      await q(`set role ${role}`);
      await assert.rejects(q("insert into vision_model_execution_evidence select * from vision_model_execution_evidence limit 1"), /permission denied/);
      if (role !== "service_role") {
        await assert.rejects(q("select * from vision_model_execution_evidence"), /permission denied/);
        await assert.rejects(q("select public.load_reference_evidence($1,$2,$3)", [B, E, source.reference]), /permission denied/);
      }
      await q("reset role");
    }
    assert.equal((await one("select public.load_reference_evidence($1,$2,$3) e", [randomUUID(), E, source.reference])).e.found, false);
    for (const [n, correction] of [[1300, "revision"], [1400, "removed"]] as const) {
      const changed = await seedPhase7Reference(client, n);
      const changedInput = { ...input, sessionId: changed.session, assetId: changed.asset, observationId: changed.observation, sha256: changed.sha };
      await one("select public.enqueue_motif_feature_job($1,$2,$3,$4,$5::jsonb)", [changed.job, B, changed.session, featureJobKey(changed.observation, 1), JSON.stringify(changedInput)]);
      const changedJob = (await one("select public.claim_garment_job('phase7-source-change',60,$1) j", [changed.job])).j as GarmentJob;
      if (correction === "revision") await q("update vision_region_observations set revision=2 where id=$1", [changed.observation]);
      else await q("delete from vision_region_observations where id=$1", [changed.observation]);
      const changedPublish = async (operation: string, values: any) => {
        assert.equal((await one("select public.publish_garment_job($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,null,null) ok", [changedJob.id, changedJob.claim_token, changedJob.job_key, operation, values.status, "[]", JSON.stringify(values.output), values.error ?? null])).ok, true);
      };
      await runMotifFeatureJob(changedJob, { signal: new AbortController().signal, publish: changedPublish }, async () => { throw new Error("must not execute changed source"); }, async () => null);
      const terminal = await one("select status,output from visual_pipeline_runs where id=$1", [changedJob.id]);
      assert.equal(terminal.status, "needs_review", `${correction} source finishes with an explicit terminal refusal`);
      assert.equal(terminal.output.status, "not_run");
      const audit = await one("select * from vision_model_execution_evidence where job_id=$1", [changedJob.id]);
      assert.equal(audit.status, "unavailable");
      assert.equal(audit.revision, 1, "audit retains the queued revision instead of relabeling it with the correction");
      assert.equal(audit.original_sha256, changed.sha);
      assert.equal(audit.document.elapsedMs, null);
      await assert.rejects(q("update visual_pipeline_runs set output=output||'{\"status\":\"extracted\"}'::jsonb where id=$1", [changedJob.id]), /model_execution_source/);
    }
    console.log("PASS full-chain native PG17: missing measurements unavailable, failed job recovery appends each attempt, audit rows immutable including TRUNCATE, clients/service cannot insert, cross-business evidence unavailable");
    console.log("PASS revised or removed source completes not_run/needs_review with original append-only unavailable evidence; stale source cannot publish extracted output");
  } finally { await cluster.stop(); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
