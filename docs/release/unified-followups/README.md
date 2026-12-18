# Unified follow-up candidate

Branch `claude/unified-followups-1218`, based on #124 (`codex/threadflo-unified-integration` at `1a368a0b`). It adds the draft PRs opened on 13 December against #114's branch or `codex/founder-staging-1211` that #124 did not contain. No source PR branch was modified.

| PR | Source head merged | What it adds |
| --- | --- | --- |
| #127 | `claude/project-thread-32sjmj` @ `81fab49e` | Business-timezone dates for every transaction, immediate conflict answers, changed-price warning. Migrations `20261213090000`, `20261213093000` |
| #130 | `claude/project-thread-3jrsp4` @ `e45a6588` | Bounded reads, keyset paging, read indexes. Migrations `20261213010000`, `20261213020000` |
| #131 | `claude/project-thread-51nb9c` @ `e1dec61e` | Performance V4: scanner hand-off, snapshot ordering, private image revalidation |
| #115 | `codex/product-visual-classification` @ `653f76d3` | Cap classification worker lane. Migration `20261212130000` (SHA-256 `4e13f83c…`, matches the pilot checkpoint) |
| #123 | `codex/shopify-observation-sync` @ `6b5e8f29` | Gated Shopify observation sync. Migrations `20261214120000`, `20261214140000` |
| #121 | `codex/backend-perf-diagnosis` @ `56e78c5b` | Sampled performance diagnosis |
| #122 | `codex/perf-regression-guard` @ `7e03d43a` | Reporting-mode performance guard |
| #116 | `codex/living-map-explorer` @ `4668c1b4` | Living Map founder journeys and evidence reviews |

## Resolutions

- `lib/server/operational/load-snapshot.ts` (#121 against #130): #130 moved `paged()` and `rowsForParents()` into `paged-read.ts`. Kept #130's structure and moved #121's `noteDatabaseQuery()` counting into the shared `paged()`.
- `package.json`: kept both `test:perf-diagnosis` (#121) and `test:perf-guard` (#122).
- `lib/living-map/atlas-routes.json`: registered #130's `app/api/operational/record/route.ts`; regenerated with `scripts/atlas-audit.mjs --write-routes`.

## Migration order

No migration file was renamed or edited. Hosted staging is modelled as 225 versions: #106's 223 plus `20261212083404` and `20261212130000`, per #124's restore notes. Every migration this candidate adds sorts after `20261212130000`, so it introduces no new out-of-order version. The only out-of-order pair remains `20261212090000` and `20261212100000`, already documented by #124.

No two new migrations redefine the same function except #123's own pair, where `20261214140000` replaces `20261214120000` on the same branch. #127's calendar migration rewrites live function bodies and raises if any body differs from what it expects; it applied cleanly on all three paths below.

## Checks run on this branch

Results are for `50632363` unless marked. `9093bec6` then merged #127's two later commits (`67c1ad95`, `81fab49e`: a changed catalogue price warning, no migrations); on `9093bec6` the fast gate passed 20/20 (including `tsc`), the Sales catalogue suite passed and ESLint reported no errors on the changed files. The production build was not repeated on `9093bec6`.

Local container, PostgreSQL 16 (hosted staging runs 17). Synthetic data only. No hosted service was contacted.

| Check | Result |
| --- | --- |
| `scripts/release/unified-followups-upgrade.mts`: fresh 234; modelled hosted 225 → +9; #124's 227 → +7 | All applied. Schema dumps including ACLs identical across all three (25,722 lines) |
| `npm run test:fast` (18-suite gate plus atlas, includes `tsc --noEmit`) | 20/20 |
| `npm run lint` | 0 errors, 185 warnings (#124: 184) |
| `next build` | Pass |
| Sales catalogue on an isolated full-chain database | Pass |
| Shopify sync runs (DB + authenticated Chromium), sync correctness, variant confirmation (36 checks) | Pass |
| Intelligence v4 DB (deterministic), invoice worker `--full-schema` | Pass |
| Performance diagnosis, Shopify observations, scanner hand-off, snapshot request, private image cache, business-calendar device, atlas, cap design pilot, Bridge, branch facts, Control Room | Pass |

## Not run or not passing

- `scripts/release/business-timezone-calendar-tests.mts` and `accounting-midnight-tests.mts` need libfaketime, which was not available here. #127's database clock tests across midnight and the financial-year boundary are unverified on this branch.
- `scripts/release/final-operational-rehearsal.mts fresh` fails its first assertion because `docs/release/pilot-rc-5f509e81/pending-migrations.json` stops before `20261207180000`. The script and manifest are unchanged from #124, which already carries those migrations, so this predates the branch. Updating the manifest is a founder decision.
- Merchant-day, interruption, merchant acceptance and the browser performance suites need a full local Supabase stack (Docker), which was not available.
- Hosted database, recovery point, grants, physical devices, printers and live providers: unchanged gates from #106 and #124.

No deployment, hosted database change, merge or release approval.
