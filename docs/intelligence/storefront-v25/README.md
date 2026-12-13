# Storefront V2.5 merchant review

Download [review.html](review.html) and open it in a browser with JavaScript enabled. Select a finding, expand its sources, switch between Original and Proposed and try the test cart. Add changes to the draft, review it and download the summary before reloading. Reloading clears the selection.

## What the sample demonstrates

Five structured pages cover four fictional caps and five colourways. The scanner needs no merchant question. It checks visible claims with V1, probes an endpoint of each confirmed fit interval for available variants on product pages, and runs the existing adjustable discovery task on multi-product collections. These are two explicit checks. It cannot crawl arbitrary stores or discover arbitrary usability problems.

| Finding | Evidence | Decision |
| --- | --- | --- |
| Field Cap · Slate | Confirmed 56–62 cm range, current inventory and price | Offer a fit section |
| Everyday caps | Verified adjustable option in stock | Offer closure and availability controls |
| Form Cap · Ink | No confirmed current measurement | Request a measurement |
| Drift Cap · Sand | No confirmed current measurement | Request a measurement |

A trusted offline caller supplies the authorized store, bundle, clock and optional counts. The scanner checks scope consistency. It does not authenticate a caller. Any failed document check blocks all drafts. Among proposals, a single current, matching 30-day count per finding can raise priority. Missing or ambiguous counts contribute zero. The sample counts of 14 and 6 are invented. They provide no evidence of conversion impact.

Preparation rescans and checks each selection against its identity, revision and exact operations before verifying the edited copy. At build time we rescan all four combinations. The original has four findings, either individual draft leaves three and the combined draft leaves two. The HTML displays these precomputed outcomes and renders each change separately. It cannot refresh merchant evidence or publish. Both measurement requests remain open until new evidence is available. No external services, model inference, customer data or live cart are involved.

## Reproduction

Run from the repository root with dependencies installed, Node 24 and Chrome. Set PROBE_CHROMIUM to use a specific Chromium executable. The builder requires an unused destination.

```sh
node scripts/storefront-v25-build.mjs /tmp/storefront-v25-copy.html
cmp /tmp/storefront-v25-copy.html docs/intelligence/storefront-v25/review.html
node --test scripts/storefront-v2{1,2,3,4,5}.test.mjs scripts/storefront-v24-budget.test.mjs
node scripts/storefront-v25-walk.mjs
```

Local checks passed on Node 24.24.0 with 58 offline tests including seven V2.5 groups. The Playwright walk used Chromium at 1440 and 390 CSS pixels. It tested fit isolation, sold-out handling, discovery, price in the test cart, comparison, selection, reset, downloads and absence of HTTP requests. These are synthetic checks. No signed-in application or live merchant workflow was tested.
