-- Vision integration audit: hosted Supabase grants EXECUTE on every new public function to anon and authenticated by default.
-- Migrations 105-107, 109, 111 and 113 revoke that explicitly; 108, 110, 112 and 114 did not for the functions below, and
-- load_reference_evidence (114) is SECURITY DEFINER, so an anonymous API caller could read any reference's source state.
-- Only the server (service_role) calls these. Trigger functions are revoked too; they cannot be called directly anyway.
begin;

do $$
declare signature text;
begin
 foreach signature in array array[
  'public.protect_vision_capture_session()',
  'public.protect_vision_region_observation()',
  'public.supersede_regions_for_inactive_view()',
  'public.protect_vision_region_specialist_evidence()',
  'public.vision_motif_reference_guard()',
  'public.vision_motif_review_guard()',
  'public.vision_motif_snapshot_guard()',
  'public.vision_eval_immutable()'
 ] loop
  execute format('revoke all on function %s from public, anon, authenticated', signature);
 end loop;
 foreach signature in array array[
  'public.enqueue_motif_feature_job(uuid,uuid,uuid,text,jsonb)',
  'public.save_motif_reference(uuid,uuid,uuid,text,uuid,text,uuid,text)',
  'public.append_motif_review(uuid,uuid,uuid,text,uuid,text,text,uuid,text)',
  'public.revoke_motif_reference(uuid,uuid,text,uuid)',
  'public.list_motif_gallery(uuid,uuid,text,uuid)',
  'public.publish_motif_gallery_snapshot(uuid,uuid,text,uuid)',
  'public.retrieve_motif_snapshot(uuid,uuid,text,uuid,text,uuid,uuid)',
  'public.save_eval_manifest(uuid,uuid,text,jsonb)',
  'public.register_model_card(uuid,uuid,uuid,text,jsonb)',
  'public.record_promotion(uuid,uuid,uuid,text,text,uuid,uuid,uuid,uuid)',
  'public.load_verified_registry(uuid,text)',
  'public.load_reference_evidence(uuid,uuid,uuid)'
 ] loop
  execute format('revoke all on function %s from public, anon, authenticated', signature);
  execute format('grant execute on function %s to service_role', signature);
 end loop;
end $$;

notify pgrst, 'reload schema';
commit;
