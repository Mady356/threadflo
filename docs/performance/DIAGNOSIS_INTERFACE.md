# Performance diagnosis interface

`lib/performance/diagnosis.ts` records timings for a later Control Room view. It does not render one.

Collection is off unless `THREADFLO_PERF_DIAGNOSIS=1`. `THREADFLO_PERF_SAMPLE` is a rate from 0 to 1 (default 1). With both flags unset, `instrumentRoute` does not add `Server-Timing` and the buffer stays empty. `THREADFLO_PERF=0` still disables the older development default.

A route sample stores the static route name, span name, duration, status class, optional `Content-Length`, and a trace id. The trace id is the `x-threadflo-trace` request header when it is a UUID. A missing or malformed header gets a new id for that request, so untraced requests are not sampled as one group. Spans and jobs started during the request keep that id. Client marks use `recordClientMarks` with the same id and only the numeric fields `network`, `client`, `interactive`, and `startup`. Job queue time uses `recordJob` (`job-wait` and `job-run`).

`diagnosisReport()` returns `threadflo.perf-diagnosis.v1`:

- `operations[]` with `area`, `phase`, `samples`, `p50`, `p95`, `p99`, `errorRate`
- p95 is null below 20 samples. p99 is null below 100 samples.
- `slow` lists operations whose p95 is above the phase budget

Areas follow the route name: startup, purchase, sales, production, inventory, item-master, party-search, barcode, shopify, image, auth, database, and job. Spans map to request, authentication, database, compute, serialization, payload, network, client, interactive, job-wait, and job-run.

The buffer keeps 500 samples in the current process. A duration is kept through 24 hours, including a 195 second queue wait and a 30 minute job. A non-finite or negative duration increments `rejected.invalid` instead of disappearing. One sampling decision is made per trace, so the spans of a sampled request stay together. An instrumented request reports `queries: 0` when no database call was noted. A sample recorded without a query counter omits `queries`, which is unknown rather than zero. `queriesKnown` and `zeroQuerySamples` keep those apart. A missing `Content-Length` stays unknown. The buffer is not shared across server instances.

`npm run test:perf-diagnosis` checks the off switch and writes `docs/performance/diagnosis-example.json`. That example times a 2,000-row catalogue serialization against a barcode scan of 8,000 stock rows. The scan is the slower span.
