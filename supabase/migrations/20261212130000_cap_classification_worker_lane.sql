-- Keep the existing lease transitions, retries and tenant limits. Route only tagged captures to the scoped CPU worker.
create or replace function public.claim_capture_job_scoped(p_worker text,p_lease_seconds integer,p_id uuid,p_kind text,p_classification_business uuid,p_classification_entity uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare j visual_pipeline_runs; stamp timestamptz:=clock_timestamp(); token uuid:=gen_random_uuid();
begin
 if p_kind not in ('invoice','garment','classification') then raise exception 'Invalid job kind';end if;
 if p_kind='classification' and (p_classification_business is null or p_classification_entity is null) then
  raise exception 'Classification worker scope required';
 end if;
 if p_lease_seconds not between 1 and 300 or length(p_worker) not between 1 and 200 then raise exception 'Invalid lease';end if;
 select v.* into j from visual_pipeline_runs v
 where v.lease_protocol=1 and (p_id is null or v.id=p_id)
 and case
   when v.job_input->>'kind'='invoice' then p_kind='invoice'
   when v.job_input->>'kind'='capture' and exists (
    select 1 from public.capture_runs c
    where c.id=v.capture_run_id and c.business_id=v.business_id
     and c.mode='product' and c.profile_shape->>'classificationLane'='cap-attributes-v1'
   ) then p_kind='classification' and v.business_id=p_classification_business and exists (
    select 1 from public.capture_runs c
    where c.id=v.capture_run_id and c.business_id=v.business_id and c.entity_id=p_classification_entity
   )
   else p_kind='garment'
 end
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
 if (select count(*) from visual_pipeline_runs where business_id=j.business_id and lease_protocol=1 and status='processing' and lease_until>stamp and (case when job_input->>'kind'='invoice' then 'invoice' else 'garment' end)=(case when p_kind='invoice' then 'invoice' else 'garment' end))>=2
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



create or replace function public.claim_capture_job(p_worker text,p_lease_seconds integer default 60,p_id uuid default null,p_kind text default 'garment')
returns jsonb language sql security invoker set search_path=public as $$
 select public.claim_capture_job_scoped(p_worker,p_lease_seconds,p_id,p_kind,null,null)
$$;

revoke all on function public.claim_capture_job_scoped(text,integer,uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_capture_job_scoped(text,integer,uuid,text,uuid,uuid) to service_role;

notify pgrst,'reload schema';
