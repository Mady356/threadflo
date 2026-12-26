-- Instagram for a shop (docs/integrations/instagram.md): the account an owner connected, the buyers who wrote to it, and the
-- posts a person approved. Meta sends messages to Threadflo; Threadflo posts only what a person pressed Post on.
-- Only the app's server reads or writes these tables. Off for everyone unless THREADFLO_INSTAGRAM names the business.
-- Additive: nothing existing is touched.
begin;

create table public.instagram_accounts (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  -- Instagram's own number for the account. Empty until the owner has chosen one of the accounts they shared.
  -- One Instagram account belongs to one business.
  account_id text unique check (account_id ~ '^[0-9]{5,25}$'),
  username text check (char_length(username) <= 60),
  -- Meta's token for this business, encrypted with INSTAGRAM_TOKEN_ENCRYPTION_KEY. It never reaches a browser.
  token_ciphertext text not null check (char_length(token_ciphertext) between 20 and 4000),
  token_expires_at timestamptz,
  scopes text[] not null default '{}' check (cardinality(scopes) <= 30),
  client_business_id text check (char_length(client_business_id) <= 40),
  -- The accounts the owner shared at sign-in, until one is chosen.
  choices jsonb not null default '[]' check (jsonb_typeof(choices) = 'array' and pg_column_size(choices) < 8000),
  listening boolean not null default false,   -- Meta confirmed it will send this account's messages
  paused_at timestamptz,                      -- the owner stopped reading: messages that arrive are not kept
  history_at timestamptz,                     -- when earlier chats were last read
  last_error text check (char_length(last_error) <= 300),
  connected_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A person who wrote to the shop. Instagram gives a number that means this person for this account only.
create table public.instagram_buyers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.instagram_accounts(business_id) on delete cascade,
  igsid text not null check (igsid ~ '^[0-9]{5,25}$'),
  username text check (char_length(username) <= 60),
  name text check (char_length(name) <= 120),
  named_at timestamptz,        -- when Instagram was last asked who this is
  asked_at timestamptz,        -- their newest message that still stands
  answered_at timestamptz,     -- the shop's newest message
  done_at timestamptz,         -- a person said this one needs no answer
  last_mid text check (char_length(last_mid) <= 400),
  last_kind text,
  last_text text check (char_length(last_text) <= 300),
  about jsonb check (about is null or (jsonb_typeof(about) = 'object' and pg_column_size(about) < 6000)),
  unique (business_id, igsid)
);
create index instagram_buyers_waiting on public.instagram_buyers(business_id, asked_at);

-- What was said. Photos, videos and voice notes are named by kind only: the files stay with Instagram.
create table public.instagram_messages (
  business_id uuid not null references public.instagram_accounts(business_id) on delete cascade,
  mid text not null check (char_length(mid) between 1 and 400),
  buyer_id uuid not null references public.instagram_buyers(id) on delete cascade,
  own boolean not null,        -- the shop wrote it
  kind text not null check (kind in ('text','photo','video','voice','file','share','story_reply','story_mention','reel','once','other','deleted')),
  body text check (char_length(body) <= 2000),
  about jsonb check (about is null or (jsonb_typeof(about) = 'object' and pg_column_size(about) < 6000)),
  sent_at timestamptz not null,
  deleted_at timestamptz,      -- the person took it back: the words are gone, the row stays so it cannot come back
  primary key (business_id, mid)
);
create index instagram_messages_thread on public.instagram_messages(buyer_id, sent_at desc);
-- Messages are deleted 30 days after they were sent.
create index instagram_messages_old on public.instagram_messages(sent_at);

create table public.instagram_posts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.instagram_accounts(business_id) on delete cascade,
  kind text check (kind in ('post','story','reel','slideshow')),
  caption text not null default '' check (char_length(caption) <= 2200),
  -- What the person chose, in private storage: {path, wide, tall} for each photo in order, or one video {path, type, size, ready}.
  photos jsonb not null default '[]' check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 10),
  video jsonb check (video is null or jsonb_typeof(video) = 'object'),
  -- draft: being put together.  queued: a person pressed Post.  preparing, publishing: one request is working on it.
  -- made: Instagram holds it, not yet up.  held: ready, and waits for a person.  unsure: Instagram did not say whether it went up.
  step text not null default 'draft' check (step in ('draft','queued','preparing','made','publishing','held','posted','failed','unsure')),
  pressed_at timestamptz,      -- when a person pressed Post: a post is never put up long after that
  claimed_at timestamptz,
  tries integer not null default 0 check (tries between 0 and 100),
  containers jsonb not null default '{}' check (jsonb_typeof(containers) = 'object' and pg_column_size(containers) < 4000),
  files text[] not null default '{}' check (cardinality(files) <= 30),  -- made for Instagram to fetch, removed once it is up
  media_id text check (media_id ~ '^[0-9]{5,25}$'),
  link text check (char_length(link) <= 300),
  error text check (char_length(error) <= 300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  posted_at timestamptz
);
create index instagram_posts_recent on public.instagram_posts(business_id, created_at desc);

do $$ declare t text; begin
  foreach t in array array['instagram_accounts','instagram_buyers','instagram_messages','instagram_posts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

-- One message, kept once. Meta may send the same message again, or an older one after a newer one: the buyer's row follows
-- the newest and never goes backwards. Returns whether the message was new.
create function public.instagram_received(p_business uuid, p_igsid text, p_mid text, p_own boolean, p_kind text, p_body text, p_about jsonb, p_at timestamptz) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare v_buyer uuid; v_new integer;
begin
  insert into public.instagram_buyers(business_id, igsid) values (p_business, p_igsid)
    on conflict (business_id, igsid) do update set igsid = excluded.igsid returning id into v_buyer;
  insert into public.instagram_messages(business_id, mid, buyer_id, own, kind, body, about, sent_at)
    values (p_business, p_mid, v_buyer, p_own, p_kind, nullif(p_body, ''), p_about, p_at) on conflict (business_id, mid) do nothing;
  get diagnostics v_new = row_count;
  if v_new = 0 then return false; end if;
  if p_own then
    update public.instagram_buyers set answered_at = p_at where id = v_buyer and (answered_at is null or answered_at < p_at);
  else
    update public.instagram_buyers set asked_at = p_at, last_mid = p_mid, last_kind = p_kind, last_text = left(coalesce(p_body, ''), 300), about = p_about
      where id = v_buyer and (asked_at is null or asked_at <= p_at);
  end if;
  return true;
end $$;

-- A message a person took back. Its words go and the row stays, so the same message arriving late cannot bring them back.
-- The buyer's row is then worked out again from what still stands: the newest message of theirs, and of the shop's.
create function public.instagram_unsent(p_business uuid, p_igsid text, p_mid text, p_at timestamptz) returns void
language plpgsql security invoker set search_path = '' as $$
declare v_buyer uuid; v_last record;
begin
  insert into public.instagram_buyers(business_id, igsid) values (p_business, p_igsid)
    on conflict (business_id, igsid) do update set igsid = excluded.igsid returning id into v_buyer;
  insert into public.instagram_messages(business_id, mid, buyer_id, own, kind, sent_at, deleted_at) values (p_business, p_mid, v_buyer, false, 'deleted', p_at, now())
    on conflict (business_id, mid) do update set kind = 'deleted', body = null, about = null, deleted_at = coalesce(public.instagram_messages.deleted_at, now());
  select mid, kind, body, about, sent_at into v_last from public.instagram_messages
    where buyer_id = v_buyer and not own and deleted_at is null order by sent_at desc limit 1;
  update public.instagram_buyers set asked_at = v_last.sent_at, last_mid = v_last.mid, last_kind = v_last.kind, last_text = left(coalesce(v_last.body, ''), 300), about = v_last.about,
    answered_at = (select max(sent_at) from public.instagram_messages where buyer_id = v_buyer and own and deleted_at is null) where id = v_buyer;
end $$;

revoke all on function public.instagram_received(uuid, text, text, boolean, text, text, jsonb, timestamptz), public.instagram_unsent(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.instagram_received(uuid, text, text, boolean, text, text, jsonb, timestamptz), public.instagram_unsent(uuid, text, text, timestamptz) to service_role;

-- Photos and videos on their way to Instagram. Private: Instagram is given a link that works for one hour.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('threadflo-instagram-private', 'threadflo-instagram-private', false, 104857600, array['image/jpeg', 'video/mp4', 'video/quicktime']) on conflict (id) do nothing;
do $$ begin if exists (select 1 from storage.buckets where id = 'threadflo-instagram-private' and public) then raise exception 'The Instagram bucket must be private'; end if; end $$;
create policy instagram_media_api_only on storage.objects as restrictive for all to authenticated, anon using (bucket_id <> 'threadflo-instagram-private') with check (bucket_id <> 'threadflo-instagram-private');

commit;
