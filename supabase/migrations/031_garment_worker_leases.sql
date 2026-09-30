begin;
-- Existing visual_pipeline_runs is the sole execution authority for garments.
-- Legacy runners MUST be stopped before this migration/cutover. No legacy row
-- is automatically adopted: lease_protocol=0 stays read-only historical data.
alter table public.visual_pipeline_runs alter column image_id drop not null;
alter table public.visual_pipeline_runs
 add column if not exists lease_protocol integer not null default 0,
 add column if not exists job_key text,
 add column if not exists job_input jsonb not null default '{}',
 add column if not exists output jsonb,
 add column if not exists capture_run_id uuid references public.capture_runs(id),
 add column if not exists worker_id text,
 add column if not exists claim_token uuid,
 add column if not exists lease_until timestamptz,
 add column if not exists heartbeat_at timestamptz,
 add column if not exists attempts integer not null default 0,
 add column if not exists next_attempt_at timestamptz not null default now(),
 add column if not exists attempt_history jsonb not null default '[]',
 add column if not exists published_ops jsonb not null default '{}';
create unique index if not exists visual_job_key on public.visual_pipeline_runs(business_id,job_key) where lease_protocol=1;
create index if not exists visual_lease_queue on public.visual_pipeline_runs(next_attempt_at,created_at) where lease_protocol=1 and status in ('queued','processing');

create or replace function public.enqueue_garment_job(p_id uuid,p_business uuid,p_image uuid,p_capture uuid,p_key text,p_input jsonb)
returns uuid language plpgsql security invoker set search_path=public as $$
declare result_id uuid;
begin
 if p_image is null and p_capture is null then raise exception 'Source required'; end if;
 if p_image is not null and not exists(select 1 from visual_product_images where id=p_image and business_id=p_business) then raise exception 'Source scope';end if;
 if p_capture is not null and not exists(select 1 from capture_runs where id=p_capture and business_id=p_business and mode='product') then raise exception 'Capture scope';end if;
 insert into visual_pipeline_runs(id,business_id,image_id,capture_run_id,pipeline_version,status,lease_protocol,job_key,job_input)
 values(p_id,p_business,p_image,p_capture,'garment-worker-v1','queued',1,p_key,p_input)
 on conflict(business_id,job_key) where lease_protocol=1 do nothing;
 select id into result_id from visual_pipeline_runs where business_id=p_business and job_key=p_key and lease_protocol=1;
 return result_id;
end $$;

create or replace function public.claim_garment_job(p_worker text,p_lease_seconds integer default 60,p_id uuid default null)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare j visual_pipeline_runs; stamp timestamptz:=clock_timestamp(); token uuid:=gen_random_uuid();
begin
 if p_lease_seconds not between 1 and 300 or length(p_worker) not between 1 and 200 then raise exception 'Invalid lease';end if;
 select * into j from visual_pipeline_runs
 where lease_protocol=1 and (p_id is null or id=p_id)
 and ((status='queued' and next_attempt_at<=stamp) or (status='processing' and lease_until<=stamp))
 order by created_at for update skip locked limit 1;
 if not found then return null;end if;
 if j.status='processing' then
  -- One locked transition records interruption and schedules backoff. Observing
  -- it in another process never counts as another processing attempt.
  update visual_pipeline_runs set status=case when attempts>=3 then 'failed' else 'queued' end,
   error=case when attempts>=3 then 'worker_interrupted: retry limit reached' else 'worker_interrupted' end,
   attempt_history=attempt_history||jsonb_build_array(jsonb_build_object('event','interrupted','attempt',attempts,'token',claim_token,'at',stamp)),
   lease_until=null,next_attempt_at=stamp+make_interval(secs=>least(60,power(2,attempts)::integer)),
   completed_at=case when attempts>=3 then stamp else null end where id=j.id;
  return null;
 end if;
 if j.attempts>=3 then return null;end if;
 -- Retain bounded tenant capacity/cost without holding a lock during inference.
 -- Use the same tenant lock namespace as the invoice claim function.
 if not pg_try_advisory_xact_lock(hashtextextended(j.business_id::text,30)) then return null;end if;
 if (select count(*) from visual_pipeline_runs where business_id=j.business_id and lease_protocol=1 and status='processing' and lease_until>stamp)
  +(select count(*) from capture_runs where business_id=j.business_id and mode='invoice' and status='processing' and started_at>stamp-interval '3 minutes')>=2
  or (select count(*) from visual_pipeline_runs v cross join lateral jsonb_array_elements(v.attempt_history) h where v.business_id=j.business_id and v.lease_protocol=1 and h->>'event'='claimed' and (h->>'at')::timestamptz>stamp-interval '1 hour')>=60 then
  update visual_pipeline_runs set next_attempt_at=stamp+interval '1 second' where id=j.id;
  return null;
 end if;
 update visual_pipeline_runs set status='processing',worker_id=p_worker,claim_token=token,
 lease_until=stamp+make_interval(secs=>p_lease_seconds),heartbeat_at=stamp,started_at=stamp,completed_at=null,
 attempts=attempts+1,error=null,
 attempt_history=attempt_history||jsonb_build_array(jsonb_build_object('event','claimed','attempt',attempts+1,'worker',p_worker,'token',token,'at',stamp))
 where id=j.id returning * into j;
 return to_jsonb(j);
end $$;

create or replace function public.renew_garment_job(p_id uuid,p_token uuid,p_lease_seconds integer default 60)
returns boolean language plpgsql security invoker set search_path=public as $$
begin
 if p_lease_seconds not between 1 and 300 then raise exception 'Invalid lease';end if;
 update visual_pipeline_runs set heartbeat_at=clock_timestamp(),lease_until=clock_timestamp()+make_interval(secs=>p_lease_seconds)
 where id=p_id and lease_protocol=1 and status='processing' and claim_token=p_token and lease_until>clock_timestamp();
 return found;
end $$;

-- All progress/results and canonical imports are fenced in ONE transaction.
-- Large object payloads may be immutable attempt-specific artifacts referenced
-- inside p_output; only this operation can attach the current output.
create or replace function public.publish_garment_job(p_id uuid,p_token uuid,p_key text,p_op text,p_status text,p_stages jsonb,p_output jsonb,p_error text default null,p_profile_revision integer default null,p_profile_document jsonb default null)
returns boolean language plpgsql security invoker set search_path=public as $$
declare j visual_pipeline_runs; c capture_runs; profile clothing_profiles;
begin
 select * into j from visual_pipeline_runs where id=p_id and lease_protocol=1 for update;
 if not found or j.claim_token is distinct from p_token or j.job_key<>p_key then return false;end if;
 if j.published_ops->>p_op=p_token::text then return true;end if;
 if j.status<>'processing' or j.lease_until<=clock_timestamp() then return false;end if;
 if p_status not in ('processing','needs_review','failed') then raise exception 'Invalid publication';end if;
 if j.capture_run_id is not null then
  select * into c from capture_runs where id=j.capture_run_id and business_id=j.business_id for update;
  select * into profile from clothing_profiles where id=c.profile_id and business_id=j.business_id for update;
  if not found or profile.document->'assets' is distinct from j.job_input->'profileAssets'
   or profile.document->'components' is distinct from j.job_input->'components'
   or profile.document->'catalogue_kind' is distinct from j.job_input->'category' then
   update visual_pipeline_runs set status='failed',error='sources_changed',lease_until=null,completed_at=clock_timestamp() where id=j.id;
   update capture_runs set status='stale',stage='sources_changed' where id=c.id;
   return false;
  end if;
  if p_profile_document is not null then
   if not save_clothing_profile(j.business_id,profile.id,p_profile_revision,p_profile_document) then raise exception 'Profile revision conflict' using errcode='40001';end if;
  end if;
  update capture_runs set status=case p_status when 'needs_review' then 'completed' when 'failed' then 'failed' else 'processing' end,
   stage=case p_status when 'needs_review' then 'review_required' when 'failed' then 'retry_available' else 'analysing_details' end,
   result=jsonb_build_object('profileId',c.profile_id,'garmentJobId',j.id,'stages',p_stages),error=p_error,attempts=j.attempts,started_at=j.started_at,
   completed_at=case when p_status='processing' then null else clock_timestamp() end where id=c.id;
 end if;
 update visual_pipeline_runs set status=p_status,stages=p_stages,output=coalesce(p_output,output),error=p_error,
 published_ops=published_ops||jsonb_build_object(p_op,p_token::text),
 lease_until=case when p_status='processing' then lease_until else null end,
 completed_at=case when p_status='processing' then null else clock_timestamp() end,
 attempt_history=case when p_status='processing' then attempt_history else attempt_history||jsonb_build_array(jsonb_build_object('event',p_status,'attempt',attempts,'token',p_token,'at',clock_timestamp(),'error',p_error)) end
 where id=j.id;
 return true;
end $$;

create or replace function public.retry_garment_job(p_business uuid,p_id uuid)
returns boolean language plpgsql security invoker set search_path=public as $$
begin
 update visual_pipeline_runs set status='queued',next_attempt_at=clock_timestamp()+make_interval(secs=>least(60,power(2,attempts)::integer)),completed_at=null
 where id=p_id and business_id=p_business and lease_protocol=1 and status='failed' and attempts<3 and error is distinct from 'sources_changed';
 return found;
end $$;

-- Browser users cannot claim, publish, renew or inspect worker input/claim tokens.
create or replace function public.cancel_garment_job(p_business uuid,p_id uuid)
returns boolean language plpgsql security invoker set search_path=public as $$
begin
 update visual_pipeline_runs set status='failed',error='cancelled_by_user',lease_until=null,completed_at=clock_timestamp(),
 attempt_history=attempt_history||jsonb_build_array(jsonb_build_object('event','cancelled','at',clock_timestamp(),'attempt',attempts))
 where id=p_id and business_id=p_business and lease_protocol=1 and status in ('queued','processing');return found;
end $$;
revoke select on public.visual_pipeline_runs from authenticated;
do $$ declare signature regprocedure;begin
 for signature in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in ('enqueue_garment_job','claim_garment_job','renew_garment_job','publish_garment_job','retry_garment_job','cancel_garment_job') loop
 execute format('revoke all on function %s from public,anon,authenticated',signature);
 execute format('grant execute on function %s to service_role',signature);
 end loop;
end $$;
notify pgrst,'reload schema';
commit;
