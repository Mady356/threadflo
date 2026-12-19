# Phase 4 shared infrastructure and Internal Control Room

This document records the work in the original Phase 4 draft. The [integration readiness report](engineering-integration-readiness.md) records the final authorization read bounds, Control Room budget and authoritative pilot Accounting behavior.

Phase 4 starts at draft [PR #67](https://github.com/Mady356/threadflo/pull/67) revision `40756015ddc98e7cd3b223fe9aaa0ee5fc44b84a`. The pilot reference at the start of this review was `d265cbbfb3efe9b21b9862539422238dcb1b06d8`. Phase 4 uses a separate branch and leaves release decisions with release engineering.

## Phase 3 closure

- PR #67 was still open and draft at the reviewed head. Repository health and all 35 Research acceptance suites passed. The separate pilot's Linux candidate and Windows build checks also passed. [Repository health](https://github.com/Mady356/threadflo/actions/runs/47460059629) · [Research acceptance](https://github.com/Mady356/threadflo/actions/runs/47460059769) · [Linux pilot](https://github.com/Mady356/threadflo/actions/runs/47456523455) · [Windows pilot](https://github.com/Mady356/threadflo/actions/runs/47456540925)
- An independent rerun on PR #67 passed Accounting and 68 Bridge service cases plus its SQL fixtures. Engineering context described 12 capabilities and zero repository contract defects. Phase 3's nine-workload, 1,440-operation benchmark remains synthetic query-shape evidence at its recorded revision. In particular, it does not measure hosted cold or concurrent worker-balance rendering. [Phase 3 report](engineering-technical-health-phase-3.md) · [Benchmark data](threadflo-performance-phase-3.json)
- PR #67's Accounting fence protected the replacement result from stale completions. Fault injection exposed a terminal result already committed when its attempt-history insert failed, and an expired financial lease could be claimed again. In a provider fixture, a lost response body or successful response without the remote ID also returned to the retry path. The reconciled Phase 4 draft uses the pilot's atomic attempt transaction and holds ambiguous financial work for review.
- PR #67's Bridge partial-claim change independently preserved whichever queue succeeded. Phase 4 extended this check in both queue directions and through a lost response and a subsequent poll. Two independent PostgreSQL 17 sessions hold overlapping claim transactions, claim different rows, and prove that claims and attempt counters stay fenced. An expired claim with no physical dispatch or an idempotent read can recover. Partial physical or uncertain financial work remains held.

## Shared authorization facts

`lib/server/operational/branch-facts.ts` serves two direct consumers. Sales calls it through `allowedEntities`; Production uses it in `productionAccess`. Two independently implemented branch-and-grant reads, four logical query definitions across the consumers, become one fact loader with a Supabase adapter and a local PostgreSQL adapter. Tenant filtering, provenance checks, pagination and 503 handling now have one owner. The two workspace modules together changed by 34 lines removed and 24 lines added. The shared loader adds validation code, so the improvement is fewer independent implementations of the same responsibility.

| Consumer | Downstream entry points | Retained policy |
|---|---|---|
| Sales | Sales commerce and custody routes, Sales references and inventory snapshots, Purchase invoice worklist and Capture profiles | Existing Sales wide-read roles, explicit per-branch grants, write and credit restrictions. Wide-read requests still skip unnecessary grant reads. |
| Production | Production jobs, worker ledger, order and transfer routes, media, Bridge documents and shared issue/receipt slips, workspace reads and Intelligence actions scoped through Production | Existing Production role lists, branch selection and explicit denials, and separate execution, payment and worker-ledger decisions. |

Existing Operational Actor resolution still establishes the current business and actor before the loader is used. Each adapter filters branches by business and grants by actor and joined business. The loader validates returned scope and permissions. The Supabase adapter pages by ordered IDs and verifies exact remaining counts; incomplete or inconsistent data fails closed. Local SQL binds actor and business parameters. Concurrent updates that preserve counts can still span multiple database snapshots. Accounting, operational mutations, Intelligence's separate adapter, and internal operator authorization retain their own existing policies.

The legacy Sales home fallback with no selected branch now resolves the first authorized UUID in stable order. An explicit branch selection follows the existing decision.

The SDK transport fixture and disposable PostgreSQL 17 test cover owner, administrator, manager and staff, missing grants, explicit denial and conflicting grant rows, cross-business data, exercises using the same actor in two active workspaces, privileged Sales grant-read bypass, and fact-fetch failure. The SDK fixture also covers clipped, duplicate, empty and changing-count pages. Existing authentication persistence, Production contracts and legacy Sales fixtures supplement connected Production and Sales coverage on the canonical migration chain. A separately approved connected workspace-switch browser run and production-like PostgREST cost measurement remain useful follow-up evidence.

## Shared recovery conformance

`scripts/recovery-conformance.ts` gives fixtures shared dispositions and asserts zero duplicate effects. Its callers derive dispositions from their own durable records and counters. Native posting, external provider acknowledgements and physical device effects keep their existing authorities.

| Scenario | Verified witness |
|---|---|
| Retryable failure or temporary provider unavailability | Accounting keeps an eligible retry behind its retry time, Bridge honors its backoff and a Tally outage holds reads while printing remains independently available, and the invoice worker resumes after its extraction checkpoint. |
| Expired, replaced or duplicate claims | Accounting records the winning attempt once and rejects stale, foreign and repeated completions. Financial lease expiry goes to review, while master-data claims retain their recovery path. Bridge fences the old attempt number. Invoice workers share one claim and reject late completion. |
| Lost acknowledgement and partial execution | Accounting commits the winning event and its attempt history together. Ambiguous provider responses enter review. Bridge recovers the successful side of a partial delivery and reclaims safe work once after acknowledgement loss. Invoice mapping failure reuses the persisted extraction without a second extraction or duplicate lines. |
| Ambiguous external outcome, reconciliation and review | Accounting holds uncertain financial creates. Its stable-reference read-back fixture links a preexisting document with zero new creates. Bridge holds interrupted printing and an uncertain ERP write, then permits a scoped reconciliation read without another financial write. Invoice review is a distinct workflow step before native posting. |

### Accounting pilot reconciliation

Both pilot checks passed at `bdc7d5e9f42d9524a4f9b33b3851429904f6b70c`. The draft adopts that revision's byte-identical `20261205014020` migration, manifest and rehearsal checks. The migration uses the existing service role to commit terminal status and attempt history in one transaction. The isolated SQL test rejects history insertion and verifies both changes roll back. The same fenced claim can then persist both together. Stale financial recovery records its review hold and attempt history atomically. [Pilot candidate checks](https://github.com/Mady356/threadflo/actions/runs/47464501007) · [Pilot Research acceptance](https://github.com/Mady356/threadflo/actions/runs/47464525324)

Zoho fixtures reject local link inserts after a confirmed invoice, bill, credit note or purchase return, and retain the known remote ID on the Accounting event and attempt history. A returned connector outcome may retry the identical fenced database call once after a database error. An already committed call fences the repeat. If both calls fail before committing, the event stays processing until expiry moves it to review. That last case retains the original reconciliation scope and may lack a durable remote ID. These fixtures observed one provider POST each and zero automatic requeues of the financial effect.

The connected Production and Sales fixtures and the invoice worker ran after applying the complete operational migration chain in disposable PostgreSQL 17. Their fixtures exercised branch and financial restrictions, overlapping custody and last-piece stock updates, connected payments and returns, independent workers, checkpoint reuse and revision checks. The Accounting repository's SDK/SQL fault and overlap fixture used isolated embedded PostgreSQL, and provider responses were intercepted. The Bridge overlapping-claim fixture used two actual PostgreSQL 17 sessions and migration 053; its 69 service cases also use isolated fixtures.

## Internal Control Room service

`GET /api/internal/living-map/control-room` accepts one optional `days` parameter through the existing Living Map window parser. Authorization occurs before source access. Unauthorized callers receive the existing 404; unsupported, repeated and tenant query parameters return 400 for an authorized operator. Responses are uncached. The service is global operator-only, read-only, and built on the existing tables, Living Map metrics and `EngineeringHealthSnapshot`.

| Field group | Evidence source and scope | Revision, time and coverage |
|---|---|---|
| Repository capabilities and findings | Bundled engineering registry, findings and graph | Deployed build revision if provided, graph version and existing finding IDs. Missing build revision is explicitly insufficient. |
| Repository verification, changes and release | Registry verification and recorded CI provenance | Each witness retains its revision, method and scope. Exact release alignment is distinguished from historical evidence. Watched paths can only be compared in a checkout, so changes and unprovable freshness stay unavailable in the API. |
| Repository performance, investigations and approvals | Bundled Phase 3 benchmark, diagnostic task contracts and open acceptance rows | Benchmark artifact revision and local-synthetic scope, investigation revisions and review states, and outstanding approvals scoped to the bundle revision. |
| Active incidents and recent failure signals | Exact active-state count from `support_issues` and capped preview from `ops_issue_signals`, global aggregate | Incident observation time, signal search window and per-signal timestamp. The 20-item preview advertises insufficient coverage when clipped or mismatched. |
| Workers | Most recent observed `product_worker_heartbeats` timestamp, global aggregate | Last seen and age, with the existing 90-second staleness threshold. Missing evidence is insufficient. Queue and execution health remain unavailable. |
| Integrations | Count of `system.integration_failed` in `ops_events`, global aggregate | Count and bounded window. Provider connectivity and health remain unavailable. |
| Workflow rates | Existing global Living Map metric readers and their bounded source coverage | Rates carry their own window, source counts, limits and coverage. Withheld rates have no value. |

Failed queries and absent sources return specific unavailable reasons. The runtime response contains aggregate counts, known workflow labels and sanitized classifications and issue fingerprints. It excludes tenant and worker identifiers, support records, raw event/provider payloads, invoice content, and secrets.

## First Control Room screen proposal

Start with one operator-only screen and a dedicated evidence drawer. Render the build revision and runtime window at the top with source-specific freshness. The first section, **Needs attention**, shows confirmed failures and active incidents alongside separately labeled stale or insufficient evidence. A selectable capability list below shows unresolved findings, affected subsystem, owner, latest available witness and pending review. Use severity and recency for sorting. Selecting a row opens the evidence drawer with sources, observed window, exact verification revision, affected invariants and related diagnostic tasks. If change evidence is unavailable in the service, offer the repository comparison link or command with its required base revision. Keep approvals as a list of owner, decision and required evidence. Start diagnostics through the existing human-approved task contracts. The first screen has no write or release controls. Frontend implementation awaits founder approval.

## Investigation ENG-004

- **Question** — Can incomplete or mis-scoped branch facts authorize a Sales or Production request?
- **Hypothesis** — Filtering at query time and checking returned scope closes that path while preserving independent Sales and Production policies. Supported by the SDK and PostgreSQL fixture matrix, including cross-business rows, a wrong grantee, a failed grant query and incomplete later pages.
- **Next verification** — Run `npm run test:branch-facts` and the connected operational fixtures. Repeat against a representative isolated PostgREST installation and an authenticated workspace-switch browser fixture if separately approved.
- **Review state** — Pending human review for tenant-scope and performance evidence beyond the isolated adapter tests.

## Investigation ENG-005

- **Question** — Can lease loss, an ambiguous response or an attempt-history failure create a duplicate effect or make the outcome irreconcilable?
- **Hypothesis** — A fenced terminal record, checkpoints and a hold on uncertain effects preserve recovery across the three subsystem boundaries. Supported by a rejected SQL history insert, intercepted Zoho write responses, overlapping Bridge transactions and lost-response recovery, and invoice checkpoint reuse. Automatic replay after financial lease expiry remains unsafe.
- **Next verification** — Run `npm run test:accounting`, `npm run test:zoho`, `npm run test:bridge`, `npm run test:bridge:claim-postgres` and `npm run test:integration:operational`. Confirm managed migration ordering and review provider reconciliation before rollout.
- **Review state** — Pending human review. A signed Windows installer, physical print and authorized Tally or Zoho proof are separate acceptance work.

## Investigation ENG-006

- **Question** — Can a limited observation or unrelated historic pass appear as current operator health?
- **Hypotheses** — Explicit coverage withholds false zero rates. Supported by clipped, empty and sufficient-success fixtures. A recent heartbeat or absence of failure events establishes provider or execution health. Rejected because each source measures only its stated observation.
- **Next verification** — Run `npm run test:control-room` and `npm run test:living-map-metric-reads`. Review source latency, signal privacy and access in an approved non-production operator environment before shipping a UI.
- **Review state** — Pending human review. The service fixtures do not attest hosted behavior or monitoring coverage.

## Release boundary

These are branch-local and CI fixture results. Managed staging, backup/restore and writer-pause approval, Windows signing and physical acceptance, and outstanding Zoho credential revocation remain release or operator work. Candidate evidence, release authorization and production readiness are tracked independently.
