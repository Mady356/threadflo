import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const business = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const actor = "00000000-0000-4000-8000-000000000010";
const entity = "00000000-0000-4000-8000-000000000020";
const session = "00000000-0000-4000-8000-000000000030";
const ids = ["31", "32", "33", "34", "35", "36"].map(n => `00000000-0000-4000-8000-0000000000${n}`);
const region = "00000000-0000-4000-8000-000000000041";
const views = ["overview", "body_detail", "border_detail", "pallu_detail", "motif_detail"];
const rect = { kind: "rectangle", x: 0.2, y: 0.15, width: 0.4, height: 0.5 };
const poly = { kind: "polygon", points: [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.1 }, { x: 0.2, y: 0.5 }] };

function asset(id, sha) {
  return db.query(`insert into capture_assets(id,business_id,user_id,entity_id,mode,target_type,target_id,line_id,status,version,orientation,metadata,removal_requested_at)
    values ($1,$2,$3,$4,'product','draft','draft-1','line-1','stored',1,1,$5::jsonb,null)`, [id, business, actor, entity, JSON.stringify({ original: { sha256: sha, width_px: 800, height_px: 1200 } })]);
}

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create table public.businesses(id uuid primary key);
    create table public.company_entities(id uuid primary key);
    create table public.clothing_profiles(id uuid primary key, business_id uuid, document jsonb);
    create table public.product_profile_bindings(profile_id uuid primary key, business_id uuid not null, product_id uuid not null, entity_id uuid not null, draft_id text not null, line_id text not null);
    create table public.capture_assets(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,mode text not null default 'product',target_type text,target_id text,line_id text,status text,version integer,orientation integer,metadata jsonb,removal_requested_at timestamptz);
    create table public.capture_runs(id uuid primary key, business_id uuid, user_id uuid, mode text, status text, stage text, result jsonb, error text, attempts integer, asset_manifest jsonb, usage jsonb, selection_key text, selection_revision integer, started_at timestamptz, completed_at timestamptz);
    create table public.capture_selections(business_id uuid, user_id uuid, target_key text, revision integer, manifest jsonb);
    create table public.visual_product_images(id uuid primary key, business_id uuid);
    create table public.visual_pipeline_runs(id uuid primary key,business_id uuid not null,image_id uuid,capture_run_id uuid,pipeline_version text not null,status text not null,lease_protocol integer not null default 0,job_key text,job_input jsonb not null default '{}',output jsonb,stages jsonb not null default '[]',error text,claim_token uuid,lease_until timestamptz,published_ops jsonb not null default '{}',attempt_history jsonb not null default '[]',attempts integer not null default 0,completed_at timestamptz,created_at timestamptz not null default now());
    create unique index visual_job_key on public.visual_pipeline_runs(business_id,job_key) where lease_protocol=1;
  `);
  const migration031 = await readFile(new URL("../supabase/migrations/031_garment_worker_leases.sql", import.meta.url), "utf8");
  const migration032 = await readFile(new URL("../supabase/migrations/032_durable_invoice_scanning.sql", import.meta.url), "utf8");
  const cut = (sql, start, from = 0) => { const at = sql.indexOf(start, from); if (at < 0) throw new Error(start); return sql.slice(at, sql.indexOf("$$;", at) + 3); };
  await db.exec(cut(migration031, "create or replace function public.publish_garment_job"));
  await db.exec(cut(migration032, "do $$begin"));
  await db.exec(cut(migration032, "create or replace function public.publish_garment_job"));
  await db.exec(cut(migration032, "create or replace function public.enqueue_garment_job"));
  await db.exec(await readFile(new URL("../supabase/migrations/105_vision_capture_sessions.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/106_vision_region_observations.sql", import.meta.url), "utf8"));
  await db.exec(`insert into businesses values ('${business}'),('${other}');
    insert into auth.users values ('${actor}');
    insert into company_entities values ('${entity}');
    grant all on public.capture_assets, public.visual_pipeline_runs, public.visual_product_images, public.capture_runs, public.businesses, public.company_entities, public.clothing_profiles, public.product_profile_bindings to service_role;
    grant all on auth.users to service_role;
    set role service_role;`);

  const opened = (await db.query("select public.open_vision_capture_session($1,$2,$3,$4,'draft','draft-1','line-1',null,'saree-draft-line') as row", [session, business, actor, entity])).rows[0].row;
  const resumed = (await db.query("select public.open_vision_capture_session($1,$2,$3,$4,'draft','draft-1','line-1',null,'saree-draft-line') as row", ["00000000-0000-4000-8000-000000000099", business, actor, entity])).rows[0].row;
  assert.equal(resumed.id, opened.id);
  console.log("PASS resume keeps the purchase draft session");

  for (let i = 0; i < views.length; i++) {
    await asset(ids[i], `sha-${views[i]}`);
    await db.query("select public.attach_vision_capture_asset($1,$2,$3,$4,$5,$6)", [business, actor, session, i + 1, ids[i], views[i]]);
  }
  const links = (await db.query("select asset_id, view_role, generation, asset_version, original_sha256 from vision_capture_session_assets where session_id=$1 and active", [session])).rows;
  const link = role => links.find(item => item.view_role === role);
  const save = (id, view, type, geometry, key) => db.query(
    "select public.save_vision_region($1,$2,$3,'purchase',$4,$5,$6,$7,$8,$9,$10::jsonb,800,1200,1,null,null,null,$11) as row",
    [id, business, actor, session, link(view).asset_id, link(view).generation, link(view).asset_version, link(view).original_sha256, type, JSON.stringify(geometry), key],
  );
  const body = (await save(region, "overview", "body", rect, "region-body-1")).rows[0].row;
  assert.equal(body.attributes_accepted, false);
  assert.equal(body.motif_identity_accepted, false);
  assert.equal(body.coordinate_space, "image-normalized-v1");
  await save("00000000-0000-4000-8000-000000000042", "border_detail", "border", poly, "region-border-1");
  await save("00000000-0000-4000-8000-000000000043", "pallu_detail", "pallu", rect, "region-pallu-1");
  const motif = (await save("00000000-0000-4000-8000-000000000044", "motif_detail", "motif", rect, "region-motif-1")).rows[0].row;
  assert.equal(motif.region_type, "motif");
  assert.equal(motif.motif_identity_accepted, false);
  await assert.rejects(save("00000000-0000-4000-8000-000000000045", "overview", "body", { kind: "rectangle", x: 2, y: 0, width: 0.2, height: 0.2 }, "region-bad"), /invalid_geometry/);
  await assert.rejects(db.query("select public.save_vision_region($1,$2,$3,'sales',$4,$5,1,1,'sha-overview','body',$6::jsonb,800,1200,1,null,null,null,'region-role')", [crypto.randomUUID(), business, actor, session, link("overview").asset_id, JSON.stringify(rect)]), /region_denied/);
  await assert.rejects(db.query("select public.save_vision_region($1,$2,$3,'purchase',$4,$5,1,1,'sha-overview','body',$6::jsonb,800,1200,1,null,null,null,'region-tenant')", [crypto.randomUUID(), other, actor, session, link("overview").asset_id, JSON.stringify(rect)]), /session_not_found/);
  console.log("PASS rectangle, polygon, pallu support, motif evidence, invalid geometry, and tenant rejection");

  const pallu = link("pallu_detail");
  const again = (id, key, geometry = rect, width = 800, height = 1200, orientation = 1) => db.query(
    "select public.save_vision_region($1,$2,$3,'purchase',$4,$5,$6,$7,$8,'pallu',$9::jsonb,$10,$11,$12,null,null,null,$13) as row",
    [id, business, actor, session, pallu.asset_id, pallu.generation, pallu.asset_version, pallu.original_sha256, JSON.stringify(geometry), width, height, orientation, key],
  );
  await db.query("update capture_assets set removal_requested_at=now() where id=$1", [pallu.asset_id]);
  await assert.rejects(again(crypto.randomUUID(), "region-removed"), /region_source/);
  await db.query("update capture_assets set removal_requested_at=null, mode='invoice' where id=$1", [pallu.asset_id]);
  await assert.rejects(again(crypto.randomUUID(), "region-invoice"), /region_source/);
  await db.query("update capture_assets set mode='product', entity_id=$2 where id=$1", [pallu.asset_id, other]);
  await assert.rejects(again(crypto.randomUUID(), "region-entity"), /region_source/);
  await db.query("update capture_assets set entity_id=$2, target_id='draft-2' where id=$1", [pallu.asset_id, entity]);
  await assert.rejects(again(crypto.randomUUID(), "region-product"), /region_source/);
  await db.query("update capture_assets set target_id='draft-1', version=2 where id=$1", [pallu.asset_id]);
  await assert.rejects(again(crypto.randomUUID(), "region-version"), /region_source/);
  await db.query("update capture_assets set version=1, orientation=6 where id=$1", [pallu.asset_id]);
  await assert.rejects(again(crypto.randomUUID(), "region-orientation"), /region_source/);
  const upright = (await again(crypto.randomUUID(), "region-upright", rect, 1200, 800, 6)).rows[0].row;
  assert.equal(upright.image_width, 1200);
  assert.equal(upright.orientation, 6);
  await db.query("update capture_assets set orientation=1 where id=$1", [pallu.asset_id]);
  const replay = (await db.query("select public.save_vision_region($1,$2,$3,'purchase',$4,$5,$6,$7,$8,'border',$9::jsonb,800,1200,1,null,null,null,'region-border-1') as row", [crypto.randomUUID(), business, actor, session, link("border_detail").asset_id, link("border_detail").generation, link("border_detail").asset_version, link("border_detail").original_sha256, JSON.stringify(poly)])).rows[0].row;
  assert.equal(replay.id, "00000000-0000-4000-8000-000000000042");
  await assert.rejects(db.query("select public.save_vision_region($1,$2,$3,'purchase',$4,$5,$6,$7,$8,'border',$9::jsonb,800,1200,1,null,null,null,'region-border-1')", [crypto.randomUUID(), business, actor, session, link("border_detail").asset_id, link("border_detail").generation, link("border_detail").asset_version, link("border_detail").original_sha256, JSON.stringify(rect)]), /idempotency_conflict/);
  const stranger = "00000000-0000-4000-8000-000000000011";
  const visible = (await db.query("select public.list_vision_regions($1,$2,'manager',$3) as rows", [business, stranger, session])).rows[0].rows;
  assert.ok(visible.some(item => item.id === replay.id));
  await assert.rejects(db.query("select public.save_vision_region($1,$2,$3,'manager',$4,$5,$6,$7,$8,'border',$9::jsonb,800,1200,1,null,null,null,'region-border-1')", [crypto.randomUUID(), business, stranger, session, link("border_detail").asset_id, link("border_detail").generation, link("border_detail").asset_version, link("border_detail").original_sha256, JSON.stringify(poly)]), /region_denied/);
  console.log("PASS source integrity, orientation, idempotent replay, and draft privacy");

  await asset(ids[5], "sha-overview-2");
  await db.query("select public.attach_vision_capture_asset($1,$2,$3,$4,$5,'overview')", [business, actor, session, 6, ids[5]]);
  const historical = (await db.query("select review_status from vision_region_observations where id=$1", [region])).rows[0];
  assert.equal(historical.review_status, "superseded");
  const current = (await db.query("select asset_id, generation, asset_version, original_sha256 from vision_capture_session_assets where session_id=$1 and view_role='overview' and active", [session])).rows[0];
  await assert.rejects(db.query("select public.save_vision_region($1,$2,$3,'purchase',$4,$5,1,1,'sha-overview','body',$6::jsonb,800,1200,1,null,null,null,'region-stale')", [crypto.randomUUID(), business, actor, session, link("overview").asset_id, JSON.stringify(rect)]), /region_source/);
  const corrected = (await db.query("select public.save_vision_region($1,$2,$3,'purchase',$4,$5,$6,$7,$8,'body',$9::jsonb,800,1200,1,'body field',null,null,'region-body-2') as row", [crypto.randomUUID(), business, actor, session, current.asset_id, current.generation, current.asset_version, current.original_sha256, JSON.stringify({ ...rect, y: 0.2 })])).rows[0].row;
  const replaced = (await db.query("select public.save_vision_region($1,$2,$3,'purchase',$4,$5,$6,$7,$8,'body',$9::jsonb,800,1200,1,'body field',$10,$11,'region-body-3') as row", [crypto.randomUUID(), business, actor, session, current.asset_id, current.generation, current.asset_version, current.original_sha256, JSON.stringify({ ...rect, y: 0.25 }), corrected.id, corrected.revision])).rows[0].row;
  await assert.rejects(db.query("select public.save_vision_region($1,$2,$3,'purchase',$4,$5,$6,$7,$8,'border',$9::jsonb,800,1200,1,null,$10,1,'region-stale-rev')", [crypto.randomUUID(), business, actor, session, current.asset_id, current.generation, current.asset_version, current.original_sha256, JSON.stringify(rect), corrected.id]), /revision_conflict/);
  assert.equal(replaced.revision, 2);
  assert.equal((await db.query("select review_status from vision_region_observations where id=$1", [corrected.id])).rows[0].review_status, "superseded");
  const removed = (await db.query("select public.remove_vision_region($1,$2,'purchase',$3,$4,$5) as row", [business, actor, session, replaced.id, replaced.revision])).rows[0].row;
  assert.equal(removed.review_status, "removed");
  const listed = (await db.query("select public.list_vision_regions($1,$2,'purchase',$3) as rows", [business, actor, session])).rows[0].rows;
  assert.ok(listed.length >= 5);
  assert.ok(listed.some(item => item.review_status === "superseded"));
  console.log("PASS retake supersession, corrected region, stale revision, and retained history");

  const revision = (await db.query("select revision, reviewed from vision_capture_sessions where id=$1", [session])).rows[0];
  assert.equal(JSON.stringify(revision.reviewed), "[]");
  const submitted = (await db.query("select public.submit_vision_capture($1,$2,$3,$4) as row", [business, actor, session, revision.revision])).rows[0].row;
  assert.equal(submitted.workflow, "submitted");
  assert.equal(JSON.stringify(submitted.reviewed), "[]");
  console.log("PASS uncertain coverage still submits and does not accept attributes");
} catch (error) {
  console.error(error);
  process.exit(1);
}
