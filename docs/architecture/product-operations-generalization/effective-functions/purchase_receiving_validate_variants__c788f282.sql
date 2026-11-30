-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.purchase_receiving_validate_variants(p_line jsonb, p_parts jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare plan jsonb;part record;maximum numeric;
begin
 if nullif(p_line->>'receiptVariantPlan','') is null then return;end if;
 plan:=(p_line->>'receiptVariantPlan')::jsonb;
 if jsonb_typeof(plan)<>'array' or jsonb_array_length(plan)>50 or exists(select 1 from jsonb_array_elements(plan) x where (x->>'quantity')::numeric<0) or (select sum((x->>'quantity')::numeric) from jsonb_array_elements(plan)x) is distinct from (p_line->>'qty')::numeric then raise exception 'invalid_invoiced_variant_plan';end if;
 for part in select coalesce(x->>'colour','') colour,coalesce(x->>'size','') size,sum((x->>'quantity')::numeric) quantity from jsonb_array_elements(p_parts)x group by coalesce(x->>'colour',''),coalesce(x->>'size','') loop
  select coalesce(sum((x->>'quantity')::numeric),0) into maximum from jsonb_array_elements(plan)x where coalesce(x->>'colour','')=part.colour and coalesce(x->>'size','')=part.size;
  if part.quantity>maximum then raise exception 'received_variant_exceeds_invoiced';end if;
 end loop;
end $function$

