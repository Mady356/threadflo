/**
 * Central phase configuration for progressive Satvaseekr OS exposure.
 * Phasing controls visibility only — all modules remain in the codebase.
 */

export type PhaseId = "internal" | "phase1" | "phase2" | "phase3" | "phase4" | "phase5";

export type ModuleId =
  | "home"
  | "inward"
  | "products"
  | "inventory"
  | "production"
  | "retail"
  | "orders"
  | "messages"
  | "accounting"
  | "legacy"
  | "insights"
  | "settings"
  | "discover"
  | "vocabulary"
  | "exports"
  | "debug_tools"
  | "raw_event_log"
  | "seed_tools"
  | "feature_flags";

export type FeatureId =
  | "basic_gst_export"
  | "advanced_gst_export"
  | "ocr_automation"
  | "ai_similarity"
  | "customer_crm"
  | "full_procurement"
  | "reorder_flow"
  | "visual_insights"
  | "supplier_intelligence"
  | "karigar_intelligence"
  | "customer_preference_insights"
  | "similar_product_search"
  | "board_message_search"
  | "external_party_boards"
  | "discount_approval"
  | "partial_set_sale"
  | "dead_stock_gallery"
  | "wip_dashboard"
  | "khaka_design_records"
  | "production_jobs"
  | "qc_records"
  | "jobwork_cost_entries"
  | "settings_limited"
  | "settings_full"
  | "module_maturity_metadata"
  | "phase_preview"
  | "experimental_modules"
  | "local_services";

export type ModuleMaturity = "prototype" | "demo" | "pilot_ready" | "production_ready";

export type ModuleStatusLabel =
  | "ready_for_pilot"
  | "internal_only"
  | "coming_next_phase"
  | "needs_setup"
  | "disabled_in_phase";

export type ChecklistItem = {
  id: string;
  label: string;
  description?: string;
  category: "workflow" | "test_data" | "validation" | "gap" | "fallback" | "policy";
  required: boolean;
  status: "pending" | "in_progress" | "done" | "not_applicable";
};

export type ModuleMetadata = {
  id: ModuleId;
  name: string;
  route: string;
  maturity: ModuleMaturity;
  owner: string;
  last_updated: string;
  known_risks: string[];
  next_steps: string[];
};

export type PhaseConfig = {
  id: PhaseId;
  name: string;
  description: string;
  visibleModules: ModuleId[];
  enabledFeatures: FeatureId[];
  disabledFeatures: FeatureId[];
  warningBanner?: string;
  requiredWorkflows: string[];
  pilotReadinessChecklist: ChecklistItem[];
};

/** Route prefix → module id for route guards and nav filtering */
export const ROUTE_MODULE_MAP: { prefix: string; module: ModuleId }[] = [
  { prefix: "/settings/phase-readiness", module: "settings" },
  { prefix: "/settings", module: "settings" },
  { prefix: "/onboarding", module: "settings" },
  { prefix: "/approvals", module: "home" },
  { prefix: "/receive", module: "inward" },
  { prefix: "/issue", module: "production" },
  { prefix: "/transfer", module: "inventory" },
  { prefix: "/stock", module: "inventory" },
  { prefix: "/my-work", module: "production" },
  { prefix: "/materials", module: "production" },
  { prefix: "/rates", module: "production" },
  { prefix: "/catalogue", module: "retail" },
  { prefix: "/customers", module: "retail" },
  { prefix: "/alterations", module: "retail" },
  { prefix: "/purchases", module: "accounting" },
  { prefix: "/payments", module: "accounting" },
  { prefix: "/reports", module: "accounting" },
  { prefix: "/requests", module: "orders" },
  { prefix: "/supplier-products", module: "products" },
  { prefix: "/flow", module: "home" },
  { prefix: "/add", module: "inward" },
  { prefix: "/products/new", module: "inward" },
  { prefix: "/products", module: "inventory" },
  { prefix: "/purchase", module: "inward" },
  { prefix: "/profiles", module: "settings" },
  { prefix: "/sales", module: "retail" },
  { prefix: "/work", module: "production" },
  { prefix: "/jobwork", module: "production" },
  { prefix: "/sell", module: "retail" },
  { prefix: "/finance", module: "accounting" },
  { prefix: "/gst", module: "accounting" },
  { prefix: "/inward", module: "inward" },
  { prefix: "/inventory", module: "inventory" },
  { prefix: "/production", module: "production" },
  { prefix: "/retail", module: "retail" },
  { prefix: "/orders", module: "inward" },
  { prefix: "/boards", module: "messages" },
  { prefix: "/messages", module: "messages" },
  { prefix: "/accounting", module: "accounting" },
  { prefix: "/legacy", module: "settings" },
  { prefix: "/insights", module: "inventory" },
  { prefix: "/owner", module: "home" },
  { prefix: "/discover", module: "messages" },
  { prefix: "/vocabulary", module: "settings" },
  { prefix: "/exports", module: "accounting" },
  { prefix: "/", module: "home" },
];

export const ALL_MODULES: ModuleId[] = [
  "home", "inward", "products", "inventory", "production", "retail", "orders",
  "messages", "accounting", "legacy", "insights", "settings", "discover",
  "vocabulary", "exports", "debug_tools", "raw_event_log", "seed_tools", "feature_flags",
];

export const MODULE_METADATA: Record<ModuleId, ModuleMetadata> = {
  home: { id: "home", name: "Home / Needs Attention", route: "/", maturity: "pilot_ready", owner: "core-team", last_updated: "2026-06-01", known_risks: [], next_steps: ["Phase-specific dashboard cards"] },
  inward: { id: "inward", name: "Inward & Purchase Entry", route: "/inward", maturity: "pilot_ready", owner: "warehouse-team", last_updated: "2026-06-01", known_risks: ["OCR requires a real uploaded image or data URL"], next_steps: ["Validate more real invoice samples"] },
  products: { id: "products", name: "Product Passport", route: "/inventory?tab=passport", maturity: "pilot_ready", owner: "design-team", last_updated: "2026-06-01", known_risks: [], next_steps: ["Barcode scanning"] },
  inventory: { id: "inventory", name: "Inventory & Godown Movements", route: "/inventory", maturity: "pilot_ready", owner: "warehouse-team", last_updated: "2026-06-01", known_risks: ["Stock valuation method needs CA confirmation"], next_steps: ["Confirm valuation method"] },
  production: { id: "production", name: "Production work", route: "/production", maturity: "demo", owner: "production-team", last_updated: "2026-06-01", known_risks: ["Payment-ready without QC edge cases"], next_steps: ["Karigar rate workflows"] },
  retail: { id: "retail", name: "Sales", route: "/sales", maturity: "demo", owner: "sales-team", last_updated: "2026-06-01", known_risks: ["Discount approval flow incomplete"], next_steps: ["Partial set sale handling"] },
  orders: { id: "orders", name: "Supplier Orders", route: "/purchase?tab=purchases", maturity: "prototype", owner: "orders-team", last_updated: "2026-06-01", known_risks: ["Full ordering not pilot-ready"], next_steps: ["Keep supplier orders inside Purchase/Production context"] },
  messages: { id: "messages", name: "Messages", route: "/messages", maturity: "demo", owner: "core-team", last_updated: "2026-06-01", known_risks: ["Not sent externally — internal memory only"], next_steps: ["Link message to product/order/job"] },
  accounting: { id: "accounting", name: "Accounting / GST Export", route: "/accounting", maturity: "pilot_ready", owner: "accounts-team", last_updated: "2026-06-01", known_risks: ["CA review pending for basic export"], next_steps: ["CA sign-off on export format"] },
  legacy: { id: "legacy", name: "Legacy Import", route: "/settings?tab=legacy", maturity: "pilot_ready", owner: "core-team", last_updated: "2026-06-01", known_risks: ["Legacy rows not source of truth"], next_steps: ["Enrichment workflow"] },
  insights: { id: "insights", name: "Analysis", route: "/inventory?tab=analysis", maturity: "prototype", owner: "ai-team", last_updated: "2026-06-01", known_risks: ["Requires workflow data volume"], next_steps: ["Keep analysis inside business workspaces"] },
  settings: { id: "settings", name: "Settings", route: "/settings", maturity: "pilot_ready", owner: "core-team", last_updated: "2026-06-01", known_risks: [], next_steps: ["Entity structure confirmation"] },
  discover: { id: "discover", name: "Supplier Messages", route: "/messages?tab=suppliers", maturity: "prototype", owner: "legacy-team", last_updated: "2026-05-01", known_risks: ["Compatibility redirect only"], next_steps: ["Keep supplier discovery inside Messages/Purchase"] },
  vocabulary: { id: "vocabulary", name: "Product Categories", route: "/settings?tab=categories", maturity: "prototype", owner: "legacy-team", last_updated: "2026-05-01", known_risks: ["Compatibility redirect only"], next_steps: ["Keep vocabulary inside Settings"] },
  exports: { id: "exports", name: "Accounting Exports", route: "/accounting?tab=exports", maturity: "demo", owner: "legacy-team", last_updated: "2026-05-01", known_risks: ["Compatibility redirect only"], next_steps: ["Keep exports inside Accounting"] },
  debug_tools: { id: "debug_tools", name: "Debug Tools", route: "/settings", maturity: "prototype", owner: "core-team", last_updated: "2026-06-05", known_risks: ["Internal only"], next_steps: [] },
  raw_event_log: { id: "raw_event_log", name: "Raw Event Log", route: "/settings", maturity: "prototype", owner: "core-team", last_updated: "2026-06-05", known_risks: [], next_steps: [] },
  seed_tools: { id: "seed_tools", name: "Seed / Demo Data Tools", route: "/settings", maturity: "prototype", owner: "core-team", last_updated: "2026-06-05", known_risks: [], next_steps: [] },
  feature_flags: { id: "feature_flags", name: "Feature Flags", route: "/settings", maturity: "prototype", owner: "core-team", last_updated: "2026-06-05", known_risks: [], next_steps: [] },
};

const PHASE1_CHECKLIST: ChecklistItem[] = [
  { id: "stock-valuation", label: "Stock valuation method confirmed", category: "validation", required: true, status: "pending" },
  { id: "barcode-convention", label: "Barcode / item code convention confirmed", category: "validation", required: true, status: "pending" },
  { id: "entity-structure", label: "Entity/store structure confirmed", category: "validation", required: true, status: "pending" },
  { id: "ca-export-review", label: "CA reviewed basic GST export format", category: "validation", required: true, status: "pending" },
  { id: "ocr-invoices", label: "At least 20 real invoices tested (if OCR enabled)", category: "test_data", required: false, status: "pending" },
  { id: "full-test-flow", label: "One full test flow completed with real data", category: "workflow", required: true, status: "pending", description: "Invoice → purchase → product → photo → inventory → godown → GST export → event log" },
  { id: "erp-cutover", label: "Legacy ERP cutover / parallel-use policy documented", category: "policy", required: true, status: "pending" },
  { id: "purchase-entry", label: "Purchase entry workflow validated", category: "workflow", required: true, status: "pending" },
  { id: "godown-movement", label: "Godown movement tracking validated", category: "workflow", required: true, status: "pending" },
  { id: "legacy-enrichment", label: "Legacy record enrichment process defined", category: "fallback", required: true, status: "pending" },
];

const PHASE2_CHECKLIST: ChecklistItem[] = [
  ...PHASE1_CHECKLIST.map((c) => ({ ...c, status: "done" as const })),
  { id: "jobwork-flow", label: "Full jobwork send → return → QC flow tested", category: "workflow", required: true, status: "pending" },
  { id: "cost-entry", label: "Production cost entries linked to product cost", category: "workflow", required: true, status: "pending" },
  { id: "wip-dashboard", label: "WIP dashboard reflects live job status", category: "validation", required: true, status: "pending" },
  { id: "karigar-rates", label: "Quoted/agreed rate entry process confirmed", category: "validation", required: true, status: "pending" },
];

const PHASE3_CHECKLIST: ChecklistItem[] = [
  ...PHASE2_CHECKLIST.map((c) => ({ ...c, status: c.id.startsWith("phase1-") ? "done" as const : c.status })),
  { id: "catalog-flow", label: "Live visual catalog flow tested on phone", category: "workflow", required: true, status: "pending" },
  { id: "sale-entry", label: "Sale entry creates inventory + accounting side-effects", category: "workflow", required: true, status: "pending" },
  { id: "discount-approval", label: "Discount approval workflow validated", category: "workflow", required: true, status: "pending" },
  { id: "rejection-reasons", label: "Customer rejection reasons captured consistently", category: "validation", required: true, status: "pending" },
];

const PHASE4_CHECKLIST: ChecklistItem[] = [
  { id: "board-post", label: "Board message post + photo forward tested", category: "workflow", required: true, status: "pending" },
  { id: "board-link", label: "Link message/photo to product/order/job validated", category: "workflow", required: true, status: "pending" },
  { id: "board-create-order", label: "Create order/job from board message tested", category: "workflow", required: true, status: "pending" },
  { id: "board-search", label: "Board message search functional", category: "validation", required: true, status: "pending" },
];

const PHASE5_CHECKLIST: ChecklistItem[] = [
  { id: "data-volume", label: "Sufficient workflow data for pattern detection", category: "test_data", required: true, status: "pending" },
  { id: "dead-stock-gallery", label: "Dead stock visual gallery populated from real data", category: "validation", required: true, status: "pending" },
  { id: "ai-fallback", label: "Manual fallback documented when AI unavailable", category: "fallback", required: true, status: "pending" },
  { id: "ocr-improvements", label: "OCR automation improvements tested", category: "workflow", required: false, status: "pending" },
];

const PHASE1_MODULES: ModuleId[] = ["home", "inward", "products", "inventory", "legacy", "accounting", "settings", "orders"];
const PHASE1_FEATURES: FeatureId[] = ["basic_gst_export", "reorder_flow", "settings_limited"];
const PHASE2_MODULES: ModuleId[] = [...PHASE1_MODULES.filter((m) => m !== "orders"), "production", "orders"];
const PHASE2_FEATURES: FeatureId[] = [...PHASE1_FEATURES, "wip_dashboard", "khaka_design_records", "production_jobs", "qc_records", "jobwork_cost_entries", "reorder_flow"];
const PHASE3_MODULES: ModuleId[] = [...PHASE2_MODULES, "retail", "insights"];
const PHASE3_FEATURES: FeatureId[] = [...PHASE2_FEATURES, "discount_approval", "partial_set_sale", "dead_stock_gallery", "customer_crm", "settings_limited"];
const PHASE4_MODULES: ModuleId[] = [...PHASE3_MODULES, "messages"];
const PHASE4_FEATURES: FeatureId[] = [...PHASE3_FEATURES, "board_message_search", "external_party_boards", "settings_full"];
const PHASE5_MODULES: ModuleId[] = [...PHASE4_MODULES, "discover", "vocabulary", "exports"];
const ALL_FEATURES: FeatureId[] = [
  "basic_gst_export", "advanced_gst_export", "ocr_automation", "ai_similarity", "customer_crm",
  "full_procurement", "reorder_flow", "visual_insights", "supplier_intelligence",
  "karigar_intelligence", "customer_preference_insights", "similar_product_search",
  "board_message_search", "external_party_boards", "discount_approval", "partial_set_sale",
  "dead_stock_gallery", "wip_dashboard", "khaka_design_records", "production_jobs", "qc_records",
  "jobwork_cost_entries", "settings_limited", "settings_full", "module_maturity_metadata",
  "phase_preview", "experimental_modules", "local_services",
];

export const PHASES: Record<PhaseId, PhaseConfig> = {
  internal: {
    id: "internal",
    name: "Internal Testing",
    description: "Used by the team only. All modules, debug tools, and experimental features visible.",
    visibleModules: ALL_MODULES,
    enabledFeatures: ALL_FEATURES,
    disabledFeatures: [],
    warningBanner: "Internal Mode: All modules visible. Not safe for pilot use.",
    requiredWorkflows: ["All workflows available for testing"],
    pilotReadinessChecklist: [
      ...PHASE1_CHECKLIST,
      { id: "internal-note", label: "This phase is for internal testing only", category: "policy", required: false, status: "not_applicable" },
    ],
  },
  phase1: {
    id: "phase1",
    name: "Inward + Inventory Pilot",
    description: "First store pilot. Inward, products, inventory, old data lookup, basic CA export.",
    visibleModules: PHASE1_MODULES,
    enabledFeatures: PHASE1_FEATURES,
    disabledFeatures: ["advanced_gst_export", "full_procurement", "ai_similarity", "customer_crm", "visual_insights", "board_message_search", "ocr_automation"],
    warningBanner: "Phase 1 Pilot: Inward + Inventory only. Production, Retail, Communication, and AI modules are intentionally hidden.",
    requiredWorkflows: [
      "Invoice/photo or manual supplier purchase entry",
      "Purchase entry confirmed",
      "Product created or linked as reorder",
      "Product photo attached",
      "Inventory created",
      "Godown movement tracked",
      "Basic accounting/GST export generated",
      "Event/activity log updated",
    ],
    pilotReadinessChecklist: PHASE1_CHECKLIST,
  },
  phase2: {
    id: "phase2",
    name: "Production Pilot",
    description: "After Phase 1 is trusted. Adds production, khaka/design, QC, WIP dashboard.",
    visibleModules: PHASE2_MODULES,
    enabledFeatures: PHASE2_FEATURES,
    disabledFeatures: ["customer_crm", "discount_approval", "visual_insights", "ai_similarity", "board_message_search", "full_procurement"],
    warningBanner: "Phase 2 Pilot: Production work added. Retail, communication, and AI remain hidden.",
    requiredWorkflows: [
      "Product/design created",
      "Send to dyer/karigar/tailor/finishing",
      "Attach photo + instructions",
      "Mark returned",
      "Quality check logged",
      "Quoted/agreed rate entered",
      "Cost added to product",
      "WIP dashboard updates",
    ],
    pilotReadinessChecklist: PHASE2_CHECKLIST,
  },
  phase3: {
    id: "phase3",
    name: "Retail / Sales Pilot",
    description: "Salesperson-facing flow with live catalog and customer interactions.",
    visibleModules: PHASE3_MODULES,
    enabledFeatures: PHASE3_FEATURES,
    disabledFeatures: ["board_message_search", "ai_similarity", "visual_insights", "supplier_intelligence", "full_procurement"],
    warningBanner: "Phase 3 Pilot: Sales & Catalogue added. Communication boards and AI remain hidden.",
    requiredWorkflows: [
      "Salesperson opens live visual catalog",
      "Shows product to customer",
      "Marks liked/rejected/sold",
      "Sale entry created",
      "Inventory updates",
      "Customer interaction saved",
      "Rejection reason captured",
    ],
    pilotReadinessChecklist: PHASE3_CHECKLIST,
  },
  phase4: {
    id: "phase4",
    name: "Messages Pilot",
    description: "Internal WhatsApp-like memory layer with party boards and message linking.",
    visibleModules: PHASE4_MODULES,
    enabledFeatures: PHASE4_FEATURES,
    disabledFeatures: ["ai_similarity", "visual_insights", "supplier_intelligence", "karigar_intelligence", "ocr_automation"],
    warningBanner: "Phase 4 Pilot: Message boards added. AI intelligence layer remains hidden.",
    requiredWorkflows: [
      "User opens supplier/karigar board",
      "Posts/forwards photo/message",
      "Links it to product/order/job",
      "Creates order/job from board message",
      "Event log captures action",
    ],
    pilotReadinessChecklist: PHASE4_CHECKLIST,
  },
  phase5: {
    id: "phase5",
    name: "Intelligence / AI Layer",
    description: "Full OS exposure including visual insights, supplier/karigar intelligence, and AI assist.",
    visibleModules: PHASE5_MODULES,
    enabledFeatures: ALL_FEATURES.filter((f) => f !== "experimental_modules" && f !== "local_services"),
    disabledFeatures: [],
    warningBanner: "Phase 5: Full Satvaseekr OS with intelligence layer enabled.",
    requiredWorkflows: [
      "Visual dead stock/sell-through gallery",
      "Filter by supplier/karigar/category",
      "See patterns from workflow data",
      "Optionally use AI suggestions",
    ],
    pilotReadinessChecklist: PHASE5_CHECKLIST,
  },
};

export const DEFAULT_PHASE: PhaseId = "internal";

export const VALID_PHASES: PhaseId[] = ["internal", "phase1", "phase2", "phase3", "phase4", "phase5"];

export function parsePhaseId(value: string | undefined): PhaseId {
  if (value && VALID_PHASES.includes(value as PhaseId)) return value as PhaseId;
  return DEFAULT_PHASE;
}

/** Which phase first exposes each module (for "coming next phase" badges) */
export const MODULE_FIRST_PHASE: Partial<Record<ModuleId, PhaseId>> = {
  production: "phase2",
  retail: "phase3",
  messages: "phase4",
  insights: "phase3",
  discover: "phase5",
  vocabulary: "phase5",
  exports: "phase5",
  debug_tools: "internal",
  raw_event_log: "internal",
  seed_tools: "internal",
  feature_flags: "internal",
};
