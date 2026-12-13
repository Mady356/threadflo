# Shopify observation hand-off

`lib/integrations/shopify/sync-observations.ts` stores pages through `record_channel_sync_page` and finishes a run through `finalize_channel_sync_run`. Both are off unless `THREADFLO_SHOPIFY_OBSERVATIONS=1`. The review screen stays on `THREADFLO_SHOPIFY_VARIANT_REVIEW=1`.

A page is never a complete catalogue. `record_channel_variant_observations` still treats `p_complete=true` as "this payload is the whole shop", which deleted earlier pages when the last 500-variant batch was marked complete. Deletion now happens only inside `finalize_channel_sync_run`, after every expected page of that run is stored. An authoritative empty run is a real empty catalogue. An interrupted, expired, gapped, or superseded run deletes nothing.

Idempotency is `channel_sync_operations`, keyed by business, provider, shop, and operation id. The same operation id may be used by two shops. Reusing it in one shop with a different payload is rejected. The operation row and the observation write commit together.

The writer does not confirm a mapping and does not change stock authority.

## PR #124

PR #124 at `cd5a3d2c` already contains `20261213100000_channel_variant_confirmation.sql` and the same `ShopifyVariantReview` as PR #112. It does not contain `sync-observations.ts`. Add `20261214120000_channel_sync_runs.sql` after that confirmation migration. Copy the writer, the optional `initial` prop, and this note. Re-apply the `test:shopify:sync-runs` script by hand because `package.json` also changes on #124. Do not merge this branch's history. Leave both flags off.

`npm run test:shopify:sync-runs` uses a throwaway Postgres cluster. `npm run test:shopify:variants` is the existing confirmation suite.
