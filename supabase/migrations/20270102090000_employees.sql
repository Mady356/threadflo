-- The AI employees a business has hired, and WhatsApp's own work: taking in the chats a person chose from their own linked
-- number, and keeping what was read from them. Needs 20261225200000_whatsapp_part.sql.
-- Additive. Nothing here posts stock, payments or accounting, and nothing here sends a message.
begin;
-- One row for each employee a business ever hired. Letting one go keeps the row and everything it made.
create table public.business_employees (
 business_id uuid not null references public.businesses(id) on delete cascade,
 employee text not null check (employee ~ '^[a-z_]{2,40}$'),
 hired_at timestamptz not null default now(), hired_by uuid references auth.users(id) on delete set null,
 let_go_at timestamptz,
 primary key (business_id, employee)
);
-- Linking a number. The program that holds the links (whatsapp-link/) asks the app for this; it never reads the database.
-- `attempt` goes up each time the person asks, so an answer to an older try changes nothing.
alter table public.whatsapp_links drop constraint whatsapp_links_status_check,
 add constraint whatsapp_links_status_check check (status in ('off','linking','linked','dropped')),
 add column id uuid not null default gen_random_uuid() unique, add column attempt integer not null default 0,
 add column phone text check (phone ~ '^[1-9][0-9]{7,14}$'), add column asked_at timestamptz,
 add column code text check (code ~ '^[A-Z0-9]{8}$'), add column trouble text check (trouble ~ '^[a-z_]{2,40}$');
-- `key` is the phone number of one person, or WhatsApp's id for a group.
alter table public.whatsapp_chats add column key text not null check (key ~ '^([1-9][0-9]{7,14}|[0-9-]{5,40}@g[.]us)$');
alter table public.whatsapp_chats add column reading_until timestamptz, add column failed integer not null default 0;
alter table public.whatsapp_chats add constraint whatsapp_chats_once unique (business_id, user_id, key);
-- Made from the messages a record rests on, so reading the same messages twice makes one record.
alter table public.whatsapp_items add column source_key text, add constraint whatsapp_items_once unique (business_id, user_id, source_key);
alter table public.whatsapp_asks add column source_key text, add constraint whatsapp_asks_once unique (business_id, user_id, source_key);
-- The same photo posted in five groups is one design, and its replies are counted together.
alter table public.whatsapp_designs add column file_key text, add constraint whatsapp_designs_one_file unique (business_id, file_key);
-- Messages from chosen chats only. They go a week after they were read; a record keeps the few lines it rests on.
create table public.whatsapp_messages (
 id uuid primary key default gen_random_uuid(),
 chat_id uuid not null references public.whatsapp_chats(id) on delete cascade,
 message_id text not null check (char_length(message_id) <= 200), me boolean not null,
 kind text not null check (kind in ('text','photo','voice','file','other')), body text check (char_length(body) <= 4096),
 who text check (char_length(who) <= 200), who_phone text check (who_phone ~ '^[1-9][0-9]{7,14}$'), -- who wrote it, in a group
 said_at timestamptz not null, kept_at timestamptz not null default now(), read_at timestamptz,
 unique (chat_id, message_id)
);
create index whatsapp_messages_chat on public.whatsapp_messages(chat_id, said_at);
create index whatsapp_messages_unread on public.whatsapp_messages(chat_id) where read_at is null;
-- Where the shop's own photos were posted, so a reply to one is counted for its design.
create table public.whatsapp_posts (
 chat_id uuid not null references public.whatsapp_chats(id) on delete cascade, message_id text not null check (char_length(message_id) <= 200),
 design_id uuid not null references public.whatsapp_designs(id) on delete cascade, primary key (chat_id, message_id)
);
do $$ declare t text; begin
 foreach t in array array['business_employees','whatsapp_messages','whatsapp_posts'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('grant select, insert, update, delete on public.%I to service_role', t);
 end loop;
end $$;

-- Takes in what one linked number received. Null: this link is not at work, so nothing was kept. The list of chats is
-- names and numbers only, to choose from. A message from a chat nobody chose is never written down.
create function public.whatsapp_take(p_link uuid, p_released uuid[], p_chats jsonb, p_messages jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare l public.whatsapp_links; c public.whatsapp_chats; d uuid; m jsonb; grp uuid; kept integer := 0; day text;
begin
 select * into l from public.whatsapp_links where id = p_link for share;
 if not found or l.status <> 'linked' or not (l.business_id = any(p_released)) or not exists (select 1 from public.business_employees e where e.business_id = l.business_id and e.employee = 'whatsapp' and e.let_go_at is null) then return null; end if;
 select id into grp from public.business_groups where auth_business_id = l.business_id or id = l.business_id limit 1;
 -- The kind of person comes from the shop's own records. Two different kinds on one number give neither.
 insert into public.whatsapp_chats(business_id, user_id, key, name, people, phone, role)
  select l.business_id, l.user_id, x.key, left(coalesce(nullif(trim(x.name), ''), k.name, '+' || x.key), 200), case when x.key like '%@g.us' then greatest(x.people, 2) end, case when x.key not like '%@g.us' then x.key end, k.role
  from (select distinct on (j->>'key') j->>'key' as key, j->>'name' as name, (j->>'people')::integer as people from jsonb_array_elements(p_chats) j) x
  left join lateral (select min(y.name) as name, case when count(distinct y.role) = 1 then min(y.role) end as role from (
    select p.name, case when p.party_type in ('karigar','tailor','dyer','finisher') then 'karigar' when p.party_type in ('supplier','manufacturer') then 'supplier' when p.party_type = 'customer' then 'buyer' end as role
     from public.external_parties p where p.business_group_id = grp and right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) = right(x.key, 10)
    union all select u.name, 'buyer' from public.customers u where u.business_group_id = grp and right(regexp_replace(coalesce(u.phone, ''), '\D', '', 'g'), 10) = right(x.key, 10)) y where x.key not like '%@g.us') k on true
  on conflict (business_id, user_id, key) do update set name = excluded.name, people = coalesce(excluded.people, public.whatsapp_chats.people), role = coalesce(public.whatsapp_chats.role, excluded.role);
 for m in select * from jsonb_array_elements(p_messages) loop
  select * into c from public.whatsapp_chats where business_id = l.business_id and user_id = l.user_id and key = m->>'chat' and chosen;
  continue when not found;
  -- Taken back or corrected by whoever wrote it, before it was read.
  if (m->>'gone')::boolean then delete from public.whatsapp_messages where chat_id = c.id and message_id = m->>'id'; continue; end if;
  if (m->>'edit')::boolean then update public.whatsapp_messages set body = m->>'body' where chat_id = c.id and message_id = m->>'id' and read_at is null; continue; end if;
  insert into public.whatsapp_messages(chat_id, message_id, me, kind, body, said_at, who, who_phone) values (c.id, m->>'id', (m->>'me')::boolean, m->>'kind', m->>'body', (m->>'at')::timestamptz, m->>'who', m->>'who_phone') on conflict (chat_id, message_id) do nothing;
  continue when not found;
  kept := kept + 1;
  continue when c.phone is not null;
  if (m->>'me')::boolean and m->>'kind' = 'photo' and m->>'file' is not null then
   day := to_char((m->>'at')::timestamptz at time zone 'Asia/Kolkata', 'FMDD FMMonth');
   insert into public.whatsapp_designs(business_id, name, posted_at, file_key) values (l.business_id, left(coalesce(nullif(trim(split_part(m->>'body', E'\n', 1)), ''), 'Photo of ' || day), 60), (m->>'at')::timestamptz, m->>'file')
    on conflict (business_id, file_key) do update set file_key = excluded.file_key returning id into d;
   insert into public.whatsapp_posts(chat_id, message_id, design_id) values (c.id, m->>'id', d) on conflict do nothing;
   update public.whatsapp_designs set groups = (select count(distinct p.chat_id) from public.whatsapp_posts p where p.design_id = d) where id = d;
  elsif not (m->>'me')::boolean and m->>'reply_to' is not null and coalesce(m->>'who_phone', m->>'who') is not null then
   insert into public.whatsapp_asks(business_id, user_id, design_id, person_key, person, phone, words, asked_at, source_key)
    select l.business_id, l.user_id, p.design_id, left(encode(sha256(convert_to(l.business_id || '|' || coalesce(m->>'who_phone', m->>'who'), 'UTF8')), 'hex'), 32), m->>'who', m->>'who_phone', left(m->>'body', 500), (m->>'at')::timestamptz, 'reply:' || c.id || ':' || (m->>'id')
    from public.whatsapp_posts p where p.chat_id = c.id and p.message_id = m->>'reply_to' on conflict (business_id, user_id, source_key) do nothing;
  end if;
 end loop;
 return kept;
end $$;

-- Chats with something new, each handed to one reader at a time. Waits until a chat has been quiet for a moment, so a
-- thought sent as four messages is read as one. `p_most` is how many messages one business may have read in a day.
create function public.whatsapp_claim_reading(p_released uuid[], p_limit integer, p_most integer) returns setof public.whatsapp_chats
language plpgsql security invoker set search_path = '' as $$
begin
 delete from public.whatsapp_messages where read_at < now() - interval '7 days';
 return query
 with due as (
  select c.id from public.whatsapp_chats c
   join public.whatsapp_links l on l.business_id = c.business_id and l.user_id = c.user_id and l.status = 'linked'
   join public.business_employees e on e.business_id = c.business_id and e.employee = 'whatsapp' and e.let_go_at is null
  where c.chosen and c.business_id = any(p_released) and (c.reading_until is null or c.reading_until < now())
   and exists (select 1 from public.whatsapp_messages m where m.chat_id = c.id and m.read_at is null having max(m.kept_at) < now() - interval '40 seconds' or min(m.kept_at) < now() - interval '5 minutes')
   and (select count(*) from public.whatsapp_messages m join public.whatsapp_chats o on o.id = m.chat_id where o.business_id = c.business_id and m.read_at > now() - interval '1 day') < p_most
  order by c.id limit greatest(1, least(p_limit, 20)) for update of c skip locked
 ) update public.whatsapp_chats c set reading_until = now() + interval '3 minutes' from due where c.id = due.id returning c.*;
end $$;

-- Keeps one reading, all of it or nothing. False when the chat is gone or no longer chosen: the person stopped meanwhile.
create function public.whatsapp_save_reading(p_chat uuid, p_read uuid[], p_items jsonb, p_asks jsonb, p_role text, p_answered timestamptz) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare c public.whatsapp_chats;
begin
 select * into c from public.whatsapp_chats where id = p_chat and chosen for update;
 if not found then return false; end if;
 -- The person answered on their phone, so the earlier question no longer waits.
 if p_answered is not null then update public.whatsapp_items set status = 'done', decided_at = now()
  where business_id = c.business_id and user_id = c.user_id and phone = c.phone and kind = 'answer' and status = 'open' and source_key is not null and said_at < p_answered; end if;
 insert into public.whatsapp_items(business_id, user_id, kind, person, role, phone, due_on, said_at, source_key, data)
  select c.business_id, c.user_id, i->>'kind', coalesce(i->>'person', c.name), coalesce(c.role, p_role, i->>'role'), case when c.phone is null then i->>'phone' else c.phone end, (i->>'due_on')::date, (i->>'said_at')::timestamptz, i->>'source_key', i->'data' from jsonb_array_elements(p_items) i
  on conflict (business_id, user_id, source_key) do nothing;
 insert into public.whatsapp_asks(business_id, user_id, topic, person_key, person, phone, words, asked_at, source_key)
  select c.business_id, c.user_id, a->>'topic', a->>'person_key', coalesce(a->>'person', c.name), case when c.phone is null then a->>'phone' else c.phone end, a->>'words', (a->>'asked_at')::timestamptz, a->>'source_key' from jsonb_array_elements(p_asks) a
  on conflict (business_id, user_id, source_key) do nothing;
 update public.whatsapp_messages set read_at = now() where chat_id = c.id and id = any(p_read);
 update public.whatsapp_chats set reading_until = null, failed = 0, role = coalesce(role, p_role) where id = c.id;
 return true;
end $$;
do $$ declare f text; begin
 foreach f in array array['whatsapp_take(uuid, uuid[], jsonb, jsonb)','whatsapp_claim_reading(uuid[], integer, integer)','whatsapp_save_reading(uuid, uuid[], jsonb, jsonb, text, timestamptz)'] loop
  execute format('revoke all on function public.%s from public, anon, authenticated', f);
  execute format('grant execute on function public.%s to service_role', f);
 end loop;
end $$;
notify pgrst, 'reload schema';
commit;
