-- Integration security audit (P1-5/P1-6, findings S1-S3). Under Supabase's grant-all default privileges, the public anon
-- key could, with no session: run apply_stock_delta (SECURITY DEFINER, no tenant check) against any business's stock,
-- read two definer-rights views across tenants, and read 54 tables that never enabled RLS (entity_access, users,
-- person_documents, business_settings, ...). The app reads none of these from the browser; every caller is the server's
-- service role or a SECURITY DEFINER commit function, both unaffected.
begin;

-- S1: stock mutation is service-role only; commit_sale / commit_job_issue / ... call it as the function owner.
revoke all on function public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric) from public, anon, authenticated;
grant execute on function public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric) to service_role;

-- S2: views evaluate the caller's RLS instead of the owner's, and are not exposed to client roles (no app reads them).
alter view public.stock_by_location_view set (security_invoker = true);
alter view public.product_current_status_view set (security_invoker = true);
revoke all on public.stock_by_location_view, public.product_current_status_view from anon, authenticated;

-- S3: default-deny for client roles on every public table still without RLS. The service role bypasses RLS and
-- table owners (SECURITY DEFINER helpers) are unaffected. No policies are added, so behaviour for the app is unchanged.
do $$ declare t record; begin
  for t in select c.oid::regclass as rel from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity
  loop
    execute format('alter table %s enable row level security', t.rel);
  end loop;
end $$;

commit;
