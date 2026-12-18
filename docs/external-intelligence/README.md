# External Intelligence V1: founder review screen

**Decision it serves:** "Which buyer question, if any, should Palitu answer better on a cap
product page?" A founder opens an investigation for one merchant and product scope, imports
the researcher's experiment run, compares what the catalogue alone tells shoppers with what
external research adds, and records a verdict.

Operator only (`THREADFLO_OPERATOR_USER_IDS`). Ordinary merchants get "not found". It does not
need Shopify, Meta or chat connections, and it never calls Monid or any other provider. The live
Monid experiment (PR #93) stays with its owner; this screen consumes its output as a file.

## Run it locally (no credentials)

```bash
npm run demo:external-intelligence
```

This starts a throwaway loopback PostgreSQL on port 55441 (`.tmp/external-intelligence-pg`),
seeds the three **synthetic** cases and serves the app in local test mode on port 3147. Then:

1. Sign in at http://localhost:3147/login with any email and an 8+ character password.
2. Act as the fixture operator:
   http://localhost:3147/internal/intelligence/external/local-session?as=operator&token=external-intelligence-local-demo
   (`as=merchant` shows what an ordinary merchant sees: not found.)

The local-session route only works with the isolated loopback database configured; it does
nothing in production. Stop the database with `node scripts/external-intelligence-local-db.mjs stop`.

## Walkthrough

| Screen | What it shows |
| --- | --- |
| ![](screenshots/01-investigations.png) | Investigations, each labelled Observed or Synthetic demo, and a form to open one (merchant, decision, product scope, evidence class). |
| ![](screenshots/02-fit-question-worth-testing.png) | **Fit question worth testing.** Four buyer mentions collapse to two dated independent voices: the TikTok repost counts once, and an undated Reddit post is shown but not counted. Creator advice and a seller promotion are shown separately and not counted. The Cleveland Indians cap is discarded as a false positive. One contrary buyer is shown. Two verified product pages omit head size, so the rules say "supports proposing a test". The founder records *Propose a test* with the measure "fit-related inquiries per 100 product-page visits"; commercial impact stays unmeasured. The verdict is still there after refresh. |
| ![](screenshots/03-dismissed-after-dedup.png) | **Promising-looking finding dismissed after deduplication.** Four "colour fades" mentions are one comment, its repost, a Reddit link to it and the same author again: one voice, a lead at most. The founder dismisses it with a reason. |
| ![](screenshots/04-too-little-evidence.png) | **Too little evidence.** YouTube failed, so coverage is unknown (not "no demand"). TikTok returned only a Cleveland Indians cap and an undated creator guide. The catalogue check is unverified. The founder records *Investigate further*. |

Every review screen answers four questions: **What did people actually say?** (buyer voices with
originals, copies, dates and query), **How independent is the evidence?** (items, duplicates
collapsed, independent voices, coverage, discarded results, contrary evidence), **What does the
merchant already tell shoppers?** (catalogue baseline per product and a catalogue-alone vs
with-research line per theme), and **What decision does that support?** (rule outcome, reasons,
limitations, current verdict and history).

The **source comparison** table answers "which source is worth checking again for this
decision?": hits and comments reviewed with denominators, relevant items, independent buyer
voices, voices and themes found only in that source, discarded results, missing fields and
calls/minutes spent.

## Evidence rules (`lib/intelligence/external-research/rules.ts`)

- Items with the same link, the same shared original, or the same verbatim excerpt are one
  piece of content. Content from the same author is one voice. Re-importing or re-collecting
  the same hits never adds voices.
- Buyer questions and buyer observations count toward the threshold. Creator claims and seller
  promotions are distinct evidence and do not.
- Only items the researcher marked `relevant` count. A query match is not relevance.
- A failed or skipped retrieval makes coverage unknown.
- Undated buyer posts are shown but never count toward the threshold (founder decision,
  11 Dec 2026). A voice is dated when any copy of its content has a publication date.
- Two dated independent buyer voices on a theme, a verified product page that does not answer it,
  and fewer dated contrary voices than supporting ones: **supports proposing a test**. If the verified
  page already answers it: **already answered**. One voice, an unverified page, or matching
  contrary evidence: **lead**. None: **too little evidence**.
- A *Propose a test* verdict requires a primary outcome measure. Commercial impact is always
  reported as unmeasured.

## Importing a real run

Hand over a `threadflo.external-intelligence.run/v1` file ([format](run-file.md)) with
`"evidence_class": "observed"` and import it into an *Observed* investigation. Synthetic files are
refused there, and observed files are refused in synthetic investigations. Re-importing the same
run is a no-op. Reusing a run id for different content is refused.

## Read interface for other agents

`reviewedFindings(businessId)` in `lib/server/external-intelligence/store.ts`, also served at
`GET /api/internal/intelligence/external/findings?merchant=<business id>` (operator only),
returns only founder-reviewed findings for that merchant: merchant, decision, verdict and reason,
rule outcome, evidence references (links, source, type, dates), limitations, proposed measure, and
`commercial_impact: "unmeasured"`. It carries no listing copy. Any listing-change preview belongs
to Storefront & Conversion.

## Storage

Migration `supabase/migrations/20261211080000_external_intelligence_review.sql` adds three
operator-only tables (RLS on, no policies): investigations, runs (unique per investigation and
run id, storing the normalised file and its hash) and append-only reviews (the latest per theme
is current). It has not been applied to any hosted database.

## Tests

```bash
npm run test:external-intelligence        # evidence rules + import validation (no database)
npm run test:external-intelligence:db     # replay, concurrent import, isolation, persistence, read interface
npm run test:external-intelligence:e2e    # browser: access, three cases, refresh, replay, new investigation
```
