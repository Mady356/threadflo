# Product & Stock Agent V2

This workstream extends [Product & Stock V1](https://github.com/Mady356/threadflo/pull/85) at `c9a9b7746ca9a31598435769301e27053ad9f55f`, under INT-AGT-002 and INT-AGT-007. The Advertising receiving contract uses the shared evidence boundary independently of the creative and publishing services in [Phase 4](https://github.com/Mady356/threadflo/pull/84).

## Changes from the review

| V1 finding | V2 change | Evidence still needed |
| --- | --- | --- |
| History and purchasing terms were largely out-of-band | Live Threadflo stock transitions and sales changes mark exact scopes. A worker records reconciled availability versions. Owners can review branch defaults and product terms in Intelligence, with category and supplier rules available through the same authenticated API. | Historical data before reliable anchors stay unknown. Shopify snapshots establish point availability. Continuous connected history still needs a supported independent source. Actual supplier promises are sparse. |
| Opening stock missed shortages and ignored receipt timing | Daily forward balances use dated arrivals, explicit assumptions, high/low demand and an adverse receipt scenario where evidence supports it. The case distinguishes a shortage before an existing receipt from a shortage a new purchase could prevent. | Synthetic benchmark only. Real prospective ground truth, arrival errors and warning quality require pilot observation. |
| Product sales coverage was weaker than the issued Sales report | Every issued invoice in the scope is checked against rounded line totals, settled visit identity, location and line attribution. Drafts and cancelled invoices are excluded. Recorded partial observations stay visible with specific gaps. | Historical lines missing unit, SKU, location or allocation remain incomplete. Cash receipt, contribution and historical matched margin need distinct coverage. |
| Managers selected every scope and cases stayed open after improvement | The worker uses stable keyset pages, per-location runs, transaction-fenced claims and saved cursors. A bounded scheduler prepares dirty reviews or full reconciliation for opted-in branches. Case condition and merchant decision have separate states. | Hosted scheduling, capacity, telemetry and policy rollout need approval. |
| Little exposure, customer, supplier or economics evidence | Staff can attach an optional, structured customer observation to the exact product while investigating. Commercial hypotheses show supporting evidence, counterevidence and gaps. Reviewed commitments are matched to actual physical receipt records when possible, and verified acquisition records support scoped inventory investment. | Product-level exposure, conversion, matched discounts, return reasons, complete supplier history, historical COGS and online contribution remain unavailable without approved attributable evidence. |

## Evidence flow

The native stock trigger retains available quantity deltas, exact row ID, product/SKU/unit, branch, location, transaction identity and recording time. Physical issue, receipt, transfer, return, hold and reservation changes contribute only when they change the authoritative sellable rows. A separate settled-line trigger marks dirty sales scopes, including corrections to quantities, returns and issued totals. Purchase and canonical sources are reconciled in periodic location reviews. No business transaction performs a catalogue scan.

A scheduled or manual catalogue review records a scoped stock anchor. Two numeric native anchors bracketing a UTC day can support reconstruction if the intervening transitions reconcile, no unknown sample interrupts them, and the anchor interval is at most three days. Transactions combine their row changes before balances are classified. Day records distinguish fully available, fully unavailable, partially unavailable or unknown. A point-only observation supplies no whole-day coverage. Corrections write a new day version with the time the worker established it. Rolling forecasts choose the version visible at their original origin. Opening, closing, reconciliation status and supporting identities remain inspectable. Recorded event times describe native writes, so historical imports and long or unverified gaps cannot establish earlier continuity. Source limits are disclosed as incomplete coverage.

The canonical route reads existing authorized normalized sources and retains the same exact account, variant, location and consent boundaries as V1. It reviews source permission on every relevant case or handoff read. A revoked or inaccessible source withholds linked evidence and cannot count as a cleared condition. Evidence accumulation does not collect customer messages or create an independent transaction ledger.

## Forecast and purchasing

The V2 selector compares the trailing 56-day available-day mean, a 14-day-half-life weighted mean, a damped recent trend and an intermittent-frequency adjustment. It requires recent and sufficient wholly available days. It uses disjoint test horizons, only settled outcomes known at each selection origin and a minimum number of eligible origins. Alternatives must improve eligible historical errors by at least 5% before replacing the baseline. Evaluation reports MAE, signed bias, scaled error against prior horizon totals, and empirical interval coverage when enough residuals exist. Intervals are descriptive. Forecast origins are stored as UTC dates, so a current intraday observation uses a conservative full first-day demand bucket. [Rolling-origin reference](https://otexts.com/fpp3/toolbox.html#time-series-cross-validation)

The forward balance starts with current sellable inventory. It credits confirmed and expected dated receipts according to the scenario and subtracts the day’s expected units plus verified commitments not already reserved where verified. A planned or undated purchase is excluded from the dated balance. Existing inventory holds are already reflected by sellable stock. The alternate scenario uses the upper demand range and reviewed later confirmed dates and excludes unconfirmed arrivals. An unavailable receipt list permits a stock-only warning with a gap. It cannot establish that the horizon is covered. If a normal new order would arrive too late, the agent suggests checking or expediting the existing commitment. A numerical buy needs vetted lead times, a supported demand band, complete date coverage, cost, currency, safety stock, minimum, order multiple and a reviewed spending cap.

Native physical receipts are tied to purchase and line identity through surviving stock allocation metadata, using a matching later receiving event where present. Initial verified receipt allocations use the receipt transition date. A reviewed commitment matched to a physical receipt is withheld as incoming until its remaining quantity is reviewed. This protects against crediting both the physical stock and its former commitment. Records without valid starting promises do not contribute inferred lateness. Exact linked acquisition cost can support current inventory investment. Issued sales and matched returned units do not imply actual receipts or profit.

## Synthetic validation

Each forecast-method history supplied 21 non-overlapping seven-day origins. The stable and intermittent series retained the mean. Stable MAE was 0.75 with 13/13 empirical intervals covering the outcome. Intermittent MAE was 4.50 with 10/13 intervals covering. On the trending series, the damped trend achieved 9.81 MAE against 21.16 for the mean, with 13/13 covering. The negative 9.81 signed bias on the trending fixture shows that even the selected method lagged its trend.

| Stockout method on 11 common eligible trials | True positive | False positive | True negative | False negative | Precision | Recall | Mean warning days for detected shortages |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Dated forward balance | 4 | 2 | 4 | 1 | 66.7% | 80.0% | 2 |
| V1 opening-only rule | 4 | 4 | 2 | 1 | 50.0% | 80.0% | 2 |
| Low-stock rule at three units | 1 | 1 | 5 | 4 | 50.0% | 20.0% | 0 |
| Three days of cover | 2 | 3 | 3 | 3 | 40.0% | 40.0% | 1 |

There were 14 total trials. The forward balance abstained on three because of missing opening stock, incomplete arrivals or partial labels. V1 did not abstain on the incomplete arrivals trial. Its full-fixture recall was 5/6, compared with 4/5 for the forward balance. The V1 report’s earlier 3/16 diagnostic used a different authored cohort and is kept as historical context. The new fixture measures the decision separately from demand-model accuracy. A spike remained a missed shortage, and unexpected returned inventory created a false alarm.

The database tests use actual isolated canonical projections for the cap retailer, a native boutique with available/held/production stock and recorded returns, a revised supplier date, and bad mapping/conflicting observations followed by revocation. The boutique fixture includes a recorded Advertising request and recipient acknowledgement, a separately verified fictional native receipt, a later sale inside the intended demand horizon, and another outside it. The refreshed recommendation reads the persisted exact-horizon outcome. The catalogue fixture adds 120 products, checks consecutive keyset pages, races workers, expires a lease and resumes after the last committed scope.

## Merchant and operator controls

Use **Intelligence → Product & Stock**. The location review button processes the first bounded page, and a continued or periodic worker completes subsequent pages. The attention list prioritizes open current cases, urgency and earliest projected shortage. An expandable inspector retains manual product checks, competing explanations, record detail and optional customer evidence. Policy review is confined to owners and administrators. The branch policy can enable scheduling and set common terms. Exact product policy review can override inherited values and update a dated commitment. Each policy approval is explicit, with an optimistic revision check, actor and effective date. Product and policy scope use one recorded unit for quantitative constraints.

Lease expiry allows another worker to resume. The old worker cannot write after lease loss. The cursor advances atomically with the observation and case updates, and retry backoff also survives restart. Dirty reviews cover approved scopes since the previous run watermark. Location-level full sweeps reconcile source changes and discover unmarked catalogue additions. Scheduling is a callable contract only.

The Advertising consumer can fetch an approved current review and acknowledge, reject or complete its review. It receives the exact scope and fresh availability, with an empty action authority list. The Order Operations contract exposes scoped native reservation conflicts and current availability without customer identity. The Customer Assistance contract exposes only authorized availability and reviewed product evidence. Neither contract changes a downstream business workflow. The proposed future natural capture points are the out-of-stock alternative selector and the staff product-reply panel. Their operational UI and record contracts require separate design approval.

## Commands and local environment

Use Node 22, the project dependency install, the existing Chromium binary and PostgreSQL 17. The integration harness uses disposable loopback databases and the existing signed-in local owner fixture. The Browser plugin was unavailable in this session, so the signed-in path uses the repository’s Playwright suite.

```sh
node --import tsx scripts/product-stock-v2-tests.ts
node --import tsx scripts/product-stock-forecast-tests.ts
env PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH" node --import tsx scripts/product-stock-db-tests.mts --v2 --browser --regressions
node --import tsx scripts/intelligence-tests.ts
npm run test:intelligence:v4
node --import tsx scripts/provider-normalizers/report-semantics-tests.mts
node --import tsx scripts/provider-normalizers/lifecycle-tests.mts
node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false
npm run lint
npm run build
```

To drain a previously seeded isolated local database, use the authorized fixture connection value for `THREADFLO_INTELLIGENCE_TEST_DATABASE_URL` and run `node --import tsx scripts/product-stock-worker.ts --schedule --batches=6`. Omitting `--schedule` processes the existing queue. Ctrl+C finishes the current bounded operation where possible. A restart resumes queued and expired claims. The local CLI refuses a hosted database. No paid service is required for the local workflow.

## Decisions and hosted prerequisites

- Engineering choices in this PR include UTC day boundaries, a three-day reconciliation envelope, 90-second fenced leases, bounded per-location pages, dirty review debounce, one-day full reconciliation and no recurring job activation. Verify operational write latency, retention, replay procedures and worker budgets on a representative isolated staging environment before activation.
- Approve the application migration, service-only rights and a scheduler/operator principal. Approve storage retention and access controls for native observation history and reviewed purchasing inputs. Consider an independently approved canonical reader and a source with credible Shopify availability history if the online tenant needs ongoing full-day forecasts.
- Set branch and product policy, confirm source identities, approve supplier evidence capture and determine rollout of the Advertising and Order Operations consumers. Purchase draft capability requires its own approval. Model calls remain optional and fixture tests use deterministic logic.
- Real gross margin and online contribution require linked historical cost and tax basis, expenses attributable to the product or order, and matched refunds. Real customer, pricing, placement or conversion evidence needs source authorization. Pilot forecasts and stockout warnings need human-reviewed labels before claims of merchant accuracy or commercial impact.
