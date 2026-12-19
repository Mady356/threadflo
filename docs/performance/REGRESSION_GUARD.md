# Performance regression guard

`npm run test:perf-guard` runs thirty in-process samples of catalogue build, search, barcode lookup, sale add, purchase entry, production issue and receipt, customer lookup, image descriptors, draft reopen, and repeated module navigation. Every sample checks that 2,000 products are present, search finds a product past the first 1,000, stock totals match, colourway price and quantity match, and a purchase draft survives a JSON round trip.

p95 is reported at 30 samples. p99 is withheld below 100 samples. The command exits 0 unless `THREADFLO_PERF_GATE=1`. That gate is not used in CI. A comparison flags a journey when the median rises by at least 5ms past measurement noise, or by more than 25% once the baseline median is already at least 5ms. A 10ms delay on a sub-millisecond sale-add is detected. Jitter under that floor is not.

Ordinary and constrained network profiles, and 4x mobile CPU, stay on the manual command `scripts/perf/run-mobile-timings.sh`. The published ordinary table in `docs/performance/v3-20261212/p50-p95-ordinary.md` used 5 browser samples. Purchase cold p50 moved from 2.18s to 2.46s and the server repeat from 2.52s to 2.94s. That is not a confirmed regression. Re-run the manual script with at least 30 visits before changing purchase code.

`PERF_GUARD_WRITE=1 npm run test:perf-guard` replaces `scripts/perf/baselines/guard-baseline.json`.
