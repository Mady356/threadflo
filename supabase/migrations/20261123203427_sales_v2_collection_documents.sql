begin;
-- One immutable collection document per committed payment event. Historical
-- receipts are deliberately not renumbered or replayed. RC uses the existing
-- entity/FY Sales V2 sequence; it is not a tax-invoice sequence.
create table public.sales_collection_documents (
 event_id uuid primary key references public.sales_visit_events(id),
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 visit_id uuid not null references public.sales_visits(id),
 reference text not null,
 accounting_date date not null,
 amount numeric(14,2) not null check(amount>0),
 due_before numeric(14,2) not null check(due_before>=0),
 due_after numeric(14,2) not null check(due_after>=0),
 actual_received_total numeric(14,2) not null check(actual_received_total>=amount),
 snapshot jsonb not null,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 unique(business_id,company_entity_id,reference),
 check(due_before-due_after=amount)
);
create index sales_collection_documents_visit on public.sales_collection_documents(visit_id,created_at,event_id);
alter table public.sales_collection_documents enable row level security;
revoke all on public.sales_collection_documents from public,anon,authenticated,service_role;
grant select on public.sales_collection_documents to service_role;
create function public.sales_collection_reject_mutation() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'collection_document_is_immutable';end $$;
revoke all on function public.sales_collection_reject_mutation() from public,anon,authenticated;
create trigger sales_collection_documents_immutable before update or delete on public.sales_collection_documents
 for each row execute function public.sales_collection_reject_mutation();

-- Preserve the inspected prior command chain (custody, fulfilment, finance,
-- original receipts/accounting). No regex rewrite of a deployed body.
alter function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) rename to sales_visit_before_v2_collections;
create function public.sales_visit_command(p_business uuid,p_group uuid,p_actor uuid,p_id uuid,p_revision integer,p_event uuid,p_action text,p_document jsonb,p_payload jsonb,p_financial jsonb,p_demo boolean)
-- The command boundary owns the write and calls the private, revoked legacy
-- command chain as owner. It is service-only, with explicit actor/entity/role
-- checks; this is not a browser-executable RLS bypass or a public helper.
returns jsonb language plpgsql security definer set search_path='' as $$
declare source public.sales_visits;result jsonb;before_due numeric;after_due numeric;received numeric;actual_total numeric;
 entry_date date;fy integer;serial integer;receipt_reference text;methods jsonb;location_name text;actor_role text;
begin
 if p_action<>'payment' then return public.sales_visit_before_v2_collections(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);end if;
 -- Same lock order as the existing finance command. Replay is delegated before
 -- mutable balance/date checks, retaining its actor + request-hash validation.
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,34));
 if exists(select 1 from public.sales_visit_events where id=p_event) then
  return public.sales_visit_before_v2_collections(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into source from public.sales_visits where id=p_id and business_id=p_business for update;
 if not found or source.business_group_id<>p_group then raise exception 'sale_not_found';end if;
 perform public.customer_master_scope(p_business,p_group,source.company_entity_id,p_actor);
 select role into actor_role from public.user_profiles where business_id=p_business and user_id=p_actor;
 if actor_role is null or actor_role not in ('owner','admin','manager','sales') then raise exception 'sales_scope_denied';end if;
 entry_date:=coalesce(nullif(p_payload->>'accountingDate','')::date,(now() at time zone 'Asia/Kolkata')::date);
 if entry_date<(source.document#>>'{document,h,date}')::date or entry_date>(now() at time zone 'Asia/Kolkata')::date then raise exception 'invalid_receipt_date';end if;
 if entry_date<(now() at time zone 'Asia/Kolkata')::date and actor_role not in ('owner','admin') then raise exception 'backdated_receipt_requires_owner';end if;
 if exists(select 1 from jsonb_array_elements(coalesce(p_payload->'payments','[]')) p where
  length(coalesce(p->>'reference',''))>200 or (p ? 'reference' and jsonb_typeof(p->'reference')<>'string')) then raise exception 'invalid_payment_reference';end if;
 if jsonb_array_length(coalesce(p_payload->'payments','[]')) not between 1 and 4 or
  (select count(distinct p->>'mode') from jsonb_array_elements(p_payload->'payments') p)<>jsonb_array_length(p_payload->'payments') then raise exception 'invalid_split_payment';end if;
 before_due:=public.sales_v2_due(p_id);
 result:=public.sales_visit_before_v2_collections(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);
 select coalesce(sum(amount),0),jsonb_agg(jsonb_build_object('mode',r.mode,'amount',r.amount,
  'reference',coalesce((select p->>'reference' from jsonb_array_elements(p_payload->'payments') with ordinality x(p,n)
    where p->>'mode'=r.mode and (p->>'amount')::numeric=r.amount order by n limit 1),'')) order by r.created_at,r.id)
 into received,methods from public.sales_receipts r where r.visit_id=p_id and r.event_id=p_event and r.mode in ('Cash','UPI','Card','Bank transfer');
 after_due:=public.sales_v2_due(p_id);
 if received<=0 or before_due-after_due<>received then raise exception 'collection_balance_mismatch';end if;
 select coalesce(sum(amount),0) into actual_total from public.sales_receipts where visit_id=p_id and mode in ('Cash','UPI','Card','Bank transfer');
 select to_jsonb(l)->>'name' into location_name from public.inventory_locations l where l.id=source.location_id and l.company_entity_id=source.company_entity_id;
 fy:=extract(year from entry_date)::integer-case when extract(month from entry_date)<4 then 1 else 0 end;
 insert into public.sales_v2_document_sequences values(p_business,source.company_entity_id,'RC',fy,1)
 on conflict(business_id,company_entity_id,kind,fiscal_year) do update set last_number=public.sales_v2_document_sequences.last_number+1 returning last_number into serial;
 receipt_reference:='RC/'||to_char(make_date(fy,4,1),'YY')||to_char(make_date(fy+1,3,31),'YY')||'/'||lpad(serial::text,6,'0');
 insert into public.sales_collection_documents(event_id,business_id,business_group_id,company_entity_id,visit_id,reference,accounting_date,amount,due_before,due_after,actual_received_total,snapshot,created_by)
 values(p_event,p_business,p_group,source.company_entity_id,p_id,receipt_reference,entry_date,received,before_due,after_due,actual_total,
  jsonb_build_object('invoice',source.document#>>'{document,h,issued_invoice_number}','customer',source.document#>>'{document,h,customer_name}',
   'customerPhone',source.document#>>'{document,h,mobile}',
   'issuer',(select coalesce(to_jsonb(e)->>'legal_name',to_jsonb(e)->>'name','') from public.company_entities e where e.id=source.company_entity_id),
   'recordedBy',(select coalesce(to_jsonb(u)->>'name',to_jsonb(u)->>'full_name','') from public.user_profiles u where u.business_id=p_business and u.user_id=p_actor),
   'locationId',source.location_id,'location',coalesce(location_name,''),'methods',methods,'verification','staff_recorded'),p_actor);
 return result;
end $$;
revoke all on function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) to service_role;
revoke all on function public.sales_visit_before_v2_collections(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated,service_role;
commit;
