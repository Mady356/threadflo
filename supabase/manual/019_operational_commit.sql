-- 019: One transaction per posted operational workflow.
-- Each function calls apply_stock_delta and writes the documents in the same
-- Postgres transaction. Apply this in the SQL editor before those writes are used.
-- Requires migration 015 (apply_stock_delta). Additive. Do not re-run older migrations.

do $$
begin
  if to_regprocedure('public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)') is null then
    raise exception '019 requires public.apply_stock_delta. Apply migration 015 first.';
  end if;
end $$;

create table if not exists sales_returns (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  sale_id uuid not null references sale_entries(id),
  product_id uuid not null references products(id),
  company_entity_id uuid references company_entities(id),
  customer_id uuid,
  quantity numeric not null,
  refund_amount numeric not null default 0,
  reason text not null,
  condition text not null default 'resellable',
  status text not null default 'posted',
  created_at timestamptz not null default now()
);

create index if not exists sales_returns_sale_idx on sales_returns(sale_id, product_id);
create index if not exists sales_returns_business_idx on sales_returns(business_group_id);

alter table sales_returns enable row level security;
drop policy if exists ops_sales_returns_select on sales_returns;
create policy ops_sales_returns_select on sales_returns
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

create or replace function public.commit_godown_transfer(
  p_business_group_id uuid,
  p_actor uuid,
  p_product_id uuid,
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_company_entity_id uuid,
  p_quantity numeric,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  movement_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from products
    where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;
  if not exists (
    select 1 from company_entities
    where id = p_company_entity_id and business_group_id = p_business_group_id
  ) then
    raise exception 'entity_outside_business';
  end if;

  perform public.apply_stock_delta(
    p_product_id, p_from_location_id, p_company_entity_id, -p_quantity,
    array['in_stock','reserved','in_production'], 'sold', null, null, null, null
  );
  perform public.apply_stock_delta(
    p_product_id, p_to_location_id, p_company_entity_id, p_quantity,
    array['in_stock'], 'in_stock', null, null, null, null
  );

  insert into inventory_movements (
    business_group_id, product_id, from_location_id, to_location_id, to_entity_id,
    movement_type, quantity, reason, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_from_location_id, p_to_location_id, p_company_entity_id,
    'transfer', p_quantity, coalesce(p_reason, 'Godown transfer'), p_actor, p_actor
  ) returning id into movement_id;

  update products
  set current_location_id = p_to_location_id, updated_at = now()
  where id = p_product_id;

  return jsonb_build_object('movementId', movement_id, 'productId', p_product_id, 'quantity', p_quantity);
end;
$$;

create or replace function public.commit_sale(
  p_business_group_id uuid,
  p_actor uuid,
  p_company_entity_id uuid,
  p_customer_name text,
  p_invoice_number text,
  p_sale_date date,
  p_total numeric,
  p_is_demo boolean,
  p_lines jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  sale_id uuid;
  line record;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'sale_requires_lines';
  end if;
  if not exists (
    select 1 from company_entities
    where id = p_company_entity_id and business_group_id = p_business_group_id
  ) then
    raise exception 'entity_outside_business';
  end if;

  for line in
    select * from jsonb_to_recordset(p_lines) as x(
      product_id uuid, quantity numeric, location_id uuid, rate numeric, discount numeric, line_total numeric
    )
  loop
    if line.quantity is null or line.quantity <= 0 or line.location_id is null then
      raise exception 'invalid_sale_line';
    end if;
    if not exists (
      select 1 from products
      where id = line.product_id and business_group_id = p_business_group_id
    ) then
      raise exception 'product_outside_business';
    end if;
    perform public.apply_stock_delta(
      line.product_id, line.location_id, p_company_entity_id, -line.quantity,
      array['in_stock','reserved'], 'sold', null, null, null, null
    );
  end loop;

  insert into sale_entries (
    business_group_id, company_entity_id, invoice_number, sale_date, total, status, customer_name, created_by
  ) values (
    p_business_group_id, p_company_entity_id, p_invoice_number, coalesce(p_sale_date, current_date),
    p_total, 'confirmed', coalesce(p_customer_name, 'Walk-in customer'), p_actor
  ) returning id into sale_id;

  for line in
    select * from jsonb_to_recordset(p_lines) as x(
      product_id uuid, quantity numeric, location_id uuid, rate numeric, discount numeric, line_total numeric
    )
  loop
    insert into sale_line_items (
      sale_entry_id, product_id, quantity, selling_price, discount, line_total
    ) values (
      sale_id, line.product_id, line.quantity, coalesce(line.rate, 0), coalesce(line.discount, 0), coalesce(line.line_total, 0)
    );
    insert into inventory_movements (
      business_group_id, product_id, from_location_id, movement_type, quantity, reason,
      related_entity_type, related_entity_id, authorized_by, created_by
    ) values (
      p_business_group_id, line.product_id, line.location_id, 'sale', line.quantity,
      'Sale ' || coalesce(p_invoice_number, sale_id::text),
      'sale_entry', sale_id, p_actor, p_actor
    );
  end loop;

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status
    ) values (
      p_business_group_id, p_company_entity_id, 'sale', 'sale_entry', sale_id,
      coalesce(p_sale_date, current_date), p_total, 'not_exported'
    );
  end if;

  return jsonb_build_object(
    'saleId', sale_id,
    'invoiceNumber', p_invoice_number,
    'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$$;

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
      internal_code text, item_master_id text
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

    perform public.apply_stock_delta(
      line.product_id, line.location_id, p_company_entity_id, line.quantity,
      array['in_stock'], 'in_stock', null, line.sku, line.barcode, line.rate
    );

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

create or replace function public.commit_job_issue(
  p_business_group_id uuid,
  p_actor uuid,
  p_product_id uuid,
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_company_entity_id uuid,
  p_quantity numeric,
  p_stage text,
  p_party_id uuid,
  p_slip_number text,
  p_instructions text,
  p_expected_return_date date,
  p_reason text,
  p_sku text,
  p_barcode text,
  p_rate numeric
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  job_id uuid;
  slip_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from products where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;
  if not exists (
    select 1 from company_entities where id = p_company_entity_id and business_group_id = p_business_group_id
  ) then
    raise exception 'entity_outside_business';
  end if;

  perform public.apply_stock_delta(
    p_product_id, p_from_location_id, p_company_entity_id, -p_quantity,
    array['in_stock','reserved'], 'sold', null, null, null, null
  );

  insert into inventory_units (
    product_id, company_entity_id, location_id, sku, barcode, quantity, status, cost_price, metadata
  ) values (
    p_product_id, p_company_entity_id, coalesce(p_to_location_id, p_from_location_id),
    coalesce(p_sku, 'job-' || left(p_product_id::text, 8)), p_barcode, p_quantity, 'in_production', p_rate, '{}'::jsonb
  );

  insert into production_jobs (
    business_group_id, product_id, stage, assigned_party_id, status, created_by
  ) values (
    p_business_group_id, p_product_id, coalesce(p_stage, 'embroidery'), p_party_id, 'sent', p_actor
  ) returning id into job_id;

  insert into job_issue_slips (
    job_id, slip_number, issued_to_party_id, product_id, quantity, instructions,
    expected_return_date, issued_by, issue_date
  ) values (
    job_id, p_slip_number, p_party_id, p_product_id, p_quantity,
    coalesce(p_instructions, 'Work as instructed.'), p_expected_return_date, p_actor, current_date
  ) returning id into slip_id;

  insert into inventory_movements (
    business_group_id, product_id, from_location_id, to_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_from_location_id, coalesce(p_to_location_id, p_from_location_id),
    'job_issue', p_quantity, coalesce(p_reason, 'Job issue'), 'production_job', job_id, p_actor, p_actor
  );

  return jsonb_build_object('jobId', job_id, 'slipId', slip_id, 'productId', p_product_id, 'quantity', p_quantity);
end;
$$;

create or replace function public.commit_job_receive(
  p_business_group_id uuid,
  p_actor uuid,
  p_product_id uuid,
  p_received_location_id uuid,
  p_from_location_id uuid,
  p_company_entity_id uuid,
  p_quantity numeric,
  p_job_id uuid,
  p_received_date date,
  p_quantity_rejected numeric,
  p_quality_status text,
  p_karigar_quoted_rate numeric,
  p_owner_agreed_rate numeric,
  p_notes text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  from_location uuid;
  receive_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from products where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;
  if p_job_id is not null and not exists (
    select 1 from production_jobs where id = p_job_id and business_group_id = p_business_group_id
  ) then
    raise exception 'job_outside_business';
  end if;

  select location_id into from_location
  from inventory_units
  where product_id = p_product_id and status = 'in_production' and quantity > 0
  order by (location_id = p_from_location_id) desc, created_at desc
  limit 1
  for update;

  if from_location is null then
    raise exception 'no_in_production_stock';
  end if;

  perform public.apply_stock_delta(
    p_product_id, from_location, p_company_entity_id, -p_quantity,
    array['in_production'], 'sold', null, null, null, null
  );
  perform public.apply_stock_delta(
    p_product_id, p_received_location_id, p_company_entity_id, p_quantity,
    array['in_stock'], 'in_stock', null, null, null, p_owner_agreed_rate
  );

  insert into job_receive_records (
    job_id, received_by, received_date, quantity_received, quantity_rejected,
    quality_status, karigar_quoted_rate, owner_agreed_rate, notes
  ) values (
    p_job_id, p_actor, coalesce(p_received_date, current_date), p_quantity, coalesce(p_quantity_rejected, 0),
    coalesce(p_quality_status, 'needs_review'), coalesce(p_karigar_quoted_rate, 0), coalesce(p_owner_agreed_rate, 0), p_notes
  ) returning id into receive_id;

  insert into inventory_movements (
    business_group_id, product_id, to_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_received_location_id, 'job_receive', p_quantity, 'Job receive',
    'job_receive_record', receive_id, p_actor, p_actor
  );

  return jsonb_build_object('receiveId', receive_id, 'productId', p_product_id, 'quantity', p_quantity);
end;
$$;

create or replace function public.commit_purchase_return(
  p_business_group_id uuid,
  p_actor uuid,
  p_product_id uuid,
  p_location_id uuid,
  p_company_entity_id uuid,
  p_quantity numeric,
  p_purchase_entry_id uuid,
  p_supplier_id uuid,
  p_reason text,
  p_total_amount numeric,
  p_is_demo boolean
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  return_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from purchase_entries
    where id = p_purchase_entry_id and business_group_id = p_business_group_id
  ) then
    raise exception 'purchase_outside_business';
  end if;
  if not exists (
    select 1 from products where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;

  perform public.apply_stock_delta(
    p_product_id, p_location_id, p_company_entity_id, -p_quantity,
    array['in_stock','reserved','in_production'], 'returned', null, null, null, null
  );

  insert into purchase_returns (
    purchase_entry_id, supplier_id, reason, status, total_amount, product_id, quantity
  ) values (
    p_purchase_entry_id, p_supplier_id, coalesce(p_reason, 'Purchase return'), 'posted',
    coalesce(p_total_amount, 0), p_product_id, p_quantity
  ) returning id into return_id;

  insert into inventory_movements (
    business_group_id, product_id, from_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_location_id, 'return', p_quantity,
    coalesce(p_reason, 'Purchase return'), 'purchase_return', return_id, p_actor, p_actor
  );

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status
    ) values (
      p_business_group_id, p_company_entity_id, 'return', 'purchase_return', return_id,
      current_date, coalesce(p_total_amount, 0), 'not_exported'
    );
  end if;

  return jsonb_build_object(
    'returnId', return_id, 'productId', p_product_id, 'quantity', p_quantity,
    'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$$;

create or replace function public.commit_sales_return(
  p_business_group_id uuid,
  p_actor uuid,
  p_product_id uuid,
  p_location_id uuid,
  p_company_entity_id uuid,
  p_quantity numeric,
  p_sale_id uuid,
  p_reason text,
  p_condition text,
  p_refund_amount numeric,
  p_is_demo boolean
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  return_id uuid;
  sold_qty numeric;
  already numeric;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from sale_entries
    where id = p_sale_id and business_group_id = p_business_group_id
  ) then
    raise exception 'sale_outside_business';
  end if;
  if not exists (
    select 1 from products where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;

  select coalesce(sum(quantity), 0) into sold_qty
  from sale_line_items
  where sale_entry_id = p_sale_id and product_id = p_product_id;
  if sold_qty <= 0 then
    raise exception 'sale_line_missing';
  end if;
  select coalesce(sum(quantity), 0) into already
  from sales_returns
  where sale_id = p_sale_id and product_id = p_product_id and status = 'posted';
  if already + p_quantity > sold_qty then
    raise exception 'return_exceeds_sale';
  end if;

  insert into sales_returns (
    business_group_id, sale_id, product_id, company_entity_id, quantity, refund_amount, reason, condition, status
  ) values (
    p_business_group_id, p_sale_id, p_product_id, p_company_entity_id, p_quantity,
    coalesce(p_refund_amount, 0), coalesce(p_reason, 'Sales return'), coalesce(p_condition, 'resellable'), 'posted'
  ) returning id into return_id;

  perform public.apply_stock_delta(
    p_product_id, p_location_id, p_company_entity_id, p_quantity,
    array['in_stock'], 'in_stock', null, null, null, null
  );

  insert into inventory_movements (
    business_group_id, product_id, to_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_location_id, 'return', p_quantity,
    coalesce(p_reason, 'Sales return'), 'sales_return', return_id, p_actor, p_actor
  );

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status, gst_fields
    ) values (
      p_business_group_id, p_company_entity_id, 'return', 'sales_return', return_id,
      current_date, coalesce(p_refund_amount, 0), 'not_exported',
      jsonb_build_object(
        'original_sale_id', p_sale_id,
        'product_id', p_product_id,
        'quantity', p_quantity,
        'reason', coalesce(p_reason, 'Sales return'),
        'condition', coalesce(p_condition, 'resellable')
      )
    );
  end if;

  return jsonb_build_object(
    'returnId', return_id, 'productId', p_product_id, 'quantity', p_quantity,
    'saleId', p_sale_id, 'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$$;

revoke all on function public.commit_godown_transfer(uuid, uuid, uuid, uuid, uuid, uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.commit_sale(uuid, uuid, uuid, text, text, date, numeric, boolean, jsonb) from public, anon, authenticated;
revoke all on function public.commit_purchase_inward(uuid, uuid, uuid, uuid, text, date, numeric, numeric, numeric, boolean, jsonb) from public, anon, authenticated;
revoke all on function public.commit_job_issue(uuid, uuid, uuid, uuid, uuid, uuid, numeric, text, uuid, text, text, date, text, text, text, numeric) from public, anon, authenticated;
revoke all on function public.commit_job_receive(uuid, uuid, uuid, uuid, uuid, uuid, numeric, uuid, date, numeric, text, numeric, numeric, text) from public, anon, authenticated;
revoke all on function public.commit_purchase_return(uuid, uuid, uuid, uuid, uuid, numeric, uuid, uuid, text, numeric, boolean) from public, anon, authenticated;
revoke all on function public.commit_sales_return(uuid, uuid, uuid, uuid, uuid, numeric, uuid, text, text, numeric, boolean) from public, anon, authenticated;

grant execute on function public.commit_godown_transfer(uuid, uuid, uuid, uuid, uuid, uuid, numeric, text) to service_role;
grant execute on function public.commit_sale(uuid, uuid, uuid, text, text, date, numeric, boolean, jsonb) to service_role;
grant execute on function public.commit_purchase_inward(uuid, uuid, uuid, uuid, text, date, numeric, numeric, numeric, boolean, jsonb) to service_role;
grant execute on function public.commit_job_issue(uuid, uuid, uuid, uuid, uuid, uuid, numeric, text, uuid, text, text, date, text, text, text, numeric) to service_role;
grant execute on function public.commit_job_receive(uuid, uuid, uuid, uuid, uuid, uuid, numeric, uuid, date, numeric, text, numeric, numeric, text) to service_role;
grant execute on function public.commit_purchase_return(uuid, uuid, uuid, uuid, uuid, numeric, uuid, uuid, text, numeric, boolean) to service_role;
grant execute on function public.commit_sales_return(uuid, uuid, uuid, uuid, uuid, numeric, uuid, text, text, numeric, boolean) to service_role;
