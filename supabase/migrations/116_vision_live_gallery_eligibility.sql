-- Vision integration audit P1-4: 108 admitted references whose photograph was removed or retaken, or whose region was superseded,
-- into new snapshots and ranked them in retrieval. Both now require motif_identity_evidence_eligible (109), the same live check
-- identities, product links and promotion already apply. Published snapshots are immutable and keep their recorded membership;
-- retrieval drops members that are no longer eligible. CREATE OR REPLACE keeps the grants 115 set.
begin;

create or replace function public.publish_motif_gallery_snapshot(p_business uuid,p_actor uuid,p_role text,p_entity uuid)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare canonical text; snapshot_checksum text; snapshot_id text; snapshot_document jsonb; saved jsonb;
begin
 if p_role not in ('owner','admin','manager') then raise exception 'reference_denied'; end if;
 create temporary table motif_snapshot_eligible(id uuid, revision integer, vector_sha text, crop_sha text) on commit drop;
 insert into motif_snapshot_eligible
 with latest as (
  select distinct on (reference_id, kind) reference_id, kind, decision
  from public.vision_motif_review_events where business_id=p_business
  order by reference_id, kind, created_at desc
 ), actor_latest as (
  select distinct on (reference_id, kind, actor_id) reference_id, kind, decision
  from public.vision_motif_review_events where business_id=p_business and kind in ('inclusion','usability')
  order by reference_id, kind, actor_id, created_at desc
 ), disagreement as (
  select reference_id from actor_latest group by reference_id, kind having count(distinct decision) > 1
 )
 select r.id, r.revision, r.vector_sha256, r.crop_sha256 from public.vision_motif_references r
 where r.business_id=p_business and r.entity_id=p_entity and r.target_type is distinct from 'draft' and r.removed_at is null and r.source='dinov2-worker' and r.model_id='threadflo.dinov2-vits14-384' and r.model_version='1.0.0' and r.preprocessing='imagenet-resize-224-bicubic@1.0.0' and r.recipe='bbox-crop-v1'
 and exists(select 1 from latest u where u.reference_id=r.id and u.kind='usability' and u.decision='usable')
 and exists(select 1 from latest i where i.reference_id=r.id and i.kind='inclusion' and i.decision='include')
 and not exists(select 1 from disagreement d where d.reference_id=r.id)
 and public.motif_identity_evidence_eligible(p_business, p_entity, r.id);
 select coalesce(string_agg(id::text||':'||revision::text||':'||vector_sha||':'||crop_sha, ',' order by id::text), '') into canonical from motif_snapshot_eligible;
 snapshot_checksum := encode(digest(convert_to(p_entity::text||'|'||p_business::text||'|reviewed-usable-eligible-v1|threadflo.dinov2-vits14-384|1.0.0|imagenet-resize-224-bicubic@1.0.0|bbox-crop-v1|384|'||canonical, 'utf8'), 'sha256'), 'hex');
 snapshot_id := 'gallery-'||left(snapshot_checksum, 16);
 snapshot_document := jsonb_build_object('id', snapshot_id, 'businessId', p_business, 'entityId', p_entity, 'checksum', snapshot_checksum, 'policy', 'reviewed-usable-eligible-v1', 'modelId', 'threadflo.dinov2-vits14-384', 'modelVersion', '1.0.0', 'preprocessing', 'imagenet-resize-224-bicubic@1.0.0', 'recipe', 'bbox-crop-v1', 'dimension', 384, 'references', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'revision', revision, 'vectorSha256', vector_sha, 'cropSha256', crop_sha) order by id::text) from motif_snapshot_eligible), '[]'::jsonb));
 insert into public.vision_motif_gallery_snapshots(id,business_id,checksum,document,created_by)
 values(snapshot_id,p_business,snapshot_checksum,snapshot_document,p_actor)
 on conflict (business_id, checksum) do nothing;
 select s.document into saved from public.vision_motif_gallery_snapshots s where s.business_id=p_business and s.checksum=snapshot_checksum;
 return saved;
end $$;

create or replace function public.retrieve_motif_snapshot(p_business uuid,p_actor uuid,p_role text,p_entity uuid,p_snapshot text,p_session uuid,p_observation uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare snapshot_row public.vision_motif_gallery_snapshots; session_row public.vision_capture_sessions; observation public.vision_region_observations; asset public.capture_assets; link public.vision_capture_session_assets; feature_job public.visual_pipeline_runs; query_vector jsonb; result jsonb;
begin
 if p_role not in ('owner','admin','manager','purchase') then raise exception 'reference_denied'; end if;
 select * into snapshot_row from public.vision_motif_gallery_snapshots where id=p_snapshot and business_id=p_business;
 if not found or snapshot_row.document->>'entityId' is distinct from p_entity::text then raise exception 'snapshot_denied'; end if;
 select * into session_row from public.vision_capture_sessions where id=p_session and business_id=p_business and entity_id=p_entity;
 if not found then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 if session_row.target_type = 'draft' and session_row.user_id is distinct from p_actor then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 select * into observation from public.vision_region_observations where id=p_observation and business_id=p_business and session_id=p_session;
 if not found or observation.review_status is distinct from 'saved' then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 select * into asset from public.capture_assets where id=observation.asset_id and business_id=p_business;
 if not found or asset.entity_id is distinct from session_row.entity_id or asset.target_type is distinct from session_row.target_type or asset.target_id is distinct from session_row.target_id or asset.line_id is distinct from session_row.line_id or asset.status is distinct from 'stored' or asset.removal_requested_at is not null or asset.metadata->'original'->>'sha256' is distinct from observation.original_sha256 then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 select * into link from public.vision_capture_session_assets where session_id=p_session and asset_id=observation.asset_id and active and generation=observation.generation and asset_version=observation.asset_version and original_sha256=observation.original_sha256;
 if not found then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 select * into feature_job from public.visual_pipeline_runs where business_id=p_business and lease_protocol=1 and job_key='motif-feature:'||observation.id::text||':'||observation.revision::text||':threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1';
 if not found or feature_job.output->>'status' is distinct from 'extracted' or feature_job.job_input->>'sha256' is distinct from observation.original_sha256 then
  return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', 'not_run', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', '[]'::jsonb, 'reason', 'The query feature is missing or the saved photograph changed.');
 end if;
 query_vector := (feature_job.output->>'vectorCanonical')::jsonb;
 with allowed as (
  select value->>'id' as id from jsonb_array_elements(snapshot_row.document->'references') value
 ), scored as (
  select r.id as reference_id,
   (select case when g.decision='group_add' then g.group_id else null end from public.vision_motif_review_events g where g.reference_id=r.id and g.kind='group' order by g.created_at desc limit 1) as group_id, -- Live label. A group edit does not change the stored snapshot.
   (select sum((q.value::float8)*(g.value::float8)) from jsonb_array_elements_text(query_vector) with ordinality q(value, n) join jsonb_array_elements_text(r.vector) with ordinality g(value, n) on g.n=q.n)
    / nullif(sqrt((select sum(power(value::float8, 2)) from jsonb_array_elements_text(query_vector) value)) * sqrt((select sum(power(value::float8, 2)) from jsonb_array_elements_text(r.vector) value)), 0) as cosine
  from public.vision_motif_references r
  join allowed on allowed.id=r.id::text
  where r.business_id=p_business and r.entity_id=p_entity and r.removed_at is null and r.target_type is distinct from 'draft'
   and r.asset_id is distinct from observation.asset_id and r.original_sha256 is distinct from observation.original_sha256 and r.observation_id is distinct from observation.id
   and r.model_id='threadflo.dinov2-vits14-384' and r.model_version='1.0.0' and r.preprocessing='imagenet-resize-224-bicubic@1.0.0' and r.recipe='bbox-crop-v1'
   and public.motif_identity_evidence_eligible(p_business, p_entity, r.id) -- Live: a snapshot member whose photograph or region changed since is not ranked.
 )
 select coalesce(jsonb_agg(jsonb_build_object('referenceId', reference_id, 'groupId', group_id, 'cosine', cosine, 'provisional', true, 'scoreInterpretation', 'uncalibrated_ranking') order by cosine desc), '[]'::jsonb) into result
 from (select * from scored where cosine is not null order by cosine desc limit 5) top_rows;
 return jsonb_build_object('snapshotId', snapshot_row.id, 'checksum', snapshot_row.checksum, 'status', case when jsonb_array_length(result)=0 then 'no_reliable_match' else 'candidates' end, 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking', 'candidates', result, 'reason', 'Uncalibrated ranking. A similar crop is not an accepted motif identity.');
end $$;

notify pgrst, 'reload schema';
commit;
