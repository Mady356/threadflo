-- Purchase staff prepare a purchase; the owner or a manager checks it and saves it.
--
-- A purchase draft stays private to the person preparing it until they send it to be checked. The mark is on the draft
-- itself (h.sent_to_check, h.sent_to_check_by), so there is still only one copy being worked on: theirs. While the mark
-- is there, an owner, admin or manager may open, correct and save that copy, and its author may only take it back.
-- No existing draft or purchase is changed.
begin;

-- Whose copy of a purchase draft this person works on: their own, or the one sent to be checked. It answers "which
-- copy", not "may they": the server and assert_purchase_draft_access below decide that first.
create or replace function public.purchase_draft_holder(p_business uuid, p_person uuid, p_draft text) returns uuid
language sql stable set search_path to 'public' as $$
  select user_id from voucher_drafts
  where business_id = p_business and document->>'id' = p_draft
    and (user_id = p_person or nullif(document#>>'{h,sent_to_check}', '') is not null)
  order by (user_id = p_person) desc limit 1;
$$;

-- The author sends a finished draft to be checked, or takes it back. Asking twice changes nothing the second time.
create or replace function public.purchase_to_check(p_business uuid, p_actor uuid, p_draft text, p_send boolean) returns jsonb
language plpgsql set search_path to 'public' as $$
declare d voucher_drafts%rowtype; author text; header jsonb;
begin
  -- The lock save_voucher_draft and assert_purchase_draft_access take, so a save or a posting is before this or after it.
  perform pg_advisory_xact_lock(hashtextextended(p_business::text || p_draft, 0));
  select coalesce(nullif(trim(full_name), ''), 'Purchase staff') into author from user_profiles
  where business_id = p_business and user_id = p_actor and role in ('owner', 'admin', 'manager', 'purchase');
  if not found then raise exception 'purchase_to_check_denied'; end if;
  select * into d from voucher_drafts
  where business_id = p_business and user_id = p_actor and document->>'id' = p_draft and document->>'form' = 'pe'
  order by saved_at desc limit 1 for update;
  if not found or exists (select 1 from purchase_draft_discards where business_id = p_business and draft_id = p_draft) then
    raise exception 'purchase_to_check_missing';
  end if;
  if exists (select 1 from purchase_invoice_receipts where business_id = p_business and draft_id::text = p_draft) then
    raise exception 'purchase_to_check_saved';
  end if;
  header := d.document->'h';
  if (nullif(header->>'sent_to_check', '') is not null) = p_send then return jsonb_build_object('sent', p_send); end if;
  header := case when p_send
    then header || jsonb_build_object('sent_to_check', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'sent_to_check_by', author, 'prepared_by', author)
    else header - 'sent_to_check' - 'sent_to_check_by' end;
  -- Newer than every copy still on a phone, so none of them can be saved over it.
  update voucher_drafts set document = jsonb_set(document, '{h}', header), updated_at = now(),
    saved_at = greatest(d.saved_at + 1, (extract(epoch from clock_timestamp()) * 1000)::bigint)
  where business_id = p_business and user_id = p_actor and draft_key = d.draft_key;
  return jsonb_build_object('sent', p_send);
end $$;

create or replace function public.purchase_to_check_version() returns integer language sql immutable as 'select 1';

-- Small changes inside existing steps. Each must find exactly the words it replaces, or nothing here is applied.
do $$
declare step record; definition text;
begin
  for step in select * from (values
    -- Only the function above adds or removes the mark: a phone holding an older copy cannot undo a send or a take-back.
    ('save_voucher_draft(uuid,uuid,text,bigint,jsonb)', 1,
      $old$document->>'id'=p_document->>'id' and user_id<>p_user_id) then
   raise exception 'private_draft';
  end if;$old$,
      $new$document->>'id'=p_document->>'id' and user_id<>p_user_id) then
   raise exception 'private_draft';
  end if;
  if coalesce(p_document#>>'{h,sent_to_check}','') is distinct from coalesce((select document#>>'{h,sent_to_check}' from voucher_drafts where business_id=p_business_id and user_id=p_user_id and draft_key=p_key),'') then
   raise exception 'purchase_sent_to_check';
  end if;$new$),
    -- Saving the purchase: a draft sent to be checked is no longer only its author's.
    ('assert_purchase_draft_access(uuid,uuid,uuid,uuid,uuid)', 1,
      $old$document->>'id'=p_draft::text and user_id<>p_actor)$old$,
      $new$document->>'id'=p_draft::text and user_id<>p_actor
      and not (nullif(document#>>'{h,sent_to_check}','') is not null and exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager'))))$new$),
    -- Item photos: the person checking may add one, and may change one the author took.
    ('snapshot_product_photo_line()', 1,
      'd.user_id=new.user_id and', 'd.user_id=purchase_draft_holder(new.business_id,new.user_id,new.target_id) and'),
    ('finalize_product_photo(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,jsonb)', 2,
      'd.user_id=p_actor and', 'd.user_id=purchase_draft_holder(p_business,p_actor,a.target_id) and'),
    ('finalize_product_photo(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,jsonb)', 1,
      $old$(a.target_type<>'draft' or p.user_id=p_actor)$old$, $new$(a.target_type<>'draft' or p.user_id=p_actor or source is not null)$new$),
    -- Saving the purchase ties each photo to its item through the copy that was checked, whoever took it.
    ('bind_purchase_clothing_profiles()', 1,
      'd.user_id=p.user_id and', 'd.user_id=purchase_draft_holder(new.business_id,p.user_id,p.target_id) and'),
    -- The author may have left the team since: they had access when they sent it.
    ('bind_purchase_clothing_profiles()', 1,
      'if not exists(select 1 from user_profiles where user_id=p.user_id and business_id=new.business_id and role in',
      $new$if not exists(select 1 from voucher_drafts where business_id=new.business_id and document->>'id'=p.target_id and nullif(document#>>'{h,sent_to_check}','') is not null)
    and not exists(select 1 from user_profiles where user_id=p.user_id and business_id=new.business_id and role in$new$)
  ) as steps(signature, times, was, becomes)
  loop
    select pg_get_functiondef(('public.' || step.signature)::regprocedure) into definition;
    continue when position(step.becomes in definition) > 0;
    if (length(definition) - length(replace(definition, step.was, ''))) / length(step.was) <> step.times then
      raise exception 'purchase_to_check: % is not the version this was written for', step.signature;
    end if;
    execute replace(definition, step.was, step.becomes);
  end loop;
end $$;

revoke all on function public.purchase_draft_holder(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.purchase_to_check(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.purchase_to_check_version() from public, anon, authenticated;
grant execute on function public.purchase_draft_holder(uuid, uuid, text) to service_role;
grant execute on function public.purchase_to_check(uuid, uuid, text, boolean) to service_role;
grant execute on function public.purchase_to_check_version() to service_role;

notify pgrst, 'reload schema';
commit;
