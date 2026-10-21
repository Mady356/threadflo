begin;
create or replace function public.commit_purchase_inward(
  p_business_group_id uuid,
  p_actor uuid,
  p_company_entity_id uuid,
  p_supplier_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_subtotal numeric,
  p_tax_total numeric,
  p_total numeric,
  p_is_demo boolean,
  p_lines jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  purchase_id uuid;
  line record;
  line_id uuid;
  line_ids jsonb := '[]'::jsonb;
  qty_sum numeric := 0;
  first_product uuid;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'purchase_requires_lines';
  end if;
  if not exists (
    select 1 from company_entities
    where id = p_company_entity_id and business_group_id = p_business_group_id
  ) then
    raise exception 'entity_outside_business';
  end if;

  insert into purchase_entries (
    business_group_id, company_entity_id, supplier_id, invoice_number, invoice_date,
    status, subtotal, tax_total, total, created_by
  ) values (
    p_business_group_id, p_company_entity_id, p_supplier_id, p_invoice_number, coalesce(p_invoice_date, current_date),
    'confirmed', p_subtotal, coalesce(p_tax_total, 0), p_total, p_actor
  ) returning id into purchase_id;

  for line in
    select * from jsonb_to_recordset(p_lines) as x(
      product_id uuid, location_id uuid, quantity numeric, rate numeric, sku text, barcode text,
      unit text, hsn_code text, gst_rate numeric, line_total numeric, raw_description text,
      internal_code text, item_master_id text, pending_details boolean
    )
  loop
    if line.quantity is null or line.quantity <= 0 or line.location_id is null then
      raise exception 'invalid_purchase_line';
    end if;
    if not exists (
      select 1 from products
      where id = line.product_id and business_group_id = p_business_group_id
    ) then
      raise exception 'product_outside_business';
    end if;
    if first_product is null then
      first_product := line.product_id;
    end if;
    qty_sum := qty_sum + line.quantity;

    insert into purchase_line_items (
      purchase_entry_id, product_id, raw_description, internal_code, quantity, unit, rate,
      hsn_code, gst_rate, line_total, metadata
    ) values (
      purchase_id, line.product_id, line.raw_description, line.internal_code, line.quantity,
      coalesce(line.unit, 'pcs'), coalesce(line.rate, 0), line.hsn_code, line.gst_rate,
      coalesce(line.line_total, line.quantity * coalesce(line.rate, 0)),
      jsonb_build_object('location_id', line.location_id, 'item_master_id', line.item_master_id)
    ) returning id into line_id;
    line_ids := line_ids || to_jsonb(line_id);

    -- One attributable receipt identity: never pool a pending receipt into older stock.
    insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
    values(line.product_id,line.location_id,p_company_entity_id,coalesce(line.sku,line.product_id::text),line.barcode,line.quantity,'in_stock',line.rate,
      jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id)
      || case when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);

    insert into inventory_movements (
      business_group_id, product_id, to_entity_id, to_location_id, movement_type, quantity, reason,
      related_entity_type, related_entity_id, authorized_by, created_by
    ) values (
      p_business_group_id, line.product_id, p_company_entity_id, line.location_id, 'inward', line.quantity,
      'Purchase ' || coalesce(p_invoice_number, purchase_id::text),
      'purchase_entry', purchase_id, p_actor, p_actor
    );
  end loop;

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status
    ) values (
      p_business_group_id, p_company_entity_id, 'purchase', 'purchase_entry', purchase_id,
      coalesce(p_invoice_date, current_date), p_total, 'not_exported'
    );
  end if;

  return jsonb_build_object(
    'purchaseId', purchase_id,
    'lineIds', line_ids,
    'lineCount', jsonb_array_length(p_lines),
    'productId', first_product,
    'quantity', qty_sum,
    'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$$;


-- Append-only valuation audit, private to the server.
create table if not exists public.purchase_cost_finalizations (
 id uuid primary key default gen_random_uuid(),
 purchase_id uuid not null references purchase_entries(id),
 purchase_line_id uuid not null references purchase_line_items(id),
 inventory_unit_id uuid not null references inventory_units(id),
 old_cost numeric, new_cost numeric not null,
 actor_id uuid not null, created_at timestamptz not null default now(),
 unique(purchase_line_id,inventory_unit_id)
);
alter table public.purchase_cost_finalizations enable row level security;
revoke all on public.purchase_cost_finalizations from public,anon,authenticated;
grant all on public.purchase_cost_finalizations to service_role;
create index if not exists inventory_purchase_line_identity on inventory_units((metadata->>'purchaseLineId')) where metadata ? 'purchaseLineId';

-- Preserve installed duplicate-resolution guards instead of restoring an older definition.
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.transition_purchase_invoice(uuid,uuid,uuid,uuid,text,jsonb,jsonb,boolean)'::regprocedure) into definition;
 if position('purchase_cost_finalizations' in definition)>0 then return;end if;
 anchor:='''internal_code'',line->>''code'',''item_master_id'',line->>''itemMasterId'',''sku'',line->>''code''';
 if position(anchor in definition)=0 then raise exception 'Review purchase lifecycle line mapping before applying migration 067';end if;
 definition:=replace(definition,anchor,anchor||',''pending_details'',true');
 definition:=replace(definition,'''rate'',(line->>''rate'')::numeric*','''rate'',coalesce(nullif(line->>''rate'','''')::numeric,0)*');
 anchor:='    idx:=idx+1;
  end loop;
  doc:=jsonb_set(doc,''{h,purchase_stage}'',''"posted"'');';
 if position(anchor in definition)=0 then raise exception 'Review purchase lifecycle post loop before applying migration 067';end if;
 definition:=replace(definition,anchor,$body$
    if not exists(select 1 from inventory_units where metadata->>'purchaseLineId'=line_id::text) then
      raise exception 'legacy_receipt_requires_cost_review';
    end if;
    -- Lock receipt stock before valuation and release; the transaction rolls back together.
    perform 1 from inventory_units where metadata->>'purchaseLineId'=line_id::text order by id for update;
    if exists(select 1 from inventory_units where metadata->>'purchaseLineId'=line_id::text
       and quantity>0 and (status<>'in_stock' or coalesce(metadata->>'condition','')<>'awaiting_details')) then
      raise exception 'received_stock_changed_before_finalization';
    end if;
    if line->>'rate' is null or trim(line->>'rate')='' or (line->>'rate')::numeric<0 then raise exception 'final_rate_required';end if;
    insert into purchase_cost_finalizations(purchase_id,purchase_line_id,inventory_unit_id,old_cost,new_cost,actor_id)
      select receipt.purchase_id,line_id,id,cost_price,(line->>'rate')::numeric*(1-coalesce((line->>'disc')::numeric,0)/100),p_actor
      from inventory_units where metadata->>'purchaseLineId'=line_id::text;
    update inventory_units set cost_price=(line->>'rate')::numeric*(1-coalesce((line->>'disc')::numeric,0)/100),
      metadata=(metadata-'condition')||jsonb_build_object('finalizedAt',now()),updated_at=now()
      where metadata->>'purchaseLineId'=line_id::text;
    idx:=idx+1;
  end loop;
  doc:=jsonb_set(doc,'{h,purchase_stage}','"posted"');
$body$);
 execute definition;
end $migration$;
notify pgrst,'reload schema';
commit;
