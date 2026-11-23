begin;

create table if not exists public.vision_motif_references (
 id uuid primary key,
 business_id uuid not null,
 entity_id uuid not null,
 owner_id uuid not null,
 session_id uuid not null,
 target_type text not null check (target_type in ('draft', 'product')),
 observation_id uuid not null,
 revision integer not null,
 asset_id uuid not null,
 generation integer not null,
 asset_version integer not null,
 original_sha256 text not null,
 geometry jsonb not null,
 coordinate_space text not null default 'image-normalized-v1',
 crop_sha256 text not null,
 vector jsonb not null,
 vector_sha256 text not null,
 model_id text not null,
 model_version text not null,
 preprocessing text not null,
 recipe text not null,
 dimension integer not null,
 source text not null,
 checkpoint_sha256 text,
 checkpoint_verified boolean not null,
 description text,
 removed_at timestamptz,
 idempotency_key text not null,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 unique (business_id, idempotency_key)
);

create table if not exists public.vision_motif_review_events (
 id uuid primary key,
 business_id uuid not null,
 actor_id uuid not null,
 reference_id uuid not null references public.vision_motif_references(id),
 kind text not null,
 decision text not null,
 other_reference_id uuid,
 group_id text,
 created_at timestamptz not null default now()
);

create table if not exists public.vision_motif_gallery_snapshots (
 id text primary key,
 business_id uuid not null,
 checksum text not null,
 document jsonb not null,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 unique (business_id, checksum)
);

create index if not exists vision_motif_reference_business on public.vision_motif_references(business_id, observation_id);
create index if not exists vision_motif_review_reference on public.vision_motif_review_events(reference_id, created_at);

alter table public.vision_motif_references enable row level security;
alter table public.vision_motif_review_events enable row level security;
alter table public.vision_motif_gallery_snapshots enable row level security;
revoke all on public.vision_motif_references, public.vision_motif_review_events, public.vision_motif_gallery_snapshots from public, anon, authenticated;
grant select, insert, update, delete on public.vision_motif_references, public.vision_motif_review_events, public.vision_motif_gallery_snapshots to service_role;

create or replace function public.vision_motif_reference_guard()
returns trigger language plpgsql security invoker set search_path=public as $$
begin
 if new.vector is distinct from old.vector or new.original_sha256 is distinct from old.original_sha256 or new.geometry is distinct from old.geometry or new.model_id is distinct from old.model_id then
  raise exception 'reference_immutable';
 end if;
 if old.removed_at is not null or new.removed_at is null then raise exception 'reference_immutable'; end if;
 return new;
end $$;

drop trigger if exists vision_motif_reference_guard on public.vision_motif_references;
create trigger vision_motif_reference_guard before update on public.vision_motif_references
for each row execute function public.vision_motif_reference_guard();

create or replace function public.vision_motif_review_guard()
returns trigger language plpgsql security invoker set search_path=public as $$
begin
 raise exception 'review_immutable';
end $$;

drop trigger if exists vision_motif_review_guard on public.vision_motif_review_events;
create trigger vision_motif_review_guard before update or delete on public.vision_motif_review_events
for each row execute function public.vision_motif_review_guard();

create or replace function public.enqueue_motif_feature_job(p_id uuid, p_business uuid, p_session uuid, p_key text, p_input jsonb)
returns uuid language plpgsql security invoker set search_path=public as $$
declare result_id uuid; observation public.vision_region_observations; asset public.capture_assets; link public.vision_capture_session_assets;
begin
 if p_input->>'kind' is distinct from 'motif_feature' then raise exception 'motif_job_scope'; end if;
 if p_key is distinct from 'motif-feature:'||(p_input->>'observationId')||':'||(p_input->>'revision')||':threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1' then raise exception 'motif_job_scope'; end if;
 select * into observation from public.vision_region_observations where id=(p_input->>'observationId')::uuid and business_id=p_business and session_id=p_session;
 select * into asset from public.capture_assets where id=observation.asset_id and business_id=p_business;
 select * into link from public.vision_capture_session_assets where session_id=p_session and asset_id=observation.asset_id and active;
 if observation.review_status is distinct from 'saved' or observation.region_type is distinct from 'motif' or observation.revision is distinct from (p_input->>'revision')::integer or observation.original_sha256 is distinct from p_input->>'sha256' or asset.status is distinct from 'stored' or asset.mode is distinct from 'product' or asset.removal_requested_at is not null or asset.metadata->'original'->>'sha256' is distinct from p_input->>'sha256' or not link.active then
  raise exception 'sources_changed';
 end if;
 select id into result_id from public.visual_pipeline_runs where business_id=p_business and job_key=p_key and lease_protocol=1;
 if found then
  if (select job_input->>'sha256' from public.visual_pipeline_runs where id=result_id) is distinct from p_input->>'sha256' then raise exception 'sources_changed'; end if;
  return result_id;
 end if;
 insert into public.visual_pipeline_runs(id,business_id,image_id,capture_run_id,pipeline_version,status,lease_protocol,job_key,job_input)
 values(p_id,p_business,null,null,'garment-worker-v1','queued',1,p_key,p_input);
 return p_id;
end $$;

create or replace function public.save_motif_reference(p_id uuid,p_business uuid,p_actor uuid,p_role text,p_session uuid,p_key text,p_reference jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare session_row public.vision_capture_sessions; observation public.vision_region_observations; asset public.capture_assets; existing public.vision_motif_references; feature_job public.visual_pipeline_runs; vector jsonb; saved jsonb;
begin
 if p_role not in ('owner','admin','manager','purchase') then raise exception 'reference_denied'; end if;
 if p_reference->>'source' is distinct from 'dinov2-worker' or p_reference->>'recipe' is distinct from 'bbox-crop-v1' or p_reference->>'modelId' is distinct from 'threadflo.dinov2-vits14-384' or p_reference->>'modelVersion' is distinct from '1.0.0' or p_reference->>'preprocessing' is distinct from 'imagenet-resize-224-bicubic@1.0.0' then raise exception 'model_rejected'; end if;
 vector := p_reference->'vector';
 if jsonb_typeof(vector) is distinct from 'array' or jsonb_array_length(vector) is distinct from 384 then raise exception 'model_rejected'; end if;
 select * into session_row from public.vision_capture_sessions where id=p_session and business_id=p_business;
 if not found or session_row.workflow = 'abandoned' then raise exception 'session_not_found'; end if;
 if session_row.target_type = 'draft' and session_row.user_id is distinct from p_actor then raise exception 'reference_denied'; end if;
 if session_row.target_type is distinct from 'draft' and session_row.user_id is distinct from p_actor and p_role not in ('owner','admin','manager') then raise exception 'reference_denied'; end if;
 select * into observation from public.vision_region_observations where id=(p_reference->>'observationId')::uuid and business_id=p_business and session_id=p_session;
 select * into asset from public.capture_assets where id=observation.asset_id and business_id=p_business;
 if observation.review_status is distinct from 'saved' or observation.region_type is distinct from 'motif' or observation.revision is distinct from (p_reference->>'revision')::integer or observation.original_sha256 is distinct from p_reference->>'originalSha256' or asset.status is distinct from 'stored' or asset.removal_requested_at is not null or asset.metadata->'original'->>'sha256' is distinct from observation.original_sha256 then raise exception 'reference_source'; end if;
 select * into existing from public.vision_motif_references where business_id=p_business and idempotency_key=p_key;
 if found then
  if existing.vector_sha256 is distinct from p_reference->>'vectorSha256' or existing.observation_id is distinct from observation.id or existing.revision is distinct from observation.revision then raise exception 'idempotency_conflict'; end if;
  return to_jsonb(existing);
 end if;
 select * into feature_job from public.visual_pipeline_runs where business_id=p_business and lease_protocol=1 and job_key='motif-feature:'||observation.id::text||':'||observation.revision::text||':threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1';
 if not found or feature_job.job_input->>'sha256' is distinct from observation.original_sha256 or feature_job.output->>'status' is distinct from 'extracted' or feature_job.output->>'vectorSha256' is distinct from p_reference->>'vectorSha256' or coalesce((feature_job.output->>'checkpointVerified')::boolean, true) then raise exception 'model_rejected'; end if;
 insert into public.vision_motif_references(id,business_id,entity_id,owner_id,session_id,target_type,observation_id,revision,asset_id,generation,asset_version,original_sha256,geometry,crop_sha256,vector,vector_sha256,model_id,model_version,preprocessing,recipe,dimension,source,checkpoint_sha256,checkpoint_verified,description,idempotency_key,created_by)
 values(p_id,p_business,session_row.entity_id,session_row.user_id,p_session,session_row.target_type,observation.id,observation.revision,observation.asset_id,observation.generation,observation.asset_version,observation.original_sha256,p_reference->'geometry',p_reference->>'cropSha256',vector,p_reference->>'vectorSha256',p_reference->>'modelId',p_reference->>'modelVersion',p_reference->>'preprocessing',p_reference->>'recipe',384,p_reference->>'source',p_reference->>'checkpointSha256',coalesce((p_reference->>'checkpointVerified')::boolean,false),p_reference->>'description',p_key,p_actor);
 select to_jsonb(r) into saved from public.vision_motif_references r where r.id=p_id;
 return saved;
end $$;

create or replace function public.append_motif_review(p_id uuid,p_business uuid,p_actor uuid,p_role text,p_reference uuid,p_kind text,p_decision text,p_other uuid,p_group text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare reference_row public.vision_motif_references; saved jsonb;
begin
 if p_role not in ('owner','admin','manager','purchase') then raise exception 'review_denied'; end if;
 if p_kind not in ('usability','inclusion','pair','group') then raise exception 'review_denied'; end if;
 select * into reference_row from public.vision_motif_references where id=p_reference and business_id=p_business and removed_at is null;
 if not found then raise exception 'reference_denied'; end if;
 if reference_row.target_type = 'draft' and reference_row.owner_id is distinct from p_actor then raise exception 'review_denied'; end if;
 if p_kind = 'pair' and p_other is null then raise exception 'review_denied'; end if;
 if p_kind = 'group' and p_decision = 'group_add' and p_group is null then raise exception 'review_denied'; end if;
 insert into public.vision_motif_review_events(id,business_id,actor_id,reference_id,kind,decision,other_reference_id,group_id)
 values(p_id,p_business,p_actor,p_reference,p_kind,p_decision,p_other,p_group);
 select to_jsonb(e) into saved from public.vision_motif_review_events e where e.id=p_id;
 return saved;
end $$;

create or replace function public.revoke_motif_reference(p_business uuid,p_actor uuid,p_role text,p_reference uuid)
returns boolean language plpgsql security invoker set search_path=public as $$
declare reference_row public.vision_motif_references;
begin
 select * into reference_row from public.vision_motif_references where id=p_reference and business_id=p_business;
 if not found then raise exception 'reference_denied'; end if;
 if reference_row.owner_id is distinct from p_actor and p_role not in ('owner','admin','manager') then raise exception 'reference_denied'; end if;
 if reference_row.target_type = 'draft' and reference_row.owner_id is distinct from p_actor then raise exception 'reference_denied'; end if;
 update public.vision_motif_references set removed_at=now() where id=p_reference and removed_at is null;
 return true;
end $$;

create or replace function public.list_motif_gallery(p_business uuid,p_actor uuid,p_role text)
returns jsonb language plpgsql security invoker set search_path=public as $$
begin
 if p_role not in ('owner','admin','manager','purchase') then raise exception 'reference_denied'; end if;
 return jsonb_build_object(
  'references', coalesce((select jsonb_agg(to_jsonb(r)) from public.vision_motif_references r where r.business_id=p_business and (r.target_type is distinct from 'draft' or r.owner_id=p_actor)), '[]'::jsonb),
  'reviews', coalesce((select jsonb_agg(to_jsonb(e)) from public.vision_motif_review_events e where e.business_id=p_business and exists(select 1 from public.vision_motif_references r where r.id=e.reference_id and r.business_id=p_business and (r.target_type is distinct from 'draft' or r.owner_id=p_actor))), '[]'::jsonb)
 );
end $$;

create or replace function public.publish_motif_gallery_snapshot(p_business uuid,p_actor uuid,p_role text,p_checksum text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare canonical text; snapshot_checksum text; snapshot_id text; snapshot_document jsonb; saved jsonb;
begin
 if p_role not in ('owner','admin','manager') then raise exception 'reference_denied'; end if;
 create temporary table motif_snapshot_eligible(id uuid, revision integer) on commit drop;
 insert into motif_snapshot_eligible
 with latest as (
  select distinct on (reference_id, kind) reference_id, kind, decision
  from public.vision_motif_review_events where business_id=p_business
  order by reference_id, kind, created_at desc
 ), actor_latest as (
  select distinct on (reference_id, kind, actor_id) reference_id, kind, decision
  from public.vision_motif_review_events where business_id=p_business and kind in ('inclusion','usability')
  order by reference_id, kind, actor_id, created_at desc
 ), disagreement as (
  select reference_id from actor_latest group by reference_id, kind having count(distinct decision) > 1
 )
 select r.id, r.revision from public.vision_motif_references r
 where r.business_id=p_business and r.target_type is distinct from 'draft' and r.removed_at is null and r.source='dinov2-worker' and r.model_id='threadflo.dinov2-vits14-384' and r.model_version='1.0.0' and r.preprocessing='imagenet-resize-224-bicubic@1.0.0' and r.recipe='bbox-crop-v1'
 and exists(select 1 from latest u where u.reference_id=r.id and u.kind='usability' and u.decision='usable')
 and exists(select 1 from latest i where i.reference_id=r.id and i.kind='inclusion' and i.decision='include')
 and not exists(select 1 from disagreement d where d.reference_id=r.id);
 select coalesce(string_agg(id::text||':'||revision::text, ',' order by id::text), '') into canonical from motif_snapshot_eligible;
 snapshot_checksum := md5(p_business::text||'|reviewed-usable-eligible-v1|threadflo.dinov2-vits14-384|1.0.0|imagenet-resize-224-bicubic@1.0.0|bbox-crop-v1|384|'||canonical);
 if snapshot_checksum is distinct from p_checksum then raise exception 'gallery_checksum'; end if;
 snapshot_id := 'gallery-'||left(snapshot_checksum, 16);
 snapshot_document := jsonb_build_object('id', snapshot_id, 'businessId', p_business, 'checksum', snapshot_checksum, 'policy', 'reviewed-usable-eligible-v1', 'references', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'revision', revision) order by id::text) from motif_snapshot_eligible), '[]'::jsonb));
 insert into public.vision_motif_gallery_snapshots(id,business_id,checksum,document,created_by)
 values(snapshot_id,p_business,snapshot_checksum,snapshot_document,p_actor)
 on conflict (business_id, checksum) do nothing;
 select s.document into saved from public.vision_motif_gallery_snapshots s where s.business_id=p_business and s.checksum=snapshot_checksum;
 return saved;
end $$;

notify pgrst, 'reload schema';
commit;
