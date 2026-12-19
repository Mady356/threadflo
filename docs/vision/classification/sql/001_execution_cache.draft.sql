-- Proposed deployment migration; NOT applied to a hosted database.
-- Reuses clothing_profiles for accepted/suggested attributes; this table only deduplicates paid execution.
create table public.visual_classification_requests (
 business_id uuid not null,
 entity_id uuid not null,
 profile_id uuid not null references public.clothing_profiles(id),
 request_key text not null check(request_key ~ '^[a-f0-9]{64}$'),
 receipt jsonb not null check(receipt->>'key'=request_key and receipt->>'status' in ('intent','completed','http_error','unknown_dispatch')),
 created_at timestamptz not null default now(),
 primary key(business_id,entity_id,profile_id,request_key)
);
alter table public.visual_classification_requests enable row level security;
revoke all on public.visual_classification_requests from public,anon,authenticated;
grant select,insert,update on public.visual_classification_requests to service_role;
create function public.guard_visual_classification_request() returns trigger
language plpgsql security invoker set search_path=public as $$
begin
 if not exists(select 1 from public.clothing_profiles p where p.id=new.profile_id and p.business_id=new.business_id and p.entity_id=new.entity_id) then raise exception 'classification_scope_mismatch';end if;
 if tg_op='UPDATE' then
  if row(new.business_id,new.entity_id,new.profile_id,new.request_key,new.created_at) is distinct from row(old.business_id,old.entity_id,old.profile_id,old.request_key,old.created_at)
   or new.receipt->'request' is distinct from old.receipt->'request'
   or old.receipt->>'status'<>'intent' then raise exception 'classification_receipt_immutable';end if;
 end if;
 return new;
end $$;
revoke all on function public.guard_visual_classification_request() from public,anon,authenticated;
create trigger visual_classification_request_guard before insert or update on public.visual_classification_requests for each row execute function public.guard_visual_classification_request();
