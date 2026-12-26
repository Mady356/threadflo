-- Forward a bill on WhatsApp: one Threadflo number for every shop. The sender's linked phone decides whose draft it is.
-- Server-side only. Nothing here posts stock, payments or accounting; a forwarded bill becomes a draft purchase.
begin;
create table public.bill_inbox_senders (
 phone text primary key check (phone ~ '^[1-9][0-9]{7,14}$'),
 business_id uuid not null references public.businesses(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 entity_id uuid not null,
 linked_at timestamptz not null default now()
);
create index bill_inbox_senders_user on public.bill_inbox_senders(business_id, user_id);
-- Only a hash of the code is kept. A code works once and for 30 minutes.
create table public.bill_inbox_codes (
 code_hash text primary key check (code_hash ~ '^[a-f0-9]{64}$'),
 business_id uuid not null references public.businesses(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 entity_id uuid not null,
 expires_at timestamptz not null,
 used_at timestamptz
);
-- One row per WhatsApp message, so a repeated delivery makes one draft. Message words are never stored.
create table public.bill_inbox_items (
 message_id text primary key check (char_length(message_id) between 1 and 200),
 phone text not null,
 media_id text, media_type text, file_name text,
 code_hash text,
 business_id uuid references public.businesses(id) on delete cascade,
 user_id uuid,
 draft_id uuid,
 status text not null default 'received' check (status in ('received','working','linked','drafted','unread','refused','failed')),
 reason text,
 attempts integer not null default 0,
 claimed_at timestamptz,
 received_at timestamptz not null default now()
);
create index bill_inbox_items_waiting on public.bill_inbox_items(received_at) where status in ('received','working');
create index bill_inbox_items_phone on public.bill_inbox_items(phone, received_at desc);
alter table public.bill_inbox_senders enable row level security;
alter table public.bill_inbox_codes enable row level security;
alter table public.bill_inbox_items enable row level security;
revoke all on public.bill_inbox_senders, public.bill_inbox_codes, public.bill_inbox_items from public, anon, authenticated;
grant all on public.bill_inbox_senders, public.bill_inbox_codes, public.bill_inbox_items to service_role;

-- Links the phone that sent a valid code. A phone belongs to one person; linking again moves it.
create function public.link_bill_sender(p_code_hash text, p_phone text) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare c bill_inbox_codes;
begin
 update bill_inbox_codes set used_at = now() where code_hash = p_code_hash and used_at is null and expires_at > now() returning * into c;
 if not found then return null; end if;
 insert into bill_inbox_senders(phone, business_id, user_id, entity_id) values (p_phone, c.business_id, c.user_id, c.entity_id)
 on conflict (phone) do update set business_id = excluded.business_id, user_id = excluded.user_id, entity_id = excluded.entity_id, linked_at = now();
 return jsonb_build_object('business_id', c.business_id, 'user_id', c.user_id);
end $$;
-- Takes messages nobody is working on. One left behind by a stopped server is taken again after 4 minutes, 3 times at most.
create function public.claim_bill_items(p_limit integer) returns setof public.bill_inbox_items
language sql security invoker set search_path = public as $$
 update bill_inbox_items i set status = 'working', attempts = i.attempts + 1, claimed_at = now()
 where i.message_id in (select message_id from bill_inbox_items
  where attempts < 3 and (status = 'received' or (status = 'working' and claimed_at < now() - interval '4 minutes'))
  order by received_at limit least(greatest(p_limit, 1), 20) for update skip locked)
 returning i.*;
$$;
revoke all on function public.link_bill_sender(text, text), public.claim_bill_items(integer) from public, anon, authenticated;
grant execute on function public.link_bill_sender(text, text), public.claim_bill_items(integer) to service_role;
notify pgrst, 'reload schema';
commit;
