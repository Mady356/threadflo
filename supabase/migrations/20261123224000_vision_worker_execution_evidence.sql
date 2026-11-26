-- Phase 7: exact model-only worker measurements, appended by the existing leased publication.
-- Remote all-branch filename inventory checked before reserving this version. No hosted application.
create table public.vision_model_execution_evidence (
 execution_id uuid primary key,
 business_id uuid not null references public.businesses(id),
 entity_id uuid not null references public.company_entities(id),
 job_id uuid not null references public.visual_pipeline_runs(id),
 attempt integer not null check (attempt > 0),
 -- Historical source id, deliberately not a foreign key: source removal must not erase/refuse audit evidence.
 observation_id uuid not null,
 revision integer not null check (revision > 0),
 original_sha256 text not null,
 status text not null check (status in ('succeeded','failed','unavailable')),
 document jsonb not null,
 recorded_at timestamptz not null default clock_timestamp(),
 unique(job_id, attempt, execution_id)
);
alter table public.vision_model_execution_evidence enable row level security;
revoke all on public.vision_model_execution_evidence from public, anon, authenticated, service_role;
grant select on public.vision_model_execution_evidence to service_role;
create index vision_model_execution_scope on public.vision_model_execution_evidence(business_id, entity_id, job_id, attempt);

create function public.reject_model_execution_mutation() returns trigger
language plpgsql set search_path=public as $$
begin raise exception 'model_execution_immutable'; end $$;
revoke all on function public.reject_model_execution_mutation() from public, anon, authenticated, service_role;
create trigger vision_model_execution_immutable before update or delete on public.vision_model_execution_evidence
 for each row execute function public.reject_model_execution_mutation();
create trigger vision_model_execution_no_truncate before truncate on public.vision_model_execution_evidence
 for each statement execute function public.reject_model_execution_mutation();

create function public.append_worker_model_execution() returns trigger
language plpgsql security definer set search_path=public as $$
declare d jsonb := new.output->'modelExecution'; observation public.vision_region_observations; source_session public.vision_capture_sessions; prior jsonb; execution uuid; source_current boolean := false;
begin
 if new.job_input->>'kind' is distinct from 'motif_feature' or d is null or d = 'null'::jsonb then return new; end if;
 if jsonb_typeof(d) <> 'object' or d->>'schema' is distinct from 'threadflo.model-execution.v1'
  or d->>'jobId' is distinct from new.id::text or d->>'jobAttempt' is distinct from new.attempts::text
  or d->>'modelId' is distinct from 'threadflo.dinov2-vits14-384' or d->>'modelVersion' is distinct from '1.0.0'
  or d->>'preprocessing' is distinct from 'imagenet-resize-224-bicubic@1.0.0'
  or d->>'recipe' is distinct from 'bbox-crop-v1' or d->>'dimension' is distinct from '384'
  or d->>'measurement' is distinct from 'synchronized-forward-pass' or d->>'timer' is distinct from 'perf_counter_ns'
  or coalesce(d->>'status','') not in ('succeeded','failed','unavailable')
 then raise exception 'model_execution_scope'; end if;
 execution := (d->>'executionId')::uuid;
 select * into observation from public.vision_region_observations
  where id=(new.job_input->>'observationId')::uuid and business_id=new.business_id;
 source_current := found and observation.revision=(new.job_input->>'revision')::integer
  and observation.original_sha256=new.job_input->>'sha256' and observation.review_status='saved';
 select * into source_session from public.vision_capture_sessions where business_id=new.business_id
  and id=coalesce(nullif(new.job_input->>'sessionId','')::uuid,observation.session_id);
 if not found or (observation.id is not null and observation.session_id is distinct from source_session.id) then raise exception 'model_execution_source'; end if;
 -- A terminal refusal still records the ORIGINAL job pin after source correction/removal.
 -- It must not claim a successful extracted feature from the changed source.
 if new.output->>'status' = 'extracted' and not source_current then raise exception 'model_execution_source'; end if;
 if d->>'status' in ('succeeded','failed') then
  if jsonb_typeof(d->'elapsedMs') is distinct from 'number' or (d->>'elapsedMs')::numeric < 0
   or nullif(d->>'startedAt','') is null or nullif(d->>'endedAt','') is null
   or (d->>'endedAt')::timestamptz < (d->>'startedAt')::timestamptz
   or nullif(d->>'device','') is null then raise exception 'model_execution_timing'; end if;
 end if;
 if d->>'status' = 'succeeded' and (d->>'checkpointSha256' is distinct from 'b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9' or d->'error' is distinct from 'null'::jsonb) then raise exception 'model_execution_pin'; end if;
 if d->>'status' = 'unavailable' and (d->>'elapsedMs' is not null or d->>'startedAt' is not null or d->>'endedAt' is not null) then raise exception 'model_execution_unavailable'; end if;
 if new.output->>'status' = 'extracted' and d->>'status' = 'failed' then raise exception 'model_execution_failed'; end if;
 select document into prior from public.vision_model_execution_evidence where execution_id=execution;
 if found then
  if prior is distinct from d then raise exception 'model_execution_immutable'; end if;
  return new;
 end if;
 insert into public.vision_model_execution_evidence(execution_id,business_id,entity_id,job_id,attempt,observation_id,revision,original_sha256,status,document)
 values(execution,new.business_id,source_session.entity_id,new.id,new.attempts,(new.job_input->>'observationId')::uuid,(new.job_input->>'revision')::integer,new.job_input->>'sha256',d->>'status',d);
 return new;
end $$;
revoke all on function public.append_worker_model_execution() from public, anon, authenticated, service_role;
create trigger vision_worker_model_execution after update of output on public.visual_pipeline_runs
 for each row when (new.output is distinct from old.output) execute function public.append_worker_model_execution();

-- Preserve all earlier review/evidence contracts; add only persisted execution and real job state.
alter function public.load_reference_evidence(uuid,uuid,uuid) rename to load_reference_evidence_phase7_review;
revoke all on function public.load_reference_evidence_phase7_review(uuid,uuid,uuid) from public,anon,authenticated,service_role;
create function public.load_reference_evidence(p_business uuid,p_entity uuid,p_reference uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare source jsonb; job public.visual_pipeline_runs; measurement jsonb;
begin
 source := public.load_reference_evidence_phase7_review(p_business,p_entity,p_reference);
 if source->'job' is null or source->'job' = 'null'::jsonb then return source; end if;
 select * into job from public.visual_pipeline_runs where id=(source->'job'->>'id')::uuid and business_id=p_business;
 if not found then return jsonb_set(source,'{job}','null'::jsonb); end if;
 select document into measurement from public.vision_model_execution_evidence where business_id=p_business and entity_id=p_entity and job_id=job.id and attempt=job.attempts and execution_id::text=job.output->'modelExecution'->>'executionId';
 return jsonb_set(source,'{job}',source->'job' || jsonb_build_object('attempt',job.attempts,'status',job.status,'modelExecutionEvidence',measurement));
end $$;
revoke all on function public.load_reference_evidence(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.load_reference_evidence(uuid,uuid,uuid) to service_role;
