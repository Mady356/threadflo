begin;
-- Duplicate approval is checked within the existing supplier/invoice lock.
-- No invoice number is altered and no accounting history is deleted.
create or replace function public.purchase_duplicate_approved(p_business uuid,p_group uuid,p_actor uuid,p_supplier uuid,p_invoice text,p_header jsonb)
returns boolean language plpgsql security definer set search_path=public as $$
declare actual jsonb; approved jsonb; target record;
begin
  if p_header->>'duplicate_resolution' not in ('keep_both','replace') or p_header->>'duplicate_resolution' is null then return false; end if;
  if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager')) then return false; end if;
  if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then return false; end if;
  begin approved:=(p_header->>'duplicate_purchase_ids')::jsonb; exception when others then return false; end;
  if approved is null or jsonb_typeof(approved)<>'array' then return false; end if;
  if jsonb_array_length(approved)>20 then return false; end if;
  select coalesce(jsonb_agg(id::text),'[]') into actual from purchase_entries
    where business_group_id=p_group and supplier_id=p_supplier and lower(trim(invoice_number))=lower(trim(p_invoice)) and status is distinct from 'cancelled';
  if actual='[]' or not (actual @> approved and approved @> actual) then return false; end if;
  for target in select id,company_entity_id from purchase_entries where business_group_id=p_group and id::text in (select jsonb_array_elements_text(actual)) loop
    if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=target.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then return false; end if;
    if p_header->>'duplicate_resolution'='replace' and exists(
      select 1 from purchase_line_items l where l.purchase_entry_id=target.id group by l.product_id
      having sum(l.quantity)>coalesce((select sum(r.quantity) from purchase_returns r where r.purchase_entry_id=target.id and r.product_id=l.product_id and r.status='posted'),0)
    ) then return false; end if;
  end loop;
  return true;
end $$;
revoke all on function public.purchase_duplicate_approved(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.purchase_duplicate_approved(uuid,uuid,uuid,uuid,text,jsonb) to service_role;

-- Preserve all existing lifecycle checks, idempotency and financial calculations.
do $$
declare definition text; original text := 'then raise exception ''duplicate_supplier_invoice''; end if;';
begin
  select pg_get_functiondef('public.transition_purchase_invoice(uuid,uuid,uuid,uuid,text,jsonb,jsonb,boolean)'::regprocedure) into definition;
  if position(original in definition)=0 then raise exception 'Unexpected purchase lifecycle definition; review duplicate guard'; end if;
  definition:=replace(definition,original,'and not public.purchase_duplicate_approved(p_business_id,p_group_id,p_actor,supplier,header->>''bill_no'',header) then raise exception ''duplicate_supplier_invoice''; end if;');
  execute definition;
end $$;
notify pgrst,'reload schema';
commit;
