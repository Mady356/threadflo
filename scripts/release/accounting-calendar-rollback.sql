-- Rollback for 20261212100000_merchant_accounting_calendar_all_actions.sql.
-- Restores the hosted staging (223) definitions: Sales payment and return on India's business day, Sales confirm and
-- Purchase return on the database calendar. For a disposable or staging database, or production only with the
-- owner's approval. Run as one transaction:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/release/accounting-calendar-rollback.sql
\set ON_ERROR_STOP on
begin;
do $rollback$
declare
  sales regprocedure := 'public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure;
  purchase regprocedure := 'public.bridge_commit_purchase_return(uuid,uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean,date,uuid,text)'::regprocedure;
  ist constant text := '(transaction_timestamp() at time zone ''Asia/Kolkata'')::date';
  definition text;
begin
  definition := pg_get_functiondef(sales);
  if position('accounting_today date := ' || ist || ';' in definition) = 0 then
    raise exception 'sales_visit_before_v2_finance is not in the 20261212100000 state';
  end if;
  execute replace(definition, 'accounting_today date := ' || ist || ';',
    'accounting_today date := case when p_action in (''payment'', ''return'')' || chr(10)
    || '      then ' || ist || ' else current_date end;');
  definition := pg_get_functiondef(purchase);
  if position('p_accounting_date>' || ist in definition) = 0 or position('p_accounting_date<' || ist in definition) = 0 then
    raise exception 'bridge_commit_purchase_return is not in the 20261212100000 state';
  end if;
  definition := replace(definition, 'p_accounting_date>' || ist, 'p_accounting_date>current_date');
  execute replace(definition, 'p_accounting_date<' || ist, 'p_accounting_date<current_date');
end
$rollback$;
commit;
