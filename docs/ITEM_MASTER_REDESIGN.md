# Item Master redesign — implementation and verification

2026-10-10. Implements the supplied Item Master prototype/wireframes in the existing Next.js application. This is not a standalone demo. No hosted migration, deployment, customer write, commit or push was performed for this task.

## Architecture and changed files

- `components/threadflo/ItemMasterV2.tsx`: bounded server directory, exact-product modal/deep link, URL-preserved filters, existing scanner, durable minimal creation and explicit variants.
- `components/passport/PassportOverview.tsx`, `CataloguePanels.tsx`, `item-master.css`: responsive reference layout, actual stock/price/status, review entry points, history, variants, gallery, codes and Print Station selection.
- `components/passport/SharedPassport.tsx`: routes colour to the existing region editor; missing-profile details can start the existing optional profile workflow.
- `components/threadflo/More.tsx`: removes the duplicate Item Codes navigation.
- `components/threadflo/Masters.tsx`: replaces uncontrolled legacy catalogue/code editing with exact-product links and honest unresolved-draft messaging.
- `app/more/products/page.tsx`, `app/more/products/new/page.tsx`: Suspense boundaries for URL state.
- `app/api/item-master/route.ts`, `lib/server/item-master-catalogue.ts`, `lib/item-master-contract.ts`: authorised directory/context/create/price contract.
- `lib/server/shared-passport.ts`: missing canonical codes no longer fall back to technical UUIDs.
- `lib/server/passport-database.ts`: adds branch lookup to the isolated test adapter.
- `supabase/migrations/056_item_master_catalogue.sql`: service-role-only directory/context projections, atomic creation/price commands and operation audit. Applied only to an isolated loopback fixture.
- `scripts/item-master-local-tests.ts`, `scripts/item-master-browser-tests.cjs`: real local persistence and browser verification.

Existing sources of truth remain `products`, Purchase mappings, `clothing_profiles`/review operations, secure media routes, stock/custody projections and Sales price precedence. No new numbering engine, observation store, vision invocation, inventory ledger or printer bridge was introduced.

## Screen → action → service → verification matrix

| # | Reference state | Implementation / service | Verification and boundary |
|---|---|---|---|
| 1 | Directory | `/more/products`; authorised SQL projection; existing thumbnail batch | Real local alias search and modal return. Thumbnail/provider adapter is mocked in browser harness. |
| 2 | Overview | Exact-product SharedPassport + catalogue context | Browser, 360/390/412/768/1440 widths; source image decode and no horizontal overflow. |
| 3 | Lower overview | Accepted/suggested projection; gallery/code/variant/details links | Screenshot inspection and review projection tests. No invented Occasion vocabulary. |
| 4 | Region colour | Existing region-specific atomic review, unchanged source image | Browser save/reload path; review tests cover region isolation and source retention. |
| 5 | Pattern review | Existing categorical editor: use/reject/clear/evidence | Existing review/projection tests pass. Full Sales browser filter lifecycle not rerun. |
| 6 | More details | Existing manual garment details, scoped evidence | Reused component. Optional profile creation endpoint not verified against hosted Supabase here. |
| 7 | Stock/custody | Existing passport stock RPC; Production job links | Real fixture browser and stock-summary tests, including overlapping held/reserved and worker custody. |
| 8 | Pricing | Sales precedence: master, stock, product retail fallback | Real fixture SQL/browser. Master/stock-specific overrides are read-only, not guessed policies. |
| 9 | History | Existing review history + latest 50 catalogue operations | Saved price/create actions are persisted. Not a complete Purchase/accounting timeline. |
| 10 | Variants | Existing parent_product_id association, exact product IDs, contextual creation | SQL two-product family test. Existing parent-linked families resolve; no inference from names. |
| 11 | Codes | Canonical metadata/internal/barcode; supplier reference; Code128 | Real fixture code/alias identity and barcode preview. No UUID fallback or direct code edit. |
| 12 | Photos/viewer | Existing private media and source viewer | Actual authorised local route; underlying image storage uses the fixture redirect. No cloud upload proof. |
| 13 | Minimal creation | Atomic product creation, no stock receipt | Real browser create/reload and SQL concurrent replay. Code pending if allocator unavailable. |
| 14 | No-photo product | Honest missing image plus existing Add Photo | Real browser created product remains usable after reload. Models not required. |
| 15 | Print selection | Existing Code128 + PrintLabelsButton/Print Station | Browser preview/copies sheet only. No physical print or camera scan claimed. |
| 16 | Price edit | Permission + revision CAS + stable operation ID | Real browser reload, SQL competing editors/replay, unchanged invoice/cost/unit records. |
| 17 | Code safeguard | Read-only issued code; explanation of correction boundary | Browser safeguard and SQL unchanged-code assertion. No fake correction submission. |
| 18 | Empty directory | Separate loading/error/no-match/no-items states | Implemented conditional state; no production data seeding. |
| 19 | Ask Threadflo | Existing Intelligence product query/context authorization | Reused navigation/service; live model/provider response not exercised. |

## Exact support boundaries

- Direct creation uses a valid durable product UUID/technical SKU but deliberately shows **Code pending**. Purchase remains the canonical code assignment route; a new allocator was not invented. Pending items cannot print labels.
- Supplier aliases retain supplier ID/source. This view currently exposes the product's stored supplier reference, not every historical Purchase alias. Alias addition and issued-code correction need the upstream authorised mapping workflow; the UI does not pretend those writes exist.
- Direct price edits are restricted to owner/admin/manager with product edit permission and no master/active-stock override. They update the existing product retail-rate metadata only. Master/stock-specific rates are displayed read-only, with a precise explanation. No discount/tax policy was invented.
- Existing products appear directly from the products table; this task did not perform the complete invoice OCR → Purchase receipt → Sales → physical print journey. Existing identity-binding regression tests passed, which is narrower evidence.
- Catalogue history is bounded to 50 new commands and links to existing review history. Pagination across the entire historical Purchase/alias/photo/price event stream remains a gap.
- Existing parent-linked variant families resolve through `parent_product_id`; this task does not guess a family from colour/name similarity. Variant cards do not yet combine every older family model, per-variant availability and piece IDs.
- Colour editing intentionally reuses the existing full region editor, rather than replacing its proven review logic with prototype-only controls. Fabric uses the existing declaration/physical-basis editor, not name-based inference.
- Hosted auth/RLS/storage, camera permissions, actual label scanning, printer dispatch, mobile keyboard behavior and native sharing still require environment/device sign-off. No public bearer asset link was introduced.

## Verification commands

Completed: isolated PostgreSQL tests (including concurrent replay/CAS), real local browser flow, the four passport suites above, all five Smart Capture suites, TypeScript, targeted ESLint (zero errors; six existing/private-image `<img>` advisories), and the Next.js production build (231 static pages generated). The build reports repository-wide hook/image advisories and the existing Supabase Edge-runtime warning; it completed successfully. These are not hosted or physical-device results.

Use a new disposable **local** PostgreSQL database matching `threadflo_passport_test_item_master_*`. Never point these fixture scripts at merchant data.

```sh
# First seed the repository's isolated passport fixture (see that script's guard).
THREADFLO_PASSPORT_TEST_DATABASE_URL=postgresql://127.0.0.1:55440/threadflo_passport_test_item_master_example node --import tsx scripts/passport-local-fixture.ts
# One-time extension + migration; omit --setup on subsequent runs.
THREADFLO_PASSPORT_TEST_DATABASE_URL=postgresql://127.0.0.1:55440/threadflo_passport_test_item_master_example node --import tsx scripts/item-master-local-tests.ts --setup

node --import tsx scripts/passport-tests.ts
node --import tsx scripts/passport-binding-tests.ts
node --import tsx scripts/passport-stock-summary-tests.ts
node --import tsx scripts/passport-photo-performance-tests.ts
npm run test:smart-capture
npx tsc --noEmit --incremental false
PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers node scripts/item-master-browser-tests.cjs
```

Browser harness expects localhost:3143, the fictional `40000000-...` passport fixture and `THREADFLO_PASSPORT_TEST_TOKEN=item-master-local-test-only` on the development server. Set its loopback database URL; leave hosted Supabase keys and operational backend configuration empty. The local test adapter explicitly refuses production use. Workspace/bootstrap and thumbnail batch are fixture adapters; catalogue/passport/price/review reads and writes use real local APIs and PostgreSQL.

The task's temporary development server and PostgreSQL instance were stopped after verification; fixture files were retained. For a fresh standalone PostgreSQL instance, the repository's fixture migrations require the local roles `anon`, `authenticated` and `service_role` to exist. Do not create these on a hosted environment as part of this runbook.

Screenshots are generated under `/private/tmp/item-master-{overview-WIDTH,directory-390,stock-390,print-390}.png`. The fictional fixture uses the repository's existing kurta image even though its synthetic record is named a saree; this is test data, not inferred or real shop information.

React skill guidance informed abort-safe reads, exact identity boundaries and lazy loading. PDF/frontend skills informed reference comparison and responsive screenshot checks. SQL guidance informed bounded reads, server-side authorization, service-only functions and atomic replay/CAS.

## Rollout gate

Review migration 056 against a staging copy of the complete schema and explicitly authorize that environment before applying it. Verify real supplier aliases, historical variants, price-list overrides, upload/storage, caller navigation from Purchase/Sales/Production, and physical Print Station behavior there. Until then this is locally verified implementation, not full production sign-off.
