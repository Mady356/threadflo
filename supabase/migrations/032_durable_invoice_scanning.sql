begin;
-- Additive cutover: drain request-based OCR and upgrade workers before activation.
alter table public.capture_assets drop constraint if exists capture_assets_capture_method_check;
alter table public.capture_assets add constraint capture_assets_capture_method_check check(capture_method in ('upload','video_frame','camera_still'));
alter table public.capture_runs add column if not exists selection_key text, add column if not exists selection_revision integer, add column if not exists reread_scope text not null default 'all';
create table if not exists public.capture_selections (
 business_id uuid not null references public.businesses(id), user_id uuid not null,
 target_key text not null, revision integer not null default 1, manifest jsonb not null,
 updated_at timestamptz not null default now(), primary key(business_id,user_id,target_key)
);
alter table public.capture_selections enable row level security;
revoke all on public.capture_selections from public,anon,authenticated;
grant all on public.capture_selections to service_role;
create or replace function public.set_capture_selection(p_business uuid,p_user uuid,p_target text,p_revision integer,p_manifest jsonb)
returns integer language plpgsql security invoker set search_path=public as $$
declare current_row capture_selections;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_user::text||p_target,32));
 select * into current_row from capture_selections where business_id=p_business and user_id=p_user and target_key=p_target for update;
 if found then
  if current_row.manifest=p_manifest then return current_row.revision;end if;
  if current_row.revision<>p_revision then raise exception 'Source selection changed' using errcode='40001';end if;
  update capture_selections set manifest=p_manifest,revision=revision+1,updated_at=clock_timestamp() where business_id=p_business and user_id=p_user and target_key=p_target returning * into current_row;
 else
  if p_revision<>0 then raise exception 'Source selection changed' using errcode='40001';end if;
  insert into capture_selections(business_id,user_id,target_key,manifest) values(p_business,p_user,p_target,p_manifest) returning * into current_row;
 end if;
 return current_row.revision;
end $$;

-- Preserve garment publication unchanged behind an invoice-aware fenced wrapper.
do $$begin
 if to_regprocedure('public.publish_garment_v1(uuid,uuid,text,text,text,jsonb,jsonb,text,integer,jsonb)') is null then
  alter function public.publish_garment_job(uuid,uuid,text,text,text,jsonb,jsonb,text,integer,jsonb) rename to publish_garment_v1;
 end if;
end$$;
create or replace function public.publish_garment_job(p_id uuid,p_token uuid,p_key text,p_op text,p_status text,p_stages jsonb,p_output jsonb,p_error text default null,p_profile_revision integer default null,p_profile_document jsonb default null)
returns boolean language plpgsql security invoker set search_path=public as $$
declare j visual_pipeline_runs; c capture_runs; selection capture_selections; source capture_assets; m jsonb;
begin
 select * into j from visual_pipeline_runs where id=p_id and lease_protocol=1 for update;
 if not found then return false;end if;
 if j.job_input->>'kind' is distinct from 'invoice' then return publish_garment_v1(p_id,p_token,p_key,p_op,p_status,p_stages,p_output,p_error,p_profile_revision,p_profile_document);end if;
 if j.claim_token is distinct from p_token or j.job_key<>p_key then return false;end if;
 if j.published_ops->>p_op=p_token::text then return true;end if;
 if j.status<>'processing' or j.lease_until<=clock_timestamp() then return false;end if;
 if p_status not in ('processing','needs_review','failed') or p_profile_document is not null then raise exception 'Invalid invoice publication';end if;
 select * into c from capture_runs where id=j.capture_run_id and business_id=j.business_id for update;
 if not found or c.mode<>'invoice' then return false;end if;
 select * into selection from capture_selections where business_id=c.business_id and user_id=c.user_id and target_key=c.selection_key for share;
 if not found or selection.revision<>c.selection_revision or selection.manifest<>c.asset_manifest then
  update visual_pipeline_runs set status='failed',error='sources_changed',lease_until=null,completed_at=clock_timestamp() where id=j.id;
  update capture_runs set status='stale',stage='sources_changed' where id=c.id;return false;
 end if;
 for m in select value from jsonb_array_elements(c.asset_manifest) loop
  select * into source from capture_assets where id=(m->>'id')::uuid and business_id=c.business_id for share;
  if not found or source.status<>'stored' or source.version<>(m->>'version')::integer or source.metadata->'original'->>'sha256' is distinct from m->>'sha256'
   or (select d->>'derivative_id' from jsonb_array_elements(source.metadata->'derivatives') with ordinality x(d,n) where d->>'purpose'='document_scan' order by n desc limit 1) is distinct from m->>'scan' then
   update visual_pipeline_runs set status='failed',error='sources_changed',lease_until=null,completed_at=clock_timestamp() where id=j.id;
   update capture_runs set status='stale',stage='sources_changed' where id=c.id;return false;
  end if;
 end loop;
 update visual_pipeline_runs set status=p_status,stages=p_stages,output=coalesce(p_output,output),error=p_error,
  published_ops=published_ops||jsonb_build_object(p_op,p_token::text),lease_until=case when p_status='processing' then lease_until else null end,
  completed_at=case when p_status='processing' then null else clock_timestamp() end,
  attempt_history=case when p_status='processing' then attempt_history else attempt_history||jsonb_build_array(jsonb_build_object('event',p_status,'attempt',attempts,'token',p_token,'at',clock_timestamp(),'error',p_error)) end where id=j.id;
 update capture_runs set status=case p_status when 'needs_review' then 'completed' when 'failed' then 'failed' else 'processing' end,
  stage=case when p_status='needs_review' then 'review_required' when p_status='failed' then 'retry_available' else coalesce(p_stages->-1->>'id','sources_saved') end,
  result=case when p_status='needs_review' then p_output->'result' else result end,usage=coalesce(p_output->'usage',usage),error=p_error,attempts=j.attempts,started_at=j.started_at,
  completed_at=case when p_status='processing' then null else clock_timestamp() end where id=c.id;
 return true;
end $$;

-- Request-scoped invoice execution is retired, including old deployments.
create or replace function public.claim_capture_run(p_business uuid,p_id uuid,p_attempt integer)
returns boolean language sql security invoker set search_path=public as $$select false$$;
create or replace function public.enqueue_garment_job(p_id uuid,p_business uuid,p_image uuid,p_capture uuid,p_key text,p_input jsonb)
returns uuid language plpgsql security invoker set search_path=public as $$
declare result_id uuid;
begin
 if p_image is null and p_capture is null then raise exception 'Source required'; end if;
 if p_image is not null and not exists(select 1 from visual_product_images where id=p_image and business_id=p_business) then raise exception 'Source scope';end if;
 if p_capture is not null and not exists(select 1 from capture_runs where id=p_capture and business_id=p_business and mode=case when p_input->>'kind'='invoice' then 'invoice' else 'product' end) then raise exception 'Capture scope';end if;
 insert into visual_pipeline_runs(id,business_id,image_id,capture_run_id,pipeline_version,status,lease_protocol,job_key,job_input)
 values(p_id,p_business,p_image,p_capture,'garment-worker-v1','queued',1,p_key,p_input)
 on conflict(business_id,job_key) where lease_protocol=1 do nothing;
 select id into result_id from visual_pipeline_runs where business_id=p_business and job_key=p_key and lease_protocol=1;
 return result_id;
end $$;

create or replace function public.claim_capture_job(p_worker text,p_lease_seconds integer default 60,p_id uuid default null,p_kind text default 'garment')
returns jsonb language plpgsql security invoker set search_path=public as $$
declare j visual_pipeline_runs; stamp timestamptz:=clock_timestamp(); token uuid:=gen_random_uuid();
begin
 if p_kind not in ('invoice','garment') then raise exception 'Invalid job kind';end if;
 if p_lease_seconds not between 1 and 300 or length(p_worker) not between 1 and 200 then raise exception 'Invalid lease';end if;
 select * into j from visual_pipeline_runs
 where lease_protocol=1 and (case when job_input->>'kind'='invoice' then 'invoice' else 'garment' end)=p_kind and (p_id is null or id=p_id)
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
 if (select count(*) from visual_pipeline_runs where business_id=j.business_id and lease_protocol=1 and status='processing' and lease_until>stamp and (case when job_input->>'kind'='invoice' then 'invoice' else 'garment' end)=p_kind)>=2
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


create or replace function public.claim_garment_job(p_worker text,p_lease_seconds integer default 60,p_id uuid default null)
returns jsonb language sql security invoker set search_path=public as $$select claim_capture_job(p_worker,p_lease_seconds,p_id,'garment')$$;
do $$ declare signature regprocedure;begin
 for signature in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in ('set_capture_selection','claim_capture_job','claim_capture_run','claim_garment_job','enqueue_garment_job','publish_garment_job','publish_garment_v1') loop
 execute format('revoke all on function %s from public,anon,authenticated',signature);
 execute format('grant execute on function %s to service_role',signature);
 end loop;
end $$;
notify pgrst,'reload schema';
commit;
