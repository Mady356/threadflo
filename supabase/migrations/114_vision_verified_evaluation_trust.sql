begin;

-- Phase 5B.2. A manifest is a trusted registry only after publish_verified_manifest writes this row.
-- save_eval_manifest from migration 110 is unchanged and cannot create that row.
-- Migration 113 belongs to Phase 6B. This file is 114 so the two can both be applied.
-- Reports are written by record_eval_report from the server calculation. Callers cannot insert metric documents.

create table if not exists public.vision_eval_publications (
 manifest_id text primary key references public.vision_eval_manifests(id),
 business_id uuid not null,
 entity_id uuid not null,
 registry_checksum text not null,
 snapshot_id text not null,
 created_by uuid not null,
 created_at timestamptz not null default now()
);

alter table public.vision_eval_publications enable row level security;
revoke all on public.vision_eval_publications from public, anon, authenticated, service_role;
grant select on public.vision_eval_publications to service_role;
revoke insert on public.vision_eval_reports from public, anon, authenticated, service_role;

drop trigger if exists vision_eval_publication_guard on public.vision_eval_publications;
create trigger vision_eval_publication_guard before update or delete on public.vision_eval_publications
for each row execute function public.vision_eval_immutable();

create or replace function public.publish_verified_manifest(p_business uuid, p_entity uuid, p_actor uuid, p_role text, p_prior text, p_document jsonb)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare prior_row public.vision_eval_manifests; snapshot_row public.vision_motif_gallery_snapshots; family record; registry_body text; saved jsonb; stored_document jsonb; entry jsonb;
begin
 if p_role not in ('owner', 'admin', 'manager') then raise exception 'eval_denied'; end if;
 select * into snapshot_row from public.vision_motif_gallery_snapshots where id = p_document->>'gallerySnapshotId' and business_id = p_business;
 if not found or snapshot_row.checksum is distinct from p_document->>'galleryChecksum' or snapshot_row.document->>'entityId' is distinct from p_entity::text then raise exception 'snapshot_refused'; end if;
 if p_document->>'entityId' is distinct from p_entity::text or p_document->'registry' is null or (p_document->'registry'->>'version') is distinct from '1' or jsonb_typeof(p_document->'registry'->'families') is distinct from 'object' then raise exception 'registry_refused'; end if;
 select coalesce(string_agg(key || ':' || value, ',' order by key), '') into registry_body from jsonb_each_text(p_document->'registry'->'families');
 if p_document->>'registryChecksum' is distinct from encode(digest(convert_to('threadflo.eval-registry.v1|1|' || registry_body, 'utf8'), 'sha256'), 'hex') then raise exception 'registry_refused'; end if;
 for entry in select value from jsonb_array_elements(p_document->'items')
 loop
  if entry->>'split' = 'excluded' then
   if (p_document->'registry'->'families') ? (entry->>'designFamilyId') then raise exception 'registry_refused'; end if;
  elsif (p_document->'registry'->'families'->>(entry->>'designFamilyId')) is distinct from entry->>'split' then raise exception 'registry_refused';
  end if;
 end loop;
 if p_prior is not null then
  select * into prior_row from public.vision_eval_manifests where id = p_prior and business_id = p_business;
  if not found or prior_row.document->>'entityId' is distinct from p_entity::text or prior_row.document->'registry' is null then raise exception 'registry_refused'; end if;
  if not exists(select 1 from public.vision_eval_publications published where published.manifest_id = prior_row.id and published.business_id = p_business and published.entity_id = p_entity) then raise exception 'registry_refused'; end if;
  for family in select key, value from jsonb_each_text(prior_row.document->'registry'->'families')
  loop
   if family.value = 'holdout' and (p_document->'registry'->'families'->>family.key) is distinct from 'holdout' then raise exception 'registry_refused'; end if;
   if family.value is distinct from 'holdout' and (p_document->'registry'->'families'->>family.key) is not null and (p_document->'registry'->'families'->>family.key) is distinct from family.value then raise exception 'registry_refused'; end if;
  end loop;
 elsif exists(select 1 from public.vision_eval_manifests existing where existing.business_id = p_business and existing.document->>'entityId' = p_entity::text and existing.document->>'gallerySnapshotId' = p_document->>'gallerySnapshotId') then
  raise exception 'registry_required';
 end if;
 saved := public.save_eval_manifest(p_business, p_actor, p_role, p_document);
 -- The checksum ignores registry, branch and the other publication fields. An older row with the same checksum must not be stamped.
 stored_document := saved->'document';
 if (stored_document - 'checksum' - 'evidenceClass' - 'sareeAccuracy') is distinct from p_document then raise exception 'registry_refused'; end if;
 insert into public.vision_eval_publications(manifest_id, business_id, entity_id, registry_checksum, snapshot_id, created_by)
 values(saved->>'id', p_business, p_entity, saved->'document'->>'registryChecksum', snapshot_row.id, p_actor);
 return saved;
end $$;

create or replace function public.load_verified_registry(p_business uuid, p_manifest text)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare manifest_row public.vision_eval_manifests; registry_body text;
begin
 select * into manifest_row from public.vision_eval_manifests where id = p_manifest and business_id = p_business;
 if not found or manifest_row.document->'registry' is null or (manifest_row.document->'registry'->>'version') is distinct from '1' then raise exception 'registry_refused'; end if;
 if not exists(select 1 from public.vision_eval_publications published where published.manifest_id = manifest_row.id and published.business_id = p_business and published.entity_id::text = manifest_row.document->>'entityId' and published.registry_checksum = manifest_row.document->>'registryChecksum') then raise exception 'registry_refused'; end if;
 if not exists(select 1 from public.vision_motif_gallery_snapshots snapshot_row where snapshot_row.id = manifest_row.document->>'gallerySnapshotId' and snapshot_row.business_id = p_business and snapshot_row.checksum = manifest_row.document->>'galleryChecksum' and snapshot_row.document->>'entityId' = manifest_row.document->>'entityId') then raise exception 'snapshot_refused'; end if;
 select coalesce(string_agg(key || ':' || value, ',' order by key), '') into registry_body from jsonb_each_text(manifest_row.document->'registry'->'families');
 if manifest_row.document->>'registryChecksum' is distinct from encode(digest(convert_to('threadflo.eval-registry.v1|1|' || registry_body, 'utf8'), 'sha256'), 'hex') then raise exception 'registry_refused'; end if;
 return jsonb_build_object('checksum', manifest_row.checksum, 'evidenceClass', manifest_row.evidence_class, 'document', manifest_row.document);
end $$;

create or replace function public.load_reference_evidence(p_business uuid, p_entity uuid, p_reference uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare ref public.vision_motif_references; session_row public.vision_capture_sessions; observation public.vision_region_observations; asset public.capture_assets; link public.vision_capture_session_assets; feature_job public.visual_pipeline_runs; session_found boolean := false; observation_found boolean := false; asset_found boolean := false; link_found boolean := false; job_found boolean := false; job_payload jsonb := null;
begin
 select * into ref from public.vision_motif_references where id = p_reference and business_id = p_business and entity_id = p_entity;
 if not found then return jsonb_build_object('found', false); end if;
 select * into session_row from public.vision_capture_sessions where id = ref.session_id and business_id = p_business;
 session_found := found;
 select * into observation from public.vision_region_observations where id = ref.observation_id and business_id = p_business;
 observation_found := found;
 select * into asset from public.capture_assets where id = ref.asset_id and business_id = p_business;
 asset_found := found;
 select * into link from public.vision_capture_session_assets where session_id = ref.session_id and asset_id = ref.asset_id and active and generation = ref.generation and asset_version = ref.asset_version and original_sha256 = ref.original_sha256;
 link_found := found;
 select * into feature_job from public.visual_pipeline_runs where business_id = p_business and job_key = 'motif-feature:' || ref.observation_id::text || ':' || ref.revision::text || ':threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1';
 job_found := found;
 if job_found and coalesce(feature_job.job_input->>'revision', '') ~ '^[0-9]+$' then job_payload := jsonb_build_object('id', feature_job.id, 'businessId', feature_job.business_id, 'observationId', feature_job.job_input->>'observationId', 'revision', (feature_job.job_input->>'revision')::int, 'assetSha256', feature_job.job_input->>'sha256', 'vectorSha256', feature_job.output->>'vectorSha256', 'output', feature_job.output); end if;
 return jsonb_build_object(
  'found', true, 'referenceId', ref.id, 'businessId', ref.business_id, 'entityId', ref.entity_id, 'assetId', ref.asset_id, 'observationId', ref.observation_id,
  'revision', ref.revision, 'vectorSha256', ref.vector_sha256, 'originalSha256', ref.original_sha256, 'removedAt', ref.removed_at, 'source', ref.source,
  'checkpointVerified', ref.checkpoint_verified, 'checkpointSha256', ref.checkpoint_sha256,
  'sessionAbandoned', session_found and session_row.workflow = 'abandoned', 'linkActive', link_found,
  'photoCurrent', asset_found and asset.status = 'stored' and asset.removal_requested_at is null and asset.metadata->'original'->>'sha256' = ref.original_sha256 and asset.version = ref.asset_version,
  'regionCurrent', observation_found and observation.revision = ref.revision and observation.review_status = 'saved' and observation.original_sha256 = ref.original_sha256 and observation.asset_id = ref.asset_id,
  'evidenceEligible', public.motif_identity_evidence_eligible(p_business, p_entity, p_reference), 'job', job_payload
 );
end $$;

create or replace function public.load_verified_evaluation(p_business uuid, p_entity uuid, p_actor uuid, p_role text, p_manifest text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare manifest_row public.vision_eval_manifests; snapshot_row public.vision_motif_gallery_snapshots; entry jsonb; evidence jsonb := '[]'::jsonb; catalogue jsonb := '[]'::jsonb; retrievals jsonb := '[]'::jsonb; identities jsonb := '[]'::jsonb; ref_id uuid; source jsonb; shaped jsonb; assocs jsonb; retrieved jsonb; ref_row public.vision_motif_references;
begin
 if p_role not in ('owner', 'admin', 'manager') then raise exception 'eval_denied'; end if;
 perform public.load_verified_registry(p_business, p_manifest);
 select * into manifest_row from public.vision_eval_manifests where id = p_manifest and business_id = p_business;
 select * into snapshot_row from public.vision_motif_gallery_snapshots where id = manifest_row.document->>'gallerySnapshotId' and business_id = p_business;
 if not found then raise exception 'snapshot_refused'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'businessId', i.business_id, 'entityId', i.entity_id, 'status', i.status, 'canonicalId', i.canonical_id, 'confirmedBy', i.confirmed_by)), '[]'::jsonb) into identities
 from public.vision_motif_identities i where i.business_id = p_business and i.entity_id = p_entity;
 for ref_row in select * from public.vision_motif_references listed where listed.business_id = p_business and listed.entity_id = p_entity
 loop
  source := public.load_reference_evidence(p_business, p_entity, ref_row.id);
  select coalesce(jsonb_agg(jsonb_build_object('businessId', a.business_id, 'entityId', a.entity_id, 'identityId', a.identity_id, 'referenceId', a.reference_id, 'state', a.state, 'supersededAt', a.superseded_at, 'referenceRevision', a.reference_revision, 'vectorSha256', a.vector_sha256, 'decidedBy', a.decided_by, 'evidenceEligible', public.motif_identity_evidence_eligible(p_business, p_entity, a.reference_id))), '[]'::jsonb) into assocs
  from public.vision_motif_identity_associations a where a.business_id = p_business and a.entity_id = p_entity and a.reference_id = ref_row.id;
  shaped := case when source->>'found' = 'true' then jsonb_build_object('id', source->>'referenceId', 'businessId', source->>'businessId', 'entityId', source->>'entityId', 'assetId', source->>'assetId', 'observationId', source->>'observationId', 'originalSha256', source->>'originalSha256', 'removedAt', source->'removedAt', 'revision', source->'revision', 'vectorSha256', source->>'vectorSha256', 'sessionAbandoned', source->'sessionAbandoned', 'linkActive', source->'linkActive', 'photoCurrent', source->'photoCurrent', 'regionCurrent', source->'regionCurrent', 'source', source->>'source', 'checkpointVerified', source->'checkpointVerified', 'checkpointSha256', source->>'checkpointSha256') else null end;
  catalogue := catalogue || jsonb_build_array(jsonb_build_object('reference', shaped, 'identities', identities, 'associations', assocs, 'review', jsonb_build_object('labelIndependence', 'unrecorded', 'acceptedSuggestion', false)));
 end loop;
 for entry in select value from jsonb_array_elements(manifest_row.document->'items')
 loop
  source := jsonb_build_object('found', false);
  shaped := null; assocs := '[]'::jsonb;
  retrieved := jsonb_build_object('candidates', '[]'::jsonb, 'status', 'not_run', 'reason', 'The query feature is missing or the saved photograph changed.', 'identityAccepted', false, 'scoreInterpretation', 'uncalibrated_ranking');
  if entry->>'referenceId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   ref_id := (entry->>'referenceId')::uuid;
   select value into shaped from jsonb_array_elements(catalogue) value where value->'reference'->>'id' = ref_id::text;
   if shaped is not null then
    source := shaped;
    shaped := source->'reference';
    assocs := source->'associations';
    select * into ref_row from public.vision_motif_references where id = ref_id and business_id = p_business and entity_id = p_entity;
    retrieved := public.retrieve_motif_snapshot(p_business, p_actor, p_role, p_entity, snapshot_row.id, ref_row.session_id, ref_row.observation_id);
   end if;
  end if;
  evidence := evidence || jsonb_build_array(jsonb_build_object('itemId', entry->>'id', 'reference', shaped, 'identities', identities, 'associations', assocs, 'review', case when shaped is null then null else jsonb_build_object('labelIndependence', 'unrecorded', 'acceptedSuggestion', false) end, 'job', case when shaped is null then null else (select public.load_reference_evidence(p_business, p_entity, (shaped->>'id')::uuid)->'job') end));
  retrievals := retrievals || jsonb_build_array(jsonb_build_object('itemId', entry->>'id', 'status', coalesce(retrieved->>'status', 'not_run'), 'reason', retrieved->>'reason', 'identityAccepted', coalesce(retrieved->'identityAccepted', 'false'::jsonb), 'scoreInterpretation', coalesce(retrieved->>'scoreInterpretation', 'uncalibrated_ranking'), 'candidates', coalesce(retrieved->'candidates', '[]'::jsonb)));
 end loop;
 return jsonb_build_object('blocker', null, 'snapshot', jsonb_build_object('id', snapshot_row.id, 'checksum', snapshot_row.checksum, 'businessId', snapshot_row.business_id, 'entityId', snapshot_row.document->>'entityId', 'modelId', snapshot_row.document->>'modelId', 'modelVersion', snapshot_row.document->>'modelVersion', 'preprocessing', snapshot_row.document->>'preprocessing', 'recipe', snapshot_row.document->>'recipe', 'dimension', snapshot_row.document->'dimension'), 'evidence', evidence, 'catalogue', catalogue, 'retrievals', retrievals);
end $$;

drop function if exists public.record_eval_report(uuid, uuid, uuid, uuid, text, text, jsonb);
drop function if exists public.record_eval_report(uuid, uuid, uuid, uuid, text, text);

create or replace function public.record_eval_report(p_id uuid, p_business uuid, p_entity uuid, p_actor uuid, p_role text, p_manifest text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare manifest_row public.vision_eval_manifests; saved jsonb;
begin
 if p_role not in ('owner', 'admin', 'manager') then raise exception 'eval_denied'; end if;
 select * into manifest_row from public.vision_eval_manifests where id = p_manifest and business_id = p_business;
 if not found or manifest_row.document->>'entityId' is distinct from p_entity::text then raise exception 'registry_refused'; end if;
 if not exists(select 1 from public.vision_eval_publications published where published.manifest_id = manifest_row.id and published.business_id = p_business and published.entity_id = p_entity) then raise exception 'registry_refused'; end if;
 if p_report->>'schema' is distinct from 'threadflo.eval-report.v1' or p_report->'engineeringOnly' is distinct from 'true'::jsonb or p_report->>'empiricalTesting' is distinct from 'NOT_RUN' or p_report->>'sareeAccuracy' is distinct from 'NOT_EVALUATED — insufficient independently reviewed real-garment evidence' or coalesce(p_report->>'evidenceDigest', '') !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_report->'metrics') is distinct from 'object' or jsonb_typeof(p_report->'counts') is distinct from 'object' then raise exception 'report_refused'; end if;
 if p_report->'researchApproval'->>'decision' is distinct from 'refused' or p_report->'researchApproval'->'activatesProduction' is distinct from 'false'::jsonb then raise exception 'research_refused'; end if;
 if p_report->'dataset'->>'id' is distinct from manifest_row.id or p_report->'dataset'->>'checksum' is distinct from manifest_row.checksum or p_report->>'registryChecksum' is distinct from manifest_row.document->>'registryChecksum' then raise exception 'registry_refused'; end if;
 if p_report->'gallerySnapshot'->>'id' is distinct from manifest_row.document->>'gallerySnapshotId' or p_report->'gallerySnapshot'->>'checksum' is distinct from manifest_row.document->>'galleryChecksum' then raise exception 'snapshot_refused'; end if;
 insert into public.vision_eval_reports(id, business_id, entity_id, manifest_id, checksum, document, created_by)
 values(p_id, p_business, p_entity, manifest_row.id, manifest_row.checksum, p_report || jsonb_build_object('runId', p_id, 'schema', 'threadflo.eval-report.v1', 'engineeringOnly', true, 'empiricalTesting', 'NOT_RUN', 'sareeAccuracy', 'NOT_EVALUATED — insufficient independently reviewed real-garment evidence'), p_actor);
 select to_jsonb(r) into saved from public.vision_eval_reports r where r.id = p_id;
 return saved;
end $$;

revoke all on function public.publish_verified_manifest(uuid, uuid, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.record_eval_report(uuid, uuid, uuid, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.load_verified_evaluation(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.publish_verified_manifest(uuid, uuid, uuid, text, text, jsonb) to service_role;
grant execute on function public.record_eval_report(uuid, uuid, uuid, uuid, text, text, jsonb) to service_role;
grant execute on function public.load_reference_evidence(uuid, uuid, uuid) to service_role;
grant execute on function public.load_verified_evaluation(uuid, uuid, uuid, text, text) to service_role;

notify pgrst, 'reload schema';
commit;
