-- A short code for every piece, so its label is a normal barcode. It only points to the piece's permanent code
-- (inventory_units.barcode), which stock, production and returns keep using unchanged.
-- Additive: no existing row, column or function changes, and code released before this does not notice it.
begin;
create table public.piece_codes (
 -- 'TF' and six letters or digits, without the ones people mix up (0 O, 1 I L, 2 Z, 5 S, 8 B).
 code text primary key check (code ~ '^TF[ACDEFGHJKMNPQRTUVWXY34679]{6}$'),
 -- One code for the piece, not for a stock row: a piece keeps it through every split, job, sale and return.
 barcode text not null unique check (barcode like 'UF-%'),
 created_at timestamptz not null default now()
);
alter table public.piece_codes enable row level security;
-- The server may read codes, never change one: a printed label has to stay true. Only the function below adds them.
revoke all on public.piece_codes from public, anon, authenticated, service_role;
grant select on public.piece_codes to service_role;

create function public.give_piece_code(p_barcode text) returns void
language plpgsql security definer set search_path = '' as $$
declare letters constant text := 'ACDEFGHJKMNPQRTUVWXY34679'; candidate text;
begin
 if exists (select 1 from public.piece_codes where barcode = p_barcode) then return; end if;
 for attempt in 1..20 loop
  select 'TF' || string_agg(substr(letters, 1 + floor(random() * length(letters))::int, 1), '') into candidate from generate_series(1, 6);
  insert into public.piece_codes(code, barcode) values (candidate, p_barcode) on conflict do nothing;
  -- Either this one was stored, or another session just gave the same piece its code.
  if exists (select 1 from public.piece_codes where barcode = p_barcode) then return; end if;
 end loop;
 raise exception 'piece_code_unavailable';
end $$;
create function public.piece_code_for_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform public.give_piece_code(new.barcode); return null; end $$;
revoke all on function public.give_piece_code(text), public.piece_code_for_stock() from public, anon, authenticated;

create trigger give_piece_code after insert or update of barcode, metadata on public.inventory_units
 for each row when (new.metadata->>'physicalIdentityVersion' = '1' and new.barcode like 'UF-%') execute function public.piece_code_for_stock();

-- Pieces that already exist.
select public.give_piece_code(barcode) from (select distinct barcode from public.inventory_units where metadata->>'physicalIdentityVersion' = '1' and barcode like 'UF-%') pieces;
do $$ begin
 if exists (select 1 from public.inventory_units u where u.metadata->>'physicalIdentityVersion' = '1' and u.barcode like 'UF-%' and not exists (select 1 from public.piece_codes c where c.barcode = u.barcode))
 then raise exception 'a piece was left without a short code'; end if;
end $$;
notify pgrst, 'reload schema';
commit;
