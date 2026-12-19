begin;
-- Purchase-only atomic supplier creation. Historical supplier/manufacturer rows
-- are inspected, never merged or rewritten. No global uniqueness rule is added.
create function public.purchase_create_supplier(
 p_business uuid,p_group uuid,p_actor uuid,p_id uuid,
 p_name text,p_phone text,p_address text,p_gstin text,p_unregistered boolean
) returns jsonb language plpgsql volatile security invoker set search_path=public as $$
declare
 saved public.external_parties%rowtype;
 supplier_name text:=btrim(coalesce(p_name,''));
 supplier_phone text:=btrim(coalesce(p_phone,''));
 supplier_address text:=btrim(coalesce(p_address,''));
 supplier_gstin text:=upper(btrim(coalesce(p_gstin,'')));
 normalized_name text;
 lock_key text;
begin
 if not exists(select 1 from public.user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','purchase'))
  or not exists(select 1 from public.business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
 then raise exception 'not_authorised' using errcode='42501';end if;
 if p_id is null or supplier_name='' or char_length(supplier_name)>160 or char_length(supplier_phone)>40 or char_length(supplier_address)>1000
  or p_unregistered is null or (p_unregistered and supplier_gstin<>'')
  or (supplier_gstin<>'' and supplier_gstin!~'^[0-9]{2}[A-Z0-9]{13}$')
 then raise exception 'invalid_supplier' using errcode='22023';end if;
 normalized_name:=lower(supplier_name);
 -- The request UUID is global, as is external_parties.id. Serialize replay
 -- before duplicate checks so a genuine replay still works amid historical
 -- ambiguity. A UUID in another group cannot disclose or adopt that supplier.
 perform pg_advisory_xact_lock(hashtextextended('purchase_supplier_request:'||p_id::text,0));
 select * into saved from public.external_parties where id=p_id for update;
 if found then
  if saved.business_group_id is distinct from p_group or coalesce(saved.party_type,'') not in ('supplier','manufacturer')
   or coalesce(saved.metadata->>'purchase_created_unregistered','false') <> p_unregistered::text
   or saved.name is distinct from supplier_name or coalesce(saved.phone,'')<>supplier_phone
   or coalesce(saved.location,'')<>supplier_address or coalesce(saved.gstin,'')<>supplier_gstin
  then raise exception 'supplier_request_conflict' using errcode='P0001';end if;
  return jsonb_build_object('id',saved.id,'name',saved.name,'gstin',saved.gstin,'phone',saved.phone,'location',saved.location);
 end if;
 -- Every Purchase creator acquires the same normalized identity keys in the
 -- same order. Transaction locks cover the duplicate lookup and INSERT.
 for lock_key in
  select key from unnest(array[
   'purchase_supplier_name:'||p_group::text||':'||normalized_name,
   case when supplier_gstin<>'' then 'purchase_supplier_gstin:'||p_group::text||':'||supplier_gstin end
  ]) as identity_keys(key) where key is not null order by key
 loop
  perform pg_advisory_xact_lock(hashtextextended(lock_key,0));
 end loop;
 if exists(select 1 from public.external_parties
  where business_group_id=p_group and party_type in ('supplier','manufacturer')
   and (lower(btrim(name))=normalized_name or (supplier_gstin<>'' and upper(btrim(coalesce(gstin,'')))=supplier_gstin)))
 then raise exception 'supplier_duplicate' using errcode='P0001';end if;
 insert into public.external_parties(id,business_group_id,name,party_type,phone,gstin,location,metadata,notes)
 values(p_id,p_group,supplier_name,'supplier',supplier_phone,supplier_gstin,supplier_address,
  jsonb_build_object('invoice_master_kind','supplier') ||
  case when p_unregistered then jsonb_build_object('purchase_created_unregistered',true,'gstRegistration','Unregistered') else '{}'::jsonb end,
  'Created explicitly from purchase invoice review')
 returning * into saved;
 return jsonb_build_object('id',saved.id,'name',saved.name,'gstin',saved.gstin,'phone',saved.phone,'location',saved.location);
end $$;
revoke all on function public.purchase_create_supplier(uuid,uuid,uuid,uuid,text,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.purchase_create_supplier(uuid,uuid,uuid,uuid,text,text,text,text,boolean) to service_role;

-- Older clients leave registration unspecified. Keep their RPC and replay contract.
create or replace function public.purchase_create_supplier(
 p_business uuid,p_group uuid,p_actor uuid,p_id uuid,
 p_name text,p_phone text,p_address text,p_gstin text
) returns jsonb language sql volatile security invoker set search_path=public as $$
 select public.purchase_create_supplier(p_business,p_group,p_actor,p_id,p_name,p_phone,p_address,p_gstin,false);
$$;
notify pgrst,'reload schema';
commit;
