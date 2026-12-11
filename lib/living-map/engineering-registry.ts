import backlog from "../../docs/architecture/engineering-backlog.json";
import type { DiagnosticTask, EngineeringCapability, EngineeringHandoff, EngineeringReleaseEvidence, EngineeringTask, Finding } from "./engineering";

const metricsRevision = "174056f4590374cf2c5ebe34a744f99846fdb4a2";
const phase3Baseline = "d265cbbfb3efe9b21b9862539422238dcb1b06d8";
const phase3 = "docs/architecture/engineering-technical-health-phase-3.md";
const phase4 = "docs/architecture/engineering-shared-infrastructure-phase-4.md";
const phase4Implementation = "278585e474929e28e756e9df7d634a250f8184ce";
const phase4Accounting = "1513af78dfbb388e3d8f4e778a0e58ac1a26130f";
const integration = "docs/architecture/engineering-integration-readiness.md";
const integrationRevision = "a88c5fb7379eab08cf25570454c8f442d2b94ae7";
const pilotRevision = "621489132bd0aa7e1841e19a71ccb6779d9ecf2c";
const candidate = "ae85860f2f7cf79b160bfa3bd55adf735b8d3bf9";
const priorSoftware = "5b21577e3bfffb8b09be6617404118fc124f0548";
const production = "12b1b97dd1343a275cb4ce44cc80c397bffe25cc";
const decisions = "https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit";
const releaseReport = "docs/release/pilot-rc-5f509e81/final-integrated-report.md";
const phase2 = "docs/architecture/engineering-knowledge-phase-2.md";
const example = "docs/architecture/engineering-knowledge-foundation.md";

export const ENGINEERING_FINDINGS: readonly Finding[] = backlog.findings;
export const ENGINEERING_RELEASE_EVIDENCE: EngineeringReleaseEvidence = {
  revision: pilotRevision,
  method: "github_actions",
  scope: "Exact Linux pilot CI covered locked dependencies, Living Map tests, the production-mode PWA, fresh operational replay and Intelligence DB. Managed rollout and physical acceptance require separate evidence.",
  result: "pass",
  reference: "https://github.com/Mady356/threadflo/actions/runs/47506081401",
};

export const ENGINEERING_CAPABILITIES: readonly EngineeringCapability[] = [
  {
    id: "observability",
    nodeIds: ["module:observability", "infra:ops-events", "infra:outcome-assessments"],
    owner: "Observability and Living Map",
    critical: true,
    requirements: [
      { authority: "repository_contract", revision: candidate, summary: "Measure a defined outcome with a complete scoped denominator and explicitly show incomplete coverage.", reference: "docs/architecture/living-map-phase1.md" },
    ],
    invariants: [
      { id: "incomplete-rates-have-no-value", text: "Missing, truncated or insufficient evidence must not yield a complete outcome rate." },
      { id: "declared-metric-scope-is-enforced", text: "A requested business scope must be applied or rejected before metric reads." },
      { id: "diagnostics-are-not-commit-proof", text: "Telemetry is best effort. The domain event and audit witness prove executed actions." },
    ],
    authority: {
      data: "Operations owns domain records. Observability owns sanitized events, issue signals and derived assessments.",
      transaction: "Diagnostic emission is outside business commit. Outcome assessment is separate, immutable and idempotent.",
      authorization: "The hosted operator guard is required for Living Map reads. This repository interface has no hosted permissions.",
    },
    source: ["lib/living-map/sources.ts", "lib/living-map/metric-reads.ts", "lib/living-map/metrics.ts", "lib/living-map/http.ts",
      "lib/living-map/control-room.ts", "lib/living-map/control-room-sources.ts", "app/api/internal/living-map/control-room/route.ts",
      "lib/observability/model.ts", "supabase/config.toml"],
    limitations: ["No incident, business or tenant records in this export.", "Covered by local fixtures. Managed performance and historical hosted incidence are unmeasured."],
    tests: [
      { script: "test:living-map", paths: ["scripts/living-map-tests.ts"] },
      { script: "test:living-map-metric-reads", paths: ["scripts/living-map-metric-reads-tests.ts"] },
      { script: "test:living-map-db", paths: ["scripts/living-map-db-tests.ts"] },
      { script: "test:observability", paths: ["scripts/observability-tests.ts"] },
      { script: "test:observability-db", paths: ["scripts/observability-db-tests.ts"] },
      { script: "test:control-room", paths: ["scripts/control-room-tests.ts"] },
    ],
    findings: ["TF-13", "TF-C01", "TF-C02"],
    evidence: [
      { id: "measurement-contract-v1", layer: "intended", revision: candidate, method: "repository_contract",
        scope: "Living Map measurement states and bounded source coverage.", reference: "docs/architecture/living-map-phase1.md",
        watches: ["docs/architecture/living-map-phase1.md", "lib/living-map/metrics.ts"] },
      { id: "capped-gateway-witness", layer: "verified", revision: candidate, method: "independent_fixture", result: "fail",
        scope: "Synthetic capped Supabase client response returned a complete zero rate and malformed scope omitted the filter.",
        reference: example + "#investigation-eng-001", testPaths: ["scripts/living-map-tests.ts"],
        watches: ["lib/living-map/sources.ts", "lib/living-map/metrics.ts", "supabase/config.toml", "package-lock.json"] },
      { id: "bounded-metric-reads-and-scope", layer: "verified", revision: metricsRevision,
        method: "independent_fixture", result: "pass",
        scope: "Synthetic SDK read and scope regression. Multi-page count agreement does not establish a shared database snapshot.",
        reference: phase2 + "#investigation-eng-001",
        testPaths: ["scripts/living-map-metric-reads-tests.ts", "scripts/living-map-tests.ts"],
        watches: ["lib/living-map/metric-reads.ts", "lib/living-map/sources.ts", "lib/living-map/metrics.ts", "lib/living-map/agent-context.ts",
          "lib/living-map/http.ts", "lib/living-map/graph.ts", "lib/living-map/measurement.ts", "lib/observability/access.ts",
          "lib/observability/model.ts", "lib/supabase/admin.ts", "app/api/internal/living-map/nodes/[id]/metrics/route.ts",
          "app/api/internal/living-map/nodes/[id]/agent-context/route.ts", "app/api/internal/living-map/overview/route.ts", "supabase/config.toml"] },
      { id: "production-ops-schema-observation", layer: "deployed", revision: production, method: "database_catalog", environment: "production",
        observedAt: "2026-12-03",
        scope: "Date-granularity observation of existing ops event, support issue and assessment tables at the then-serving revision. No operator route, coverage or traffic proof.",
        reference: example + "#source-and-release-evidence" },
      { id: "control-room-evidence-contract", layer: "verified", revision: integrationRevision,
        method: "independent_fixture", result: "pass",
        scope: "Synthetic operator access, sanitized aggregates, five-request budget, clipped coverage and repository provenance. PostgreSQL query plans document longer-window cost.",
        reference: integration + "#control-room-query-review",
        testPaths: ["scripts/control-room-tests.ts", "scripts/living-map-metric-reads-tests.ts", "scripts/performance/control-room-query-probe.mts"],
        watches: ["lib/living-map/control-room.ts", "lib/living-map/control-room-sources.ts", "lib/living-map/engineering-health.ts",
          "lib/living-map/http.ts", "lib/living-map/sources.ts", "lib/living-map/metric-reads.ts", "lib/living-map/metrics.ts", "lib/observability/access.ts",
          "app/api/internal/living-map/control-room/route.ts"] },
    ],
  },
  {
    id: "documents",
    nodeIds: ["workflow:purchase.invoice-capture", "step:invoice.upload", "step:invoice.review"],
    owner: "Purchase Capture",
    critical: true,
    requirements: [
      { authority: "repository_contract", revision: candidate, summary: "Retain original supplier evidence and require review before accounting or stock is posted.", reference: "docs/invoice-ingestion.md" },
    ],
    invariants: [
      { id: "invoice-review-precedes-posting", text: "Upload, extraction and entry to review do not post stock or accounting." },
      { id: "invoice-original-scope", text: "An uploaded original remains inside its authorized business and must retain its digest." },
    ],
    authority: {
      data: "Private Storage owns stored original bytes. Purchase owns source, review and posting records.",
      transaction: "The ingestion worker creates review evidence. Purchase posting is the native transaction boundary.",
      authorization: "Verified actor, tenant, branch and object scope precede issuance of upload and read access.",
    },
    source: ["lib/server/invoice-upload.ts", "lib/server/invoice-ingestion.ts", "lib/server/invoice-confirm.ts", "lib/server/invoice-source-guard.ts"],
    limitations: ["Physical camera and operating-system sharing are outside fixture coverage.", "Source references do not attest all capture paths."],
    tests: [
      { script: "test:smart-capture", paths: ["scripts/smart-capture-tests.ts", "scripts/purchase-photo-sequence-tests.ts"] },
    ],
    findings: ["TF-04", "TF-18"],
    evidence: [
      { id: "invoice-source-contract", layer: "intended", revision: candidate, method: "repository_contract",
        scope: "Invoice ingest, original identity and user review.", reference: "docs/invoice-ingestion.md", watches: ["docs/invoice-ingestion.md"] },
      { id: "invoice-camera-pdf-fixture", layer: "verified", revision: priorSoftware, method: "release_team_fixture", result: "pass",
        scope: "Local camera and native-text PDF fixture through Auth, Storage and worker. No operational stock before confirmation.",
        reference: releaseReport, testPaths: ["scripts/integration/v3-purchase-article-states.cjs"],
        watches: ["lib/server/invoice-ingestion.ts", "lib/server/invoice-worker.ts", "lib/server/invoice-confirm.ts", "package-lock.json"] },
    ],
  },
  {
    id: "queues",
    nodeIds: ["infra:background-workers", "step:invoice.processing"],
    owner: "Invoice worker and Platform reliability",
    critical: true,
    requirements: [
      { authority: "repository_contract", revision: candidate, summary: "Retry through the durable job and enforce the current lease when publishing the extraction outcome.", reference: "docs/invoice-ingestion.md" },
    ],
    invariants: [
      { id: "invoice-worker-fences-stale-lease", text: "A worker that lost its lease cannot publish the final job result." },
      { id: "worker-recovery-never-posts-stock", text: "Reprocessing the same original resumes review without creating a second native transaction." },
    ],
    authority: {
      data: "Invoice ingestion and job rows own lease, retry and output state.",
      transaction: "Claim and guarded completion belong to the worker state transition. Business commit remains in Purchase.",
      authorization: "The authorized worker claims scoped jobs. A generic queue or an agent has no authority to acknowledge or replay financial effects.",
    },
    source: ["lib/server/invoice-worker.ts", "lib/server/invoice-dispatch.ts", "lib/server/invoice-ingestion.ts"],
    limitations: ["This contract covers the invoice worker. Garment workers, external deliveries and Bridge retries have their own guarantees."],
    tests: [{ script: "test:invoice-worker", paths: ["scripts/invoice-worker-tests.ts"] }],
    findings: ["TF-04", "TF-09"],
    evidence: [
      { id: "invoice-retry-contract", layer: "intended", revision: candidate, method: "repository_contract",
        scope: "Invoice worker processing and durable retries.", reference: "docs/invoice-ingestion.md", watches: ["docs/invoice-ingestion.md", "lib/server/invoice-worker.ts"] },
      { id: "invoice-expired-claim-checkpoint", layer: "verified", revision: integrationRevision,
        method: "independent_fixture", result: "pass", reference: integration + "#migration-and-verification-evidence",
        scope: "Full operational schema on disposable PostgreSQL 17. Separate workers, stale claim fencing and checkpoint recovery with one fixture extraction.",
        testPaths: ["scripts/invoice-worker-tests.ts", "scripts/integration-operational-regression-tests.ts", "scripts/recovery-conformance.ts"],
        watches: ["lib/server/invoice-worker.ts", "lib/server/invoice-dispatch.ts", "lib/server/invoice-ingestion.ts", "supabase/migrations"] },
    ],
  },
  {
    id: "authz",
    nodeIds: ["infra:supabase-auth", "module:purchase"],
    owner: "Operational access",
    critical: true,
    requirements: [
      { authority: "repository_contract", revision: candidate, summary: "Resolve the active business and branch before using elevated operational reads or writes.", reference: "lib/server/operational/route-guard.ts" },
      { authority: "owner_decision", revision: candidate, summary: "Keep provider and merchant activation separately authorized and initially scoped to the approved pilot.", reference: decisions },
    ],
    invariants: [
      { id: "active-workspace-fences-previous-branch", text: "After a business switch, the old entity must not be served by the scoped API even if the user is a member of both businesses." },
    ],
    authority: {
      data: "Supabase Auth owns sessions. Threadflo owns memberships, active businesses, entity grants and capability controls.",
      transaction: "A checked server route owns workspace selection. Operational entry points independently check the current scope.",
      authorization: "Merchants, operations, engineering diagnostics and provider runtimes use different principals.",
    },
    source: ["lib/server/operational/authz.ts", "lib/server/operational/route-guard.ts", "lib/server/operational/branch-facts.ts",
      "lib/server/sales-workspace.ts", "lib/server/production-workspace.ts", "app/api/team/active/route.ts", "lib/workspace-bootstrap.tsx"],
    limitations: ["The connected browser check is synthetic. Authenticated physical device and hosted acceptance remain separate."],
    tests: [
      { command: "node --import tsx scripts/auth-persistence-tests.ts", paths: ["scripts/auth-persistence-tests.ts"] },
      { command: "node scripts/integration/final-business-switch.cjs <isolated-fixture-status>", paths: ["scripts/integration/final-business-switch.cjs"] },
      { script: "test:branch-facts", paths: ["scripts/branch-facts-tests.ts"] },
    ],
    findings: ["TF-05", "TF-11", "TF-12", "TF-D01"],
    evidence: [
      { id: "same-account-business-switch", layer: "verified", revision: priorSoftware, method: "release_team_fixture", result: "pass",
        scope: "Connected synthetic account switch and protected bootstrap/RSC exclusion. Does not cover every operational route.",
        reference: releaseReport, testPaths: ["scripts/integration/final-business-switch.cjs"], watches: ["app/api/team/active/route.ts", "lib/workspace-bootstrap.tsx", "lib/auth.tsx", "public/sw.js", "package-lock.json"] },
      { id: "shared-branch-facts-scope", layer: "verified", revision: integrationRevision, method: "independent_fixture", result: "pass",
        scope: "SDK and PostgreSQL fixtures verify independent roles, tenant and workspace scope, revocation and single-statement fact limits.",
        reference: integration + "#authorization-review", testPaths: ["scripts/branch-facts-tests.ts"],
        watches: ["lib/server/operational/branch-facts.ts", "lib/server/operational/authz.ts", "lib/server/sales-workspace.ts",
          "lib/server/production-workspace.ts"] },
    ],
  },
  {
    id: "operational-transactions", nodeIds: ["infra:operational-commit","workflow:purchase.inward","workflow:purchase.return"], coverage: "partial",
    owner: "Operational platform", critical: true, dependencies: ["authz","inventory-integrity"],
    requirements: [{ authority: "repository_contract", revision: candidate, summary: "Native operational writes use protected commit functions and a scoped request identity.", reference: "supabase/migrations/019_operational_commit.sql" }],
    invariants: [{ id: "operational-replay-keeps-one-commit", text: "The same authorized replay identity returns the durable outcome without reposting. A mismatched fingerprint is rejected." }],
    authority: {
      data: "Operational database owns the posting and mutation log.",
      transaction: "Guarded commands bind stock, native records and audit to their domain commit boundary.",
      authorization: "Server-side actor, business and branch checks precede privileged RPC use.",
    },
    source: ["lib/server/operational/mutations.ts","lib/operational/commit.ts","supabase/migrations/019_operational_commit.sql","lib/server/operational/authz.ts"],
    tests: [{ script: "test:integration:operational", paths: ["scripts/integration-operational-regression-tests.ts"] }],
    findings: ["TF-09","TF-12","TF-15"],
    limitations: ["Prior integrated operational suite exercised the native transaction contract. It does not attest every newer path."],
    evidence: [{ id: "operational-transactions-witness", layer: "verified", revision: priorSoftware,
      method: "release_team_fixture", result: "pass",
      scope: "Prior integrated operational suite exercised the native transaction contract. It does not attest every newer path.", reference: releaseReport,
      testPaths: ["scripts/integration-operational-regression-tests.ts"], watches: ["lib/server/operational/mutations.ts","lib/operational/commit.ts","supabase/migrations/019_operational_commit.sql","lib/server/operational/authz.ts"] }],
  },
  {
    id: "inventory-integrity", nodeIds: ["module:inventory","entity:inventory-movement","workflow:inventory.godown-transfer"], coverage: "partial",
    owner: "Inventory and operational data", critical: true, dependencies: ["authz"],
    requirements: [{ authority: "repository_contract", revision: candidate, summary: "Stock custody changes must conserve quantity for authorized transfers and keep movements reconcilable.", reference: "supabase/migrations/019_operational_commit.sql" }],
    invariants: [{ id: "stock-transfer-conserves-custody", text: "Receipts, issues, job returns and transfers must not double count stock or cross business custody." }],
    authority: {
      data: "Native custody and authoritative inventory movements own the current balance and audit.",
      transaction: "Posting captures stock and movement effects together. Retrying cannot add a second movement.",
      authorization: "Operational actor/branch guards and restricted database ACLs protect write helpers.",
    },
    source: ["lib/inventory/domain.ts","supabase/migrations/015_fix_stock_delta_move.sql","supabase/migrations/20261124064921_production_stock_security_remediation.sql","lib/server/operational/mutations.ts"],
    tests: [{ script: "test:inventory", paths: ["scripts/inventory-integrity-tests.ts"] }, { script: "test:security:stock-db", paths: ["scripts/production-stock-security-tests.ts"] }],
    findings: ["TF-05","TF-12","TF-14"],
    limitations: ["Local synthetic receipts, issue/receive without double counting, transfers and sale returns. Installed cross-tenant SQL permission evidence is separate."],
    evidence: [{ id: "inventory-integrity-witness", layer: "verified", revision: candidate,
      method: "independent_fixture", result: "pass",
      scope: "Local synthetic receipts, issue/receive without double counting, transfers and sale returns. Installed cross-tenant SQL permission evidence is separate.", reference: phase2 + "#investigation-eng-002",
      testPaths: ["scripts/inventory-integrity-tests.ts"], watches: ["lib/inventory/domain.ts","supabase/migrations/015_fix_stock_delta_move.sql","supabase/migrations/20261124064921_production_stock_security_remediation.sql","lib/server/operational/mutations.ts"] }],
  },
  {
    id: "sales-payments", nodeIds: ["module:sales","workflow:sales.sale","workflow:sales.return","entity:sale"], coverage: "partial",
    owner: "Sales and Money", critical: true, dependencies: ["authz","inventory-integrity","operational-transactions"],
    requirements: [{ authority: "repository_contract", revision: candidate, summary: "Sales and tender state follow recorded cash/credit and custody outcomes at authorized branch scope.", reference: "lib/server/sales-workspace.ts" }],
    invariants: [{ id: "sale-cash-does-not-duplicate-on-replay", text: "A retry returns the original outcome and must not duplicate paid amounts, invoices or stock changes." }],
    authority: {
      data: "Sales database owns visits, sales entries and native payments. Provider acknowledgements are separate.",
      transaction: "Sale, payment and return effects use guarded RPCs and revision checks.",
      authorization: "Acting business and branch are resolved on the server before native writes.",
    },
    source: ["lib/server/sales-workspace.ts","supabase/migrations/20261128195100_sales_payment_accounting_calendar.sql","lib/server/operational/mutations.ts"],
    tests: [{ script: "test:sales:connected", paths: ["scripts/sales-connected-tests.ts"] }, { script: "test:sales-refunds", paths: ["scripts/sales-refund-tests.ts"] }],
    findings: ["TF-10","TF-12","TF-15"],
    limitations: ["Connected synthetic sales suite covered local functional boundaries. Native hosted replay, processor and hardware accepted outcomes remain separate."],
    evidence: [{ id: "sales-payments-witness", layer: "verified", revision: priorSoftware,
      method: "release_team_fixture", result: "pass",
      scope: "Connected synthetic sales suite covered local functional boundaries. Native hosted replay, processor and hardware accepted outcomes remain separate.", reference: releaseReport,
      testPaths: ["scripts/sales-connected-tests.ts"], watches: ["lib/server/sales-workspace.ts","supabase/migrations/20261128195100_sales_payment_accounting_calendar.sql","lib/server/operational/mutations.ts"] }],
  },
  {
    id: "accounting-outbox", nodeIds: ["module:accounting","integration:accounting.sync","entity:accounting-sync-event"], coverage: "partial",
    owner: "Accounting and integration operations", critical: true, dependencies: ["operational-transactions","authz"],
    requirements: [{ authority: "repository_contract", revision: candidate, summary: "Native accounting enqueue and source writes share a transaction. External receipt uncertainty stays explicit.", reference: "supabase/migrations/20261202104727_accounting_outbox_operational_repair.sql" }],
    invariants: [{ id: "one-open-outbox-per-source", text: "Concurrent postings for an eligible source produce one open outbox job; rolling back the source rolls back its enqueue." }],
    authority: {
      data: "Native accounting and outbox own posting and delivery phases. Providers own acknowledged external results.",
      transaction: "Open-event deduplication is transaction-bound. Terminal or ambiguous remote writes require reconciliation.",
      authorization: "Service roles may deliver scoped jobs, and provider connection/owner approval gates source use.",
    },
    source: ["supabase/migrations/20261202104727_accounting_outbox_operational_repair.sql",
      "supabase/migrations/20261205014020_accounting_sync_attempt_fences.sql", "lib/integrations/accounting/repository.ts",
      "lib/integrations/accounting/sync-engine.ts", "lib/integrations/accounting/providers/zoho-books", "lib/server/operational/accounting-source.ts"],
    tests: [{ script: "test:accounting", paths: ["scripts/accounting-integration-tests.ts", "scripts/accounting-claim-db-tests.mts"] }],
    findings: ["TF-09","TF-10","TF-D05"],
    limitations: ["Independent historical synthetic upgrade and concurrent/rollback evidence. Accounting fixtures exercise service logic without external providers."],
    evidence: [{ id: "accounting-outbox-witness", layer: "verified", revision: priorSoftware,
      method: "release_team_fixture", result: "pass",
      scope: "Independent historical synthetic upgrade and concurrent/rollback evidence. Accounting fixtures exercise service logic without external providers.", reference: releaseReport,
      testPaths: ["scripts/release/final-operational-rehearsal.mts"], watches: ["supabase/migrations/20261202104727_accounting_outbox_operational_repair.sql","lib/integrations/accounting/repository.ts","lib/server/operational/accounting-source.ts"] },
      { id: "accounting-claim-uncertainty-witness", layer: "verified", revision: integrationRevision,
        method: "independent_fixture", result: "pass", reference: integration + "#migration-and-verification-evidence",
        scope: "Isolated PostgreSQL and fixture providers exercise claim fencing, atomic history rollback, review holds, remote identity retention and read-back without a new create.",
        testPaths: ["scripts/accounting-claim-db-tests.mts", "scripts/accounting-integration-tests.ts", "scripts/zoho-bridge-tests.ts", "scripts/recovery-conformance.ts"],
        watches: ["supabase/migrations/20261205014020_accounting_sync_attempt_fences.sql", "lib/integrations/accounting/idempotency.ts",
          "lib/integrations/accounting/repository.ts", "lib/integrations/accounting/sync-engine.ts", "lib/integrations/accounting/providers/zoho-books"] }],
  },
  {
    id: "production-custody", nodeIds: ["module:production","workflow:production.job-issue","workflow:production.job-receive","workflow:production.workspace","entity:production-job"], coverage: "partial",
    owner: "Production and custody", critical: true, dependencies: ["inventory-integrity","operational-transactions","authz"],
    requirements: [{ authority: "repository_contract", revision: candidate, summary: "Worker custody, quantity approval and payments stay distinct from draft state.", reference: "lib/server/production-workspace.ts" }],
    invariants: [{ id: "production-custody-and-payment-are-separated", text: "Worker payment must not move stock; partial receipt, approval and custody transitions must preserve current revision." }],
    authority: {
      data: "Production jobs and events own order/worker state; inventory movements own custody.",
      transaction: "Revision-checked commands and guarded movement RPCs commit approved job effects.",
      authorization: "Business, branch, job and worker scope are checked before reads and actions.",
    },
    source: ["lib/server/production-workspace.ts","lib/production/workspace.ts","supabase/migrations/20261122052428_production_incremental_receipts.sql","supabase/migrations/20261130021151_production_worker_advances.sql"],
    tests: [{ script: "test:production", paths: ["scripts/production-workspace-tests.ts"] }, { script: "test:production:workers", paths: ["scripts/production-worker-directory-tests.ts"] }],
    findings: ["TF-12","TF-D03"],
    limitations: ["Synthetic production workspace cases are available. Worker balance under hosted cold and concurrent load is unverified."],
    evidence: [{ id: "production-custody-witness", layer: "verified", revision: priorSoftware,
      method: "release_team_fixture", result: "pass",
      scope: "Synthetic production workspace cases are available. Worker balance under hosted cold and concurrent load is unverified.", reference: releaseReport,
      testPaths: ["scripts/production-workspace-tests.ts"], watches: ["lib/server/production-workspace.ts","lib/production/workspace.ts","supabase/migrations/20261122052428_production_incremental_receipts.sql","supabase/migrations/20261130021151_production_worker_advances.sql"] }],
  },
  {
    id: "connect-canonical", nodeIds: [], coverage: "unmapped",
    owner: "Connect and Canonical Data", critical: true, dependencies: ["authz"],
    requirements: [{ authority: "repository_contract", revision: candidate, summary: "Provider collection and canonical projection retain source scope, consent and provenance.", reference: "docs/architecture/connect-infrastructure/06-downstream-delivery.md" }],
    invariants: [{ id: "projection-never-authorizes-collection", text: "A projected record or selected business ID is not permission to collect provider data or broaden the scope." }],
    authority: {
      data: "Connect owns admitted source evidence and its consent. Canonical entities are downstream projections.",
      transaction: "Projection uses its own transactional delivery identity and refuses duplicates across scope.",
      authorization: "Account, business, dataset and provider grants are restricted; recheck before collection or downstream use.",
    },
    source: ["lib/canonical/connect-delivery.ts","lib/canonical/persistence/002_transactions.sql","lib/research/connections.ts","lib/research/migrations/019_connect_enforcement.sql"],
    tests: [{ script: "test:research:connect-enforcement", paths: ["scripts/research/connect-enforcement-tests.mts"] }, { script: "test:canonical", paths: ["scripts/canonical/architecture-verification.ts"] }],
    findings: ["TF-07","TF-08","TF-16"],
    limitations: ["The integrated report records deterministic research and canonical checks. Live scope, installed environment, and a dedicated graph node remain open."],
    evidence: [{ id: "connect-canonical-witness", layer: "verified", revision: priorSoftware,
      method: "release_team_fixture", result: "pass",
      scope: "The integrated report records deterministic research and canonical checks. Live scope, installed environment, and a dedicated graph node remain open.", reference: releaseReport,
      testPaths: ["scripts/canonical/architecture-verification.ts","scripts/research/research-tests.mts"], watches: ["lib/canonical/connect-delivery.ts","lib/canonical/persistence/002_transactions.sql","lib/research/connections.ts","lib/research/migrations/019_connect_enforcement.sql"] }],
  },
  {
    id: "bridge-execution", nodeIds: ["module:bridge","workflow:bridge.erp-sync","workflow:bridge.printing"], coverage: "partial",
    owner: "Bridge runtime and device owners", critical: true, dependencies: ["authz","accounting-outbox"],
    requirements: [{ authority: "repository_contract", revision: candidate, summary: "Tally availability gating must preserve printing and keep uncertain writes held.", reference: "docs/release/bridge/runtime-and-regressions.md" }],
    invariants: [{ id: "bridge-outage-preserves-print-and-uncertain-writes", text: "When Tally is down, hold reads, keep printing available and do not retry an uncertain financial or print outcome blindly." }],
    authority: {
      data: "Bridge owns device queue and local attempts. Native financial records and provider acknowledgements have their own authority.",
      transaction: "Lease/recovery and origin-bound device work happen outside the native operational commit.",
      authorization: "Device and installation origin, company identity, provider and operator scope are independently checked.",
    },
    source: ["lib/bridge/service.ts","lib/bridge/automation.ts","bridge-agent/src-tauri/src/config.rs","bridge-agent/src-tauri/src/worker.rs","bridge-desktop/policy.cjs"],
    tests: [{ script: "test:bridge", paths: ["scripts/bridge-tests.ts","scripts/bridge-shop-db-tests.mjs"] },
      { script: "test:bridge:claim-postgres", paths: ["scripts/bridge-claim-concurrency-pg-tests.mts"] }],
    findings: ["TF-17","TF-C03","TF-F01","TF-D05"],
    limitations: ["Exact code synthetic service and SQL suite passed Tally outage, printing independence and no blind replay. Windows signing and physical devices remain open."],
    evidence: [{ id: "bridge-execution-witness", layer: "verified", revision: candidate,
      method: "independent_fixture", result: "pass",
      scope: "Exact code synthetic service and SQL suite passed Tally outage, printing independence and no blind replay. Windows signing and physical devices remain open.", reference: phase2 + "#investigation-eng-003",
      testPaths: ["scripts/tsconfig.bridge-tests.json", "scripts/bridge-tests.ts", "scripts/bridge-test-runner.cjs", "scripts/bridge-migration-tests.mjs",
        "scripts/bridge-bootstrap-tests.cjs", "scripts/bridge-shop-db-tests.mjs", "scripts/bridge-shop-orchestration-tests.cjs"],
      watches: ["lib/bridge", "supabase/migrations/053_threadflo_bridge.sql", "supabase/migrations/058_bridge_identity_baseline.sql",
        "supabase/migrations/075_bridge_shop_import.sql", "supabase/migrations/20261127073827_bridge_desktop_print_review.sql",
        "supabase/migrations/20261130021225_bridge_shop_historical_ranges.sql"] },
      { id: "bridge-overlap-and-response-loss", layer: "verified", revision: integrationRevision,
        method: "independent_fixture", result: "pass", reference: integration + "#migration-and-verification-evidence",
        scope: "Concurrent PostgreSQL 17 claim sessions, partial service delivery and exact initial Tally device identity. Safe leases recover and uncertain effects remain held.",
        testPaths: ["scripts/bridge-tests.ts", "scripts/bridge-claim-concurrency-pg-tests.mts", "scripts/recovery-conformance.ts"],
        watches: ["lib/bridge", "supabase/migrations/053_threadflo_bridge.sql"] }],
  },
  {
    id: "release-migrations", nodeIds: [], coverage: "unmapped",
    owner: "Release engineering and DB/Storage operators", critical: true, dependencies: ["operational-transactions","bridge-execution"],
    requirements: [{ authority: "repository_contract", revision: candidate, summary: "Freeze an exact migration manifest and build; require isolated rehearsals, data recovery and writer-pause evidence.", reference: "docs/release/pilot-rc-5f509e81/release-plan.md" }],
    invariants: [{ id: "release-migrations-and-ledger-commit-together", text: "DDL and the ledger must commit together, and a rollback cannot lose protected state before approved cutover." }],
    authority: {
      data: "Release engineering owns build/manifest provenance; production data and Storage remain operator-owned.",
      transaction: "The managed upgrade runs with an approved migrator. Extra Storage and writer boundaries do not share the SQL transaction.",
      authorization: "Founder and operators approve the target, exact roles, backup and writer pause before any production work.",
    },
    source: [".github/workflows/pilot-candidate.yml",".github/workflows/bridge-windows.yml","scripts/release/final-operational-rehearsal.mts","docs/release/pilot-rc-5f509e81/pending-migrations.json"],
    tests: [{ script: "test:intelligence:v4:db", paths: ["scripts/intelligence-v4-tests.ts"] }],
    findings: ["TF-02","TF-06","TF-15","TF-D01","TF-D04","TF-F01"],
    limitations: ["Exact Linux CI attests source, migrations and fixture tests. There is no dedicated release registry node. Protected staging and full production recovery remain open."],
    evidence: [{ id: "release-migrations-witness", layer: "verified", revision: candidate,
      method: "github_actions", result: "pass",
      scope: "Exact Linux CI attests source, migrations and fixture tests. There is no dedicated release registry node. Protected staging and full production recovery remain open.", reference: "https://github.com/Mady356/threadflo/actions/runs/47282981378",
      testPaths: [".github/workflows/pilot-candidate.yml","scripts/release/final-operational-rehearsal.mts","scripts/intelligence-v4-tests.ts"], watches: [".github/workflows/pilot-candidate.yml",".github/workflows/bridge-windows.yml","docs/release/pilot-rc-5f509e81/pending-migrations.json"] },
      { id: "integrated-pilot-linux-witness", layer: "verified", revision: phase3Baseline,
        method: "github_actions", result: "pass",
        scope: "Historical Linux pilot CI including build, fresh operational replay and Intelligence DB.",
        reference: "https://github.com/Mady356/threadflo/actions/runs/47456523455",
        testPaths: [".github/workflows/pilot-candidate.yml", "scripts/living-map-metric-reads-tests.ts", "scripts/intelligence-v4-tests.ts"],
        watches: ["docs/release/pilot-rc-5f509e81/pending-migrations.json", "supabase/migrations"] },
      { id: "engineering-integration-migration-rehearsal", layer: "verified", revision: integrationRevision,
        method: "independent_fixture", result: "pass", reference: integration + "#migration-and-verification-evidence",
        scope: "Pinned Supabase PostgreSQL 17.6 passed 209 fresh files and the 18-file synthetic predecessor upgrade, including two rollback points and service-only Accounting functions.",
        testPaths: ["scripts/release/final-operational-rehearsal.mts"],
        watches: ["docs/release/pilot-rc-5f509e81/pending-migrations.json", "supabase/migrations"] }],

  },
];

export const ENGINEERING_TASKS: readonly EngineeringTask[] = [
  {
    id: "ENG-001", baseCommit: metricsRevision, capabilityId: "observability", owner: "Observability and Living Map",
    scope: "Trace completeness and business scope from the gateway to the operator metric.",
    ownedPaths: [], exclusions: ["Read-only synthetic fixtures. No deployed traffic, merchant data, or runtime edits during the investigation."],
    dependencies: [], findings: ["TF-C01", "TF-C02"],
    assumptions: { "evidence-environment": "synthetic", "operator-scope": "explicit-or-global", "snapshot-contract": "separate-read-committed-statements" },
  },
  {
    id: "ENG-002", baseCommit: candidate, capabilityId: "inventory-integrity", owner: "Inventory and operational data",
    scope: "Trace stock conservation through transfers, issue and receipt, and sales returns.",
    ownedPaths: [], exclusions: ["Read-only review of synthetic fixtures. No hosted reads, merchant stock or operational mutations."],
    dependencies: [], findings: ["TF-05", "TF-12"],
    assumptions: { "evidence-environment": "synthetic", "custody-authority": "native-inventory-movement" },
  },
  {
    id: "ENG-003", baseCommit: candidate, capabilityId: "bridge-execution", owner: "Bridge runtime and device owners",
    scope: "Trace Tally outage, print separation and reconciliation of an uncertain financial write.",
    ownedPaths: [], exclusions: ["Read-only synthetic verification. No physical print, Tally connection, credential use or provider write."],
    // Confirmation of unchanged custody in a later combined exercise needs an accepted inventory witness.
    dependencies: ["ENG-002"], findings: ["TF-17", "TF-F01"],
    assumptions: { "evidence-environment": "synthetic", "provider-replay": "hold-uncertain-outcome" },
  },
  {
    id: "ENG-004", baseCommit: integrationRevision, capabilityId: "authz", owner: "Operational access",
    scope: "Verify branch facts fail closed while Sales and Production preserve independent policy.",
    ownedPaths: [], exclusions: ["Repository and isolated synthetic fixtures. No merchant records or hosted authorization changes."],
    dependencies: [], findings: ["TF-12"],
    assumptions: { "evidence-environment": "synthetic", "tenant-scope": "active-business-and-actor" },
  },
  {
    id: "ENG-005", baseCommit: integrationRevision, capabilityId: "accounting-outbox", owner: "Accounting and integration operations",
    scope: "Verify recovery across Accounting, Bridge and invoice processing without duplicating external or physical effects.",
    ownedPaths: [], exclusions: ["No provider requests, actual financial posting, production access or physical printing."],
    dependencies: [], findings: ["TF-04", "TF-09", "TF-17"],
    assumptions: { "evidence-environment": "synthetic", "provider-replay": "hold-uncertain-outcome" },
  },
  {
    id: "ENG-006", baseCommit: integrationRevision, capabilityId: "observability", owner: "Observability and Living Map",
    scope: "Check privacy, source coverage and revision provenance in operator health evidence.",
    ownedPaths: [], exclusions: ["No hosted source reads, raw merchant data, or deployment actions."],
    dependencies: [], findings: ["TF-13", "TF-C01", "TF-C02"],
    assumptions: { "evidence-environment": "synthetic", "operator-scope": "global-only" },
  },
];

const reports = [
  { taskId: "ENG-001", report: phase2, command: "npm run test:living-map-metric-reads", risk: "Separate database snapshots. Managed gateway cost and concurrent same-cardinality changes are unverified." },
  { taskId: "ENG-002", report: phase2, command: "npm run test:inventory", risk: "Domain fixture coverage. Protected schema ACLs and managed cutover require their own evidence." },
  { taskId: "ENG-003", report: phase2, command: "npm run test:bridge", risk: "Synthetic runtime coverage. Real Windows signing, printing and Tally recovery remain separate. Combined custody evidence is pending human review." },
  { taskId: "ENG-004", report: phase4, command: "npm run test:branch-facts -- --postgres", risk: "Branch and grant queries are separate statements. Managed PostgREST cost and a browser workspace switch remain to verify." },
  { taskId: "ENG-005", report: phase4, command: "npm run test:accounting && npm run test:zoho && npm run test:bridge && npm run test:bridge:claim-postgres && npm run test:integration:operational", risk: "When local persistence remains unavailable before commit, financial lease recovery may lack a confirmed remote ID. Hosted provider reconciliation and physical effects require independent acceptance." },
  { taskId: "ENG-006", report: phase4, command: "npm run test:control-room", risk: "Wide exact counts can scan many rows. Provider health, full worker health and managed coverage are unverified." },
];

export const ENGINEERING_HANDOFFS: readonly EngineeringHandoff[] = ENGINEERING_TASKS.map(task => {
  const report = reports.find(item => item.taskId === task.id)!;
  const reference = report.report + "#investigation-" + task.id.toLowerCase();
  return {
    taskId: task.id, baseCommit: task.baseCommit, owner: task.owner, scope: task.scope, ownedPaths: task.ownedPaths,
    exclusions: task.exclusions, dependencies: task.dependencies, findings: task.findings, assumptions: task.assumptions,
    tests: [{ command: report.command, result: "pass", evidence: reference }],
    evidence: [reference], remainingRisks: [report.risk], status: "ready_for_review",
  };
});

export const INVESTIGATION_HANDOFF = ENGINEERING_HANDOFFS[0];

export const ENGINEERING_DIAGNOSTICS: readonly DiagnosticTask[] = [
  {
    taskId: "ENG-001", objective: "Determine when a clipped or incorrectly scoped metric could appear complete.",
    permittedSources: [
      { kind: "repository", reference: "lib/living-map/sources.ts" },
      { kind: "synthetic_artifact", reference: phase2 + "#investigation-eng-001" },
    ],
    findings: ["TF-C01", "TF-C02"],
    hypotheses: [
      { statement: "A gateway cap can hide rows before the metric’s denominator is calculated.", state: "supported" },
      { statement: "Matching counts establish a shared snapshot across reads.", state: "rejected" },
    ],
    reproduction: [{ revision: metricsRevision, method: "synthetic_fixture", result: "pass", reference: phase2 + "#investigation-eng-001" },
      { revision: phase3Baseline, method: "synthetic_fixture", result: "pass", reference: phase3 + "#investigation-eng-001" }],
    recommendedVerification: ["npm run test:living-map-metric-reads", "Repeat the scoped and global latency probe on authorized managed staging."],
    diagnosis: {
      conclusion: "Stable keyset reads compare coverage and discard incomplete inputs. Invalid scopes are rejected before reads.",
      limitations: ["Synthetic gateway and PostgreSQL evidence. Concurrent edits preserving cardinality are not observed as a snapshot."],
    },
    review: { status: "pending_human_review" },
  },
  {
    taskId: "ENG-002", objective: "Check transfer and return invariants without touching actual stock.",
    permittedSources: [
      { kind: "repository", reference: "supabase/migrations/019_operational_commit.sql" },
      { kind: "synthetic_artifact", reference: phase2 + "#investigation-eng-002" },
    ],
    findings: ["TF-05", "TF-12"],
    hypotheses: [{ statement: "Receiving a job a second time would appear as doubled stock in the custody harness.", state: "supported" }],
    reproduction: [{ revision: candidate, method: "synthetic_fixture", result: "pass", reference: phase2 + "#investigation-eng-002" },
      { revision: phase3Baseline, method: "synthetic_fixture", result: "pass", reference: phase3 + "#investigation-eng-002" }],
    recommendedVerification: ["npm run test:inventory", "Run test:security:stock-db on an authorized isolated schema for direct ACL and scope evidence."],
    diagnosis: {
      conclusion: "The native custody fixture preserved quantity and avoided double counting through issue, receipt and return.",
      limitations: ["Domain evidence does not establish current hosted ACLs, concurrent SQL failure behavior or permission to post."],
    },
    review: { status: "pending_human_review" },
  },
  {
    taskId: "ENG-003", objective: "Check that a Tally outage does not suppress printing or cause blind financial replay.",
    permittedSources: [
      { kind: "repository", reference: "lib/bridge/service.ts" },
      { kind: "synthetic_artifact", reference: phase2 + "#investigation-eng-003" },
    ],
    findings: ["TF-17", "TF-F01"],
    hypotheses: [{ statement: "Read holds preserve printing while an uncertain accounting outcome remains fenced.", state: "supported" }],
    reproduction: [{ revision: candidate, method: "synthetic_fixture", result: "pass", reference: phase2 + "#investigation-eng-003" },
      { revision: phase3Baseline, method: "synthetic_fixture", result: "pass", reference: phase3 + "#investigation-eng-003" }],
    recommendedVerification: ["npm run test:bridge", "Use only a signed fixture installer, isolated company and approved devices for later physical acceptance."],
    diagnosis: {
      conclusion: "The synthetic Bridge suite passed independent printing, read holds and uncertain-write reconciliation.",
      limitations: ["No actual Windows installation, printer, financial write, or Tally outcome was exercised."],
    },
    review: { status: "pending_human_review" },
  },
  {
    taskId: "ENG-004", objective: "Determine whether incomplete or mis-scoped facts can authorize a Sales or Production request.",
    permittedSources: [
      { kind: "repository", reference: "lib/server/operational/branch-facts.ts" },
      { kind: "synthetic_artifact", reference: phase4 + "#investigation-eng-004" },
    ],
    findings: ["TF-12"],
    hypotheses: [
      { statement: "An incomplete branch page or an unexpected actor can be refused without sharing the workspaces' permission policy.", state: "supported" },
    ],
    reproduction: [{ revision: phase4Implementation, method: "synthetic_fixture", result: "pass", reference: phase4 + "#investigation-eng-004" },
      { revision: integrationRevision, method: "synthetic_fixture", result: "pass", reference: integration + "#authorization-review" }],
    recommendedVerification: ["npm run test:branch-facts", "Repeat in an approved representative PostgREST and authenticated browser fixture."],
    diagnosis: {
      conclusion: "SDK and PostgreSQL fixtures preserve branch denials and reject partial fact sets. A subsequent request sees a committed same-count revocation.",
      limitations: ["The two fact statements do not share a snapshot. Managed gateway performance remains unmeasured."],
    },
    review: { status: "pending_human_review" },
  },
  {
    taskId: "ENG-005", objective: "Determine when a claim, result or partial delivery is recoverable without duplicating an external effect.",
    permittedSources: [
      { kind: "repository", reference: "scripts/recovery-conformance.ts" },
      { kind: "synthetic_artifact", reference: phase4 + "#investigation-eng-005" },
    ],
    findings: ["TF-04", "TF-09", "TF-17"],
    hypotheses: [
      { statement: "Fenced completion and stable reconciliation identity preserve recoverability when history or acknowledgements fail.", state: "supported" },
      { statement: "Financial lease expiry is sufficient evidence to retry a write.", state: "rejected" },
    ],
    reproduction: [{ revision: phase4Implementation, method: "synthetic_fixture", result: "pass", reference: phase4 + "#investigation-eng-005" },
      { revision: phase4Accounting, method: "synthetic_fixture", result: "pass", reference: phase4 + "#accounting-pilot-reconciliation" },
      { revision: integrationRevision, method: "synthetic_fixture", result: "pass", reference: integration + "#migration-and-verification-evidence" }],
    recommendedVerification: [
      "npm run test:accounting", "npm run test:bridge:claim-postgres", "npm run test:integration:operational",
      "Review approved operator reconciliation and signed physical-device evidence before rollout.",
    ],
    diagnosis: {
      conclusion: "Fixtures fenced old attempts, verified atomic Accounting completion and history, recovered safe work and held uncertain effects.",
      limitations: ["A prolonged local write outage can leave unresolved remote identity for reconciliation. Provider-side consistency and actual device behavior remain unverified."],
    },
    review: { status: "pending_human_review" },
  },
  {
    taskId: "ENG-006", objective: "Determine whether clipped observations or unrelated historical passes appear as current health.",
    permittedSources: [
      { kind: "repository", reference: "lib/living-map/control-room-sources.ts" },
      { kind: "synthetic_artifact", reference: phase4 + "#investigation-eng-006" },
    ],
    findings: ["TF-13", "TF-C01", "TF-C02"],
    hypotheses: [
      { statement: "Explicit coverage suppresses false zero failure rates.", state: "supported" },
      { statement: "A recent heartbeat or absence of failure events is sufficient to establish execution or provider health.", state: "rejected" },
    ],
    reproduction: [{ revision: phase4Implementation, method: "synthetic_fixture", result: "pass", reference: phase4 + "#investigation-eng-006" },
      { revision: integrationRevision, method: "synthetic_fixture", result: "pass", reference: integration + "#control-room-query-review" }],
    recommendedVerification: ["npm run test:control-room", "Review access, coverage and latency in an approved non-production operator environment."],
    diagnosis: {
      conclusion: "The operator response stays within five requests and withholds rates when coverage or provenance is insufficient.",
      limitations: ["Long-window exact counts use sequential scans in the SQL fixture. Hosted latency and provider proof remain unmeasured."],
    },
    review: { status: "pending_human_review" },
  },
];
