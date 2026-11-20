begin;
-- Specialist capture sessions sit beside capture_runs. capture_runs status stays
-- the processing state of an existing analysis run. It is not physical coverage.
create table if not exists public.vision_capture_sessions (
 id uuid primary key,
 business_id uuid not null references public.businesses(id),
 user_id uuid not null references auth.users(id),
 entity_id uuid not null references public.company_entities(id),
 target_type text not null check (target_type in ('draft','product')),
 target_id text not null check (length(target_id) between 1 and 160),
 line_id text check (line_id is null or length(line_id) between 1 and 160),
 profile_id uuid references public.clothing_profiles(id),
 workflow text not null default 'draft' check (workflow in ('draft','capturing','submitted','abandoned')),
 protocol text not null default 'saree-v1' check (protocol = 'saree-v1'),
 review text not null default 'unreviewed' check (review in ('unreviewed','needs_review','reviewed','rejected')),
 revision integer not null default 1 check (revision > 0),
 idempotency_key text not null check (length(idempotency_key) between 8 and 80),
 exception jsonb,
 corrections jsonb not null default '[]',
 proposals jsonb not null default '[]',
 reviewed jsonb not null default '[]',
 review_history jsonb not null default '[]',
 source_manifest jsonb not null default '[]',
 pipeline_run_id uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (business_id, user_id, idempotency_key)
);
create table if not exists public.vision_capture_session_assets (
 id uuid primary key,
 session_id uuid not null references public.vision_capture_sessions(id),
 business_id uuid not null,
 asset_id uuid not null references public.capture_assets(id),
 view_role text not null check (view_role in ('overview','body_detail','border_detail','pallu_detail','motif_detail')),
 generation integer not null check (generation > 0),
 active boolean not null default true,
 original_sha256 text not null,
 asset_version integer not null check (asset_version > 0),
 created_at timestamptz not null default now(),
 unique (session_id, asset_id)
);
create index if not exists vision_capture_session_target on public.vision_capture_sessions(business_id, entity_id, target_type, target_id);
create unique index if not exists vision_capture_one_active_view on public.vision_capture_session_assets(session_id, view_role) where active;
do $$ declare t text; begin
 foreach t in array array['vision_capture_sessions','vision_capture_session_assets'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('grant select, insert, update, delete on public.%I to service_role', t);
 end loop;
end $$;

create or replace function public.protect_vision_capture_session() returns trigger language plpgsql set search_path=public as $$
begin
 if new.business_id is distinct from old.business_id or new.user_id is distinct from old.user_id
  or new.entity_id is distinct from old.entity_id or new.target_type is distinct from old.target_type
  or new.target_id is distinct from old.target_id or new.line_id is distinct from old.line_id
  or new.idempotency_key is distinct from old.idempotency_key or new.protocol is distinct from old.protocol then
  raise exception 'session_identity_immutable';
 end if;
 if (new.reviewed is distinct from old.reviewed or new.review_history is distinct from old.review_history)
  and current_setting('vision.reviewer', true) is distinct from 'authorized' then
  raise exception 'review_authority';
 end if;
 return new;
end $$;
drop trigger if exists vision_capture_session_identity on public.vision_capture_sessions;
create trigger vision_capture_session_identity before update on public.vision_capture_sessions
for each row execute function public.protect_vision_capture_session();

create or replace function public.open_vision_capture_session(
 p_id uuid, p_business uuid, p_actor uuid, p_entity uuid, p_target_type text, p_target_id text, p_line text, p_profile uuid, p_key text
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare row public.vision_capture_sessions;
begin
 if p_target_type not in ('draft','product') or length(coalesce(p_target_id,'')) not between 1 and 160
  or (p_line is not null and length(p_line) not between 1 and 160) or length(coalesce(p_key,'')) not between 8 and 80 then
  raise exception 'invalid_session';
 end if;
 insert into public.vision_capture_sessions(id,business_id,user_id,entity_id,target_type,target_id,line_id,profile_id,idempotency_key)
 values(p_id,p_business,p_actor,p_entity,p_target_type,p_target_id,p_line,p_profile,p_key)
 on conflict (business_id, user_id, idempotency_key) do nothing;
 select * into row from public.vision_capture_sessions where business_id=p_business and user_id=p_actor and idempotency_key=p_key;
 if row.target_type is distinct from p_target_type or row.target_id is distinct from p_target_id
  or row.entity_id is distinct from p_entity or row.line_id is distinct from p_line or row.profile_id is distinct from p_profile then
  raise exception 'idempotency_scope';
 end if;
 return to_jsonb(row);
end $$;

create or replace function public.attach_vision_capture_asset(
 p_business uuid, p_actor uuid, p_session uuid, p_revision integer, p_asset uuid, p_view text
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare s public.vision_capture_sessions; a public.capture_assets; next_generation integer; existing uuid; direct boolean; bound boolean;
begin
 if p_view not in ('overview','body_detail','border_detail','pallu_detail','motif_detail') then raise exception 'invalid_view'; end if;
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business and user_id=p_actor for update;
 if not found then raise exception 'session_not_found'; end if;
 if s.revision is distinct from p_revision then raise exception 'revision_conflict'; end if;
 if s.workflow not in ('draft','capturing') then raise exception 'session_closed'; end if;
 select id into existing from public.vision_capture_session_assets where session_id=s.id and asset_id=p_asset;
 if existing is not null then
  if not exists(select 1 from public.vision_capture_session_assets where id=existing and view_role=p_view and active) then raise exception 'duplicate_asset'; end if;
  return to_jsonb(s);
 end if;
 select * into a from public.capture_assets where id=p_asset and business_id=p_business and status='stored' and removal_requested_at is null for share;
 if not found or coalesce(a.metadata->'original'->>'sha256','')='' then raise exception 'asset_not_stored'; end if;
 if a.mode is distinct from 'product' then raise exception 'asset_scope'; end if;
 direct := a.entity_id is not distinct from s.entity_id and a.target_type=s.target_type and a.target_id=s.target_id and a.line_id is not distinct from s.line_id
  and (s.target_type<>'draft' or a.user_id=s.user_id);
 bound := false;
 if not direct and s.target_type='product' and a.target_type='draft' and a.entity_id=s.entity_id and a.line_id is not distinct from s.line_id then
  select exists(select 1 from public.product_profile_bindings b join public.clothing_profiles p on p.id=b.profile_id and p.business_id=b.business_id
   where b.business_id=s.business_id and b.product_id::text=s.target_id and b.entity_id=s.entity_id and b.draft_id=a.target_id and b.line_id=a.line_id
   and exists(select 1 from jsonb_array_elements(coalesce(p.document->'assets','[]'::jsonb)) item where item->>'asset_id'=a.id::text)) into bound;
 end if;
 if not direct and not bound then raise exception 'asset_scope'; end if;
 select coalesce(max(link.generation),0)+1 into next_generation from public.vision_capture_session_assets link where link.session_id=s.id and link.view_role=p_view;
 update public.vision_capture_session_assets set active=false where session_id=s.id and view_role=p_view and active;
 insert into public.vision_capture_session_assets(id,session_id,business_id,asset_id,view_role,generation,original_sha256,asset_version)
 values(gen_random_uuid(),s.id,p_business,a.id,p_view,next_generation,a.metadata->'original'->>'sha256',a.version);
 perform set_config('vision.reviewer','authorized',true);
 update public.vision_capture_sessions set reviewed=(
  select coalesce(jsonb_agg(case when entry ? 'supersededAt' then entry
   when exists(select 1 from jsonb_array_elements(coalesce(entry->'sources','[]'::jsonb)) src
    where not exists(select 1 from public.vision_capture_session_assets link where link.session_id=s.id and link.active and link.asset_id::text=src->>'assetId'
     and link.generation=(src->>'generation')::integer and link.asset_version=(src->>'version')::integer and link.original_sha256=src->>'sha256'))
   then entry||jsonb_build_object('supersededAt',clock_timestamp()) else entry end), '[]'::jsonb)
  from jsonb_array_elements(reviewed) entry)
 where id=s.id;
 update public.vision_capture_sessions set workflow='capturing', revision=revision+1, updated_at=now() where id=s.id returning * into s;
 return to_jsonb(s);
end $$;

create or replace function public.correct_vision_capture(
 p_business uuid, p_actor uuid, p_session uuid, p_revision integer, p_corrections jsonb
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare s public.vision_capture_sessions; prior integer; incoming integer;
begin
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business and user_id=p_actor for update;
 if not found then raise exception 'session_not_found'; end if;
 if s.revision is distinct from p_revision then raise exception 'revision_conflict'; end if;
 if s.workflow not in ('draft','capturing') then raise exception 'session_closed'; end if;
 prior := coalesce((select (c->>'attempts')::integer from jsonb_array_elements(s.corrections) c where c->>'code'='potential_fold' limit 1), 0);
 select (c->>'attempts')::integer into incoming from jsonb_array_elements(p_corrections) c where c->>'code'='potential_fold' limit 1;
 if incoming is null or incoming<>prior+1 or incoming>1 or jsonb_array_length(p_corrections)<>1 then raise exception 'fold_prompt_limit'; end if;
 update public.vision_capture_sessions set corrections=jsonb_build_array(jsonb_build_object('code','potential_fold','attempts',incoming,'limit',1)), revision=revision+1, updated_at=now() where id=s.id returning * into s;
 return to_jsonb(s);
end $$;

create or replace function public.except_vision_capture(
 p_business uuid, p_actor uuid, p_role text, p_session uuid, p_revision integer, p_reason text
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare s public.vision_capture_sessions;
begin
 if p_role not in ('owner','admin','manager') or length(trim(coalesce(p_reason,''))) not between 3 and 400 then raise exception 'exception_denied'; end if;
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business for update;
 if not found then raise exception 'session_not_found'; end if;
 if s.revision is distinct from p_revision then raise exception 'revision_conflict'; end if;
 if s.workflow not in ('draft','capturing') then raise exception 'session_closed'; end if;
 update public.vision_capture_sessions set exception=jsonb_build_object('reason',trim(p_reason),'actorId',p_actor,'at',clock_timestamp()), revision=revision+1, updated_at=now()
 where id=s.id returning * into s;
 return to_jsonb(s);
end $$;

create or replace function public.review_vision_capture(
 p_business uuid, p_actor uuid, p_role text, p_session uuid, p_revision integer, p_review text, p_reviewed jsonb
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare s public.vision_capture_sessions; entry jsonb; src jsonb; validated jsonb:='[]'::jsonb; sources jsonb;
begin
 if p_role not in ('owner','admin','manager') or p_review not in ('reviewed','rejected','needs_review') then raise exception 'review_authority'; end if;
 if jsonb_typeof(p_reviewed)<>'array' then raise exception 'coverage_sources'; end if;
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business for update;
 if not found then raise exception 'session_not_found'; end if;
 if s.revision is distinct from p_revision then raise exception 'revision_conflict'; end if;
 for entry in select value from jsonb_array_elements(p_reviewed) loop
  if entry->>'task' not in ('body_palette','motif_similarity','border_geometry','whole_layout')
   or entry->>'state' not in ('unassessed','sufficient','uncertain','known_limited')
   or coalesce(entry->>'attributesAccepted','false')<>'false' then raise exception 'coverage_sources'; end if;
  sources := coalesce(entry->'sources','[]'::jsonb);
  if jsonb_typeof(sources)<>'array' or (entry->>'state'='sufficient' and jsonb_array_length(sources)=0) then raise exception 'coverage_sources'; end if;
  for src in select value from jsonb_array_elements(sources) loop
   if coalesce(src->>'assetId','')!~'^[0-9a-fA-F-]{36}$' or coalesce(src->>'sha256','')='' then raise exception 'coverage_sources'; end if;
   if not exists(select 1 from public.vision_capture_session_assets link join public.capture_assets asset on asset.id=link.asset_id
    where link.session_id=s.id and link.business_id=p_business and link.active and link.asset_id=(src->>'assetId')::uuid
     and link.generation=(src->>'generation')::integer and link.asset_version=(src->>'version')::integer and link.original_sha256=src->>'sha256'
     and asset.business_id=p_business and asset.mode='product' and asset.status='stored' and asset.removal_requested_at is null
     and asset.version=link.asset_version and asset.metadata->'original'->>'sha256'=link.original_sha256
     and s.protocol='saree-v1'
     and ((entry->>'task'='body_palette' and link.view_role in ('body_detail','overview'))
      or (entry->>'task'='border_geometry' and link.view_role='border_detail')
      or (entry->>'task'='motif_similarity' and link.view_role='motif_detail')
      or (entry->>'task'='whole_layout' and link.view_role in ('overview','body_detail','border_detail','pallu_detail')))) then
    raise exception 'coverage_sources';
   end if;
  end loop;
  if entry->>'task'='whole_layout' and entry->>'state'='sufficient' then
   if not exists(select 1 from jsonb_array_elements(sources) source_item join public.vision_capture_session_assets link on link.session_id=s.id and link.active and link.asset_id=(source_item->>'assetId')::uuid and link.view_role='overview' and link.generation=(source_item->>'generation')::integer and link.original_sha256=source_item->>'sha256') then raise exception 'coverage_sources'; end if;
   if coalesce(entry#>>'{layout,visibleRegions,body}','')<>'true' or coalesce(entry#>>'{layout,visibleRegions,border}','')<>'true' or coalesce(entry#>>'{layout,visibleRegions,pallu}','')<>'true' or coalesce(entry#>>'{layout,spatialRelationships}','')<>'true' then raise exception 'coverage_sources'; end if;
  end if;
  validated := validated||jsonb_build_array(jsonb_build_object('task',entry->>'task','state',entry->>'state','sources',sources,'reason',nullif(entry->>'reason',''),'assessedBy','human','reviewed',true,'attributesAccepted',false,'layout',case when entry->>'task'='whole_layout' then jsonb_build_object('visibleRegions',jsonb_build_object('body',coalesce(entry#>>'{layout,visibleRegions,body}','')='true','border',coalesce(entry#>>'{layout,visibleRegions,border}','')='true','pallu',coalesce(entry#>>'{layout,visibleRegions,pallu}','')='true'),'spatialRelationships',coalesce(entry#>>'{layout,spatialRelationships}','')='true') else null end));
 end loop;
 perform set_config('vision.reviewer','authorized',true);
 update public.vision_capture_sessions set review=p_review, review_history=review_history||reviewed, reviewed=validated, revision=revision+1, updated_at=now() where id=s.id returning * into s;
 return to_jsonb(s);
end $$;

create or replace function public.abandon_vision_capture(p_business uuid, p_actor uuid, p_session uuid, p_revision integer)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare s public.vision_capture_sessions;
begin
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business and user_id=p_actor for update;
 if not found then raise exception 'session_not_found'; end if;
 if s.revision is distinct from p_revision then raise exception 'revision_conflict'; end if;
 if s.workflow='submitted' then raise exception 'session_closed'; end if;
 if s.workflow='abandoned' then return to_jsonb(s); end if;
 update public.vision_capture_sessions set workflow='abandoned', revision=revision+1, updated_at=now() where id=s.id returning * into s;
 return to_jsonb(s);
end $$;

create or replace function public.submit_vision_capture(p_business uuid, p_actor uuid, p_session uuid, p_revision integer)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare s public.vision_capture_sessions; required text[]; missing text[]; job uuid;
begin
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business and user_id=p_actor for update;
 if not found then raise exception 'session_not_found'; end if;
 if s.workflow='submitted' then
  if s.pipeline_run_id is null then
   job := public.enqueue_garment_job(gen_random_uuid(), p_business, null, null, 'vision-session:'||s.id::text, jsonb_build_object('kind','vision_capture_session','sessionId',s.id,'manifest',s.source_manifest));
   update public.vision_capture_sessions set pipeline_run_id=job, updated_at=now() where id=s.id and pipeline_run_id is null returning * into s;
  end if;
  return to_jsonb(s);
 end if;
 if s.revision is distinct from p_revision then raise exception 'revision_conflict'; end if;
 if s.workflow<>'capturing' and s.workflow<>'draft' then raise exception 'session_closed'; end if;
 required := case s.protocol when 'saree-v1' then array['overview','body_detail','border_detail','pallu_detail'] else null end;
 if required is null then raise exception 'invalid_protocol'; end if;
 select coalesce(array_agg(required_view), '{}') into missing from unnest(required) required_view
 where not exists(select 1 from public.vision_capture_session_assets link join public.capture_assets asset on asset.id=link.asset_id
  where link.session_id=s.id and link.active and link.view_role=required_view and asset.business_id=s.business_id and asset.mode='product'
   and asset.status='stored' and asset.removal_requested_at is null and asset.version=link.asset_version and asset.metadata->'original'->>'sha256'=link.original_sha256);
 if cardinality(missing)>0 and s.exception is null then raise exception 'required_views_missing'; end if;
 update public.vision_capture_sessions set workflow='submitted',
  review=case when review in ('reviewed','rejected') then review else 'needs_review' end,
  source_manifest=(select coalesce(jsonb_agg(jsonb_build_object('id',asset_id,'view',view_role,'version',asset_version,'sha256',original_sha256,'generation',generation) order by view_role), '[]')
   from public.vision_capture_session_assets where session_id=s.id and active),
  revision=revision+1, updated_at=now() where id=s.id returning * into s;
 job := public.enqueue_garment_job(gen_random_uuid(), p_business, null, null, 'vision-session:'||s.id::text, jsonb_build_object('kind','vision_capture_session','sessionId',s.id,'manifest',s.source_manifest));
 update public.vision_capture_sessions set pipeline_run_id=job, updated_at=now() where id=s.id and pipeline_run_id is null returning * into s;
 return to_jsonb(s);
end $$;

create or replace function public.bind_vision_capture_job(p_business uuid, p_session uuid, p_job uuid)
returns uuid language plpgsql security invoker set search_path=public as $$
declare bound uuid;
begin
 update public.vision_capture_sessions s set pipeline_run_id=p_job
 where s.id=p_session and s.business_id=p_business and s.workflow='submitted' and s.pipeline_run_id is null
 and exists(select 1 from public.visual_pipeline_runs j where j.id=p_job and j.business_id=p_business and j.lease_protocol=1 and j.job_key='vision-session:'||s.id::text and j.job_input->>'kind'='vision_capture_session' and j.job_input->>'sessionId'=s.id::text and j.job_input->'manifest'=s.source_manifest);
 select pipeline_run_id into bound from public.vision_capture_sessions where id=p_session and business_id=p_business;
 return bound;
end $$;

do $$ begin
 if to_regprocedure('public.enqueue_garment_previous(uuid,uuid,uuid,uuid,text,jsonb)') is null then
  alter function public.enqueue_garment_job(uuid,uuid,uuid,uuid,text,jsonb) rename to enqueue_garment_previous;
 end if;
 if to_regprocedure('public.publish_garment_previous(uuid,uuid,text,text,text,jsonb,jsonb,text,integer,jsonb)') is null then
  alter function public.publish_garment_job(uuid,uuid,text,text,text,jsonb,jsonb,text,integer,jsonb) rename to publish_garment_previous;
 end if;
end $$;

create or replace function public.enqueue_garment_job(p_id uuid,p_business uuid,p_image uuid,p_capture uuid,p_key text,p_input jsonb)
returns uuid language plpgsql security invoker set search_path=public as $$
declare result_id uuid; item jsonb; link public.vision_capture_session_assets; asset public.capture_assets;
begin
 if p_input->>'kind' is distinct from 'vision_capture_session' then
  return public.enqueue_garment_previous(p_id,p_business,p_image,p_capture,p_key,p_input);
 end if;
 if p_image is not null or p_capture is not null or p_key is distinct from 'vision-session:'||(p_input->>'sessionId') then raise exception 'vision_job_scope'; end if;
 if not exists(select 1 from public.vision_capture_sessions where id=(p_input->>'sessionId')::uuid and business_id=p_business and workflow='submitted' and source_manifest=p_input->'manifest') then
  raise exception 'vision_job_scope';
 end if;
 if exists(select 1 from public.visual_pipeline_runs where business_id=p_business and lease_protocol=1 and job_input->>'kind'='vision_capture_session' and job_input->>'sessionId'=p_input->>'sessionId' and job_key is distinct from p_key) then
  raise exception 'vision_job_scope';
 end if;
 for item in select value from jsonb_array_elements(p_input->'manifest') loop
  select * into link from public.vision_capture_session_assets where session_id=(p_input->>'sessionId')::uuid and asset_id=(item->>'id')::uuid and active;
  select * into asset from public.capture_assets where id=link.asset_id and business_id=p_business and status='stored' and removal_requested_at is null;
  if not found or not link.active or link.original_sha256 is distinct from item->>'sha256' or asset.metadata->'original'->>'sha256' is distinct from item->>'sha256' or link.asset_version is distinct from (item->>'version')::integer or asset.version is distinct from (item->>'version')::integer or asset.mode is distinct from 'product' then
   raise exception 'sources_changed';
  end if;
 end loop;
 select id into result_id from public.visual_pipeline_runs where business_id=p_business and job_key=p_key and lease_protocol=1;
 if found then
  if (select job_input->'manifest' from public.visual_pipeline_runs where id=result_id) is distinct from p_input->'manifest' then raise exception 'sources_changed'; end if;
  return result_id;
 end if;
 begin
  insert into public.visual_pipeline_runs(id,business_id,image_id,capture_run_id,pipeline_version,status,lease_protocol,job_key,job_input)
  values(p_id,p_business,null,null,'vision-capture-v1','queued',1,p_key,p_input);
 exception when unique_violation then
  select id into result_id from public.visual_pipeline_runs where business_id=p_business and job_key=p_key and lease_protocol=1;
  if result_id is null or (select job_input->'manifest' from public.visual_pipeline_runs where id=result_id) is distinct from p_input->'manifest' then raise exception 'sources_changed'; end if;
  return result_id;
 end;
 return p_id;
end $$;

create or replace function public.publish_garment_job(p_id uuid,p_token uuid,p_key text,p_op text,p_status text,p_stages jsonb,p_output jsonb,p_error text default null,p_profile_revision integer default null,p_profile_document jsonb default null)
returns boolean language plpgsql security invoker set search_path=public as $$
declare j public.visual_pipeline_runs; s public.vision_capture_sessions; item jsonb; link public.vision_capture_session_assets; asset public.capture_assets;
begin
 select * into j from public.visual_pipeline_runs where id=p_id and lease_protocol=1 for update;
 if not found then return false; end if;
 if j.job_input->>'kind' is distinct from 'vision_capture_session' then
  return public.publish_garment_previous(p_id,p_token,p_key,p_op,p_status,p_stages,p_output,p_error,p_profile_revision,p_profile_document);
 end if;
 if j.claim_token is distinct from p_token or j.job_key<>p_key then return false; end if;
 if j.published_ops->>p_op=p_token::text then return true; end if;
 if j.status<>'processing' or j.lease_until<=clock_timestamp() then return false; end if;
 if p_status not in ('processing','needs_review','failed') or p_profile_document is not null then raise exception 'invalid_vision_publication'; end if;
 select * into s from public.vision_capture_sessions where id=(j.job_input->>'sessionId')::uuid and business_id=j.business_id for update;
 if not found or s.source_manifest is distinct from j.job_input->'manifest' then
  update public.visual_pipeline_runs set status='failed', error='sources_changed', lease_until=null, completed_at=clock_timestamp() where id=j.id;
  return false;
 end if;
 for item in select value from jsonb_array_elements(j.job_input->'manifest') loop
  select * into link from public.vision_capture_session_assets where session_id=s.id and asset_id=(item->>'id')::uuid and active;
  select * into asset from public.capture_assets where id=link.asset_id and business_id=j.business_id and status='stored' and removal_requested_at is null;
  if not found or not link.active or asset.mode is distinct from 'product' or asset.version is distinct from (item->>'version')::integer or link.asset_version is distinct from (item->>'version')::integer or asset.metadata->'original'->>'sha256' is distinct from item->>'sha256' or link.original_sha256 is distinct from item->>'sha256' then
   update public.visual_pipeline_runs set status='failed', error='sources_changed', lease_until=null, completed_at=clock_timestamp() where id=j.id;
   return false;
  end if;
 end loop;
 if s.review not in ('reviewed','rejected') then
  update public.vision_capture_sessions set proposals=coalesce(p_output->'coverage','[]'), review=case when p_status='needs_review' and review='unreviewed' then 'needs_review' else review end, updated_at=now() where id=s.id;
 end if;
 update public.visual_pipeline_runs set status=p_status, stages=p_stages, output=coalesce(p_output,output), error=p_error,
  published_ops=published_ops||jsonb_build_object(p_op,p_token::text),
  lease_until=case when p_status='processing' then lease_until else null end,
  completed_at=case when p_status='processing' then null else clock_timestamp() end
 where id=j.id;
 return true;
end $$;

revoke all on function public.open_vision_capture_session(uuid,uuid,uuid,uuid,text,text,text,uuid,text) from public, anon, authenticated;
revoke all on function public.attach_vision_capture_asset(uuid,uuid,uuid,integer,uuid,text) from public, anon, authenticated;
revoke all on function public.correct_vision_capture(uuid,uuid,uuid,integer,jsonb) from public, anon, authenticated;
revoke all on function public.except_vision_capture(uuid,uuid,text,uuid,integer,text) from public, anon, authenticated;
revoke all on function public.review_vision_capture(uuid,uuid,text,uuid,integer,text,jsonb) from public, anon, authenticated;
revoke all on function public.abandon_vision_capture(uuid,uuid,uuid,integer) from public, anon, authenticated;
revoke all on function public.submit_vision_capture(uuid,uuid,uuid,integer) from public, anon, authenticated;
revoke all on function public.bind_vision_capture_job(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.open_vision_capture_session(uuid,uuid,uuid,uuid,text,text,text,uuid,text) to service_role;
grant execute on function public.attach_vision_capture_asset(uuid,uuid,uuid,integer,uuid,text) to service_role;
grant execute on function public.correct_vision_capture(uuid,uuid,uuid,integer,jsonb) to service_role;
grant execute on function public.except_vision_capture(uuid,uuid,text,uuid,integer,text) to service_role;
grant execute on function public.review_vision_capture(uuid,uuid,text,uuid,integer,text,jsonb) to service_role;
grant execute on function public.abandon_vision_capture(uuid,uuid,uuid,integer) to service_role;
grant execute on function public.submit_vision_capture(uuid,uuid,uuid,integer) to service_role;
grant execute on function public.bind_vision_capture_job(uuid,uuid,uuid) to service_role;
revoke all on function public.enqueue_garment_job(uuid,uuid,uuid,uuid,text,jsonb) from public, anon, authenticated;
revoke all on function public.publish_garment_job(uuid,uuid,text,text,text,jsonb,jsonb,text,integer,jsonb) from public, anon, authenticated;
grant execute on function public.enqueue_garment_job(uuid,uuid,uuid,uuid,text,jsonb) to service_role;
grant execute on function public.publish_garment_job(uuid,uuid,text,text,text,jsonb,jsonb,text,integer,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
