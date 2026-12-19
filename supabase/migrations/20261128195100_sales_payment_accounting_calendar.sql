begin;
-- Migration 074 attached the legacy accounting checks to the session calendar.
-- Collections use India's business day at both the API and receipt boundaries.
-- Change the comparison and fallback date for payment only. Preserve historical
-- commands, exact replays, role checks and the private function's existing ACL.
do $migration$
declare
  definition text := pg_get_functiondef(
    'public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure
  );
  declaration constant text := 'v sales_visits%rowtype;';
  fallback constant text := $expr$coalesce(nullif(p_payload->>'accountingDate','')::date,current_date)$expr$;
begin
  if position(declaration in definition) = 0
     or position($expr$(p_payload->>'accountingDate')::date>current_date$expr$ in definition) = 0
     or position($expr$(p_payload->>'accountingDate')::date<current_date$expr$ in definition) = 0
     or position(fallback in definition) = 0 then
    raise exception 'Sales accounting calendar migration requires the migration 074 date checks';
  end if;
  definition := replace(definition, declaration, $decl$
    accounting_today date := case when p_action = 'payment'
      then (transaction_timestamp() at time zone 'Asia/Kolkata')::date else current_date end;
    v sales_visits%rowtype;$decl$);
  definition := replace(definition, $expr$(p_payload->>'accountingDate')::date>current_date$expr$,
                                    $expr$(p_payload->>'accountingDate')::date>accounting_today$expr$);
  definition := replace(definition, $expr$(p_payload->>'accountingDate')::date<current_date$expr$,
                                    $expr$(p_payload->>'accountingDate')::date<accounting_today$expr$);
  execute replace(definition, fallback, $expr$coalesce(nullif(p_payload->>'accountingDate','')::date,accounting_today)$expr$);
end
$migration$;
commit;
