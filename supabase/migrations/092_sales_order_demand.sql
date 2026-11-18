begin;
-- Demand is independent of an issued invoice. Saving/revising/cancelling here
-- never reserves stock and never writes a payment, stock or accounting record.
create table public.sales_orders (
 id uuid primary key,
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 customer_id uuid not null references public.customers(id),
 reference text not null,
 revision integer not null check(revision>0),
 status text not null check(status in ('open','cancelled','completed')),
 document jsonb not null,
 created_by uuid not null,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(business_id,reference)
);
create index sales_orders_worklist on public.sales_orders(business_id,company_entity_id,status,updated_at desc,id);
create table public.sales_order_revisions (
 order_id uuid not null references public.sales_orders(id),revision integer not null,
 operation_id uuid not null,actor_id uuid not null,action text not null,
 document jsonb not null,created_at timestamptz not null default now(),
 primary key(order_id,revision)
);
create table public.sales_order_operations (
 business_id uuid not null references public.businesses(id),operation_id uuid not null,
 actor_id uuid not null,request jsonb not null,result jsonb not null,
 created_at timestamptz not null default now(),primary key(business_id,operation_id)
);
do $$declare t text;begin foreach t in array array['sales_orders','sales_order_revisions','sales_order_operations'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant all on public.%I to service_role',t);
end loop;end $$;
create function public.sales_order_command(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_action text,p_document jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare previous sales_order_operations; current_order sales_orders; customer customers; item jsonb; old_item jsonb;
 req jsonb; result jsonb; doc jsonb; items jsonb:='[]'; order_id uuid; rev integer; actor_role text;
 qty numeric; rate numeric; billed numeric; cancelled numeric; instruction_rev integer;
begin
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','sales') then raise exception 'order_scope_denied';end if;
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
 or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or (actor_role='sales' and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true' and coalesce(permissions->>'sales_entry','true')<>'false' and coalesce(permissions->>'browse_sale_products','true')<>'false')) then raise exception 'order_scope_denied';end if;
 if p_operation is null or p_action is null or p_action not in ('save','cancel') or p_document is null then raise exception 'invalid_order_request';end if;
 req:=jsonb_build_object('entity',p_entity,'action',p_action,'document',p_document);
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,89));
 select * into previous from sales_order_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if previous.actor_id<>p_actor or previous.request<>req then raise exception 'order_operation_changed' using errcode='40001';end if;
  return previous.result;
 end if;
 order_id:=(p_document->>'id')::uuid;rev:=(p_document->>'revision')::integer;
 if order_id is null or rev is null or rev<0 or p_document->>'entity' is distinct from p_entity::text then raise exception 'invalid_order_identity';end if;
 perform pg_advisory_xact_lock(hashtextextended(order_id::text,89));
 select * into current_order from sales_orders where id=order_id for update;
 if found then
  if current_order.business_id<>p_business or current_order.company_entity_id<>p_entity then raise exception 'order_scope_denied';end if;
  if current_order.revision<>rev then raise exception 'order_revision_changed' using errcode='40001';end if;
  if current_order.status<>'open' then raise exception 'order_not_open';end if;
 elsif rev<>0 or p_action='cancel' then raise exception 'order_missing';end if;
 if p_action='cancel' then
  -- Cancelling unbilled demand never cancels or deletes an issued invoice.
  for item in select value from jsonb_array_elements(current_order.document->'lines') loop
   items:=items||jsonb_build_array(item||jsonb_build_object('cancelled',(item->>'quantity')::numeric-(item->>'invoiced')::numeric));
  end loop;
  doc:=current_order.document||jsonb_build_object('revision',rev+1,'status','cancelled','lines',items);
 else
  select * into customer from customers where id=(p_document->'customer'->>'id')::uuid and business_group_id=p_group;
  if not found or length(trim(coalesce(customer.name,'')))=0 then raise exception 'order_customer_required';end if;
  if coalesce(p_document->>'neededBy','')<>'' then perform (p_document->>'neededBy')::date;end if;
  if jsonb_typeof(p_document->'lines') is distinct from 'array' or jsonb_array_length(p_document->'lines') not between 1 and 100 then raise exception 'invalid_order_lines';end if;
  if exists(select 1 from jsonb_array_elements(p_document->'lines') l group by l->>'id' having count(*)>1) then raise exception 'duplicate_order_line';end if;
  -- Dropping prior demand must be an explicit cancellation, not an edit side effect.
  if current_order.id is not null and exists(select 1 from jsonb_array_elements(current_order.document->'lines') old where not exists(select 1 from jsonb_array_elements(p_document->'lines') fresh where fresh->>'id'=old->>'id')) then raise exception 'cancel_order_line_explicitly';end if;
  for item in select value from jsonb_array_elements(p_document->'lines') loop
   if nullif(item->>'id','') is null then raise exception 'invalid_order_line';end if;
   perform (item->>'id')::uuid;
   qty:=(item->>'quantity')::numeric;rate:=(item->>'estimatedRate')::numeric;
   if qty is null or qty::text in ('NaN','Infinity','-Infinity') or qty<=0 or qty>1000000 or round(qty,3)<>qty
    or rate is null or rate::text in ('NaN','Infinity','-Infinity') or rate<0 or rate>100000000 or round(rate,2)<>rate
    or length(trim(coalesce(item->>'name',''))) not between 1 and 500 or length(trim(coalesce(item->>'unit',''))) not between 1 and 20
    or length(coalesce(item->>'code',''))>100 or length(coalesce(item->>'colour',''))>100 or length(coalesce(item->>'instructions',''))>10000 then raise exception 'invalid_order_line';end if;
   if lower(item->>'unit') not in ('m','mtr','metre','meter','kg','g','l','litre') and trunc(qty)<>qty then raise exception 'whole_order_pieces_required';end if;
   if item->>'kind' is null or item->>'kind' not in ('ready','custom')
    or (item->>'kind'='ready' and (nullif(item->>'productId','') is null or item->>'fulfilment' is distinct from 'Ready'))
    or (item->>'kind'='custom' and (item->>'fulfilment' is null or item->>'fulfilment' not in ('Make','Source','Later'))) then raise exception 'invalid_order_fulfilment';end if;
   if nullif(item->>'productId','') is not null and not exists(select 1 from products where id=(item->>'productId')::uuid and business_group_id=p_group) then raise exception 'order_product_outside_business';end if;
   select value into old_item from jsonb_array_elements(coalesce(current_order.document->'lines','[]')) where value->>'id'=item->>'id';
   billed:=coalesce((old_item->>'invoiced')::numeric,0);cancelled:=coalesce((old_item->>'cancelled')::numeric,0);
   if qty<billed+cancelled then raise exception 'order_below_committed_quantity';end if;
   if billed>0 and ((old_item->>'productId') is distinct from (item->>'productId') or (old_item->>'kind') is distinct from (item->>'kind') or (old_item->>'unit') is distinct from (item->>'unit')) then raise exception 'invoiced_order_identity_locked';end if;
   instruction_rev:=case when old_item is null then 1 else coalesce((old_item->>'instructionVersion')::integer,1)+case when old_item->>'instructions' is distinct from coalesce(item->>'instructions','') then 1 else 0 end end;
   items:=items||jsonb_build_array(jsonb_build_object('id',item->>'id','kind',item->>'kind','productId',nullif(item->>'productId',''),'name',trim(item->>'name'),'code',coalesce(item->>'code',''),'colour',coalesce(item->>'colour',''),'quantity',qty,'unit',item->>'unit','estimatedRate',rate,'fulfilment',item->>'fulfilment','instructions',coalesce(item->>'instructions',''),'instructionVersion',instruction_rev,'invoiced',billed,'cancelled',cancelled));
  end loop;
  doc:=jsonb_build_object('id',order_id,'entity',p_entity,'reference',coalesce(current_order.reference,'SO/'||upper(replace(order_id::text,'-',''))),'revision',rev+1,'status','open','customer',jsonb_build_object('id',customer.id,'name',customer.name,'phone',coalesce(customer.phone,'')),'neededBy',coalesce(p_document->>'neededBy',''),'lines',items);
 end if;
 insert into sales_orders(id,business_id,business_group_id,company_entity_id,customer_id,reference,revision,status,document,created_by)
 values(order_id,p_business,p_group,p_entity,(doc->'customer'->>'id')::uuid,doc->>'reference',rev+1,doc->>'status',doc,p_actor)
 on conflict(id) do update set customer_id=excluded.customer_id,revision=excluded.revision,status=excluded.status,document=excluded.document,updated_at=clock_timestamp();
 insert into sales_order_revisions(order_id,revision,operation_id,actor_id,action,document) values(order_id,rev+1,p_operation,p_actor,p_action,doc);
 result:=jsonb_build_object('order',doc,'operation',p_operation);
 insert into sales_order_operations(business_id,operation_id,actor_id,request,result) values(p_business,p_operation,p_actor,req,result);
 return result;
end $$;
revoke all on function public.sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
