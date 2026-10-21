begin;
create or replace function public.production_finalization_version() returns integer language sql stable set search_path=public as $$ select 1 $$;
revoke all on function public.production_finalization_version() from public, anon, authenticated;
grant execute on function public.production_finalization_version() to service_role;
-- Persist valuation edits in the same revision-checked transaction as availability.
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
   update inventory_units set quantity=next_row.quantity,status=next_row.status,location_id=next_row.location_id,company_entity_id=next_row.company_entity_id,metadata=next_row.metadata,cost_price=next_row.cost_price,selling_price=next_row.selling_price,updated_at=clock_timestamp() where id=next_row.id;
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

notify pgrst,'reload schema';
commit;
