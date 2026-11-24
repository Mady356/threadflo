begin;
-- Optional, explicitly confirmed money on the NEW order form. The existing
-- demand-only command remains unchanged. Both records commit or neither does.
create table public.sales_order_initial_receipt_operations(
 business_id uuid not null references public.businesses(id),
 operation_id uuid not null,actor_id uuid not null,order_id uuid not null references public.sales_orders(id),
 request jsonb not null,result jsonb not null,created_at timestamptz not null default now(),
 primary key(business_id,operation_id)
);
alter table public.sales_order_initial_receipt_operations enable row level security;
revoke all on public.sales_order_initial_receipt_operations from public,anon,authenticated;
grant all on public.sales_order_initial_receipt_operations to service_role;
create function public.sales_v2_order_with_initial_advance(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_document jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare previous public.sales_order_initial_receipt_operations;req jsonb;result jsonb;receipt jsonb;advance_id uuid;source public.sales_orders;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_operation is null then raise exception 'invalid_order_request';end if;
 req:=jsonb_build_object('entity',p_entity,'document',p_document);
 advance_id:=md5(p_business::text||':'||p_operation::text||':initial-advance')::uuid;
 -- Fulfilment's operation -> order lock order is retained. In particular, do
-- not acquire the advance operation lock only AFTER holding the order row.
 perform pg_advisory_xact_lock(hashtextextended(advance_id::text,89));
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,89));
 select * into previous from public.sales_order_initial_receipt_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if previous.actor_id<>p_actor or previous.request is distinct from req then raise exception 'order_operation_changed';end if;
  return previous.result;
 end if;
 if exists(select 1 from public.sales_order_operations where business_id=p_business and operation_id=p_operation) then raise exception 'order_operation_changed';end if;
 if p_document->>'revision' is distinct from '0' or jsonb_typeof(p_document->'initialAdvance') is distinct from 'object' then raise exception 'initial_advance_new_order_only';end if;
 result:=public.sales_order_command(p_business,p_group,p_actor,p_entity,p_operation,'save',p_document);
 select * into source from public.sales_orders where id=(result#>>'{order,id}')::uuid and business_id=p_business and company_entity_id=p_entity;
 receipt:=public.sales_v2_fulfilment_command(p_business,p_group,p_entity,p_actor,source.id,advance_id,
  (p_document->'initialAdvance')||jsonb_build_object('action','advance','orderRevision',source.revision,'revision',source.fulfilment_revision));
 result:=result||jsonb_build_object('initialAdvance',jsonb_build_object('id',advance_id,'amount',p_document#>'{initialAdvance,amount}','method',p_document#>'{initialAdvance,method}'));
 insert into public.sales_order_initial_receipt_operations(business_id,operation_id,actor_id,order_id,request,result) values(p_business,p_operation,p_actor,source.id,req,result);
 return result;
end $$;
revoke all on function public.sales_v2_order_with_initial_advance(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.sales_v2_order_with_initial_advance(uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;
create function public.sales_v2_initial_advance_version() returns integer language sql immutable set search_path='' as $$select 1$$;
revoke all on function public.sales_v2_initial_advance_version() from public,anon,authenticated;
grant execute on function public.sales_v2_initial_advance_version() to service_role;
notify pgrst,'reload schema';
commit;
