begin;
create extension if not exists pgcrypto;

-- Phase 6A: human product-level decisions that tie a confirmed analytical motif identity to the authoritative product a reviewed crop was
-- captured for. This is a research/approval ledger. It never writes products, attributes, stock, sales, purchases, payments or accounting.
-- There is no authoritative product-version table yet, so product_version_id is recorded as null until one exists.

create table if not exists public.vision_product_motif_decisions (
 id uuid primary key,
 business_id uuid not null,
 entity_id uuid not null,
 product_id uuid not null references public.products(id),
 product_version_id uuid,
 attribute_type text not null check (attribute_type = 'motif_identity'),
 identity_id uuid not null references public.vision_motif_identities(id),
 proposed_value jsonb not null,
 evidence_association_id uuid not null references public.vision_motif_identity_associations(id),
 reference_id uuid not null references public.vision_motif_references(id),
 evidence jsonb not null,
 state text not null check (state in ('proposed','approved','rejected','unknown','withdrawn')),
 rationale text check (rationale is null or length(rationale) <= 280),
 decided_by uuid not null,
 decided_role text not null,
 approval_authority text not null default 'owner,admin,manager',
 decided_at timestamptz not null default now(),
 previous_ids uuid[] not null default '{}',
 superseded_at timestamptz,
 superseded_by uuid references public.vision_product_motif_decisions(id) deferrable initially deferred,
 -- Promotion into operational product attributes needs a separate, explicitly authorized workflow (Phase 6B).
 operational_write boolean not null default false check (operational_write = false),
 idempotency_key text not null,
 request_sha256 text not null,
 unique (business_id, idempotency_key)
);

create unique index if not exists vision_product_motif_current on public.vision_product_motif_decisions(product_id, attribute_type, identity_id) where superseded_at is null;
create index if not exists vision_product_motif_scope on public.vision_product_motif_decisions(business_id, entity_id, decided_at);

alter table public.vision_product_motif_decisions enable row level security;
revoke all on public.vision_product_motif_decisions from public, anon, authenticated;
grant select, insert, update on public.vision_product_motif_decisions to service_role;

drop trigger if exists vision_product_motif_guard on public.vision_product_motif_decisions;
create trigger vision_product_motif_guard before update or delete on public.vision_product_motif_decisions
for each row execute function public.vision_motif_supersede_guard('superseded_at', 'superseded_by');

-- Follows merge redirects without locking; callers lock the returned chain and re-check it.
create or replace function public.motif_identity_chain(p_business uuid, p_identity uuid)
returns uuid[] language plpgsql stable security invoker set search_path=public as $$
declare chain uuid[] := '{}'; cursor_id uuid := p_identity; next_id uuid;
begin
 while cursor_id is not null and cardinality(chain) < 50 and not cursor_id = any(chain) loop
  chain := chain || cursor_id;
  select canonical_id into next_id from public.vision_motif_identities where id=cursor_id and business_id=p_business;
  if not found then return '{}'; end if;
  cursor_id := next_id;
 end loop;
 if cursor_id is not null then return '{}'; end if;
 return chain;
end $$;

create or replace function public.motif_identity_canonical(p_business uuid, p_identity uuid)
returns uuid language sql stable security invoker set search_path=public as $$
 select (public.motif_identity_chain(p_business, p_identity))[cardinality(public.motif_identity_chain(p_business, p_identity))]
$$;

create or replace function public.decide_product_motif_link(p_business uuid, p_group uuid, p_actor uuid, p_role text, p_entity uuid, p_key text, p_input jsonb)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare
 governs boolean := p_role in ('owner','admin','manager');
 input jsonb := coalesce(p_input, '{}'::jsonb);
 v_rationale text := nullif(btrim(coalesce(p_input->>'rationale', '')), '');
 next_state text := p_input->>'state';
 request_sha text;
 prior public.vision_product_motif_decisions;
 assoc public.vision_motif_identity_associations;
 ref public.vision_motif_references;
 sess public.vision_capture_sessions;
 canonical public.vision_motif_identities;
 evidence_chain uuid[];
 requested_chain uuid[];
 v_product uuid;
 latest public.vision_product_motif_decisions;
 previous uuid[];
 new_id uuid := gen_random_uuid();
 saved jsonb;
begin
 if p_role not in ('owner','admin','manager','purchase') or p_actor is null then raise exception 'link_denied'; end if;
 if p_key is null or length(p_key) not between 8 and 160 or next_state is null or next_state not in ('proposed','approved','rejected','unknown','withdrawn') then raise exception 'link_input'; end if;
 if next_state in ('approved','withdrawn') and not governs then raise exception 'link_denied'; end if;
 if next_state in ('rejected','withdrawn') and v_rationale is null then raise exception 'rationale_required'; end if;
 if v_rationale is not null and length(v_rationale) > 280 then raise exception 'link_input'; end if;
 request_sha := encode(digest(convert_to(p_entity::text||'|'||input::text, 'utf8'), 'sha256'), 'hex');
 select * into prior from public.vision_product_motif_decisions where business_id=p_business and idempotency_key=p_key;
 if found then
  if prior.request_sha256 is distinct from request_sha or prior.decided_by is distinct from p_actor then raise exception 'idempotency_conflict'; end if;
  return to_jsonb(prior) - 'request_sha256' - 'idempotency_key' || jsonb_build_object('replayed', true);
 end if;

 -- Same lock order as Phase 4 decisions and revocation: evidence, then identities in UUID order, then this ledger.
 select * into assoc from public.vision_motif_identity_associations where id=(input->>'associationId')::uuid and business_id=p_business and entity_id=p_entity;
 if not found then raise exception 'link_evidence'; end if;
 perform public.motif_identity_lock_evidence(p_business, assoc.reference_id);
 evidence_chain := public.motif_identity_chain(p_business, assoc.identity_id);
 requested_chain := public.motif_identity_chain(p_business, (input->>'identityId')::uuid);
 if cardinality(evidence_chain) = 0 or cardinality(requested_chain) = 0 then raise exception 'link_identity'; end if;
 perform 1 from public.vision_motif_identities where business_id=p_business and id = any(evidence_chain || requested_chain) order by id for share;
 if public.motif_identity_chain(p_business, assoc.identity_id) is distinct from evidence_chain or public.motif_identity_chain(p_business, (input->>'identityId')::uuid) is distinct from requested_chain then raise exception 'link_conflict'; end if;
 if evidence_chain[cardinality(evidence_chain)] is distinct from requested_chain[cardinality(requested_chain)] then raise exception 'link_identity'; end if;
 select * into canonical from public.vision_motif_identities where id=evidence_chain[cardinality(evidence_chain)] and business_id=p_business and entity_id=p_entity;
 if not found then raise exception 'link_identity'; end if;

 -- Re-read the evidence row under lock: Phase 4 may have closed it while this request waited.
 select * into assoc from public.vision_motif_identity_associations where id=assoc.id for share;
 if next_state in ('proposed','approved') then
  if assoc.superseded_at is not null or assoc.state <> 'accepted' or canonical.status <> 'confirmed' then raise exception 'link_evidence'; end if;
  if not public.motif_identity_evidence_eligible(p_business, p_entity, assoc.reference_id) then raise exception 'link_evidence'; end if;
 end if;

 -- The product comes only from the photograph's recorded capture target, never from visual similarity.
 select * into ref from public.vision_motif_references where id=assoc.reference_id and business_id=p_business;
 select * into sess from public.vision_capture_sessions where id=ref.session_id and business_id=p_business;
 if not found or ref.target_type is distinct from 'product' or sess.target_type is distinct from 'product' or sess.target_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'link_unbound'; end if;
 v_product := sess.target_id::uuid;
 if v_product is distinct from (input->>'productId')::uuid or not exists(select 1 from public.products p where p.id=v_product and p.business_group_id=p_group) then raise exception 'link_unbound'; end if;

 -- After a merge, decisions recorded under any member of the canonical identity are one product-level question.
 select * into latest from public.vision_product_motif_decisions d
 where d.product_id=v_product and d.attribute_type='motif_identity' and d.superseded_at is null and d.business_id=p_business
  and public.motif_identity_canonical(p_business, d.identity_id) = canonical.id
 order by d.decided_at desc, d.id desc limit 1 for update;
 if latest.id is distinct from nullif(input->>'expectedDecisionId', '')::uuid then raise exception 'link_conflict'; end if;
 select coalesce(array_agg(d.id), '{}') into previous from public.vision_product_motif_decisions d
 where d.product_id=v_product and d.attribute_type='motif_identity' and d.superseded_at is null and d.business_id=p_business
  and public.motif_identity_canonical(p_business, d.identity_id) = canonical.id;
 -- Disagreeing current decisions (typically recorded under identities later merged) are settled only by a governor with a reason.
 -- The new row supersedes every one of them and keeps their ids in previous_ids.
 if (select count(distinct d.state) from public.vision_product_motif_decisions d where d.id = any(previous)) > 1 then
  if not governs then raise exception 'link_denied'; end if;
  if v_rationale is null then raise exception 'rationale_required'; end if;
 elsif latest.state is not distinct from next_state or (next_state = 'withdrawn' and latest.state is distinct from 'approved' and latest.state is distinct from 'proposed') then raise exception 'link_conflict'; end if;
 update public.vision_product_motif_decisions set superseded_at=now(), superseded_by=new_id where id = any(previous) and superseded_at is null;

 insert into public.vision_product_motif_decisions(id,business_id,entity_id,product_id,product_version_id,attribute_type,identity_id,proposed_value,evidence_association_id,reference_id,evidence,state,rationale,decided_by,decided_role,previous_ids,idempotency_key,request_sha256)
 values(new_id,p_business,p_entity,v_product,null,'motif_identity',canonical.id,
  jsonb_build_object('identityId', canonical.id, 'workingName', canonical.working_name, 'identityRevision', canonical.revision),
  assoc.id, ref.id,
  jsonb_build_object('associationState', assoc.state, 'referenceRevision', ref.revision, 'sessionId', ref.session_id, 'observationId', ref.observation_id, 'assetId', ref.asset_id, 'assetVersion', ref.asset_version, 'originalSha256', ref.original_sha256, 'targetType', sess.target_type, 'targetId', sess.target_id),
  next_state, v_rationale, p_actor, p_role, previous, p_key, request_sha);
 select to_jsonb(d) - 'request_sha256' - 'idempotency_key' || jsonb_build_object('replayed', false) into saved from public.vision_product_motif_decisions d where d.id=new_id;
 return saved;
end $$;

create or replace function public.read_product_motif_links(p_business uuid, p_group uuid, p_actor uuid, p_role text, p_entity uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
begin
 if p_role not in ('owner','admin','manager','purchase') or p_actor is null then raise exception 'link_denied'; end if;
 -- shortcut: whole-branch read with no paging, like the Phase 4 catalogue; page once a branch holds thousands of linked crops.
 return jsonb_build_object(
  'decisions', coalesce((select jsonb_agg(to_jsonb(d) - 'request_sha256' - 'idempotency_key' order by d.decided_at, d.id) from public.vision_product_motif_decisions d where d.business_id=p_business and d.entity_id=p_entity), '[]'::jsonb),
  'evidence', coalesce((select jsonb_agg(jsonb_build_object(
    'association_id', a.id, 'identity_id', a.identity_id, 'reference_id', r.id, 'asset_id', r.asset_id, 'geometry', r.geometry, 'description', r.description,
    'decided_by', a.decided_by, 'decided_at', a.decided_at,
    'evidence_eligible', public.motif_identity_evidence_eligible(p_business, p_entity, r.id),
    'binding', case when r.target_type is distinct from 'product' or s.target_type is distinct from 'product' then 'not_product_target'
                    when p.id is null then 'product_unavailable' else 'bound' end,
    'product_id', p.id) order by a.decided_at, a.id)
   from public.vision_motif_identity_associations a
   join public.vision_motif_references r on r.id=a.reference_id and r.business_id=p_business
   left join public.vision_capture_sessions s on s.id=r.session_id and s.business_id=p_business
   left join public.products p on s.target_type='product' and p.id=(case when s.target_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then s.target_id::uuid end) and p.business_group_id=p_group
   where a.business_id=p_business and a.entity_id=p_entity and a.superseded_at is null and a.state='accepted' and r.target_type is distinct from 'draft'), '[]'::jsonb),
  'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'internal_code', p.internal_code, 'barcode', p.barcode, 'category', p.category, 'current_entity_id', p.current_entity_id) order by p.id)
   from public.products p where p.business_group_id=p_group and p.id in (
    select (case when s.target_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then s.target_id::uuid end) from public.vision_motif_identity_associations a
    join public.vision_motif_references r on r.id=a.reference_id and r.business_id=p_business and r.target_type='product'
    join public.vision_capture_sessions s on s.id=r.session_id and s.business_id=p_business and s.target_type='product'
    where a.business_id=p_business and a.entity_id=p_entity
    union select d.product_id from public.vision_product_motif_decisions d where d.business_id=p_business and d.entity_id=p_entity)), '[]'::jsonb)
 );
end $$;

revoke all on function public.motif_identity_chain(uuid,uuid), public.motif_identity_canonical(uuid,uuid), public.decide_product_motif_link(uuid,uuid,uuid,text,uuid,text,jsonb), public.read_product_motif_links(uuid,uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.motif_identity_chain(uuid,uuid), public.motif_identity_canonical(uuid,uuid), public.decide_product_motif_link(uuid,uuid,uuid,text,uuid,text,jsonb), public.read_product_motif_links(uuid,uuid,uuid,text,uuid) to service_role;

notify pgrst, 'reload schema';
commit;
