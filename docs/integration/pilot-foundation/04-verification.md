# Verification

These runs are on the integrated worktree. Independent branch passes are not reused as this result.

Suite host: `23959b7082094c54bc0abe2ee5e48976140216fd`, except where a later commit is named. Postgres 17.11. Node 22. Research CI `ranAt` `2026-11-30T21:17:53.537Z`, `synthetic: true`, `liveVerified: 0`.

## Passed on `23959b70`

| Command | Result |
| --- | --- |
| `npm run test:canonical` | Pass, 1.2s |
| `npm run test:vision:category` | Pass, 1.4s. Includes saree-v1 compatibility against the live attribute schemas. |
| `npm run test:vision:category:sql` | Pass, 2.0s |
| `npm run test:ocr:auth` | Pass, 1.2s |
| `npm run test:research:connect` | Pass, 0.6s |
| `npm run test:research:connect-enforcement` | Pass, 4.2s |
| `npm run test:product-ops` | Pass, 14.0s. Digital invoice text layer, capability and attribute schemas, P01/P02 on a throwaway database, V3 receive. |
| `npm run test:integration:migrations` | Pass, 6.2s |
| `npm run test:purchase-source` | Pass, 0.6s |
| `npm run test:production:contracts` | Pass, 4.6s |
| `npm run test:production:completion-reads` | Pass, 5.5s |
| `npm run test:inventory` | Pass, 0.5s |
| `npm run test:more` | Pass, 1.4s |
| `npm run test:capture-v2` | Pass, 2.7s |
| `npm run test:vision-real-schema` | Pass, 7.5s |
| `node scripts/verify-v3-parity.mjs` | Pass, 0.6s. Checked the recorded registry: 34 families, 595 native frames, 706 rendered images. This was not a new browser session. |
| `node scripts/ci/research-acceptance.mjs --checks` | Pass, 395.4s. 34/34, listed below. |

Research matrix, all pass: registry-coverage, tally-zoho, tally-consistency, accounting-evidence-pins, meta-ads, shopify-razorpay, shiprocket, delhivery, logistics-reports, logistics-source-faults, logistics-cohort-races, logistics-worker-integration, logistics-experiments, final-security-boundaries, on-demand-collector (26.3s), first-trial-authority, provider-trial-authority, merchant-meta-hold, provider-test-data, egress-isolation (21.7s), tally-bridge-transport, foundation-security (20.3s), connector-registration, fixture-registration, collection-hardening, oauth-security, observation-provenance, explorer-standard-worker (186.0s), typescript (44.0s), lint (20.1s, 0 errors, 181 existing warnings), operational-accounting, operational-zoho, operational-bridge, operational-integration (includes connected Sales on the disposable database it creates).

`tsc --noEmit` inside that matrix exited 0. Lint exited 0.

## Passed after a fix on this line

| Command | Commit under test | Result |
| --- | --- | --- |
| `node --import tsx scripts/integration/unified-migration-upgrade.mts` | `23959b70` | First run failed because it still expected research schema 17. After the assertion matched schema 20, the rerun passed. |
| `npm run test:provider-normalizers` | `81db5b7f` | First run failed on the uncanonical instant and on `ambiguousCurrent`. Assertions now follow contract 1.1.0. Rerun: 11 normalizer checks and 23 acceptance checks passed. The check title was aligned in `81db5b7f` and the suite was run again on that change. |
| `npm run build` | `8be4d618` | First run on `23959b70` failed: Next.js rejected `export const PUBLIC_ROUTE_EXCEPTION` in `app/api/auth/register/route.ts`. The marker is now module-local in the three route files. The production build then completed. `81db5b7f` changes only an acceptance title. |

## Connect collector container

Image `threadflo-research-local:23959b708209`, id `sha256:73cc54b2c0db92e125a0eea539816fb1cc2635f74b356ce66290011f360acbb4`, built from `23959b70` with `docker build --pull=false --network=none`. Bundles from that local release. The image was not pushed.

Disposable compose project `threadflo-connect-pilot` on `127.0.0.1:56434`. Migrations through 020. `research.store_meta` returned `integration_environment=connect` and `schema_version=20`. The collector container exited 0. It logged a sealing key id, registered synthetic fixtures with no network fallback, reported that explicit fixture mode blocks provider egress, and exited idle. A fresh database has no `research.sync_schedules`, so it did not schedule a run. The follow-up count used `research.observations`, which is not a relation, and the volume was then removed. No observation count is claimed for this run.

The 130-observation session in `docs/architecture/connect-infrastructure/08-deployment-and-runbooks.md` is the earlier image `threadflo-research-local:dc38f0315134` from `dc38f031`. It is not this run.

Containers, the volume, and the local env file were removed. The image remains on this machine only.

## Cannot run, or not run

| Item | Why |
| --- | --- |
| `npm run test:sales:connected` with no database URL | Exits immediately: `Explicit isolated Sales database required`. It requires database `threadflo_sales_20261001`. The same script passed inside `operational-integration`, which creates that disposable database. The bare command is not a product failure. |
| Live V3 browser acceptance | Not started. `verify-v3-parity.mjs` checks stored frames only. |
| Full historical saree phase 2–7 browser and database matrix | Not started. Category compatibility and `test:vision-real-schema` did run. |
| Hosted migrations, merchant data, paid infrastructure | Not used. |

The research CI run rewrote historical JSON under `docs/integrations/research/`. Those files were restored to `23959b70` and are not part of this evidence.
