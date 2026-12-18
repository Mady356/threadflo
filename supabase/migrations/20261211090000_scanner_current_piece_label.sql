-- A label that went through a Production job (or any other split that archives
-- the previous row) must still open its one current piece instead of
-- "Several records match". Read-only lookup change; no data is rewritten.
create or replace function public.scanner_label_candidates(p_group uuid,p_entity uuid,p_location uuid,p_code text,p_production boolean,p_user uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 with branch as (
   select id from public.company_entities where id=p_entity and business_group_id=p_group
 ), places as (
   select l.id,l.name from public.inventory_locations l join branch on branch.id=l.company_entity_id
   where p_location is null or l.id=p_location
 ), current_labels as (
   select c.barcode from public.inventory_units c
   where c.company_entity_id=p_entity and c.status<>'archived' and c.barcode is not null
 ), stock as (
   select u.*,l.name as place from public.inventory_units u join places l on l.id=u.location_id
   where u.company_entity_id=p_entity
   -- Issue, receive and sale keep the printed label on an archived history row and
   -- move it to a new current row. Only the current row identifies the physical piece.
   and not (u.status='archived' and u.barcode in (select barcode from current_labels))
 ), items as (
   select p.id,p.title,p.sku,p.item_master_id,p.metadata,to_jsonb(p) as fields,
     coalesce(nullif(p.metadata->>'business_product_code',''),nullif(to_jsonb(p)->>'business_product_code',''),p.sku) as item_code
   from public.products p where p.business_group_id=p_group and exists(select from branch)
   and (p_location is null or exists(select from places))
   and (p.current_entity_id=p_entity or exists(select from stock u where u.product_id=p.id))
 ), master as (
   select * from public.scanner_optional_masters(p_group,array(select distinct item_master_id from items where item_master_id is not null),array(select id from places))
 ), codes as (
   select 'product' as kind,i.id,i.id as product,i.title as name,i.item_code,c.code,
          c.code=i.item_code as suggest,'' as place,'' as status,'' as reason
   from items i cross join lateral unnest(array[i.item_code,i.sku,i.id::text,i.fields->>'barcode',i.fields->>'barcode_value',
     i.fields->>'supplier_item_code',i.fields->>'internal_code',i.fields->>'palki_sku',i.metadata->>'barcode',i.metadata->>'barcode_value',i.metadata->>'supplier_item_code',
     case when i.item_code like '%-%-%' then substring(i.item_code from '[^-]+-[^-]+$') end]) c(code)
   union all
   select 'master',m.id,m.id,m.fields->>'item_name',m.fields->>'business_item_code',c.code,c.code=m.fields->>'business_item_code','','',''
   from master m cross join lateral unnest(array[m.id::text,m.fields->>'business_item_code',m.fields->>'supplier_item_code',m.fields->>'barcode']) c(code)
   where not exists(select from items i where i.item_master_id=m.id and lower(i.item_code)=lower(c.code))
   union all
   select case when u.metadata->>'physicalIdentityVersion'='1' then 'piece' else 'lot' end,u.id,i.id,i.title,i.item_code,u.barcode,false,u.place,u.status,
     case when u.status<>'in_stock' then replace(u.status,'_',' ')
          when u.quantity<=0 then 'No quantity remains'
          when coalesce(u.metadata->>'ownership','business')<>'business' then 'Held in custody'
          when u.metadata->>'inventoryStage'='wip' then 'In production'
          when nullif(u.metadata->>'condition','') is not null then 'On quality hold'
          when nullif(u.metadata->>'reservation','') is not null then 'Reserved'
          else '' end
   from stock u join items i on i.id=u.product_id
   union all
   select 'job',j.id,j.id,j.workspace->>'reference',j.workspace->>'reference',c.code,false,'',j.status,''
   from public.production_jobs j join branch b on b.id=j.company_entity_id
   cross join lateral (select unnest(array[j.workspace->>'reference',j.id::text]) as code union all select slip_number from public.job_issue_slips where job_id=j.id) c
   where p_production and j.business_group_id=p_group and j.workspace is not null
   and (j.status not in ('draft','discarded') or j.created_by=p_user)
 ), matches as (
   select distinct kind,id,product,name,item_code,code,place,status,reason,lower(code)=lower(p_code) as exact
   from codes where code<>'' and (lower(code)=lower(p_code)
   or (suggest and length(code)=length(p_code) and length(code) between 4 and 80
     and (select count(*) from generate_series(1,length(code)) n where lower(substr(code,n,1))<>lower(substr(p_code,n,1)))=1))
   order by exact desc,kind,id limit 32
 )
 select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'id',id,'productId',product,'name',name,'itemCode',coalesce(item_code,code),'code',code,
   'location',place,'status',status,'reason',reason,'exact',exact)),'[]') from matches
$$;
revoke all on function public.scanner_label_candidates(uuid,uuid,uuid,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.scanner_label_candidates(uuid,uuid,uuid,text,boolean,uuid) to service_role;
