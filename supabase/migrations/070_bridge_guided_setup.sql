begin;

-- Reuse only a previously approved source identity whose evidence is unchanged.
-- Names, fuzzy similarity and tax identifiers alone never authorize a merge.
create or replace function bridge_reuse_identity_links(p_business uuid,p_connection uuid,p_actor uuid,p_scope text)
returns void language plpgsql security definer set search_path=public as $$
declare c erp_connections%rowtype; r bridge_source_records%rowtype; prior bridge_source_records%rowtype;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'identity_review_not_authorised';end if;
 select * into c from erp_connections where id=p_connection and business_id=p_business for update;
 if not found or c.disconnected_at is not null or bridge_connection_scope(c)<>p_scope::jsonb or nullif(c.config->>'companyGuid','') is null then raise exception 'source_scope_changed';end if;
 for r in select * from bridge_current_source_records where connection_id=c.id and business_id=p_business and connection_scope=p_scope and decision='pending' loop
  select * into prior from bridge_source_records where connection_id=c.id and connection_scope=p_scope and kind=r.kind and source_id=r.source_id and decision='linked'
   and (evidence-'sourceVersion')=(r.evidence-'sourceVersion') order by reviewed_at desc limit 1;
  if found and (
    r.kind='customer' and exists(select 1 from customers x join business_groups g on g.id=x.business_group_id where x.id=prior.canonical_id and g.auth_business_id=p_business)
    or r.kind='supplier' and exists(select 1 from external_parties x join business_groups g on g.id=x.business_group_id where x.id=prior.canonical_id and g.auth_business_id=p_business and x.party_type in ('supplier','manufacturer'))
    or r.kind='product' and exists(select 1 from products x join business_groups g on g.id=x.business_group_id where x.id=prior.canonical_id and g.auth_business_id=p_business)
  ) then
   perform bridge_review_source_record(p_business,r.id,p_actor,'linked',prior.canonical_id,'Reused previously approved unchanged Tally identity',p_scope);
  end if;
 end loop;
end $$;

-- Creation and linking are atomic, tenant scoped and idempotent by source record.
-- This creates a master only: no opening balances, inventory or financial writes.
create or replace function bridge_create_reviewed_identity(p_business uuid,p_connection uuid,p_actor uuid,p_scope text,p_record uuid,p_note text,p_entity uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare c erp_connections%rowtype; r bridge_source_records%rowtype; gid uuid; cid uuid;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'identity_review_not_authorised';end if;
 select * into c from erp_connections where id=p_connection and business_id=p_business for update;
 if not found or c.disconnected_at is not null or bridge_connection_scope(c)<>p_scope::jsonb or nullif(c.config->>'companyGuid','') is null then raise exception 'source_scope_changed';end if;
 select * into r from bridge_source_records where id=p_record and business_id=p_business and connection_id=c.id and connection_scope=p_scope for update;
 if not found then raise exception 'source_record_not_found';end if;
 if r.decision='linked' then return jsonb_build_object('id',r.canonical_id);end if;
 if r.decision<>'pending' then raise exception 'approved_identity_immutable';end if;
 if length(trim(coalesce(p_note,'')))<3 or length(p_note)>1000 then raise exception 'review_decision_and_reason_required';end if;
 if not exists(select 1 from bridge_current_source_records where id=r.id) then raise exception 'source_snapshot_superseded';end if;
 select g.id into gid from business_groups g join company_entities e on e.business_group_id=g.id where g.auth_business_id=p_business and e.id=p_entity;
 if gid is null then raise exception 'store_outside_business';end if;
 cid:=gen_random_uuid();
 if r.kind='customer' then
  insert into customers(id,business_group_id,name,notes,metadata) values(cid,gid,r.evidence->>'name','Created from reviewed Tally master',jsonb_build_object('bridge_source',r.id));
 elsif r.kind='supplier' then
  insert into external_parties(id,business_group_id,name,party_type,gstin,notes,metadata) values(cid,gid,r.evidence->>'name','supplier',nullif(r.evidence->>'gstin',''),'Created from reviewed Tally master',jsonb_build_object('bridge_source',r.id));
 elsif r.kind='product' then
  insert into products(id,business_group_id,title,product_type,status,origin_entity_id,current_entity_id,source_type,created_by,metadata)
   values(cid,gid,r.evidence->>'name','other','draft',p_entity,p_entity,'legacy_import',p_actor,jsonb_build_object('bridge_source',r.id,'tally_unit',r.evidence->>'unit'));
 else raise exception 'unknown_identity_kind';end if;
 perform bridge_review_source_record(p_business,r.id,p_actor,'linked',cid,p_note,p_scope);
 return jsonb_build_object('id',cid);
end $$;

revoke all on function bridge_reuse_identity_links(uuid,uuid,uuid,text),bridge_create_reviewed_identity(uuid,uuid,uuid,text,uuid,text,uuid) from public,anon,authenticated;
grant execute on function bridge_reuse_identity_links(uuid,uuid,uuid,text),bridge_create_reviewed_identity(uuid,uuid,uuid,text,uuid,text,uuid) to service_role;
commit;
