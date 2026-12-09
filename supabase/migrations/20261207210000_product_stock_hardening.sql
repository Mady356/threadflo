begin;
set local lock_timeout = '2s';

-- Remove all Intelligence writes and indexes from the posting path. Retain old
-- evidence for audit, but do not use V2 write stamps as evidence of commit order.
drop trigger product_stock_track_unit on public.inventory_units;
drop trigger product_stock_track_sale_line on public.sales_visit_lines;
drop function public.product_stock_track_unit();
drop function public.product_stock_track_sale_line();
drop index public.product_stock_inventory_discovery;

alter table public.product_stock_samples add column read_snapshot text;
create table public.product_stock_scope_heads (
  business_id uuid not null, entity_id uuid not null, location_id uuid not null, subject text not null, unit text not null,
  observed_at timestamptz not null, primary key(business_id,entity_id,location_id,subject,unit)
);
alter table public.product_stock_scope_heads enable row level security;
revoke all on public.product_stock_scope_heads from public,anon,authenticated,service_role;
grant select,insert,update on public.product_stock_scope_heads to service_role;

-- An order line knows its branch and needed-by day, but usually lacks fulfillment
-- location and an exact SKU. Use only scopes the native records can identify.
-- Preserve exact overdue residuals for the projection to flag.
create function public.product_stock_commitment_source(p_business uuid,p_group uuid,p_entity uuid,p_location uuid,
  p_product uuid,p_sku text,p_unit text)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 with valid_scope as (
  select l.id, (select count(*) from inventory_locations x where x.business_group_id=p_group and x.company_entity_id=p_entity)=1 sole
  from inventory_locations l join business_groups g on g.id=l.business_group_id
  where l.id=p_location and l.company_entity_id=p_entity and g.id=p_group and (g.id=p_business or g.auth_business_id=p_business)
 ), orders as (
  select o.id,o.document from sales_orders o where o.business_id=p_business and o.business_group_id=p_group and o.company_entity_id=p_entity
   and o.status='open' and exists(select from valid_scope)
   order by o.id limit 201
 ), matching as (
  select o.id order_id, line->>'id' line_id, o.document->>'neededBy' due,
    greatest(0,(line->>'quantity')::numeric-coalesce((line->>'cancelled')::numeric,0)-coalesce((line->>'invoiced')::numeric,0)) demand
  from orders o cross join lateral jsonb_array_elements(o.document->'lines') line
  where line->>'productId'=p_product::text and line->>'unit'=p_unit and line->>'kind'='ready'
 ), allocations as (
  select m.*, coalesce(r.covered,0) covered, coalesce(r.uncertain,false) uncertain
  from matching m left join lateral(
   select sum(least(u.quantity,r.quantity-r.invoiced_quantity)) filter(where u.status='reserved' and r.quantity>r.invoiced_quantity
       and u.product_id=p_product and u.metadata->>'unit'=p_unit and u.metadata->>'salesOrder'=m.order_id::text
       and u.metadata->>'salesOrderLine'=m.line_id and u.quantity>=r.quantity-r.invoiced_quantity) covered,
     bool_or(u.status<>'reserved' or u.product_id<>p_product or u.metadata->>'unit' is distinct from p_unit
       or u.metadata->>'salesOrder' is distinct from m.order_id::text or u.metadata->>'salesOrderLine' is distinct from m.line_id
       or u.quantity<r.quantity-r.invoiced_quantity) uncertain
   from sales_order_reservations r join inventory_units u on u.id=r.stock_id
   where r.order_id=m.order_id and r.line_id::text=m.line_id and r.business_id=p_business and r.company_entity_id=p_entity and u.company_entity_id=p_entity
     and r.status='held' and r.quantity>r.invoiced_quantity
  ) r on true
 ), pending as (
   select a.*, greatest(0,demand-covered) residual,
    (p_sku is null and s.sole and (due ~ '^\d{4}-\d{2}-\d{2}$') and not uncertain) assignable
   from allocations a cross join valid_scope s where a.demand>a.covered or a.uncertain
   order by a.order_id,a.line_id limit 81
 )
 select jsonb_build_object('complete',exists(select from valid_scope) and (select count(*) from orders)<=200
   and (select count(*) from pending)<=80 and not exists(select from pending where assignable is distinct from true),
   'entries',coalesce((select jsonb_agg(jsonb_build_object('id',order_id::text||':'||line_id,'quantity',residual,'on',due,'alreadyReserved',false)
     order by order_id,line_id) from (select * from pending where assignable and residual>0 limit 80) dated),'[]'),
   'unallocated', (select count(*) from pending where assignable is distinct from true));
 $$;

-- Only structured controlled return conditions/reasons flow into Intelligence.
-- Unknown/free-text reasons stay at their existing protected source.
create function public.product_stock_return_source(p_business uuid,p_group uuid,p_entity uuid,p_location uuid,
  p_product uuid,p_sku text,p_unit text,p_from date,p_to date)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select coalesce(jsonb_agg(to_jsonb(s) order by s.at desc,s.id),'[]')
 from (
  select rr.id,r.id return_id,rr.quantity,r.created_at at,
    case when lower(btrim(r.reason)) in ('damaged','defective','wrong item','wrong size','size','fit','quality','changed mind','not as described')
      then lower(btrim(r.reason)) else null end reason,
    case when lower(btrim(r.condition)) in ('resellable','damaged','defective','unsellable') then lower(btrim(r.condition)) else null end condition
  from sales_return_resolutions rr join sales_returns r on r.id=rr.return_id
   join sales_visit_lines l on l.id=rr.line_id and l.visit_id=rr.visit_id
   join sales_visits v on v.id=rr.visit_id
  where v.business_id=p_business and v.business_group_id=p_group and v.company_entity_id=p_entity and v.location_id=p_location
    and r.business_group_id=p_group and r.product_id=p_product and r.status='posted' and l.product_id=p_product
    and l.snapshot->>'unit'=p_unit and (p_sku is null or l.snapshot->>'sku'=p_sku)
    and r.created_at>=p_from::timestamp at time zone 'UTC' and r.created_at<p_to::timestamp at time zone 'UTC'
  order by r.created_at desc,rr.id limit 31
 ) s;
 $$;

-- An invoiced piece awaiting handover is customer custody, even while its
-- physical row is still marked reserved. Sales uses these same custody markers.
create or replace function public.product_stock_operational(p_business uuid,p_group uuid,p_entity uuid,p_location uuid,p_product uuid,p_from date,p_to date,p_purchase boolean)
returns jsonb language sql stable security invoker set search_path = pg_catalog, public, pg_temp as $$
 with actual_product as (
   select id,title,category,design_id,supplier_id,internal_code,created_at
   from public.products where id=p_product and business_group_id=p_group and current_entity_id=p_entity
   and exists (select from public.company_entities where id=p_entity and business_group_id=p_group)
   and exists (select from public.business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
   and exists (select from public.inventory_locations where id=p_location and company_entity_id=p_entity and business_group_id=p_group)
 ), selected_stock as (
   select u.id,u.sku,u.quantity,u.status,u.cost_price,u.received_date,u.metadata->>'unit' unit,
          coalesce(u.metadata->>'reservation','') not in ('','false','0') reserved,
          coalesce(u.metadata->>'condition','') not in ('','false','0') held,
          u.updated_at
   from public.inventory_units u join actual_product p on p.id=u.product_id
   where u.company_entity_id=p_entity and u.location_id=p_location and u.quantity>0
     and u.status in ('in_stock','reserved','damaged','in_production')
     and coalesce(u.metadata->>'salesVisit','')='' and coalesce(u.metadata->>'salesLine','')=''
   order by u.id limit 2001
 ), window_bills as (
   select distinct on (s.sales_visit_id,case when s.sales_visit_id is null then s.id end) s.id,s.sales_visit_id,s.sale_date,v.location_id
   from public.sale_entries s left join public.sales_visits v on v.id=s.sales_visit_id and v.business_id=p_business and v.company_entity_id=p_entity
   where exists(select from actual_product) and s.business_group_id=p_group and s.company_entity_id=p_entity
     and s.status in ('confirmed','returned') and s.sale_date>=p_from and s.sale_date<p_to and (v.location_id=p_location or v.id is null)
   order by s.sales_visit_id,case when s.sales_visit_id is null then s.id end,s.sale_date,s.id limit 2001
 ), lines as (
   select l.id,l.visit_id,b.sale_date,l.snapshot->>'unit' unit,l.snapshot->>'sku' sku,l.quantity,l.returned,l.total,l.product_id
   from public.sales_visit_lines l join window_bills b on b.sales_visit_id=l.visit_id and b.location_id=p_location
   where l.product_id=p_product or l.product_id is null
   order by l.id limit 2001
 ), movements as (
   select m.id,m.movement_type,m.created_at,m.related_entity_id
   from public.inventory_movements m join actual_product p on p.id=m.product_id
   where m.business_group_id=p_group and (m.from_location_id=p_location or m.to_location_id=p_location)
   order by m.created_at desc,m.id limit 30
 ), receipts as (
   select pe.id,pe.invoice_date,pe.supplier_id
   from public.purchase_entries pe
   where p_purchase and pe.business_group_id=p_group and pe.company_entity_id=p_entity
     and exists (select from public.purchase_line_items pl join actual_product p on p.id=pl.product_id where pl.purchase_entry_id=pe.id)
   order by pe.invoice_date desc,pe.id limit 20
 )
 select jsonb_build_object('product',(select to_jsonb(p) from actual_product p),
   'stock',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from selected_stock s),'[]'),
   'lines',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from lines l),'[]'),
   'movements',coalesce((select jsonb_agg(to_jsonb(m) order by m.created_at desc) from movements m),'[]'),
   'receipts',coalesce((select jsonb_agg(to_jsonb(r) order by r.invoice_date desc) from receipts r),'[]'),
   'billCount',(select count(*) from window_bills where location_id=p_location),
   'incomplete',exists(select from window_bills b where b.location_id is null or not exists(select from public.sales_visit_lines l where l.visit_id=b.sales_visit_id))
     or exists(select from lines where product_id is null),
   'truncated',(select count(*)>2000 from selected_stock) or (select count(*)>2000 from window_bills) or (select count(*)>2000 from lines));
$$;

-- STABLE calls share the initiating statement's read snapshot at READ COMMITTED.
create function public.product_stock_native_read(p_business uuid,p_group uuid,p_entity uuid,p_location uuid,
  p_product uuid,p_sku text,p_unit text,p_from date,p_to date,p_purchase boolean)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select jsonb_build_object('observed_at',statement_timestamp(),'snapshot',pg_current_snapshot()::text,
  'operational',public.product_stock_operational(p_business,p_group,p_entity,p_location,p_product,p_from,p_to,p_purchase),
  'audit',public.product_stock_sales_audit(p_business,p_group,p_entity,p_location,p_from,p_to),
  'commitments',public.product_stock_commitment_source(p_business,p_group,p_entity,p_location,p_product,p_sku,p_unit),
  'returns',public.product_stock_return_source(p_business,p_group,p_entity,p_location,p_product,p_sku,p_unit,p_from,p_to),
  'receipts',case when p_purchase then public.product_stock_receipt_evidence(p_business,p_group,p_entity,p_location,p_product,p_sku,p_unit) end,
  'stock_purchase_ids',case when p_purchase then (select coalesce(jsonb_agg(receipt.id),'[]') from (
    select distinct r.purchase_id id from inventory_units u
     join purchase_invoice_receipts r on r.purchase_id::text=u.metadata->>'purchaseId' and r.business_id=p_business and r.business_group_id=p_group
     where u.company_entity_id=p_entity and u.location_id=p_location and u.product_id=p_product and u.metadata->>'unit'=p_unit
       and (p_sku is null or u.sku=p_sku)
     order by r.purchase_id limit 2001
  ) receipt) else '[]'::jsonb end);
 $$;

create function public.product_stock_peer_scopes(p_group uuid,p_entity uuid,p_location uuid,p_product uuid,p_unit text,p_sku text)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select coalesce(jsonb_agg(k.sku order by k.sku),'[]') from (
  select distinct u.sku from inventory_units u join products p on p.id=u.product_id
   join inventory_locations l on l.id=u.location_id and l.company_entity_id=u.company_entity_id and l.business_group_id=p_group
  where u.product_id=p_product and u.location_id=p_location and u.company_entity_id=p_entity and p.business_group_id=p_group
    and u.metadata->>'unit'=p_unit and u.sku<>p_sku and u.sku ~ '^[a-zA-Z0-9_. -]{1,100}$'
  order by u.sku limit 5
 ) k;
 $$;

create or replace function public.product_stock_catalogue(p_business uuid,p_group uuid,p_entity uuid,p_location uuid,
 p_after_subject text,p_after_unit text,p_limit int,p_leaf boolean,p_dirty_after timestamptz default null,p_dirty_through timestamptz default null)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 with scoped as (
  select l.id from inventory_locations l join company_entities e on e.id=l.company_entity_id
    join business_groups g on g.id=e.business_group_id
   where l.id=p_location and e.id=p_entity and l.business_group_id=p_group and g.id=p_group and (g.id=p_business or g.auth_business_id=p_business)
 ), units as (
   select distinct p.id,p.title,u.sku,u.metadata->>'unit' unit
   from inventory_units u join scoped v on v.id=u.location_id join products p on p.id=u.product_id
   where p_dirty_after is null and p.business_group_id=p_group and p.current_entity_id=p_entity and u.company_entity_id=p_entity
     and length(coalesce(u.sku,''))<=100 and length(u.metadata->>'unit') between 1 and 40
     and u.metadata->>'unit' ~ '^[[:alnum:] ./_-]{1,40}$'
 ), local_options as (
   select id::text||case when nullif(sku,'') is not null and sku ~ '^[a-zA-Z0-9_. -]{1,100}$' then '|'||sku else '' end subject,
     title||case when nullif(sku,'') is not null and sku ~ '^[a-zA-Z0-9_. -]{1,100}$' then ' · '||sku else '' end title,unit
   from units
   where not p_leaf or nullif(sku,'') is not null or not exists(select 1 from units v where v.id=units.id and v.unit=units.unit and nullif(v.sku,'') is not null)
   union
   select id::text,title,unit from units where not p_leaf
 ), options as (
   select * from local_options
   union
   select p.subject,'Reviewed channel item · '||replace(p.subject,'online:',''),'unit'
    from product_stock_policies p join scoped s on s.id=p.location_id
    where p_dirty_after is null and p.business_id=p_business and p.entity_id=p_entity and p.revoked_at is null and p.provider_account is not null
      and (not p_leaf or p.product_id is null or p.subject in (select subject from local_options))
   union
   select c.subject,'Previously observed scope',c.unit
   from product_stock_cases c join scoped s on s.id=c.location_id
   where p_leaf and c.business_id=p_business and c.entity_id=p_entity
    and (position('|' in c.subject)>0 or c.subject like 'online:%'
      or not exists(select from local_options u where u.unit=c.unit and split_part(u.subject,'|',1)=c.subject and position('|' in u.subject)>0))

 ), grouped as (
   select subject,unit,min(title) title from options where (subject,unit)>(p_after_subject,p_after_unit)
   group by subject,unit order by subject,unit limit least(101,greatest(1,p_limit))
 )
 select coalesce(jsonb_agg(to_jsonb(grouped) order by subject,unit),'[]') from grouped;
 $$;

create or replace function public.product_stock_schedule(p_limit int)
 returns integer language sql security invoker set search_path=pg_catalog,public,pg_temp as $$
 with latest as (
   select distinct on (r.business_id,r.entity_id) r.business_id,r.entity_id,r.actor_id,r.settings
   from product_stock_reviews r where r.audience='branch' and r.subject='*'
   order by r.business_id,r.entity_id,r.revision desc
 ), eligible as (
   select p.*,l.id location_id,prev.finished_at,
     (select count(*) from product_stock_runs busy where busy.business_id=p.business_id and busy.automatic and busy.status in ('queued','running')) active,
     row_number() over(partition by p.business_id order by prev.finished_at nulls first,l.id) position
   from latest p join inventory_locations l on l.company_entity_id=p.entity_id
   join company_entities e on e.id=p.entity_id and e.business_group_id=l.business_group_id
   join user_profiles u on u.user_id=p.actor_id and u.business_id=p.business_id and u.role in ('owner','admin')
   left join lateral(select max(r.finished_at) finished_at from product_stock_runs r where r.business_id=p.business_id
    and r.entity_id=p.entity_id and r.location_id=l.id and r.status in ('complete','paused') and r.mode='full') prev on true
   where p.settings->>'monitoring'='true' and not exists(select from entity_access a where a.user_id=p.actor_id and a.company_entity_id=p.entity_id
     and (a.permissions->>'view'='false' or a.permissions->>'sales_entry'='false' or a.permissions->>'view_product_ledger'='false'))
     and (prev.finished_at is null or prev.finished_at<clock_timestamp()-interval '1 day')
     and not exists(select from product_stock_runs r where r.business_id=p.business_id and r.entity_id=p.entity_id and r.location_id=l.id and r.status in ('queued','running'))
 ), candidates as (
  select * from eligible where position<=greatest(0,2-active) order by position,finished_at nulls first,business_id,location_id limit least(50,greatest(1,p_limit))
 ), inserted as (
   insert into product_stock_runs(business_id,entity_id,location_id,actor_id,automatic,mode)
   select business_id,entity_id,location_id,actor_id,true,'full' from candidates
   on conflict(business_id,entity_id,location_id) where status in ('queued','running') do nothing returning 1
 ) select count(*)::integer from inserted;
 $$;
create or replace function public.product_stock_history_source(p_business uuid,p_entity uuid,p_location uuid,p_subject text,p_unit text,p_authority text,p_as_of timestamptz)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 with samples as (
  select id,available,observed_at,known_at,coverage,source_ids from product_stock_samples
    where business_id=p_business and entity_id=p_entity and location_id=p_location and subject=p_subject and unit=p_unit and authority=p_authority
      and coverage='point' and observed_at>=p_as_of-interval '182 days' and known_at<=p_as_of order by observed_at desc limit 550
 ), days as (
  select id,day,known_at,evidence from product_stock_days
   where business_id=p_business and entity_id=p_entity and location_id=p_location and subject=p_subject and unit=p_unit and authority=p_authority
     and day>=(p_as_of at time zone 'UTC')::date-180 and known_at<=p_as_of order by known_at desc,day desc limit 900
 )
 select jsonb_build_object('samples',coalesce((select jsonb_agg(to_jsonb(samples)) from samples),'[]'),
  'days',coalesce((select jsonb_agg(to_jsonb(days)) from days),'[]'));
 $$;

-- Existing dirty runs are restartable through a fresh full keyset pass.
update public.product_stock_runs set mode='full',dirty_after=null,cursor_subject='',cursor_unit='',status='queued',lease=null,lease_until=null
 where mode='dirty' and status in ('queued','running');

create or replace function public.product_stock_observe(p_business uuid,p_entity uuid,p_location uuid,p_subject text,p_unit text,
 p_actor uuid,p_at timestamptz,p_authority text,p_sample jsonb,p_days jsonb,p_profile jsonb,p_findings jsonb,p_evaluable jsonb,
 p_run uuid default null,p_lease uuid default null)
 returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
 declare r product_stock_runs;c product_stock_cases; entry jsonb; newstate text; ids jsonb:='[]'; caseid uuid; latest timestamptz;
 begin
  if p_run is not null then
   select * into r from product_stock_runs where id=p_run and business_id=p_business and entity_id=p_entity and location_id=p_location
    and actor_id=p_actor and lease=p_lease and lease_until>=clock_timestamp() for update;
   if not found then raise exception 'product_stock_lease_lost' using errcode='40001'; end if;
  end if;
  if not exists(select from user_profiles u where u.user_id=p_actor and u.business_id=p_business and u.role in ('owner','admin','manager'))
    or exists(select from entity_access a where a.user_id=p_actor and a.company_entity_id=p_entity
      and (a.permissions->>'view'='false' or a.permissions->>'sales_entry'='false' or a.permissions->>'view_product_ledger'='false'))
  then raise exception 'product_stock_permission_revoked' using errcode='42501'; end if;
  if octet_length(p_profile::text)>300000 or octet_length(p_days::text)>130000 or jsonb_array_length(p_findings)>8 then
   raise exception 'product_stock_payload_limit';
  end if;
  if r.automatic and not coalesce((
    select settings->>'monitoring'='true' from product_stock_reviews
      where business_id=p_business and entity_id=p_entity and audience='branch' and subject='*' order by revision desc limit 1
  ),false) then raise exception 'product_stock_permission_revoked' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|',p_business,p_entity,p_location,p_subject,p_unit),0));
  select observed_at into latest from product_stock_scope_heads where business_id=p_business and entity_id=p_entity
    and location_id=p_location and subject=p_subject and unit=p_unit;
  if latest is not null and p_at<=latest then
    if p_run is not null then update product_stock_runs set checked_count=checked_count+1,cursor_subject=p_subject,cursor_unit=p_unit where id=p_run; end if;
    if p_run is null and p_at=latest then
     select coalesce(jsonb_agg(saved.id order by finding.position),'[]') into ids
     from jsonb_array_elements(p_findings) with ordinality as finding(decision,position)
     join product_stock_cases saved on saved.business_id=p_business and saved.entity_id=p_entity and saved.location_id=p_location
       and saved.subject=p_subject and saved.unit=p_unit and saved.kind=finding.decision->>'kind' and saved.condition_state='present';
    end if;
    return ids;
  end if;
  insert into product_stock_scope_heads values(p_business,p_entity,p_location,p_subject,p_unit,p_at)
    on conflict(business_id,entity_id,location_id,subject,unit) do update set observed_at=excluded.observed_at;
  if p_sample is not null then
   insert into product_stock_samples(business_id,entity_id,location_id,subject,unit,authority,available,observed_at,known_at,coverage,source_ids,read_snapshot)
   values(p_business,p_entity,p_location,p_subject,p_unit,p_authority,(p_sample->>'available')::numeric,
      coalesce((p_sample->>'observed_at')::timestamptz,p_at),clock_timestamp(),
      case when p_sample->>'coverage'='point' then 'point' else 'unknown' end,p_sample->'source_ids',p_sample->>'snapshot')
   on conflict do nothing;
  end if;
  for entry in select value from jsonb_array_elements(p_days) loop
   if entry->>'version' is distinct from 'stock-observation-v3' or entry->>'availability' not in ('unknown','partial')
     then raise exception 'product_stock_unsupported_continuity'; end if;
   insert into product_stock_days(business_id,entity_id,location_id,subject,unit,authority,day,known_at,evidence)
   select p_business,p_entity,p_location,p_subject,p_unit,p_authority,(entry->>'date')::date,clock_timestamp(),entry
   where (select d.evidence from product_stock_days d where d.business_id=p_business and d.entity_id=p_entity and d.location_id=p_location
      and d.subject=p_subject and d.unit=p_unit and d.authority=p_authority and d.day=(entry->>'date')::date
      order by known_at desc limit 1) is distinct from entry;
  end loop;
  for entry in select value from jsonb_array_elements(p_findings) loop
   caseid:=public.product_stock_detect(p_business,p_entity,p_location,p_subject,p_unit,entry->>'kind',p_actor,
          entry->>'fingerprint',p_profile,entry->'decision',p_at);
   update product_stock_cases set condition_state='present',revision=revision+1,
     status=case when status='approved' then 'open' else status end
     where id=caseid and last_observed_at<=p_at and condition_state<>'present' returning * into c;
   if found then
    insert into product_stock_case_events(case_id,revision,kind,actor_id,payload)
     values(c.id,c.revision,'condition',p_actor,jsonb_build_object('condition','present'));
   end if;
   ids:=ids||to_jsonb(caseid);
  end loop;
  for c in select * from product_stock_cases where business_id=p_business and entity_id=p_entity and location_id=p_location
    and subject=p_subject and unit=p_unit and last_observed_at<=p_at
    and not (ids ? id::text) for update loop
   newstate:=case when p_evaluable ? c.kind then 'clear' else 'unavailable' end;
   if c.condition_state=newstate then
     update product_stock_cases set last_observed_at=p_at where id=c.id; continue;
   end if;
   update product_stock_cases set condition_state=newstate,last_observed_at=p_at,revision=c.revision+1 where id=c.id;
   insert into product_stock_case_events(case_id,revision,kind,actor_id,payload)
    values(c.id,c.revision+1,'condition',p_actor,jsonb_build_object('condition',newstate));
  end loop;
  if p_run is not null then
    update product_stock_runs set checked_count=checked_count+1,cursor_subject=p_subject,cursor_unit=p_unit where id=p_run;
  end if;
  return ids;
 end $$;

-- Bounded maintenance is callable, never scheduled by this migration. Cases retain their original evidence.
create function public.product_stock_prune_points(p_before timestamptz,p_limit int)
 returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
 declare samples int; days int;
 begin
  if p_before is null or p_before>clock_timestamp()-interval '190 days' then raise exception 'product_stock_retention_floor'; end if;
  delete from product_stock_samples where id in (
   select id from product_stock_samples where observed_at<p_before order by observed_at,id limit least(1000,greatest(1,p_limit)));
  get diagnostics samples=row_count;
  delete from product_stock_days where id in (
   select id from product_stock_days where day<(p_before at time zone 'UTC')::date order by day,id limit least(1000,greatest(1,p_limit)));
  get diagnostics days=row_count;
  return jsonb_build_object('samples',samples,'days',days);
 end $$;
grant delete on public.product_stock_samples,public.product_stock_days to service_role;
create index product_stock_samples_retention on public.product_stock_samples(observed_at,id);
create index product_stock_days_retention on public.product_stock_days(day,id);

-- Sales permits only one active hold per stock ID. Compare the exact remaining
-- quantity after invoicing with that same lot inside one statement snapshot.
create or replace function public.product_stock_order_allocations(
 p_business uuid,p_entity uuid,p_location uuid,p_product uuid,p_sku text,p_unit text
)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select coalesce(jsonb_agg(to_jsonb(scoped) order by scoped.created_at,scoped.id),'[]')
 from (
   select r.id,r.order_id,r.line_id,u.id stock_id,r.quantity-r.invoiced_quantity held,
     u.quantity lot_quantity,
     case when u.quantity>=0 then u.quantity<r.quantity-r.invoiced_quantity end quantity_mismatch,
     u.status stock_state,coalesce(u.metadata->>'condition','') not in ('','false','0') condition_hold,
     greatest(u.updated_at,r.created_at) observed_at,r.created_at
   from sales_order_reservations r
   join inventory_units u on u.id=r.stock_id and u.company_entity_id=r.company_entity_id
   join inventory_locations l on l.id=u.location_id and l.company_entity_id=r.company_entity_id
   join company_entities e on e.id=r.company_entity_id and e.business_group_id=l.business_group_id
   join business_groups g on g.id=e.business_group_id and (g.id=p_business or g.auth_business_id=p_business)
   join products p on p.id=u.product_id and p.business_group_id=g.id and p.current_entity_id=e.id
   join sales_orders o on o.id=r.order_id and o.business_id=r.business_id
     and o.company_entity_id=e.id and o.business_group_id=g.id
   where r.business_id=p_business and r.company_entity_id=p_entity and r.status='held' and r.quantity>r.invoiced_quantity
     and u.location_id=p_location and u.product_id=p_product and u.metadata->>'unit'=p_unit and (p_sku is null or u.sku=p_sku)
     and exists (select from jsonb_array_elements(o.document->'lines') as line where line->>'id'=r.line_id::text)
   order by r.created_at,r.id limit 26
 ) scoped;
 $$;

do $$
declare f regprocedure;
begin
 for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in
 ('product_stock_commitment_source','product_stock_native_read','product_stock_return_source','product_stock_peer_scopes','product_stock_prune_points') loop
  execute format('revoke all on function %s from public,anon,authenticated',f);
  execute format('grant execute on function %s to service_role',f);
 end loop;
end $$;
commit;
