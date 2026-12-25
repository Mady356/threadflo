-- Apply only to the dedicated HQ project, after 009_whatsapp.sql.
-- HQ's own WhatsApp connector (hq-whatsapp-mac): a program on a founder's Mac, linked to their own number, that sends HQ
-- only the chats they track. It signs in with a key for that one account; HQ keeps only the key's SHA-256.
-- Additive and safe to run again. Until it is applied, a linked-device account cannot be created and the connector's
-- calls answer 503. Take a manual backup first (Supabase Free has no scheduled backups).
begin;

alter table threadflo_hq.whatsapp_accounts drop constraint if exists whatsapp_accounts_provider_kind_check;
alter table threadflo_hq.whatsapp_accounts add constraint whatsapp_accounts_provider_kind_check
  check (provider_kind in ('meta_cloud_api', 'periskope', 'linked_device'));
alter table threadflo_hq.whatsapp_events drop constraint if exists whatsapp_events_provider_kind_check;
alter table threadflo_hq.whatsapp_events add constraint whatsapp_events_provider_kind_check
  check (provider_kind in ('meta_cloud_api', 'periskope', 'linked_device'));

-- A personal number may only ever use an allowlist, with no groups: the Mac drops everything else before it leaves.
alter table threadflo_hq.whatsapp_accounts drop constraint if exists whatsapp_accounts_linked_allowlist;
alter table threadflo_hq.whatsapp_accounts add constraint whatsapp_accounts_linked_allowlist
  check (provider_kind <> 'linked_device' or (chat_policy->>'mode' = 'allowlist' and chat_policy->'groups' = '[]'::jsonb));

alter table threadflo_hq.whatsapp_accounts
  add column if not exists connector_key_hash text unique check (connector_key_hash ~ '^[0-9a-f]{64}$'),
  -- What the Mac last said about its WhatsApp connection, when, and when it was last connected.
  add column if not exists connector_state text
    check (connector_state in ('connecting', 'connected', 'logged_out', 'restricted', 'replaced', 'outdated', 'wrong_number')),
  add column if not exists connector_seen_at timestamptz,
  add column if not exists connector_connected_at timestamptz;

grant update (connector_key_hash, connector_state, connector_seen_at, connector_connected_at)
  on threadflo_hq.whatsapp_accounts to threadflo_hq_writer;

commit;
