-- Canonical Satvaseekr backend seed data for migration 004.

insert into business_groups (id, name) values
('00000000-0000-4000-8000-000000000001', 'Ambala Fashion')
on conflict (id) do nothing;

insert into company_entities (id, business_group_id, name, legal_name, entity_type, gstin, address, is_active) values
('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000001', 'Main Workshop', 'Ambala Fashion Workshop', 'production', '07AADCA1111A1Z1', 'Delhi Godown', true),
('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000001', 'Main Store', 'Ambala Fashion', 'retail', '07AABCP2222B1Z2', 'Main Store Floor', true)
on conflict (id) do nothing;

insert into users (id, name, phone, email, role, default_company_entity_id) values
('00000000-0000-4000-8000-000000000201', 'Meera Owner', '9810000000', 'owner@satvaseekr.test', 'owner', '00000000-0000-4000-8000-000000000101'),
('00000000-0000-4000-8000-000000000202', 'Warehouse User', '9810000001', 'warehouse@satvaseekr.test', 'warehouse', '00000000-0000-4000-8000-000000000101'),
('00000000-0000-4000-8000-000000000203', 'Design User', '9810000002', 'design@satvaseekr.test', 'designer', '00000000-0000-4000-8000-000000000101'),
('00000000-0000-4000-8000-000000000204', 'Sales User', '9810000003', 'sales@satvaseekr.test', 'salesperson', '00000000-0000-4000-8000-000000000102'),
('00000000-0000-4000-8000-000000000205', 'Accounts User', '9810000004', 'accounts@satvaseekr.test', 'accounts', '00000000-0000-4000-8000-000000000102')
on conflict (id) do nothing;

insert into entity_access (id, user_id, company_entity_id, access_role, permissions) values
('00000000-0000-4000-8000-000000000211', '00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000101', 'owner', '{"all": true}'),
('00000000-0000-4000-8000-000000000212', '00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000102', 'owner', '{"all": true}')
on conflict (id) do nothing;

insert into external_parties (id, business_group_id, name, party_type, phone, whatsapp, gstin, location, notes, metadata) values
('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000001', 'Rajesh Textiles', 'supplier', '9811111111', '9811111111', '07AAACR1111A1Z5', 'Delhi', 'Chanderi and saree supplier', '{"lead_time_days": 12}'),
('00000000-0000-4000-8000-000000000302', '00000000-0000-4000-8000-000000000001', 'Ramesh Karigar', 'karigar', '9822222222', '9822222222', null, 'Shahpur Jat', 'Zardozi and mukesh work', '{"reliability": 0.86}'),
('00000000-0000-4000-8000-000000000303', '00000000-0000-4000-8000-000000000001', 'Mehta Dyeing', 'dyer', '9833333333', '9833333333', null, 'Gandhi Nagar', 'Small batch dyeing', '{}'),
('00000000-0000-4000-8000-000000000304', '00000000-0000-4000-8000-000000000001', 'Sample Tailor', 'tailor', '9844444444', '9844444444', null, 'Lajpat Nagar', 'Blouse and lehenga alterations', '{}')
on conflict (id) do nothing;

insert into external_party_capabilities (external_party_id, capability_type, capability_name, notes) values
('00000000-0000-4000-8000-000000000302', 'craft', 'zardozi', 'Heavy occasion work'),
('00000000-0000-4000-8000-000000000302', 'craft', 'mukesh', 'Light scattered work'),
('00000000-0000-4000-8000-000000000304', 'garment', 'lehenga', 'Sampling and alteration'),
('00000000-0000-4000-8000-000000000301', 'fabric', 'chanderi', 'Supplier catalog')
on conflict do nothing;

insert into inventory_locations (id, business_group_id, company_entity_id, name, location_type, is_active) values
('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'Main Workshop Godown', 'godown', true),
('00000000-0000-4000-8000-000000000402', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000102', 'Main Store Floor', 'shop_floor', true),
('00000000-0000-4000-8000-000000000403', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'Transit', 'transit', true),
('00000000-0000-4000-8000-000000000404', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'With Karigar', 'external_party', true)
on conflict (id) do nothing;

insert into products (id, business_group_id, sku, title, product_type, category, status, origin_entity_id, current_entity_id, current_location_id, source_type, supplier_id, palki_sku, barcode, internal_code, notes, metadata) values
('00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000001', 'AMB-BLU-CH-001', 'Blue Chanderi Saree', 'saree', 'saree', 'ready', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000402', 'external_purchase', '00000000-0000-4000-8000-000000000301', 'AF-BLU-001', 'AF-BLU-001', 'AMB-RT-77', 'Moved Workshop to Store without losing lineage', '{"color_note": "blue", "price_band": "12000-18000"}'),
('00000000-0000-4000-8000-000000000502', '00000000-0000-4000-8000-000000000001', 'AMB-PNK-LH-001', 'Pink Lehenga Set', 'lehenga_set', 'lehenga', 'in_work', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000404', 'produced_in_house', null, null, null, 'AMB-LH-22', 'Parent set with blouse and dupatta components', '{"color_note": "rani pink", "price_band": "25000-45000"}'),
('00000000-0000-4000-8000-000000000503', '00000000-0000-4000-8000-000000000001', 'AMB-GRN-DP-001', 'Green Dupatta', 'dupatta', 'dupatta', 'active', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000401', 'external_purchase', '00000000-0000-4000-8000-000000000301', null, null, 'AMB-DP-10', 'Loose component sale supported', '{"color_note": "green", "price_band": "3000-6000"}'),
('00000000-0000-4000-8000-000000000504', '00000000-0000-4000-8000-000000000001', 'AMB-BLS-001', 'Blouse Component', 'blouse', 'blouse', 'active', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000401', 'produced_in_house', null, null, null, 'AMB-BL-1', 'Component stock item', '{}')
on conflict (id) do nothing;

insert into product_components (id, product_id, component_type, title, status, notes, metadata) values
('00000000-0000-4000-8000-000000000511', '00000000-0000-4000-8000-000000000501', 'body', 'Saree body', 'active', 'Blue chanderi body', '{"fabric": "chanderi"}'),
('00000000-0000-4000-8000-000000000512', '00000000-0000-4000-8000-000000000501', 'border', 'Gold border', 'active', 'Zari border', '{"work": "zari"}'),
('00000000-0000-4000-8000-000000000513', '00000000-0000-4000-8000-000000000502', 'lehenga', 'Pink lehenga', 'in_work', 'With karigar', '{}'),
('00000000-0000-4000-8000-000000000514', '00000000-0000-4000-8000-000000000502', 'dupatta', 'Set dupatta', 'in_stock', 'At Main Workshop', '{}')
on conflict (id) do nothing;

insert into product_attributes (product_id, component_id, attribute_type, attribute_value, source_type, human_verified) values
('00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000511', 'fabric', 'chanderi', 'human', true),
('00000000-0000-4000-8000-000000000501', null, 'occasion', 'wedding', 'human', true),
('00000000-0000-4000-8000-000000000502', '00000000-0000-4000-8000-000000000513', 'motif', 'floral', 'human', false)
on conflict do nothing;

insert into media_assets (id, business_group_id, uploaded_by, media_type, storage_url, purpose, source, metadata) values
('00000000-0000-4000-8000-000000000601', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000202', 'image', 'seed-evidence://invoice/rt-441', 'invoice', 'upload', '{"demo": true}'),
('00000000-0000-4000-8000-000000000602', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000204', 'image', 'seed-evidence://product/blue-chanderi', 'product_photo', 'camera', '{"demo": true}'),
('00000000-0000-4000-8000-000000000603', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000203', 'image', 'seed-evidence://khaka/pink-lehenga', 'khaka', 'camera', '{"demo": true}')
on conflict (id) do nothing;

insert into media_links (media_id, linked_entity_type, linked_entity_id, relationship_type, notes) values
('00000000-0000-4000-8000-000000000601', 'purchase_entry', '00000000-0000-4000-8000-000000000701', 'source_invoice', 'Invoice evidence'),
('00000000-0000-4000-8000-000000000602', 'product', '00000000-0000-4000-8000-000000000501', 'product_photo', 'Finished product evidence'),
('00000000-0000-4000-8000-000000000603', 'product', '00000000-0000-4000-8000-000000000502', 'khaka', 'Design evidence')
on conflict do nothing;

insert into purchase_entries (id, business_group_id, company_entity_id, supplier_id, invoice_number, invoice_date, gstin_supplier, gstin_buyer, subtotal, tax_total, total, status, source_media_id, raw_ocr_payload, normalized_payload, created_by) values
('00000000-0000-4000-8000-000000000701', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', 'RT-441', '2026-06-05', '07AAACR1111A1Z5', '07AADCA1111A1Z1', 22000, 2640, 24640, 'pending_review', '00000000-0000-4000-8000-000000000601', '{"status": "manual_fallback"}', '{"supplier": "Rajesh Textiles"}', '00000000-0000-4000-8000-000000000202')
on conflict (id) do nothing;

insert into purchase_line_items (purchase_entry_id, product_id, raw_description, normalized_description, supplier_code, internal_code, quantity, unit, rate, hsn_code, gst_rate, tax_amount, line_total, is_new_product, review_status) values
('00000000-0000-4000-8000-000000000701', '00000000-0000-4000-8000-000000000501', 'Blue chanderi saree', 'Blue Chanderi Saree', 'RT-BLU-77', 'AMB-RT-77', 1, 'pcs', 12000, '5407', 12, 1440, 13440, false, 'linked'),
('00000000-0000-4000-8000-000000000701', '00000000-0000-4000-8000-000000000503', 'Green dupatta', 'Green Dupatta', 'RT-GRN-10', 'AMB-DP-10', 1, 'pcs', 10000, '5407', 12, 1200, 11200, true, 'new_product_created')
on conflict do nothing;

insert into inventory_units (id, product_id, company_entity_id, location_id, sku, barcode, quantity, status, cost_price, selling_price, received_date, metadata) values
('00000000-0000-4000-8000-000000000801', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000402', 'AF-BLU-001', 'AF-BLU-001', 1, 'in_stock', 12000, 18000, '2026-06-05', '{}'),
('00000000-0000-4000-8000-000000000802', '00000000-0000-4000-8000-000000000502', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000404', 'AMB-LH-22', null, 1, 'in_production', 18000, 42000, null, '{}')
on conflict (id) do nothing;

insert into inventory_movements (id, business_group_id, product_id, from_entity_id, to_entity_id, from_location_id, to_location_id, movement_type, quantity, reason, created_by) values
('00000000-0000-4000-8000-000000000811', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000501', null, '00000000-0000-4000-8000-000000000101', null, '00000000-0000-4000-8000-000000000401', 'inward', 1, 'Purchase inward', '00000000-0000-4000-8000-000000000202'),
('00000000-0000-4000-8000-000000000812', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000402', 'inter_entity_sale', 1, 'Workshop to Store pricing pending', '00000000-0000-4000-8000-000000000201')
on conflict (id) do nothing;

insert into design_records (id, business_group_id, product_id, title, design_status, designer_id, notes, created_by) values
('00000000-0000-4000-8000-000000000901', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000502', 'Pink Lehenga Khaka', 'khaka', '00000000-0000-4000-8000-000000000203', 'Khaka ready for karigar', '00000000-0000-4000-8000-000000000203')
on conflict (id) do nothing;

insert into khaka_records (design_id, product_id, media_id, description, created_by) values
('00000000-0000-4000-8000-000000000901', '00000000-0000-4000-8000-000000000502', '00000000-0000-4000-8000-000000000603', 'Pink floral lehenga khaka photo', '00000000-0000-4000-8000-000000000203')
on conflict do nothing;

insert into production_jobs (id, business_group_id, product_id, component_id, stage, assigned_party_id, assigned_to, instructions_text, due_date, status, quoted_rate, agreed_rate, created_by) values
('00000000-0000-4000-8000-000000000911', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000502', '00000000-0000-4000-8000-000000000513', 'karigar', '00000000-0000-4000-8000-000000000302', 'Ramesh Karigar', 'Use khaka reference. Keep motif density medium.', '2026-06-10', 'sent', 3500, 3200, '00000000-0000-4000-8000-000000000202')
on conflict (id) do nothing;

insert into qc_records (business_group_id, product_id, production_job_id, issue_type, severity, description, detected_by, resolution_status) values
('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000502', '00000000-0000-4000-8000-000000000911', 'thread tension', 'medium', 'Check before payment', '00000000-0000-4000-8000-000000000202', 'open')
on conflict do nothing;

insert into customers (id, business_group_id, name, phone, location, notes, metadata) values
('00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000000001', 'Mrs Sharma', '9899999999', 'Delhi', 'Wedding shopper', '{"occasion": "wedding"}')
on conflict (id) do nothing;

insert into customer_interactions (business_group_id, customer_id, product_id, salesperson_id, interaction_type, reason, occasion, notes) values
('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000204', 'shown', null, 'wedding', 'Shown from visual catalog'),
('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000204', 'liked', null, 'wedding', 'Customer liked color')
on conflict do nothing;

insert into sale_entries (id, business_group_id, company_entity_id, customer_id, salesperson_id, invoice_number, sale_date, subtotal, discount_total, tax_total, total, status) values
('00000000-0000-4000-8000-000000001101', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000000204', 'AF-1001', '2026-06-06', 18000, 0, 900, 18900, 'draft')
on conflict (id) do nothing;

insert into sale_line_items (sale_entry_id, product_id, quantity, selling_price, discount, hsn_code, gst_rate, tax_amount, line_total) values
('00000000-0000-4000-8000-000000001101', '00000000-0000-4000-8000-000000000501', 1, 18000, 0, '5407', 5, 900, 18900)
on conflict do nothing;

insert into accounting_transactions (id, business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id, transaction_date, amount, gst_fields, export_status, warning_status) values
('00000000-0000-4000-8000-000000001201', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'purchase', 'purchase_entry', '00000000-0000-4000-8000-000000000701', '2026-06-05', 24640, '{"hsn": "5407", "tax_rate": 12}', 'not_exported', 'clear'),
('00000000-0000-4000-8000-000000001202', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000102', 'inter_entity_sale', 'inventory_movement', '00000000-0000-4000-8000-000000000812', '2026-06-06', 0, '{"warning": "transfer price pending"}', 'not_exported', 'needs_review')
on conflict (id) do nothing;

insert into accounting_warnings (business_group_id, company_entity_id, related_entity_type, related_entity_id, warning_type, severity, message) values
('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000102', 'accounting_transaction', '00000000-0000-4000-8000-000000001202', 'inter_entity_price_missing', 'high', 'Workshop to Store transfer price needs owner review')
on conflict do nothing;

insert into order_requests (id, business_group_id, company_entity_id, external_party_id, order_type, status, created_by) values
('00000000-0000-4000-8000-000000001301', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', 'reorder', 'sent', '00000000-0000-4000-8000-000000000201')
on conflict (id) do nothing;

insert into order_items (order_request_id, product_id, description, quantity_requested, expected_price, notes) values
('00000000-0000-4000-8000-000000001301', '00000000-0000-4000-8000-000000000501', 'Repeat blue chanderi saree', 3, 12000, 'WhatsApp preview generated')
on conflict do nothing;

insert into context_threads (id, business_group_id, thread_type, title, linked_entity_type, linked_entity_id, external_party_id, visibility, created_by) values
('00000000-0000-4000-8000-000000001401', '00000000-0000-4000-8000-000000000001', 'product', 'Blue Chanderi Saree thread', 'product', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000301', 'private_internal', '00000000-0000-4000-8000-000000000201'),
('00000000-0000-4000-8000-000000001402', '00000000-0000-4000-8000-000000000001', 'job', 'Ramesh Karigar job thread', 'production_job', '00000000-0000-4000-8000-000000000911', '00000000-0000-4000-8000-000000000302', 'private_internal', '00000000-0000-4000-8000-000000000202')
on conflict (id) do nothing;

insert into thread_messages (thread_id, sender_user_id, message_type, text, metadata) values
('00000000-0000-4000-8000-000000001401', '00000000-0000-4000-8000-000000000201', 'text', 'Supplier invoice photo uploaded. Confirm repeat rate before reorder.', '{}'),
('00000000-0000-4000-8000-000000001402', '00000000-0000-4000-8000-000000000202', 'text', 'Return photo required before payment.', '{}')
on conflict do nothing;

insert into legacy_erp_records (id, business_group_id, company_entity_id, legacy_system_name, legacy_record_id, record_type, raw_payload, linked_product_id, enrichment_status, notes) values
('00000000-0000-4000-8000-000000001501', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'OldERP', 'OLD-BLU-77', 'product', '{"old_sku": "OLD-BLU-77", "supplier": "Rajesh Textiles", "description": "blue chanderi"}', '00000000-0000-4000-8000-000000000501', 'partially_enriched', 'Reference only, not source of truth')
on conflict (id) do nothing;

insert into vocabulary_terms (business_group_id, category, canonical_name, description, status, metadata) values
('00000000-0000-4000-8000-000000000001', 'fabric', 'chanderi', 'Lightweight silk/cotton fabric', 'active', '{}'),
('00000000-0000-4000-8000-000000000001', 'technique', 'zardozi', 'Metallic embroidery work', 'active', '{}'),
('00000000-0000-4000-8000-000000000001', 'feedback_tag', 'too heavy', 'Customer rejection reason', 'active', '{}')
on conflict do nothing;

insert into business_settings (business_group_id, setting_key, setting_value) values
('00000000-0000-4000-8000-000000000001', 'dead_stock_threshold_days', '120'),
('00000000-0000-4000-8000-000000000001', 'stock_valuation_method', '"weighted_average"'),
('00000000-0000-4000-8000-000000000001', 'supplier_code_mapping_rules', '{"Rajesh Textiles": "AMB-RT-{code}"}')
on conflict (business_group_id, setting_key) do nothing;

insert into raw_data_events (business_group_id, entity_type, entity_id, event_type, actor_user_id, source, raw_payload, normalized_payload, active_phase, notes) values
('00000000-0000-4000-8000-000000000001', 'product', '00000000-0000-4000-8000-000000000501', 'seed_product_lifecycle_created', '00000000-0000-4000-8000-000000000201', 'seed_backend', '{"seed": true}', '{"status": "ready"}', 'internal', 'Seed product lifecycle event')
on conflict do nothing;

insert into activity_log (business_group_id, entity_type, entity_id, action, actor_user_id, summary, active_phase, message, event_type) values
('00000000-0000-4000-8000-000000000001', 'product', '00000000-0000-4000-8000-000000000501', 'seed_product_lifecycle_created', '00000000-0000-4000-8000-000000000201', 'Seed product lifecycle created', 'internal', 'Seed product lifecycle created', 'seed_product_lifecycle_created')
on conflict do nothing;
