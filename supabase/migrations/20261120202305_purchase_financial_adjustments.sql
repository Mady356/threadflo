begin;
-- Linked, immutable financial events. No inventory trigger or stock mutation.
create table public.purchase_amount_adjustments(
 id uuid primary key,business_id uuid not null references public.businesses(id),purchase_id uuid not null references public.purchase_entries(id),
 actor_id uuid not null,revision integer not null check(revision>0),target text not null,original_value numeric not null,corrected_value numeric not null,
 total_delta numeric(16,2) not null check(total_delta<>0),tax_snapshot jsonb not null,reason text not null,accounting_date date not null,
 source_document jsonb not null,request jsonb not null,accounting_status text not null default 'needs_attention',created_at timestamptz not null default now(),unique(purchase_id,revision)
);
create table public.purchase_supplier_credit_notes(
 id uuid primary key,business_id uuid not null references public.businesses(id),purchase_id uuid not null references public.purchase_entries(id),
 return_batch_id uuid not null references public.purchase_return_batches(id),supplier_id uuid not null references public.external_parties(id),actor_id uuid not null,
 reference text not null,accounting_date date not null,amount numeric(16,2) not null check(amount>0),attachment_id uuid,
 request jsonb not null,created_at timestamptz not null default now(),unique(return_batch_id)
);
create unique index purchase_supplier_credit_reference on public.purchase_supplier_credit_notes(business_id,supplier_id,upper(trim(reference)));
create table public.purchase_supplier_credit_files(
 id uuid primary key,business_id uuid not null references public.businesses(id),purchase_id uuid not null references public.purchase_entries(id),
 return_batch_id uuid not null references public.purchase_return_batches(id),actor_id uuid not null,object_path text not null unique,
 sha256 text not null,mime text not null,bytes integer not null check(bytes>0 and bytes<=10485760),created_at timestamptz not null default now()
);
alter table public.purchase_supplier_credit_notes add constraint purchase_supplier_credit_file_fk foreign key(attachment_id) references public.purchase_supplier_credit_files(id);
do $$declare name text;begin foreach name in array array['purchase_amount_adjustments','purchase_supplier_credit_notes','purchase_supplier_credit_files'] loop
 execute format('alter table public.%I enable row level security',name);execute format('revoke all on public.%I from public,anon,authenticated',name);execute format('grant all on public.%I to service_role',name);end loop;end $$;
create index purchase_adjustment_history on public.purchase_amount_adjustments(business_id,purchase_id,created_at);
create table public.purchase_financial_cancellations(id uuid primary key,business_id uuid not null references businesses(id),purchase_id uuid not null references purchase_entries(id),kind text not null check(kind in ('amount','credit')),actor_id uuid not null,created_at timestamptz not null default now());
alter table public.purchase_financial_cancellations enable row level security;
revoke all on public.purchase_financial_cancellations from public,anon,authenticated;
grant all on public.purchase_financial_cancellations to service_role;

create function public.purchase_amount_correct(p_business uuid,p_group uuid,p_actor uuid,p_purchase uuid,p_event uuid,p_revision integer,p_source jsonb,p_request jsonb,p_value jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p purchase_entries%rowtype;prior purchase_amount_adjustments%rowtype;doc jsonb;v_date date;delta numeric;next_revision integer;target text;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'not_authorised';end if;
 perform pg_advisory_xact_lock(hashtextextended('purchase-financial:'||p_event::text,2387));
 if exists(select 1 from purchase_financial_cancellations where id=p_event) then raise exception 'financial_request_cancelled_review_again';end if;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group and status='confirmed' for update;
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 select * into prior from purchase_amount_adjustments where id=p_event;
 if found then if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.request<>p_request then raise exception 'adjustment_replay_conflict';end if;return to_jsonb(prior);end if;
 select document into doc from purchase_invoice_receipts where business_id=p_business and purchase_id=p.id;
 if doc is null or doc<>p_source then raise exception 'adjustment_source_changed';end if;
 select count(*)+1 into next_revision from purchase_amount_adjustments where purchase_id=p.id;
 if p_revision is distinct from next_revision-1 then raise exception 'adjustment_revision_conflict';end if;
 -- Mixed physical/financial corrections require an explicit source reconciliation,
 -- not a guessed reduction after goods have already been credited.
 if exists(select 1 from purchase_returns where purchase_entry_id=p.id and status='posted') then raise exception 'returned_purchase_needs_reconciliation';end if;
 v_date:=(p_request->>'date')::date;target:=p_request->>'target';delta:=(p_value->>'total')::numeric;
 if v_date is null or v_date<p.invoice_date or v_date>current_date or length(trim(coalesce(p_request->>'reason','')))=0 or length(p_request->>'reason')>1000
  or target is distinct from p_value->>'target' or delta is null or delta=0 or delta<>round(delta,2)
  or delta<>((p_value->>'base')::numeric+(p_value->>'cgst')::numeric+(p_value->>'sgst')::numeric+(p_value->>'igst')::numeric+(p_value->>'other')::numeric)
  or (p_value->>'correctedValue')::numeric<0 or (p_value->>'correctedValue')::numeric is distinct from (p_request->>'value')::numeric then raise exception 'invalid_adjustment';end if;
 insert into purchase_amount_adjustments(id,business_id,purchase_id,actor_id,revision,target,original_value,corrected_value,total_delta,tax_snapshot,reason,accounting_date,source_document,request)
 values(p_event,p_business,p.id,p_actor,next_revision,target,(p_value->>'originalValue')::numeric,(p_value->>'correctedValue')::numeric,delta,p_value,p_request->>'reason',v_date,doc,p_request) returning * into prior;
 if not coalesce((select is_demo from business_groups where id=p_group),false) then
 insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
 values(p_group,p.company_entity_id,case when delta<0 then 'debit_note' else 'credit_note' end,'purchase_amount_adjustment',p_event,v_date,abs(delta),'needs_attention',p_value);
 end if;
 return to_jsonb(prior);
end $$;

create function public.purchase_supplier_credit_link(p_business uuid,p_group uuid,p_actor uuid,p_purchase uuid,p_batch uuid,p_event uuid,p_request jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p purchase_entries%rowtype;prior purchase_supplier_credit_notes%rowtype;expected numeric;v_date date;amount numeric;attachment uuid;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'not_authorised';end if;
 perform pg_advisory_xact_lock(hashtextextended('purchase-financial:'||p_event::text,2387));
 if exists(select 1 from purchase_financial_cancellations where id=p_event) then raise exception 'financial_request_cancelled_review_again';end if;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group for update;
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 select * into prior from purchase_supplier_credit_notes where id=p_event or return_batch_id=p_batch;
 if found then if prior.id<>p_event or prior.business_id<>p_business or prior.request<>p_request then raise exception 'credit_note_already_linked';end if;return to_jsonb(prior);end if;
 if not exists(select 1 from purchase_return_batches where id=p_batch and business_id=p_business and purchase_id=p.id) then raise exception 'return_batch_unavailable';end if;
 select sum(total_amount) into expected from purchase_returns where purchase_entry_id=p.id and metadata->>'batchId'=p_batch::text and status='posted';
 amount:=(p_request->>'amount')::numeric;v_date:=(p_request->>'date')::date;attachment:=nullif(p_request->>'attachmentId','')::uuid;
 if expected is null or amount is null or amount<=0 or amount<>round(amount,2) or abs(amount-expected)>0.01 or length(trim(coalesce(p_request->>'reference','')))=0 or length(p_request->>'reference')>100 or v_date is null or v_date<p.invoice_date or v_date>current_date then raise exception 'credit_note_needs_review';end if;
 if attachment is not null and not exists(select 1 from purchase_supplier_credit_files where id=attachment and business_id=p_business and purchase_id=p.id and return_batch_id=p_batch) then raise exception 'credit_document_unavailable';end if;
 insert into purchase_supplier_credit_notes(id,business_id,purchase_id,return_batch_id,supplier_id,actor_id,reference,accounting_date,amount,attachment_id,request)
 values(p_event,p_business,p.id,p_batch,p.supplier_id,p_actor,trim(p_request->>'reference'),v_date,amount,attachment,p_request) returning * into prior;
 -- Linking supplier evidence does not credit the supplier twice, pay money,
 -- mark a refund settled, or invent an ERP acknowledgment.
 return to_jsonb(prior);
end $$;
revoke all on function public.purchase_amount_correct(uuid,uuid,uuid,uuid,uuid,integer,jsonb,jsonb,jsonb),public.purchase_supplier_credit_link(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.purchase_amount_correct(uuid,uuid,uuid,uuid,uuid,integer,jsonb,jsonb,jsonb),public.purchase_supplier_credit_link(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;
create function public.purchase_financial_resolve(p_business uuid,p_group uuid,p_actor uuid,p_purchase uuid,p_event uuid,p_kind text,p_batch uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p purchase_entries%rowtype;record jsonb;
begin
 if p_kind not in ('amount','credit') or not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and (role in ('owner','admin','manager') or p_kind='credit' and role='purchase')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'not_authorised';end if;
 perform pg_advisory_xact_lock(hashtextextended('purchase-financial:'||p_event::text,2387));
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group for update;
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 if p_kind='amount' then select to_jsonb(a) into record from purchase_amount_adjustments a where id=p_event and business_id=p_business and purchase_id=p.id;
 else select to_jsonb(c) into record from purchase_supplier_credit_notes c where (id=p_event or return_batch_id=p_batch) and business_id=p_business and purchase_id=p.id;end if;
 if record is not null then return jsonb_build_object('status','committed','record',record);end if;
 if exists(select 1 from purchase_financial_cancellations where id=p_event and (business_id<>p_business or purchase_id<>p.id or kind<>p_kind)) then raise exception 'financial_event_scope_denied';end if;
 insert into purchase_financial_cancellations(id,business_id,purchase_id,kind,actor_id)values(p_event,p_business,p.id,p_kind,p_actor)on conflict(id)do nothing;
 return jsonb_build_object('status','not_committed');
end $$;
revoke all on function public.purchase_financial_resolve(uuid,uuid,uuid,uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.purchase_financial_resolve(uuid,uuid,uuid,uuid,uuid,text,uuid) to service_role;

-- Include financial-only deltas in the existing source-linked supplier account
-- and payment ceiling; original invoice and payment history remain unchanged.
do $migration$ declare definition text;anchor text;account_reader regprocedure;begin
 select pg_get_functiondef('public.purchase_return_availability(uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor:='select coalesce(jsonb_agg(to_jsonb(row)),''[]'') into result';
 if position(anchor in definition)=0 then raise exception 'Review Purchase availability before amount adjustments';end if;
 execute replace(definition,anchor,'if exists(select 1 from purchase_amount_adjustments where purchase_id=p_purchase) then return ''[]''::jsonb;end if;'||anchor);
 select pg_get_functiondef('public.purchase_return_batch(uuid,uuid,uuid,uuid,uuid,date,text,jsonb,boolean,jsonb)'::regprocedure) into definition;
 anchor:='if p_basis is not null then';
 if position(anchor in definition)=0 then raise exception 'Review Purchase return source before amount adjustments';end if;
 execute replace(definition,anchor,'if exists(select 1 from purchase_amount_adjustments where purchase_id=p_purchase) then raise exception ''adjusted_purchase_needs_reconciliation'';end if;'||anchor);
 -- 103 wraps the source-linked account reader to add customer refund payables.
 -- Update its installed supplier-account implementation, not the wrapper; keep
 -- the newer customer logic and its authorization checks intact.
 account_reader:='public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer)'::regprocedure;
 select pg_get_functiondef(account_reader) into definition;
 if position('party_account_before_refund_payables' in definition)>0 then
  account_reader:='public.party_account_before_refund_payables(uuid,uuid,uuid,uuid,uuid,text,integer)'::regprocedure;
  select pg_get_functiondef(account_reader) into definition;
 end if;
 -- Older stores keep supplier codes in metadata, not a physical column.
 -- Read either installed shape without adding a second competing code field.
 definition:=replace(definition,'''code'',coalesce(supplier_code,'''')','''code'',coalesce(nullif(to_jsonb(external_parties)->>''supplier_code'',''''),metadata->>''supplier_code'','''')');
 anchor:='coalesce((select sum(total_amount) from purchase_returns r where r.purchase_entry_id=p.id and r.status=''posted''),0) credited';
 if position(anchor in definition)=0 then raise exception 'Review installed supplier account before Purchase adjustments';end if;
 definition:=replace(definition,anchor,anchor||',coalesce((select sum(total_delta) from purchase_amount_adjustments a where a.purchase_id=p.id),0) adjusted');
 -- Financial corrections change liability, not the reported return-credit
 -- amount. Keep originals, posted returns and financial-only deltas distinct.
 definition:=replace(definition,'total-paid-credited','total+adjusted-paid-credited');
 definition:=replace(definition,'paid+credited-total','paid+credited-total-adjusted');
 definition:=replace(definition,'least(credited,greatest(0,total-paid))','least(credited,greatest(0,total+adjusted-paid))');
 definition:=replace(definition,'''returnCredit'',coalesce(sum(credited),0)', '''returnCredit'',coalesce(sum(credited),0),''adjustments'',coalesce(sum(adjusted),0)');
 anchor:='greatest(0,p.total-coalesce((select sum(amount) from purchase_payments';
 if position(anchor in definition)=0 then raise exception 'Review installed supplier invoice balance before Purchase adjustments';end if;
 definition:=replace(definition,anchor,'greatest(0,p.total+coalesce((select sum(total_delta) from purchase_amount_adjustments a where a.purchase_id=p.id),0)-coalesce((select sum(amount) from purchase_payments');
 anchor:='from purchase_returns r join purchases p on p.id=r.purchase_entry_id where r.status=''posted''';
 if position(anchor in definition)=0 then raise exception 'Review installed supplier account history before Purchase adjustments';end if;
 execute replace(definition,anchor,anchor||$sql$
   union all
   select 'adjustment:'||a.id,'purchase_amount_adjustment',a.id,p.id,coalesce(nullif(p.invoice_number,''),'Purchase invoice'),a.accounting_date::text,a.created_at,abs(a.total_delta),case when a.total_delta<0 then 'Amount reduction' else 'Amount increase' end,null,null,'Accounting needs attention'
   from purchase_amount_adjustments a join purchases p on p.id=a.purchase_id
 $sql$);
 select pg_get_functiondef('public.bridge_record_supplier_payment(uuid,uuid,uuid,uuid,numeric,text,date)'::regprocedure) into definition;
 anchor:='select p.total-coalesce((select sum(total_amount) from purchase_returns where purchase_entry_id=p.id and status=''posted''),0)';
 if position(anchor in definition)=0 then raise exception 'Review installed payment ceiling before Purchase adjustments';end if;
 execute replace(definition,anchor,'select p.total+coalesce((select sum(total_delta) from purchase_amount_adjustments where purchase_id=p.id),0)-coalesce((select sum(total_amount) from purchase_returns where purchase_entry_id=p.id and status=''posted''),0)');
end $migration$;
notify pgrst,'reload schema';
commit;
