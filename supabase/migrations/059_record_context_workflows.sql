-- Read-only home projections; no replay or change to historical transactions.
begin;
create or replace function public.production_home_page(
  p_group uuid,
  p_business uuid,
  p_entity uuid,
  p_filter text default 'Active',
  p_query text default '',
  p_offset integer default 0,
  p_limit integer default 20,
  p_read_jobs boolean default true
) returns jsonb language sql stable security invoker set search_path=public as $$
with matching as (
  select id,workspace,status,due_date,created_at,workspace_search
  from production_jobs
  where p_read_jobs and business_group_id=p_group and company_entity_id=p_entity
    and workspace is not null and status not in('draft','discarded')
    and (p_query='' or workspace_search like '%'||lower(p_query)||'%' or exists (select 1 from external_parties w where w.id::text=workspace->>'worker' and w.business_group_id=p_group and lower(w.name) like '%'||lower(p_query)||'%'))
), selected as (
  select * from matching where
    p_filter='All' or (p_filter='Completed' and status='completed')
    or (p_filter='Overdue' and status<>'completed' and due_date<current_date)
    or (p_filter not in('Completed','Overdue') and status<>'completed')
  order by created_at desc,id desc
), page_rows as (
  select * from selected offset greatest(p_offset,0) limit least(greatest(p_limit,1),50)
), drafts as (
  select workspace from production_jobs
  where p_read_jobs and business_group_id=p_group and company_entity_id=p_entity
    and workspace is not null and status='draft'
  order by created_at desc,id desc limit 20
), legacy_rows as (
  select id,stage,status,product_id from production_jobs
  where p_read_jobs and business_group_id=p_group and workspace is null
    and (company_entity_id=p_entity or company_entity_id is null)
  order by created_at desc,id desc limit 20
), totals as (
  select count(*) filter(where status<>'completed')::integer active,
    count(*) filter(where status<>'completed' and due_date<current_date)::integer overdue,
    count(*) filter(where status='completed')::integer completed
  from matching
), selected_total as (select count(*)::integer value from selected), relevant_workers as (
  select distinct nullif(workspace->>'worker','')::uuid id from page_rows
  union select distinct nullif(workspace->>'worker','')::uuid from drafts
), workers as (
  select e.id,e.name,e.phone,e.party_type,e.metadata from external_parties e
  join relevant_workers r on r.id=e.id where e.business_group_id=p_group
), moves as (
  select response_snapshot from operational_idempotency_keys
  where business_id=p_business and operation='production_workspace' and status='committed'
    and response_snapshot->>'action'='move' and response_snapshot->>'entity'=p_entity::text
  order by created_at desc limit 20
)
select jsonb_build_object(
  'jobs',coalesce((select jsonb_agg(workspace order by created_at desc,id desc) from page_rows),'[]'::jsonb),
  'drafts',coalesce((select jsonb_agg(workspace) from drafts),'[]'::jsonb),
  'legacy',coalesce((select jsonb_agg(to_jsonb(l)) from legacy_rows l),'[]'::jsonb),
  'workers',coalesce((select jsonb_agg(to_jsonb(w)) from workers w),'[]'::jsonb),
  'stocks',coalesce((select jsonb_agg(to_jsonb(u)) from inventory_units u where u.company_entity_id=p_entity and u.metadata->>'productionJob' in (select id::text from page_rows) and u.quantity>0),'[]'::jsonb),
  'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'metadata',p.metadata)) from products p where p.business_group_id=p_group and p.id::text in (select item->>'productId' from page_rows j cross join lateral jsonb_array_elements(coalesce(j.workspace->'inputs','[]')||coalesce(j.workspace->'outputs','[]')) item)),'[]'::jsonb),
  'moves',coalesce((select jsonb_agg(response_snapshot) from moves),'[]'::jsonb),
  'counts',(select jsonb_build_object('Active',active,'Overdue',overdue,'Completed',completed) from totals),
  'total',(select value from selected_total),
  'nextCursor',(select case when value>greatest(p_offset,0)+least(greatest(p_limit,1),50) then (greatest(p_offset,0)+least(greatest(p_limit,1),50))::text else null end from selected_total),
  'pageSize',least(greatest(p_limit,1),50)
);
$$;


-- One authoritative lifecycle definition, shared by all home consumers.
-- Credit is inferred only from a committed, server-authorised confirm event.
create or replace function public.sales_workflow_state(p_status text,p_fulfilled boolean,p_due numeric,p_credit boolean)
returns text language sql immutable parallel safe as $$
select case when p_status='confirmed' and p_fulfilled and (p_due<=0 or p_credit) then 'Completed' else 'In progress' end;
$$;

create or replace function public.sales_home_page(
 p_business uuid,p_group uuid,p_entity uuid,p_filter text default 'In progress',p_query text default '',p_offset integer default 0,p_limit integer default 20
) returns jsonb language sql stable security invoker set search_path=public as $$
with matching as (
 select v.id,v.revision,v.status,v.document,v.sale_id,v.updated_at,v.created_at,v.total,v.paid,v.returned,v.fulfilled,
   s.invoice_number,
   sales_workflow_state(v.status,v.fulfilled,v.total-v.returned-v.paid,
     exists(select 1 from sales_visit_events e where e.visit_id=v.id and e.business_id=p_business and e.kind='confirm' and e.payload->>'allowCredit'='true')) lifecycle
 from sales_visits v left join sale_entries s on s.id=v.sale_id and s.business_group_id=p_group
 where v.business_id=p_business and v.company_entity_id=p_entity
   and (p_query='' or v.home_search like '%'||lower(p_query)||'%' or lower(coalesce(s.invoice_number,''))=lower(p_query) or v.id::text=p_query)
   and (v.status='confirmed' or (v.status='active' and (
     jsonb_array_length(coalesce(v.document#>'{document,lines}','[]'))>0
     or coalesce(v.document#>>'{document,h,party}','')<>''
     or coalesce(v.document#>>'{filters,query}','')<>''
     or exists(select 1 from jsonb_each(coalesce(v.document->'context','{}')) c where c.value not in ('null'::jsonb,'false'::jsonb,'""'::jsonb,'0'::jsonb))
     or coalesce(v.document->'reactions','{}')<>'{}'::jsonb
     or jsonb_array_length(coalesce(v.document->'requests','[]'))>0
     or v.document ? 'exchange'
   )))
), selected as (
 select * from matching where p_filter='All' or lifecycle=p_filter
 or (p_filter='To fulfil' and status='confirmed' and not fulfilled)
 or (p_filter='Payment due' and status='confirmed' and total-returned-paid>0)
 order by updated_at desc,id desc
), page_rows as (
 select * from selected offset greatest(p_offset,0) limit least(greatest(p_limit,1),50)
), legacy as (
 select id,invoice_number,customer_name,total,status,created_at from sale_entries
 where business_group_id=p_group and company_entity_id=p_entity and sales_visit_id is null
 and (p_query='' or lower(concat_ws(' ',invoice_number,customer_name,id::text)) like '%'||lower(p_query)||'%')
 order by created_at desc,id desc limit 20
), photos as (
 select p.id,p.metadata->>'thumbnail_url' photo from products p
 where p.business_group_id=p_group and p.id::text in
 (select l->>'pid' from page_rows v cross join lateral jsonb_array_elements(v.document#>'{document,lines}') l)
)
select jsonb_build_object(
 'visits',coalesce((select jsonb_agg(to_jsonb(v) order by v.updated_at desc,v.id desc) from page_rows v),'[]'),
 'drafts','[]'::jsonb,
 'legacy',coalesce((select jsonb_agg(to_jsonb(l)) from legacy l),'[]'),
 'photos',coalesce((select jsonb_object_agg(id,photo) from photos),'{}'),
 'counts',jsonb_build_object('In progress',(select count(*) from matching where lifecycle='In progress'),'Completed',(select count(*) from matching where lifecycle='Completed')),
 'total',(select count(*) from selected),
 'pageSize',least(greatest(p_limit,1),50)
);
$$;
revoke all on function public.sales_workflow_state(text,boolean,numeric,boolean) from public,anon,authenticated;
grant execute on function public.sales_workflow_state(text,boolean,numeric,boolean) to service_role;
revoke all on function public.sales_home_page(uuid,uuid,uuid,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.sales_home_page(uuid,uuid,uuid,text,text,integer,integer) to service_role;
notify pgrst,'reload schema';
commit;
