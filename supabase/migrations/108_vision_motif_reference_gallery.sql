begin;
create extension if not exists pgcrypto;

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
grant select, insert, update on public.vision_motif_references to service_role;
grant select, insert on public.vision_motif_review_events to service_role;
grant select, insert on public.vision_motif_gallery_snapshots to service_role;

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
declare result_id uuid; session_row public.vision_capture_sessions; observation public.vision_region_observations; asset public.capture_assets; link public.vision_capture_session_assets;
begin
 if p_input->>'kind' is distinct from 'motif_feature' then raise exception 'motif_job_scope'; end if;
 if p_key is distinct from 'motif-feature:'||(p_input->>'observationId')||':'||(p_input->>'revision')||':threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1' then raise exception 'motif_job_scope'; end if;
 select * into session_row from public.vision_capture_sessions where id=p_session and business_id=p_business;
 if not found or session_row.workflow = 'abandoned' then raise exception 'sources_changed'; end if;
 select * into observation from public.vision_region_observations where id=(p_input->>'observationId')::uuid and business_id=p_business and session_id=p_session;
 if not found then raise exception 'sources_changed'; end if;
 select * into asset from public.capture_assets where id=observation.asset_id and business_id=p_business;
 if not found or asset.entity_id is distinct from session_row.entity_id or asset.target_type is distinct from session_row.target_type or asset.target_id is distinct from session_row.target_id or asset.line_id is distinct from session_row.line_id then raise exception 'sources_changed'; end if;
 select * into link from public.vision_capture_session_assets where session_id=p_session and asset_id=observation.asset_id and active;
 if not found or observation.review_status is distinct from 'saved' or observation.region_type is distinct from 'motif' or observation.revision is distinct from (p_input->>'revision')::integer or observation.original_sha256 is distinct from p_input->>'sha256' or asset.status is distinct from 'stored' or asset.mode is distinct from 'product' or asset.removal_requested_at is not null or asset.metadata->'original'->>'sha256' is distinct from p_input->>'sha256' or not link.active then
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

create or replace function public.vision_motif_snapshot_guard()
returns trigger language plpgsql security invoker set search_path=public as $$
begin
 raise exception 'snapshot_immutable';
end $$;

drop trigger if exists vision_motif_snapshot_guard on public.vision_motif_gallery_snapshots;
create trigger vision_motif_snapshot_guard before update or delete on public.vision_motif_gallery_snapshots
for each row execute function public.vision_motif_snapshot_guard();

create or replace function public.save_motif_reference(p_id uuid,p_business uuid,p_actor uuid,p_role text,p_session uuid,p_key text,p_observation uuid,p_description text)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare session_row public.vision_capture_sessions; observation public.vision_region_observations; asset public.capture_assets; link public.vision_capture_session_assets; existing public.vision_motif_references; feature_job public.visual_pipeline_runs; vector jsonb; canonical text; vector_sha text; crop_sha text; verified boolean; checkpoint text; saved jsonb;
begin
 if p_role not in ('owner','admin','manager','purchase') then raise exception 'reference_denied'; end if;
 if p_description is not null and length(p_description) > 80 then raise exception 'reference_denied'; end if;
 select * into session_row from public.vision_capture_sessions where id=p_session and business_id=p_business;
 if not found or session_row.workflow = 'abandoned' then raise exception 'session_not_found'; end if;
 if session_row.target_type = 'draft' and session_row.user_id is distinct from p_actor then raise exception 'reference_denied'; end if;
 if session_row.target_type is distinct from 'draft' and session_row.user_id is distinct from p_actor and p_role not in ('owner','admin','manager') then raise exception 'reference_denied'; end if;
 select * into observation from public.vision_region_observations where id=p_observation and business_id=p_business and session_id=p_session;
 if not found then raise exception 'reference_source'; end if;
 select * into asset from public.capture_assets where id=observation.asset_id and business_id=p_business;
 if not found or asset.entity_id is distinct from session_row.entity_id or asset.target_type is distinct from session_row.target_type or asset.target_id is distinct from session_row.target_id or asset.line_id is distinct from session_row.line_id then raise exception 'reference_source'; end if;
 select * into link from public.vision_capture_session_assets where session_id=p_session and asset_id=observation.asset_id and active and generation=observation.generation and asset_version=observation.asset_version and original_sha256=observation.original_sha256;
 if not found or observation.review_status is distinct from 'saved' or observation.region_type is distinct from 'motif' or observation.geometry is null or asset.status is distinct from 'stored' or asset.mode is distinct from 'product' or asset.removal_requested_at is not null or asset.metadata->'original'->>'sha256' is distinct from observation.original_sha256 or asset.version is distinct from observation.asset_version then raise exception 'reference_source'; end if;
 select * into existing from public.vision_motif_references where business_id=p_business and idempotency_key=p_key;
 if found then
  if existing.observation_id is distinct from observation.id or existing.revision is distinct from observation.revision then raise exception 'idempotency_conflict'; end if;
  return to_jsonb(existing) - 'vector';
 end if;
 select * into feature_job from public.visual_pipeline_runs where business_id=p_business and lease_protocol=1 and job_key='motif-feature:'||observation.id::text||':'||observation.revision::text||':threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1';
 if not found then raise exception 'model_rejected'; end if;
 canonical := feature_job.output->>'vectorCanonical';
 if feature_job.job_input->>'sha256' is distinct from observation.original_sha256 or feature_job.job_input->>'observationId' is distinct from observation.id::text or feature_job.output->>'status' is distinct from 'extracted' or canonical is null then raise exception 'model_rejected'; end if;
 begin
  vector := canonical::jsonb;
 exception when others then
  raise exception 'model_rejected';
 end;
 if jsonb_typeof(vector) is distinct from 'array' or jsonb_array_length(vector) is distinct from 384 or canonical ~ 'NaN|Infinity' then raise exception 'model_rejected'; end if;
 if coalesce((select sum(abs(value::float8)) from jsonb_array_elements_text(vector) value), 0) = 0 then raise exception 'model_rejected'; end if;
 vector_sha := encode(digest(convert_to(canonical, 'utf8'), 'sha256'), 'hex');
 if feature_job.output->>'vectorSha256' is distinct from vector_sha then raise exception 'model_rejected'; end if;
 verified := coalesce((feature_job.output->>'checkpointVerified')::boolean, false);
 checkpoint := feature_job.output->>'checkpointSha256';
 if verified and checkpoint is distinct from 'b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9' then raise exception 'model_rejected'; end if;
 if not verified then checkpoint := null; end if;
 crop_sha := encode(digest(convert_to(observation.original_sha256||'|'||observation.geometry::text, 'utf8'), 'sha256'), 'hex'); -- Source hash plus geometry. Not a digest of rendered crop pixels.
 insert into public.vision_motif_references(id,business_id,entity_id,owner_id,session_id,target_type,observation_id,revision,asset_id,generation,asset_version,original_sha256,geometry,crop_sha256,vector,vector_sha256,model_id,model_version,preprocessing,recipe,dimension,source,checkpoint_sha256,checkpoint_verified,description,idempotency_key,created_by)
 values(p_id,p_business,session_row.entity_id,session_row.user_id,p_session,session_row.target_type,observation.id,observation.revision,observation.asset_id,observation.generation,observation.asset_version,observation.original_sha256,observation.geometry,crop_sha,vector,vector_sha,'threadflo.dinov2-vits14-384','1.0.0','imagenet-resize-224-bicubic@1.0.0','bbox-crop-v1',384,'dinov2-worker',checkpoint,verified,nullif(p_description,''),p_key,p_actor);
 select to_jsonb(r) - 'vector' into saved from public.vision_motif_references r where r.id=p_id;
 return saved;
end $$;

create or replace function public.append_motif_review(p_id uuid,p_business uuid,p_actor uuid,p_role text,p_reference uuid,p_kind text,p_decision text,p_other uuid,p_group text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare reference_row public.vision_motif_references; saved jsonb;
begin
 if p_role not in ('owner','admin','manager','purchase') then raise exception 'review_denied'; end if;
 if not (p_kind = 'usability' and p_decision in ('usable','unusable','cannot_assess') or p_kind = 'inclusion' and p_decision in ('include','reject_inclusion') or p_kind = 'pair' and p_decision in ('same_shape','different_motif','insufficient_evidence') or p_kind = 'group' and p_decision in ('group_add','group_remove')) then raise exception 'review_denied'; end if;
 select * into reference_row from public.vision_motif_references where id=p_reference and business_id=p_business and removed_at is null;
 if not found then raise exception 'reference_denied'; end if;
 if reference_row.target_type = 'draft' and reference_row.owner_id is distinct from p_actor then raise exception 'review_denied'; end if;
 if p_kind = 'pair' and not exists(select 1 from public.vision_motif_references other where other.id=p_other and other.business_id=p_business and other.entity_id=reference_row.entity_id and other.removed_at is null and other.id<>reference_row.id and (other.target_type is distinct from 'draft' or other.owner_id=p_actor)) then raise exception 'review_denied'; end if;
 if p_kind = 'group' and p_decision = 'group_add' and (p_group is null or length(p_group) > 80) then raise exception 'review_denied'; end if;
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

create or replace function public.list_motif_gallery(p_business uuid,p_actor uuid,p_role text,p_entity uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
begin
 if p_role not in ('owner','admin','manager','purchase') then raise exception 'reference_denied'; end if;
 return jsonb_build_object(
  'references', coalesce((select jsonb_agg(to_jsonb(r) - 'vector') from public.vision_motif_references r where r.business_id=p_business and r.entity_id=p_entity and (r.target_type is distinct from 'draft' or r.owner_id=p_actor)), '[]'::jsonb),
  'reviews', coalesce((select jsonb_agg(to_jsonb(e)) from public.vision_motif_review_events e where e.business_id=p_business and exists(select 1 from public.vision_motif_references r where r.id=e.reference_id and r.business_id=p_business and r.entity_id=p_entity and (r.target_type is distinct from 'draft' or r.owner_id=p_actor)) and (e.actor_id=p_actor or exists(select 1 from public.vision_motif_review_events mine where mine.business_id=p_business and mine.reference_id=e.reference_id and mine.kind=e.kind and mine.actor_id=p_actor))), '[]'::jsonb)
 );
end $$;

create or replace function public.publish_motif_gallery_snapshot(p_business uuid,p_actor uuid,p_role text,p_entity uuid)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare canonical text; snapshot_checksum text; snapshot_id text; snapshot_document jsonb; saved jsonb;
begin
 if p_role not in ('owner','admin','manager') then raise exception 'reference_denied'; end if;
 create temporary table motif_snapshot_eligible(id uuid, revision integer, vector_sha text, crop_sha text) on commit drop;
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
 select r.id, r.revision, r.vector_sha256, r.crop_sha256 from public.vision_motif_references r
 where r.business_id=p_business and r.entity_id=p_entity and r.target_type is distinct from 'draft' and r.removed_at is null and r.source='dinov2-worker' and r.model_id='threadflo.dinov2-vits14-384' and r.model_version='1.0.0' and r.preprocessing='imagenet-resize-224-bicubic@1.0.0' and r.recipe='bbox-crop-v1'
 and exists(select 1 from latest u where u.reference_id=r.id and u.kind='usability' and u.decision='usable')
 and exists(select 1 from latest i where i.reference_id=r.id and i.kind='inclusion' and i.decision='include')
 and not exists(select 1 from disagreement d where d.reference_id=r.id);
 select coalesce(string_agg(id::text||':'||revision::text||':'||vector_sha||':'||crop_sha, ',' order by id::text), '') into canonical from motif_snapshot_eligible;
 snapshot_checksum := encode(digest(convert_to(p_entity::text||'|'||p_business::text||'|reviewed-usable-eligible-v1|threadflo.dinov2-vits14-384|1.0.0|imagenet-resize-224-bicubic@1.0.0|bbox-crop-v1|384|'||canonical, 'utf8'), 'sha256'), 'hex');
 snapshot_id := 'gallery-'||left(snapshot_checksum, 16);
 snapshot_document := jsonb_build_object('id', snapshot_id, 'businessId', p_business, 'entityId', p_entity, 'checksum', snapshot_checksum, 'policy', 'reviewed-usable-eligible-v1', 'modelId', 'threadflo.dinov2-vits14-384', 'modelVersion', '1.0.0', 'preprocessing', 'imagenet-resize-224-bicubic@1.0.0', 'recipe', 'bbox-crop-v1', 'dimension', 384, 'references', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'revision', revision, 'vectorSha256', vector_sha, 'cropSha256', crop_sha) order by id::text) from motif_snapshot_eligible), '[]'::jsonb));
 insert into public.vision_motif_gallery_snapshots(id,business_id,checksum,document,created_by)
 values(snapshot_id,p_business,snapshot_checksum,snapshot_document,p_actor)
 on conflict (business_id, checksum) do nothing;
 select s.document into saved from public.vision_motif_gallery_snapshots s where s.business_id=p_business and s.checksum=snapshot_checksum;
 return saved;
end $$;

create or replace function public.retrieve_motif_snapshot(p_business uuid,p_actor uuid,p_role text,p_entity uuid,p_snapshot text,p_session uuid,p_observation uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare snapshot_row public.vision_motif_gallery_snapshots; session_row public.vision_capture_sessions; observation public.vision_region_observations; asset public.capture_assets; link public.vision_capture_session_assets; feature_job public.visual_pipeline_runs; query_vector jsonb; result jsonb;
begin
 if p_role not in ('owner','admin','manager','purchase') then raise exception 'reference_denied'; end if;
 select * into snapshot_row from public.vision_motif_gallery_snapshots where id=p_snapshot and business_id=p_business;
 if not found or snapshot_row.document->>'entityId' is distinct from p_entity::text then raise exception 'snapshot_denied'; end if;
 select * into session_row from public.vision_capture_sessions where id=p_session and business_id=p_business and entity_id=p_entity;
 if not found then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 if session_row.target_type = 'draft' and session_row.user_id is distinct from p_actor then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 select * into observation from public.vision_region_observations where id=p_observation and business_id=p_business and session_id=p_session;
 if not found or observation.review_status is distinct from 'saved' then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 select * into asset from public.capture_assets where id=observation.asset_id and business_id=p_business;
 if not found or asset.entity_id is distinct from session_row.entity_id or asset.target_type is distinct from session_row.target_type or asset.target_id is distinct from session_row.target_id or asset.line_id is distinct from session_row.line_id or asset.status is distinct from 'stored' or asset.removal_requested_at is not null or asset.metadata->'original'->>'sha256' is distinct from observation.original_sha256 then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 select * into link from public.vision_capture_session_assets where session_id=p_session and asset_id=observation.asset_id and active and generation=observation.generation and asset_version=observation.asset_version and original_sha256=observation.original_sha256;
 if not found then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 select * into feature_job from public.visual_pipeline_runs where business_id=p_business and lease_protocol=1 and job_key='motif-feature:'||observation.id::text||':'||observation.revision::text||':threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1';
 if not found or feature_job.output->>'status' is distinct from 'extracted' or feature_job.job_input->>'sha256' is distinct from observation.original_sha256 then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 query_vector := (feature_job.output->>'vectorCanonical')::jsonb;
 with allowed as (
  select value->>'id' as id from jsonb_array_elements(snapshot_row.document->'references') value
 ), scored as (
  select r.id as reference_id,
   (select case when g.decision='group_add' then g.group_id else null end from public.vision_motif_review_events g where g.reference_id=r.id and g.kind='group' order by g.created_at desc limit 1) as group_id, -- Live label. A group edit does not change the stored snapshot.
   (select sum((q.value::float8)*(g.value::float8)) from jsonb_array_elements_text(query_vector) with ordinality q(value, n) join jsonb_array_elements_text(r.vector) with ordinality g(value, n) on g.n=q.n)
    / nullif(sqrt((select sum(power(value::float8, 2)) from jsonb_array_elements_text(query_vector) value)) * sqrt((select sum(power(value::float8, 2)) from jsonb_array_elements_text(r.vector) value)), 0) as cosine
  from public.vision_motif_references r
  join allowed on allowed.id=r.id::text
  where r.business_id=p_business and r.entity_id=p_entity and r.removed_at is null and r.target_type is distinct from 'draft'
   and r.asset_id is distinct from observation.asset_id and r.original_sha256 is distinct from observation.original_sha256 and r.observation_id is distinct from observation.id
   and r.model_id='threadflo.dinov2-vits14-384' and r.model_version='1.0.0' and r.preprocessing='imagenet-resize-224-bicubic@1.0.0' and r.recipe='bbox-crop-v1'
 )
 select coalesce(jsonb_agg(jsonb_build_object('referenceId', reference_id, 'groupId', group_id, 'cosine', cosine, 'provisional', true, 'scoreInterpretation', 'uncalibrated_ranking') order by cosine desc), '[]'::jsonb) into result
 from (select * from scored where cosine is not null order by cosine desc limit 5) top_rows;
 return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', case when jsonb_array_length(result)=0 then 'no_reliable_match' else 'candidates' end, 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', result, 'reason', 'Uncalibrated ranking. A similar crop is not an accepted motif identity.');
end $$;

notify pgrst, 'reload schema';
commit;
