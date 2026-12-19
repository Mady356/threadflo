-- Local-tested readiness migration. Does not enable a worker, fund an epoch, or authorize merchant images.
create table if not exists public.visual_classification_budgets (
 epoch text primary key, provider text not null check(provider='typesafe'),
 limit_micros bigint not null check(limit_micros between 1 and 5000000),
 prepaid_snapshot_micros bigint not null check(prepaid_snapshot_micros>=limit_micros),
 held_micros bigint not null default 0 check(held_micros>=0),
 spent_micros bigint not null default 0 check(spent_micros>=0),
 created_at timestamptz not null default now(),
 check(held_micros+spent_micros<=limit_micros)
);
create table if not exists public.visual_classification_requests (
 business_id uuid not null, entity_id uuid not null,
 profile_id uuid not null references public.clothing_profiles(id),
 request_key text not null check(request_key ~ '^[a-f0-9]{64}$'),
 receipt jsonb not null check(receipt->>'key'=request_key and receipt->>'status' in ('intent','completed','http_error','unknown_dispatch')),
 created_at timestamptz not null default now(),
 primary key(business_id,entity_id,profile_id,request_key)
);
alter table public.visual_classification_requests add column if not exists budget_epoch text references public.visual_classification_budgets(epoch);
alter table public.visual_classification_requests add column if not exists held_micros bigint not null default 0 check(held_micros>=0);
alter table public.visual_classification_requests add column if not exists spent_micros bigint not null default 0 check(spent_micros>=0);
alter table public.visual_classification_requests add column if not exists reconciliation jsonb;
alter table public.visual_classification_budgets enable row level security;
alter table public.visual_classification_requests enable row level security;
revoke all on public.visual_classification_budgets,public.visual_classification_requests from public,anon,authenticated;
-- Backend writes go through scoped transactions, not a read-then-upsert budget check.
revoke all on public.visual_classification_budgets,public.visual_classification_requests from service_role;
grant select,insert on public.visual_classification_budgets to service_role;
grant select on public.visual_classification_requests to service_role;
create or replace function public.reserve_visual_classification(p_epoch text,p_business uuid,p_entity uuid,p_profile uuid,p_receipt jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare b public.visual_classification_budgets; k text:=p_receipt->>'key';
begin
 select * into b from public.visual_classification_budgets where epoch=p_epoch for update;
 if not found then raise exception 'classification_budget_epoch_missing';end if;
 if not exists(select 1 from public.clothing_profiles where id=p_profile and business_id=p_business and entity_id=p_entity) then raise exception 'classification_scope_mismatch';end if;
 if p_receipt->>'status' is distinct from 'intent' or p_receipt->>'modelRequested' is distinct from 'jev-1.14.0' or jsonb_typeof(p_receipt->'request') is distinct from 'object' or k is null or k!~'^[a-f0-9]{64}$' then raise exception 'classification_intent_required';end if;
 if exists(select 1 from public.visual_classification_requests where business_id=p_business and entity_id=p_entity and profile_id=p_profile and request_key=k) then return false;end if;
 if b.spent_micros+b.held_micros+2753>b.limit_micros then raise exception 'aggregate_classification_budget_exhausted';end if;
 insert into public.visual_classification_requests(business_id,entity_id,profile_id,request_key,receipt,budget_epoch,held_micros) values(p_business,p_entity,p_profile,k,p_receipt,p_epoch,2753);
 update public.visual_classification_budgets set held_micros=held_micros+2753 where epoch=p_epoch;
 return true;
end $$;
create or replace function public.save_visual_classification(p_epoch text,p_business uuid,p_entity uuid,p_profile uuid,p_receipt jsonb,p_checkpoint boolean default false) returns void
language plpgsql security definer set search_path='' as $$
declare r public.visual_classification_requests; charge bigint:=0; tokens numeric;
begin
 perform 1 from public.visual_classification_budgets where epoch=p_epoch for update;
 select * into r from public.visual_classification_requests where business_id=p_business and entity_id=p_entity and profile_id=p_profile and request_key=p_receipt->>'key' and budget_epoch=p_epoch for update;
 if not found then raise exception 'classification_reservation_missing';end if;
 if not exists(select 1 from public.clothing_profiles where id=p_profile and business_id=p_business and entity_id=p_entity) then raise exception 'classification_scope_mismatch';end if;
 if p_receipt->>'status' is null or p_receipt->>'status' not in ('intent','completed','http_error','unknown_dispatch') then raise exception 'classification_receipt_status_required';end if;
 if r.receipt=p_receipt then return;end if;
 if r.receipt->>'status'<>'intent' or r.reconciliation is not null or r.receipt->'request' is distinct from p_receipt->'request' or r.receipt->>'modelRequested' is distinct from p_receipt->>'modelRequested' then raise exception 'classification_receipt_immutable';end if;
 if p_checkpoint and p_receipt->>'status'<>'intent' then raise exception 'classification_checkpoint_intent_required';end if;
 if p_receipt->>'status'='completed' then
  tokens=(p_receipt->>'inputTokens')::numeric;
  if tokens is null or tokens<0 or tokens>65536 or trunc(tokens)<>tokens or p_receipt->>'modelReported' is distinct from 'jev-1.14.0' or p_receipt->>'modelRequested'<>'jev-1.14.0' then raise exception 'classification_usage_contract';end if;
  charge=ceil(tokens*.042);
  if charge>r.held_micros then raise exception 'classification_charge_exceeds_reservation';end if;
  update public.visual_classification_budgets set held_micros=held_micros-r.held_micros,spent_micros=spent_micros+charge where epoch=p_epoch;
  update public.visual_classification_requests set receipt=p_receipt,held_micros=0,spent_micros=charge where business_id=p_business and entity_id=p_entity and profile_id=p_profile and request_key=r.request_key;
 else
  -- HTTP failures, crashes and uncertain dispatches retain money until provider reconciliation.
  update public.visual_classification_requests set receipt=p_receipt where business_id=p_business and entity_id=p_entity and profile_id=p_profile and request_key=r.request_key;
 end if;
end $$;
create or replace function public.reconcile_visual_classification(p_epoch text,p_business uuid,p_entity uuid,p_profile uuid,p_key text,p_provider_request_id text,p_charged_micros bigint,p_explanation text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.visual_classification_requests;
begin
 perform 1 from public.visual_classification_budgets where epoch=p_epoch for update;
 select * into r from public.visual_classification_requests where business_id=p_business and entity_id=p_entity and profile_id=p_profile and request_key=p_key and budget_epoch=p_epoch for update;
 if not found or r.reconciliation is not null or r.receipt->>'status' not in ('intent','http_error','unknown_dispatch') or coalesce(length(p_provider_request_id),0)<1 or coalesce(length(p_explanation),0)<12 or p_charged_micros is null or p_charged_micros<0 or p_charged_micros>r.held_micros then raise exception 'reconciliation_evidence_required';end if;
 update public.visual_classification_budgets set held_micros=held_micros-r.held_micros,spent_micros=spent_micros+p_charged_micros where epoch=p_epoch;
 update public.visual_classification_requests set held_micros=0,spent_micros=p_charged_micros,reconciliation=jsonb_build_object('providerRequestId',p_provider_request_id,'chargedMicros',p_charged_micros,'explanation',p_explanation,'at',now()) where business_id=p_business and entity_id=p_entity and profile_id=p_profile and request_key=p_key;
 -- Retain original request, raw response and status. No automatic retry permission is created.
end $$;
revoke all on function public.reserve_visual_classification(text,uuid,uuid,uuid,jsonb),public.save_visual_classification(text,uuid,uuid,uuid,jsonb,boolean),public.reconcile_visual_classification(text,uuid,uuid,uuid,text,text,bigint,text) from public,anon,authenticated;
grant execute on function public.reserve_visual_classification(text,uuid,uuid,uuid,jsonb),public.save_visual_classification(text,uuid,uuid,uuid,jsonb,boolean),public.reconcile_visual_classification(text,uuid,uuid,uuid,text,text,bigint,text) to service_role;
-- Prepared grants are not activated by this migration. Runtime remains public hash allowlist only.
create table if not exists public.visual_processing_grants (
 id uuid primary key default gen_random_uuid(), business_id uuid not null,entity_id uuid not null,profile_id uuid not null references public.clothing_profiles(id),
 provider text not null check(provider='typesafe'),purpose text not null check(purpose='product_visual_classification'),
 source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),approved_by uuid not null,
 approved_at timestamptz not null,expires_at timestamptz not null,revoked_at timestamptz,
 check(expires_at>approved_at)
);
alter table public.visual_processing_grants enable row level security;
revoke all on public.visual_processing_grants from public,anon,authenticated;
grant select,insert,update on public.visual_processing_grants to service_role;
create or replace function public.guard_visual_processing_grant() returns trigger language plpgsql security invoker set search_path='' as $$begin
 if not exists(select 1 from public.clothing_profiles where id=new.profile_id and business_id=new.business_id and entity_id=new.entity_id)then raise exception 'processing_grant_scope_mismatch';end if;return new;end $$;
revoke all on function public.guard_visual_processing_grant() from public,anon,authenticated;
create trigger visual_processing_grant_scope before insert or update on public.visual_processing_grants for each row execute function public.guard_visual_processing_grant();
