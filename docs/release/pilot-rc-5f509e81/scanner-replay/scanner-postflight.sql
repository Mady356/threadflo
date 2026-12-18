\set ON_ERROR_STOP on
\if :{?expected_ledger_rows}
\else
\set expected_ledger_rows 123
\endif
\if :{?expected_latest_version}
\else
\set expected_latest_version 20261206040000
\endif

begin read only;
select set_config('threadflo_scanner_replay.ledger_rows', :'expected_ledger_rows', true),
  set_config('threadflo_scanner_replay.latest_version', :'expected_latest_version', true)
\gset

do $check$
declare
  signature text;
  routine record;
begin
  assert (select count(*) from supabase_migrations.schema_migrations) = current_setting('threadflo_scanner_replay.ledger_rows')::integer;
  assert (select version from supabase_migrations.schema_migrations order by version desc limit 1) = current_setting('threadflo_scanner_replay.latest_version');

  foreach signature in array array[
    'public.scanner_optional_masters(uuid,uuid[],uuid[])',
    'public.scanner_label_candidates(uuid,uuid,uuid,text,boolean,uuid)',
    'public.scanner_related_jobs(uuid,uuid,uuid,uuid)'
  ] loop
    select p.prosecdef, p.provolatile, p.proconfig into strict routine from pg_proc p where p.oid = signature::regprocedure;
    assert not routine.prosecdef, signature || ' must be security invoker';
    assert routine.provolatile = 's', signature || ' must be stable';
    assert array_to_string(routine.proconfig, ',') = 'search_path=""', signature || ' must use an empty search path';
    assert not has_function_privilege('anon', signature, 'execute'), signature || ' permits anonymous execution';
    assert not has_function_privilege('authenticated', signature, 'execute'), signature || ' permits direct authenticated execution';
    assert has_function_privilege('service_role', signature, 'execute'), signature || ' denies the application service role';
  end loop;
end
$check$;

select
  set_config('threadflo_scanner_replay.business', branch.business_group_id::text, true),
  set_config('threadflo_scanner_replay.branch', unit.company_entity_id::text, true),
  set_config('threadflo_scanner_replay.location', unit.location_id::text, true),
  set_config('threadflo_scanner_replay.unit', unit.id::text, true),
  set_config('threadflo_scanner_replay.product', unit.product_id::text, true),
  set_config('threadflo_scanner_replay.actor', users.id::text, true)
from public.inventory_units unit
join public.company_entities branch on branch.id = unit.company_entity_id
cross join auth.users users
where unit.barcode = 'FICTIONAL-MIGRATION-WITNESS'
  and users.email = 'migration-witness@fixture.invalid'
\gset

set local role service_role;
do $check$
declare
  business uuid := current_setting('threadflo_scanner_replay.business')::uuid;
  branch uuid := current_setting('threadflo_scanner_replay.branch')::uuid;
  location uuid := current_setting('threadflo_scanner_replay.location')::uuid;
  actor uuid := current_setting('threadflo_scanner_replay.actor')::uuid;
  fixture_code constant text := 'FICTIONAL-MIGRATION-WITNESS';
  candidates jsonb;
begin
  assert current_user = 'service_role';
  candidates := public.scanner_label_candidates(business, branch, location, fixture_code, false, actor);
  assert jsonb_array_length(candidates) = 1, 'exact legacy barcode must identify one candidate';
  assert candidates @> jsonb_build_array(jsonb_build_object(
    'id', current_setting('threadflo_scanner_replay.unit'), 'productId', current_setting('threadflo_scanner_replay.product'),
    'kind', 'lot', 'exact', true
  )), 'legacy inventory unit and product must retain their identity';
  assert public.scanner_label_candidates(gen_random_uuid(), branch, location, fixture_code, false, actor) = '[]'::jsonb,
    'wrong business must return no labels';
  assert public.scanner_label_candidates(business, gen_random_uuid(), location, fixture_code, false, actor) = '[]'::jsonb,
    'wrong branch must return no labels';
  assert public.scanner_label_candidates(business, branch, gen_random_uuid(), fixture_code, false, actor) = '[]'::jsonb,
    'wrong location must return no labels';
  raise notice 'PASS exact legacy barcode and original identities; business, branch and location fences';
end
$check$;
rollback;
