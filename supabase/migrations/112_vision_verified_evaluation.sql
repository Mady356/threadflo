begin;

-- Phase 5B. The split registry lives on the immutable manifest from migration 110.
-- This function refuses a missing, rewritten, or holdout-moving registry. It does not approve a model.
-- Migration 111 belongs to Phase 6 and is intentionally not modified here.

create table if not exists public.vision_eval_reports (
 id uuid primary key,
 business_id uuid not null,
 entity_id uuid not null,
 manifest_id text not null references public.vision_eval_manifests(id),
 checksum text not null,
 document jsonb not null,
 created_by uuid not null,
 created_at timestamptz not null default now()
);

alter table public.vision_eval_reports enable row level security;
revoke all on public.vision_eval_reports from public, anon, authenticated;
grant select, insert on public.vision_eval_reports to service_role;

drop trigger if exists vision_eval_report_guard on public.vision_eval_reports;
create trigger vision_eval_report_guard before update or delete on public.vision_eval_reports
for each row execute function public.vision_eval_immutable();

create or replace function public.publish_verified_manifest(p_business uuid, p_entity uuid, p_actor uuid, p_role text, p_prior text, p_document jsonb)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare prior_row public.vision_eval_manifests; family record; registry_body text; saved jsonb; entry jsonb;
begin
 if p_role not in ('owner', 'admin', 'manager') then raise exception 'eval_denied'; end if;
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
  for family in select key, value from jsonb_each_text(prior_row.document->'registry'->'families')
  loop
   if family.value = 'holdout' and (p_document->'registry'->'families'->>family.key) is distinct from 'holdout' then raise exception 'registry_refused'; end if;
   if family.value is distinct from 'holdout' and (p_document->'registry'->'families'->>family.key) is not null and (p_document->'registry'->'families'->>family.key) is distinct from family.value then raise exception 'registry_refused'; end if;
  end loop;
 elsif exists(select 1 from public.vision_eval_manifests existing where existing.business_id = p_business and existing.document->>'entityId' = p_entity::text and existing.document->>'gallerySnapshotId' = p_document->>'gallerySnapshotId') then
  raise exception 'registry_required';
 end if;
 saved := public.save_eval_manifest(p_business, p_actor, p_role, p_document);
 return saved;
end $$;

create or replace function public.load_verified_registry(p_business uuid, p_manifest text)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare manifest_row public.vision_eval_manifests; registry_body text;
begin
 select * into manifest_row from public.vision_eval_manifests where id = p_manifest and business_id = p_business;
 if not found or manifest_row.document->'registry' is null or (manifest_row.document->'registry'->>'version') is distinct from '1' then raise exception 'registry_refused'; end if;
 select coalesce(string_agg(key || ':' || value, ',' order by key), '') into registry_body from jsonb_each_text(manifest_row.document->'registry'->'families');
 if manifest_row.document->>'registryChecksum' is distinct from encode(digest(convert_to('threadflo.eval-registry.v1|1|' || registry_body, 'utf8'), 'sha256'), 'hex') then raise exception 'registry_refused'; end if;
 return jsonb_build_object('checksum', manifest_row.checksum, 'evidenceClass', manifest_row.evidence_class, 'document', manifest_row.document);
end $$;

create or replace function public.record_eval_report(p_id uuid, p_business uuid, p_entity uuid, p_actor uuid, p_role text, p_manifest text, p_document jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare manifest_row public.vision_eval_manifests; saved jsonb;
begin
 if p_role not in ('owner', 'admin', 'manager') then raise exception 'eval_denied'; end if;
 select * into manifest_row from public.vision_eval_manifests where id = p_manifest and business_id = p_business;
 if not found or manifest_row.document->>'entityId' is distinct from p_entity::text then raise exception 'registry_refused'; end if;
 if p_document->>'sareeAccuracy' is distinct from 'NOT_EVALUATED — insufficient independently reviewed real-garment evidence' or p_document->'researchApproval'->>'decision' is distinct from 'refused' then raise exception 'research_refused'; end if;
 if p_document->>'registryChecksum' is distinct from manifest_row.document->>'registryChecksum' or p_document->>'manifestChecksum' is distinct from manifest_row.checksum then raise exception 'registry_refused'; end if;
 insert into public.vision_eval_reports(id, business_id, entity_id, manifest_id, checksum, document, created_by)
 values(p_id, p_business, p_entity, manifest_row.id, manifest_row.checksum, p_document, p_actor);
 select to_jsonb(r) into saved from public.vision_eval_reports r where r.id = p_id;
 return saved;
end $$;

notify pgrst, 'reload schema';
commit;
