begin;
create table if not exists public.production_slip_reads (
 asset_id uuid primary key references public.media_assets(id),
 status text not null check(status in ('reading','ready','failed')),
 lease uuid not null,
 expires_at timestamptz not null,
 attempts integer not null default 1 check(attempts between 1 and 3),
 result jsonb,
 updated_at timestamptz not null default now()
);
alter table public.production_slip_reads enable row level security;
revoke all on public.production_slip_reads from public, anon, authenticated;
grant select,insert,update on public.production_slip_reads to service_role;
create or replace function public.claim_production_slip(p_asset uuid,p_group uuid,p_entity uuid,p_job uuid,p_lease uuid,p_retry boolean)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare r production_slip_reads;
begin
 perform 1 from media_assets where id=p_asset and business_group_id=p_group
  and metadata->>'entity'=p_entity::text and metadata->>'job'=p_job::text
  and purpose='job_issue' for update;
 if not found or not exists(select 1 from production_jobs where id=p_job and business_group_id=p_group and company_entity_id=p_entity) then raise exception 'slip_not_found';end if;
 select * into r from production_slip_reads where asset_id=p_asset;
 if found then
  if r.status='ready' then return jsonb_build_object('status','ready','result',r.result);end if;
  if r.status='reading' and r.expires_at>now() then return jsonb_build_object('status','reading');end if;
  if not p_retry or r.attempts>=3 then return jsonb_build_object('status','failed','canRetry',r.attempts<3);end if;
  update production_slip_reads set status='reading',lease=p_lease,expires_at=now()+interval '2 minutes',attempts=attempts+1,updated_at=now() where asset_id=p_asset;
 else
  insert into production_slip_reads(asset_id,status,lease,expires_at) values(p_asset,'reading',p_lease,now()+interval '2 minutes');
 end if;
 return jsonb_build_object('status','claimed');
end $$;
create or replace function public.finish_production_slip(p_asset uuid,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path=public as $$
begin
 update production_slip_reads set status=case when p_result is null then 'failed' else 'ready' end,
 result=p_result,updated_at=now() where asset_id=p_asset and lease=p_lease and status='reading';
 return found;
end $$;
revoke all on function public.claim_production_slip(uuid,uuid,uuid,uuid,uuid,boolean),public.finish_production_slip(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.claim_production_slip(uuid,uuid,uuid,uuid,uuid,boolean),public.finish_production_slip(uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
