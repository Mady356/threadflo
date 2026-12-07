begin;

alter table public.product_stock_cases add column condition_state text not null default 'present'
  check (condition_state in ('present','clear','unavailable'));
alter table public.product_stock_case_events drop constraint product_stock_case_events_kind_check;
alter table public.product_stock_case_events add constraint product_stock_case_events_kind_check
  check (kind in ('detected','refreshed','approve','reject','dismiss','snooze','resolve','reopen','outcome','handoff','condition','handoff_response'));

create table public.product_stock_reviews (
  business_id uuid not null references public.businesses(id),
  entity_id uuid not null references public.company_entities(id),
  policy_id uuid not null,
  revision integer not null check(revision>0),
  audience text not null check(audience in ('branch','category','supplier','product')),
  subject text not null,
  settings jsonb not null check(octet_length(settings::text)<=15000),
  actor_id uuid not null,
  effective_at timestamptz not null default clock_timestamp(),
  primary key (policy_id,revision)
);
create index product_stock_reviews_lookup on public.product_stock_reviews(business_id,entity_id,audience,subject,revision desc);

create table public.product_stock_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  entity_id uuid not null references public.company_entities(id),
  location_id uuid not null references public.inventory_locations(id),
  actor_id uuid not null,
  status text not null default 'queued' check(status in ('queued','running','complete','paused')),
  automatic boolean not null default false,
  mode text not null default 'full' check(mode in ('full','dirty')),
  dirty_after timestamptz,
  cursor_subject text not null default '',
  cursor_unit text not null default '',
  checked_count int not null default 0,
  failure_count int not null default 0,
  due_at timestamptz not null default now(),
  lease uuid,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index product_stock_run_one_active on public.product_stock_runs(business_id,entity_id,location_id)
 where status in ('queued','running');
create index product_stock_run_claim on public.product_stock_runs(due_at,id) where status in ('queued','running');

create table public.product_stock_transitions (
  id bigint generated always as identity primary key,
  entity_id uuid not null, location_id uuid not null, product_id uuid not null, sku text, unit text not null,
  stock_id uuid not null, tx bigint not null default txid_current(), delta numeric not null check(delta<>0), recorded_at timestamptz not null
);
create index product_stock_transitions_window on public.product_stock_transitions(entity_id,location_id,product_id,recorded_at,id);

create table public.product_stock_samples (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null, entity_id uuid not null, location_id uuid not null, subject text not null, unit text not null,
  authority text not null, available numeric check(available>=0), observed_at timestamptz not null, known_at timestamptz not null,
  source_ids jsonb not null default '[]',
  coverage text not null check(coverage in ('reconciled','point','unknown')),
  unique(business_id,entity_id,location_id,subject,unit,authority,observed_at)
);
create index product_stock_samples_lookup on public.product_stock_samples(business_id,entity_id,location_id,subject,unit,authority,observed_at desc);

create table public.product_stock_days (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null, entity_id uuid not null, location_id uuid not null, subject text not null, unit text not null,
  authority text not null, day date not null, known_at timestamptz not null default clock_timestamp(), evidence jsonb not null,
  unique(business_id,entity_id,location_id,subject,unit,authority,day,known_at)
);
create index product_stock_days_lookup on public.product_stock_days(business_id,entity_id,location_id,subject,unit,authority,day,known_at desc);

create table public.product_stock_dirty (
  entity_id uuid not null,location_id uuid not null,subject text not null,unit text not null,
  changed_at timestamptz not null default clock_timestamp(),
  primary key(entity_id,location_id,subject,unit)
);

create table public.product_customer_observations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null, entity_id uuid not null, location_id uuid not null, subject text not null, unit text not null,
  actor_id uuid not null, observed_at timestamptz not null default now(),
  kind text not null check(kind in ('unavailable_request','preference','product_question','declined','alternative','feedback')),
  request_id uuid not null,
  unique(business_id,actor_id,request_id)
);
create index product_customer_observations_scope on public.product_customer_observations(business_id,entity_id,location_id,subject,unit,observed_at desc);

do $$
declare t text;
begin
  foreach t in array array['product_stock_reviews','product_stock_runs','product_stock_transitions','product_stock_samples','product_stock_days','product_stock_dirty','product_customer_observations'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
    execute format('grant select on public.%I to service_role',t);
  end loop;
end $$;
grant insert on public.product_stock_reviews,public.product_stock_samples,public.product_stock_days,public.product_customer_observations to service_role;
grant insert,update on public.product_stock_runs,public.product_stock_dirty to service_role;

-- As an operational trigger only. The original stock row stays the system of record.
-- No scanning, API calls, or foreign business data in the transaction.
create function public.product_stock_track_unit() returns trigger language plpgsql security definer
 set search_path=pg_catalog,pg_temp as $$
declare a public.inventory_units; b public.inventory_units; av numeric:=0; bv numeric:=0; t timestamptz:=clock_timestamp();
begin
  if tg_op<>'INSERT' then a:=old; end if;
  if tg_op<>'DELETE' then b:=new; end if;
  if a.status='in_stock' and a.quantity>0 and coalesce(a.metadata->>'reservation','') in ('','false','0') and
     coalesce(a.metadata->>'condition','') in ('','false','0') then av:=a.quantity; end if;
  if b.status='in_stock' and b.quantity>0 and coalesce(b.metadata->>'reservation','') in ('','false','0') and
     coalesce(b.metadata->>'condition','') in ('','false','0') then bv:=b.quantity; end if;
  if tg_op='UPDATE' and av=bv and (a.company_entity_id,a.location_id,a.product_id,a.sku,a.metadata->>'unit',a.status,a.cost_price)
    is not distinct from (b.company_entity_id,b.location_id,b.product_id,b.sku,b.metadata->>'unit',b.status,b.cost_price) then return null; end if;
  if tg_op='UPDATE' and (a.company_entity_id,a.location_id,a.product_id,a.sku,a.metadata->>'unit')
    is not distinct from (b.company_entity_id,b.location_id,b.product_id,b.sku,b.metadata->>'unit') then av:=av-bv; bv:=0; end if;
  insert into public.product_stock_transitions(entity_id,location_id,product_id,sku,unit,stock_id,delta,recorded_at)
   select v.entity_id,v.location_id,v.product_id,v.sku,v.unit,v.stock_id,v.delta,t
   from (values (a.company_entity_id,a.location_id,a.product_id,a.sku,a.metadata->>'unit',a.id,-av),
                (b.company_entity_id,b.location_id,b.product_id,b.sku,b.metadata->>'unit',b.id,bv))
     v(entity_id,location_id,product_id,sku,unit,stock_id,delta)
   where v.delta<>0 and length(v.unit) between 1 and 40 and length(coalesce(v.sku,''))<=100 and v.product_id is not null and v.entity_id is not null and v.location_id is not null;
  insert into public.product_stock_dirty(entity_id,location_id,subject,unit,changed_at)
   select distinct v.entity_id,v.location_id,v.product_id::text||case when nullif(v.sku,'') is not null then '|'||v.sku else '' end,v.unit,t
   from (values(a.company_entity_id,a.location_id,a.product_id,a.sku,a.metadata->>'unit'),
               (b.company_entity_id,b.location_id,b.product_id,b.sku,b.metadata->>'unit')) v(entity_id,location_id,product_id,sku,unit)
   where length(v.unit) between 1 and 40 and length(coalesce(v.sku,''))<=100 and v.product_id is not null and v.entity_id is not null and v.location_id is not null
   order by 1,2,3,4
   on conflict(entity_id,location_id,subject,unit) do update set changed_at=greatest(product_stock_dirty.changed_at,excluded.changed_at);
  return null;
end $$;
revoke all on function public.product_stock_track_unit() from public,anon,authenticated,service_role;
create trigger product_stock_track_unit after insert or update or delete on public.inventory_units
 for each row execute function public.product_stock_track_unit();

create index product_stock_inventory_discovery on public.inventory_units(company_entity_id,location_id,product_id,sku,(metadata->>'unit'))
 where length(coalesce(sku,''))<=100 and length(metadata->>'unit') between 1 and 40;
create index product_stock_dirty_time on public.product_stock_dirty(entity_id,location_id,changed_at);

-- The settled line itself remains authoritative. Queue its exact scope on a local sale or correction.
create function public.product_stock_track_sale_line() returns trigger language plpgsql security definer
 set search_path=pg_catalog,pg_temp as $$
declare a public.sales_visit_lines; b public.sales_visit_lines;
begin
  if tg_op<>'INSERT' then a:=old; end if;
  if tg_op<>'DELETE' then b:=new; end if;
  if tg_op='UPDATE' and (a.visit_id,a.product_id,a.quantity,a.returned,a.total,a.snapshot->>'sku',a.snapshot->>'unit') is not distinct from
     (b.visit_id,b.product_id,b.quantity,b.returned,b.total,b.snapshot->>'sku',b.snapshot->>'unit') then return null; end if;
  insert into public.product_stock_dirty(entity_id,location_id,subject,unit)
   select distinct visit.company_entity_id,visit.location_id,line.product_id::text||
     case when nullif(line.sku,'') is not null then '|'||line.sku else '' end,line.unit
   from (values(a.visit_id,a.product_id,a.snapshot->>'sku',a.snapshot->>'unit'),
               (b.visit_id,b.product_id,b.snapshot->>'sku',b.snapshot->>'unit')) line(visit_id,product_id,sku,unit)
   join public.sales_visits visit on visit.id=line.visit_id
   where line.product_id is not null and length(line.unit) between 1 and 40 and length(coalesce(line.sku,''))<=100
   order by 1,2,3,4
   on conflict(entity_id,location_id,subject,unit) do update set changed_at=greatest(product_stock_dirty.changed_at,excluded.changed_at);
  return null;
end $$;
revoke all on function public.product_stock_track_sale_line() from public,anon,authenticated,service_role;
create trigger product_stock_track_sale_line after insert or update or delete on public.sales_visit_lines
 for each row execute function public.product_stock_track_sale_line();
create function public.product_stock_catalogue(p_business uuid,p_group uuid,p_entity uuid,p_location uuid,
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
   select d.subject, 'Recorded stock scope',d.unit from product_stock_dirty d join scoped v on v.id=d.location_id
    where p_leaf and d.entity_id=p_entity
      and d.subject ~ '^[a-f0-9-]{36}(\|[a-zA-Z0-9_. -]{1,100})?$' and d.unit ~ '^[[:alnum:] ./_-]{1,40}$'
      and exists(select from products p where p.id::text=split_part(d.subject,'|',1) and p.business_group_id=p_group and p.current_entity_id=p_entity)
      and (p_dirty_after is null or (d.changed_at>p_dirty_after and d.changed_at<=p_dirty_through))
      and
      (position('|' in d.subject)>0 or not exists(select 1 from inventory_units u where u.company_entity_id=p_entity and u.location_id=p_location
        and u.product_id::text=d.subject and u.metadata->>'unit'=d.unit and nullif(u.sku,'') is not null))
 ), grouped as (
   select subject,unit,min(title) title from options where (subject,unit)>(p_after_subject,p_after_unit)
   group by subject,unit order by subject,unit limit least(101,greatest(1,p_limit))
 )
 select coalesce(jsonb_agg(to_jsonb(grouped) order by subject,unit),'[]') from grouped;
 $$;

create function public.product_stock_enqueue(p_business uuid,p_entity uuid,p_location uuid,p_actor uuid)
 returns uuid language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
 declare result uuid;
 begin
  insert into product_stock_runs(business_id,entity_id,location_id,actor_id) values(p_business,p_entity,p_location,p_actor)
  on conflict(business_id,entity_id,location_id) where status in ('queued','running') do nothing returning id into result;
  if result is null then select id into result from product_stock_runs
    where business_id=p_business and entity_id=p_entity and location_id=p_location and status in ('queued','running'); end if;
  return result;
 end $$;

create function public.product_stock_claim(p_lease uuid,p_only uuid default null)
 returns jsonb language sql security invoker set search_path=pg_catalog,public,pg_temp as $$
 with candidate as (
  select id from product_stock_runs where status in ('queued','running') and due_at<=clock_timestamp()
    and (lease_until is null or lease_until<clock_timestamp()) and (p_only is null or id=p_only)
  order by due_at,id limit 1 for update skip locked
 ), claimed as (
  update product_stock_runs r set status='running',lease=p_lease,lease_until=clock_timestamp()+interval '90 seconds'
   from candidate where r.id=candidate.id returning r.*
 ) select (select to_jsonb(claimed) from claimed);
 $$;

create function public.product_stock_finish(p_id uuid,p_lease uuid,p_disposition text,p_subject text,p_unit text)
 returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
 declare r product_stock_runs;
 begin
  select * into r from product_stock_runs where id=p_id and lease=p_lease and lease_until>=clock_timestamp() for update;
  if not found then return false; end if;
  if p_disposition not in ('yield','complete','retry','paused') then raise exception 'product_stock_run_state_invalid'; end if;
  update product_stock_runs set lease=null,lease_until=null,
    status=case when p_disposition='paused' or (p_disposition='retry' and r.failure_count>=4) then 'paused'
      when p_disposition='complete' then 'complete' else 'queued' end,
    cursor_subject=case when p_disposition in ('yield','complete') then p_subject else r.cursor_subject end,
    cursor_unit=case when p_disposition in ('yield','complete') then p_unit else r.cursor_unit end,
    failure_count=case when p_disposition='retry' then r.failure_count+1 else 0 end,
    due_at=clock_timestamp()+case when p_disposition='retry' then make_interval(secs=>least(900,15*(2^r.failure_count)::int)) else interval '0' end,
    finished_at=case when p_disposition in ('complete','paused') then clock_timestamp() end
  where id=p_id;
  return true;
 end $$;

-- Match the established Intelligence issued-sales reconciliation, plus allocation identity and location checks.
create function public.product_stock_sales_audit(p_business uuid,p_group uuid,p_entity uuid,p_location uuid,p_from date,p_to date)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 with bills as (
  select s.id,s.sale_date,s.total,s.sales_visit_id,v.location_id,v.status visit_status
  from sale_entries s left join sales_visits v on v.id=s.sales_visit_id and v.business_id=p_business and v.company_entity_id=p_entity
  where s.business_group_id=p_group and s.company_entity_id=p_entity and s.sale_date>=p_from and s.sale_date<p_to
    and s.status in ('confirmed','returned') and (v.location_id=p_location or v.location_id is null)
    and exists(select 1 from business_groups g join inventory_locations i on i.business_group_id=g.id
     where g.id=p_group and (g.id=p_business or g.auth_business_id=p_business) and i.id=p_location and i.company_entity_id=p_entity)
  order by s.sale_date,s.id limit 2001
 ), reconciled as (
  select b.*,count(*) over(partition by sales_visit_id) visit_bills,
    l.row_count,l.total_minor,l.incomplete
  from bills b cross join lateral (
    select count(*) row_count,sum(round(x.total*100)) total_minor,
      coalesce(bool_or(x.product_id is null or nullif(x.snapshot->>'unit','') is null or x.total is null or
        x.quantity<0 or x.returned<0 or x.returned>x.quantity),false) incomplete
    from sales_visit_lines x where x.visit_id=b.sales_visit_id
  ) l
 )
 select jsonb_build_object('bills',count(*),'truncated',count(*)>2000,
  'problems',coalesce(jsonb_agg(jsonb_build_object('id',id,'day',sale_date,
    'reason',case when location_id is null then 'unassigned_location' when visit_bills<>1 then 'duplicate_visit'
    when visit_status<>'confirmed' then 'unsettled_visit' when row_count=0 or incomplete then 'unallocated_lines' else 'invoice_line_mismatch' end))
    filter(where location_id is null or visit_bills<>1 or visit_status<>'confirmed' or row_count=0 or incomplete or total_minor is distinct from round(total*100)),'[]'))
 from reconciled;
 $$;


create function public.product_stock_history_source(p_business uuid,p_entity uuid,p_location uuid,p_subject text,p_unit text,p_authority text,p_as_of timestamptz)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 with samples as (
   select id,available,observed_at,known_at,coverage,source_ids from product_stock_samples
   where business_id=p_business and entity_id=p_entity and location_id=p_location and subject=p_subject and unit=p_unit
      and authority=p_authority and observed_at>=p_as_of-interval '182 days' and known_at<=p_as_of
   order by observed_at desc limit 550
 ), days as (
   select id,day,known_at,evidence from product_stock_days
   where business_id=p_business and entity_id=p_entity and location_id=p_location and subject=p_subject and unit=p_unit
      and authority=p_authority and day>=(p_as_of at time zone 'UTC')::date-180 and known_at<=p_as_of
   order by known_at desc,day desc limit 900
 ), changes as (
   select t.id,t.tx,t.delta,t.recorded_at,t.stock_id from product_stock_transitions t
   where p_authority like 'threadflo:%' and t.entity_id=p_entity and t.location_id=p_location and t.product_id::text=split_part(p_subject,'|',1)
      and (position('|' in p_subject)=0 or t.sku=substring(p_subject from position('|' in p_subject)+1))
      and t.unit=p_unit and t.recorded_at>=(select min(observed_at) from samples) and t.recorded_at<=p_as_of
   order by t.recorded_at desc,t.id desc limit 4001
 )
 select jsonb_build_object('samples',coalesce((select jsonb_agg(to_jsonb(samples)) from samples),'[]'),
  'days',coalesce((select jsonb_agg(to_jsonb(days)) from days),'[]'),
  'changes',coalesce((select jsonb_agg(to_jsonb(changes)) from changes),'[]'),
  'truncated',(select count(*) from changes)>4000);
 $$;

create function public.product_stock_policy_review(p_business uuid,p_entity uuid,p_actor uuid,
 p_audience text,p_subject text,p_expected int,p_settings jsonb)
 returns uuid language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
 declare old product_stock_reviews; result uuid;
 begin
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|',p_business,p_entity,p_audience,p_subject),0));
  select * into old from product_stock_reviews where business_id=p_business and entity_id=p_entity and audience=p_audience and subject=p_subject
    order by revision desc limit 1;
  if coalesce(old.revision,0)<>p_expected then raise exception 'product_stock_policy_stale' using errcode='40001'; end if;
  result:=coalesce(old.policy_id,gen_random_uuid());
  insert into product_stock_reviews(business_id,entity_id,policy_id,revision,audience,subject,settings,actor_id)
   values(p_business,p_entity,result,p_expected+1,p_audience,p_subject,p_settings,p_actor);
  return result;
 end $$;

create function public.product_stock_schedule(p_limit int)
 returns integer language sql security invoker set search_path=pg_catalog,public,pg_temp as $$
 with latest as (
   select distinct on (r.business_id,r.entity_id) r.business_id,r.entity_id,r.actor_id,r.settings
   from product_stock_reviews r where r.audience='branch' and r.subject='*'
   order by r.business_id,r.entity_id,r.revision desc
 ), candidates as (
   select p.*,l.id location_id,prev.finished_at,prev.full_at,prev.observed_through,
     case when prev.full_at is null or prev.full_at<clock_timestamp()-interval '1 day' then 'full' else 'dirty' end review_mode
   from latest p join inventory_locations l on l.company_entity_id=p.entity_id
    join company_entities e on e.id=p.entity_id and e.business_group_id=l.business_group_id
    left join lateral(select max(r.finished_at) finished_at,max(r.finished_at) filter(where mode='full') full_at,
     max(r.created_at) filter(where status='complete') observed_through from product_stock_runs r
     where r.business_id=p.business_id and r.entity_id=p.entity_id and r.location_id=l.id and r.status in ('complete','paused')) prev on true
   where p.settings->>'monitoring'='true'
     and (prev.full_at is null or prev.full_at<clock_timestamp()-interval '1 day'
      or (prev.finished_at<clock_timestamp()-interval '15 minutes' and exists(select from product_stock_dirty d
       where d.entity_id=p.entity_id and d.location_id=l.id and d.changed_at>coalesce(prev.observed_through,prev.finished_at))))
     and not exists(select from product_stock_runs r where r.business_id=p.business_id and r.entity_id=p.entity_id and r.location_id=l.id and r.status in ('queued','running'))
   order by prev.finished_at nulls first,p.business_id,p.entity_id,l.id limit least(50,greatest(1,p_limit))
 ), inserted as (
   insert into product_stock_runs(business_id,entity_id,location_id,actor_id,automatic,mode,dirty_after)
   select business_id,entity_id,location_id,actor_id,true,review_mode,case when review_mode='dirty' then observed_through end from candidates
   on conflict(business_id,entity_id,location_id) where status in ('queued','running') do nothing returning 1
 ) select count(*)::integer from inserted;
 $$;

-- Atomically fence evidence and case writes with the live run claim. An interrupted retry can safely revisit the same scope.
create function public.product_stock_observe(p_business uuid,p_entity uuid,p_location uuid,p_subject text,p_unit text,
 p_actor uuid,p_at timestamptz,p_authority text,p_sample jsonb,p_days jsonb,p_profile jsonb,p_findings jsonb,p_evaluable jsonb,
 p_run uuid default null,p_lease uuid default null)
 returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
 declare r product_stock_runs;c product_stock_cases; entry jsonb; newstate text; ids jsonb:='[]'; caseid uuid;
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
  if p_sample is not null then
   insert into product_stock_samples(business_id,entity_id,location_id,subject,unit,authority,available,observed_at,known_at,coverage,source_ids)
   values(p_business,p_entity,p_location,p_subject,p_unit,p_authority,(p_sample->>'available')::numeric,p_at,clock_timestamp(),p_sample->>'coverage',p_sample->'source_ids')
   on conflict do nothing;
  end if;
  for entry in select value from jsonb_array_elements(p_days) loop
   insert into product_stock_days(business_id,entity_id,location_id,subject,unit,authority,day,known_at,evidence)
   select p_business,p_entity,p_location,p_subject,p_unit,p_authority,(entry->>'date')::date,clock_timestamp(),entry
   where (select d.evidence from product_stock_days d where d.business_id=p_business and d.entity_id=p_entity and d.location_id=p_location
      and d.subject=p_subject and d.unit=p_unit and d.authority=p_authority and d.day=(entry->>'date')::date
      order by known_at desc limit 1) is distinct from entry;
  end loop;
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|',p_business,p_entity,p_location,p_subject,p_unit),0));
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
   if c.condition_state=newstate then continue; end if;
   update product_stock_cases set condition_state=newstate,last_observed_at=p_at,revision=c.revision+1 where id=c.id;
   insert into product_stock_case_events(case_id,revision,kind,actor_id,payload)
    values(c.id,c.revision+1,'condition',p_actor,jsonb_build_object('condition',newstate));
  end loop;
  if p_run is not null then
    update product_stock_runs set checked_count=checked_count+1,cursor_subject=p_subject,cursor_unit=p_unit where id=p_run;
  end if;
  return ids;
 end $$;


create function public.product_stock_receipt_evidence(p_business uuid,p_group uuid,p_entity uuid,p_location uuid,p_product uuid,p_sku text,p_unit text)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 with allocated as (
   select u.id,u.cost_price,r.purchase_id,r.received_at,e.id event_id,e.created_at
   from inventory_units u join purchase_line_items li on li.id::text=u.metadata->>'purchaseLineId' and li.product_id=p_product
   join purchase_invoice_receipts r on r.purchase_id=li.purchase_entry_id and r.business_id=p_business and r.business_group_id=p_group
   join purchase_entries p on p.id=r.purchase_id and p.company_entity_id=p_entity and p.business_group_id=p_group
   left join purchase_receiving_events e on e.id::text=u.metadata->>'receivingEvent' and e.purchase_id=r.purchase_id and e.business_id=p_business
   where u.product_id=p_product and u.company_entity_id=p_entity and u.location_id=p_location and u.metadata->>'unit'=p_unit
     and (p_sku is null or u.sku=p_sku) and u.metadata->>'purchaseId'=p.id::text
   order by coalesce(e.created_at,r.received_at) desc,u.id limit 2001
 ), receipts as (
   select distinct coalesce(event_id,purchase_id) id,purchase_id purchase,coalesce(created_at,received_at) at from allocated
 )
 select jsonb_build_object('receipts',coalesce((select jsonb_agg(to_jsonb(recent)) from
  (select * from receipts order by at desc limit 30) recent),'[]'),
  'cost_ids',case when (select count(*) from allocated)>2000 then '[]'::jsonb else
    coalesce((select jsonb_agg(id) from allocated where cost_price is not null and cost_price>=0),'[]') end);
 $$;

create function public.product_stock_handoff_response(p_business uuid,p_entity uuid,p_location uuid,p_case uuid,p_request uuid,p_actor uuid,
 p_revision integer,p_state text)
 returns uuid language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
 declare c product_stock_cases; h product_stock_case_events; existing uuid; result uuid;
 begin
  select * into c from product_stock_cases where id=p_case and business_id=p_business and entity_id=p_entity and location_id=p_location for update;
  if not found or c.status<>'approved' or c.condition_state<>'present' then raise exception 'product_stock_handoff_stale'; end if;
  select * into h from product_stock_case_events where id=p_request and case_id=c.id and kind='handoff';
  if not found or exists(select from product_stock_case_events where case_id=c.id and revision>h.revision and kind in ('refreshed','condition','reopen'))
   then raise exception 'product_stock_handoff_stale'; end if;
  if p_state not in ('acknowledged','rejected','reviewed') then raise exception 'product_stock_handoff_state'; end if;
  select id into existing from product_stock_case_events where case_id=c.id and kind='handoff_response' and payload->>'request' = p_request::text
   and payload->>'state'=p_state limit 1;
  if found then return existing; end if;
  if c.revision<>p_revision then raise exception 'product_stock_handoff_stale'; end if;
  update product_stock_cases set revision=revision+1 where id=c.id;
  insert into product_stock_case_events(case_id,revision,kind,actor_id,payload)
    values(c.id,c.revision+1,'handoff_response',p_actor,jsonb_build_object('request',p_request,'state',p_state,'recipient','advertising','authorizedActions','[]'::jsonb))
    returning id into result;
  return result;
 end $$;


create function public.product_stock_order_allocations(p_business uuid,p_entity uuid,p_location uuid,p_product uuid,p_sku text,p_unit text)
 returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select coalesce(jsonb_agg(to_jsonb(scoped)),'[]')
 from (
   select r.id,r.order_id,r.line_id,u.id stock_id,greatest(0,r.quantity-r.invoiced_quantity) held,
     u.status stock_state,coalesce(u.metadata->>'condition','') not in ('','false','0') condition_hold
   from sales_order_reservations r join inventory_units u on u.id=r.stock_id and u.company_entity_id=p_entity
   where r.business_id=p_business and r.company_entity_id=p_entity and r.status='held' and r.quantity>r.invoiced_quantity
     and u.location_id=p_location and u.product_id=p_product and u.metadata->>'unit'=p_unit and (p_sku is null or u.sku=p_sku)
   order by r.created_at,r.id limit 26
 ) scoped;
 $$;

do $$
declare f regprocedure;
begin
 for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in
 ('product_stock_catalogue','product_stock_enqueue','product_stock_claim','product_stock_finish','product_stock_sales_audit',
  'product_stock_history_source','product_stock_policy_review','product_stock_schedule','product_stock_observe','product_stock_receipt_evidence','product_stock_handoff_response','product_stock_order_allocations') loop
  execute format('revoke all on function %s from public,anon,authenticated',f);
  execute format('grant execute on function %s to service_role',f);
 end loop;
end $$;
commit;
