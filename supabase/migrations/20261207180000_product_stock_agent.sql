begin;

-- Scoped Intelligence cases. Operational inventory, sales, purchases and payments are read only here.
create table public.product_stock_cases (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  entity_id uuid not null references public.company_entities(id),
  location_id uuid not null references public.inventory_locations(id),
  subject text not null check (length(subject) between 1 and 300),
  unit text not null check (length(unit) between 1 and 40),
  kind text not null check (kind in ('replenishment_risk','excess_stock','slow_moving','high_returns','supplier_risk','variant_imbalance','stock_conflict','insufficient_evidence')),
  owner_id uuid not null,
  status text not null default 'open' check (status in ('open','approved','rejected','dismissed','snoozed','resolved')),
  revision int not null default 1,
  fingerprint text not null,
  evidence jsonb not null,
  recommendation jsonb not null,
  snoozed_until timestamptz,
  last_observed_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (business_id,entity_id,location_id,subject,unit,kind)
);
create table public.product_stock_case_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.product_stock_cases(id),
  revision int not null,
  kind text not null check (kind in ('detected','refreshed','approve','reject','dismiss','snooze','resolve','reopen','outcome','handoff')),
  actor_id uuid not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  unique (case_id,revision,kind)
);

-- The owner installs a reviewed policy and optional exact external account mapping out of band.
-- A mapping can name a canonical external-only subject, or bind it to an existing operational product.
create table public.product_stock_policies (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  entity_id uuid not null references public.company_entities(id),
  location_id uuid not null references public.inventory_locations(id),
  subject text not null,
  product_id uuid references public.products(id),
  provider_account text,
  provider_variant text,
  provider_location text,
  authority jsonb not null default '{"stock":"threadflo","sales":"threadflo"}',
  policy jsonb not null default '{}',
  reviewed_at timestamptz not null,
  reviewed_inputs jsonb not null default '{}' check (octet_length(reviewed_inputs::text)<=90000),
  revoked_at timestamptz,
  unique (business_id,entity_id,location_id,subject),
  check ((provider_account is null and provider_variant is null and provider_location is null) or
         (provider_account is not null and provider_variant is not null and provider_location is not null))
);
create index product_stock_cases_branch_idx on public.product_stock_cases(business_id,entity_id,location_id,created_at desc);

do $$
declare name text;
begin
  foreach name in array array['product_stock_cases','product_stock_case_events','product_stock_policies'] loop
    execute format('alter table public.%I enable row level security', name);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', name);
    execute format('grant select on public.%I to service_role', name);
  end loop;
end $$;

-- Bounded snapshot from the exact operational records counted by the existing Reports.
create function public.product_stock_operational(p_business uuid,p_group uuid,p_entity uuid,p_location uuid,p_product uuid,p_from date,p_to date,p_purchase boolean)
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
revoke all on function public.product_stock_operational(uuid,uuid,uuid,uuid,uuid,date,date,boolean) from public,anon,authenticated;
grant execute on function public.product_stock_operational(uuid,uuid,uuid,uuid,uuid,date,date,boolean) to service_role;

create function public.product_stock_detect(p_business uuid,p_entity uuid,p_location uuid,p_subject text,p_unit text,p_kind text,
  p_actor uuid,p_fingerprint text,p_evidence jsonb,p_recommendation jsonb,p_at timestamptz)
returns uuid language plpgsql security invoker set search_path = pg_catalog, public, pg_temp as $$
declare c public.product_stock_cases; change_kind text; earlier_outcome jsonb; previous_learning text;
begin
  if octet_length(p_evidence::text)>300000 or octet_length(p_recommendation::text)>12000
    or not exists (select from public.inventory_locations l join public.company_entities e on e.id=l.company_entity_id
      join public.business_groups g on g.id=e.business_group_id
      where l.id=p_location and e.id=p_entity and l.business_group_id=g.id and (g.id=p_business or g.auth_business_id=p_business))
  then raise exception 'product_stock_scope_invalid'; end if;
  insert into public.product_stock_cases(business_id,entity_id,location_id,subject,unit,kind,owner_id,fingerprint,evidence,recommendation,last_observed_at)
    values(p_business,p_entity,p_location,p_subject,p_unit,p_kind,p_actor,p_fingerprint,p_evidence,p_recommendation,p_at)
    on conflict(business_id,entity_id,location_id,subject,unit,kind) do nothing returning * into c;
  if found then change_kind:='detected';
  else
    select * into strict c from public.product_stock_cases where business_id=p_business and entity_id=p_entity and location_id=p_location
      and subject=p_subject and unit=p_unit and kind=p_kind for update;
    if p_at < c.last_observed_at then return c.id; end if;
    if c.fingerprint = p_fingerprint and not (c.status='snoozed' and c.snoozed_until<=p_at) then
      update public.product_stock_cases set last_observed_at=p_at where id=c.id;
      return c.id;
    end if;
    if c.status='snoozed' and c.snoozed_until>p_at then return c.id; end if;
    select event.payload into earlier_outcome from public.product_stock_case_events event
      where event.case_id=c.id and event.kind='outcome'
        and event.payload->'sourceProfile'->'authority' = p_evidence->'authority'
        and event.payload->'sourceProfile'->'connectedConsent' = p_evidence->'connectedConsent'
        and event.payload->'sourceProfile'->'channelScope' = p_evidence->'channelScope'
      order by event.revision desc limit 1;
    previous_learning := case
      when earlier_outcome is null then null
      when jsonb_typeof(earlier_outcome->'forecastError') <> 'number' then
        'The previous outcome lacked verified demand. Confirm availability and exposure before acting on the next recommendation.'
      when (earlier_outcome->>'forecastError')::numeric > 0 then
        'The earlier forecast exceeded verified demand. Review the new buy against measured sales before changing policy.'
      when (earlier_outcome->>'forecastError')::numeric < 0 then
        'The earlier forecast fell below verified demand. Review the availability history and purchasing constraints before changing policy.'
      else 'The earlier forecast matched the measured horizon. Recheck current constraints before using it again.'
    end;
    update public.product_stock_cases set status='open',snoozed_until=null,revision=revision+1,fingerprint=p_fingerprint,
      evidence=p_evidence,recommendation=case when previous_learning is null then p_recommendation else
        p_recommendation || jsonb_build_object('priorLearning',previous_learning) end,last_observed_at=p_at where id=c.id returning * into c;
    change_kind:='refreshed';
  end if;
  insert into public.product_stock_case_events(case_id,revision,kind,actor_id,payload) values
    (c.id,c.revision,change_kind,p_actor,jsonb_build_object('evidence',c.evidence,'recommendation',c.recommendation,'fingerprint',c.fingerprint));
  return c.id;
end $$;

create function public.product_stock_case_command(p_business uuid,p_entity uuid,p_location uuid,p_id uuid,p_actor uuid,
  p_revision int,p_command text,p_payload jsonb,p_fresh_fingerprint text default null)
returns uuid language plpgsql security invoker set search_path = pg_catalog, public, pg_temp as $$
declare c public.product_stock_cases; next_status text;
begin
  select * into c from public.product_stock_cases where id=p_id and business_id=p_business and entity_id=p_entity and location_id=p_location for update;
  if not found then raise exception 'product_stock_scope_invalid'; end if;
  if c.revision<>p_revision then raise exception 'product_stock_stale' using errcode='40001'; end if;
  if octet_length(p_payload::text)>200000 then raise exception 'product_stock_payload_limit'; end if;
  if p_command in ('approve','handoff') and p_fresh_fingerprint is distinct from c.fingerprint then
    raise exception 'product_stock_stale' using errcode='40001';
  end if;
  next_status := case
    when p_command='approve' and c.status='open' then 'approved'
    when p_command='reject' and c.status='open' then 'rejected'
    when p_command='dismiss' and c.status in ('open','snoozed') then 'dismissed'
    when p_command='snooze' and c.status='open' then 'snoozed'
    when p_command='resolve' and c.status in ('open','approved','snoozed') then 'resolved'
    when p_command='reopen' and c.status in ('rejected','dismissed','snoozed','resolved') then 'open'
    when p_command='outcome' and c.status in ('approved','rejected','resolved') then c.status
    when p_command='handoff' and c.status='approved' and c.recommendation->>'handoff'='advertising'
      and not exists(select from public.product_stock_case_events h where h.case_id=c.id and h.kind='handoff'
        and h.revision > coalesce((select max(e.revision) from public.product_stock_case_events e where e.case_id=c.id and e.kind in ('detected','refreshed')),0))
      then 'approved' end;
  if next_status is null then raise exception 'product_stock_state_invalid' using errcode='22023'; end if;
  if p_command in ('reject','dismiss','resolve') and length(trim(coalesce(p_payload->>'reason',''))) not between 1 and 600 then
    raise exception 'product_stock_reason_required' using errcode='22023'; end if;
  update public.product_stock_cases set revision=revision+1,status=next_status,
    snoozed_until=case when p_command='snooze' then statement_timestamp()+interval '7 days' end where id=c.id returning * into c;
  insert into public.product_stock_case_events(case_id,revision,kind,actor_id,payload)
    values(c.id,c.revision,p_command,p_actor,case when p_command='handoff' then jsonb_build_object(
      'recipient','advertising','context',p_payload-'sourceProfile','sourceProfile',p_payload->'sourceProfile','effect','review_requested','authorizedActions','[]'::jsonb) else p_payload end);
  return c.id;
end $$;
grant insert,update on public.product_stock_cases to service_role;
grant insert on public.product_stock_case_events to service_role;
revoke all on function public.product_stock_detect(uuid,uuid,uuid,text,text,text,uuid,text,jsonb,jsonb,timestamptz),
 public.product_stock_case_command(uuid,uuid,uuid,uuid,uuid,int,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.product_stock_detect(uuid,uuid,uuid,text,text,text,uuid,text,jsonb,jsonb,timestamptz),
 public.product_stock_case_command(uuid,uuid,uuid,uuid,uuid,int,text,jsonb,text) to service_role;
commit;
