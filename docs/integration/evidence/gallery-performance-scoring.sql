with allowed as (
  select value->>'id' as id from jsonb_array_elements($1::jsonb->'references') value
 ), scored as (
  select r.id as reference_id,
   (select case when g.decision='group_add' then g.group_id else null end from public.vision_motif_review_events g where g.reference_id=r.id and g.kind='group' order by g.created_at desc limit 1) as group_id, -- Live label. A group edit does not change the stored snapshot.
   (select sum((q.value::float8)*(g.value::float8)) from jsonb_array_elements_text($7::jsonb) with ordinality q(value, n) join jsonb_array_elements_text(r.vector) with ordinality g(value, n) on g.n=q.n)
    / nullif(sqrt((select sum(power(value::float8, 2)) from jsonb_array_elements_text($7::jsonb) value)) * sqrt((select sum(power(value::float8, 2)) from jsonb_array_elements_text(r.vector) value)), 0) as cosine
  from public.vision_motif_references r
  join allowed on allowed.id=r.id::text
  where r.business_id=$2::uuid and r.entity_id=$3::uuid and r.removed_at is null and r.target_type is distinct from 'draft'
   and r.asset_id is distinct from $4::uuid and r.original_sha256 is distinct from $5::text and r.observation_id is distinct from $6::uuid
   and r.model_id='threadflo.dinov2-vits14-384' and r.model_version='1.0.0' and r.preprocessing='imagenet-resize-224-bicubic@1.0.0' and r.recipe='bbox-crop-v1'
   and public.motif_identity_evidence_eligible($2::uuid, $3::uuid, r.id) -- Live: a snapshot member whose photograph or region changed since is not ranked.
 )
 select coalesce(jsonb_agg(jsonb_build_object('referenceId', reference_id, 'groupId', group_id, 'cosine', cosine, 'provisional', true, 'scoreInterpretation', 'uncalibrated_ranking') order by cosine desc), '[]'::jsonb) 
 from (select * from scored where cosine is not null order by cosine desc limit 5) top_rows;
