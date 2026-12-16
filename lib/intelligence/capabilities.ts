/**
 * Capability registry: every operation Ask can perform, what it needs and what
 * it may do. The planner can only choose an `intent` listed here; the server
 * maps it to a capability, rechecks every domain, and enforces the limits.
 * A model never receives SQL, shell, credentials or a generic write tool, and
 * never approves its own proposal.
 */
export type CapabilityMode = "read" | "propose" | "apply";
export type Capability = {
  id: string;
  title: string;
  mode: CapabilityMode;
  enabled: boolean;
  /** Planner intent(s) that select this capability. */
  intents: string[];
  /** Context and explicit staff action can select a capability without planner authority. */
  contextual?: true;
  owner?: string;
  /** All domains are required. "business" means any authorised branch member. */
  domains: string[];
  input: string;
  sources: string[];
  prerequisites: string[];
  result: string;
  evidence: string;
  effects: string;
  blocker?: string;
};
/** Per-run budget. One model call; deterministic domain reads only. */
export const RUN_LIMITS = {
  modelCalls: 1,
  steps: 4,
  durationMs: 45000,
  sourceRows: 20000,
  answerRecords: 25,
  questionChars: 4000,
} as const;
const report = (kind: string, title: string, domains: string[], sources: string[], extra: Partial<Capability> = {}): Capability => ({
  id: `report.${kind}`,
  title,
  mode: "read",
  enabled: true,
  intents: ["report", "report_refine"],
  domains,
  input: `Report definition (kind ${kind}, validated by reportDefinition)`,
  sources,
  prerequisites: ["Authorised branch", "Reporting timezone (UTC fallback is stated)"],
  result: "Immutable private snapshot: totals, groups, findings, all contributing rows",
  evidence: "Contributing records with links, How counted, coverage warnings",
  effects: "Writes only the user’s private snapshot (intelligence_report_runs)",
  ...extra,
});
export const CAPABILITIES: Capability[] = [
  {
    id: "storefront.inspect", title: "Investigate a shopping task", mode: "read", enabled: false,
    intents: [], contextual: true, owner: "Storefront investigation service", domains: ["inventory", "sales"],
    input: "Authorized exact store/page and merchant shopping objective or bounded general review",
    sources: ["Anonymous approved-storefront browser observations", "Scoped Product Passport and Product & Stock evidence"],
    prerequisites: ["Explicit non-production loopback fixture", "Current branch permissions and destination approval", "Predeclared success condition and investigation budget"],
    result: "Versioned investigation, browser actions and missing or contradictory evidence",
    evidence: "Immutable scoped source snapshot and original-page browser witness", effects: "Local investigation history only",
    blocker: "Available through the explicitly configured local Storefront area. Public external domains need a separately reviewed grant and policy; generic Ask execution is disabled.",
  },
  {
    id: "storefront.preview", title: "Build a supported storefront preview", mode: "propose", enabled: false,
    intents: [], contextual: true, owner: "Storefront preview renderer", domains: ["inventory", "sales"],
    input: "A scoped investigation with verified exact-colourway facts",
    sources: ["Original page version", "Merchant-confirmed measurements and reviewed attributes"],
    prerequisites: ["Original browser observation", "Validated supported operations", "Fresh source evidence"],
    result: "Interactive original/proposed local pages and independent verification",
    evidence: "Source IDs, page versions, checks and restoration document", effects: "Local preview records only; no theme or inventory writes",
    blocker: "Controlled local previews only. Shopify publication is not implemented.",
  },
  {
    id: "storefront.review", title: "Review or restore a local storefront preview", mode: "apply", enabled: false,
    intents: [], contextual: true, owner: "Merchant reviewing a local preview", domains: ["inventory", "sales"],
    input: "Current investigation revision and explicit review decision",
    sources: ["Passing independent task verification", "Current source fingerprint"],
    prerequisites: ["Owner or administrator", "Current permissions and evidence", "Idempotent revision-guarded request"],
    result: "Accepted, rejected, revision-requested or restored local preview",
    evidence: "Append-only review events and shared Intelligence audit receipt", effects: "Local review state only; no publication or real purchase",
    blocker: "Explicit local fixture surface only; a model cannot approve a preview.",
  },
  {
    id: "product_stock.profile", title: "Inspect a product and its availability", mode: "read", enabled: true,
    intents: [], contextual: true, owner: "Product & Stock", domains: ["inventory", "sales"],
    input: "Exact branch, location, product or variant, and recorded unit",
    sources: ["Operational reports and units", "Reviewed canonical channel projection"],
    prerequisites: ["Current branch access", "Reviewed mapping and current consent for channel evidence"],
    result: "Scoped metrics, coverage, forecast or abstention, and inspectable evidence",
    evidence: "Exact source references and calculation versions", effects: "None",
  },
  {
    id: "product_stock.review", title: "Monitor and review a stock case", mode: "propose", enabled: true,
    intents: [], contextual: true, owner: "Product & Stock", domains: ["inventory", "sales"],
    input: "Up to 12 exact scopes in one location or a current case revision",
    sources: ["Product & Stock profile", "Product & Stock case timeline"],
    prerequisites: ["Manager review", "Current scope and refreshed evidence", "Purchase access for buying recommendations"],
    result: "Retained recommendation, decision, outcome or Advertising review request",
    evidence: "Append-only case timeline", effects: "Writes Intelligence case history only",
  },
  {
    id: "orders.operations", title: "Investigate order exceptions", mode: "propose", enabled: true,
    intents: [], contextual: true, owner: "Order Operations", domains: ["sales"],
    input: "An authorised branch and exact Sales order, or a branch monitoring request",
    sources: ["Sales orders", "Sales reservations", "Exact linked evidence when available"],
    prerequisites: ["Current branch and Sales access", "Current source access for supported evidence", "Manager review for proposals"],
    result: "Source-linked lifecycle, case, staff handoff and verified outcome",
    evidence: "Exact order revision, shipment and observation versions",
    effects: "Writes the case, recommendation, decision and outcome history. Merchant follow-up uses staff tasks.",
  },
  {
    id: "product.customer_reply", title: "Prepare a reviewed product reply", mode: "read", enabled: true,
    intents: [], contextual: true, owner: "Staff using Ask", domains: ["business", "view_product_passport"],
    input: "An authorised selected product, optional exact profile, and the explicit staff reply task",
    sources: ["products", "clothing_profiles"],
    prerequisites: ["Current business and branch access", "Product passport access", "Reviewed scoped facts"],
    result: "A deterministic staff reply and missing or conflicting information",
    evidence: "Product, profile revision, review and observation references",
    effects: "Retained in the private Ask run. Staff copy the prepared text.",
  },
  {
    id: "creative.compose", title: "Compose and export creative files", mode: "apply", enabled: false,
    intents: [], contextual: true, owner: "Creative project worker", domains: ["business", "view_product_passport"],
    input: "Authorised product, approved references and exact copy, explicit export preset",
    sources: ["Product passport", "Creative project artifacts"],
    prerequisites: ["Local creative workspace", "Manager access", "Candidate approval", "FFmpeg worker"],
    result: "PNG and MP4 files", evidence: "Artifact checksums and decoded format, dimensions and duration",
    effects: "Private project, review and artifacts",
    blocker: "Available in the isolated local workspace when configured.",
  },
  report("sales", "Sales summary and comparisons", ["sales"], ["sale_entries", "sales_visits", "sales_visit_lines"]),
  report("purchases", "Purchase register", ["purchase"], ["purchase_invoice_receipts", "purchase_entries"]),
  report("suppliers", "Recorded value by supplier", ["purchase"], ["purchase_invoice_receipts", "purchase_entries"]),
  report("stock", "Stock on hand", ["inventory"], ["inventory_units"]),
  report("unsold", "Unsold inventory with ageing", ["inventory", "sales"], ["inventory_units", "sales_visit_lines", "products"]),
  report("slow", "High stock, few recorded sales", ["inventory", "sales"], ["inventory_units", "sales_visit_lines", "products"]),
  report("jobs", "Open and overdue karigar jobs", ["production"], ["production_jobs", "external_parties"]),
  report("payments", "Customer balances (suppliers unavailable)", ["sales"], ["sales_visits"]),
  {
    id: "report.explain",
    title: "Explain or list the records behind a snapshot",
    mode: "read",
    enabled: true,
    intents: ["report_explain", "report_sources"],
    domains: ["(snapshot domains)"],
    input: "Active snapshot from the conversation context",
    sources: ["intelligence_report_runs"],
    prerequisites: ["A snapshot the user owns; domains re-authorised on every read"],
    result: "The saved answer, its How counted, findings and contributing records",
    evidence: "The snapshot itself; never recalculated silently",
    effects: "None",
  },
  {
    id: "report.save",
    title: "Save the active query as a report",
    mode: "propose",
    enabled: true,
    intents: ["save_report"],
    domains: ["(snapshot domains)"],
    input: "Active snapshot definition",
    sources: ["intelligence_reports"],
    prerequisites: ["User confirms a name in the Save control"],
    result: "A private saved definition (rolling dates stay rolling)",
    evidence: "Definition shown before saving",
    effects: "Saving is a separate, explicit user write",
  },
  {
    id: "insights.attention",
    title: "What needs attention",
    mode: "read",
    enabled: true,
    intents: ["attention"],
    domains: ["(per rule)"],
    input: "None",
    sources: ["intelligence_insights", "shared report calculations"],
    prerequisites: ["Each rule shown only when all its domains are authorised"],
    result: "Open deterministic insights with rule version, inputs and records",
    evidence: "Rule condition, calculation inputs, linked records, coverage",
    effects: "Evaluation refreshes stored insights at most once per TTL",
  },
  {
    id: "record.lookup",
    title: "Find a purchase or job to attach",
    mode: "read",
    enabled: true,
    intents: ["purchase_read", "job_lookup"],
    domains: ["purchase | production"],
    input: "Literal reference or supplier text",
    sources: ["purchase_invoice_receipts", "production_jobs"],
    prerequisites: ["Authorised branch"],
    result: "Candidate list; the user picks the exact record",
    evidence: "Stable record IDs",
    effects: "None",
  },
  {
    id: "document.read",
    title: "Answer from an analysed document",
    mode: "read",
    enabled: true,
    intents: ["document"],
    domains: ["purchase"],
    input: "Attached private document + question type (delivery, total, unreadable, summary, compare)",
    sources: ["vision_documents", "document_extractions", "purchase_invoice_receipts"],
    prerequisites: ["The user uploaded the document", "A completed extraction from the existing pipeline"],
    result: "Extracted values with page references when the pipeline recorded them; comparison with one purchase",
    evidence: "Extraction ID, status, page numbers, review issues",
    effects: "None. Values are never accepted into a record",
  },
  {
    id: "purchase.delivery",
    title: "Correct a received purchase’s delivery charge",
    mode: "apply",
    enabled: true,
    intents: ["delivery_proposal"],
    domains: ["purchase"],
    input: "Attached received purchase + explicit amount (or one retained freight extraction)",
    sources: ["purchase_invoice_receipts", "purchase_entries"],
    prerequisites: ["Received, unposted purchase", "Owner/admin/manager applies; others request approval"],
    result: "Immutable before/after proposal; transactional apply with audit",
    evidence: "Retained extraction page when present; original invoice link",
    effects: "Delivery charge and recalculated totals only",
  },
  {
    id: "production.due_date",
    title: "Change a sent job’s due date",
    mode: "apply",
    enabled: true,
    intents: ["job_due_date"],
    domains: ["production"],
    input: "Attached active job + a date written explicitly by the user",
    sources: ["production_jobs", "production_job_events"],
    prerequisites: ["Job is sent (active)", "Date is today or later", "Production revise permission in this branch"],
    result: "Immutable before/after proposal; apply replays one Production revise command",
    evidence: "Current due date, karigar, pending quantity, job revision",
    effects: "Recorded due date only; Production event written; no stock, payment or message",
  },
  {
    id: "production.draft",
    title: "Prepare a production job draft from selected items",
    mode: "propose",
    enabled: false,
    intents: [],
    domains: ["production", "inventory"],
    input: "Selected stock rows, karigar, work step",
    sources: ["Production save command"],
    prerequisites: [],
    result: "",
    evidence: "",
    effects: "Would save a Production draft (an explicit write)",
    blocker: "Next increment. The Production `save` command supports drafts, but item/karigar selection inside Ask and its proposal review are not built yet. Use Production → New job.",
  },
  {
    id: "purchase.draft",
    title: "Prepare a purchase draft",
    mode: "propose",
    enabled: false,
    intents: [],
    domains: ["purchase"],
    input: "",
    sources: [],
    prerequisites: [],
    result: "",
    evidence: "",
    effects: "",
    blocker: "Purchase drafts are created by invoice capture with supplier/product matching; no validated mapping from a chat request exists.",
  },
  ...(
    [
      ["supplier.balances", "Supplier balances", "No supplier-payment allocation ledger exists."],
      ["finance.profit", "Profit and margin", "Cost allocation and returns treatment rules are not established."],
      ["forecast.demand", "Demand forecasts", "Insufficient validated history and no forecasting model."],
      ["write.generic", "Stock adjustments, payments, posting, deletion, messages, ERP writes", "Outside Intelligence; use the existing domain workflows."],
    ] as const
  ).map(([id, title, blocker]): Capability => ({
    id,
    title,
    mode: "read",
    enabled: false,
    intents: [],
    domains: [],
    input: "",
    sources: [],
    prerequisites: [],
    result: "",
    evidence: "",
    effects: "None",
    blocker,
  })),
];
export const capabilityFor = (intent: string) =>
  CAPABILITIES.find((c) => c.enabled && c.intents.includes(intent)) || null;
