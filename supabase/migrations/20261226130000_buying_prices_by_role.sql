-- Buying prices are for the owner, managers and the people who enter purchases (lib/buying-prices.ts keeps the same rule).
--
-- The app reads these tables on its own server and leaves the prices out for everyone else. This closes the other way in:
-- with their own sign-in, any member of staff could ask the database itself for the same rows, prices included.
-- The app never reads them that way, so nothing on any screen changes. No row is changed or removed.
begin;

create or replace function public.sees_buying_prices() returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from public.user_profiles
    where user_id = (select auth.uid()) and role in ('owner', 'admin', 'manager', 'purchase', 'accounts')
  );
$$;
revoke all on function public.sees_buying_prices() from public, anon;
grant execute on function public.sees_buying_prices() to authenticated, service_role;

-- A row of any of these can hold what the shop paid: the purchases themselves, the pieces and items they made, the
-- saved answers and history of those saves, and printed or exported copies.
do $$
declare place text;
begin
  foreach place in array array[
    'purchase_entries', 'purchase_line_items', 'purchase_returns', 'inventory_units', 'products',
    'operational_idempotency_keys', 'operational_mutation_log', 'raw_data_events', 'demo_operational_snapshots',
    'print_jobs', 'sync_jobs'
  ] loop
    execute format('drop policy if exists buying_prices_by_role on public.%I', place);
    execute format('create policy buying_prices_by_role on public.%I as restrictive for select to authenticated using ((select public.sees_buying_prices()))', place);
  end loop;
end $$;

-- The accounts also hold sales and karigar work, which stay as they were.
drop policy if exists buying_prices_by_role on public.accounting_transactions;
create policy buying_prices_by_role on public.accounting_transactions as restrictive for select to authenticated
  using (related_entity_type ~ '^(sale|sales|production|job)_' or (select public.sees_buying_prices()));

commit;
