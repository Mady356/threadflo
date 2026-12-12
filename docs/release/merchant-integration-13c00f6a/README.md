# Merchant pilot integration: acceptance on `13c00f6a`

This is the follow-up to [`merchant-integration-87bd0757`](../merchant-integration-87bd0757/README.md). That folder
explains the method, the `sales-catalogue.ts` merge, the IST accounting-date fix and the release blockers. All
evidence here was produced on integration commit **`13c00f6a`**. Later commits on this branch add only this folder.
Everything ran on disposable loopback databases and a local Supabase stack. No hosted system was touched, and
provider spend was $0.

| Source | Head in `13c00f6a` | Change since `87bd0757` |
| --- | --- | --- |
| Candidate `codex/merchant-pilot-closure` | `568c5b5c` | none |
| PR #100 transaction recovery | `d827542c` | none |
| PR #102 colourway inventory | `84c95c7e` | none |
| PR #103 / #111 performance V2 | `a2619b02` | **new**: Item Master indexing, Sales catalogue photos returned with the page, probes and docs |

#111 merged with no conflicts. In `sales-catalogue.ts` it replaces the per-chunk `media_assets.product_id` query, a
column that doesn't exist, with a page-level `withPhotos()`. `withPhotos()` reads the reviewed design or variant
profile, or legacy media, for current-branch products, and checks the passport-view permission. #102's colourway
logic is unchanged.

## Results on `13c00f6a`

| Check | Result |
| --- | --- |
| TypeScript, ESLint (0 errors), production build (3 builds) | Pass |
| Item Master index parity (#111): 200 randomised cases, 2,000 products, build+link 1,130 ms → 20 ms | Pass |
| Unit regression suites | 10 of 10 |
| Database regression suites (PostgreSQL 17) | 14 of 14 |
| Fresh install, 217 migrations, on Supabase and on plain PostgreSQL | Pass |
| Upgrade from `568c5b5c` with legacy colourway stock, ordering, idempotency, schema parity (5,023 objects) | Pass |
| Release manifest: 22 pinned checksums match; the same 4 added migrations are still unpinned (blocker 1) | Unchanged |
| Merchant day | 31 of 31 |
| Interruption and recovery | 21 of 21 |
| Merchant release acceptance and barcode scanner case | 25 of 25 |
| PR #104 on top of `13c00f6a`: clean merge, `tsc`, `test:cap-design-pilot` | Pass |

## Performance against the candidate

Method as before: the 2,000-variant cap catalogue, production builds behind a gzip proxy, 4× CPU slowdown, and 5 cold
and 5 repeat samples per cell. Both builds ran on the same machine and the same stack, candidate first. The machine
restarted Docker once before the combined build's slow-4G run, so that run began against a cold database cache. This
works against the combined build.

| Journey (median) | Ordinary: candidate → combined | Slow 4G: candidate → combined |
| --- | --- | --- |
| Sales: search a cap, add Olive (cold / repeat) | 3.07 / 4.66 s → 2.17 / 2.00 s | 4.56 / 4.56 s → 2.48 / 1.86 s |
| Purchase, store snapshot (cold / repeat) | 3.69 / 2.34 s → 2.29 / 2.08 s | 5.22 / 3.77 s → 3.79 / 2.79 s |
| Purchase, server source (cold / repeat) | 3.88 / 3.29 s → 2.77 / 2.56 s | 6.54 / 5.43 s → 4.16 / 3.52 s |
| Production scan (cold / repeat) | 3.46 / 3.51 s → 2.44 / 2.39 s | 4.07 / 3.49 s → 2.79 / 2.23 s |

On slow 4G every journey is 26–59% faster. The Sales module now opens in 0.9 s on a repeat visit (was 2.0 s), and
the colourway search step stays at about 0.9 s (was 1.9 s). Candidate timings on this machine were higher than in the
`87bd0757` run, so compare within a table and not across the two folders. Full tables are in
`performance/compare-*.md`.

## Observation for the #111 owner (not a blocker)

`withPhotos()` looks up photos by each card's own product id. A colourway that has no photo of its own shows none,
even when its design has one. Falling back to the design's photo would fill colourway cards for merchants who only
photograph designs.

## Release blockers

Unchanged from `87bd0757`:

1. The 4 added migrations aren't in the pinned release manifest. Pinning them is a founder decision.
2. Preview the colourway backfill on a restored production copy before applying.
3. UTC "today" fallbacks remain in `operational/mutations.ts`.
4. Not exercised: the hosted database, a phone camera, printing and real merchant data.
