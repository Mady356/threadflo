begin;
-- Supplier documents are evidence only. Keep historical return links intact;
-- a null return and adjustment target identifies the actual original Purchase.
alter table public.purchase_supplier_credit_notes alter column return_batch_id drop not null;
alter table public.purchase_supplier_credit_files alter column return_batch_id drop not null;
alter table public.purchase_supplier_credit_notes add column adjustment_id uuid references public.purchase_amount_adjustments(id);
alter table public.purchase_supplier_credit_files add column adjustment_id uuid references public.purchase_amount_adjustments(id);
alter table public.purchase_supplier_credit_notes add constraint purchase_credit_single_target check(return_batch_id is null or adjustment_id is null);
alter table public.purchase_supplier_credit_files add constraint purchase_credit_file_single_target check(return_batch_id is null or adjustment_id is null);
create or replace function public.purchase_supplier_credit_link(p_business uuid,p_group uuid,p_actor uuid,p_purchase uuid,p_batch uuid,p_event uuid,p_request jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p purchase_entries%rowtype;prior purchase_supplier_credit_notes%rowtype;expected numeric;v_date date;amount numeric;attachment uuid;adjustment uuid;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'not_authorised';end if;
 adjustment:=nullif(p_request->>'adjustmentId','')::uuid;
 if p_event is null or (p_batch is not null and adjustment is not null)
  or (p_request ? 'batchId' and nullif(p_request->>'batchId','')::uuid is distinct from p_batch)
  or (p_request ? 'purchaseId' and (p_request->>'purchaseId')::uuid is distinct from p_purchase)
  or (p_request ? 'id' and (p_request->>'id')::uuid is distinct from p_event)
 then raise exception 'credit_target_unavailable';end if;
 perform pg_advisory_xact_lock(hashtextextended('purchase-financial:'||p_event::text,2387));
 if exists(select 1 from purchase_financial_cancellations where id=p_event) then raise exception 'financial_request_cancelled_review_again';end if;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group and status='confirmed' for update;
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 select * into prior from purchase_supplier_credit_notes where id=p_event;
 if found then
  if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.return_batch_id is distinct from p_batch or prior.adjustment_id is distinct from adjustment or prior.request<>p_request then raise exception 'credit_note_already_linked';end if;
  return to_jsonb(prior);
 end if;
 if p_batch is not null then
  if exists(select 1 from purchase_supplier_credit_notes where return_batch_id=p_batch) then raise exception 'credit_note_already_linked';end if;
  if not exists(select 1 from purchase_return_batches where id=p_batch and business_id=p_business and purchase_id=p.id) then raise exception 'return_batch_unavailable';end if;
  select sum(total_amount) into expected from purchase_returns where purchase_entry_id=p.id and metadata->>'batchId'=p_batch::text and status='posted';
  if expected is null then raise exception 'credit_note_needs_review';end if;
 elsif adjustment is not null and not exists(select 1 from purchase_amount_adjustments where id=adjustment and business_id=p_business and purchase_id=p.id) then
  raise exception 'credit_target_unavailable';
 end if;
 amount:=(p_request->>'amount')::numeric;v_date:=(p_request->>'date')::date;attachment:=nullif(p_request->>'attachmentId','')::uuid;
 if amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<=0 or amount<>round(amount,2) or (p_batch is not null and abs(amount-expected)>0.01)
  or length(trim(coalesce(p_request->>'reference','')))=0 or length(p_request->>'reference')>100 or v_date is null or v_date<p.invoice_date or v_date>current_date then raise exception 'credit_note_needs_review';end if;
 if attachment is not null and not exists(select 1 from purchase_supplier_credit_files where id=attachment and business_id=p_business and purchase_id=p.id and return_batch_id is not distinct from p_batch and adjustment_id is not distinct from adjustment) then raise exception 'credit_document_unavailable';end if;
 insert into purchase_supplier_credit_notes(id,business_id,purchase_id,return_batch_id,adjustment_id,supplier_id,actor_id,reference,accounting_date,amount,attachment_id,request)
 values(p_event,p_business,p.id,p_batch,adjustment,p.supplier_id,p_actor,trim(p_request->>'reference'),v_date,amount,attachment,p_request) returning * into prior;
 -- No accounting entry, refund, settlement, inventory change or acknowledgment.
 return to_jsonb(prior);
end $$;
revoke all on function public.purchase_supplier_credit_link(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.purchase_supplier_credit_link(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
