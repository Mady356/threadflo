-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot, after 011.
-- Two things (docs/architecture/hq-chat-connector.md): ChatGPT may connect as well as Claude, and a chat can save a recap
-- of itself, so another chat, in either app, can find and read it. A recap is what the chat wrote, never the chat itself.
-- Additive and safe to run again. Until it is applied, Claude chats work as before and ChatGPT cannot connect.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

do $$ begin
  if to_regclass('threadflo_hq.chat_connections') is null or to_regclass('threadflo_hq.chat_codes') is null then
    raise exception 'Apply 011_chat_connector.sql first.';
  end if;
end $$;

alter table threadflo_hq.chat_connections drop constraint if exists chat_connections_client_check;
alter table threadflo_hq.chat_connections add constraint chat_connections_client_check check (client in ('claude', 'claude-code', 'chatgpt'));
alter table threadflo_hq.chat_codes drop constraint if exists chat_codes_client_check;
alter table threadflo_hq.chat_codes add constraint chat_codes_client_check check (client in ('claude', 'claude-code', 'chatgpt'));

create table if not exists threadflo_hq.chat_recaps (
  id uuid primary key,
  connection uuid not null references threadflo_hq.chat_connections(id),
  author uuid not null,
  author_label text check (author_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  -- The chat's own key. Saving again with it replaces that chat's recap.
  key text not null check (key ~ '^[A-Za-z0-9_-]{8,100}$'),
  title text not null check (length(title) between 1 and 120 and title !~ '[\r\n]'),
  recap text not null check (length(recap) between 1 and 4000),
  -- Only its author's chats can read it, unless the author asked to share it with the other founder.
  shared boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  unique (author, key)
);
create index if not exists chat_recaps_recent on threadflo_hq.chat_recaps (updated_at) where deleted_at is null;

revoke all on threadflo_hq.chat_recaps from public, anon, authenticated, service_role;
alter table threadflo_hq.chat_recaps enable row level security;
-- Who saved it never changes, and the app cannot delete a row. Deleting in HQ empties the text and hides it.
grant select, insert, update (connection, title, recap, shared, updated_at, deleted_at) on threadflo_hq.chat_recaps to threadflo_hq_writer;
drop policy if exists chat_recaps_all on threadflo_hq.chat_recaps;
create policy chat_recaps_all on threadflo_hq.chat_recaps for all to threadflo_hq_writer using (true) with check (true);

commit;
