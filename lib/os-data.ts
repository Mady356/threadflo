import type * as T from "@/lib/os-types";
import { productCodesFromId, seedProductId } from "@/lib/product-ids";

const now = "2026-06-05T09:00:00.000Z";

/** Standardized seed product ids — PRD-{ENTITY}-{CAT}-{SEQ4} */
export const SEED_PRODUCT_IDS = {
  blueSaree: seedProductId("ent-advayam", "saree", 1),
  raniGhagra: seedProductId("ent-advayam", "ghagra set", 1),
  ivoryLehenga: seedProductId("ent-advayam", "lehenga", 1),
  lotusBlouse: seedProductId("ent-palki", "blouse", 1),
  goldDupatta: seedProductId("ent-advayam", "dupatta", 1),
} as const;

const c1 = productCodesFromId(SEED_PRODUCT_IDS.blueSaree);
const c2 = productCodesFromId(SEED_PRODUCT_IDS.raniGhagra);
const c3 = productCodesFromId(SEED_PRODUCT_IDS.ivoryLehenga);
const c4 = productCodesFromId(SEED_PRODUCT_IDS.lotusBlouse);
const c5 = productCodesFromId(SEED_PRODUCT_IDS.goldDupatta);
export const businessGroup: T.BusinessGroup = { id: "grp-generic", name: "Ambala Fashion", business_type: "hybrid production + retail", created_at: now };
export const companyEntities: T.CompanyEntity[] = [
  { id: "ent-advayam", name: "Main Workshop", legal_name: "Ambala Fashion Workshop", entity_type: "production", gstin: "07AADCA1111A1Z1", owner_user_id: "u-owner", parent_group_id: "grp-generic", created_at: now },
  { id: "ent-palki", name: "Main Store", legal_name: "Ambala Fashion", entity_type: "retail", gstin: "07AADCP2222A1Z2", owner_user_id: "u-owner", parent_group_id: "grp-generic", created_at: now }
];
export const users: T.User[] = [
  { id: "u-owner", name: "Asha", phone: "9000000000", email: "owner@satvaseekr.local", role: "owner", default_company_entity_id: "ent-palki", created_at: now },
  { id: "u-designer", name: "Aarav", phone: "9000000001", email: "design@satvaseekr.local", role: "designer", default_company_entity_id: "ent-advayam", created_at: now },
  { id: "u-warehouse", name: "Nisha", phone: "9000000002", email: "godown@satvaseekr.local", role: "warehouse", default_company_entity_id: "ent-advayam", created_at: now },
  { id: "u-sales", name: "Ritika", phone: "9000000003", email: "sales@satvaseekr.local", role: "salesperson", default_company_entity_id: "ent-palki", created_at: now },
  { id: "u-accounts", name: "Dev", phone: "9000000004", email: "accounts@satvaseekr.local", role: "accounts", default_company_entity_id: "ent-palki", created_at: now }
];
export const entityAccess: T.EntityAccess[] = companyEntities.flatMap((entity) => users.map((user) => ({ id: `access-${entity.id}-${user.id}`, user_id: user.id, company_entity_id: entity.id, permissions: user.role === "owner" ? { view: true, edit: true, approve: true } : { view: true, edit: user.default_company_entity_id === entity.id, approve: false } })));
export const parties: T.ExternalParty[] = [
  { id: "party-supplier", name: "Rajesh Textiles", party_type: "supplier", phone: "9810000001", gstin: "07AAACR1111A1Z5", location: "Surat", notes: "Fabric supplier. WhatsApp stays external.", created_at: now },
  { id: "party-karigar", name: "Ramesh Karigar", party_type: "karigar", phone: "9810000002", location: "Lucknow", notes: "Zardozi, good turnaround.", created_at: now },
  { id: "party-tailor", name: "Mehta Tailors", party_type: "tailor", phone: "9810000003", location: "Delhi", notes: "Blouse and fitting work.", created_at: now },
  { id: "party-dyer", name: "Mehta Dyeing", party_type: "dyer", phone: "9810000004", location: "Jaipur", notes: "Color matching.", created_at: now },
  { id: "party-finisher", name: "Finishing Partner", party_type: "finisher", phone: "9810000005", location: "Delhi", notes: "Finishing and fall.", created_at: now },
  { id: "cust-sharma", name: "Mrs Sharma", party_type: "customer", phone: "9810000006", location: "Delhi", notes: "Wedding purchase, likes blue chanderi.", created_at: now }
];
export const locations: T.InventoryLocation[] = [
  { id: "loc-adv-godown", company_entity_id: "ent-advayam", name: "Main Godown", location_type: "godown" },
  { id: "loc-adv-job", company_entity_id: "ent-advayam", name: "Production Transit", location_type: "transit" },
  { id: "loc-palki-floor", company_entity_id: "ent-palki", name: "Main Store Floor", location_type: "shop_floor" },
  { id: "loc-palki-display", company_entity_id: "ent-palki", name: "Display Area", location_type: "display" }
];
export const products: T.Product[] = [
  { id: SEED_PRODUCT_IDS.blueSaree, title: "Blue Chanderi Saree", product_type: "saree", category: "saree", status: "in_stock", origin_entity_id: "ent-advayam", current_entity_id: "ent-palki", current_location_id: "loc-palki-display", parent_product_id: null, advayam_design_id: "des-1", palki_sku: c1.palkiSku, barcode: c1.barcode, supplier_id: "party-supplier", created_at: now, updated_at: now, color_note: "blue chanderi", price_band: "₹8k-₹15k" },
  { id: SEED_PRODUCT_IDS.raniGhagra, title: "Rani Ghagra Set", product_type: "set", category: "ghagra set", status: "in_production", origin_entity_id: "ent-advayam", current_entity_id: "ent-advayam", current_location_id: "loc-adv-job", parent_product_id: null, advayam_design_id: "des-2", palki_sku: c2.palkiSku, barcode: c2.barcode, supplier_id: "party-supplier", created_at: now, updated_at: now, color_note: "rani pink", price_band: "₹25k-₹50k" },
  { id: SEED_PRODUCT_IDS.ivoryLehenga, title: "Ivory Lehenga", product_type: "lehenga", category: "lehenga", status: "qc_pending", origin_entity_id: "ent-advayam", current_entity_id: "ent-advayam", current_location_id: "loc-adv-godown", parent_product_id: null, advayam_design_id: "des-3", palki_sku: c3.palkiSku, barcode: c3.barcode, supplier_id: "party-karigar", created_at: now, updated_at: now, color_note: "ivory gold", price_band: "₹60k+" },
  { id: SEED_PRODUCT_IDS.lotusBlouse, title: "Lotus Blouse", product_type: "blouse", category: "blouse", status: "in_stock", origin_entity_id: "ent-palki", current_entity_id: "ent-palki", current_location_id: "loc-palki-floor", parent_product_id: SEED_PRODUCT_IDS.blueSaree, advayam_design_id: "des-1", palki_sku: c4.palkiSku, barcode: c4.barcode, supplier_id: "party-tailor", created_at: now, updated_at: now, color_note: "lotus mauve", price_band: "₹2k-₹5k" },
  { id: SEED_PRODUCT_IDS.goldDupatta, title: "Gold Dupatta", product_type: "dupatta", category: "dupatta", status: "reserved", origin_entity_id: "ent-advayam", current_entity_id: "ent-palki", current_location_id: "loc-palki-floor", parent_product_id: SEED_PRODUCT_IDS.raniGhagra, advayam_design_id: "des-2", palki_sku: c5.palkiSku, barcode: c5.barcode, supplier_id: "party-supplier", created_at: now, updated_at: now, color_note: "antique gold", price_band: "₹5k-₹10k" }
];
export const components: T.ProductComponent[] = [
  { id: "comp-1-body", product_id: SEED_PRODUCT_IDS.blueSaree, component_type: "body", status: "ready", notes: "Blue chanderi body", created_at: now },
  { id: "comp-1-pallu", product_id: SEED_PRODUCT_IDS.blueSaree, component_type: "pallu", status: "ready", notes: "Finished pallu", created_at: now },
  { id: "comp-2-lehenga", product_id: SEED_PRODUCT_IDS.raniGhagra, component_type: "lehenga", status: "with karigar", notes: "Rani base", created_at: now },
  { id: "comp-2-dupatta", product_id: SEED_PRODUCT_IDS.raniGhagra, component_type: "dupatta", status: "dyer", notes: "Awaiting dye", created_at: now },
  { id: "comp-3-blouse", product_id: SEED_PRODUCT_IDS.ivoryLehenga, component_type: "blouse", status: "qc", notes: "Neckline issue", created_at: now }
];
export const media: T.ProductMedia[] = [
  { id: "media-inv-1", product_id: SEED_PRODUCT_IDS.blueSaree, media_type: "image", media_url: "mock://invoice/rajesh-001", purpose: "invoice", uploaded_by: "u-warehouse", uploaded_at: now, notes: "Supplier invoice photo" },
  { id: "media-prod-1", product_id: SEED_PRODUCT_IDS.blueSaree, media_type: "image", media_url: "mock://product/blue-saree", purpose: "product_photo", uploaded_by: "u-sales", uploaded_at: now, notes: "Finished product photo" },
  { id: "media-khaka-2", product_id: SEED_PRODUCT_IDS.raniGhagra, media_type: "image", media_url: "mock://khaka/rani-set", purpose: "khaka", uploaded_by: "u-designer", uploaded_at: now, notes: "Khaka photo" },
  { id: "media-job-3", product_id: SEED_PRODUCT_IDS.ivoryLehenga, media_type: "image", media_url: "mock://job/return-photo", purpose: "job_receive", uploaded_by: "u-warehouse", uploaded_at: now, notes: "Karigar return photo" },
  { id: "media-fit-1", product_id: SEED_PRODUCT_IDS.blueSaree, media_type: "image", media_url: "mock://customer/fitting", purpose: "customer_fitting", uploaded_by: "u-sales", uploaded_at: now, notes: "Customer fitting photo" }
];
export const purchases: T.PurchaseEntry[] = [
  { id: "pur-1", company_entity_id: "ent-advayam", supplier_id: "party-supplier", invoice_number: "RT-441", invoice_date: "2026-06-05", gstin_supplier: "07AAACR1111A1Z5", gstin_buyer: "07AADCA1111A1Z1", hsn_summary: { "5407": 12 }, subtotal: 22000, tax_total: 2640, total: 24640, status: "pending_review", source_media_id: "media-inv-1", raw_ocr_payload: {}, created_by: "u-warehouse", created_at: now }
];
export const purchaseLines: T.PurchaseLineItem[] = [
  { id: "pl-1", purchase_entry_id: "pur-1", product_id: SEED_PRODUCT_IDS.blueSaree, raw_description: "Blue chanderi saree", normalized_description: "Blue Chanderi Saree", supplier_code: "RT-BLU-77", internal_code: SEED_PRODUCT_IDS.blueSaree, quantity: 1, unit: "pcs", rate: 12000, hsn_code: "5407", gst_rate: 12, line_total: 13440, is_new_product: false },
  { id: "pl-2", purchase_entry_id: "pur-1", product_id: null, raw_description: "Gold dupatta", normalized_description: "Gold Dupatta", supplier_code: "RT-DUP-12", internal_code: "ADV-RT-12", quantity: 1, unit: "pcs", rate: 10000, hsn_code: "6214", gst_rate: 12, line_total: 11200, is_new_product: true }
];
export const inventoryUnits: T.InventoryUnit[] = products.map((p, i) => ({ id: `unit-${p.id}`, product_id: p.id, component_id: null, company_entity_id: p.current_entity_id, location_id: p.current_location_id || "loc-adv-godown", sku: p.palki_sku || `ADV-${i + 1}`, barcode: p.barcode, quantity: 1, status: p.status === "sold" ? "sold" : p.status === "in_production" ? "in_production" : "in_stock", cost_price: [12000, 22000, 39000, 1800, 4500][i], selling_price: [18500, 42000, 78000, 3500, 9000][i], received_date: "2026-06-05", created_at: now }));
export const movements: T.InventoryMovement[] = [
  { id: "mov-1", product_id: SEED_PRODUCT_IDS.blueSaree, from_entity_id: "ent-advayam", to_entity_id: "ent-palki", from_location_id: "loc-adv-godown", to_location_id: "loc-palki-display", movement_type: "inter_entity_sale", quantity: 1, reason: "Workshop finished product sent to store, transfer price pending", authorized_by: "u-owner", created_at: now },
  { id: "mov-2", product_id: SEED_PRODUCT_IDS.raniGhagra, from_entity_id: "ent-advayam", to_entity_id: "ent-advayam", from_location_id: "loc-adv-godown", to_location_id: "loc-adv-job", movement_type: "job_issue", quantity: 1, reason: "Sent to karigar", authorized_by: "u-warehouse", created_at: now }
];
export const designs: T.DesignRecord[] = [
  { id: "des-1", product_id: SEED_PRODUCT_IDS.blueSaree, title: "Blue chanderi wedding saree", design_status: "approved", notes: "Lineage retained from workshop to store", created_by: "u-designer", created_at: now },
  { id: "des-2", product_id: SEED_PRODUCT_IDS.raniGhagra, title: "Rani ghagra khaka", design_status: "khaka", notes: "Khaka photo attached", created_by: "u-designer", created_at: now },
  { id: "des-3", product_id: SEED_PRODUCT_IDS.ivoryLehenga, title: "Ivory lehenga", design_status: "sampling", notes: "QC pending", created_by: "u-designer", created_at: now }
];
export const khakas: T.KhakaRecord[] = [{ id: "khaka-1", design_id: "des-2", product_id: SEED_PRODUCT_IDS.raniGhagra, media_id: "media-khaka-2", description: "Rani set khaka", created_by: "u-designer", created_at: now }];
export const jobs: T.ProductionJob[] = [
  { id: "job-1", product_id: SEED_PRODUCT_IDS.raniGhagra, component_id: "comp-2-lehenga", stage: "karigar", assigned_party_id: "party-karigar", instructions_text: "Keep work medium weight. Photo before return.", reference_media_id: "media-khaka-2", due_date: "2026-06-04", status: "returned", quoted_rate: 4200, agreed_rate: 3900, quality_status: null, created_by: "u-designer", created_at: now },
  { id: "job-2", product_id: SEED_PRODUCT_IDS.ivoryLehenga, component_id: "comp-3-blouse", stage: "qc", assigned_party_id: "party-tailor", instructions_text: "Check neckline and fitting", due_date: "2026-06-06", status: "returned", quoted_rate: 900, agreed_rate: 850, quality_status: "needs check", created_by: "u-warehouse", created_at: now }
];
export const qcRecords: T.QCRecord[] = [{ id: "qc-1", product_id: SEED_PRODUCT_IDS.ivoryLehenga, component_id: "comp-3-blouse", production_job_id: "job-2", issue_type: "neckline mismatch", severity: "medium", description: "Human QC required before payment.", media_id: "media-job-3", detected_by: "u-warehouse", resolution_status: "open", created_at: now }];
export const saleEntries: T.SaleEntry[] = [{ id: "sale-1", company_entity_id: "ent-palki", customer_id: "cust-sharma", salesperson_id: "u-sales", invoice_number: "PK-1001", sale_date: "2026-06-05", subtotal: 18500, discount_total: 500, tax_total: 900, total: 18900, status: "draft", created_at: now }];
export const saleLines: T.SaleLineItem[] = [{ id: "sl-1", sale_entry_id: "sale-1", product_id: SEED_PRODUCT_IDS.blueSaree, component_id: null, quantity: 1, selling_price: 18500, discount: 500, hsn_code: "5407", gst_rate: 5, line_total: 18900 }];
export const interactions: T.CustomerInteraction[] = [
  { id: "ci-1", customer_id: "cust-sharma", product_id: SEED_PRODUCT_IDS.blueSaree, salesperson_id: "u-sales", interaction_type: "shown", occasion: "wedding", notes: "Sweta aunty wala blue chanderi", created_at: now },
  { id: "ci-2", customer_id: "cust-sharma", product_id: SEED_PRODUCT_IDS.blueSaree, salesperson_id: "u-sales", interaction_type: "liked", occasion: "wedding", notes: "Liked lightness", created_at: now },
  { id: "ci-3", customer_id: "cust-sharma", product_id: SEED_PRODUCT_IDS.goldDupatta, salesperson_id: "u-sales", interaction_type: "rejected", reason: "too expensive", occasion: "wedding", notes: "Family rejected", created_at: now }
];
export const orders: T.OrderRequest[] = [{ id: "ord-1", company_entity_id: "ent-advayam", external_party_id: "party-supplier", status: "sent", created_by: "u-owner", created_at: now }];
export const orderItems: T.OrderItem[] = [{ id: "oi-1", order_request_id: "ord-1", product_id: SEED_PRODUCT_IDS.blueSaree, description: "Repeat blue chanderi saree", quantity_requested: 2, expected_price: 12000, notes: "Generated WhatsApp preview available" }];
export const boards: T.MessageBoard[] = [
  { id: "board-supplier", company_entity_id: "ent-advayam", external_party_id: "party-supplier", board_name: "Rajesh Textiles", board_type: "internal", visibility: "private_internal", created_by: "u-owner", created_at: now },
  { id: "board-karigar", company_entity_id: "ent-advayam", external_party_id: "party-karigar", board_name: "Ramesh Karigar", board_type: "internal", visibility: "private_internal", created_by: "u-designer", created_at: now },
  { id: "board-customer", company_entity_id: "ent-palki", external_party_id: "cust-sharma", board_name: "Customer: Mrs Sharma", board_type: "internal", visibility: "private_internal", created_by: "u-sales", created_at: now }
];
export const boardMembers: T.BoardMember[] = boards.map((b) => ({ id: `bm-${b.id}`, board_id: b.id, user_id: "u-owner", permissions: { read: true, write: true } }));
export const boardMessages: T.BoardMessage[] = [
  { id: "msg-1", board_id: "board-supplier", sender_user_id: "u-owner", message_type: "text", text: "Invoice photo uploaded. Need confirm rate for blue chanderi.", linked_product_id: SEED_PRODUCT_IDS.blueSaree, linked_order_id: "ord-1", created_at: now },
  { id: "msg-2", board_id: "board-karigar", sender_user_id: "u-designer", message_type: "image", text: "Return photo received. QC pending.", media_id: "media-job-3", linked_product_id: SEED_PRODUCT_IDS.ivoryLehenga, linked_job_id: "job-2", created_at: now }
];
export const accounting: T.AccountingTransaction[] = [
  { id: "acct-1", company_entity_id: "ent-advayam", transaction_type: "purchase", related_entity_type: "purchase_entry", related_entity_id: "pur-1", transaction_date: "2026-06-05", debit_account: "Stock", credit_account: "Rajesh Textiles", amount: 24640, gst_fields: { gstin_supplier: "07AAACR1111A1Z5", hsn: "5407", taxable_value: 22000, cgst: 1320, sgst: 1320, total: 24640 }, export_status: "not_exported", created_at: now },
  { id: "acct-2", company_entity_id: "ent-palki", transaction_type: "inter_entity_sale", related_entity_type: "inventory_movement", related_entity_id: "mov-1", transaction_date: "2026-06-05", amount: 0, gst_fields: { warning: "transfer price pending" }, export_status: "not_exported", created_at: now }
];
export const legacy: T.LegacyERPRecord[] = [
  { id: "legacy-1", legacy_system_name: "old ERP", company_entity_id: "ent-palki", legacy_record_id: "OLD-1001", raw_payload: { item: "blue chanderi sweta aunty wala", rack: "display", old_sku: "BCH-1" }, imported_at: now, linked_product_id: SEED_PRODUCT_IDS.blueSaree, linked_design_id: "des-1", enrichment_status: "partially_enriched", notes: "Read-only lookup, not source of truth" },
  { id: "legacy-2", legacy_system_name: "Tally list", company_entity_id: "ent-advayam", legacy_record_id: "SUP-RAJ", raw_payload: { supplier: "Rajesh Textiles", balance: "unknown" }, imported_at: now, enrichment_status: "not_started", notes: "Supplier list import" }
];
export const rawEvents: T.RawDataEvent[] = [{ id: "raw-1", entity_type: "product", entity_id: SEED_PRODUCT_IDS.blueSaree, event_type: "seeded", actor_user_id: "u-owner", source: "seed", raw_payload: { product: SEED_PRODUCT_IDS.blueSaree }, normalized_payload: { status: "in_stock" }, notes: "Seed event", created_at: now }];
export const activity: T.ActivityLog[] = [{ id: "act-1", entity_type: "product", entity_id: SEED_PRODUCT_IDS.blueSaree, action: "seeded", actor_user_id: "u-owner", summary: "Product lineage seeded from workshop to store", created_at: now }];
