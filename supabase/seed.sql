insert into companies (id, name, type) values
('00000000-0000-0000-0000-000000000001', 'Advayam by Palki', 'retail_manufacturer');

insert into users (id, company_id, name, role) values
('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Meera', 'owner'),
('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'Aarav', 'designer'),
('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'Nisha', 'stock'),
('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'Ritika', 'salesperson'),
('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001', 'Iqbal', 'manufacturer');

insert into suppliers_manufacturers (id, name, contact_name, phone, whatsapp, location, notes, avg_lead_time, reliability_score) values
('20000000-0000-0000-0000-000000000001', 'Kashi Zari House', 'Imran', '9876500011', '9876500011', 'Varanasi', 'Strong kadwa work', 18, 92),
('20000000-0000-0000-0000-000000000002', 'Rangrez Studio', 'Sonal', '9876500012', '9876500012', 'Jaipur', 'Fast dye matching', 7, 88),
('20000000-0000-0000-0000-000000000003', 'Noor Karigar Collective', 'Salim', '9876500013', '9876500013', 'Lucknow', 'Fine hand adda', 24, 81),
('20000000-0000-0000-0000-000000000004', 'Surat Silk Depot', 'Bhavesh', '9876500014', '9876500014', 'Surat', 'Catalogs twice weekly', 10, 76),
('20000000-0000-0000-0000-000000000005', 'Palki Finishing Unit', 'Iqbal', '9876500015', '9876500015', 'Delhi', 'In-house finishing', 5, 95);

insert into products (id, sku, title, category, status, origin_entity, current_entity, current_location, manufacturer_id, supplier_id, image_url, price, stock, occasion, fabric, color) values
('30000000-0000-0000-0000-000000000001', 'SAT-0001', 'Rani pink Banarasi Saree', 'Banarasi Saree', 'discover', 'Kashi Zari House', 'Kashi Zari House', 'Supplier feed', '20000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', 'https://source.unsplash.com/900x1100/?banarasi-saree&sig=1', 15500, 0, 'Wedding', 'Katan silk', 'Rani pink'),
('30000000-0000-0000-0000-000000000002', 'SAT-0002', 'Peacock teal Tissue Saree', 'Tissue Saree', 'sample_requested', 'Rangrez Studio', 'Production table', 'Production table', '20000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000002', 'https://source.unsplash.com/900x1100/?silk-saree&sig=2', 17900, 1, 'Reception', 'Organza', 'Peacock teal'),
('30000000-0000-0000-0000-000000000003', 'SAT-0003', 'Ivory gold Lehenga', 'Lehenga', 'in_production', 'Noor Karigar Collective', 'Noor Karigar Collective', 'Karigar', '20000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000003', 'https://source.unsplash.com/900x1100/?lehenga&sig=3', 39500, 1, 'Wedding', 'Raw silk', 'Ivory gold'),
('30000000-0000-0000-0000-000000000004', 'SAT-0004', 'Sindoor red Ghagra Set', 'Ghagra Set', 'in_stock', 'Surat Silk Depot', 'Advayam Flagship', 'Showroom rack A', '20000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000004', 'https://source.unsplash.com/900x1100/?embroidered-fabric&sig=4', 46700, 2, 'Trousseau', 'Velvet', 'Sindoor red'),
('30000000-0000-0000-0000-000000000005', 'SAT-0005', 'Mehendi green Anarkali Set', 'Anarkali Set', 'ordered', 'Palki Finishing Unit', 'Palki Finishing Unit', 'Finishing', '20000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000005', 'https://source.unsplash.com/900x1100/?indian-textile&sig=5', 25100, 0, 'Festive', 'Georgette', 'Mehendi green');

insert into product_components (id, product_id, component_type, notes) values
('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'body', 'Primary visual area'),
('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'border', 'Needs harmony check'),
('40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003', 'lehenga', 'Primary visual area'),
('40000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000003', 'dupatta', 'Needs harmony check');

insert into design_attributes (product_id, component_id, attribute_type, attribute_value, source_method, confidence_score, human_verified) values
('30000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'motif', 'floral jaal', 'ai', 0.72, false),
('30000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002', 'technique', 'zari', 'human', 1.0, true),
('30000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000003', 'motif', 'paisley', 'ai', 0.68, false);

insert into technical_fingerprints (product_id, image_id, component_bounding_boxes, motif_coordinates, density_vectors, color_vectors, harmony_scores, embedding_ref) values
('30000000-0000-0000-0000-000000000001', 'image-1', '{"body":[8,12,70,78],"border":[0,72,100,94]}', '[{"x":20,"y":30,"size":8}]', '[20,28,35,31]', '["Rani pink","#d79a2b"]', '{"body_border":84}', 'seed-embedding://1');

insert into harmony_matrices (product_id, component_a, component_b, color_delta, motif_family_match_score, technique_consistency_score, density_ratio, contrast_score, coherence_score) values
('30000000-0000-0000-0000-000000000001', 'body', 'border', 11, 84, 80, 1.1, 72, 82);

insert into production_jobs (product_id, stage, assigned_to, instructions_text, due_date, status, quoted_rate, agreed_rate) values
('30000000-0000-0000-0000-000000000003', 'karigar', 'Salim', 'Match border density and keep dupatta lighter.', current_date - interval '2 days', 'in_progress', 4200, 3900),
('30000000-0000-0000-0000-000000000005', 'finishing', 'Iqbal', 'Finish tassels and final press.', current_date + interval '3 days', 'pending', 900, 850);

insert into inventory_movements (product_id, from_location, to_location, movement_type, quantity, authorized_by) values
('30000000-0000-0000-0000-000000000004', 'Production', 'Showroom rack A', 'inward', 2, '10000000-0000-0000-0000-000000000003');

insert into orders (id, supplier_id, manufacturer_id, status, created_by) values
('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', 'draft', '10000000-0000-0000-0000-000000000001');

insert into order_items (order_id, product_id, quantity_requested, expected_price, notes) values
('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 3, 15500, 'Keep color close to catalog image.');

insert into customers (id, name, phone, occasion, budget_range, preferences) values
('60000000-0000-0000-0000-000000000001', 'Ananya', '9000000001', 'Wedding', '40k-80k', '{"color":"Ivory gold"}');

insert into customer_interactions (customer_id, product_id, salesperson_id, interaction_type, reason) values
('60000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000004', 'shown', null),
('60000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000004', 'liked', null);

insert into business_events (product_id, user_id, event_type, event_data) values
('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'discover_saved', '{"source":"supplier_feed"}'),
('30000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000004', 'customer_liked', '{"customer_id":"60000000-0000-0000-0000-000000000001"}');
