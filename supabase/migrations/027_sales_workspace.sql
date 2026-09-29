begin;
-- Visits are editable; issued prices, receipts and handovers are separate records.
create table if not exists public.sales_visits (
 id uuid primary key, business_id uuid not null references businesses(id), business_group_id uuid not null references business_groups(id),
 company_entity_id uuid not null references company_entities(id), location_id uuid not null references inventory_locations(id),
 customer_id uuid references customers(id), created_by uuid not null, document jsonb not null,
 revision integer not null default 0, status text not null default 'active' check(status in ('active','confirmed','no_purchase','discarded')),
 sale_id uuid unique references sale_entries(id), total numeric(14,2) not null default 0, paid numeric(14,2) not null default 0,
 returned numeric(14,2) not null default 0, fulfilled boolean not null default false,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists sales_visits_home on sales_visits(business_id,company_entity_id,updated_at desc);
alter table public.sale_entries add column if not exists sales_visit_id uuid references public.sales_visits(id);
create unique index if not exists sale_entries_sales_visit on public.sale_entries(sales_visit_id) where sales_visit_id is not null;
create table if not exists public.sales_visit_lines (
 id uuid primary key, visit_id uuid not null references sales_visits(id), product_id uuid references products(id),
 snapshot jsonb not null, quantity numeric not null check(quantity>0), total numeric(14,2) not null check(total>=0),
 handed numeric not null default 0, returned numeric not null default 0, task_id uuid references alteration_requests(id),
 check(handed>=0 and returned>=0 and handed<=quantity and returned<=quantity)
);
create index if not exists sales_visit_lines_visit on sales_visit_lines(visit_id);
create table if not exists public.sales_visit_events (
 id uuid primary key, visit_id uuid not null references sales_visits(id), business_id uuid not null references businesses(id),
 kind text not null, payload jsonb not null default '{}', actor_id uuid not null, created_at timestamptz not null default now()
);
create index if not exists sales_visit_events_visit on sales_visit_events(visit_id,created_at);
create table if not exists public.sales_receipts (
 id uuid primary key default gen_random_uuid(), visit_id uuid not null references sales_visits(id), event_id uuid not null references sales_visit_events(id),
 amount numeric(14,2) not null check(amount>0), mode text not null check(mode in ('Cash','UPI','Card','Return credit','Refund')),
 status text not null default 'staff_recorded', created_at timestamptz not null default now()
);
create index if not exists sales_receipts_visit on sales_receipts(visit_id);
create table if not exists public.sales_handovers (
 id uuid primary key default gen_random_uuid(), visit_id uuid not null references sales_visits(id), line_id uuid not null references sales_visit_lines(id),
 event_id uuid not null references sales_visit_events(id), quantity numeric not null check(quantity>0), created_at timestamptz not null default now()
);
create index if not exists sales_handovers_visit on sales_handovers(visit_id);
create table if not exists public.sales_return_resolutions (
 id uuid primary key default gen_random_uuid(), visit_id uuid not null references sales_visits(id), line_id uuid not null references sales_visit_lines(id),
 event_id uuid not null references sales_visit_events(id), return_id uuid references sales_returns(id), quantity numeric not null check(quantity>0),
 amount numeric(14,2) not null, outcome text not null check(outcome in ('Refund','Store credit','Balance adjustment','Exchange')),
 credit_remaining numeric(14,2) not null default 0, replacement_visit_id uuid references sales_visits(id), created_at timestamptz not null default now()
);
create index if not exists sales_return_resolution_visit on sales_return_resolutions(visit_id);

-- No browser writes to financial tables. All reads also enforce the visit's tenant.
do $$ declare t text; begin
 foreach t in array array['sales_visits','sales_visit_lines','sales_visit_events','sales_receipts','sales_handovers','sales_return_resolutions'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;

create or replace function public.sales_visit_command(
 p_business uuid,p_group uuid,p_actor uuid,p_id uuid,p_revision integer,p_event uuid,p_action text,p_document jsonb,p_payload jsonb,p_financial jsonb,p_demo boolean
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
 v sales_visits%rowtype; ln sales_visit_lines%rowtype; d jsonb; h jsonb; l jsonb; pay jsonb;
 entity uuid; loc uuid; customer uuid; sale uuid; task uuid; ret uuid;
 qty numeric; amt numeric; paid_now numeric:=0; total_now numeric; line_amount numeric; tax numeric;
 i integer:=0; line_id uuid; product uuid; target_status text; result jsonb; credit record; credit_now numeric:=0; credit_id uuid;
begin
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'business_mismatch'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into v from sales_visits where id=p_id for update;
 if found and v.business_id<>p_business then raise exception 'outside_business'; end if;
 if exists(select 1 from sales_visit_events where id=p_event and visit_id=p_id and business_id=p_business) then return to_jsonb(v); end if;
 if v.id is not null and v.revision<>p_revision then raise exception 'revision_conflict'; end if;
 if p_action not in ('save','confirm','payment','handover','no_purchase','discard','return') then raise exception 'invalid_action'; end if;
 if p_action in ('save','confirm','no_purchase','discard') then
  if v.id is not null and v.status<>'active' then raise exception 'issued_record_locked'; end if;
  d:=p_document;h:=d->'document'->'h';entity:=(h->>'company_entity_id')::uuid;loc:=(h->>'godown')::uuid;customer:=nullif(h->>'party','')::uuid;
  if not exists(select 1 from company_entities where id=entity and business_group_id=p_group)
   or not exists(select 1 from inventory_locations where id=loc and company_entity_id=entity)
   or (customer is not null and not exists(select 1 from customers where id=customer and business_group_id=p_group)) then raise exception 'outside_business'; end if;
  if v.id is null then
   insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document)
    values(p_id,p_business,p_group,entity,loc,customer,p_actor,d) returning * into v;
  else
   update sales_visits set document=d,company_entity_id=entity,location_id=loc,customer_id=customer where id=p_id;
  end if;
 else
  if v.id is null or v.status<>'confirmed' then raise exception 'confirmed_sale_required'; end if;
  d:=v.document;h:=d->'document'->'h';entity:=v.company_entity_id;loc:=v.location_id;customer:=v.customer_id;
 end if;
 insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id) values(p_event,p_id,p_business,p_action,coalesce(p_payload,'{}'),p_actor);
 if p_action in ('no_purchase','discard') then
  update sales_visits set status=p_action where id=p_id;
 elsif p_action='confirm' then
  total_now:=(p_financial->>'net')::numeric;
  if total_now<0 or jsonb_array_length(d->'document'->'lines')=0 then raise exception 'invalid_sale'; end if;
  for pay in select value from jsonb_array_elements(coalesce(p_payload->'payments','[]')) loop paid_now:=paid_now+(pay->>'amount')::numeric;end loop;
  for credit_id in select value::uuid from jsonb_array_elements_text(coalesce(p_payload->'creditIds','[]')) loop
   select c.*,o.customer_id,o.business_id into credit from sales_return_resolutions c join sales_visits o on o.id=c.visit_id where c.id=credit_id for update of c;
   if not found or customer is null or credit.customer_id is distinct from customer or credit.business_id<>p_business or credit.credit_remaining<=0 then raise exception 'credit_unavailable';end if;
   amt:=least(credit.credit_remaining,greatest(0,total_now-paid_now-credit_now));
   if amt>0 then
    credit_now:=credit_now+amt;
    update sales_return_resolutions set credit_remaining=credit_remaining-amt,replacement_visit_id=p_id where id=credit_id;
    insert into sales_receipts(visit_id,event_id,amount,mode,status) values(p_id,p_event,amt,'Return credit','allocated');
   end if;
  end loop;
  paid_now:=paid_now+credit_now;
  if paid_now<0 or paid_now>total_now or (paid_now<total_now and customer is null) then raise exception 'identified_customer_required_for_credit'; end if;
  if paid_now<total_now and not coalesce((p_payload->>'allowCredit')::boolean,false) then raise exception 'manager_required_for_credit';end if;
  insert into sale_entries(business_group_id,company_entity_id,customer_id,invoice_number,sale_date,total,subtotal,tax_total,discount_total,status,customer_name,created_by,sales_visit_id)
   values(p_group,entity,customer,'SAL-'||upper(left(p_id::text,8)),(h->>'date')::date,total_now,(p_financial->>'taxable')::numeric,
    (p_financial->>'cgst')::numeric+(p_financial->>'sgst')::numeric+(p_financial->>'igst')::numeric,(p_financial->>'disc')::numeric,'confirmed',coalesce(nullif(h->>'customer_name',''),'Walk-in'),p_actor,p_id) returning id into sale;
  for l in select value from jsonb_array_elements(d->'document'->'lines') loop
   product:=nullif(l->>'pid','')::uuid;line_id:=(l->>'id')::uuid;qty:=(l->>'qty')::numeric;
   if qty<=0 or (product is not null and not exists(select 1 from products where id=product and business_group_id=p_group)) then raise exception 'invalid_product';end if;
   line_amount:=(p_financial->'lines'->i->>'settledAmount')::numeric;
   if product is not null then
    -- Never consume another visit's reservation. The existing stock helper locks rows.
    perform apply_stock_delta(product,loc,entity,-qty,array['in_stock'],'sold',null,null,null,null);
    insert into sale_line_items(sale_entry_id,product_id,quantity,selling_price,discount,hsn_code,gst_rate,line_total)
     values(sale,product,qty,(l->>'rate')::numeric,qty*(l->>'rate')::numeric*coalesce((l->>'disc')::numeric,0)/100,l->>'hsn',(l->>'gst')::numeric,line_amount);
    insert into inventory_movements(business_group_id,product_id,from_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
     values(p_group,product,loc,'sale',qty,'Confirmed sales workspace','sale_entry',sale,p_actor,p_actor);
   elsif coalesce(l->>'custom','false')<>'true' or l->>'handover'='Take now' then raise exception 'custom_order_requires_collection';
   end if;
   task:=null;
   if product is not null and length(coalesce(l->>'service',''))>0 then
    insert into alteration_requests(sale_id,product_id,customer_id,request_type,instructions,charging_decision,status)
     values(sale,product,customer,l->>'service',concat_ws(E'\n',l->>'instructions','Measurements: '||(l->>'measurements'),'Ready: '||(l->>'readyDate'),'Reference: '||(l->>'reference')),
      case when coalesce((l->>'serviceCharge')::numeric,0)>0 then 'customer_pays' else 'store_absorbs' end,'open') returning id into task;
   end if;
   insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total,task_id) values(line_id,p_id,product,l,qty,line_amount,task);
   if l->>'handover'='Take now' and task is null then
    update sales_visit_lines set handed=qty where id=line_id;
    insert into sales_handovers(visit_id,line_id,event_id,quantity) values(p_id,line_id,p_event,qty);
   end if;
   i:=i+1;
  end loop;
  update sales_visits set status='confirmed',sale_id=sale,total=total_now,paid=credit_now where id=p_id;
  if not p_demo then
   insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
    values(p_group,entity,'sale','sale_entry',sale,(h->>'date')::date,total_now,'not_exported',p_financial);
  end if;
 end if;
 if p_action in ('confirm','payment') then
  select * into v from sales_visits where id=p_id;
  paid_now:=0;
  for pay in select value from jsonb_array_elements(coalesce(p_payload->'payments','[]')) loop
   amt:=(pay->>'amount')::numeric;
   if amt<=0 or pay->>'mode' not in ('Cash','UPI','Card') then raise exception 'invalid_payment';end if;
   paid_now:=paid_now+amt;
   insert into sales_receipts(visit_id,event_id,amount,mode) values(p_id,p_event,amt,pay->>'mode');
  end loop;
  if v.paid+paid_now>v.total-v.returned then raise exception 'payment_exceeds_balance';end if;
  update sales_visits set paid=paid+paid_now where id=p_id;
  if paid_now>0 and not p_demo then
   insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
    values(p_group,entity,'payment','sale_entry',v.sale_id,current_date,paid_now,'not_exported',jsonb_build_object('receipt_event',p_event,'verification','staff_recorded'));
  end if;
 elsif p_action='handover' then
  for l in select value from jsonb_array_elements(p_payload->'lines') loop
   select * into ln from sales_visit_lines where id=(l->>'id')::uuid and visit_id=p_id for update;
   qty:=(l->>'quantity')::numeric;
   if ln.id is null or qty<=0 or ln.handed+qty>ln.quantity then raise exception 'handover_exceeds_open_quantity';end if;
   if ln.task_id is not null and coalesce((l->>'serviceComplete')::boolean,false) is not true then raise exception 'confirm_alteration_ready';end if;
   update sales_visit_lines set handed=handed+qty where id=ln.id;
   if ln.task_id is not null then update alteration_requests set status='completed' where id=ln.task_id;end if;
   insert into sales_handovers(visit_id,line_id,event_id,quantity) values(p_id,ln.id,p_event,qty);
  end loop;
 elsif p_action='return' then
  -- Price and remaining quantity come exclusively from the issued line, never today's catalogue.
  if p_payload->>'outcome' not in ('Refund','Store credit','Balance adjustment','Exchange') then raise exception 'invalid_outcome';end if;
  if p_payload->>'outcome' in ('Store credit','Exchange') and customer is null then raise exception 'identified_customer_required_for_credit';end if;
  total_now:=0;
  for l in select value from jsonb_array_elements(p_payload->'lines') loop
   select * into ln from sales_visit_lines where id=(l->>'id')::uuid and visit_id=p_id for update;
   qty:=(l->>'quantity')::numeric;
   if ln.id is null or qty<=0 or ln.returned+qty>ln.quantity or qty>ln.handed-ln.returned then raise exception 'return_exceeds_handed_quantity';end if;
   if l->>'condition' not in ('Sellable','Repair','Damaged') then raise exception 'choose_condition';end if;
   amt:=case when ln.returned+qty=ln.quantity then ln.total-round(ln.total*ln.returned/ln.quantity,2) else round(ln.total*qty/ln.quantity,2) end;
   total_now:=total_now+amt;
   if ln.product_id is null then raise exception 'custom_return_requires_review';end if;
   insert into sales_returns(business_group_id,sale_id,product_id,quantity,reason,condition,refund_amount,status)
    values(p_group,v.sale_id,ln.product_id,qty,coalesce(p_payload->>'reason',''),l->>'condition',amt,'posted') returning id into ret;
   if l->>'condition'='Sellable' then perform apply_stock_delta(ln.product_id,loc,entity,qty,array['in_stock'],'in_stock',null,null,null,null);
   else
    -- The legacy positive-delta helper merges into sellable stock; quarantine instead.
    insert into inventory_units(product_id,company_entity_id,location_id,sku,quantity,status)
     values(ln.product_id,entity,loc,ln.snapshot->>'code',qty,case when l->>'condition'='Damaged' then 'damaged' else 'returned' end);
   end if;
   insert into inventory_movements(business_group_id,product_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
    values(p_group,ln.product_id,loc,'return',qty,l->>'condition','sales_return',ret,p_actor,p_actor);
   insert into sales_return_resolutions(visit_id,line_id,event_id,return_id,quantity,amount,outcome,credit_remaining)
    values(p_id,ln.id,p_event,ret,qty,amt,p_payload->>'outcome',case when p_payload->>'outcome' in ('Store credit','Exchange') then amt else 0 end);
   update sales_visit_lines set returned=returned+qty where id=ln.id;
  end loop;
  if total_now<=0 then raise exception 'select_return_items';end if;
  if p_payload->>'outcome'='Balance adjustment' then
   if total_now>v.total-v.returned-v.paid then raise exception 'return_exceeds_unpaid_balance';end if;
  else
   if total_now>v.paid then raise exception 'return_exceeds_paid_amount';end if;
   update sales_visits set paid=paid-total_now where id=p_id;
   if p_payload->>'outcome'='Refund' then insert into sales_receipts(visit_id,event_id,amount,mode) values(p_id,p_event,total_now,'Refund');end if;
  end if;
  update sales_visits set returned=returned+total_now where id=p_id;
  if not p_demo then insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
   values(p_group,entity,'return','sales_return',ret,current_date,total_now,'not_exported',jsonb_build_object('original_sale_id',v.sale_id,'resolution',p_payload->>'outcome','event',p_event));end if;
 end if;
 update sales_visits set revision=revision+1,updated_at=now(),fulfilled=not exists(select 1 from sales_visit_lines where visit_id=p_id and handed<quantity) where id=p_id returning * into v;
 return to_jsonb(v);
end $$;
revoke all on function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) to service_role;
-- Serialise same-phone customer creation; a retry never creates a second identity.
create or replace function public.sales_customer_create(p_group uuid,p_id uuid,p_name text,p_phone text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare c customers%rowtype; normal text:=right(regexp_replace(coalesce(p_phone,''),'[^0-9]','','g'),10);
begin
 perform pg_advisory_xact_lock(hashtextextended(p_group::text||':'||case when normal='' then p_id::text else normal end,0));
 if normal<>'' then
  select * into c from customers where business_group_id=p_group and right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),10)=normal order by id limit 1;
  if found then return jsonb_build_object('customer',jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone),'duplicate',c.id<>p_id);end if;
 end if;
 insert into customers(id,business_group_id,name,phone) values(p_id,p_group,p_name,p_phone) on conflict(id) do nothing;
 select * into c from customers where id=p_id and business_group_id=p_group;
 if not found then raise exception 'customer_outside_business';end if;
 return jsonb_build_object('customer',jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone),'duplicate',false);
end $$;
revoke all on function public.sales_customer_create(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.sales_customer_create(uuid,uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
