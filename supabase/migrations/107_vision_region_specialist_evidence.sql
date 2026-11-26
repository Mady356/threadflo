begin;
-- Derived specialist evidence. It cites a saved human region and never accepts a product attribute or motif identity.
-- visual_pipeline_runs remains the garment worker. This table is the review record for one region analysis.
create table if not exists public.vision_region_specialist_evidence (
 id uuid primary key,
 business_id uuid not null references public.businesses(id),
 session_id uuid not null references public.vision_capture_sessions(id),
 observation_id uuid not null references public.vision_region_observations(id),
 revision integer not null check (revision > 0),
 asset_id uuid not null references public.capture_assets(id),
 generation integer not null check (generation > 0),
 asset_version integer not null check (asset_version > 0),
 original_sha256 text not null,
 region_type text not null check (region_type in ('body','border','pallu','motif')),
 model_id text not null,
 model_version text not null,
 gallery_id text not null,
 gallery_version text not null,
 evidence_sha256 text not null,
 evidence jsonb not null,
 attributes_accepted boolean not null default false check (attributes_accepted = false),
 motif_identity_accepted boolean not null default false check (motif_identity_accepted = false),
 idempotency_key text not null check (length(idempotency_key) between 8 and 80),
 created_by uuid not null,
 created_at timestamptz not null default now(),
 unique (business_id, idempotency_key)
);
create index if not exists vision_region_specialist_evidence_session on public.vision_region_specialist_evidence(session_id, observation_id);
alter table public.vision_region_specialist_evidence enable row level security;
revoke all on public.vision_region_specialist_evidence from public, anon, authenticated;
grant select, insert, delete on public.vision_region_specialist_evidence to service_role;

create or replace function public.protect_vision_region_specialist_evidence() returns trigger
language plpgsql set search_path=public as $$
begin
 raise exception 'evidence_immutable';
end $$;
drop trigger if exists vision_region_specialist_evidence_immutable on public.vision_region_specialist_evidence;
create trigger vision_region_specialist_evidence_immutable before update on public.vision_region_specialist_evidence
for each row execute function public.protect_vision_region_specialist_evidence();

create or replace function public.save_vision_region_specialist(
 p_id uuid, p_business uuid, p_actor uuid, p_role text, p_session uuid, p_observation uuid, p_revision integer, p_key text,
 p_model text, p_model_version text, p_gallery text, p_gallery_version text, p_evidence_sha text, p_evidence jsonb
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare s record; o record; a record; link record; existing record; saved public.vision_region_specialist_evidence;
begin
 if p_role not in ('owner','admin','manager','purchase','inventory','production') then raise exception 'region_denied'; end if;
 if length(coalesce(p_key,'')) not between 8 and 80 or jsonb_typeof(p_evidence)<>'object' or coalesce(p_evidence->>'schema','')<>'threadflo.region-specialist.v1' or length(coalesce(p_evidence_sha,''))<>64 then raise exception 'invalid_evidence'; end if;
 if coalesce(p_evidence->>'attributesAccepted','false')<>'false' or coalesce(p_evidence->>'motifIdentityAccepted','false')<>'false' or coalesce(p_evidence->>'modifiesOperations','false')<>'false' then raise exception 'attributes_accepted'; end if;
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business for update;
 if not found or s.workflow='abandoned' then raise exception 'session_not_found'; end if;
 if s.user_id is distinct from p_actor and (p_role not in ('owner','admin','manager') or s.target_type='draft') then raise exception 'region_denied'; end if;
 select * into o from public.vision_region_observations where id=p_observation and business_id=p_business and session_id=s.id;
 if not found or o.review_status<>'saved' or o.revision is distinct from p_revision then raise exception 'region_source'; end if;
 if p_evidence#>>'{region,regionType}' is distinct from o.region_type then raise exception 'region_scope'; end if;
 select * into a from public.capture_assets where id=o.asset_id and business_id=p_business;
 if not found or a.mode is distinct from 'product' or a.status is distinct from 'stored' or a.removal_requested_at is not null
  or a.entity_id is distinct from s.entity_id or a.target_type is distinct from s.target_type or a.target_id is distinct from s.target_id or a.line_id is distinct from s.line_id
  or (s.target_type='draft' and a.user_id is distinct from s.user_id)
  or a.metadata #>> '{original,sha256}' is distinct from o.original_sha256 then raise exception 'region_source'; end if;
 select * into link from public.vision_capture_session_assets
  where session_id=s.id and business_id=p_business and asset_id=a.id and active and generation=o.generation and asset_version=o.asset_version and asset_version=a.version and original_sha256=o.original_sha256;
 if not found then raise exception 'region_source'; end if;
 select * into existing from public.vision_region_specialist_evidence where business_id=p_business and idempotency_key=p_key;
 if found then
  if existing.session_id is distinct from s.id or existing.created_by is distinct from p_actor or existing.observation_id is distinct from o.id
   or existing.revision is distinct from o.revision or existing.model_id is distinct from p_model or existing.model_version is distinct from p_model_version
   or existing.gallery_id is distinct from p_gallery or existing.gallery_version is distinct from p_gallery_version or existing.evidence_sha256 is distinct from p_evidence_sha then raise exception 'idempotency_conflict'; end if;
  return to_jsonb(existing);
 end if;
 insert into public.vision_region_specialist_evidence(
  id,business_id,session_id,observation_id,revision,asset_id,generation,asset_version,original_sha256,region_type,
  model_id,model_version,gallery_id,gallery_version,evidence_sha256,evidence,idempotency_key,created_by)
 values(
  p_id,s.business_id,s.id,o.id,o.revision,a.id,o.generation,o.asset_version,o.original_sha256,o.region_type,
  p_model,p_model_version,p_gallery,p_gallery_version,p_evidence_sha,p_evidence,p_key,p_actor)
 returning * into saved;
 return to_jsonb(saved);
end $$;

create or replace function public.list_vision_region_specialists(p_business uuid, p_actor uuid, p_role text, p_session uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare s record;
begin
 if p_role not in ('owner','admin','manager','purchase','inventory','production') then raise exception 'region_denied'; end if;
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business;
 if not found then raise exception 'session_not_found'; end if;
 if s.user_id is distinct from p_actor and p_role not in ('owner','admin','manager') then raise exception 'region_denied'; end if;
 return coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at) from public.vision_region_specialist_evidence r where r.session_id=s.id and r.business_id=s.business_id),'[]'::jsonb);
end $$;

revoke all on function public.save_vision_region_specialist(uuid,uuid,uuid,text,uuid,uuid,integer,text,text,text,text,text,text,jsonb) from public, anon, authenticated;
revoke all on function public.list_vision_region_specialists(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.save_vision_region_specialist(uuid,uuid,uuid,text,uuid,uuid,integer,text,text,text,text,text,text,jsonb) to service_role;
grant execute on function public.list_vision_region_specialists(uuid,uuid,text,uuid) to service_role;
notify pgrst, 'reload schema';
commit;
