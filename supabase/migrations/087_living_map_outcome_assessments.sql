begin;
-- Living Map, phase 1: evidence-graded outcome assessments of recommendations.
-- Derived measurement only. Business records (purchases, production jobs, intelligence_audit)
-- stay the source of truth and are referenced by id, never copied.
-- Engagement events reuse ops_events (072/073). Retention of ops_events is unchanged.
-- Rows are immutable: a later assessment of the same subject is a new row.
-- Retention: kept while the business exists, removed with it by cascade. Rows hold
-- enums, ids, version strings and fixed limitation sentences, never customer text.

create table if not exists public.living_map_outcome_assessments (
  id uuid primary key default gen_random_uuid(),
  contract_version integer not null check (contract_version >= 1),
  method_version text not null check (char_length(method_version) between 1 and 40),
  business_id uuid not null references public.businesses(id) on delete cascade,
  node_id text not null check (node_id ~ '^(module|workflow|step|entity|model|capability|integration|infra):[a-z0-9][a-z0-9._-]{1,60}$'),
  subject_kind text not null check (subject_kind in ('insight', 'proposal')),
  -- Polymorphic reference to intelligence_insights.id or intelligence_proposals.id. No foreign key,
  -- so an assessment survives the subject's own lifecycle (an insight retiring, a thread deleted).
  subject_id uuid not null,
  subject_occurrence integer not null default 0 check (subject_occurrence >= 0),
  subject_version text not null check (char_length(subject_version) between 1 and 80),
  operation_id uuid,
  decision text check (decision is null or decision in ('accepted', 'modified', 'rejected', 'deferred')),
  execution_evidence text not null check (execution_evidence in ('unavailable', 'insufficient', 'user_reported', 'system_observed', 'transaction_verified')),
  outcome text not null check (outcome in ('not_evaluated', 'pending', 'condition_resolved', 'condition_persisting', 'executed', 'not_executed', 'execution_failed', 'lapsed')),
  outcome_evidence text not null check (outcome_evidence in ('unavailable', 'insufficient', 'user_reported', 'system_observed', 'transaction_verified')),
  -- No holdout exists, so v1 cannot store a causal claim.
  causal_status text not null default 'not_assessed' check (causal_status in ('not_assessed', 'observed_change_only')),
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 10),
  limitations text[] not null default '{}' check (cardinality(limitations) <= 8),
  assessment_hash text not null check (assessment_hash ~ '^[0-9a-f]{64}$'),
  assessed_at timestamptz not null default now(),
  constraint living_map_executed_is_verified check (
    outcome <> 'executed' or (execution_evidence = 'transaction_verified' and operation_id is not null)
  ),
  unique (subject_kind, subject_id, subject_occurrence, method_version, assessment_hash)
);

create index if not exists living_map_assessments_node_time
  on public.living_map_outcome_assessments (node_id, assessed_at desc);
create index if not exists living_map_assessments_business_time
  on public.living_map_outcome_assessments (business_id, assessed_at desc);
create index if not exists living_map_assessments_subject
  on public.living_map_outcome_assessments (subject_kind, subject_id, assessed_at desc);

alter table public.living_map_outcome_assessments enable row level security;
revoke all on public.living_map_outcome_assessments from public, anon, authenticated;
-- Insert and read through the service role, behind the operator check. No update or delete grant.
grant select, insert on public.living_map_outcome_assessments to service_role;

create or replace function public.living_map_assessment_immutable() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'Outcome assessments are immutable';
end $$;
revoke all on function public.living_map_assessment_immutable() from public, anon, authenticated;
drop trigger if exists living_map_assessment_immutable on public.living_map_outcome_assessments;
-- Update only: deletion stays possible through the businesses cascade.
create trigger living_map_assessment_immutable before update on public.living_map_outcome_assessments
  for each row execute function public.living_map_assessment_immutable();

notify pgrst, 'reload schema';
commit;
