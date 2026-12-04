import backlog from "../../docs/architecture/engineering-backlog.json";
import type { EngineeringCapability, EngineeringHandoff, EngineeringReleaseEvidence, EngineeringTask, Finding } from "./engineering";

const candidate = "ae85860f2f7cf79b160bfa3bd55adf735b8d3bf9";
const priorSoftware = "5b21577e3bfffb8b09be6617404118fc124f0548";
const production = "12b1b97dd1343a275cb4ce44cc80c397bffe25cc";
const decisions = "https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit";
const releaseReport = "docs/release/pilot-rc-5f509e81/final-integrated-report.md";
const example = "docs/architecture/engineering-knowledge-foundation.md";

export const ENGINEERING_FINDINGS: readonly Finding[] = backlog.findings;
export const ENGINEERING_RELEASE_EVIDENCE: EngineeringReleaseEvidence = {
  revision: candidate,
  method: "github_actions",
  scope: "Hosted synthetic pilot CI including dependency audit, production-mode PWA smoke, fresh operational migrations and Intelligence DB. Does not establish a deployment or physical acceptance.",
  result: "pass",
  reference: "https://github.com/Mady356/threadflo/actions/runs/47282981378",
};

export const ENGINEERING_CAPABILITIES = [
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
    source: ["lib/living-map/sources.ts", "lib/living-map/metrics.ts", "lib/living-map/http.ts", "lib/observability/model.ts", "supabase/config.toml"],
    limitations: ["No incident, business or tenant records in this export.", "Current gateway-cap and invalid-scope findings are documented. Hosted incidence is unmeasured."],
    tests: [
      { script: "test:living-map", paths: ["scripts/living-map-tests.ts"] },
      { script: "test:living-map-db", paths: ["scripts/living-map-db-tests.ts"] },
      { script: "test:observability", paths: ["scripts/observability-tests.ts"] },
      { script: "test:observability-db", paths: ["scripts/observability-db-tests.ts"] },
    ],
    findings: ["TF-13", "TF-C01", "TF-C02"],
    evidence: [
      { id: "measurement-contract-v1", layer: "intended", revision: candidate, method: "repository_contract",
        scope: "Living Map measurement states and bounded source coverage.", reference: "docs/architecture/living-map-phase1.md",
        watches: ["docs/architecture/living-map-phase1.md", "lib/living-map/metrics.ts"] },
      { id: "capped-gateway-witness", layer: "verified", revision: candidate, method: "independent_fixture", result: "fail",
        scope: "Synthetic capped Supabase client response returned a complete zero rate and malformed scope omitted the filter.",
        reference: example + "#investigation-eng-001",
        watches: ["lib/living-map/sources.ts", "lib/living-map/metrics.ts", "supabase/config.toml", "package-lock.json"] },
      { id: "production-ops-schema-observation", layer: "deployed", revision: production, method: "database_catalog", environment: "production",
        observedAt: "2026-12-03",
        scope: "Date-granularity observation of existing ops event, support issue and assessment tables at the then-serving revision. No operator route, coverage or traffic proof.",
        reference: example + "#source-and-release-evidence" },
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
        reference: releaseReport,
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
    tests: [{ command: "node --import tsx scripts/invoice-worker-tests.ts", paths: ["scripts/invoice-worker-tests.ts"] }],
    findings: ["TF-04", "TF-09"],
    evidence: [
      { id: "invoice-retry-contract", layer: "intended", revision: candidate, method: "repository_contract",
        scope: "Invoice worker processing and durable retries.", reference: "docs/invoice-ingestion.md", watches: ["docs/invoice-ingestion.md", "lib/server/invoice-worker.ts"] },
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
    source: ["lib/server/operational/authz.ts", "lib/server/operational/route-guard.ts", "app/api/team/active/route.ts", "lib/workspace-bootstrap.tsx"],
    limitations: ["The connected browser check is synthetic. Authenticated physical device and hosted acceptance remain separate."],
    tests: [
      { command: "node --import tsx scripts/auth-persistence-tests.ts", paths: ["scripts/auth-persistence-tests.ts"] },
      { command: "node scripts/integration/final-business-switch.cjs <isolated-fixture-status>", paths: ["scripts/integration/final-business-switch.cjs"] },
    ],
    findings: ["TF-05", "TF-11", "TF-12", "TF-D01"],
    evidence: [
      { id: "same-account-business-switch", layer: "verified", revision: priorSoftware, method: "release_team_fixture", result: "pass",
        scope: "Connected synthetic account switch and protected bootstrap/RSC exclusion. Does not cover every operational route.",
        reference: releaseReport, watches: ["app/api/team/active/route.ts", "lib/workspace-bootstrap.tsx", "lib/auth.tsx", "public/sw.js", "package-lock.json"] },
    ],
  },
] satisfies readonly EngineeringCapability[];

export const ENGINEERING_TASKS = [
  {
    id: "ENG-001", capabilityId: "observability", owner: "Observability and Living Map",
    scope: "Read-only investigation of incomplete metrics and invalid business scope.",
    ownedPaths: ["lib/living-map/sources.ts", "lib/living-map/metrics.ts", "scripts/living-map-tests.ts"],
    exclusions: ["No merchant rows, hosted queries, API changes, remediation or production traffic in this investigation."],
    dependencies: [], findings: ["TF-C01", "TF-C02"],
  },
] satisfies readonly EngineeringTask[];

export const INVESTIGATION_HANDOFF: EngineeringHandoff = {
  taskId: "ENG-001",
  baseCommit: candidate,
  owner: "Observability and Living Map",
  scope: "Trace the completeness and tenant scope of the Living Map failure-rate read path.",
  ownedPaths: [],
  exclusions: ["Read-only synthetic fixture. No hosted queries, merchant data, runtime edits or remediation."],
  dependencies: [],
  findings: ["TF-C01", "TF-C02"],
  tests: [
    { command: "npm run test:living-map", result: "pass", evidence: example + "#test-evidence" },
    { command: "Synthetic Supabase client capped at 1,000 rows", result: "fail", evidence: example + "#investigation-eng-001" },
  ],
  evidence: [example + "#investigation-eng-001"],
  remainingRisks: ["Hosted cap and traffic incidence unverified.", "A fix requires preserving intentional operator-wide aggregation and the staged gateway coverage contract."],
  status: "ready_for_review",
};
