begin;

create extension if not exists pg_trgm;

alter table public.sales_visits add column if not exists home_search text not null default '';
create or replace function public.set_sales_visit_home_search() returns trigger
language plpgsql set search_path=public as $$
begin
  new.home_search := lower(concat_ws(' ',
    new.document #>> '{document,h,customer_name}',
    new.document #>> '{document,h,mobile}',
    'SAL-' || left(new.id::text, 8),
    new.sale_id::text
  ));
  return new;
end $$;
update public.sales_visits set home_search = lower(concat_ws(' ',
  document #>> '{document,h,customer_name}',
  document #>> '{document,h,mobile}',
  'SAL-' || left(id::text, 8),
  sale_id::text
));
drop trigger if exists sales_visit_home_search_write on public.sales_visits;
create trigger sales_visit_home_search_write before insert or update of document,sale_id
on public.sales_visits for each row execute function public.set_sales_visit_home_search();
create index if not exists sales_visits_home_search_idx
on public.sales_visits using gin(home_search gin_trgm_ops);
create index if not exists sales_visits_home_status_idx
on public.sales_visits(business_id,company_entity_id,status,updated_at desc);
create index if not exists sales_visits_customer_balance_idx
on public.sales_visits(business_id,company_entity_id,customer_id,status);

create or replace function public.sales_customer_balance(
  p_business uuid,p_entity uuid,p_customer uuid,p_exclude uuid default null
) returns numeric language sql stable security invoker set search_path=public as $$
  select coalesce(sum(greatest(total-returned-paid,0)),0)
  from sales_visits where business_id=p_business and company_entity_id=p_entity
    and customer_id=p_customer and status='confirmed' and (p_exclude is null or id<>p_exclude);
$$;

create or replace function public.sales_home_page(
  p_business uuid,
  p_group uuid,
  p_entity uuid,
  p_filter text default 'All',
  p_query text default '',
  p_offset integer default 0,
  p_limit integer default 20
) returns jsonb language sql stable security invoker set search_path=public as $$
with matching as (
  select id,revision,status,document,sale_id,updated_at,created_at,total,paid,returned,fulfilled
  from sales_visits
  where business_id=p_business and company_entity_id=p_entity and status='confirmed'
    and (p_query='' or home_search like '%'||lower(p_query)||'%')
), selected as (
  select * from matching where
    p_filter='All'
    or (p_filter='To fulfil' and not fulfilled)
    or (p_filter='Payment due' and total-returned-paid>0)
  order by updated_at desc,id desc
), page_rows as (
  select * from selected offset greatest(p_offset,0) limit least(greatest(p_limit,1),50)
), draft_rows as (
  select id,revision,status,document,sale_id,updated_at,created_at,total,paid,returned,fulfilled
  from sales_visits
  where business_id=p_business and company_entity_id=p_entity and status='active'
    and (
      jsonb_array_length(coalesce(document #> '{document,lines}','[]'::jsonb))>0
      or document ? 'exchange'
      or coalesce(document #>> '{document,h,party}','')<>''
      or coalesce(document #>> '{filters,query}','')<>''
      or (
        jsonb_typeof(document->'reactions') = 'object'
        and document->'reactions' <> '{}'::jsonb
      )
      or jsonb_array_length(coalesce(document->'requests','[]'::jsonb))>0
    )
  order by updated_at desc,id desc limit 20
), legacy_rows as (
  select id,invoice_number,customer_name,total,status,created_at
  from sale_entries
  where business_group_id=p_group
    and company_entity_id=p_entity and sales_visit_id is null
    and (p_query='' or lower(concat_ws(' ',invoice_number,customer_name,id::text)) like '%'||lower(p_query)||'%')
  order by created_at desc,id desc limit 20
), totals as (
  select count(*)::integer all_count,
    count(*) filter(where not fulfilled)::integer fulfil_count,
    count(*) filter(where total-returned-paid>0)::integer due_count
  from matching
), selected_total as (select count(*)::integer value from selected)
select jsonb_build_object(
  'visits',coalesce((select jsonb_agg(to_jsonb(p) order by updated_at desc,id desc) from page_rows p),'[]'::jsonb),
  'drafts',coalesce((select jsonb_agg(to_jsonb(d) order by updated_at desc,id desc) from draft_rows d),'[]'::jsonb),
  'legacy',coalesce((select jsonb_agg(to_jsonb(l) order by created_at desc,id desc) from legacy_rows l),'[]'::jsonb),
  'counts',(select jsonb_build_object('All',all_count,'To fulfil',fulfil_count,'Payment due',due_count) from totals),
  'total',(select value from selected_total),
  'nextCursor',(select case when value>greatest(p_offset,0)+least(greatest(p_limit,1),50) then (greatest(p_offset,0)+least(greatest(p_limit,1),50))::text else null end from selected_total),
  'pageSize',least(greatest(p_limit,1),50)
);
$$;

alter table public.production_jobs add column if not exists workspace_search text not null default '';
create or replace function public.set_production_workspace_search() returns trigger
language plpgsql set search_path=public as $$
begin
  new.workspace_search := lower(coalesce(new.workspace::text,'')||' '||new.id::text);
  return new;
end $$;
update public.production_jobs set workspace_search=lower(coalesce(workspace::text,'')||' '||id::text);
drop trigger if exists production_workspace_search_write on public.production_jobs;
create trigger production_workspace_search_write before insert or update of workspace
on public.production_jobs for each row execute function public.set_production_workspace_search();
create index if not exists production_workspace_search_idx
on public.production_jobs using gin(workspace_search gin_trgm_ops) where workspace is not null;
create index if not exists production_workspace_home_status_idx
on public.production_jobs(business_group_id,company_entity_id,status,due_date,created_at desc)
where workspace is not null;
create index if not exists production_workspace_custody_idx
on public.inventory_units((metadata->>'productionJob'))
where metadata ? 'productionJob';
create index if not exists production_recent_operations_idx
on public.operational_idempotency_keys(business_id,operation,status,created_at desc);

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
    and (p_query='' or workspace_search like '%'||lower(p_query)||'%')
), selected as (
  select * from matching where
    (p_filter='Completed' and status='completed')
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
  'moves',coalesce((select jsonb_agg(response_snapshot) from moves),'[]'::jsonb),
  'counts',(select jsonb_build_object('Active',active,'Overdue',overdue,'Completed',completed) from totals),
  'total',(select value from selected_total),
  'nextCursor',(select case when value>greatest(p_offset,0)+least(greatest(p_limit,1),50) then (greatest(p_offset,0)+least(greatest(p_limit,1),50))::text else null end from selected_total),
  'pageSize',least(greatest(p_limit,1),50)
);
$$;

create or replace function public.production_stock_search(
  p_group uuid,
  p_entities uuid[],
  p_query text default '',
  p_location uuid default null,
  p_product uuid default null,
  p_mode text default 'available',
  p_offset integer default 0,
  p_limit integer default 25
) returns jsonb language sql stable security invoker set search_path=public as $$
with matches as (
  select u.*,jsonb_build_object(
    'id',p.id,'title',p.title,'business_product_code',coalesce(to_jsonb(p)->>'business_product_code',p.metadata->>'business_product_code'),
    'piece_serial',coalesce(to_jsonb(p)->>'piece_serial',p.metadata->>'piece_serial'),'metadata',p.metadata
  ) product
  from inventory_units u join products p on p.id=u.product_id
  where p.business_group_id=p_group and u.company_entity_id=any(p_entities)
    and (p_location is null or u.location_id=p_location)
    and (p_product is null or u.product_id=p_product)
    and u.quantity>0
    and (
      (p_mode='move' and u.status in('in_stock','reserved','damaged'))
      or (p_mode<>'move' and u.status='in_stock' and not(u.metadata ? 'reservation')
        and nullif(u.metadata->>'condition','') is null and nullif(u.metadata->>'rework','') is null)
    )
    and (p_query='' or lower(concat_ws(' ',u.sku,u.barcode,p.title,coalesce(to_jsonb(p)->>'business_product_code',p.metadata->>'business_product_code'))) like '%'||lower(p_query)||'%')
  order by p.title,u.sku,u.id
), page_rows as (
  select * from matches offset greatest(p_offset,0) limit least(greatest(p_limit,1),50)
)
select jsonb_build_object(
  'rows',coalesce((select jsonb_agg(to_jsonb(r)) from page_rows r),'[]'::jsonb),
  'next',(select case when exists(select 1 from matches offset greatest(p_offset,0)+least(greatest(p_limit,1),50) limit 1)
    then greatest(p_offset,0)+least(greatest(p_limit,1),50) else null end)
);
$$;

create or replace function public.production_product_search(
  p_group uuid,
  p_query text default '',
  p_offset integer default 0,
  p_limit integer default 25
) returns jsonb language sql stable security invoker set search_path=public as $$
with matches as (
  select id,title,
    coalesce(to_jsonb(p)->>'business_product_code',p.metadata->>'business_product_code') as business_product_code,
    coalesce(to_jsonb(p)->>'piece_serial',p.metadata->>'piece_serial') as piece_serial,metadata
  from products p where business_group_id=p_group and status<>'archived'
    and (p_query='' or lower(concat_ws(' ',title,coalesce(to_jsonb(p)->>'business_product_code',p.metadata->>'business_product_code'),sku)) like '%'||lower(p_query)||'%')
  order by title,id
), page_rows as (
  select * from matches offset greatest(p_offset,0) limit least(greatest(p_limit,1),50)
)
select jsonb_build_object(
  'rows',coalesce((select jsonb_agg(to_jsonb(r)) from page_rows r),'[]'::jsonb),
  'next',(select case when exists(select 1 from matches offset greatest(p_offset,0)+least(greatest(p_limit,1),50) limit 1)
    then greatest(p_offset,0)+least(greatest(p_limit,1),50) else null end)
);
$$;

revoke all on function public.sales_home_page(uuid,uuid,uuid,text,text,integer,integer) from public,anon,authenticated;
revoke all on function public.sales_customer_balance(uuid,uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.production_home_page(uuid,uuid,uuid,text,text,integer,integer,boolean) from public,anon,authenticated;
revoke all on function public.production_stock_search(uuid,uuid[],text,uuid,uuid,text,integer,integer) from public,anon,authenticated;
revoke all on function public.production_product_search(uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.sales_home_page(uuid,uuid,uuid,text,text,integer,integer) to service_role;
grant execute on function public.sales_customer_balance(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.production_home_page(uuid,uuid,uuid,text,text,integer,integer,boolean) to service_role;
grant execute on function public.production_stock_search(uuid,uuid[],text,uuid,uuid,text,integer,integer) to service_role;
grant execute on function public.production_product_search(uuid,text,integer,integer) to service_role;

notify pgrst,'reload schema';
commit;
