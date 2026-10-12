begin;
-- Intelligence v4: deterministic insights, a second approved action (Production due date),
-- privacy-safe run telemetry. Additive only: no historical rows are rewritten.

-- 1. Proposals beyond purchase.delivery. Existing rows keep purchase_id and capability.
alter table intelligence_proposals alter column purchase_id drop not null;
alter table intelligence_proposals drop constraint if exists intelligence_proposals_capability_check;
alter table intelligence_proposals add constraint intelligence_proposals_capability_check check(capability in ('purchase.delivery','production.due_date'));
alter table intelligence_proposals add column if not exists record_kind text;
alter table intelligence_proposals add column if not exists record_id uuid;
alter table intelligence_proposals add column if not exists record_revision integer;
alter table intelligence_proposals add column if not exists operation_id uuid;
alter table intelligence_proposals add column if not exists payload_hash text;
alter table intelligence_proposals drop constraint if exists intelligence_proposals_target_check;
alter table intelligence_proposals add constraint intelligence_proposals_target_check check(
 (capability='purchase.delivery' and purchase_id is not null)
 or (capability='production.due_date' and record_kind='job' and record_id is not null and record_revision is not null and operation_id is not null and payload_hash is not null)
);
create unique index if not exists intelligence_proposals_operation on intelligence_proposals(operation_id) where operation_id is not null;
alter table intelligence_proposals drop constraint if exists intelligence_proposals_status_check;
alter table intelligence_proposals add constraint intelligence_proposals_status_check check(status in ('ready','awaiting','applied','discarded','declined','stale','expired','failed'));

alter table intelligence_audit alter column purchase_id drop not null;
alter table intelligence_audit add column if not exists capability text not null default 'purchase.delivery';
alter table intelligence_audit add column if not exists record_kind text;
alter table intelligence_audit add column if not exists record_id uuid;

-- The purchase RPC must never execute another capability's proposal.
create or replace function public.intelligence_proposal_command(p_business uuid,p_actor uuid,p_id uuid,p_command text,p_rules text,p_expected jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p intelligence_proposals%rowtype;r purchase_invoice_receipts%rowtype;t intelligence_threads%rowtype;actor_role text;v_result jsonb;
begin
 select * into p from intelligence_proposals where id=p_id and business_id=p_business;
 if not found then raise exception 'proposal_not_found';end if;
 if p.capability<>'purchase.delivery' then raise exception 'unsupported_capability';end if;
 select * into t from intelligence_threads where id=p.thread_id for update;
 select * into p from intelligence_proposals where id=p_id for update;
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','purchase') then raise exception 'permission_revoked';end if;
 if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'location_permission_revoked';end if;
 if actor_role not in ('owner','admin','manager') and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.entity_id and permissions->>'view'='true' and coalesce(permissions->>'purchase_entry','true')<>'false') then raise exception 'location_permission_revoked';end if;
 if p.requester<>p_actor and (actor_role not in ('owner','admin','manager') or p.shared_at is null) then raise exception 'private_proposal';end if;
 if p_command='apply' and (p.after_document is distinct from p_expected or p.rules<>p_rules) then raise exception 'approval_tampered_or_rules_changed';end if;
 if p.status='applied' then return p.result;end if;
 if t.deleted_at is not null or t.archived or p.status not in ('ready','awaiting') then raise exception 'proposal_not_executable';end if;
 if p_command in ('discard','request') then
  if p.requester<>p_actor then raise exception 'requester_required';end if;
  update intelligence_proposals set status=case when p_command='discard' then 'discarded' else 'awaiting' end,shared_at=case when p_command='request' then now() else shared_at end where id=p.id;
  return jsonb_build_object('status',case when p_command='discard' then 'discarded' else 'awaiting' end);
 end if;
 if p_command='decline' then
  if actor_role not in ('owner','admin','manager') or p.status<>'awaiting' then raise exception 'approver_required';end if;
  update intelligence_proposals set status='declined',approver=p_actor where id=p.id;return jsonb_build_object('status','declined');
 end if;
 if p_command<>'apply' or actor_role not in ('owner','admin','manager') then raise exception 'approver_required';end if;
 if p.after_document is distinct from p_expected or p.rules<>p_rules then raise exception 'approval_tampered_or_rules_changed';end if;
 if p.expires_at<now() then update intelligence_proposals set status='expired' where id=p.id;return jsonb_build_object('status','expired');end if;
 select * into r from purchase_invoice_receipts where purchase_id=p.purchase_id and business_id=p_business for update;
 if not found or r.stage<>'received' or r.document is distinct from p.before_document then
  update intelligence_proposals set status='stale' where id=p.id;return jsonb_build_object('status','stale');
 end if;
 if r.document->'h'->>'company_entity_id'<>p.entity_id::text then raise exception 'location_changed';end if;
 if (p.after_document #- '{h,freight}') is distinct from (r.document #- '{h,freight}') then raise exception 'unsupported_change';end if;
 if (p.after_document->'h'->>'freight')::numeric<0 then raise exception 'invalid_delivery';end if;
 update purchase_invoice_receipts set document=p.after_document where purchase_id=p.purchase_id;
 update purchase_entries set subtotal=(p.after_totals->>'taxable')::numeric,tax_total=(p.after_totals->>'tax')::numeric,total=(p.after_totals->>'total')::numeric,
 raw_ocr_payload=jsonb_set(coalesce(raw_ocr_payload,'{}'::jsonb),'{voucher_document}',p.after_document) where id=p.purchase_id;
 v_result:=jsonb_build_object('status','applied','operationId',p.id,'purchaseId',p.purchase_id,'after',p.after_totals,'stage','received','posted',false);
 update intelligence_proposals set status='applied',approver=p_actor,applied_at=now(),result=v_result where id=p.id;
 insert into intelligence_audit(operation_id,business_id,entity_id,purchase_id,requester,approver,before_totals,after_totals,result,capability,record_kind,record_id)
 values(p.id,p.business_id,p.entity_id,p.purchase_id,p.requester,p_actor,p.before_totals,p.after_totals,v_result,'purchase.delivery','purchase',p.purchase_id);
 return v_result;
end $$;
revoke all on function public.intelligence_proposal_command(uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.intelligence_proposal_command(uuid,uuid,uuid,text,text,jsonb) to service_role;

-- Production due-date outcome: after the Production domain commit (its own idempotent
-- transaction keyed by operation_id), record the proposal result and audit exactly once.
create or replace function public.intelligence_record_outcome(p_business uuid,p_actor uuid,p_id uuid,p_status text,p_result jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p intelligence_proposals%rowtype;
begin
 select * into p from intelligence_proposals where id=p_id and business_id=p_business for update;
 if not found then raise exception 'proposal_not_found';end if;
 if p.capability<>'production.due_date' then raise exception 'unsupported_capability';end if;
 if p.requester<>p_actor then raise exception 'requester_required';end if;
 if p.status='applied' then return p.result;end if;
 if p_status not in ('applied','stale','failed','expired') then raise exception 'invalid_outcome';end if;
 if p.status not in ('ready','awaiting') and not (p_status='applied' and p.status in ('stale','failed','expired','discarded')) then return coalesce(p.result,jsonb_build_object('status',p.status));end if;
 update intelligence_proposals set status=p_status,approver=case when p_status='applied' then p_actor else approver end,applied_at=case when p_status='applied' then now() else applied_at end,result=p_result where id=p.id;
 if p_status='applied' then
  insert into intelligence_audit(operation_id,business_id,entity_id,purchase_id,requester,approver,before_totals,after_totals,result,capability,record_kind,record_id)
  values(p.operation_id,p.business_id,p.entity_id,null,p.requester,p_actor,p.before_totals,p.after_totals,p_result,p.capability,p.record_kind,p.record_id)
  on conflict(operation_id) do nothing;
 end if;
 return p_result;
end $$;
revoke all on function public.intelligence_record_outcome(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.intelligence_record_outcome(uuid,uuid,uuid,text,jsonb) to service_role;

-- 2. Deterministic insights: one row per business, branch and condition fingerprint.
create table if not exists public.intelligence_insights(
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references businesses(id),
 entity_id uuid not null references company_entities(id),
 rule text not null,
 rule_version text not null,
 fingerprint text not null check(length(fingerprint) between 1 and 300),
 subject_kind text not null,
 subject_id text not null,
 domains text[] not null,
 severity text not null check(severity in ('info','review','attention')),
 title text not null,
 summary text not null,
 next_step text not null,
 evidence jsonb not null,
 coverage jsonb not null default '[]',
 status text not null default 'open' check(status in ('open','resolved')),
 occurrence integer not null default 1,
 first_detected_at timestamptz not null default now(),
 last_detected_at timestamptz not null default now(),
 resolved_at timestamptz,
 unique(business_id,entity_id,fingerprint)
);
create index if not exists intelligence_insights_open on intelligence_insights(business_id,entity_id,status,severity);
-- Per-user dismiss/snooze, scoped to one occurrence so a resolved-then-returned condition reappears.
create table if not exists public.intelligence_insight_states(
 insight_id uuid not null references intelligence_insights(id) on delete cascade,
 user_id uuid not null references auth.users(id),
 occurrence integer not null,
 state text not null check(state in ('dismissed','snoozed')),
 until timestamptz,
 updated_at timestamptz not null default now(),
 primary key(insight_id,user_id)
);
-- Evaluation bookkeeping: freshness, outcome and a short claim to avoid duplicate evaluation.
create table if not exists public.intelligence_insight_evaluations(
 business_id uuid not null references businesses(id),
 entity_id uuid not null references company_entities(id),
 rule text not null,
 rule_version text not null,
 evaluated_at timestamptz,
 claimed_until timestamptz,
 outcome text not null default 'pending' check(outcome in ('pending','ok','coverage_failed','error')),
 detail text,
 primary key(business_id,entity_id,rule)
);

-- 3. Privacy-safe run telemetry: timings, counts, provider usage. No question/answer text.
alter table intelligence_runs add column if not exists metrics jsonb not null default '{}';

do $$ declare t text;begin
 foreach t in array array['intelligence_insights','intelligence_insight_states','intelligence_insight_evaluations'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select,insert,update,delete on public.%I to service_role',t);
 end loop;
end $$;
notify pgrst,'reload schema';
commit;
