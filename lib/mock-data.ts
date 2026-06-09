import type {
  BusinessEvent,
  ActivityLog,
  Attachment,
  Company,
  Customer,
  CustomerFeedback,
  CustomerInteraction,
  Design,
  DesignAttribute,
  HarmonyMatrix,
  InventoryUnit,
  InventoryMovement,
  Karigar,
  LegacyERPRecord,
  Order,
  OrderItem,
  Partner,
  Product,
  ProductComponent,
  ProductionBatch,
  ProductionJob,
  QCIssue,
  RawDataEvent,
  RoleDefinition,
  SalesEvent,
  Sample,
  SynonymMap,
  TechnicalFingerprint,
  User,
  VocabularyTerm
} from "@/lib/types";
import { formatProductId, productCodesFromId, categoryCode } from "@/lib/product-ids";

const now = new Date("2026-06-05T09:00:00+05:30").toISOString();

function mockCategoryKey(category: string): string {
  if (category.toLowerCase().includes("saree")) return "saree";
  if (category.toLowerCase().includes("lehenga")) return "lehenga";
  if (category.toLowerCase().includes("ghagra")) return "ghagra set";
  if (category.toLowerCase().includes("anarkali")) return "set";
  return category.toLowerCase();
}

const mockProductSeq: Record<string, number> = {};
function nextMockProductId(entityId: string, category: string) {
  const key = `${entityId}-${categoryCode(category)}`;
  mockProductSeq[key] = (mockProductSeq[key] || 0) + 1;
  return formatProductId(entityId, category, mockProductSeq[key]);
}

export const companies: Company[] = [{ id: "co-advayam", name: "Advayam by Palki", type: "retail_manufacturer" }];

export const users: User[] = [
  { id: "u-owner", company_id: "co-advayam", name: "Meera", role: "owner" },
  { id: "u-designer", company_id: "co-advayam", name: "Aarav", role: "designer" },
  { id: "u-stock", company_id: "co-advayam", name: "Nisha", role: "production_manager" },
  { id: "u-sales", company_id: "co-advayam", name: "Ritika", role: "sales_user" },
  { id: "u-maker", company_id: "co-advayam", name: "Iqbal", role: "manufacturer" }
];

export const roles: RoleDefinition[] = [
  { id: "role-admin", role: "admin", label: "Admin", permissions: ["*"] },
  { id: "role-owner", role: "owner", label: "Owner", permissions: ["approve_design", "reorder", "export", "view_margin"] },
  { id: "role-designer", role: "designer", label: "Designer", permissions: ["create_design", "verify_attribute", "request_sample"] },
  { id: "role-merch", role: "merchandiser", label: "Merchandiser", permissions: ["create_product", "manage_collection", "reorder"] },
  { id: "role-prod", role: "production_manager", label: "Production Manager", permissions: ["move_stage", "assign_job", "create_batch"] },
  { id: "role-qc", role: "qc_user", label: "QC User", permissions: ["log_qc", "resolve_qc"] },
  { id: "role-sales", role: "sales_user", label: "Sales User", permissions: ["show_product", "capture_feedback", "sell"] },
  { id: "role-maker", role: "manufacturer", label: "Manufacturer", permissions: ["respond_order", "update_job"] },
  { id: "role-viewer", role: "viewer", label: "Viewer", permissions: ["read"] }
];

export const partners: Partner[] = [
  { id: "p-1", name: "Kashi Zari House", contact_name: "Imran", phone: "9876500011", whatsapp: "9876500011", location: "Varanasi", notes: "Strong kadwa work", avg_lead_time: 18, reliability_score: 92 },
  { id: "p-2", name: "Rangrez Studio", contact_name: "Sonal", phone: "9876500012", whatsapp: "9876500012", location: "Jaipur", notes: "Fast dye matching", avg_lead_time: 7, reliability_score: 88 },
  { id: "p-3", name: "Noor Karigar Collective", contact_name: "Salim", phone: "9876500013", whatsapp: "9876500013", location: "Lucknow", notes: "Fine hand adda", avg_lead_time: 24, reliability_score: 81 },
  { id: "p-4", name: "Surat Silk Depot", contact_name: "Bhavesh", phone: "9876500014", whatsapp: "9876500014", location: "Surat", notes: "Catalogs twice weekly", avg_lead_time: 10, reliability_score: 76 },
  { id: "p-5", name: "Palki Finishing Unit", contact_name: "Iqbal", phone: "9876500015", whatsapp: "9876500015", location: "Delhi", notes: "In-house finishing", avg_lead_time: 5, reliability_score: 95 }
];

export const karigars: Karigar[] = [
  { id: "k-1", name: "Salim Ansari", craft: "Adda and zardozi", phone: "9811100001", location: "Lucknow", reliability_score: 86, notes: "Good for intricate pallu work" },
  { id: "k-2", name: "Rafiq Master", craft: "Tailoring", phone: "9811100002", location: "Delhi", reliability_score: 91, notes: "Fast blouse and neckline changes" },
  { id: "k-3", name: "Neha Dye Lab", craft: "Dyeing", phone: "9811100003", location: "Jaipur", reliability_score: 84, notes: "Best with jewel tones" }
];

const categories = ["Banarasi Saree", "Tissue Saree", "Lehenga", "Ghagra Set", "Anarkali Set"];
const colors = ["Rani pink", "Peacock teal", "Ivory gold", "Sindoor red", "Mehendi green", "Midnight indigo", "Lotus mauve"];
const fabrics = ["Katan silk", "Organza", "Tissue", "Raw silk", "Georgette", "Velvet"];
const occasions = ["Wedding", "Reception", "Haldi", "Festive", "Trousseau"];
const imageTerms = ["banarasi-saree", "silk-saree", "lehenga", "indian-textile", "embroidered-fabric"];

export const designs: Design[] = Array.from({ length: 12 }, (_, i) => ({
  id: `des-${i + 1}`,
  design_code: `DSN-${String(i + 1).padStart(4, "0")}`,
  name: `${colors[i % colors.length]} ${["Jaal", "Buti", "Paisley", "Temple", "Chevron"][i % 5]} Story`,
  category: categories[i % categories.length],
  garment_type: categories[i % categories.length].includes("Saree") ? "saree" : categories[i % categories.length].includes("Lehenga") ? "lehenga" : "set",
  collection: ["Trousseau 26", "Monsoon Edit", "Heritage Zari", "Light Festive"][i % 4],
  status: (["draft", "under_review", "approved_for_sampling", "rejected", "archived"] as const)[i % 5],
  source_of_idea: ["supplier catalog", "customer request", "archive reference", "designer sketch"][i % 4],
  vendor_id: partners[i % partners.length].id,
  karigar_id: karigars[i % karigars.length].id,
  main_color: colors[i % colors.length],
  secondary_colors: [colors[(i + 2) % colors.length], "Antique gold"],
  motif_family: ["floral", "paisley", "geometric", "temple", "buti"][i % 5],
  motif_name: ["floral jaal", "mango paisley", "diamond jaal", "temple edge", "booti scatter"][i % 5],
  border_type: ["kadiyal", "temple", "meenakari", "scallop"][i % 4],
  pallu_type: ["heavy pallu", "contrast pallu", "minimal pallu"][i % 3],
  body_design: ["all-over jaal", "buti repeat", "plain tissue", "striped body"][i % 4],
  fabric: fabrics[i % fabrics.length],
  weave: ["kadwa", "powerloom", "handloom", "jacquard"][i % 4],
  technique: ["zari", "resham", "gota", "sequins"][i % 4],
  density: ["light", "medium", "heavy"][i % 3],
  occasion: occasions[i % occasions.length],
  region_style: ["Banaras", "Lucknow", "Jaipur", "Surat"][i % 4],
  price_band: ["15k-30k", "30k-60k", "60k+"][i % 3],
  target_customer: ["Bride", "Mother of bride", "Festive buyer", "Trousseau shopper"][i % 4],
  notes: "Seed design identity powering multiple product SKUs.",
  verification_status: (["ai_suggested", "human_confirmed", "needs_review", "unknown"] as const)[i % 4],
  created_at: new Date(Date.now() - (i + 3) * 86400000).toISOString(),
  approved_at: i % 5 === 2 ? now : null
}));

export const products: Product[] = (() => {
  const ids: string[] = [];
  return Array.from({ length: 20 }, (_, i) => {
    const n = i + 1;
    const category = categories[i % categories.length];
    const catKey = mockCategoryKey(category);
    const entityId = i % 3 === 0 ? "ent-palki" : "ent-advayam";
    const productId = nextMockProductId(entityId, catKey);
    ids.push(productId);
    const codes = productCodesFromId(productId);
    const statusList: Product["status"][] = ["discover", "saved", "sample_requested", "ordered", "in_production", "in_stock", "sold", "dead_stock"];
    return {
      id: productId,
      design_id: designs[i % designs.length].id,
      sku: codes.palkiSku || codes.barcode,
      title: `${colors[i % colors.length]} ${category}`,
      category,
      status: statusList[i % statusList.length],
      origin_entity: partners[i % partners.length].name,
      current_entity: i % 3 === 0 ? "Advayam Flagship" : partners[(i + 1) % partners.length].name,
      current_location: i % 4 === 0 ? "Showroom rack A" : i % 4 === 1 ? "Production table" : i % 4 === 2 ? "Supplier feed" : "Stock room",
      manufacturer_id: partners[(i + 2) % partners.length].id,
      supplier_id: partners[i % partners.length].id,
      parent_product_id: i > 14 ? ids[i - 9] : null,
      created_at: new Date(Date.now() - n * 86400000).toISOString(),
      image_url: `https://source.unsplash.com/900x1100/?${imageTerms[i % imageTerms.length]},${encodeURIComponent(colors[i % colors.length])}&sig=${n}`,
      price: 15500 + i * 2400,
      stock: i % 6,
      occasion: occasions[i % occasions.length],
      fabric: fabrics[i % fabrics.length],
      color: colors[i % colors.length]
    };
  });
})();

export const components: ProductComponent[] = products.flatMap((product) => {
  const base = product.category.includes("Saree") ? ["body", "border", "pallu", "blouse"] : ["lehenga", "dupatta", "chunni", "sleeve", "neckline"];
  return base.map((type, index) => ({
    id: `${product.id}-comp-${type}`,
    product_id: product.id,
    design_id: product.design_id,
    component_type: type,
    motif: ["floral jaal", "buti", "paisley", "temple border", "diamond jaal"][index % 5],
    color_palette: [product.color, index % 2 ? "Antique gold" : "Ivory"],
    fabric: product.fabric,
    weave: ["kadwa", "jacquard", "handloom"][index % 3],
    technique: ["zari", "resham", "gota", "sequins"][index % 4],
    density: ["light", "medium", "heavy"][index % 3],
    notes: index % 2 === 0 ? "Primary visual area" : "Needs harmony check"
    ,
    source: index % 3 === 0 ? "human" : "ai",
    confidence_score: 0.64 + (index % 4) * 0.08,
    human_verified: index % 4 === 0
  }));
});

export const designAttributes: DesignAttribute[] = components.flatMap((component, index) => [
  {
    id: `attr-${component.id}-motif`,
    product_id: component.product_id,
    component_id: component.id,
    attribute_type: "motif",
    attribute_value: ["floral jaal", "buti", "paisley", "temple border"][index % 4],
    source_method: index % 3 === 0 ? "human" : "ai",
    confidence_score: 0.62 + (index % 4) * 0.08,
    human_verified: index % 5 === 0,
    verified_by: index % 5 === 0 ? "u-designer" : null,
    verified_at: index % 5 === 0 ? now : null
  },
  {
    id: `attr-${component.id}-technique`,
    product_id: component.product_id,
    component_id: component.id,
    attribute_type: "technique",
    attribute_value: ["zari", "resham", "gota", "sequins"][index % 4],
    source_method: "ai",
    confidence_score: 0.58 + (index % 5) * 0.07,
    human_verified: index % 6 === 0,
    verified_by: index % 6 === 0 ? "u-designer" : null,
    verified_at: index % 6 === 0 ? now : null
  }
]);

export const fingerprints: TechnicalFingerprint[] = products.map((product, index) => ({
  id: `fp-${product.id}`,
  product_id: product.id,
  image_id: `image-${product.id}`,
  component_bounding_boxes: { body: [8, 12, 70, 78], border: [0, 72, 100, 94] },
  motif_coordinates: Array.from({ length: 10 }, (_, n) => ({ x: (n * 17 + index * 9) % 100, y: (n * 23 + index * 5) % 100, size: 5 + (n % 4) })),
  density_vectors: [18 + index, 24 + (index % 6), 42 - (index % 8), 30 + (index % 5)],
  color_vectors: [product.color, "#d79a2b", "#f3f1ed"],
  harmony_scores: { body_border: 72 + (index % 20), pallu_blouse: 64 + (index % 25) },
  embedding_ref: `mock://embedding/${product.id}`,
  generated_at: now
}));

export const harmonyMatrices: HarmonyMatrix[] = products.flatMap((product, index) => [
  { id: `hm-${product.id}-1`, product_id: product.id, component_a: "body", component_b: "border", color_delta: 8 + index, motif_family_match_score: 82 - (index % 12), technique_consistency_score: 76 + (index % 10), density_ratio: 1.1, contrast_score: 68 + (index % 20), coherence_score: 74 + (index % 18) },
  { id: `hm-${product.id}-2`, product_id: product.id, component_a: "pallu", component_b: "blouse", color_delta: 14 + index, motif_family_match_score: 70 + (index % 14), technique_consistency_score: 66 + (index % 11), density_ratio: 0.9, contrast_score: 58 + (index % 22), coherence_score: 69 + (index % 16) }
]);

export const productionJobs: ProductionJob[] = products.slice(0, 12).map((product, index) => ({
  id: `job-${product.id}`,
  product_id: product.id,
  stage: (["design", "sampling", "material_sourcing", "dyer", "karigar", "tailor", "finishing", "qc_pending", "completed"] as const)[index % 9],
  assigned_to: ["Aarav", "Sonal", "Salim", "Rafiq", "Iqbal", "Nisha"][index % 6],
  instructions_text: index % 2 === 0 ? "Match border density and keep blouse lighter." : "Confirm color before starting handwork.",
  voice_note_url: null,
  reference_image_url: product.image_url,
  due_date: new Date(Date.now() + (index - 4) * 86400000).toISOString(),
  status: (["pending", "acknowledged", "in_progress", "returned", "correction_needed", "completed"] as const)[index % 6],
  quoted_rate: 1800 + index * 250,
  agreed_rate: 1700 + index * 220,
  quality_status: index % 5 === 0 ? "needs review" : null,
  created_at: product.created_at,
  completed_at: index % 6 === 5 ? now : null
}));

export const samples: Sample[] = designs.slice(0, 8).map((design, index) => ({
  id: `sample-${design.id}`,
  design_id: design.id,
  product_id: products.find((product) => product.design_id === design.id)?.id ?? null,
  status: (["sample_requested", "in_progress", "received", "revision_requested", "approved", "rejected"] as const)[index % 6],
  assigned_vendor_id: design.vendor_id,
  assigned_karigar_id: design.karigar_id,
  sample_cost: 1200 + index * 350,
  due_date: new Date(Date.now() + (index - 2) * 86400000).toISOString(),
  images: [],
  review_notes: index % 2 ? "Border needs lighter density." : "Good direction for sampling.",
  revision_history: index % 3 === 0 ? [{ at: now, note: "Reduce zari weight on pallu.", by: "u-designer" }] : [],
  created_at: design.created_at
}));

export const productionBatches: ProductionBatch[] = products.slice(0, 10).map((product, index) => ({
  id: `batch-${product.id}`,
  design_id: product.design_id,
  product_id: product.id,
  vendor_id: product.manufacturer_id,
  karigar_id: karigars[index % karigars.length].id,
  status: index % 4 === 0 ? "open" : index % 4 === 1 ? "in_progress" : index % 4 === 2 ? "qc_pending" : "closed",
  planned_quantity: 2 + (index % 5),
  completed_quantity: index % 3,
  stage: (["sampling", "dyer", "karigar", "tailor", "finishing", "qc_pending"] as const)[index % 6],
  started_at: new Date(Date.now() - index * 86400000).toISOString(),
  completed_at: index % 4 === 3 ? now : null,
  cost_estimate: 8000 + index * 1200
}));

export const inventoryUnits: InventoryUnit[] = products.flatMap((product, index) =>
  Array.from({ length: Math.max(1, Math.min(product.stock || 1, 3)) }, (_, unitIndex) => ({
    id: `unit-${product.id}-${unitIndex + 1}`,
    product_id: product.id,
    sku: `${product.sku}-${unitIndex + 1}`,
    barcode_qr: `QR-${product.sku}-${unitIndex + 1}`,
    location: unitIndex % 2 ? "Stock room" : product.current_location,
    status: product.status === "sold" ? "sold" : index % 7 === 0 ? "qc_hold" : "available",
    cost_price: Math.round(product.price * 0.58),
    selling_price: product.price,
    received_date: new Date(Date.now() - (index + unitIndex) * 86400000).toISOString(),
    production_batch_id: `batch-${product.id}`
  }))
);

export const inventoryMovements: InventoryMovement[] = products.slice(4, 18).map((product, index) => ({
  id: `move-${product.id}`,
  product_id: product.id,
  from_location: index % 2 === 0 ? "Supplier" : "Production",
  to_location: index % 3 === 0 ? "Showroom rack A" : "Stock room",
  movement_type: index % 4 === 0 ? "inward" : index % 4 === 1 ? "transfer" : index % 4 === 2 ? "sale" : "return",
  quantity: 1 + (index % 3),
  reason: index % 4 === 3 ? "Customer return" : null,
  authorized_by: "u-stock",
  created_at: new Date(Date.now() - index * 7200000).toISOString()
}));

export const orders: Order[] = products.slice(0, 8).map((product, index) => ({
  id: `ord-${index + 1}`,
  supplier_id: product.supplier_id ?? "p-1",
  manufacturer_id: product.manufacturer_id,
  status: (["draft", "sent", "accepted", "partial", "rejected", "alternative_suggested", "received", "cancelled"] as const)[index % 8],
  created_by: "u-owner",
  created_at: new Date(Date.now() - index * 86400000).toISOString(),
  delivery_date: new Date(Date.now() + (index + 4) * 86400000).toISOString()
}));

export const orderItems: OrderItem[] = orders.map((order, index) => ({
  id: `item-${order.id}`,
  order_id: order.id,
  product_id: products[index].id,
  quantity_requested: 2 + (index % 4),
  quantity_confirmed: index % 3 === 0 ? 1 : null,
  expected_price: products[index].price,
  confirmed_price: index % 2 === 0 ? products[index].price + 1200 : null,
  notes: index % 2 === 0 ? "Keep color close to sample." : null
}));

export const customers: Customer[] = [
  { id: "c-1", name: "Ananya", phone: "9000000001", occasion: "Wedding", budget_range: "40k-80k", preferences: { color: "Ivory gold" } },
  { id: "c-2", name: "Rhea", phone: "9000000002", occasion: "Reception", budget_range: "25k-50k", preferences: { fabric: "Organza" } },
  { id: "c-3", name: "Devika", phone: "9000000003", occasion: "Trousseau", budget_range: "80k+", preferences: { category: "Lehenga" } }
];

export const customerInteractions: CustomerInteraction[] = products.slice(0, 16).flatMap((product, index) => [
  { id: `ci-${product.id}-shown`, customer_id: customers[index % customers.length].id, product_id: product.id, salesperson_id: "u-sales", interaction_type: "shown", created_at: new Date(Date.now() - index * 3600000).toISOString() },
  { id: `ci-${product.id}-decision`, customer_id: customers[index % customers.length].id, product_id: product.id, salesperson_id: "u-sales", interaction_type: index % 5 === 0 ? "sold" : index % 3 === 0 ? "rejected" : "liked", reason: index % 3 === 0 ? ["too heavy", "too expensive", "color mismatch"][index % 3] : null, created_at: new Date(Date.now() - index * 3200000).toISOString() }
]);

export const salesEvents: SalesEvent[] = customerInteractions.map((interaction) => ({
  id: `sale-${interaction.id}`,
  product_id: interaction.product_id,
  inventory_unit_id: inventoryUnits.find((unit) => unit.product_id === interaction.product_id)?.id ?? null,
  customer_id: interaction.customer_id,
  salesperson_id: interaction.salesperson_id,
  event_type: interaction.interaction_type,
  amount: interaction.interaction_type === "sold" ? products.find((product) => product.id === interaction.product_id)?.price ?? null : null,
  reason: interaction.reason,
  created_at: interaction.created_at
}));

export const customerFeedback: CustomerFeedback[] = customerInteractions.filter((item) => item.interaction_type !== "shown").map((item, index) => ({
  id: `feedback-${item.id}`,
  product_id: item.product_id,
  customer_id: item.customer_id,
  feedback_tag: item.reason ?? (item.interaction_type === "liked" ? "liked color" : item.interaction_type),
  sentiment: item.interaction_type === "rejected" ? "negative" : item.interaction_type === "liked" || item.interaction_type === "sold" ? "positive" : "neutral",
  notes: index % 2 ? "Captured on showroom floor." : "Salesperson quick action.",
  created_at: item.created_at
}));

export const qcIssues: QCIssue[] = products.slice(0, 8).map((product, index) => ({
  id: `qc-${product.id}`,
  product_id: product.id,
  inventory_unit_id: inventoryUnits.find((unit) => unit.product_id === product.id)?.id ?? null,
  production_batch_id: `batch-${product.id}`,
  issue_type: ["color bleeding", "loose thread", "border mismatch", "stain"][index % 4],
  severity: (["low", "medium", "high", "critical"] as const)[index % 4],
  affected_component: ["body", "border", "pallu", "blouse"][index % 4],
  description: index % 2 ? "Needs maker correction before showroom." : "Logged during inward QC.",
  images: [],
  detected_by: index % 2 ? "u-stock" : "u-designer",
  resolution_status: (["open", "in_progress", "resolved", "ignored"] as const)[index % 4],
  resolution_notes: index % 4 === 2 ? "Resolved after finishing pass." : null,
  created_at: new Date(Date.now() - index * 7200000).toISOString(),
  resolved_at: index % 4 === 2 ? now : null
}));

export const vocabularyTerms: VocabularyTerm[] = [
  ["floral jaal", "motifs", "All-over floral repeat"],
  ["rani pink", "colors", "Bright bridal pink"],
  ["katan silk", "fabrics", "Structured silk fabric"],
  ["zari", "techniques", "Metallic thread work"],
  ["kadwa", "weave types", "Handloom brocade technique"],
  ["temple border", "border types", "Triangular temple border"],
  ["heavy pallu", "pallu types", "Dense pallu treatment"],
  ["wedding", "occasions", "Wedding occasion"],
  ["Banaras", "regions/styles", "Banarasi design language"],
  ["loose thread", "defect types", "Loose yarn or unfinished thread"],
  ["karigar", "production stages", "Handwork production stage"],
  ["too heavy", "customer feedback tags", "Customer found piece heavy"]
].map(([canonical_name, category, description], index) => ({
  id: `vocab-${index + 1}`,
  canonical_name,
  category,
  synonyms: index % 2 ? [canonical_name.replaceAll(" ", "-"), canonical_name.toUpperCase()] : [canonical_name],
  description,
  examples: [`Example ${canonical_name}`],
  active: true,
  review_status: index % 5 === 0 ? "pending_review" : "canonical"
}));

export const synonymMap: SynonymMap[] = vocabularyTerms.flatMap((term) => term.synonyms.map((synonym, index) => ({
  id: `syn-${term.id}-${index}`,
  raw_term: synonym,
  canonical_term_id: term.id,
  category: term.category
})));

export const legacyERPRecords: LegacyERPRecord[] = products.slice(0, 6).map((product, index) => ({
  id: `legacy-${index + 1}`,
  source_file: index % 2 ? "old_stock_2024.xlsx" : "palki_catalog_export.csv",
  raw_row: { old_sku: `OLD-${1000 + index}`, item_name: product.title, colour: product.color, rate: product.price, rack: product.current_location },
  raw_text: `OLD-${1000 + index} ${product.title} ${product.color} ${product.price}`,
  linked_product_id: index % 3 === 0 ? product.id : null,
  linked_design_id: index % 2 === 0 ? product.design_id : null,
  enrichment_status: (["not_started", "partially_enriched", "enriched", "ignored"] as const)[index % 4],
  imported_at: new Date(Date.now() - index * 86400000).toISOString()
}));

export const attachments: Attachment[] = products.slice(0, 5).map((product, index) => ({
  id: `att-${product.id}`,
  entity_type: "product",
  entity_id: product.id,
  file_url: product.image_url,
  file_type: "image",
  notes: index % 2 ? "Supplier catalog image" : "Reference image",
  created_at: product.created_at
}));

export const businessEvents: BusinessEvent[] = [
  { id: "ev-1", product_id: products[0].id, user_id: "u-owner", event_type: "discover_saved", event_data: { action: "Save from supplier feed" }, created_at: now, entity_type: "product", entity_id: products[0].id, actor_user_id: "u-owner", source: "discover", raw_payload: { action: "save" }, normalized_payload: { status: "saved" }, notes: "Saved from supplier feed" },
  { id: "ev-2", product_id: products[1].id, user_id: "u-designer", event_type: "attribute_verified", event_data: { attribute_type: "motif" }, created_at: now, entity_type: "design_attribute", entity_id: `attr-${products[1].id}-comp-body-motif`, actor_user_id: "u-designer", source: "passport", raw_payload: { attribute_type: "motif" }, normalized_payload: { human_verified: true }, notes: "Designer verified motif" },
  { id: "ev-3", product_id: products[2].id, user_id: "u-sales", event_type: "customer_liked", event_data: { customer_id: "c-1" }, created_at: now, entity_type: "sales_event", entity_id: products[2].id, actor_user_id: "u-sales", source: "retail", raw_payload: { action: "liked" }, normalized_payload: { sentiment: "positive" }, notes: "Customer liked product" }
];

export const rawDataEvents: RawDataEvent[] = businessEvents.map((event) => ({
  id: `raw-${event.id}`,
  entity_type: event.entity_type ?? "product",
  entity_id: event.entity_id ?? event.product_id,
  event_type: event.event_type,
  actor_user_id: event.actor_user_id ?? event.user_id,
  source: event.source ?? "mock_seed",
  raw_payload: event.raw_payload ?? event.event_data,
  normalized_payload: event.normalized_payload ?? event.event_data,
  notes: event.notes,
  created_at: event.created_at
}));

export const activityLog: ActivityLog[] = businessEvents.map((event) => ({
  id: `act-${event.id}`,
  entity_type: event.entity_type ?? "product",
  entity_id: event.entity_id ?? event.product_id,
  actor_user_id: event.actor_user_id ?? event.user_id,
  message: event.notes ?? event.event_type.replaceAll("_", " "),
  event_type: event.event_type,
  created_at: event.created_at
}));
