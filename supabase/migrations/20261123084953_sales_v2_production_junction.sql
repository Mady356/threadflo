begin;
-- Forward-only replacement for 093's one-SO/one-PRD constraint. Original
-- documents, instruction snapshots, revision history and operation results
-- remain byte-for-byte unchanged. No inventory or financial writes.
create table public.production_plan_allocations (
 id uuid primary key,
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 production_order_id uuid not null references public.production_orders(id),
 production_item_id uuid not null,
 sales_order_id uuid not null references public.sales_orders(id),
 sales_order_line_id uuid not null,
 source_revision integer not null check(source_revision>0),
 quantity numeric(18,3) not null check(quantity>0 and quantity<=1000000),
 invoiced_baseline numeric(18,3) not null check(invoiced_baseline>=0),
 source_snapshot jsonb not null check(jsonb_typeof(source_snapshot)='object'),
 created_by uuid not null,
 created_at timestamptz not null default now(),
 unique(production_order_id,production_item_id)
);
create index production_plan_allocations_demand on public.production_plan_allocations
 (business_id,company_entity_id,sales_order_id,sales_order_line_id);
alter table public.production_plan_allocations enable row level security;
revoke all on public.production_plan_allocations from public,anon,authenticated;
grant select,insert on public.production_plan_allocations to service_role;

-- Both deployed 093 and PR #23 JSON allocations have explicit source IDs.
-- A missing source is a migration-review error, never an invented association.
do $$begin
 if exists (
  select 1 from production_orders p
  cross join lateral jsonb_array_elements(p.document->'items') i
  left join sales_orders s on s.id=coalesce(nullif(p.document->>'sourceOrderId',''),nullif(i#>>'{instructions,sourceSnapshot,sourceOrderId}',''))::uuid
   and s.business_id=p.business_id and s.business_group_id=p.business_group_id and s.company_entity_id=p.company_entity_id
  where (p.document ? 'sourceOrderId' or i#>>'{instructions,sourceSnapshot,sourceOrderId}' is not null)
   and (s.id is null or i#>>'{instructions,sourceLineId}' is null or i#>>'{instructions,sourceRevision}' is null
    or not exists(select 1 from jsonb_array_elements(s.document->'lines') l where l->>'id'=i#>>'{instructions,sourceLineId}'))
 ) then raise exception 'review_unresolved_production_source_before_backfill'; end if;
end $$;
insert into public.production_plan_allocations
 (id,business_id,business_group_id,company_entity_id,production_order_id,production_item_id,
  sales_order_id,sales_order_line_id,source_revision,quantity,invoiced_baseline,source_snapshot,created_by,created_at)
select md5(p.id::text||':'||(i->>'id'))::uuid,p.business_id,p.business_group_id,p.company_entity_id,p.id,(i->>'id')::uuid,
 coalesce(nullif(p.document->>'sourceOrderId',''),nullif(i#>>'{instructions,sourceSnapshot,sourceOrderId}',''))::uuid,
 (i#>>'{instructions,sourceLineId}')::uuid,(i#>>'{instructions,sourceRevision}')::integer,(i->>'quantity')::numeric,
 coalesce((i#>>'{instructions,sourceSnapshot,invoiced}')::numeric,0),
 coalesce(i#>'{instructions,sourceSnapshot}','{}'::jsonb)||jsonb_build_object('originalInstructions',i->'instructions'),p.created_by,p.created_at
from production_orders p cross join lateral jsonb_array_elements(p.document->'items') i
where p.document ? 'sourceOrderId' or i#>>'{instructions,sourceSnapshot,sourceOrderId}' is not null;

drop index public.production_order_saved_demand;
create index production_order_saved_demand_lookup on public.production_orders
 (business_id,company_entity_id,(document->>'sourceOrderId')) where document ? 'sourceOrderId';

create or replace function public.production_planned_quantity(p_business uuid,p_entity uuid,p_order uuid,p_line uuid)
returns numeric language sql stable security invoker set search_path=public as $$
 select coalesce(sum(quantity),0) from production_plan_allocations
 where business_id=p_business and company_entity_id=p_entity and sales_order_id=p_order and sales_order_line_id=p_line
$$;
create or replace function public.production_unplanned_quantity(p_business uuid,p_entity uuid,p_order uuid,p_line jsonb)
returns numeric language sql stable security invoker set search_path=public as $$
 select greatest(0,(p_line->>'quantity')::numeric-coalesce((p_line->>'cancelled')::numeric,0)
  -greatest(coalesce((p_line->>'invoiced')::numeric,0),coalesce(sum(quantity),0)+coalesce(min(invoiced_baseline),0)))
 from production_plan_allocations where business_id=p_business and company_entity_id=p_entity
 and sales_order_id=p_order and sales_order_line_id=(p_line->>'id')::uuid
$$;

-- The guard is on the persistence boundary, not just the new planner/UI.
-- A legacy/manual RPC cannot bypass quantity bounds or rewrite linked demand.
create function public.production_plan_allocation_guard()
returns trigger language plpgsql security invoker set search_path=public as $$
declare source sales_orders; item jsonb; requested jsonb; source_id uuid; line_id uuid; qty numeric; baseline numeric;
begin
 if tg_op='UPDATE' then
  if exists(select 1 from production_plan_allocations where production_order_id=old.id) and
   (new.business_id is distinct from old.business_id or new.business_group_id is distinct from old.business_group_id
    or new.company_entity_id is distinct from old.company_entity_id or new.document->'items' is distinct from old.document->'items'
    or new.document->'sourceOrderId' is distinct from old.document->'sourceOrderId'
    or new.document->'sourceAllocations' is distinct from old.document->'sourceAllocations')
  then raise exception 'linked_plan_requires_impact_review';end if;
  if new.document->'items' is not distinct from old.document->'items'
   and new.document->'sourceOrderId' is not distinct from old.document->'sourceOrderId'
   and new.document->'sourceAllocations' is not distinct from old.document->'sourceAllocations' then return new;end if;
 end if;
 -- Lock all sources in a stable order, the same order as plan_production_lines.
 for source_id in
  select distinct coalesce(nullif(new.document->>'sourceOrderId',''),nullif(i#>>'{instructions,sourceSnapshot,sourceOrderId}',''))::uuid
  from jsonb_array_elements(new.document->'items') i
  where new.document ? 'sourceOrderId' or i#>>'{instructions,sourceSnapshot,sourceOrderId}' is not null order by 1
 loop
  perform 1 from sales_orders where id=source_id order by id for update;
 end loop;
 for item in select value from jsonb_array_elements(new.document->'items') loop
  source_id:=coalesce(nullif(new.document->>'sourceOrderId',''),nullif(item#>>'{instructions,sourceSnapshot,sourceOrderId}',''))::uuid;
  if source_id is null then continue;end if;
  line_id:=(item#>>'{instructions,sourceLineId}')::uuid;qty:=(item->>'quantity')::numeric;
  select * into source from sales_orders where id=source_id and business_id=new.business_id
   and business_group_id=new.business_group_id and company_entity_id=new.company_entity_id for update;
  if not found or source.status<>'open' then raise exception 'source_not_open_in_store';end if;
  if source.revision is distinct from (item#>>'{instructions,sourceRevision}')::integer then raise exception 'source_changed' using errcode='40001';end if;
  select value into requested from jsonb_array_elements(source.document->'lines') where value->>'id'=line_id::text;
  if not found or requested->>'kind'<>'custom' or requested->>'fulfilment'<>'Make' then raise exception 'line_not_make_demand';end if;
  if qty is null or qty<=0 or qty<>round(qty,3) or qty>production_unplanned_quantity(new.business_id,new.company_entity_id,source_id,requested)
  then raise exception 'demand_already_planned' using errcode='40001';end if;
  if lower(requested->>'unit') not in ('m','mtr','metre','meter','kg','g','l','litre') and qty<>trunc(qty) then raise exception 'whole_order_pieces_required';end if;
  baseline:=coalesce((requested->>'invoiced')::numeric,0);
  insert into production_plan_allocations(id,business_id,business_group_id,company_entity_id,production_order_id,
   production_item_id,sales_order_id,sales_order_line_id,source_revision,quantity,invoiced_baseline,source_snapshot,created_by)
  values(md5(new.id::text||':'||(item->>'id'))::uuid,new.business_id,new.business_group_id,new.company_entity_id,new.id,
   (item->>'id')::uuid,source_id,line_id,source.revision,qty,baseline,
   requested||jsonb_build_object('customer',source.document->'customer','originalInstructions',item->'instructions'),new.created_by);
 end loop;
 return new;
end $$;
revoke all on function public.production_plan_allocation_guard() from public,anon,authenticated;
grant execute on function public.production_plan_allocation_guard() to service_role;
create trigger production_plan_allocations_persist after insert or update on public.production_orders
 for each row execute function public.production_plan_allocation_guard();
create function public.sales_v2_lineage_version() returns integer language sql stable as $$select 1$$;
revoke all on function public.sales_v2_lineage_version() from public,anon,authenticated;
grant execute on function public.sales_v2_lineage_version() to service_role;
notify pgrst,'reload schema';
commit;
