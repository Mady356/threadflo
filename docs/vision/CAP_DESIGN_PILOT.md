# Supervised cap matching

The web app and the garment worker must run the same release. A staff member selects an existing photo in Purchase or the Product Passport, authorizes that photo for TypeSafe and chooses **Check cap design**. The existing capture queue runs a whole-frame DINO comparison, followed by one Jev choice question for each of up to five distinct reference products in rank order. Each reference represents a merchant-identified design. A visual review does not transfer a barcode, identify a colourway, or change stock.

## Staging setup

1. Use the normal private capture storage and the supervised worker described in [workers/ai](../../workers/ai/README.md). Set the worker's expected Supabase project ref to the actual staging project. Set the server-only `THREADFLO_CAP_MATCH_BUSINESS_ID` and `THREADFLO_CAP_MATCH_ENTITY_ID` on **both** the staging app and worker. Use the merchant's authenticated business and branch UUIDs. Leave these unset on unrelated environments.
2. Attach authorized reference photos to their exact catalogue products through normal photo capture. Complete their ordinary analysis once to produce the stored whole-photo DINO vectors. Record the chosen asset and profile IDs in a private JSON array, e.g. `[{"profileId":"<uuid>","assetId":"<uuid>"}]`. Multiple views of a product are supported. Use at most 60 photos for this pilot.
3. In the bound worker environment, build the private catalogue file using the command below. The command queries reference metadata and embeddings and exclusively creates a private output file. Use the authorization argument only for references covered by the merchant's permission to process photos with TypeSafe.

   ```sh
   node --env-file=/run/secrets/threadflo-worker.env --import tsx scripts/prepare-cap-gallery.ts /private/approved-references.json /private/cap-gallery.json --references-authorized-for-typesafe
   ```

4. Mount that file read-only on the worker, set its path in `THREADFLO_CAP_GALLERY_FILE`, and set `TYPESAFE_API_KEY` in the worker secret store. Start the existing `scripts/garment-worker.ts` service. Startup checks the configured gallery and pinned DINO source and weights. The web app accepts a cap job only when recent garment workers report the same pilot scope. Drain old worker builds before enabling the pilot.
5. With the developer machine offline, use a merchant test login on a phone to check a known match, a close lookalike, and an absent reference. Reopen Purchase or the exact Product Passport. Check the query photo, candidate order, Jev outcomes and the separately saved staff decision. Record retrieval misses, wrong suggestions, manual reviews, provider failures and review time.

The worker checks each shortlisted reference against its active asset, merchant, branch, catalogue product and original hash. Frozen candidate order and per-request receipts live on the leased run. The profile contains the model result and separate staff review events. An HTTP failure or ambiguous dispatch is recorded as a processing error. A provider refusal to choose is recorded as insufficient visible evidence. A staff correction preserves the model's original suggestion. Removing or replacing a photo prevents new review against the retired source. Public benchmark results and merchant records stay separate.

Local contract and database checks run with `npm run test:cap-design-pilot`.
