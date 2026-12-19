import { businessDateOf } from "@/lib/threadflo/business-calendar";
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
const b1 = "RJ-AV-SAR-1042-001";
const b2 = "RJ-AV-GHS-2210-001";
const b3 = "RK-AV-LEH-8840-001";
const b4 = "MT-AV-BLU-1042-001";
const b5 = "RJ-AV-DUP-2210-001";
const evidenceImage = (title: string, subtitle: string, fill: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="900" height="675" viewBox="0 0 900 675">
  <rect width="900" height="675" fill="#F7F3EA"/>
  <rect x="42" y="42" width="816" height="591" rx="34" fill="${fill}" opacity="0.16"/>
  <rect x="96" y="96" width="708" height="483" rx="28" fill="#FFFFFF"/>
  <text x="450" y="285" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="46" font-weight="700" fill="#211E19">${title}</text>
  <text x="450" y="346" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="24" font-weight="600" fill="#3F6F5A">${subtitle}</text>
  <path d="M280 430 C345 378 400 472 450 420 C512 357 579 466 628 420" fill="none" stroke="${fill}" stroke-width="18" stroke-linecap="round"/>
</svg>`)}`
export const businessGroup: T.BusinessGroup = { id: "grp-generic", name: "Ambala Fashion", business_type: "hybrid production + retail", created_at: now };
export const companyEntities: T.CompanyEntity[] = [
  { id: "ent-advayam", name: "Main Workshop", legal_name: "Ambala Fashion Workshop", entity_type: "production", gstin: "07AADCA1111A1Z1", owner_user_id: "u-owner", parent_group_id: "grp-generic", created_at: now },
  { id: "ent-palki", name: "Main Store", legal_name: "Ambala Fashion", entity_type: "retail", gstin: "07AADCP2222A1Z2", owner_user_id: "u-owner", parent_group_id: "grp-generic", created_at: now }
];
export const users: T.User[] = [
  { id: "u-owner", name: "Asha", phone: "9000000000", email: "owner@satvaseekr.local", role: "owner", default_company_entity_id: "ent-palki", created_at: now },
  { id: "u-admin", name: "Kabir", phone: "9000000005", email: "admin@satvaseekr.local", role: "admin", default_company_entity_id: "ent-palki", created_at: now },
  { id: "u-designer", name: "Aarav", phone: "9000000001", email: "design@satvaseekr.local", role: "designer", default_company_entity_id: "ent-advayam", created_at: now },
  { id: "u-warehouse", name: "Nisha", phone: "9000000002", email: "godown@satvaseekr.local", role: "warehouse", default_company_entity_id: "ent-advayam", created_at: now },
  { id: "u-production", name: "Farah", phone: "9000000006", email: "production@satvaseekr.local", role: "production_manager", default_company_entity_id: "ent-advayam", created_at: now },
  { id: "u-sales", name: "Anjali", phone: "9000000003", email: "sales@satvaseekr.local", role: "salesperson", default_company_entity_id: "ent-palki", created_at: now },
  { id: "u-accounts", name: "Kavita", phone: "9000000004", email: "accounts@satvaseekr.local", role: "accounts", default_company_entity_id: "ent-palki", created_at: now },
  { id: "u-karigar", name: "Ramesh", phone: "9810000002", email: "ramesh@satvaseekr.local", role: "karigar", default_company_entity_id: "ent-advayam", external_party_id: "party-karigar", created_at: now },
  { id: "u-tailor", name: "Mehta", phone: "9810000003", email: "tailor@satvaseekr.local", role: "tailor", default_company_entity_id: "ent-advayam", external_party_id: "party-tailor", created_at: now },
  { id: "u-dyer", name: "Mehta Dyeing", phone: "9810000004", email: "dyer@satvaseekr.local", role: "dyer", default_company_entity_id: "ent-advayam", external_party_id: "party-dyer", created_at: now },
  { id: "u-supplier", name: "Rajesh", phone: "9810000001", email: "supplier@satvaseekr.local", role: "supplier", default_company_entity_id: "ent-advayam", external_party_id: "party-supplier", created_at: now },
  { id: "u-manufacturer", name: "Sample Manufacturer", phone: "9810000008", email: "manufacturer@satvaseekr.local", role: "manufacturer", default_company_entity_id: "ent-advayam", external_party_id: "party-supplier", created_at: now },
  { id: "u-viewer", name: "Meera", phone: "9000000007", email: "viewer@satvaseekr.local", role: "viewer", default_company_entity_id: "ent-palki", created_at: now }
];
export const entityAccess: T.EntityAccess[] = companyEntities.flatMap((entity) => users.map((user) => ({ id: `access-${entity.id}-${user.id}`, user_id: user.id, company_entity_id: entity.id, permissions: user.role === "owner" ? { view: true, edit: true, approve: true } : { view: true, edit: user.default_company_entity_id === entity.id, approve: false } })));
export const parties: T.ExternalParty[] = [
  { id: "party-supplier", name: "Rajesh Textiles", party_type: "supplier", phone: "9810000001", gstin: "07AAACR1111A1Z5", location: "Surat", supplier_code: "RJ", known_supplier_prefixes: ["RT"], default_payment_terms: "30 days", notes: "Fabric supplier. WhatsApp stays external.", created_at: now },
  { id: "party-karigar", name: "Ramesh Karigar", party_type: "karigar", phone: "9810000002", location: "Lucknow", supplier_code: "RK", notes: "Zardozi, good turnaround.", created_at: now },
  { id: "party-tailor", name: "Mehta Tailors", party_type: "tailor", phone: "9810000003", location: "Delhi", supplier_code: "MT", notes: "Blouse and fitting work.", created_at: now },
  { id: "party-dyer", name: "Mehta Dyeing", party_type: "dyer", phone: "9810000004", location: "Jaipur", notes: "Color matching.", created_at: now },
  { id: "party-finisher", name: "Finishing Partner", party_type: "finisher", phone: "9810000005", location: "Delhi", notes: "Finishing and fall.", created_at: now },
  { id: "cust-sharma", name: "Mrs Sharma", party_type: "customer", phone: "9810000006", location: "Delhi", notes: "Wedding purchase, likes blue chanderi.", created_at: now }
];
export const customerPassports: T.CustomerPassport[] = [
  {
    id: "cp-cust-sharma",
    customer_id: "cust-sharma",
    business_group_id: businessGroup.id,
    display_name: "Mrs Sharma",
    primary_phone: "9810000006",
    status: "active",
    otp_verified_at: null,
    preferred_budget_min: 15000,
    preferred_budget_max: 50000,
    preferred_categories: ["saree", "dupatta"],
    preferred_colours: ["blue", "pastel"],
    preferred_fabrics: ["chanderi", "lightweight"],
    preferred_occasions: ["wedding"],
    fit_notes: "Prefers lightweight drape.",
    style_notes: "Likes soft blues and subtle zari.",
    internal_notes: "Family usually approves final choice.",
    created_at: now,
    updated_at: now,
  },
];
export const customerPreferences: T.CustomerPreference[] = [
  { id: "pref-sharma-budget", customer_passport_id: "cp-cust-sharma", preference_type: "budget", preference_value: "15000-50000", source: "salesperson", confidence: 0.9, created_at: now },
  { id: "pref-sharma-fabric", customer_passport_id: "cp-cust-sharma", preference_type: "fabric", preference_value: "chanderi", source: "inferred", confidence: 0.8, created_at: now },
];
export const customerAuthIdentities: T.CustomerAuthIdentity[] = [
  { id: "auth-cust-sharma", customer_id: "cust-sharma", phone: "9810000006", otp_verified_at: null, auth_provider_user_id: null, created_at: now },
];
export const discountRequests: T.DiscountRequest[] = [];
export const locations: T.InventoryLocation[] = [
  { id: "loc-adv-godown", company_entity_id: "ent-advayam", name: "Main Godown", location_type: "godown" },
  { id: "loc-adv-job", company_entity_id: "ent-advayam", name: "Production Transit", location_type: "transit" },
  { id: "loc-palki-floor", company_entity_id: "ent-palki", name: "Main Store Floor", location_type: "shop_floor" },
  { id: "loc-palki-display", company_entity_id: "ent-palki", name: "Display Area", location_type: "display" }
];
export const products: T.Product[] = [
  { id: SEED_PRODUCT_IDS.blueSaree, title: "Blue Chanderi Saree", product_type: "saree", category: "saree", status: "in_stock", origin_entity_id: "ent-advayam", current_entity_id: "ent-palki", current_location_id: "loc-palki-display", parent_product_id: null, advayam_design_id: "des-1", palki_sku: c1.palkiSku, barcode: b1, business_product_code: b1, supplier_item_code: "RT-BLU-77", supplier_item_description: "Blue chanderi saree", supplier_id: "party-supplier", supplier_code: "RJ", designer_id: "u-designer", designer_code: "AV", category_code: "SAR", design_number: "1042", piece_serial: "001", barcode_value: b1, qr_payload: `/products/${SEED_PRODUCT_IDS.blueSaree}?source=scan`, code_generation_status: "generated", created_at: now, updated_at: now, color_note: "blue chanderi", price_band: "₹8k-₹15k" },
  { id: SEED_PRODUCT_IDS.raniGhagra, title: "Rani Ghagra Set", product_type: "set", category: "ghagra set", status: "in_production", origin_entity_id: "ent-advayam", current_entity_id: "ent-advayam", current_location_id: "loc-adv-job", parent_product_id: null, advayam_design_id: "des-2", palki_sku: c2.palkiSku, barcode: b2, business_product_code: b2, supplier_item_code: "RT-GHS-2210", supplier_item_description: "Rani ghagra set", supplier_id: "party-supplier", supplier_code: "RJ", designer_id: "u-designer", designer_code: "AV", category_code: "GHS", design_number: "2210", piece_serial: "001", barcode_value: b2, qr_payload: `/products/${SEED_PRODUCT_IDS.raniGhagra}?source=scan`, code_generation_status: "generated", created_at: now, updated_at: now, color_note: "rani pink", price_band: "₹25k-₹50k" },
  { id: SEED_PRODUCT_IDS.ivoryLehenga, title: "Ivory Lehenga", product_type: "lehenga", category: "lehenga", status: "qc_pending", origin_entity_id: "ent-advayam", current_entity_id: "ent-advayam", current_location_id: "loc-adv-godown", parent_product_id: null, advayam_design_id: "des-3", palki_sku: c3.palkiSku, barcode: b3, business_product_code: b3, supplier_item_code: "RK-LEH-8840", supplier_item_description: "Ivory lehenga", supplier_id: "party-karigar", supplier_code: "RK", designer_id: "u-designer", designer_code: "AV", category_code: "LEH", design_number: "8840", piece_serial: "001", barcode_value: b3, qr_payload: `/products/${SEED_PRODUCT_IDS.ivoryLehenga}?source=scan`, code_generation_status: "generated", created_at: now, updated_at: now, color_note: "ivory gold", price_band: "₹60k+" },
  { id: SEED_PRODUCT_IDS.lotusBlouse, title: "Lotus Blouse", product_type: "blouse", category: "blouse", status: "in_stock", origin_entity_id: "ent-palki", current_entity_id: "ent-palki", current_location_id: "loc-palki-floor", parent_product_id: SEED_PRODUCT_IDS.blueSaree, advayam_design_id: "des-1", palki_sku: c4.palkiSku, barcode: b4, business_product_code: b4, supplier_item_code: "MT-BLU-1042", supplier_item_description: "Lotus blouse", supplier_id: "party-tailor", supplier_code: "MT", designer_id: "u-designer", designer_code: "AV", category_code: "BLU", design_number: "1042", piece_serial: "001", barcode_value: b4, qr_payload: `/products/${SEED_PRODUCT_IDS.lotusBlouse}?source=scan`, code_generation_status: "generated", created_at: now, updated_at: now, color_note: "lotus mauve", price_band: "₹2k-₹5k" },
  { id: SEED_PRODUCT_IDS.goldDupatta, title: "Gold Dupatta", product_type: "dupatta", category: "dupatta", status: "reserved", origin_entity_id: "ent-advayam", current_entity_id: "ent-palki", current_location_id: "loc-palki-floor", parent_product_id: SEED_PRODUCT_IDS.raniGhagra, advayam_design_id: "des-2", palki_sku: c5.palkiSku, barcode: b5, business_product_code: b5, supplier_item_code: "RT-DUP-12", supplier_item_description: "Gold dupatta", supplier_id: "party-supplier", supplier_code: "RJ", designer_id: "u-designer", designer_code: "AV", category_code: "DUP", design_number: "2210", piece_serial: "001", barcode_value: b5, qr_payload: `/products/${SEED_PRODUCT_IDS.goldDupatta}?source=scan`, code_generation_status: "generated", created_at: now, updated_at: now, color_note: "antique gold", price_band: "₹5k-₹10k" }
];
export const components: T.ProductComponent[] = [
  { id: "comp-1-body", product_id: SEED_PRODUCT_IDS.blueSaree, component_type: "body", status: "ready", notes: "Blue chanderi body", created_at: now },
  { id: "comp-1-pallu", product_id: SEED_PRODUCT_IDS.blueSaree, component_type: "pallu", status: "ready", notes: "Finished pallu", created_at: now },
  { id: "comp-2-lehenga", product_id: SEED_PRODUCT_IDS.raniGhagra, component_type: "lehenga", status: "with karigar", notes: "Rani base", created_at: now },
  { id: "comp-2-dupatta", product_id: SEED_PRODUCT_IDS.raniGhagra, component_type: "dupatta", status: "dyer", notes: "Awaiting dye", created_at: now },
  { id: "comp-3-blouse", product_id: SEED_PRODUCT_IDS.ivoryLehenga, component_type: "blouse", status: "qc", notes: "Neckline issue", created_at: now }
];
export const media: T.ProductMedia[] = [
  { id: "media-inv-1", product_id: SEED_PRODUCT_IDS.blueSaree, media_type: "image", media_url: evidenceImage("Invoice Evidence", "Rajesh Textiles RT-441", "#3F6F5A"), purpose: "invoice", uploaded_by: "u-warehouse", uploaded_at: now, notes: "Supplier invoice photo" },
  { id: "media-prod-1", product_id: SEED_PRODUCT_IDS.blueSaree, media_type: "image", media_url: evidenceImage("Finished Product", "Blue Chanderi Saree", "#3F6F5A"), purpose: "product_photo", uploaded_by: "u-sales", uploaded_at: now, notes: "Finished product photo" },
  { id: "media-khaka-2", product_id: SEED_PRODUCT_IDS.raniGhagra, media_type: "image", media_url: evidenceImage("Khaka Photo", "Rani Ghagra Set", "#9A7A43"), purpose: "khaka", uploaded_by: "u-designer", uploaded_at: now, notes: "Khaka photo" },
  { id: "media-job-3", product_id: SEED_PRODUCT_IDS.ivoryLehenga, media_type: "image", media_url: evidenceImage("Job Receive", "Ivory Lehenga return", "#963A2F"), purpose: "job_receive", uploaded_by: "u-warehouse", uploaded_at: now, notes: "Karigar return photo" },
  { id: "media-fit-1", product_id: SEED_PRODUCT_IDS.blueSaree, media_type: "image", media_url: evidenceImage("Customer Fitting", "Blue Chanderi Saree", "#3F6F5A"), purpose: "customer_fitting", uploaded_by: "u-sales", uploaded_at: now, notes: "Customer fitting photo" }
];
export const purchases: T.PurchaseEntry[] = [
  { id: "pur-1", company_entity_id: "ent-advayam", supplier_id: "party-supplier", invoice_number: "RT-441", invoice_date: "2026-06-05", gstin_supplier: "07AAACR1111A1Z5", gstin_buyer: "07AADCA1111A1Z1", hsn_summary: { "5407": 12 }, subtotal: 22000, tax_total: 2640, total: 24640, status: "pending_review", source_media_id: "media-inv-1", raw_ocr_payload: {}, created_by: "u-warehouse", created_at: now }
];
export const purchaseLines: T.PurchaseLineItem[] = [
  { id: "pl-1", purchase_entry_id: "pur-1", product_id: SEED_PRODUCT_IDS.blueSaree, raw_description: "Blue chanderi saree", normalized_description: "Blue Chanderi Saree", supplier_code: "RJ", supplier_item_code: "RT-BLU-77", supplier_item_description: "Blue chanderi saree", internal_code: b1, mapped_product_passport_id: SEED_PRODUCT_IDS.blueSaree, mapped_business_product_code: b1, quantity: 1, unit: "pcs", rate: 12000, hsn_code: "5407", gst_rate: 12, line_total: 13440, is_new_product: false },
  { id: "pl-2", purchase_entry_id: "pur-1", product_id: null, raw_description: "Gold dupatta", normalized_description: "Gold Dupatta", supplier_code: "RJ", supplier_item_code: "RT-DUP-12", supplier_item_description: "Gold dupatta", internal_code: "ADV-RT-12", quantity: 1, unit: "pcs", rate: 10000, hsn_code: "6214", gst_rate: 12, line_total: 11200, is_new_product: true }
];
export const inventoryUnits: T.InventoryUnit[] = products.map((p, i) => ({ id: `unit-${p.id}`, product_id: p.id, component_id: null, company_entity_id: p.current_entity_id, location_id: p.current_location_id || "loc-adv-godown", sku: p.business_product_code || p.palki_sku || `ADV-${i + 1}`, barcode: p.barcode_value || p.barcode, quantity: 1, status: p.status === "sold" ? "sold" : p.status === "in_production" ? "in_production" : "in_stock", cost_price: [12000, 22000, 39000, 1800, 4500][i], selling_price: [18500, 42000, 78000, 3500, 9000][i], received_date: "2026-06-05", created_at: now }));
const stageForSeedProduct = (product: T.Product): T.ProductVersionStage => {
  if (product.category === "fabric") return "raw_fabric";
  if (product.status === "in_production") return "embroidered_fabric";
  if (product.status === "qc_pending") return "stitched_garment";
  if (product.status === "sold") return "sold";
  if (product.status === "returned") return "returned";
  return product.current_entity_id === "ent-palki" ? "ready_for_sale" : "finished_good";
};
export const productVersions: T.ProductVersion[] = products.map((product, index) => {
  const unit = inventoryUnits.find((item) => item.product_id === product.id);
  const photo = media.find((item) => item.product_id === product.id && item.media_type === "image");
  return {
    id: `ver-${product.id}-1`,
    product_passport_id: product.id,
    version_number: 1,
    stage: stageForSeedProduct(product),
    name: product.title,
    photo_url: photo?.media_url || null,
    location: product.current_location_id || unit?.location_id || null,
    quantity: unit?.quantity || 1,
    unit: "pcs",
    original_quantity: unit?.quantity || 1,
    available_quantity: unit?.quantity || 1,
    issued_quantity: product.status === "in_production" ? 1 : 0,
    consumed_quantity: 0,
    created_at: product.created_at,
    created_by: "u-warehouse",
    source_version_id: null,
    linked_job_issue_id: product.status === "in_production" ? "jis-seed-job-1" : null,
    linked_job_receive_id: product.status === "qc_pending" ? "jrr-seed-job-2" : null,
    notes: index === 0 ? "Seed passport version; lineage continues from intake through sale." : "Seed passport version.",
  };
});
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
export const saleEntries: T.SaleEntry[] = [{ id: "sale-1", company_entity_id: "ent-palki", customer_id: "cust-sharma", customer_passport_id: "cp-cust-sharma", salesperson_id: "u-sales", invoice_number: "PK-1001", sale_date: "2026-06-05", subtotal: 18500, discount_total: 500, tax_total: 900, total: 18900, status: "draft", created_at: now }];
export const saleLines: T.SaleLineItem[] = [{ id: "sl-1", sale_entry_id: "sale-1", product_id: SEED_PRODUCT_IDS.blueSaree, component_id: null, quantity: 1, selling_price: 18500, discount: 500, hsn_code: "5407", gst_rate: 5, line_total: 18900 }];
export const interactions: T.CustomerInteraction[] = [
  { id: "ci-1", customer_id: "cust-sharma", customer_passport_id: "cp-cust-sharma", product_id: SEED_PRODUCT_IDS.blueSaree, salesperson_id: "u-sales", interaction_type: "shown", occasion: "wedding", notes: "Sweta aunty wala blue chanderi", created_at: now },
  { id: "ci-2", customer_id: "cust-sharma", customer_passport_id: "cp-cust-sharma", product_id: SEED_PRODUCT_IDS.blueSaree, salesperson_id: "u-sales", interaction_type: "liked", occasion: "wedding", notes: "Liked lightness", created_at: now },
  { id: "ci-3", customer_id: "cust-sharma", customer_passport_id: "cp-cust-sharma", product_id: SEED_PRODUCT_IDS.goldDupatta, salesperson_id: "u-sales", interaction_type: "rejected", reason: "too expensive", occasion: "wedding", notes: "Family rejected", created_at: now }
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

const personAvatar = (name: string, fill: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <rect width="400" height="400" rx="96" fill="#F7F3EA"/>
  <circle cx="200" cy="164" r="74" fill="${fill}" opacity="0.24"/>
  <path d="M82 352c18-78 71-122 118-122s100 44 118 122" fill="${fill}" opacity="0.18"/>
  <text x="200" y="220" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="88" font-weight="800" fill="#211E19">${name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</text>
</svg>`)}`

const roleCategoryForRole = (role: string): T.PersonRoleCategory => {
  if (["owner", "admin", "manager", "designer", "production_manager"].includes(role)) return "owner";
  if (role === "warehouse") return "warehouse";
  if (["karigar", "tailor", "dyer", "finisher"].includes(role)) return "production_partner";
  if (role === "salesperson") return "salesperson";
  if (role === "accounts") return "accounts";
  if (["supplier", "manufacturer"].includes(role)) return "supplier_manufacturer";
  return "viewer";
};

const roleCategoryForParty = (partyType: T.PartyType): T.PersonRoleCategory => {
  if (["karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop"].includes(partyType)) return "production_partner";
  if (["supplier", "manufacturer"].includes(partyType)) return "supplier_manufacturer";
  if (partyType === "customer") return "salesperson";
  return "viewer";
};

const accessLevelForRole = (role: string) => {
  if (["owner", "admin"].includes(role)) return "full";
  if (["manager", "purchase", "production_manager", "designer"].includes(role)) return "operations";
  if (role === "accounts") return "accounts";
  if (role === "warehouse") return "operations";
  if (["karigar", "tailor", "dyer", "finisher"].includes(role)) return "assigned_work_only";
  if (role === "salesperson") return "sales_floor";
  if (["supplier", "manufacturer"].includes(role)) return "supplier_portal";
  return "read_only";
};

const partyUserIds = new Set(users.map((user) => user.external_party_id).filter(Boolean));

export const personProfiles: T.PersonProfile[] = [
  ...users.map((user, index) => {
    const party = user.external_party_id ? parties.find((item) => item.id === user.external_party_id) : null;
    const roleCategory = roleCategoryForRole(user.role);
    return {
      id: `person-${user.id}`,
      linked_user_id: user.id,
      linked_external_party_id: party?.id || null,
      business_group_id: businessGroup.id,
      name: user.name,
      photo_url: personAvatar(user.name, ["#3F6F5A", "#3F6F5A", "#9A7A43", "#963A2F"][index % 4]),
      phone: user.phone || party?.phone || null,
      role_label: user.role,
      role_category: roleCategory,
      entity_id: user.default_company_entity_id,
      access_level: accessLevelForRole(user.role),
      status: "active" as const,
      joined_or_added_date: now.slice(0, 10),
      notes: party?.notes || `${user.name} uses the ${user.role.replaceAll("_", " ")} workspace.`,
      payment_terms: roleCategory === "production_partner" ? "Weekly settlement after job receive and QC." : roleCategory === "supplier_manufacturer" ? "As per purchase invoice and agreed credit days." : null,
      metadata: { source: "seed_user", external_party_type: party?.party_type || null },
      created_at: now,
      updated_at: now,
    };
  }),
  ...parties.filter((party) => !partyUserIds.has(party.id)).map((party, index) => ({
    id: `person-${party.id}`,
    linked_user_id: null,
    linked_external_party_id: party.id,
    business_group_id: businessGroup.id,
    name: party.name,
    photo_url: personAvatar(party.name, ["#3F6F5A", "#3F6F5A", "#9A7A43", "#963A2F"][index % 4]),
    phone: party.phone || null,
    role_label: party.party_type === "customer" ? "customer" : `${party.party_type} contact`,
    role_category: roleCategoryForParty(party.party_type),
    entity_id: null,
    access_level: party.party_type === "customer" ? "relationship_record" : "external_profile",
    status: "active" as const,
    joined_or_added_date: businessDateOf(party.created_at),
    notes: party.notes,
    payment_terms: ["karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop"].includes(party.party_type) ? "Settlement after receive and owner approval." : null,
    metadata: { source: "seed_external_party", party_type: party.party_type },
    created_at: now,
    updated_at: now,
  })),
];

const personIdForUser = (userId: string) => personProfiles.find((profile) => profile.linked_user_id === userId)?.id || `person-${userId}`;
const personIdForParty = (partyId: string) => personProfiles.find((profile) => profile.linked_external_party_id === partyId)?.id || `person-${partyId}`;

export const personDocuments: T.PersonDocument[] = [
  { id: "pdoc-owner-id", person_profile_id: personIdForUser("u-owner"), document_type: "id_card", document_number: "OWNER-001", media_id: null, verified: true, created_at: now },
  { id: "pdoc-warehouse-id", person_profile_id: personIdForUser("u-warehouse"), document_type: "id_card", document_number: "OPS-002", media_id: null, verified: true, created_at: now },
  { id: "pdoc-sales-id", person_profile_id: personIdForUser("u-sales"), document_type: "id_card", document_number: "SALE-003", media_id: null, verified: true, created_at: now },
  { id: "pdoc-karigar-pan", person_profile_id: personIdForParty("party-karigar"), document_type: "pan", document_number: "ABCDE1234F", media_id: null, verified: false, created_at: now },
  { id: "pdoc-supplier-gstin", person_profile_id: personIdForParty("party-supplier"), document_type: "gstin", document_number: "07AAACR1111A1Z5", media_id: null, verified: true, created_at: now },
  { id: "pdoc-tailor-contract", person_profile_id: personIdForParty("party-tailor"), document_type: "contract", document_number: "TAILOR-RET-26", media_id: null, verified: false, created_at: now },
];

export const personCapabilities: T.PersonCapability[] = [
  { id: "pcap-karigar-zardozi", person_profile_id: personIdForParty("party-karigar"), capability_type: "work_type", capability_name: "Zardozi", notes: "Best for medium-heavy lehenga work.", created_at: now },
  { id: "pcap-karigar-mukesh", person_profile_id: personIdForParty("party-karigar"), capability_type: "work_type", capability_name: "Mukesh", notes: "Owner review recommended for dense work.", created_at: now },
  { id: "pcap-tailor-blouse", person_profile_id: personIdForParty("party-tailor"), capability_type: "garment", capability_name: "Blouse fitting", notes: "Handles alterations and neckline corrections.", created_at: now },
  { id: "pcap-dyer-color", person_profile_id: personIdForParty("party-dyer"), capability_type: "process", capability_name: "Color matching", notes: "Send clear reference photo.", created_at: now },
  { id: "pcap-supplier-chanderi", person_profile_id: personIdForParty("party-supplier"), capability_type: "supply", capability_name: "Chanderi fabric", notes: "Repeatable blue chanderi supply.", created_at: now },
  { id: "pcap-sales-wedding", person_profile_id: personIdForUser("u-sales"), capability_type: "customer", capability_name: "Wedding styling", notes: "Strong with occasion-based selling.", created_at: now },
  { id: "pcap-warehouse-coding", person_profile_id: personIdForUser("u-warehouse"), capability_type: "operations", capability_name: "Barcode and inward", notes: "Primary stock receive owner.", created_at: now },
];

export const personAssignments: T.PersonAssignment[] = [
  ...jobs.map((job) => ({
    id: `passignment-${job.id}`,
    person_profile_id: personIdForParty(job.assigned_party_id),
    linked_entity_type: "production_job",
    linked_entity_id: job.id,
    assignment_type: job.stage,
    status: job.status,
    start_date: businessDateOf(job.created_at),
    due_date: job.due_date || null,
    completed_at: job.completed_at || null,
    created_at: job.created_at,
  })),
  ...purchases.map((purchase) => ({
    id: `passignment-${purchase.id}`,
    person_profile_id: personIdForParty(purchase.supplier_id),
    linked_entity_type: "purchase_entry",
    linked_entity_id: purchase.id,
    assignment_type: "supplier_purchase",
    status: purchase.status,
    start_date: businessDateOf(purchase.created_at),
    due_date: null,
    completed_at: purchase.status === "confirmed" ? purchase.created_at : null,
    created_at: purchase.created_at,
  })),
  ...saleEntries.map((sale) => ({
    id: `passignment-${sale.id}`,
    person_profile_id: personIdForUser(sale.salesperson_id),
    linked_entity_type: "sale_entry",
    linked_entity_id: sale.id,
    assignment_type: "sale",
    status: sale.status,
    start_date: sale.sale_date,
    due_date: null,
    completed_at: sale.status === "confirmed" ? sale.created_at : null,
    created_at: sale.created_at,
  })),
  ...movements.map((movement) => ({
    id: `passignment-${movement.id}`,
    person_profile_id: personIdForUser(movement.authorized_by || "u-warehouse"),
    linked_entity_type: "inventory_movement",
    linked_entity_id: movement.id,
    assignment_type: movement.movement_type,
    status: "completed",
    start_date: businessDateOf(movement.created_at),
    due_date: null,
    completed_at: movement.created_at,
    created_at: movement.created_at,
  })),
];

export const personPerformanceSnapshots: T.PersonPerformanceSnapshot[] = [
  { id: "psnap-owner", person_profile_id: personIdForUser("u-owner"), period_start: "2026-06-01", period_end: "2026-06-30", metrics: { approvals_pending: 5, flow_bottlenecks: 2, value_at_risk: 64000 }, created_at: now },
  { id: "psnap-warehouse", person_profile_id: personIdForUser("u-warehouse"), period_start: "2026-06-01", period_end: "2026-06-30", metrics: { inward_entries_processed: 1, job_issues_created: 1, job_receipts_handled: 1, transfers_completed: 2, pending_mismatches: 0 }, created_at: now },
  { id: "psnap-karigar", person_profile_id: personIdForParty("party-karigar"), period_start: "2026-06-01", period_end: "2026-06-30", metrics: { current_jobs: 1, completed_jobs: 3, average_turnaround_days: 6, quoted_vs_agreed_difference: 300, quality_issues: 0, outstanding_payment: 3900 }, created_at: now },
  { id: "psnap-tailor", person_profile_id: personIdForParty("party-tailor"), period_start: "2026-06-01", period_end: "2026-06-30", metrics: { current_jobs: 1, completed_jobs: 2, average_turnaround_days: 4, quoted_vs_agreed_difference: 50, quality_issues: 1, outstanding_payment: 850 }, created_at: now },
  { id: "psnap-sales", person_profile_id: personIdForUser("u-sales"), period_start: "2026-06-01", period_end: "2026-06-30", metrics: { sales_value: 18900, products_shown: 3, products_sold: 1, conversion_rate: 33, discount_requests: 1, returns: 0 }, created_at: now },
  { id: "psnap-accounts", person_profile_id: personIdForUser("u-accounts"), period_start: "2026-06-01", period_end: "2026-06-30", metrics: { transactions_reviewed: 3, exports_generated: 0, gst_warnings_resolved: 1, pending_accounting_issues: 5 }, created_at: now },
  { id: "psnap-supplier", person_profile_id: personIdForParty("party-supplier"), period_start: "2026-06-01", period_end: "2026-06-30", metrics: { purchase_orders: 1, supplied_products: 2, invoice_value: 24640, returns: 0, outstanding_amount: 24640, average_lead_time_days: 7 }, created_at: now },
];

export const SEED_CUSTOMER_PASSPORT_IDS = new Set(["cp-cust-sharma"]);

export const SEED_DEMO_RECORD_IDS = new Set<string>([
  "cp-cust-sharma",
  "cust-sharma",
  "pur-1",
  "job-1",
  "job-2",
  ...Object.values(SEED_PRODUCT_IDS),
]);
