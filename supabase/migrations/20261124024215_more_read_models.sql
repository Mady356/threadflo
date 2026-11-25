begin;

-- Service-only projections. Routes authenticate the caller and check the active
-- branch/function grants before invoking these. They never post inventory.
create function public.more_location_stock(p_group uuid,p_entity uuid,p_location uuid,p_query text,p_offset integer)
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
  order by p.title,p.id limit 41 offset p_offset
 ), page as(select * from chosen order by title,id limit 40), rows as(
  select p.id,p.title,p.family,coalesce(parent.title,p.title) design,
  coalesce(nullif(p.metadata->>'business_product_code',''),p.internal_code,p.barcode,'') code,
  coalesce(nullif(parent.metadata->>'business_product_code',''),parent.internal_code,'') design_code,
  nullif(p.metadata->>'colour','') colour,nullif(p.metadata->>'size','') size,coalesce(nullif(p.metadata->>'unit',''),'pcs') unit,
  coalesce((select (l->>'available')::numeric from jsonb_array_elements(passport_stock_summary(p_group,p.id,p_entity)->'locations') l where l->>'id'=p_location::text),0) available
  from page p left join products parent on parent.id::text=p.family and parent.business_group_id=p_group and parent.current_entity_id=p_entity
 ) select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(rows) order by design,family,title,id) from rows),'[]'),
 'next',case when (select count(*) from chosen)>40 then p_offset+40 else null end,'at',transaction_timestamp()) into result;
 return result;
end $$;

create function public.more_movement_history(p_group uuid,p_entity uuid,p_location uuid,p_product uuid,p_query text,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or (p_location is not null and not exists(select 1 from inventory_locations where id=p_location and company_entity_id=p_entity))
 or (p_product is not null and not exists(select 1 from products where id=p_product and business_group_id=p_group and current_entity_id=p_entity)) then raise exception 'more_scope_denied' using errcode='42501';end if;
 with ledger as (
  select m.*,coalesce(to_jsonb(m)->>'related_entity_id',to_jsonb(m)->>'related_document_id') source_id,
  p.title,coalesce(nullif(p.metadata->>'business_product_code',''),p.internal_code,p.barcode,'') code,
  p.metadata->>'colour' colour,p.metadata->>'size' size,coalesce(nullif(p.metadata->>'unit',''),'pcs') unit,
  case when f.company_entity_id=p_entity then f.name when f.id is not null then 'Other branch (restricted)' else null end from_name,
  case when t.company_entity_id=p_entity then t.name when t.id is not null then 'Other branch (restricted)' else null end to_name
  from inventory_movements m join products p on p.id=m.product_id and p.business_group_id=p_group
  left join inventory_locations f on f.id=m.from_location_id left join inventory_locations t on t.id=m.to_location_id
  where m.business_group_id=p_group and (m.from_entity_id=p_entity or m.to_entity_id=p_entity or f.company_entity_id=p_entity or t.company_entity_id=p_entity)
  and (p_location is null or m.from_location_id=p_location or m.to_location_id=p_location)
  and (p_product is null or m.product_id=p_product)
 ), enriched as (
  select m.id,m.product_id,m.title,m.code,m.colour,m.size,m.unit,m.movement_type,m.quantity,m.from_location_id,m.to_location_id,m.from_name,m.to_name,m.created_at,
  to_jsonb(m)->>'created_by' actor_id,m.source_id,
  case when pe.id is not null then coalesce(nullif(pe.invoice_number,''),'Purchase invoice') when se.id is not null then coalesce(nullif(se.invoice_number,''),'Sales invoice')
   when j.id is not null then coalesce(nullif(j.workspace->>'reference',''),'Production job') when ji.id is not null then coalesce(nullif(ji.slip_number,''),'Work issue')
   when jr.id is not null then 'Work receipt' when gt.id is not null then gt.document->>'reference'
   when pr.id is not null then 'Purchase return' when sr.id is not null then 'Sales return' else null end reference,
  case when pe.id is not null then '/r/'||pe.id when se.id is not null then case when nullif(to_jsonb(se)->>'sales_visit_id','') is not null then '/sales?visit='||(to_jsonb(se)->>'sales_visit_id') else '/r/'||se.id end
   when j.id is not null then '/production?job='||j.id when ji.id is not null then '/r/'||ji.id when jr.id is not null then '/r/'||jr.id
   when gt.id is not null then '/more/production/source/transfer/'||gt.id when pr.id is not null then '/r/'||pr.id when sr.id is not null then '/r/'||sr.id else null end href,
  case when j.id is not null then worker.name else null end worker,
  case when m.movement_type='transfer' and p_location is null and m.from_location_id is not null and m.to_location_id is not null then null
   when m.to_location_id is not null and m.from_location_id is null then abs(m.quantity)
   when m.from_location_id is not null and m.to_location_id is null then -abs(m.quantity)
   when p_location is not null and m.to_location_id=p_location and m.from_location_id is distinct from p_location then abs(m.quantity)
   when p_location is not null and m.from_location_id=p_location and m.to_location_id is distinct from p_location then -abs(m.quantity)
   when m.movement_type in ('sale','job_issue','write_off','alteration_send') then -abs(m.quantity)
   when m.movement_type in ('inward','job_receive','alteration_receive') then abs(m.quantity) else m.quantity end signed_quantity
  from ledger m
  left join purchase_entries pe on pe.id::text=m.source_id and pe.business_group_id=p_group and pe.company_entity_id=p_entity
  left join sale_entries se on se.id::text=m.source_id and se.business_group_id=p_group and se.company_entity_id=p_entity
  left join production_jobs j on j.id::text=m.source_id and j.business_group_id=p_group and j.company_entity_id=p_entity
  left join external_parties worker on worker.id::text=j.workspace->>'worker' and worker.business_group_id=p_group
  left join job_issue_slips ji on ji.id::text=m.source_id and exists(select 1 from production_jobs job where job.id=ji.job_id and job.business_group_id=p_group and job.company_entity_id=p_entity)
  left join job_receive_records jr on jr.id::text=m.source_id and exists(select 1 from production_jobs job where job.id=jr.job_id and job.business_group_id=p_group and job.company_entity_id=p_entity)
  left join godown_transfers gt on gt.id::text=m.source_id and gt.business_group_id=p_group and gt.company_entity_id=p_entity
  left join purchase_returns pr on pr.id::text=m.source_id and exists(select 1 from purchase_entries purchase where purchase.id=pr.purchase_entry_id and purchase.business_group_id=p_group and purchase.company_entity_id=p_entity)
  left join sales_returns sr on sr.id::text=m.source_id and exists(select 1 from sale_entries sale where sale.id=sr.sale_id and sale.business_group_id=p_group and sale.company_entity_id=p_entity)
 ), chosen as(select * from enriched where p_query='' or position(lower(p_query) in lower(concat_ws(' ',title,code,colour,size,reference,source_id,movement_type)))>0 order by created_at desc,id desc limit 41 offset p_offset)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(row) order by row.created_at desc,row.id desc) from(select * from chosen order by created_at desc,id desc limit 40) row),'[]'),
 'next',case when (select count(*) from chosen)>40 then p_offset+40 else null end) into result;
 return result;
end $$;

-- Actual input consumption and recorded output stay a job-linked branch. This
-- does not assert a physical-piece chain between unrelated variant movements.
create function public.more_stock_journey(p_group uuid,p_entity uuid,p_product uuid)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if not exists(select 1 from products where id=p_product and business_group_id=p_group and current_entity_id=p_entity) then raise exception 'more_scope_denied' using errcode='42501';end if;
 with linked as(
 select j.id,j.workspace from production_jobs j where j.business_group_id=p_group and j.company_entity_id=p_entity and j.workspace->>'status' in ('active','completed')
 and exists(select 1 from jsonb_array_elements(coalesce(j.workspace->'inputs','[]')) i where i->>'productId'=p_product::text)
 ), branches as (
 select j.id,j.workspace->>'reference' reference,j.workspace->>'status' status,
 (select coalesce(sum(coalesce(nullif(i->>'used','')::numeric,0)),0) from jsonb_array_elements(j.workspace->'inputs') i where i->>'productId'=p_product::text) consumed,
 coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.title,'quantity',coalesce(nullif(o->>'returned','')::numeric,0),'unit',coalesce(o->>'unit','pcs'))) from jsonb_array_elements(coalesce(j.workspace->'outputs','[]')) o
 join products p on p.id::text=o->>'productId' and p.business_group_id=p_group and p.current_entity_id=p_entity
 where p.id<>p_product and coalesce(nullif(o->>'returned','')::numeric,0)>0),'[]') outputs
 from linked j)
 select jsonb_build_object('product',(select jsonb_build_object('id',id,'title',title,'code',coalesce(nullif(metadata->>'business_product_code',''),internal_code,barcode,''),'colour',metadata->>'colour','size',metadata->>'size') from products where id=p_product and business_group_id=p_group and current_entity_id=p_entity),
 'branches',coalesce((select jsonb_agg(to_jsonb(branches)) from branches where consumed>0 or status='active'),'[]'),
 'stock',passport_stock_summary(p_group,p_product,p_entity)) into result;
 return result;
end $$;

revoke all on function public.more_location_stock(uuid,uuid,uuid,text,integer) from public,anon,authenticated;
revoke all on function public.more_movement_history(uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated;
revoke all on function public.more_stock_journey(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.more_location_stock(uuid,uuid,uuid,text,integer) to service_role;
grant execute on function public.more_movement_history(uuid,uuid,uuid,uuid,text,integer) to service_role;
grant execute on function public.more_stock_journey(uuid,uuid,uuid) to service_role;

create function public.more_production_register(p_business uuid,p_group uuid,p_entity uuid,p_tab text,p_query text,p_offset integer)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 with records as (
 select o.id,'order' kind,o.document->>'reference' reference,coalesce(nullif(o.document->>'name',''),o.document->>'workType','Production order') title,
 o.document->>'status' status,o.created_at at,o.document->'items' lines,'/more/production/source/order/'||o.id href
 from production_orders o where p_tab='orders' and o.business_id=p_business and o.business_group_id=p_group and o.company_entity_id=p_entity
 union all
 select i.id,'issue',i.slip_number,coalesce(nullif(j.workspace->>'name',''),j.workspace->>'process','Work issue'),coalesce(j.workspace->>'status',j.status::text),i.created_at,
 coalesce(to_jsonb(i)->'workspace_lines','[]'),'/r/'||i.id
 from job_issue_slips i join production_jobs j on j.id=i.job_id where p_tab='issues' and j.business_group_id=p_group and j.company_entity_id=p_entity
 union all
 select r.id,'receipt',coalesce(nullif(j.workspace->>'reference',''),'Work receipt'),coalesce(nullif(j.workspace->>'name',''),j.workspace->>'process','Work receipt'),coalesce(j.workspace->>'status',j.status::text),r.created_at,
 coalesce(to_jsonb(r)->'workspace_lines','[]'),'/r/'||r.id
 from job_receive_records r join production_jobs j on j.id=r.job_id where p_tab='issues' and j.business_group_id=p_group and j.company_entity_id=p_entity
 union all
 select t.id,'transfer',t.document->>'reference','Godown transfer',t.document->>'status',t.created_at,t.document->'lines','/more/production/source/transfer/'||t.id
 from godown_transfers t where p_tab='transfers' and t.business_id=p_business and t.business_group_id=p_group and t.company_entity_id=p_entity and t.status<>'draft'
 ), chosen as(select * from records where p_query='' or position(lower(p_query) in lower(concat_ws(' ',reference,title,status,lines::text)))>0 order by at desc,id desc limit 41 offset p_offset)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(row) order by at desc,id desc) from(select id,kind,reference,title,status,at,href from chosen order by at desc,id desc limit 40) row),'[]'),
 'next',case when (select count(*) from chosen)>40 then p_offset+40 else null end);
$$;
revoke all on function public.more_production_register(uuid,uuid,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.more_production_register(uuid,uuid,uuid,text,text,integer) to service_role;


-- Independent employees are matched only through explicit recorded IDs.
create function public.more_employee_history(p_group uuid,p_entity uuid,p_employee uuid,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if not exists(select 1 from employee_records where id=p_employee and business_group_id=p_group and company_entity_id=p_entity) then raise exception 'more_employee_not_found';end if;
 with records as(
 select e.id,e.event_type,e.created_at,e.actor_user_id,
 case when p.id is not null then coalesce(nullif(p.invoice_number,''),'Purchase invoice') when s.id is not null then coalesce(nullif(s.invoice_number,''),'Sales invoice') when j.id is not null then coalesce(nullif(j.workspace->>'reference',''),'Production job') else null end reference,
 case when p.id is not null then '/r/'||p.id when s.id is not null then case when s.sales_visit_id is not null then '/sales?visit='||s.sales_visit_id else '/r/'||s.id end when j.id is not null then '/production?job='||j.id else null end href
 from raw_data_events e
 left join purchase_entries p on e.entity_type='purchase_entry' and p.id=e.entity_id and p.business_group_id=p_group and p.company_entity_id=p_entity
 left join sale_entries s on e.entity_type='sale_entry' and s.id=e.entity_id and s.business_group_id=p_group and s.company_entity_id=p_entity
 left join production_jobs j on e.entity_type='production_job' and j.id=e.entity_id and j.business_group_id=p_group and j.company_entity_id=p_entity
 where e.business_group_id=p_group and (p.id is not null or s.id is not null or j.id is not null)
 and (coalesce(e.normalized_payload->>'employee_id',e.normalized_payload->>'employeeId',e.raw_payload->>'employee_id',e.raw_payload->>'employeeId')=p_employee::text)
 ),chosen as(select * from records order by created_at desc,id desc limit 31 offset p_offset)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(row) order by created_at desc,id desc) from(select * from chosen order by created_at desc,id desc limit 30) row),'[]'),
 'next',case when(select count(*) from chosen)>30 then p_offset+30 else null end) into result;
 return result;
end $$;
revoke all on function public.more_employee_history(uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.more_employee_history(uuid,uuid,uuid,integer) to service_role;


create function public.more_variant_facts(p_group uuid,p_entity uuid,p_product uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 with selected as(select * from products where id=p_product and business_group_id=p_group and current_entity_id=p_entity),variants as(
 select v.* from products v,selected p where v.business_group_id=p_group and v.current_entity_id=p_entity and v.status<>'archived'
 and (coalesce(nullif(v.metadata->>'catalogue_family_id',''),v.parent_product_id::text,v.id::text)=coalesce(nullif(p.metadata->>'catalogue_family_id',''),p.parent_product_id::text,p.id::text)) order by v.id limit 200)
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'colour',metadata->>'colour','size',metadata->>'size','unit',coalesce(nullif(metadata->>'unit',''),'pcs'),
 'available',(select coalesce(sum((l->>'available')::numeric),0) from jsonb_array_elements(passport_stock_summary(p_group,v.id,p_entity)->'locations') l))),'[]') from variants v;
$$;
create function public.more_worker_records(p_group uuid,p_entity uuid,p_worker uuid,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if not exists(select 1 from external_parties where id=p_worker and business_group_id=p_group) then raise exception 'more_worker_not_found';end if;
 with linked as(select * from production_jobs where business_group_id=p_group and company_entity_id=p_entity
 and (workspace->>'worker'=p_worker::text or to_jsonb(production_jobs)->>'assigned_party_id'=p_worker::text)), records as(
 select i.id,'issue' kind,i.slip_number reference,i.created_at at,coalesce(to_jsonb(i)->'workspace_lines','[]') lines,'/r/'||i.id href
 from job_issue_slips i join linked j on j.id=i.job_id
 union all
 select r.id,'receipt','Work receipt',r.created_at,coalesce(to_jsonb(r)->'workspace_lines','[]'),'/r/'||r.id
 from job_receive_records r join linked j on j.id=r.job_id
 ),chosen as(select * from records order by at desc,id desc limit 31 offset p_offset)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(row) order by at desc,id desc) from(select * from chosen order by at desc,id desc limit 30) row),'[]'),
 'next',case when(select count(*) from chosen)>30 then p_offset+30 else null end) into result;
 return result;
end $$;
revoke all on function public.more_variant_facts(uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.more_worker_records(uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.more_variant_facts(uuid,uuid,uuid) to service_role;
grant execute on function public.more_worker_records(uuid,uuid,uuid,integer) to service_role;


create function public.more_sales_invoices(p_business uuid,p_group uuid,p_entity uuid,p_query text,p_offset integer)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 with invoices as(
 select s.id,s.invoice_number reference,coalesce(nullif(s.customer_name,''),nullif(v.document#>>'{document,h,customer_name}',''),'Customer not recorded') customer,
 s.total,s.status,s.sale_date date,s.created_at,case when s.sales_visit_id is not null then '/sales?visit='||s.sales_visit_id else '/r/'||s.id end href
 from sale_entries s left join sales_visits v on v.id=s.sales_visit_id and v.business_id=p_business and v.company_entity_id=p_entity
 where s.business_group_id=p_group and s.company_entity_id=p_entity and s.status in ('confirmed','returned')
 and (p_query='' or position(lower(p_query) in lower(concat_ws(' ',s.invoice_number,s.customer_name,v.document#>>'{document,h,customer_name}',v.document#>>'{document,h,mobile}')))>0)
 ),chosen as(select * from invoices order by date desc,created_at desc,id desc limit 41 offset p_offset)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(row) order by date desc,created_at desc,id desc) from(select * from chosen order by date desc,created_at desc,id desc limit 40) row),'[]'),
 'next',case when(select count(*) from chosen)>40 then p_offset+40 else null end);
$$;
revoke all on function public.more_sales_invoices(uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.more_sales_invoices(uuid,uuid,uuid,text,integer) to service_role;

notify pgrst,'reload schema';
commit;
