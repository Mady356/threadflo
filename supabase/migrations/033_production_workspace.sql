begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('threadflo-production-private','threadflo-production-private',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf']) on conflict(id) do nothing;
do $$begin if exists(select 1 from storage.buckets where id='threadflo-production-private' and public) then raise exception 'Production reference bucket must be private';end if;end $$;
drop policy if exists production_reference_api_only on storage.objects;
create policy production_reference_api_only on storage.objects as restrictive for all to authenticated,anon
using(bucket_id<>'threadflo-production-private') with check(bucket_id<>'threadflo-production-private');
-- One evolving document on the existing job; no second inventory ledger.
alter table public.production_jobs add column if not exists workspace jsonb;
alter table public.production_jobs add column if not exists workspace_revision integer not null default 0;
alter table public.production_jobs add column if not exists company_entity_id uuid references public.company_entities(id);
create index if not exists production_workspace_scope on public.production_jobs(business_group_id,company_entity_id,status,created_at desc);
alter table public.job_receive_records alter column karigar_quoted_rate drop not null;
alter table public.job_receive_records alter column owner_agreed_rate drop not null;
-- Mixed units have line-level quantities, not a fabricated aggregate. Legacy rows stay intact.
alter table public.job_issue_slips alter column quantity drop not null;
alter table public.job_issue_slips add column if not exists workspace_lines jsonb;
alter table public.job_receive_records alter column quantity_received drop not null;
alter table public.job_receive_records alter column quantity_rejected drop not null;
alter table public.job_receive_records add column if not exists workspace_lines jsonb;
-- Remove the old lateral SELECT * dependency without dropping the view or its grants.
create or replace view public.product_current_status_view as
select p.id product_id,p.title,p.status,p.current_entity_id,ce.name current_entity_name,
 p.current_location_id,il.name current_location_name,im.id latest_movement_id,
 im.movement_type latest_movement_type,im.created_at latest_movement_at
from products p left join company_entities ce on ce.id=p.current_entity_id
left join inventory_locations il on il.id=p.current_location_id
left join lateral(select m.id,m.movement_type,m.created_at from inventory_movements m where m.product_id=p.id order by m.created_at desc limit 1) im on true;
alter table public.inventory_movements alter column quantity type numeric using quantity::numeric;
create or replace function public.commit_production_workspace(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_id uuid,p_revision integer,p_operation uuid,p_hash text,p_effect jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare existing operational_idempotency_keys; j production_jobs; s inventory_units; prior_row inventory_units; change jsonb; next_row inventory_units; movement jsonb; doc jsonb; result jsonb; action text; target uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into existing from operational_idempotency_keys where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text for update;
 if found then
  if existing.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
  if existing.status='committed' then return existing.response_snapshot;end if;
 end if;
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) then raise exception 'entity_outside_business';end if;
 action:=p_effect->'event'->>'action';doc:=p_effect->'job';
 perform set_config('threadflo.production_workspace','on',true);
 if p_effect ? 'worker' then
  insert into external_parties(id,business_group_id,name,phone,party_type,metadata)
  values((p_effect->'worker'->>'id')::uuid,p_group,p_effect->'worker'->>'name',p_effect->'worker'->>'phone','karigar',p_effect->'worker'->'metadata');
 end if;
 if doc is not null and doc<>'null'::jsonb then
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,33));
  select * into j from production_jobs where id=p_id for update;
  if found and (j.workspace is null or j.business_group_id is distinct from p_group or j.company_entity_id is distinct from p_entity or j.workspace_revision<>p_revision) then raise exception 'job_revision_conflict' using errcode='40001';end if;
  if not found and p_revision<>0 then raise exception 'job_missing' using errcode='40001';end if;
  if doc->>'id'<>p_id::text or doc->>'entity'<>p_entity::text or (doc->>'revision')::integer<>p_revision+1 then raise exception 'job_identity_changed';end if;
 end if;
 -- Deterministic row locks protect races against legacy inventory operations too.
 perform 1 from inventory_units where id in(select (value->'before'->>'id')::uuid from jsonb_array_elements(p_effect->'stocks') where value->'before'<>'null'::jsonb) order by id for update;
 for change in select value from jsonb_array_elements(p_effect->'stocks') loop
  if change->'before'<>'null'::jsonb then
   select * into s from inventory_units where id=(change->'before'->>'id')::uuid;
   if not found then raise exception 'stock_revision_conflict' using errcode='40001';end if;
   prior_row:=jsonb_populate_record(null::inventory_units,change->'before');
   -- Typed comparison also protects valuation, reservations and identity, not just quantity.
   if (to_jsonb(s)-'created_at'-'updated_at') is distinct from (to_jsonb(prior_row)-'created_at'-'updated_at') then raise exception 'stock_revision_conflict' using errcode='40001';end if;
  end if;
  next_row:=jsonb_populate_record(null::inventory_units,change->'after');
  if next_row.quantity<0 or not exists(select 1 from products where id=next_row.product_id and business_group_id=p_group) or not exists(select 1 from inventory_locations l join company_entities e on e.id=l.company_entity_id where l.id=next_row.location_id and e.business_group_id=p_group and next_row.company_entity_id=e.id) then raise exception 'stock_scope_or_quantity';end if;
  if change->'before'='null'::jsonb then
   next_row.created_at:=clock_timestamp();next_row.updated_at:=clock_timestamp();insert into inventory_units select next_row.*;
  else
   update inventory_units set quantity=next_row.quantity,status=next_row.status,location_id=next_row.location_id,company_entity_id=next_row.company_entity_id,metadata=next_row.metadata,updated_at=clock_timestamp() where id=next_row.id;
  end if;
 end loop;
 if doc is not null and doc<>'null'::jsonb then
  insert into production_jobs(id,business_group_id,company_entity_id,product_id,stage,assigned_party_id,status,created_by,instructions_text,due_date,completed_at,workspace,workspace_revision)
  values(p_id,p_group,p_entity,nullif(doc->'inputs'->0->>'productId','')::uuid,coalesce(nullif(doc->>'process',''),'unassigned'),nullif(doc->>'worker','')::uuid,doc->>'status',p_actor,doc->>'instructions',nullif(doc->>'due','')::date,nullif(doc->>'completedAt','')::timestamptz,doc,p_revision+1)
  on conflict(id) do update set workspace=excluded.workspace,workspace_revision=excluded.workspace_revision,stage=excluded.stage,assigned_party_id=excluded.assigned_party_id,status=excluded.status,instructions_text=excluded.instructions_text,due_date=excluded.due_date,completed_at=excluded.completed_at,product_id=excluded.product_id;
  insert into production_job_events(id,production_job_id,event_type,actor_user_id,event_data) values(p_operation,p_id,action,p_actor,p_effect->'event');
 end if;
 for movement in select value from jsonb_array_elements(p_effect->'movements') loop
  movement:=movement||jsonb_build_object('business_group_id',p_group,'created_at',clock_timestamp());
  insert into inventory_movements select (jsonb_populate_record(null::inventory_movements,movement)).*;
 end loop;
 if p_effect ? 'issue' then
  insert into job_issue_slips select (jsonb_populate_record(null::job_issue_slips,p_effect->'issue'||jsonb_build_object('created_at',clock_timestamp()))).*;
 end if;
 if p_effect ? 'receipt' then
  insert into job_receive_records(id,job_id,received_by,received_date,quantity_received,quantity_rejected,quality_status,notes,karigar_quoted_rate,owner_agreed_rate,workspace_lines)
  select (r->>'id')::uuid,(r->>'job_id')::uuid,p_actor,(r->>'received_date')::date,(r->>'quantity_received')::numeric,(r->>'quantity_rejected')::numeric,r->>'quality_status',r->>'notes',null,null,r->'workspace_lines' from (select p_effect->'receipt' r) x;
 end if;
 if p_effect ? 'payment' then
  insert into accounting_transactions select (jsonb_populate_record(null::accounting_transactions,p_effect->'payment'||jsonb_build_object('business_group_id',p_group,'created_at',clock_timestamp(),'updated_at',clock_timestamp(),'warning_status','needs_review'))).*;
 end if;
 if p_effect ? 'review' then
  insert into qc_records select (jsonb_populate_record(null::qc_records,p_effect->'review'||jsonb_build_object('business_group_id',p_group,'created_at',clock_timestamp(),'updated_at',clock_timestamp()))).*;
 end if;
 result:=jsonb_build_object('job',doc,'worker',p_effect->'worker','operationId',p_operation,'action',action,'entity',p_entity,'event',p_effect->'event','recordedAt',clock_timestamp(),'movementIds',(select coalesce(jsonb_agg(value->>'id'),'[]'::jsonb) from jsonb_array_elements(p_effect->'movements')));
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_workspace',p_operation::text,p_hash,'committed',result)
 on conflict(business_id,operation,idempotency_key) do update set status='committed',response_snapshot=excluded.response_snapshot,request_hash=excluded.request_hash,updated_at=clock_timestamp();
 return result;
end $$;
revoke all on function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) to service_role;
-- Legacy pooled operations cannot silently consume held/custody identities from new jobs.
create or replace function public.guard_production_workspace_stock() returns trigger
language plpgsql set search_path=public as $$
begin
 if old.status in ('in_production','damaged') and old.metadata ? 'productionJob' and old.metadata->>'productionJob' is not null
 and exists(select 1 from production_jobs where id::text=old.metadata->>'productionJob' and workspace is not null)
 and (new.quantity,new.status,new.location_id,new.company_entity_id,new.metadata) is distinct from (old.quantity,old.status,old.location_id,old.company_entity_id,old.metadata)
 and current_setting('threadflo.production_workspace',true) is distinct from 'on'
 then raise exception 'Managed Production stock requires an identity-aware Production action' using errcode='40001';end if;
 return new;
end $$;
drop trigger if exists production_workspace_stock_guard on inventory_units;
create trigger production_workspace_stock_guard before update on inventory_units for each row execute function guard_production_workspace_stock();
-- New private workspaces are served through the branch/operation-authorised API.
-- Keep historical direct-read semantics; do not expose the added JSON financial/media data.
drop policy if exists production_workspace_api_only on production_jobs;
create policy production_workspace_api_only on production_jobs as restrictive for select to authenticated using(workspace is null);
alter table production_job_events enable row level security;
drop policy if exists production_workspace_events_legacy_read on production_job_events;
create policy production_workspace_events_legacy_read on production_job_events for select to authenticated
using(exists(select 1 from production_jobs j where j.id=production_job_id and j.workspace is null and j.business_group_id in(select current_business_group_ids())));
alter table media_assets enable row level security;
drop policy if exists production_media_legacy_read on media_assets;
create policy production_media_legacy_read on media_assets for select to authenticated using(business_group_id in(select current_business_group_ids()));
drop policy if exists production_media_api_only on media_assets;
create policy production_media_api_only on media_assets as restrictive for select to authenticated using(not(metadata ? 'job'));
drop policy if exists production_payments_api_only on accounting_transactions;
create policy production_payments_api_only on accounting_transactions as restrictive for select to authenticated using(related_entity_type is distinct from 'production_job');
-- Existing owner-defined views must honour the underlying read policies too.
alter view active_wip_view set(security_invoker=true);
alter view needs_attention_view set(security_invoker=true);
alter view product_lifecycle_timeline_view set(security_invoker=true);
alter view finance_export_ready_view set(security_invoker=true);
notify pgrst,'reload schema';
commit;
