import type { OpsEventName } from "@/lib/observability/model";

/**
 * Threadflo Living Map product graph, version-controlled.
 *
 * Stable architecture lives here, not in Postgres. Runtime rows (ops_events,
 * intelligence_insights, intelligence_proposals, living_map_outcome_assessments)
 * reference nodes by id. An id is never renamed or reused: retire it instead.
 *
 * Every evidence path must exist in this repository (checked by tests). Status is
 * what the code on this branch shows. It says nothing about any hosted deployment.
 */
export const GRAPH_VERSION = 5;

export const NODE_KINDS = ["module", "workflow", "step", "entity", "agent", "model", "capability", "integration", "infrastructure", "technology", "intelligence"] as const;
export const EDGE_KINDS = ["depends_on", "reads_from", "writes_to", "triggers", "produces", "belongs_to", "evaluated_by"] as const;

export type NodeKind = (typeof NODE_KINDS)[number];
export type EdgeKind = (typeof EDGE_KINDS)[number];

/** implemented: code on this branch. partial: some declared parts are absent. disabled: present but switched off with a blocker. proposed: no implementation in this snapshot. */
export type ImplementationStatus = "implemented" | "partial" | "disabled" | "proposed";

export type NodeEvidence = {
  code: string[];
  specs?: string[];
  tests?: string[];
  migrations?: string[];
};

/** Existing records that already describe this node at runtime. */
export type NodeTelemetry = {
  opsEvents?: OpsEventName[];
  /** Declared in OPS_EVENT_NAMES but never emitted. */
  reservedOpsEvents?: OpsEventName[];
  /** Success and failure events that together cover every attempt. Failure and retry rates exist only where this is set. */
  outcomes?: { success: OpsEventName[]; failure: OpsEventName[] };
  operations?: string[];
  insightRules?: string[];
  proposalCapabilities?: string[];
  tables?: string[];
};

export type GraphNode = {
  id: string;
  kind: NodeKind;
  name: string;
  summary: string;
  status: ImplementationStatus;
  /** Explain every state other than implemented. */
  gap?: string;
  evidence: NodeEvidence;
  telemetry?: NodeTelemetry;
  /** Pull request numbers that describe this node. A pull request is never code evidence. */
  reviews?: number[];
};

export type GraphEdge = { from: string; kind: EdgeKind; to: string; note?: string };

const ID = /^(module|workflow|step|entity|agent|model|capability|integration|infra|technology|intelligence):[a-z0-9][a-z0-9._-]{1,60}$/;
const PREFIX: Record<NodeKind, string> = {
  module: "module", workflow: "workflow", step: "step", entity: "entity",
  agent: "agent", model: "model", capability: "capability", integration: "integration", infrastructure: "infra",
  // The second HQ saved records under these prefixes. They stay as written.
  technology: "technology", intelligence: "intelligence",
};

/** Which node kinds each relationship may join. Anything else is a modelling error. */
export const EDGE_RULES: Record<EdgeKind, { from: NodeKind[]; to: NodeKind[] }> = {
  belongs_to: { from: ["workflow", "step", "entity", "agent", "model", "capability", "integration", "infrastructure", "intelligence"], to: ["module", "workflow", "intelligence"] },
  depends_on: { from: ["module", "workflow", "step", "agent", "model", "capability", "integration", "technology", "intelligence"], to: ["module", "workflow", "model", "capability", "integration", "infrastructure", "technology", "intelligence"] },
  reads_from: { from: ["workflow", "step", "model", "capability", "integration"], to: ["entity"] },
  writes_to: { from: ["workflow", "step", "capability", "integration"], to: ["entity"] },
  triggers: { from: ["workflow", "step"], to: ["workflow", "step"] },
  produces: { from: ["workflow", "step", "model", "capability"], to: ["entity"] },
  evaluated_by: { from: ["workflow", "model", "capability"], to: ["infrastructure"] },
};

const M = "supabase/migrations/";

export const GRAPH_NODES: GraphNode[] = [
  // An app-level goal is an independent scope. No member inherits access from it.
  { id: "infra:threadflo", kind: "infrastructure", name: "Threadflo", summary: "Let staff record work as it happens, trace every piece, and help owners run the shop from those same records.", status: "partial",
    gap: "Reconciliation with a connected accounting company is still unverified.", evidence: { code: ["app/purchase", "app/production", "app/sales", "components/threadflo/More.tsx"], specs: ["PRODUCT.md"] } },
  { id: "agent:order-operations", kind: "agent", name: "Order Operations", summary: "Flag order exceptions and guide staff to the right follow-up.", status: "partial",
    gap: "A hosted order exception has not been verified.", evidence: { code: ["lib/server/sales-workspace.ts"], specs: ["docs/architecture/future-agent-roadmap.md"] } },
  { id: "agent:product-stock", kind: "agent", name: "Product & Stock", summary: "Help staff verify stock availability and review purchase recommendations.", status: "partial",
    gap: "Agent-level acceptance is not recorded.", evidence: { code: ["lib/inventory/domain.ts"], specs: ["docs/architecture/future-agent-roadmap.md"] } },
  { id: "agent:advertising", kind: "agent", name: "Advertising", summary: "Help staff review creative and prepare campaigns.", status: "partial",
    gap: "Agent-level acceptance is not recorded.", evidence: { code: ["lib/integrations/meta-ads"], specs: ["docs/architecture/future-agent-roadmap.md"] } },
  { id: "agent:customer-assistance", kind: "agent", name: "Customer Assistance", summary: "Help staff answer questions using product evidence.", status: "partial",
    gap: "Agent-level acceptance is not recorded.", evidence: { code: ["lib/intelligence"], specs: ["docs/architecture/future-agent-roadmap.md"] } },
  { id: "agent:cash-reconciliation", kind: "agent", name: "Cash & Reconciliation", summary: "Explain where each payment went and which differences still need action.", status: "partial",
    gap: "A labelled statement still needs to be reconciled against a real discrepancy.",
    evidence: { code: ["app/api/intelligence/cash-reconciliation/route.ts", "lib/server/cash-reconciliation.ts"], tests: ["scripts/cash-reconciliation-v2.test.mjs"] } },
  { id: "agent:storefront-conversion", kind: "agent", name: "Storefront & Conversion", summary: "Explain a specific shopping obstacle with evidence the merchant can review.", status: "proposed",
    gap: "The storefront draft is separate from this branch.", evidence: { code: [] } },
  { id: "model:visual-matching", kind: "model", name: "Visual matching", summary: "Recognize the same cap design across new product photos.", status: "partial",
    gap: "Exploratory checks do not verify the 27-pair benchmark.", evidence: { code: ["lib/vision/jev-experiment"], specs: ["docs/vision/JEV_DESIGN_MATCH_EXPERIMENT.md"] } },
  { id: "model:internal-intelligence", kind: "model", name: "Internal intelligence", summary: "Explain business outcomes through profiles traceable to their source records.", status: "partial",
    gap: "An end-to-end profile trace has not been reviewed.", evidence: { code: ["lib/intelligence"], specs: ["docs/INTELLIGENCE_TWO_TRACK_ARCHITECTURE_20261106.md"] } },
  { id: "capability:stock-reservations", kind: "capability", name: "Stock reservations", summary: "Held quantities come from scoped sales records.", status: "implemented",
    evidence: { code: ["lib/server/sales-workspace.ts"], specs: ["docs/implementation/2026-11-18/final-design/CONTRACT.md"] } },
  // Modules
  { id: "module:purchase", kind: "module", name: "Purchase", summary: "Purchase entry, invoice capture, returns and receipt valuation.", status: "implemented",
    evidence: { code: ["app/purchase", "lib/server/operational/mutations.ts", "lib/server/retail-purchase.ts"], specs: ["docs/PURCHASE_INVOICE_IMPLEMENTATION.md"], tests: ["scripts/purchase-entry-tests.ts"] },
    // purchase.failed is emitted for both inward and return, so the rate is only defined across both.
    telemetry: { opsEvents: ["purchase.failed"], outcomes: { success: ["purchase.created", "purchase.return_created"], failure: ["purchase.failed"] } } },
  { id: "module:production", kind: "module", name: "Production", summary: "Job issue and receive with karigars, production workspace and planning.", status: "implemented",
    evidence: { code: ["app/production", "lib/production", "lib/server/production-workspace.ts"], specs: ["docs/PRODUCTION_ONE_JOB.md"], tests: ["scripts/production-workspace-tests.ts"] } },
  { id: "module:sales", kind: "module", name: "Sales", summary: "Connected sales visits, sale posting, returns and customer balances.", status: "implemented",
    evidence: { code: ["app/sales", "lib/server/sales-workspace.ts"], specs: ["docs/SALES_CONNECTED_VISIT.md"], tests: ["scripts/sales-connected-tests.ts"] },
    // sale.failed is emitted for both sale and sales return.
    telemetry: { opsEvents: ["sale.failed"], outcomes: { success: ["sale.completed", "sale.return_created"], failure: ["sale.failed"] } } },
  { id: "module:masters", kind: "module", name: "Item Master / Masters", summary: "Item catalogue, naming and product identity.", status: "implemented",
    evidence: { code: ["app/master", "app/api/item-master/route.ts", "lib/server/item-master-catalogue.ts"], specs: ["docs/ITEM_MASTER_REDESIGN.md"], tests: ["scripts/item-master-local-tests.ts"], migrations: [`${M}056_item_master_catalogue.sql`] } },
  { id: "module:inventory", kind: "module", name: "Inventory", summary: "Stock positions, movements, godown transfer and product search.", status: "implemented",
    evidence: { code: ["app/inventory", "lib/inventory/domain.ts"], tests: ["scripts/inventory-integrity-tests.ts"] } },
  { id: "module:intelligence", kind: "module", name: "Intelligence", summary: "Ask, Reports, deterministic insights and approved actions.", status: "implemented",
    evidence: { code: ["app/api/intelligence/workspace/route.ts", "lib/intelligence/capabilities.ts"], specs: ["docs/INTELLIGENCE_V4.md"], tests: ["scripts/intelligence-v4-unit-tests.ts"], migrations: [`${M}029_intelligence_workspace.sql`, `${M}060_intelligence_insights_actions.sql`] } },
  { id: "module:vision", kind: "module", name: "Vision / OCR", summary: "Invoice extraction and garment image analysis.", status: "implemented",
    evidence: { code: ["lib/server/invoice-ingestion.ts", "lib/server/garment-worker.ts", "lib/server/vision-provider.ts"], specs: ["docs/invoice-ingestion.md", "docs/GARMENT_WORKER.md"], tests: ["scripts/vision-tests.ts"], migrations: [`${M}009_vision_review.sql`, `${M}016_visual_decomposition.sql`] } },
  { id: "module:bridge", kind: "module", name: "Threadflo Bridge", summary: "Desktop agent for printing, ERP sync and shop import.", status: "partial",
    gap: "Desktop setup, printing and accounting delivery still need a complete review on the intended devices.",
    evidence: { code: ["lib/bridge", "app/api/bridge", "bridge-desktop/main.cjs"], specs: ["docs/bridge/README.md", "docs/bridge/IMPLEMENTATION_STATUS.md"], tests: ["scripts/bridge-tests.ts"], migrations: [`${M}053_threadflo_bridge.sql`] } },
  { id: "module:accounting", kind: "module", name: "Accounting integrations", summary: "Outbox-driven sync of posted documents to accounting providers.", status: "implemented",
    evidence: { code: ["lib/integrations/accounting/sync-engine.ts", "app/api/integrations/accounting"], specs: ["docs/accounting/DEPLOYMENT.md"], tests: ["scripts/accounting-integration-tests.ts"], migrations: [`${M}008_accounting_integrations.sql`, `${M}017_accounting_outbox.sql`] } },
  { id: "module:observability", kind: "module", name: "Observability", summary: "Diagnostic events, error signals, support reports and the Living Map.", status: "implemented",
    evidence: { code: ["lib/observability/model.ts", "lib/observability/record.ts", "lib/living-map/graph.ts"], specs: ["docs/architecture/observability-and-agent-foundation.md", "docs/architecture/living-map-phase1.md"], tests: ["scripts/observability-tests.ts", "scripts/living-map-tests.ts"], migrations: [`${M}072_observability_foundation.sql`, `${M}073_observability_retention.sql`] } },

  // Customer orders and work plans already have their own code paths.
  { id: "workflow:sales.orders", kind: "workflow", name: "Sales Orders", summary: "Track customer orders and their fulfilment.", status: "implemented",
    evidence: { code: ["app/sales/orders/page.tsx", "app/api/sales/orders/route.ts"], tests: ["scripts/sales-order-tests.ts"] } },
  { id: "workflow:production.orders", kind: "workflow", name: "Production Orders", summary: "Plan production against demand and track work in progress.", status: "implemented",
    evidence: { code: ["lib/server/production-orders.ts"], tests: ["scripts/production-order-progress-tests.ts"] } },

  // Supplier orders are proposals. Invoice receipts are a different workflow.
  { id: "workflow:purchase.orders", kind: "workflow", name: "Purchase Orders", summary: "Track what the shop requested before the supplier sends it.", status: "proposed",
    gap: "A dedicated supplier ordering flow is still a proposal.", evidence: { code: [] } },
  { id: "step:purchase.order-create", kind: "step", name: "Create a supplier order", summary: "Ask a supplier for specific items and a delivery date.", status: "proposed",
    gap: "Who can confirm or revise the order is undecided.", evidence: { code: [] } },
  { id: "step:purchase.order-match", kind: "step", name: "Match a delivery", summary: "Compare the delivered goods with an earlier order.", status: "proposed",
    gap: "The invoice receipt flow does not establish a link to an earlier order.", evidence: { code: [] } },

  // Purchase
  { id: "workflow:purchase.review", kind: "workflow", name: "Review a purchase", summary: "Check supplier, items, quantities and tax before posting.", status: "implemented",
    evidence: { code: ["app/purchase/purchase-entry/page.tsx", "lib/server/retail-purchase.ts"], tests: ["scripts/retail-purchase-tests.ts"] } },
  { id: "step:purchase.partial-receipt", kind: "step", name: "Partial receipt by size", summary: "Separate arrived and outstanding goods by size.", status: "implemented",
    evidence: { code: ["lib/threadflo/purchase-receiving.ts", "app/more/purchases/[id]/page.tsx"] } },
  { id: "step:purchase.return-source", kind: "step", name: "Find the original invoice", summary: "Choose the recorded purchase that supplied the piece.", status: "implemented",
    evidence: { code: ["app/api/purchase-invoices/return-origins/route.ts", "app/purchase/purchase-returns/page.tsx"] } },
  { id: "step:purchase.return-one", kind: "step", name: "Return one piece", summary: "Confirm a single piece against its original purchase.", status: "implemented",
    evidence: { code: ["app/purchase/purchase-returns/page.tsx", "lib/threadflo/purchase-return-basis.ts"], tests: ["scripts/purchase-return-safety-tests.ts"] } },
  { id: "step:purchase.return-two-locations", kind: "step", name: "Return from two locations", summary: "Review a supplier return that includes goods from two locations.", status: "implemented",
    evidence: { code: ["app/api/purchase-invoices/return-batch/route.ts"], tests: ["scripts/purchase-return-batch-tests.ts"] } },
  { id: "step:purchase.return-unavailable", kind: "step", name: "Unavailable pieces", summary: "Prevent the return of unavailable stock.", status: "implemented",
    evidence: { code: ["lib/threadflo/purchase-return-basis.ts", "app/api/purchase-invoices/return-batch/route.ts"], tests: ["scripts/purchase-return-safety-tests.ts"] } },
  { id: "step:purchase.return-credit", kind: "step", name: "Link a supplier credit note", summary: "Attach the supplier document to the recorded return.", status: "implemented",
    evidence: { code: ["app/api/purchase-invoices/supplier-credit/route.ts", "lib/server/purchase-credit-evidence.ts"], tests: ["scripts/purchase-credit-evidence-target-tests.ts"] } },
  { id: "workflow:purchase.inward", kind: "workflow", name: "Post purchase inward", summary: "Commits a purchase and its stock through commit_purchase_inward.", status: "implemented",
    evidence: { code: ["lib/server/operational/mutations.ts"], tests: ["scripts/purchase-flow-tests.ts"], migrations: [`${M}019_operational_commit.sql`] },
    telemetry: { operations: ["purchase_inward"], opsEvents: ["purchase.created"], reservedOpsEvents: ["purchase.updated"], tables: ["operational_mutation_log"] } },
  { id: "workflow:purchase.return", kind: "workflow", name: "Post purchase return", summary: "Reverses a purchase through bridge_commit_purchase_return.", status: "implemented",
    evidence: { code: ["lib/server/operational/mutations.ts"], tests: ["scripts/purchase-return-safety-tests.ts"], migrations: [`${M}074_bridge_settlements_returns.sql`] },
    telemetry: { operations: ["purchase_return"], opsEvents: ["purchase.return_created"] } },
  { id: "workflow:purchase.invoice-capture", kind: "workflow", name: "Capture purchase invoice", summary: "Upload, background extraction and review of a supplier invoice.", status: "implemented",
    evidence: { code: ["lib/server/invoice-ingestion.ts", "lib/server/invoice-upload.ts", "lib/server/invoice-confirm.ts"], specs: ["docs/invoice-ingestion.md", "docs/AUTOMATIC_INVOICE_SCANNING.md"], tests: ["scripts/invoice-ingestion-tests.ts"], migrations: [`${M}050_invoice_ingestion.sql`] } },
  { id: "step:invoice.upload", kind: "step", name: "Invoice upload", summary: "Reserves and finalises the uploaded invoice source.", status: "implemented",
    evidence: { code: ["lib/server/invoice-ingestion.ts"], tests: ["scripts/invoice-ingestion-tests.ts"] },
    telemetry: { opsEvents: ["invoice.upload_started", "invoice.upload_completed", "invoice.upload_failed"], outcomes: { success: ["invoice.upload_completed"], failure: ["invoice.upload_failed"] }, tables: ["invoice_ingestions"] } },
  { id: "step:invoice.processing", kind: "step", name: "Invoice extraction", summary: "Worker reads the invoice and stores a versioned extraction.", status: "implemented",
    evidence: { code: ["lib/server/garment-worker.ts", "lib/server/invoice-worker.ts"], tests: ["scripts/invoice-worker-tests.ts"], migrations: [`${M}032_durable_invoice_scanning.sql`] },
    telemetry: { opsEvents: ["invoice.processing_started", "invoice.processing_completed", "invoice.processing_failed", "invoice.processing_retried"], outcomes: { success: ["invoice.processing_completed"], failure: ["invoice.processing_failed"] }, tables: ["document_extractions"] } },
  { id: "step:invoice.review", kind: "step", name: "Invoice review and confirm", summary: "Person checks the extracted draft and confirms it into a purchase.", status: "implemented",
    evidence: { code: ["app/api/invoices/confirm", "lib/server/invoice-confirm.ts"], tests: ["scripts/invoice-draft-tests.ts"], migrations: [`${M}025_invoice_draft_review.sql`] } },

  // Production
  { id: "workflow:production.job-issue", kind: "workflow", name: "Issue job to karigar", summary: "Sends material out through commit_job_issue.", status: "implemented",
    evidence: { code: ["lib/server/operational/mutations.ts"], tests: ["scripts/production-workspace-tests.ts"], migrations: [`${M}019_operational_commit.sql`] },
    telemetry: { operations: ["job_issue"], opsEvents: ["production.job_created", "production.job_failed"], reservedOpsEvents: ["production.job_updated", "production.job_completed"], outcomes: { success: ["production.job_created"], failure: ["production.job_failed"] } } },
  { id: "workflow:production.job-receive", kind: "workflow", name: "Receive job output", summary: "Receives finished output through commit_job_receive.", status: "implemented",
    evidence: { code: ["lib/server/operational/mutations.ts"], tests: ["scripts/production-workspace-tests.ts"], migrations: [`${M}086_production_received_outputs.sql`] },
    telemetry: { operations: ["job_receive"], opsEvents: ["production.receipt_created", "production.receipt_failed"], outcomes: { success: ["production.receipt_created"], failure: ["production.receipt_failed"] } } },
  { id: "workflow:production.workspace", kind: "workflow", name: "Production workspace commands", summary: "Revision-checked save and revise of a job through commit_production_workspace.", status: "partial",
    gap: "Workspace commands write production_job_events but emit no ops_events, so failure and retry rates are not measurable here.",
    evidence: { code: ["lib/server/production-workspace.ts"], specs: ["docs/PRODUCTION_ONE_JOB.md"], tests: ["scripts/production-workspace-tests.ts"], migrations: [`${M}033_production_workspace.sql`] },
    telemetry: { tables: ["production_job_events"] } },

  // Sales
  { id: "workflow:sales.sale", kind: "workflow", name: "Post sale", summary: "Commits a sale through commit_sale.", status: "implemented",
    evidence: { code: ["lib/server/operational/mutations.ts", "lib/server/sales-workspace.ts"], tests: ["scripts/sales-connected-tests.ts"], migrations: [`${M}034_sales_connected_visit.sql`] },
    telemetry: { operations: ["sale"], opsEvents: ["sale.completed"], reservedOpsEvents: ["sale.started"] } },
  { id: "workflow:sales.return", kind: "workflow", name: "Post sales return", summary: "Commits a return through commit_sales_return.", status: "implemented",
    evidence: { code: ["lib/server/operational/mutations.ts"], tests: ["scripts/retail-sales-tests.ts"] },
    telemetry: { operations: ["sales_return"], opsEvents: ["sale.return_created"] } },

  // Inventory
  { id: "workflow:inventory.godown-transfer", kind: "workflow", name: "Godown transfer", summary: "Moves stock between locations through commit_godown_transfer.", status: "implemented",
    evidence: { code: ["lib/server/operational/mutations.ts", "app/production/godown-transfer"], tests: ["scripts/inventory-integrity-tests.ts"] },
    telemetry: { operations: ["godown_transfer"], opsEvents: ["inventory.movement_created", "inventory.operation_failed"], reservedOpsEvents: ["inventory.adjustment_created"], outcomes: { success: ["inventory.movement_created"], failure: ["inventory.operation_failed"] } } },
  { id: "workflow:inventory.product-search", kind: "workflow", name: "Product search", summary: "Production product search, sampled at 20 events per store per minute.", status: "implemented",
    evidence: { code: ["app/api/production/products/search/route.ts"], tests: ["scripts/observability-tests.ts"] },
    telemetry: { opsEvents: ["inventory.search_completed", "system.api_error"] } },

  // Masters
  { id: "workflow:masters.settings", kind: "workflow", name: "Business settings", summary: "Find business details and the rules used to name and identify items.", status: "implemented",
    evidence: { code: ["components/threadflo/MoreSettings.tsx", "app/more/settings/page.tsx"] } },
  { id: "step:masters.business", kind: "step", name: "Business details", summary: "Review and update the selected business record.", status: "implemented",
    evidence: { code: ["components/threadflo/BusinessDetails.tsx", "app/more/settings/business/page.tsx"] } },
  { id: "step:masters.naming", kind: "step", name: "Codes and names", summary: "Configure item names and preview how codes identify catalogue records.", status: "implemented",
    evidence: { code: ["components/threadflo/CodeRules.tsx", "app/more/naming-logic/page.tsx"] } },
  { id: "workflow:masters.item-catalogue", kind: "workflow", name: "Maintain item catalogue", summary: "Create and edit catalogue items and their operations.", status: "partial",
    gap: "Catalogue operations are stored in catalogue_operations but emit no ops_events.",
    evidence: { code: ["lib/server/item-master-catalogue.ts", "app/api/item-master/route.ts"], tests: ["scripts/item-master-local-tests.ts"], migrations: [`${M}056_item_master_catalogue.sql`] },
    telemetry: { tables: ["catalogue_operations"] } },

  // Vision
  { id: "workflow:vision.garment-analysis", kind: "workflow", name: "Garment image analysis", summary: "Leased worker job that analyses product photos.", status: "implemented",
    evidence: { code: ["lib/server/garment-worker.ts", "lib/server/garment-queue.ts"], specs: ["docs/GARMENT_WORKER.md"], tests: ["scripts/garment-lease-tests.ts"], migrations: [`${M}031_garment_worker_leases.sql`] },
    telemetry: { opsEvents: ["system.background_job_failed", "system.background_job_recovered"], tables: ["visual_pipeline_runs", "visual_human_corrections"] } },
  { id: "model:invoice-extraction", kind: "model", name: "Invoice extraction model", summary: "Provider model that reads invoices. Each extraction stores provider, model, schema_version and prompt_version.", status: "implemented",
    evidence: { code: ["lib/server/vision-provider.ts", "lib/invoice-ocr.ts"], tests: ["scripts/vision-provider-tests.ts"], migrations: [`${M}009_vision_review.sql`] },
    telemetry: { tables: ["document_extractions"] } },
  { id: "model:garment-attributes", kind: "model", name: "Garment attribute classifiers", summary: "Versioned candidate classifiers with frozen datasets, approvals and deployments.", status: "implemented",
    evidence: { code: ["lib/intelligence/improvement/registry.ts"], specs: ["docs/model-improvement.md"], tests: ["scripts/model-improvement-tests.ts"], migrations: [`${M}052_model_improvement_registry.sql`] },
    telemetry: { tables: ["model_improvement_experiments", "visual_human_corrections"] } },

  // Intelligence
  { id: "workflow:intelligence.ask", kind: "workflow", name: "Ask", summary: "One planner call, bounded deterministic steps. Run metrics hold no question text.", status: "implemented",
    evidence: { code: ["lib/intelligence/ask.ts", "lib/server/intelligence-workspace.ts"], specs: ["docs/INTELLIGENCE_V4.md"], tests: ["scripts/intelligence-workspace-tests.ts"], migrations: [`${M}035_intelligence_ask_reports.sql`] },
    telemetry: { tables: ["intelligence_runs"] } },
  { id: "workflow:intelligence.reports", kind: "workflow", name: "Reports", summary: "Shared report calculator with frozen snapshots and CSV export.", status: "implemented",
    evidence: { code: ["lib/intelligence/reports.ts", "lib/server/intelligence-reports.ts"], tests: ["scripts/intelligence-v4-tests.ts"], migrations: [`${M}035_intelligence_ask_reports.sql`] },
    telemetry: { tables: ["intelligence_report_runs"] } },
  { id: "workflow:intelligence.insight-evaluation", kind: "workflow", name: "Insight evaluation", summary: "Evaluates enabled rules on read, at most once per TTL, without a model call.", status: "implemented",
    evidence: { code: ["lib/server/intelligence-insights.ts", "lib/intelligence/insights.ts"], tests: ["scripts/intelligence-v4-tests.ts"], migrations: [`${M}060_intelligence_insights_actions.sql`] },
    telemetry: { tables: ["intelligence_insight_evaluations"] } },
  { id: "step:intelligence.insight-engagement", kind: "step", name: "Insight engagement", summary: "Display, open and decision events for an insight occurrence.", status: "partial",
    gap: "The server records dismiss and snooze. Display and open need the insight cards to post action insight-engagement, which is not wired yet.",
    evidence: { code: ["app/api/intelligence/workspace/route.ts", "lib/server/intelligence-insights.ts", "lib/living-map/measurement.ts"], specs: ["docs/architecture/living-map-phase1.md"], tests: ["scripts/living-map-tests.ts"] },
    telemetry: { opsEvents: ["intelligence.insight_displayed", "intelligence.insight_opened", "intelligence.insight_decided"], tables: ["intelligence_insight_states"] } },
  { id: "capability:insight.jobs-overdue", kind: "capability", name: "Overdue jobs insight", summary: "Sent job past its recorded due date with output still to come back.", status: "implemented",
    evidence: { code: ["lib/intelligence/insights.ts"], tests: ["scripts/intelligence-v4-tests.ts"] }, telemetry: { insightRules: ["jobs-overdue"], tables: ["intelligence_insights"] } },
  { id: "capability:insight.unsold-stock", kind: "capability", name: "Unsold stock insight", summary: "Stock held for the whole period with no recorded sale.", status: "implemented",
    evidence: { code: ["lib/intelligence/insights.ts"], tests: ["scripts/intelligence-v4-tests.ts"] }, telemetry: { insightRules: ["unsold-stock"], tables: ["intelligence_insights"] } },
  { id: "capability:insight.slow-movers", kind: "capability", name: "Slow movers insight", summary: "Same-unit stock of at least 10 with at most 2 sold over 60 days.", status: "implemented",
    evidence: { code: ["lib/intelligence/insights.ts"], tests: ["scripts/intelligence-v4-tests.ts"] }, telemetry: { insightRules: ["slow-movers"], tables: ["intelligence_insights"] } },
  { id: "capability:insight.customer-balances", kind: "capability", name: "Customer balances insight", summary: "Outstanding customer balances.", status: "implemented",
    evidence: { code: ["lib/intelligence/insights.ts"], tests: ["scripts/intelligence-v4-tests.ts"] }, telemetry: { insightRules: ["customer-balances"], tables: ["intelligence_insights"] } },
  { id: "capability:insight.supplier-quality", kind: "capability", name: "Supplier quality insight", summary: "Declared rule, switched off.", status: "disabled",
    gap: "No validated denominators for supplier quality.", evidence: { code: ["lib/intelligence/insights.ts"] }, telemetry: { insightRules: ["supplier-quality"] } },
  { id: "capability:insight.return-rate", kind: "capability", name: "Return rate insight", summary: "Declared rule, switched off.", status: "disabled",
    gap: "No validated return-rate rules.", evidence: { code: ["lib/intelligence/insights.ts"] }, telemetry: { insightRules: ["return-rate"] } },
  { id: "capability:action.purchase-delivery", kind: "capability", name: "Purchase delivery correction", summary: "Approved proposal that corrects a received purchase's delivery charge in one transaction.", status: "implemented",
    evidence: { code: ["lib/server/intelligence-workspace.ts"], tests: ["scripts/intelligence-connected-tests.ts"], migrations: [`${M}060_intelligence_insights_actions.sql`] },
    telemetry: { proposalCapabilities: ["purchase.delivery"], tables: ["intelligence_proposals", "intelligence_audit"] } },
  { id: "capability:action.production-due-date", kind: "capability", name: "Production due-date change", summary: "Approved proposal replayed through the idempotent Production revise command.", status: "implemented",
    evidence: { code: ["lib/server/intelligence-actions.ts"], specs: ["docs/INTELLIGENCE_V4.md"], tests: ["scripts/intelligence-v4-tests.ts"], migrations: [`${M}060_intelligence_insights_actions.sql`] },
    telemetry: { proposalCapabilities: ["production.due_date"], tables: ["intelligence_proposals", "intelligence_audit", "production_job_events"] } },

  // Bridge and accounting
  { id: "workflow:bridge.erp-sync", kind: "workflow", name: "Bridge ERP sync", summary: "Leased sync jobs between Threadflo and a desktop ERP through the Bridge agent.", status: "implemented",
    evidence: { code: ["lib/bridge/service.ts", "app/api/bridge/sync-jobs"], specs: ["docs/bridge/README.md"], tests: ["scripts/bridge-tests.ts"], migrations: [`${M}053_threadflo_bridge.sql`] },
    telemetry: { tables: ["sync_jobs", "sync_attempts", "bridge_events"] } },
  { id: "workflow:bridge.printing", kind: "workflow", name: "Bridge label printing", summary: "Print jobs with attempts, sent to paired printers.", status: "implemented",
    evidence: { code: ["lib/bridge/labels.ts", "app/api/bridge/print-jobs"], tests: ["scripts/bridge-tests.ts"], migrations: [`${M}053_threadflo_bridge.sql`] },
    telemetry: { tables: ["print_jobs", "print_job_attempts"] } },
  { id: "integration:accounting.sync", kind: "integration", name: "Accounting sync", summary: "Outbox sync of posted documents. Enqueue failures after a post emit system.integration_failed.", status: "implemented",
    evidence: { code: ["lib/integrations/accounting/sync-engine.ts", "lib/integrations/accounting/client-enqueue.ts"], specs: ["docs/accounting/DEPLOYMENT.md"], tests: ["scripts/accounting-integration-tests.ts"], migrations: [`${M}017_accounting_outbox.sql`] },
    telemetry: { opsEvents: ["system.integration_failed"], tables: ["accounting_sync_events", "accounting_sync_attempts"] } },
  { id: "integration:zoho-books", kind: "integration", name: "Zoho Books", summary: "Zoho Books provider for accounting and Bridge sync.", status: "implemented",
    evidence: { code: ["lib/bridge/zoho", "app/api/integrations/zoho"], tests: ["scripts/zoho-bridge-tests.ts"], migrations: [`${M}081_bridge_zoho_books.sql`] } },

  // Observability
  { id: "workflow:observability.support-report", kind: "workflow", name: "Need help? report", summary: "Tenant-scoped report from the app, reviewed at /internal/ops.", status: "implemented",
    evidence: { code: ["lib/observability/issues.ts", "components/observability/HelpReport.tsx"], tests: ["scripts/observability-tests.ts"] },
    telemetry: { opsEvents: ["support.report_submitted"], tables: ["support_issues", "support_issue_occurrences"] } },
  { id: "infra:ops-events", kind: "infrastructure", name: "Diagnostic events", summary: "ops_events, ops_errors and ops_issue_signals. Best effort, written after the business commit, kept 90 and 45 days.", status: "implemented",
    evidence: { code: ["lib/observability/record.ts", "lib/observability/hooks.ts"], specs: ["docs/architecture/observability-and-agent-foundation.md"], tests: ["scripts/observability-db-tests.ts"], migrations: [`${M}072_observability_foundation.sql`, `${M}073_observability_retention.sql`] },
    telemetry: { tables: ["ops_events", "ops_errors", "ops_issue_signals"] } },
  { id: "infra:operational-commit", kind: "infrastructure", name: "Operational commit boundary", summary: "Idempotency keys and mutation log around every posted operation.", status: "implemented",
    evidence: { code: ["lib/server/operational/mutations.ts", "lib/server/operational/authz.ts"], tests: ["scripts/ops-security-tests.ts"], migrations: [`${M}012_operational_cutover.sql`, `${M}019_operational_commit.sql`] },
    telemetry: { tables: ["operational_idempotency_keys", "operational_mutation_log"] } },
  { id: "infra:background-workers", kind: "infrastructure", name: "Leased background workers", summary: "Database leases, heartbeats and claim tokens for invoice and garment jobs.", status: "implemented",
    evidence: { code: ["lib/server/garment-worker.ts", "lib/server/garment-queue.ts"], specs: ["docs/GARMENT_WORKER.md"], tests: ["scripts/garment-lease-tests.ts"], migrations: [`${M}031_garment_worker_leases.sql`] } },
  { id: "infra:supabase-auth", kind: "infrastructure", name: "Supabase auth and tenancy", summary: "Session auth, business membership and RLS helpers.", status: "implemented",
    evidence: { code: ["lib/server/auth.ts", "lib/server/operational/authz.ts"], specs: ["docs/AUTH_PRODUCTION.md"], tests: ["scripts/auth-session-policy-tests.ts"] } },
  { id: "infra:intelligence-eval", kind: "infrastructure", name: "Intelligence planner evaluation", summary: "Fixture evaluation of the Ask planner. Fixture results are not model accuracy.", status: "implemented",
    evidence: { code: ["lib/intelligence/evaluation.ts"], tests: ["scripts/intelligence-tests.ts"] } },
  { id: "infra:vision-benchmark", kind: "infrastructure", name: "Vision benchmark", summary: "Python benchmark suite and quality evaluations for vision models.", status: "implemented",
    evidence: { code: ["scripts/vision_benchmark"], specs: ["docs/vision/QUALITY_EVALUATION_20261022.md"], tests: ["scripts/vision_benchmark/test_suite.py"] } },
  { id: "infra:outcome-assessments", kind: "infrastructure", name: "Outcome assessments", summary: "Immutable, versioned, evidence-graded assessments of recommendations.", status: "implemented",
    evidence: { code: ["lib/living-map/measurement.ts", "lib/living-map/sources.ts"], specs: ["docs/architecture/living-map-phase1.md"], tests: ["scripts/living-map-db-tests.ts"], migrations: [`${M}089_living_map_outcome_assessments.sql`] },
    telemetry: { tables: ["living_map_outcome_assessments"] } },

  // Core entities (business source of truth unless stated)
  { id: "entity:purchase", kind: "entity", name: "Purchase entry", summary: "purchase_entries and purchase_invoice_receipts.", status: "implemented",
    evidence: { code: ["lib/server/operational/mutations.ts"], migrations: [`${M}003_os_first_workflow.sql`, `${M}026_purchase_invoice_lifecycle.sql`] }, telemetry: { tables: ["purchase_entries", "purchase_invoice_receipts"] } },
  { id: "entity:sale", kind: "entity", name: "Sale", summary: "sale_entries and connected sales visits.", status: "implemented",
    evidence: { code: ["lib/server/sales-workspace.ts"], migrations: [`${M}004_backend_data_backbone.sql`, `${M}034_sales_connected_visit.sql`] }, telemetry: { tables: ["sale_entries", "sales_visits"] } },
  { id: "entity:production-job", kind: "entity", name: "Production job", summary: "production_jobs and their production_job_events.", status: "implemented",
    evidence: { code: ["lib/server/production-workspace.ts"], migrations: [`${M}001_initial_schema.sql`, `${M}033_production_workspace.sql`] }, telemetry: { tables: ["production_jobs", "production_job_events"] } },
  { id: "entity:product", kind: "entity", name: "Product / item", summary: "products and catalogue items.", status: "implemented",
    evidence: { code: ["lib/server/item-master-catalogue.ts"], migrations: [`${M}001_initial_schema.sql`, `${M}056_item_master_catalogue.sql`] }, telemetry: { tables: ["products"] } },
  { id: "entity:inventory-movement", kind: "entity", name: "Inventory movement", summary: "inventory_movements written by the commit functions.", status: "implemented",
    evidence: { code: ["lib/inventory/domain.ts"], migrations: [`${M}001_initial_schema.sql`] }, telemetry: { tables: ["inventory_movements"] } },
  { id: "entity:invoice-document", kind: "entity", name: "Invoice document and extraction", summary: "vision_documents, invoice_ingestions and document_extractions.", status: "implemented",
    evidence: { code: ["lib/server/invoice-ingestion.ts"], migrations: [`${M}009_vision_review.sql`, `${M}050_invoice_ingestion.sql`] }, telemetry: { tables: ["vision_documents", "invoice_ingestions", "document_extractions"] } },
  { id: "entity:insight", kind: "entity", name: "Intelligence insight", summary: "Derived. One row per business, branch and condition, with rule version and occurrence.", status: "implemented",
    evidence: { code: ["lib/server/intelligence-insights.ts"], migrations: [`${M}060_intelligence_insights_actions.sql`] }, telemetry: { tables: ["intelligence_insights", "intelligence_insight_states"] } },
  { id: "entity:proposal", kind: "entity", name: "Intelligence proposal and audit", summary: "Immutable proposal with operation id. intelligence_audit records the executed change once.", status: "implemented",
    evidence: { code: ["lib/server/intelligence-actions.ts"], migrations: [`${M}029_intelligence_workspace.sql`, `${M}060_intelligence_insights_actions.sql`] }, telemetry: { tables: ["intelligence_proposals", "intelligence_audit"] } },
  { id: "entity:accounting-sync-event", kind: "entity", name: "Accounting sync event", summary: "Outbox rows and their attempts.", status: "implemented",
    evidence: { code: ["lib/integrations/accounting/repository.ts"], migrations: [`${M}008_accounting_integrations.sql`, `${M}017_accounting_outbox.sql`] }, telemetry: { tables: ["accounting_sync_events", "accounting_sync_attempts"] } },

  // Additional merchant journeys. A map shortcut never creates a membership.
  { id: "workflow:purchase.new", kind: "workflow", name: "New purchase", status: "implemented",
    summary: "Turn a supplier invoice into an accurate record of the goods received, even when the delivery is incomplete.",
    evidence: { code: ["components/threadflo/purchase-entry/PurchaseEntry.tsx", "components/threadflo/purchase-entry/PurchaseReview.tsx"], tests: ["scripts/integration/v3-captured-purchase.cjs"] } },
  { id: "step:purchase.confirm", kind: "step", name: "Confirm purchase", status: "implemented",
    summary: "Save the purchase once and keep the original invoice available for corrections and returns.",
    evidence: { code: ["components/threadflo/retail/RecordedPurchase.tsx", "lib/server/operational/mutations.ts"], tests: ["scripts/purchase-flow-tests.ts"] } },
  { id: "step:purchase.return-pieces", kind: "step", name: "Choose pieces", status: "implemented",
    summary: "Let staff find eligible pieces by scan or search and see where each one is held.",
    evidence: { code: ["components/threadflo/retail/PurchaseReturnPiecePicker.tsx"], tests: ["scripts/integration/v3-purchase-selected-pieces.cjs"] } },
  { id: "step:purchase.return-confirm", kind: "step", name: "Confirm return", status: "implemented",
    summary: "Show the exact stock and balance change before saving the return.",
    evidence: { code: ["components/threadflo/retail/PurchaseReturn.tsx", "app/api/purchase-invoices/return-batch/route.ts"], tests: ["scripts/purchase-atomic-return-tests.ts"] } },
  { id: "step:production.customer-order", kind: "step", name: "For a customer", status: "implemented",
    summary: "Preserve the customer’s exact requirements through production.",
    evidence: { code: ["components/threadflo/production/FulfilmentDemandPlan.tsx"], tests: ["scripts/integration/v3-production-source-selection.cjs"] } },
  { id: "step:production.stock-order", kind: "step", name: "For stock", status: "implemented",
    summary: "Plan the quantity to make for the shop without counting planned pieces as available.",
    evidence: { code: ["components/threadflo/production/DirectDemandPlan.tsx"], tests: ["scripts/production-order-progress-tests.ts"] } },
  { id: "step:production.dispatch-transfer", kind: "step", name: "Dispatch stock", status: "implemented",
    summary: "Record which pieces left and where they are going.",
    evidence: { code: ["components/threadflo/production/TransferWorkspace.tsx"], tests: ["scripts/integration/v3-transfer-states.cjs"] } },
  { id: "step:production.receive-transfer", kind: "step", name: "Receive transfer", status: "implemented",
    summary: "Record what arrived and keep shortages visible for follow-up.",
    evidence: { code: ["components/threadflo/production/TransferPieceArrival.tsx"], tests: ["scripts/integration/v3-transfer-states.cjs"] } },
  { id: "step:production.select-issue", kind: "step", name: "Select issues", status: "implemented",
    summary: "Link returned work to the correct issue slip, even when multiple jobs come back together.",
    evidence: { code: ["components/threadflo/production/MultiIssueReceive.tsx"], tests: ["scripts/production-receipt-tests.ts"] } },
  { id: "step:production.reconcile-receipt", kind: "step", name: "Check quantities", status: "implemented",
    summary: "Account for finished output, unused material and remaining work before closing the job.",
    evidence: { code: ["components/threadflo/production/IncrementalReceive.tsx"], tests: ["scripts/integration/v3-production-output-locations.cjs"] } },
  { id: "step:sales.select-pieces", kind: "step", name: "Select pieces", status: "implemented",
    summary: "Help staff find an available variant quickly by search or barcode.",
    evidence: { code: ["components/threadflo/sales/ExactPieceSelectionRow.tsx"], tests: ["scripts/integration/v3-sales-piece-scanner.cjs"] } },
  { id: "step:sales.checkout", kind: "step", name: "Issue invoice", status: "implemented",
    summary: "Show what was sold, how much was paid and what is still due.",
    evidence: { code: ["components/threadflo/sales/SalesCheckout.tsx"], tests: ["scripts/sales-v2-checkout-receipt-tests.ts"] } },
  { id: "step:sales.record-order", kind: "step", name: "Take the order", status: "implemented",
    summary: "Capture ready and made-to-order pieces with their requirements and expected dates.",
    evidence: { code: ["components/threadflo/sales/SalesOrders.tsx"], tests: ["scripts/sales-v2-mixed-order-stock-api-tests.ts"] } },
  { id: "step:sales.fulfil-order", kind: "step", name: "Fulfil the order", status: "implemented",
    summary: "Distinguish what is ready, what has been invoiced and what the customer actually received.",
    evidence: { code: ["components/threadflo/sales/OrderPhysicalHandover.tsx"], tests: ["scripts/integration/v3-sales-partial-order.cjs"] } },
  { id: "step:sales.inspect-return", kind: "step", name: "Inspect pieces", status: "implemented",
    summary: "Separate items that can return to sale from those that need inspection.",
    evidence: { code: ["components/threadflo/sales/SalesReturns.tsx"], tests: ["scripts/sales-v2-return-source-tests.ts"] } },
  { id: "step:sales.settle-return", kind: "step", name: "Refund or replace", status: "implemented",
    summary: "Record the replacement invoice, credit or actual refund against the return.",
    evidence: { code: ["components/threadflo/sales/ReturnSettlement.tsx", "components/threadflo/sales/SalesExchange.tsx"], tests: ["scripts/sales-v2-exchange-browser-tests.cjs"] } },
  { id: "module:more", kind: "module", name: "More", status: "implemented",
    summary: "Give staff one place to find past work, maintain shared details, locate stock and check connections.",
    evidence: { code: ["components/threadflo/More.tsx", "components/threadflo/MoreConnections.tsx"], tests: ["scripts/integration/v3-more-job-history.cjs"] } },
  { id: "workflow:more.records", kind: "workflow", name: "Records", status: "implemented",
    summary: "Reopen the original document and trace later changes without redoing a transaction.",
    evidence: { code: ["components/threadflo/More.tsx"], tests: ["scripts/integration/v3-more-invoice-returns.cjs"] } },
  { id: "workflow:more.production-records", kind: "workflow", name: "Production records", status: "implemented",
    summary: "Trace orders, issues and receipts back to the work that produced them.",
    evidence: { code: ["components/threadflo/production/ProductionRecords.tsx"], tests: ["scripts/integration/v3-existing-production-register.cjs"] } },
  { id: "workflow:masters.customers", kind: "workflow", name: "Customers", status: "implemented",
    summary: "Keep a shared customer record linked to orders and balances.",
    evidence: { code: ["components/threadflo/Customers.tsx"], tests: ["scripts/integration/v3-customer-master.cjs"] } },
  { id: "workflow:masters.employees", kind: "workflow", name: "Employees", status: "implemented",
    summary: "Keep each employee’s role and location up to date, with sign-in access managed separately.",
    evidence: { code: ["app/more/staff/page.tsx", "components/threadflo/Masters.tsx"], tests: ["scripts/integration/v3-employee-master.cjs"] } },
  { id: "workflow:masters.job-workers", kind: "workflow", name: "Job workers", status: "implemented",
    summary: "Keep each worker’s contact details, work history and outstanding jobs together.",
    evidence: { code: ["app/more/karigars/page.tsx", "components/threadflo/Masters.tsx"], tests: ["scripts/retail-master-browser-tests.cjs"] } },
  { id: "workflow:masters.suppliers", kind: "workflow", name: "Suppliers", status: "implemented",
    summary: "Identify the supplier behind each purchase and return.",
    evidence: { code: ["app/more/suppliers/page.tsx", "components/threadflo/Masters.tsx"], tests: ["scripts/retail-master-browser-tests.cjs"] } },
  { id: "workflow:inventory.godowns", kind: "workflow", name: "Godowns", status: "implemented",
    summary: "Find the available quantity in a specific location.",
    evidence: { code: ["components/threadflo/Godowns.tsx"], tests: ["scripts/integration/v3-godown-master.cjs"] } },
  { id: "workflow:more.connections", kind: "workflow", name: "Connections", status: "implemented",
    summary: "Show which services are connected, what is waiting and where a failure needs attention.",
    evidence: { code: ["components/threadflo/MoreConnections.tsx"] } },
  { id: "step:more.bridge-status", kind: "step", name: "Bridge status", status: "implemented",
    summary: "See which desktop is paired and whether it is available.",
    evidence: { code: ["app/more/settings/bridge/page.tsx"], tests: ["scripts/bridge-tests.ts"] } },
  { id: "workflow:communications.whatsapp", kind: "workflow", name: "WhatsApp", status: "partial",
    summary: "Attach a worker’s update to the right production job while leaving the physical receipt to staff.",
    gap: "Only a local provider simulation has been verified.",
    evidence: { code: ["lib/communications/production.ts", "lib/communications/inbound.ts"], specs: ["docs/communications/README.md"], tests: ["scripts/communications-tests.ts"] } },
  { id: "capability:barcode-scanning", kind: "capability", name: "Barcode scanning", status: "partial",
    summary: "Use one scan to find the correct job or piece in the task staff are doing.",
    gap: "Camera checks on physical phones are still outstanding.",
    evidence: { code: ["app/api/scanner/resolve/route.ts", "components/scanner/useLabelCamera.ts"], specs: ["docs/release/approved-barcode-scanner/README.md"], tests: ["scripts/scanner-resolution-db-tests.mts"] } },

  // Added by the second HQ. Its saved notes and ratings refer to these ids, so they stay exactly as written.
  // Status is what this branch contains. A draft pull request alone leaves a node proposed.
  { id: "technology:models", kind: "technology", name: "AI models", summary: "Choose a model for each job using accuracy, response time and cost.", status: "partial",
    gap: "Cap attribute evaluation is on this branch. The storefront model comparisons in #119 and #126 are separate drafts.",
    evidence: { code: ["lib/vision/category/evaluation.ts", "lib/server/vision-provider.ts"], tests: ["scripts/vision/category-vision-tests.ts"] }, reviews: [115, 119, 126] },
  { id: "technology:sync", kind: "technology", name: "Data sync", summary: "Keep records consistent when external systems or the network are unavailable.", status: "partial",
    gap: "Replays run against fixtures. No replay against a connected shop or accounting company is recorded.",
    evidence: { code: ["lib/provider-normalizers/shopify.ts", "lib/integrations/accounting/sync-engine.ts"], tests: ["scripts/provider-normalizers/shopify-replay-tests.mts"] }, reviews: [123, 65, 100] },
  { id: "technology:agents", kind: "technology", name: "Agent coordination", summary: "Give each agent a clear task and keep its actions inside the approved scope.", status: "partial",
    gap: "Founder-approved sessions are recorded. Automatic pickup, retries and handoffs between agents are unverified.",
    evidence: { code: ["lib/living-map/scoped-session-service.ts", "lib/living-map/engineering-coordination.ts"], tests: ["scripts/scoped-session-tests.ts"] }, reviews: [101, 116] },
  { id: "intelligence:external", kind: "intelligence", name: "External intelligence", summary: "Understand what buyers and competitors are doing outside the shop.", status: "partial",
    gap: "The founder review screen runs on synthetic cases. It calls no provider and holds no merchant evidence.",
    evidence: { code: ["lib/intelligence/external-research/rules.ts", "components/intelligence-external"], specs: ["docs/external-intelligence/README.md"], tests: ["scripts/external-intelligence-rules.test.ts"] }, reviews: [96, 109, 97, 99] },
  { id: "intelligence:competitors", kind: "intelligence", name: "Competitors", summary: "See which comparable products changed in price, availability or presentation.", status: "proposed",
    gap: "Draft #109 is not on this branch.", evidence: { code: [] }, reviews: [109] },
  { id: "intelligence:geography", kind: "intelligence", name: "Local demand", summary: "Understand where customers buy and where deliveries struggle.", status: "partial",
    gap: "PIN lookup is on this branch. Delivery outcomes from a real shop have not been compared.",
    evidence: { code: ["lib/geography/india-pin.ts", "lib/geography/investigate.ts"], tests: ["scripts/geography-pin-tests.ts"] }, reviews: [97] },
  { id: "intelligence:signals", kind: "intelligence", name: "Buyer questions & trends", summary: "Find repeated questions buyers cannot answer from the catalogue.", status: "partial",
    gap: "The labelled set is synthetic. Nothing calls the live provider.",
    evidence: { code: ["lib/intelligence/external-research/signal-triage.mjs"], specs: ["docs/external-intelligence/signal-eval.md"], tests: ["scripts/external-intelligence-signal-eval.test.ts"] }, reviews: [93, 99, 96] },
  { id: "intelligence:communications", kind: "intelligence", name: "Communication intelligence", summary: "Find unanswered questions, missed sales and requests for unavailable items.", status: "partial",
    gap: "Synthetic foundation only. No WhatsApp account is connected.",
    evidence: { code: ["lib/communication-lab/intelligence.ts"], specs: ["docs/communications/lab/README.md"], tests: ["scripts/communication-lab-tests.ts"] }, reviews: [88] },
  { id: "intelligence:decisions", kind: "intelligence", name: "Decision intelligence", summary: "Combine shop records and outside evidence to explain a decision.", status: "proposed",
    gap: "Draft #125 is not on this branch.", evidence: { code: [] }, reviews: [125] },
  { id: "intelligence:reorder", kind: "intelligence", name: "Reordering", summary: "Tell the owner when to consider ordering more of a product.", status: "proposed",
    gap: "Draft #125 is not on this branch.", evidence: { code: [] }, reviews: [125] },
  { id: "intelligence:assortment", kind: "intelligence", name: "Assortment & pricing", summary: "Decide which variants deserve shelf space and when to reconsider a price.", status: "proposed",
    gap: "Drafts #125 and #109 are not on this branch.", evidence: { code: [] }, reviews: [125, 109] },
  { id: "intelligence:categories", kind: "intelligence", name: "Cap categories", summary: "Help staff identify the type of cap without guessing uncertain details.", status: "partial",
    gap: "The cap protocol is provisional. It was drafted without merchant photographs.",
    evidence: { code: ["lib/vision/category/cap.ts"], tests: ["scripts/vision/category-vision-tests.ts"] }, reviews: [115, 104] },

  // Outside systems. The summary says what the code does. None has a founder-written goal yet.
  { id: "integration:tally", kind: "integration", name: "Tally", summary: "TallyPrime provider for accounting vouchers and Bridge reads.", status: "partial",
    gap: "The research adapters are fixture-only. No Tally company has been connected on that path.",
    evidence: { code: ["lib/bridge/erp/tally.ts", "lib/integrations/accounting/providers/tally-prime/connector.ts", "app/more/integrations/tally/page.tsx"], specs: ["docs/integrations/research/tally-zoho/README.md"], tests: ["scripts/research/tally-zoho-tests.mts"], migrations: [`${M}20261127200000_bridge_tally_research_reads.sql`] }, reviews: [65] },
  { id: "integration:shopify", kind: "integration", name: "Shopify", summary: "Read-only Shopify adapter and normalizer for orders, products and stock.", status: "partial",
    gap: "Fixture transports only. No app registration, merchant consent or live connection.",
    evidence: { code: ["lib/research/adapters/shopify.ts", "lib/research/adapters/shopify-oauth.ts", "lib/provider-normalizers/shopify.ts"], specs: ["docs/integrations/research/shopify-razorpay/README.md", "docs/architecture/provider-normalizers/02-shopify-mapping.md"], tests: ["scripts/provider-normalizers/shopify-replay-tests.mts"] }, reviews: [112, 123] },
  { id: "integration:razorpay", kind: "integration", name: "Razorpay", summary: "Read-only Razorpay adapter and normalizer for payments and settlements.", status: "partial",
    gap: "Fixture transports only. No partner application, merchant consent or live connection.",
    evidence: { code: ["lib/research/adapters/razorpay.ts", "lib/research/adapters/razorpay-oauth.ts", "lib/provider-normalizers/razorpay.ts"], specs: ["docs/integrations/research/shopify-razorpay/README.md", "docs/architecture/provider-normalizers/03-razorpay-mapping.md"], tests: ["scripts/research/commerce-tests.ts"] } },
  { id: "integration:whatsapp", kind: "integration", name: "WhatsApp", summary: "WhatsApp Cloud API provider, webhook and connection settings.", status: "partial",
    gap: "Tested against a fake Graph API. No real WhatsApp message has been sent.",
    evidence: { code: ["lib/communications/providers/cloud.ts", "app/api/communications/webhooks/whatsapp/route.ts", "app/more/integrations/whatsapp/page.tsx"], specs: ["docs/communications/README.md"], tests: ["scripts/communications-tests.ts"] } },
];

const B = (from: string, to: string): GraphEdge => ({ from, kind: "belongs_to", to });

export const GRAPH_EDGES: GraphEdge[] = [
  B("workflow:purchase.new", "module:purchase"),
  B("step:purchase.confirm", "workflow:purchase.new"),
  B("step:purchase.return-pieces", "workflow:purchase.return"),
  B("step:purchase.return-confirm", "workflow:purchase.return"),
  B("step:production.customer-order", "workflow:production.orders"),
  B("step:production.stock-order", "workflow:production.orders"),
  B("step:production.dispatch-transfer", "workflow:inventory.godown-transfer"),
  B("step:production.receive-transfer", "workflow:inventory.godown-transfer"),
  B("step:production.select-issue", "workflow:production.job-receive"),
  B("step:production.reconcile-receipt", "workflow:production.job-receive"),
  B("step:sales.select-pieces", "workflow:sales.sale"),
  B("step:sales.checkout", "workflow:sales.sale"),
  B("step:sales.record-order", "workflow:sales.orders"),
  B("step:sales.fulfil-order", "workflow:sales.orders"),
  B("step:sales.inspect-return", "workflow:sales.return"),
  B("step:sales.settle-return", "workflow:sales.return"),
  B("workflow:more.records", "module:more"),
  B("workflow:more.production-records", "workflow:more.records"),
  B("workflow:masters.customers", "module:masters"),
  B("workflow:masters.employees", "module:masters"),
  B("workflow:masters.job-workers", "module:masters"),
  B("workflow:masters.suppliers", "module:masters"),
  B("workflow:inventory.godowns", "module:inventory"),
  B("workflow:more.connections", "module:more"),
  B("step:more.bridge-status", "workflow:more.connections"),
  B("workflow:communications.whatsapp", "module:production"),
  B("capability:barcode-scanning", "module:vision"),
  { from: "workflow:communications.whatsapp", kind: "reads_from", to: "entity:production-job" },
  { from: "workflow:purchase.new", kind: "depends_on", to: "workflow:purchase.inward" },
  { from: "workflow:more.production-records", kind: "reads_from", to: "entity:production-job" },
  { from: "workflow:more.records", kind: "reads_from", to: "entity:purchase" },
  { from: "workflow:more.records", kind: "reads_from", to: "entity:sale" },
  { from: "step:more.bridge-status", kind: "depends_on", to: "module:bridge" },
  { from: "step:sales.select-pieces", kind: "depends_on", to: "capability:barcode-scanning", note: "When selecting a piece by scan." },
  { from: "step:purchase.return-pieces", kind: "depends_on", to: "capability:barcode-scanning", note: "When choosing a return by scan." },
  { from: "workflow:production.workspace", kind: "depends_on", to: "capability:barcode-scanning", note: "When opening a job by scan." },
  { from: "agent:order-operations", kind: "depends_on", to: "capability:stock-reservations" },
  B("agent:cash-reconciliation", "module:intelligence"),
  B("agent:storefront-conversion", "module:intelligence"),
  B("workflow:sales.orders", "module:sales"),
  B("workflow:production.orders", "module:production"),
  B("workflow:purchase.review", "module:purchase"),
  B("workflow:purchase.orders", "module:purchase"),
  B("step:purchase.order-create", "workflow:purchase.orders"),
  B("step:purchase.order-match", "workflow:purchase.orders"),
  B("step:purchase.partial-receipt", "workflow:purchase.inward"),
  ...["step:purchase.return-source", "step:purchase.return-one", "step:purchase.return-two-locations",
    "step:purchase.return-unavailable", "step:purchase.return-credit"].map(id => B(id, "workflow:purchase.return")),
  B("agent:order-operations", "module:sales"),
  B("agent:product-stock", "module:inventory"),
  B("agent:advertising", "module:intelligence"),
  B("agent:customer-assistance", "module:intelligence"),
  B("capability:stock-reservations", "module:sales"),
  B("model:visual-matching", "module:vision"),
  B("model:internal-intelligence", "module:intelligence"),
  // Membership
  ...["workflow:purchase.inward", "workflow:purchase.return", "workflow:purchase.invoice-capture", "entity:purchase"].map((id) => B(id, "module:purchase")),
  ...["step:invoice.upload", "step:invoice.processing", "step:invoice.review"].map((id) => B(id, "workflow:purchase.invoice-capture")),
  ...["workflow:production.job-issue", "workflow:production.job-receive", "workflow:production.workspace", "entity:production-job"].map((id) => B(id, "module:production")),
  ...["workflow:sales.sale", "workflow:sales.return", "entity:sale"].map((id) => B(id, "module:sales")),
  ...["workflow:inventory.godown-transfer", "workflow:inventory.product-search", "entity:inventory-movement"].map((id) => B(id, "module:inventory")),
  B("workflow:masters.settings", "module:masters"),
  B("step:masters.business", "workflow:masters.settings"),
  B("step:masters.naming", "workflow:masters.settings"),
  ...["workflow:masters.item-catalogue", "entity:product"].map((id) => B(id, "module:masters")),
  ...["workflow:vision.garment-analysis", "model:invoice-extraction", "model:garment-attributes", "entity:invoice-document"].map((id) => B(id, "module:vision")),
  ...["workflow:intelligence.ask", "workflow:intelligence.reports", "workflow:intelligence.insight-evaluation", "entity:insight", "entity:proposal",
    "capability:insight.jobs-overdue", "capability:insight.unsold-stock", "capability:insight.slow-movers", "capability:insight.customer-balances",
    "capability:insight.supplier-quality", "capability:insight.return-rate", "capability:action.purchase-delivery", "capability:action.production-due-date",
  ].map((id) => B(id, "module:intelligence")),
  B("step:intelligence.insight-engagement", "workflow:intelligence.insight-evaluation"),
  ...["workflow:bridge.erp-sync", "workflow:bridge.printing"].map((id) => B(id, "module:bridge")),
  ...["integration:accounting.sync", "integration:zoho-books", "entity:accounting-sync-event"].map((id) => B(id, "module:accounting")),
  ...["workflow:observability.support-report", "infra:ops-events", "infra:outcome-assessments", "infra:intelligence-eval", "infra:vision-benchmark"].map((id) => B(id, "module:observability")),

  // Purchase
  { from: "workflow:purchase.inward", kind: "depends_on", to: "infra:operational-commit" },
  { from: "workflow:purchase.inward", kind: "writes_to", to: "entity:purchase" },
  { from: "workflow:purchase.inward", kind: "writes_to", to: "entity:inventory-movement" },
  { from: "workflow:purchase.inward", kind: "reads_from", to: "entity:product" },
  { from: "workflow:purchase.return", kind: "depends_on", to: "infra:operational-commit" },
  { from: "workflow:purchase.return", kind: "writes_to", to: "entity:purchase" },
  { from: "workflow:purchase.return", kind: "writes_to", to: "entity:inventory-movement" },
  { from: "step:invoice.upload", kind: "writes_to", to: "entity:invoice-document" },
  { from: "step:invoice.upload", kind: "triggers", to: "step:invoice.processing" },
  { from: "step:invoice.processing", kind: "depends_on", to: "model:invoice-extraction" },
  { from: "step:invoice.processing", kind: "depends_on", to: "infra:background-workers" },
  { from: "step:invoice.processing", kind: "produces", to: "entity:invoice-document" },
  { from: "step:invoice.processing", kind: "triggers", to: "step:invoice.review" },
  { from: "step:invoice.review", kind: "reads_from", to: "entity:invoice-document" },
  { from: "step:invoice.review", kind: "triggers", to: "workflow:purchase.inward" },
  { from: "model:invoice-extraction", kind: "produces", to: "entity:invoice-document" },
  { from: "model:invoice-extraction", kind: "evaluated_by", to: "infra:vision-benchmark" },

  // Production
  { from: "workflow:production.job-issue", kind: "depends_on", to: "infra:operational-commit" },
  { from: "workflow:production.job-issue", kind: "writes_to", to: "entity:production-job" },
  { from: "workflow:production.job-issue", kind: "writes_to", to: "entity:inventory-movement" },
  { from: "workflow:production.job-receive", kind: "depends_on", to: "infra:operational-commit" },
  { from: "workflow:production.job-receive", kind: "writes_to", to: "entity:production-job" },
  { from: "workflow:production.job-receive", kind: "writes_to", to: "entity:inventory-movement" },
  { from: "workflow:production.workspace", kind: "writes_to", to: "entity:production-job" },

  // Sales and inventory
  { from: "workflow:sales.sale", kind: "depends_on", to: "infra:operational-commit" },
  { from: "workflow:sales.sale", kind: "writes_to", to: "entity:sale" },
  { from: "workflow:sales.sale", kind: "writes_to", to: "entity:inventory-movement" },
  { from: "workflow:sales.sale", kind: "reads_from", to: "entity:product" },
  { from: "workflow:sales.return", kind: "depends_on", to: "infra:operational-commit" },
  { from: "workflow:sales.return", kind: "writes_to", to: "entity:sale" },
  { from: "workflow:sales.return", kind: "writes_to", to: "entity:inventory-movement" },
  { from: "workflow:inventory.godown-transfer", kind: "depends_on", to: "infra:operational-commit" },
  { from: "workflow:inventory.godown-transfer", kind: "writes_to", to: "entity:inventory-movement" },
  { from: "workflow:inventory.product-search", kind: "reads_from", to: "entity:product" },
  { from: "workflow:masters.item-catalogue", kind: "writes_to", to: "entity:product" },

  // Vision
  { from: "workflow:vision.garment-analysis", kind: "depends_on", to: "model:garment-attributes" },
  { from: "workflow:vision.garment-analysis", kind: "depends_on", to: "infra:background-workers" },
  { from: "workflow:vision.garment-analysis", kind: "reads_from", to: "entity:product" },
  { from: "model:garment-attributes", kind: "evaluated_by", to: "infra:vision-benchmark" },

  // Intelligence
  { from: "workflow:intelligence.ask", kind: "depends_on", to: "workflow:intelligence.reports" },
  { from: "workflow:intelligence.ask", kind: "evaluated_by", to: "infra:intelligence-eval" },
  { from: "workflow:intelligence.ask", kind: "produces", to: "entity:proposal" },
  { from: "workflow:intelligence.reports", kind: "reads_from", to: "entity:sale" },
  { from: "workflow:intelligence.reports", kind: "reads_from", to: "entity:purchase" },
  { from: "workflow:intelligence.reports", kind: "reads_from", to: "entity:production-job" },
  { from: "workflow:intelligence.reports", kind: "reads_from", to: "entity:inventory-movement" },
  { from: "workflow:intelligence.insight-evaluation", kind: "depends_on", to: "workflow:intelligence.reports" },
  { from: "workflow:intelligence.insight-evaluation", kind: "produces", to: "entity:insight" },
  { from: "step:intelligence.insight-engagement", kind: "reads_from", to: "entity:insight" },
  { from: "step:intelligence.insight-engagement", kind: "depends_on", to: "infra:ops-events" },
  { from: "capability:insight.jobs-overdue", kind: "reads_from", to: "entity:production-job" },
  { from: "capability:insight.unsold-stock", kind: "reads_from", to: "entity:inventory-movement" },
  { from: "capability:insight.unsold-stock", kind: "reads_from", to: "entity:sale" },
  { from: "capability:insight.slow-movers", kind: "reads_from", to: "entity:inventory-movement" },
  { from: "capability:insight.slow-movers", kind: "reads_from", to: "entity:sale" },
  { from: "capability:insight.customer-balances", kind: "reads_from", to: "entity:sale" },
  ...["capability:insight.jobs-overdue", "capability:insight.unsold-stock", "capability:insight.slow-movers", "capability:insight.customer-balances"]
    .flatMap((id): GraphEdge[] => [
      { from: id, kind: "produces", to: "entity:insight" },
      { from: id, kind: "evaluated_by", to: "infra:outcome-assessments" },
    ]),
  { from: "capability:action.purchase-delivery", kind: "reads_from", to: "entity:proposal" },
  { from: "capability:action.purchase-delivery", kind: "writes_to", to: "entity:purchase" },
  { from: "capability:action.purchase-delivery", kind: "evaluated_by", to: "infra:outcome-assessments" },
  { from: "capability:action.production-due-date", kind: "reads_from", to: "entity:proposal" },
  { from: "capability:action.production-due-date", kind: "writes_to", to: "entity:production-job" },
  { from: "capability:action.production-due-date", kind: "depends_on", to: "workflow:production.workspace" },
  { from: "capability:action.production-due-date", kind: "evaluated_by", to: "infra:outcome-assessments" },

  // Bridge and accounting
  { from: "workflow:bridge.erp-sync", kind: "depends_on", to: "integration:zoho-books" },
  { from: "workflow:bridge.erp-sync", kind: "reads_from", to: "entity:purchase" },
  { from: "workflow:bridge.erp-sync", kind: "reads_from", to: "entity:sale" },
  { from: "workflow:bridge.printing", kind: "reads_from", to: "entity:product" },
  { from: "integration:accounting.sync", kind: "reads_from", to: "entity:purchase" },
  { from: "integration:accounting.sync", kind: "reads_from", to: "entity:sale" },
  { from: "integration:accounting.sync", kind: "writes_to", to: "entity:accounting-sync-event" },
  { from: "integration:accounting.sync", kind: "depends_on", to: "integration:zoho-books" },
  ...["workflow:purchase.inward", "workflow:purchase.return", "workflow:sales.sale", "workflow:sales.return"]
    .map((id): GraphEdge => ({ from: id, kind: "depends_on", to: "integration:accounting.sync", note: "Enqueued after the commit. A failure does not undo the post." })),

  // Observability
  { from: "workflow:observability.support-report", kind: "depends_on", to: "infra:supabase-auth" },
  { from: "workflow:observability.support-report", kind: "depends_on", to: "infra:ops-events" },

  // Second HQ additions and outside systems
  ...["intelligence:external", "intelligence:communications", "intelligence:decisions"].map(id => B(id, "module:intelligence")),
  ...["intelligence:competitors", "intelligence:geography", "intelligence:signals"].map(id => B(id, "intelligence:external")),
  ...["intelligence:reorder", "intelligence:assortment"].map(id => B(id, "intelligence:decisions")),
  B("intelligence:categories", "module:vision"),
  B("integration:tally", "module:accounting"),
  ...["integration:shopify", "integration:razorpay", "integration:whatsapp"].map(id => B(id, "workflow:more.connections")),
  { from: "intelligence:communications", kind: "depends_on", to: "workflow:communications.whatsapp", note: "The lab reads WhatsApp-style messages. Only synthetic ones so far." },
  { from: "intelligence:decisions", kind: "depends_on", to: "model:internal-intelligence" },
  { from: "intelligence:decisions", kind: "depends_on", to: "intelligence:external" },
  { from: "workflow:communications.whatsapp", kind: "depends_on", to: "integration:whatsapp" },
  { from: "workflow:bridge.erp-sync", kind: "depends_on", to: "integration:tally" },
  { from: "integration:accounting.sync", kind: "depends_on", to: "integration:tally" },
  { from: "agent:product-stock", kind: "depends_on", to: "integration:shopify", note: "When Shopify is the stock authority." },
  { from: "intelligence:categories", kind: "depends_on", to: "technology:models", note: "Cap evaluation is the model comparison on this branch." },
  { from: "integration:accounting.sync", kind: "depends_on", to: "technology:sync", note: "The outbox keeps a post when the provider is unavailable." },
  { from: "technology:agents", kind: "depends_on", to: "module:observability", note: "Sessions and their approvals live in the Living Map." },
];

export function nodeKindOfId(id: string): NodeKind | null {
  const prefix = id.split(":")[0];
  const kind = (Object.keys(PREFIX) as NodeKind[]).find((k) => PREFIX[k] === prefix);
  return kind ?? null;
}

export type GraphProblem = { code: string; detail: string };

/** Structural checks. Returns every problem rather than stopping at the first. */
export function validateGraph(nodes: GraphNode[] = GRAPH_NODES, edges: GraphEdge[] = GRAPH_EDGES): GraphProblem[] {
  const problems: GraphProblem[] = [];
  const byId = new Map<string, GraphNode>();
  for (const node of nodes) {
    if (!ID.test(node.id)) problems.push({ code: "bad_id", detail: node.id });
    if (nodeKindOfId(node.id) !== node.kind) problems.push({ code: "kind_prefix_mismatch", detail: node.id });
    if (byId.has(node.id)) problems.push({ code: "duplicate_node", detail: node.id });
    if (node.status !== "implemented" && !node.gap) problems.push({ code: "missing_gap", detail: node.id });
    if (node.status === "proposed") {
      if (node.evidence.code.length || node.evidence.tests?.length || node.evidence.migrations?.length || node.telemetry) {
        problems.push({ code: "proposal_claims_implementation", detail: node.id });
      }
    } else if (!node.evidence.code.length) problems.push({ code: "missing_code_evidence", detail: node.id });
    if (node.reviews?.some(n => !Number.isInteger(n) || n < 1) || new Set(node.reviews).size !== (node.reviews?.length ?? 0)) problems.push({ code: "bad_review", detail: node.id });
    byId.set(node.id, node);
  }
  const seen = new Set<string>();
  for (const edge of edges) {
    const key = `${edge.from}|${edge.kind}|${edge.to}`;
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) { problems.push({ code: "dangling_edge", detail: key }); continue; }
    if (edge.from === edge.to) problems.push({ code: "self_edge", detail: key });
    if (seen.has(key)) problems.push({ code: "duplicate_edge", detail: key });
    seen.add(key);
    const rule = EDGE_RULES[edge.kind];
    if (!rule) { problems.push({ code: "unknown_edge_kind", detail: key }); continue; }
    if (!rule.from.includes(from.kind) || !rule.to.includes(to.kind)) problems.push({ code: "invalid_relationship", detail: key });
  }
  for (const node of nodes) {
    // Shared infrastructure (commit boundary, auth, workers) and shared technology have no single owning module.
    if (node.kind === "module" || node.kind === "infrastructure" || node.kind === "technology") continue;
    if (!edges.some((edge) => edge.from === node.id && edge.kind === "belongs_to")) problems.push({ code: "orphan_node", detail: node.id });
  }
  return problems;
}

export function getNode(id: string) {
  return GRAPH_NODES.find((node) => node.id === id) ?? null;
}

/** A node, the edges that touch it, and the nodes on the other side. Members are included for modules. */
export function nodeNeighbourhood(id: string) {
  const node = getNode(id);
  if (!node) return null;
  const outgoing = GRAPH_EDGES.filter((edge) => edge.from === id);
  const incoming = GRAPH_EDGES.filter((edge) => edge.to === id);
  const relatedIds = new Set([...outgoing.map((edge) => edge.to), ...incoming.map((edge) => edge.from)]);
  return {
    node,
    outgoing,
    incoming,
    related: GRAPH_NODES.filter((candidate) => relatedIds.has(candidate.id)).map(({ id: relatedId, kind, name, status }) => ({ id: relatedId, kind, name, status })),
  };
}

/** Node ids whose telemetry binding covers a given ops event name. */
export function nodesForOpsEvent(name: string) {
  return GRAPH_NODES.filter((node) => node.telemetry?.opsEvents?.includes(name as OpsEventName)).map((node) => node.id);
}

export function nodeForInsightRule(rule: string) {
  return GRAPH_NODES.find((node) => node.telemetry?.insightRules?.includes(rule))?.id ?? null;
}

export function nodeForProposalCapability(capability: string) {
  return GRAPH_NODES.find((node) => node.telemetry?.proposalCapabilities?.includes(capability))?.id ?? null;
}

/** Nodes in this subtree, following belongs_to downward. */
export function memberIds(id: string): string[] {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const edge of GRAPH_EDGES) {
      if (edge.kind === "belongs_to" && out.has(edge.to) && !out.has(edge.from)) { out.add(edge.from); grew = true; }
    }
  }
  return Array.from(out);
}
