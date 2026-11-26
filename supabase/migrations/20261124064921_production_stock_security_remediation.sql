-- Security-only remediation. Independently deployable ahead of the feature migration chain.
-- Targets observed production objects; does not change stock logic, documents, RLS policies or merchant rows.
-- Created with Supabase CLI migration new; version checked against 155 remote filenames and 16 target versions.
begin;

do $$
begin
 if current_setting('server_version_num')::integer < 150000 then
  raise exception 'stock_security_requires_postgresql_15_or_newer';
 end if;
 if to_regprocedure('public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)') is null
  or to_regclass('public.stock_by_location_view') is null or to_regclass('public.product_current_status_view') is null then
  raise exception 'stock_security_target_missing';
 end if;
end $$;

-- 012/015 removed PUBLIC's inherited grant, but hosted defaults also granted EXECUTE explicitly to both client roles.
revoke execute on function public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric) from public, anon, authenticated;
grant execute on function public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric) to service_role;

-- No active screen reads these legacy views directly. Server-side stock and Passport reads remain authorized/scoped.
alter view public.stock_by_location_view set (security_invoker = true);
alter view public.product_current_status_view set (security_invoker = true);
revoke all on public.stock_by_location_view, public.product_current_status_view from public, anon, authenticated;
grant select on public.stock_by_location_view, public.product_current_status_view to service_role;
-- Table-level REVOKE does not remove a separately granted column privilege. Cover the exact two view column lists too.
do $$ declare target regclass; columns text; begin
 foreach target in array array['public.stock_by_location_view'::regclass,'public.product_current_status_view'::regclass] loop
  select string_agg(quote_ident(attname), ', ' order by attnum) into columns from pg_attribute where attrelid=target and attnum>0 and not attisdropped;
  execute format('revoke select (%s) on %s from public, anon, authenticated',columns,target);
 end loop;
end $$;

-- Future objects only, for the observed application migration creator. Existing grants on unrelated objects are untouched.
-- PUBLIC's built-in function EXECUTE default is global; a schema-local REVOKE cannot subtract it.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from public, anon, authenticated;
-- Existing service_role default grants are deliberately retained. supabase_admin-owned platform defaults require separate review.

do $$ declare role_name text; target regclass; begin
 foreach role_name in array array['anon','authenticated'] loop
  if has_function_privilege(role_name,'public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE') then
   raise exception 'stock_security_execute_still_inherited: %',role_name;
  end if;
  foreach target in array array['public.stock_by_location_view'::regclass,'public.product_current_status_view'::regclass] loop
   if has_table_privilege(role_name,target,'SELECT') or has_any_column_privilege(role_name,target,'SELECT') then
    raise exception 'stock_security_select_still_inherited: %, %',role_name,target;
   end if;
  end loop;
 end loop;
 if not has_function_privilege('service_role','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE') then
  raise exception 'stock_security_service_execute_missing';
 end if;
end $$;

notify pgrst, 'reload schema';
commit;
