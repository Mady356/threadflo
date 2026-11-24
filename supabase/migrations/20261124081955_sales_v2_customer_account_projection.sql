begin;
-- Add source-derived customer summary fields only after the unchanged account
-- reader has authorised actor, group, branch and customer. Existing raw ledger
-- rows, paging, balance/credit rules and the supplier response remain intact.
alter function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer)
  rename to party_account_before_v2_source_projection;
create function public.party_account_read(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_party uuid,p_kind text,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb; original_total numeric; outstanding_count integer; unique_id uuid; unique_reference text;
begin
 result:=party_account_before_v2_source_projection(p_business,p_group,p_entity,p_actor,p_party,p_kind,p_offset);
 if p_kind<>'customer' then return result;end if;
 select coalesce(sum(v.total),0) into original_total from sales_visits v
 where v.business_id=p_business and v.company_entity_id=p_entity and v.customer_id=p_party and v.status='confirmed';
 select count(*)::integer into outstanding_count from sales_visits v
 where v.business_id=p_business and v.company_entity_id=p_entity and v.customer_id=p_party and v.status='confirmed' and sales_v2_due(v.id)>0;
 if outstanding_count=1 then
  select v.id,nullif(v.document#>>'{document,h,issued_invoice_number}','') into unique_id,unique_reference
  from sales_visits v where v.business_id=p_business and v.company_entity_id=p_entity and v.customer_id=p_party and v.status='confirmed' and sales_v2_due(v.id)>0;
 end if;
 return result||jsonb_build_object('summary',(result->'summary')||jsonb_build_object(
  'originalInvoiced',original_total,'outstandingInvoices',outstanding_count),
  'outstandingInvoice',case when outstanding_count=1 and unique_reference is not null then jsonb_build_object('id',unique_id,'reference',unique_reference) else null end,
  'sourceProjectionVersion',1);
end $$;
revoke all on function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer),public.party_account_before_v2_source_projection(uuid,uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer),public.party_account_before_v2_source_projection(uuid,uuid,uuid,uuid,uuid,text,integer) to service_role;
notify pgrst,'reload schema';
commit;
