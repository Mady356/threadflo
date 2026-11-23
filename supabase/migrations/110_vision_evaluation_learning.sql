begin;
create extension if not exists pgcrypto;

create table if not exists public.vision_eval_manifests (
 id text primary key,
 business_id uuid not null,
 evidence_class text not null check (evidence_class in ('fixture', 'declared')),
 checksum text not null,
 document jsonb not null,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 unique (business_id, checksum)
);

create table if not exists public.vision_model_cards (
 id uuid primary key,
 business_id uuid not null,
 role text not null check (role in ('baseline', 'candidate')),
 model_id text not null,
 model_version text not null,
 checkpoint_sha256 text,
 checkpoint_verified boolean not null,
 preprocessing text not null,
 recipe text not null,
 dimension integer not null,
 dataset_checksum text not null,
 gallery_snapshot_id text not null,
 gallery_checksum text not null,
 threshold text,
 created_by uuid not null,
 created_at timestamptz not null default now()
);

create table if not exists public.vision_promotion_events (
 id uuid primary key,
 business_id uuid not null,
 manifest_id text not null references public.vision_eval_manifests(id),
 candidate_id uuid not null references public.vision_model_cards(id),
 baseline_id uuid not null references public.vision_model_cards(id),
 decision text not null check (decision in ('refused', 'research_approved')),
 reasons jsonb not null,
 rollback_model_card_id uuid,
 research_only boolean not null,
 activates_production boolean not null,
 attributes_accepted boolean not null,
 motif_identity_accepted boolean not null,
 saree_accuracy text not null,
 created_by uuid not null,
 created_at timestamptz not null default now()
);

alter table public.vision_eval_manifests enable row level security;
alter table public.vision_model_cards enable row level security;
alter table public.vision_promotion_events enable row level security;
revoke all on public.vision_eval_manifests, public.vision_model_cards, public.vision_promotion_events from public, anon, authenticated;
grant select, insert on public.vision_eval_manifests, public.vision_model_cards, public.vision_promotion_events to service_role;

create or replace function public.vision_eval_immutable()
returns trigger language plpgsql security invoker set search_path=public as $$
begin
 raise exception 'eval_immutable';
end $$;

drop trigger if exists vision_eval_manifest_guard on public.vision_eval_manifests;
create trigger vision_eval_manifest_guard before update or delete on public.vision_eval_manifests
for each row execute function public.vision_eval_immutable();
drop trigger if exists vision_model_card_guard on public.vision_model_cards;
create trigger vision_model_card_guard before update or delete on public.vision_model_cards
for each row execute function public.vision_eval_immutable();
drop trigger if exists vision_promotion_guard on public.vision_promotion_events;
create trigger vision_promotion_guard before update or delete on public.vision_promotion_events
for each row execute function public.vision_eval_immutable();

create or replace function public.save_eval_manifest(p_business uuid, p_actor uuid, p_role text, p_document jsonb)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare evidence text; canonical text; manifest_checksum text; manifest_id text; saved jsonb; entry jsonb; seen_family jsonb := '{}'::jsonb; seen_asset jsonb := '{}'::jsonb;
begin
 if p_role not in ('owner', 'admin', 'manager') then raise exception 'eval_denied'; end if;
 if p_document->>'schema' is distinct from 'threadflo.eval-dataset.v1' or jsonb_typeof(p_document->'items') is distinct from 'array' then raise exception 'eval_denied'; end if;
 if exists(select 1 from jsonb_array_elements(p_document->'items') item where item->>'evidenceClass' = 'keyless') and exists(select 1 from jsonb_array_elements(p_document->'items') item where coalesce(item->>'evidenceClass', '') <> 'keyless') then raise exception 'mixed_evidence'; end if;
 evidence := case when jsonb_array_length(p_document->'items') > 0 and not exists(select 1 from jsonb_array_elements(p_document->'items') item where coalesce(item->>'evidenceClass', '') = 'keyless' or coalesce(item->>'observationId', '') = '' or coalesce(item->>'referenceId', '') = '' or coalesce(item->>'referenceRevision', '') = '' or coalesce(item->>'vectorSha256', '') = '') then 'declared' else 'fixture' end;
 for entry in select value from jsonb_array_elements(p_document->'items')
 loop
  if entry->>'evidenceClass' = 'keyless' then
   if entry->>'split' is distinct from 'excluded' then raise exception 'leakage'; end if;
  elsif entry->>'split' = 'excluded' then
   null;
  elsif entry->>'split' not in ('development', 'validation', 'holdout') then raise exception 'leakage';
  else
   if seen_family ? (entry->>'designFamilyId') and seen_family->>(entry->>'designFamilyId') is distinct from entry->>'split' then raise exception 'leakage'; end if;
   if seen_asset ? (entry->>'sourceAssetId') and seen_asset->>(entry->>'sourceAssetId') is distinct from entry->>'split' then raise exception 'leakage'; end if;
   seen_family := seen_family || jsonb_build_object(entry->>'designFamilyId', entry->>'split');
   seen_asset := seen_asset || jsonb_build_object(entry->>'sourceAssetId', entry->>'split');
  end if;
 end loop;
 select coalesce(string_agg(item->>'id' || ':' || case when coalesce(item->>'evidenceClass', '') <> 'keyless' and coalesce(item->>'observationId', '') <> '' and coalesce(item->>'referenceId', '') <> '' and coalesce(item->>'referenceRevision', '') <> '' and coalesce(item->>'vectorSha256', '') <> '' then 'declared' else 'fixture' end || ':self-declared:' || coalesce(item->>'sourceAssetId', '') || ':' || coalesce(item->>'observationId', '') || ':' || coalesce(item->>'referenceId', '') || ':' || coalesce(item->>'referenceRevision', '') || ':' || coalesce(item->>'vectorSha256', '') || ':' || coalesce(item->>'labelSource', '') || ':' || coalesce(item->>'labelRevision', '') || ':' || coalesce(item->>'designFamilyId', '') || ':' || coalesce(item->>'sourceGroupId', '') || ':' || coalesce(item->>'split', '') || ':' || coalesce(item->>'condition', '') || ':' || case when item->>'cannotAssess' = 'true' then '1' else '0' end || ':' || coalesce(item->>'expectedId', '') || ':' || case when item->>'novel' = 'true' then '1' else '0' end, ',' order by item->>'id'), '') into canonical
 from jsonb_array_elements(p_document->'items') item;
 canonical := 'threadflo.eval-dataset.v1|' || evidence || '|threadflo.dinov2-vits14-384|1.0.0|b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9|imagenet-resize-224-bicubic@1.0.0|bbox-crop-v1|384|' || coalesce(p_document->>'gallerySnapshotId', '') || '|' || coalesce(p_document->>'galleryChecksum', '') || '|' || coalesce(p_document->>'threshold', '') || '|' || canonical;
 manifest_checksum := encode(digest(convert_to(canonical, 'utf8'), 'sha256'), 'hex');
 manifest_id := 'eval-' || replace(p_business::text, '-', '') || '-' || left(manifest_checksum, 16);
 insert into public.vision_eval_manifests(id, business_id, evidence_class, checksum, document, created_by)
 values(manifest_id, p_business, evidence, manifest_checksum, p_document || jsonb_build_object('checksum', manifest_checksum, 'evidenceClass', evidence, 'sareeAccuracy', 'NOT_EVALUATED — insufficient independently reviewed real-garment evidence'), p_actor)
 on conflict (business_id, checksum) do nothing;
 select to_jsonb(m) into saved from public.vision_eval_manifests m where m.business_id = p_business and m.checksum = manifest_checksum;
 return saved;
end $$;

create or replace function public.register_model_card(p_id uuid, p_business uuid, p_actor uuid, p_role text, p_card jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare saved jsonb;
begin
 if p_role not in ('owner', 'admin', 'manager') then raise exception 'eval_denied'; end if;
 if p_card->>'role' not in ('baseline', 'candidate') or coalesce(p_card->>'datasetChecksum', '') = '' or coalesce(p_card->>'gallerySnapshotId', '') = '' then raise exception 'eval_denied'; end if;
 insert into public.vision_model_cards(id, business_id, role, model_id, model_version, checkpoint_sha256, checkpoint_verified, preprocessing, recipe, dimension, dataset_checksum, gallery_snapshot_id, gallery_checksum, threshold, created_by)
 values(p_id, p_business, p_card->>'role', p_card->>'modelId', p_card->>'modelVersion', p_card->>'checkpointSha256', false, p_card->>'preprocessing', p_card->>'recipe', coalesce((p_card->>'dimension')::integer, 0), p_card->>'datasetChecksum', p_card->>'gallerySnapshotId', p_card->>'galleryChecksum', p_card->>'threshold', p_actor);
 select to_jsonb(c) into saved from public.vision_model_cards c where c.id = p_id;
 return saved;
end $$;

create or replace function public.record_promotion(p_id uuid, p_business uuid, p_actor uuid, p_role text, p_manifest text, p_candidate uuid, p_baseline uuid, p_approval uuid, p_rollback uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare manifest public.vision_eval_manifests; candidate public.vision_model_cards; baseline public.vision_model_cards; rollback public.vision_model_cards; rollback_found boolean := false; reasons jsonb := '["verification_unavailable"]'::jsonb; saved jsonb; holdout_answered integer; holdout_families integer;
begin
 if p_role not in ('owner', 'admin', 'manager') then raise exception 'eval_denied'; end if;
 select * into manifest from public.vision_eval_manifests where id = p_manifest and business_id = p_business;
 if not found then raise exception 'eval_denied'; end if;
 select * into candidate from public.vision_model_cards where id = p_candidate and business_id = p_business;
 if not found then raise exception 'eval_denied'; end if;
 select * into baseline from public.vision_model_cards where id = p_baseline and business_id = p_business;
 if not found then raise exception 'eval_denied'; end if;
 select * into rollback from public.vision_model_cards where id = p_rollback and business_id = p_business;
 rollback_found := found;
 if not rollback_found then reasons := reasons || jsonb_build_array('rollback_incompatible');
 elsif rollback.role is distinct from 'baseline' or rollback.dataset_checksum is distinct from candidate.dataset_checksum or rollback.gallery_snapshot_id is distinct from candidate.gallery_snapshot_id or rollback.preprocessing is distinct from candidate.preprocessing or rollback.recipe is distinct from candidate.recipe or rollback.dimension is distinct from candidate.dimension then reasons := reasons || jsonb_build_array('rollback_incompatible'); end if;
 if p_approval is distinct from p_actor then reasons := reasons || jsonb_build_array('approval_unverified'); end if;
 if p_actor = candidate.created_by then reasons := reasons || jsonb_build_array('approval_not_independent'); end if;
 if not candidate.checkpoint_verified then reasons := reasons || jsonb_build_array('checkpoint_unverified'); end if;
 select count(*), count(distinct item->>'designFamilyId') into holdout_answered, holdout_families from jsonb_array_elements(manifest.document->'items') item where item->>'split' = 'holdout' and coalesce(item->>'cannotAssess', 'false') <> 'true';
 if manifest.evidence_class is distinct from 'declared' or holdout_answered < 30 or holdout_families < 5 then reasons := reasons || jsonb_build_array('insufficient_evidence'); end if;
 insert into public.vision_promotion_events(id, business_id, manifest_id, candidate_id, baseline_id, decision, reasons, rollback_model_card_id, research_only, activates_production, attributes_accepted, motif_identity_accepted, saree_accuracy, created_by)
 values(p_id, p_business, manifest.id, candidate.id, baseline.id, 'refused', reasons, case when rollback_found then rollback.id else null end, true, false, false, false, 'NOT_EVALUATED — insufficient independently reviewed real-garment evidence', p_actor);
 select to_jsonb(e) into saved from public.vision_promotion_events e where e.id = p_id;
 return saved;
end $$;

notify pgrst, 'reload schema';
commit;
