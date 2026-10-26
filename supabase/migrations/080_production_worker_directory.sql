begin;
-- Read projection and explicit Sales assignment only. No backfill or stock writes.
create or replace function public.production_worker_types(p_metadata jsonb,p_kind text)
returns jsonb language sql immutable set search_path=public as $$
 select coalesce(jsonb_agg(value order by value),'[]'::jsonb) from (
  select distinct btrim(value) value from jsonb_array_elements_text(
   case when jsonb_typeof(p_metadata->'workTypes')='array' then p_metadata->'workTypes' else '[]'::jsonb end
   || case when coalesce(p_metadata->>'defaultWorkType','')<>'' then jsonb_build_array(p_metadata->>'defaultWorkType')
      when coalesce(jsonb_array_length(case when jsonb_typeof(p_metadata->'workTypes')='array' then p_metadata->'workTypes' else '[]'::jsonb end),0)=0
       then case p_kind when 'tailor' then '["Stitching"]'::jsonb when 'dyer' then '["Dyeing"]'::jsonb when 'finisher' then '["Finishing"]'::jsonb when 'embroiderer' then '["Embroidery"]'::jsonb else '[]'::jsonb end
      else '[]'::jsonb end
  ) x(value) where btrim(value)<>''
 ) types;
$$;
create index if not exists production_worker_directory_jobs on public.production_jobs(business_group_id,company_entity_id,assigned_party_id,status,created_at desc) where workspace is not null;
create index if not exists production_worker_directory_parties on public.external_parties(business_group_id,name,id);

create or replace function public.production_worker_page(p_group uuid,p_business uuid,p_entity uuid,p_worker uuid,p_type text,p_filter text,p_query text,p_offset integer,p_limit integer,p_today date)
returns jsonb language sql stable security invoker set search_path=public as $$
with scoped_jobs as (
 select j.* from production_jobs j where j.business_group_id=p_group and j.company_entity_id=p_entity and j.workspace is not null and j.status<>'discarded'
), job_counts as (
 select assigned_party_id,
 count(*) filter(where status='active' or (status='completed' and workspace->>'receiptMode'='single' and coalesce(workspace->>'finalizedAt','')='')) active,
 count(*) filter(where status='active' and due_date<p_today) overdue
 from scoped_jobs group by assigned_party_id
), workers as (
 select e.id,e.name,e.phone,e.party_type,e.metadata,e.updated_at,
  production_worker_types(e.metadata,e.party_type) types,
  coalesce(c.active,0) "activeCount", coalesce(c.overdue,0) "overdueCount"
 from external_parties e left join job_counts c on c.assigned_party_id=e.id where e.business_group_id=p_group and e.party_type in('karigar','jobber','tailor','dyer','finisher','embroiderer','external_workshop')
), matching_workers as (
 select * from workers w where (p_worker is null or w.id=p_worker)
  and (p_worker is not null or (coalesce(w.metadata->>'archived','false')<>'true' and coalesce(w.metadata->>'status','')<>'archived'))
  and (p_type='All' or p_worker is not null or w.types ? p_type)
  and (p_query='' or p_worker is not null or lower(concat_ws(' ',w.name,w.phone,w.types::text)) like '%'||lower(p_query)||'%'
    or exists(select 1 from scoped_jobs j where j.assigned_party_id=w.id and j.workspace_search like '%'||lower(p_query)||'%'))
), worker_page as (
 select * from matching_workers order by ("overdueCount">0) desc,("activeCount">0) desc,lower(name),id
 offset case when p_worker is null then greatest(p_offset,0) else 0 end limit least(greatest(p_limit,1),50)
), selected_jobs as (
 select j.* from scoped_jobs j where
  (p_filter='Drafts' and j.status='draft' and (p_worker is null or j.assigned_party_id=p_worker))
  or (p_filter<>'Drafts' and (
   (p_worker is not null and j.assigned_party_id=p_worker and (
    (p_filter='Completed' and j.status='completed' and not(coalesce(j.workspace->>'receiptMode','')='single' and coalesce(j.workspace->>'finalizedAt','')=''))
    or (p_filter<>'Completed' and (j.status='active' or (j.status='completed' and j.workspace->>'receiptMode'='single' and coalesce(j.workspace->>'finalizedAt','')='')))))
   or (p_worker is null and p_query<>'' and (lower(j.workspace->>'reference')=lower(p_query) or j.id::text=p_query))
  ))
), job_page as (
 select * from selected_jobs order by (status='active' and due_date<p_today) desc,created_at desc,id
 offset case when p_worker is not null or p_filter='Drafts' then greatest(p_offset,0) else 0 end limit least(greatest(p_limit,1),50)
), drafts as (
 select * from scoped_jobs where p_filter<>'Drafts' and status='draft' and (p_worker is null or assigned_party_id=p_worker) order by created_at desc,id limit 20
), requests as (
 select l.id,jsonb_build_object('name',l.snapshot->>'name','service',l.snapshot->>'service','unit',l.snapshot->>'unit') snapshot,l.quantity,l.visit_id,v.document #>> '{document,h,customer_name}' customer
 from sales_visit_lines l join sales_visits v on v.id=l.visit_id join alteration_requests a on a.id=l.task_id
 where v.business_id=p_business and v.business_group_id=p_group and v.company_entity_id=p_entity and v.status='confirmed'
  and l.production_job_id is null and l.task_id is not null and a.status in('not_started','open') and l.handed=0 and l.returned=0
 order by v.created_at,l.id limit 20
), relevant_products as (
 select distinct value->>'productId' id from (
 select jsonb_array_elements(coalesce(workspace->'inputs','[]'::jsonb)) value from job_page
 union all select jsonb_array_elements(coalesce(workspace->'outputs','[]'::jsonb)) from job_page
 ) lines
), all_types as (select distinct jsonb_array_elements_text(types) value from workers), account_jobs as (
 select workspace, round(case when workspace #>> '{rate,status}'<>'agreed' or workspace #> '{rate,rate}'='null'::jsonb or (workspace->>'receiptMode'='single' and coalesce(workspace->>'finalizedAt','')='') then null
  when workspace #>> '{rate,basis}'='accepted' then coalesce((select sum((o->>'accepted')::numeric) from jsonb_array_elements(workspace->'outputs') o),0)*(workspace #>> '{rate,rate}')::numeric
  when status='completed' then (workspace #>> '{rate,rate}')::numeric else 0 end,2) recognised
 from scoped_jobs where assigned_party_id=p_worker and status<>'draft'
), account as (
 select coalesce(sum(recognised),0) recognised,coalesce(sum((workspace->>'paid')::numeric),0) paid,
 coalesce(sum(round(greatest(case when workspace #>> '{rate,due}'='approval' then least(recognised,(workspace #>> '{rate,approved}')::numeric)
  when workspace #>> '{rate,due}'='completion' and workspace->>'status'<>'completed' then 0 else recognised end - (workspace->>'paid')::numeric,0),2)) filter(where recognised is not null),0) due,
 count(*) filter(where recognised is null) unknown from account_jobs
)
select jsonb_build_object(
 'directoryAvailable',true,
 'account',case when p_worker is not null then (select to_jsonb(a) from account a) else null end,
 'directoryWorkers',coalesce((select jsonb_agg(to_jsonb(w) order by ("overdueCount">0) desc,("activeCount">0) desc,lower(name),id) from worker_page w),'[]'::jsonb),
 'workers',coalesce((select jsonb_agg(to_jsonb(w)) from workers w where w.id in(select id from worker_page union select assigned_party_id from job_page union select assigned_party_id from drafts)),'[]'::jsonb),
 'workTypes',coalesce((select jsonb_agg(value order by value) from all_types),'[]'::jsonb),
 'jobs',coalesce((select jsonb_agg(workspace order by created_at desc,id) from job_page),'[]'::jsonb),
 'drafts',coalesce((select jsonb_agg(workspace order by created_at desc,id) from drafts),'[]'::jsonb),
 'requests',coalesce((select jsonb_agg(to_jsonb(r)) from requests r),'[]'::jsonb),
 'draftCount',(select count(*) from scoped_jobs where status='draft' and (p_worker is null or assigned_party_id=p_worker)),
 'requestCount',(select count(*) from sales_visit_lines l join sales_visits v on v.id=l.visit_id join alteration_requests a on a.id=l.task_id where v.business_id=p_business and v.company_entity_id=p_entity and v.status='confirmed' and l.production_job_id is null and a.status in('not_started','open') and l.handed=0 and l.returned=0),
 'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'metadata',p.metadata)) from products p where p.business_group_id=p_group and p.id::text in(select id from relevant_products)),'[]'::jsonb),
 'total',case when p_worker is null and p_filter<>'Drafts' then (select count(*) from matching_workers) else (select count(*) from selected_jobs) end,
 'nextCursor',case when (case when p_worker is null and p_filter<>'Drafts' then (select count(*) from matching_workers) else (select count(*) from selected_jobs) end)>greatest(p_offset,0)+least(greatest(p_limit,1),50) then (greatest(p_offset,0)+least(greatest(p_limit,1),50))::text else null end,
 'legacy',coalesce((select jsonb_agg(jsonb_build_object('id',j.id,'stage',j.stage,'status',j.status,'product_id',j.product_id)) from (select * from production_jobs where business_group_id=p_group and workspace is null and (p_worker is null or assigned_party_id=p_worker) and (company_entity_id=p_entity or company_entity_id is null) order by created_at desc limit 20) j),'[]'::jsonb)
);
$$;

-- Assignment locks the original sale and exact retained identities. It never issues goods.
create or replace function public.production_assign_sales(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_id uuid,p_operation uuid,p_hash text,p_line uuid,p_worker uuid,p_document jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare line sales_visit_lines; visit sales_visits; task alteration_requests; stock inventory_units; doc jsonb; inputs jsonb:='[]'; src uuid; result jsonb; original operational_idempotency_keys; total_qty numeric:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into original from operational_idempotency_keys where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text;
 if found then if original.request_hash is distinct from p_hash then raise exception 'operation_payload_changed';end if;return original.response_snapshot;end if;
 select * into line from sales_visit_lines where id=p_line;
 if not found then raise exception 'Sales request not found';end if;
 perform pg_advisory_xact_lock(hashtextextended(line.visit_id::text,0));
 select * into visit from sales_visits where id=line.visit_id for update;
 select * into line from sales_visit_lines where id=p_line for update;
 if visit.business_id is distinct from p_business or visit.business_group_id is distinct from p_group or visit.company_entity_id is distinct from p_entity or visit.status<>'confirmed' then raise exception 'Sales request outside authorised branch';end if;
 if not exists(select 1 from external_parties where id=p_worker and business_group_id=p_group and party_type in('karigar','jobber','tailor','dyer','finisher','embroiderer','external_workshop') and coalesce(metadata->>'archived','false')<>'true' and coalesce(metadata->>'status','')<>'archived') then raise exception 'Choose an available authorised worker';end if;
 if line.production_job_id is not null then
  select jsonb_build_object('job',workspace,'operationId',p_operation,'action','assign','entity',p_entity) into result from production_jobs where id=line.production_job_id and assigned_party_id=p_worker and business_group_id=p_group and company_entity_id=p_entity;
  if result is null then raise exception 'Request already assigned. Open its existing job.';end if;
  insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_workspace',p_operation::text,p_hash,'committed',result);
  return result;
 end if;
 select * into task from alteration_requests where id=line.task_id for update;
 if not found or task.status not in('not_started','open') or line.handed<>0 or line.returned<>0 then raise exception 'Request changed. Review the original sale.';end if;
 for stock in select * from inventory_units where company_entity_id=p_entity and metadata->>'salesLine'=p_line::text and metadata->>'salesVisit'=visit.id::text and metadata->>'reservation'=visit.id::text and status='reserved' and quantity>0 order by id for update loop
  if coalesce(stock.metadata->>'condition','')<>'' or coalesce(stock.metadata->>'productionJob','')<>'' then raise exception 'Reserved item requires review';end if;
  if src is not null and src<>stock.location_id then raise exception 'Customer items are at different locations. Review custody.';end if;
  src:=stock.location_id;total_qty:=total_qty+stock.quantity;
  inputs:=inputs||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'stockId',stock.id,'productId',stock.product_id,'name',line.snapshot->>'name','code',coalesce(stock.barcode,stock.sku),'unit',coalesce(stock.metadata->>'unit','pcs'),'quantity',stock.quantity,'used',0,'unused',0,'scrap',0,'loss',0));
 end loop;
 if total_qty<>line.quantity or src is null then raise exception 'Original reserved items are unavailable. No assignment saved.';end if;
 doc:=p_document||jsonb_build_object('id',p_id,'entity',p_entity,'revision',1,'worker',p_worker,'process',task.request_type,'source',src,'due',coalesce(task.ready_by::text,''),'instructions',coalesce(task.instructions,''),'mode','same','inputs',inputs,'outputs','[]'::jsonb,'status','draft','alterationId',task.id,'salesLineId',p_line,'salesVisitId',visit.id);
 result:=commit_production_workspace(p_business,p_group,p_actor,p_entity,p_id,0,p_operation,p_hash,jsonb_build_object('job',doc,'stocks','[]'::jsonb,'movements','[]'::jsonb,'event',jsonb_build_object('id',p_operation,'action','assign','actor',p_actor,'at',now(),'payload',jsonb_build_object('line',p_line,'worker',p_worker))));
 update sales_visit_lines set production_job_id=p_id where id=p_line;
 update alteration_requests set linked_production_job_id=p_id where id=task.id;
 return result;
end $$;
create or replace function public.production_update_worker(p_business uuid,p_group uuid,p_entity uuid,p_id uuid,p_operation uuid,p_hash text,p_expected timestamptz,p_patch jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare original operational_idempotency_keys; w external_parties; result jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into original from operational_idempotency_keys where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text;
 if found then if original.request_hash is distinct from p_hash then raise exception 'operation_payload_changed';end if;return original.response_snapshot;end if;
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) then raise exception 'Branch outside business';end if;
 select * into w from external_parties where id=p_id and business_group_id=p_group and party_type in('karigar','jobber','tailor','dyer','finisher','embroiderer','external_workshop') for update;
 if not found then raise exception 'Worker not found';end if;
 if w.updated_at is distinct from p_expected then raise exception 'Worker changed. Reopen details before saving.' using errcode='40001';end if;
 update external_parties set name=p_patch->>'name',phone=p_patch->>'phone',metadata=metadata||jsonb_build_object('workTypes',p_patch->'workTypes','defaultWorkType',p_patch->'workTypes'->>0,'archived',(p_patch->>'archived')::boolean),updated_at=clock_timestamp() where id=p_id returning * into w;
 result:=jsonb_build_object('worker',to_jsonb(w),'operationId',p_operation,'action','update_worker','entity',p_entity);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_workspace',p_operation::text,p_hash,'committed',result);
 return result;
end $$;
revoke all on function public.production_update_worker(uuid,uuid,uuid,uuid,uuid,text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.production_update_worker(uuid,uuid,uuid,uuid,uuid,text,timestamptz,jsonb) to service_role;
revoke all on function public.production_worker_page(uuid,uuid,uuid,uuid,text,text,text,integer,integer,date) from public,anon,authenticated;
revoke all on function public.production_assign_sales(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.production_worker_page(uuid,uuid,uuid,uuid,text,text,text,integer,integer,date) to service_role;
grant execute on function public.production_assign_sales(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
