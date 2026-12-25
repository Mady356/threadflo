-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot.
-- WhatsApp outreach (docs/communications/pilot/README.md): a founder's own number, read-only, through Periskope
-- (linked device) or Meta's Cloud API (coexistence). Each account stores only the chats its policy allows: the app
-- drops every other chat before anything is written. HQ shows who needs a reply or a follow-up on Today; no message
-- text goes to any model.
-- Founder ids are HQ's own (auth.users of this project). Provider keys stay in HQ's Vercel settings, never here.
-- Additive and safe to run again. It changes nothing from 001–008. Until it is applied the WhatsApp page says
-- "Not set up yet", the webhooks answer 503, and Today shows no WhatsApp rows.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.whatsapp_accounts (
  id uuid primary key default gen_random_uuid(),
  label text not null check (length(label) between 1 and 120 and label !~ '[\r\n]'),
  provider_kind text not null check (provider_kind in ('meta_cloud_api', 'periskope')),
  -- Meta: the phone_number_id webhooks are addressed to. Periskope: the connected number's digits.
  routing_key text not null check (routing_key ~ '^[0-9]{6,20}$'),
  -- The founder whose number it is. Only they choose which chats are read.
  owner_user_id uuid not null,
  -- Founders who may see this account's chats and its rows on Today. Always includes the owner.
  viewer_user_ids jsonb not null default '[]'::jsonb,
  -- { mode: allowlist | denylist, numbers: [digits], groups: [chat ids], names: { digits: "Anita" } }
  chat_policy jsonb not null,
  consent jsonb not null,
  retention_days integer not null default 365 check (retention_days between 1 and 730),
  state text not null default 'active' check (state in ('active', 'revoked')),
  created_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  unique (provider_kind, routing_key),
  constraint whatsapp_accounts_viewers check (jsonb_typeof(viewer_user_ids) = 'array' and viewer_user_ids ? owner_user_id::text),
  constraint whatsapp_accounts_policy check (
    chat_policy->>'mode' in ('allowlist', 'denylist')
    and jsonb_typeof(chat_policy->'numbers') = 'array'
    and jsonb_typeof(chat_policy->'groups') = 'array'
  ),
  constraint whatsapp_accounts_consent check (consent ? 'grantedBy' and consent ? 'grantedAt' and consent ? 'scope'),
  constraint whatsapp_accounts_revoked check ((state = 'revoked') = (revoked_at is not null))
);

create table if not exists threadflo_hq.whatsapp_events (
  seq bigserial primary key,
  account_id uuid not null references threadflo_hq.whatsapp_accounts(id) on delete cascade,
  provider_kind text not null check (provider_kind in ('meta_cloud_api', 'periskope')),
  provider_event_key text not null check (length(provider_event_key) between 1 and 400),
  provider_message_id text,
  -- The chat a message belongs to (provider chat id), so one chat can be forgotten on request.
  conversation_key text,
  event_type text not null,
  event jsonb not null,
  via text not null check (via in ('webhook', 'history')),
  occurred_at timestamptz,
  received_at timestamptz not null default clock_timestamp(),
  unique (account_id, provider_kind, provider_event_key)
);
create index if not exists whatsapp_events_message on threadflo_hq.whatsapp_events (account_id, provider_message_id) where provider_message_id is not null;
create index if not exists whatsapp_events_conversation on threadflo_hq.whatsapp_events (account_id, conversation_key) where conversation_key is not null;
create index if not exists whatsapp_events_occurred on threadflo_hq.whatsapp_events (account_id, occurred_at) where event_type = 'message';

-- Counts only: what each delivery did. No message content, numbers or chat ids.
create table if not exists threadflo_hq.whatsapp_ingest_log (
  id bigserial primary key,
  account_id uuid references threadflo_hq.whatsapp_accounts(id) on delete cascade,
  provider_kind text not null,
  via text not null check (via in ('webhook', 'history')),
  kept integer not null default 0,
  duplicate integer not null default 0,
  skipped_chat integer not null default 0,
  skipped_group integer not null default 0,
  skipped_unknown integer not null default 0,
  rejected integer not null default 0,
  detail text check (length(detail) <= 300),
  received_at timestamptz not null default clock_timestamp()
);
create index if not exists whatsapp_ingest_log_account on threadflo_hq.whatsapp_ingest_log (account_id, received_at desc);

-- Remove a whole chat (a contact no longer tracked). Returns events deleted.
create or replace function threadflo_hq.whatsapp_forget_chat(p_account uuid, p_conversation_key text) returns integer
language plpgsql set search_path = '' as $$
declare n integer;
begin
  with ids as (
    select provider_message_id from threadflo_hq.whatsapp_events
    where account_id = p_account and conversation_key = p_conversation_key and provider_message_id is not null
  ), gone as (
    delete from threadflo_hq.whatsapp_events e
    where e.account_id = p_account
      and (e.conversation_key = p_conversation_key or e.provider_message_id in (select provider_message_id from ids))
    returning 1
  ) select count(*) into n from gone;
  return n;
end $$;

-- Retention: delete messages older than each account's retention, with their edits, statuses and reactions.
create or replace function threadflo_hq.whatsapp_purge_expired(p_now timestamptz) returns table (account_id uuid, deleted integer)
language plpgsql set search_path = '' as $$
begin
  return query
  with old as (
    select e.account_id, e.provider_message_id
    from threadflo_hq.whatsapp_events e
    join threadflo_hq.whatsapp_accounts a on a.id = e.account_id
    where e.event_type = 'message' and e.occurred_at < p_now - make_interval(days => a.retention_days)
  ), gone as (
    delete from threadflo_hq.whatsapp_events e
    using old
    where e.account_id = old.account_id and e.provider_message_id = old.provider_message_id
    returning e.account_id
  ) select g.account_id, count(*)::integer from gone g group by g.account_id;
end $$;

-- Delete an account and everything stored for it. Returns events deleted. Revoking only stops new events.
create or replace function threadflo_hq.whatsapp_delete_account(p_account uuid) returns integer
language plpgsql set search_path = '' as $$
declare n integer;
begin
  select count(*) into n from threadflo_hq.whatsapp_events where account_id = p_account;
  delete from threadflo_hq.whatsapp_accounts where id = p_account;
  return n;
end $$;

revoke all on threadflo_hq.whatsapp_accounts, threadflo_hq.whatsapp_events, threadflo_hq.whatsapp_ingest_log
  from public, anon, authenticated, service_role;
revoke all on function threadflo_hq.whatsapp_forget_chat(uuid, text), threadflo_hq.whatsapp_purge_expired(timestamptz),
  threadflo_hq.whatsapp_delete_account(uuid) from public, anon, authenticated, service_role;
alter table threadflo_hq.whatsapp_accounts enable row level security;
alter table threadflo_hq.whatsapp_events enable row level security;
alter table threadflo_hq.whatsapp_ingest_log enable row level security;

-- The app reads accounts and changes only their policy and state; who owns an account and its number never change there.
grant select, update (chat_policy, state, revoked_at) on threadflo_hq.whatsapp_accounts to threadflo_hq_writer;
grant select, insert, delete on threadflo_hq.whatsapp_events to threadflo_hq_writer;
grant select, insert on threadflo_hq.whatsapp_ingest_log to threadflo_hq_writer;
grant usage, select on sequence threadflo_hq.whatsapp_events_seq_seq, threadflo_hq.whatsapp_ingest_log_id_seq to threadflo_hq_writer;
grant execute on function threadflo_hq.whatsapp_forget_chat(uuid, text) to threadflo_hq_writer;

drop policy if exists whatsapp_accounts_all on threadflo_hq.whatsapp_accounts;
create policy whatsapp_accounts_all on threadflo_hq.whatsapp_accounts for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists whatsapp_events_all on threadflo_hq.whatsapp_events;
create policy whatsapp_events_all on threadflo_hq.whatsapp_events for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists whatsapp_ingest_log_all on threadflo_hq.whatsapp_ingest_log;
create policy whatsapp_ingest_log_all on threadflo_hq.whatsapp_ingest_log for all to threadflo_hq_writer using (true) with check (true);

commit;
