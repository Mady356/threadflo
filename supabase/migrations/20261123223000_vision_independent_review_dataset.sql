begin;

-- Phase 7 adds provenance to the existing Phase 4 catalogue, not another identity catalogue.
-- Version checked against the complete fetched remote-branch inventory (151 filenames).
-- Apply before 20261123235900_security_client_role_baseline.sql. No hosted execution is authorized.
create table public.vision_motif_review_sessions (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, entity_id uuid not null,
 reference_id uuid not null references public.vision_motif_references(id), reviewer_id uuid not null,
 reviewer_role text not null, source_pin jsonb not null, idempotency_key text not null,
 created_at timestamptz not null default clock_timestamp(), unique(business_id, reviewer_id, idempotency_key)
);
create table public.vision_motif_suggestion_exposures (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, entity_id uuid not null,
 reviewer_id uuid not null, asset_sha256 text not null, observation_id uuid not null, observation_revision integer not null,
 kind text not null check(kind in ('model-suggestion','identity-label')),
 created_at timestamptz not null default clock_timestamp(),
 unique(business_id, entity_id, reviewer_id, asset_sha256, observation_id, observation_revision, kind)
);
create table public.vision_motif_review_decisions (
 id uuid primary key default gen_random_uuid(), session_id uuid not null unique references public.vision_motif_review_sessions(id),
 business_id uuid not null, entity_id uuid not null, reference_id uuid not null references public.vision_motif_references(id),
 reviewer_id uuid not null, reviewer_role text not null, source_pin jsonb not null,
 decision text not null check(decision in ('identity','novel','cannot_assess','uncertain')),
 human_description text not null check(length(btrim(human_description)) between 1 and 500),
 identity_id uuid references public.vision_motif_identities(id), identity_revision integer,
 model_suggestions_visible boolean not null, prior_label_visible boolean not null,
 label_independence text not null check(label_independence in ('independent','model-influenced','unrecorded')),
 request_sha256 text not null, created_at timestamptz not null default clock_timestamp(),
 check ((decision='identity') = (identity_id is not null and identity_revision is not null)),
 check(label_independence <> 'independent' or (not model_suggestions_visible and not prior_label_visible))
);
create table public.vision_motif_review_adjudications (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, entity_id uuid not null,
 reference_id uuid not null references public.vision_motif_references(id),
 decision_ids uuid[] not null, selected_decision_id uuid not null references public.vision_motif_review_decisions(id),
 source_pin jsonb not null, adjudicator_id uuid not null, adjudicator_role text not null,
 rationale text not null check(length(btrim(rationale)) between 1 and 500),
 idempotency_key text not null, created_at timestamptz not null default clock_timestamp(),
 unique(business_id, adjudicator_id, idempotency_key)
);
create table public.vision_eval_source_events (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, entity_id uuid not null,
 reference_id uuid not null references public.vision_motif_references(id), source_pin jsonb not null,
 kind text not null check(kind in ('authorize','revoke')), evidence_kind text not null check(evidence_kind in ('fixture','real-garment')),
 garment_source_id text not null check(length(btrim(garment_source_id)) between 1 and 160),
 garment_source text not null check(length(btrim(garment_source)) between 1 and 500),
 authorization_reference text not null check(length(btrim(authorization_reference)) between 1 and 500),
 design_family_id text not null check(length(btrim(design_family_id)) between 1 and 160),
 condition text not null check(condition in ('colour','scale','spacing','arrangement','similar_colour','similar_style','similar_shape','novel','blur','lighting','partial_visibility')),
 actor_id uuid not null, actor_role text not null, idempotency_key text not null, request_sha256 text not null,
 created_at timestamptz not null default clock_timestamp(), unique(business_id, actor_id, idempotency_key)
);
create index vision_motif_decision_roster on public.vision_motif_review_decisions(business_id,entity_id,reference_id,reviewer_id,created_at desc,id);
create index vision_motif_exposure_source on public.vision_motif_suggestion_exposures(business_id,entity_id,reviewer_id,asset_sha256);
create index vision_eval_source_current on public.vision_eval_source_events(business_id,entity_id,reference_id,created_at desc,id);

do $$ declare name text; begin
 foreach name in array array['vision_motif_review_sessions','vision_motif_suggestion_exposures','vision_motif_review_decisions','vision_motif_review_adjudications','vision_eval_source_events'] loop
  execute format('alter table public.%I enable row level security',name);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',name);
  execute format('grant select on public.%I to service_role',name);
  execute format('create trigger %I before update or delete on public.%I for each row execute function public.vision_motif_append_only_guard()', name||'_immutable',name);
  execute format('create trigger %I before truncate on public.%I for each statement execute function public.vision_motif_append_only_guard()',name||'_no_truncate',name);
 end loop;
end $$;

create function public.motif_review_source_pin(p_business uuid,p_entity uuid,p_reference uuid)
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('referenceId',r.id,'referenceRevision',r.revision,'vectorSha256',r.vector_sha256,
  'assetId',r.asset_id,'assetVersion',r.asset_version,'photographSha256',r.original_sha256,
  'observationId',r.observation_id,'generation',r.generation,'geometry',r.geometry)
 from public.vision_motif_references r where r.id=p_reference and r.business_id=p_business and r.entity_id=p_entity
$$;

create function public.read_eval_source_authorization(p_business uuid,p_entity uuid,p_reference uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare declaration public.vision_eval_source_events; pin jsonb;
begin
 pin := public.motif_review_source_pin(p_business,p_entity,p_reference);
 select * into declaration from public.vision_eval_source_events where business_id=p_business and entity_id=p_entity and reference_id=p_reference order by created_at desc,id desc limit 1;
 return jsonb_build_object('sourceAuthorizationEligible',pin is not null and declaration.id is not null and declaration.kind='authorize' and declaration.source_pin=pin,
  'sourceAuthorizationEventId',declaration.id,'sourceEvidenceKind',declaration.evidence_kind,
  'sourceAuthorizationFamilyId',declaration.design_family_id,'sourceAuthorizationGarmentId',declaration.garment_source_id,'sourceAuthorizationCondition',declaration.condition,
  'sourceAuthorizationReason',case when declaration.id is null then 'authorization_missing' when declaration.kind='revoke' then 'authorization_revoked' when declaration.source_pin is distinct from pin then 'authorization_stale' else null end);
end $$;

create function public.eval_source_authorization_for_item(p_business uuid,p_entity uuid,p_reference uuid,p_item jsonb)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare source_auth jsonb; pin jsonb; matches boolean;
begin
 source_auth := public.read_eval_source_authorization(p_business,p_entity,p_reference);
 pin := public.motif_review_source_pin(p_business,p_entity,p_reference);
 matches := pin->>'referenceRevision' is not distinct from p_item->>'referenceRevision' and pin->>'vectorSha256' is not distinct from p_item->>'vectorSha256'
  and pin->>'assetId' is not distinct from p_item->>'sourceAssetId' and pin->>'photographSha256' is not distinct from p_item->>'photographSha256'
  and pin->>'observationId' is not distinct from p_item->>'observationId'
  and source_auth->>'sourceAuthorizationFamilyId' is not distinct from p_item->>'designFamilyId'
  and source_auth->>'sourceAuthorizationGarmentId' is not distinct from p_item->>'garmentSourceId'
  and source_auth->>'sourceAuthorizationCondition' is not distinct from p_item->>'condition'
  and source_auth->>'sourceEvidenceKind' is not distinct from p_item->>'sourceEvidenceKind';
 if not matches then return source_auth||jsonb_build_object('sourceAuthorizationEligible',false,'sourceAuthorizationReason','authorization_source_changed'); end if;
 return source_auth;
end $$;

-- Every suggestion/label response records exposure before returning it, including suggestions obtained before a reference exists.
-- An exposure to any crop from this photograph conservatively blocks future independent labels for that reviewer/photo.
create function public.record_motif_suggestion_exposure(p_business uuid,p_entity uuid,p_actor uuid,p_session uuid,p_observation uuid,p_kind text)
returns void language plpgsql security definer set search_path=public as $$
begin
 if p_actor is null or p_kind not in ('model-suggestion','identity-label') then raise exception 'review_denied'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':'||p_entity::text||':'||p_actor::text||':'||coalesce((select original_sha256 from public.vision_region_observations where id=p_observation and business_id=p_business),''),7));
 insert into public.vision_motif_suggestion_exposures(business_id,entity_id,reviewer_id,asset_sha256,observation_id,observation_revision,kind)
 select p_business,p_entity,p_actor,o.original_sha256,o.id,o.revision,p_kind from public.vision_region_observations o
 join public.vision_capture_sessions s on s.id=o.session_id and s.business_id=o.business_id
 where o.id=p_observation and o.session_id=p_session and o.business_id=p_business and s.entity_id=p_entity
 on conflict do nothing;
end $$;

alter function public.retrieve_motif_snapshot(uuid,uuid,text,uuid,text,uuid,uuid) rename to retrieve_motif_snapshot_phase7_previous;
create function public.retrieve_motif_snapshot(p_business uuid,p_actor uuid,p_role text,p_entity uuid,p_snapshot text,p_session uuid,p_observation uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb; context jsonb; query_ref record; gallery_unavailable integer;
begin
 context := nullif(current_setting('vision.phase7_eval_context',true),'')::jsonb;
 if context is not null and context->>'businessId'=p_business::text and context->>'entityId'=p_entity::text then
  for query_ref in select r.id,item as manifest_item from public.vision_motif_references r
   join public.vision_eval_manifests m on m.id=context->>'manifestId' and m.business_id=p_business
   cross join lateral jsonb_array_elements(m.document->'items') item
   where r.business_id=p_business and r.entity_id=p_entity and r.session_id=p_session and r.observation_id=p_observation and item->>'referenceId'=r.id::text loop
   if not coalesce((public.eval_source_authorization_for_item(p_business,p_entity,query_ref.id,query_ref.manifest_item)->>'sourceAuthorizationEligible')::boolean,false) then
    return jsonb_build_object('snapshotId',p_snapshot,'status','not_run','reason','Evaluation processing authorization is missing, revoked or stale.','candidates','[]'::jsonb,'identityAccepted',false,'scoreInterpretation','uncalibrated_ranking');
   end if;
  end loop;
  -- Evaluation authorization is purpose-specific and covers the frozen gallery too. Refuse before cosine computation;
  -- never silently filter an unavailable target and inflate novel abstention or accuracy on the surviving gallery.
  select count(*) into gallery_unavailable from public.vision_motif_gallery_snapshots s
   cross join lateral jsonb_array_elements(s.document->'references') member
   left join public.vision_motif_references r on r.id::text=member->>'id' and r.business_id=p_business and r.entity_id=p_entity
   where s.id=p_snapshot and s.business_id=p_business and s.document->>'entityId'=p_entity::text
   and (r.id is null or not coalesce((public.read_eval_source_authorization(p_business,p_entity,r.id)->>'sourceAuthorizationEligible')::boolean,false)
    or not public.motif_identity_evidence_eligible(p_business,p_entity,r.id));
  if gallery_unavailable>0 then
   return jsonb_build_object('snapshotId',p_snapshot,'status','not_run','reason','gallery_authorization_unavailable: '||gallery_unavailable::text||' frozen snapshot members lack current evaluation processing authorization or eligible evidence.','candidates','[]'::jsonb,'identityAccepted',false,'scoreInterpretation','uncalibrated_ranking');
  end if;
 end if;
 -- Preserve all Phase 3B/116 permission, source-currentness and retrieval contracts.
 result := public.retrieve_motif_snapshot_phase7_previous(p_business,p_actor,p_role,p_entity,p_snapshot,p_session,p_observation);
 if result->>'status' in ('candidates','no_reliable_match') then
  perform public.record_motif_suggestion_exposure(p_business,p_entity,p_actor,p_session,p_observation,'model-suggestion');
 end if;
 return result;
end $$;

alter function public.read_motif_identities(uuid,uuid,text,uuid) rename to read_motif_identities_phase7_previous;
create function public.read_motif_identities(p_business uuid,p_actor uuid,p_role text,p_entity uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb; ref record;
begin
 result := public.read_motif_identities_phase7_previous(p_business,p_actor,p_role,p_entity);
 for ref in select distinct r.session_id,r.observation_id from public.vision_motif_references r
  join public.vision_motif_identity_associations a on a.reference_id=r.id
  where r.business_id=p_business and r.entity_id=p_entity loop
  perform public.record_motif_suggestion_exposure(p_business,p_entity,p_actor,ref.session_id,ref.observation_id,'identity-label');
 end loop;
 return result;
end $$;

-- Pre-Phase7 viewing was not attested. Prior nonblinded gallery/identity decision actors are conservatively unrecorded.
-- Passive historical viewing cannot be reconstructed; real independent collection requires isolated fresh reviewers.
create function public.motif_reviewer_prior_label_visible(p_business uuid,p_entity uuid,p_actor uuid,p_sha text)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.vision_motif_suggestion_exposures e where e.business_id=p_business and e.entity_id=p_entity and e.reviewer_id=p_actor and e.asset_sha256=p_sha and e.kind='identity-label')
 or exists(select 1 from public.vision_motif_identity_associations a join public.vision_motif_references r on r.id=a.reference_id
  where a.business_id=p_business and a.entity_id=p_entity and a.decided_by=p_actor and r.original_sha256=p_sha)
 or exists(select 1 from public.vision_motif_review_events e join public.vision_motif_references r on r.id=e.reference_id
  where e.business_id=p_business and r.entity_id=p_entity and e.actor_id=p_actor and r.original_sha256=p_sha)
$$;

-- Safe roster: no names, associations, similarity, existing decisions or candidate identities.
create function public.list_blinded_motif_references(p_business uuid,p_entity uuid,p_actor uuid,p_role text)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
 if p_role not in ('owner','admin','manager','purchase') or p_actor is null then raise exception 'review_denied'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('referenceId',r.id,'revision',r.revision) order by r.created_at,r.id)
 from public.vision_motif_references r where r.business_id=p_business and r.entity_id=p_entity
 and public.motif_identity_evidence_eligible(p_business,p_entity,r.id)), '[]'::jsonb);
end $$;

create function public.begin_blinded_motif_review(p_business uuid,p_entity uuid,p_actor uuid,p_role text,p_reference uuid,p_key text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare session_row public.vision_motif_review_sessions; pin jsonb;
begin
 if p_role not in ('owner','admin','manager','purchase') or p_actor is null then raise exception 'review_denied'; end if;
 if p_key is null or length(p_key) not between 8 and 160 then raise exception 'review_input'; end if;
 perform public.motif_identity_lock_evidence(p_business,p_reference);
 if not public.motif_identity_evidence_eligible(p_business,p_entity,p_reference) then raise exception 'evidence_ineligible'; end if;
 pin := public.motif_review_source_pin(p_business,p_entity,p_reference);
 select * into session_row from public.vision_motif_review_sessions where business_id=p_business and reviewer_id=p_actor and idempotency_key=p_key;
 if found then
  if session_row.reference_id<>p_reference or session_row.entity_id<>p_entity or session_row.source_pin<>pin then raise exception 'idempotency_conflict'; end if;
 else
  insert into public.vision_motif_review_sessions(business_id,entity_id,reference_id,reviewer_id,reviewer_role,source_pin,idempotency_key)
  values(p_business,p_entity,p_reference,p_actor,p_role,pin,p_key) returning * into session_row;
 end if;
 -- Explicit allowlist. source_pin contains no label. Never return the catalogue, session target product or suggestions here.
 return jsonb_build_object('sessionId',session_row.id,'referenceId',p_reference,'revision',pin->'referenceRevision',
  'assetId',pin->>'assetId','geometry',pin->'geometry','startedAt',session_row.created_at,
  'priorExposure',public.motif_reviewer_prior_label_visible(p_business,p_entity,p_actor,pin->>'photographSha256') or exists(select 1 from public.vision_motif_suggestion_exposures e where e.business_id=p_business and e.entity_id=p_entity and e.reviewer_id=p_actor and e.asset_sha256=pin->>'photographSha256'));
end $$;

create function public.decide_blinded_motif_review(p_business uuid,p_entity uuid,p_actor uuid,p_role text,p_session uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare session_row public.vision_motif_review_sessions; prior public.vision_motif_review_decisions; identity_row public.vision_motif_identities;
 pin jsonb; requested text := p_input->>'decision'; description text := btrim(coalesce(p_input->>'description',''));
 name text := btrim(coalesce(p_input->>'identityName','')); request_hash text; model_seen boolean; label_seen boolean; selected uuid;
begin
 if p_role not in ('owner','admin','manager','purchase') or p_actor is null then raise exception 'review_denied'; end if;
 if requested is null or requested not in ('identity','novel','cannot_assess','uncertain') or length(description) not between 1 and 500 then raise exception 'review_input'; end if;
 request_hash := encode(digest(convert_to(jsonb_build_object('decision',requested,'description',description,'identityName',name)::text,'utf8'),'sha256'),'hex');
 select * into session_row from public.vision_motif_review_sessions where id=p_session and business_id=p_business and entity_id=p_entity and reviewer_id=p_actor;
 if not found then raise exception 'review_denied'; end if;
 -- Serialize decisions/exposures with the same source locks as Phase 4, then the session row.
 perform public.motif_identity_lock_evidence(p_business,session_row.reference_id);
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':'||p_entity::text||':'||session_row.reference_id::text,8));
 perform 1 from public.vision_motif_review_sessions where id=p_session for update;
 select * into prior from public.vision_motif_review_decisions where session_id=p_session;
 if found then
  if prior.request_sha256<>request_hash then raise exception 'idempotency_conflict'; end if;
  return to_jsonb(prior)||jsonb_build_object('replayed',true);
 end if;
 pin := public.motif_review_source_pin(p_business,p_entity,session_row.reference_id);
 if pin is distinct from session_row.source_pin or not public.motif_identity_evidence_eligible(p_business,p_entity,session_row.reference_id) then raise exception 'evidence_ineligible'; end if;
 if requested='identity' then
  -- Resolve the reviewer's own typed judgement only after commitment; no identity/name is suggested beforehand.
  select min(i.id::text)::uuid into selected from public.vision_motif_identities i where i.business_id=p_business and i.entity_id=p_entity and i.status='confirmed' and i.canonical_id is null and lower(i.working_name)=lower(name) having count(*)=1;
  if selected is null then raise exception 'review_identity_unknown'; end if;
  select * into identity_row from public.vision_motif_identities where id=selected for share;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':'||p_entity::text||':'||p_actor::text||':'||(pin->>'photographSha256'),7));
 select coalesce(bool_or(e.kind='model-suggestion'),false),coalesce(bool_or(e.kind='identity-label'),false) into model_seen,label_seen
 from public.vision_motif_suggestion_exposures e where e.business_id=p_business and e.entity_id=p_entity and e.reviewer_id=p_actor and e.asset_sha256=pin->>'photographSha256';
 label_seen := label_seen or public.motif_reviewer_prior_label_visible(p_business,p_entity,p_actor,pin->>'photographSha256');
 insert into public.vision_motif_review_decisions(session_id,business_id,entity_id,reference_id,reviewer_id,reviewer_role,source_pin,decision,human_description,identity_id,identity_revision,model_suggestions_visible,prior_label_visible,label_independence,request_sha256)
 values(p_session,p_business,p_entity,session_row.reference_id,p_actor,p_role,pin,requested,description,identity_row.id,identity_row.revision,model_seen,label_seen,
  case when model_seen then 'model-influenced' when label_seen then 'unrecorded' else 'independent' end,request_hash) returning * into prior;
 return to_jsonb(prior);
end $$;

-- Latest decision from each reviewer is retained in the roster; revisions never rewrite earlier decisions.
create function public.read_motif_review_provenance(p_business uuid,p_entity uuid,p_reference uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare pin jsonb; roster jsonb; ids uuid[]; signatures integer; selected public.vision_motif_review_decisions;
 adjudication public.vision_motif_review_adjudications; stale boolean; source_ok boolean; eligible boolean := false;
begin
 pin := public.motif_review_source_pin(p_business,p_entity,p_reference);
 if pin is null then return jsonb_build_object('provenanceSchema','threadflo.independent-review.v1','labelIndependence','unrecorded','eligible',false,'reason','source_scope'); end if;
 source_ok := public.motif_identity_evidence_eligible(p_business,p_entity,p_reference);
 with latest as (select distinct on (d.reviewer_id) d.* from public.vision_motif_review_decisions d
  where d.business_id=p_business and d.entity_id=p_entity and d.reference_id=p_reference order by d.reviewer_id,d.created_at desc,d.id desc)
 select coalesce(jsonb_agg(to_jsonb(latest) order by id),'[]'::jsonb),coalesce(array_agg(id order by id),'{}'),
  count(distinct decision||':'||coalesce(identity_id::text,'')),coalesce(bool_or(source_pin<>pin or (identity_id is not null and not exists(
   select 1 from public.vision_motif_identities i where i.id=latest.identity_id and i.business_id=p_business and i.entity_id=p_entity and i.status='confirmed' and i.canonical_id is null and i.revision=latest.identity_revision))),false)
 into roster,ids,signatures,stale from latest;
 if array_length(ids,1) is null then return jsonb_build_object('provenanceSchema','threadflo.independent-review.v1','labelIndependence','unrecorded','acceptedSuggestion',false,'eligible',false,'decisionIds','[]'::jsonb,'decisions',roster,'disagreement',false,'reason','review_missing'); end if;
 if signatures>1 then
  select * into adjudication from public.vision_motif_review_adjudications a where a.business_id=p_business and a.entity_id=p_entity and a.reference_id=p_reference and a.source_pin=pin and a.decision_ids=ids order by a.created_at desc,a.id desc limit 1;
  if found then select * into selected from public.vision_motif_review_decisions where id=adjudication.selected_decision_id; end if;
 else
  select * into selected from public.vision_motif_review_decisions where id=any(ids) order by (label_independence='independent') desc,created_at desc,id desc limit 1;
 end if;
 eligible := source_ok and not stale and selected.id is not null and selected.label_independence='independent' and selected.decision in ('identity','novel');
 if eligible and selected.decision='novel' then
  eligible := not exists(select 1 from public.vision_motif_identity_associations a where a.business_id=p_business and a.entity_id=p_entity and a.reference_id=p_reference and a.state='accepted' and a.superseded_at is null);
 elsif eligible and selected.decision='identity' then
  eligible := exists(with recursive resolved as (
   select i.id,i.canonical_id,array[i.id] as path from public.vision_motif_identity_associations a join public.vision_motif_identities i on i.id=a.identity_id
    where a.business_id=p_business and a.entity_id=p_entity and a.reference_id=p_reference and a.state='accepted' and a.superseded_at is null
   union all select i.id,i.canonical_id,r.path||i.id from resolved r join public.vision_motif_identities i on i.id=r.canonical_id where not i.id=any(r.path)
  ) select 1 from resolved where canonical_id is null and id=selected.identity_id);
 end if;
 return jsonb_build_object('provenanceSchema','threadflo.independent-review.v1','labelIndependence',coalesce(selected.label_independence,'unrecorded'),
  'acceptedSuggestion',coalesce(selected.model_suggestions_visible,false),'priorLabelVisible',coalesce(selected.prior_label_visible,false),
  'eligible',eligible,'decision',selected.decision,'identityId',selected.identity_id,'identityRevision',selected.identity_revision,
  'referenceId',p_reference,'referenceRevision',pin->'referenceRevision','vectorSha256',pin->>'vectorSha256',
  'decisionIds',to_jsonb(ids),'decisions',roster,'disagreement',signatures>1,'adjudicationId',adjudication.id,
  'reason',case when not source_ok then 'source_stale' when stale then 'revision_stale' when signatures>1 and adjudication.id is null then 'review_disagreement' when not eligible then 'review_not_independent' else null end);
end $$;

-- Human-facing history reads reveal labels, so they must taint any later judgment by this reviewer/photo.
-- Internal dataset/evaluation/adjudication reads use read_motif_review_provenance directly and reveal no predecision UI payload.
create function public.read_motif_review_for_reviewer(p_business uuid,p_entity uuid,p_actor uuid,p_role text,p_reference uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare ref public.vision_motif_references; result jsonb;
begin
 if p_role not in ('owner','admin','manager','purchase') or p_actor is null then raise exception 'review_denied'; end if;
 select * into ref from public.vision_motif_references where id=p_reference and business_id=p_business and entity_id=p_entity;
 if not found then raise exception 'review_denied'; end if;
 result := public.read_motif_review_provenance(p_business,p_entity,p_reference);
 if jsonb_array_length(coalesce(result->'decisions','[]'::jsonb))>0 then
  perform public.record_motif_suggestion_exposure(p_business,p_entity,p_actor,ref.session_id,ref.observation_id,'identity-label');
 end if;
 return result;
end $$;

create function public.adjudicate_motif_review(p_business uuid,p_entity uuid,p_actor uuid,p_role text,p_reference uuid,p_selected uuid,p_expected uuid[],p_reason text,p_key text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare status jsonb; ids uuid[]; existing public.vision_motif_review_adjudications; selected public.vision_motif_review_decisions;
begin
 if p_role not in ('owner','admin','manager') or p_actor is null then raise exception 'review_denied'; end if;
 if p_key is null or length(p_key) not between 8 and 160 or length(btrim(coalesce(p_reason,''))) not between 1 and 500 then raise exception 'review_input'; end if;
 perform public.motif_identity_lock_evidence(p_business,p_reference);
 -- Serializes adjudication with new blinded decisions for the reference; sessions lock reference sources first too.
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':'||p_entity::text||':'||p_reference::text,8));
 select * into existing from public.vision_motif_review_adjudications where business_id=p_business and adjudicator_id=p_actor and idempotency_key=p_key;
 if found then
  if existing.entity_id<>p_entity or existing.reference_id<>p_reference or existing.selected_decision_id<>p_selected or existing.rationale<>btrim(p_reason) or existing.decision_ids is distinct from (select array_agg(x order by x) from unnest(p_expected) x) then raise exception 'idempotency_conflict'; end if;
  return to_jsonb(existing)||jsonb_build_object('replayed',true);
 end if;
 status := public.read_motif_review_provenance(p_business,p_entity,p_reference);
 select array_agg(value::uuid order by value::uuid) into ids from jsonb_array_elements_text(status->'decisionIds');
 if not coalesce((status->>'disagreement')::boolean,false) or ids is distinct from (select array_agg(x order by x) from unnest(p_expected) x) then raise exception 'review_roster_conflict'; end if;
 if exists(select 1 from public.vision_motif_review_decisions where id=any(ids) and reviewer_id=p_actor) then raise exception 'review_adjudicator_conflict'; end if;
 select * into selected from public.vision_motif_review_decisions where id=p_selected and id=any(ids) and business_id=p_business and entity_id=p_entity and reference_id=p_reference;
 if not found or selected.decision not in ('identity','novel') or selected.label_independence<>'independent' then raise exception 'review_input'; end if;
 if not public.motif_identity_evidence_eligible(p_business,p_entity,p_reference) then raise exception 'evidence_ineligible'; end if;
 insert into public.vision_motif_review_adjudications(business_id,entity_id,reference_id,decision_ids,selected_decision_id,source_pin,adjudicator_id,adjudicator_role,rationale,idempotency_key)
 values(p_business,p_entity,p_reference,ids,p_selected,public.motif_review_source_pin(p_business,p_entity,p_reference),p_actor,p_role,btrim(p_reason),p_key) returning * into existing;
 return to_jsonb(existing);
end $$;

create function public.record_real_garment_source(p_business uuid,p_entity uuid,p_actor uuid,p_role text,p_reference uuid,p_key text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare saved public.vision_eval_source_events; hash text; pin jsonb;
begin
 if p_role not in ('owner','admin','manager') or p_actor is null then raise exception 'eval_denied'; end if;
 if p_key is null or length(p_key) not between 8 and 160 or p_input->>'kind' not in ('authorize','revoke') then raise exception 'eval_source_input'; end if;
 hash := encode(digest(convert_to(p_entity::text||'|'||p_reference::text||'|'||p_input::text,'utf8'),'sha256'),'hex');
 select * into saved from public.vision_eval_source_events where business_id=p_business and actor_id=p_actor and idempotency_key=p_key;
 if found then if saved.request_sha256<>hash then raise exception 'idempotency_conflict'; end if; return to_jsonb(saved)||jsonb_build_object('replayed',true); end if;
 perform public.motif_identity_lock_evidence(p_business,p_reference);
 pin := public.motif_review_source_pin(p_business,p_entity,p_reference);
 if pin is null then raise exception 'eval_source_scope'; end if;
 -- This is an accountable owner's processing-authorization record, never inferred consent and never permission to train.
 insert into public.vision_eval_source_events(business_id,entity_id,reference_id,source_pin,kind,evidence_kind,garment_source_id,garment_source,authorization_reference,design_family_id,condition,actor_id,actor_role,idempotency_key,request_sha256)
 values(p_business,p_entity,p_reference,pin,p_input->>'kind',p_input->>'evidenceKind',p_input->>'garmentSourceId',p_input->>'garmentSource',p_input->>'authorizationReference',p_input->>'designFamilyId',p_input->>'condition',p_actor,p_role,p_key,hash) returning * into saved;
 return to_jsonb(saved);
end $$;

create function public.load_real_garment_dataset_sources(p_business uuid,p_entity uuid,p_actor uuid,p_role text,p_references uuid[])
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb := '[]'::jsonb; ref uuid; declaration public.vision_eval_source_events; pin jsonb; source jsonb; review jsonb; eligible boolean;
begin
 if p_role not in ('owner','admin','manager') or p_actor is null then raise exception 'eval_denied'; end if;
 if array_length(p_references,1)>10000 then raise exception 'eval_source_input'; end if;
 foreach ref in array p_references loop
  pin := public.motif_review_source_pin(p_business,p_entity,ref);
  if pin is null then raise exception 'eval_source_scope'; end if;
  select * into declaration from public.vision_eval_source_events where business_id=p_business and entity_id=p_entity and reference_id=ref order by created_at desc,id desc limit 1;
  source := public.load_reference_evidence(p_business,p_entity,ref);
  review := public.read_motif_review_provenance(p_business,p_entity,ref);
  eligible := declaration.id is not null and declaration.kind='authorize' and declaration.source_pin=pin and (source->>'evidenceEligible')::boolean and (review->>'eligible')::boolean;
  result := result||jsonb_build_array(jsonb_build_object('referenceId',ref,'sourcePin',pin,'source',source,'authorization',to_jsonb(declaration),'review',review,'eligible',eligible,
   'reason',case when declaration.id is null then 'authorization_missing' when declaration.kind='revoke' then 'authorization_revoked' when declaration.source_pin<>pin then 'authorization_stale' when not coalesce((source->>'evidenceEligible')::boolean,false) then 'source_stale' when not coalesce((review->>'eligible')::boolean,false) then coalesce(review->>'reason','review_unavailable') else null end));
 end loop;
 return result;
end $$;

-- Preserve the complete existing loader (including worker output), adding authoritative review and processing authorization evidence.
alter function public.load_verified_evaluation(uuid,uuid,uuid,text,text) rename to load_verified_evaluation_phase7_previous;
create function public.load_verified_evaluation(p_business uuid,p_entity uuid,p_actor uuid,p_role text,p_manifest text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb; row jsonb; evidence jsonb := '[]'::jsonb; catalogue jsonb := '[]'::jsonb; ref uuid; strict_dataset boolean; prior_context text; manifest_document jsonb; manifest_item jsonb;
begin
 if not exists(select 1 from public.vision_eval_manifests where id=p_manifest and business_id=p_business and document->>'entityId'=p_entity::text) then raise exception 'registry_refused'; end if;
 select document into manifest_document from public.vision_eval_manifests where id=p_manifest and business_id=p_business;
 strict_dataset := manifest_document->>'datasetProtocol'='threadflo.real-garment-dataset.v1';
 prior_context := current_setting('vision.phase7_eval_context',true);
 perform set_config('vision.phase7_eval_context',case when strict_dataset then jsonb_build_object('businessId',p_business,'entityId',p_entity,'manifestId',p_manifest)::text else '' end,true);
 result := public.load_verified_evaluation_phase7_previous(p_business,p_entity,p_actor,p_role,p_manifest);
 perform set_config('vision.phase7_eval_context',coalesce(prior_context,''),true);
 for row in select value from jsonb_array_elements(result->'catalogue') loop
  ref := (row->'reference'->>'id')::uuid;
  catalogue := catalogue||jsonb_build_array(row||jsonb_build_object('review',public.read_motif_review_provenance(p_business,p_entity,ref)||case when strict_dataset then public.read_eval_source_authorization(p_business,p_entity,ref) else '{}'::jsonb end));
 end loop;
 for row in select value from jsonb_array_elements(result->'evidence') loop
  ref := (row->'reference'->>'id')::uuid;
  select value into manifest_item from jsonb_array_elements(manifest_document->'items') where value->>'id'=row->>'itemId';
  evidence := evidence||jsonb_build_array(row||jsonb_build_object('review',case when ref is null then null else public.read_motif_review_provenance(p_business,p_entity,ref)||case when strict_dataset then public.eval_source_authorization_for_item(p_business,p_entity,ref,manifest_item) else '{}'::jsonb end end));
 end loop;
 return result||jsonb_build_object('evidence',evidence,'catalogue',catalogue);
end $$;

-- Family freeze was already enforced by Phase 5B. Phase 7 also freezes individual holdout membership and source lineage.
alter function public.publish_verified_manifest(uuid,uuid,uuid,text,text,jsonb) rename to publish_verified_manifest_phase7_previous;
create function public.publish_verified_manifest(p_business uuid,p_entity uuid,p_actor uuid,p_role text,p_prior text,p_document jsonb)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare prior_doc jsonb; item jsonb; next_item jsonb; source jsonb; source_rows jsonb; entry jsonb; refs uuid[]; ref_row public.vision_motif_references; latest_manifest text; registry_heads text[]; replay public.vision_eval_manifests;
begin
 if p_role not in ('owner','admin','manager') or p_actor is null then raise exception 'eval_denied'; end if;
 -- Strict datasets keep one branch-scoped lineage, including gallery revisions. An earlier ancestor cannot fork away newer holdout examples.
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':'||p_entity::text||':'||case when p_document->>'datasetProtocol'='threadflo.real-garment-dataset.v1' then 'phase7-registry' else coalesce(p_document->>'gallerySnapshotId','') end,0));
 if p_document->>'datasetProtocol'='threadflo.real-garment-dataset.v1' then
  if p_document->>'priorManifestId' is distinct from p_prior then raise exception 'registry_refused'; end if;
  select m.* into replay from public.vision_eval_manifests m join public.vision_eval_publications p on p.manifest_id=m.id
   where m.business_id=p_business and p.entity_id=p_entity and m.created_by=p_actor
    and (m.document-'checksum'-'evidenceClass'-'sareeAccuracy')=p_document;
  if found then return to_jsonb(replay)||jsonb_build_object('replayed',true); end if;
  select array_agg(p.manifest_id order by p.manifest_id) into registry_heads from public.vision_eval_publications p join public.vision_eval_manifests m on m.id=p.manifest_id
   where p.business_id=p_business and p.entity_id=p_entity and m.document->>'datasetProtocol'='threadflo.real-garment-dataset.v1'
    and not exists(select 1 from public.vision_eval_publications child_p join public.vision_eval_manifests child on child.id=child_p.manifest_id
     where child_p.business_id=p_business and child_p.entity_id=p_entity and child.document->>'datasetProtocol'='threadflo.real-garment-dataset.v1' and child.document->>'priorManifestId'=m.id);
  if cardinality(registry_heads)>1 then raise exception 'registry_branch_conflict'; end if;
  latest_manifest := registry_heads[1];
  if latest_manifest is not null and p_prior is distinct from latest_manifest then raise exception 'registry_head_required'; end if;
 end if;
 if p_prior is not null then
  select document into prior_doc from public.vision_eval_manifests where id=p_prior and business_id=p_business and document->>'entityId'=p_entity::text;
  if prior_doc->>'datasetProtocol'='threadflo.real-garment-dataset.v1' and p_document->>'datasetProtocol' is distinct from 'threadflo.real-garment-dataset.v1' then raise exception 'eval_source_input'; end if;
  for item in select value from jsonb_array_elements(prior_doc->'items') where value->>'split'='holdout' loop
   select value into next_item from jsonb_array_elements(p_document->'items') where value->>'id'=item->>'id';
   if next_item is null or next_item->>'split'<>'holdout' or (next_item - 'cannotAssess' - 'humanReviewed') is distinct from (item - 'cannotAssess' - 'humanReviewed') then raise exception 'holdout_membership_frozen'; end if;
  end loop;
 end if;
 if p_document->>'datasetProtocol'='threadflo.real-garment-dataset.v1' then
  if exists(select 1 from jsonb_array_elements(prior_doc->'items') p where not exists(select 1 from jsonb_array_elements(p_document->'items') n where n->>'id'=p->>'id')) then raise exception 'dataset_roster_required'; end if;
  -- Preserve source split history even after a non-holdout item is excluded. Reintroducing its photograph/garment under another family cannot leak it into holdout.
  if exists(with recursive lineage as (
    select m.id,m.document,array[m.id] as path from public.vision_eval_manifests m where m.id=p_prior and m.business_id=p_business and m.document->>'entityId'=p_entity::text
    union all select m.id,m.document,l.path||m.id from lineage l join public.vision_eval_manifests m on m.id=l.document->>'priorManifestId' where m.business_id=p_business and m.document->>'entityId'=p_entity::text and not m.id=any(l.path)
   ) select 1 from lineage l cross join lateral jsonb_array_elements(l.document->'items') old
    join jsonb_array_elements(p_document->'items') next on next->>'split'<>'excluded' and old->>'split'<>'excluded' and next->>'split'<>old->>'split'
    and ((coalesce(old->>'photographSha256','')<>'' and old->>'photographSha256'=next->>'photographSha256') or (coalesce(old->>'garmentSourceId','')<>'' and old->>'garmentSourceId'=next->>'garmentSourceId'))
  ) then raise exception 'dataset_leakage'; end if;
  select array_agg((value->>'referenceId')::uuid) into refs from jsonb_array_elements(p_document->'items');
  source_rows := public.load_real_garment_dataset_sources(p_business,p_entity,p_actor,p_role,coalesce(refs,'{}'));
  if (select count(distinct value->>'id') from jsonb_array_elements(p_document->'items'))<>(select count(*) from jsonb_array_elements(p_document->'items')) then raise exception 'eval_source_input'; end if;
  for entry in select value from jsonb_array_elements(p_document->'items') loop
   select value into source from jsonb_array_elements(source_rows) where value->>'referenceId'=entry->>'referenceId';
   if source->'sourcePin'->>'assetId' is distinct from entry->>'sourceAssetId' or source->'sourcePin'->>'photographSha256' is distinct from entry->>'photographSha256'
    or source->'sourcePin'->>'referenceRevision' is distinct from entry->>'referenceRevision' or source->'sourcePin'->>'vectorSha256' is distinct from entry->>'vectorSha256'
    or (source->'authorization'->>'id' is not null and (source->'authorization'->>'garment_source_id' is distinct from entry->>'garmentSourceId'
    or source->'authorization'->>'design_family_id' is distinct from entry->>'designFamilyId'
    or source->'authorization'->>'condition' is distinct from entry->>'condition')) then raise exception 'eval_source_input'; end if;
   if coalesce((source->>'eligible')::boolean,false) and not exists(select 1 from jsonb_array_elements(prior_doc->'items') p where p->>'id'=entry->>'id') and (
    (source->'review'->>'decision'='identity' and source->'review'->>'identityId' is distinct from entry->>'expectedId') or
    (source->'review'->>'decision'='novel' and (entry->>'novel' is distinct from 'true' or entry->'expectedId' is distinct from 'null'::jsonb)) or
    (source->'review'->>'decision'='identity' and entry->>'novel' is distinct from 'false')) then raise exception 'eval_source_input'; end if;
   -- Revoked/unavailable examples remain frozen and accounted for, but cannot be newly introduced as assessable evidence.
   if not coalesce((source->>'eligible')::boolean,false) and not exists(select 1 from jsonb_array_elements(prior_doc->'items') p where p->>'id'=entry->>'id') and entry->>'split'<>'excluded' then raise exception 'eval_source_ineligible'; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_document->'items') a join jsonb_array_elements(p_document->'items') b
    on a->>'id'<>b->>'id' and a->>'split'<>'excluded' and b->>'split'<>'excluded' and a->>'split'<>b->>'split'
    and (a->>'photographSha256'=b->>'photographSha256' or a->>'garmentSourceId'=b->>'garmentSourceId')) then raise exception 'dataset_leakage'; end if;
 end if;
 for ref_row in select r.* from public.vision_motif_references r join jsonb_array_elements(p_document->'items') e on e->>'referenceId'=r.id::text where r.business_id=p_business and r.entity_id=p_entity loop
  perform public.record_motif_suggestion_exposure(p_business,p_entity,p_actor,ref_row.session_id,ref_row.observation_id,'identity-label');
 end loop;
 return public.publish_verified_manifest_phase7_previous(p_business,p_entity,p_actor,p_role,p_prior,p_document);
end $$;

-- All mutation entry points are server-only. The renamed bodies are private implementation details.
do $$ declare fn record; begin
 for fn in select oid::regprocedure sig from pg_proc where pronamespace='public'::regnamespace and (proname in (
 'motif_review_source_pin','eval_source_authorization_for_item','read_eval_source_authorization','motif_reviewer_prior_label_visible','record_motif_suggestion_exposure','list_blinded_motif_references','begin_blinded_motif_review','decide_blinded_motif_review','read_motif_review_provenance','read_motif_review_for_reviewer','adjudicate_motif_review','record_real_garment_source','load_real_garment_dataset_sources','retrieve_motif_snapshot','read_motif_identities','load_verified_evaluation','publish_verified_manifest') or proname like '%_phase7_previous') loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',fn.sig);
  if fn.sig::text not like '%_phase7_previous(%' then execute format('grant execute on function %s to service_role',fn.sig); end if;
 end loop;
end $$;
notify pgrst, 'reload schema';
commit;
