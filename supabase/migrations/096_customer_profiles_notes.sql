begin;
alter table public.customers add column if not exists profile_revision integer not null default 1;
create index sales_visits_customer_profile on public.sales_visits(business_id,company_entity_id,customer_id,updated_at desc,id) where status='confirmed';
create index sales_orders_customer_profile on public.sales_orders(business_id,company_entity_id,(document#>>'{customer,id}'),updated_at desc,id);
create table public.customer_profile_notes (
 id uuid primary key,
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 customer_id uuid not null references public.customers(id),
 note text not null check(length(trim(note)) between 1 and 2000),
 created_by uuid not null,
 created_at timestamptz not null default now()
);
create index customer_profile_notes_history on public.customer_profile_notes(business_group_id,company_entity_id,customer_id,created_at desc,id);
alter table public.customer_profile_notes enable row level security;
revoke all on public.customer_profile_notes from public,anon,authenticated;
grant select,insert on public.customer_profile_notes to service_role;
create function public.customer_profile_command(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_customer uuid,p_action text,p_operation uuid,p_revision integer,p_doc jsonb,p_offset integer)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare c customers; request text; prior operational_idempotency_keys; result jsonb; note_id uuid; actor_role text; history jsonb; notes jsonb; orders jsonb;
begin
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','sales') or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='false') or (actor_role='sales' and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')) then raise exception 'customer_scope_denied';end if;
 if p_action='read' then select * into c from customers where id=p_customer and business_group_id=p_group;
 else select * into c from customers where id=p_customer and business_group_id=p_group for update;end if;
 if not found then raise exception 'customer_unavailable';end if;
 if p_action is null or p_action not in ('read','edit','note') or p_offset is null or p_offset<0 then raise exception 'invalid_customer_action';end if;
 if p_action<>'read' then
  if p_operation is null then raise exception 'operation_required';end if;
  request:=jsonb_build_object('actor',p_actor,'entity',p_entity,'customer',p_customer,'action',p_action,'revision',p_revision,'doc',p_doc)::text;
  perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,96));
  select * into prior from operational_idempotency_keys where business_id=p_business and operation='customer_profile' and idempotency_key=p_operation::text for update;
  if found then if prior.request_hash is distinct from request then raise exception 'operation_payload_changed' using errcode='40001';end if;return prior.response_snapshot;end if;
  if p_action='edit' then
   if p_revision is null or c.profile_revision<>p_revision then raise exception 'customer_changed' using errcode='40001';end if;
   if length(trim(coalesce(p_doc->>'name',''))) not between 1 and 150 or length(coalesce(p_doc->>'phone',''))>20 or coalesce(p_doc->>'type','') not in ('Retail','Wholesale') or length(coalesce(p_doc->>'contactNote',''))>500 then raise exception 'invalid_customer_details';end if;
   if coalesce(p_doc->>'phone','')<>'' and exists(select 1 from customers where business_group_id=p_group and id<>p_customer and phone=p_doc->>'phone') then raise exception 'customer_phone_in_use';end if;
   update customers set name=trim(p_doc->>'name'),phone=coalesce(p_doc->>'phone',''),metadata=coalesce(metadata,'{}')||jsonb_build_object('customerType',p_doc->>'type','contactNote',p_doc->>'contactNote'),profile_revision=profile_revision+1 where id=p_customer returning * into c;
  else
   if length(trim(coalesce(p_doc->>'note',''))) not between 1 and 2000 then raise exception 'invalid_customer_note';end if;
   note_id:=p_operation;insert into customer_profile_notes(id,business_group_id,company_entity_id,customer_id,note,created_by) values(note_id,p_group,p_entity,p_customer,trim(p_doc->>'note'),p_actor);
  end if;
 end if;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into history from(select id,document#>>'{document,h,issued_invoice_number}' reference,document#>>'{document,h,date}' date,total,paid,returned,fulfilled,document#>'{document,lines}' items from sales_visits where business_id=p_business and company_entity_id=p_entity and customer_id=p_customer and status='confirmed' order by updated_at desc,id limit 26 offset p_offset) row;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into notes from(select id,note,created_at from customer_profile_notes where business_group_id=p_group and company_entity_id=p_entity and customer_id=p_customer order by created_at desc,id limit 26 offset p_offset) row;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into orders from(select id,reference,status,revision,document->'lines' items from sales_orders where business_id=p_business and company_entity_id=p_entity and document#>>'{customer,id}'=p_customer::text order by updated_at desc,id limit 26 offset p_offset) row;
 result:=jsonb_build_object('customer',jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'type',coalesce(c.metadata->>'customerType','Retail'),'contactNote',coalesce(c.metadata->>'contactNote',''),'revision',c.profile_revision),'purchases',history,'notes',notes,'orders',orders,'offset',p_offset);
 if p_action<>'read' then insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'customer_profile',p_operation::text,request,'committed',result);end if;
 return result;
end $$;
revoke all on function public.customer_profile_command(uuid,uuid,uuid,uuid,uuid,text,uuid,integer,jsonb,integer) from public,anon,authenticated;
grant execute on function public.customer_profile_command(uuid,uuid,uuid,uuid,uuid,text,uuid,integer,jsonb,integer) to service_role;
notify pgrst,'reload schema';
commit;
