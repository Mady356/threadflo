begin;
-- Read-only summaries: full documents are loaded only when the purchase is opened.
create or replace function public.purchase_worklist_page(p_business uuid,p_actor uuid,p_entity uuid,p_stage text,p_offset integer,p_local_ids text[] default '{}')
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare drafts jsonb := '[]'; receipts jsonb := '[]'; removed jsonb; resolved jsonb; cleanup jsonb; more boolean;
begin
 if p_stage not in ('draft','received','posted') or p_offset<0 or p_offset>100000 or cardinality(p_local_ids)>500 then raise exception 'invalid_page'; end if;
 if p_stage='draft' then
  select coalesce(jsonb_agg(jsonb_build_object('draft_key',draft_key,'saved_at',saved_at,'item_count',jsonb_array_length(coalesce(document->'lines','[]')),
   'document',jsonb_build_object('id',document->>'id','h',jsonb_build_object('supplier_name',document->'h'->'supplier_name','bill_no',document->'h'->'bill_no','capture_run',document->'h'->'capture_run','capture_applied_run',document->'h'->'capture_applied_run'),'source',document->'source','sourceUrl',document->'sourceUrl','sourceTotal',document->'sourceTotal','lines','[]'::jsonb)) order by updated_at desc,draft_key),'[]') into drafts
  from (select d.* from voucher_drafts d where business_id=p_business and user_id=p_actor and document->>'form'='pe' and document->'h'->>'company_entity_id'=p_entity::text
   and not exists(select 1 from purchase_draft_discards x where x.business_id=p_business and x.user_id=p_actor and x.draft_id::text=d.document->>'id')
   and not exists(select 1 from purchase_invoice_receipts r where r.business_id=p_business and r.draft_id::text=d.document->>'id')
   order by updated_at desc,draft_key limit 26 offset p_offset) d;
  more:=jsonb_array_length(drafts)>25;
  if more then drafts:=drafts-25; end if;
 else
  select coalesce(jsonb_agg(jsonb_build_object('draft_id',draft_id,'purchase_id',purchase_id,'stage',stage,'received_at',received_at,'item_count',jsonb_array_length(coalesce(document->'lines','[]')),
   'document',jsonb_build_object('id',document->>'id','h',jsonb_build_object('supplier_name',document->'h'->'supplier_name','bill_no',document->'h'->'bill_no','capture_run',document->'h'->'capture_run','capture_applied_run',document->'h'->'capture_applied_run'),'source',document->'source','sourceUrl',document->'sourceUrl','sourceTotal',document->'sourceTotal','lines','[]'::jsonb)) order by received_at desc,draft_id),'[]') into receipts
  from (select * from purchase_invoice_receipts where business_id=p_business and document->'h'->>'company_entity_id'=p_entity::text and stage=p_stage order by received_at desc,draft_id limit 26 offset p_offset) r;
  more:=jsonb_array_length(receipts)>25;
  if more then receipts:=receipts-25; end if;
 end if;
 select coalesce(jsonb_agg(draft_id),'[]') into removed from purchase_draft_discards where business_id=p_business and user_id=p_actor and draft_id::text=any(p_local_ids);
 select coalesce(jsonb_agg(draft_id),'[]') into resolved from purchase_invoice_receipts where business_id=p_business and document->'h'->>'company_entity_id'=p_entity::text and draft_id::text=any(p_local_ids);
 select coalesce(jsonb_agg(jsonb_build_object('draft_id',c.draft_id,'status',c.status,'key',d.draft_key)),'[]') into cleanup from
 (select * from purchase_photo_cleanup where business_id=p_business and user_id=p_actor and status<>'completed' order by draft_id limit 50) c
 left join purchase_draft_discards d on d.business_id=c.business_id and d.user_id=c.user_id and d.draft_id=c.draft_id;
 return jsonb_build_object('drafts',drafts,'receipts',receipts,'discarded',removed,'resolved',resolved,'cleanup',cleanup,'next',case when more then p_offset+25 else null end);
end $$;
revoke all on function public.purchase_worklist_page(uuid,uuid,uuid,text,integer,text[]) from public,anon,authenticated;
grant execute on function public.purchase_worklist_page(uuid,uuid,uuid,text,integer,text[]) to service_role;
create index if not exists purchase_worklist_receipt_page_idx on purchase_invoice_receipts(business_id,(document->'h'->>'company_entity_id'),stage,received_at desc,draft_id);
create index if not exists purchase_worklist_draft_page_idx on voucher_drafts(business_id,user_id,(document->'h'->>'company_entity_id'),updated_at desc,draft_key) where document->>'form'='pe';
notify pgrst,'reload schema';
commit;
