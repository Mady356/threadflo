begin;
-- Explicit customer-property issue receipt, not a Production job or owned stock.
-- The canonical JI/<UUID-prefix> format is the existing Production blankJob rule.
-- Historical custody events are never backfilled by reads or idempotent replay.
create table public.sales_customer_custody_issue_receipts (
 id uuid primary key references public.sales_customer_custody_events(id),
 business_id uuid not null references public.businesses(id),
 company_entity_id uuid not null references public.company_entities(id),
 custody_id uuid not null references public.sales_customer_custody(id),
 reference text not null unique,
 source_type text not null default 'customer_custody' check(source_type='customer_custody'),
 snapshot jsonb not null,
 created_at timestamptz not null default now(),
 unique(custody_id)
);
create index sales_custody_issue_scope on public.sales_customer_custody_issue_receipts(business_id,company_entity_id,custody_id);
alter table public.sales_customer_custody_issue_receipts enable row level security;
revoke all on public.sales_customer_custody_issue_receipts from public,anon,authenticated;
grant select,insert on public.sales_customer_custody_issue_receipts to service_role;

create function public.sales_custody_receipt_immutable()
returns trigger language plpgsql security invoker set search_path=public as $$
begin raise exception 'custody_receipt_is_immutable'; end $$;
create trigger sales_custody_receipt_immutable before update or delete on public.sales_customer_custody_issue_receipts
for each row execute function public.sales_custody_receipt_immutable();

-- A collision must be rejected in either insertion direction, including racing
-- ordinary Production slips. Existing Production documents are never rewritten.
create function public.sales_custody_issue_reference_guard()
returns trigger language plpgsql security definer set search_path=public as $$
declare ref text;
begin
 ref:=to_jsonb(new)->>case when tg_table_name='job_issue_slips' then 'slip_number' else 'reference' end;
 perform pg_advisory_xact_lock(hashtextextended(ref,132));
 if tg_table_name='job_issue_slips' then
  if exists(select 1 from public.sales_customer_custody_issue_receipts where reference=ref) then raise exception 'custody_issue_reference_collision'; end if;
 else
  if exists(select 1 from public.job_issue_slips where slip_number=ref) then raise exception 'custody_issue_reference_collision'; end if;
 end if;
 return new;
end $$;
create trigger sales_custody_issue_reference_guard before insert or update of slip_number on public.job_issue_slips
for each row execute function public.sales_custody_issue_reference_guard();
create trigger sales_custody_issue_reference_guard before insert on public.sales_customer_custody_issue_receipts
for each row execute function public.sales_custody_issue_reference_guard();

alter function public.sales_v2_custody_read(uuid,uuid,uuid,uuid,uuid) rename to sales_v2_custody_before_receipt_read;
create function public.sales_v2_custody_read(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb; receipt jsonb;
begin
 result:=public.sales_v2_custody_before_receipt_read(p_business,p_group,p_entity,p_actor,p_id);
 select jsonb_build_object('id',r.id,'reference',r.reference,'sourceType',r.source_type,'snapshot',r.snapshot,'createdAt',r.created_at)
 into receipt from public.sales_customer_custody_issue_receipts r
 where r.business_id=p_business and r.company_entity_id=p_entity and r.custody_id=p_id;
 result:=jsonb_set(result,'{events}',coalesce((select jsonb_agg(e||case when e->>'action'='issue' and receipt->>'id'=e->>'id'
  then jsonb_build_object('issueReference',receipt->>'reference','issueReceiptId',receipt->>'id') else '{}'::jsonb end)
  from jsonb_array_elements(result->'events') e),'[]'::jsonb));
 return result||jsonb_build_object('issueReceipt',receipt);
end $$;

alter function public.sales_v2_custody_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) rename to sales_v2_custody_before_receipt_command;
create function public.sales_v2_custody_command(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_id uuid,p_operation uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_result jsonb; source public.sales_customer_custody; ref text; snapshot jsonb;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,114));
 -- The original command validates actor, source and exact payload on replay.
 -- Do not retrospectively manufacture a missing receipt for a historic issue.
 if exists(select 1 from public.sales_customer_custody_events where id=p_operation) then
  return public.sales_v2_custody_before_receipt_command(p_business,p_group,p_entity,p_actor,p_id,p_operation,p_request);
 end if;
 v_result:=public.sales_v2_custody_before_receipt_command(p_business,p_group,p_entity,p_actor,p_id,p_operation,p_request);
 if p_request->>'action'='issue' then
  select * into source from public.sales_customer_custody where id=p_id and business_id=p_business and company_entity_id=p_entity;
  if not found or source.stage<>'with_karigar' then raise exception 'custody_issue_source_changed'; end if;
  ref:='JI/'||upper(substr(replace(p_operation::text,'-',''),1,16));
  select jsonb_build_object('version',1,'sourceType','customer_custody','ownership','customer','eventId',p_operation,
   'custodyId',source.id,'custodyRevision',source.revision,'orderId',source.order_id,'orderReference',v_result->>'reference',
   'serviceLineId',source.service_line_id,'garment',source.garment,'instructions',source.instructions,
   'quantity',1,'unit','piece','customer',v_result->'customer','karigar',jsonb_build_object('id',w.id,'name',w.name),
   'location',jsonb_build_object('id',l.id,'name',l.name),'issuedBy',p_actor,'issuedAt',now()) into snapshot
  from public.external_parties w cross join public.inventory_locations l where w.id=source.karigar_id and l.id=source.location_id;
  if snapshot is null then raise exception 'custody_issue_source_changed'; end if;
  insert into public.sales_customer_custody_issue_receipts(id,business_id,company_entity_id,custody_id,reference,snapshot)
   values(p_operation,p_business,p_entity,p_id,ref,snapshot);
  v_result:=public.sales_v2_custody_read(p_business,p_group,p_entity,p_actor,p_id);
  -- Finalize only this newly inserted event in this transaction. A replay never
  -- edits an earlier event, and network loss returns this identical snapshot.
  update public.sales_customer_custody_events e set result=v_result where e.id=p_operation;
 end if;
 return v_result;
end $$;
revoke all on function public.sales_v2_custody_before_receipt_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.sales_v2_custody_before_receipt_read(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.sales_v2_custody_before_receipt_read(uuid,uuid,uuid,uuid,uuid) to service_role;
revoke all on function public.sales_custody_receipt_immutable(),public.sales_custody_issue_reference_guard() from public,anon,authenticated;
revoke all on function public.sales_v2_custody_read(uuid,uuid,uuid,uuid,uuid),public.sales_v2_custody_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.sales_v2_custody_read(uuid,uuid,uuid,uuid,uuid),public.sales_v2_custody_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
