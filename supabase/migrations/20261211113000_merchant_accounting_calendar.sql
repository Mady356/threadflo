begin;
-- Sales returns, confirms and Purchase returns compared the requested accounting
-- date with the database session calendar (UTC on hosted Supabase). Between 00:00
-- and 05:30 IST a same-day return was rejected as invalid_accounting_date because
-- the invoice was dated in IST while current_date was still the previous day.
-- 20261128195100 moved payments to India's business day; this extends the same
-- calendar to every dated Sales action and to Purchase returns. Exact replays,
-- role checks and each function's existing ACL are preserved.
do $migration$
declare
  sales regprocedure := 'public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure;
  purchase regprocedure := 'public.bridge_commit_purchase_return(uuid,uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean,date,uuid,text)'::regprocedure;
  definition text;
  sales_today constant text := $expr$accounting_today date := case when p_action = 'payment'
      then (transaction_timestamp() at time zone 'Asia/Kolkata')::date else current_date end;$expr$;
  ist constant text := $expr$(transaction_timestamp() at time zone 'Asia/Kolkata')::date$expr$;
begin
  definition := pg_get_functiondef(sales);
  if position(sales_today in definition) = 0 then
    raise exception 'Merchant accounting calendar requires the 20261128195100 Sales payment calendar';
  end if;
  execute replace(definition, sales_today, 'accounting_today date := ' || ist || ';');

  definition := pg_get_functiondef(purchase);
  if position('p_accounting_date>current_date' in definition) = 0
     or position('p_accounting_date<current_date' in definition) = 0 then
    raise exception 'Merchant accounting calendar requires the Purchase return date checks';
  end if;
  definition := replace(definition, 'p_accounting_date>current_date', 'p_accounting_date>' || ist);
  execute replace(definition, 'p_accounting_date<current_date', 'p_accounting_date<' || ist);
end
$migration$;
commit;
