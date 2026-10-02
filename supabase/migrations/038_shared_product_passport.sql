begin;
-- Explicit identity binding, not a second clothing model or a copy of evidence.
create table if not exists public.product_profile_bindings (
 profile_id uuid primary key references public.clothing_profiles(id),
 business_id uuid not null references public.businesses(id),
 product_id uuid not null references public.products(id),
 entity_id uuid not null references public.company_entities(id),
 draft_id text not null,
 line_id text not null,
 bound_by uuid not null references auth.users(id),
 bound_at timestamptz not null default now(),
 unique(business_id,draft_id,line_id)
);
create index if not exists product_profile_bindings_product on public.product_profile_bindings(business_id,product_id);
alter table public.product_profile_bindings enable row level security;
revoke all on public.product_profile_bindings from public,anon,authenticated;
grant select,insert on public.product_profile_bindings to service_role;

create or replace function public.bind_purchase_clothing_profiles()
returns trigger language plpgsql security definer set search_path=public as $$
declare item jsonb; profile public.clothing_profiles%rowtype; product uuid; profile_id uuid; binding public.product_profile_bindings%rowtype;
begin
 if new.stage not in ('received','posted') then return new; end if;
 for item in select value from jsonb_array_elements(new.document->'lines') loop
  if nullif(item->>'clothingProfileId','') is null then continue; end if;
  profile_id:=(item->>'clothingProfileId')::uuid;product:=(item->>'pid')::uuid;
  select * into profile from public.clothing_profiles where id=profile_id and business_id=new.business_id for update;
  if not found then raise exception 'passport_profile_unavailable';end if;
  if not exists(select 1 from public.products where id=product and business_group_id=new.business_group_id) then raise exception 'passport_product_outside_business';end if;
  if profile.entity_id::text is distinct from new.document#>>'{h,company_entity_id}' then raise exception 'passport_branch_mismatch';end if;
  if profile.target_type='product' then
   if profile.target_id is distinct from product::text then raise exception 'passport_product_mismatch';end if;
   continue;
  end if;
  if profile.target_id is distinct from new.document->>'id' or profile.line_id is distinct from item->>'id' or profile.user_id is distinct from new.received_by then raise exception 'passport_draft_mismatch';end if;
  select * into binding from public.product_profile_bindings where product_profile_bindings.profile_id=profile.id;
  if found and binding.product_id is distinct from product then raise exception 'passport_already_bound';end if;
  insert into public.product_profile_bindings(profile_id,business_id,product_id,entity_id,draft_id,line_id,bound_by)
   values(profile.id,new.business_id,product,profile.entity_id,profile.target_id,profile.line_id,new.received_by)
   on conflict do nothing;
  -- Original capture_assets remain immutable and are authorised via this binding.
  -- Observations/reviews keep their IDs and logical targets; no stock is replayed.
  update public.clothing_profiles set target_type='product',target_id=product::text,revision=revision+1,updated_at=now(),
   document=jsonb_set(jsonb_set(document,'{subject,item_id}',to_jsonb(product::text)),'{revision}',to_jsonb(revision+1))
   where id=profile.id;
 end loop;
 return new;
end $$;
revoke all on function public.bind_purchase_clothing_profiles() from public,anon,authenticated;
drop trigger if exists bind_purchase_clothing_profiles on public.purchase_invoice_receipts;
create trigger bind_purchase_clothing_profiles after insert or update of document,stage on public.purchase_invoice_receipts for each row execute function public.bind_purchase_clothing_profiles();
notify pgrst,'reload schema';
commit;
