-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot.
-- Files (docs/architecture/hq-files.md). Founder's decision, 25 December 2026: HQ stores files. This reverses the rule
-- written at the top of 007 ("Documents are links only, never files"): 007 itself is unchanged, and its document links
-- keep working beside the files.
-- A founder adds a file from Logistics > Documents, or posts it in the founders' Slack channel and tells HQ to store it.
-- This table holds what HQ knows about each file. The file itself is in Supabase file storage, in the private bucket
-- "hq-files": never in this database and never public. HQ still never stores a secret: the title, the note and the file
-- name are screened by the app before anything is written.
-- Additive and safe to run again. It changes nothing from 001-017. Until it is applied HQ says file storage is not set
-- up and keeps nothing; the rest of Logistics works without it.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.files (
  id uuid primary key,
  category text not null check (category in ('supplier-bills', 'sales-documents', 'job-work', 'product-photos', 'stock-reports',
    'merchant-notes', 'company', 'pitch', 'screens', 'other')),
  title text not null check (length(title) between 1 and 120 and title !~ '[\r\n]'),
  note text check (length(note) between 1 and 240 and note !~ '[\r\n]'),
  -- The map item it belongs to ("module:purchase"), when a founder or the Slack message named one.
  component text check (length(component) between 1 and 120 and component !~ '\s'),
  -- The file's name as it was given, for the download. Not the place it is kept.
  name text not null check (length(name) between 1 and 200 and name !~ '[\r\n/\\]'),
  mime text not null check (length(mime) between 3 and 100 and mime ~ '^[a-z0-9.+-]+/[a-z0-9.+-]+$'),
  -- At most 50 MB. The bucket has the same limit.
  bytes bigint not null check (bytes > 0 and bytes <= 52428800),
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  -- Where the bytes are in the bucket: <category>/<year>/<id>-<safe name>. Made by HQ, never by the browser.
  path text not null unique check (length(path) between 1 and 400 and path ~ '^[a-z-]+/[0-9]{4}/[0-9a-f-]{36}-[A-Za-z0-9._-]+$'),
  source text not null check (source in ('hq', 'slack')),
  -- For a file from Slack: Slack's id of it and the message it came with.
  slack_file text check (slack_file ~ '^F[A-Z0-9]{6,20}$'),
  slack_permalink text check (slack_permalink ~ '^https://' and length(slack_permalink) <= 300 and slack_permalink !~ '\s'),
  -- pending: HQ gave out an upload address and has not yet seen the file arrive. Only stored files are listed.
  state text not null default 'pending' check (state in ('pending', 'stored')),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_by uuid,
  deleted_at timestamptz,
  check ((source = 'slack') = (slack_file is not null)),
  check (slack_permalink is null or source = 'slack')
);

-- A Slack file is stored once, however often Slack sends the event again. A deleted one may be stored again.
create unique index if not exists files_slack_file on threadflo_hq.files (slack_file) where slack_file is not null and deleted_at is null;
create index if not exists files_listed on threadflo_hq.files (created_at desc) where deleted_at is null and state = 'stored';

revoke all on threadflo_hq.files from public, anon, authenticated, service_role;
alter table threadflo_hq.files enable row level security;

-- Who added a file, its name, its size and where its bytes are never change. The app cannot delete a row: deleting in
-- HQ removes the bytes from the bucket and hides the row.
grant select, insert, update (category, title, note, component, state, updated_by, updated_at, deleted_by, deleted_at)
  on threadflo_hq.files to threadflo_hq_writer;

drop policy if exists files_all on threadflo_hq.files;
create policy files_all on threadflo_hq.files for all to threadflo_hq_writer using (true) with check (true);

-- The private bucket, on a project that has Supabase file storage. Private means no address of a file works without a
-- short-lived link that HQ signs for a founder. If a bucket with this name already exists it is left as it is: check in
-- Supabase > Storage that it is NOT public.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    execute $sql$insert into storage.buckets (id, name, public, file_size_limit) values ('hq-files', 'hq-files', false, 52428800)
      on conflict (id) do nothing$sql$;
  end if;
end
$$;

commit;
