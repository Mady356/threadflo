-- Owner decision memory foundation
-- Tracks Satvaseekr recommendation vs owner choice vs later outcome.

create table if not exists owner_decisions (
  id text primary key,
  business_id text not null,
  insight_id text,
  recommendation_type text not null,
  recommendation_payload jsonb,
  owner_response text not null check (owner_response in ('accepted', 'modified', 'rejected', 'deferred')),
  owner_reason text,
  final_action text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  outcome_tracking_status text not null default 'pending'
    check (outcome_tracking_status in ('pending', 'tracking', 'completed', 'none'))
);

create index if not exists owner_decisions_business_idx on owner_decisions (business_id, created_at desc);
create index if not exists owner_decisions_insight_idx on owner_decisions (insight_id);

comment on table owner_decisions is 'Owner Workspace decision memory: recommendation, owner response, and outcome tracking status.';
