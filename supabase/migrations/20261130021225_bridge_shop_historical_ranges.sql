begin;

-- A null lower bound retains the meaning of older, single-date snapshots.
alter table bridge_shop_runs add column from_date date
  check (from_date is null or from_date <= as_of);

-- One reference to each published voucher version. Every scan still retains
-- its complete source evidence, including versions observed in earlier scans.
create table bridge_shop_voucher_versions (
  business_id uuid not null,
  connection_id uuid not null,
  connection_scope text not null,
  source_id text not null,
  source_version text not null,
  data_hash text not null,
  first_run_id uuid not null,
  primary key (business_id, connection_id, connection_scope, source_id, source_version, data_hash),
  foreign key (business_id, connection_id, first_run_id)
    references bridge_shop_runs (business_id, connection_id, id)
);
alter table bridge_shop_voucher_versions enable row level security;
revoke all on bridge_shop_voucher_versions from public, anon, authenticated;
grant select, insert on bridge_shop_voucher_versions to service_role;

insert into bridge_shop_voucher_versions
select r.business_id, r.connection_id, r.connection_scope, v.source_id,
       v.source_version, v.data_hash, r.id
from bridge_shop_runs r join bridge_shop_records v on
  v.business_id = r.business_id and v.run_id = r.id and v.dataset = 'vouchers'
where r.status = 'approved'
order by r.approved_at nulls last, r.created_at, r.id
on conflict do nothing;

create function bridge_shop_voucher_preview(p_business uuid, p_run uuid)
returns jsonb language sql stable set search_path = public as $$
  with recursive run as (
    select id, business_id, connection_id, connection_scope from bridge_shop_runs
    where business_id = p_business and id = p_run
  ), types as (
    select lower(trim(name)) as name,
           lower(trim(bridge_shop_text(data, 'PARENT'))) as parent,
           lower(trim(coalesce(nullif(bridge_shop_text(data, '@_RESERVEDNAME'), ''),
                         bridge_shop_text(data, 'RESERVEDNAME')))) as reserved
    from bridge_shop_records where business_id = p_business and run_id = p_run and dataset = 'voucher_types'
  ), families(name, kind) as (
    values ('sales'::text, 'sales'::text), ('purchase', 'purchases')
    union
    select t.name, f.kind from types t join families f on f.name in (t.parent, t.reserved)
  ), categories as (
    select name, min(kind) as kind from families group by name having count(distinct kind) = 1
  ), vouchers as (
    select f.kind, d.first_run_id from run r
    join bridge_shop_records v on v.business_id = r.business_id and v.run_id = r.id and v.dataset = 'vouchers'
    left join categories f on f.name = lower(trim(bridge_shop_text(v.data, 'VOUCHERTYPENAME')))
    left join bridge_shop_voucher_versions d on d.business_id = r.business_id and d.connection_id = r.connection_id
      and d.connection_scope = r.connection_scope and d.source_id = v.source_id
      and d.source_version = v.source_version and d.data_hash = v.data_hash
  )
  select jsonb_build_object('sales', count(*) filter (where kind = 'sales'),
    'purchases', count(*) filter (where kind = 'purchases'),
    'other', count(*) filter (where kind is null),
    'duplicates', count(first_run_id)) from vouchers;
$$;
revoke all on function bridge_shop_voucher_preview(uuid, uuid) from public, anon, authenticated;
grant execute on function bridge_shop_voucher_preview(uuid, uuid) to service_role;

-- bridge_approve_shop already locks the connection and run and checks the
-- owner's current role, report hash, source scope and status before updating.
create function bridge_publish_shop_vouchers() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.from_date is not null and new.report->'historical' is distinct from
     bridge_shop_voucher_preview(new.business_id, new.id) then
    raise exception 'shop_history_preview_changed';
  end if;
  insert into bridge_shop_voucher_versions
  select new.business_id, new.connection_id, new.connection_scope, v.source_id,
         v.source_version, v.data_hash, new.id
  from bridge_shop_records v
  where v.business_id = new.business_id and v.run_id = new.id and v.dataset = 'vouchers'
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function bridge_publish_shop_vouchers() from public, anon, authenticated;
create trigger bridge_publish_shop_vouchers before update of status on bridge_shop_runs
  for each row when (new.status = 'approved' and old.status <> 'approved')
  execute function bridge_publish_shop_vouchers();

commit;
