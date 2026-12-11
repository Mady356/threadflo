# Storefront & Conversion Agent V1 — INT-AGT-005

This is a working, **local-only** shopping investigation and preview workflow inside Intelligence. The fictional cap fixtures are not observed Palitu customer problems. No customer traffic, Shopify write, real order, new tracking, paid model call or deployment is required.

## Try the complete workflow

Requirements: the repository's installed Node dependencies, PostgreSQL 17 binaries on `PATH`, and installed Chrome. From this branch:

```sh
npm run dev:storefront
```

The command creates a disposable loopback PostgreSQL database, applies the existing local test schema, seeds fictional stores, and starts Threadflo at `http://localhost:3198`. Open the **local sign-in link printed by the command**. It signs in a fictional owner using ordinary browser cookies and opens **Intelligence → Storefront**. The random local ticket is a fixture credential, not a merchant connection; keep the session file out of commits. Stopping the command stops the app and removes the disposable database.

1. Select **Fit · measurement omitted**, or **Discovery · available adjustable cap**.
2. Supply a shopping objective. The sample objective is editable; the implementation does not match successful fixture IDs or an exact question string.
3. Run the investigation. The original browser experience is observed before any proposed page is released to the preview renderer.
4. Try the original and proposed pages, choose colourways and use the **test cart**. Compare both pages or switch the preview size.
5. Inspect the exact measurement/attribute/stock references, missing information, hypothesis, recorded browser actions and independent test results.
6. Accept the local preview, reject it or request a revision. Acceptance changes only the local review state. Restore the original when reviewing an accepted preview.
7. Reopen the investigation from its history. Use **Inspect only** to investigate independently of editing.

Other fit fixtures cover missing, unverified, wrong-colourway, excluding, already-visible, conflicting, stale and storefront-disagreement evidence, plus untrusted page instructions. They share the same workflow and correctly request evidence, withhold claims or conclude that no change is needed.

## What is implemented

- Five entry points: merchant problem, shopping task, supplied customer feedback, selected page and advertising destination. They are inputs to the same investigation, not separate hardcoded scenario handlers.
- Predeclared success conditions, a scoped original page/evidence snapshot, observations with distinct evidence kinds, hypotheses, missing-information requests and measurement plans.
- Two validated editing operations: an exact-variant product-information section and a verified-attribute collection filter. Arbitrary HTML, JavaScript, prices, inventory or model-supplied write operations are not accepted.
- Application-controlled, interactive product/collection rendering with navigation, search, filters, variant-specific availability/prices, keyboard controls and a test cart. The cart has no checkout, payment or order-submission capability.
- Real Playwright inspection on desktop and mobile. An independent oracle reads authorized product truth and compares it with the actual visible page, selected variants, controls and cart. It can reject the agent's own proposal.
- Durable investigations, immutable per-revision snapshots/events, current-evidence checks, review receipts, replay/content deduplication and optimistic concurrency. Interrupted browser work can be revalidated without creating another proposal. An older inspection cannot overwrite a newer review decision.
- Shared Intelligence domain permissions and audit records; the existing agent/capability registries describe the local-only surface. Generic Ask execution and live publication remain disabled.

## Evidence and product truth

The fixture's published page and authoritative product evidence are separate. Designs contain exact colourways with their own price, available quantity, reserved quantity, closure evidence and measurement records. Available-to-sell is not reduced by reserved stock a second time. Another colourway's inventory or measurement never establishes the selected colourway's availability or fit.

Only exact-scoped, current merchant-confirmed measurements can support fit claims. Photographs, visual suggestions, generic descriptions and “adjustable” do not establish centimetres. Contradictory internal sources or a disagreement with the storefront produce a source-linked conflict instead of an automatic factual correction. Missing facts produce a specific question for the merchant.

The [product compatibility adapter](product-compatibility.md) defaults to the existing authorized Product Passport and Product & Stock readers. Their native envelopes are retained, and unavailable price/reserved/measurement coverage stays unavailable. A real local-database test exercises the native Passport reader. Separate injected-reader tests cover exact stock/colourway contracts, permission propagation and the compatible PR #102 commercial snapshot interface. PR #104's visual suggestions remain distinct from merchant measurements; its unrelated merchant branch is not merged here.

The evidence used for a proposal is immutable. Current evidence is re-read before verification and acceptance; changes or expiry make the preview stale. The saved source snapshot is not silently replaced with a newer source under an older preview. Reviews use current permissions and an expected investigation revision.

## Model role and outcome learning

The reproducible implementation uses `local-rules-v1`, explicitly records `deterministic_local`, and makes **zero model calls**. A provider-independent pretrained-interpretation interface accepts a bounded untrusted objective. Its result cannot set facts, prices, stock, authorization, executable code or an approval. A synthetic injected callback tests that boundary; this is not evidence that a pretrained model was exercised. The existing shared Intelligence provider infrastructure can be evaluated separately with an explicitly authorized connection and a held-out task set.

Each plan retains its hypothesis, primary task metric, secondary discovery/search/cart/conversion/question/return metrics, possible adverse effects, required instrumentation, page versions and merchant review feedback. Baseline/comparison periods and commercial outcomes remain unknown until authorized data exists. Browser task completion is a technical result; it does not establish customer frequency, lost sales, causal conversion uplift, revenue or contribution margin.

## Storage, permissions and recovery

`scripts/storefront-fixtures.sql` creates private `storefront_fixture` catalogue, investigation, event and receipt tables in the **disposable local database only**. Direct anonymous/authenticated SQL access is revoked and RLS is enabled. The service derives business/store scope from the shared actor and rechecks Inventory and Sales access. Reviews require an owner or administrator. Supported reviews also write the existing `intelligence_audit` receipt without modifying product, stock, order or financial records.

Existing operational `intelligence_proposals` accepts only its established operational target contracts. This local preview owner therefore stores its versioned proposal inside the investigation rather than weakening those RPC guards or pretending to mutate a purchase/job. A persisted pending plan is unrenderable until the original page is actually observed. Required history commits with state changes; it is not best-effort telemetry.

The local session route is disabled in production, with hosted auth configured, without the explicit fixture flag, without the isolated loopback database, or without its random ticket. Its HttpOnly fixture cookie is accepted only under the existing non-production loopback fixture boundary. Hosted authentication behavior is unchanged. Preview HTML uses nonce-based CSP, no external connections, no form submissions and a sandboxed merchant iframe. The [inspection method](browser-method.md) documents exact-origin/path admission, no redirects, network/WebSocket denial and bounded screenshots.

## Reproduction checks

```sh
npm run test:storefront:domain
npm run test:storefront:evidence
npm run test:storefront:db
npm run test:storefront:inspection
# With dev:storefront running:
npm run test:storefront:browser
npx tsc --noEmit --pretty false
npm run test:intelligence:v4
node --import tsx scripts/intelligence-tests.ts
node --import tsx scripts/intelligence-workspace-tests.ts
```

The storage suite uses a labelled deterministic verifier double to isolate persistence/concurrency; it does not claim to run a browser. The separate inspection suite and signed-in application suite perform the real browser checks. Local output, including the temporary session file, is placed in the OS temporary directory. Only sanitized result artifacts and screenshots belong in the review evidence.

See [delivery results](delivery.md) for exact observed results and the compact shopping-task comparison, [base and Brain review](base-and-context.md), and [Shopify compatibility](shopify-boundary.md) for the separate future read/draft/apply/restore/outcome boundary. The branch is held against automatic Vercel deployment and remains a draft PR, unmerged and undeployed.
