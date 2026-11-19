begin;
-- Sales and More use customers. Never merge unrelated legacy external-party IDs
-- by name/phone, or rewrite the snapshots of already issued documents.
create function public.customer_master_contact(p_customer public.customers)
returns jsonb language sql stable security invoker set search_path=public as $$
 select jsonb_build_object('id',p_customer.id,'name',coalesce(p_customer.name,''),'phone',coalesce(p_customer.phone,''),
 'type',coalesce(p_customer.metadata->>'customerType','Retail'),'contactNote',coalesce(p_customer.metadata->>'contactNote',''),
 'address',coalesce(p_customer.metadata->>'address',p_customer.location,''),'gstin',coalesce(p_customer.metadata->>'gstin',''),
 'state',coalesce(p_customer.metadata->>'stateCode',''),'code',coalesce(p_customer.metadata->>'businessCode',''),'revision',p_customer.profile_revision);
$$;
create function public.customer_master_scope(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid)
returns void language plpgsql security invoker set search_path=public as $$
declare actor_role text;
begin
 select role into actor_role from user_profiles where business_id=p_business and user_id=p_actor;
 if actor_role is null or actor_role not in ('owner','admin','manager','sales')
 or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
 or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'sales_entry'='false'))
 or (actor_role='sales' and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true'))
 then raise exception 'customer_scope_denied' using errcode='42501';end if;
end $$;
create index if not exists customers_directory_name on public.customers(business_group_id,lower(name),id);
create function public.customer_master_directory(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_search text,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare rows jsonb; pattern text;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_offset is null or p_offset<0 or length(coalesce(p_search,''))>150 then raise exception 'invalid_customer_search';end if;
 pattern:='%'||replace(replace(replace(lower(coalesce(p_search,'')),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
 select coalesce(jsonb_agg(customer_master_contact(c)),'[]') into rows from
 (select * from customers where business_group_id=p_group and (lower(name) like pattern or phone like pattern or lower(metadata->>'businessCode') like pattern)
 order by lower(name),id limit 31 offset p_offset) c;
 return jsonb_build_object('customers',rows,'offset',p_offset);
end $$;
create function public.customer_master_create(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_customer uuid,p_doc jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare c customers; prior operational_idempotency_keys; request text; result jsonb; normal text:=coalesce(p_doc->>'phone','');
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_customer is null or jsonb_typeof(p_doc) is distinct from 'object' then raise exception 'invalid_customer_details';end if;
 request:=jsonb_build_object('actor',p_actor,'entity',p_entity,'customer',p_customer,'doc',p_doc)::text;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_customer::text,101));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='customer_create' and idempotency_key=p_customer::text;
 if found then if prior.request_hash is distinct from request then raise exception 'operation_payload_changed' using errcode='40001';end if;return prior.response_snapshot;end if;
 if length(trim(coalesce(p_doc->>'name',''))) not between 1 and 150 or (normal<>'' and normal!~'^[6-9][0-9]{9}$')
 or coalesce(p_doc->>'type','Retail') not in ('Retail','Wholesale') or length(coalesce(p_doc->>'contactNote',''))>500
 or length(coalesce(p_doc->>'address',''))>1000 or length(coalesce(p_doc->>'gstin',''))>15
 or (coalesce(p_doc->>'state','')<>'' and p_doc->>'state'!~'^[0-9]{2}$') then raise exception 'invalid_customer_details';end if;
 -- Same phone lock as the established Sales create command; never coalesce blank phones.
 perform pg_advisory_xact_lock(hashtextextended(p_group::text||':'||case when normal='' then p_customer::text else normal end,0));
 if normal<>'' and exists(select 1 from customers where business_group_id=p_group and right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),10)=normal) then raise exception 'customer_phone_in_use' using errcode='23505';end if;
 if exists(select 1 from customers where id=p_customer) then raise exception 'customer_identity_in_use' using errcode='40001';end if;
 insert into customers(id,business_group_id,name,phone,location,metadata)
 values(p_customer,p_group,trim(p_doc->>'name'),normal,coalesce(p_doc->>'address',''),jsonb_build_object('customerType',coalesce(p_doc->>'type','Retail'),'contactNote',coalesce(p_doc->>'contactNote',''),'address',coalesce(p_doc->>'address',''),'gstin',coalesce(p_doc->>'gstin',''),'stateCode',coalesce(p_doc->>'state',''))) returning * into c;
 result:=jsonb_build_object('customer',customer_master_contact(c));
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'customer_create',p_customer::text,request,'committed',result);
 return result;
end $$;
-- Retain the established profile/note operation hash and replay behavior. Optional
-- fields omitted by an older client are preserved rather than cleared.
create or replace function public.customer_profile_command(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_customer uuid,p_action text,p_operation uuid,p_revision integer,p_doc jsonb,p_offset integer)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare c customers; request text; prior operational_idempotency_keys; result jsonb; history jsonb; notes jsonb; orders jsonb; normal text;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_action is null or p_action not in ('read','edit','note') or p_offset is null or p_offset<0 then raise exception 'invalid_customer_action';end if;
 if p_action<>'read' then
  if p_operation is null then raise exception 'operation_required';end if;
  request:=jsonb_build_object('actor',p_actor,'entity',p_entity,'customer',p_customer,'action',p_action,'revision',p_revision,'doc',p_doc)::text;
  perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,96));
  select * into prior from operational_idempotency_keys where business_id=p_business and operation='customer_profile' and idempotency_key=p_operation::text;
  if found then if prior.request_hash is distinct from request then raise exception 'operation_payload_changed' using errcode='40001';end if;return prior.response_snapshot;end if;
 end if;
 -- Acquire phone before row, matching create and serializing normalized-phone edits.
 if p_action='edit' then
  normal:=coalesce(p_doc->>'phone','');
  perform pg_advisory_xact_lock(hashtextextended(p_group::text||':'||case when normal='' then p_customer::text else normal end,0));
 end if;
 if p_action='read' then select * into c from customers where id=p_customer and business_group_id=p_group;
 else select * into c from customers where id=p_customer and business_group_id=p_group for update;end if;
 if not found then raise exception 'customer_unavailable' using errcode='P0002';end if;
 if p_action='edit' then
  if p_revision is null or c.profile_revision<>p_revision then raise exception 'customer_changed' using errcode='40001';end if;
  if length(trim(coalesce(p_doc->>'name',''))) not between 1 and 150 or (normal<>'' and normal!~'^[6-9][0-9]{9}$') or coalesce(p_doc->>'type','') not in ('Retail','Wholesale')
  or length(coalesce(p_doc->>'contactNote',''))>500 or length(coalesce(p_doc->>'address',''))>1000 or length(coalesce(p_doc->>'gstin',''))>15 or (coalesce(p_doc->>'state','')<>'' and p_doc->>'state'!~'^[0-9]{2}$') then raise exception 'invalid_customer_details';end if;
  if normal<>'' and exists(select 1 from customers where business_group_id=p_group and id<>p_customer and right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),10)=normal) then raise exception 'customer_phone_in_use' using errcode='23505';end if;
  update customers set name=trim(p_doc->>'name'),phone=normal,
   location=case when p_doc?'address' then p_doc->>'address' else location end,
   metadata=coalesce(metadata,'{}')||jsonb_build_object('customerType',p_doc->>'type','contactNote',p_doc->>'contactNote')
    ||case when p_doc?'address' then jsonb_build_object('address',p_doc->>'address') else '{}' end
    ||case when p_doc?'gstin' then jsonb_build_object('gstin',p_doc->>'gstin') else '{}' end
    ||case when p_doc?'state' then jsonb_build_object('stateCode',p_doc->>'state') else '{}' end,
   profile_revision=profile_revision+1 where id=p_customer returning * into c;
 elsif p_action='note' then
  if length(trim(coalesce(p_doc->>'note',''))) not between 1 and 2000 then raise exception 'invalid_customer_note';end if;
  insert into customer_profile_notes(id,business_group_id,company_entity_id,customer_id,note,created_by) values(p_operation,p_group,p_entity,p_customer,trim(p_doc->>'note'),p_actor);
 end if;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into history from(select id,document#>>'{document,h,issued_invoice_number}' reference,document#>>'{document,h,date}' date,total,paid,returned,fulfilled,document#>'{document,lines}' items from sales_visits where business_id=p_business and company_entity_id=p_entity and customer_id=p_customer and status='confirmed' order by updated_at desc,id limit 26 offset p_offset) row;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into notes from(select id,note,created_at from customer_profile_notes where business_group_id=p_group and company_entity_id=p_entity and customer_id=p_customer order by created_at desc,id limit 26 offset p_offset) row;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into orders from(select id,reference,status,revision,document->'lines' items from sales_orders where business_id=p_business and company_entity_id=p_entity and document#>>'{customer,id}'=p_customer::text order by updated_at desc,id limit 26 offset p_offset) row;
 result:=jsonb_build_object('customer',customer_master_contact(c),'purchases',history,'notes',notes,'orders',orders,'offset',p_offset);
 if p_action<>'read' then insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'customer_profile',p_operation::text,request,'committed',result);end if;
 return result;
end $$;
revoke all on function public.customer_master_contact(public.customers),public.customer_master_scope(uuid,uuid,uuid,uuid),public.customer_master_directory(uuid,uuid,uuid,uuid,text,integer),public.customer_master_create(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.customer_master_contact(public.customers),public.customer_master_scope(uuid,uuid,uuid,uuid),public.customer_master_directory(uuid,uuid,uuid,uuid,text,integer),public.customer_master_create(uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
