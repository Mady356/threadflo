begin;
create extension if not exists pgcrypto;

-- Phase 6B: promote a person-chosen, schema-valid Product Passport value from an effective Phase 6A product link, with independent review.
-- The value itself is written only by the existing revision-checked save_clothing_profile, inside the same transaction that records the
-- promotion result. Nothing here writes products, SKUs, stock, sales, purchases, payments, accounting or Tally.

create table if not exists public.vision_attribute_promotions (
 id uuid primary key,
 business_id uuid not null,
 entity_id uuid not null,
 product_id uuid not null references public.products(id),
 profile_id uuid not null references public.clothing_profiles(id),
 link_decision_id uuid not null references public.vision_product_motif_decisions(id),
 -- Canonical identity when requested; a later merge, split or revocation that changes it makes the request stale.
 identity_id uuid not null references public.vision_motif_identities(id),
 association_id uuid not null references public.vision_motif_identity_associations(id),
 reference_id uuid not null references public.vision_motif_references(id),
 evidence jsonb not null,
 target_component_id text not null check (length(target_component_id) between 1 and 120),
 target_region_id text check (target_region_id is null or length(target_region_id) between 1 and 120),
 attribute_key text not null check (attribute_key in ('motif.family','pattern.family')),
 proposed_value jsonb not null check (jsonb_typeof(proposed_value) = 'array' and jsonb_array_length(proposed_value) between 1 and 12),
 prior_observation_id text,
 prior_value jsonb,
 profile_revision integer not null,
 requested_by uuid not null,
 requested_role text not null,
 rationale text not null check (length(rationale) between 1 and 280),
 requested_at timestamptz not null default now(),
 idempotency_key text not null,
 request_sha256 text not null,
 unique (business_id, idempotency_key)
);

create table if not exists public.vision_attribute_promotion_events (
 id uuid primary key,
 promotion_id uuid not null references public.vision_attribute_promotions(id),
 business_id uuid not null,
 sequence integer not null,
 state text not null check (state in ('requested','approved','rejected','applied','stale','reversed')),
 reason text check (reason is null or length(reason) <= 280),
 actor_id uuid not null,
 actor_role text not null,
 profile_revision_before integer,
 profile_revision_after integer,
 passport_operation_id uuid,
 observation_id text,
 created_at timestamptz not null default now(),
 idempotency_key text,
 request_sha256 text,
 unique (promotion_id, sequence),
 unique (business_id, idempotency_key)
);

create index if not exists vision_attribute_promotions_scope on public.vision_attribute_promotions(business_id, entity_id, product_id);
create index if not exists vision_attribute_promotions_field on public.vision_attribute_promotions(profile_id, attribute_key, target_component_id);

alter table public.vision_attribute_promotions enable row level security;
alter table public.vision_attribute_promotion_events enable row level security;
revoke all on public.vision_attribute_promotions, public.vision_attribute_promotion_events from public, anon, authenticated;
grant select, insert on public.vision_attribute_promotions, public.vision_attribute_promotion_events to service_role;

drop trigger if exists vision_attribute_promotion_guard on public.vision_attribute_promotions;
create trigger vision_attribute_promotion_guard before update or delete on public.vision_attribute_promotions
for each row execute function public.vision_motif_append_only_guard();
drop trigger if exists vision_attribute_promotion_event_guard on public.vision_attribute_promotion_events;
create trigger vision_attribute_promotion_event_guard before update or delete on public.vision_attribute_promotion_events
for each row execute function public.vision_motif_append_only_guard();

-- 'eligible', or the first reason the Phase 6A link no longer supports a promotion. Callers lock evidence, identities and the decision first.
create or replace function public.motif_promotion_link_check(p_business uuid, p_group uuid, p_entity uuid, p_decision uuid, p_product uuid, p_identity uuid)
returns text language plpgsql stable security invoker set search_path=public as $$
declare
 d public.vision_product_motif_decisions;
 a public.vision_motif_identity_associations;
 r public.vision_motif_references;
 s public.vision_capture_sessions;
 canonical uuid;
begin
 select * into d from public.vision_product_motif_decisions where id=p_decision and business_id=p_business;
 if not found or d.entity_id <> p_entity or d.product_id <> p_product then return 'link_mismatch'; end if;
 if d.superseded_at is not null then return 'link_superseded'; end if;
 if d.state <> 'approved' then return 'link_not_approved'; end if;
 canonical := public.motif_identity_canonical(p_business, d.identity_id);
 if canonical is null or (p_identity is not null and canonical <> p_identity) then return 'identity_changed'; end if;
 if not exists(select 1 from public.vision_motif_identities i where i.id=canonical and i.status='confirmed') then return 'identity_not_confirmed'; end if;
 -- A Phase 6A needs_review conflict: disagreeing current decisions for this product under the same canonical identity.
 if (select count(distinct x.state) from public.vision_product_motif_decisions x
     where x.business_id=p_business and x.product_id=p_product and x.attribute_type='motif_identity' and x.superseded_at is null
      and public.motif_identity_canonical(p_business, x.identity_id) = canonical) > 1 then return 'link_needs_review'; end if;
 select * into a from public.vision_motif_identity_associations where id=d.evidence_association_id;
 if not found or a.superseded_at is not null or a.state <> 'accepted' then return 'evidence_changed'; end if;
 if public.motif_identity_canonical(p_business, a.identity_id) is distinct from canonical then return 'identity_changed'; end if;
 if not public.motif_identity_evidence_eligible(p_business, p_entity, a.reference_id) then return 'evidence_ineligible'; end if;
 select * into r from public.vision_motif_references where id=a.reference_id and business_id=p_business;
 if r.revision::text is distinct from d.evidence->>'referenceRevision' or r.asset_version::text is distinct from d.evidence->>'assetVersion'
    or r.original_sha256 is distinct from d.evidence->>'originalSha256' or r.session_id::text is distinct from d.evidence->>'sessionId' then return 'evidence_changed'; end if;
 select * into s from public.vision_capture_sessions where id=r.session_id and business_id=p_business;
 if not found or s.target_type is distinct from 'product' or s.target_id is distinct from p_product::text then return 'binding_changed'; end if;
 if not exists(select 1 from public.products p where p.id=p_product and p.business_group_id=p_group and p.current_entity_id=p_entity) then return 'product_moved'; end if;
 return 'eligible';
end $$;

-- Evidence, then identities in UUID order, then the Phase 6A decision: the same order as Phase 4 decisions, revocation and Phase 6A.
create or replace function public.motif_promotion_lock(p_business uuid, p_decision uuid)
returns void language plpgsql security invoker set search_path=public as $$
declare d public.vision_product_motif_decisions; a public.vision_motif_identity_associations; chain uuid[];
begin
 select * into d from public.vision_product_motif_decisions where id=p_decision and business_id=p_business;
 if not found then raise exception 'promotion_ineligible:link_mismatch'; end if;
 select * into a from public.vision_motif_identity_associations where id=d.evidence_association_id;
 perform public.motif_identity_lock_evidence(p_business, a.reference_id);
 chain := public.motif_identity_chain(p_business, d.identity_id) || public.motif_identity_chain(p_business, a.identity_id);
 perform 1 from public.vision_motif_identities where business_id=p_business and id = any(chain) order by id for share;
 perform 1 from public.vision_product_motif_decisions where id=p_decision for share;
end $$;

create or replace function public.motif_promotion_view(p_promotion uuid)
returns jsonb language sql stable security invoker set search_path=public as $$
 select to_jsonb(p) - 'request_sha256' - 'idempotency_key' || jsonb_build_object('events',
  coalesce((select jsonb_agg(to_jsonb(e) - 'request_sha256' - 'idempotency_key' order by e.sequence) from public.vision_attribute_promotion_events e where e.promotion_id=p.id), '[]'::jsonb))
 from public.vision_attribute_promotions p where p.id=p_promotion
$$;

create or replace function public.request_motif_attribute_promotion(p_business uuid, p_group uuid, p_actor uuid, p_role text, p_entity uuid, p_key text, p_input jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare
 input jsonb := coalesce(p_input, '{}'::jsonb);
 v_rationale text := nullif(btrim(coalesce(p_input->>'rationale', '')), '');
 request_sha text;
 prior public.vision_attribute_promotions;
 d public.vision_product_motif_decisions;
 check_result text;
 profile public.clothing_profiles;
 v_id uuid := gen_random_uuid();
 v_product uuid;
 v_profile uuid;
begin
 -- Roles that hold item_master_edit and can read Phase 6A links. The server also checks item_master_edit and branch grants.
 if p_role not in ('owner','admin','manager','purchase') or p_actor is null then raise exception 'promotion_denied'; end if;
 if p_key is null or length(p_key) not between 8 and 160 or v_rationale is null or length(v_rationale) > 280
    or input->>'attribute' not in ('motif.family','pattern.family') or jsonb_typeof(input->'value') <> 'array'
    or jsonb_array_length(input->'value') not between 1 and 12 or jsonb_typeof(input->'profileRevision') <> 'number'
    or coalesce(input->>'componentId', '') = '' then raise exception 'promotion_input'; end if;
 -- Controlled-vocabulary slugs only: never an identity UUID, a working name or free text. The server checks the exact vocabulary.
 if exists(select 1 from jsonb_array_elements(input->'value') v where jsonb_typeof(v) <> 'string' or v #>> '{}' !~ '^[a-z][a-z_]{1,40}$' or v #>> '{}' = 'other')
    or (select count(distinct v) from jsonb_array_elements(input->'value') v) <> jsonb_array_length(input->'value') then raise exception 'promotion_value'; end if;
 begin
  v_product := (input->>'productId')::uuid; v_profile := (input->>'profileId')::uuid;
 exception when others then raise exception 'promotion_input';
 end;
 request_sha := encode(digest(convert_to(p_entity::text||'|'||input::text, 'utf8'), 'sha256'), 'hex');
 select * into prior from public.vision_attribute_promotions where business_id=p_business and idempotency_key=p_key;
 if found then
  if prior.request_sha256 is distinct from request_sha or prior.requested_by is distinct from p_actor then raise exception 'idempotency_conflict'; end if;
  return public.motif_promotion_view(prior.id) || jsonb_build_object('replayed', true);
 end if;

 perform public.motif_promotion_lock(p_business, (input->>'decisionId')::uuid);
 select * into d from public.vision_product_motif_decisions where id=(input->>'decisionId')::uuid and business_id=p_business;
 check_result := public.motif_promotion_link_check(p_business, p_group, p_entity, d.id, v_product, null);
 if check_result <> 'eligible' then raise exception 'promotion_ineligible:%', check_result; end if;

 select * into profile from public.clothing_profiles
 where id=v_profile and business_id=p_business and entity_id=p_entity and target_type='product' and target_id=v_product::text for update;
 if not found then raise exception 'promotion_scope'; end if;
 if profile.revision <> (input->>'profileRevision')::integer then raise exception 'promotion_conflict'; end if;
 if exists(select 1 from public.vision_attribute_promotions p
   where p.profile_id=profile.id and p.attribute_key=input->>'attribute' and p.target_component_id=input->>'componentId'
    and p.target_region_id is not distinct from nullif(input->>'regionId', '')
    and (select e.state from public.vision_attribute_promotion_events e where e.promotion_id=p.id order by e.sequence desc limit 1) = 'requested')
 then raise exception 'promotion_open'; end if;

 insert into public.vision_attribute_promotions(id,business_id,entity_id,product_id,profile_id,link_decision_id,identity_id,association_id,reference_id,evidence,
  target_component_id,target_region_id,attribute_key,proposed_value,prior_observation_id,prior_value,profile_revision,requested_by,requested_role,rationale,idempotency_key,request_sha256)
 values(v_id,p_business,p_entity,v_product,profile.id,d.id,public.motif_identity_canonical(p_business, d.identity_id),d.evidence_association_id,d.reference_id,d.evidence,
  input->>'componentId',nullif(input->>'regionId', ''),input->>'attribute',input->'value',nullif(input->>'priorObservationId', ''),input->'priorValue',profile.revision,p_actor,p_role,v_rationale,p_key,request_sha);
 insert into public.vision_attribute_promotion_events(id,promotion_id,business_id,sequence,state,reason,actor_id,actor_role,profile_revision_before)
 values(gen_random_uuid(),v_id,p_business,1,'requested',v_rationale,p_actor,p_role,profile.revision);
 return public.motif_promotion_view(v_id) || jsonb_build_object('replayed', false);
end $$;

-- True when p_new is p_old with exactly p_count elements appended and every existing element unchanged, in order.
create or replace function public.motif_promotion_appended(p_new jsonb, p_old jsonb, p_count integer)
returns boolean language sql immutable security invoker set search_path=public as $$
 select jsonb_typeof(coalesce(p_new, 'null'::jsonb)) = 'array'
  and jsonb_array_length(p_new) = jsonb_array_length(coalesce(p_old, '[]'::jsonb)) + p_count
  and coalesce((select jsonb_agg(e order by i) from jsonb_array_elements(p_new) with ordinality t(e, i) where i <= jsonb_array_length(coalesce(p_old, '[]'::jsonb))), '[]'::jsonb) = coalesce(p_old, '[]'::jsonb)
$$;

-- approve: independent governor; revalidates everything, then writes the Passport value and the promotion result in this one transaction.
-- reject: independent governor, with a reason.
-- reverse: governor; a compensating Passport review, only while the field still holds the promoted value.
create or replace function public.decide_motif_attribute_promotion(p_business uuid, p_group uuid, p_actor uuid, p_role text, p_entity uuid, p_key text, p_input jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare
 input jsonb := coalesce(p_input, '{}'::jsonb);
 v_action text := p_input->>'action';
 v_rationale text := nullif(btrim(coalesce(p_input->>'rationale', '')), '');
 request_sha text;
 replay public.vision_attribute_promotion_events;
 h public.vision_attribute_promotions;
 latest public.vision_attribute_promotion_events;
 applied public.vision_attribute_promotion_events;
 d public.vision_product_motif_decisions;
 profile public.clothing_profiles;
 doc jsonb := p_input->'document';
 v_op uuid;
 check_result text;
 new_event jsonb;
 current_event jsonb;
 v_observation text;
 v_evidence jsonb;
begin
 if p_role not in ('owner','admin','manager') or p_actor is null then raise exception 'promotion_denied'; end if;
 if p_key is null or length(p_key) not between 8 and 160 or v_action not in ('approve','reject','reverse') or v_rationale is null or length(v_rationale) > 280
 then raise exception 'promotion_input'; end if;
 -- Server-built fields (the document, its operation id and revision) are excluded so a retry with the same key replays.
 request_sha := encode(digest(convert_to(p_entity::text||'|'||(input - 'document' - 'operationId' - 'documentRevision')::text, 'utf8'), 'sha256'), 'hex');
 select * into replay from public.vision_attribute_promotion_events where business_id=p_business and idempotency_key=p_key;
 if found then
  if replay.request_sha256 is distinct from request_sha or replay.actor_id is distinct from p_actor then raise exception 'idempotency_conflict'; end if;
  return public.motif_promotion_view(replay.promotion_id) || jsonb_build_object('replayed', true);
 end if;
 select * into h from public.vision_attribute_promotions where id=(input->>'promotionId')::uuid and business_id=p_business and entity_id=p_entity;
 if not found then raise exception 'promotion_scope'; end if;

 perform public.motif_promotion_lock(p_business, h.link_decision_id);
 perform 1 from public.vision_attribute_promotions where id=h.id for update;
 select * into latest from public.vision_attribute_promotion_events where promotion_id=h.id order by sequence desc limit 1;
 if latest.id is distinct from nullif(input->>'expectedEventId', '')::uuid then raise exception 'promotion_conflict'; end if;
 select * into d from public.vision_product_motif_decisions where id=h.link_decision_id;

 if v_action in ('approve','reject') then
  if latest.state <> 'requested' then raise exception 'promotion_conflict'; end if;
  if p_actor = h.requested_by then raise exception 'promotion_self_review'; end if;
  if p_actor = d.decided_by then raise exception 'promotion_not_independent'; end if;
  if v_action = 'reject' then
   insert into public.vision_attribute_promotion_events(id,promotion_id,business_id,sequence,state,reason,actor_id,actor_role,idempotency_key,request_sha256)
   values(gen_random_uuid(),h.id,p_business,latest.sequence+1,'rejected',v_rationale,p_actor,p_role,p_key,request_sha);
   return public.motif_promotion_view(h.id) || jsonb_build_object('replayed', false);
  end if;
  check_result := public.motif_promotion_link_check(p_business, p_group, p_entity, h.link_decision_id, h.product_id, h.identity_id);
  select * into profile from public.clothing_profiles where id=h.profile_id and business_id=p_business and entity_id=p_entity and target_type='product' and target_id=h.product_id::text;
  if check_result = 'eligible' and (not found or profile.revision <> h.profile_revision) then check_result := 'passport_changed'; end if;
  if check_result <> 'eligible' then
   -- Recorded, not raised: the reviewer and the audit trail both see why nothing was applied.
   insert into public.vision_attribute_promotion_events(id,promotion_id,business_id,sequence,state,reason,actor_id,actor_role,profile_revision_before,idempotency_key,request_sha256)
   values(gen_random_uuid(),h.id,p_business,latest.sequence+1,'stale',check_result,p_actor,p_role,profile.revision,p_key,request_sha);
   return public.motif_promotion_view(h.id) || jsonb_build_object('replayed', false);
  end if;
  -- The server built doc with applyPassportReview. It must add exactly this promotion's accepted value and nothing else.
  select e into new_event from jsonb_array_elements(coalesce(doc->'review_events', '[]'::jsonb)) e
  where e->>'decision_id' like 'passport:' || h.id::text || ':%' and e->>'action' = 'accept';
  v_observation := new_event->>'observation_id';
  -- Whole-document check: apart from the revision and exactly one appended source note, observation and accept event, the document must
  -- equal the stored Passport. Assets, analysis runs, existing evidence, observations, reviews and every other section are unchanged.
  v_evidence := doc->'evidence'->-1;
  if doc is null or (doc->>'revision')::integer is distinct from h.profile_revision + 1 or new_event is null
     or (doc - 'revision' - 'evidence' - 'observations' - 'review_events') is distinct from (profile.document - 'revision' - 'evidence' - 'observations' - 'review_events')
     or not public.motif_promotion_appended(doc->'evidence', profile.document->'evidence', 1)
     or not public.motif_promotion_appended(doc->'observations', profile.document->'observations', 1)
     or not public.motif_promotion_appended(doc->'review_events', profile.document->'review_events', 1)
     or doc->'review_events'->-1 is distinct from new_event
     or new_event->'target'->>'component_id' is distinct from h.target_component_id or new_event->'target'->>'region_id' is distinct from h.target_region_id
     or new_event->>'attribute_key' is distinct from h.attribute_key or new_event->>'actor_user_id' is distinct from p_actor::text
     or v_evidence->>'kind' is distinct from 'staff_note' or v_evidence->>'actor_user_id' is distinct from p_actor::text
     -- Fails closed: any missing field makes this false, never NULL.
     or not coalesce((
       (doc->'observations'->-1)->>'observation_id' = v_observation and (doc->'observations'->-1)->'value' = h.proposed_value
       and (doc->'observations'->-1)->>'attribute_key' = h.attribute_key and (doc->'observations'->-1)->'target' = new_event->'target'
       and (doc->'observations'->-1)->>'availability' = 'value' and (doc->'observations'->-1)->>'basis' = 'staff_observed'
       and (doc->'observations'->-1)->'producer' = jsonb_build_object('kind', 'user', 'actor_id', p_actor::text)
       and (doc->'observations'->-1)->'evidence_ids' = jsonb_build_array(v_evidence->>'evidence_id')), false)
  then raise exception 'promotion_document'; end if;
  v_op := (split_part(new_event->>'decision_id', ':', 2))::uuid;
  insert into public.vision_attribute_promotion_events(id,promotion_id,business_id,sequence,state,reason,actor_id,actor_role,profile_revision_before,idempotency_key,request_sha256)
  values(gen_random_uuid(),h.id,p_business,latest.sequence+1,'approved',v_rationale,p_actor,p_role,profile.revision,p_key,request_sha);
  if not public.save_clothing_profile(p_business, h.profile_id, h.profile_revision, doc) then raise exception 'promotion_conflict'; end if;
  insert into public.vision_attribute_promotion_events(id,promotion_id,business_id,sequence,state,actor_id,actor_role,profile_revision_before,profile_revision_after,passport_operation_id,observation_id)
  values(gen_random_uuid(),h.id,p_business,latest.sequence+2,'applied',p_actor,p_role,h.profile_revision,h.profile_revision+1,v_op,v_observation);
  return public.motif_promotion_view(h.id) || jsonb_build_object('replayed', false);
 end if;

 -- reverse
 if latest.state <> 'applied' then raise exception 'promotion_conflict'; end if;
 applied := latest;
 select * into profile from public.clothing_profiles where id=h.profile_id and business_id=p_business and entity_id=p_entity for update;
 if not found or profile.revision is distinct from (input->>'documentRevision')::integer then raise exception 'promotion_conflict'; end if;
 -- Only while the field still holds the promoted value. Any later Passport change needs human reconciliation in the Passport itself.
 select e into current_event from jsonb_array_elements(profile.document->'review_events') e
 where e->'target'->>'component_id' = h.target_component_id and e->'target'->>'region_id' is not distinct from h.target_region_id and e->>'attribute_key' = h.attribute_key
   and e->>'action' in ('accept','clear')
 order by (e->>'sequence')::integer desc limit 1;
 if current_event is null or current_event->>'action' <> 'accept' or current_event->>'observation_id' is distinct from applied.observation_id then raise exception 'promotion_reconcile'; end if;
 select e into new_event from jsonb_array_elements(coalesce(doc->'review_events', '[]'::jsonb)) e
 where e->>'decision_id' like 'passport:' || coalesce(input->>'operationId', '-') || ':%';
 -- Whole-document check: only the revision and exactly one appended correcting review event may differ from the stored Passport.
 if doc is null or (doc->>'revision')::integer is distinct from profile.revision + 1 or new_event is null
    or (doc - 'revision' - 'review_events') is distinct from (profile.document - 'revision' - 'review_events')
    or not public.motif_promotion_appended(doc->'review_events', profile.document->'review_events', 1)
    or doc->'review_events'->-1 is distinct from new_event
    or new_event->'target'->>'component_id' is distinct from h.target_component_id or new_event->'target'->>'region_id' is distinct from h.target_region_id
    or new_event->>'attribute_key' is distinct from h.attribute_key or new_event->>'actor_user_id' is distinct from p_actor::text
    or not coalesce((h.prior_observation_id is not null and exists(select 1 from jsonb_array_elements(profile.document->'observations') o where o->>'observation_id' = h.prior_observation_id)
             and new_event->>'action' = 'accept' and new_event->>'observation_id' = h.prior_observation_id)
         or ((h.prior_observation_id is null or not exists(select 1 from jsonb_array_elements(profile.document->'observations') o where o->>'observation_id' = h.prior_observation_id))
             and new_event->>'action' = 'clear' and new_event->'observation_id' = 'null'::jsonb), false)
 then raise exception 'promotion_document'; end if;
 if not public.save_clothing_profile(p_business, h.profile_id, profile.revision, doc) then raise exception 'promotion_conflict'; end if;
 insert into public.vision_attribute_promotion_events(id,promotion_id,business_id,sequence,state,reason,actor_id,actor_role,profile_revision_before,profile_revision_after,passport_operation_id,observation_id,idempotency_key,request_sha256)
 values(gen_random_uuid(),h.id,p_business,latest.sequence+1,'reversed',v_rationale,p_actor,p_role,profile.revision,profile.revision+1,(input->>'operationId')::uuid,new_event->>'observation_id',p_key,request_sha);
 return public.motif_promotion_view(h.id) || jsonb_build_object('replayed', false);
end $$;

create or replace function public.read_motif_attribute_promotions(p_business uuid, p_group uuid, p_actor uuid, p_role text, p_entity uuid, p_product uuid, p_promotion uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
begin
 if p_role not in ('owner','admin','manager','purchase') or p_actor is null then raise exception 'promotion_denied'; end if;
 return coalesce((select jsonb_agg(public.motif_promotion_view(p.id) || jsonb_build_object(
   'link_check', public.motif_promotion_link_check(p_business, p_group, p_entity, p.link_decision_id, p.product_id, p.identity_id),
   'profile_revision_now', (select c.revision from public.clothing_profiles c where c.id=p.profile_id and c.business_id=p_business and c.entity_id=p_entity))
  order by p.requested_at desc, p.id)
  from public.vision_attribute_promotions p
  where p.business_id=p_business and p.entity_id=p_entity and (p_product is null or p.product_id=p_product) and (p_promotion is null or p.id=p_promotion)), '[]'::jsonb);
end $$;

revoke all on function public.motif_promotion_link_check(uuid,uuid,uuid,uuid,uuid,uuid), public.motif_promotion_lock(uuid,uuid), public.motif_promotion_view(uuid), public.motif_promotion_appended(jsonb,jsonb,integer),
 public.request_motif_attribute_promotion(uuid,uuid,uuid,text,uuid,text,jsonb), public.decide_motif_attribute_promotion(uuid,uuid,uuid,text,uuid,text,jsonb),
 public.read_motif_attribute_promotions(uuid,uuid,uuid,text,uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.motif_promotion_link_check(uuid,uuid,uuid,uuid,uuid,uuid), public.motif_promotion_lock(uuid,uuid), public.motif_promotion_view(uuid), public.motif_promotion_appended(jsonb,jsonb,integer),
 public.request_motif_attribute_promotion(uuid,uuid,uuid,text,uuid,text,jsonb), public.decide_motif_attribute_promotion(uuid,uuid,uuid,text,uuid,text,jsonb),
 public.read_motif_attribute_promotions(uuid,uuid,uuid,text,uuid,uuid,uuid) to service_role;

notify pgrst, 'reload schema';
commit;
