-- Scale: indexes for the bounded, paged reads that the device snapshot, record
-- links, Purchase source and transaction history use. Additive only; no data or
-- function changes. Each read below filtered or ordered on columns with no
-- index, so it scanned the whole table once per page or chunk.
--
-- Hosted note: plain CREATE INDEX holds a write lock for the build. At pilot
-- sizes that is milliseconds; for a large merchant, apply these with
-- CREATE INDEX CONCURRENTLY outside a transaction instead.

-- Child rows read by parent (snapshot, record links, purchase/sale detail).
create index if not exists sale_line_items_sale_entry_idx on public.sale_line_items (sale_entry_id);
create index if not exists purchase_line_items_purchase_entry_idx on public.purchase_line_items (purchase_entry_id);
create index if not exists sale_line_items_product_idx on public.sale_line_items (product_id);
create index if not exists purchase_line_items_product_idx on public.purchase_line_items (product_id);

-- Newest-first working-set pages: business, then (created_at desc, id).
create index if not exists products_group_recent_idx on public.products (business_group_id, created_at desc, id);
create index if not exists products_group_supplier_idx on public.products (business_group_id, supplier_id, created_at desc, id);
create index if not exists sale_entries_group_recent_idx on public.sale_entries (business_group_id, created_at desc, id);
create index if not exists purchase_entries_group_recent_idx on public.purchase_entries (business_group_id, created_at desc, id);
create index if not exists purchase_entries_group_supplier_idx on public.purchase_entries (business_group_id, supplier_id, created_at desc, id);
create index if not exists production_jobs_group_recent_idx on public.production_jobs (business_group_id, created_at desc, id);
create index if not exists inventory_movements_group_recent_idx on public.inventory_movements (business_group_id, created_at desc, id desc);
create index if not exists accounting_transactions_group_recent_idx on public.accounting_transactions (business_group_id, created_at desc, id);
create index if not exists media_assets_group_idx on public.media_assets (business_group_id, id);

-- Movements and accounting rows that belong to one record (record links).
create index if not exists inventory_movements_related_idx on public.inventory_movements (related_entity_id) where related_entity_id is not null;
create index if not exists accounting_transactions_related_idx on public.accounting_transactions (related_entity_id) where related_entity_id is not null;

-- Write path: route_colourway_stock (BEFORE INSERT on inventory_units) asks
-- whether the received product has colourway children. With no index on
-- parent_product_id, every stock row received scanned the whole products
-- table, so receiving a purchase got slower with every product in the catalogue.
create index if not exists products_parent_product_idx on public.products (parent_product_id) where parent_product_id is not null;
