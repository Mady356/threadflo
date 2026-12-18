# Intelligence agent Phase 1

Phase 1 follows the accepted Threadflo Brain decisions INT-AGT-001 through INT-AGT-007. Operational records and authorised connected sources establish merchant facts. The review branch starts at pilot commit `621489132bd0aa7e1841e19a71ccb6779d9ecf2c`.

## Staff customer replies

In Ask Threadflo, attach an authorised product or open Ask from its passport. Choose **Prepare customer reply** and send the prepared task. Use **Sources and missing information** to inspect the passport revision, relevant observations and review dates. Use **Copy reply** to take the draft to the usual customer channel. The saved answer reopens in the private conversation while the current user retains access to its original branch and product passport.

The bounded task prepares a factual reply from supported, reviewed attributes. The regular product attachment still returns the existing product-facts answer. The evidence bundle keeps applicable product, variant, lot, piece, component and region, profile revision, evidence references and unresolved references. It separates source and review timestamps from retrieval, and marks pending, conflicting and unavailable coverage. Stock, price and transactions require their own current sources. Source text carries evidence only. Private notes and media URLs stay outside the general evidence bundle.

## Creative projects

With local creative enabled, open **Create creative project** from a selected product in Ask. An owner, admin or manager can record the intended use, approved copy and claims, brand constraints, audience hypotheses, and optional customer evidence and prior results. Upload one to three authorised product images and, optionally, a logo. The rendering worker retains the source assets and composes the supplied text and logo with the images. Presets are 720×900 portrait, 720×720 square and 720×1280 vertical with a selected duration of 4–12 seconds.

Review the first candidate. A rejection stays in history and a revised candidate has a new recipe version. Approve a candidate, choose **Render PNG and MP4**, then download both files. The MP4 is silent H.264 at 24 fps, with captions and simple motion across views. The worker verifies the PNG dimensions and decodes the MP4 before publishing its completion record. Actor, product evidence, recipe, asset digests, review and technical properties remain in the project. Leases and request identity let unfinished work resume and keep completed artifacts available after retries.

## Local setup and checks

Use an empty, disposable database with the existing isolated Intelligence database name and a loopback hostname. Set `THREADFLO_INTELLIGENCE_TEST_DATABASE_URL` for the commands below. The first command installs the operational schema with the existing local platform scaffolding. Run it once per empty database. Set `THREADFLO_CREATIVE_OUTPUT` to an explicit output directory and `THREADFLO_CREATIVE_FFMPEG` to the executable if necessary. The worker requires FFmpeg with `libx264`, `zoompan` and H.264 decoding. Phase 1 uses it as an external executable and ships no binary. The tested build was FFmpeg 7.1 on macOS arm64 with GPL components. [FFmpeg legal information](https://ffmpeg.org/legal.html) · [FFmpeg tool reference](https://ffmpeg.org/ffmpeg.html)

```sh
node --import tsx scripts/intelligence-local-db.ts
export THREADFLO_CREATIVE_LOCAL=1
node --import tsx scripts/intelligence-creative-worker.ts --setup
node --import tsx scripts/intelligence-agent-phase1-tests.ts

# Run each of the following in a separate shell with the relevant environment above.
NEXT_PUBLIC_THREADFLO_CREATIVE_LOCAL=1 PORT=3197 npm run dev:intelligence-test
node --import tsx scripts/intelligence-creative-worker.ts
node --import tsx scripts/intelligence-agent-phase1-browser.ts
```

The focused suite seeds the synthetic Field Cap, an intentionally unresolved conflicting observation, two illustrated views and a fixture mark. The browser script uses installed Chrome, signs into the existing local login, and exercises the actual UI, API, isolated PostgreSQL and separate worker. The creative SQL adds a private local schema for projects, tasks, reviews, assets and usage. It is applied explicitly by the local worker setup. The hosted migration sequence and existing Ask provider configuration stay as they are.

Additional checks are `node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false`, `node --import tsx scripts/intelligence-tests.ts`, `npm run test:intelligence:v4`, `node --import tsx scripts/passport-tests.ts` and `npm run test:intelligence:v4:db`. For the existing DB suite, use the same disposable URL for `THREADFLO_PRODUCTION_TEST_DATABASE_URL` and set `INTELLIGENCE_TEST_PROVIDER=deterministic`. Run the focused suite with the separate creative worker stopped because the focused suite drives the worker itself.

## Ownership and availability

| Role | Current path and prerequisite |
| --- | --- |
| Advertising | Local creative composition and export. Merchant acceptance needs authorised product assets, reviewed copy and approval for one cap. Campaign execution has separate channel and authority requirements. |
| Product & Stock | Existing deterministic stock, ageing and slow-mover reports with current authorised branch inventory and sales. Shopify availability needs its own source. |
| Order Operations | The order and fulfilment domains own order and shipment records. A scoped order, known shipment and authorised source are prerequisites for an agent read or operation. Physical returns and refunds belong to their respective domains. |
| Cash & Reconciliation | Existing recorded customer balances and deterministic connected reconciliation when the underlying source is granted. Order, payment, settlement and bank receipt keep distinct identities. |
| Storefront & Conversion | An authorised storefront, measured issue, preview, publication approval and a rollback surface are prerequisites for a future action. |
| Staff-first Customer Assistance | The selected-product reply in Ask, with access to exact-scope reviewed evidence and staff control over sending. |

The capability endpoint exposes the role map and the input, ownership, access, source, effect and completion requirements for the two contextual capabilities. The Ask planner has no intent for either capability. The creative API and worker enforce access independently of the UI.

## Media provider and allowance

The replaceable boundary has a deterministic fixture provider and a provisional OpenAI Images adapter for text-only backdrops. Tests inject a synthetic HTTP response and check the request and decoded image. Project exports compose the supplied images. Live credentials, current provider pricing, an approved budget and live verification remain pending. [OpenAI image generation API](https://developers.openai.com/api/reference/resources/images/methods/generate/)

The internal paid-operation service requires configured authority, a numeric business allowance and confirmation of an estimate backed by versioned pricing, source and date. It reserves the maximum in integer minor units before submission. Charges and receipts survive retries. Returned candidates count against allowance even when rejected in review. An unknown outcome keeps its reservation and blocks replacement until an operator records the provider result. Unknown billed cost retains the maximum reservation. The local project UI has no paid submission action.

The Field Cap PNG and MP4 establish fixture acceptance. Merchant acceptance and deployment remain pending. The next step is a one-cap Palitu acceptance session using approved source photos, logo, brand requirements and verified copy, using the same review and export path.
