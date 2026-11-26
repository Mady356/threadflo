import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const business = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const actor = "00000000-0000-4000-8000-000000000010";
const stranger = "00000000-0000-4000-8000-000000000011";
const entity = "00000000-0000-4000-8000-000000000020";
const session = "00000000-0000-4000-8000-000000000030";
const asset = "00000000-0000-4000-8000-000000000040";
const observation = "00000000-0000-4000-8000-000000000050";
const evidence = { schema: "threadflo.region-specialist.v1", attributesAccepted: false, motifIdentityAccepted: false, modifiesOperations: false, region: { regionType: "body" } };
const sha = "a".repeat(64);

function save(id, key, patch = evidence, businessId = business, actorId = actor, role = "purchase", evidenceSha = sha) {
  return db.query("select public.save_vision_region_specialist($1,$2,$3,$4,$5,$6,1,$7,'threadflo.dinov2-vits14-384','1.0.0','threadflo.saree-motif-gallery','keyless-fixture-v1',$8,$9::jsonb) as row", [id, businessId, actorId, role, session, observation, key, evidenceSha, JSON.stringify(patch)]);
}

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table public.businesses(id uuid primary key);
    create table public.vision_capture_sessions(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,target_type text,target_id text,line_id text,workflow text);
    create table public.capture_assets(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,mode text,target_type text,target_id text,line_id text,status text,version integer,metadata jsonb,removal_requested_at timestamptz);
    create table public.vision_capture_session_assets(id uuid primary key,session_id uuid,business_id uuid,asset_id uuid,generation integer,asset_version integer,original_sha256 text,active boolean);
    create table public.vision_region_observations(id uuid primary key,business_id uuid,session_id uuid,asset_id uuid,generation integer,asset_version integer,original_sha256 text,region_type text,review_status text,revision integer);
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/107_vision_region_specialist_evidence.sql", import.meta.url), "utf8"));
  await db.exec(`insert into businesses values ('${business}'),('${other}');
    insert into vision_capture_sessions values ('${session}','${business}','${actor}','${entity}','draft','draft-1','line-1','capturing');
    insert into capture_assets values ('${asset}','${business}','${actor}','${entity}','product','draft','draft-1','line-1','stored',1,'{"original":{"sha256":"sha-body"}}',null);
    insert into vision_capture_session_assets values ('00000000-0000-4000-8000-000000000041','${session}','${business}','${asset}',1,1,'sha-body',true);
    insert into vision_region_observations values ('${observation}','${business}','${session}','${asset}',1,1,'sha-body','body','saved',1);`);
  await db.exec("grant all on public.vision_region_specialist_evidence, public.vision_capture_sessions, public.capture_assets, public.vision_capture_session_assets, public.vision_region_observations, public.businesses to service_role; set role service_role;");

  const saved = (await save("00000000-0000-4000-8000-000000000060", "specialist-body-1")).rows[0].row;
  assert.equal(saved.attributes_accepted, false);
  assert.equal(saved.motif_identity_accepted, false);
  const replay = (await save("00000000-0000-4000-8000-000000000061", "specialist-body-1")).rows[0].row;
  assert.equal(replay.id, saved.id);
  await assert.rejects(save("00000000-0000-4000-8000-000000000062", "specialist-body-1", { ...evidence, colour: { status: "observed" } }, business, actor, "purchase", "b".repeat(64)), /idempotency_conflict/);
  await assert.rejects(save("00000000-0000-4000-8000-000000000063", "specialist-tenant", evidence, other), /session_not_found/);
  await assert.rejects(save("00000000-0000-4000-8000-000000000064", "specialist-scope", { ...evidence, region: { regionType: "motif" } }), /region_scope/);
  await db.query("update vision_region_observations set review_status='superseded' where id=$1", [observation]);
  await assert.rejects(save("00000000-0000-4000-8000-000000000065", "specialist-stale"), /region_source/);
  await db.query("update vision_region_observations set review_status='saved' where id=$1", [observation]);
  await db.query("update capture_assets set removal_requested_at=now() where id=$1", [asset]);
  await assert.rejects(save("00000000-0000-4000-8000-000000000066", "specialist-removed"), /region_source/);
  await db.query("update capture_assets set removal_requested_at=null where id=$1", [asset]);
  await assert.rejects(save("00000000-0000-4000-8000-000000000067", "specialist-manager", evidence, business, stranger, "manager"), /region_denied/);
  await assert.rejects(db.query("select public.save_vision_region_specialist($1,$2,$3,'purchase',$4,$5,1,'specialist-accept','threadflo.dinov2-vits14-384','1.0.0','threadflo.saree-motif-gallery','keyless-fixture-v1',$6,$7::jsonb)", ["00000000-0000-4000-8000-000000000068", business, actor, session, observation, sha, JSON.stringify({ ...evidence, attributesAccepted: true })]), /attributes_accepted/);
  const listed = (await db.query("select public.list_vision_region_specialists($1,$2,'manager',$3) as rows", [business, stranger, session])).rows[0].rows;
  assert.equal(listed.length, 1);
  console.log("PASS specialist persistence, replay, stale source, scope, tenant, and draft privacy");
} catch (error) {
  console.error(error);
  process.exit(1);
}
