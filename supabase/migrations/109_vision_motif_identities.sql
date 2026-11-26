begin;
create extension if not exists pgcrypto;

-- Phase 4: human-governed analytical motif identities. An identity is a UUID chosen by a person, never derived from a vector, hash, colour, SKU or supplier code.
-- Nothing here writes products, purchases, sales, stock, accounting, or gallery evidence.

create table if not exists public.vision_motif_identities (
 id uuid primary key,
 business_id uuid not null,
 entity_id uuid not null,
 working_name text not null check (length(btrim(working_name)) between 1 and 80),
 description text check (description is null or length(description) <= 280),
 status text not null check (status in ('proposed','confirmed','merged','archived')),
 canonical_id uuid references public.vision_motif_identities(id),
 origin text not null check (origin in ('reference','split')),
 seed_reference_id uuid references public.vision_motif_references(id),
 revision integer not null default 1,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 confirmed_by uuid,
 confirmed_at timestamptz,
 updated_at timestamptz not null default now(),
 check ((status = 'merged') = (canonical_id is not null)),
 check (canonical_id is distinct from id)
);

create table if not exists public.vision_motif_identity_events (
 id uuid primary key,
 business_id uuid not null,
 entity_id uuid not null,
 actor_id uuid,
 actor_role text not null,
 kind text not null check (kind in ('identity_proposed','identity_confirmed','association_proposed','association_uncertain','association_accepted','association_rejected','association_removed','identity_renamed','alias_added','relation_recorded','identity_merged','merge_reversed','identity_split','split_reversed','identity_archived','evidence_revoked')),
 identity_id uuid not null references public.vision_motif_identities(id),
 related_identity_id uuid references public.vision_motif_identities(id),
 reference_id uuid references public.vision_motif_references(id),
 association_ids uuid[] not null default '{}',
 superseded_association_ids uuid[] not null default '{}',
 before jsonb,
 after jsonb not null default '{}'::jsonb,
 rationale text check (rationale is null or length(rationale) <= 280),
 reverses_event_id uuid references public.vision_motif_identity_events(id),
 idempotency_key text,
 request_sha256 text,
 created_at timestamptz not null default now(),
 unique (business_id, idempotency_key),
 -- Only evidence revocation is recorded without a person; it is triggered by the reference owner removing the crop.
 check ((actor_id is not null and idempotency_key is not null) or (kind = 'evidence_revoked' and actor_role = 'system'))
);

create table if not exists public.vision_motif_identity_associations (
 id uuid primary key,
 business_id uuid not null,
 entity_id uuid not null,
 identity_id uuid not null references public.vision_motif_identities(id),
 reference_id uuid not null references public.vision_motif_references(id),
 reference_revision integer not null,
 vector_sha256 text not null,
 state text not null check (state in ('proposed','uncertain','accepted','rejected','removed')),
 rationale text check (rationale is null or length(rationale) <= 280),
 decided_by uuid,
 decided_role text not null,
 decided_at timestamptz not null default now(),
 event_id uuid not null references public.vision_motif_identity_events(id) deferrable initially deferred,
 previous_id uuid references public.vision_motif_identity_associations(id),
 superseded_at timestamptz,
 superseded_by_event uuid references public.vision_motif_identity_events(id) deferrable initially deferred,
 check (decided_by is not null or (decided_role = 'system' and rationale = 'evidence_revoked' and state = 'removed'))
);

create table if not exists public.vision_motif_identity_aliases (
 id uuid primary key,
 business_id uuid not null,
 identity_id uuid not null references public.vision_motif_identities(id),
 alias text not null check (length(btrim(alias)) between 1 and 80),
 event_id uuid not null references public.vision_motif_identity_events(id) deferrable initially deferred,
 created_by uuid not null,
 created_at timestamptz not null default now()
);

create table if not exists public.vision_motif_identity_relations (
 id uuid primary key,
 business_id uuid not null,
 entity_id uuid not null,
 from_identity_id uuid not null references public.vision_motif_identities(id),
 to_identity_id uuid not null references public.vision_motif_identities(id),
 kind text not null check (kind in ('possible_same','confirmed_distinct','superseded_by','split_from')),
 event_id uuid not null references public.vision_motif_identity_events(id) deferrable initially deferred,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 retracted_at timestamptz,
 retracted_event uuid references public.vision_motif_identity_events(id) deferrable initially deferred,
 check (from_identity_id <> to_identity_id)
);

-- One current row per identity/reference pair, and a reference can be accepted by at most one identity at a time.
create unique index if not exists vision_motif_association_current on public.vision_motif_identity_associations(identity_id, reference_id) where superseded_at is null;
create unique index if not exists vision_motif_association_accepted on public.vision_motif_identity_associations(reference_id) where superseded_at is null and state = 'accepted';
create unique index if not exists vision_motif_alias_unique on public.vision_motif_identity_aliases(identity_id, lower(alias));
create unique index if not exists vision_motif_relation_active on public.vision_motif_identity_relations(from_identity_id, to_identity_id, kind) where retracted_at is null and kind in ('possible_same','confirmed_distinct');
create index if not exists vision_motif_identity_scope on public.vision_motif_identities(business_id, entity_id);
create index if not exists vision_motif_identity_event_scope on public.vision_motif_identity_events(business_id, entity_id, created_at);
create index if not exists vision_motif_association_scope on public.vision_motif_identity_associations(business_id, entity_id, reference_id);

alter table public.vision_motif_identities enable row level security;
alter table public.vision_motif_identity_events enable row level security;
alter table public.vision_motif_identity_associations enable row level security;
alter table public.vision_motif_identity_aliases enable row level security;
alter table public.vision_motif_identity_relations enable row level security;
revoke all on public.vision_motif_identities, public.vision_motif_identity_events, public.vision_motif_identity_associations, public.vision_motif_identity_aliases, public.vision_motif_identity_relations from public, anon, authenticated;
grant select, insert, update on public.vision_motif_identities, public.vision_motif_identity_associations, public.vision_motif_identity_relations to service_role;
grant select, insert on public.vision_motif_identity_events, public.vision_motif_identity_aliases to service_role;

create or replace function public.vision_motif_identity_guard()
returns trigger language plpgsql security invoker set search_path=public as $$
begin
 if tg_op = 'DELETE' then raise exception 'identity_immutable'; end if;
 if new.id <> old.id or new.business_id <> old.business_id or new.entity_id <> old.entity_id or new.created_by <> old.created_by or new.created_at <> old.created_at or new.origin <> old.origin or new.seed_reference_id is distinct from old.seed_reference_id or new.revision <> old.revision + 1 then
  raise exception 'identity_immutable';
 end if;
 return new;
end $$;

create or replace function public.vision_motif_supersede_guard()
returns trigger language plpgsql security invoker set search_path=public as $$
declare closed text := tg_argv[0]; closer text := tg_argv[1];
begin
 if tg_op = 'DELETE' then raise exception 'history_immutable'; end if;
 -- Only the closing columns may change, and only once.
 if (to_jsonb(new) - closed - closer) <> (to_jsonb(old) - closed - closer) or to_jsonb(old)->>closed is not null or to_jsonb(new)->>closed is null or to_jsonb(new)->>closer is null then
  raise exception 'history_immutable';
 end if;
 return new;
end $$;

create or replace function public.vision_motif_append_only_guard()
returns trigger language plpgsql security invoker set search_path=public as $$
begin
 raise exception 'history_immutable';
end $$;

drop trigger if exists vision_motif_identity_guard on public.vision_motif_identities;
create trigger vision_motif_identity_guard before update or delete on public.vision_motif_identities
for each row execute function public.vision_motif_identity_guard();
drop trigger if exists vision_motif_association_guard on public.vision_motif_identity_associations;
create trigger vision_motif_association_guard before update or delete on public.vision_motif_identity_associations
for each row execute function public.vision_motif_supersede_guard('superseded_at', 'superseded_by_event');
drop trigger if exists vision_motif_relation_guard on public.vision_motif_identity_relations;
create trigger vision_motif_relation_guard before update or delete on public.vision_motif_identity_relations
for each row execute function public.vision_motif_supersede_guard('retracted_at', 'retracted_event');
drop trigger if exists vision_motif_identity_event_guard on public.vision_motif_identity_events;
create trigger vision_motif_identity_event_guard before update or delete on public.vision_motif_identity_events
for each row execute function public.vision_motif_append_only_guard();
drop trigger if exists vision_motif_alias_guard on public.vision_motif_identity_aliases;
create trigger vision_motif_alias_guard before update or delete on public.vision_motif_identity_aliases
for each row execute function public.vision_motif_append_only_guard();

-- Mirrors the migration 108 snapshot policy (shared, live, worker-pinned, latest usable and included, no reviewer disagreement)
-- and the save_motif_reference source checks: the session, saved region revision, stored photograph version and active session link must all still match.
create or replace function public.motif_identity_evidence_eligible(p_business uuid, p_entity uuid, p_reference uuid)
returns boolean language sql stable security invoker set search_path=public as $$
 select exists(
  select 1 from public.vision_motif_references r
  where r.id=p_reference and r.business_id=p_business and r.entity_id=p_entity and r.target_type is distinct from 'draft' and r.removed_at is null
   and r.source='dinov2-worker' and r.model_id='threadflo.dinov2-vits14-384' and r.model_version='1.0.0' and r.preprocessing='imagenet-resize-224-bicubic@1.0.0' and r.recipe='bbox-crop-v1'
   and exists(
    select 1 from public.vision_capture_sessions s
    join public.vision_region_observations o on o.id=r.observation_id and o.business_id=p_business and o.session_id=s.id
    join public.capture_assets a on a.id=r.asset_id and a.business_id=p_business
    join public.vision_capture_session_assets l on l.session_id=s.id and l.asset_id=a.id
    where s.id=r.session_id and s.business_id=p_business and s.entity_id=r.entity_id and s.workflow is distinct from 'abandoned' and s.target_type is distinct from 'draft'
     and o.asset_id=r.asset_id and o.revision=r.revision and o.review_status='saved' and o.region_type='motif' and o.geometry=r.geometry
     and o.generation=r.generation and o.asset_version=r.asset_version and o.original_sha256=r.original_sha256
     and a.status='stored' and a.mode='product' and a.removal_requested_at is null and a.version=r.asset_version and a.metadata->'original'->>'sha256'=r.original_sha256
     and a.entity_id=s.entity_id and a.target_type=s.target_type and a.target_id=s.target_id and a.line_id is not distinct from s.line_id
     and l.active and l.generation=r.generation and l.asset_version=r.asset_version and l.original_sha256=r.original_sha256
   )
   and (select e.decision from public.vision_motif_review_events e where e.business_id=p_business and e.reference_id=r.id and e.kind='usability' order by e.created_at desc limit 1) = 'usable'
   and (select e.decision from public.vision_motif_review_events e where e.business_id=p_business and e.reference_id=r.id and e.kind='inclusion' order by e.created_at desc limit 1) = 'include'
   and not exists(
    select 1 from (
     select distinct on (e.kind, e.actor_id) e.kind, e.decision from public.vision_motif_review_events e
     where e.business_id=p_business and e.reference_id=r.id and e.kind in ('usability','inclusion')
     order by e.kind, e.actor_id, e.created_at desc
    ) answers group by answers.kind having count(distinct answers.decision) > 1
   )
 )
$$;

-- Revocation and source edits update these rows. A share lock makes them wait for this decision, or this decision wait for them, so an
-- association can never be accepted against evidence revoked in an overlapping transaction. Call it before reading eligibility.
create or replace function public.motif_identity_lock_evidence(p_business uuid, p_reference uuid)
returns void language plpgsql security invoker set search_path=public as $$
declare ref public.vision_motif_references;
begin
 select * into ref from public.vision_motif_references where id=p_reference and business_id=p_business for share;
 if not found then return; end if;
 perform 1 from public.vision_capture_sessions where id=ref.session_id and business_id=p_business for share;
 perform 1 from public.vision_region_observations where id=ref.observation_id and business_id=p_business for share;
 perform 1 from public.capture_assets where id=ref.asset_id and business_id=p_business for share;
 perform 1 from public.vision_capture_session_assets where session_id=ref.session_id and asset_id=ref.asset_id for share;
end $$;

create or replace function public.motif_identity_write_association(p_business uuid, p_entity uuid, p_identity uuid, p_reference uuid, p_state text, p_rationale text, p_actor uuid, p_role text, p_event uuid, p_previous uuid)
returns uuid language plpgsql security invoker set search_path=public as $$
declare new_id uuid := gen_random_uuid(); ref public.vision_motif_references;
begin
 select * into ref from public.vision_motif_references where id=p_reference and business_id=p_business and entity_id=p_entity;
 if not found then raise exception 'evidence_ineligible'; end if;
 if p_previous is not null then
  update public.vision_motif_identity_associations set superseded_at=now(), superseded_by_event=p_event where id=p_previous and superseded_at is null;
  if not found then raise exception 'association_conflict'; end if;
 end if;
 insert into public.vision_motif_identity_associations(id,business_id,entity_id,identity_id,reference_id,reference_revision,vector_sha256,state,rationale,decided_by,decided_role,event_id,previous_id)
 values(new_id,p_business,p_entity,p_identity,p_reference,ref.revision,ref.vector_sha256,p_state,p_rationale,p_actor,p_role,p_event,p_previous);
 return new_id;
end $$;

create or replace function public.decide_motif_identity(p_business uuid, p_actor uuid, p_role text, p_entity uuid, p_key text, p_action text, p_input jsonb)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare
 governs boolean := p_role in ('owner','admin','manager');
 input jsonb := coalesce(p_input, '{}'::jsonb);
 v_rationale text := nullif(btrim(coalesce(p_input->>'rationale', '')), '');
 request_sha text;
 prior public.vision_motif_identity_events;
 related_event public.vision_motif_identity_events;
 v_event uuid := gen_random_uuid();
 ident public.vision_motif_identities;
 other public.vision_motif_identities;
 current_row public.vision_motif_identity_associations;
 v_kind text;
 next_state text;
 reference uuid;
 lock_ids uuid[];
 ids uuid[] := '{}';
 old_ids uuid[] := '{}';
 association uuid;
 before_doc jsonb;
 after_doc jsonb := '{}'::jsonb;
 reverses uuid;
begin
 if p_role not in ('owner','admin','manager','purchase') or p_actor is null then raise exception 'identity_denied'; end if;
 if p_key is null or length(p_key) not between 8 and 160 or p_action is null then raise exception 'identity_input'; end if;
 if v_rationale is not null and length(v_rationale) > 280 then raise exception 'identity_input'; end if;
 request_sha := encode(digest(convert_to(p_action||'|'||p_entity::text||'|'||input::text, 'utf8'), 'sha256'), 'hex');
 select * into prior from public.vision_motif_identity_events where business_id=p_business and idempotency_key=p_key;
 if found then
  if prior.request_sha256 is distinct from request_sha or prior.actor_id is distinct from p_actor then raise exception 'idempotency_conflict'; end if;
  return prior.after || jsonb_build_object('eventId', prior.id, 'kind', prior.kind, 'replayed', true);
 end if;

 if p_action = 'unsplit' then
  select * into related_event from public.vision_motif_identity_events where id=(input->>'splitEventId')::uuid and business_id=p_business and entity_id=p_entity and kind='identity_split';
  if not found then raise exception 'split_conflict'; end if;
 end if;
 -- Evidence first, identities second. Revocation locks the reference and its trigger then touches identity rows, so the same order cannot deadlock.
 for reference in
  select distinct x from unnest(
   array_remove(array[(input->>'referenceId')::uuid], null)
   || coalesce((select array_agg(a.reference_id) from public.vision_motif_identity_associations a where a.business_id=p_business
       and (a.id in (select value::uuid from jsonb_array_elements_text(case when jsonb_typeof(input->'associationIds')='array' then input->'associationIds' else '[]'::jsonb end) value) or a.id = any(related_event.association_ids))), '{}')
  ) x order by x
 loop
  perform public.motif_identity_lock_evidence(p_business, reference);
 end loop;
 reference := null;
 -- Lock every identity this decision touches in a stable order so two reviewers serialize instead of deadlocking.
 lock_ids := array_remove(array[(input->>'identityId')::uuid, (input->>'targetIdentityId')::uuid, (input->>'otherIdentityId')::uuid, related_event.related_identity_id], null);
 if p_action = 'unmerge' then
  lock_ids := lock_ids || (select canonical_id from public.vision_motif_identities where id=(input->>'identityId')::uuid and business_id=p_business);
 end if;
 perform 1 from public.vision_motif_identities where business_id=p_business and id = any(lock_ids) order by id for update;

 if p_action <> 'propose' then
  select * into ident from public.vision_motif_identities where id=(input->>'identityId')::uuid and business_id=p_business and entity_id=p_entity;
  if not found then raise exception 'identity_not_found'; end if;
  if p_action in ('confirm','rename','merge','unmerge','split','unsplit','archive') and (input->>'expectedRevision')::integer is distinct from ident.revision then raise exception 'revision_conflict'; end if;
 end if;
 if p_action in ('merge','unmerge','split','unsplit','archive') and v_rationale is null then raise exception 'rationale_required'; end if;
 if p_action in ('confirm','rename','merge','unmerge','split','unsplit','archive') and not governs then raise exception 'identity_denied'; end if;

 if p_action = 'propose' then
  reference := (input->>'referenceId')::uuid;
  if length(btrim(coalesce(input->>'name', ''))) not between 1 and 80 or length(coalesce(input->>'description', '')) > 280 then raise exception 'identity_input'; end if;
  if not public.motif_identity_evidence_eligible(p_business, p_entity, reference) then raise exception 'evidence_ineligible'; end if;
  insert into public.vision_motif_identities(id,business_id,entity_id,working_name,description,status,origin,seed_reference_id,created_by)
  values(gen_random_uuid(),p_business,p_entity,btrim(input->>'name'),nullif(btrim(coalesce(input->>'description','')),''),'proposed','reference',reference,p_actor)
  returning * into ident;
  ids := array[public.motif_identity_write_association(p_business,p_entity,ident.id,reference,'proposed',v_rationale,p_actor,p_role,v_event,null)];
  v_kind := 'identity_proposed';

 elsif p_action = 'confirm' then
  if ident.status <> 'proposed' then raise exception 'identity_state'; end if;
  before_doc := jsonb_build_object('status', ident.status);
  update public.vision_motif_identities set status='confirmed', confirmed_by=p_actor, confirmed_at=now(), revision=revision+1, updated_at=now() where id=ident.id returning * into ident;
  v_kind := 'identity_confirmed';

 elsif p_action = 'associate' then
  next_state := input->>'state';
  reference := (input->>'referenceId')::uuid;
  if next_state is null or next_state not in ('proposed','uncertain','accepted','rejected','removed') then raise exception 'identity_input'; end if;
  if next_state in ('accepted','removed') and not governs then raise exception 'identity_denied'; end if;
  if next_state in ('rejected','removed') and v_rationale is null then raise exception 'rationale_required'; end if;
  if ident.status not in ('proposed','confirmed') or (next_state = 'accepted' and ident.status <> 'confirmed') then raise exception 'identity_state'; end if;
  if not exists(select 1 from public.vision_motif_references r where r.id=reference and r.business_id=p_business and r.entity_id=p_entity and r.target_type is distinct from 'draft') then raise exception 'evidence_ineligible'; end if;
  if next_state in ('proposed','uncertain','accepted') and not public.motif_identity_evidence_eligible(p_business, p_entity, reference) then raise exception 'evidence_ineligible'; end if;
  select * into current_row from public.vision_motif_identity_associations where identity_id=ident.id and reference_id=reference and superseded_at is null for update;
  if current_row.id is distinct from nullif(input->>'expectedAssociationId', '')::uuid then raise exception 'association_conflict'; end if;
  if current_row.state is not distinct from next_state or (next_state = 'removed' and current_row.id is null) then raise exception 'association_conflict'; end if;
  if next_state = 'accepted' and exists(select 1 from public.vision_motif_identity_associations a where a.reference_id=reference and a.state='accepted' and a.superseded_at is null and a.identity_id<>ident.id) then raise exception 'association_contradiction'; end if;
  ids := array[public.motif_identity_write_association(p_business,p_entity,ident.id,reference,next_state,v_rationale,p_actor,p_role,v_event,current_row.id)];
  -- An association change is a change to the identity, so a later merge or split reversal sees it through the revision.
  update public.vision_motif_identities set revision=revision+1, updated_at=now() where id=ident.id returning * into ident;
  if current_row.id is not null then
   old_ids := array[current_row.id];
   before_doc := jsonb_build_object('associationId', current_row.id, 'state', current_row.state);
  end if;
  v_kind := 'association_'||next_state;

 elsif p_action = 'rename' then
  if length(btrim(coalesce(input->>'name', ''))) not between 1 and 80 or ident.status = 'archived' then raise exception 'identity_input'; end if;
  before_doc := jsonb_build_object('name', ident.working_name);
  update public.vision_motif_identities set working_name=btrim(input->>'name'), revision=revision+1, updated_at=now() where id=ident.id returning * into ident;
  v_kind := 'identity_renamed';

 elsif p_action = 'alias' then
  if length(btrim(coalesce(input->>'alias', ''))) not between 1 and 80 or ident.status = 'archived' then raise exception 'identity_input'; end if;
  if exists(select 1 from public.vision_motif_identity_aliases where identity_id=ident.id and lower(alias)=lower(btrim(input->>'alias'))) then raise exception 'alias_exists'; end if;
  insert into public.vision_motif_identity_aliases(id,business_id,identity_id,alias,event_id,created_by) values(gen_random_uuid(),p_business,ident.id,btrim(input->>'alias'),v_event,p_actor);
  after_doc := jsonb_build_object('alias', btrim(input->>'alias'));
  v_kind := 'alias_added';

 elsif p_action = 'relate' then
  next_state := input->>'relation';
  if next_state is null or next_state not in ('possible_same','confirmed_distinct') then raise exception 'identity_input'; end if;
  if next_state = 'confirmed_distinct' and not governs then raise exception 'identity_denied'; end if;
  select * into other from public.vision_motif_identities where id=(input->>'otherIdentityId')::uuid and business_id=p_business and entity_id=p_entity;
  if not found or other.id = ident.id then raise exception 'identity_not_found'; end if;
  if exists(select 1 from public.vision_motif_identity_relations r where r.retracted_at is null and r.kind=next_state and ((r.from_identity_id=ident.id and r.to_identity_id=other.id) or (r.from_identity_id=other.id and r.to_identity_id=ident.id))) then raise exception 'relation_exists'; end if;
  if next_state = 'confirmed_distinct' and (ident.canonical_id = other.id or other.canonical_id = ident.id) then raise exception 'relation_conflict'; end if;
  insert into public.vision_motif_identity_relations(id,business_id,entity_id,from_identity_id,to_identity_id,kind,event_id,created_by) values(gen_random_uuid(),p_business,p_entity,ident.id,other.id,next_state,v_event,p_actor);
  after_doc := jsonb_build_object('relation', next_state);
  v_kind := 'relation_recorded';

 elsif p_action = 'merge' then
  select * into other from public.vision_motif_identities where id=(input->>'targetIdentityId')::uuid and business_id=p_business and entity_id=p_entity;
  if not found or other.id = ident.id then raise exception 'identity_not_found'; end if;
  if (input->>'targetExpectedRevision')::integer is distinct from other.revision then raise exception 'revision_conflict'; end if;
  -- The survivor must be a confirmed root, so a merge can never create a redirect cycle.
  if ident.status not in ('proposed','confirmed') or other.status <> 'confirmed' or other.canonical_id is not null then raise exception 'identity_state'; end if;
  if exists(select 1 from public.vision_motif_identity_relations r where r.retracted_at is null and r.kind='confirmed_distinct' and ((r.from_identity_id=ident.id and r.to_identity_id=other.id) or (r.from_identity_id=other.id and r.to_identity_id=ident.id))) then raise exception 'relation_conflict'; end if;
  before_doc := jsonb_build_object('status', ident.status);
  update public.vision_motif_identities set status='merged', canonical_id=other.id, revision=revision+1, updated_at=now() where id=ident.id returning * into ident;
  update public.vision_motif_identities set revision=revision+1, updated_at=now() where id=other.id returning * into other;
  insert into public.vision_motif_identity_relations(id,business_id,entity_id,from_identity_id,to_identity_id,kind,event_id,created_by) values(gen_random_uuid(),p_business,p_entity,ident.id,other.id,'superseded_by',v_event,p_actor);
  v_kind := 'identity_merged';

 elsif p_action = 'unmerge' then
  if ident.status <> 'merged' then raise exception 'identity_state'; end if;
  select * into related_event from public.vision_motif_identity_events e where e.business_id=p_business and e.kind='identity_merged' and e.identity_id=ident.id and e.related_identity_id=ident.canonical_id
   and not exists(select 1 from public.vision_motif_identity_events r where r.reverses_event_id=e.id) order by e.created_at desc limit 1;
  if not found then raise exception 'identity_state'; end if;
  select * into other from public.vision_motif_identities where id=ident.canonical_id;
  -- Reverse only from the state the merge left: any later change to either identity needs a person to correct it explicitly.
  if ident.revision is distinct from (related_event.after->'identity'->>'revision')::integer or other.revision is distinct from (related_event.after->'relatedIdentity'->>'revision')::integer or other.status <> 'confirmed' then raise exception 'reversal_conflict'; end if;
  before_doc := jsonb_build_object('status', ident.status, 'canonicalId', ident.canonical_id);
  update public.vision_motif_identities set status=related_event.before->>'status', canonical_id=null, revision=revision+1, updated_at=now() where id=ident.id returning * into ident;
  update public.vision_motif_identities set revision=revision+1, updated_at=now() where id=other.id returning * into other;
  update public.vision_motif_identity_relations set retracted_at=now(), retracted_event=v_event where from_identity_id=ident.id and to_identity_id=other.id and kind='superseded_by' and retracted_at is null;
  reverses := related_event.id;
  v_kind := 'merge_reversed';

 elsif p_action = 'split' then
  if ident.status <> 'confirmed' then raise exception 'identity_state'; end if;
  select coalesce(array_agg(distinct value::uuid), '{}') into old_ids from jsonb_array_elements_text(coalesce(input->'associationIds', '[]'::jsonb)) value;
  if cardinality(old_ids) = 0 or cardinality(old_ids) <> jsonb_array_length(input->'associationIds') then raise exception 'identity_input'; end if;
  if input ? 'targetIdentityId' then
   select * into other from public.vision_motif_identities where id=(input->>'targetIdentityId')::uuid and business_id=p_business and entity_id=p_entity;
   if not found or other.id = ident.id then raise exception 'identity_not_found'; end if;
   if (input->>'targetExpectedRevision')::integer is distinct from other.revision then raise exception 'revision_conflict'; end if;
   if other.status <> 'confirmed' then raise exception 'identity_state'; end if;
   update public.vision_motif_identities set revision=revision+1, updated_at=now() where id=other.id returning * into other;
  else
   if length(btrim(coalesce(input->>'name', ''))) not between 1 and 80 then raise exception 'identity_input'; end if;
   insert into public.vision_motif_identities(id,business_id,entity_id,working_name,status,origin,created_by,confirmed_by,confirmed_at)
   values(gen_random_uuid(),p_business,p_entity,btrim(input->>'name'),'confirmed','split',p_actor,p_actor,now()) returning * into other;
   after_doc := jsonb_build_object('targetCreated', true);
  end if;
  foreach association in array old_ids loop
   select * into current_row from public.vision_motif_identity_associations where id=association and identity_id=ident.id and state='accepted' and superseded_at is null for update;
   if not found then raise exception 'split_conflict'; end if;
   if not public.motif_identity_evidence_eligible(p_business, p_entity, current_row.reference_id) then raise exception 'evidence_ineligible'; end if;
   -- The old row closes before the new one opens, so the one-accepted-identity rule holds throughout.
   ids := ids || public.motif_identity_write_association(p_business,p_entity,other.id,current_row.reference_id,'accepted',v_rationale,p_actor,p_role,v_event,current_row.id);
  end loop;
  before_doc := jsonb_build_object('movedAssociationIds', to_jsonb(old_ids));
  update public.vision_motif_identities set revision=revision+1, updated_at=now() where id=ident.id returning * into ident;
  insert into public.vision_motif_identity_relations(id,business_id,entity_id,from_identity_id,to_identity_id,kind,event_id,created_by) values(gen_random_uuid(),p_business,p_entity,other.id,ident.id,'split_from',v_event,p_actor);
  v_kind := 'identity_split';

 elsif p_action = 'unsplit' then
  if related_event.identity_id <> ident.id or exists(select 1 from public.vision_motif_identity_events r where r.reverses_event_id=related_event.id) then raise exception 'split_conflict'; end if;
  if ident.status <> 'confirmed' then raise exception 'identity_state'; end if;
  select * into other from public.vision_motif_identities where id=related_event.related_identity_id;
  -- Reverse only from the state the split left: a later rename, association change, merge or split on either side blocks it.
  if ident.revision is distinct from (related_event.after->'identity'->>'revision')::integer or other.revision is distinct from (related_event.after->'relatedIdentity'->>'revision')::integer or other.status <> 'confirmed' then raise exception 'reversal_conflict'; end if;
  foreach association in array related_event.association_ids loop
   select * into current_row from public.vision_motif_identity_associations where id=association and identity_id=other.id and state='accepted' and superseded_at is null for update;
   -- A moved crop changed again after the split; a person must resolve it rather than this reversal guessing.
   if not found then raise exception 'split_conflict'; end if;
   if not public.motif_identity_evidence_eligible(p_business, p_entity, current_row.reference_id) then raise exception 'evidence_ineligible'; end if;
   old_ids := old_ids || current_row.id;
   ids := ids || public.motif_identity_write_association(p_business,p_entity,ident.id,current_row.reference_id,'accepted',v_rationale,p_actor,p_role,v_event,current_row.id);
  end loop;
  update public.vision_motif_identities set revision=revision+1, updated_at=now() where id=ident.id returning * into ident;
  if related_event.after->>'targetCreated' = 'true' and other.status = 'confirmed'
   and not exists(select 1 from public.vision_motif_identity_associations a where a.identity_id=other.id and a.superseded_at is null and a.state in ('proposed','uncertain','accepted'))
   and not exists(select 1 from public.vision_motif_identities c where c.canonical_id=other.id) then
   update public.vision_motif_identities set status='archived', revision=revision+1, updated_at=now() where id=other.id returning * into other;
   after_doc := jsonb_build_object('targetArchived', true);
  else
   update public.vision_motif_identities set revision=revision+1, updated_at=now() where id=other.id returning * into other;
  end if;
  update public.vision_motif_identity_relations set retracted_at=now(), retracted_event=v_event where from_identity_id=other.id and to_identity_id=ident.id and kind='split_from' and event_id=related_event.id and retracted_at is null;
  before_doc := jsonb_build_object('movedAssociationIds', to_jsonb(old_ids));
  reverses := related_event.id;
  v_kind := 'split_reversed';

 elsif p_action = 'archive' then
  if ident.status not in ('proposed','confirmed') then raise exception 'identity_state'; end if;
  if exists(select 1 from public.vision_motif_identity_associations a where a.identity_id=ident.id and a.superseded_at is null and a.state='accepted') or exists(select 1 from public.vision_motif_identities c where c.canonical_id=ident.id) then raise exception 'identity_in_use'; end if;
  before_doc := jsonb_build_object('status', ident.status);
  update public.vision_motif_identities set status='archived', revision=revision+1, updated_at=now() where id=ident.id returning * into ident;
  v_kind := 'identity_archived';

 else
  raise exception 'identity_input';
 end if;

 after_doc := after_doc || jsonb_build_object('identity', to_jsonb(ident), 'associationIds', to_jsonb(ids));
 if other.id is not null then after_doc := after_doc || jsonb_build_object('relatedIdentity', to_jsonb(other)); end if;
 insert into public.vision_motif_identity_events(id,business_id,entity_id,actor_id,actor_role,kind,identity_id,related_identity_id,reference_id,association_ids,superseded_association_ids,before,after,rationale,reverses_event_id,idempotency_key,request_sha256)
 values(v_event,p_business,p_entity,p_actor,p_role,v_kind,ident.id,other.id,reference,ids,old_ids,before_doc,after_doc,v_rationale,reverses,p_key,request_sha);
 return after_doc || jsonb_build_object('eventId', v_event, 'kind', v_kind, 'replayed', false);
end $$;

-- Revoking a crop in Phase 3B closes any live identity link to it, with an explicit system event.
create or replace function public.vision_motif_identity_evidence_revoked()
returns trigger language plpgsql security invoker set search_path=public as $$
declare live public.vision_motif_identity_associations; revoked_event uuid; replacement uuid; revision_after integer;
begin
 if old.removed_at is null and new.removed_at is not null then
  -- Same order as decide_motif_identity: the reference (evidence) is already locked by this update, then identities in UUID order, then associations.
  perform 1 from public.vision_motif_identities i where i.id in (select a.identity_id from public.vision_motif_identity_associations a where a.reference_id=new.id and a.superseded_at is null and a.state in ('proposed','uncertain','accepted')) order by i.id for update;
  for live in select * from public.vision_motif_identity_associations where reference_id=new.id and superseded_at is null and state in ('proposed','uncertain','accepted') order by identity_id for update loop
   revoked_event := gen_random_uuid();
   replacement := public.motif_identity_write_association(live.business_id,live.entity_id,live.identity_id,new.id,'removed','evidence_revoked',null,'system',revoked_event,live.id);
   -- A system-closed link still changes the identity, so automatic merge or split reversal sees it through the revision.
   update public.vision_motif_identities set revision=revision+1, updated_at=now() where id=live.identity_id returning revision into revision_after;
   insert into public.vision_motif_identity_events(id,business_id,entity_id,actor_id,actor_role,kind,identity_id,reference_id,association_ids,superseded_association_ids,before,after,rationale)
   values(revoked_event,live.business_id,live.entity_id,null,'system','evidence_revoked',live.identity_id,new.id,array[replacement],array[live.id],jsonb_build_object('state',live.state),jsonb_build_object('state','removed','identityRevision',revision_after),'evidence_revoked');
  end loop;
 end if;
 return new;
end $$;

drop trigger if exists vision_motif_identity_evidence_revoked on public.vision_motif_references;
create trigger vision_motif_identity_evidence_revoked after update of removed_at on public.vision_motif_references
for each row execute function public.vision_motif_identity_evidence_revoked();

create or replace function public.read_motif_identities(p_business uuid, p_actor uuid, p_role text, p_entity uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
begin
 if p_role not in ('owner','admin','manager','purchase') or p_actor is null then raise exception 'identity_denied'; end if;
 -- shortcut: returns the whole branch catalogue with no paging; add paging once a branch holds thousands of identity decisions.
 return jsonb_build_object(
  'identities', coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at, i.id) from public.vision_motif_identities i where i.business_id=p_business and i.entity_id=p_entity), '[]'::jsonb),
  'associations', coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object('asset_id', r.asset_id, 'geometry', r.geometry, 'description', r.description, 'reference_removed', r.removed_at is not null, 'evidence_eligible', public.motif_identity_evidence_eligible(p_business, p_entity, r.id)) order by a.decided_at, a.id)
   from public.vision_motif_identity_associations a join public.vision_motif_references r on r.id=a.reference_id and r.business_id=p_business
   where a.business_id=p_business and a.entity_id=p_entity and r.target_type is distinct from 'draft'), '[]'::jsonb),
  'references', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'asset_id', r.asset_id, 'session_id', r.session_id, 'observation_id', r.observation_id, 'revision', r.revision, 'geometry', r.geometry, 'description', r.description, 'removed', r.removed_at is not null, 'eligible', public.motif_identity_evidence_eligible(p_business, p_entity, r.id)) order by r.created_at, r.id)
   from public.vision_motif_references r where r.business_id=p_business and r.entity_id=p_entity and r.target_type is distinct from 'draft'), '[]'::jsonb),
  'aliases', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from public.vision_motif_identity_aliases x join public.vision_motif_identities i on i.id=x.identity_id where x.business_id=p_business and i.entity_id=p_entity), '[]'::jsonb),
  'relations', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from public.vision_motif_identity_relations x where x.business_id=p_business and x.entity_id=p_entity), '[]'::jsonb),
  'events', coalesce((select jsonb_agg(to_jsonb(e) - 'request_sha256' - 'idempotency_key' order by e.created_at desc, e.id) from public.vision_motif_identity_events e where e.business_id=p_business and e.entity_id=p_entity), '[]'::jsonb)
 );
end $$;

revoke all on function public.vision_motif_identity_guard(), public.vision_motif_supersede_guard(), public.vision_motif_append_only_guard(), public.vision_motif_identity_evidence_revoked(),
 public.motif_identity_evidence_eligible(uuid,uuid,uuid), public.motif_identity_write_association(uuid,uuid,uuid,uuid,text,text,uuid,text,uuid,uuid),
 public.motif_identity_lock_evidence(uuid,uuid), public.decide_motif_identity(uuid,uuid,text,uuid,text,text,jsonb), public.read_motif_identities(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.decide_motif_identity(uuid,uuid,text,uuid,text,text,jsonb), public.read_motif_identities(uuid,uuid,text,uuid),
 public.motif_identity_evidence_eligible(uuid,uuid,uuid), public.motif_identity_write_association(uuid,uuid,uuid,uuid,text,text,uuid,text,uuid,uuid), public.motif_identity_lock_evidence(uuid,uuid) to service_role;

notify pgrst, 'reload schema';
commit;
