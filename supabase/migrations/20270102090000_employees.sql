-- The AI employees a business has hired, and WhatsApp's own work: taking in chosen chats from WhatsApp's official service
-- and keeping what was read from them. Needs 20261225200000_whatsapp_part.sql.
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
-- Meta's own id for the shop's number. It is the only thing that says whose a message is.
alter table public.whatsapp_links add column sender_id text unique check (sender_id ~ '^[0-9]{5,40}$');
alter table public.whatsapp_chats add column reading_until timestamptz, add column failed integer not null default 0;
alter table public.whatsapp_chats add constraint whatsapp_chats_one_phone unique (business_id, user_id, phone);
-- Made from the messages a record rests on, so reading the same messages twice makes one record.
alter table public.whatsapp_items add column source_key text, add constraint whatsapp_items_once unique (business_id, user_id, source_key);
alter table public.whatsapp_asks add column source_key text, add constraint whatsapp_asks_once unique (business_id, user_id, source_key);
-- Messages from chosen chats only. They go a week after they were read; a record keeps the few lines it rests on.
create table public.whatsapp_messages (
 id uuid primary key default gen_random_uuid(),
 chat_id uuid not null references public.whatsapp_chats(id) on delete cascade,
 message_id text not null check (char_length(message_id) <= 200), me boolean not null,
 kind text not null check (kind in ('text','photo','voice','file','other')), body text check (char_length(body) <= 4096),
 said_at timestamptz not null, kept_at timestamptz not null default now(), read_at timestamptz,
 unique (chat_id, message_id)
);
create index whatsapp_messages_chat on public.whatsapp_messages(chat_id, said_at);
create index whatsapp_messages_unread on public.whatsapp_messages(chat_id) where read_at is null;
do $$ declare t text; begin
 foreach t in array array['business_employees','whatsapp_messages'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('grant select, insert, update, delete on public.%I to service_role', t);
 end loop;
end $$;

-- Takes in messages for one number. Null: the number is not one of ours. Otherwise `pass` lists the message ids that the
-- job messages (lib/communications) may also see: a karigar's, in a chosen chat. A chat nobody chose leaves only its name
-- and number, so it can be chosen. Its messages are never written down.
create function public.whatsapp_take(p_sender text, p_released uuid[], p_messages jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare l public.whatsapp_links; c public.whatsapp_chats; m jsonb; grp uuid; pass jsonb := '[]'; kept integer := 0; found_name text; found_role text; who text;
begin
 select * into l from public.whatsapp_links where sender_id = p_sender;
 if not found then return null; end if;
 if l.status <> 'linked' or not (l.business_id = any(p_released)) or not exists (select 1 from public.business_employees e where e.business_id = l.business_id and e.employee = 'whatsapp' and e.let_go_at is null)
 then return jsonb_build_object('pass', pass, 'kept', 0); end if;
 for m in select * from jsonb_array_elements(p_messages) loop
  select * into c from public.whatsapp_chats where business_id = l.business_id and user_id = l.user_id and phone = m->>'phone';
  if not found then
   if grp is null then select id into grp from public.business_groups where auth_business_id = l.business_id or id = l.business_id limit 1; end if;
   -- A saved person with this number gives the chat its name and kind. Two different kinds on one number give neither.
   who := right(m->>'phone', 10);
   select min(x.name), case when count(distinct x.role) = 1 then min(x.role) end into found_name, found_role from (
    select p.name, case when p.party_type in ('karigar','tailor','dyer','finisher') then 'karigar' when p.party_type in ('supplier','manufacturer') then 'supplier' when p.party_type = 'customer' then 'buyer' end as role
     from public.external_parties p where p.business_group_id = grp and right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) = who
    union all select k.name, 'buyer' from public.customers k where k.business_group_id = grp and right(regexp_replace(coalesce(k.phone, ''), '\D', '', 'g'), 10) = who) x;
   insert into public.whatsapp_chats(business_id, user_id, name, role, phone) values (l.business_id, l.user_id,
    left(coalesce(nullif(trim(found_name), ''), nullif(trim(m->>'name'), ''), '+' || (m->>'phone')), 200), found_role, m->>'phone')
   on conflict (business_id, user_id, phone) do nothing;
   select * into c from public.whatsapp_chats where business_id = l.business_id and user_id = l.user_id and phone = m->>'phone';
  end if;
  continue when not c.chosen;
  insert into public.whatsapp_messages(chat_id, message_id, me, kind, body, said_at) values (c.id, m->>'id', (m->>'me')::boolean, m->>'kind', m->>'body', (m->>'at')::timestamptz) on conflict (chat_id, message_id) do nothing;
  if found then kept := kept + 1; end if;
  if c.role = 'karigar' and not (m->>'me')::boolean then pass := pass || jsonb_build_array(m->>'id'); end if;
 end loop;
 return jsonb_build_object('pass', pass, 'kept', kept);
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
  select c.business_id, c.user_id, i->>'kind', c.name, coalesce(c.role, p_role), c.phone, (i->>'due_on')::date, (i->>'said_at')::timestamptz, i->>'source_key', i->'data' from jsonb_array_elements(p_items) i
  on conflict (business_id, user_id, source_key) do nothing;
 insert into public.whatsapp_asks(business_id, user_id, topic, person_key, person, phone, words, asked_at, source_key)
  select c.business_id, c.user_id, a->>'topic', a->>'person_key', c.name, c.phone, a->>'words', (a->>'asked_at')::timestamptz, a->>'source_key' from jsonb_array_elements(p_asks) a
  on conflict (business_id, user_id, source_key) do nothing;
 update public.whatsapp_messages set read_at = now() where chat_id = c.id and id = any(p_read);
 update public.whatsapp_chats set reading_until = null, failed = 0, role = coalesce(role, p_role) where id = c.id;
 return true;
end $$;
do $$ declare f text; begin
 foreach f in array array['whatsapp_take(text, uuid[], jsonb)','whatsapp_claim_reading(uuid[], integer, integer)','whatsapp_save_reading(uuid, uuid[], jsonb, jsonb, text, timestamptz)'] loop
  execute format('revoke all on function public.%s from public, anon, authenticated', f);
  execute format('grant execute on function public.%s to service_role', f);
 end loop;
end $$;
notify pgrst, 'reload schema';
commit;
