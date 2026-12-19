# Merchant pilot integration: acceptance on `a07527e4`

This folder follows [`13c00f6a`](../merchant-integration-13c00f6a/README.md) and
[`87bd0757`](../merchant-integration-87bd0757/README.md), which explain the method, the merges and the earlier
blockers. All evidence here comes from integration commit **`a07527e4`**. Later commits only add this folder. Every
check ran on disposable loopback databases and a local Supabase stack. No hosted system was touched, and provider
spend was $0.

| Source | Head in `a07527e4` | Change since `13c00f6a` |
| --- | --- | --- |
| Candidate `568c5b5c`, #100 `d827542c`, #102 `84c95c7e`, #111 `a2619b02` | unchanged | none |
| PR #117 Performance V3 | `edb161a6` | **new.** It pages the operational snapshot past PostgREST's 1,000-row cap and leaves Production job state out of the snapshot. Purchase source skips unused parents. |

#117 merged with no conflicts. It touches only `lib/server/operational/load-snapshot.ts` and
`app/api/purchase-invoices/source/route.ts`, plus perf scripts and docs.

## The snapshot fix is a release requirement

The candidate's operational snapshot stops silently at 1,000 rows per table and still reports `complete`. Purchase
(store and server source), More, the passport finder and global search all read it. I measured this on the same stack
with the 2,000-product cap fixture (`performance/snapshot-probe-*.txt`):

| Snapshot table | Candidate `568c5b5c` | Combined `a07527e4` |
| --- | --- | --- |
| Products (fixture has 2,000) | **1,000** | 2,000 |
| Stock rows (fixture has 20,400) | **1,000** | 10,000 (limit, now reported incomplete) |
| Production jobs (fixture has 3,000) | **1,000** | 2,000 (limit, now reported incomplete) |

On the candidate, a merchant with more than 1,000 products can't find the rest in Purchase.

## Results on `a07527e4`

| Check | Result |
| --- | --- |
| TypeScript, ESLint (0 errors), production build (3 builds) | Pass |
| Item Master index parity | Pass |
| Unit regression suites | 10 of 10 |
| Database regression suites (PostgreSQL 17) | 14 of 14 |
| Fresh install (217 migrations) on Supabase and plain PostgreSQL | Pass |
| Upgrade from `568c5b5c` with legacy colourway stock: ordering, idempotency, schema parity | Pass |
| Merchant day | 31 of 31 |
| Interruption and recovery | 21 of 21 |
| Merchant release acceptance and barcode scanner case | 25 of 25 |

## Performance against the candidate

Method as before: 4× CPU, a gzip proxy, and 5 cold plus 5 repeat samples per cell. Both builds ran on the same
stack, candidate first. The combined build now ships a complete snapshot of 2,000 products and 10,000 stock rows,
where the candidate shipped 1,000 of each. So the combined build does more work in Purchase and still comes out
faster in most cells.

| Journey (median) | Ordinary: candidate → combined | Slow 4G: candidate → combined |
| --- | --- | --- |
| Sales: search and add (cold / repeat) | 2.92 / 3.74 s → 2.07 / 1.90 s | 4.75 s (1 sample) / not measured → 2.43 / 1.85 s |
| Purchase, store snapshot (cold / repeat) | 2.13 / 2.97 s → 2.56 / 2.32 s | 4.79 / 3.64 s → 3.91 / 2.99 s |
| Purchase, server source (cold / repeat) | 3.05 / 3.81 s → 2.58 / 2.27 s | 5.85 / 4.87 s → 4.10 / 3.51 s |
| Production scan (cold / repeat) | 2.38 / 3.10 s → 2.25 / 2.29 s | 3.77 / 3.13 s → 2.79 / 2.27 s |

On slow 4G, the candidate's Sales run timed out on its second cold sample after 120 s. The run waited for the
`cap 163 · Olive` card, and the screenshot is in `performance/`. The candidate's slow-4G Sales cells therefore hold a
single sample. The constrained Purchase and Production candidate medians come from the raw samples in
`before-constrained-samples.txt`. The ordinary-network Purchase store cold path is 20% slower because the complete
snapshot is about twice as large.

## Release blockers

1. **Manifest.** The same 4 added migrations are still not in the pinned release manifest. Pinning them is a founder
   decision.
2. **Colourway backfill.** Preview it on a restored production copy before applying.
3. **Snapshot ceilings remain.** Stock rows stop at 10,000 and jobs at 2,000, now reported as incomplete. A
   piece-tracked garment business passes 10,000 stock rows quickly. The fixture already has 20,400. Purchase and the
   other store-backed screens need bounded per-screen reads before such a merchant goes live.
   I have not checked whether Palitu's own catalogue is under these limits.
4. **UTC "today" fallbacks** remain in `operational/mutations.ts`.
5. **Not exercised:** the hosted database, a phone camera, printing, real merchant data.
