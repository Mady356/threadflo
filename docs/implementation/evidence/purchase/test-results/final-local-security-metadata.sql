select version();
select version from supabase_migrations.schema_migrations order by version;
select c.relname,c.relrowsecurity,
 has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') as anon_direct,
 has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') as authenticated_direct
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in (
 'purchase_receiving_events','purchase_receiving_cancellations','purchase_return_batches','purchase_return_cancellations',
 'purchase_amount_adjustments','purchase_supplier_credit_notes','purchase_supplier_credit_files','purchase_financial_cancellations')
order by c.relname;
select p.proname,p.prosecdef,
 has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
 has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
 has_function_privilege('service_role',p.oid,'EXECUTE') as service_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in (
 'purchase_create_supplier','purchase_receive_remaining','purchase_receiving_resolve','purchase_return_availability','purchase_return_eligible_ids','purchase_return_batch','purchase_return_resolve',
 'purchase_amount_correct','purchase_supplier_credit_link','purchase_financial_resolve','purchase_financial_state','purchase_amount_accounting_states','purchase_item_colours','bridge_capture_purchase_adjustment')
order by p.proname;

select count(*) installed_migrations,max(version) latest_migration from supabase_migrations.schema_migrations;
select position('NaN' in pg_get_functiondef('public.purchase_supplier_credit_link(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure))>0 finite_numeric_guard_installed;
select table_name,column_name,is_nullable from information_schema.columns where table_schema='public' and table_name in ('purchase_supplier_credit_notes','purchase_supplier_credit_files') and column_name in ('return_batch_id','adjustment_id') order by table_name,column_name;
select conname,pg_get_constraintdef(oid) definition from pg_constraint where conname in ('purchase_credit_single_target','purchase_credit_file_single_target','purchase_supplier_credit_notes_adjustment_id_fkey','purchase_supplier_credit_files_adjustment_id_fkey') order by conname;
