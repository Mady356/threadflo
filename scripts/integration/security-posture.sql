-- Post-chain security posture (read-only). Run against a database built by the full migration chain.
\pset format unaligned
\echo == client roles with any privilege on a public table lacking RLS
select c.relname, r.rolname, string_agg(distinct p.privilege_type, ',') from pg_class c
 join pg_namespace n on n.oid=c.relnamespace and n.nspname='public'
 cross join (values ('anon'),('authenticated')) r(rolname)
 cross join lateral (select unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) privilege_type) p
 where c.relkind in ('r','p') and not c.relrowsecurity and has_table_privilege(r.rolname, c.oid, p.privilege_type)
 group by 1,2 order by 1,2;
\echo == views readable by client roles without security_invoker
select c.relname, r.rolname from pg_class c join pg_namespace n on n.oid=c.relnamespace and n.nspname='public'
 cross join (values ('anon'),('authenticated')) r(rolname)
 where c.relkind in ('v','m') and has_table_privilege(r.rolname,c.oid,'SELECT')
  and coalesce((select option_value from pg_options_to_table(c.reloptions) where option_name='security_invoker'),'false') not in ('true','on')
 order by 1,2;
\echo == SECURITY DEFINER functions executable by client roles
select p.oid::regprocedure, r.rolname from pg_proc p join pg_namespace n on n.oid=p.pronamespace and n.nspname='public'
 cross join (values ('anon'),('authenticated')) r(rolname)
 where p.prosecdef and has_function_privilege(r.rolname,p.oid,'EXECUTE') order by 1,2;
\echo == #37 guarantees
select 'apply_stock_delta anon/auth/service', has_function_privilege('anon','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE'),
 has_function_privilege('authenticated','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE'),
 has_function_privilege('service_role','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE');
select v, has_table_privilege('anon',v,'SELECT') anon, has_any_column_privilege('anon',v,'SELECT') anon_col, has_table_privilege('authenticated',v,'SELECT') auth,
 (select option_value from pg_options_to_table(reloptions) where option_name='security_invoker') invoker
 from (values ('public.stock_by_location_view'::regclass),('public.product_current_status_view'::regclass)) t(v) join pg_class c on c.oid=t.v;
\echo == default privileges for future public objects
select pg_get_userbyid(defaclrole) owner, defaclobjtype, defaclacl from pg_default_acl where defaclnamespace='public'::regnamespace or defaclnamespace=0 order by 1,2;
