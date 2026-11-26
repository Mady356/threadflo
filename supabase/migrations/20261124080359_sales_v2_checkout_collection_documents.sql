begin;
-- Prospective checkout receipts use the same RC series and immutable document
-- table as later collections. No historical event is replayed or numbered.
-- Prior advances/customer credit are allocations, never newly received money.
create function public.sales_capture_checkout_collection(p_business uuid,p_group uuid,p_actor uuid,p_visit uuid,p_event uuid,p_payload jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare source public.sales_visits;event public.sales_visit_events;methods jsonb;received numeric;expected numeric;
 actual_total numeric;after_due numeric;entry_date date;fy integer;serial integer;reference_now text;location_name text;
begin
 select * into source from public.sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and status='confirmed' for update;
 if not found then raise exception 'checkout_receipt_source_mismatch';end if;
 perform public.customer_master_scope(p_business,p_group,source.company_entity_id,p_actor);
 if not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','sales')) then raise exception 'sales_scope_denied' using errcode='42501';end if;
 select * into event from public.sales_visit_events where id=p_event and visit_id=p_visit and business_id=p_business and actor_id=p_actor and kind='confirm';
 -- Only the just-committed command may mint its source document. Replay has
 -- already returned through the original command's request-hash fence.
 if not found or event.created_at is distinct from transaction_timestamp() then raise exception 'checkout_receipt_source_mismatch';end if;
 select coalesce(sum(r.amount),0) into received from public.sales_receipts r where r.visit_id=p_visit and r.event_id=p_event and r.mode in ('Cash','UPI','Card','Bank transfer');
 if received=0 then return;end if;
 if exists(select 1 from public.sales_collection_documents where event_id=p_event) then raise exception 'checkout_receipt_already_captured';end if;
 select coalesce(sum((p->>'amount')::numeric),0) into expected from jsonb_array_elements(coalesce(p_payload->'payments','[]')) p;
 if received<>expected or exists(select 1 from jsonb_array_elements(p_payload->'payments') p where
  p->>'mode' not in ('Cash','UPI','Card','Bank transfer') or (p->>'amount')::numeric<=0 or (p->>'amount')::numeric<>round((p->>'amount')::numeric,2)
  or length(coalesce(p->>'reference',''))>200 or (p ? 'reference' and jsonb_typeof(p->'reference')<>'string')) then raise exception 'checkout_receipt_amount_mismatch';end if;
 if exists(
  select 1 from (select mode,sum(amount) amount from public.sales_receipts where visit_id=p_visit and event_id=p_event and mode in ('Cash','UPI','Card','Bank transfer') group by mode) r
  full join (select p->>'mode' mode,sum((p->>'amount')::numeric) amount from jsonb_array_elements(p_payload->'payments') p group by p->>'mode') p using(mode)
  where r.amount is distinct from p.amount
 ) then raise exception 'checkout_receipt_method_mismatch';end if;
 -- Group only actual methods; preserve every supplied reference without
 -- claiming which duplicate receipt row owns an ambiguous reference.
 select jsonb_agg(jsonb_build_object('mode',mode,'amount',amount,'reference',coalesce(refs,'')) order by mode) into methods from (
  select p->>'mode' mode,sum((p->>'amount')::numeric) amount,
   string_agg(distinct nullif(p->>'reference',''),'; ' order by nullif(p->>'reference','')) refs
  from jsonb_array_elements(p_payload->'payments') p group by p->>'mode'
 ) rows;
 after_due:=public.sales_v2_due(p_visit);
 select coalesce(sum(amount),0) into actual_total from public.sales_receipts where visit_id=p_visit and mode in ('Cash','UPI','Card','Bank transfer');
 entry_date:=(source.document#>>'{document,h,date}')::date;
 if entry_date is null or after_due<0 then raise exception 'checkout_receipt_source_mismatch';end if;
 select to_jsonb(l)->>'name' into location_name from public.inventory_locations l where l.id=source.location_id and l.company_entity_id=source.company_entity_id;
 if not found then raise exception 'checkout_receipt_location_mismatch';end if;
 fy:=extract(year from entry_date)::integer-case when extract(month from entry_date)<4 then 1 else 0 end;
 insert into public.sales_v2_document_sequences values(p_business,source.company_entity_id,'RC',fy,1)
 on conflict(business_id,company_entity_id,kind,fiscal_year) do update set last_number=public.sales_v2_document_sequences.last_number+1 returning last_number into serial;
 reference_now:='RC/'||to_char(make_date(fy,4,1),'YY')||to_char(make_date(fy+1,3,31),'YY')||'/'||lpad(serial::text,6,'0');
 insert into public.sales_collection_documents(event_id,business_id,business_group_id,company_entity_id,visit_id,reference,accounting_date,amount,due_before,due_after,actual_received_total,snapshot,created_by)
 values(p_event,p_business,p_group,source.company_entity_id,p_visit,reference_now,entry_date,received,after_due+received,after_due,actual_total,
  jsonb_build_object('invoice',source.document#>>'{document,h,issued_invoice_number}','customer',source.document#>>'{document,h,customer_name}',
   'customerPhone',source.document#>>'{document,h,mobile}',
   'issuer',(select coalesce(to_jsonb(e)->>'legal_name',to_jsonb(e)->>'name','') from public.company_entities e where e.id=source.company_entity_id),
   'recordedBy',(select coalesce(to_jsonb(u)->>'name',to_jsonb(u)->>'full_name','') from public.user_profiles u where u.business_id=p_business and u.user_id=p_actor),
   'locationId',source.location_id,'location',coalesce(location_name,''),'methods',methods,'verification','staff_recorded','origin','invoice_issue'),p_actor);
end $$;
revoke all on function public.sales_capture_checkout_collection(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_visit_before_v2_fulfilment(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:=' return result;';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'checkout_receipt_capture_anchor_missing';end if;
 execute replace(definition,anchor,E' if p_action=''confirm'' then perform public.sales_capture_checkout_collection(p_business,p_group,p_actor,p_id,p_event,p_payload);end if;\n'||anchor);
end $$;
notify pgrst,'reload schema';
commit;
