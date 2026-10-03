begin;
alter table public.capture_assets add column source_line_identity jsonb;
-- Snapshot only identity fields at reservation; never trust a browser-supplied
-- product association. A later line remap requires a deliberate new operation.
create function public.snapshot_product_photo_line() returns trigger
language plpgsql security definer set search_path=public as $$
declare matches integer; source jsonb;
begin
 new.source_line_identity:=null;
 if new.mode='product' and new.target_type='draft' and new.target_id='item:'||new.line_id and new.line_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  -- Standalone Item Master creation has no purchase yet. Its private upload
  -- identity is durable, but it is NEVER auto-bound to a sellable product.
  new.source_line_identity:='{"standaloneItem":true}'::jsonb;return new;
 end if;
 if new.mode='product' and new.target_type='draft' then
  select count(*),jsonb_agg(l.value)->0 into matches,source
   from voucher_drafts d cross join lateral jsonb_array_elements(d.document->'lines') l
   where d.business_id=new.business_id and d.user_id=new.user_id and d.document->>'id'=new.target_id
    and d.document#>>'{h,company_entity_id}'=new.entity_id::text and l.value->>'id'=new.line_id;
  if matches<>1 then raise exception 'photo_save_unambiguous_draft_before_upload';end if;
  new.source_line_identity:=jsonb_build_object('pid',nullif(source->>'pid',''),'itemMasterId',nullif(source->>'itemMasterId',''));
 end if;
 return new;
end $$;
create trigger snapshot_product_photo_line before insert on capture_assets for each row execute function snapshot_product_photo_line();
revoke all on function snapshot_product_photo_line() from public,anon,authenticated;
-- Upload bytes live in Storage; this transaction owns ONLY attachment + queue intent.
create table public.product_photo_finalizations (
 business_id uuid not null references businesses(id),
 actor_id uuid not null references auth.users(id),
 operation_id uuid not null,
 asset_id uuid not null unique references capture_assets(id),
 payload jsonb not null,
 profile_id uuid not null references clothing_profiles(id),
 run_id uuid not null references capture_runs(id),
 source_line jsonb,
 created_at timestamptz not null default now(),
 primary key(business_id,actor_id,operation_id)
);
alter table product_photo_finalizations enable row level security;
revoke all on product_photo_finalizations from public,anon,authenticated;
grant select,insert on product_photo_finalizations to service_role;
create index photo_finalization_profile on product_photo_finalizations(profile_id);

-- Serializes receipt arrival with finalization, even when the caller has no
-- server-generated receipt ID yet. Never changes financial/inventory records.
create function public.lock_purchase_photo_identity() returns trigger
language plpgsql set search_path=public as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.business_id::text||':'||(new.document->>'id'),40));
 return new;
end $$;
create trigger lock_purchase_photo_identity before insert or update on purchase_invoice_receipts
for each row execute function lock_purchase_photo_identity();

create or replace function public.bind_purchase_clothing_profiles() returns trigger
language plpgsql security definer set search_path=public as $$
declare item jsonb; p clothing_profiles%rowtype; creator uuid; product uuid; expected jsonb;
begin
 if new.stage not in ('received','posted') then return new; end if;
 for item in select value from jsonb_array_elements(new.document->'lines') loop
  product:=nullif(item->>'pid','')::uuid;
  if not exists(select 1 from products where id=product and business_group_id=new.business_group_id) then raise exception 'passport_product_outside_business';end if;
  for p in select * from clothing_profiles where business_id=new.business_id and
    ((target_type='draft' and target_id=new.document->>'id' and line_id=item->>'id') or
     id::text=nullif(item->>'clothingProfileId','')) for update loop
   if p.entity_id::text is distinct from new.document#>>'{h,company_entity_id}' then raise exception 'passport_branch_mismatch';end if;
   if p.target_type='product' then
    if p.target_id<>product::text then raise exception 'passport_product_mismatch';end if;
    continue;
   end if;
   if p.target_id is distinct from new.document->>'id' or p.line_id is distinct from item->>'id' then raise exception 'passport_draft_mismatch';end if;
   -- The capture creator need not be the receiving manager. The creator's
   -- persisted private draft must prove this exact source line and identity.
   select l.value into expected from voucher_drafts d cross join lateral jsonb_array_elements(d.document->'lines') l
    where d.business_id=new.business_id and d.user_id=p.user_id and d.document->>'id'=p.target_id
     and d.document#>>'{h,company_entity_id}'=p.entity_id::text and l.value->>'id'=p.line_id
    order by d.saved_at desc limit 1;
   if expected is null or (nullif(expected->>'pid','') is not null and expected->>'pid'<>product::text)
    or nullif(expected->>'itemMasterId','') is distinct from nullif(item->>'itemMasterId','') then
    raise exception 'passport_line_removed_or_remapped';
   end if;
   if exists(select 1 from product_photo_finalizations f where f.profile_id=p.id and
    ((nullif(f.source_line->>'pid','') is not null and f.source_line->>'pid' is distinct from expected->>'pid') or
     (nullif(f.source_line->>'itemMasterId','') is not null and f.source_line->>'itemMasterId' is distinct from expected->>'itemMasterId'))) then raise exception 'passport_line_removed_or_remapped';end if;
   if not exists(select 1 from user_profiles where user_id=p.user_id and business_id=new.business_id and role in ('owner','admin','manager','purchase','inventory','production')) then raise exception 'passport_creator_revoked';end if;
   if exists(select 1 from product_profile_bindings where profile_id=p.id and product_id<>product) then raise exception 'passport_already_bound';end if;
   insert into product_profile_bindings(profile_id,business_id,product_id,entity_id,draft_id,line_id,bound_by)
    values(p.id,new.business_id,product,p.entity_id,p.target_id,p.line_id,new.received_by)
    on conflict do nothing;
   if not exists(select 1 from product_profile_bindings where profile_id=p.id and product_id=product) then raise exception 'passport_binding_conflict';end if;
   update clothing_profiles set target_type='product',target_id=product::text,revision=revision+1,updated_at=now(),
    document=jsonb_set(jsonb_set(document,'{subject,item_id}',to_jsonb(product::text)),'{revision}',to_jsonb(revision+1)) where id=p.id;
  end loop;
 end loop;
 return new;
end $$;

create function public.finalize_product_photo(p_business uuid,p_actor uuid,p_operation uuid,p_asset uuid,
 p_payload jsonb,p_document jsonb,p_revision integer,p_run jsonb) returns jsonb
language plpgsql security invoker set search_path=public as $$
declare a capture_assets%rowtype; prior product_photo_finalizations%rowtype; p clothing_profiles%rowtype;
 receipt purchase_invoice_receipts%rowtype; source jsonb; mapped jsonb; v_run uuid; job_id uuid; v_profile uuid; product uuid;
begin
 select * into a from capture_assets where id=p_asset and business_id=p_business;
 if not found or a.mode<>'product' or a.status<>'stored' or a.user_id<>p_actor then raise exception 'photo_source_not_owned';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':'||a.target_id,40));
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_actor::text||p_operation::text,41));
 select * into prior from product_photo_finalizations where business_id=p_business and actor_id=p_actor and operation_id=p_operation;
 if found then
  if prior.asset_id<>p_asset or prior.payload<>p_payload then raise exception 'photo_operation_conflict';end if;
  return jsonb_build_object('assetId',prior.asset_id,'profileId',prior.profile_id,'runId',prior.run_id,'status','attached','replay',true);
 end if;
 if exists(select 1 from product_photo_finalizations where asset_id=p_asset) then raise exception 'photo_operation_conflict';end if;
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','purchase','inventory','production')) then raise exception 'photo_creator_revoked';end if;
 if a.target_type='draft' and a.source_line_identity is distinct from '{"standaloneItem":true}'::jsonb then
  select l.value into source from voucher_drafts d cross join lateral jsonb_array_elements(d.document->'lines') l
   where d.business_id=p_business and d.user_id=p_actor and d.document->>'id'=a.target_id
    and d.document#>>'{h,company_entity_id}'=a.entity_id::text and l.value->>'id'=a.line_id order by d.saved_at desc limit 1;
  if source is null then raise exception 'photo_save_draft_before_finalizing';end if;
  if a.source_line_identity is not null and
   ((nullif(a.source_line_identity->>'pid','') is not null and a.source_line_identity->>'pid' is distinct from source->>'pid') or
    (nullif(a.source_line_identity->>'itemMasterId','') is not null and a.source_line_identity->>'itemMasterId' is distinct from source->>'itemMasterId')) then raise exception 'photo_line_removed_or_remapped';end if;
  if (select count(*) from voucher_drafts d cross join lateral jsonb_array_elements(d.document->'lines') l where d.business_id=p_business and d.user_id=p_actor and d.document->>'id'=a.target_id and l.value->>'id'=a.line_id)<>1 then raise exception 'photo_ambiguous_source';end if;
  if (select count(*) from purchase_invoice_receipts where business_id=p_business and document->>'id'=a.target_id and stage in ('received','posted'))>1 then raise exception 'photo_ambiguous_receipt';end if;
  select * into receipt from purchase_invoice_receipts where business_id=p_business and document->>'id'=a.target_id and stage in ('received','posted') limit 1;
  if found then
   if receipt.document#>>'{h,company_entity_id}' is distinct from a.entity_id::text then raise exception 'photo_branch_mismatch';end if;
   select value into mapped from jsonb_array_elements(receipt.document->'lines') where value->>'id'=a.line_id;
   if mapped is null or (nullif(source->>'pid','') is not null and source->>'pid'<>mapped->>'pid')
    or nullif(source->>'itemMasterId','') is distinct from nullif(mapped->>'itemMasterId','') then raise exception 'photo_line_removed_or_remapped';end if;
   product:=(mapped->>'pid')::uuid;
  end if;
 end if;
 v_profile:=(p_document->>'profile_id')::uuid;
 if p_document#>>'{subject,organisation_id}'<>p_business::text or
  not exists(select 1 from jsonb_array_elements(p_document->'assets') v where v->>'asset_id'=p_asset::text) or
  not p_run->'assetIds' @> jsonb_build_array(p_asset::text) or
  jsonb_array_length(p_run->'assetIds') not between 1 and 8 then raise exception 'photo_invalid_attachment';end if;
 select * into p from clothing_profiles where id=v_profile and business_id=p_business for update;
 if not found then
  if p_revision<>0 then raise exception 'photo_revision_conflict';end if;
  insert into clothing_profiles(id,business_id,user_id,entity_id,target_type,target_id,line_id,revision,document)
   values(v_profile,p_business,p_actor,a.entity_id,a.target_type,a.target_id,a.line_id,(p_document->>'revision')::integer,p_document);
 else
  if p.entity_id<>a.entity_id or p.line_id<>a.line_id or
   not ((p.target_type=a.target_type and p.target_id=a.target_id and (a.target_type<>'draft' or p.user_id=p_actor)) or
    exists(select 1 from product_profile_bindings where profile_id=p.id and business_id=p_business and draft_id=a.target_id and line_id=a.line_id)) then raise exception 'photo_target_conflict';end if;
  if not save_clothing_profile(p_business,v_profile,p_revision,p_document) then raise exception 'photo_revision_conflict';end if;
 end if;
 if product is not null then
  if not exists(select 1 from products where id=product and business_group_id=receipt.business_group_id) then raise exception 'photo_product_outside_business';end if;
  insert into product_profile_bindings(profile_id,business_id,product_id,entity_id,draft_id,line_id,bound_by)
   values(v_profile,p_business,product,a.entity_id,a.target_id,a.line_id,receipt.received_by) on conflict do nothing;
  if not exists(select 1 from product_profile_bindings where profile_id=v_profile and product_id=product) then raise exception 'photo_binding_conflict';end if;
  update clothing_profiles set target_type='product',target_id=product::text,
   document=jsonb_set(document,'{subject,item_id}',to_jsonb(product::text)) where id=v_profile;
 end if;
 select * into p from clothing_profiles where id=v_profile;
 v_run:=(p_run->>'id')::uuid;
 insert into capture_runs(id,business_id,user_id,entity_id,mode,asset_ids,profile_id,profile_revision,input_key,profile_shape,asset_manifest)
  values(v_run,p_business,p_actor,a.entity_id,'product',array(select jsonb_array_elements_text(p_run->'assetIds')::uuid),v_profile,p.revision,
   p_run->>'inputKey',p_run->'profileShape',p_run->'manifest');
 job_id:=enqueue_garment_job(gen_random_uuid(),p_business,null,v_run,p_run->>'inputKey',
  jsonb_build_object('kind','capture','businessId',p_business,'userId',p_actor,'captureId',v_run,'profileId',v_profile,
   'assetIds',p_run->'assetIds','profileAssets',p.document->'assets','components',p.document->'components','category',p.document->>'catalogue_kind'));
 insert into product_photo_finalizations values(p_business,p_actor,p_operation,p_asset,p_payload,v_profile,v_run,source,now());
 return jsonb_build_object('assetId',p_asset,'profileId',v_profile,'runId',v_run,'jobId',job_id,'status','attached','replay',false);
end $$;
revoke all on function finalize_product_photo(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,jsonb),lock_purchase_photo_identity(),bind_purchase_clothing_profiles() from public,anon,authenticated;
grant execute on function finalize_product_photo(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
