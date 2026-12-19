# Mobile browser performance comparison

Production builds of candidate `194a9db3` and Performance V3 reference `7cfeda28` used the same benchmark source and lockfile, a dedicated Supabase VM and a loopback gzip proxy. Each profile seeded a synthetic tenant with 2,000 products, 20,400 stock rows and 3,000 Production jobs. Chromium used a 390 × 844 touch viewport and 4× CPU slowdown. Ordinary used unthrottled loopback. Constrained used 150 ms latency, 1.6 Mbps down and 750 kbps up.

The candidate ran first. The isolated 227-migration database was reset before the fresh V3 control. The Sales-only retry used a third tenant on the candidate database. No physical device was used.

The timer begins on a settled, signed-in More screen and ends at the usable destination. A cold visit starts in a fresh browser context. A repeat visit reloads More in the same context before navigating again. Production uses decoded label text. Sales ends when the cart displays the added piece, before durable acknowledgement is required.

Times are seconds, p50 / nearest-rank p95, for completed visits. At five observations the p95 is the slowest visit. The archived column comes from the [published V3 benchmark](../../performance/v3-20261212/README.md). The [sample ledger](browser-samples.tsv) records all completed timings and milestones. Request counts are blank when the harness exited before writing its JSON report.

On ordinary loopback, median cold server Purchase fell from 2.24 to 1.78 seconds. Median cold Production lookup rose from 2.23 to 2.64 seconds (+18.4%). Production home appeared at 0.93 and 0.92 seconds respectively, while scanner readiness moved from 1.35 to 1.77 seconds. Ordinary repeat server Purchase also had a slower tail (2.62 to 3.13 seconds). Under throttling, cold Production lookup fell from 3.17 to 2.71 seconds. Five runs provide limited tail precision.

## Ordinary network

| Journey | Visit | Archived V3 | Fresh V3 | Candidate | Completed, V3 / candidate | Candidate p50 vs fresh V3 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Purchase, device catalogue | cold | 2.46 / 2.96 | 1.95 / 2.18 | 1.90 / 2.17 | 5 / 5 | -2.3% |
| Purchase, device catalogue | repeat | 2.59 / 2.60 | 2.02 / 2.06 | 2.08 / 2.11 | 5 / 5 | +2.6% |
| Purchase, server catalogue | cold | 3.13 / 3.41 | 2.24 / 2.71 | 1.78 / 2.35 | 5 / 5 | -20.6% |
| Purchase, server catalogue | repeat | 2.94 / 3.19 | 2.10 / 2.62 | 2.08 / 3.13 | 5 / 5 | -1.3% |
| Production, label lookup | cold | 2.40 / 2.45 | 2.23 / 2.29 | 2.64 / 2.68 | 5 / 5 | +18.4% |
| Production, label lookup | repeat | 2.36 / 2.47 | 2.61 / 2.61 | 2.57 / 2.58 | 5 / 5 | -1.7% |
| Sales, add colourway | cold | 2.12 / 2.14 | 1.86 / 1.92 | 1.84 / 1.88 | 5 / 5 | -0.8% |
| Sales, add colourway | repeat | 1.92 / 2.06 | 1.73 / 1.77 | 1.74 / 1.75 | 5 / 5 | +0.5% |

## Constrained network

| Journey | Visit | Archived V3 | Fresh V3 | Candidate | Completed, V3 / candidate | Candidate p50 vs fresh V3 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Purchase, device catalogue | cold | 4.35 / 4.48 | 3.90 / 3.93 | 3.84 / 3.86 | 5 / 5 | -1.5% |
| Purchase, device catalogue | repeat | 3.20 / 3.29 | 2.78 / 2.80 | 2.71 / 2.75 | 5 / 5 | -2.8% |
| Purchase, server catalogue | cold | 4.36 / 4.38 | 4.44 / 4.96 | 4.34 / 4.40 | 5 / 5 | -2.2% |
| Purchase, server catalogue | repeat | 3.73 / 3.79 | 3.80 / 3.90 | 3.74 / 3.78 | 5 / 5 | -1.6% |
| Production, label lookup | cold | 2.88 / 2.95 | 3.17 / 3.19 | 2.71 / 3.18 | 5 / 5 | -14.4% |
| Production, label lookup | repeat | 2.34 / 2.40 | 2.54 / 2.54 | 2.58 / 2.60 | 5 / 5 | +1.4% |
| Sales, add colourway | cold | 2.56 / 2.60 | 2.32 / 2.39 | 2.50 / 3.02 | 5 / 4 | +7.9% |
| Sales, add colourway | repeat | 2.05 / 2.45 | 1.73 / 1.74 | 1.75 / 1.75 | 5 / 3 | +1.0% |

## Constrained Sales interruption

On the first candidate pass, Sales repeat visit four timed out after 120 seconds waiting for the next colourway. The screen retained the preceding one-piece cart and offered “Check saved result” and “Retry same operation.” The harness reloads More 500 ms after the cart becomes visible. The screenshot shows a pending operation after reload. Its server commit status was undetermined. The failed repeat and unattempted fifth pair are excluded from latency distributions.

An independent Sales-only rerun used a freshly seeded tenant on the same candidate. All ten visits completed. Cold p50 / p95 was 2.50 / 2.80 seconds and repeat was 1.74 / 1.82 seconds. The table above retains the original attempt. Resolve or explicitly accept the constrained reload behaviour before merchant rollout.
