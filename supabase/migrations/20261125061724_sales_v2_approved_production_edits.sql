begin;
-- Only the newly approved, audited Production RPC may reconcile an existing
-- Sales allocation. Ordinary/legacy updates keep their original rejection.
-- Source instructions, source revisions, attachments and JI snapshots are not
-- rewritten. A released allocation remains as a zero-quantity historical row.
alter table public.production_plan_allocations drop constraint production_plan_allocations_quantity_check;
alter table public.production_plan_allocations add constraint production_plan_allocations_quantity_check check(quantity>=0 and quantity<=1000000);
-- Supabase schema defaults may have granted table-wide UPDATE/DELETE when
-- this old table was created. Restrict the new capability to quantity only.
revoke update,delete on public.production_plan_allocations from service_role;
grant update(quantity) on public.production_plan_allocations to service_role;

create function public.production_allocation_edit_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
declare audited public.production_order_revisions; plan public.production_orders; item jsonb; expected numeric;
begin
 if tg_op='DELETE' then raise exception 'production_allocation_history_required';end if;
 if (to_jsonb(new)-'quantity') is distinct from (to_jsonb(old)-'quantity') then raise exception 'original_allocation_snapshot_locked';end if;
 select * into plan from public.production_orders where id=old.production_order_id;
 select * into audited from public.production_order_revisions where order_id=plan.id and revision=plan.revision
  and actor_id=nullif(current_setting('threadflo.production_edit_actor',true),'')::uuid
  and after_document=plan.document and business_id=plan.business_id and company_entity_id=plan.company_entity_id;
 if not found then raise exception 'allocation_requires_audited_production_edit';end if;
 select value into item from jsonb_array_elements(plan.document->'items') where value->>'id'=old.production_item_id::text;
 expected:=coalesce((item->>'quantity')::numeric,0);
 if new.quantity is distinct from expected then raise exception 'allocation_must_match_audited_plan';end if;
 return new;
end $$;
create trigger production_allocation_edit_history before update or delete on public.production_plan_allocations
 for each row execute function public.production_allocation_edit_guard();

create function public.production_reconcile_approved_edit(p_before public.production_orders,p_after public.production_orders)
returns public.production_orders language plpgsql security invoker set search_path='' as $$
declare audit public.production_order_revisions; allocation public.production_plan_allocations; original public.production_plan_allocations; item jsonb; actor uuid;
begin
 actor:=nullif(current_setting('threadflo.production_edit_actor',true),'')::uuid;
 select * into audit from public.production_order_revisions where order_id=p_before.id and revision=p_after.revision
  and actor_id=actor and before_document=p_before.document and after_document=p_after.document
  and business_id=p_before.business_id and company_entity_id=p_before.company_entity_id;
 if not found or p_before.id<>p_after.id or p_after.revision<>p_before.revision+1
  or p_before.business_id<>p_after.business_id or p_before.business_group_id<>p_after.business_group_id
  or p_before.company_entity_id<>p_after.company_entity_id
  or p_before.document->'sourceOrderId' is distinct from p_after.document->'sourceOrderId'
 then raise exception 'linked_plan_requires_impact_review';end if;
 perform public.production_amendment_scope(p_after.business_id,p_after.business_group_id,p_after.company_entity_id,actor);
 -- Reconcile only the quantity. Never replace an original allocation/snapshot,
 -- including rows referenced by immutable execution-attachment claims.
 for allocation in select * from public.production_plan_allocations where production_order_id=p_before.id for update loop
  select value into item from jsonb_array_elements(p_after.document->'items') where value->>'id'=allocation.production_item_id::text;
  if item is not null and (item#>>'{instructions,sourceLineId}' is distinct from allocation.sales_order_line_id::text
   or coalesce(p_after.document->>'sourceOrderId',item#>>'{instructions,sourceSnapshot,sourceOrderId}') is distinct from allocation.sales_order_id::text
   or (item#>>'{instructions,sourceRevision}')::integer is distinct from allocation.source_revision)
  then raise exception 'original_allocation_source_locked';end if;
  update public.production_plan_allocations set quantity=coalesce((item->>'quantity')::numeric,0) where id=allocation.id;
 end loop;
 -- The protected RPC may split an unissued remainder off an issued item. Its
 -- new allocation inherits the exact original source and baseline, not today's
 -- mutable customer request. Only the new Production item gets a new identity.
 for item in select value from jsonb_array_elements(p_after.document->'items') loop
  if exists(select 1 from public.production_plan_allocations where production_order_id=p_after.id and production_item_id=(item->>'id')::uuid)
   or item#>>'{instructions,sourceLineId}' is null then continue;end if;
  select a.* into original from public.production_plan_allocations a
   join lateral jsonb_array_elements(p_before.document->'items') i on i->>'id'=a.production_item_id::text
   where a.production_order_id=p_before.id and a.sales_order_line_id::text=item#>>'{instructions,sourceLineId}'
    and a.sales_order_id::text=coalesce(p_after.document->>'sourceOrderId',item#>>'{instructions,sourceSnapshot,sourceOrderId}')
    and i#>'{instructions,sourceSnapshot}'=item#>'{instructions,sourceSnapshot}'
    and i->'productId' is not distinct from item->'productId' and i->'unit'=item->'unit' limit 1;
  if not found then raise exception 'retain_original_allocation_source';end if;
  insert into public.production_plan_allocations(id,business_id,business_group_id,company_entity_id,production_order_id,production_item_id,
   sales_order_id,sales_order_line_id,source_revision,quantity,invoiced_baseline,source_snapshot,created_by)
  values(md5(p_after.id::text||':'||(item->>'id'))::uuid,p_after.business_id,p_after.business_group_id,p_after.company_entity_id,p_after.id,(item->>'id')::uuid,
   original.sales_order_id,original.sales_order_line_id,original.source_revision,(item->>'quantity')::numeric,original.invoiced_baseline,original.source_snapshot,actor);
 end loop;
 return p_after;
end $$;

do $$declare definition text;anchor text:='  then raise exception ''linked_plan_requires_impact_review'';end if;';begin
 select pg_get_functiondef('public.production_plan_allocation_guard()'::regprocedure) into definition;
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'approved_production_edit_guard_anchor';end if;
 definition:=replace(definition,anchor,'  then return public.production_reconcile_approved_edit(old,new);end if;');
 execute definition;
end $$;
revoke all on function public.production_allocation_edit_guard(),public.production_reconcile_approved_edit(public.production_orders,public.production_orders) from public,anon,authenticated;
grant execute on function public.production_allocation_edit_guard(),public.production_reconcile_approved_edit(public.production_orders,public.production_orders) to service_role;
notify pgrst,'reload schema';
commit;
