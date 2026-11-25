begin;
drop policy if exists production_transfer_media_api_only on public.media_assets;
create policy production_transfer_media_api_only on public.media_assets as restrictive for select to authenticated
 using(not(metadata ? 'productionTransfer'));
notify pgrst,'reload schema';
commit;
