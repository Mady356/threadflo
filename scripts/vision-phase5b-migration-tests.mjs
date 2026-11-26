import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { STUB_SCHEMA, id, seedReference } from "./vision-motif-identity-fixture.mjs";
import { attestWorkerExecution, runVerifiedEvaluation } from "../lib/vision/verified-evaluation.ts";
import { BASELINE_PIN } from "../lib/vision/evaluation.ts";

const names = (await readdir(new URL("../supabase/migrations/", import.meta.url))).filter(name => /^1(0[5-9]|1[0-6])_/.test(name)).sort();
assert.deepEqual(names, [
  "105_vision_capture_sessions.sql", "106_vision_region_observations.sql", "107_vision_region_specialist_evidence.sql",
  "108_vision_motif_reference_gallery.sql", "109_vision_motif_identities.sql", "110_vision_evaluation_learning.sql",
  "111_vision_product_motif_links.sql", "112_vision_verified_evaluation.sql", "113_vision_attribute_promotions.sql",
  "114_vision_verified_evaluation_trust.sql", "115_vision_function_grants.sql", "116_vision_live_gallery_eligibility.sql",
]);
assert.equal(new Set(names.map(name => name.slice(0, 3))).size, names.length, "one migration per version");
const business = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const entity = "00000000-0000-4000-8000-000000000020";
const actor = "00000000-0000-4000-8000-000000000010";
const reviewer = "00000000-0000-4000-8000-000000000011";

function checksum(families) {
  const body = Object.keys(families).sort().map(key => `${key}:${families[key]}`).join(",");
  return createHash("sha256").update(`threadflo.eval-registry.v1|1|${body}`).digest("hex");
}
function crop(id, family, asset, split) {
  return { id, designFamilyId: family, sourceAssetId: asset, observationId: id, referenceId: id, referenceRevision: 1, vectorSha256: "abc", labelSource: "confirmed-association", labelRevision: 1, sourceGroupId: family, split, condition: "colour", expectedId: "identity", novel: false, evidenceClass: "declared", cannotAssess: false };
}
function document(families, items) {
  return { schema: "threadflo.eval-dataset.v1", entityId: entity, gallerySnapshotId: "gallery-fixed", galleryChecksum: "a".repeat(64), threshold: null, registry: { version: 1, families }, registryChecksum: checksum(families), items };
}

const db = new PGlite({ extensions: { pgcrypto } });
await db.waitReady;
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; ${STUB_SCHEMA}`);
  for (const name of ["108_vision_motif_reference_gallery.sql", "109_vision_motif_identities.sql", "110_vision_evaluation_learning.sql", "112_vision_verified_evaluation.sql", "114_vision_verified_evaluation_trust.sql"]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));
  }
  const galleryChecksum = "a".repeat(64);
  await db.query("insert into vision_motif_gallery_snapshots(id,business_id,checksum,document,created_by) values ($1,$2,$3,$4::jsonb,$5)", ["gallery-fixed", business, galleryChecksum, JSON.stringify({ entityId: entity, checksum: galleryChecksum }), actor]);
  await db.query("insert into vision_motif_gallery_snapshots(id,business_id,checksum,document,created_by) values ($1,$2,$3,$4::jsonb,$5)", ["gallery-two", business, "b".repeat(64), JSON.stringify({ entityId: entity, checksum: "b".repeat(64) }), actor]);
  await db.query("insert into vision_motif_gallery_snapshots(id,business_id,checksum,document,created_by) values ($1,$2,$3,$4::jsonb,$5)", ["gallery-foreign", other, "c".repeat(64), JSON.stringify({ entityId: entity, checksum: "c".repeat(64) }), actor]);
  const seeded = await seedReference((sql, params) => db.query(sql, params), { ref: id(70), base: 3000, business, entity, owner: actor });
  await db.query("update vision_capture_sessions set workflow='abandoned' where id=$1", [seeded.session]);
  await db.query("insert into visual_pipeline_runs(id,business_id,pipeline_version,status,job_key,job_input,output) values ($1,$2,'motif','needs_review',$3,$4::jsonb,$5::jsonb)", [id(3010), business, "motif-feature:other:1:threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1", JSON.stringify({ observationId: "other", sha256: "other", revision: "1" }), JSON.stringify({ status: "extracted", checkpointVerified: true, vectorSha256: "other" })]);
  await db.exec("set role service_role;");
  const families = { "family-a": "holdout", "family-b": "development" };
  const saved = (await db.query("select public.publish_verified_manifest($1,$2,$3,'manager',null,$4::jsonb) as row", [business, entity, actor, JSON.stringify(document(families, [crop("a1", "family-a", "photo-1", "holdout"), crop("b1", "family-b", "photo-2", "development")]))])).rows[0].row;
  const loaded = (await db.query("select public.load_verified_registry($1,$2) as row", [business, saved.id])).rows[0].row;
  assert.equal(loaded.document.registryChecksum, saved.document.registryChecksum);
  const grown = (await db.query("select public.publish_verified_manifest($1,$2,$3,'manager',$4,$5::jsonb) as row", [business, entity, actor, saved.id, JSON.stringify(document(families, [crop("a1", "family-a", "photo-1", "holdout"), crop("a2", "family-a", "photo-3", "holdout"), crop("b1", "family-b", "photo-2", "development")]))])).rows[0].row;
  assert.equal(grown.document.registry.families["family-a"], "holdout");
  assert.notEqual(grown.checksum, saved.checksum);
  await assert.rejects(db.query("select public.publish_verified_manifest($1,$2,$3,'manager',$4,$5::jsonb)", [business, entity, actor, saved.id, JSON.stringify(document({ "family-a": "development", "family-b": "development" }, [crop("a1", "family-a", "photo-1", "development"), crop("b1", "family-b", "photo-2", "development")]))]), /registry_refused/);
  const missing = document(families, [crop("a1", "family-a", "photo-1", "holdout")]);
  delete missing.registry;
  await assert.rejects(db.query("select public.publish_verified_manifest($1,$2,$3,'manager',$4,$5::jsonb)", [business, entity, actor, saved.id, JSON.stringify(missing)]), /registry_refused/);
  await assert.rejects(db.query("select public.publish_verified_manifest($1,$2,$3,'manager',null,$4::jsonb)", [business, entity, actor, JSON.stringify(document({ "family-c": "holdout" }, [crop("c1", "family-c", "photo-9", "holdout")]))]), /registry_required/);
  await assert.rejects(db.query("select public.load_verified_registry($1,$2)", [other, saved.id]), /registry_refused/);
  const connected = document({ "family-a": "holdout" }, [crop("a1", "family-a", "photo-1", "holdout"), crop("b2", "family-b", "photo-1", "excluded")]);
  const merged = (await db.query("select public.publish_verified_manifest($1,$2,$3,'manager',$4,$5::jsonb) as row", [business, entity, actor, saved.id, JSON.stringify(connected)])).rows[0].row;
  assert.equal(merged.document.registry.families["family-a"], "holdout");
  assert.equal(merged.document.registry.families["family-b"], undefined);
  const sneaked = (await db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb) as row", [business, actor, JSON.stringify(document({ "family-z": "holdout" }, [crop("z1", "family-z", "photo-z", "holdout")]))])).rows[0].row;
  await assert.rejects(db.query("select public.load_verified_registry($1,$2)", [business, sneaked.id]), /registry_refused/);
  const otherGallery = document({ "family-n": "development" }, [crop("n1", "family-n", "photo-n", "development")]);
  otherGallery.gallerySnapshotId = "gallery-two";
  otherGallery.galleryChecksum = "b".repeat(64);
  const second = (await db.query("select public.publish_verified_manifest($1,$2,$3,'manager',null,$4::jsonb) as row", [business, entity, actor, JSON.stringify(otherGallery)])).rows[0].row;
  assert.equal(second.document.gallerySnapshotId, "gallery-two");
  const foreignGallery = document({ "family-f": "holdout" }, [crop("f1", "family-f", "photo-f", "holdout")]);
  foreignGallery.gallerySnapshotId = "gallery-foreign";
  foreignGallery.galleryChecksum = "c".repeat(64);
  await assert.rejects(db.query("select public.publish_verified_manifest($1,$2,$3,'manager',null,$4::jsonb)", [business, entity, actor, JSON.stringify(foreignGallery)]), /snapshot_refused/);
  function engineeringReport(manifest, metrics) {
    return { schema: "threadflo.eval-report.v1", engineeringOnly: true, empiricalTesting: "NOT_RUN", sareeAccuracy: "NOT_EVALUATED — insufficient independently reviewed real-garment evidence", researchApproval: { decision: "refused", reasons: ["verification_unavailable"], activatesProduction: false, attributesAccepted: false, motifIdentityAccepted: false }, dataset: { id: manifest.id, checksum: manifest.checksum }, registryChecksum: manifest.document.registryChecksum, gallerySnapshot: { id: manifest.document.gallerySnapshotId, checksum: manifest.document.galleryChecksum }, evidenceDigest: "a".repeat(64), execution: { available: false, checkpointAttestation: "unavailable", latency: "unavailable" }, counts: { scored: 1, excluded: 0, unresolved: 0 }, metrics };
  }
  const recorded = (await db.query("select public.record_eval_report($1,$2,$3,$4,'manager',$5,$6::jsonb) as row", ["00000000-0000-4000-8000-0000000000e1", business, entity, reviewer, saved.id, JSON.stringify(engineeringReport(saved, { recallAt1: { hit: 1, total: 2 } }))])).rows[0].row;
  assert.equal(recorded.document.researchApproval.decision, "refused");
  assert.equal(recorded.document.metrics.recallAt1.hit, 1);
  assert.equal(recorded.document.engineeringOnly, true);
  assert.equal(recorded.document.empiricalTesting, "NOT_RUN");
  assert.equal(recorded.document.runId, "00000000-0000-4000-8000-0000000000e1");
  assert.equal(recorded.document.sareeAccuracy, "NOT_EVALUATED — insufficient independently reviewed real-garment evidence");
  const forgedDecision = engineeringReport(saved, { recallAt1: { hit: 1, total: 1 } });
  forgedDecision.researchApproval.decision = "research_approved";
  await assert.rejects(db.query("select public.record_eval_report($1,$2,$3,$4,'manager',$5,$6::jsonb)", ["00000000-0000-4000-8000-0000000000e2", business, entity, reviewer, saved.id, JSON.stringify(forgedDecision)]), /research_refused/);
  await assert.rejects(db.query("insert into vision_eval_reports(id,business_id,entity_id,manifest_id,checksum,document,created_by) values ($1,$2,$3,$4,'forged',$5::jsonb,$6)", ["00000000-0000-4000-8000-0000000000e2", business, entity, saved.id, JSON.stringify({ metrics: { recallAt1: { hit: 1, total: 1 } }, researchApproval: { decision: "research_approved" } }), actor]), /permission denied/);
  const bundle = (await db.query("select public.load_verified_evaluation($1,$2,$3,'manager',$4) as row", [business, entity, actor, saved.id])).rows[0].row;
  assert.equal(bundle.blocker, null);
  assert.equal(bundle.snapshot.id, "gallery-fixed");
  assert.equal(bundle.retrievals.length, saved.document.items.length);
  assert.equal(bundle.retrievals.every(row => Array.isArray(row.candidates)), true);
  assert.equal(bundle.evidence.every(row => row.reference === null), true);
  assert.equal(bundle.catalogue.length, 1);
  assert.equal(bundle.catalogue[0].reference.id, id(70));
  assert.equal(bundle.catalogue[0].reference.sessionAbandoned, true);
  assert.equal(bundle.catalogue[0].review.labelIndependence, "unrecorded");
  const loadedEvidence = (await db.query("select public.load_reference_evidence($1,$2,$3) as row", [business, entity, id(70)])).rows[0].row;
  assert.equal(loadedEvidence.found, true);
  assert.equal(loadedEvidence.sessionAbandoned, true);
  assert.equal(loadedEvidence.job, null);
  assert.equal((await db.query("select public.load_reference_evidence($1,$2,$3) as row", [other, entity, id(70)])).rows[0].row.found, false);
  await db.query("reset role");
  const jobQuery = await seedReference((sql, params) => db.query(sql, params), { ref: id(71), base: 4000, business, entity, owner: actor });
  await db.query("insert into vision_motif_gallery_snapshots(id,business_id,checksum,document,created_by) values ($1,$2,$3,$4::jsonb,$5)", ["gallery-job", business, "e".repeat(64), JSON.stringify({ entityId: entity, checksum: "e".repeat(64), modelId: "threadflo.dinov2-vits14-384", modelVersion: "1.0.0", preprocessing: "imagenet-resize-224-bicubic@1.0.0", recipe: "bbox-crop-v1", dimension: 384 }), actor]);
  await db.query("insert into vision_motif_gallery_snapshots(id,business_id,checksum,document,created_by) values ($1,$2,$3,$4::jsonb,$5)", ["gallery-collide", business, "d".repeat(64), JSON.stringify({ entityId: entity, checksum: "d".repeat(64) }), actor]);
  await db.exec("set role service_role;");
  const jobItem = crop(id(71), "family-job", jobQuery.asset, "development");
  jobItem.observationId = jobQuery.observation;
  jobItem.referenceId = id(71);
  jobItem.provenance = "declared";
  jobItem.authorizationProvenance = "self-declared";
  const jobDocument = document({ "family-job": "development" }, [jobItem]);
  jobDocument.gallerySnapshotId = "gallery-job";
  jobDocument.galleryChecksum = "e".repeat(64);
  const jobManifest = (await db.query("select public.publish_verified_manifest($1,$2,$3,'manager',null,$4::jsonb) as row", [business, entity, actor, JSON.stringify(jobDocument)])).rows[0].row;
  const jobBundle = (await db.query("select public.load_verified_evaluation($1,$2,$3,'manager',$4) as row", [business, entity, actor, jobManifest.id])).rows[0].row;
  assert.equal(jobBundle.retrievals[0].status, "not_run");
  assert.deepEqual(jobBundle.retrievals[0].candidates, []);
  assert.equal(typeof jobBundle.retrievals[0].reason, "string");
  const jobSplit = jobManifest.document.items[0].split;
  const jobEvaluationInput = {
    manifest: { id: jobManifest.id, businessId: business, entityId: entity, checksum: jobManifest.checksum, evidenceClass: jobManifest.evidence_class, document: jobManifest.document },
    snapshot: { ...jobBundle.snapshot, dimension: Number(jobBundle.snapshot.dimension) },
    retrievals: jobBundle.retrievals,
    labels: [{ itemId: id(71), verdict: { schema: "threadflo.eval-verification.v1", eligible: true, empiricalEligible: false, expectedId: "identity", labelSource: "confirmed-association", canonicalIdentityId: "identity", reasons: [] } }],
    links: [],
    execution: { available: false, checkpointAttestation: "unavailable", latency: "unavailable", reason: "lineage_unavailable" },
  };
  const jobReport = runVerifiedEvaluation(jobEvaluationInput);
  assert.equal(jobReport.exclusions.some(row => row.id === id(71) && row.reason === "worker_execution_unavailable"), true);
  assert.equal(jobReport.metrics[jobSplit].novelAbstention.total, 0);
  assert.equal(jobReport.counts.scored, 0);
  // Engineering checkpoint/lineage fixture: isolate retrieval refusal from missing-worker refusal.
  // No model timing or successful retrieval result is fabricated by this attestation.
  const queryReference = jobBundle.evidence[0].reference;
  assert.ok(queryReference);
  const availableExecution = attestWorkerExecution({
    id: id(4010), businessId: business, observationId: queryReference.observationId,
    revision: queryReference.revision, assetSha256: queryReference.originalSha256, vectorSha256: queryReference.vectorSha256,
    output: { status: "extracted", checkpointVerified: true, checkpointSha256: BASELINE_PIN.checkpointSha256 },
  }, { ...queryReference, checkpointVerified: true, checkpointSha256: BASELINE_PIN.checkpointSha256 });
  assert.equal(availableExecution.available, true);
  assert.equal(availableExecution.checkpointAttestation, "worker-execution");
  const retrievalUnavailableReport = runVerifiedEvaluation({ ...jobEvaluationInput, execution: availableExecution });
  assert.equal(retrievalUnavailableReport.exclusions.some(row => row.id === id(71) && row.reason === "retrieval_unavailable"), true);
  assert.equal(retrievalUnavailableReport.metrics[jobSplit].novelAbstention.total, 0);
  assert.equal(retrievalUnavailableReport.counts.scored, 0);
  const collidedItems = [crop("k1", "family-k", "photo-k", "development")];
  const incompatible = document({ "family-k": "development", "family-extra": "holdout" }, collidedItems);
  incompatible.entityId = other;
  incompatible.gallerySnapshotId = "gallery-collide";
  incompatible.galleryChecksum = "d".repeat(64);
  const incompatibleRow = (await db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb) as row", [business, actor, JSON.stringify(incompatible)])).rows[0].row;
  const legitimate = document({ "family-k": "development" }, collidedItems);
  legitimate.gallerySnapshotId = "gallery-collide";
  legitimate.galleryChecksum = "d".repeat(64);
  await assert.rejects(db.query("select public.publish_verified_manifest($1,$2,$3,'manager',null,$4::jsonb)", [business, entity, actor, JSON.stringify(legitimate)]), /registry_refused/);
  assert.equal(Number((await db.query("select count(*)::int as n from vision_eval_publications where manifest_id=$1", [incompatibleRow.id])).rows[0].n), 0);
  await db.query("reset role");
  await db.query("update vision_motif_references set removed_at=now() where id=$1", [id(71)]);
  await db.exec("set role service_role;");
  const later = (await db.query("select public.record_eval_report($1,$2,$3,$4,'manager',$5,$6::jsonb) as row", ["00000000-0000-4000-8000-0000000000e3", business, entity, reviewer, saved.id, JSON.stringify(engineeringReport(saved, { recallAt1: { hit: 0, total: 2 } }))])).rows[0].row;
  const kept = (await db.query("select document from vision_eval_reports where id=$1", ["00000000-0000-4000-8000-0000000000e1"])).rows[0].document;
  assert.equal(kept.metrics.recallAt1.hit, 1);
  assert.notEqual(later.id, recorded.id);
  assert.equal(later.document.metrics.recallAt1.hit, 0);
  await db.query("reset role");
  await assert.rejects(db.query("update vision_eval_reports set checksum='tampered' where id=$1", ["00000000-0000-4000-8000-0000000000e1"]), /eval_immutable/);
  console.log("PASS a direct manifest save is not a trusted registry, and a stored report cannot carry caller metrics");
  console.log("NOTE migrations 105-107 are present but reference hosted business and auth tables, so this disposable run starts from the Phase 4 stub of those tables, then applies 108, 109, 110, 112 and 114. Migrations 111 and 113 are Phase 6 and are applied with these in the consolidated real-schema test.");
} catch (error) {
  console.error(error);
  process.exit(1);
}
