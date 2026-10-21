# Complete-app implementation worklog

## Explicitly approved paper-slip provider path — 20 October 2026

User approved sending a selected slip photo/PDF to the existing OpenAI vision
provider only after tapping **Read slip**. This supersedes the earlier provider
approval blocker, not the prohibition on real development inference or deployment.

- Added authenticated, job/entity-scoped `/api/production/slip` GET/POST.
  GET only reads saved results; POST requires explicit consent. Existing private
  reference storage is reused, with MIME sniffing and a 10 MB limit.
- Migration **069** adds private cached results and atomic leases. Concurrent
  reads share one attempt; success is replayed without another provider call;
  failed reads require another explicit tap, with at most three attempts/source.
- Production instructions now offer Review paper slip → Read slip, warnings,
  original reference access, extracted lines and editable instruction copying.
  Worker and exact stock selection remain manual. Reading never issues stock,
  creates products or records receipts. Receipt suggestions require manual review
  in the existing Receive flow. This is not automatic inventory matching.
- Existing direct OpenAI provider retained as explicitly requested; no new SDK,
  provider, credentials or external integration introduced.

Verification: isolated PostgreSQL extraction tests passed (concurrency, replay,
scope, retry limit, malformed output, zero inventory/job/receipt effects); OpenAI
transport mocked. TypeScript and targeted ESLint passed. Chromium mobile 390px
consent→read→review→copy test passed with mocked extraction and real private local
upload; no page runtime errors. Screenshot inspected at
`/private/tmp/production-slip-390.png`. Used existing Playwright because the Browser
plugin is not available. Unrelated operational-query fixture returned 503 because
hosted credentials were deliberately blank; Production fixture APIs succeeded.
Full production build and live provider accuracy were not rerun for this change.

Migration applied only to the isolated fixture database. Hosted migration 069,
deployment, configured OpenAI credentials and production acceptance remain pending.
No hosted data changes, real inference, push or deploy performed. Remaining
complete-app gaps documented below are not claimed complete by this addition.

## Continuation authorization — 20 October 2026

User approved completing the remaining work under the proposed revised boundary:
migration files and isolated local database changes are now allowed. Hosted
Supabase changes, pushes, merges, deployment and real provider effects remain
forbidden. Earlier no-migration statements below describe the previous pass.

Sequence: manual Sales alterations → single Production receipt and pending-cost
finalization → Purchase valuation → wholesale and multimedia → extraction and
remaining masters/documents → browser and regression verification. No previous
partial acceptance is treated as proof of the newly implemented paths.

### Current implementation and evidence (supersedes prior-pass blockers below)

- **065:** manual alteration tasks, status history and collection; no automatic
  Production job on new checkout. Historical linked jobs remain readable and
  retain their completion checks. Missing migration fails closed.
- **066:** single-receipt transformation, consumed/returned/short material
  accounting, pending output quarantine, same-stock-row final cost allocation.
  Short material remains in custody for review, not silently written off.
  Explicit mixed-unit allocations must cover exactly the received outputs.
- **067:** Purchase receipt provenance and receive→post valuation correction on
  the original inventory rows, with audit and no modification of older stock.
  Legacy receipts lacking provenance require explicit cost review; no automatic
  backfill or repair has been performed.
- **068:** wholesale rates, manager-only audited price editor, channel repricing,
  Bank transfer payment mode. Missing wholesale prices require manager approval
  of the retail fallback. Existing staff credit permissions remain unchanged.
- Sales sharing now offers private alteration references separately, with item
  identifiers in filenames; excluded files are never fetched.

| Check | Current result |
|---|---|
| Connected Sales transaction suite | Passed: manual alteration→ready→collection; zero automatic jobs; legacy jobs; returns/exchanges/concurrency/authorization |
| Wholesale journey | Passed: quantity × wholesale rate→Bank transfer deposit→later payment→collection |
| Production transaction suite | Passed: transformation, pending stock, finalization/replay, invalid allocation rejection, historical partial receipts, holds/rework and access checks |
| Purchase valuation test | Passed: receive at 100→post at 120, exact same stock row, older cost 77 unchanged, one audit on retry |
| Wholesale pricing test | Passed: retail unchanged, revision conflict, replay, cross-branch rejection, invalid amount, migration replay |
| Reference-share test | Passed with mocked fetch: selected private PDF, item-labelled filename, no external URL fetch, access failure surfaced |
| Chromium Sales browser journey | Passed at 360/390/1440 widths: checkout, lost-response recovery, reload, PDF, mocked sharing/cancellation, returns |
| TypeScript | Passed with `--noEmit --incremental false` |
| Targeted ESLint | Passed with no warnings after correcting callback dependencies |
| Production build | Passed, all 244 static pages generated; existing repository lint and Supabase Edge-runtime warnings remain |

Browser screenshots for this continuation are in `/private/tmp/sales-*.png`;
`sales-checkout-390.png` was visually inspected. One initial browser run failed
after a development hot reload; the unchanged-code rerun passed in 44.6 seconds.
The Sales return test previously selected the first unordered database row; it
now selects the intended product identity and retains the exact amount assertion.

### Still unfinished / approval needed

This is **not the completed app**. Multi-photo/video/voice alteration lifecycle,
provisional received-product creation/editing, paper-slip review/extraction,
full document numbering/legal snapshots, remaining masters/settings and all-46-
wireframe validation are not complete. New Production jobs created by the UI use
single-receipt mode; legacy API callers can still create the historical mode.
Purchase legacy cost-review recovery needs a dedicated reviewed workflow.

Auto-review rejected the proposed paper-slip provider route because explicit
permission to send a selected slip to OpenAI was missing. No rejected code was
applied and no slip was sent. An approval question was sent to the user; no answer
has been received. Development provider calls would remain mocked.

Hosted Supabase has not been changed. These migration files have been exercised
only in explicitly isolated loopback databases. They need staging review and
deployment authorization before any live feature is claimed available.

Continuation local commits: `2256c9d` (manual alterations, wholesale checkout,
pricing and reference sharing), `ff5283a` (Production and Purchase receipt
valuation). Preview server was stopped after verification; use the local fixture
startup command below to reopen it. The React review skill guided the callback
dependency correction; no new UI framework or unrelated rewrite was introduced.

## Scope and baseline

- Starting commit: `5dc6c05f32b10ccb00147617b7e0d23b02f4c3bc` (fetched default branch `main`).
- Branch: `codex/threadflo-complete-app`; isolated managed worktree. Original checkout preserved.
- No push, deployment, hosted mutation, migrations, provider messages or merchant fixtures authorized.
- Explicit user brief overrides handoff requests for migrations 065 onward. SQL-dependent tickets are blockers, not permission to alter SQL.
- Reference: supplied `threadflo-codex-handoff.zip` with SPEC, TASKS and 46 linked HTML wireframes. Existing Purchase visual language takes precedence over new concept generation.

## Working plan

1. Map existing routes, contracts, transaction boundaries and safe test adapters against T1–T17.
2. Implement schema-independent safety/correctness fixes first: communications opt-out, inventory routing, required checkout identity, safe search, line isolation.
3. Connect supported UI, documents and sharing; preserve historical records and expose unsupported dependencies honestly.
4. Run isolated business tests, browser journeys, responsive/reference checks, lint/typecheck/build. Iterate on defects.
5. Review diffs, create coherent local commits, and prepare acceptance evidence and blockers.

## Workflow map (initial source inspection; not runtime proof)

| Workflow | Entry / persistence | Effects / recovery | Open dependency |
|---|---|---|---|
| Purchase | purchase-entry → share-post RPC | Receipt, products, stock and accounting atomically; stable draft identity | SQL post cost and pending-rate availability changes forbidden |
| Sales | catalogue → visit draft → customer/payment → confirm RPC | Take-now sold; future handover reserved; event-id replay and status lookup | SQL creates Production job for service lines; must not bypass transaction or erase details |
| Collections/payments | confirmed visit → handover/payment | Existing receipt and line records; operation id replay | Preserve historical job readiness |
| Production | draft → issue → receive/reconcile | Exact inventory custody, transformation outputs, payments; revision checked | New single-receipt/pending-rate finalization requires review of existing transaction support |
| Masters | directories and inline customer/worker | Shared records; historical links retained | No new columns or invented settings storage |
| Sharing | prepare → explicit user handoff/download | Private authorization; no claim of delivery | Purchase and Sales adapters need inspection |

## Evidence and decisions

- Browser plugin unavailable; use repository Playwright for local browser verification.
- No environment secrets copied into isolated worktree. Tests must use explicit loopback fixtures/adapters.
- Handoff reports are leads only; no hosted schema compatibility assumed.

## Implemented in this branch

- Checkout requires customer identity, valid Indian mobile and occasion on client and server; browsing and draft carts stay customer-free. Customer search quotes PostgREST grammar, escapes LIKE wildcards and ignores stale responses.
- Checkout is a two-step sheet with occasion chips and an explicit total. Existing price/credit permissions are preserved. Returning to an exchange with replacement lines opens its bill instead of hiding it behind the catalogue.
- Sales scanning can stay open, counts accepted scans, suppresses repeated frames of the same visible label and stops late camera streams after closure. Failed exact lookup does not navigate away. Unique pieces and alteration-bearing lines are not accidentally merged.
- New alteration confirmations fail clearly before financial/stock effects, because the unchanged backend would create an automatic Production job. Draft details and historical linked jobs remain accessible. **This is a safety restriction, not completion of the requested alteration workflow.**
- Worker creation requires name, phone digits and work type on client and server. Existing manager permission is unchanged.
- Restored the actual Purchase inventory route instead of redirecting it to a different master.
- Automatic Production messaging defaults off at projection, sweep, enablement and delivery precheck. Previously queued automation/acknowledgment is also suppressed. Manual sharing remains separate. Explicit deployment opt-in is `COMMS_AUTOMATIONS_ALLOWED=true`; no environment settings were changed.
- Sharing supports multiple selected content groups, selected photos, aggregate size limits, duplicate-tap protection and truthful handoff/cancellation wording. Text-only WhatsApp and download fallbacks do not claim to attach files or deliver them.
- Connected Sales now has a server PDF and share adapter using saved line/financial values. The print screen uses the same PDF instead of a separate HTML approximation. Document generation is read-only. Exports check business and branch permissions. Purchase photo selection retains original item indexing.
- Fixed a visible PDF font defect: fontkit subsetting of the variable Inter font dropped letters in viewers even though text extraction passed. Both document generators now embed that font in full. Added word-aware wrapping and item-block page reservation.

## Acceptance evidence

All database tests below use fictional records in the private loopback cluster on port **55479**, never a hosted project. Existing repository SQL was applied **only to local test databases**; no SQL/configuration files were created or changed.

| Journey / check | Result | Evidence / scope |
|---|---|---|
| Retail browse → cart → customer/occasion → payment → confirm → reopen | Passed locally | `e2e/sales-connected.spec.ts`, Chromium at 390×844, plus home at 360 and 1440 widths |
| Lost confirmation response → check saved result | Passed locally | Browser aborts response after successful commit; reopen finds confirmed record |
| PDF and selected invoice/link preparation + handoff | Passed locally | Same connected browser test; PDF signature/content-type, chooser selection, one PDF and record link handed to a fake native recorder; cancellation keeps chooser open; no provider send |
| Later payment, partial handover, returns/exchanges, stock race | Passed locally | `scripts/sales-connected-tests.ts`; replay, stockout rollback, held return, equal/cheaper exchange, concurrent last piece |
| Exchange back/reopen | Passed locally | Browser retains replacement bill and return quantity |
| Customer/occasion validation; incomplete drafts | Passed locally | `scripts/complete-app-tests.ts`; server-connected Sales suite |
| New alteration checkout without automatic job | Blocked, safely rejected | SQL034 creates jobs; test verifies no job from rejected app command. Historical linked-job fixture tested separately |
| Existing Production issue/receipt/transformation | Passed locally, legacy workflow only | `scripts/production-workspace-tests.ts`: quantities, custody, reconciliation, holds, rework, payments, races/replays |
| Worker create/deduplicate/invalid required fields | Passed locally | Production suite; no blank work type or punctuation-only phone |
| Paper-slip extraction → exact reviewed job | Not implemented | New extraction schema, matching/review UI and source association remain application work |
| Single-receipt + pending-rate finalization | Blocked / incomplete | No atomic new-mode finalization contract; see dependencies below |
| Purchase regression | Partial pass | source-parity, local selected-original sharing, voucher GST tests; full capture→post hosted journey not run |
| Export security | Passed locally | `scripts/share-tests.ts`: six groups, includes missing/wrong session, cross-business, branch grant/revocation, role and origin denial |
| Automatic messaging default-off | Passed locally | `complete-app-tests.ts` proves no DB calls/enqueue when disabled |
| Existing provider machinery | Passed with fake provider only | `scripts/communications-tests.ts`, 12 groups; timeout, uncertain outcome, callbacks, retry, opt-out, tenant scoping |
| Long invoice | Passed synthetic layout test | 60 long descriptions, 13 pages, rupee glyphs, saved totals, repeated reference, bounds. Rendered first and last pages visually inspected |
| Typecheck | Passed | `npx tsc --noEmit` |
| Production build | Passed with existing warnings | `NEXT_DIST_DIR=.next-complete-build npm run build`, 244 static pages; Supabase Edge-runtime and existing hook/image warnings |
| Changed-file lint | No errors | Existing `<img>` warning in ShareSheet; own customer hook cleanup warning corrected |
| Repository-wide lint | Pre-existing failure | Two errors in unchanged `design_handoff_purchase_invoice/support.js` (deprecated ReactDOM.render and module assignment), plus existing warnings; not suppressed |
| Physical iPhone / native WhatsApp / real printer | Not tested | Browser viewport and mocked handoff are not device validation |
| Hosted schema compatibility | Not tested | Local SQL availability does not establish remote deployment state |

### Regression commands

From this worktree (not the original dirty checkout):

```sh
node --import tsx scripts/complete-app-tests.ts
node --import tsx scripts/local-purchase-share-tests.ts
node --import tsx scripts/purchase-source-tests.ts
node --import tsx scripts/voucher-calculation-tests.ts
node --import tsx scripts/complete-app-document-tests.ts
THREADFLO_LOCAL_PG_PORT=55479 npm run test:share
THREADFLO_LOCAL_PG_PORT=55479 npm run test:communications
THREADFLO_PRODUCTION_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55479/threadflo_production_isolated_complete_20261020 npm run test:production
THREADFLO_SALES_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55479/threadflo_sales_20261001 npm run test:sales:connected
```

These suites create/mutate fictional local records. Do not substitute a merchant URL. The general share browser script has been updated for checkbox selection but its Production/Purchase/product browser modes were **not rerun**; the connected Sales browser exercises the changed chooser.

## Safe review preview

Worktree: `/Users/maadhavangupta/.codex/worktrees/threadflo-complete-app/threadflo`.
This worktree has its own dependencies and no copied hosted credentials. Do not add hosted `.env` files to this fixture preview.

The private database is already populated. If its process stopped, restart only this worktree's cluster:

```sh
THREADFLO_LOCAL_PG_PORT=55479 node --input-type=module -e 'import {ensureCluster} from "./scripts/comms-local-db.mjs"; await ensureCluster()'
```

Start the local server in one terminal (explicit hostname is required by same-origin checks):

```sh
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' SUPABASE_SERVICE_ROLE_KEY='' NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase SATVASEEKR_APP_ENV=development NEXT_PUBLIC_SATVASEEKR_APP_ENV=development THREADFLO_BRIDGE_HOSTS=print.localhost NEXT_DIST_DIR=.next-test THREADFLO_SALES_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55479/threadflo_sales_20261001 THREADFLO_SALES_TEST_TOKEN=complete-app-fixture-only npx next dev -H 127.0.0.1 -p 3029
```

In another terminal, open the authenticated fictional browser:

```sh
PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers THREADFLO_SALES_TEST_TOKEN=complete-app-fixture-only node scripts/complete-app-preview.mjs
```

The token is a **local test value, not a production credential**. The helper blocks other origins and opens `/sales`. Useful routes: `/sales/record-sale`, `/sales/sales-returns`; choose an existing sale for print/share. Fixture customer is “Meena fixture”, mobile `9999999000`. Item codes include `ST-019`, `BS-114`, `KS-208`. Repeated fixture runs create multiple stock records; use the catalogue to choose an exact item if a scan is ambiguous.

The preview is a Sales fixture, **not** a seeded whole-business sandbox: photo-analysis services and some other modules are unavailable. Expected `/api/capture/profiles` 503 responses in this environment do not establish a production outage. Ordinary browser navigation without fixture headers is not authenticated; use the helper. Closing it ends the test browser session. Stop Next with Ctrl-C. Stop only the private cluster with `THREADFLO_LOCAL_PG_PORT=55479 node --input-type=module -e 'import {stopCluster} from "./scripts/comms-local-db.mjs"; stopCluster()'`.

Browser regression with the server running:

```sh
PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3029 PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers THREADFLO_SALES_TEST_TOKEN=complete-app-fixture-only npx playwright test e2e/sales-connected.spec.ts --project=chromium
```

`.playwright-browsers` is a local symlink to the existing browser installation and is intentionally untracked. On another machine install Playwright's Chromium first. Next generates local type paths in `next-env.d.ts`/`tsconfig.json`; those generated diffs are not part of the implementation.

### Visual evidence

Preserved locally in `.threadflo-local/review-evidence/` (ignored, fictional data only):

- `sales-home-390.png`, `sales-home-1440.png`
- `sales-checkout-390.png`, `sales-payment-390.png`
- `sales-share-390.png`, `sales-exchange-390.png`
- `sale-60-lines.pdf`, `sale-first.png`, `sale-last.png`

The checkout shares Purchase typography/sheets and supplied occasion choices. It is **not a pixel-identical implementation of all 46 wireframes**. PDF is a readable saved-value export, not a claim of tax-document compliance.

## Remaining dependencies and work

### No-Supabase-change boundary

1. **Manual alterations:** `sales_visit_command` in SQL034 confirm inserts `production_jobs` and events for service lines and handover depends on job completion. A versioned transactional change is needed to keep alterations without creating jobs, plus a readiness/amendment contract. No client removal of service fields or non-atomic compensating delete was attempted.
2. **Purchase received→posted cost:** SQL026 post changes line rate without synchronizing the original stock cost. Handoff T2 proposes a transactional correction and audit. Route repair does not solve this financial defect.
3. **Single receipt / pending products / finalization / costing:** SQL033 persists Production effects while `lib/production/workspace.ts` exposes separate receive/reconcile operations. The requested receipt mode, provisional products, availability exclusion, cost allocation and idempotent same-row finalization need a reviewed atomic contract. Existing partial receipts are retained; their tests do not prove the new single-receipt workflow.
4. **Wholesale rates / bank transfer / credit policy:** no approved wholesale-rate column/settings contract; SQL034 payment-mode and credit permission checks cannot be overridden safely only in the UI. Existing manager price overrides and partial payments remain. No new staff-credit policy invented.
5. **Numbering and historical legal details:** SQL034 assigns `SAL-<UUID prefix>`; no locked per-branch/FY series. Export uses saved sale totals and line snapshots, but seller legal name/GSTIN comes from the current company master because the required historical snapshot is absent. Complete statutory invoice fields, charges/tax breakdown and numbering remain unfinished.
6. **Attachment lifecycle and master/settings extensions:** current Sales media accepts image/PDF up to 10MB and a single line reference. Video/voice derivatives, multi-attachment ownership/lifecycle, archival constraints, structured settings and location maintenance need designed persistence/API support. Do not repurpose unrelated metadata to pretend these contracts exist.

### Application work still unfinished (not all database-blocked)

- Paper-slip Production capture/extraction, uncertain-line matching and review screens.
- iOS barcode decoder fallback, keyboard-wedge catalogue scanning and the requested rapid-scan browser coverage. Manual code entry remains the fallback.
- Full wholesale checkout design, split-alteration-line controls, multi-media capture UI and structured measurements.
- Job Receipt share adapter, separate reference/voice/video groups, alteration slip and payment-receipt documents.
- Complete branch-scoped global search; master archive/restore/settings/location screens; comprehensive onboarding/import/export and Intelligence navigation verification.
- Catalogue “price not set” distinction and finalized availability must be addressed with authoritative source state, not by treating a missing rate as a valid zero.
- All-module responsive, short-screen keyboard, focus, accessibility and wireframe parity audit is incomplete.

### External setup / real-device verification

- No WhatsApp account/template/provider configuration, real send or delivery verified. Fake provider results are only application tests.
- No iPhone camera/share targets, physical barcode scanner, printer or merchant rollout tested.
- Hosted migrations, RLS/storage configuration, deployment environment, and real inference worker availability remain unverified.

### Product decisions

- Confirm whether existing manager-only worker creation and credit permissions should change; this branch preserves them.
- Resolve the intentional alteration checkout block before staging. Approving a UI alone cannot remove the backend's automatic-job behavior.
- Obtain accounting review of invoice requirements and finalized-cost allocation before live use.

## Release assessment

**Local review branch with tested improvements; not the completed app, not staging/live-ready.** Major requested workflows remain blocked or unimplemented as listed above. Nothing was pushed, merged, deployed or sent to a provider. Original checkout was preserved. No hosted Supabase change and no migration/config file change was made.

Local implementation commits: `44e8909` (default-off messaging and worker safety), `57131bd` (checkout, scanning, authorized documents/sharing and regressions). The next documentation commit records this handoff and the preview helper. The preview server was stopped after tests; the private cluster remains available for the documented restart/review commands.

Prioritized review: (1) inspect checkout and confirmed-sale sharing; (2) review the alteration restriction and database dependencies; (3) compare the invoice output and source requirements; (4) authorize the next persistence changes only after reviewing their transaction and migration plan; (5) run physical-device and hosted staging tests before any merchant rollout.
