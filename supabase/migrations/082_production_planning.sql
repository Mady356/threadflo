begin;
-- No stock, reservation, accounting or Sales writes in planning commands.
create table public.production_orders (
 id uuid primary key,
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 source_visit_id uuid references public.sales_visits(id),
 document jsonb not null,
 revision integer not null check(revision>0),
 created_by uuid not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(business_id,company_entity_id,source_visit_id)
);
create index production_orders_store on public.production_orders(business_id,company_entity_id,created_at desc,id);
alter table public.production_orders enable row level security;
revoke all on public.production_orders from anon,authenticated;
grant all on public.production_orders to service_role;

create function public.save_production_order(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_operation uuid,p_hash text,p_document jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare prior operational_idempotency_keys; current_order production_orders; result jsonb; order_id uuid; source_id uuid; rev integer;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,81));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='production_order' and idempotency_key=p_operation::text for update;
 if found then
  if prior.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return prior.response_snapshot;
 end if;
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
 then raise exception 'outside_business';end if;
 order_id:=(p_document->>'id')::uuid;rev:=(p_document->>'revision')::integer;source_id:=nullif(p_document->>'sourceVisitId','')::uuid;
 if p_document->>'entity' is distinct from p_entity::text then raise exception 'outside_store';end if;
 perform pg_advisory_xact_lock(hashtextextended(order_id::text,81));
 -- Source conversion is unique across operation IDs, not just double-clicks.
 if source_id is not null then
  perform pg_advisory_xact_lock(hashtextextended(source_id::text,81));
  perform 1 from sales_visits where id=source_id and business_id=p_business and company_entity_id=p_entity for share;
  if not found then raise exception 'source_outside_store';end if;
  select * into current_order from production_orders where business_id=p_business and company_entity_id=p_entity and source_visit_id=source_id;
  if found and current_order.id<>order_id then
   result:=jsonb_build_object('order',current_order.document,'operationId',p_operation,'reused',true);
   insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_order',p_operation::text,p_hash,'committed',result);
   return result;
  end if;
 end if;
 select * into current_order from production_orders where id=order_id for update;
 if found then
  if current_order.business_id<>p_business or current_order.company_entity_id<>p_entity then raise exception 'outside_store';end if;
  if current_order.revision<>rev then raise exception 'order_revision_conflict' using errcode='40001';end if;
  if current_order.source_visit_id is distinct from source_id then raise exception 'source_immutable';end if;
  if current_order.document->>'reference' is distinct from p_document->>'reference' then raise exception 'reference_immutable';end if;
 elsif rev<>0 then raise exception 'order_missing' using errcode='40001';end if;
 if jsonb_array_length(p_document->'items') not between 1 and 100 then raise exception 'invalid_items';end if;
 result:=jsonb_build_object('order',p_document||jsonb_build_object('revision',rev+1),'operationId',p_operation);
 insert into production_orders(id,business_id,business_group_id,company_entity_id,source_visit_id,document,revision,created_by)
 values(order_id,p_business,p_group,p_entity,source_id,result->'order',rev+1,p_actor)
 on conflict(id) do update set document=excluded.document,revision=excluded.revision,updated_at=clock_timestamp();
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot)
 values(p_business,'production_order',p_operation::text,p_hash,'committed',result);
 return result;
end $$;
revoke all on function public.save_production_order(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_production_order(uuid,uuid,uuid,uuid,uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
