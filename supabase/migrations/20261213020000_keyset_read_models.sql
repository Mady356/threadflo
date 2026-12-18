-- Scale: keyset ("after this row") versions of three paged read models, so a
-- page boundary is a row, not a count. With offset paging, a product archived
-- or added above the cursor while someone scrolls shifts every later row: one
-- is shown twice or one is never shown. The offset versions stay for older
-- clients; routes use these when the client sends a cursor or asks for one.
-- Same filters, permissions and row shapes as the originals. The movement
-- history version also reads newest-first through an index and joins each
-- source record by uuid (see its comment).
begin;

create function public.more_location_stock_after(p_group uuid,p_entity uuid,p_location uuid,p_query text,p_after_title text,p_after_id uuid)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or not exists(select 1 from inventory_locations where id=p_location and company_entity_id=p_entity and location_type not in ('external_party','transit')) then raise exception 'more_scope_denied' using errcode='42501';end if;
 with chosen as (
  select p.*,coalesce(nullif(p.metadata->>'catalogue_family_id',''),p.parent_product_id::text,p.id::text) family
  from products p where p.business_group_id=p_group and p.current_entity_id=p_entity and p.status<>'archived'
  and exists(select 1 from inventory_units u where u.product_id=p.id and u.company_entity_id=p_entity and u.location_id=p_location)
  and (p_query='' or position(lower(p_query) in lower(concat_ws(' ',p.title,p.internal_code,p.barcode,p.metadata->>'business_product_code',p.metadata->>'colour',p.metadata->>'size')))>0)
  and (p_after_id is null or (coalesce(p.title,''),p.id)>(coalesce(p_after_title,''),p_after_id))
  order by coalesce(p.title,''),p.id limit 41
 ), page as(select * from chosen order by coalesce(title,''),id limit 40), rows as(
  select p.id,p.title,p.family,coalesce(parent.title,p.title) design,
  coalesce(nullif(p.metadata->>'business_product_code',''),p.internal_code,p.barcode,'') code,
  coalesce(nullif(parent.metadata->>'business_product_code',''),parent.internal_code,'') design_code,
  nullif(p.metadata->>'colour','') colour,nullif(p.metadata->>'size','') size,coalesce(nullif(p.metadata->>'unit',''),'pcs') unit,
  coalesce((select (l->>'available')::numeric from jsonb_array_elements(passport_stock_summary(p_group,p.id,p_entity)->'locations') l where l->>'id'=p_location::text),0) available
  from page p left join products parent on parent.id::text=p.family and parent.business_group_id=p_group and parent.current_entity_id=p_entity
 ) select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(rows) order by design,family,title,id) from rows),'[]'),
 'cursor',case when (select count(*) from chosen)>40 then (select jsonb_build_object('title',coalesce(title,''),'id',id) from page order by coalesce(title,'') desc,id desc limit 1) else null end,'at',transaction_timestamp()) into result;
 return result;
end $$;

create function public.more_movement_history_after(p_group uuid,p_entity uuid,p_location uuid,p_product uuid,p_query text,p_after_at timestamptz,p_after_id uuid)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
-- Same rows and fields as more_movement_history, read newest first through
-- (business_group_id, created_at desc, id desc) and stopped at 41 matches, with
-- each source record joined by its uuid. The offset version enriched the whole
-- ledger and joined sources by text, so at about 500,000 movements its first
-- page exceeded the API statement timeout.
declare result jsonb;
begin
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or (p_location is not null and not exists(select 1 from inventory_locations where id=p_location and company_entity_id=p_entity))
 or (p_product is not null and not exists(select 1 from products where id=p_product and business_group_id=p_group and current_entity_id=p_entity)) then raise exception 'more_scope_denied' using errcode='42501';end if;
 with chosen as materialized (
  select m.id,m.product_id,p.title,coalesce(nullif(p.metadata->>'business_product_code',''),p.internal_code,p.barcode,'') code,
  p.metadata->>'colour' colour,p.metadata->>'size' size,coalesce(nullif(p.metadata->>'unit',''),'pcs') unit,
  m.movement_type,m.quantity,m.from_location_id,m.to_location_id,
  case when f.company_entity_id=p_entity then f.name when f.id is not null then 'Other branch (restricted)' else null end from_name,
  case when t.company_entity_id=p_entity then t.name when t.id is not null then 'Other branch (restricted)' else null end to_name,
  m.created_at,m.created_by::text actor_id,m.related_entity_id::text source_id,src.reference,src.href,src.worker,
  case when m.movement_type='transfer' and p_location is null and m.from_location_id is not null and m.to_location_id is not null then null
   when m.to_location_id is not null and m.from_location_id is null then abs(m.quantity)
   when m.from_location_id is not null and m.to_location_id is null then -abs(m.quantity)
   when p_location is not null and m.to_location_id=p_location and m.from_location_id is distinct from p_location then abs(m.quantity)
   when p_location is not null and m.from_location_id=p_location and m.to_location_id is distinct from p_location then -abs(m.quantity)
   when m.movement_type in ('sale','job_issue','write_off','alteration_send') then -abs(m.quantity)
   when m.movement_type in ('inward','job_receive','alteration_receive') then abs(m.quantity) else m.quantity end signed_quantity
  from inventory_movements m
  join products p on p.id=m.product_id and p.business_group_id=p_group
  left join inventory_locations f on f.id=m.from_location_id
  left join inventory_locations t on t.id=m.to_location_id
  left join lateral (
   select
    case when pe.id is not null then coalesce(nullif(pe.invoice_number,''),'Purchase invoice') when se.id is not null then coalesce(nullif(se.invoice_number,''),'Sales invoice')
     when j.id is not null then coalesce(nullif(j.workspace->>'reference',''),'Production job') when ji.id is not null then coalesce(nullif(ji.slip_number,''),'Work issue')
     when jr.id is not null then 'Work receipt' when gt.id is not null then gt.document->>'reference'
     when pr.id is not null then 'Purchase return' when sr.id is not null then 'Sales return' else null end reference,
    case when pe.id is not null then '/r/'||pe.id when se.id is not null then case when nullif(to_jsonb(se)->>'sales_visit_id','') is not null then '/sales?visit='||(to_jsonb(se)->>'sales_visit_id') else '/r/'||se.id end
     when j.id is not null then '/production?job='||j.id when ji.id is not null then '/r/'||ji.id when jr.id is not null then '/r/'||jr.id
     when gt.id is not null then '/more/production/source/transfer/'||gt.id when pr.id is not null then '/r/'||pr.id when sr.id is not null then '/r/'||sr.id else null end href,
    case when j.id is not null then (select w.name from external_parties w where w.id::text=j.workspace->>'worker' and w.business_group_id=p_group) else null end worker
   from (select m.related_entity_id rid) k
   left join purchase_entries pe on pe.id=k.rid and pe.business_group_id=p_group and pe.company_entity_id=p_entity
   left join sale_entries se on se.id=k.rid and se.business_group_id=p_group and se.company_entity_id=p_entity
   left join production_jobs j on j.id=k.rid and j.business_group_id=p_group and j.company_entity_id=p_entity
   left join job_issue_slips ji on ji.id=k.rid and exists(select 1 from production_jobs job where job.id=ji.job_id and job.business_group_id=p_group and job.company_entity_id=p_entity)
   left join job_receive_records jr on jr.id=k.rid and exists(select 1 from production_jobs job where job.id=jr.job_id and job.business_group_id=p_group and job.company_entity_id=p_entity)
   left join godown_transfers gt on gt.id=k.rid and gt.business_group_id=p_group and gt.company_entity_id=p_entity
   left join purchase_returns pr on pr.id=k.rid and exists(select 1 from purchase_entries purchase where purchase.id=pr.purchase_entry_id and purchase.business_group_id=p_group and purchase.company_entity_id=p_entity)
   left join sales_returns sr on sr.id=k.rid and exists(select 1 from sale_entries sale where sale.id=sr.sale_id and sale.business_group_id=p_group and sale.company_entity_id=p_entity)
  ) src on true
  where m.business_group_id=p_group and (m.from_entity_id=p_entity or m.to_entity_id=p_entity or f.company_entity_id=p_entity or t.company_entity_id=p_entity)
  and (p_location is null or m.from_location_id=p_location or m.to_location_id=p_location)
  and (p_product is null or m.product_id=p_product)
  and (p_after_id is null or (m.created_at,m.id)<(p_after_at,p_after_id))
  and (p_query='' or position(lower(p_query) in lower(concat_ws(' ',p.title,coalesce(nullif(p.metadata->>'business_product_code',''),p.internal_code,p.barcode,''),p.metadata->>'colour',p.metadata->>'size',src.reference,m.related_entity_id::text,m.movement_type)))>0)
  order by m.created_at desc,m.id desc limit 41
 )
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(row) order by row.created_at desc,row.id desc) from(select * from chosen order by created_at desc,id desc limit 40) row),'[]'),
 'cursor',case when (select count(*) from chosen)>40 then (select jsonb_build_object('at',created_at,'id',id) from (select created_at,id from chosen order by created_at desc,id desc limit 40) last order by created_at,id limit 1) else null end) into result;
 return result;
end $$;

create function public.item_design_directory_after(
  p_group uuid, p_entity uuid, p_query text, p_category text, p_after_at timestamptz, p_after_id uuid
) returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  with matched as (
    select distinct coalesce(parent.id, item.id) as design_id
    from products item
    left join products parent on parent.id = item.parent_product_id
      and parent.business_group_id = p_group and parent.current_entity_id = p_entity
      and parent.status <> 'archived'
    where item.business_group_id = p_group and item.current_entity_id = p_entity
      and item.status <> 'archived'
      and (p_category = '' or lower(item.category) = lower(p_category))
      and (p_query = '' or position(lower(p_query) in lower(concat_ws(' ',
        item.title, item.category, item.internal_code, item.barcode,
        item.metadata->>'business_product_code', item.metadata->>'barcode_value',
        item.metadata->>'supplier_item_code', item.metadata->>'colour', item.metadata->>'size'
      ))) > 0)
  ), page as (
    select p.id, p.title, p.category, p.status, p.created_at,
      coalesce(nullif(p.metadata->>'business_product_code', ''), p.internal_code, p.barcode, '') as code,
      nullif(p.metadata->>'unit', '') as unit
    from products p join matched on matched.design_id = p.id
    where p_after_id is null
      or coalesce(p.created_at, '-infinity') < coalesce(p_after_at, '-infinity')
      or (coalesce(p.created_at, '-infinity') = coalesce(p_after_at, '-infinity') and p.id > p_after_id)
    order by coalesce(p.created_at, '-infinity') desc, p.id
    limit 41
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg((to_jsonb(r) - 'created_at') || jsonb_build_object('available', null)
        order by coalesce(created_at, '-infinity') desc, id)
      from (select * from page order by coalesce(created_at, '-infinity') desc, id limit 40) r), '[]'::jsonb),
    'cursor', case when (select count(*) from page) > 40 then (select jsonb_build_object('at', coalesce(created_at, '-infinity'), 'id', id)
        from (select created_at, id from page order by coalesce(created_at, '-infinity') desc, id limit 40) last
        order by coalesce(created_at, '-infinity'), id desc limit 1) end,
    'at', now()
  );
$$;

revoke all on function public.more_location_stock_after(uuid,uuid,uuid,text,text,uuid) from public, anon, authenticated;
grant execute on function public.more_location_stock_after(uuid,uuid,uuid,text,text,uuid) to service_role;
revoke all on function public.more_movement_history_after(uuid,uuid,uuid,uuid,text,timestamptz,uuid) from public, anon, authenticated;
grant execute on function public.more_movement_history_after(uuid,uuid,uuid,uuid,text,timestamptz,uuid) to service_role;
revoke all on function public.item_design_directory_after(uuid,uuid,text,text,timestamptz,uuid) from public, anon, authenticated;
grant execute on function public.item_design_directory_after(uuid,uuid,text,text,timestamptz,uuid) to service_role;

commit;
