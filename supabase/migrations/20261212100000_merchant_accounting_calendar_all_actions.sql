begin;
-- Forward reconciliation of two accounting calendar fixes.
--
-- 20261211120000_sales_return_accounting_calendar (PR #106, applied to hosted
-- staging) moved Sales returns to India's business day. PR #110's
-- 20261211113000_merchant_accounting_calendar moved every dated Sales action and
-- Purchase returns. #110's file sorts before #106's and cannot follow it: each
-- looks for the text the other replaces. #110's file is therefore not carried, and
-- this migration applies its intent after #106's.
--
-- It accepts every earlier state of the two functions: payment only
-- (20261128195100), payment and return (20261211120000), or already on the India
-- calendar (a database that ran #110's file). Any other definition stops the
-- migration. Exact replays, role checks and each function's ACL are preserved
-- because only the date expression in the existing definition is replaced.
do $migration$
declare
  sales regprocedure := 'public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure;
  purchase regprocedure := 'public.bridge_commit_purchase_return(uuid,uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean,date,uuid,text)'::regprocedure;
  ist constant text := '(transaction_timestamp() at time zone ''Asia/Kolkata'')::date';
  sales_ist constant text := 'accounting_today date := ' || ist || ';';
  sales_partial constant text :=
    'accounting_today date := case when p_action (= ''payment''|in \(''payment'', ''return''\))\s+'
    || 'then \(transaction_timestamp\(\) at time zone ''Asia/Kolkata''\)::date else current_date end;';
  definition text;
  matches integer;
begin
  definition := pg_get_functiondef(sales);
  matches := (select count(*) from regexp_matches(definition, sales_partial, 'g'));
  if matches = 1 then
    execute regexp_replace(definition, sales_partial, sales_ist);
  elsif position(sales_ist in definition) = 0 then
    raise exception 'Unexpected Sales accounting calendar in sales_visit_before_v2_finance';
  end if;

  definition := pg_get_functiondef(purchase);
  if position('p_accounting_date>current_date' in definition) > 0
     and position('p_accounting_date<current_date' in definition) > 0 then
    definition := replace(definition, 'p_accounting_date>current_date', 'p_accounting_date>' || ist);
    execute replace(definition, 'p_accounting_date<current_date', 'p_accounting_date<' || ist);
  elsif position('p_accounting_date>' || ist in definition) = 0
     or position('p_accounting_date<' || ist in definition) = 0 then
    raise exception 'Unexpected Purchase return date checks in bridge_commit_purchase_return';
  end if;
end
$migration$;
commit;
