-- Additive JSONB extensions. No historical prediction or catalogue value is rewritten.
begin;
create or replace function public.protect_surface_history() returns trigger
language plpgsql set search_path=public as $$
begin
 if not coalesce(new.document->'visual_evidence','[]'::jsonb) @> coalesce(old.document->'visual_evidence','[]'::jsonb)
 or not coalesce(new.document->'visual_label_reviews','[]'::jsonb) @> coalesce(old.document->'visual_label_reviews','[]'::jsonb) then
   raise exception 'Visual evidence and visibility review history are append-only';
 end if;
 return new;
end $$;
drop trigger if exists surface_history_immutable on public.clothing_profiles;
create trigger surface_history_immutable before update on public.clothing_profiles
for each row execute function public.protect_surface_history();
create or replace function public.mark_surface_pipeline() returns trigger
language plpgsql set search_path=public as $$
begin
 if new.job_key like '%surface-v1%' then new.pipeline_version='surface-v1'; end if;
 return new;
end $$;
drop trigger if exists surface_pipeline_version on public.visual_pipeline_runs;
create trigger surface_pipeline_version before insert on public.visual_pipeline_runs
for each row execute function public.mark_surface_pipeline();
commit;
