begin;

-- Review first: an owner can hold automatic Tally entries until they have
-- checked them. Existing connections stay 'live', so nothing changes for them.
-- In 'review', the pumps only take outbox rows created before released_through.
alter table public.bridge_automation
  add column mode text not null default 'live' check (mode in ('live', 'review')),
  add column released_through timestamptz,
  add column released_by uuid references auth.users(id);

commit;
