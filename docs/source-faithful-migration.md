# BRG-007 source-faithful migration

Branch: `codex/source-faithful-migration`. Base: `8a84da0cf467e9940937805f78420a1aab0f3da0` from main. This implementation does not use closed PR #20.

The [owner brief](https://docs.google.com/document/d/1Ac4df_gKVuB_nLcQtbIlLv1iwHM8i5XcG5MEvbXoGRI/edit) and Brain 03/04/08 are the authority. The Notion HQ link returned 404 during this implementation; no Notion acceptance or native-provider acceptance is claimed.

## Behavior and reused infrastructure

The existing 13-family, two-pass Tally shop reader, source staging, reviewed identity links, pinned connection scopes, agent queue, accounting mappings, cloud durable write store, Purchase receiving and exact-piece Sales/Production workflows are reused.

- **History:** separate immutable capture rows and observations, typed native IDs within a pinned company, native nested fields/references, original names and aliases, explicit coverage gaps and a change queue. Complete stable source snapshots are published independently of any operational cutover. A stable cancellation or financial conflict can enter history without approving the old operational baseline; an inconsistent/incomplete read cannot. Zoho reads native Books details, not list summaries, through durable, leased tasks and a complete second pass. Tally publication also resumes from staged checkpoints. No past invoice, receipt, stock movement, order or production job is reconstructed.
- **Opening:** owner-reviewed current stock, original bills, unapplied advances, commitments, custody/WIP and explicit discrepancies. An independent revision/hash-bound approval activates one cutover per native company and a single opening authority per branch. Native original amounts, posted Books bill identity and INR currency are checked; mirrored books cannot add a second opening. Existing stock must be reconciled; unknown acquisition costs remain null. Historical item linking requires an existing reviewed Item Master rather than creating a placeholder active garment.
- **Future:** original-bill customer/supplier payments, partial and split allocations, original-advance applications to genuinely exported new invoices, source-linked supported returns and amount credits, and final receipt of verified remaining opening custody. These are new events with their own identities. They do not manufacture a successful original invoice export or replay old money/stock.
- **Identity/pricing:** prepare codes without stock effects, print using the existing durable queue, attach labels, then atomically turn aggregate quantity into those exact pieces. Retry uses the same codes. Already identified garments retain their code through final receipt. The attached code is required for manual piece selection; a scan resolves the requested cart quantity. Receipt acquisition cost and optional selling price are independent. Selected-unsold and all-unsold price scopes preserve sold facts and original costs.
- **Repeat reads:** unchanged records are neutral; names retain aliases; cancellations, backdated additions, outside operational activity, changed bills/taxes and stock drift remain reviewable source facts. A verified full native write readback can identify an own-write echo. A prefix alone cannot. Read schedules are opt-in and never activate an opening or enable accounting writes. Archived history remains readable when disconnected; mutations still require the exact active source scope. Zoho company identity includes the API region, and frozen payment/advance requests cannot resume under a changed connection. Cloud scheduling selects only authorized active companies with eligible work.

`/more/settings/bridge/migration` provides the three review layers using the existing Bridge controls and palette. Party accounts show mapped original bills/advances separately from new native invoices. Native receipt/payment totals do not include invented historical receipts.

## Additive migrations and deployment order

Prerequisite: the current main schema through migration 104. Apply any missing earlier main migrations in staging first; do not skip them. Then apply these seven files in order to the isolated staging project and test this branch:

1. `20261130060401_source_faithful_handover.sql`
2. `20261130060402_verified_opening_position.sql`
3. `20261130060403_historical_financial_events.sql`
4. `20261130060404_opening_continuations.sql`
5. `20261130060405_opening_advance_applications.sql`
6. `20261130060406_historical_source_corrections.sql`
7. `20261130060407_migration_read_checks_and_receipt_prices.sql`

All new tables/RPCs are service-only with explicit owner, business and native-company checks. Capture evidence, active opening facts and event requests are immutable. The optional receipt-price addition patches the installed Purchase functions only when the expected migration anchors exist; an unexpected installed definition fails the transaction for inspection. Installation does not backfill, change codes/barcodes, approve an opening, enable scheduled reads, enable accounting or post to providers.

Deploy the app only after the migrations are installed and staging acceptance is reviewed. Existing Zoho connections need renewed consent for native Sales/Purchase Order read scopes. Configure the existing protected cloud worker scheduler for Zoho; Tally reads need the paired engine online. Actual company selection and owner-approved automation binding remain prerequisites for outbound work.

For rollback, disable new source schedules and accounting dispatch and retain all evidence. Do not delete approved opening stock/balances or reverse genuine provider transactions by rolling back application code. Reconcile any already-started operation before continuing.

## Automated acceptance evidence

Local result: 145 migration PostgreSQL assertions passed, the actual durable reader completed across multiple requests with zero provider POSTs, all three focused browser flows passed, and the production app compiled. Existing repository lint and Supabase Edge-runtime warnings remain visible in build output; validate deployed middleware/auth in staging.

All fixtures are synthetic. Provider HTTP simulations, real isolated PostgreSQL, and rendered UI checks are separate evidence classes. The PostgreSQL bootstrap uses local auth/storage scaffolding and a vector-domain substitute; it does not certify hosted Supabase.

| Matrix  | Automated evidence                                                                                                                                                                                                                                                                  | Remaining native/pilot verification                                                                                     |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| B01     | Original nested SO/custom job-work fields/types/links retained; accounting-only merchant has none. Existing complete Tally two-pass orchestration and actual resumable Zoho reader tested.                                                                                          | Real Tally SO/PO/job-work feature combinations and custom fields; real Books permissions/details.                       |
| B02     | Existing classified master link/replay, no placeholder SKU, no code rewrite, alias identity; existing naming/identity regressions.                                                                                                                                                  | The exact Aarohi 1042 three-variant merchant fixture and human classification review.                                   |
| B03     | Two actual five-piece receipt commits, ten unique permanent codes, per-receipt cost/price. Existing Purchase replay/label regressions.                                                                                                                                              | Physical print, attached-label reading and native accounting consequences.                                              |
| B04     | Prepared labels have zero stock effects; 20 becomes 17 + 3; concurrent further identification preserves total and distinct identities.                                                                                                                                              | Real attachment/scanner/printer handling.                                                                               |
| B05     | Actual Sales UI: quantity two resolves two attached codes, duplicate selection/scan is rejected, quantity stays two. Existing allocation/concurrent-sale SQL tests.                                                                                                                 | Hardware scanner behavior on customer machines.                                                                         |
| B06–B07 | ₹1,000/₹1,800 and ₹1,200/₹2,200 receipt cohorts; actual selected-piece price, scoped repricing, sold-price/cost/lineage preservation.                                                                                                                                               | Merchant pricing/tax setup and native-issued invoice readback.                                                          |
| B08–B09 | Two merchants preserve different genuine histories but independently approve present commitments/custody; final remaining 4 minus unchanged 1 records consumed 3, without reconsuming prior 6. Known piece identity retained.                                                       | Unusual legacy work states, custody/ownership and evidence at a supervised cutover.                                     |
| B10–B11 | Original ₹50,000 / prior ₹20,000 / opening ₹30,000; one new ₹10,000 event leaves ₹20,000 after exact verification. Split allocations, replay, reservation and concurrent overspend guards; no original export/receipt fabricated.                                                   | Actual Tally and Zoho original-bill write/readback, including full settlement.                                          |
| B12–B13 | Repeat capture/publication/master linking is neutral; aliases, typed company identity, immutable versions, leases and drift/head fencing tested.                                                                                                                                    | Large representative histories and real provider rate limits.                                                           |
| B14–B16 | Synthetic ₹2,000 external credit / ₹18,000 due and same-GUID party rename; source bill reconciliation preserves sign (credit never becomes debt), does not replay goods/money; source credits, amount-only credits, cancellation/backdate and original tax/line protection covered. | Exact external ₹2,000 credit / ₹18,000 due scenario, remapped original bills and merchant-specific credit/tax behavior. |
| B17     | Full Tally payload comparison; simulated lost Zoho payment/advance response recovers with one POST; durable begin fences, stale review rejection and real SQL concurrent reservations.                                                                                              | Real native lost-response/restart and Windows recovery acceptance.                                                      |
| B18     | Independent opening approval, quantity/identity/cost integrity, known/unknown lineage, party account separation, tenant/RLS/company/role rejection and disconnected read-only history.                                                                                              | Reconcile every variant, unit, location, ownership, party and obligation at actual cutover.                             |

Run:

```sh
npm run test:bridge:migration
# An EMPTY disposable loopback DB is required by the bootstrap.
THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55447/threadflo_intelligence_redesign_test node --import tsx scripts/intelligence-local-db.ts
THREADFLO_MIGRATION_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55447/threadflo_intelligence_redesign_test npm run test:bridge:migration:db
# With the credential-free local dev server running:
MIGRATION_TEST_URL=http://localhost:3167 npm run test:bridge:migration:browser
```

The branch workflow repeats these checks, existing Bridge/Zoho/accounting/retail/inventory/Purchase/tax suites, full-schema connected Sales/Production tests, TypeScript and the production build. UI assertions exercise actual pages with intercepted synthetic API fixtures; SQL effects are verified separately. Artifact upload is best-effort and reported independently of code/test results.

Local verification also ran the existing catalogue suite. Its fixture now supplies the business/internal code explicitly: a legacy product barcode is not the preferred business display code.

## Deliberate review gates and production readiness

**Native Tally and Zoho acceptance was not performed for this branch. No hosted migration, deployment, merchant cutover, provider write or real print was performed.**

Supported source-return corrections currently require unambiguous recorded line/tax attribution: Tally uses a single original item line with recorded fiscal components; Books needs exact original line/item/unit/HSN/tax fields. Complex multi-line Tally allocations, missing Books tax fields, inclusive/extra-charge ambiguity, and nonzero pre-cutover returns without reconciled prior tax attribution remain blocked. Do not substitute a current catalogue tax/rate or guess prior return quantities. Source credits with excess value retain counterparty credit rather than creating money or stock implicitly.

Source identity/name changes do not merge bills. A changed/remapped original, altered advance, unusual serialized transformation, or uncertain posting must be reviewed against native evidence before further allocation. Existing opening facts stay immutable; do not edit them to conceal drift. Broader remapping/advance-adjustment and exceptional legacy-work resolution need supervised acceptance before those cases are offered to customers.

Before customer release:

1. Apply this exact migration chain in staging and verify real Supabase sessions/RLS, existing-data compatibility, deployment rollback and queue permissions.
2. Test an isolated native Tally sample company with genuine native orders/job work and an accounting-only company, plus a real Zoho test organization with the necessary OAuth scopes. Read full source details, approve a separate opening, post controlled future events, inspect complete saved originals/allocations/taxes and repeat/recover without duplicates.
3. Exercise the remaining matrix/native cases above, representative merchant exports, complex taxes/currencies/features and larger histories/rate limits. Unsupported cases must remain visibly gated.
4. Perform Windows 10/11 installer/upgrade/restart acceptance, real scanner/label tests, and distribution hardening. This branch adds no signing credentials. Customer installers need an organization-validated trusted code-signing certificate/service, protected CI signing access and a trusted timestamp service; never put a private key or password in the repository. Verify signature and upgrade behavior on a clean customer OS.
5. Have the owner/accountant approve the actual cutover count, balances, advances and custody, resolve discrepancies, then explicitly enable the exact business/branch accounting binding. Native source capture approval alone is not this approval.
