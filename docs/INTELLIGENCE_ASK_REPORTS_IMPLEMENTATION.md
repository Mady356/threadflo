# Intelligence — Ask + Reports handoff

Implementation began on `codex/intelligence-ask-reports`, 1 October 2026. Concurrent work subsequently switched the shared checkout to `codex/screen-specific-data-performance`; the Intelligence changes remain uncommitted in that shared worktree. No branch switch was forced back over the concurrent work. Source: the user's 10-page **Threadflo Intelligence.pdf** and implementation brief. This replaces the primary For you / Ask / Reports navigation with **Ask + Reports**. No commit, push, deployment, paid model call or remote database write was performed for this task.

## Design/action completion matrix

| PDF | Interface/action | Real implementation | Verification / boundary |
| --- | --- | --- | --- |
| 1 | Two-view concept | Shared Intelligence workspace; no concept/dashboard route | Browser checks primary Ask and Reports navigation |
| 2 | Immediate question, chips, composer, context | `IntelligenceWorkspace.tsx`, workspace API, persisted threads/runs, existing-record attachment | Browser verifies chips preserve unsent text, question-first send and failed attachment recovery; Plus supports authorised purchases, not arbitrary uploads |
| 3 | Inline ambiguous purchases | Authorised purchase lookup, stable purchase IDs, same-thread attachment | Local API/database and browser candidate selection |
| 4 | This will record, evidence, Apply/Edit/Discard | Existing voucher calculations; persisted proposal; exact-payload transactional command and independent audit | Local concurrent/idempotent application, stale/expired guards, editing, lost-response recovery; retained invoice links reused, hosted document opening not verified |
| 5 | Numerical answer, comparison, Save/Open report | Shared validated report definition and server calculation; persisted dated snapshot | Real fictional rows produce ₹384,200 / ₹461,900, 128 distinct invoices; browser saves directly from chat |
| 6 | Saved chat drawer and management | Private, searchable, paginated history; rename/pin/archive/delete; current branch identity | Reopen/search/private scope and audit retention tests; existing Home branch selector reused. Current single-business auth does not support an invented cross-business membership picker |
| 7 | Saved/Common report library | Six report families; private saved definitions; name, update, copy and delete | Browser library/save; local family execution tests |
| 8 | Results first, Chart/Table, How counted, records, Ask | `Reports.tsx`, frozen source pagination, shared snapshots and report context | Browser chart/table parity without a query, Ask context; SQL tests totals and source reconciliation |
| 9 | Settings sheet | Pending validated definition; Cancel leaves active result unchanged; Show results executes; rolling/fixed dates | Browser edits fixed dates/settings; local timezone and date-boundary tests |
| 10 | Permission, missing capability, proposal lifecycle | Domain scope rechecked; failed source is not zero; explicit unsupported operations; eligible approver sharing | Local owner/clerk, revoked/foreign scope, expiry/archive, read-only polling, provider failure and replay tests |

Supporting functions include stable message identities, retry/check-response, immutable historical answers, legacy report-definition handling, approval-only sharing without private chat exposure, and independent business audit survival after chat deletion. The desktop view deliberately retains the existing phone-width shell requested previously; its history drawer is collapsible rather than a new dashboard.

## Calculation and security decisions

- Ask and Reports share `lib/intelligence/reports.ts` and `lib/server/intelligence-reports.ts`. Saved views store validated definitions, not screenshots or arbitrary SQL. Result snapshots separately retain resolved dates, as-of time, counting rules, sources and scope.
- The version is `recorded-v2`. Historical saved definitions receive explicit compatibility handling; previous answers are not silently recomputed.
- Report source retrieval uses one stable SQL statement snapshot per family. More than 20,000 source rows is an explicit error, never a plausible-looking partial total. Evidence pages are bounded separately from aggregates.
- Sales measures are **invoice totals including tax**, not cash, profit or net returns. Original issued values include confirmed/returned invoices and exclude cancelled invoices. Category/type grouping uses reconciled settled lines; missing or overlapping reviewed Types get explicit unclassified/unallocated buckets.
- Stock shows current physical quantities by unit, not an invented available-to-promise figure. Jobs show recorded open work. Customer receivables use recorded sales balances. Supplier payable allocation, supplier quality/timeliness scoring and causal analytics are not available from validated existing rules.
- Report intelligence remains an isolated reserved slot: **Report intelligence · not defined yet**. No model call or invented finding populates it. *(v4: now filled by deterministic snapshot findings — see `INTELLIGENCE_V4.md`.)*
- Current-state families do not pretend to support historical stock/job snapshots. Company reporting timezone is used; missing timezone is visibly documented as UTC fallback.
- Models select bounded typed intents. No SQL, shell, unrestricted admin tool or mutation authority is exposed. Production never silently falls back to the deterministic test planner.
- A prepared delivery correction changes nothing. Commit checks current actor/branch permissions, exact expected document/rules, thread lifecycle, proposal state and expiry, then applies the existing calculation transactionally with one audit. It does not receive/post stock, collect payment or modify the supplier master.
- Unknown commit outcomes retain the same proposal identity and expose Check status/retry, not a replacement mutation. Applied proposals reopen as outcomes without Apply controls.
- The existing safe correction is for received, unposted purchases. A posted-amendment path is not implemented or claimed; the PDF's posted-manager example cannot be truthfully signed off through that missing operation. Owner/clerk approval was verified against the supported unposted correction.

## Main changed files

- UI: `components/threadflo/intelligence/{IntelligenceWorkspace.tsx,Reports.tsx,client.ts,intelligence.css}`.
- API/domain: `app/api/intelligence/workspace/route.ts`, `lib/intelligence/reports.ts`, `lib/server/{intelligence-workspace.ts,intelligence-reports.ts,vision-provider.ts}`. Existing OCR provider functions are preserved; the provider addition is the bounded Intelligence planner.
- Local verification adapter: `lib/server/{intelligence-database.ts,intelligence-local-snapshot.ts,intelligence-test-planner.ts}` and a guarded local snapshot hook in `app/api/operational/query/route.ts`.
- Migration: `supabase/migrations/035_intelligence_ask_reports.sql`.
- Tests: `scripts/intelligence-connected-tests.ts`, `e2e/intelligence-connected.spec.ts`; existing Intelligence tests retained. `lib/intelligence/workspace.ts` and its existing workspace test received formatting only.

Concurrent Sales, Production, workspace-bootstrap and performance changes, including migration `036_screen_specific_performance.sql`, belong to other work and were preserved. They are not part of this Intelligence handoff.

## Local verification

Used a newly created, isolated PostgreSQL database `threadflo_intelligence_20261001` on loopback port 55439. No existing database was reset. The local adapter rejects non-loopback hosts, other database names and production mode. The fixture actor requires a test header token. Local runtime Supabase credentials were explicitly blank.

Passed:

- Migration 035 applied repeatedly against representative operational schema (including 029 and 034), not a mock table stub.
- `scripts/intelligence-connected-tests.ts`: real PostgreSQL persistence and transactions. Covers both PDF numerical datasets, 1,051-row pagination regression, mixed categories, missing/overlapping Types, timezone boundaries, frozen snapshots, all six report families, explicit source errors, private scope, approval concurrency/replay/stale/expiry, archive/delete audit retention, read-only polling, provider-unavailable persistence, clerk/owner approval and tax-sensitive delivery calculations.
- Existing `scripts/intelligence-workspace-tests.ts` and `scripts/intelligence-tests.ts`.
- `e2e/intelligence-connected.spec.ts`: Chromium against actual local API/database; 360px, 390px and 1440px layouts, question/candidate/proposal flow, edit, intentionally lost commit response and recovery, attachment failure without lost question, reopen, results/settings/save, numerical answer and contextual Ask. Only deliberate network faults and the explicitly labelled deterministic planner are mocked.
- TypeScript and scoped Intelligence ESLint checks. Final production build passed after the consistent report-source retrieval change, with existing unrelated warnings.

Whole-repository lint has unrelated existing errors in `design_handoff_purchase_invoice/support.js` (legacy ReactDOM.render and assignment to `module`), plus warnings. They were not suppressed. Chromium viewport tests are not physical iOS/Safari keyboard validation.

Useful repeat commands (local database and test server must already be prepared):

```sh
THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://127.0.0.1:55439/threadflo_intelligence_20261001 INTELLIGENCE_TEST_PROVIDER=deterministic node --import tsx scripts/intelligence-connected-tests.ts
node --import tsx scripts/intelligence-workspace-tests.ts
node --import tsx scripts/intelligence-tests.ts
THREADFLO_INTELLIGENCE_TEST_TOKEN=intelligence-local-test-only PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3126 PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers npx playwright test e2e/intelligence-connected.spec.ts --project=chromium
npx tsc --noEmit
NEXT_DIST_DIR=.next-intelligence-build npm run build
```

The test provider is not model-quality validation. The page-2 freight test uses retained synthetic OCR metadata, not a real source PDF extraction. Hosted RLS/PostgREST, signed asset access, second hosted session recovery and live model behaviour remain unverified.

## Screenshots / preview

Local test preview: `http://127.0.0.1:3126/` while its dedicated server is running. Test data is fictional. The inherited "Staging database" banner in screenshots does **not** mean staging was used; persistence was the isolated local database.

Screenshots are in `/private/tmp/`: `intelligence-welcome-390.png`, `intelligence-welcome-360.png`, `intelligence-welcome-1440.png`, `intelligence-candidates-390.png`, `intelligence-proposal-390.png`, `intelligence-applied-390.png`, `intelligence-history-390.png`, `intelligence-library-390.png`, `intelligence-report-390.png`, `intelligence-settings-390.png`, and `intelligence-numerical-answer-390.png`. These are generated local artifacts, not production screenshots or repository fixtures.

## Hosted approval still required

Read-only configuration inspection found project reference **zfxfdnwidxkwbznmnwoy**. It is not assumed staging and has not been approved or modified.

Before hosted validation, obtain explicit approval of a non-production project and these operations:

1. Inspect its migration history and prerequisites, then apply **035_intelligence_ask_reports.sql** only after compatibility is confirmed. Migration 036 is unrelated to this work.
2. Create an isolated fictional tenant/branch and owner/clerk test users; exercise private chat/report persistence, permission revocation, retained evidence access and one supported delivery proposal/approval with its audit. No real customer messages, stock movements, accounting posting or payments.
3. Separately approve paid-provider smoke tests using the repository's existing provider configuration and credentials. Reports themselves do not require the provider.

No production/live-provider sign-off is implied by the passing local tests.

## Continuation note

Keep Ask + Reports as the only primary views. Extend shared versioned report definitions rather than adding an independent chat calculator. Preserve exact save/copy/update semantics and dated snapshots. Any additional mutation must use a validated preview plus an explicit, current-authority, exact-payload transactional commit; old chat text is never permission. The next product-definition work is per-report intelligence and supplier metrics, not generic autogenerated recommendations. Hosted verification requires the target/operations approval above.
