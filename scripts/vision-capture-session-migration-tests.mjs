import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";

const db = new PGlite();
const business = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const actor = "00000000-0000-4000-8000-000000000010";
const stranger = "00000000-0000-4000-8000-000000000011";
const entity = "00000000-0000-4000-8000-000000000020";
const otherEntity = "00000000-0000-4000-8000-000000000021";
const session = "00000000-0000-4000-8000-000000000030";
const ids = ["31", "32", "33", "34", "35", "36"].map(n => `00000000-0000-4000-8000-0000000000${n}`);
const views = ["overview", "body_detail", "border_detail", "pallu_detail", "motif_detail"];

function asset(id, {businessId = business, entityId = entity, target = "draft-1", line = "line-1", status = "stored", sha = `sha-${id.slice(-2)}`, user = actor, version = 1} = {}) {
  return db.query(`insert into capture_assets(id,business_id,user_id,entity_id,target_type,target_id,line_id,status,version,metadata,removal_requested_at)
    values ($1,$2,$3,$4,'draft',$5,$6,$7,$8,$9::jsonb,null)`, [id, businessId, user, entityId, target, line, status, version, JSON.stringify({original: {sha256: sha}})]);
}

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create table public.businesses(id uuid primary key);
    create table public.company_entities(id uuid primary key);
    create table public.clothing_profiles(id uuid primary key);
    create table public.capture_assets(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,target_type text,target_id text,line_id text,status text,version integer,metadata jsonb,removal_requested_at timestamptz);
    create table public.visual_pipeline_runs(id uuid primary key,business_id uuid not null,image_id uuid,capture_run_id uuid,pipeline_version text not null,status text not null,lease_protocol integer not null default 0,job_key text,job_input jsonb not null default '{}',output jsonb,stages jsonb not null default '[]',error text,claim_token uuid,lease_until timestamptz,published_ops jsonb not null default '{}',attempts integer not null default 0,completed_at timestamptz,created_at timestamptz not null default now());
    create unique index visual_job_key on public.visual_pipeline_runs(business_id,job_key) where lease_protocol=1;
    create function public.enqueue_garment_job(p_id uuid,p_business uuid,p_image uuid,p_capture uuid,p_key text,p_input jsonb) returns uuid language plpgsql as $$ begin raise exception 'previous enqueue'; end $$;
    create function public.publish_garment_job(p_id uuid,p_token uuid,p_key text,p_op text,p_status text,p_stages jsonb,p_output jsonb,p_error text default null,p_profile_revision integer default null,p_profile_document jsonb default null) returns boolean language plpgsql as $$ begin return false; end $$;
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/105_vision_capture_sessions.sql", import.meta.url), "utf8"));
  await db.exec(`insert into businesses values ('${business}'),('${other}');
    insert into auth.users values ('${actor}'),('${stranger}');
    insert into company_entities values ('${entity}'),('${otherEntity}');
    grant all on public.capture_assets, public.visual_pipeline_runs, public.businesses, public.company_entities, public.clothing_profiles to service_role;
    grant all on auth.users to service_role;
    set role service_role;`);
  const opened = (await db.query("select public.open_vision_capture_session($1,$2,$3,$4,'draft','draft-1','line-1',null,'idem-key-1') as row", [session, business, actor, entity])).rows[0].row;
  assert.equal(opened.workflow, "draft");
  assert.equal(opened.revision, 1);
  const resumed = (await db.query("select public.open_vision_capture_session($1,$2,$3,$4,'draft','draft-1','line-1',null,'idem-key-1') as row", ["00000000-0000-4000-8000-000000000099", business, actor, entity])).rows[0].row;
  assert.equal(resumed.id, session);
  await assert.rejects(db.query("select public.open_vision_capture_session($1,$2,$3,$4,'product','other','line-1',null,'idem-key-1')", ["00000000-0000-4000-8000-000000000098", business, actor, entity]), /idempotency_scope/);
  console.log("PASS create and resume, idempotency scope");

  await asset(ids[0], {status: "uploading"});
  await assert.rejects(db.query("select public.attach_vision_capture_asset($1,$2,$3,1,$4,'overview')", [business, actor, session, ids[0]]), /asset_not_stored/);
  await db.query("delete from capture_assets where id=$1", [ids[0]]);
  await asset(ids[0], {businessId: other});
  await assert.rejects(db.query("select public.attach_vision_capture_asset($1,$2,$3,1,$4,'overview')", [business, actor, session, ids[0]]), /asset_not_stored|asset_scope/);
  await db.query("delete from capture_assets where id=$1", [ids[0]]);
  await asset(ids[0], {entityId: otherEntity});
  await assert.rejects(db.query("select public.attach_vision_capture_asset($1,$2,$3,1,$4,'overview')", [business, actor, session, ids[0]]), /asset_scope/);
  await db.query("delete from capture_assets where id=$1", [ids[0]]);
  await asset(ids[0], {target: "other-draft"});
  await assert.rejects(db.query("select public.attach_vision_capture_asset($1,$2,$3,1,$4,'overview')", [business, actor, session, ids[0]]), /asset_scope/);
  await db.query("delete from capture_assets where id=$1", [ids[0]]);
  await asset(ids[0], {line: "other-line"});
  await assert.rejects(db.query("select public.attach_vision_capture_asset($1,$2,$3,1,$4,'overview')", [business, actor, session, ids[0]]), /asset_scope/);
  await db.query("delete from capture_assets where id=$1", [ids[0]]);
  console.log("PASS invalid, wrong business, entity, target and line assets");

  for (const [index, view] of views.slice(0, 4).entries()) await asset(ids[index]);
  let revision = 1;
  for (const [index, view] of views.slice(0, 4).entries()) {
    const row = (await db.query("select public.attach_vision_capture_asset($1,$2,$3,$4,$5,$6) as row", [business, actor, session, revision, ids[index], view])).rows[0].row;
    revision = row.revision;
  }
  assert.equal(revision, 5);
  await asset(ids[5]);
  const retake = (await db.query("select public.attach_vision_capture_asset($1,$2,$3,$4,$5,'overview') as row", [business, actor, session, revision, ids[5]])).rows[0].row;
  revision = retake.revision;
  const kept = await db.query("select active, generation from vision_capture_session_assets where session_id=$1 and view_role='overview' order by generation", [session]);
  assert.deepEqual(kept.rows.map(row => row.active), [false, true]);
  const original = await db.query("select status from capture_assets where id=$1", [ids[0]]);
  assert.equal(original.rows[0].status, "stored");
  await assert.rejects(db.query("select public.attach_vision_capture_asset($1,$2,$3,$4,$5,'body_detail')", [business, actor, session, revision, ids[5]]), /duplicate_asset/);
  await assert.rejects(db.query("select public.attach_vision_capture_asset($1,$2,$3,1,$4,'motif_detail')", [business, actor, session, ids[4]]), /revision_conflict/);
  console.log("PASS stored views, retake preserves original, duplicate asset, stale revision");

  await assert.rejects(db.query("select public.submit_vision_capture($1,$2,$3,$4)", [business, stranger, session, revision]), /session_not_found/);
  await assert.rejects(db.query("select public.except_vision_capture($1,$2,'purchase',$3,$4,'authorized absence')", [business, actor, session, revision]), /exception_denied/);
  const fold = (await db.query("select public.correct_vision_capture($1,$2,$3,$4,$5::jsonb) as row", [business, actor, session, revision, JSON.stringify([{code: "potential_fold", attempts: 1, limit: 1}])])).rows[0].row;
  revision = fold.revision;
  await assert.rejects(db.query("select public.correct_vision_capture($1,$2,$3,$4,$5::jsonb)", [business, actor, session, revision, JSON.stringify([{code: "potential_fold", attempts: 2, limit: 1}])]), /fold_prompt_limit/);
  console.log("PASS unauthorized exception, one fold prompt, stranger denied");

  const submitted = (await db.query("select public.submit_vision_capture($1,$2,$3,$4) as row", [business, actor, session, revision])).rows[0].row;
  assert.equal(submitted.workflow, "submitted");
  assert.equal(submitted.review, "needs_review");
  revision = submitted.revision;
  const again = (await db.query("select public.submit_vision_capture($1,$2,$3,1) as row", [business, actor, session])).rows[0].row;
  assert.equal(again.revision, revision);
  const manifest = submitted.source_manifest;
  const jobId = "00000000-0000-4000-8000-000000000040";
  const enqueued = await db.query("select public.enqueue_garment_job($1,$2,null,null,$3,$4::jsonb) as id", [jobId, business, `vision-session:${session}:${revision}`, JSON.stringify({kind: "vision_capture_session", sessionId: session, revision, manifest})]);
  assert.equal(enqueued.rows[0].id, jobId);
  const duplicateJob = await db.query("select public.enqueue_garment_job($1,$2,null,null,$3,$4::jsonb) as id", ["00000000-0000-4000-8000-000000000041", business, `vision-session:${session}:${revision}`, JSON.stringify({kind: "vision_capture_session", sessionId: session, revision, manifest})]);
  assert.equal(duplicateJob.rows[0].id, jobId);
  await db.query("select public.bind_vision_capture_job($1,$2,$3)", [business, session, jobId]);
  console.log("PASS submit with unverified coverage, duplicate submission, one job");

  await db.query("update visual_pipeline_runs set status='processing', claim_token='00000000-0000-4000-8000-000000000042', lease_until=clock_timestamp()+interval '1 minute' where id=$1", [jobId]);
  const reviewed = (await db.query("select public.review_vision_capture($1,$2,'manager',$3,$4,'reviewed',$5::jsonb) as row", [business, actor, session, revision, JSON.stringify([{task: "motif_similarity", state: "sufficient", sourceAssetIds: [], reason: "human", assessedBy: "human", reviewed: true}])])).rows[0].row;
  assert.equal(reviewed.review, "reviewed");
  const token = "00000000-0000-4000-8000-000000000042";
  const published = await db.query("select public.publish_garment_job($1,$2,$3,'complete','needs_review','[]'::jsonb,$4::jsonb,null,null,null) as ok", [jobId, token, `vision-session:${session}:${revision}`, JSON.stringify({coverage: [{task: "whole_layout", state: "sufficient", reviewed: false}]})]);
  assert.equal(published.rows[0].ok, true);
  const after = (await db.query("select review, reviewed, proposals from vision_capture_sessions where id=$1", [session])).rows[0];
  assert.equal(after.review, "reviewed");
  assert.equal(after.reviewed[0].assessedBy, "human");
  assert.equal(after.proposals.length, 0);
  console.log("PASS human review survives worker publication");

  await db.query("update capture_assets set metadata=jsonb_set(metadata,'{original,sha256}','\"changed\"') where id=$1", [ids[5]]);
  await db.query("update visual_pipeline_runs set status='processing', claim_token='00000000-0000-4000-8000-000000000043', lease_until=clock_timestamp()+interval '1 minute', published_ops='{}' where id=$1", [jobId]);
  await assert.rejects(db.query("select public.publish_garment_job($1,$2,$3,'profile','needs_review','[]'::jsonb,'{}'::jsonb,null,null,'{\"document\":true}'::jsonb)", [jobId, "00000000-0000-4000-8000-000000000043", `vision-session:${session}:${revision}`]), /invalid_vision_publication/);
  const stale = await db.query("select public.publish_garment_job($1,$2,$3,'stale','needs_review','[]'::jsonb,'{}'::jsonb,null,null,null) as ok", [jobId, "00000000-0000-4000-8000-000000000043", `vision-session:${session}:${revision}`]);
  assert.equal(stale.rows[0].ok, false);
  const failed = (await db.query("select status, error from visual_pipeline_runs where id=$1", [jobId])).rows[0];
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "sources_changed");
  const still = (await db.query("select review from vision_capture_sessions where id=$1", [session])).rows[0];
  assert.equal(still.review, "reviewed");
  assert.equal((await db.query("select to_regclass('public.capture_runs') as name")).rows[0].name, null);
  const authenticated = await db.query("select has_table_privilege('authenticated','vision_capture_sessions','INSERT') as allowed");
  assert.equal(authenticated.rows[0].allowed, false);
  console.log("PASS stale publication, no capture_runs rewrite, authenticated insert denied");
} finally {
  await db.close();
}
