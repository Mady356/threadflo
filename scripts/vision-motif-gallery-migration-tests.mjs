import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const business = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const actor = "00000000-0000-4000-8000-000000000010";
const stranger = "00000000-0000-4000-8000-000000000011";
const entity = "00000000-0000-4000-8000-000000000020";
const session = "00000000-0000-4000-8000-000000000030";
const draftSession = "00000000-0000-4000-8000-000000000031";
const asset = "00000000-0000-4000-8000-000000000040";
const observation = "00000000-0000-4000-8000-000000000050";
const reference = "00000000-0000-4000-8000-000000000070";
const vector = JSON.stringify(Array.from({ length: 384 }, () => 0.1));
const referenceBody = {
  observationId: observation, revision: 1, originalSha256: "sha-motif", geometry: { kind: "rectangle", x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
  cropSha256: "crop-1", vector: JSON.parse(vector), vectorSha256: "c".repeat(64), modelId: "threadflo.dinov2-vits14-384", modelVersion: "1.0.0",
  preprocessing: "imagenet-resize-224-bicubic@1.0.0", recipe: "bbox-crop-v1", source: "dinov2-worker", checkpointSha256: null, checkpointVerified: false, description: "working name",
};

function save(id, key, body = referenceBody, businessId = business, actorId = actor, role = "purchase", sessionId = session) {
  return db.query("select public.save_motif_reference($1,$2,$3,$4,$5,$6,$7::jsonb) as row", [id, businessId, actorId, role, sessionId, key, JSON.stringify(body)]);
}

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table public.businesses(id uuid primary key);
    create table public.vision_capture_sessions(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,target_type text,target_id text,line_id text,workflow text);
    create table public.capture_assets(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,mode text,target_type text,target_id text,line_id text,status text,version integer,metadata jsonb,removal_requested_at timestamptz);
    create table public.vision_capture_session_assets(id uuid primary key,session_id uuid,business_id uuid,asset_id uuid,generation integer,asset_version integer,original_sha256 text,active boolean);
    create table public.vision_region_observations(id uuid primary key,business_id uuid,session_id uuid,asset_id uuid,generation integer,asset_version integer,original_sha256 text,region_type text,review_status text,revision integer);
    create table public.visual_pipeline_runs(id uuid primary key,business_id uuid,image_id uuid,capture_run_id uuid,pipeline_version text,status text,lease_protocol integer,job_key text,job_input jsonb,output jsonb);
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/108_vision_motif_reference_gallery.sql", import.meta.url), "utf8"));
  await db.exec(`insert into businesses values ('${business}'),('${other}');
    insert into vision_capture_sessions values ('${session}','${business}','${actor}','${entity}','product','product-1','line-1','capturing'),('${draftSession}','${business}','${actor}','${entity}','draft','draft-1','line-1','capturing');
    insert into capture_assets values ('${asset}','${business}','${actor}','${entity}','product','product','product-1','line-1','stored',1,'{"original":{"sha256":"sha-motif"}}',null);
    insert into vision_capture_session_assets values ('00000000-0000-4000-8000-000000000041','${session}','${business}','${asset}',1,1,'sha-motif',true);
    insert into vision_region_observations values ('${observation}','${business}','${session}','${asset}',1,1,'sha-motif','motif','saved',1);`);
  await db.exec("grant all on public.vision_motif_references, public.vision_motif_review_events, public.vision_motif_gallery_snapshots, public.vision_capture_sessions, public.capture_assets, public.vision_capture_session_assets, public.vision_region_observations, public.visual_pipeline_runs, public.businesses to service_role; set role service_role;");

  const jobKey = `motif-feature:${observation}:1:threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1`;
  const jobInput = { kind: "motif_feature", observationId: observation, revision: 1, sha256: "sha-motif" };
  await db.query("select public.enqueue_motif_feature_job($1,$2,$3,$4,$5::jsonb)", ["00000000-0000-4000-8000-000000000080", business, session, jobKey, JSON.stringify(jobInput)]);
  await db.query("update visual_pipeline_runs set output=$2::jsonb where job_key=$1", [jobKey, JSON.stringify({ status: "extracted", vectorSha256: "c".repeat(64), checkpointVerified: false })]);
  const saved = (await save(reference, "motif-ref-1")).rows[0].row;
  assert.equal(saved.checkpoint_verified, false);
  assert.equal(saved.description, "working name");
  const replay = (await save("00000000-0000-4000-8000-000000000071", "motif-ref-1")).rows[0].row;
  assert.equal(replay.id, saved.id);
  await assert.rejects(save("00000000-0000-4000-8000-000000000072", "motif-ref-1", { ...referenceBody, vectorSha256: "d".repeat(64) }), /idempotency_conflict/);
  await assert.rejects(save("00000000-0000-4000-8000-000000000073", "motif-cross", referenceBody, other), /session_not_found/);
  await assert.rejects(save("00000000-0000-4000-8000-000000000074", "motif-model", { ...referenceBody, modelVersion: "9.9.9" }), /model_rejected/);
  await assert.rejects(save("00000000-0000-4000-8000-000000000075", "motif-synthetic", { ...referenceBody, source: "keyless-fixture" }), /model_rejected/);
  await assert.rejects(save("00000000-0000-4000-8000-000000000078", "motif-forged-vector", { ...referenceBody, vectorSha256: "e".repeat(64) }), /model_rejected/);
  await assert.rejects(save("00000000-0000-4000-8000-000000000076", "motif-draft", referenceBody, business, stranger, "manager", draftSession), /reference_denied|session_not_found/);
  await db.query("insert into vision_region_observations values ('00000000-0000-4000-8000-000000000051','" + business + "','" + draftSession + "','" + asset + "',1,1,'sha-motif','motif','saved',1)");
  await db.query("insert into visual_pipeline_runs(id,business_id,pipeline_version,status,lease_protocol,job_key,job_input,output) values ('00000000-0000-4000-8000-000000000083',$1,'garment-worker-v1','needs_review',1,$2,$3::jsonb,$4::jsonb)", [business, `motif-feature:00000000-0000-4000-8000-000000000051:1:threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1`, JSON.stringify({ sha256: "sha-motif" }), JSON.stringify({ status: "extracted", vectorSha256: "c".repeat(64), checkpointVerified: false })]);
  const draftReference = "00000000-0000-4000-8000-000000000077";
  await save(draftReference, "motif-owner-draft", { ...referenceBody, observationId: "00000000-0000-4000-8000-000000000051" }, business, actor, "purchase", draftSession);
  const draftList = (await db.query("select public.list_motif_gallery($1,$2,'manager') as gallery", [business, stranger])).rows[0].gallery;
  assert.equal(draftList.references.some(row => row.id === draftReference), false);
  console.log("PASS reference save, replay, forged model, synthetic source, and draft privacy");

  const queued = (await db.query("select public.enqueue_motif_feature_job($1,$2,$3,$4,$5::jsonb) as id", ["00000000-0000-4000-8000-000000000080", business, session, jobKey, JSON.stringify(jobInput)])).rows[0].id;
  const queuedAgain = (await db.query("select public.enqueue_motif_feature_job($1,$2,$3,$4,$5::jsonb) as id", ["00000000-0000-4000-8000-000000000081", business, session, jobKey, JSON.stringify(jobInput)])).rows[0].id;
  assert.equal(queuedAgain, queued);
  await assert.rejects(db.query("select public.enqueue_motif_feature_job($1,$2,$3,$4,$5::jsonb)", ["00000000-0000-4000-8000-000000000082", business, session, jobKey, JSON.stringify({ ...jobInput, sha256: "changed" })]), /sources_changed/);
  console.log("PASS motif feature job is idempotent and rejects a changed photograph");

  await db.query("select public.append_motif_review($1,$2,$3,'purchase',$4,'usability','usable',null,null)", ["00000000-0000-4000-8000-000000000090", business, actor, reference]);
  await db.query("select public.append_motif_review($1,$2,$3,'purchase',$4,'inclusion','include',null,null)", ["00000000-0000-4000-8000-000000000091", business, actor, reference]);
  const canonical = `${reference}:1`;
  const checksum = createHash("md5").update(`${business}|reviewed-usable-eligible-v1|threadflo.dinov2-vits14-384|1.0.0|imagenet-resize-224-bicubic@1.0.0|bbox-crop-v1|384|${canonical}`).digest("hex");
  await assert.rejects(db.query("select public.publish_motif_gallery_snapshot($1,$2,'manager',$3)", [business, actor, "f".repeat(64)]), /gallery_checksum/);
  const snapshot = (await db.query("select public.publish_motif_gallery_snapshot($1,$2,'manager',$3) as document", [business, actor, checksum])).rows[0].document;
  assert.equal(snapshot.checksum, checksum);
  assert.equal(snapshot.references.length, 1);
  await db.query("select public.append_motif_review($1,$2,$3,'manager',$4,'inclusion','reject_inclusion',null,null)", ["00000000-0000-4000-8000-000000000092", business, stranger, reference]);
  const listed = (await db.query("select public.list_motif_gallery($1,$2,'manager') as gallery", [business, stranger])).rows[0].gallery;
  assert.equal(listed.reviews.length, 3);
  const emptyChecksum = createHash("md5").update(`${business}|reviewed-usable-eligible-v1|threadflo.dinov2-vits14-384|1.0.0|imagenet-resize-224-bicubic@1.0.0|bbox-crop-v1|384|`).digest("hex");
  const afterDisagreement = (await db.query("select public.publish_motif_gallery_snapshot($1,$2,'manager',$3) as document", [business, actor, emptyChecksum])).rows[0].document;
  assert.equal(afterDisagreement.references.length, 0);
  await assert.rejects(db.query("update vision_motif_review_events set decision='usable' where id=$1", ["00000000-0000-4000-8000-000000000090"]), /review_immutable/);
  await db.query("select public.revoke_motif_reference($1,$2,'purchase',$3)", [business, actor, reference]);
  await assert.rejects(db.query("update vision_motif_references set vector='[]'::jsonb where id=$1", [reference]), /reference_immutable/);
  const hidden = (await db.query("select public.list_motif_gallery($1,$2,'purchase') as gallery", [other, stranger])).rows[0].gallery;
  assert.equal(hidden.references.length, 0);
  console.log("PASS snapshot, disagreement, revocation, and cross-business gallery privacy");
} catch (error) {
  console.error(error);
  process.exit(1);
}
