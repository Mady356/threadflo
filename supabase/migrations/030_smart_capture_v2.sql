begin;
-- Direct signed uploads bypass function-body limits, not storage limits.
update storage.buckets set public=false,file_size_limit=26214400
where id='satvaseekr-evidence';
-- Source records are private. Browser uploads receive a single-use scoped signed URL.
create table if not exists public.capture_assets (
 id uuid primary key,business_id uuid not null references businesses(id),user_id uuid not null references auth.users(id),
 entity_id uuid not null references company_entities(id),mode text not null check(mode in ('invoice','product')),
 target_id text not null,target_type text not null check(target_type in ('draft','product')),line_id text,
 page_id uuid not null,version integer not null default 1 check(version>0),capture_method text not null check(capture_method in ('upload','video_frame')),
 original_path text not null unique,expected_size integer not null check(expected_size between 1 and 26214400),expected_mime text not null,
 status text not null default 'uploading' check(status in ('uploading','stored','failed')),metadata jsonb,
 created_at timestamptz not null default now(),orientation integer,
 check(length(target_id)<=160),check(line_id is null or length(line_id)<=160)
);
create index if not exists capture_assets_target on capture_assets(business_id,entity_id,target_type,target_id,created_at);
create unique index if not exists capture_page_versions on capture_assets(business_id,user_id,page_id,version);
create table if not exists public.clothing_profiles (
 id uuid primary key,business_id uuid not null references businesses(id),user_id uuid not null references auth.users(id),entity_id uuid not null references company_entities(id),
 target_type text not null check(target_type in ('draft','product')),target_id text not null,line_id text not null,
 revision integer not null default 1,document jsonb not null,updated_at timestamptz not null default now(),
 unique(business_id,entity_id,target_type,target_id,line_id)
);
create table if not exists public.capture_runs (
 id uuid primary key,business_id uuid not null references businesses(id),user_id uuid not null references auth.users(id),entity_id uuid not null references company_entities(id),
 mode text not null check(mode in ('invoice','product')),asset_ids uuid[] not null,profile_id uuid references clothing_profiles(id),
 input_key text not null,profile_revision integer,status text not null default 'queued' check(status in ('queued','processing','partial','completed','failed','stale')),
 stage text not null default 'asset_saved',result jsonb,error text,attempts integer not null default 0,
 asset_manifest jsonb not null default '[]',
 usage jsonb,
 profile_shape jsonb,
 started_at timestamptz,completed_at timestamptz,created_at timestamptz not null default now(),unique(business_id,user_id,input_key)
);
create index if not exists capture_runs_queue on capture_runs(status,created_at);
do $$ declare t text;begin
 foreach t in array array['capture_assets','clothing_profiles','capture_runs'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select,insert,update,delete on public.%I to service_role',t);
 end loop;
end $$;
-- CAS guards both reviews and late model append operations. The API constructs and
-- validates the complete canonical snapshot; arbitrary browser JSON is never forwarded.
create or replace function public.save_clothing_profile(p_business uuid,p_id uuid,p_revision integer,p_document jsonb)
returns boolean language plpgsql security invoker set search_path=public as $$
declare affected integer;
begin
 update clothing_profiles set document=p_document,revision=revision+1,updated_at=now()
 where id=p_id and business_id=p_business and revision=p_revision
 and (p_document->>'revision')::integer=p_revision+1
 and coalesce(document->'observations','[]'::jsonb) <@ coalesce(p_document->'observations','[]'::jsonb)
 and coalesce(document->'review_events','[]'::jsonb) <@ coalesce(p_document->'review_events','[]'::jsonb)
 and coalesce(document->'assets','[]'::jsonb) <@ coalesce(p_document->'assets','[]'::jsonb);
 get diagnostics affected=row_count;return affected=1;
end $$;
revoke all on function public.save_clothing_profile(uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.save_clothing_profile(uuid,uuid,integer,jsonb) to service_role;
-- Serialise tenant claims: process at most two requests at once and bound paid
-- attempts across retries. Timed-out claims release their slot after 3 minutes.
create or replace function public.claim_capture_run(p_business uuid,p_id uuid,p_attempt integer)
returns boolean language plpgsql security invoker set search_path=public as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text,30));
 if (select count(*) from capture_runs where business_id=p_business and status='processing' and started_at>now()-interval '3 minutes')>=2 then return false;end if;
 if (select coalesce(sum(attempts),0) from capture_runs where business_id=p_business and coalesce(started_at,created_at)>now()-interval '1 hour')>=60 then return false;end if;
 update capture_runs set status='processing',stage='preprocessing',started_at=now(),attempts=attempts+1
 where id=p_id and business_id=p_business and status='queued' and attempts=p_attempt and attempts<3;
 return found;
end $$;
revoke all on function public.claim_capture_run(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.claim_capture_run(uuid,uuid,integer) to service_role;
create or replace function public.reserve_capture_asset(p_record jsonb)
returns boolean language plpgsql security invoker set search_path=public as $$
declare b uuid:=(p_record->>'business_id')::uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(b::text,31));
 if (select count(*) from capture_assets where business_id=b and created_at>now()-interval '24 hours')>=200
 or (select coalesce(sum(expected_size),0) from capture_assets where business_id=b and created_at>now()-interval '24 hours')+(p_record->>'expected_size')::integer>1073741824 then return false;end if;
 insert into capture_assets(id,business_id,user_id,entity_id,mode,target_id,target_type,line_id,page_id,version,capture_method,original_path,expected_size,expected_mime)
 values((p_record->>'id')::uuid,b,(p_record->>'user_id')::uuid,(p_record->>'entity_id')::uuid,p_record->>'mode',p_record->>'target_id',p_record->>'target_type',p_record->>'line_id',(p_record->>'page_id')::uuid,(p_record->>'version')::integer,p_record->>'capture_method',p_record->>'original_path',(p_record->>'expected_size')::integer,p_record->>'expected_mime');
 return true;
end $$;
revoke all on function public.reserve_capture_asset(jsonb) from public,anon,authenticated;
grant execute on function public.reserve_capture_asset(jsonb) to service_role;
create or replace function public.protect_capture_source() returns trigger language plpgsql set search_path=public as $$
begin
 if row(new.business_id,new.user_id,new.entity_id,new.mode,new.target_id,new.target_type,new.line_id,new.page_id,new.version,new.capture_method,new.original_path,new.expected_size,new.expected_mime)
 is distinct from row(old.business_id,old.user_id,old.entity_id,old.mode,old.target_id,old.target_type,old.line_id,old.page_id,old.version,old.capture_method,old.original_path,old.expected_size,old.expected_mime)
 or (old.status='stored' and (new.metadata->'original' is distinct from old.metadata->'original')) then raise exception 'Acquired source is immutable';end if;
 return new;
end $$;
drop trigger if exists capture_source_immutable on capture_assets;
create trigger capture_source_immutable before update on capture_assets for each row execute function protect_capture_source();
notify pgrst,'reload schema';
commit;
