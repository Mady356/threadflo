-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.guard_retail_piece()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
 if old.metadata->>'physicalIdentityVersion'='1' and (new.barcode is distinct from old.barcode or new.product_id is distinct from old.product_id
   or new.metadata->>'physicalIdentityVersion' is distinct from '1') then raise exception 'immutable_piece_identity';end if;
 if new.metadata->>'physicalIdentityVersion'='1' and (new.barcode is null or new.quantity not in (0,1)) then raise exception 'invalid_physical_piece';end if;
 return new;
end $function$

