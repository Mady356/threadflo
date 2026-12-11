begin;
-- Migration 074 validates the date again when the private posting function runs.
-- Use the same merchant day as the return document and its backdating guard.
do $migration$
declare
  original text := pg_get_functiondef(
    'public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure
  );
  payment_only constant text := 'accounting_today date := case when p_action = ''payment''';
begin
  if position(payment_only in original) = 0 then
    raise exception 'Expected the payment accounting calendar installed by 20261128195100';
  end if;
  execute replace(original, payment_only, 'accounting_today date := case when p_action in (''payment'', ''return'')');
end
$migration$;
commit;
