# Competitor intelligence V2

> **V3:** the automatic pipeline, founder-decision rules and evaluation are in [v3-evaluation.md](v3-evaluation.md). Marketplace options: [providers-amazon-myntra.md](providers-amazon-myntra.md).

A repeatable way to take one merchant product, find the products a shopper would plausibly buy instead, collect what their public pages say, and turn the comparison into a commercial hypothesis the founder can review in the External Intelligence screen (PR #96).

It keeps three things apart throughout:

| Layer | What it is | Where it lives |
|---|---|---|
| Observed facts | What a public page showed at a time, with the verbatim line | `ListingObservation` fields, each with status, evidence and source |
| Inferred opportunities | Rule-derived gaps and an analyst's hypothesis | `StudyResult.opportunities`, `StudySpec.hypothesis` |
| Measured outcomes | Only after the merchant runs a test | Not produced here; the review screen records "commercial impact: unmeasured" |

Real public businesses are used as subjects. Nothing here signs in, adds to cart, checks out or calls a paid provider. Spend: $0.

## Run it

```bash
npm run test:competitor-intelligence                 # 25 unit tests, includes one local browser run of the capture script
npm run study:competitor -- --study fixtures/competitor-intelligence/studies/caps.json \
  --compare fixtures/competitor-intelligence/recollection-2026-12-12 --run-file /tmp/caps-run.json
npm run demo:competitor-intelligence                  # review screen with the 3 studies (loopback Postgres, no Supabase)
npx playwright test -c playwright.competitor-intelligence.config.ts --trace off
```

Then open `http://localhost:3147/login`, sign in with any email and an 8+ character password, and open the operator link the demo prints. The three studies are under the merchant "Competitor studies (public listings)".

## The method

### 1. Discovery (Phase A)

Candidates come from three permitted sources: a search engine limited to India, marketplace category browsing, and a store's own public search endpoint (`/search/suggest.json` on Shopify stores). Every candidate gets a `ProductDescriptor` (category, attribute tokens, price, use cases, positioning, channels, ships to India, audience, whether the listing itself was read). `discovery.ts` scores it against the anchor:

| Dimension | Weight | How |
|---|---|---|
| Attributes | 0.30 | Shared tokens; a different value for the same key counts against, an undescribed key counts half |
| Price | 0.25 | Ratio to anchor: 0.67–1.5 full, 0.4–2.5 half, 0.25–4 a fifth |
| Use | 0.15 | Any shared use case |
| Positioning | 0.15 | Value / mid / premium, one step apart counts half |
| Channel | 0.15 | Same channel, or at least sold in India |

Role: `direct` (price within 0.67–1.5, attributes ≥ 0.6, same tier), `price_challenger`, `premium_peer`, `adjacent`, or `not_a_competitor`. A match is **misleading** regardless of score when it is a different category, the same product resold elsewhere, not sold in India, for a non-overlapping audience (kids vs adults, women vs men; unisex overlaps both), more than 4× apart on price, or below a 0.45 similarity. A candidate seen only in a search snippet never qualifies until its page is read. Every result carries the reasons in words.

### 2. Collection and normalisation (Phase B)

**Provider.** `lib/intelligence/competitor/browser-capture.js` runs in an ordinary browser tab on the public product page. It reads JSON-LD Product markup, the Shopify storefront product endpoint (`/products/<handle>.js`, credentials omitted) when the store is Shopify, visible text grouped by topic, and text inside closed sections (it opens detail accordions, never links, forms, "add to bag" or "check"). It returns a provider-neutral `threadflo.listing-capture/v1` object. Any other provider (a hosted headless browser, a marketplace API, a scraping vendor) only has to produce the same object; everything after it is deterministic and tested offline.

**Normaliser.** `normalize.ts` turns a capture into a `ListingObservation` with twelve fields: price, compare-at price, discount, availability by variant, colourways, sizing (measurements, size chart, model reference, fit words), material (with GSM), returns (window, exchange, conditions), delivery (promise, dispatch, free-shipping threshold, flat fee, COD and its fee), photos (count, generator file names), rating, and promotions. Precedence: store JSON, then JSON-LD, then visible text, then collapsed text. Each field has a status:

- `observed` / `observed_collapsed`: read from the page (collapsed means it was inside a closed section)
- `not_shown`: the page was read and does not say it
- `conflicting`: the page says two incompatible things; both lines are kept
- `needs_review`: something was found that a person must interpret (an empty size-chart link, a slogan with no terms)
- `unknown`: not checked or not capturable

Data-quality flags: compare-at below price, store price-band tag that misses the price, few sizes available, implausible measurement units, site-wide policy contradicting the product's own policy, image file names that name an image generator, machine-written description tags, ambiguous review counts, and a description whose colours contradict the title.

**Analyst checks** are recorded separately and labelled as such: delivery at the reference PIN 400001, photo or size-chart review, review samples with their denominators, checkout price. A check can override what a page answers for a theme (for example "the size chart opens empty") and the override is shown wherever the answer appears.

### 3. Comparison between dates (Phase D)

`diff.ts` compares two observations of one listing. Only observed values are compared: a field that was unknown on one date is reported as a coverage change, never a business change. A dated delivery estimate versus a generic promise is marked as likely PIN or session state. Re-running a study with `--captures <later dir>` produces a second run file for the same investigation; listings that were not recollected that day count as "not run", never as the earlier value.

### 4. Into the review screen (Phase D)

`export-run.ts` writes a `threadflo.external-intelligence.run/v1` file:

- the anchor page is the only catalogue baseline entry, verified, with an answer per theme;
- each competitor page statement is a `seller_promotion` item for its theme (shown, never counted as demand);
- an analyst's review sample is one aggregated buyer item whose stance follows the counts (positive fit mentions contradict "fit is a barrier");
- rejected candidates and rejected search matches are false positives with the reason, so the reviewer sees what was thrown away;
- every listing attempt is a retrieval, so a failed capture leaves coverage "unknown".

This mapping is deliberate: the V1 rules need independent buyer voices to support a test. A competitor showing a measurement is not a buyer asking for one, so a competitor study on its own produces "too little evidence" and a founder verdict of "investigate", not "propose a test". The study's hypothesis and its test design travel in the run notes and the report.

## Results from the three categories (Phase C)

Collected 11 Dec 2026, 21:15–21:36 UTC (12 Dec, 02:45–03:06 IST), with a partial recollection at 02:04–02:06 UTC on 12 Dec. Reports: [caps](reports/caps.md), [sarees](reports/sarees.md), [T-shirts](reports/tshirts.md). Run files: [run-files/](run-files/).

### Caps: Bonkers Corner Webcode Cap (₹799)

- **Competitors:** Bewakoof Spidey Stealth (₹799, direct), The Souled Store Webline (₹999, direct), BYFORD on Myntra (₹349, price challenger; capture failed, fields from a manual read).
- **Observed:** all three D2C caps are non-returnable; both direct competitors state measurements (54 cm circumference; 52–60 cm) while the anchor says "Free Size" and its size chart opens empty. Three of the anchor's four image file names name an image generator.
- **Hypothesis:** state the real head-size range, closure and crown depth and add a real back or inside photo. **Against it:** 2 of 12 Myntra reviews of the Bewakoof cap mention fit and both are positive; BYFORD is less than half the price.
- **Between dates (4.8 h):** a new site-wide promotion appeared on the anchor ("BONKERS × HUSTLE… HUSTLE10"). The delivery line changed from a generic promise to a dated estimate, which the diff marks as PIN or session state.

### Sarees: Suta Sonchampa plain pink mul cotton (₹5,000)

- **Competitors:** MAYIN Peony (₹2,548, price challenger), Teejh Taffy (₹2,299, price challenger), Chidiyaa Gul (₹4,600, direct; block-printed). **Rejected:** House of Aaradhya (₹1,199; 24% of the anchor's price), Ivikta (search snippet only; page could not be read), The Mul Cotton Studio (₹739 price floor), Pothys silk (wrong fabric).
- **Observed:** the anchor costs 196% of the competitor median. All three competitors state a return window (7, 7 and 2 days); the anchor says "Easy Return and Exchange." with no terms. Length and blouse terms appear only in hidden store tags. 0 reviews against MAYIN's 116 at 4.91★.
- **Hypothesis:** a short "before you buy" block with return window, dimensions and blouse terms. **Against it:** Suta's brand and stores may carry the trust instead; Chidiyaa, the closest premium peer, offers weaker returns.

### T-shirts: Bluorng Black Basic (₹4,000)

- **Competitors:** Jaywalking Basics (₹3,999, direct), Rare Rabbit Heros (₹1,241, price challenger; only XXL in stock), Almost Gods Est. 2018 (₹6,720, premium peer; a logo tee, so closer to adjacent).
- **Observed:** price parity with the direct peer; no page theme where most competitors answer and the anchor does not. The anchor's store data carries a compare-at price (₹3,700) below the selling price; the theme hides it, but feeds that read product data may not.
- **Outcome:** no hypothesis put forward. The useful finding is a data-hygiene fix, not a page change.

### How well it worked

| | Caps | Sarees | T-shirts | All |
|---|---|---|---|---|
| Listings attempted / captured | 4 / 3 | 6 / 5 | 4 / 4 | 14 / 12 |
| Fields settled without a person | 69% | 92% | 79% | 82% (118 of 144) |
| Candidates scored / qualified / rejected | 3 / 3 / 0 | 5 / 3 / 2 | 3 / 3 / 0 | 11 / 9 / 2 |
| Search matches rejected before scoring | 1 | 2 | 1 (not evaluated) | 4 |

**Competitor identification.** The scorer agreed with the analyst's final set on all 11 scored candidates after two calibrations made during this run: it first rejected BYFORD because "adult-men" did not match "adult-unisex" (unisex now overlaps gendered audiences), and it first called Bewakoof "adjacent" because one attribute (suede) differed (direct now needs attribute overlap ≥ 0.6). One judgement call remains: Almost Gods scores as a premium peer on price although its logo makes it a different style. The descriptors themselves are written by a person; that is the step that most needs a human.

**What needed a person:** writing descriptors; finding candidates on marketplaces; the PIN delivery check; opening size charts and photo galleries; reading review samples; anything on non-Shopify pages without JSON-LD (Bewakoof and The Souled Store had no structured availability, photo count or rating). Colour was usually only in the title or photos.

**Reliability.** Shopify stores captured on the first or second attempt (one retry after a page loaded too slowly). Failures: Myntra navigation was denied in the built-in browser on retry; Amazon.in is blocked there; Ivikta (not Shopify) returned 404 and a blank category page; Powerlook asked for an access approval that was not requested. Search snippets were wrong twice (Bewakoof "free 15-day returns", The Souled Store's site-wide "30 days easy returns"); the normaliser keeps the product's own statement and flags the contradiction.

**Time and cost.** Automated capture took 0.2–6.5 s per page (measured on 7 captures). Analyst time per category was roughly 15–25 minutes: discovery, descriptors, PIN checks and the review sample. Provider spend was $0. Recurring cost for Shopify-hosted competitors is browser time only. Marketplaces (Amazon, Myntra) would need a permitted data provider; that cost was not estimated.

**Findings that could change a merchant decision:** the cap's missing fit information and empty size chart; the saree's price premium with no stated return terms or reviews; the T-shirt's compare-at price below selling price in product data; generated product photos on two listings; review counts on one page that belong to other products.

## Limits

- One reference PIN (400001) and one time of day. Delivery estimates vary with both.
- The recollection was 4.7 hours later and covered 6 of 12 listings, so it shows the diff working, not a trend.
- Review evidence is one aggregated sample on one platform. The review screen counts it as one voice.
- The anchors are public stand-ins, not Threadflo merchants. The hypotheses are about their pages.
- Threadflo Brain (Google Drive) could not be read from this session, so no Brain decision or requirement was checked.

## Files

- `lib/intelligence/competitor/`: `contracts.ts`, `browser-capture.js`, `normalize.ts`, `discovery.ts`, `diff.ts`, `study.ts`, `export-run.ts`, `report.ts`, `files.ts`
- `fixtures/competitor-intelligence/captures/`: 12 trimmed real captures; `recollection-2026-12-12/`: 6 later captures; `studies/`: the three study files
- `scripts/competitor-study.ts` (CLI), `scripts/competitor-intelligence-seed.ts` (loopback review screen), `scripts/competitor-intelligence.test.ts`, `e2e/competitor-intelligence.spec.ts`
- `screenshots/`: the review screen with the three studies
