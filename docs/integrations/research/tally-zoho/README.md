# Tally and Zoho Books research adapters (INT-RESEARCH-04)

Branch `codex/research-tally-zoho`, based on foundation commit `d5d44629` (PR #45). **Fixture-only.** No real merchant, device, Zoho organization or Tally company has been connected, and no credential was requested.

## Verdict

| Question | Answer |
|---|---|
| Ready for fixture use | **Yes**: the contract kit passes, the provider suite passes 14/14, and the foundation suite still passes 37/37 |
| Real provider compatibility | **Unverified**. Every "live verified" count is 0. Zoho facts are classified as documented-only where the documentation could not be confirmed. Tally behaviour reuses the Bridge builder that was accepted live in October 2026, but this research path has not run on a device. |
| Live merchant research | **Blocked**. It needs four things: (1) worker-only credential isolation (Agent 1), (2) a Bridge-owned production `BridgeReadChannel`, (3) a research-only Zoho OAuth client registration, and (4) separate merchant authorization. |

## Documents

| # | Document |
|---|---|
| 01 | [Sources, versions and verification status](01-sources.md) |
| 02 | [Endpoint and permission matrix](02-endpoints-permissions.md) |
| 03 | [Datasets, field dictionary and native identity relationships](03-datasets-identity.md) |
| 04 | [Tally host-side Bridge integration design](04-tally-bridge-design.md) |
| 05 | [History, incremental, reports and documents](05-history-reports-documents.md) |
| 06 | [Research experiments E01–E10 (synthetic results)](06-experiments.md) |
| 07 | [Account plans, permissions, onboarding and the live-research checklist](07-onboarding-live-checklist.md) |
| 08 | [Zoho Inventory discovery](08-zoho-inventory-discovery.md) |
| 09 | [Limitations, costs, open questions and shared-contract coordination](09-limitations-coordination.md) |
| 10 | [Acceptance evidence](10-acceptance.md) |
| 11 | [Production Tally Bridge audit, migration review and Brain proposal](11-bridge-transport-review.md) |
| 12 | [Windows test-device and Zoho sandbox runbooks](12-authorized-trial-runbooks.md) |
| 13 | [Production transport acceptance matrix](13-bridge-transport-acceptance.md) |

## What was built

| File | Purpose |
|---|---|
| `lib/research/adapters/tally.ts` | `tally.bridge`. A `local_connector` with 13 datasets and three read-only task kinds. It scans with before/after fingerprints, uses bounded MasterID windows that split when oversized, and reads parent-scoped bills and batches. |
| `lib/research/hosts/tally-bridge-client.ts` | Host-side `LocalConnectorClient`. It fences business, device and company GUID, builds requests only with the existing Bridge Export builder (`shopPlan`/`shopRequest`), parses with the existing bounded parser, and talks to Bridge only through a `BridgeReadChannel`. |
| `lib/research/adapters/zoho.ts` | `zoho.books.{in,com,eu,au,jp,ca,sa,ae}`: one registration per data centre, 20 datasets, READ scopes only, the organization pinned to the connection, and byte-exact documents. |
| `lib/research/experiments/tally-zoho.ts` | E01–E10 read-only analyses over the shared research store. |
| `lib/research/simulators/{tally,zoho}.ts` | Synthetic Tally company with Bridge device, and synthetic Zoho data centres and organizations. |
| `scripts/research/tally-zoho-tests.mts` | `npm run test:research:tally-zoho` |
| `scripts/research/tally-zoho-seed-dev.mts` | Local-only seeding of the research-dev database for the Explorer |

All data flows through the shared engine, versioning, profiling, comparison and Explorer. There is no separate store, queue or dashboard.

Two shared files changed, both minimally, and the foundation owner must approve them (see [09](09-limitations-coordination.md)):

- `lib/research/adapters/index.ts`: three registration lines;
- the A30 import allowlist in `scripts/research/research-tests.mts`: one narrow pattern.

## Brain update proposal (INT-RESEARCH-04)

> **INT-RESEARCH-04: Tally and Zoho Books research adapters implemented for fixtures.**
>
> Branch `codex/research-tally-zoho`, PR targeting the foundation branch.
>
> **Tally.** Reads go through a host-side Bridge research client. It accepts only three structured read tasks, reuses the accepted Bridge Export collection builder and parser, fences business, device and company GUID, and is idempotent per page position with pending/resume. It detects source changes through before/after count, MaxID and AlterID fingerprints, and splits oversized windows. It preserves native nested voucher allocations: inventory, batch, accounting, bill and cost-centre.
>
> **Zoho Books.** Research-only OAuth with READ scopes. Write and full-access grants are refused. One adapter per data centre, the organization pinned to the connection, exact endpoints and query names, list-summary versus GET-detail tiers, date-range reads, and byte-exact provider-generated PDFs versus original bill attachments.
>
> **Experiments E01–E10 on fixtures.**
> - Tally supports stock reconstruction (and finds the deliberate unrecorded adjustment), lot provenance through batches, bill-wise receivables, job-work order links and backdating detection.
> - Zoho Books cannot support stock reconstruction, lot provenance, job work or native-report reconciliation without Zoho Inventory or exported reports.
>
> **Verification status.** Live verified: 0. Zoho incremental filters, report APIs, `accept=pdf` and token-response scopes are unconfirmed.
>
> **Blockers.** Worker-only credentials, the production Bridge read channel, a research Zoho OAuth client, and merchant authorization.
>
> **Coordination items.** Account selection after OAuth, enumerated connection hosts, a "source changed" page signal, guard rule ordering, the rate-limit wait cap, and 16-digit ID over-masking.
