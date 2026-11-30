begin;

-- Issuing an advance moves money once. Applying its credit to a job is a
-- separate, non-cash event. Both operations retain their original identities.
create table public.production_worker_advances (
 id uuid primary key references public.accounting_transactions(id),
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 worker_id uuid not null references public.external_parties(id),
 actor_id uuid not null,
 amount numeric(14,2) not null check (amount > 0),
 payment_date date not null,
 method text not null check (method in ('Cash','UPI','Bank transfer','Cheque')),
 reference text not null,
 created_at timestamptz not null default now()
);
create index production_worker_advances_account on public.production_worker_advances
 (business_id, company_entity_id, worker_id, payment_date, created_at, id);

create table public.production_worker_advance_allocations (
 id uuid primary key references public.production_job_events(id) deferrable initially deferred,
 advance_id uuid not null references public.production_worker_advances(id),
 job_id uuid not null references public.production_jobs(id),
 actor_id uuid not null,
 amount numeric(14,2) not null check (amount > 0),
 created_at timestamptz not null default now()
);
create index production_worker_allocations_source on public.production_worker_advance_allocations(advance_id);
create index production_worker_allocations_job on public.production_worker_advance_allocations(job_id);
alter table public.production_worker_advances enable row level security;
alter table public.production_worker_advance_allocations enable row level security;
revoke all on public.production_worker_advances, public.production_worker_advance_allocations from public, anon, authenticated, service_role;
grant select, insert on public.production_worker_advances, public.production_worker_advance_allocations to service_role;
create policy production_advance_api_only on public.accounting_transactions as restrictive
 for all to authenticated using (related_entity_type is distinct from 'production_worker_advance')
 with check (related_entity_type is distinct from 'production_worker_advance');

create function public.production_record_worker_advance(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid,
 p_worker uuid, p_operation uuid, p_hash text, p_amount numeric, p_date date, p_method text, p_reference text)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare original operational_idempotency_keys; result jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into original from operational_idempotency_keys where business_id=p_business
  and operation='production_workspace' and idempotency_key=p_operation::text;
 if found then
  if original.request_hash is distinct from p_hash then raise exception 'Operation identity reused with different inputs' using errcode='40001'; end if;
  return original.response_snapshot;
 end if;
 if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 or round(p_amount,2) <> p_amount
  or p_date is null or p_method not in ('Cash','UPI','Bank transfer','Cheque') or length(p_reference) > 160 then
  raise exception 'Review the advance amount, method, date and reference'; end if;
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or not exists(select 1 from external_parties where id=p_worker and business_group_id=p_group
  and party_type in ('karigar','jobber','tailor','dyer','finisher','embroiderer','external_workshop')
  and coalesce(metadata->>'archived','false')<>'true' and coalesce(metadata->>'status','')<>'archived') then
  raise exception 'Choose an available worker in this business'; end if;
 insert into accounting_transactions (id, business_group_id, company_entity_id, transaction_type, related_entity_type,
  related_entity_id, transaction_date, amount, gst_fields, export_status, warning_status)
 values (p_operation,p_group,p_entity,'payment','production_worker_advance',p_worker,p_date,p_amount,
  jsonb_build_object('method',p_method,'reference',p_reference,'verification','staff_recorded','operation_id',p_operation),
  'not_exported','needs_review');
 insert into production_worker_advances(id,business_id,business_group_id,company_entity_id,worker_id,actor_id,amount,payment_date,method,reference)
 values(p_operation,p_business,p_group,p_entity,p_worker,p_actor,p_amount,p_date,p_method,p_reference);
 result:=jsonb_build_object('action','worker_advance','operationId',p_operation,'entity',p_entity,'workerId',p_worker,
  'amount',p_amount,'stockChanges','[]'::jsonb);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot)
 values(p_business,'production_workspace',p_operation::text,p_hash,'committed',result);
 return result;
end $$;

-- Extend both existing projections in place, preserving their distinct
-- visibility rules and pagination. Compute financial totals over ALL jobs.
do $$
declare signature regprocedure; definition text; account_anchor text := 'coalesce(sum((workspace->>''paid'')::numeric),0) paid,';
 due_anchor text := 'end - (workspace->>''paid'')::numeric,0)';
begin
 foreach signature in array array[
  'public.production_worker_page(uuid,uuid,uuid,uuid,text,text,text,integer,integer,date)'::regprocedure,
  'public.production_worker_page_for_actor(uuid,uuid,uuid,uuid,uuid,text,text,text,integer,integer,date)'::regprocedure
 ] loop
  definition := pg_get_functiondef(signature);
  if position(account_anchor in definition)=0 or position(due_anchor in definition)=0 then
   raise exception 'Worker account projection has changed: %',signature;
  end if;
  definition := replace(definition,due_anchor,'end - (workspace->>''paid'')::numeric - coalesce((workspace->>''advanceApplied'')::numeric,0),0)');
  definition := replace(definition,account_anchor,account_anchor || $projection$
 coalesce(sum(coalesce((workspace->>'advanceApplied')::numeric,0)),0) "advanceApplied",
 coalesce(sum(case when workspace #>> '{rate,due}'='approval' then least(recognised,(workspace #>> '{rate,approved}')::numeric)
  when workspace #>> '{rate,due}'='completion' and workspace->>'status'<>'completed' then 0 else recognised end) filter(where recognised is not null),0) approved,
 coalesce(sum(greatest(recognised-(workspace #>> '{rate,approved}')::numeric,0)) filter(where recognised is not null and workspace #>> '{rate,due}'='approval'),0) "pendingApproval",
 (select to_jsonb(first_open) from (
   select a.id,a.payment_date as date,a.method,a.reference,a.amount,
    a.amount-coalesce((select sum(l.amount) from production_worker_advance_allocations l where l.advance_id=a.id),0) remaining
   from production_worker_advances a
   where a.business_id=p_business and a.business_group_id=p_group and a.company_entity_id=p_entity and a.worker_id=p_worker
    and a.amount>coalesce((select sum(l.amount) from production_worker_advance_allocations l where l.advance_id=a.id),0)
   order by a.payment_date,a.created_at,a.id limit 1
 ) first_open) "nextAdvance",
 (select e.id from production_job_events e join scoped_jobs j on j.id=e.production_job_id
  where j.assigned_party_id=p_worker and e.event_type='payment' order by e.created_at desc,e.id desc limit 1) "lastPaymentId",
$projection$);
  execute definition;
 end loop;
end $$;

-- An allocation exists before the guarded projection is written. Its FK
-- requires the canonical production event to exist by the transaction's end.
-- Keep the established issued-instructions and garment guards verbatim for
-- every write except the exact, ledger-backed monetary projection.
do $$
declare definition text; anchor text := ' if old.workspace->>''status'' in (''active'',''completed'') then';
begin
 definition:=pg_get_functiondef('public.guard_production_issued_instructions()'::regprocedure);
 if position(anchor in definition)=0 then raise exception 'Issued job guard changed'; end if;
 if position('production_worker_advance_allocations' in definition)>0 then return; end if;
 execute replace(definition,anchor,$guard$
 if old.workspace->>'status' in ('active','completed')
  and old.workspace->'advanceApplied' is distinct from new.workspace->'advanceApplied'
  and new.workspace_revision=old.workspace_revision+1
  and new.workspace=jsonb_set(old.workspace||jsonb_build_object('revision',new.workspace_revision),
    '{advanceApplied}',new.workspace->'advanceApplied')
  and jsonb_typeof(new.workspace->'advanceApplied')='number' then
  if exists (
    select 1 from public.production_worker_advance_allocations l
     join public.production_worker_advances a on a.id=l.advance_id
    where l.job_id=old.id and a.worker_id=old.assigned_party_id
     and a.business_group_id=old.business_group_id and a.company_entity_id=old.company_entity_id
     and (new.workspace->>'advanceApplied')::numeric=coalesce((old.workspace->>'advanceApplied')::numeric,0)+l.amount
     and (new.workspace->>'advanceApplied')::numeric=(select sum(posted.amount)
       from public.production_worker_advance_allocations posted where posted.job_id=old.id)
     and not exists(select 1 from public.production_job_events e where e.id=l.id)
  ) then return new; end if;
 end if;
$guard$||anchor);
end $$;

create or replace function public.commit_production_worker_account(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_id uuid,
 p_revision integer,p_operation uuid,p_hash text,p_effect jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare original operational_idempotency_keys; source production_worker_advances; allocation numeric;
 prior_job jsonb; applied numeric; recognised numeric; approved numeric;
 result jsonb; total_used numeric; account jsonb; worker uuid:=(p_effect#>>'{job,worker}')::uuid;
 action text:=p_effect#>>'{event,action}';
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into original from operational_idempotency_keys where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text;
 if found then
  if original.request_hash is distinct from p_hash then raise exception 'Operation identity reused with different inputs' using errcode='40001'; end if;
  return original.response_snapshot;
 end if;
 if action='allocate_worker_advance' then
  allocation := (p_effect#>>'{event,payload,amount}')::numeric;
  select * into source from production_worker_advances where id=(p_effect#>>'{event,payload,advanceId}')::uuid
   and worker_id=worker and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
  if not found then raise exception 'Advance is unavailable for this worker and branch'; end if;
  -- Serialize every allocation against the same original issuance operation.
  -- A new MVCC version of its idempotency row also makes a stale repeatable-read
  -- transaction retry. The issued advance, receipt and recorded time stay intact.
  update operational_idempotency_keys k set updated_at=k.updated_at
   where k.business_id=p_business and k.operation='production_workspace' and k.idempotency_key=source.id::text
    and k.status='committed' and k.response_snapshot->>'action'='worker_advance'
    and k.response_snapshot->>'entity'=p_entity::text and k.response_snapshot->>'workerId'=worker::text;
  if not found then raise exception 'Original advance payment could not be confirmed'; end if;
  select coalesce(sum(amount),0) into total_used from production_worker_advance_allocations where advance_id=source.id;
  if allocation is null or allocation<=0 or allocation<>round(allocation,2) or allocation>source.amount-total_used then
   raise exception 'Amount exceeds the remaining worker advance'; end if;
  -- Lock in the same order as the production workspace write. Never acquire
  -- a job FK key-share lock before upgrading to the job's write lock.
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,33));
  select j.workspace into prior_job from production_jobs j where j.id=p_id and j.business_group_id=p_group
   and j.company_entity_id=p_entity and j.assigned_party_id=worker and j.status in ('active','completed')
   and j.workspace_revision=p_revision for update;
  if not found then raise exception 'Job changed before advance allocation' using errcode='40001'; end if;
  applied:=coalesce((prior_job->>'advanceApplied')::numeric,0);
  if applied<>(select coalesce(sum(l.amount),0) from production_worker_advance_allocations l where l.job_id=p_id)
   or p_effect->'job' is distinct from (prior_job||jsonb_build_object('revision',p_revision+1,'advanceApplied',applied+allocation))
   or (p_effect-'job'-'event') is distinct from '{"stocks":[],"movements":[]}'::jsonb
   or (p_effect#>>'{event,id}') is distinct from p_operation::text or (p_effect#>>'{event,actor}') is distinct from p_actor::text
  then raise exception 'Invalid worker advance projection'; end if;
  recognised:=round(case when prior_job#>>'{rate,status}'<>'agreed'
     or (prior_job->>'receiptMode'='single' and coalesce(prior_job->>'finalizedAt','')='') then null
    when prior_job#>>'{rate,basis}'='accepted' then coalesce((select sum((o->>'accepted')::numeric)
      from jsonb_array_elements(prior_job->'outputs') o),0)*(prior_job#>>'{rate,rate}')::numeric
    when prior_job->>'status'='completed' then (prior_job#>>'{rate,rate}')::numeric else 0 end,2);
  approved:=case when prior_job#>>'{rate,due}'='approval' then least(recognised,(prior_job#>>'{rate,approved}')::numeric)
    when prior_job#>>'{rate,due}'='completion' and prior_job->>'status'<>'completed' then 0 else recognised end;
  if recognised is null or allocation>approved-coalesce((prior_job->>'paid')::numeric,0)-applied then
   raise exception 'Amount exceeds this job''s approved balance'; end if;
  insert into production_worker_advance_allocations(id,advance_id,job_id,actor_id,amount)
   values(p_operation,source.id,p_id,p_actor,allocation);
 elsif action='payment' then
  account:=production_worker_page_for_actor(p_actor,p_group,p_business,p_entity,worker,'All','Completed','',0,1,current_date)->'account';
  p_effect:=jsonb_set(p_effect,'{event,payload,pendingApproval}',account->'pendingApproval');
 else raise exception 'Unsupported worker account action';
 end if;
 result:=commit_production_workspace(p_business,p_group,p_actor,p_entity,p_id,p_revision,p_operation,p_hash,p_effect);
 return result;
end $$;

revoke all on function public.production_record_worker_advance(uuid,uuid,uuid,uuid,uuid,uuid,text,numeric,date,text,text),
 public.commit_production_worker_account(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.production_record_worker_advance(uuid,uuid,uuid,uuid,uuid,uuid,text,numeric,date,text,text),
 public.commit_production_worker_account(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
