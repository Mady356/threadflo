# V4 evaluation: live runs, 18 and 20 December 2026

Status: **collected, not yet labelled.** There are no accuracy figures for V4 yet. This page records what was run, what it showed about the pipeline, and how to finish the evaluation. The run to label is the 20 December one.

Founder decision, 20 December: reading these stores' public pages is acceptable, and what is collected is for internal development only.

## 20 December: wider registry and five fixes

The 18 December run (below) found pipeline faults. They were fixed, the registry was widened, and the collection was run again.

| Step | 18 Dec | 20 Dec |
|---|---|---|
| Stores in the registry | 11 | 35 (45 checked, 10 excluded) |
| Snapshots stored | 11 (4,172 products) | 35 more (15,863 products). 7 catalogues complete; the rest stopped at the two-page limit or at robots.txt |
| Anchors evaluated | 12 (11 ran) | 24 (23 ran) |
| Anchors with 4 competitors | 3 of 11 | 22 of 23 |
| Items to label | 115 | 338 (88 selected, 162 rejected, 88 pool) |
| Price cross-check (JSON price vs structured-data price) | 0 compared | 163 compared, 159 agree |
| Review items per anchor | 19.6 | 16.6 |
| Seconds per anchor | 8.1 | 26.7 |

Files: `fixtures/competitor-intelligence/eval/v4-live-2026-12-20/` (`eval-run.json`, `eval-sheet.json`, `collection-report.json`). The run is stored as `v4.live-2026-12-20`.

### Fixes, each with a test that fails without it

1. **Product pages were never read.** The pipeline asked for every URL with `Accept: application/json,text/html`. Shopify answers a product URL with JSON, not the page, when JSON is listed first. So page text (returns, delivery, size charts) and structured data were empty on every store. Requests now ask for JSON or for the page, whichever is wanted. This is the largest fix: it changes what candidates are scored on.
2. **Adult stores profiled as children's stores.** The age-range pattern matched garment measurements ("0.28 m", size charts). 244 of 250 Suta products and 168 of 250 Bluorng products were tagged as kids. The pattern now needs a real range in years or months.
3. **Mystery boxes** and similar bundles are non-products, so they are not picked as anchors.
4. **"Drape" is a garment word.** A drape skirt set was categorised as a curtain.
5. **Structured-data prices** are read from a ProductGroup's variants, which is the shape current Shopify themes publish.

The `www.` self-competitor fix from 18 December is described below.

### The registry

`fixtures/competitor-intelligence/registry/seed-candidates-2026-12-20.json` lists 34 candidate stores, weighted to ethnic wear. They were chosen from general knowledge, not from a founder-approved list. `buildRegistry` verified each: 24 joined the 11 already there. The 10 excluded:

- Not a public Shopify storefront: Karagiri (401), trueBrowns, The Loom, Koskii, Bombay Shirt Company (404).
- robots.txt disallows everything for this reader: Saaki, Beatitude.
- robots.txt could not be read, so the store is treated as off limits: Gulaabo Jaipur, Indya, Breakbounce.

Stores per category now: saree 17, kurta 17, kurta-set 16, co-ord-set 15, shirt 21, trousers 16, dress 13, t-shirt 12, cap 7. Tote bags still have one store, so that anchor found nothing.

### Change monitoring works on real data

The 11 original stores now have two snapshots, two days apart. `changeHistory` reports 362 changes across them: 172 price changes, 85 availability changes, 48 new products, 49 products gone, 8 photography changes. It read Almost Gods' 153 simultaneous markdowns as a store-wide sale. 48 changes are classed as possible extraction errors; nobody has checked these classifications by hand.

### Still open

- **Peachmode's two price sources disagree** on all 4 listings checked: structured data is exactly 1.6 times the JSON price. Flagged as `price_sources_disagree`; cause not investigated.
- One anchor (Almost Gods sweatpants) is in the catalogue but its page answers 404.
- 40 of 170 listings carry `site_policy_contradicts_product`. That flag only became possible once pages were read, and has not been checked by a person.
- The 20 December run made about 1,750 requests across 45 hosts, because the evaluation was rerun as fixes landed. A normal run is about 530 for registry and snapshots plus about 480 for the evaluation.
- The store list still needs founder review: add, remove, or accept.

## 18 December: first live run

### What was run

`scripts/competitor-collect.ts` ran the browser bundle in headless Chromium against the 11 readable stores from the seed list, through the robots.txt check, one request at a time per host with at least 600 ms between requests.

| Step | Result |
|---|---|
| Registry (`buildRegistry`, first catalogue page) | 11 stores, all India/INR, with categories, price tiers and audience from up to 250 products each |
| Snapshots (`takeSnapshot`, 2 catalogue pages) | 11 stored as observed evidence, 4,172 products. 4 catalogues complete; 7 stopped at the page limit or at robots.txt |
| Evaluation (`evaluateAnchor`) | 12 anchors, one per store and category in turn. 11 ran, 1 failed. 115 items to label: 23 selected, 56 rejected, 36 pool |
| Requests | 242 across both passes (130, then 112 for the evaluation rerun). 2 answered 404 |
| Time and review load | 8.1 s per anchor on average; 19.6 review items per anchor |

Files, in `fixtures/competitor-intelligence/eval/v4-live-2026-12-18/`:

- `eval-run.json`: the run (`threadflo.competitor-eval/v4`), also stored in `competitor_eval_runs` as `v4.live-2026-12-18`.
- `eval-sheet.json`: the blind sheet for an evaluator. No pipeline verdicts; candidates shuffled.
- `collection-report.json`: registry, robots.txt log, snapshot summary and request counts.

Snapshot documents are in the database only, not in git: they hold up to 6,000 characters of each store's policy text and full product lists, and whether to commit competitor text is an open founder decision.

### robots.txt

All 11 robots.txt files were read. Five URLs were skipped and never requested:

- Bonkers Corner: catalogue page 2 (`Disallow: /*&page=`). Its snapshot holds the first 250 of about 3,600 products.
- Almost Gods and MAYIN India: both policy pages (`Disallow: /policies/`). Their snapshots have no policy text, so policy changes cannot be detected for them.

### What the run showed about the pipeline

1. **Fixed: a store listed with `www.` was its own competitor.** The registry now stores hosts as they answer (`www.bonkerscorner.com`). The pipeline compared that to the bare host, so it read the anchor's own store and selected the anchor as a competitor of itself for four anchors. Hosts are now compared without `www.` on both sides, with a regression test. The stored evaluation is from the rerun after this fix.
2. **Fixed on 20 December: two adult stores are profiled as children's stores.** Suta and Bluorng come out as `kids-unisex`. The likely cause is the age-range pattern in `attributes.ts` matching measurements in product text. It affects results: the Suta saree anchor found no competitors, and the Bluorng shirt anchor's only selected competitor is a kids' product. Not patched here, because a change to audience rules needs measuring against labels.
3. **Fixed on 20 December: a mystery box was chosen as a "shirt" anchor** (Almost Gods) and its product page answered 404. Anchor selection should skip bundles and gift products.
4. **Addressed on 20 December by widening the registry: three anchors found no competitor** (Chidiyaa kurta, Suta saree, Jaywalking tote bag). For the kurta and the tote bag, no other store is registered for the category. The registry is too thin outside sarees, t-shirts and trousers.
5. **Fixed on 20 December: price cross-check did not run.** None of the 35 captured listings had both a JSON price and a structured-data price to compare, so `price_sources_agree` is 0 of 0. Worth checking whether the structured-data read works on these storefronts.
6. Review load: about 20 review items per anchor. V3 reported 1.7 escalated attributes per product, which counts something narrower, so the two are not directly comparable.

## Finishing the evaluation

1. Two people label the 20 December sheet independently: yes, borderline or no for each candidate against its anchor, with a short reason.
2. Record each set: `recordLabels("v4.live-2026-12-20", { evaluator: "<name>", kind: "human" }, labels)`.
3. `evalScores("v4.live-2026-12-20")` then gives precision, pooled recall, rejection accuracy, false positives and agreement between the two.

## Reproduce

```bash
node scripts/external-intelligence-local-db.mjs
npm run test:competitor-intelligence:db     # applies the migration to the loopback database
npm run competitor:collect -- --out .tmp/competitor-collect --seeds fixtures/competitor-intelligence/registry/seed-candidates-2026-12-20.json --anchors 24 --pages 2
```

The collection needs network access to the store domains. It writes only to the loopback database.
