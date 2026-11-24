-- Audit Phase F (P1-5 scale): with 2,000 genuinely eligible references, 116's publish_motif_gallery_snapshot took ~8.2 s on
-- hosted Supabase, over PostgREST's 8 s statement_timeout, so the API returned 503. Cause: the review-decision CTEs were probed
-- per reference (the disagreement anti-join recomputed every reviewer's latest decision 2,011 times). Same rule, evaluated once:
-- latest decisions are aggregated per reference and hash-joined. Everything else is byte-identical to 116; CREATE OR REPLACE
-- keeps the 115 grants. Membership and checksum are unchanged (asserted by test:vision-real-schema §9b).
begin;
create or replace function public.publish_motif_gallery_snapshot(p_business uuid,p_actor uuid,p_role text,p_entity uuid)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare canonical text; snapshot_checksum text; snapshot_id text; snapshot_document jsonb; saved jsonb;
begin
 if p_role not in ('owner','admin','manager') then raise exception 'reference_denied'; end if;
 create temporary table motif_snapshot_eligible(id uuid, revision integer, vector_sha text, crop_sha text) on commit drop;
 insert into motif_snapshot_eligible
 with latest as materialized (
  select distinct on (reference_id, kind) reference_id, kind, decision
  from public.vision_motif_review_events where business_id=p_business
  order by reference_id, kind, created_at desc
 ), reviewed as (
  -- One row per reference with its latest usability and inclusion decision (the same rule as 116), joined once.
  select reference_id from latest group by reference_id
  having bool_or(kind='usability' and decision='usable') and bool_or(kind='inclusion' and decision='include')
 ), actor_latest as (
  select distinct on (reference_id, kind, actor_id) reference_id, kind, decision
  from public.vision_motif_review_events where business_id=p_business and kind in ('inclusion','usability')
  order by reference_id, kind, actor_id, created_at desc
 ), disagreement as materialized (
  select distinct reference_id from actor_latest group by reference_id, kind having count(distinct decision) > 1
 )
 select r.id, r.revision, r.vector_sha256, r.crop_sha256 from public.vision_motif_references r
 join reviewed v on v.reference_id=r.id
 left join disagreement d on d.reference_id=r.id
 where r.business_id=p_business and r.entity_id=p_entity and r.target_type is distinct from 'draft' and r.removed_at is null and r.source='dinov2-worker' and r.model_id='threadflo.dinov2-vits14-384' and r.model_version='1.0.0' and r.preprocessing='imagenet-resize-224-bicubic@1.0.0' and r.recipe='bbox-crop-v1'
 and d.reference_id is null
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

commit;
