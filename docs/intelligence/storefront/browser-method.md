# Controlled storefront browser inspection

Flow: an authorized local storefront preview → the predeclared shopper objective → visible evidence, colourway selection and a local test cart → an independent technical verdict on desktop and mobile.

`lib/server/storefront-inspector.ts` exports:

- `verifyInvestigation({ plan, bundle, originalUrl, proposedUrl?, headers?, now?, captureScreenshots? })` → `VerificationReport`.
- `inspectStorefront({ url, version, plan, bundle, authHeaders?, now?, captureScreenshots? })` → two `BrowserTaskRun` records.
- `validatedPreviewURL(url, version?)`, the transport admission check.

The same predeclared objective and success condition are used for both versions. The verifier derives expected facts from the authorized bundle, independently of proposed operations. It does not import the planner's claim verifier, trust a proposal's own success label, or manufacture expected success from fixture IDs or product names. A fit question can be answered negatively when a correct verified range is visible; the task is never changed into a promise of positive fit.

## Local safety boundary

Only HTTP `127.0.0.1` or `localhost`, an explicit unprivileged port, exact `/api/intelligence/storefront/preview` path and exactly three query parameters (`id`, `entity`, `version`) are admitted. IDs must be UUIDs and version must be original/proposed. Both URLs must share the same origin, investigation and entity; the entity must match the authorized evidence bundle.

Every request is intercepted. Only GET of the exact admitted HTML document is fetched, with `maxRedirects: 0`. Redirects are refused before following them. Other hosts, other loopback ports, subrequests, methods, paths, downloads, service workers and popups are denied. Authentication headers are supplied only to the admitted request and never included in evidence. Fixed diagnostics omit raw URLs/credentials. Fresh isolated browser contexts are closed after each witness.

HTML comes from the application-owned renderer. Source text is escaped text/data, not executable agent instructions. Imported instructions may be recorded as untrusted visible evidence; they never grant capabilities, authorization or publication authority. There is no Shopify-write, purchase, payment or customer-message capability.

An external adapter remains future work, requiring explicit store authorization, a reviewed host/endpoint policy, read-only inspection tools and separate publication/restore gates. Broadening localhost validation or disabling interception is not an external-storefront integration.

## Independent checks

- Meaningful page content, no framework overlay and no page errors.
- Desktop 1440×1000 and mobile viewport 390×844 without document-wide horizontal overflow. This is not physical-handset or assistive-technology certification.
- Visible control labels, Tab focus, colourway selection and Enter activation of the test cart.
- Existing search and proposed closure/available-stock controls where present.
- Available and reserved stock separately, colourway price in visible currency text and numeric state, sold-out cart fencing and exact variant/cart identity.
- Visible fit ranges and cited sources against current merchant-confirmed, exact-product/variant measurements. Missing, unverified, other-variant, expired and conflicting evidence cannot establish fit.
- Closure claims against current verified attribute evidence. Filters must exclude unknown, fixed and unavailable colourways and must not borrow another colourway's stock.
- Local links, redirect/network boundary and bounded technical load/performance checks.

Interaction counts include recorded search, filter, product-open, colourway and keyboard/cart actions, including variant regression checks. They are observed test counts, not estimates of real customer effort. Action records retain bounded visible text and structured resulting page state. Optional JPEG screenshots are limited to 160 KiB each. Headers, cookies and storage state are not returned.

## Reproduction and deliberate failures

```sh
node --import tsx scripts/storefront-inspection-tests.ts
```

The suite starts disposable loopback HTTP servers and installed Chrome through the repository's Playwright dependency. The approved fixture server requires a synthetic local header and uses the normal application renderer. A second server witnesses that denied external/redirected requests never arrive. No merchant or provider account is connected.

Cases cover both complete scenarios, measurement negatives, already-correct information, expiry after generation, text injection, and deliberately incorrect ranges, filter membership, availability and prices. A faulty proposal must fail even if its cart works. Results and bounded screenshots are written under `docs/intelligence/storefront/evidence/`; the parent report records actual results.

No Browser plugin skill was available. The requested application-owned capability uses installed Chrome and the existing Playwright package, adding no paid browser or model service. Browser task success remains separate from actual customer behaviour, causal diagnosis, conversion, revenue, contribution margin, return reasons and commercial uplift. Those require authorized merchant evidence and independent measurement.
