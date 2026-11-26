# Post-Phase-7 gallery performance audit

**Functional regression: PASS. Quiet performance verification: BLOCKED by observed desktop contention. Production performance readiness: NOT ESTABLISHED.**

On 24 November 2026, the actual 142-migration gallery implementation completed publication, retrieval, four-client concurrency and live-revocation checks on disposable PostgreSQL 17.11. This run provides measured local SQL timings. It does not establish a pilot SLA or justify a vector-search redesign.

## Reproduction and provenance

```bash
PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH PYTHONDONTWRITEBYTECODE=1 node --import tsx scripts/post-phase7-gallery-performance.ts
./node_modules/.bin/eslint scripts/post-phase7-gallery-performance.ts
```

Both commands exited 0. The measurement command ran from `codex/post-phase7-release-readiness`, HEAD `fc775370e4dd9b3c8cb5797f7a7237cb5d1a6305`, with the new runner uncommitted. Its exact SHA-256 was `9379b126021f0cfe67c90d1398598c830224ed424a3665abf9b53c82e1c3da7f`. The ordered original 142-migration manifest SHA-256 is `92d96fd8b02a85a920db2c28265eb7efa091718eefcc0e26b569211060dd32ec`; the complete filename/hash manifest is in the evidence. Measurement interval: `2026-11-24T07:16:55.252Z`–`2026-11-24T07:17:11.302Z`. This measurement has **not been independently rerun**. A final integrated-commit rerun must be recorded separately if performed.

Evidence:

- [Full environment, samples, source/function hashes and migration manifest](evidence/gallery-performance.json).
- [Captured successful output](evidence/gallery-performance.log).
- [Extracted installed scoring SELECT](evidence/gallery-performance-scoring.sql).
- [Scoring EXPLAIN ANALYZE BUFFERS](evidence/gallery-performance-scoring-plan.json).
- [Outer retrieval-wrapper EXPLAIN ANALYZE BUFFERS](evidence/gallery-performance-wrapper-plan.json).
- [Explicit gate assessment](evidence/gallery-performance-assessment.json).

No existing Phase 7 scale test or historical evidence was edited. No hosted query, merchant photograph, model run, Docker/Next.js mutation, feature flag, production write or product behavior change was needed. The native cluster listened only on loopback and was stopped and deleted in `finally`.

## Fixture and measurement boundaries

The harness applied all 142 actual migration files in order to an empty PostgreSQL cluster. It supplies Supabase role/Auth/Storage stubs and substitutes `real[]` for the unrelated migration 016 pgvector column. The gallery measured here uses the **unchanged JSONB cosine SQL**, so its ranking path did not use that substitute. This is a `postgres` SQL-function benchmark; actual JWT, RLS, HTTP, Storage download, browser rendering, model inference and image decoding timings are outside its scope.

Each gallery member had its own synthetic capture-asset, session, session-asset link, saved region and 384-dimensional reference vector. All live eligibility predicates passed. The query had a different synthetic photograph SHA and asset/session/region chain, preserving same-photograph exclusion. The fixture contains metadata and numeric vectors; it contains no photograph bytes and conveys no recognition-accuracy evidence. Review events permit synthetic publication and are test data, not independent real-garment labels. The query vector matches one fixture vector to exercise ranking.

At each of 10, 200 and 2,000 eligible references, the runner executes `ANALYZE`, measures the first publication and four subsequent idempotent publications, measures a first retrieval, then collects twelve warm sequential retrievals. Every retrieval must return five provisional candidates with `identityAccepted = false`. First access is **not a cold OS-cache claim**; caches were not flushed. Repeated same-actor query exposure recording is idempotent. Four-client rounds use different actors, so their exposure-lock keys differ; same-actor lock serialization was not measured.

## Observed timings

All values are milliseconds. With twelve samples, the nearest-rank p95 is the maximum observed sample and is not a statistically stable tail estimate.

| Eligible references | First publication | Repeat publication median, n=4 | First retrieval | Warm retrieval median, n=12 | Warm retrieval p95/max |
|---|---:|---:|---:|---:|---:|
| 10 | 3.16 | 2.08 | 8.00 | 4.82 | 6.49 |
| 200 | 11.89 | 8.03 | 69.05 | 62.82 | 72.67 |
| 2,000 | 72.32 | 69.30 | 634.04 | 584.17 | 624.13 |

At 2,000 references, three simultaneous four-client batches completed in **793.63, 664.00 and 666.03 ms** wall time. Individual requests ranged from **627.96 to 793.48 ms**. Every request returned five candidates. These are twelve requests across three batches on this machine, not a throughput or saturation test.

Soft removal of all 2,000 references took **49.65 ms**. Twelve subsequent retrievals from the original snapshot returned no candidates (`no_reliable_match`), with median **0.71 ms**, maximum **1.26 ms**. The original snapshot document remained byte-for-byte equivalent under JSON serialization, and all 2,000 reference rows remained for history. A newly published snapshot had zero members and took **4.08 ms**. This establishes local live-reference filtering and immutable membership history for the tested revocation path; it does not measure hosted Storage deletion or evaluation-authorization revocation.

## Contention and environment

Hardware/software: Apple `Mac17,2`, 10 logical CPUs, 16 GiB RAM, Darwin 25.2.0 arm64, Node 22.22.0, Homebrew PostgreSQL 17.11. Database settings were `shared_buffers=128MB`, `work_mem=4MB`, `jit=on`, `max_parallel_workers_per_gather=2`. Full observations and `vm_stat` snapshots are retained in JSON.

Coordination stopped other agents' planned model/build work during the measurement window. The machine nevertheless was not quiet:

- Fifteen approximately one-second aggregate CPU samples, including the benchmark itself, showed **44.16% median idle**, minimum **26.61%**, maximum **68.83%**.
- The one-minute load average ranged approximately **6.07–7.66**. Load average includes prior activity and is not a measurement of this query alone.
- Sampled free memory ranged **234,930,176–371,752,960 bytes**. macOS free memory alone does not establish memory pressure, but `vm_stat` also recorded swap activity: swapouts increased by **20,369 pages**, swapins by **56,643 pages** between the before/after snapshots (16,384 bytes/page).
- Checkpoints showed `syspolicyd` at **76–145% CPU**, a Docker virtual machine at **10–38%**, and a later `next-server` checkpoint at **222.4%**. Per-process percentages use one core as 100%; aggregate idle spans all ten logical CPUs. Other desktop/browser processes remained active. The native benchmark backend itself used approximately one core during sequential work.

No other user's processes were stopped to obtain a quiet result. Resource contention prevents presenting this as quiet performance verification. These observations also prevent attributing every measured latency difference to gallery size alone.

## Query-plan observations and limits

The runner extracts the scoring SELECT from the installed `retrieve_motif_snapshot_phase7_previous` function and substitutes only parameter bindings for its PL/pgSQL local variables. It first asserts exact equality of its candidate JSON with the full current wrapper's result. This preserves the live-source eligibility filters, snapshot membership join, different-photograph exclusions and 384-value JSON cosine calculation. The captured SQL is a diagnostic extraction and is not a proposed migration.

The 2,000-member scoring plan took **821.263 ms** with instrumentation, **77,788 shared-buffer hits**, **zero shared reads**, and **zero temporary blocks written**. It scanned all 2,000 eligible reference rows, expanded JSON vectors in per-reference subplans, joined frozen membership, and used an in-memory top-N heapsort (25 KiB). This is consistent with an exhaustive ranking path over the tested gallery. A sequential scan over an intentionally all-matching 2,000-row fixture is not sufficient evidence of a missing index.

The outer `retrieve_motif_snapshot` EXPLAIN reports a single `Result` node and **645.773 ms** execution time; it does **not** expose every nested PL/pgSQL statement. Even the extracted scoring plan leaves internals of the eligibility function opaque. Instrumentation and contention differ from ordinary client timings, so plan timings are not substituted for the sequential samples. PostgreSQL's [EXPLAIN guidance](https://www.postgresql.org/docs/17/using-explain.html) explains the instrumentation and timing boundaries.

## Release implication

Publication, retrieval, four-client correctness, live reference removal and historical preservation passed locally. A quiet, deployment-shaped performance run remains **BLOCKED** here. Repeat on an isolated target with the reconciled schema, application HTTP/auth paths, realistic reference/review/source-history cardinalities, and an owner-agreed latency/concurrency budget before treating this gate as passed. No specific production gallery limit or SLA is established by this run, and no vector infrastructure redesign is justified by these measurements alone.

Real-garment research remains **NOT_EVALUATED — insufficient independently reviewed real-garment evidence**. Empirical real-garment testing remains **NOT_RUN**. No training, promotion, identity acceptance or Passport approval occurred.
