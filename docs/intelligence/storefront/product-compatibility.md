# Authorized product-truth compatibility

The Storefront agent's local demonstration uses explicit synthetic measurement, closure, stock and price evidence. It does not turn photographs, “adjustable,” labelled size, visual model suggestions or a design-level balance into exact-colourway truth. The compatibility module at `lib/server/storefront-product-evidence.ts` is a separate, read-only seam for the existing authorized product capabilities.

## Shared readers reused

`readStorefrontProductEvidence(actor, selection, options)` defaults to `readProductEvidence(actor, entity, productId, profileId)` and, only when an exact colourway stock mapping is supplied, `readStockAvailability(actor, stockSelection(...))`. The Passport reader already checks function permission, business group, product branch grants and the selected profile. Product & Stock additionally checks inventory and sales functions, location access and its exact product/SKU/unit scope. Permission failures propagate; they are not converted into empty evidence or guessed stock.

The adapter checks returned product, profile, branch, business-group, stock product, SKU and unit identities again. It exposes the original native reader envelopes with source observation/review identifiers, recorded/review/retrieval times, unresolved references and conflict counts. A caller cannot substitute a design total for a selected SKU. The shared available figure already excludes reservations and condition holds. **Reserved stock is not subtracted a second time.**

The minimal shared availability envelope does not return selling price or reserved quantity, and the Passport bundle explicitly reports stock, price and transactions unavailable. The compatibility result therefore leaves those fields `null` with unavailable coverage. It does not fill them from cost price, another colourway, a design average or a measurement record.

## Explicit merchant measurements

No head-circumference range exists in the reviewed base Passport schema. A typed `MerchantMeasurementRecord` supplies that missing evidence without changing another draft's schema: business, store, product, variant, source identity/revision, measured range/unit, human confirmation identity/time, recorded time, retrieval time, validity and original reference are retained.

Only server-owned reviewed records may enter `normalizeMerchantMeasurements`; it is not an HTTP endpoint for arbitrary browser-supplied facts. Its reader is injected by application code or controlled tests. Business/store mismatches are refused; another product or colourway, missing human confirmation, unverified records, expired evidence, invalid dates/ranges and future retrievals never produce usable measurements. Exact replay deduplicates. Contradictory confirmed records, including conflicting versions of one source identity, require merchant resolution and produce no selected range. A statement that a cap is adjustable never establishes a numerical fit range.

## PR #102 and PR #104 boundaries

PR #102 is on a separate merchant-day branch. `ColourwayCommercialSnapshot` defines a compatible typed envelope instead of merging its unrelated workflow changes: exact business/store/product/variant/colourway, available-to-sell count, reserved count, selling price/currency, price basis (`receipt`, `colourway`, `design_fallback`), source references and source/retrieval/validity times. Normalization checks exact scope, integer minor-unit price and quantities, freshness and required references. It preserves that price basis rather than silently replacing it. The record must be supplied by an authorized domain reader or separately verified import, never inferred from a storefront label.

PR #104's visual suggestions and human reviews can continue flowing through the existing Passport evidence bundle. This adapter only projects explicitly reviewed adjustable/fixed closure values, at an exact variant scope, with an allowed nonvisual evidence basis, source references and a bounded freshness policy. Pending visual suggestions, conflicting reviews and design-only observations remain native evidence for review, not colourway facts. Other verified attributes retain their original scope and are not expanded to unsupported fit claims.

## Exercised versus pending

`node --import tsx scripts/storefront-product-evidence-tests.ts` exercises the actual adapter with controlled shared-reader callbacks, including denial propagation, wrong scope, replay/conflict, stale evidence, missing measurements, visual suggestions, stock semantics and exact colourway prices. These callbacks make **zero real provider or database calls**. The persistence suite additionally exercises the actual default Product Passport reader against the migrated disposable database, confirms native reviewed source revision 7 is retained, and checks wrong-store denial. It still supplies no merchant measurement that the native schema does not contain. Separate browser acceptance verifies the local investigation system.

The adapter's default functions are real existing authorized readers, but this delivery does not claim a live merchant Passport/Stock read or compatibility with an actual PR #102/#104 deployment. Native schema mappings, app/store permissions, measurement capture governance and a merchant's actual populated evidence still need authorized integration verification. No external storefront connection, Shopify write permission, operational update or publication path is added here.
