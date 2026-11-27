# Integration research foundation (INT-RESEARCH-03)

Branch `codex/integration-research-foundation`. Status: implemented and verified locally on synthetic providers only. Not deployed and not connected to any merchant.

This is Threadflo's shared foundation for collecting, keeping, inspecting and comparing **source-native** business data from external providers before the canonical data model, source-of-truth rules and matching policies are decided. Provider agents (Tally/Zoho, Shopify/Razorpay, Shiprocket/Delhivery, Meta Ads) build adapters on it. They do not need their own credential tables, job queues or raw-data stores.

| # | Document |
|---|---|
| 01 | [Architecture overview](#01-architecture-overview) (below) |
| 02 | [Versioned adapter contract](02-adapter-contract.md) |
| 03 | [Database schema and identity model](03-schema-and-identity.md) |
| 04 | [Import lifecycle and recovery](04-import-lifecycle.md) |
| 05 | [Security and authorization model](05-security.md) |
| 06 | [Source completeness and versioning semantics](06-completeness-and-versioning.md) |
| 07 | [Field profiling methodology](07-profiling.md) |
| 08 | [Cross-platform comparison methodology](08-comparison.md) |
| 09 | [Research Explorer user guide](09-explorer-guide.md) |
| 10 | [Local setup and testing](10-local-setup-and-testing.md) |
| 11 | [Provider adapter implementation template](11-adapter-template.md) |
| 12 | [Agent 2–5 handoff guide](12-agent-handoff.md) |
| 13 | [Known limitations and unresolved decisions](13-limitations-and-decisions.md) |
| 14 | [Acceptance matrix and evidence](14-acceptance.md) |
| 15 | [Credential isolation: worker-only access (implemented)](15-credential-isolation.md) |
| 16 | [Credential operations runbook: migration, keys, rotation, recovery](16-credential-operations-runbook.md) |
| 17 | [Proposed live research environment and authorization checklist](17-live-research-checklist.md) |

## 01 Architecture overview

```
 Provider APIs / Tally / files
          │  (read-only; only through the guarded HTTP client)
          ▼
 ┌───────────────────────┐   manifest + fetchPage/fetchRecord/fetchDocument
 │ Adapter (per provider)│◄── lib/research/contract.ts  (contract v1)
 └──────────┬────────────┘
            ▼
 ┌───────────────────────┐  claim → page → fenced commit (records + checkpoint) → finalize
 │ Collection engine     │  lib/research/engine.ts      (worker: npm run research:worker)
 └──────────┬────────────┘
            ▼
 ┌───────────────────────┐  source_records · record_versions (immutable) · observations
 │ Research store (PG)   │  documents · checkpoints · profiles · comparisons · audit
 │ separate database     │  RLS on explicit per-tenant grants
 └──────────┬────────────┘
     ┌──────┴────────┬─────────────────┐
     ▼               ▼                 ▼
 Profiling      Comparison        Explorer UI + API
 profile.ts     compare.ts        /internal/research, /api/internal/research
```

Principles that shape the code:

- **Research before normalization.** Payloads are stored exactly as the provider returned them, as lossless JSON (large integers and decimal scale kept as source text). Nothing is mapped to Threadflo's schema.
- **Observations are not operational truth.** Nothing here writes stock, sales, purchases, payments or accounting. The research store is a different database. The code imports no operational module (A30 checks this).
- **Read-only provider access, enforced in code.** Adapters get only `ctx.http`, plus `ctx.local` for local connectors.
  - Every call must match a declared endpoint rule: exact host or the connection's validated host, method, path template and query parameter names.
  - POST is allowed only for authentication or with a body assertion (GraphQL persisted queries).
  - Private IPs are blocked after DNS resolution, and redirects are not followed.
  - Write-capable grants are refused.
- **Evidence is versioned, never overwritten.** Each content change becomes an immutable version. A partial or failed scan never replaces richer or complete evidence.
- **Deny by default.** Signing in to Threadflo grants nothing here. Data access needs an explicit grant per research tenant with scopes, and PostgreSQL row-level security enforces it.

Principal code:

| Area | Files |
|---|---|
| Contract and registry | `lib/research/contract.ts`, `registry.ts`, `contract-kit.ts`, `adapters/index.ts` |
| Storage | `lib/research/migrations/00{1,2,3}_*.sql`, `db.ts`, `records.ts`, `audit.ts` |
| Collection | `lib/research/engine.ts`, `http.ts`, `gate.ts` (worker) |
| Credentials | `lib/research/sealing.ts`, `connections.ts` (web: seal and queue), `operations.ts` (worker: open and call providers), `testing.ts` (test harness shim) |
| Analysis | `lib/research/profile.ts`, `compare.ts`, `sensitive.ts`, `json.ts` |
| Files | `lib/research/files/{ingest,tabular,zip}.ts` |
| Explorer | `app/internal/research/page.tsx`, `components/research/ResearchExplorer.tsx`, `app/api/internal/research/**`, `lib/research/access.ts`, `service.ts` |
| Synthetic providers | `lib/research/adapters/synthetic-*.ts`, `lib/research/simulators/index.ts` |
| Scripts | `scripts/research/research-{tests,bench,dev,worker,admin}.mts` |

Existing code reused: Node's built-in `crypto` (X25519, HKDF, AES-GCM); the revision-2 AES helper import is gone. The design also follows the Bridge shop import's lease, checkpoint, two-pass-verify and "partial never replaces baseline" approach, and the PostgreSQL 17 throwaway-cluster harness (`scripts/security-pg17-harness.ts`). Bridge, Tally and Zoho code is unchanged. The Zoho connector's write scopes are not reused.

## Integrated candidate

The shared-only baseline is documented in [18 Shared contract changes](18-shared-contract-changes.md), [19 Foundation hardening delivery](19-foundation-hardening.md) and [22 OAuth and security review](22-oauth-security-hardening.md). Those foundation changes do not import provider branches.

See [compatibility and ownership](integration/compatibility-and-ownership.md), [shared contract and migration notes](integration/shared-contract-changes.md), [unified local environment](integration/development-environment.md), [OAuth/security hardening](22-oauth-security-hardening.md), [cross-provider synthetic evidence](integration/cross-provider-synthetic-results.md), and the [proposed Brain update](integration/proposed-brain-update.md). These describe fixture preparation and review gates, not live research authorization.
