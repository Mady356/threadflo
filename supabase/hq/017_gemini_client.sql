-- Apply only to the dedicated HQ project, after 013_chat_recaps.sql.
-- Gemini may connect to HQ as well as Claude and ChatGPT (docs/architecture/hq-chat-connector.md, "Gemini").
-- Google keeps one refresh token for as long as a connection lives, so HQ may move that token's end date.
-- Additive and safe to run again. Until it is applied Gemini cannot connect, and every other chat works as before.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

do $$ begin
  if to_regclass('threadflo_hq.chat_recaps') is null then
    raise exception 'Apply 013_chat_recaps.sql first.';
  end if;
end $$;

alter table threadflo_hq.chat_connections drop constraint if exists chat_connections_client_check;
alter table threadflo_hq.chat_connections add constraint chat_connections_client_check check (client in ('claude', 'claude-code', 'chatgpt', 'gemini'));
alter table threadflo_hq.chat_codes drop constraint if exists chat_codes_client_check;
alter table threadflo_hq.chat_codes add constraint chat_codes_client_check check (client in ('claude', 'claude-code', 'chatgpt', 'gemini'));

grant update (expires_at) on threadflo_hq.chat_tokens to threadflo_hq_writer;

commit;
