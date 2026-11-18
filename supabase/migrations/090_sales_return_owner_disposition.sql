begin;
-- Owner-approved policy (18 Nov 2026): damaged/worn/repair returns cannot be
-- made available by a manager's checkbox. Existing invoice/receipt remains intact.
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='   if l->>''disposition'' not in (''Hold for check'',''Back to sale'') then raise exception ''choose_disposition'';end if;';
 if position(anchor in definition)=0 then raise exception 'Review Sales return definition before migration 090';end if;
 definition:=replace(definition,anchor,anchor||$guard$
   if l->>'condition' is null then raise exception 'choose_condition';end if;
   if l->>'disposition' is null then raise exception 'choose_disposition';end if;
   if l->>'disposition'='Back to sale' and l->>'condition' in ('Worn','Damaged','Repair')
    and not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role='owner') then raise exception 'owner_return_approval_required';end if;
 $guard$);
 execute definition;
end $migration$;

create function public.sales_return_disposition_command(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_stock uuid,p_revision integer,p_reason text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare prior catalogue_operations%rowtype; stock inventory_units%rowtype; req jsonb; result jsonb;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role='owner') then raise exception 'owner_return_approval_required';end if;
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
  or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='false') then raise exception 'return_approval_scope_denied';end if;
 if p_operation is null or p_stock is null or p_revision is null or p_revision<0 or length(trim(coalesce(p_reason,''))) not between 5 and 500 then raise exception 'return_approval_reason_required';end if;
 req:=jsonb_build_object('kind','owner_return_release','stock',p_stock,'entity',p_entity,'revision',p_revision,'reason',trim(p_reason));
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,87));
 select * into prior from catalogue_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if prior.actor_id<>p_actor or prior.request<>req then raise exception 'return_approval_operation_changed';end if;
  return prior.result;
 end if;
 select u.* into stock from inventory_units u join products p on p.id=u.product_id and p.business_group_id=p_group
  where u.id=p_stock and u.company_entity_id=p_entity for update of u;
 if not found or stock.quantity<=0 or stock.status not in ('damaged','returned') or nullif(stock.metadata->>'returnLine','') is null
  or stock.metadata->>'condition' is distinct from 'held' or coalesce((stock.metadata->>'pieceRevision')::integer,0)<>p_revision then raise exception 'returned_stock_changed';end if;
 if coalesce(stock.metadata->>'reservation','')<>'' or stock.metadata->>'ownership'='customer' or stock.metadata->>'inventoryStage'='wip' then raise exception 'return_custody_not_owned';end if;
 update inventory_units set status='in_stock',metadata=(metadata-'condition')||jsonb_build_object('returnApproval',jsonb_build_object('actor',p_actor,'at',now(),'reason',trim(p_reason),'operation',p_operation),'pieceRevision',p_revision+1),updated_at=now() where id=p_stock returning * into stock;
 result:=jsonb_build_object('stock',to_jsonb(stock),'operation',p_operation);
 insert into catalogue_operations(business_id,operation_id,actor_id,product_id,request,result) values(p_business,p_operation,p_actor,stock.product_id,req,result);
 return result;
end $$;
revoke all on function public.sales_return_disposition_command(uuid,uuid,uuid,uuid,uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.sales_return_disposition_command(uuid,uuid,uuid,uuid,uuid,uuid,integer,text) to service_role;
notify pgrst,'reload schema';
commit;
