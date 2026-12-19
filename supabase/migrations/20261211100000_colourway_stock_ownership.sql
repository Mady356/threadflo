-- Colourway stock ownership (founder-approved direction, 11 Dec 2026): each sellable colourway owns its stock and the
-- parent design shows the sum of its colourways. Additive: no column changes, no new tables.
--
-- 1. A receipt partition whose colour (and size) names exactly one active colourway of the received design is
--    recorded on that colourway (products.parent_product_id = design). Anything else stays on the design as before.
-- 2. A design whose family has never held serialized (UF-) pieces is quantity-tracked: its colourway receipts become
--    quantity rows. Designs already identified piece by piece keep permanent UF- pieces, now on the colourway.
--    metadata.tracking_mode = 'quantity' | 'serialized' on the design overrides the inference.
-- 3. Existing in-stock design rows with an unambiguous colour label move to their colourway once (backfill below).
--    Ambiguous, blank or unmatched labels stay on the design, marked colourwayReview, for a person to review.
-- 4. Stock re-entering the shelf on a design (a legacy sale returned later) follows the same rule.
-- 5. A sale line bound to the catalogue accepts the configured catalogue price when its receipt has no preset.
-- Piece identity (barcode) never changes. The only product change allowed for a UF- piece is design -> its own
-- unambiguous colourway, and it is recorded on the piece as colourwayReassignedFrom.

create or replace function public.colourway_label(p_value text) returns text
language sql immutable set search_path = public as
$$ select lower(btrim(regexp_replace(coalesce(p_value, ''), '\s+', ' ', 'g'))) $$;

create or replace function public.colourway_variant_for(p_design uuid, p_colour text, p_size text)
returns uuid language plpgsql stable set search_path = public as $$
declare colour text := colourway_label(p_colour); size text := colourway_label(p_size); exact uuid[]; open uuid[];
begin
  if p_design is null or colour = '' then return null; end if;
  select coalesce(array_agg(c.id) filter (where colourway_label(c.metadata->>'size') = size), '{}'),
         coalesce(array_agg(c.id) filter (where colourway_label(c.metadata->>'size') = ''), '{}')
    into exact, open
  from products c
  where c.parent_product_id = p_design and c.status <> 'archived'
    and colourway_label(coalesce(nullif(c.metadata->>'colour', ''), c.color)) = colour;
  if cardinality(exact) = 1 then return exact[1]; end if;
  if cardinality(exact) = 0 and cardinality(open) = 1 then return open[1]; end if;
  return null;
end $$;

create or replace function public.colourway_quantity_tracked(p_design uuid)
returns boolean language sql stable set search_path = public as $$
  select case coalesce(d.metadata->>'tracking_mode', '')
    when 'quantity' then true
    when 'serialized' then false
    else exists(select 1 from products c where c.parent_product_id = d.id and c.status <> 'archived')
      and not exists(select 1 from inventory_units u
        where u.metadata->>'physicalIdentityVersion' = '1'
          and (u.product_id = d.id or u.product_id in (select c.id from products c where c.parent_product_id = d.id)))
  end
  from products d where d.id = p_design
$$;

create or replace function public.commit_purchase_inward(p_business_group_id uuid, p_actor uuid, p_company_entity_id uuid, p_supplier_id uuid, p_invoice_number text, p_invoice_date date, p_subtotal numeric, p_tax_total numeric, p_total numeric, p_is_demo boolean, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  purchase_id uuid;
  line record;
  line_id uuid;
  line_ids jsonb := '[]'::jsonb;
  qty_sum numeric := 0;
  parts jsonb; part jsonb; part_qty numeric; assigned numeric; part_held numeric; part_location uuid; counter numeric; colour text; first_product uuid; received numeric; held numeric; amount numeric; countable boolean; piece uuid; n integer;
  target uuid; part_countable boolean; quantity_mode boolean;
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
      internal_code text, item_master_id text, pending_details boolean, received_quantity numeric, held_quantity numeric, physical_identity boolean, receipt_partitions jsonb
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

    if not exists(select 1 from inventory_locations where id=line.location_id and company_entity_id=p_company_entity_id) then raise exception 'return_location_mismatch';end if;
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

    received:=coalesce(line.received_quantity,line.quantity);held:=coalesce(line.held_quantity,0);
    if received<0 or received>line.quantity or held<0 or held>received then raise exception 'invalid_received_quantity';end if;
    countable:=coalesce(line.physical_identity,false) and lower(coalesce(line.unit,'pcs')) in ('pc','pcs','piece','pieces');
    if countable and (received<>trunc(received) or held<>trunc(held) or received>10000) then raise exception 'invalid_piece_quantity';end if;

    parts:=coalesce(line.receipt_partitions,'[]'::jsonb);
    if jsonb_typeof(parts)<>'array' or jsonb_array_length(parts)>50 then raise exception 'invalid_receipt_partitions';end if;
    assigned:=0;counter:=0;
    if (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(parts)) then raise exception 'duplicate_receipt_partition';end if;
    for part in select value from jsonb_array_elements(parts) loop
      part_qty:=(part->>'quantity')::numeric;
      if coalesce(part->>'id','')='' or part_qty is null or part_qty<0 or part_qty<>round(part_qty,3) or length(coalesce(part->>'colour',''))>80 or length(coalesce(part->>'size',''))>80 or (part?'size' and jsonb_typeof(part->'size')<>'string') or countable and part_qty<>trunc(part_qty) then raise exception 'invalid_receipt_partition';end if;
      part_location:=coalesce(nullif(part->>'location','')::uuid,line.location_id);
      if not exists(select 1 from inventory_locations where id=part_location and company_entity_id=p_company_entity_id) then raise exception 'return_location_mismatch';end if;
      assigned:=assigned+part_qty;
    end loop;
    if assigned>received then raise exception 'receipt_partition_exceeds_received';end if;
    parts:=parts||jsonb_build_array(jsonb_build_object('id','unspecified','colour','','quantity',received-assigned,'location',line.location_id));
    -- Decided once per line, before any of its stock exists, so a receipt never mixes modes within one design.
    quantity_mode:=public.colourway_quantity_tracked(line.product_id);
    update purchase_line_items set metadata=coalesce(metadata,'{}')||jsonb_build_object('receipt_partitions',parts) where id=line_id;
    for part in select value from jsonb_array_elements(parts) loop
      part_qty:=(part->>'quantity')::numeric;if part_qty=0 then continue;end if;
      part_location:=coalesce(nullif(part->>'location','')::uuid,line.location_id);colour:=trim(coalesce(part->>'colour',''));
      part_held:=greatest(0,part_qty-greatest(0,received-held-counter));
      -- A colour (and size) naming exactly one active colourway of this design is that colourway's stock.
      target:=coalesce(public.colourway_variant_for(line.product_id,colour,part->>'size'),line.product_id);
      part_countable:=countable and not (target<>line.product_id and quantity_mode);
      if part_countable then
        for n in 1..part_qty::integer loop
          piece:=gen_random_uuid();
          insert into inventory_units(id,product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
          values(piece,target,part_location,p_company_entity_id,coalesce(line.sku,line.product_id::text),'UF-'||piece::text,1,
            case when n>part_qty-part_held then 'damaged' else 'in_stock' end,line.rate,
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'physicalIdentityVersion',1,'pieceColour',colour,'pieceSize',trim(coalesce(part->>'size','')),'pieceRevision',0,'receiptPartition',part->>'id')
            ||case when target<>line.product_id then jsonb_build_object('designId',line.product_id) else '{}'::jsonb end
            ||case when n>part_qty-part_held then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end loop;
      else
        for n in 1..2 loop
          amount:=case when n=1 then part_qty-part_held else part_held end;if amount<=0 then continue;end if;
          insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
          values(target,part_location,p_company_entity_id,coalesce(line.sku,line.product_id::text),line.barcode,amount,case when n=2 then 'damaged' else 'in_stock' end,line.rate,
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'pieceColour',colour,'pieceSize',trim(coalesce(part->>'size','')),'receiptPartition',part->>'id')
            ||case when target<>line.product_id then jsonb_build_object('designId',line.product_id) else '{}'::jsonb end
            ||case when n=2 then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end loop;
      end if;
      insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
      values(p_business_group_id,target,p_company_entity_id,part_location,'inward',part_qty,'Purchase '||coalesce(p_invoice_number,purchase_id::text),'purchase_entry',purchase_id,p_actor,p_actor);
      counter:=counter+part_qty;
    end loop;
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
$function$;

CREATE OR REPLACE FUNCTION public.guard_retail_piece()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
 -- The one permitted product change for a UF- piece: from its design to that design's unambiguous colourway.
 if old.metadata->>'physicalIdentityVersion'='1' and (new.barcode is distinct from old.barcode
   or (new.product_id is distinct from old.product_id and new.product_id is distinct from
       colourway_variant_for(old.product_id,old.metadata->>'pieceColour',coalesce(old.metadata->>'pieceSize',old.metadata->>'size')))
   or new.metadata->>'physicalIdentityVersion' is distinct from '1') then raise exception 'immutable_piece_identity';end if;
 if new.metadata->>'physicalIdentityVersion'='1' and (new.barcode is null or new.quantity not in (0,1)) then raise exception 'invalid_physical_piece';end if;
 return new;
end $function$;

create or replace function public.route_colourway_stock() returns trigger
language plpgsql set search_path = public as $$
declare colourway uuid;
begin
  if not ((tg_op = 'INSERT' and new.status in ('in_stock', 'damaged'))
       or (tg_op = 'UPDATE' and new.status = 'in_stock' and old.status is distinct from 'in_stock')) then return new; end if;
  if not exists(select 1 from products c where c.parent_product_id = new.product_id and c.status <> 'archived') then return new; end if;
  if new.metadata ? 'productionJob' or new.metadata ? 'reservation' then return new; end if;
  colourway := colourway_variant_for(new.product_id, new.metadata->>'pieceColour', coalesce(new.metadata->>'pieceSize', new.metadata->>'size'));
  if colourway is null then
    new.metadata := coalesce(new.metadata, '{}') || jsonb_build_object('colourwayReview', case
      when colourway_label(new.metadata->>'pieceColour') = '' then 'no_colour' else 'ambiguous_or_unmatched' end);
    return new;
  end if;
  new.metadata := (coalesce(new.metadata, '{}') - 'colourwayReview') || jsonb_build_object('designId', new.product_id, 'colourwayReassignedFrom', new.product_id);
  new.product_id := colourway;
  return new;
end $$;
drop trigger if exists route_colourway_stock on public.inventory_units;
create trigger route_colourway_stock before insert or update of status on public.inventory_units
for each row execute function public.route_colourway_stock();

-- One-time, idempotent backfill of stock already on a design. Returns what moved and what needs review.
create or replace function public.reassign_colourway_stock(p_group uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare moved integer := 0; review integer := 0; row record;
begin
  for row in
    select u.id, u.product_id, u.location_id, u.company_entity_id, u.quantity, d.business_group_id,
      colourway_variant_for(u.product_id, u.metadata->>'pieceColour', coalesce(u.metadata->>'pieceSize', u.metadata->>'size')) as colourway,
      colourway_label(u.metadata->>'pieceColour') = '' as no_colour
    from inventory_units u join products d on d.id = u.product_id
    where (p_group is null or d.business_group_id = p_group)
      and u.status in ('in_stock', 'damaged') and u.quantity > 0
      and not (u.metadata ? 'productionJob') and not (u.metadata ? 'reservation')
      and exists(select 1 from products c where c.parent_product_id = d.id and c.status <> 'archived')
    for update of u
  loop
    if row.colourway is null then
      update inventory_units set metadata = coalesce(metadata, '{}') || jsonb_build_object('colourwayReview',
        case when row.no_colour then 'no_colour' else 'ambiguous_or_unmatched' end) where id = row.id;
      review := review + 1;
      continue;
    end if;
    update inventory_units set product_id = row.colourway,
      metadata = (coalesce(metadata, '{}') - 'colourwayReview') || jsonb_build_object('designId', row.product_id, 'colourwayReassignedFrom', row.product_id)
    where id = row.id;
    insert into inventory_movements(business_group_id, product_id, to_entity_id, to_location_id, movement_type, quantity, reason, related_entity_type, related_entity_id)
    values (row.business_group_id, row.colourway, row.company_entity_id, row.location_id, 'adjustment', row.quantity,
      'Colourway assigned from design stock', 'colourway_reassignment', row.id);
    moved := moved + 1;
  end loop;
  return jsonb_build_object('moved', moved, 'needsReview', review);
end $$;

-- 5. Price: a sale line bound to the catalogue is checked against the receipt preset when the receipt has one, and
--    otherwise against the configured catalogue price: the colourway's own (Item Master, record, price column), then
--    its design's. Mirrors lib/threadflo/sales-pricing.ts catalogueSellingPrice. Issued invoices and deliberate
--    manager overrides are untouched; returns keep using the price on the original sale line.
create or replace function public.catalogue_selling_price(p_product uuid) returns numeric
language plpgsql stable security invoker set search_path = '' as $$
declare row public.products; rate numeric; hops integer := 0; raw text;
begin
  select * into row from public.products where id = p_product;
  while found and hops < 2 loop
    rate := null;
    if row.item_master_id is not null and to_regclass('public.item_masters') is not null then
      execute 'select (to_jsonb(m)->>''gst_inclusive_retail_rate'') from public.item_masters m where id = $1' into raw using row.item_master_id;
      if raw ~ '^\s*[0-9]+(\.[0-9]{1,2})?\s*$' then rate := raw::numeric; end if;
    end if;
    raw := row.metadata->>'gst_inclusive_retail_rate';
    if rate is null and raw ~ '^\s*[0-9]+(\.[0-9]{1,2})?\s*$' then rate := raw::numeric; end if;
    raw := to_jsonb(row)->>'price';
    if rate is null and raw ~ '^\s*[0-9]+(\.[0-9]{1,2})?\s*$' then rate := raw::numeric; end if;
    if rate is not null then return rate; end if;
    exit when row.parent_product_id is null;
    select * into row from public.products where id = row.parent_product_id;
    hops := hops + 1;
  end loop;
  return null;
end $$;
revoke all on function public.catalogue_selling_price(uuid) from public, anon, authenticated;
grant execute on function public.catalogue_selling_price(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.sales_v2_check_receipt_price()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare visit public.sales_visits;stock public.inventory_units;actor uuid;manager boolean;line jsonb:=new.snapshot;
 product jsonb;master jsonb;wholesale boolean;wholesale_preset numeric;expected numeric;
begin
 if coalesce((line->>'serviceOnly')::boolean,false) or nullif(line->>'stockId','') is null then return new;end if;
 select * into visit from public.sales_visits where id=new.visit_id;
 select e.actor_id into actor from public.sales_visit_events e where e.visit_id=new.visit_id and e.kind='confirm' order by e.created_at desc,e.id desc limit 1;
 select exists(select 1 from public.user_profiles p where p.user_id=actor and p.business_id=visit.business_id and lower(p.role) in ('owner','admin','manager')) into manager;
 select * into stock from public.inventory_units where id=(line->>'stockId')::uuid and product_id=new.product_id
  and company_entity_id=visit.company_entity_id and location_id=visit.location_id for share;
 if not found then raise exception 'selected_price_receipt_missing';end if;
 if line->>'priceKnown'='false' then raise exception 'selected_receipt_price_pending';end if;
 if line->>'priceOverridden'='true' and not manager then raise exception 'invoice_price_override_permission_required';end if;
 wholesale:=coalesce(visit.document#>>'{document,h,sale_type}','Retail')='Wholesale';
 -- A receipt preset wins; otherwise the colourway's configured price, then its design's.
 expected:=coalesce(stock.selling_price,public.catalogue_selling_price(new.product_id));
 if wholesale then
  select to_jsonb(p) into product from public.products p where p.id=new.product_id and p.business_group_id=visit.business_group_id;
  if nullif(product->>'item_master_id','') is not null and to_regclass('public.item_masters') is not null then
   execute 'select to_jsonb(m) from public.item_masters m where id=$1 and business_group_id=$2' into master using (product->>'item_master_id')::uuid,visit.business_group_id;
  end if;
  wholesale_preset:=coalesce(nullif(master->>'wholesale_rate','')::numeric,nullif(product->>'wholesale_rate','')::numeric);
  expected:=coalesce(wholesale_preset,expected);
 end if;
 if not manager and (expected is null or expected is distinct from (line->>'rate')::numeric or (wholesale and wholesale_preset is null)) then raise exception 'invoice_price_override_permission_required';end if;
 if line->>'priceBinding'='catalogue' and coalesce(line->>'priceOverridden','false')<>'true' and nullif(line->>'sourceSalesOrderId','') is null then
  if expected is null then raise exception 'selected_receipt_price_pending';end if;
  if expected is distinct from (line->>'rate')::numeric then raise exception 'selected_receipt_price_changed';end if;
 end if;
 return new;
end $function$;

revoke all on function public.reassign_colourway_stock(uuid) from public, anon, authenticated;
revoke all on function public.colourway_variant_for(uuid, text, text) from public, anon, authenticated;
revoke all on function public.colourway_quantity_tracked(uuid) from public, anon, authenticated;
revoke all on function public.route_colourway_stock() from public, anon, authenticated;
revoke all on function public.commit_purchase_inward(uuid, uuid, uuid, uuid, text, date, numeric, numeric, numeric, boolean, jsonb) from public, anon, authenticated;

select public.reassign_colourway_stock(null);
