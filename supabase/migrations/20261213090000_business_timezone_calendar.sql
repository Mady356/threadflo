begin;
-- Every business transaction is dated in the business's configured timezone.
--
-- Product decision (12 Dec 2026): Purchase, Sales, Production, returns, payments,
-- reports and accounting default to the branch's business timezone, never the
-- database session's (UTC on Supabase) or the device's. A branch configures it in
-- company_entities.reporting_timezone; when it is unset or not a valid zone name,
-- Indian merchants use Asia/Kolkata.
--
-- This migration adds public.business_timezone(entity) and public.business_today(entity)
-- and replaces the remaining `current_date` in the transaction functions listed
-- below with `(select public.business_today(<branch>))`. The scalar subquery is
-- evaluated once per statement. Only that expression changes in each definition, so
-- role checks, exact replays and ACLs are preserved (CREATE OR REPLACE keeps grants).
--
-- Explicit dates passed by the caller (including authorised backdated accounting
-- dates) still win through the existing coalesce(...) and range checks. No stored
-- transaction row is updated.
--
-- Rollback: scripts/release/business-timezone-rollback.sql restores the previous
-- definitions and defaults.

create or replace function public.business_timezone(p_entity uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  zone text;
begin
  if p_entity is not null then
    select nullif(btrim(e.reporting_timezone), '') into zone from public.company_entities e where e.id = p_entity;
  end if;
  if zone is null then
    return 'Asia/Kolkata';
  end if;
  begin
    perform transaction_timestamp() at time zone zone;
    return zone;
  exception when others then
    return 'Asia/Kolkata';
  end;
end;
$$;

create or replace function public.business_today(p_entity uuid default null)
returns date
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select (transaction_timestamp() at time zone public.business_timezone(p_entity))::date
$$;

revoke all on function public.business_timezone(uuid) from public;
revoke all on function public.business_today(uuid) from public;
grant execute on function public.business_timezone(uuid) to authenticated, service_role;
grant execute on function public.business_today(uuid) to authenticated, service_role;

do $migration$
declare
  target record;
  definition text;
  found integer;
begin
  for target in
    select * from (values
      ('public.commit_sale(uuid,uuid,uuid,text,text,date,numeric,boolean,jsonb)', 'p_company_entity_id', 2),
      ('public.commit_purchase_inward(uuid,uuid,uuid,uuid,text,date,numeric,numeric,numeric,boolean,jsonb)', 'p_company_entity_id', 2),
      ('public.commit_job_issue(uuid,uuid,uuid,uuid,uuid,uuid,numeric,text,uuid,text,text,date,text,text,text,numeric)', 'p_company_entity_id', 1),
      ('public.commit_job_receive(uuid,uuid,uuid,uuid,uuid,uuid,numeric,uuid,date,numeric,text,numeric,numeric,text)', 'p_company_entity_id', 1),
      ('public.commit_purchase_return(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean)', 'p_company_entity_id', 1),
      ('public.commit_safe_purchase_return(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean)', 'p_company_entity_id', 1),
      ('public.commit_sales_return(uuid,uuid,uuid,uuid,uuid,numeric,uuid,text,text,numeric,boolean)', 'p_company_entity_id', 1),
      ('public.production_home_page(uuid,uuid,uuid,text,text,integer,integer,boolean)', 'p_entity', null),
      ('public.production_home_page_for_actor(uuid,uuid,uuid,uuid,text,text,integer,integer,boolean)', 'p_entity', null),
      ('public.commit_production_worker_account(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb)', 'p_entity', 1),
      ('public.bridge_record_supplier_payment(uuid,uuid,uuid,uuid,numeric,text,date)', 'p.company_entity_id', 1),
      ('public.purchase_amount_correct(uuid,uuid,uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)', 'p.company_entity_id', 1),
      ('public.purchase_supplier_credit_link(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)', 'p.company_entity_id', 1),
      ('public.bridge_purchase_return_date()', '(select pe.company_entity_id from public.purchase_entries pe where pe.id = new.purchase_entry_id)', 1)
    ) as t(signature, branch, expected)
  loop
    if to_regprocedure(target.signature) is null then
      raise notice 'Skipping %, not present in this database', target.signature;
      continue;
    end if;
    definition := pg_get_functiondef(to_regprocedure(target.signature));
    found := (select count(*) from regexp_matches(definition, '\mcurrent_date\M', 'gi'));
    if found = 0 and position('public.business_today(' in definition) > 0 then
      continue; -- already applied
    end if;
    if found = 0 or (target.expected is not null and found <> target.expected) then
      raise exception 'Unexpected calendar expressions in % (found %, expected %)', target.signature, found, target.expected;
    end if;
    execute regexp_replace(definition, '\mcurrent_date\M', '(select public.business_today(' || target.branch || '))', 'gi');
  end loop;
end
$migration$;

-- Column defaults used when a legacy caller inserts without a date.
alter table public.sale_entries alter column sale_date set default public.business_today(null);
alter table public.job_issue_slips alter column issue_date set default public.business_today(null);
alter table public.job_receive_records alter column received_date set default public.business_today(null);

notify pgrst, 'reload schema';
commit;
