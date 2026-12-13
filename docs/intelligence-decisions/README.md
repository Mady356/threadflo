# Decision investigations: internal and external intelligence together

An experimental, **founder-only, read-only** layer that answers eight commercial merchant
questions by putting a merchant's own records next to independently collected external
information. It lives inside the existing External Intelligence review screen (#96) and reuses
the competitor intelligence pipeline (#109) and India geography V3 (#97). It does not add a new
intelligence architecture, write merchant records, call providers or act on any recommendation.

## Run it

```bash
npm run decisions:build            # rebuild fixtures/intelligence-decisions/pack.json (deterministic, no network)
npm run test:decisions             # 14 unit tests: evidence rules, calculations, reproducibility, degradation
npm run demo:external-intelligence # then sign in and open the operator link it prints
# → External Intelligence → "Decision investigations"
#   http://localhost:3147/internal/intelligence/external/decisions
npx playwright test -c playwright.external-intelligence.config.ts --trace off e2e/decisions.external-intelligence.spec.ts
```

Read API for other agents (operator only, 404 for everyone else):
`GET /api/internal/intelligence/external/decisions[?merchant=saffron-lane]`.

## Evidence used

| Kind | Label on screen | Where it comes from | Can it be customer demand? |
|---|---|---|---|
| Internal records | Synthetic merchant record | `lib/intelligence/decisions/merchant.ts`: two fictional merchants simulated day by day for 180 days, sales capped by stock so stockouts hide demand | Only inquiries and storefront searches are `customer_demand`; sales and returns are `customer_behaviour` |
| Competitor listings | Observed public listing | Real public product pages captured 11–12 Dec 2026 for the #109 competitor studies (Bonkers Corner, Bewakoof, The Souled Store, Urban Monkey, Bluorng), plus a 12 Dec re-read of one page | **Never.** Always `competitive_observation` |
| Area statistics | Official public statistic | #97 importers: Census 2011, NFHS-5 (2019-21, full district file), HCES 2023-24 | **Never.** Always `public_context`, about places not customers |

The two merchants have different integration mixes. **Saffron Lane Caps** (Threadflo + Shopify +
courier + payments + WhatsApp) is a Palitu-like online cap seller; no Palitu data is used.
**Kumaon Knits** has Threadflo only, to show how answers degrade when sources are missing.
Both names come from the #101 acceptance set.

## Rules every investigation must pass (`lib/intelligence/decisions/guard.ts`)

Checked when the pack is built, again when the page loads, and in tests:

- All twelve parts are present: question, internal facts, external facts (or a missing-information
  entry saying why there are none), sources and freshness, calculations, assumptions, at least two
  competing explanations, missing information, confidence with uncertainty, a suggested action,
  the expected measurable outcome and how it will be evaluated.
- Internal and external facts stay on their own sides with honest provenance labels.
- A public listing can only be a competitive observation; a public statistic can only be area context.
- An explanation that claims **demand** must cite customer evidence (inquiries, searches, purchases)
  and is rejected if it leans on competitor or area evidence.
- Calculations may only cite facts or earlier calculations that exist.
- Confidence cannot be high while blocking information is missing or any input is stale.
- Actions are reversible, unexecuted and need the owner (`executed: false`, `owner_must_approve: true`).
- Freshness depends on the kind of evidence: merchant records stale after 7 days, competitor listings
  after 14 days, area statistics by data vintage (Census 2011 shows as stale).

## Results (as of 12 Dec 2026, synthetic internal records)

| Merchant | Question | Answer | Confidence | Internal facts | Real listings | Public statistics |
|---|---|---|---|---|---|---|
| Saffron Lane | 1 Reorder Classic Cap (Olive)? | Yes, ~85 units (₹17,850 at cost): 20.7 days of cover vs an 18-day slowest delivery | medium | 8 | 0 | 0 |
| Saffron Lane | 2 Losing sales on Trucker Black L? | Yes, ~36 units (₹14,213 contribution) over 39 days; 6 customers asked | medium | 6 | 3 | 0 |
| Saffron Lane | 3 Webcode Spider Cap price competitive? | ₹849 vs ₹799 median of 3 direct alternatives; 2 of 3 add codes; own sales per in-stock day halved after ₹749 → ₹849 | medium | 6 | 4 | 0 |
| Saffron Lane | 4 Colours and designs to introduce? | Test a bucket hat via a notify-me page (8 customers asked); "dark" colourways sell 1.17× their design average | medium | 15 | 6 | 0 |
| Saffron Lane | 5 Where to advertise? | Test Thane (174 orders vs ~344 at average reach), Mumbai as comparison; no COD ads in Barmer or Jaisalmer | low | 7 | 0 | 17 |
| Saffron Lane | 6 Better photos or descriptions? | Webcode Spider Cap first (3 photos, no back photo, no size chart, 7 fit questions); then Denim and Trucker | medium | 15 | 6 | 0 |
| Saffron Lane | 7 Why did Turbo Trucker decline? | −34% vs −18% for the comparison design; stockouts (~29 units) cover the gap; price rise and ended promotion also plausible; competitor change cannot be judged | low | 9 | 3 | 0 |
| Saffron Lane | 8 Cash tied up? | ₹43,890 in 2 slow colourways led by Light-wash Denim (132 units); in-season beanies not flagged | medium | 12 | 0 | 0 |
| Kumaon Knits | 1 Reorder muffler? | Yes, ~156 units: 4.7 days of cover vs 34-day lead time | medium | 7 | 0 | 0 |
| Kumaon Knits | 2 Losing sales on grey shawl? | Probably ~10 units, from earlier sales only (no inquiry or search source) | low | 3 | 0 | 0 |
| Kumaon Knits | 5 Where to advertise? | Cannot answer: no order geography | none | 1 | 0 | 0 |
| Kumaon Knits | 6 Better photos? | Cannot answer: no storefront | none | 2 | 0 | 0 |

Screenshots (phone width) are in [`screenshots/`](screenshots): the list, one per question and the
Threadflo-only advertising case.

## What the combination adds, and what it does not

- **Adds:** in Q3 the internal price response and the competitor shelf prices point the same way,
  and the competitor pages show checkout codes that an internal view cannot see. In Q5 the merchant's
  own returns to origin stop the public statistics from recommending ads in districts that look
  attractive on paper. In Q2 a competitor in stock shows the shopper had somewhere else to go,
  while the lost-sales number still rests on the merchant's own inquiries.
- **Does not add:** demand. No external demand source was available (search interest and marketplace
  ranks were not collected; Google Trends is blocked from this environment). Every case lists it as
  missing rather than letting competitor listings stand in for it.
- **No external evidence yet** for Q1 (plain cotton caps) and Q8 (denim caps): no competitor study
  covers them. Both say so under Missing information.

## Limitations

- Internal records are synthetic, so the answers demonstrate reasoning, not Palitu's business.
  Scenario parameters (stockouts, price rises, promotions, slow stock) were set to exercise each question.
- Competitor observations are single snapshots (11–12 Dec). Q7 cannot judge competitor changes
  without monitoring history; competitor V4 monitoring (another thread) is the intended source.
  The build script accepts `--competitor-v4 <file>` but its format was not available yet.
- The 12 Dec re-read was a model-summarised page fetch, labelled as such; further re-reads hit a usage limit.
- Storefront & Conversion findings (#107/#108/#120) are not consumed; page attributes in Q6 are synthetic stand-ins.
- Visual attributes are synthetic tags standing in for visual intelligence (#115).
- The price response in Q3 comes from one uncontrolled price change; it is shown with its day counts.
- Founder verdicts are not recorded for these investigations (read-only by design).
- The Threadflo Brain (Google Drive) was not reachable from this environment, so no Brain decision
  was checked beyond those quoted in the PRs reviewed.
