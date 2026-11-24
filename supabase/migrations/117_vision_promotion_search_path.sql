-- Vision integration audit P1-5: on hosted Supabase pgcrypto lives in the extensions schema. 113 pinned both promotion
-- functions to search_path=public, so their unqualified digest() failed and every promotion request returned 503.
-- 108-112 already pin public, extensions. ALTER FUNCTION keeps the bodies and the grants 115 set.
begin;
alter function public.request_motif_attribute_promotion(uuid, uuid, uuid, text, uuid, text, jsonb) set search_path = public, extensions;
alter function public.decide_motif_attribute_promotion(uuid, uuid, uuid, text, uuid, text, jsonb) set search_path = public, extensions;
commit;
