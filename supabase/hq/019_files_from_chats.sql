-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot.
-- Files from chats (docs/architecture/hq-files.md, "From a chat"). Founder's decision, 25 December 2026: a founder's
-- connected chat may put a file into HQ's file storage, for example one that is in Google Drive today. The chat tells HQ
-- about the file, HQ answers with a signed upload address, and the chat sends the bytes there itself: they never pass
-- through HQ. HQ still never stores a secret.
-- Needs 018, which is unchanged. This adds one column and one more allowed source to its table:
--   chat_key  the chat's own id for the file, so a call made twice adds one row;
--   source    may now also be 'chat'.
-- Additive and safe to run again, also on a table that already holds files: every existing row has source 'hq' or
-- 'slack' and no chat_key, which the new checks allow. The check from 018 that a Slack file, and only a Slack file,
-- has Slack's id is untouched. Until this is applied a chat is told that storing files from chats is not set up, and
-- the page and Slack work exactly as before.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

alter table threadflo_hq.files add column if not exists chat_key text;

-- Each constraint is dropped and added again by name, so a second run changes nothing.
alter table threadflo_hq.files drop constraint if exists files_source_check;
alter table threadflo_hq.files add constraint files_source_check check (source in ('hq', 'slack', 'chat'));

alter table threadflo_hq.files drop constraint if exists files_chat_key_check;
alter table threadflo_hq.files add constraint files_chat_key_check check (chat_key ~ '^[A-Za-z0-9_-]{8,100}$');

-- A file from a chat, and only such a file, has the chat's key.
alter table threadflo_hq.files drop constraint if exists files_chat_source_check;
alter table threadflo_hq.files add constraint files_chat_source_check check ((source = 'chat') = (chat_key is not null));

-- One row for one key of one founder, however often the chat calls again. A key is never used a second time, also
-- after the file was deleted.
create unique index if not exists files_chat_key on threadflo_hq.files (created_by, chat_key) where chat_key is not null;

-- Grants are as 018 left them, said again so this file stands on its own: nothing for the public roles, and the app
-- can read, add, and change only the editable columns. It cannot change a row's key or source, and cannot delete.
revoke all on threadflo_hq.files from public, anon, authenticated, service_role;
grant select, insert, update (category, title, note, component, state, updated_by, updated_at, deleted_by, deleted_at)
  on threadflo_hq.files to threadflo_hq_writer;

commit;
