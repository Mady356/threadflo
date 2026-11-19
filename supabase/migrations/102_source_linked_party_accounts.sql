begin;
-- Read-only operational accounts, independent of Bridge pairing. Current source
-- records remain authoritative; no opening balance or settlement is invented.
create index if not exists purchase_entries_supplier_account on public.purchase_entries(business_group_id,company_entity_id,supplier_id,created_at desc,id) where status='confirmed';
create index if not exists purchase_returns_account on public.purchase_returns(purchase_entry_id,created_at desc,id) where status='posted';
create index if not exists sales_return_resolutions_event on public.sales_return_resolutions(visit_id,event_id);
create function public.party_account_read(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_party uuid,p_kind text,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare actor_role text; contact jsonb; summary jsonb; entries jsonb;
begin
 select role into actor_role from user_profiles where business_id=p_business and user_id=p_actor;
 if actor_role is null or p_kind is null or p_kind not in ('customer','supplier') or p_offset is null or p_offset<0 then raise exception 'invalid_account_request';end if;
 if actor_role not in ('owner','admin','manager',case when p_kind='customer' then 'sales' else 'purchase' end)
 or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
 or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>(case when p_kind='customer' then 'sales_entry' else 'purchase_entry' end)='false'))
 or (actor_role not in ('owner','admin','manager') and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')) then raise exception 'account_scope_denied' using errcode='42501';end if;
 if p_kind='customer' then
  select customer_master_contact(c) into contact from customers c where id=p_party and business_group_id=p_group;
  if contact is null then raise exception 'account_not_found' using errcode='P0002';end if;
  with visits as (select * from sales_visits where business_id=p_business and company_entity_id=p_entity and customer_id=p_party and status='confirmed'),
  resolutions as (select r.* from sales_return_resolutions r join visits v on v.id=r.visit_id),
  refunds as (select r.* from sales_receipts r join visits v on v.id=r.visit_id where r.mode='Refund' and r.status='staff_recorded'),
  refund_due as (select r.event_id,greatest(0,sum(r.amount)-coalesce((select sum(f.amount) from refunds f where f.event_id=r.event_id),0)) due from resolutions r where r.outcome='Refund' group by r.event_id)
  select jsonb_build_object('balanceDue',(select coalesce(sum(greatest(0,total-returned-paid)),0) from visits),
   'spendableCredit',(select coalesce(sum(credit_remaining),0) from resolutions),
   'returnCredit',(select coalesce(sum(amount),0) from resolutions),
   'refundRecorded',(select coalesce(sum(amount),0) from refunds),'refundDue',(select coalesce(sum(due),0) from refund_due),
   'invoices',(select count(*) from visits),
   'legacyInvoices',(select count(*) from sale_entries where business_group_id=p_group and company_entity_id=p_entity and customer_id=p_party and sales_visit_id is null and status in ('confirmed','returned'))) into summary;
  with visits as (select * from sales_visits where business_id=p_business and company_entity_id=p_entity and customer_id=p_party and status='confirmed'),
  ledger as (
   select 'invoice:'||v.id key,'invoice' kind,v.id source_id,v.id invoice_id,coalesce(nullif(v.document#>>'{document,h,issued_invoice_number}',''),'Sales invoice') reference,
    coalesce(nullif(v.document#>>'{document,h,date}',''),v.created_at::date::text) date,v.created_at recorded_at,v.total amount,'' mode,
    greatest(0,v.total-v.returned-v.paid) balance,0::numeric credit_remaining,nullif(v.document#>>'{document,h,due_date}','') due_date,'Issued' status from visits v
   union all
   select 'receipt:'||r.id,case when r.mode='Refund' then 'refund' when r.mode='Return credit' then 'credit_applied' else 'receipt' end,r.id,v.id,
    coalesce(nullif(v.document#>>'{document,h,issued_invoice_number}',''),'Sales invoice'),coalesce(nullif(e.payload->>'accountingDate',''),r.created_at::date::text),r.created_at,r.amount,
    case when r.mode='Refund' then coalesce(nullif(e.payload->>'refundMethod',''),'Refund') else r.mode end,null,null,null,r.status
    from sales_receipts r join visits v on v.id=r.visit_id left join sales_visit_events e on e.id=r.event_id and e.visit_id=v.id
   union all
   select 'return:'||r.id,'return',coalesce(r.return_id,r.id),v.id,coalesce(nullif(v.document#>>'{document,h,issued_invoice_number}',''),'Sales invoice'),
    coalesce(nullif(e.payload->>'accountingDate',''),r.created_at::date::text),r.created_at,r.amount,r.outcome,null,r.credit_remaining,null,
    case when r.outcome='Refund' then 'Refund resolution' when r.outcome in ('Store credit','Exchange') then 'Customer credit' else 'Invoice balance reduced' end
    from sales_return_resolutions r join visits v on v.id=r.visit_id left join sales_visit_events e on e.id=r.event_id and e.visit_id=v.id
   union all
   select 'legacy:'||s.id,'legacy_invoice',s.id,s.id,coalesce(nullif(s.invoice_number,''),'Earlier sales invoice'),s.sale_date::text,s.created_at,s.total,'',null,null,null,'Balance needs reconciliation'
    from sale_entries s where s.business_group_id=p_group and s.company_entity_id=p_entity and s.customer_id=p_party and s.sales_visit_id is null and s.status in ('confirmed','returned')
  ) select coalesce(jsonb_agg(to_jsonb(row)),'[]') into entries from(select * from ledger order by date desc,recorded_at desc,key limit 31 offset p_offset) row;
 else
  select jsonb_build_object('id',id,'name',name,'phone',coalesce(phone,''),'code',coalesce(supplier_code,''),'type','Supplier') into contact from external_parties where id=p_party and business_group_id=p_group and party_type in ('supplier','manufacturer');
  if contact is null then raise exception 'account_not_found' using errcode='P0002';end if;
  with purchases as (select p.*,coalesce((select sum(amount) from purchase_payments x where x.purchase_id=p.id and x.business_id=p_business and x.company_entity_id=p_entity and x.supplier_id=p_party),0) paid,
    coalesce((select sum(total_amount) from purchase_returns r where r.purchase_entry_id=p.id and r.status='posted'),0) credited
    from purchase_entries p where business_group_id=p_group and company_entity_id=p_entity and supplier_id=p_party and status='confirmed')
  select jsonb_build_object('balanceDue',coalesce(sum(greatest(0,total-paid-credited)),0),'supplierCredit',coalesce(sum(greatest(0,paid+credited-total)),0),
    'purchases',coalesce(sum(total),0),'payments',coalesce(sum(paid),0),'returnCredit',coalesce(sum(credited),0),'creditsApplied',coalesce(sum(least(credited,greatest(0,total-paid))),0),'invoices',count(*)) into summary from purchases;
  with purchases as (select * from purchase_entries where business_group_id=p_group and company_entity_id=p_entity and supplier_id=p_party and status='confirmed'),
  ledger as (
   select 'purchase:'||p.id key,'purchase' kind,p.id source_id,p.id invoice_id,coalesce(nullif(p.invoice_number,''),'Purchase invoice') reference,
    coalesce(p.invoice_date::text,p.created_at::date::text) date,p.created_at recorded_at,p.total amount,'' mode,
    greatest(0,p.total-coalesce((select sum(amount) from purchase_payments x where x.purchase_id=p.id and x.business_id=p_business and x.company_entity_id=p_entity and x.supplier_id=p_party),0)-coalesce((select sum(total_amount) from purchase_returns r where r.purchase_entry_id=p.id and r.status='posted'),0)) balance,
    nullif(p.raw_ocr_payload#>>'{voucher_document,h,due_date}','') due_date,'Recorded' status from purchases p
   union all
   select 'payment:'||x.id,'supplier_payment',x.id,p.id,coalesce(nullif(p.invoice_number,''),'Purchase invoice'),x.accounting_date::text,x.created_at,x.amount,x.mode,null,null,'Staff recorded'
    from purchase_payments x join purchases p on p.id=x.purchase_id where x.business_id=p_business and x.company_entity_id=p_entity and x.supplier_id=p_party
   union all
   select 'return:'||r.id,'purchase_return',r.id,p.id,coalesce(nullif(p.invoice_number,''),'Purchase invoice'),coalesce(r.accounting_date::text,r.created_at::date::text),r.created_at,r.total_amount,'Supplier adjustment',null,null,'Posted'
    from purchase_returns r join purchases p on p.id=r.purchase_entry_id where r.status='posted'
  ) select coalesce(jsonb_agg(to_jsonb(row)),'[]') into entries from(select * from ledger order by date desc,recorded_at desc,key limit 31 offset p_offset) row;
 end if;
 return jsonb_build_object('contact',contact,'summary',summary,'entries',entries,'offset',p_offset,'source','operational_records');
end $$;
revoke all on function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) to service_role;
notify pgrst,'reload schema';
commit;
