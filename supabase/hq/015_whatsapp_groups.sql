-- Apply only to the dedicated HQ project, after 010_whatsapp_connector.sql.
-- WhatsApp groups on a founder's own number (docs/communications/pilot/README.md). A linked account may now read groups
-- its owner picked one by one on their Mac: at most 30, each named by its id. Still an allowlist, never "all groups".
-- Members' numbers never reach HQ: a member is a name and a code. Additive and safe to run again. Until it is applied,
-- people can be chosen on the Mac but groups are refused, and the page there says so.
begin;

alter table threadflo_hq.whatsapp_accounts drop constraint if exists whatsapp_accounts_linked_allowlist;
alter table threadflo_hq.whatsapp_accounts add constraint whatsapp_accounts_linked_allowlist
  check (provider_kind <> 'linked_device' or (
    chat_policy->>'mode' = 'allowlist'
    and jsonb_array_length(chat_policy->'groups') <= 30
    and not jsonb_path_exists(chat_policy, '$.groups[*] ? (@.type() != "string" || !(@ like_regex "^[0-9-]{5,40}@g[.]us$"))')
  ));

commit;
