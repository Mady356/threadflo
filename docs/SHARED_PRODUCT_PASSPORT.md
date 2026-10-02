# Shared product passport — implementation and validation

Implemented on `codex/shared-product-passport`, based on main `34a16b3`.
The supplied six-panel board is the design reference. Panel 06 is integration,
not a new module navigation screen. No production deployment or remote migration
was performed. This is a locally verified implementation, not a claim that all
17 acceptance scenarios or hosted services have been verified.

## Component / action map

| Surface | Implementation | Source of truth / boundary |
| --- | --- | --- |
| Shared detail, colour, categorical review, details, history | `components/passport/SharedPassport.tsx`, `passport.css` | Existing typed clothing profile; optional states, not intake steps |
| Context-preserving entry | `components/passport/PassportButton.tsx` | Lazy-loaded native dialog; caller remains mounted; auth identity keys reset state |
| Purchase | `PurchaseEntry.tsx`, matched line | Exact `item.pid`; unmatched lines retain existing match/create path |
| Sales | `SalesWorkspace.tsx`, product sheet | Exact selected product; bill and pricing remain in Sales |
| Stock / Item Master | `ItemMasterV2.tsx`; legacy `InventoryWorkspace.tsx` | Current inventory route uses Item Master; shared detail does not replace its ledger |
| Production | `ProductionWorkspace.tsx`, active job inputs | Each input's exact product ID; job quantities and instructions unchanged |
| Read/review | `/api/products/[id]/passport` | Authenticated business/product/entity, separate read/edit permission; no-store |
| Photos | `/api/products/[id]/passport/photo/[asset]` | Exact profile membership and stored-asset binding; private temporary URLs |
| Review transaction | `lib/server/passport-review.ts`, existing `save_clothing_profile` RPC | Revision CAS, append-only observations/reviews, payload-bound operation replay |
| Stock | `shared-passport.ts`, `stockBuckets` | Current inventory units/location metadata, no passport mutations |
| Capture/manual details | Existing `ClothingEnrichment` / `ManualClothingDetail` | Exact profile line and target; requested view role is only a hint |
| Reviewed catalogue | Existing `/api/capture/profiles`, `catalogue.ts` | Accepted values only; Sales/Item Master refresh on `passport-reviewed` |
| Draft binding | Migration 038 | Same profile ID and evidence, explicit received receipt line → product binding |

## Scope and design decisions

- Product IDs, not names/SKUs, are the entry identity. There is no new variant
  table. The existing profile subject carries design/variant/lot/piece scope.
  Multiple profiles require explicit selection; the newest lot never becomes
  the default global catalogue. Default search only projects a single unambiguous
  design/variant profile. Measurements require an existing lot/piece profile.
- Existing canonical region labels drive tabs; saree regions are not imposed on
  a kurta. The reference's border-supported work observation stays under Border,
  not Body. Unknown/not analysed is not presented as evidence of invisibility.
- Colour choices use the existing vocabulary. The board's Wine/Rust/Rose labels
  do not create new global terms. Labels never tint/rewrite images. Manual review
  records staff-supplied basis, not physical colour calibration.
- Pattern family, motif family and work appearance remain separate typed fields.
  Paisley belongs to the existing motif vocabulary; it is not silently added to
  pattern family. Other wording stays a manual observation, not a global term.
- Accept selects; reject targets one candidate; clear removes the selection and
  suppresses older candidates; leave unknown/cancel writes nothing. New analysis
  can propose another value but cannot replace a reviewed selection.
- Colour changes are staged across regions and saved together as one CAS.
  Conflicts preserve choices; retries after an uncertain response retain the
  same operation ID/payload. History replays before/after selections with real
  actor IDs and permitted image evidence links.
- Supplier/label declarations stay declarations and retain profile scope. Shared
  responses deliberately exclude supplier documents, staff notes, raw extracted
  text and analysis payloads for *all* roles. Invoice access is not inferred from
  passport access. Private document source viewing remains in its existing module.
- `Here` means the product's current location within its authorized current
  entity. In-stock/reserved units form on-hand; reserved/held overlap is shown
  explicitly and never subtracted twice. Rework/customer-owned units are not
  available. Worker custody is current external/in-production quantity, not total
  historical issues. No ledger writes occur on reads/reviews.
- Purchase costs, sales prices, issued snapshots, alterations and reservations
  are not fields written by passport review. Catalogue refresh does not remove
  selected purchase/sale lines.

## Migration 038 (not applied remotely)

`supabase/migrations/038_shared_product_passport.sql` adds a private
`product_profile_bindings` table and a receipt trigger. On received/posted
purchase receipts with explicit `clothingProfileId`, it verifies business,
entity, draft and line identities, then binds the same canonical profile to the
real product. Assets/reviews are not copied and immutable capture assets are not
rewritten. Photo authorization can resolve this explicit binding.

The trigger does not replay financial/stock events or backfill old receipts.
Existing already-posted draft profiles require a separately reviewed backfill
plan; do not infer matches from filenames or codes. Run migration only after
approval of an exact non-production target. Hosted prerequisite: migrations
through 037 and existing capture/profile/receipt infrastructure.

## Tests observed locally (2026-10-02)

Passed:

- `node --import tsx scripts/passport-tests.ts`: selection/reject/clear semantics,
  atomic multi-region changes, stable operation replay, changed-payload rejection,
  stale revision, unchanged asset/subject records, disjoint and overlapping stock.
- `node --import tsx scripts/passport-binding-tests.ts`: isolated PGlite migration
  038 replay, correct binding retaining IDs/history, wrong-line rejection, private
  table grants and receipt replay without duplicate bindings.
- `scripts/passport-api-tests.ts`: actual local PostgreSQL/API concurrent writers
  yield one success and one conflict; Sales writes denied; mismatched product,
  profile and supplier-document photo requests denied; safe shared responses.
- Browser at 320/390/1440px: actual local profile read/review/reload, colour save,
  cancel without revision change, byte-identical original images after review,
  stock/custody, Sales read-only API and evidence redaction; no passport horizontal
  overflow or page errors. Real profile writes were not mocked. Only workspace
  bootstrap was mocked; unrelated operational hydration returned an expected 503
  because remote Supabase was intentionally disabled.
- Existing capture-v2, inventory, voucher-calculation and latency suites.
- Typecheck and production build were run; build succeeds with existing image /
  hook warnings. Shared authenticated image URLs use ordinary images rather than
  routing private originals through a public optimization cache.

Production and connected-Sales integration suites were not executed: their
guards require dedicated databases named `threadflo_production_20260930` and
`threadflo_sales_20261001`. No existing database was reset or repurposed.

Screenshots: `/private/tmp/passport-{detail,pattern,colour,stock,details}-390.png`,
`/private/tmp/passport-details-320.png`, `/private/tmp/passport-desktop.png`.
They use explicitly fictional records and a kurta QA image with a synthetic
saree schema, not an accuracy benchmark or a real product claim. The inherited
“Staging database” shell banner is not the data destination: passport test
requests use the isolated loopback database below.

## Reproduce isolated persistence checks

Create a **new empty** database matching `threadflo_passport_test_[a-z0-9_]+` on
a local PostgreSQL server. Do not reset an existing database. This task used
`threadflo_passport_test_20261002_001` at `127.0.0.1:55439`.

1. Set `THREADFLO_PASSPORT_TEST_DATABASE_URL` to that loopback URL and run
   `node --import tsx scripts/passport-local-fixture.ts`. It intentionally refuses
   to create tables over an existing fixture schema.
2. Run local Next on port 3141 with that URL and
   `THREADFLO_PASSPORT_TEST_TOKEN=passport-local-test-only`, blank Supabase keys,
   and a separate `NEXT_DIST_DIR=.next-passport-dev`.
3. Run `node --import tsx scripts/passport-api-tests.ts` against loopback.
   The test adapter rejects production mode, remote hosts and other DB names.
   Never set these test variables in a hosted deployment.
4. With the repository's Playwright browser installed, run
   `PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers node scripts/passport-browser-tests.cjs`.
   This writes only fictional local reviews and screenshots in `/private/tmp`.

## Remaining validation / compatibility work

- All five entry points are wired, but the complete Purchase → review → Sales →
  return browser journey and preservation of every module's filters/scroll was
  not exercised against a full local operational fixture. The browser proof is
  the direct shared route plus real API persistence, not the whole requested E2E.
- Physical camera, hosted signed media/storage, provider execution, targeted
  retake/replaced-input races and stock changes through full domain services
  remain unverified. Existing capture code is reused, not re-certified here.
- Legacy photos stored only in older media/version fields are not imported into
  Smart Capture by this change. Their old module view is retained; shared detail
  currently shows canonical capture photos only. No fake originals are created.
- Profiles are entity scoped. Moving a product between branches may require
  explicit profile/source migration authorization; this implementation does not
  expose its old branch's profile by removing tenant/entity filters.
- Existing scope picker reads lot/piece profiles; this change does not invent a
  new lot/piece creation workflow. Dedicated different-lot material browser cases,
  rendered-pixel checksum checks, keyboard-open mobile and long multi-photo stress
  tests remain to run. Photo acquisition history continues in existing capture;
  shared history currently shows catalogue decisions, not a full photo timeline.
- Intelligence was not reworked; its existing consumers are not certified by the
  Sales/Item Master projection tests. No claim of all 17 acceptance checks passing.

## Add another module

Render `<PassportButton productId={exactProductId} />` next to existing identity.
Keep prices/quantities/jobs in the caller. Consume accepted `/api/capture/profiles`
projection, never raw proposals, for catalogue search. Refresh on
`passport-reviewed`; re-fetch scoped data rather than copying its event payload
into another tenant's cache. Do not grant edit permissions just to show the button.
