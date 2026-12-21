-- Communication pilot: read-only WhatsApp reading for named founders' own numbers.
-- Separate from the dormant comms_* tables (055), which are shaped for Production outbound.
-- Stores provider-normalised events after the account's chat policy has been applied, so a chat
-- the policy excludes is never written. Service role only: no client role can read these tables.
-- Not applied anywhere yet. Applying it to production needs a founder decision.

create table public.comms_pilot_accounts (
  id uuid primary key default gen_random_uuid(),
  label text not null check (length(label) between 1 and 120),
  provider_kind text not null check (provider_kind in ('meta_cloud_api', 'periskope')),
  -- Meta: the phone_number_id webhooks are addressed to. Periskope: the connected number's digits.
  routing_key text not null check (routing_key ~ '^[0-9]{6,20}$'),
  owner_user_id uuid not null,
  -- Signed-in users who may see this account on /internal/communication-pilot. Must include the owner.
  viewer_user_ids jsonb not null default '[]'::jsonb,
  chat_policy jsonb not null,
  consent jsonb not null,
  retention_days integer not null default 365 check (retention_days between 1 and 730),
  state text not null default 'active' check (state in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (provider_kind, routing_key),
  constraint comms_pilot_accounts_viewers check (jsonb_typeof(viewer_user_ids) = 'array' and viewer_user_ids ? owner_user_id::text),
  constraint comms_pilot_accounts_policy check (
    chat_policy->>'mode' in ('allowlist', 'denylist')
    and jsonb_typeof(chat_policy->'numbers') = 'array'
    and jsonb_typeof(chat_policy->'groups') = 'array'
  ),
  constraint comms_pilot_accounts_consent check (consent ? 'grantedBy' and consent ? 'grantedAt' and consent ? 'scope'),
  constraint comms_pilot_accounts_revoked check ((state = 'revoked') = (revoked_at is not null))
);

create table public.comms_pilot_events (
  seq bigserial primary key,
  account_id uuid not null references public.comms_pilot_accounts(id) on delete cascade,
  provider_kind text not null check (provider_kind in ('meta_cloud_api', 'periskope')),
  provider_event_key text not null check (length(provider_event_key) between 1 and 400),
  provider_message_id text,
  -- The chat a message belongs to (provider chat id), so one chat can be forgotten on request.
  conversation_key text,
  event_type text not null,
  event jsonb not null,
  via text not null check (via in ('webhook', 'history')),
  occurred_at timestamptz,
  received_at timestamptz not null default now(),
  unique (account_id, provider_kind, provider_event_key)
);
create index comms_pilot_events_message on public.comms_pilot_events (account_id, provider_message_id) where provider_message_id is not null;
create index comms_pilot_events_conversation on public.comms_pilot_events (account_id, conversation_key) where conversation_key is not null;
create index comms_pilot_events_occurred on public.comms_pilot_events (account_id, occurred_at) where event_type = 'message';

-- Counts only: what each delivery did. No message content, numbers or chat ids.
create table public.comms_pilot_ingest_log (
  id bigserial primary key,
  account_id uuid references public.comms_pilot_accounts(id) on delete cascade,
  provider_kind text not null,
  via text not null check (via in ('webhook', 'history')),
  kept integer not null default 0,
  duplicate integer not null default 0,
  skipped_chat integer not null default 0,
  skipped_group integer not null default 0,
  skipped_unknown integer not null default 0,
  rejected integer not null default 0,
  detail text check (length(detail) <= 300),
  received_at timestamptz not null default now()
);
create index comms_pilot_ingest_log_account on public.comms_pilot_ingest_log (account_id, received_at desc);

-- Remove a whole chat (e.g. a number added to the denylist later). Returns events deleted.
create function public.comms_pilot_forget_chat(p_account uuid, p_conversation_key text) returns integer
language plpgsql set search_path = '' as $$
declare n integer;
begin
  with ids as (
    select provider_message_id from public.comms_pilot_events
    where account_id = p_account and conversation_key = p_conversation_key and provider_message_id is not null
  ), gone as (
    delete from public.comms_pilot_events e
    where e.account_id = p_account
      and (e.conversation_key = p_conversation_key or e.provider_message_id in (select provider_message_id from ids))
    returning 1
  ) select count(*) into n from gone;
  return n;
end $$;

-- Retention: delete messages older than each account's retention, with their edits, statuses and reactions.
create function public.comms_pilot_purge_expired(p_now timestamptz) returns table (account_id uuid, deleted integer)
language plpgsql set search_path = '' as $$
begin
  return query
  with old as (
    select e.account_id, e.provider_message_id
    from public.comms_pilot_events e
    join public.comms_pilot_accounts a on a.id = e.account_id
    where e.event_type = 'message' and e.occurred_at < p_now - make_interval(days => a.retention_days)
  ), gone as (
    delete from public.comms_pilot_events e
    using old
    where e.account_id = old.account_id and e.provider_message_id = old.provider_message_id
    returning e.account_id
  ) select g.account_id, count(*)::integer from gone g group by g.account_id;
end $$;

-- Delete an account and everything stored for it. Returns events deleted. Revoking (state = 'revoked')
-- only stops new events; this is the separate, final step.
create function public.comms_pilot_delete_account(p_account uuid) returns integer
language plpgsql set search_path = '' as $$
declare n integer;
begin
  select count(*) into n from public.comms_pilot_events where account_id = p_account;
  delete from public.comms_pilot_accounts where id = p_account;
  return n;
end $$;

alter table public.comms_pilot_accounts enable row level security;
alter table public.comms_pilot_events enable row level security;
alter table public.comms_pilot_ingest_log enable row level security;
revoke all on public.comms_pilot_accounts, public.comms_pilot_events, public.comms_pilot_ingest_log from public, anon, authenticated;
grant select, insert, update, delete on public.comms_pilot_accounts, public.comms_pilot_events, public.comms_pilot_ingest_log to service_role;
grant usage, select on sequence public.comms_pilot_events_seq_seq, public.comms_pilot_ingest_log_id_seq to service_role;
revoke all on function public.comms_pilot_forget_chat(uuid, text) from public, anon, authenticated;
revoke all on function public.comms_pilot_purge_expired(timestamptz) from public, anon, authenticated;
revoke all on function public.comms_pilot_delete_account(uuid) from public, anon, authenticated;
grant execute on function public.comms_pilot_forget_chat(uuid, text) to service_role;
grant execute on function public.comms_pilot_purge_expired(timestamptz) to service_role;
grant execute on function public.comms_pilot_delete_account(uuid) to service_role;
