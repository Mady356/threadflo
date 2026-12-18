# V4 evaluation: first live run, 18 December 2026

Status: **collected, not yet labelled.** There are no accuracy figures for V4 yet. This page records what was run, what it showed about the pipeline, and how to finish the evaluation.

## What was run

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

## robots.txt

All 11 robots.txt files were read. Five URLs were skipped and never requested:

- Bonkers Corner: catalogue page 2 (`Disallow: /*&page=`). Its snapshot holds the first 250 of about 3,600 products.
- Almost Gods and MAYIN India: both policy pages (`Disallow: /policies/`). Their snapshots have no policy text, so policy changes cannot be detected for them.

## What the run showed about the pipeline

1. **Fixed: a store listed with `www.` was its own competitor.** The registry now stores hosts as they answer (`www.bonkerscorner.com`). The pipeline compared that to the bare host, so it read the anchor's own store and selected the anchor as a competitor of itself for four anchors. Hosts are now compared without `www.` on both sides, with a regression test. The stored evaluation is from the rerun after this fix.
2. **Open: two adult stores are profiled as children's stores.** Suta and Bluorng come out as `kids-unisex`. The likely cause is the age-range pattern in `attributes.ts` matching measurements in product text. It affects results: the Suta saree anchor found no competitors, and the Bluorng shirt anchor's only selected competitor is a kids' product. Not patched here, because a change to audience rules needs measuring against labels.
3. **Open: a mystery box was chosen as a "shirt" anchor** (Almost Gods) and its product page answered 404. Anchor selection should skip bundles and gift products.
4. **Open: three anchors found no competitor** (Chidiyaa kurta, Suta saree, Jaywalking tote bag). For the kurta and the tote bag, no other store is registered for the category. The registry is too thin outside sarees, t-shirts and trousers.
5. **Price cross-check did not run.** None of the 35 captured listings had both a JSON price and a structured-data price to compare, so `price_sources_agree` is 0 of 0. Worth checking whether the structured-data read works on these storefronts.
6. Review load: about 20 review items per anchor. V3 reported 1.7 escalated attributes per product, which counts something narrower, so the two are not directly comparable.

## Finishing the evaluation

1. Two people label `eval-sheet.json` independently: yes, borderline or no for each candidate against its anchor, with a short reason.
2. Record each set: `recordLabels("v4.live-2026-12-18", { evaluator: "<name>", kind: "human" }, labels)`.
3. `evalScores("v4.live-2026-12-18")` then gives precision, pooled recall, rejection accuracy, false positives and agreement between the two.

Twelve anchors is a small set and most are sarees and streetwear. Treat the first scores as a check that the harness works, and widen the registry before reading them as V4's accuracy.

## Reproduce

```bash
node scripts/external-intelligence-local-db.mjs
npm run test:competitor-intelligence:db     # applies the migration to the loopback database
npm run competitor:collect -- --out .tmp/competitor-collect --anchors 12 --pages 2
```

The collection needs network access to the store domains. It writes only to the loopback database.
