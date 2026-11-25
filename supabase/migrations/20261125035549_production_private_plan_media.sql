begin;
-- Private pre-issue plan evidence is accessed through the authorised plan or
-- immutable issued snapshot API, never a broad media_assets SELECT policy.
drop policy if exists production_plan_media_api_only on public.media_assets;
create policy production_plan_media_api_only on public.media_assets as restrictive for select to authenticated
 using(not(metadata ? 'productionPlan'));
update storage.buckets set allowed_mime_types=array['image/jpeg','image/png','image/webp','application/pdf','video/mp4','video/quicktime','video/webm','audio/mp4','audio/webm','audio/mpeg','audio/wav','audio/ogg']
 where id='threadflo-production-private' and not public;
do $$begin if exists(select 1 from storage.buckets where id='threadflo-production-private' and public) then raise exception 'Production evidence bucket must stay private';end if;end$$;
notify pgrst,'reload schema';
commit;
