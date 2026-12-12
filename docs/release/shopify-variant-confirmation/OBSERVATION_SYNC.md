# Shopify observation hand-off

`lib/integrations/shopify/sync-observations.ts` is the missing step between a projected Shopify shop and `record_channel_variant_observations`. It is off unless `THREADFLO_SHOPIFY_OBSERVATIONS=1`. The review screen stays on its own flag, `THREADFLO_SHOPIFY_VARIANT_REVIEW=1`.

The writer does not confirm a variant and does not change stock authority. An unfinished page, an interrupted run, a partial API failure, or a non-null cursor is stored with `p_complete = false`, so absence is not treated as deletion. The existing SQL function still ignores an older `observed_at`, keeps a title-only rename confirmed, and records a colour, size, SKU, or inventory-item change without confirming it. Replaying the same event id does not call the function again. A different shop id only sees that shop's projected variants. An expired connection is skipped.

Chunking 100, 1,000, or 10,000 variants marks only the last chunk complete, and only when the sync itself was complete.

## PR #114

Do not merge this branch's history into the merchant release. Copy `lib/integrations/shopify/sync-observations.ts`, the optional `initial` prop on `components/integrations/ShopifyVariantReview.tsx`, and this note onto the release line after review. The database function is already `supabase/migrations/20261213100000_channel_variant_confirmation.sql` on PR #112. No new migration is required. Leave both flags off until a shop connection is approved.

`npm run test:shopify:observations` uses the apparel fixture through the real Shopify adapter and projection worker, then renders the phone review from that review model. It does not open a Shopify account or a hosted database. The PostgreSQL checks remain `npm run test:shopify:variants`.
