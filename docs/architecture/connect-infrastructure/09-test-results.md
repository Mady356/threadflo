# 09 — Test results

Worktree: `/private/tmp/threadflo-connect-infrastructure` on `feature/connect-infrastructure`, parent `97dbef19`. Foundation suite and Connect checks ran before `40927725076483de7279da420e771e43f4bfa037`. This note is the only change after that commit.

## Passed

```text
npm run test:research:connect
connect-foundation: ok
```

Covers capability validation, consent decisions (absent, expired, revoked, window, cross-tenant), schedule priority, dedup, tenant cap, backpressure, Connect/research URL and key separation, live refusal, synthetic host `db`, file submission rejection of a live provider id, duplicate ids, evidence ack replay/conflict, v1/v2 round trip, legacy decrypt, and a dry-run plan with `writes: false`.

```text
node --import tsx scripts/integrations/reencrypt-tokens-dry-run.mts 'v1:aa:bb:cc'
{"v1":1,"v2":0,"invalid":0,"wouldRewrite":1,"targetKeyId":null,"writes":false}
```

```text
npm run test:research
45/45 passed
```

That is the research foundation acceptance file (`scripts/research/research-tests.mts`): synthetic providers, checkpoints, rate limits, incomplete pages, out-of-order history, cross-tenant refusal, credential isolation, file ingest, retention, and adapter registration. It includes the migration through `018`. The first run failed 39 cases because `capture_trial_intent` read `dataset_id` on `connection_ops`. The function now reads that column only for `import_runs`. The second run passed.

Throwaway Postgres (`postgres` image digest from `deploy/research-local/compose.yaml`, port 55439, database `connect`, dropped afterwards):

- Migration sets `schema_version` 18 and `integration_environment` research.
- `collection_consent_ok` is true in research with no consent row.
- After the marker is set to `connect`, the same call is false.
- `enqueue_due_schedules(5)` returns 0 on an empty store.

```text
npm run research:route-inventory
270 routes
```

Counts are in `05-security.md` and `route-auth-inventory.json`.

The section above is the historical result for `40927725` and `eb0663c3`. It is kept. The revision after that checkpoint is below.

## Revision after eb0663c3

Enforcement commit: `015225cb45c121ec91aea0a8f5d221ed9ce1336b`.

`NODE_ENV=development npm run test:research` — 45/45. The matrix run had failed A30 because a development process refused every hosted Supabase host before the operational-project check. That check now runs first. A30 passes with `NODE_ENV=development`.

`npm run test:research:connect` — `connect-foundation: ok`.

`npm run test:research:connect-enforcement` — `connect-enforcement: ok`. This is the database and ordinary-worker proof: consent, scheduler, scheduled synthetic collection, delivery ack replay and conflict, deletion source states, revocation, backup restore, and role grants.

`npm run test:ocr:auth` — `ocr-auth: ok`.

`npm run test:research:integration` — 25/28 at `2026-11-30T10:34:25.510Z`. Logs are in `.research-ci/` and are not committed. `shopify-razorpay` failed while starting Postgres and passed on `node --import tsx scripts/research/commerce-tests.ts`. `egress-isolation` failed because installed `@types/node` does not match the lockfile. `foundation-security` was the A30 failure fixed above.

`npx tsc --noEmit --incremental false` — four errors, all in `lib/research/files/ingest.ts`, on the existing `Cell[]` calls. No errors in the Connect contract, migration, or route files.

ESLint on the TypeScript files this revision changed — clean.

Compose database — schema 19, environment `connect`, loopback `127.0.0.1:56433`, projection role cannot select connections. Removed afterwards. Collector image not built.

Live providers, hosted migrations, and merchant data were not used. Operational accounting, Zoho, Bridge, and integration suites were not started.
