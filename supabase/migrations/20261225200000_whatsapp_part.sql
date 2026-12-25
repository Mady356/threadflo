-- The WhatsApp part of Threadflo: what was made from each person's chosen chats, and what buyers asked for.
-- Every row from a chat belongs to the person whose chat it is. Only the app's server reads these tables, and it never
-- loads another person's items, words, names or phones. See lib/whatsapp/server.ts.
-- Additive. Nothing here posts stock, payments or accounting.
begin;
create table public.whatsapp_links (
 business_id uuid not null references public.businesses(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 status text not null default 'off' check (status in ('off','linked')),
 linked_at timestamptz, stopped_at timestamptz,
 primary key (business_id, user_id)
);
create table public.whatsapp_chats (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null, user_id uuid not null,
 name text not null check (char_length(name) between 1 and 200),
 people integer check (people > 0), -- a group's size; empty for one person
 role text check (role in ('buyer','supplier','karigar')),
 phone text check (phone ~ '^[1-9][0-9]{7,14}$'),
 chosen boolean not null default false,
 foreign key (business_id, user_id) references public.whatsapp_links(business_id, user_id) on delete cascade
);
create index whatsapp_chats_mine on public.whatsapp_chats(business_id, user_id);
-- A design the shop posted. Its photo is the shop's own post, so everyone in the shop may see it.
create table public.whatsapp_designs (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete cascade,
 name text not null check (char_length(name) between 1 and 120), photo text,
 posted_at timestamptz not null default now(), groups integer not null default 1 check (groups > 0),
 reposted_at timestamptz, hidden_at timestamptz
);
create index whatsapp_designs_shop on public.whatsapp_designs(business_id, posted_at desc);
create table public.whatsapp_items (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null, user_id uuid not null,
 kind text not null check (kind in ('purchase','order','job','answer','promise_to_us','promise_by_us')),
 status text not null default 'open' check (status in ('open','approved','done','dismissed')),
 person text not null check (char_length(person) between 1 and 200),
 role text check (role in ('buyer','supplier','karigar')),
 phone text check (phone ~ '^[1-9][0-9]{7,14}$'),
 design_id uuid references public.whatsapp_designs(id) on delete set null,
 due_on date, said_at timestamptz not null default now(), decided_at timestamptz,
 -- title, source, fields, chat lines, reply, media. Shape: ItemData in lib/whatsapp/model.ts.
 data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 60000),
 foreign key (business_id, user_id) references public.whatsapp_links(business_id, user_id) on delete cascade
);
create index whatsapp_items_mine on public.whatsapp_items(business_id, user_id, status, said_at desc);
-- One buyer asking for one thing. person_key only tells buyers apart; it never leaves the server.
create table public.whatsapp_asks (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null, user_id uuid not null,
 design_id uuid references public.whatsapp_designs(id) on delete cascade,
 topic text check (char_length(topic) between 1 and 120),
 person_key text not null, person text, phone text check (phone ~ '^[1-9][0-9]{7,14}$'),
 words text check (char_length(words) <= 500), wants text check (char_length(wants) <= 120),
 booked boolean not null default false, asked_at timestamptz not null default now(), told_at timestamptz,
 check (num_nonnulls(design_id, topic) = 1),
 foreign key (business_id, user_id) references public.whatsapp_links(business_id, user_id) on delete cascade
);
create index whatsapp_asks_shop on public.whatsapp_asks(business_id, asked_at desc);
create table public.whatsapp_topics (
 business_id uuid not null references public.businesses(id) on delete cascade,
 topic text not null, decision text not null check (decision in ('stock','no')), decided_at timestamptz not null default now(),
 primary key (business_id, topic)
);
-- Which parts a business uses. No row means all of them, so nothing changes for a business that never opens this.
create table public.business_parts (
 business_id uuid primary key references public.businesses(id) on delete cascade,
 purchase boolean not null default true, production boolean not null default true, sales boolean not null default true
);
do $$ declare t text; begin
 foreach t in array array['whatsapp_links','whatsapp_chats','whatsapp_designs','whatsapp_items','whatsapp_asks','whatsapp_topics','business_parts'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('grant select, insert, update, delete on public.%I to service_role', t);
 end loop;
end $$;

-- "It's back in stock": each worker gets their own buyers to tell. The caller learns only that it was done.
create function public.whatsapp_tell_staff(p_business uuid, p_user uuid, p_design uuid, p_since timestamptz) returns void
language plpgsql security invoker set search_path = '' as $$
declare d text;
begin
 select name into d from public.whatsapp_designs where id = p_design and business_id = p_business;
 if d is null then return; end if;
 with waiting as (
  select distinct on (a.user_id, a.person_key) a.* from public.whatsapp_asks a
  where a.business_id = p_business and a.design_id = p_design and a.user_id <> p_user and a.told_at is null and not a.booked and a.asked_at >= p_since
   and not exists (select 1 from public.whatsapp_asks m where m.business_id = p_business and m.design_id = p_design and m.user_id = p_user and m.person_key = a.person_key)
  order by a.user_id, a.person_key, a.asked_at desc
 ) insert into public.whatsapp_items(business_id, user_id, kind, person, role, phone, design_id, data)
   select p_business, user_id, 'answer', coalesce(person, 'A buyer'), 'buyer', phone, p_design,
    jsonb_build_object('source', 'demand', 'title', 'Tell ' || coalesce(person, 'a buyer') || ': ' || d || ' is back', 'reply', 'The ' || lower(d) || ' is back. Shall I keep one for you?') from waiting;
 update public.whatsapp_asks set told_at = now() where business_id = p_business and design_id = p_design and user_id <> p_user and told_at is null and not booked;
end $$;

-- "Stop reading": everything that came from the chats goes. Records already approved stay, without the chat behind them.
-- Returns the stored files to delete.
create function public.whatsapp_stop(p_business uuid, p_user uuid) returns setof text
language plpgsql security invoker set search_path = '' as $$
declare salt text := gen_random_uuid()::text;
begin
 return query select f from (select unnest(array[data->>'photo', data->'voice'->>'file']) f from public.whatsapp_items where business_id = p_business and user_id = p_user) x where f is not null;
 delete from public.whatsapp_items where business_id = p_business and user_id = p_user and status <> 'approved';
 update public.whatsapp_items set data = data - array['lines','photo','voice','heard','reply'] where business_id = p_business and user_id = p_user;
 -- The counts stay true for the shop; who asked and what they said does not.
 update public.whatsapp_asks set person = null, phone = null, words = null, wants = null, person_key = md5(salt || person_key) where business_id = p_business and user_id = p_user;
 delete from public.whatsapp_chats where business_id = p_business and user_id = p_user;
 update public.whatsapp_links set status = 'off', stopped_at = now() where business_id = p_business and user_id = p_user;
end $$;
revoke all on function public.whatsapp_tell_staff(uuid, uuid, uuid, timestamptz), public.whatsapp_stop(uuid, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_tell_staff(uuid, uuid, uuid, timestamptz), public.whatsapp_stop(uuid, uuid) to service_role;
notify pgrst, 'reload schema';
commit;
