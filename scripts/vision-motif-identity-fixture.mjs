import { readFile } from "node:fs/promises";

// Synthetic fixture only. These crops are not business photographs and prove nothing about DINOv2 accuracy on real sarees.
export const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const GEOMETRY = '{"kind":"rectangle","x":0.1,"y":0.1,"width":0.2,"height":0.2}';

// Minimal upstream tables from migrations 105–107 plus operational sentinels Phase 4 must never touch.
export const STUB_SCHEMA = `
  create table public.vision_capture_sessions(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,target_type text,target_id text,line_id text,workflow text);
  create table public.capture_assets(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,mode text,target_type text,target_id text,line_id text,status text,version integer,metadata jsonb,removal_requested_at timestamptz);
  create table public.vision_capture_session_assets(id uuid primary key,session_id uuid,business_id uuid,asset_id uuid,generation integer,asset_version integer,original_sha256 text,active boolean);
  create table public.vision_region_observations(id uuid primary key,business_id uuid,session_id uuid,asset_id uuid,generation integer,asset_version integer,original_sha256 text,region_type text,review_status text,revision integer,geometry jsonb);
  create table public.visual_pipeline_runs(id uuid primary key,business_id uuid,image_id uuid,capture_run_id uuid,pipeline_version text,status text,lease_protocol integer,job_key text,job_input jsonb,output jsonb);
  create table public.products(id uuid primary key,business_id uuid,name text,attributes jsonb);
  create table public.purchases(id uuid primary key,business_id uuid,total numeric);
`;
export const STUB_GRANTS = "grant all on public.vision_capture_sessions, public.capture_assets, public.vision_capture_session_assets, public.vision_region_observations, public.visual_pipeline_runs, public.products, public.purchases to service_role;";

export async function migrationSql() {
  return Promise.all(["108_vision_motif_reference_gallery.sql", "109_vision_motif_identities.sql"].map(name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8")));
}

// Seeds one worker-pinned reference with its whole source chain (session, stored photograph, active link, saved region) and, unless
// unreviewed, a usable + include review. Each reference gets its own rows so a test can make one source stale without touching others.
export async function seedReference(query, { ref, base, business, entity, owner, targetType = "product", targetId = `target-${ref}`, reviewed = true }) {
  const [session, asset, link, observation] = [id(base), id(base + 1), id(base + 2), id(base + 3)];
  const sha = `synthetic-${ref}`;
  await query("insert into vision_capture_sessions values ($1,$2,$3,$4,$5,$6,'line-1','capturing')", [session, business, owner, entity, targetType, targetId]);
  await query("insert into capture_assets values ($1,$2,$3,$4,'product',$5,$6,'line-1','stored',1,$7::jsonb,null)", [asset, business, owner, entity, targetType, targetId, JSON.stringify({ original: { sha256: sha } })]);
  await query("insert into vision_capture_session_assets values ($1,$2,$3,$4,1,1,$5,true)", [link, session, business, asset, sha]);
  await query(`insert into vision_region_observations values ($1,$2,$3,$4,1,1,$5,'motif','saved',1,'${GEOMETRY}'::jsonb)`, [observation, business, session, asset, sha]);
  await query(`insert into vision_motif_references(id,business_id,entity_id,owner_id,session_id,target_type,observation_id,revision,asset_id,generation,asset_version,original_sha256,geometry,crop_sha256,vector,vector_sha256,model_id,model_version,preprocessing,recipe,dimension,source,checkpoint_verified,idempotency_key,created_by)
    values($1,$2,$3,$4,$5,$6,$7,1,$8,1,1,$9,'${GEOMETRY}','crop-'||$9,'[0.1]','vec-'||$9,'threadflo.dinov2-vits14-384','1.0.0','imagenet-resize-224-bicubic@1.0.0','bbox-crop-v1',384,'dinov2-worker',false,'fixture-'||$9,$4)`,
    [ref, business, entity, owner, session, targetType, observation, asset, sha]);
  if (reviewed) {
    await query("insert into vision_motif_review_events(id,business_id,actor_id,reference_id,kind,decision) values($1,$2,$3,$4,'usability','usable')", [id(base + 4), business, owner, ref]);
    await query("insert into vision_motif_review_events(id,business_id,actor_id,reference_id,kind,decision) values($1,$2,$3,$4,'inclusion','include')", [id(base + 5), business, owner, ref]);
  }
  return { session, asset, link, observation };
}
