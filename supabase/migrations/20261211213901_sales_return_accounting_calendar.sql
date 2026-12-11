begin;

-- Use the merchant day for returns, matching the linked return document.
-- Keep the deployed command, invoice calendar, and existing privileges intact.
do $migration$
declare
  definition text := pg_get_functiondef(
    'public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure
  );
  payment_calendar constant text := $expr$case when p_action = 'payment'
      then (transaction_timestamp() at time zone 'Asia/Kolkata')::date else current_date end$expr$;
  aftercare_calendar constant text := $expr$case when p_action in ('payment', 'return')
      then (transaction_timestamp() at time zone 'Asia/Kolkata')::date else current_date end$expr$;
begin
  if (length(definition) - length(replace(definition, payment_calendar, ''))) <> length(payment_calendar) then
    raise exception 'Sales return calendar migration requires the existing payment calendar';
  end if;
  execute replace(definition, payment_calendar, aftercare_calendar);
end
$migration$;

commit;
