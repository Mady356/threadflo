# Shopify variant confirmation

Builds on PR #102 (Shopify variant → Threadflo colourway matching, stock authority). Adds stored owner decisions, history,
change detection, configurable stock authority and a phone screen. Base: PR #110 head `13c00f6a`.

Everything here is synthetic and local. No Shopify account, credential, hosted database or network was used.

## Product rules implemented

| Decision | Where |
| --- | --- |
| Suggest matches automatically | `suggestVariant` in `lib/provider-normalizers/variant-mapping.ts` (the #102 rule, extracted unchanged; #102's 17 checks still pass) |
| Owner confirms before Shopify stock is believed | Only `confirmed` items feed `stockView`; `authoritativeMappings` in `lib/integrations/shopify/variant-review.ts` |
| Bulk-confirm high-confidence matches | "Ready to confirm" = design, colour, size and SKU all agree on one colourway, no warnings. One tap, one operation id |
| Mismatches and ambiguous shown separately | Sections: ready, check, ambiguous, mismatch, changed, deleted, confirmed, rejected |
| Stable identifiers | Shopify variant id within one shop ↔ Threadflo colourway product id. Never SKU or title |
| Correct, reject, remap with history | `decide_channel_variant_mappings`; append-only `channel_variant_mapping_events` (confirm, reconfirm, remap, reject, unlink, shopify_changed/renamed/deleted/restored) |
| No repeat confirmation of unchanged mappings | Each decision stores a fingerprint of colour, size, SKU and inventory item. Unchanged → stays confirmed; a re-confirm is a no-op |
| Detect deleted, renamed, new variants | `record_channel_variant_observations`: a full sync marks missing variants deleted; title-only change = rename (keeps confirmation); colour/size/SKU/inventory item change = needs a fresh decision; new ids appear as suggestions |
| Configurable source authority | `channel_stock_authority` (per business, optionally per location; Threadflo or a Shopify account; optional Threadflo fallback while Shopify is disconnected), resolved by `lib/canonical/authority.ts` |

## Safety properties

- A decision carries the fingerprint and revision the owner was shown. If Shopify changed since, it is refused (`changed_since_shown`); if someone else decided first, `decided_elsewhere`.
- Replaying an operation id (double tap, lost response) returns the saved result and writes nothing. Reusing it for a different change is refused.
- One Shopify variant per colourway per shop (unique index), so Shopify stock is never counted twice.
- Late or replayed webhooks (older `observedAt`) are ignored.
- Reconnecting the same shop keeps every decision; a different shop starts empty.
- Owner or admin only; every call checks the business and group. New tables and functions are revoked from `anon` and `authenticated`, RLS on.
- Migration `20261213100000_channel_variant_confirmation.sql` is additive (new tables and functions only). Rollback statements are at its end.

## Tests

| Suite | Result | Evidence |
| --- | --- | --- |
| `scripts/provider-normalizers/shopify-variant-mapping-tests.mts` (#102, after the refactor) | 17/17 | unchanged |
| `scripts/provider-normalizers/shopify-variant-confirmation-db-tests.mts` (throwaway PostgreSQL 16, fresh install + upgrade) | 36/36 | `evidence/database.json` |
| `scripts/provider-normalizers/shopify-variant-review-browser.cjs` (Pixel 7 emulation, API answered from the database run's captured states) | 6/6 | `evidence/browser.json`, `evidence/phone-*.png` |

Run: `npm run test:shopify:variants` (as a non-root user with `initdb` on PATH), and for the screen start
`THREADFLO_SHOPIFY_VARIANT_REVIEW=1 npx next dev -p 3123` then `node scripts/provider-normalizers/shopify-variant-review-browser.cjs http://127.0.0.1:3123`.

## Not done / open

- No production Shopify sync writes observations yet. `observationsFromState` is the hand-off from the provider-normalizer projection; wiring it into a scheduled sync is the next step and needs a live connection decision.
- The screen and API are hidden unless `THREADFLO_SHOPIFY_VARIANT_REVIEW=1`.
- Owners and admins can confirm. If only owners should, change `channel_variant_access` and `requireOwner`.
- The review reads the whole colourway catalogue for one shop in one call. Fine for pilot sizes; large catalogues will want paging.
- After a Shopify product rename, new variants of that product no longer match by design name (they still match by SKU). Renames of already-confirmed variants are unaffected.
- Not tested on a real phone or with real merchant data.
