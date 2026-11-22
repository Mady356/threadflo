begin;
-- Human region evidence for a capture-session photograph.
-- visual_regions stays model output bound to a pipeline run and a visual_product_image.
-- These rows cite capture_assets and never become accepted product attributes.
create table if not exists public.vision_region_observations (
 id uuid primary key,
 business_id uuid not null references public.businesses(id),
 entity_id uuid not null,
 target_type text not null,
 target_id text not null,
 line_id text,
 session_id uuid not null references public.vision_capture_sessions(id),
 asset_id uuid not null references public.capture_assets(id),
 generation integer not null check (generation > 0),
 asset_version integer not null check (asset_version > 0),
 original_sha256 text not null,
 region_type text not null check (region_type in ('body','border','pallu','motif')),
 geometry jsonb not null,
 image_width integer not null check (image_width > 0 and image_width <= 20000),
 image_height integer not null check (image_height > 0 and image_height <= 20000),
 orientation integer not null check (orientation in (1, 3, 6, 8)),
 coordinate_space text not null check (coordinate_space = 'image-normalized-v1'),
 annotation_source text not null check (annotation_source = 'human'),
 review_status text not null check (review_status in ('saved','superseded','removed')),
 revision integer not null check (revision > 0),
 label text check (label is null or length(label) between 1 and 80),
 supersedes_id uuid references public.vision_region_observations(id),
 idempotency_key text not null check (length(idempotency_key) between 8 and 80),
 attributes_accepted boolean not null default false check (attributes_accepted = false),
 motif_identity_accepted boolean not null default false check (motif_identity_accepted = false),
 created_by uuid not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (business_id, idempotency_key)
);
create index if not exists vision_region_observations_session on public.vision_region_observations(session_id, review_status);
alter table public.vision_region_observations enable row level security;
revoke all on public.vision_region_observations from public, anon, authenticated;
grant select, insert, update, delete on public.vision_region_observations to service_role;

create or replace function public.vision_region_geometry_ok(p jsonb) returns boolean
language plpgsql immutable set search_path=public as $$
declare kind text; n int; i int; pt jsonb; x numeric; y numeric; w numeric; h numeric;
begin
 if p is null or jsonb_typeof(p)<>'object' then return false; end if;
 kind := p->>'kind';
 if kind='rectangle' then
  x := (p->>'x')::numeric; y := (p->>'y')::numeric; w := (p->>'width')::numeric; h := (p->>'height')::numeric;
  return x>=0 and y>=0 and w>0 and h>0 and x+w<=1 and y+h<=1;
 elsif kind='polygon' then
  if jsonb_typeof(p->'points')<>'array' then return false; end if;
  n := jsonb_array_length(p->'points');
  if n<3 or n>32 then return false; end if;
  for i in 0..n-1 loop
   pt := p->'points'->i;
   x := (pt->>'x')::numeric; y := (pt->>'y')::numeric;
   if x is null or y is null or x<0 or x>1 or y<0 or y>1 then return false; end if;
  end loop;
  return true;
 end if;
 return false;
exception when others then return false;
end $$;

create or replace function public.protect_vision_region_observation() returns trigger
language plpgsql set search_path=public as $$
begin
 if new.geometry is distinct from old.geometry or new.region_type is distinct from old.region_type
  or new.asset_id is distinct from old.asset_id or new.generation is distinct from old.generation
  or new.original_sha256 is distinct from old.original_sha256 or new.business_id is distinct from old.business_id
  or new.session_id is distinct from old.session_id or new.attributes_accepted or new.motif_identity_accepted then
  raise exception 'region_immutable';
 end if;
 return new;
end $$;
drop trigger if exists vision_region_observation_immutable on public.vision_region_observations;
create trigger vision_region_observation_immutable before update on public.vision_region_observations
for each row execute function public.protect_vision_region_observation();

create or replace function public.supersede_regions_for_inactive_view() returns trigger
language plpgsql set search_path=public as $$
begin
 if tg_op='UPDATE' and old.active and not new.active then
  update public.vision_region_observations set review_status='superseded', updated_at=now()
  where session_id=new.session_id and asset_id=new.asset_id and generation=new.generation and review_status='saved';
 end if;
 return new;
end $$;
drop trigger if exists vision_region_supersede_inactive on public.vision_capture_session_assets;
create trigger vision_region_supersede_inactive after update on public.vision_capture_session_assets
for each row execute function public.supersede_regions_for_inactive_view();

create or replace function public.save_vision_region(
 p_id uuid, p_business uuid, p_actor uuid, p_role text, p_session uuid, p_asset uuid,
 p_generation integer, p_version integer, p_sha text, p_type text, p_geometry jsonb,
 p_width integer, p_height integer, p_orientation integer, p_label text,
 p_supersedes uuid, p_base_revision integer, p_key text
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare s public.vision_capture_sessions; prior public.vision_region_observations; existing public.vision_region_observations; saved public.vision_region_observations; link public.vision_capture_session_assets; a public.capture_assets; clean_label text; next_revision integer := 1; prior_id uuid := null; raw_width integer; raw_height integer; upright_width integer; upright_height integer;
begin
 if p_role not in ('owner','admin','manager','purchase','inventory','production') then raise exception 'region_denied'; end if;
 if length(coalesce(p_key,'')) not between 8 and 80 or not public.vision_region_geometry_ok(p_geometry) then raise exception 'invalid_geometry'; end if;
 if p_type not in ('body','border','pallu','motif') or p_orientation not in (1,3,6,8) then raise exception 'invalid_geometry'; end if;
 clean_label := nullif(trim(coalesce(p_label,'')),'');
 if clean_label is not null and length(clean_label)>80 then raise exception 'invalid_geometry'; end if;
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business for update;
 if not found or s.workflow='abandoned' then raise exception 'session_not_found'; end if;
 if s.user_id is distinct from p_actor and (p_role not in ('owner','admin','manager') or s.target_type='draft') then raise exception 'region_denied'; end if;
 select * into a from public.capture_assets where id=p_asset and business_id=s.business_id;
 if not found or a.mode is distinct from 'product' or a.status is distinct from 'stored' or a.removal_requested_at is not null
  or a.entity_id is distinct from s.entity_id or a.target_type is distinct from s.target_type or a.target_id is distinct from s.target_id or a.line_id is distinct from s.line_id
  or (s.target_type='draft' and a.user_id is distinct from s.user_id) then raise exception 'region_source'; end if;
 raw_width := (a.metadata #>> '{original,width_px}')::integer;
 raw_height := (a.metadata #>> '{original,height_px}')::integer;
 if coalesce(a.orientation,1) not in (1,3,6,8) or raw_width is null or raw_height is null or raw_width<=0 or raw_height<=0 then raise exception 'invalid_geometry'; end if;
 upright_width := case when a.orientation in (6,8) then raw_height else raw_width end;
 upright_height := case when a.orientation in (6,8) then raw_width else raw_height end;
 if p_orientation is distinct from coalesce(a.orientation,1) or p_width is distinct from upright_width or p_height is distinct from upright_height
  or a.metadata #>> '{original,sha256}' is distinct from p_sha then raise exception 'region_source'; end if;
 select * into link from public.vision_capture_session_assets
  where session_id=s.id and business_id=p_business and asset_id=a.id and active and generation=p_generation and asset_version=p_version and asset_version=a.version and original_sha256=p_sha;
 if not found then raise exception 'region_source'; end if;
 select * into existing from public.vision_region_observations where business_id=p_business and idempotency_key=p_key;
 if found then
  if existing.session_id is distinct from s.id or existing.created_by is distinct from p_actor or existing.asset_id is distinct from a.id
   or existing.generation is distinct from link.generation or existing.asset_version is distinct from link.asset_version or existing.original_sha256 is distinct from link.original_sha256
   or existing.geometry is distinct from p_geometry or existing.region_type is distinct from p_type then raise exception 'idempotency_conflict'; end if;
  return to_jsonb(existing);
 end if;
 if p_supersedes is not null then
  select * into prior from public.vision_region_observations where id=p_supersedes and business_id=p_business and session_id=s.id for update;
  if not found or prior.review_status<>'saved' or prior.revision is distinct from p_base_revision then raise exception 'revision_conflict'; end if;
  if prior.asset_id is distinct from p_asset or prior.generation is distinct from p_generation then raise exception 'region_source'; end if;
  update public.vision_region_observations set review_status='superseded', updated_at=now() where id=prior.id;
  next_revision := prior.revision+1; prior_id := prior.id;
 end if;
 insert into public.vision_region_observations(
  id,business_id,entity_id,target_type,target_id,line_id,session_id,asset_id,generation,asset_version,original_sha256,
  region_type,geometry,image_width,image_height,orientation,coordinate_space,annotation_source,review_status,revision,label,
  supersedes_id,idempotency_key,created_by)
 values(
  p_id,s.business_id,s.entity_id,s.target_type,s.target_id,s.line_id,s.id,link.asset_id,link.generation,link.asset_version,link.original_sha256,
  p_type,p_geometry,p_width,p_height,p_orientation,'image-normalized-v1','human','saved',next_revision,clean_label,
  prior_id,p_key,p_actor) returning * into saved;
 return to_jsonb(saved);
end $$;

create or replace function public.remove_vision_region(
 p_business uuid, p_actor uuid, p_role text, p_session uuid, p_region uuid, p_revision integer
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare row public.vision_region_observations; s public.vision_capture_sessions;
begin
 if p_role not in ('owner','admin','manager','purchase','inventory','production') then raise exception 'region_denied'; end if;
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business;
 if not found then raise exception 'session_not_found'; end if;
 if s.user_id is distinct from p_actor and (p_role not in ('owner','admin','manager') or s.target_type='draft') then raise exception 'region_denied'; end if;
 select * into row from public.vision_region_observations where id=p_region and business_id=p_business and session_id=p_session for update;
 if not found or row.review_status<>'saved' or row.revision is distinct from p_revision then raise exception 'revision_conflict'; end if;
 update public.vision_region_observations set review_status='removed', updated_at=now() where id=row.id returning * into row;
 return to_jsonb(row);
end $$;

create or replace function public.list_vision_regions(p_business uuid, p_actor uuid, p_role text, p_session uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare s public.vision_capture_sessions;
begin
 if p_role not in ('owner','admin','manager','purchase','inventory','production') then raise exception 'region_denied'; end if;
 select * into s from public.vision_capture_sessions where id=p_session and business_id=p_business;
 if not found then raise exception 'session_not_found'; end if;
 if s.user_id is distinct from p_actor and p_role not in ('owner','admin','manager') then raise exception 'region_denied'; end if;
 return coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at) from public.vision_region_observations r where r.session_id=s.id and r.business_id=s.business_id), '[]'::jsonb);
end $$;

revoke all on function public.vision_region_geometry_ok(jsonb) from public, anon, authenticated;
revoke all on function public.save_vision_region(uuid,uuid,uuid,text,uuid,uuid,integer,integer,text,text,jsonb,integer,integer,integer,text,uuid,integer,text) from public, anon, authenticated;
revoke all on function public.remove_vision_region(uuid,uuid,text,uuid,uuid,integer) from public, anon, authenticated;
revoke all on function public.list_vision_regions(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.vision_region_geometry_ok(jsonb) to service_role;
grant execute on function public.save_vision_region(uuid,uuid,uuid,text,uuid,uuid,integer,integer,text,text,jsonb,integer,integer,integer,text,uuid,integer,text) to service_role;
grant execute on function public.remove_vision_region(uuid,uuid,text,uuid,uuid,integer) to service_role;
grant execute on function public.list_vision_regions(uuid,uuid,text,uuid) to service_role;
notify pgrst, 'reload schema';
commit;
