# Competitor intelligence store and robots.txt

Added 18 December 2026. Nothing here is applied to a hosted database.

## What it is

Four tables (migration `20261218090000_competitor_intelligence_store.sql`) and one server module (`lib/server/competitor-intelligence/store.ts`) that replace loose JSON files as the place competitor data and pipeline evaluations live.

| Table | Holds | Rule |
|---|---|---|
| `competitor_stores` | The store registry: host, label, categories, India/INR check, last robots.txt check, active or excluded with a reason | One row per host |
| `competitor_snapshots` | One dated observation of a store (`threadflo.competitor-snapshot/v1`) | Never rewritten. Saving it again is a no-op. Same store and time with different content is refused |
| `competitor_eval_runs` | One evaluation run of the pipeline (`threadflo.competitor-eval/v4`) under a run key | Replay is a no-op. A reused key with different content is refused |
| `competitor_eval_labels` | One evaluator's yes / borderline / no per item | Append-only. An evaluator is human or AI, never both |

All four hold public storefront data and pipeline evaluations only. They have no `business_id` and no merchant or personal columns. Row level security is on with no policies, and nothing is granted to `anon` or `authenticated`.

Observed and synthetic evidence are kept apart: every snapshot and run is stored as `observed` or `synthetic_demo`, and history is read for one class at a time.

## Using it

```ts
import { registry, saveSnapshot, changeHistory, importEvalRun, evalSheet, recordLabels, evalScores } from "@/lib/server/competitor-intelligence/store";

const result = await runPipeline({ anchor, registry: await registry(), env });   // excluded stores are never returned
await saveSnapshot(await takeSnapshot(env, host), "observed");
const changes = await changeHistory(host);                                        // consecutive comparisons, oldest first

await importEvalRun("v4.round-1", run, "observed");
const sheet = await evalSheet("v4.round-1");                                      // blind: no pipeline verdicts
await recordLabels("v4.round-1", { evaluator: "Reviewer A", kind: "human" }, labels);
const scores = await evalScores("v4.round-1");                                    // human_ground_truth is false until a human labels
```

`evalScores` reports precision, pooled recall, rejection accuracy and false positives per evaluator, plus agreement for every pair. AI labels are reported with `kind: "ai"` and never count as human ground truth.

## robots.txt

`lib/intelligence/competitor/robots.ts` adds `politeEnv(env)`. It reads each host's robots.txt once and checks every request against it. A disallowed URL is never requested: the call throws `RobotsDisallowed` and the URL is recorded in `env.robots.skipped` with the rule that blocked it. A robots.txt that answers 4xx means no restrictions. One that cannot be read (5xx, network, cross-origin) blocks the host for that run. `browserEnv()` now uses it by default.

Two behaviours changed with it:

- The first catalogue page is requested as `/products.json?limit=250`, with no `page` parameter. Some stores disallow `page=` URLs.
- If robots.txt disallows a later catalogue page, reading stops there. The snapshot is marked `catalogue_complete: false` with a `robots:` note, and product comparisons stay enabled.

## What was observed on 18 December 2026

`fixtures/competitor-intelligence/registry/observed-2026-12-18.json`, loaded with `npm run competitor:registry:seed`.

The 13 store hosts already named in this branch's fixtures were checked from a browser, one store at a time, through `politeEnv`: `/robots.txt`, `/meta.json` and the 3 to 5 newest products. About 40 requests in total.

- **11 stores are readable public Shopify stores selling in India in INR:** Bonkers Corner, Suta, Bluorng, Almost Gods, Chidiyaa, House Of Aaradhya, MAYIN India, The House of Rare, Urban Monkey, Jaywalking and Teejh.
- **2 are not Shopify stores** and are stored as excluded: Bewakoof (404) and The Souled Store (HTML, not JSON).
- **robots.txt:** all 13 were readable. None blocked `/meta.json`, product pages or the first catalogue page. Bonkers Corner's rules disallow `page=` URLs, which is why the catalogue read changed. The other stores' rules were not read line by line for this.

Later the same day the store domains were allowed for the cloud workspace and a full collection ran: registry from full first catalogue pages, 11 observed snapshots (4,172 products) and the first V4 evaluation run. See [v4-evaluation.md](v4-evaluation.md).

Limits:

- The registry is 11 stores. It is thin outside sarees, t-shirts and trousers.
- Snapshot documents are in the database only, not in git, pending the decision on committing competitor text.
- The evaluation run is stored but not labelled, so there are no V4 accuracy figures yet.
- This checks robots.txt only. Whether each store's terms of use permit this reading is still an open founder decision.

## Checks

| Check | Result |
|---|---|
| `npm run test:competitor-robots` | 7/7 |
| `npm run test:competitor-intelligence:db` (loopback Postgres 16) | 11/11 |
| `npm run test:competitor-pipeline` (with the `www.` regression test) | 11/11 |
