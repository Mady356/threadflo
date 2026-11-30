-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.guard_production_workspace_stock()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
 if old.status in ('in_production','damaged') and old.metadata ? 'productionJob' and old.metadata->>'productionJob' is not null
 and exists(select 1 from production_jobs where id::text=old.metadata->>'productionJob' and workspace is not null)
 and (new.quantity,new.status,new.location_id,new.company_entity_id,new.metadata) is distinct from (old.quantity,old.status,old.location_id,old.company_entity_id,old.metadata)
 and current_setting('threadflo.production_workspace',true) is distinct from 'on'
 then raise exception 'Managed Production stock requires an identity-aware Production action' using errcode='40001';end if;
 return new;
end $function$

