begin;

-- Keep old clients safe during rollout. Their read RPCs return shared records
-- only. Current clients pass an authenticated actor to the new read RPCs.
do $$
declare
 spec record;
 definition text;
 scoped text;
begin
 for spec in select * from (values
   ('sales_home_page', 'uuid,uuid,uuid,text,text,integer,integer',
    'v.status=''active'' and (', 'v.status=''active'' and v.created_by=p_actor and (', 'v.status=''active'' and false and ('),
   ('production_home_page', 'uuid,uuid,uuid,text,text,integer,integer,boolean',
    'workspace is not null and status=''draft''', 'workspace is not null and status=''draft'' and created_by=p_actor', 'workspace is not null and status=''draft'' and false'),
   ('production_worker_page', 'uuid,uuid,uuid,uuid,text,text,text,integer,integer,date',
    'j.workspace is not null and j.status<>''discarded''', 'j.workspace is not null and j.status<>''discarded'' and (j.status<>''draft'' or j.created_by=p_actor)', 'j.workspace is not null and j.status not in (''draft'',''discarded'')')
 ) as endpoints(name, signature, anchor, owned, shared)
 loop
  select pg_get_functiondef(format('public.%I(%s)',spec.name,spec.signature)::regprocedure) into definition;
  if position(spec.anchor in definition)=0 then raise exception 'store_visibility_anchor_missing: %',spec.name; end if;
  if spec.name like 'production_%' then
   definition := replace(definition, 'and workspace is null', 'and workspace is null and status not in (''draft'',''discarded'')');
  elsif spec.name='sales_home_page' then
   definition := replace(definition, 'and sales_visit_id is null', 'and sales_visit_id is null and status is distinct from ''draft''');
  end if;
  scoped := replace(definition, format('public.%I(',spec.name), format('public.%I(p_actor uuid, ',spec.name||'_for_actor'));
  execute replace(scoped,spec.anchor,spec.owned);
  execute replace(definition,spec.anchor,spec.shared);
  execute format('revoke all on function public.%I(uuid,%s) from public,anon,authenticated',spec.name||'_for_actor',spec.signature);
  execute format('grant execute on function public.%I(uuid,%s) to service_role',spec.name||'_for_actor',spec.signature);
 end loop;
end $$;

-- Enforce authorship inside the original row locks so a stale request cannot
-- publish or discard a coworker's draft. Issued records keep their existing
-- branch-authorized correction, payment and fulfillment workflows.
do $$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor := 'select * into v from sales_visits where id=p_id for update;';
 if position(anchor in definition)=0 then raise exception 'sales_draft_lock_missing'; end if;
 definition := replace(definition,anchor,anchor||'
 if v.id is not null and v.status<>''confirmed'' and v.created_by is distinct from p_actor then raise exception ''private_draft''; end if;');
 anchor := 'return previous_event.result_snapshot;';
 if position(anchor in definition)=0 then raise exception 'sales_draft_replay_missing'; end if;
 execute replace(definition,anchor,$guard$if previous_event.kind in ('save','discard','no_purchase') and previous_event.actor_id is distinct from p_actor then
   raise exception 'private_draft';
  end if;
  return previous_event.result_snapshot;$guard$);

 select pg_get_functiondef('public.commit_production_workspace_v1(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb)'::regprocedure) into definition;
 anchor := 'select * into j from production_jobs where id=p_id for update;';
 if position(anchor in definition)=0 then raise exception 'production_draft_lock_missing'; end if;
 definition := replace(definition,anchor,anchor||'
  if j.id is not null and j.status in (''draft'',''discarded'') and j.created_by is distinct from p_actor then raise exception ''private_draft''; end if;');
 anchor := 'return existing.response_snapshot;';
 if position(anchor in definition)=0 then raise exception 'production_draft_replay_missing'; end if;
 execute replace(definition,anchor,$guard$if existing.response_snapshot#>>'{job,status}' in ('draft','discarded') and not exists(
    select 1 from production_jobs where id=p_id and created_by=p_actor and company_entity_id=p_entity and business_group_id=p_group
   ) then raise exception 'private_draft'; end if;
   return existing.response_snapshot;$guard$);
end $$;

create index sales_visits_personal_drafts on public.sales_visits
 (business_id,company_entity_id,created_by,updated_at desc) where status='active';

create index voucher_drafts_document_owner on public.voucher_drafts (business_id,(document->>'id'),user_id);
create index voucher_drafts_source_url on public.voucher_drafts (business_id,(document->>'sourceUrl'));
create index purchase_receipts_source_url on public.purchase_invoice_receipts (business_id,(document->>'sourceUrl'));

-- Keep publication bound to the original author until the first durable receipt.
create function public.assert_purchase_draft_access(p_business uuid,p_group uuid,p_actor uuid,p_draft uuid,p_entity uuid)
returns void language plpgsql security invoker set search_path=public as $$
declare recorded purchase_invoice_receipts%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_draft::text,0));
 select * into recorded from purchase_invoice_receipts where business_id=p_business and draft_id=p_draft;
 if found then
  if recorded.business_group_id is distinct from p_group or recorded.document#>>'{h,company_entity_id}' is distinct from p_entity::text then
   raise exception 'branch_permission_denied';
  end if;
 elsif exists(select 1 from voucher_drafts where business_id=p_business and document->>'id'=p_draft::text and user_id<>p_actor)
    or exists(select 1 from draft_purchases where business_id=p_business and id=p_draft and created_by is distinct from p_actor) then
  raise exception 'private_draft';
 end if;
end $$;
revoke all on function public.assert_purchase_draft_access(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assert_purchase_draft_access(uuid,uuid,uuid,uuid,uuid) to service_role;

do $$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.transition_purchase_invoice(uuid,uuid,uuid,uuid,text,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor := 'perform pg_advisory_xact_lock(hashtextextended(p_business_id::text||p_draft_id::text,0));';
 if position(anchor in definition)=0 then raise exception 'purchase_receipt_lock_missing'; end if;
 execute replace(definition,anchor,'perform assert_purchase_draft_access(p_business_id,p_group_id,p_actor,p_draft_id,entity);');

 select pg_get_functiondef('public.share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor := E'begin\n if doc#>>';
 if position(anchor in definition)=0 then raise exception 'purchase_share_post_anchor_missing'; end if;
 execute replace(definition,anchor,$body$begin
 perform assert_purchase_draft_access(p_business,p_group,p_actor,coalesce(nullif(doc#>>'{h,purchase_draft_id}',''),doc->>'id')::uuid,(doc#>>'{h,company_entity_id}')::uuid);
 if doc#>>$body$);
end $$;

-- Take the same lock before the upsert. A second account cannot create a
-- duplicate working copy under the UUID of a private purchase.
do $$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.save_voucher_draft(uuid,uuid,text,bigint,jsonb)'::regprocedure) into definition;
 anchor := 'insert into public.voucher_drafts';
 if position(anchor in definition)=0 then raise exception 'purchase_draft_save_anchor_missing'; end if;
 execute replace(definition,anchor,$guard$if p_document->>'form'='pe' then
  perform pg_advisory_xact_lock(hashtextextended(p_business_id::text||(p_document->>'id'),0));
  if exists(select 1 from voucher_drafts where business_id=p_business_id and document->>'id'=p_document->>'id' and user_id<>p_user_id) then
   raise exception 'private_draft';
  end if;
 end if;
 insert into public.voucher_drafts$guard$);
end $$;

-- The legacy OCR interface now deduplicates per uploader. Existing document
-- identities and links are preserved. Ingestion already uses distinct hashes.
alter table public.vision_documents drop constraint vision_documents_business_id_kind_document_hash_key;
create unique index vision_documents_uploader_hash on public.vision_documents (business_id,kind,uploaded_by,document_hash);
drop policy if exists draft_purchases_read on public.draft_purchases;
create policy draft_purchases_read on public.draft_purchases for select to authenticated
 using (business_id=public.vision_business_id() and created_by=auth.uid());
create policy own_vision_document on public.vision_documents as restrictive for select to authenticated
 using (uploaded_by=auth.uid());
create policy own_vision_document_asset on public.vision_document_assets as restrictive for select to authenticated
 using (exists(select 1 from public.vision_documents d where d.id=document_id and d.uploaded_by=auth.uid()));
create policy own_draft_extraction on public.document_extractions as restrictive for select to authenticated
 using (exists(select 1 from public.vision_documents d where d.id=document_id and d.uploaded_by=auth.uid()));
create policy own_draft_image_analysis on public.item_image_analyses as restrictive for select to authenticated
 using (status='confirmed' or exists(select 1 from public.vision_documents d where d.id=image_id and d.uploaded_by=auth.uid()));
create policy own_draft_vision_event on public.vision_events as restrictive for select to authenticated
 using (document_id is null or exists(select 1 from public.vision_documents d where d.id=document_id and d.uploaded_by=auth.uid()));
create policy own_purchase_working_copy on public.purchase_entries as restrictive for select to authenticated
 using (coalesce(status,'') not in ('draft','pending_review') or created_by=auth.uid());
create policy own_sale_working_copy on public.sale_entries as restrictive for select to authenticated
 using (coalesce(status,'')<>'draft' or created_by=auth.uid());
create policy own_production_working_copy on public.production_jobs as restrictive for select to authenticated
 using (coalesce(status,'') not in ('draft','discarded') or created_by=auth.uid());

-- Receipt JSON contains original invoice and private media references. Use
-- the existing branch-authorized receipt endpoints for access.
revoke select on public.purchase_invoice_receipts from authenticated,anon;

notify pgrst,'reload schema';
commit;
