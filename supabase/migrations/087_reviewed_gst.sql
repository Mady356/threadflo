begin;

alter table public.products add column if not exists item_master_id uuid;

-- Modern catalogue items can be their own identity; legacy passports can share
-- a separately managed Item Master. Both use the same profile table.
create table public.item_tax_profiles (
  id uuid primary key,
  business_group_id uuid not null references public.business_groups(id),
  item_master_id uuid not null,
  effective_from date not null,
  profile jsonb not null check (jsonb_typeof(profile) = 'object'),
  created_at timestamptz not null default clock_timestamp(),
  check (profile->>'id' is not distinct from id::text),
  check (profile->>'effectiveFrom' is not distinct from effective_from::text),
  check (coalesce(profile->>'status', '') in ('unreviewed','suggested','approved','needs review'))
);
create index item_tax_profiles_effective on public.item_tax_profiles
  (business_group_id, item_master_id, effective_from desc, created_at desc);
alter table public.item_tax_profiles enable row level security;
revoke all on public.item_tax_profiles from public, anon, authenticated;
grant select, insert on public.item_tax_profiles to service_role;

create function public.append_item_tax_profile(p_group uuid, p_item uuid, p_profile jsonb, p_previous uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare previous uuid; recorded jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_group::text || ':gst:' || p_item::text, 0));
  perform 1 from products where coalesce(item_master_id,id)=p_item and business_group_id=p_group;
  if not found then raise exception 'tax_item_not_found'; end if;
  select profile into recorded from item_tax_profiles where id=(p_profile->>'id')::uuid and item_master_id=p_item and business_group_id=p_group;
  if found then
    if recorded - 'reviewedAt' is distinct from p_profile - 'reviewedAt' then raise exception 'tax_profile_conflict'; end if;
    return recorded;
  end if;
  select id into previous from item_tax_profiles where item_master_id=p_item and business_group_id=p_group order by created_at desc, id desc limit 1;
  if previous is distinct from p_previous then raise exception 'tax_profile_conflict'; end if;
  insert into item_tax_profiles (id,business_group_id,item_master_id,effective_from,profile)
  values ((p_profile->>'id')::uuid,p_group,p_item,(p_profile->>'effectiveFrom')::date,p_profile);
  return p_profile;
end;
$$;
revoke all on function public.append_item_tax_profile(uuid,uuid,jsonb,uuid) from public, anon, authenticated;
grant execute on function public.append_item_tax_profile(uuid,uuid,jsonb,uuid) to service_role;

-- Reviewed registration settings are populated by an authorised rollout.
alter table public.company_entities add column gst_registration_review jsonb;
alter table public.company_entities add constraint gst_registration_review_object
  check (gst_registration_review is null or jsonb_typeof(gst_registration_review) = 'object');

-- Consecutive numbers for the new series, scoped to the selling GSTIN and
-- April–March financial year. Failed confirmations roll the counter back.
create table public.gst_invoice_sequences (
  gstin text not null,
  fiscal_year integer not null,
  last_number integer not null check (last_number between 1 and 9999999),
  primary key (gstin, fiscal_year)
);
alter table public.gst_invoice_sequences enable row level security;
revoke all on public.gst_invoice_sequences from public, anon, authenticated;

create function public.number_reviewed_sales_invoice()
returns trigger language plpgsql security definer set search_path=public as $$
declare tax jsonb; registration text; fy integer; serial integer;
begin
  select document #> '{document,taxSnapshot}' into tax from sales_visits where id=new.sales_visit_id;
  if tax->>'version' = 'gst-in-v1' then
    registration := tax->>'sellerGstin';
    fy := extract(year from new.sale_date)::int - case when extract(month from new.sale_date)<4 then 1 else 0 end;
    insert into gst_invoice_sequences(gstin,fiscal_year,last_number) values(registration,fy,1)
    on conflict (gstin,fiscal_year) do update set last_number=gst_invoice_sequences.last_number+1
    returning last_number into serial;
    new.invoice_number := 'TF/' || to_char(make_date(fy,4,1),'YY') || to_char(make_date(fy+1,3,31),'YY') || '/' || lpad(serial::text,7,'0');
  end if;
  return new;
end;
$$;
create trigger number_reviewed_sales_invoice before insert on public.sale_entries
for each row execute function public.number_reviewed_sales_invoice();
revoke all on function public.number_reviewed_sales_invoice() from public, anon, authenticated;

create function public.freeze_sales_tax_snapshot()
returns trigger language plpgsql set search_path=public as $$
declare item record; current_profile text; tax jsonb; invoice text;
begin
  if old.status='confirmed' and old.document->'document'->'taxSnapshot' is not null then
    if new.status is distinct from old.status or new.document is distinct from old.document or new.total is distinct from old.total or new.sale_id is distinct from old.sale_id then
      raise exception 'issued_sales_tax_snapshot_is_immutable';
    end if;
  elsif old.status is distinct from 'confirmed' and new.status='confirmed' then
    tax := new.document->'document'->'taxSnapshot';
    if coalesce(tax->>'version','') <> 'gst-in-v1' then raise exception 'reviewed_sales_tax_required'; end if;
    if new.total is distinct from (tax->'totals'->>'payable')::numeric / 100 then
      raise exception 'issued_sales_tax_total_mismatch';
    end if;
    select invoice_number into invoice from sale_entries where id=new.sale_id;
    if invoice is null then raise exception 'reviewed_invoice_number_required'; end if;
    new.document := jsonb_set(new.document, '{document,h,issued_invoice_number}', to_jsonb(invoice));
    for item in
      select coalesce(p.item_master_id,p.id) as item_master_id, p.business_group_id, l->>'id' as line_id
      from jsonb_array_elements(new.document->'document'->'lines') l
      join products p on p.id=(l->>'pid')::uuid
      order by coalesce(p.item_master_id,p.id), p.id
    loop
      perform pg_advisory_xact_lock(hashtextextended(item.business_group_id::text || ':gst:' || item.item_master_id::text, 0));
      select id::text into current_profile from item_tax_profiles
        where item_master_id=item.item_master_id and business_group_id=item.business_group_id
          and effective_from <= (tax->>'taxDate')::date
        order by effective_from desc, created_at desc, id desc limit 1;
      if current_profile is null or not exists (
        select 1 from jsonb_array_elements(tax->'lines') t where t->>'id'=item.line_id and t->>'profileId'=current_profile
      ) then raise exception 'item_tax_profile_changed'; end if;
    end loop;
  end if;
  return new;
end;
$$;
create trigger freeze_sales_tax_snapshot before update of status,document,total,sale_id on public.sales_visits
for each row execute function public.freeze_sales_tax_snapshot();
revoke all on function public.freeze_sales_tax_snapshot() from public, anon, authenticated;

-- Returns capture a cumulative allocation of the issued paise. The credit for
-- the final quantity absorbs rounding left over from earlier partial returns.
alter table public.sales_return_resolutions add column tax_snapshot jsonb;
create function public.capture_sales_return_tax()
returns trigger language plpgsql set search_path=public as $$
declare original jsonb; source_tax jsonb; source_qty numeric; prior_qty numeric;
        before_value numeric; after_value numeric; field text; allocated jsonb := '{}'::jsonb;
begin
  select v.document #> '{document,taxSnapshot}', l.quantity, l.returned
    into original, source_qty, prior_qty
    from sales_visits v join sales_visit_lines l on l.visit_id=v.id
    where v.id=new.visit_id and l.id=new.line_id;
  if original is null then return new; end if;
  select x into source_tax from jsonb_array_elements(original->'lines') x where x->>'id'=new.line_id::text;
  if source_tax is null or source_qty<=0 then raise exception 'original_return_tax_unavailable'; end if;
  foreach field in array array['taxable','cgst','sgst','utgst','igst','reverseCharge']
  loop
    before_value := round((source_tax->>field)::numeric * prior_qty / source_qty);
    after_value := round((source_tax->>field)::numeric * (prior_qty + new.quantity) / source_qty);
    allocated := allocated || jsonb_build_object(field, after_value-before_value);
  end loop;
  new.tax_snapshot := allocated || jsonb_build_object(
    'originalVersion', original->>'version', 'originalLineId', new.line_id,
    'originalInvoice', (select document #>> '{document,h,issued_invoice_number}' from sales_visits where id=new.visit_id),
    'hsn', source_tax->>'hsn', 'rate', source_tax->'rate', 'profileId', source_tax->>'profileId',
    'amount', new.amount*100, 'roundOff', new.amount*100 - (allocated->>'taxable')::numeric -
      (allocated->>'cgst')::numeric - (allocated->>'sgst')::numeric - (allocated->>'utgst')::numeric - (allocated->>'igst')::numeric
  );
  return new;
end;
$$;
create trigger capture_sales_return_tax before insert on public.sales_return_resolutions
for each row execute function public.capture_sales_return_tax();
revoke all on function public.capture_sales_return_tax() from public, anon, authenticated;

do $$
declare definition text; old_amount constant text :=
  'amt:=case when ln.returned+qty=ln.quantity then ln.total-round(ln.total*ln.returned/ln.quantity,2) else round(ln.total*qty/ln.quantity,2) end;';
begin
  select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
  if position(old_amount in definition)=0 then raise exception 'sales_return_allocation_upgrade_required'; end if;
  execute replace(definition, old_amount,
    'amt:=case when v.document #> ''{document,taxSnapshot}'' is not null then round(ln.total*(ln.returned+qty)/ln.quantity,2)-round(ln.total*ln.returned/ln.quantity,2) else ' ||
    substr(old_amount,6,length(old_amount)-6) || ' end;');
end $$;

-- Manual portal references are linked to an issued invoice. Separate from IRP.
create table public.sales_eway_evidence (
  visit_id uuid primary key references public.sales_visits(id),
  eway_number text unique not null check (eway_number ~ '^[0-9]{12}$'),
  generated_on date not null,
  evidence text not null check (length(trim(evidence)) between 5 and 500),
  recorded_by uuid not null,
  recorded_at timestamptz not null default now()
);
alter table public.sales_eway_evidence enable row level security;
revoke all on public.sales_eway_evidence from public, anon, authenticated;
grant select, insert on public.sales_eway_evidence to service_role;

commit;
