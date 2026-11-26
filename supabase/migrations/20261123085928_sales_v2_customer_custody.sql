begin;
-- Customer garments cannot use alteration_requests.product_id (NOT NULL): that
-- identifies merchant stock. A separate custody aggregate reuses real SO
-- demand, customers, service tax profiles and the ordinary immutable SI ledger.
create table public.sales_customer_custody(
 id uuid primary key,business_id uuid not null references businesses(id),business_group_id uuid not null references business_groups(id),
 company_entity_id uuid not null references company_entities(id),order_id uuid not null references sales_orders(id),service_line_id uuid not null,
 customer_id uuid not null references customers(id),location_id uuid not null references inventory_locations(id),
 garment text not null,instructions text not null,quote numeric(14,2) not null check(quote>=0),
 ownership text not null default 'customer' check(ownership='customer'),stage text not null check(stage in ('received','with_karigar','ready','handed_over')),
 karigar_id uuid references external_parties(id),revision integer not null check(revision>0),
 created_by uuid not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index sales_customer_custody_worklist on public.sales_customer_custody(business_id,company_entity_id,stage,updated_at desc,id);
create table public.sales_customer_custody_events(
 id uuid primary key,business_id uuid not null references businesses(id),custody_id uuid not null references sales_customer_custody(id),
 actor_id uuid not null,action text not null,request jsonb not null,result jsonb not null,created_at timestamptz not null default now()
);
create index sales_customer_custody_history on public.sales_customer_custody_events(custody_id,created_at,id);
create table public.sales_customer_service_invoices(
 custody_id uuid primary key references sales_customer_custody(id),visit_id uuid not null references sales_visits(id),
 invoice_line_id uuid not null unique references sales_visit_lines(id),event_id uuid not null references sales_visit_events(id),
 source_snapshot jsonb not null,created_at timestamptz not null default now()
);
do $$declare t text;begin foreach t in array array['sales_customer_custody','sales_customer_custody_events','sales_customer_service_invoices'] loop
 execute format('alter table public.%I enable row level security',t);execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select,insert on public.%I to service_role',t);
end loop;end $$;
grant update(stage,karigar_id,revision,location_id,updated_at) on public.sales_customer_custody to service_role;

create function public.sales_v2_custody_read(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare source sales_customer_custody;events jsonb;customer jsonb;invoice jsonb;order_ref text;photos jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from sales_customer_custody where id=p_id and business_id=p_business and company_entity_id=p_entity;
 if not found then raise exception 'custody_not_found';end if;
 select jsonb_build_object('id',id,'name',name,'phone',coalesce(phone,'')) into customer from customers where id=source.customer_id and business_group_id=p_group;
 select reference into order_ref from sales_orders where id=source.order_id;
 select coalesce(l.value->'referenceAssets','[]') into photos from sales_orders o join lateral jsonb_array_elements(o.document->'lines') l on l.value->>'id'=source.service_line_id::text where o.id=source.order_id;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'action',action,'at',created_at,'actor',actor_id) order by created_at,id),'[]') into events from sales_customer_custody_events where custody_id=p_id;
 select jsonb_build_object('visitId',v.id,'reference',s.invoice_number) into invoice from sales_customer_service_invoices x join sales_visits v on v.id=x.visit_id join sale_entries s on s.id=v.sale_id where x.custody_id=p_id;
 return jsonb_build_object('version',1,'custody',to_jsonb(source),'customer',customer,'reference',order_ref,'events',events,'invoice',invoice,'referenceAssets',coalesce(photos,'[]'));
end $$;
create function public.sales_v2_custody_command(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_id uuid,p_operation uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare source sales_customer_custody;prior sales_customer_custody_events;request jsonb;result jsonb;customer uuid;location uuid;demand jsonb;action text:=p_request->>'action';service_invoice sales_customer_service_invoices;issued sales_visits;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','sales')) then raise exception 'custody_scope_denied';end if;
 if p_id is null or p_operation is null then raise exception 'custody_identity_required';end if;
 request:=jsonb_build_object('entity',p_entity,'custody',p_id,'request',p_request);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,114));
 select * into prior from sales_customer_custody_events where id=p_operation;
 if found then if prior.business_id<>p_business or prior.actor_id<>p_actor or prior.request is distinct from request then raise exception 'operation_payload_changed';end if;return prior.result;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,114));
 select * into source from sales_customer_custody where id=p_id for update;
 if found and (source.business_id<>p_business or source.company_entity_id<>p_entity) then raise exception 'custody_scope_denied';end if;
 if action='intake' then
  if found or (p_request->>'revision')::integer is distinct from 0 or p_request->>'received' is distinct from 'true' then raise exception 'verify_customer_garment_received';end if;
  customer:=(p_request->>'customer')::uuid;location:=(p_request->>'location')::uuid;
  if not exists(select 1 from customers where id=customer and business_group_id=p_group) or not exists(select 1 from inventory_locations where id=location and company_entity_id=p_entity)
   or length(trim(coalesce(p_request->>'garment',''))) not between 1 and 500 or length(trim(coalesce(p_request->>'instructions',''))) not between 1 and 10000
   or coalesce(p_request->>'quote','')!~'^[0-9]+(\.[0-9]{1,2})?$' then raise exception 'custody_intake_details_required';end if;
  -- An explicit intake also commits customer demand, not a merchant item, PRD,
  -- Job Issue, stock move, service invoice or receipt of money.
  demand:=sales_order_command(p_business,p_group,p_actor,p_entity,md5(p_operation::text||':demand')::uuid,'save',jsonb_build_object(
   'id',p_id,'entity',p_entity,'revision',0,'customer',jsonb_build_object('id',customer),'neededBy','',
   'lines',jsonb_build_array(jsonb_build_object('id',coalesce(nullif(p_request->>'serviceLineId','')::uuid,md5(p_id::text||':service')::uuid),'kind','custom','name',p_request->>'garment','code','','colour','','referenceAssets',coalesce(p_request->'referenceAssets','[]'),
    'quantity',1,'unit','service','estimatedRate',(p_request->>'quote')::numeric,'fulfilment','Later','instructions',p_request->>'instructions'))));
  insert into sales_customer_custody(id,business_id,business_group_id,company_entity_id,order_id,service_line_id,customer_id,location_id,garment,instructions,quote,stage,revision,created_by)
   values(p_id,p_business,p_group,p_entity,p_id,coalesce(nullif(p_request->>'serviceLineId','')::uuid,md5(p_id::text||':service')::uuid),customer,location,trim(p_request->>'garment'),trim(p_request->>'instructions'),(p_request->>'quote')::numeric,'received',1,p_actor);
 else
  if source.id is null or source.revision is distinct from (p_request->>'revision')::integer then raise exception 'custody_revision_changed';end if;
  if p_request->>'confirmed' is distinct from 'true' then raise exception 'confirm_physical_custody_transition';end if;
  if action='issue' then
   if source.stage<>'received' then raise exception 'custody_not_at_store';end if;
   if not exists(select 1 from external_parties where id=(p_request->>'karigar')::uuid and business_group_id=p_group and party_type in ('karigar','jobber','tailor','dyer','finisher','embroiderer','external_workshop') and coalesce(metadata->>'archived','false')<>'true' and coalesce(metadata->>'status','')<>'archived') then raise exception 'choose_authorised_karigar';end if;
   update sales_customer_custody set stage='with_karigar',karigar_id=(p_request->>'karigar')::uuid,revision=revision+1,updated_at=now() where id=p_id;
  elsif action='receive' then
   location:=(p_request->>'location')::uuid;
   if source.stage<>'with_karigar' or not exists(select 1 from inventory_locations where id=location and company_entity_id=p_entity) then raise exception 'custody_receive_location_required';end if;
   update sales_customer_custody set stage='ready',location_id=location,revision=revision+1,updated_at=now() where id=p_id;
  elsif action='handover' then
   select * into service_invoice from sales_customer_service_invoices where custody_id=p_id;
   if source.stage<>'ready' or not found then raise exception 'ready_invoiced_service_required';end if;
   select * into issued from sales_visits where id=service_invoice.visit_id and status='confirmed' for update;
   if not found then raise exception 'issued_service_invoice_required';end if;
   insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id,request_hash) values(p_operation,issued.id,p_business,'customer_garment_handover',request,p_actor,md5(request::text));
   update sales_visit_lines set handed=quantity where id=service_invoice.invoice_line_id and visit_id=issued.id;
   insert into sales_handovers(visit_id,line_id,event_id,quantity) values(issued.id,service_invoice.invoice_line_id,p_operation,1);
   update sales_visits set fulfilled=not exists(select 1 from sales_visit_lines where visit_id=issued.id and handed<quantity),revision=revision+1,updated_at=now() where id=issued.id;
   update sales_customer_custody set stage='handed_over',revision=revision+1,updated_at=now() where id=p_id;
  else raise exception 'invalid_custody_action';end if;
 end if;
 result:=sales_v2_custody_read(p_business,p_group,p_entity,p_actor,p_id);
 result:=jsonb_set(result,'{events}',(result->'events')||jsonb_build_array(jsonb_build_object('id',p_operation,'action',action,'at',now(),'actor',p_actor)));
 insert into sales_customer_custody_events values(p_operation,p_business,p_id,p_actor,action,request,result,now());
 return result;
end $$;

create function public.sales_v2_service_items(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_date date)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into result from (
  select p.id,p.title name,coalesce(p.internal_code,p.sku,'') code,coalesce(p.metadata->>'unit','service') unit,t.profile
  from products p join lateral(select profile from item_tax_profiles where item_master_id=coalesce(p.item_master_id,p.id) and business_group_id=p_group and effective_from<=p_date order by effective_from desc,created_at desc,id desc limit 1) t on true
  where p.business_group_id=p_group and coalesce(p.status,'active')<>'archived' and t.profile->>'status'='approved' and t.profile->>'form'='service'
  order by p.title,p.id limit 101
 ) row;
 return jsonb_build_object('version',1,'items',result);
end $$;

-- Only this trusted public wrapper admits serviceOnly. Existing allocation
-- logic cannot be bypassed through the private pre-custody command.
alter function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) rename to sales_visit_before_v2_custody;
create function public.sales_visit_command(p_business uuid,p_group uuid,p_actor uuid,p_id uuid,p_revision integer,p_event uuid,p_action text,p_document jsonb,p_payload jsonb,p_financial jsonb,p_demo boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare item jsonb;source sales_customer_custody;result jsonb;entity uuid;previous sales_visit_events;demand sales_orders;demand_line jsonb;
begin
 if p_action='handover' and exists(select 1 from sales_customer_service_invoices where visit_id=p_id) then raise exception 'service_handover_uses_custody';end if;
 if p_action<>'confirm' then return sales_visit_before_v2_custody(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,34));select * into previous from sales_visit_events where id=p_event;
 if found then return sales_visit_before_v2_custody(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);end if;
 entity:=(p_document#>>'{document,h,company_entity_id}')::uuid;perform customer_master_scope(p_business,p_group,entity,p_actor);
 for item in select value from jsonb_array_elements(p_document#>'{document,lines}') where value->>'serviceOnly'='true' loop
  select * into source from sales_customer_custody where id=(item->>'sourceCustodyId')::uuid and business_id=p_business and company_entity_id=entity for update;
  if not found or source.stage<>'ready' or source.revision is distinct from (item->>'sourceCustodyRevision')::integer or source.customer_id::text is distinct from p_document#>>'{document,h,party}'
   or source.location_id::text is distinct from p_document#>>'{document,h,godown}' or (item->>'qty')::numeric<>1 or item->>'custom' is distinct from 'true'
   or item->>'handover'='Take now' or exists(select 1 from sales_customer_service_invoices where custody_id=source.id) then raise exception 'service_custody_changed_or_invoiced';end if;
  if not exists(select 1 from products p join item_tax_profiles t on t.item_master_id=coalesce(p.item_master_id,p.id) and t.business_group_id=p_group
   where p.id=(item->>'pid')::uuid and p.business_group_id=p_group and t.id::text=(item->>'tax_profile')::jsonb->>'id' and t.profile->>'status'='approved' and t.profile->>'form'='service') then raise exception 'reviewed_service_sac_required';end if;
  select * into demand from sales_orders where id=source.order_id and business_id=p_business and company_entity_id=entity and customer_id=source.customer_id and status='open' for update;
  if not found then raise exception 'service_order_changed';end if;
 end loop;
 result:=sales_visit_before_v2_custody(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);
 for item in select value from jsonb_array_elements(p_document#>'{document,lines}') where value->>'serviceOnly'='true' loop
  insert into sales_customer_service_invoices values((item->>'sourceCustodyId')::uuid,p_id,(item->>'id')::uuid,p_event,item,now());
  select * into source from sales_customer_custody where id=(item->>'sourceCustodyId')::uuid;
  select * into demand from sales_orders where id=source.order_id;
  select value into demand_line from jsonb_array_elements(demand.document->'lines') where value->>'id'=source.service_line_id::text;
  if not found or (demand_line->>'invoiced')::numeric<>0 or (demand_line->>'cancelled')::numeric<>0 then raise exception 'service_order_already_allocated';end if;
  insert into sales_order_invoice_allocations(invoice_line_id,event_id,business_id,company_entity_id,order_id,line_id,order_revision,visit_id,quantity,source_snapshot,actual_snapshot)
   values((item->>'id')::uuid,p_event,p_business,entity,demand.id,(demand_line->>'id')::uuid,demand.revision,p_id,1,demand_line,item);
  update sales_orders set revision=revision+1,document=document||jsonb_build_object('revision',revision+1,'lines',(select jsonb_agg(case when l->>'id'=source.service_line_id::text then l||'{"invoiced":1}'::jsonb else l end) from jsonb_array_elements(demand.document->'lines') l)),updated_at=now() where id=demand.id returning * into demand;
  insert into sales_order_revisions(order_id,revision,operation_id,actor_id,action,document) values(demand.id,demand.revision,p_event,p_actor,'invoice',demand.document);
 end loop;
 return result;
end $$;
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='product:=nullif(l->>''pid'','''')::uuid;';
 if position(anchor in definition)=0 then raise exception 'service_inventory_boundary_anchor_missing';end if;
 execute replace(definition,anchor,'product:=case when l->>''serviceOnly''=''true'' then null else nullif(l->>''pid'','''')::uuid end;');
end $$;
revoke all on function public.sales_visit_before_v2_custody(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated,service_role;
do $$declare signature text;begin foreach signature in array array['sales_v2_service_items(uuid,uuid,uuid,uuid,date)','sales_v2_custody_read(uuid,uuid,uuid,uuid,uuid)','sales_v2_custody_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)','sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'] loop
 execute 'revoke all on function public.'||signature||' from public,anon,authenticated';execute 'grant execute on function public.'||signature||' to service_role';
end loop;end $$;
notify pgrst,'reload schema';
commit;
