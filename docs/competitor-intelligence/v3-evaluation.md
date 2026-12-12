# Competitor intelligence V3: automatic pipeline and evaluation

V3 turns the V2 method into a pipeline that runs from one merchant product URL
to a founder review item with no analyst steps in between. It reads only public
Shopify storefront endpoints, spends nothing, and contacts nobody.

## What it does

`runPipeline({ anchor, registry, env })` in `lib/intelligence/competitor/pipeline.ts`:

1. **Captures the anchor** from `/products/<handle>.js` (price, variants, images,
   options), `/products.json` (tags, type), the product page HTML (description)
   and the store's `/meta.json` (country and currency).
2. **Derives attributes** (`attributes.ts`): category, audience, colour, fabric,
   fit, price band. Each attribute carries its sources (title, tags, type,
   options, description, image) and a confidence. Uncertain or conflicting
   attributes are listed in `review` for an analyst instead of being guessed.
   Colour can come from the main image (`colour.ts`) when text says nothing,
   and is escalated when the image majority is weak.
3. **Discovers competitors independently** from a store registry: every store
   whose catalogue profile includes the category is read, each product is
   scored with the V2 `scoreCandidate`, and the best per seller is deep-captured
   and re-scored. The top four qualifying sellers are kept.
4. **Rejects misleading matches** with a recorded reason: different category,
   different audience, a different market tier (price ratio), different
   construction, or a look-alike title. Rejections appear in the review screen
   under "discarded".
5. **Compares** price, promotions, availability, sizing, photography, materials,
   reviews, delivery and returns via the V2 study (`runStudy`). Fields read from
   static HTML that a store renders with JavaScript are marked **unknown**
   ("Check in a browser"), not "does not state".
6. **Generates hypotheses** with the observation, the proposed low-risk
   reversible test, the counter-evidence, and the evidence class. Competitive
   observations are never labelled as customer demand.
7. **Exports a run file** (`threadflo.external-intelligence.run/v1`) that the
   existing import and founder review screen read unchanged.
8. **Monitors** a previous study with `monitor(previous, env)`, which recaptures
   each listing and diffs observations (price, stock, promotion changes).

`buildRegistry(env, stores)` builds the store registry: it keeps stores whose
`meta.json` says India and INR, and profiles each catalogue for categories and
audience. A gender becomes a store's default audience only when at least half
the catalogue names it and the other gender is at most 5%.

In a browser, `npm run build:competitor-browser` produces a bundle exposing
`window.ThreadfloCompetitor.{run, listAnchors, buildRegistry, monitor}`. That is
how the evaluation was run, because the container's network blocks the stores.

## Rules from the founder decisions

- Buyer evidence older than 24 months no longer counts toward active test
  recommendations (`ACTIVE_EVIDENCE_MONTHS = 24` in `rules.ts`). It is kept and
  shown as historical.
- A verified competitor gap can by itself suggest a low-risk reversible
  experiment (`competitor_gap_experiment`, basis `competitive_observation`).
  The review screen shows an "evidence kinds" card separating competitive
  observations, customer demand, hypotheses and measured outcomes.
- Attributes are derived automatically; uncertain ones are escalated.
- No paid data was used. Marketplace options are in
  [providers-amazon-myntra.md](providers-amazon-myntra.md).

## Evaluation

Development examples (caps, sarees and T-shirts studies in
`fixtures/competitor-intelligence/studies/`) were excluded. Anchors were picked
by `listAnchors` from public catalogues, one per category, with every
development product excluded. Round 2 also excluded every round-1 anchor.
Raw cases and labels: `fixtures/competitor-intelligence/eval/round-1.json`,
`round-2.json`.

| Metric | Round 1 (commit 36442a12) | Round 2 (commit 547a8932) |
|---|---|---|
| Unseen products | 15, one per category (15 categories) | 15, one per category, none from round 1 |
| Competitors proposed | 51 | 45 |
| Labelled yes / borderline / no | 27 / 7 / 17 | 27 / 13 / 5 |
| Discovery precision, strict (yes only) | 53% | 60% |
| Discovery precision, yes + borderline | 67% | 89% |
| Anchor category correct | 14 / 15 | 14 / 15 |
| Confident attributes checked | 23: 20 right, 3 unverifiable, 0 wrong | 30: 26 right, 4 unverifiable, 0 wrong |
| Attributes escalated to analyst | not recorded | 25 (about 1.7 per product) |
| Time per product | 7.7 s average | 9.3 s average |
| Requests | 294 | 267 |
| Operating cost | ₹0 | ₹0 |

Coverage: price, images, variants, availability and description were captured
for every competitor. Sizing, material, returns and delivery came from the
description when stated. Delivery promises and ratings are rendered with
JavaScript on most stores, so static capture leaves them unknown; they need a
browser pass or an analyst check.

Errors found in round 1 (accessory read as cap, polo and T-shirt read as shirt,
cargo read as jeans, kurta set as kurta, co-ord as kurta set, jumpsuit as dress,
"It Girl" read as kids, store audience ignored) were fixed before round 2.
Errors found in round 2 (jacket, vest and top misread; ear cuff read as
necklace; organza missing; track pants matched to trousers; a women's jewellery
store profiled as men's; static HTML read as "does not state") are fixed with
regression tests in `scripts/competitor-pipeline.test.ts`, but **have not yet
been measured on a third unseen set**, because live browser access ended.

### Against the manual baseline

The manual process takes 15 to 25 minutes per category. The pipeline takes
about 8 to 9 seconds per product, then leaves an analyst to confirm escalated
attributes (about 1.7 per product), borderline competitors, and the unknown
delivery and rating fields. That review is estimated at 2 to 4 minutes per
category. **The review time is an estimate; it was not measured with an analyst.**

### Caveats

- Labels come from one reviewer (the same Claude session), from title, type and
  price. They are not ground truth. A founder or analyst spot-check of round 2
  is the next step.
- Shopify storefronts only. Amazon, Myntra and non-Shopify stores are not
  reached.
- One Rare Rabbit capture showed ₹167, which looks wrong and needs checking.
- The 28-store registry is a starting point, not an accepted market list.
