begin;
-- The previous contacts route referenced this field, but the canonical schema
-- had never added it. Existing unknown codes stay null; no code is inferred.
alter table public.external_parties add column if not exists supplier_code text;
-- Save receipts/audit only; external_parties remains the sole contact master.
create table public.more_contact_operations (
 business_id uuid not null references public.businesses(id),operation_id uuid not null,
 actor_id uuid not null,company_entity_id uuid not null references public.company_entities(id),
 party_id uuid not null,request jsonb not null,before_value jsonb,result jsonb not null,
 created_at timestamptz not null default clock_timestamp(),primary key(business_id,operation_id)
);
alter table public.more_contact_operations enable row level security;
revoke all on public.more_contact_operations from public,anon,authenticated;
grant select,insert on public.more_contact_operations to service_role;
create function public.more_contact_phone_key(p_phone text) returns text language sql immutable security invoker set search_path=public,pg_temp as $$
 with phone as(select regexp_replace(coalesce(p_phone,''),'[^0-9]','','g') digits)
 select case when length(digits)=12 and left(digits,2)='91' then right(digits,10) when length(digits)=14 and left(digits,4)='0091' then right(digits,10) else digits end from phone;
$$;
revoke all on function public.more_contact_phone_key(text) from public,anon,authenticated;
grant execute on function public.more_contact_phone_key(text) to service_role;

create function public.more_contact_candidates(p_group uuid,p_name text,p_phone text,p_gstin text)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'phone',phone,'supplier_code',supplier_code) order by name,id),'[]') from external_parties
 where business_group_id=p_group and (lower(trim(name))=lower(trim(p_name))
 or (more_contact_phone_key(p_phone)<>'' and more_contact_phone_key(phone)=more_contact_phone_key(p_phone))
 or (coalesce(p_gstin,'')<>'' and upper(coalesce(gstin,''))=upper(p_gstin)));
$$;
create function public.save_more_contact(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_operation uuid,p_id uuid,p_expected text,p_type text,p_patch jsonb,p_supplier_code text,p_reviewed jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare prior more_contact_operations%rowtype; previous external_parties%rowtype; saved external_parties%rowtype; request jsonb; candidates jsonb;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager'))
 or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
 or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'manage_people'='false')) then raise exception 'contact_scope_denied' using errcode='42501';end if;
 if p_operation is null or p_id is null or p_patch->>'name' is null or length(trim(p_patch->>'name')) not between 1 and 150 then raise exception 'contact_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_group::text||':contacts',0));
 request:=jsonb_build_object('id',p_id,'entity',p_entity,'expected',p_expected,'type',p_type,'patch',p_patch,'supplierCode',p_supplier_code,'reviewed',p_reviewed);
 select * into prior from more_contact_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if prior.actor_id<>p_actor or prior.request<>request then raise exception 'contact_operation_changed';end if;
  return prior.result;
 end if;
 select * into previous from external_parties where id=p_id and business_group_id=p_group for update;
 if found then
  if previous.party_type<>p_type or nullif(p_expected,'') is null or previous.updated_at is distinct from p_expected::timestamptz then raise exception 'contact_revision_changed';end if;
  if p_patch#>>'{metadata,gstRegistration}'='Not set' and nullif(p_patch->>'gstin','') is distinct from nullif(previous.gstin,'') then raise exception 'contact_invalid_gst';end if;
  update external_parties set name=trim(p_patch->>'name'),phone=nullif(p_patch->>'phone',''),gstin=nullif(p_patch->>'gstin',''),location=nullif(p_patch->>'location',''),notes=p_patch->>'notes',
  metadata=coalesce(metadata,'{}')||coalesce(p_patch->'metadata','{}'),updated_at=clock_timestamp() where id=p_id and business_group_id=p_group returning * into saved;
 else
  if nullif(p_expected,'') is not null then raise exception 'contact_not_found';end if;
  if p_patch#>>'{metadata,gstRegistration}'='Not set' and nullif(p_patch->>'gstin','') is not null then raise exception 'contact_invalid_gst';end if;
  candidates:=more_contact_candidates(p_group,p_patch->>'name',p_patch->>'phone',p_patch->>'gstin');
  if exists(select 1 from jsonb_array_elements(candidates) candidate where not(coalesce(p_reviewed,'[]') @> jsonb_build_array(candidate->>'id'))) then raise exception 'contact_duplicates';end if;
  insert into external_parties(id,business_group_id,party_type,name,phone,gstin,location,notes,metadata,supplier_code)
  values(p_id,p_group,p_type,trim(p_patch->>'name'),nullif(p_patch->>'phone',''),nullif(p_patch->>'gstin',''),nullif(p_patch->>'location',''),p_patch->>'notes',coalesce(p_patch->'metadata','{}'),p_supplier_code) returning * into saved;
 end if;
 insert into more_contact_operations(business_id,operation_id,actor_id,company_entity_id,party_id,request,before_value,result)
 values(p_business,p_operation,p_actor,p_entity,p_id,request,case when previous.id is null then null else to_jsonb(previous) end,to_jsonb(saved));
 return to_jsonb(saved);
end $$;
revoke all on function public.more_contact_candidates(uuid,text,text,text) from public,anon,authenticated;
revoke all on function public.save_more_contact(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb,text,jsonb) from public,anon,authenticated;
grant execute on function public.more_contact_candidates(uuid,text,text,text) to service_role;
grant execute on function public.save_more_contact(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
