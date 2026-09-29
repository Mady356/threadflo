begin;
-- Working copies only: these rows never post stock or accounting entries.
create table if not exists public.voucher_drafts (
 business_id uuid not null references public.businesses(id),
 user_id uuid not null references auth.users(id),
 draft_key text not null check (length(draft_key) < 240),
 saved_at bigint not null check (saved_at > 0),
 document jsonb not null check (jsonb_typeof(document) = 'object'),
 updated_at timestamptz not null default now(),
 primary key (business_id,user_id,draft_key)
);
alter table public.voucher_drafts enable row level security;
-- API authenticates the operator and scopes every query; no direct client access.
revoke all on public.voucher_drafts from public, anon, authenticated;
grant select,insert,update,delete on public.voucher_drafts to service_role;
create or replace function public.save_voucher_draft(
 p_business_id uuid,p_user_id uuid,p_key text,p_saved_at bigint,p_document jsonb
) returns boolean language plpgsql security invoker set search_path = public as $$
declare affected integer;
begin
 insert into public.voucher_drafts(business_id,user_id,draft_key,saved_at,document)
 values(p_business_id,p_user_id,p_key,p_saved_at,p_document)
 on conflict(business_id,user_id,draft_key) do update
 set saved_at=excluded.saved_at,document=excluded.document,updated_at=now()
 where voucher_drafts.saved_at < excluded.saved_at
 or (voucher_drafts.saved_at = excluded.saved_at and voucher_drafts.document = excluded.document);
 get diagnostics affected = row_count;
 return affected = 1;
end;
$$;
revoke all on function public.save_voucher_draft(uuid,uuid,text,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.save_voucher_draft(uuid,uuid,text,bigint,jsonb) to service_role;
commit;
